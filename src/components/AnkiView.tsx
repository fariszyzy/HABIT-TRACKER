import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Flag, KeyRound, Link2, Search, Settings, SlidersHorizontal, SquarePen, Undo2, X } from 'lucide-react';
import type { useAnkiStore } from '../hooks/useAnkiStore';
import { DEFAULT_PROFILE_SETTINGS, type ProfileSettings } from '../lib/ankiDb';
import { formatLastSyncedArabic, stripAnkiHtml } from '../lib/ankiCloze';
import type { AnkiEase, AnkiReviewCard, LocalMedia, QueuedEvent, ReviewHorizon } from '../types/anki';
import type { LectureTopic } from '../types/smle';
import { AnkiDailyCard } from './AnkiDailyCard';
import { AnkiRichCard } from './AnkiRichCard';
import { prepareAttachment } from '../lib/ankiMedia';

const AnkiIoEditor = lazy(() => import('./AnkiIoEditor').then(m => ({ default: m.AnkiIoEditor })));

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
  if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return true;
  if (!(target instanceof Element)) return false;
  if (target.closest('dialog')) return true;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (target as HTMLElement).isContentEditable;
};

export type AnkiSubTab = 'review' | 'settings';
type Store = ReturnType<typeof useAnkiStore>;
type Action = (task: () => Promise<unknown>) => void;

