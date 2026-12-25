import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ExternalLink, Flag, Link2, Plus, Search, Settings, SkipForward, SlidersHorizontal, SquarePen, Undo2, X } from 'lucide-react';
import type { useAnkiStore } from '../hooks/useAnkiStore';
import { formatLastSyncedArabic, stripAnkiHtml } from '../lib/ankiCloze';
import type { AnkiEase, AnkiReviewCard, LocalMedia, ReviewHorizon } from '../types/anki';
import type { LectureTopic } from '../types/smle';
import { AnkiAddNoteModal } from './AnkiAddNoteModal';
import { AnkiDeckPicker } from './AnkiDeckPicker';
import { AnkiRichCard } from './AnkiRichCard';
import {
  AnkiSettingsView,
  ConflictResolver,
  nextBridgeDraftAfterConnect,
  resetBridgeDraft,
  type AnkiSettingsSection,
  type BridgeDraftState,
} from './AnkiSettingsView';
import { prepareAttachment } from '../lib/ankiMedia';

export { nextBridgeDraftAfterConnect, resetBridgeDraft, type BridgeDraftState };

const PREVIEW_JUMP_ITEMS = [
  { cardId: 900001, label: 'AnKing Cloze' },
  { cardId: 900002, label: 'IO-one by one' },
  { cardId: 900003, label: 'Native IO' },
  { cardId: 900004, label: 'AI-MCQ' },
  { cardId: 900005, label: 'AI-Match' },
  { cardId: 900006, label: 'كتابة الإجابة' },
] as const;

const isEmbeddedIframe = () => {
  try { return window.self !== window.top; }
  catch { return true; }
};

const isEditableTarget = (target: EventTarget | null) => {
  if (typeof document !== 'undefined' && document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return true;
  if (!(target instanceof Element)) return false;
  if (target.closest('dialog, [role="dialog"][aria-modal="true"]')) return true;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (target as HTMLElement).isContentEditable;
};

export type AnkiSubTab = 'review' | 'settings';
type Store = ReturnType<typeof useAnkiStore>;
type Action = (task: () => Promise<unknown>) => void;

interface Props {
  initialSubTab: AnkiSubTab;
  initialSettingsSection?: AnkiSettingsSection;
  store: Store;
  lectures: LectureTopic[];
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onJumpToSmle: () => void;
}

const panel = 'card-editorial rounded-3xl p-4 sm:p-6 space-y-4 min-w-0';
const input = 'block w-full min-w-0 rounded-xl border border-[#1C1917]/15 bg-[#FAF8F4] px-3 py-2 text-sm';
const button = 'inline-flex min-h-10 items-center justify-center rounded-xl border border-[#1C1917]/15 bg-white px-3 py-2 text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-default';
const primary = button + ' !bg-[#292524] !text-white';
const horizonOptions: Record<ReviewHorizon, string> = {
  today: 'اليوم',
  next7: 'الأيام السبعة القادمة',
  whole: 'المجموعة كاملة',
};
const ratings: { value: AnkiEase; label: string }[] = [
  { value: 1, label: 'مرة أخرى' }, { value: 2, label: 'صعب' },
  { value: 3, label: 'جيد' }, { value: 4, label: 'سهل' },
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-sm font-medium">{label}{children}</label>;
}

function getCardTypeBadge(card: AnkiReviewCard): string {
  switch (card.rich?.mode) {
    case 'io': return 'Native IO';
    case 'io-one-by-one': return 'IO-one by one';
    case 'anking': return 'AnKing Cloze';
    case 'cloze': return 'Cloze';
    case 'mcq': return 'AI-MCQ';
    case 'match': return 'AI-Match';
    case 'typed': return 'كتابة';
    case 'word': return 'مفردات';
    case 'basic': return 'Basic';
    default: break;
  }
  if (card.kind === 'basic') return 'Basic';
  if (card.kind === 'cloze') return 'Cloze';
  if (card.kind === 'image-occlusion') return 'Image Occlusion';
  return 'Anki';
}

function getPlainIoHeader(card: AnkiReviewCard): string {
  if (!card.rich || (card.rich.mode !== 'io' && card.rich.mode !== 'io-one-by-one')) return '';
  const raw = card.rich.fields.Header?.trim();
  if (!raw || /<(?:img|svg|table)\b/i.test(raw)) return '';
  return stripAnkiHtml(raw).trim();
}

const AnkiIoEditor = lazy(() => import('./AnkiIoEditor').then(m => ({ default: m.AnkiIoEditor })));

export function AnkiRatingButtons({
  intervals,
  disabled,
  onRate,
}: {
  intervals?: Record<AnkiEase, string>;
  disabled?: boolean;
  onRate: (rating: AnkiEase) => void;
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5" aria-label="تقييم الإجابة">
      {ratings.map(rating => {
        const intervalLabel = intervals?.[rating.value];
        return (
          <button
            className={`anki-rate-btn anki-rate-btn-${rating.value} inline-flex flex-col items-center justify-center gap-0.5 px-1.5 sm:px-3 py-2 text-xs sm:text-sm cursor-pointer disabled:opacity-50 disabled:cursor-default whitespace-nowrap`}
            key={rating.value}
            disabled={disabled}
            data-testid={'anki-rate-' + rating.value}
            onClick={() => onRate(rating.value)}
          >
            {intervalLabel && (
              <span
                className="text-[11px] font-medium leading-tight opacity-85 tabular-nums"
                data-testid={'anki-rate-interval-' + rating.value}
              >
                {intervalLabel}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span>{rating.label}</span>
              <kbd className="anki-kbd hidden sm:inline-flex">{rating.value}</kbd>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ReviewStage({ card, store, lectures, run, skip, dark, canUndo, shortcutsDisabled, onNotify, onEditingChange }: {
  card: AnkiReviewCard;
  store: Store;
  lectures: LectureTopic[];
  run: Action;
  skip: () => void;
  dark: boolean;
  canUndo: boolean;
  shortcutsDisabled?: boolean;
  onNotify?: (message: string) => void;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<Record<string, LocalMedia[]>>({});
  const [removed, setRemoved] = useState<Record<string, string[]>>({});
  const [original, setOriginal] = useState(false);
  const [richReady, setRichReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lecturePopoverOpen, setLecturePopoverOpen] = useState(false);
  const [lectureSearch, setLectureSearch] = useState('');
  const lecturePopoverRef = useRef<HTMLDivElement>(null);
  const start = useRef(performance.now());
  const inFlight = useRef(false);
  const available = card.rich ? richReady : card.kind === 'basic' || card.kind === 'cloze';
  const canEdit = Boolean(card.editFields || card.ioEdit);
  const typeBadge = getCardTypeBadge(card);
  const plainIoHeader = getPlainIoHeader(card);
  const cardTitle = plainIoHeader || card.deckName;
  const ratingIntervals = store.config.showRatingIntervals ? store.getRatingIntervals(card) : undefined;
  const linkedLecture = lectures.find(lecture => lecture.id === card.linkedLectureId);
  const filteredLectures = lectureSearch.trim()
    ? lectures.filter(lecture => lecture.title.toLowerCase().includes(lectureSearch.trim().toLowerCase()))
    : lectures;

  useEffect(() => {
    onEditingChange?.(editing);
    return () => {
      if (editing) onEditingChange?.(false);
    };
  }, [editing, onEditingChange]);

  useEffect(() => {
    if (!lecturePopoverOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (lecturePopoverRef.current && !lecturePopoverRef.current.contains(event.target as Node)) {
        setLecturePopoverOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLecturePopoverOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [lecturePopoverOpen]);

  function reveal() {
    if (card.rich) setRichReady(false);
    setRevealed(true);
  }

  function startEdit() {
    setLecturePopoverOpen(false);
    if (card.ioEdit) {
      setEditing(true);
      return;
    }
    if (!card.editFields) return;
    setDraft(Object.fromEntries(card.editFields.map(field => [field.name, field.value])));
    setAttachments({});
    setRemoved({});
    setEditing(true);
  }

  function rate(rating: AnkiEase) {
    if (!revealed || !available || editing || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    const isDryRun = store.dryRunMode;
    run(async () => {
      try {
        await store.answerCard(card, rating, Math.max(0, Math.round(performance.now() - start.current)));
        onNotify?.(isDryRun ? 'تم التقييم (تجربة فقط — لم يُحفظ)' : 'تم تسجيل التقييم');
      } finally {
        inFlight.current = false;
        setSaving(false);
      }
    });
  }

  function toggleFlag() {
    const nextFlagged = !card.flagged;
    run(async () => {
      await store.toggleFlagCard(card.cardId, nextFlagged);
      onNotify?.(nextFlagged ? 'تمت إضافة العلامة' : 'تمت إزالة العلامة');
    });
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (editing || shortcutsDisabled) return;
      const key = event.key.toLowerCase();
      if (event.key === ' ' && available && !revealed) {
        const tag = event.target instanceof Element ? event.target.tagName.toLowerCase() : '';
        if (tag === 'button' || tag === 'a' || tag === 'summary') return;
        event.preventDefault();
        reveal();
      } else if (/^[1-4]$/.test(event.key) && revealed && available) {
        event.preventDefault();
        rate(Number(event.key) as AnkiEase);
      } else if (key === 'f') {
        event.preventDefault();
        toggleFlag();
      } else if (key === 's') {
        event.preventDefault();
        skip();
      } else if (key === 'e' && revealed && canEdit) {
        event.preventDefault();
        startEdit();
      } else if (key === 'z' && canUndo) {
        event.preventDefault();
        run(async () => {
          await store.undoReview();
          onNotify?.('تم التراجع عن آخر تقييم');
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <section
      className={
        editing
          ? 'anki-stage-shell rounded-3xl flex flex-col min-w-0'
          : 'anki-stage-shell rounded-3xl flex flex-col min-w-0 min-h-[260px] sm:min-h-[300px] lg:max-h-[calc(100dvh-192px)] lg:overflow-hidden'
      }
      data-testid="anki-flashcard-stage"
      tabIndex={0}
      aria-label="بطاقة أنكي"
    >
      {/* 1. Single Compact Header (shrink-0) */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-5 py-2.5 border-b border-[#1C1917]/[0.07]">
        {/* Right (RTL Start): Type Badge + Card Title + Optional Linked Lecture */}
        <div className="flex items-center gap-2 min-w-0 w-full sm:w-auto sm:flex-1">
          <span className="anki-type-badge shrink-0 inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap">
            {typeBadge}
          </span>
          <h2
            className="min-w-0 flex-1 sm:flex-initial truncate font-display text-sm sm:text-[15px] font-bold text-[#1C1917]"
            dir="auto"
            title={plainIoHeader ? `${plainIoHeader} — ${card.deckName}` : card.deckName}
          >
            {cardTitle}
          </h2>
          {linkedLecture && (
            <span
              className="hidden md:inline-flex items-center gap-1 max-w-[220px] shrink-0 rounded-full bg-[var(--anki-surface-inset)] border border-[var(--anki-border)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--anki-text-muted)]"
              title={linkedLecture.title}
            >
              <Link2 className="w-3 h-3 shrink-0 opacity-70" aria-hidden="true" />
              <span className="truncate">{linkedLecture.title}</span>
            </span>
          )}
        </div>

        {/* Left (RTL End): Compact Management Actions */}
        <div className="flex items-center justify-end gap-1.5 w-full sm:w-auto shrink-0">
          {/* Lecture Link Popover */}
          <div className="relative" ref={lecturePopoverRef}>
            <button
              type="button"
              data-testid="anki-link-lecture-btn"
              aria-haspopup="listbox"
              aria-expanded={lecturePopoverOpen}
              onClick={() => {
                setLecturePopoverOpen(open => !open);
                setLectureSearch('');
              }}
              className="anki-header-action inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
              <span>ربط بمحاضرة</span>
            </button>

            {lecturePopoverOpen && (
              <div
                role="dialog"
                aria-label="اختيار المحاضرة المرتبطة"
                data-testid="anki-link-lecture-popover"
                className="anki-lecture-popover absolute left-0 top-full mt-1.5 z-40 w-72 max-w-[calc(100vw-2rem)] rounded-2xl p-2 space-y-1.5"
              >
                {lectures.length > 6 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--anki-text-faint)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                    <input
                      type="search"
                      value={lectureSearch}
                      onChange={event => setLectureSearch(event.target.value)}
                      placeholder="ابحث عن محاضرة..."
                      aria-label="ابحث عن محاضرة"
                      className="anki-v3-input !min-h-8 !h-8 !pr-8 !pl-2.5 !text-xs"
                    />
                  </div>
                )}
                <div role="listbox" aria-label="قائمة المحاضرات" className="max-h-56 overflow-y-auto space-y-0.5">
                  <button
                    type="button"
                    role="option"
                    aria-selected={!card.linkedLectureId}
                    onClick={() => {
                      setLecturePopoverOpen(false);
                      run(() => store.linkCardToLecture(card.cardId, null));
                    }}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs text-start transition-colors cursor-pointer ${
                      !card.linkedLectureId
                        ? 'bg-[var(--anki-surface-inset)] font-semibold text-[var(--anki-text)]'
                        : 'text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-subtle)] hover:text-[var(--anki-text)]'
                    }`}
                  >
                    <span>دون ارتباط</span>
                    {!card.linkedLectureId && <Check className="w-3.5 h-3.5 shrink-0 text-[#A68460]" aria-hidden="true" />}
                  </button>
                  {filteredLectures.map(lecture => {
                    const selected = card.linkedLectureId === lecture.id;
                    return (
                      <button
                        key={lecture.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setLecturePopoverOpen(false);
                          run(() => store.linkCardToLecture(card.cardId, lecture.id));
                        }}
                        className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs text-start transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[var(--anki-surface-inset)] font-semibold text-[var(--anki-text)]'
                            : 'text-[var(--anki-text)] hover:bg-[var(--anki-surface-subtle)]'
                        }`}
                      >
                        <span className="truncate" dir="auto">{lecture.title}</span>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0 text-[#A68460]" aria-hidden="true" />}
                      </button>
                    );
                  })}
                  {lectures.length === 0 && (
                    <p className="px-2.5 py-2 text-xs text-[var(--anki-text-muted)]">
                      لا توجد محاضرات مضافة بعد في قسم SMLE.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Local Edit Button */}
          {revealed && canEdit && !editing && (
            <button
              type="button"
              className="anki-header-action inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
              data-testid="anki-edit-card-btn"
              title="تعديل البطاقة محلياً (E)"
              onClick={startEdit}
            >
              <SquarePen className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
              <span>تعديل محلياً</span>
            </button>
          )}

          {/* Flag Button */}
          <button
            type="button"
            className={`anki-header-action inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
              card.flagged ? 'anki-header-action-flagged' : ''
            }`}
            aria-pressed={card.flagged}
            aria-label={card.flagged ? 'إزالة العلامة' : 'وضع علامة'}
            title={card.flagged ? 'إزالة العلامة (F)' : 'وضع علامة (F)'}
            data-testid="anki-flag-btn"
            onClick={toggleFlag}
          >
            <Flag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{card.flagged ? 'إزالة العلامة' : 'علامة'}</span>
          </button>

          {/* Skip Button */}
          <button
            type="button"
            className="anki-header-action inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            data-testid="anki-skip-card"
            title="S"
            aria-label="تخطي البطاقة"
            onClick={skip}
          >
            <SkipForward className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
            <span className="hidden sm:inline">تخطي</span>
          </button>
        </div>
      </div>

      {/* 2. Content-Hugging Smart Split Card Body (flex-1 min-h-0) */}
      {!editing && (
        <div className="flex-1 min-h-0 flex flex-col p-3 sm:p-4 lg:overflow-hidden">
          {card.rich || available ? (
            card.rich ? (
              <AnkiRichCard
                card={card.rich}
                revealed={revealed}
                media={store.readCardMedia}
                dark={dark}
                onReady={setRichReady}
                onReveal={() => { if (available && !revealed) reveal(); }}
                headerShownInTopBar={Boolean(plainIoHeader)}
              />
            ) : (
              <div
                className={
                  revealed
                    ? 'flex flex-col gap-3 flex-1 min-h-0 lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-3 lg:items-stretch'
                    : 'flex flex-col gap-3 flex-1 min-h-0'
                }
              >
                <div
                  className={
                    revealed
                      ? 'anki-primary-canvas rounded-2xl p-4 sm:p-6 min-w-0 min-h-0 lg:overflow-y-auto flex flex-col'
                      : 'anki-primary-canvas rounded-2xl p-4 sm:p-7 min-w-0 min-h-0 lg:overflow-y-auto flex flex-col flex-1 w-full max-w-3xl mx-auto'
                  }
                >
                  <p className="my-auto whitespace-pre-wrap break-words text-lg leading-relaxed" dir="auto">
                    {card.prompt}
                  </p>
                </div>
                {revealed && (
                  <aside
                    data-anki-side-scroll
                    aria-label="الإجابة والشرح"
                    className="anki-side-panel rounded-2xl p-3 sm:p-4 min-w-0 min-h-0 lg:overflow-y-auto"
                  >
                    <div className="anki-side-answer-card rounded-xl p-3.5 space-y-1.5">
                      <div className="text-[11px] font-bold tracking-wider text-[#24684B]" dir="ltr">
                        ANSWER
                      </div>
                      <p
                        className="whitespace-pre-wrap break-words text-base leading-relaxed text-[#1C1917]"
                        dir="auto"
                        data-testid="anki-card-extra"
                      >
                        {card.answer}
                      </p>
                    </div>
                  </aside>
                )}
              </div>
            )
          ) : (
            <div className="anki-primary-canvas rounded-2xl p-5 sm:p-7 flex-1 flex flex-col items-center justify-center text-center space-y-3 max-w-xl mx-auto">
              <p className="text-sm sm:text-base">
                {card.kind === 'image-occlusion'
                  ? 'بطاقة إخفاء الصور. راجعها في تطبيق أنكي.'
                  : 'محتوى هذه البطاقة يحتاج تطبيق أنكي لعرضه.'}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <a href="anki://" className={button}>فتح AnkiMobile</a>
                <button className={button} onClick={skip}>تخطّي البطاقة</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Pinned Compact Bottom Rating Bar (shrink-0) */}
      {(card.rich || available) && !editing && (
        <div
          data-anki-review-dock
          data-testid="anki-review-dock"
          className="anki-stage-footer shrink-0 sticky bottom-2 z-20 mx-3 mb-3 rounded-2xl py-2.5 px-3 lg:static lg:mx-0 lg:mb-0 lg:rounded-none lg:py-2.5 lg:px-4"
        >
          {!revealed ? (
            <div className="flex items-center justify-center">
              <button
                type="button"
                className="anki-v3-btn anki-v3-btn-primary w-full sm:w-auto sm:min-w-[260px] !min-h-11 !px-6 !text-sm gap-2.5"
                disabled={!available}
                data-testid="anki-show-answer-btn"
                onClick={reveal}
              >
                <span>إظهار الإجابة</span>
                <kbd className="anki-kbd-on-primary hidden sm:inline-flex">
                  Space
                </kbd>
              </button>
            </div>
          ) : (
            <AnkiRatingButtons
              intervals={ratingIntervals}
              disabled={saving || !available}
              onRate={rate}
            />
          )}
        </div>
      )}
      {editing && card.ioEdit && (
        <div className="p-4 sm:p-5">
          <Suspense fallback={<p className="text-sm">جارٍ تحميل محرّر إخفاء الصور…</p>}>
            <AnkiIoEditor
              mode="edit"
              media={store.readCardMedia}
              modelFields={card.ioEdit.modelFields}
              initialImageName={card.ioEdit.imageName}
              initialOcclusion={card.ioEdit.occlusion}
              initialFields={card.ioEdit.fields}
              onCancel={() => setEditing(false)}
              onSave={async payload => {
                await store.editIoNote(card, payload.occlusion, payload.changedFields);
                setEditing(false);
              }}
            />
          </Suspense>
        </div>
      )}
      {editing && !card.ioEdit && (
        <form className="grid gap-3 p-4 sm:p-5" onSubmit={event => {
          event.preventDefault();
          if (inFlight.current) return;
          inFlight.current = true;
          setSaving(true);
          run(async () => {
            try {
              await store.editCard(card, draft, attachments, removed);
              setEditing(false);
            } finally {
              inFlight.current = false;
              setSaving(false);
            }
          });
        }}>
          <label className="flex items-center gap-2 text-sm">
            <input data-testid="anki-original-image" type="checkbox" checked={original} disabled={saving}
              onChange={event => setOriginal(event.target.checked)} />
            الاحتفاظ بالجودة الأصلية للصورة
          </label>
          {card.editFields?.map(field => <div key={field.name} className="grid gap-2">
            {field.attachmentOnly ? <p className="text-sm" dir="auto">{field.name} · إرفاق الصور متاح</p> : <Field label={field.name}>
              <textarea className={input} dir="auto" rows={3} value={draft[field.name]} disabled={saving}
                onChange={event => setDraft({ ...draft, [field.name]: event.target.value })} />
            </Field>}
            <Field label="إرفاق صورة">
              <input type="file" accept="image/*" className={input} disabled={saving} data-testid={'anki-attach-' + field.name}
                onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file || inFlight.current) return;
                  inFlight.current = true;
                  setSaving(true);
                  run(async () => {
                    try {
                      const item = await prepareAttachment(file, original);
                      setAttachments(current => ({
                        ...current, [field.name]: [...(current[field.name] ?? []).filter(old => old.id !== item.id), item],
                      }));
                    } finally { inFlight.current = false; setSaving(false); }
                  });
                }} />
            </Field>
            {[
              ...(field.attachments ?? []).filter(item => !removed[field.name]?.includes(item.id) &&
                !attachments[field.name]?.some(added => added.id === item.id)),
              ...attachments[field.name] ?? [],
            ].map(item => <div className="flex items-center justify-between gap-2 text-sm" key={item.id}>
              <span>صورة مرفقة · {Math.ceil(item.size / 1024)} كيلوبايت</span>
              <button type="button" className={button} disabled={saving} onClick={() => {
                setAttachments(current => ({ ...current, [field.name]: (current[field.name] ?? []).filter(file => file.id !== item.id) }));
                setRemoved(current => ({ ...current, [field.name]: [...current[field.name] ?? [], item.id] }));
              }}>إزالة الصورة</button>
            </div>)}
          </div>)}
          <div className="flex gap-2">
            <button className={primary} disabled={saving}>حفظ التعديل</button>
            <button type="button" className={button} disabled={saving} onClick={() => setEditing(false)}>إلغاء</button>
          </div>
        </form>
      )}
    </section>
  );
}

export function AnkiView({ initialSubTab, initialSettingsSection = 'pc', store, lectures, theme, onJumpToSmle }: Props) {
  const [subTab, setSubTab] = useState(initialSubTab);
  const [settingsSection, setSettingsSection] = useState<AnkiSettingsSection>(initialSettingsSection);
  const [error, setError] = useState('');
  const [skipped, setSkipped] = useState<Set<number>>(() => new Set());
  const [previewCardId, setPreviewCardId] = useState<number>();
  const [previewConflictId, setPreviewConflictId] = useState<string>();
  const [previewOpening, setPreviewOpening] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [deckPickerOpen, setDeckPickerOpen] = useState(false);
  const [addNoteOpen, setAddNoteOpen] = useState(false);
  const [stageEditing, setStageEditing] = useState(false);
  const [dryRunBannerDismissed, setDryRunBannerDismissed] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const [inIframe] = useState(() => isEmbeddedIframe());
  const canAddNote = Boolean(store.collectionId && store.newNoteModels.length > 0);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setSubTab(initialSubTab);
    setFilterOpen(false);
    setDeckPickerOpen(false);
    setAddNoteOpen(false);
  }, [initialSubTab]);
  useEffect(() => {
    setSettingsSection(initialSettingsSection);
  }, [initialSettingsSection]);
  useEffect(() => {
    if (!store.dryRunMode) setDryRunBannerDismissed(false);
  }, [store.dryRunMode]);
  useEffect(() => {
    if (!canAddNote) setAddNoteOpen(false);
  }, [canAddNote]);
  useEffect(() => {
    if (subTab !== 'review' || !canAddNote) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (filterOpen || deckPickerOpen || addNoteOpen || stageEditing) return;
      if (event.key.toLowerCase() === 'a') {
        event.preventDefault();
        setAddNoteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [subTab, canAddNote, filterOpen, deckPickerOpen, addNoteOpen, stageEditing]);
  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(event.target as Node)) {
        setFilterOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setFilterOpen(false);
        filterBtnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [filterOpen]);
  useEffect(() => {
    if (subTab === 'settings' && store.online && !store.previewMode) void store.prepareDrive();
  }, [subTab, store.prepareDrive, store.online, store.previewMode]);
  useEffect(() => {
    setSkipped(new Set());
    setPreviewCardId(undefined);
  }, [store.profileId, store.settings.deck, store.settings.subdecks, store.settings.horizon]);

  const run: Action = task => {
    setError('');
    void task().catch(failure => setError(failure instanceof Error ? failure.message : 'تعذّر إتمام العملية.'));
  };
  const openPreview = () => {
    if (previewOpening) return;
    setPreviewOpening(true);
    setError('');
    void store.enterPreviewMode().then(() => {
      setSkipped(new Set());
      setPreviewCardId(undefined);
      setPreviewConflictId(undefined);
    }).catch(failure => {
      setError(failure instanceof Error ? failure.message : 'تعذّر فتح وضع المعاينة.');
    }).finally(() => setPreviewOpening(false));
  };
  const closePreview = () => {
    setPreviewCardId(undefined);
    setPreviewConflictId(undefined);
    setSkipped(new Set());
    store.exitPreviewMode();
  };
  const openPreviewConflict = () => {
    const id = store.triggerPreviewConflict();
    if (id) setPreviewConflictId(id);
  };
  const pinnedPreviewCard = store.previewMode && previewCardId !== undefined
    ? store.reviewCards.find(card => card.cardId === previewCardId)
    : undefined;
  const active = pinnedPreviewCard ?? store.reviewCards.find(card => !skipped.has(card.cardId));
  const latestReview = store.profileQueue.filter(row => row.event.kind === 'review').at(-1);
  const canUndo = latestReview?.status === 'pending' && !latestReview.submitted && !latestReview.drive;
  const previewConflictRow = store.previewMode && previewConflictId
    ? store.profileQueue.find(row => row.event.id === previewConflictId && row.status === 'conflict')
    : undefined;
  const showEmptyQuickPill = !store.previewMode && store.profiles.length === 0;
  const showHeaderQuickPill = !store.previewMode && inIframe;
  const remainingCount = Math.max(0, store.reviewCards.length - skipped.size);
  const goal = Math.max(1, store.config.dailyCardGoal);
  const progressPct = Math.min(100, Math.max(0, Math.round((store.snapshot.reviewedToday / goal) * 100)));
  const isPcConnected = Boolean(store.snapshot.isLiveConnected || store.listing);
  const deckPickerDecks = store.snapshot.decks.map(item => ({
    deckName: item.deckName,
    dueCount: item.dueCards,
  }));
  const hasActiveProfile = Boolean(store.profileId);
  const deckPickerDueCards = hasActiveProfile ? store.snapshot.dueCards : undefined;
  const deckPickerTotalDue = hasActiveProfile ? store.snapshot.dueCards.length : remainingCount;

  const toggleDryRun = () => {
    setSkipped(new Set());
    if (store.dryRunMode) {
      store.exitDryRunMode();
    } else {
      setDryRunBannerDismissed(false);
      store.enterDryRunMode();
    }
  };

  return (
    <div className="mx-auto max-w-[1160px] pt-2.5 sm:pt-3 pb-20 text-[#1C1917] space-y-2.5" dir="rtl">
      {store.previewMode && (
        <aside
          data-testid="anki-preview-banner"
          role="region"
          aria-label="وضع معاينة البطاقات"
          className="rounded-2xl border border-amber-600/30 bg-amber-50 px-3 py-2 text-amber-950 space-y-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs sm:text-sm font-semibold">وضع المعاينة — لن تتم مزامنة أي بيانات</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className="anki-v3-btn !min-h-8 !py-1 !px-2.5 !text-xs" data-testid="anki-preview-conflict-btn" onClick={openPreviewConflict}>
                معاينة نافذة التعارض
              </button>
              <button type="button" className="anki-v3-btn anki-v3-btn-primary !min-h-8 !py-1 !px-2.5 !text-xs" data-testid="anki-preview-exit-btn" onClick={closePreview}>
                الخروج من وضع المعاينة
              </button>
            </div>
          </div>
          {store.previewNotice && (
            <p role="status" data-testid="anki-preview-notice" className="rounded-xl bg-white/80 px-3 py-1 text-xs font-medium text-amber-900">
              {store.previewNotice}
            </p>
          )}
        </aside>
      )}
      {previewConflictRow && (
        <ConflictResolver row={previewConflictRow} store={store} close={() => setPreviewConflictId(undefined)} />
      )}
      <header className="anki-view-header flex flex-wrap items-center justify-between gap-3 px-1 pb-1">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold leading-tight text-[var(--anki-text)]">مراجعة أنكي</h1>
          <nav className="anki-seg-control" aria-label="أقسام أنكي">
            <button
              type="button"
              className={`anki-seg-btn ${subTab === 'review' ? 'anki-seg-btn-active' : ''}`}
              aria-current={subTab === 'review' ? 'page' : undefined}
              data-testid="anki-subtab-review"
              onClick={() => setSubTab('review')}
            >
              المراجعة
            </button>
            <button
              type="button"
              className={`anki-seg-btn ${subTab === 'settings' ? 'anki-seg-btn-active' : ''}`}
              aria-current={subTab === 'settings' ? 'page' : undefined}
              data-testid="anki-subtab-settings"
              onClick={() => { setFilterOpen(false); setSubTab('settings'); }}
            >
              الإعدادات
            </button>
          </nav>
          {showHeaderQuickPill && (
            <button
              type="button"
              disabled={previewOpening}
              data-testid={showEmptyQuickPill ? 'anki-preview-header-btn' : 'anki-preview-quick-btn'}
              onClick={openPreview}
              className="inline-flex min-h-8 items-center rounded-full border border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)] px-3 py-1 text-xs font-semibold text-[var(--anki-amber)] cursor-pointer disabled:opacity-50"
            >
              تفعيل وضع معاينة البطاقات <bdi dir="ltr" className="ms-1 whitespace-nowrap">(UI Preview Mode)</bdi>
            </button>
          )}
        </div>
        <button
          type="button"
          data-testid="anki-connection-pill"
          onClick={() => {
            setFilterOpen(false);
            setSettingsSection('pc');
            setSubTab('settings');
          }}
          className={`anki-status-pill cursor-pointer transition-opacity hover:opacity-85 ${
            isPcConnected ? 'anki-status-pill-ok' : 'anki-status-pill-muted'
          }`}
        >
          <span className="anki-status-dot" aria-hidden="true" />
          <span>{isPcConnected ? 'متصل بالحاسوب' : 'غير متصل'}</span>
        </button>
      </header>
      {(error || store.snapshot.lastError) && <p role="alert" data-testid="anki-action-error" className="rounded-xl bg-[var(--anki-again-bg)] border border-[var(--anki-again-border)] text-[var(--anki-again)] p-3 text-sm">
        {error || store.snapshot.lastError}
      </p>}
      {store.dryRunMode && store.dryRunNotice && (
        <aside
          role="status"
          data-testid="anki-dry-run-notice"
          className="anki-dry-run-banner rounded-2xl px-3 py-2 flex items-center justify-between gap-2 text-xs sm:text-sm font-medium"
        >
          <span>{store.dryRunNotice}</span>
          {store.clearDryRunNotice && (
            <button
              type="button"
              aria-label="إخفاء التنبيه"
              data-testid="anki-dry-run-notice-dismiss-btn"
              onClick={store.clearDryRunNotice}
              className="anki-dry-run-dismiss-btn inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </aside>
      )}
      {subTab === 'review' ? (
        <>
          {store.previewMode && (
            <nav aria-label="التنقل السريع بين أنواع البطاقات" data-testid="anki-preview-jump-bar"
              className="flex flex-wrap gap-1.5 rounded-2xl border border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] p-1.5">
              {PREVIEW_JUMP_ITEMS.map(item => {
                const isSelected = active?.cardId === item.cardId;
                return (
                  <button
                    key={item.cardId}
                    type="button"
                    data-testid={`anki-preview-jump-${item.cardId}`}
                    aria-pressed={isSelected}
                    className={`inline-flex min-h-8 items-center rounded-full border px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                      isSelected
                        ? 'border-[var(--anki-primary)] bg-[var(--anki-primary)] text-[var(--anki-primary-text)]'
                        : 'border-[var(--anki-border)] bg-[var(--anki-surface)] text-[var(--anki-text)] hover:bg-[var(--anki-surface-inset)]'
                    }`}
                    onClick={() => {
                      setSkipped(current => {
                        if (!current.has(item.cardId)) return current;
                        const next = new Set(current);
                        next.delete(item.cardId);
                        return next;
                      });
                      setPreviewCardId(item.cardId);
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          )}
          <div
            data-testid="anki-progress-strip"
            className="anki-progress-strip flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-3.5 py-2.5 text-xs"
          >
            <span className="shrink-0 font-semibold text-[var(--anki-text)] tabular-nums whitespace-nowrap">
              {store.snapshot.reviewedToday} من {store.config.dailyCardGoal} اليوم
            </span>
            <div
              className="anki-progress-track h-2 min-w-[100px] flex-1 rounded-full overflow-hidden"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPct}
              aria-label="تقدم المراجعة اليومي"
            >
              <div
                className="anki-progress-fill h-full rounded-full transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex shrink-0 items-center gap-2.5 text-[var(--anki-text-muted)] whitespace-nowrap">
              <span
                data-testid="anki-remaining-count"
                className="font-semibold text-[var(--anki-text)] tabular-nums"
              >
                المتبقي {remainingCount}
              </span>
              <span className="text-[var(--anki-border-strong)]" aria-hidden="true">·</span>
              <span>{formatLastSyncedArabic(store.snapshot.lastSyncedAt)}</span>
            </div>
          </div>
          {store.profileId && (
            <div className="space-y-2">
              <div
                data-testid="anki-review-bar"
                className="anki-review-bar flex flex-wrap items-center justify-between gap-2 rounded-2xl px-2.5 py-2 sm:px-3"
              >
                <div className="min-w-0 flex-1 sm:flex-initial">
                  <AnkiDeckPicker
                    value={store.settings.deck}
                    onChange={deck => run(() => store.updateSettings({ deck }))}
                    decks={deckPickerDecks}
                    dueCards={deckPickerDueCards}
                    totalDueCount={deckPickerTotalDue}
                    onOpenChange={setDeckPickerOpen}
                  />
                </div>

                <div className="flex shrink-0 items-center gap-2 ms-auto">
                  {!store.previewMode && (
                    <button
                      type="button"
                      aria-pressed={store.dryRunMode}
                      data-testid="anki-dry-run-toggle-btn"
                      onClick={toggleDryRun}
                      className={`inline-flex h-9 shrink-0 items-center rounded-full px-3 text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                        store.dryRunMode ? 'anki-dry-run-pill anki-dry-run-pill-active' : 'anki-dry-run-pill'
                      }`}
                    >
                      وضع التجربة
                    </button>
                  )}

                  <div className="relative shrink-0" ref={filterPopoverRef}>
                    <button
                      ref={filterBtnRef}
                      type="button"
                      data-testid="anki-filter-btn"
                      aria-haspopup="dialog"
                      aria-expanded={filterOpen}
                      onClick={() => setFilterOpen(open => !open)}
                      className={`anki-header-action inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        filterOpen ? 'border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)]' : ''
                      }`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
                      <span>تصفية</span>
                    </button>

                    {filterOpen && (
                      <div
                        role="dialog"
                        aria-label="تصفية المراجعة"
                        data-testid="anki-filter-popover"
                        className="anki-lecture-popover absolute left-0 top-full mt-1.5 z-40 w-72 max-w-[calc(100vw-2rem)] rounded-2xl p-3.5 space-y-3"
                      >
                        {store.profiles.length > 0 && (
                          <Field label="ملف أنكي المحفوظ">
                            <select
                              className="anki-v3-input"
                              data-testid="anki-profile-select"
                              value={store.profileId ?? ''}
                              disabled={store.dryRunMode || store.previewMode}
                              onChange={event => {
                                const id = event.target.value;
                                run(() => store.selectProfile(id));
                              }}
                            >
                              {store.profiles.map(profile => (
                                <option key={profile.profileId} value={profile.profileId}>{profile.profileName}</option>
                              ))}
                            </select>
                          </Field>
                        )}
                        <Field label="الفترة">
                          <select
                            className="anki-v3-input"
                            value={store.settings.horizon}
                            data-testid="anki-horizon-select"
                            onChange={event => run(() => store.updateSettings({ horizon: event.target.value as ReviewHorizon }))}
                          >
                            {Object.entries(horizonOptions).map(([key, label]) => (
                              <option key={key} value={key}>{label}</option>
                            ))}
                          </select>
                        </Field>
                        <label className="flex items-center gap-2 text-sm text-[var(--anki-text)] cursor-pointer">
                          <input
                            type="checkbox"
                            data-testid="anki-subdecks-checkbox"
                            checked={store.settings.subdecks}
                            onChange={event => run(() => store.updateSettings({ subdecks: event.target.checked }))}
                          />
                          عرض المجموعات الفرعية
                        </label>
                        <div className="border-t border-[var(--anki-border)] pt-2.5 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            data-testid="anki-filter-settings-btn"
                            onClick={() => {
                              setFilterOpen(false);
                              setSubTab('settings');
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-inset)] hover:text-[var(--anki-text)] cursor-pointer"
                          >
                            <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>الإعدادات</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFilterOpen(false);
                              filterBtnRef.current?.focus();
                            }}
                            className="inline-flex h-8 items-center rounded-xl px-2.5 text-xs font-semibold text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-inset)] hover:text-[var(--anki-text)] cursor-pointer"
                          >
                            إغلاق
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {store.dryRunMode && !dryRunBannerDismissed && (
                <aside
                  data-testid="anki-dry-run-banner"
                  role="region"
                  aria-label="وضع التجربة"
                  className="anki-dry-run-banner rounded-2xl px-3.5 py-2 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs sm:text-sm font-semibold">
                      وضع التجربة — لا يحفظ: أنت تراجع بطاقاتك الحقيقية في الذاكرة فقط.
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        className="anki-v3-btn anki-v3-btn-primary !min-h-8 !py-1 !px-2.5 !text-xs"
                        data-testid="anki-dry-run-exit-btn"
                        onClick={() => {
                          setSkipped(new Set());
                          store.exitDryRunMode();
                        }}
                      >
                        الخروج
                      </button>
                      <button
                        type="button"
                        aria-label="إخفاء الشريط"
                        data-testid="anki-dry-run-dismiss-btn"
                        onClick={() => setDryRunBannerDismissed(true)}
                        className="anki-dry-run-dismiss-btn inline-flex h-8 w-8 items-center justify-center rounded-xl cursor-pointer"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </aside>
              )}
            </div>
          )}
          {active ? <ReviewStage key={[store.profileId, active.cardId, active.previousReviewId, active.baseRevision.card, active.baseRevision.note].join('/')}
            card={active} store={store} lectures={lectures} run={run} dark={theme === 'dark'} canUndo={canUndo}
            shortcutsDisabled={filterOpen || deckPickerOpen || addNoteOpen}
            onNotify={showToast}
            onEditingChange={setStageEditing}
            skip={() => {
              if (previewCardId === active.cardId) setPreviewCardId(undefined);
              setSkipped(current => new Set([...current, active.cardId]));
              showToast('تم تخطي البطاقة');
            }} />
            : <section className={panel}>
              <p>{store.profileId ? 'لا توجد بطاقات متبقية ضمن النطاق المحدد.' : 'نزّل بطاقاتك من الحاسوب لبدء المراجعة دون اتصال.'}</p>
              <div className="flex flex-wrap gap-2">
                <button className={button} onClick={() => setSubTab('settings')}>إعداد التنزيل</button>
                {skipped.size > 0 && <button className={button} onClick={() => setSkipped(new Set())}>عرض البطاقات المتخطّاة</button>}
                {showEmptyQuickPill && (
                  <button
                    type="button"
                    disabled={previewOpening}
                    data-testid="anki-preview-quick-btn"
                    onClick={openPreview}
                    className="inline-flex min-h-10 items-center justify-center rounded-full border border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)] px-4 py-2 text-sm font-semibold text-[var(--anki-amber)] cursor-pointer disabled:opacity-50"
                  >
                    <span>تفعيل وضع معاينة البطاقات <bdi dir="ltr" className="whitespace-nowrap">(UI Preview Mode)</bdi></span>
                  </button>
                )}
              </div>
            </section>}
          <div
            data-testid="anki-below-card-bar"
            className="flex flex-wrap items-center justify-between gap-2 px-1 pt-0.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              {canAddNote && (
                <button
                  type="button"
                  data-testid="anki-open-add-note-btn"
                  onClick={() => setAddNoteOpen(true)}
                  className="anki-v3-btn !min-h-9 !px-3 gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>إضافة ملاحظة</span>
                  <kbd className="anki-kbd hidden sm:inline-flex">A</kbd>
                </button>
              )}
              <button
                type="button"
                data-testid="anki-undo-review"
                disabled={!canUndo}
                onClick={() => run(async () => {
                  await store.undoReview();
                  showToast('تم التراجع عن آخر تقييم');
                })}
                className="anki-v3-btn !min-h-9 !px-3 gap-1.5"
              >
                <Undo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>تراجع</span>
                <kbd className="anki-kbd hidden sm:inline-flex">Z</kbd>
              </button>
            </div>
            <a
              href="anki://"
              data-testid="anki-open-mobile-link"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-inset)] hover:text-[var(--anki-text)] transition-colors whitespace-nowrap"
            >
              <span>فتح AnkiMobile</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </a>
          </div>
          {canAddNote && (
            <AnkiAddNoteModal
              key={store.profileId}
              open={addNoteOpen}
              onClose={() => setAddNoteOpen(false)}
              store={store}
              run={run}
              onSaved={showToast}
            />
          )}
        </>
      ) : (
        <AnkiSettingsView
          store={store}
          run={run}
          section={settingsSection}
          onSectionChange={setSettingsSection}
          previewOpening={previewOpening}
          onOpenPreview={openPreview}
          onClosePreview={closePreview}
          onJumpToSmle={onJumpToSmle}
        />
      )}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="anki-toast"
          className="anki-toast fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] max-w-[calc(100vw-2rem)] rounded-full px-4 py-2 text-center text-xs sm:text-sm font-semibold pointer-events-none"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