interface Props {
  initialSubTab: AnkiSubTab;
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

function Selection({
  decks, deckLabels, value, change, prefix,
}: {
  decks: string[];
  deckLabels?: Record<string, string>;
  value: ProfileSettings;
  change: (change: Partial<ProfileSettings>) => void;
  prefix: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="المجموعة">
        <select className={input} value={value.deck} data-testid={prefix + '-deck-select'} onChange={event => change({ deck: event.target.value })}>
          <option value="">كل المجموعات</option>
          {decks.map(deck => <option key={deck} value={deck}>{deckLabels?.[deck] ?? deck}</option>)}
        </select>
      </Field>
      <Field label="الفترة">
        <select className={input} value={value.horizon} data-testid={prefix + '-horizon-select'} onChange={event => change({ horizon: event.target.value as ReviewHorizon })}>
          {Object.entries(horizonOptions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" checked={value.subdecks} onChange={event => change({ subdecks: event.target.checked })} />
        عرض المجموعات الفرعية
      </label>
    </div>
  );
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

function ReviewStage({ card, store, lectures, run, skip, dark, canUndo, shortcutsDisabled }: {
  card: AnkiReviewCard; store: Store; lectures: LectureTopic[]; run: Action; skip: () => void; dark: boolean; canUndo: boolean; shortcutsDisabled?: boolean;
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
    run(async () => {
      try {
        await store.answerCard(card, rating, Math.max(0, Math.round(performance.now() - start.current)));
      } finally {
        inFlight.current = false;
        setSaving(false);
      }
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
        run(() => store.toggleFlagCard(card.cardId, !card.flagged));
      } else if (key === 's') {
        event.preventDefault();
        skip();
      } else if (key === 'e' && revealed && canEdit) {
        event.preventDefault();
        startEdit();
      } else if (key === 'z' && canUndo) {
        event.preventDefault();
        run(store.undoReview);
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
              className="hidden md:inline-flex items-center gap-1 max-w-[220px] shrink-0 rounded-full bg-[#F4EFE7] border border-[#1C1917]/[0.07] px-2.5 py-0.5 text-[11px] font-medium text-[#57534E]"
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
                    <Search className="w-3.5 h-3.5 text-[#78716C] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                    <input
                      type="search"
                      value={lectureSearch}
                      onChange={event => setLectureSearch(event.target.value)}
                      placeholder="ابحث عن محاضرة..."
                      aria-label="ابحث عن محاضرة"
                      className="w-full h-8 pr-8 pl-2.5 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 text-xs text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#A68460]"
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
                        ? 'bg-[#F4EFE7] font-semibold text-[#1C1917]'
                        : 'text-[#57534E] hover:bg-[#FAF8F4]'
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
                            ? 'bg-[#F4EFE7] font-semibold text-[#1C1917]'
                            : 'text-[#1C1917] hover:bg-[#FAF8F4]'
                        }`}
                      >
                        <span className="truncate" dir="auto">{lecture.title}</span>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0 text-[#A68460]" aria-hidden="true" />}
                      </button>
                    );
                  })}
                  {lectures.length === 0 && (
                    <p className="px-2.5 py-2 text-xs text-[#78716C]">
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
            onClick={() => run(() => store.toggleFlagCard(card.cardId, !card.flagged))}
          >
            <Flag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{card.flagged ? 'إزالة العلامة' : 'علامة'}</span>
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
          className="anki-stage-footer shrink-0 sticky bottom-2 z-20 mx-3 mb-3 rounded-2xl py-2 px-3 lg:static lg:mx-0 lg:mb-0 lg:rounded-none lg:py-2 lg:px-4"
        >
          {!revealed ? (
            <div className="flex items-center justify-center gap-2.5">
              <button
                type="button"
                className={primary + ' flex-1 sm:flex-initial sm:min-w-[220px] min-h-10 gap-2'}
                disabled={!available}
                data-testid="anki-show-answer-btn"
                onClick={reveal}
              >
                <span>إظهار الإجابة</span>
                <kbd className="hidden sm:inline-flex items-center rounded-md bg-white/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white/90">
                  Space
                </kbd>
              </button>
              <button
                type="button"
                className={button + ' min-h-10 shrink-0'}
                data-testid="anki-skip-card"
                onClick={skip}
              >
                تخطّي البطاقة
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <div className="grid flex-1 grid-cols-4 gap-1.5 sm:gap-2" aria-label="تقييم الإجابة">
                {ratings.map(rating => {
                  const intervalLabel = ratingIntervals?.[rating.value];
                  return (
                    <button
                      className={`anki-rate-btn anki-rate-btn-${rating.value} inline-flex flex-col items-center justify-center gap-0.5 px-1.5 sm:px-3 py-1.5 text-xs sm:text-sm cursor-pointer disabled:opacity-50 disabled:cursor-default whitespace-nowrap`}
                      key={rating.value}
                      disabled={saving || !available}
                      data-testid={'anki-rate-' + rating.value}
                      onClick={() => rate(rating.value)}
                    >
                      {intervalLabel && (
                        <span
                          className="text-[11px] font-medium leading-tight opacity-80 tabular-nums"
                          data-testid={'anki-rate-interval-' + rating.value}
                        >
                          {intervalLabel}
                        </span>
                      )}
                      <span>{rating.label}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className={button + ' min-h-11 w-full sm:w-auto shrink-0'}
                data-testid="anki-skip-card"
                onClick={skip}
              >
                تخطّي البطاقة
              </button>
            </div>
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

export interface BridgeDraftState {
  editedUrl: string | undefined;
  token: string;
  editingToken: boolean;
}

export const resetBridgeDraft = (): BridgeDraftState => ({
  editedUrl: undefined,
  token: '',
  editingToken: false,
});

export function nextBridgeDraftAfterConnect(current: BridgeDraftState, ok: boolean): BridgeDraftState {
  return ok ? { ...current, editedUrl: undefined, editingToken: false } : current;
}

function BridgeSettings({ store, run }: { store: Store; run: Action }) {
  const [editedUrl, setEditedUrl] = useState<string>();
  const [token, setToken] = useState('');
  const [editingToken, setEditingToken] = useState(false);
  const [selection, setSelection] = useState<ProfileSettings>(DEFAULT_PROFILE_SETTINGS);
  const [includeMedia, setIncludeMedia] = useState(true);
  const syncing = store.snapshot.status === 'syncing';
  const url = editedUrl ?? store.config.url;
  const listing = store.listing;
  const showCompactSaved = store.hasSavedToken && !store.previewMode && !editingToken;

  const resetDraft = () => {
    const next = resetBridgeDraft();
    setEditedUrl(next.editedUrl);
    setToken(next.token);
    setEditingToken(next.editingToken);
  };

  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">تنزيل البطاقات من الحاسوب</h2>
        {showCompactSaved && (
          <span
            data-testid="anki-saved-token-indicator"
            className="anki-saved-token-pill inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap"
          >
            <KeyRound className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{listing ? 'متصل · الرمز محفوظ' : 'الرمز محفوظ محلياً'}</span>
          </span>
        )}
      </div>

      {showCompactSaved ? (
        <div className="space-y-2.5">
          <p className="text-xs text-[#78716C] break-all" dir="ltr">{url}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={button} data-testid="anki-reconnect-bridge-btn"
              disabled={syncing || store.dryRunMode} onClick={() => run(store.reconnectBridge)}>
              إعادة الاتصال
            </button>
            <button type="button" className={button} data-testid="anki-change-token-btn"
              disabled={syncing || store.dryRunMode} onClick={() => { setToken(''); setEditingToken(true); }}>
              تغيير الرمز
            </button>
            <button type="button" className={button} data-testid="anki-forget-token-btn"
              disabled={syncing || store.dryRunMode} onClick={() => run(async () => {
                await store.forgetBridgeToken();
                resetDraft();
              })}>
              نسيان الرمز
            </button>
          </div>
          {store.bridgeNotice && (
            <p role="status" className="text-xs text-[#78716C]" data-testid="anki-bridge-notice">
              {store.bridgeNotice}
            </p>
          )}
        </div>
      ) : (
        <form className="grid gap-3" onSubmit={event => {
          event.preventDefault();
          const suppliedToken = token;
          setToken('');
          run(async () => {
            const ok = await store.connectBridge(url, suppliedToken, store.config.rememberBridgeToken);
            const next = nextBridgeDraftAfterConnect({ editedUrl, token: '', editingToken }, ok);
            setEditedUrl(next.editedUrl);
            setEditingToken(next.editingToken);
          });
        }}>
          <Field label="عنوان الجسر">
            <input dir="ltr" className={input} value={url} type="url" required data-testid="anki-bridge-url-input" onChange={event => {
              setEditedUrl(event.target.value);
              setToken('');
              store.disconnectBridge();
            }} disabled={syncing} />
          </Field>
          <Field label="رمز الجهاز">
            <input dir="ltr" className={input} type="password" required={!store.previewMode && !store.hasSavedToken} autoComplete="off"
              value={token} disabled={syncing}
              placeholder={store.hasSavedToken && !store.previewMode ? 'محفوظ محلياً — أدخل رمزاً جديداً أو اتركه فارغاً' : undefined}
              data-testid="anki-bridge-key-input" onChange={event => setToken(event.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={store.config.rememberBridgeToken}
              disabled={syncing || store.previewMode}
              data-testid="anki-remember-token-toggle"
              onChange={event => {
                const checked = event.target.checked;
                run(() => store.updateConfig({ rememberBridgeToken: checked }));
              }}
            />
            تذكّر رمز الجهاز محلياً على هذا الجهاز فقط
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button className={button} data-testid="anki-test-connection-btn"
              disabled={syncing || (!store.previewMode && !token.trim() && !store.hasSavedToken)}>
              اتصال وعرض المجموعات
            </button>
            {store.hasSavedToken && !store.previewMode && (
              <button type="button" className={button} disabled={syncing} onClick={resetDraft}>
                إلغاء
              </button>
            )}
          </div>
          {store.hasSavedToken && !store.previewMode && (
            <p className="text-xs text-[#78716C]" data-testid="anki-saved-token-indicator">
              الرمز محفوظ محلياً على هذا الجهاز (لا يُرسل إلى السحابة أو النسخ الاحتياطية).
            </p>
          )}
          {store.bridgeNotice && !store.previewMode && (
            <p role="status" className="text-xs text-[#78716C]" data-testid="anki-bridge-notice">
              {store.bridgeNotice}
            </p>
          )}
        </form>
      )}
      {listing && (
        <div className="grid gap-3 border-t border-[#1C1917]/10 pt-4">
          <p className="text-sm" dir="auto">{listing.profileName}</p>
          <Selection
            decks={listing.decks.map(deck => deck.name).sort()}
            deckLabels={Object.fromEntries(listing.decks.map(deck => [
              deck.name,
              typeof deck.activeCount === 'number'
                ? `${deck.name} (${deck.activeCount.toLocaleString('en-US')} نشطة)`
                : deck.name,
            ]))}
            value={selection}
            change={changes => setSelection(current => ({ ...current, ...changes }))}
            prefix="anki-download"
          />
          {(() => {
            const chosen = selection.deck ? listing.decks.find(deck => deck.name === selection.deck) : undefined;
            const active = chosen?.activeCount ?? listing.summary?.activeCards;
            const suspended = chosen?.suspendedCount ?? listing.summary?.suspendedCards;
            const total = chosen?.totalCount ?? listing.summary?.totalCards;
            if (typeof active !== 'number' || typeof suspended !== 'number' || typeof total !== 'number') return null;
            return (
              <p className="text-xs text-[#78716C]" data-testid="anki-active-count-summary">
                البطاقات النشطة فقط: <strong className="font-semibold text-[#1C1917]">{active.toLocaleString('en-US')}</strong> نشطة
                {' · '}موقوفة مستبعدة: {suspended.toLocaleString('en-US')}
                {' · '}الإجمالي: {total.toLocaleString('en-US')}
              </p>
            );
          })()}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={includeMedia} disabled={syncing} onChange={event => setIncludeMedia(event.target.checked)} />
            تنزيل الصور والوسائط لهذا النطاق
          </label>
          <button className={primary + ' justify-self-start'} disabled={syncing} onClick={() => run(() => store.syncWithAnkiDesktop(selection, includeMedia))}>
            تنزيل للمراجعة دون اتصال
          </button>
        </div>
      )}
      {syncing && <p role="status" className="text-sm">{store.progress
        ? (store.progress.media ? 'الوسائط المفحوصة ' : 'البطاقات المنزّلة ') + store.progress.loaded + ' / ' + store.progress.total
        : 'جارٍ قراءة أنكي…'}</p>}
      <p className="text-sm text-[#78716C]">{formatLastSyncedArabic(store.snapshot.lastSyncedAt)}</p>
      {store.mediaMessage && <p className="text-sm" role="status">{store.mediaMessage}</p>}
      <p className="text-sm">وسائط الحاسوب المحفوظة {store.mediaUsage.files} · {(store.mediaUsage.bytes / 1048576).toFixed(1)} ميغابايت</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={syncing || !store.mediaUsage.files}
          onClick={() => run(store.clearLibraryMedia)}>إخلاء وسائط مكتبة الحاسوب</button>
        {listing?.syncWriteEnabled && <button type="button" className={primary} data-testid="anki-sync-changes"
          disabled={syncing || listing.profileId !== store.profileId || listing.collectionId !== store.collectionId}
          onClick={() => run(store.syncChanges)}>مزامنة التغييرات مع الحاسوب</button>}
      </div>
      {listing && !listing.syncWriteEnabled && <p className="text-sm">اتصال الحاسوب للقراءة فقط. يمكنك نسخ التغييرات إلى Drive أو تصديرها.</p>}
      {listing?.syncWriteEnabled && listing.drivePoller && (
        <div className="grid gap-2 border-t border-[#1C1917]/10 pt-3 text-sm" data-testid="anki-drive-poller-status">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>دمج Drive التلقائي: {listing.drivePoller.running ? 'نشط' : 'متوقف'}</span>
            <button type="button" className={button} data-testid="anki-drive-ingest-btn" disabled={syncing}
              onClick={() => run(store.triggerDriveIngest)}>دمج نسخ Drive الآن</button>
          </div>
          <p className="text-xs text-[#78716C]">
            مؤرشفة: {listing.drivePoller.archivedBatches} · معلّقة: {listing.drivePoller.heldBatches}
            {listing.drivePoller.lastSuccessAt ? ' · آخر دمج: ' + formatLastSyncedArabic(listing.drivePoller.lastSuccessAt) : ''}
          </p>
          {listing.drivePoller.lastError && <p role="alert" className="text-xs text-red-700">آخر خطأ في دمج Drive: {listing.drivePoller.lastError}</p>}
        </div>
      )}
    </section>
  );
}

const conflictLabels: Record<string, string> = {
  overlapping_fields: 'تعديلان على الحقل نفسه',
  intervening_review_or_schedule: 'تغيّر موعد البطاقة أو تمت مراجعتها على جهاز آخر',
  intervening_note_edit: 'تغيّر نص البطاقة على جهاز آخر',
  note_deleted: 'حُذفت الملاحظة على الحاسوب',
  card_deleted_or_moved: 'حُذفت البطاقة أو نُقلت',
  previous_review_unresolved: 'المراجعة السابقة تحتاج إلى حل',
};

function ConflictResolver({ row, store, close }: { row: QueuedEvent; store: Store; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fields = row.conflict?.details?.fields;
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function resolve(useOffline?: string[]) {
    setSaving(true);
    setError('');
    try {
      await store.resolveConflict(row, useOffline);
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّر حفظ الحل.');
    } finally { setSaving(false); }
  }

  const nonInterleaved = row.event.kind === 'note-edit' && fields ? Object.keys(row.event.fields)
    .filter(name => !(name in fields) && row.event.kind === 'note-edit' && row.event.fields[name] !== row.event.baseFields?.[name]) : [];
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!saving) close(); }}
    aria-labelledby="anki-conflict-title" data-testid="anki-conflict-resolver"
    className="m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-xl overflow-auto rounded-2xl bg-[#FAF8F4] p-4 text-[#1C1917] backdrop:bg-black/50">
    <div className="space-y-4">
      <h3 id="anki-conflict-title" className="font-display text-lg font-bold">
        {conflictLabels[row.conflict?.reason ?? ''] ?? 'تغيير يحتاج إلى مراجعة'}
      </h3>
      {fields ? Object.entries(fields).map(([name, values]) => <fieldset className="grid min-w-0 gap-2 rounded-xl border p-3" key={name}>
        <legend className="px-1 font-semibold" dir="auto">{name}</legend>
        <dl className="space-y-2 break-words text-sm">
          <dt>نسخة الحاسوب</dt><dd className="whitespace-pre-wrap rounded bg-white p-2 [overflow-wrap:anywhere]" dir="auto">{values.pc}</dd>
          <dt>التعديل المحلي</dt><dd className="whitespace-pre-wrap rounded bg-white p-2 [overflow-wrap:anywhere]" dir="auto">{values.offline}</dd>
        </dl>
        <label className="flex gap-2 text-sm"><input type="checkbox" disabled={saving} checked={chosen.includes(name)}
          onChange={event => setChosen(items => event.target.checked ? [...items, name] : items.filter(item => item !== name))} />
          اختيار التعديل المحلي لهذا الحقل</label>
      </fieldset>) : <p className="text-sm">احتفظ بنسخة الحاسوب. يتوفر التغيير المحلي في ملف التصدير.</p>}
      {error && <p role="alert" className="text-sm">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {fields && <button className={primary} disabled={saving || !chosen.length && !nonInterleaved.length}
          data-testid="anki-conflict-apply" onClick={() => void resolve([...chosen, ...nonInterleaved])}>حفظ الاختيارات للمزامنة</button>}
        <button className={button} disabled={saving} data-testid="anki-conflict-keep-pc" onClick={() => void resolve()}>الاحتفاظ بنسخة الحاسوب</button>
        <button className={button} disabled={saving} onClick={close}>إغلاق</button>
      </div>
    </div>
  </dialog>;
}

function ConflictQueue({ store }: { store: Store }) {
  const [active, setActive] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = store.profileQueue.filter(row => row.status === 'conflict');
  const next = pending.find(row => row.event.id === active);
  if (pending.length === 0) {
    return (
      <section className="card-editorial rounded-3xl px-4 py-3 sm:px-6 sm:py-3.5 flex items-center justify-between gap-3 min-w-0" data-testid="anki-conflict-queue">
        <h2 tabIndex={-1} ref={heading} className="font-display text-sm sm:text-base font-semibold">تعارضات المزامنة (0)</h2>
        <p className="text-xs sm:text-sm text-[#78716C]">لا توجد تعارضات</p>
      </section>
    );
  }
  return <section className={panel} data-testid="anki-conflict-queue">
    <h2 tabIndex={-1} ref={heading} className="font-display text-lg font-semibold">تعارضات المزامنة ({pending.length})</h2>
    {pending.map(row => <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2" key={row.event.id}>
      <p className="text-sm">{conflictLabels[row.conflict?.reason ?? ''] ?? 'تغيير يحتاج إلى مراجعة'}</p>
      <button className={button} onClick={event => { opener.current = event.currentTarget; setActive(row.event.id); }}>عرض التعارض</button>
    </div>)}
    {next && <ConflictResolver row={next} store={store} close={() => {
      setActive(undefined);
      requestAnimationFrame(() => { (opener.current?.isConnected ? opener.current : heading.current)?.focus(); });
    }} />}
  </section>;
}

function NewNote({ store, run }: { store: Store; run: Action }) {
  const [modelId, setModelId] = useState(() => store.newNoteModels[0]?.id);
  const [deckId, setDeckId] = useState(() => store.noteDecks[0]?.id);
  const [saved, setSaved] = useState(false);
  const [ioEditorKey, setIoEditorKey] = useState(0);
  const model = store.newNoteModels.find(available => available.id === modelId);
  const isIoModel = model?.name === 'Image Occlusion';
  return <details className={panel}>
    <summary className="cursor-pointer font-display text-lg font-semibold">إضافة ملاحظة</summary>
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="القالب"><select className={input} value={modelId} data-testid="anki-new-note-model"
          onChange={event => { setModelId(Number(event.target.value)); setSaved(false); }}>
          {store.newNoteModels.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
        </select></Field>
        {!isIoModel && (
          <Field label="المجموعة"><select className={input} value={deckId} onChange={event => setDeckId(Number(event.target.value))}>
            {store.noteDecks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
          </select></Field>
        )}
      </div>
      {isIoModel && model ? (
        <div className="space-y-3" data-testid="anki-new-io-note">
          <Suspense fallback={<p className="text-sm">جارٍ تحميل محرّر إخفاء الصور…</p>}>
            <AnkiIoEditor
              key={`${model.id}-${ioEditorKey}`}
              mode="create"
              media={store.readCardMedia}
              decks={store.noteDecks.map(d => ({ id: d.id, name: d.name }))}
              defaultDeckId={deckId}
              modelFields={model.fields}
              onSave={async payload => {
                if (!payload.deckId || !payload.image) throw new Error('اختر مجموعة وأرفق صورة.');
                setSaved(false);
                await store.createIoNote(
                  model.id, payload.deckId, payload.image, payload.occlusion, payload.fields, payload.ordinals,
                );
                setIoEditorKey(k => k + 1);
                setSaved(true);
              }}
            />
          </Suspense>
          {saved && <p role="status" className="text-sm">تم حفظ بطاقة إخفاء الصور محلياً. تظهر بطاقاتها بعد المزامنة.</p>}
        </div>
      ) : (
        <form className="grid gap-3" data-testid="anki-new-note" onSubmit={event => {
          event.preventDefault();
          if (!model || !deckId) return;
          const form = event.currentTarget;
          const data = new FormData(form);
          setSaved(false);
          run(async () => {
            await store.createNote(model.id, deckId, Object.fromEntries(model.fields.map(name => [name, String(data.get(name) ?? '')])));
            form.reset();
            setSaved(true);
          });
        }}>
          {model?.fields.map((name, index) => <Field label={name} key={model.id + name}>
            <textarea name={name} dir="auto" className={input} rows={3} required={index === 0} />
          </Field>)}
          {model?.name === 'Cloze' && <p className="text-sm">استخدم <bdi dir="ltr">{'{{c1::النص المخفي}}'}</bdi> لإخفاء جزء من النص.</p>}
          <button className={primary + ' justify-self-start'}>إضافة إلى قائمة المزامنة</button>
          {saved && <p role="status" className="text-sm">تم حفظ الملاحظة محلياً. تظهر بطاقاتها بعد المزامنة.</p>}
        </form>
      )}
    </div>
  </details>;
}

export function AnkiView({ initialSubTab, store, lectures, theme, onToggleTheme, onJumpToSmle }: Props) {
  const [subTab, setSubTab] = useState(initialSubTab);
  const [error, setError] = useState('');
  const [skipped, setSkipped] = useState<Set<number>>(() => new Set());
  const [specialtyDeck, setSpecialtyDeck] = useState('');
  const [previewCardId, setPreviewCardId] = useState<number>();
  const [previewConflictId, setPreviewConflictId] = useState<string>();
  const [previewOpening, setPreviewOpening] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [dryRunBannerDismissed, setDryRunBannerDismissed] = useState(false);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const [inIframe] = useState(() => isEmbeddedIframe());
  useEffect(() => {
    setSubTab(initialSubTab);
    setFilterOpen(false);
  }, [initialSubTab]);
  useEffect(() => {
    if (!store.dryRunMode) setDryRunBannerDismissed(false);
  }, [store.dryRunMode]);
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
  const deck = store.snapshot.decks.find(item => item.deckName === specialtyDeck);
  const latestReview = store.profileQueue.filter(row => row.event.kind === 'review').at(-1);
  const canUndo = latestReview?.status === 'pending' && !latestReview.submitted && !latestReview.drive;
  const previewConflictRow = store.previewMode && previewConflictId
    ? store.profileQueue.find(row => row.event.id === previewConflictId && row.status === 'conflict')
    : undefined;
  const showEmptyQuickPill = !store.previewMode && store.profiles.length === 0;
  const showHeaderQuickPill = !store.previewMode && inIframe;
  const remainingCount = Math.max(0, store.reviewCards.length - skipped.size);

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
              <button type="button" className={button + ' !min-h-8 !py-1 !px-2.5 !text-xs'} data-testid="anki-preview-conflict-btn" onClick={openPreviewConflict}>
                معاينة نافذة التعارض
              </button>
              <button type="button" className={primary + ' !min-h-8 !py-1 !px-2.5 !text-xs'} data-testid="anki-preview-exit-btn" onClick={closePreview}>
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
      <header className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold leading-tight">مراجعة أنكي</h1>
          {showHeaderQuickPill && (
            <button
              type="button"
              disabled={previewOpening}
              data-testid={showEmptyQuickPill ? 'anki-preview-header-btn' : 'anki-preview-quick-btn'}
              onClick={openPreview}
              className="inline-flex min-h-8 items-center rounded-full border border-amber-700/25 bg-amber-50/90 px-3 py-1 text-xs font-semibold text-amber-900 cursor-pointer disabled:opacity-50"
            >
              تفعيل وضع معاينة البطاقات <bdi dir="ltr" className="ms-1 whitespace-nowrap">(UI Preview Mode)</bdi>
            </button>
          )}
        </div>
        <nav className="flex gap-1.5" aria-label="أقسام أنكي">
          <button className={(subTab === 'review' ? primary : button) + ' !min-h-9 !py-1.5'} data-testid="anki-subtab-review" onClick={() => setSubTab('review')}>المراجعة</button>
          <button className={(subTab === 'settings' ? primary : button) + ' !min-h-9 !py-1.5'} data-testid="anki-subtab-settings" onClick={() => { setFilterOpen(false); setSubTab('settings'); }}>الإعدادات</button>
        </nav>
      </header>
      {(error || store.snapshot.lastError) && <p role="alert" data-testid="anki-action-error" className="rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 p-3 text-sm">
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
              className="flex flex-wrap gap-1.5 rounded-2xl border border-[#1C1917]/10 bg-[#FAF8F4] p-1.5">
              {PREVIEW_JUMP_ITEMS.map(item => {
                const isSelected = active?.cardId === item.cardId;
                return (
                  <button
                    key={item.cardId}
                    type="button"
                    data-testid={`anki-preview-jump-${item.cardId}`}
                    aria-pressed={isSelected}
                    className={`inline-flex min-h-8 items-center rounded-full border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                      isSelected
                        ? 'border-[#292524] bg-[#292524] text-white'
                        : 'border-[#1C1917]/15 bg-white text-[#1C1917]'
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
          {store.profileId && (
            <div className="space-y-2">
              <div
                data-testid="anki-review-bar"
                className="anki-review-bar flex flex-wrap items-center gap-2 rounded-2xl px-2.5 py-2 sm:px-3"
              >
                <select
                  aria-label="المجموعة"
                  data-testid="anki-deck-select"
                  className="anki-review-bar-select h-9 min-w-[140px] flex-1 sm:flex-initial sm:w-[240px] md:w-[260px] rounded-xl px-2.5 text-xs sm:text-sm font-medium truncate"
                  value={store.settings.deck}
                  onChange={event => run(() => store.updateSettings({ deck: event.target.value }))}
                >
                  <option value="">كل المجموعات</option>
                  {store.snapshot.decks.map(item => (
                    <option key={item.deckName} value={item.deckName}>{item.deckName}</option>
                  ))}
                </select>

                <span
                  data-testid="anki-remaining-count"
                  className="inline-flex h-9 shrink-0 items-center rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 px-2.5 text-xs font-semibold text-[#57534E] tabular-nums whitespace-nowrap"
                >
                  المتبقي {remainingCount}
                </span>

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

                {canUndo && (
                  <button
                    type="button"
                    data-testid="anki-undo-review"
                    onClick={() => run(store.undoReview)}
                    className="anki-header-action inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Undo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>تراجع</span>
                  </button>
                )}

                <div className="relative ms-auto shrink-0" ref={filterPopoverRef}>
                  <button
                    ref={filterBtnRef}
                    type="button"
                    data-testid="anki-filter-btn"
                    aria-haspopup="dialog"
                    aria-expanded={filterOpen}
                    onClick={() => setFilterOpen(open => !open)}
                    className={`anki-header-action inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      filterOpen ? 'border-[#A68460] bg-[#F4EFE7]' : ''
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
                            className={input}
                            data-testid="anki-profile-select"
                            value={store.profileId ?? ''}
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
                          className={input}
                          value={store.settings.horizon}
                          data-testid="anki-horizon-select"
                          onChange={event => run(() => store.updateSettings({ horizon: event.target.value as ReviewHorizon }))}
                        >
                          {Object.entries(horizonOptions).map(([key, label]) => (
                            <option key={key} value={key}>{label}</option>
                          ))}
                        </select>
                      </Field>
                      <label className="flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          data-testid="anki-subdecks-checkbox"
                          checked={store.settings.subdecks}
                          onChange={event => run(() => store.updateSettings({ subdecks: event.target.checked }))}
                        />
                        عرض المجموعات الفرعية
                      </label>
                      <div className="border-t border-[#1C1917]/10 pt-2.5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          data-testid="anki-filter-settings-btn"
                          onClick={() => {
                            setFilterOpen(false);
                            setSubTab('settings');
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-[#57534E] hover:bg-[#FAF8F4] hover:text-[#1C1917] cursor-pointer"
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
                          className="inline-flex h-8 items-center rounded-xl px-2.5 text-xs font-semibold text-[#57534E] hover:bg-[#FAF8F4] cursor-pointer"
                        >
                          إغلاق
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {store.dryRunMode && !dryRunBannerDismissed && (
                <aside
                  data-testid="anki-dry-run-banner"
                  role="region"
                  aria-label="وضع التجربة"
                  className="anki-dry-run-banner rounded-2xl px-3 py-2 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs sm:text-sm font-semibold">
                      وضع التجربة — لا يحفظ: أنت تراجع بطاقاتك الحقيقية في الذاكرة فقط.
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        className={primary + ' !min-h-8 !py-1 !px-2.5 !text-xs'}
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
            shortcutsDisabled={filterOpen}
            skip={() => {
              if (previewCardId === active.cardId) setPreviewCardId(undefined);
              setSkipped(current => new Set([...current, active.cardId]));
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
                    className="inline-flex min-h-10 items-center justify-center rounded-full border border-amber-700/25 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 cursor-pointer disabled:opacity-50"
                  >
                    <span>تفعيل وضع معاينة البطاقات <bdi dir="ltr" className="whitespace-nowrap">(UI Preview Mode)</bdi></span>
                  </button>
                )}
              </div>
            </section>}
          <AnkiDailyCard config={store.config} snapshot={store.snapshot} hideReviewCta
            onStartReview={() => setSubTab('review')} onOpenBridgeSettings={() => setSubTab('settings')}
            onSyncNow={() => store.listing ? run(() => store.syncWithAnkiDesktop()) : setSubTab('settings')} />
          {store.collectionId && store.newNoteModels.length > 0 && <NewNote key={store.profileId} store={store} run={run} />}
        </>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2" data-testid="anki-settings-grid">
          {/* Column 1: Connection & Sync */}
          <div className="min-w-0 space-y-4" data-testid="anki-settings-col-1">
            <BridgeSettings store={store} run={run} />
            {store.profiles.length > 1 ? (
              <section className={panel}>
                <Field label="ملف أنكي المحفوظ">
                  <select className={input} value={store.profileId ?? ''} onChange={event => {
                    const id = event.target.value;
                    run(() => store.selectProfile(id));
                  }}>
                    {store.profiles.map(profile => <option key={profile.profileId} value={profile.profileId}>{profile.profileName}</option>)}
                  </select>
                </Field>
              </section>
            ) : store.profiles.length === 1 ? (
              <section className="card-editorial rounded-3xl px-4 py-3 sm:px-6 sm:py-3.5 flex items-center justify-between gap-3 min-w-0">
                <span className="text-sm font-medium text-[#57534E] shrink-0">ملف أنكي المحفوظ</span>
                <select
                  aria-label="ملف أنكي المحفوظ"
                  className="anki-review-bar-select h-9 min-w-0 max-w-[220px] rounded-xl px-2.5 text-sm font-medium"
                  value={store.profileId ?? ''}
                  onChange={event => {
                    const id = event.target.value;
                    run(() => store.selectProfile(id));
                  }}
                >
                  {store.profiles.map(profile => <option key={profile.profileId} value={profile.profileId}>{profile.profileName}</option>)}
                </select>
              </section>
            ) : null}
          </div>

          {/* Column 2: Backup, Preferences & Tools */}
          <div className="min-w-0 space-y-4" data-testid="anki-settings-col-2">
            <section className={panel}>
              <h2 className="font-display text-lg font-semibold">نسخ المراجعات إلى Drive</h2>
              <p className="text-sm text-[#78716C]">في انتظار النسخ {store.queue.pending} · محفوظة بانتظار الدمج {store.queue.backedUp}</p>
              <div className="flex flex-wrap gap-2">
                {store.driveConnected ? <>
                  <button className={primary} disabled={store.driveBusy || !store.queue.pending}
                    onClick={() => run(store.backup)}>{store.driveBusy ? 'جارٍ النسخ…' : 'نسخ الآن'}</button>
                  <button className={button} onClick={store.disconnectDrive}>قطع اتصال Drive</button>
                </> : <button className={primary} disabled={!store.previewMode && (!store.online || store.driveLoading || store.driveConnecting ||
                  !store.driveReady && !store.driveError)}
                  onClick={() => run(store.connectDrive)}>
                  {store.previewMode ? 'ربط Google Drive' :
                    store.driveLoading || store.driveConnecting || store.online && !store.driveReady && !store.driveError ? 'جارٍ الاتصال بـ Drive…' :
                    store.driveError && !store.driveReady ? 'إعادة تحميل تسجيل الدخول' : 'ربط Google Drive'}
                </button>}
              </div>
              {store.driveError && <p role="alert" className="text-sm">{store.driveError}</p>}
              <div className="flex flex-wrap gap-2 border-t border-[#1C1917]/10 pt-4">
                <button className={button} disabled={!store.profileId} onClick={() => run(() => store.exportPending(false))}>تصدير JSON</button>
                <button className={button} disabled={!store.profileId} onClick={() => run(() => store.exportPending(true))}>تصدير ZIP</button>
              </div>
            </section>
            <section className={panel}>
              <h2 className="font-display text-lg font-semibold">تفضيلات المراجعة</h2>
              <form className="flex flex-wrap gap-2 items-end" onSubmit={event => {
                event.preventDefault();
                const goal = Number(new FormData(event.currentTarget).get('goal'));
                run(() => store.updateConfig({ dailyCardGoal: goal }));
              }}>
                <Field label="الهدف اليومي">
                  <input name="goal" className={input} key={store.config.dailyCardGoal}
                    type="number" min={10} max={500} defaultValue={store.config.dailyCardGoal} required />
                </Field>
                <button className={button}>حفظ الهدف</button>
              </form>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={store.config.autoSyncOnOpen} onChange={event => {
                  const checked = event.target.checked;
                  run(() => store.updateConfig({ autoSyncOnOpen: checked }));
                }} /> تحديث النطاق الأخير عند الاتصال
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={store.config.showRatingIntervals}
                  data-testid="anki-show-rating-intervals-toggle"
                  onChange={event => {
                    const checked = event.target.checked;
                    run(() => store.updateConfig({ showRatingIntervals: checked }));
                  }}
                /> عرض أوقات المراجعة على أزرار التقييم
              </label>
              <button className={button} aria-pressed={theme === 'dark'} onClick={onToggleTheme}>المظهر الداكن</button>
            </section>
            {store.profileId && <ConflictQueue key={store.profileId} store={store} />}
            {store.profileId && <section className={panel}>
              <h2 className="font-display text-lg font-semibold">ربط المجموعات بالتخصصات</h2>
              <Field label="المجموعة المحفوظة">
                <select className={input} value={specialtyDeck} onChange={event => setSpecialtyDeck(event.target.value)}>
                  <option value="">اختر مجموعة</option>
                  {store.snapshot.decks.map(item => <option key={item.deckName} value={item.deckName}>{item.deckName}</option>)}
                </select>
              </Field>
              {deck && <form className="grid gap-2" key={deck.deckName} onSubmit={event => {
                event.preventDefault();
                const specialty = String(new FormData(event.currentTarget).get('specialty')).trim();
                run(() => store.updateDeckSpecialty(deck.deckName, specialty || 'Other'));
              }}>
                <Field label="التخصص">
                  <input className={input} dir="auto" name="specialty" defaultValue={deck.specialty} />
                </Field>
                <button className={button + ' justify-self-start'}>حفظ التخصص</button>
              </form>}
              <button className={button} onClick={onJumpToSmle}>الانتقال إلى المحاضرات</button>
            </section>}
            {!store.previewMode && (
              <section className={panel} data-testid="anki-preview-settings-card">
                <h2 className="font-display text-lg font-semibold">وضع المعاينة للتصميم</h2>
                <p className="text-sm text-[#78716C]">
                  استعرض جميع أنواع البطاقات ونوافذ المزامنة ببيانات تجريبية في الذاكرة فقط دون أي اتصال بالحاسوب أو Google Drive.
                </p>
                <button
                  type="button"
                  disabled={previewOpening}
                  data-testid="anki-preview-enable-btn"
                  onClick={openPreview}
                  className={primary}
                >
                  تفعيل وضع معاينة البطاقات (UI Preview Mode)
                </button>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
