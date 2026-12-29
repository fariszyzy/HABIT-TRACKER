import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link2, SlidersHorizontal } from 'lucide-react';
import type { useAnkiStore } from '../hooks/useAnkiStore';
import { isAmbossTermSavedInHtml, selectAmbossSaveTargetField } from '../lib/ankiAmboss';
import { stripAnkiHtml } from '../lib/ankiCloze';
import {
  collectCardKnownFieldNames,
  discoverProfileResourceFieldNames,
} from '../lib/ankiResourceFields';
import { getAnkiFlagMeta, type AnkiEase, type AnkiFlag, type AnkiReviewCard } from '../types/anki';
import type { LectureTopic } from '../types/smle';
import { AnkiAddNoteModal } from './AnkiAddNoteModal';
import { AnkiCardEditor } from './AnkiCardEditor';
import { AnkiDeckPicker } from './AnkiDeckPicker';
import { AnkiModeBanner } from './anki/AnkiModeBanner';
import { AnkiBridgeStatus } from './anki/AnkiBridgeStatus';
import { ConflictResolver } from './anki/AnkiConflictInspector';
import { AnkiReviewHeader, type AnkiRimControls } from './anki/AnkiReviewHeader';
import { AnkiFilterPopover } from './anki/AnkiFilterPopover';
import { AnkiFlagPopover } from './anki/AnkiFlagPopover';
import { AnkiLecturePopover } from './anki/AnkiLecturePopover';
import { AnkiRatingButtons, AnkiReviewDock, ratings, type AnkiUndoControl, type UndoActionKind } from './anki/AnkiReviewDock';
import { AnkiEmptyState } from './anki/AnkiEmptyState';
import { AnkiRichCard, type AnkiAmbossFrameConfig } from './AnkiRichCard';
import {
  AnkiSettingsView,
  nextBridgeDraftAfterConnect,
  resetBridgeDraft,
  type AnkiSettingsSection,
  type BridgeDraftState,
} from './AnkiSettingsView';

export { nextBridgeDraftAfterConnect, resetBridgeDraft, type BridgeDraftState };

export { AnkiRatingButtons, type UndoActionKind };

const isEmbeddedIframe = () => {
  try { return window.self !== window.top; }
  catch { return true; }
};

const isAmbossPopoverPinnedInDom = () =>
  typeof document !== 'undefined' &&
  Boolean(document.querySelector('[data-testid="anki-amboss-popover"][data-amboss-pinned="true"]'));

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
  onOpenUnifiedSettings?: (section?: AnkiSettingsSection) => void;
  isActive?: boolean;
  focusMode?: boolean;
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

const EMPTY_CLOZE_SET: ReadonlySet<number> = new Set();
const EMPTY_RESOURCE_FIELDS: readonly string[] = [];

export function resolveUndoAction(hasCardReveal: boolean, canUndoReview: boolean): UndoActionKind {
  if (hasCardReveal) return 'hide';
  if (canUndoReview) return 'undo-review';
  return 'none';
}

export function formatDryRunRatingToast(rating: AnkiEase): string {
  const label = ratings.find(item => item.value === rating)?.label ?? '';
  return `وضع التجربة: ${label} (لم يُحفظ)`;
}

function ReviewStage({
  card, store, lectures, run, skip, suspend, dark, isActive = true, shortcutsDisabled, onNotify, onEditingChange,
  revealed, revealedClozeIndices, onReveal, onRevealedClozeIndicesChange, onFlagPopoverOpenChange, onLecturePopoverOpenChange, onAmbossPopoverOpenChange,
  focusMode, rim, undo,
  hiddenResourceFields,
}: {
  focusMode: boolean;
  rim: AnkiRimControls;
  undo: AnkiUndoControl;
  card: AnkiReviewCard;
  store: Store;
  lectures: LectureTopic[];
  run: Action;
  skip: () => void;
  suspend: () => void;
  dark: boolean;
  isActive?: boolean;
  shortcutsDisabled?: boolean;
  onNotify?: (message: string) => void;
  onEditingChange?: (editing: boolean) => void;
  revealed: boolean;
  revealedClozeIndices: ReadonlySet<number>;
  onReveal: () => void;
  onRevealedClozeIndicesChange: (next: Set<number>) => void;
  onFlagPopoverOpenChange?: (open: boolean) => void;
  onLecturePopoverOpenChange?: (open: boolean) => void;
  onAmbossPopoverOpenChange?: (open: boolean) => void;
  hiddenResourceFields?: readonly string[];
}) {
  const [editing, setEditing] = useState(false);
  const [richReady, setRichReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lecturePopoverOpen, setLecturePopoverOpen] = useState(false);
  const [flagPopoverOpen, setFlagPopoverOpen] = useState(false);
  const [ambossPopoverOpen, setAmbossPopoverOpen] = useState(false);
  const ambossSaveTargetField = useMemo(() => {
    const editableNames = (card.editFields ?? []).map(field => field.name);
    if (!editableNames.length) return null;
    const pseudoFields = Object.fromEntries(
      (card.editFields ?? []).map((field, index) => [field.name, { value: field.value, order: index }]),
    );
    return selectAmbossSaveTargetField(
      { modelName: '', fields: pseudoFields },
      editableNames,
      card.rich?.mode,
    );
  }, [card.editFields, card.rich?.mode]);

  const checkAmbossTermSaved = useCallback((pgId: string) => {
    const values: string[] = [];
    if (card.rich?.fields) values.push(...Object.values(card.rich.fields));
    if (card.editFields) values.push(...card.editFields.map(field => field.value));
    return values.some(val => isAmbossTermSavedInHtml(val, pgId));
  }, [card.rich?.fields, card.editFields]);

  const handleSaveAmbossToCard = useCallback((definition: Parameters<typeof store.saveAmbossDefinitionToCard>[1]) => (
    store.saveAmbossDefinitionToCard(card.noteId, definition)
  ), [store.saveAmbossDefinitionToCard, card.noteId]);

  const ambossOverlayBlocked = Boolean(editing || flagPopoverOpen || lecturePopoverOpen || shortcutsDisabled);

  const ambossConfig: AnkiAmbossFrameConfig | undefined =
    store.profileId && store.ambossSettings
      ? {
        profileId: store.profileId,
        cardId: card.cardId,
        noteId: card.noteId,
        saveTargetField: ambossSaveTargetField,
        isTermSaved: checkAmbossTermSaved,
        onSaveToCard: handleSaveAmbossToCard,
        onDefinitionCached: store.scheduleAmbossDefinitionCachePersist,
        settings: store.ambossSettings,
        credential: store.ambossCredential,
        dryRun: store.dryRunMode,
        previewMode: store.previewMode,
        online: store.online,
        overlayBlocked: ambossOverlayBlocked,
        onStatusChange: store.reportAmbossStatus,
      }
      : undefined;
  const lectureBtnRef = useRef<HTMLButtonElement>(null);
  const flagBtnRef = useRef<HTMLButtonElement>(null);
  const focusDockRef = useRef<HTMLDivElement>(null);
  const start = useRef(performance.now());
  const inFlight = useRef(false);
  const available = card.rich ? richReady : card.kind === 'basic' || card.kind === 'cloze';
  const canEdit = Boolean(card.editFields || card.ioEdit);
  const typeBadge = getCardTypeBadge(card);
  const plainIoHeader = getPlainIoHeader(card);
  const cardTitle = plainIoHeader || card.deckName;
  const ratingIntervals = store.config.showRatingIntervals ? store.getRatingIntervals(card) : undefined;
  const linkedLecture = lectures.find(lecture => lecture.id === card.linkedLectureId);
  const activeFlag = card.flag ?? (card.flagged ? 1 : 0);
  useEffect(() => {
    onEditingChange?.(editing);
    return () => {
      if (editing) onEditingChange?.(false);
    };
  }, [editing, onEditingChange]);

  useEffect(() => {
    onFlagPopoverOpenChange?.(flagPopoverOpen);
    return () => {
      if (flagPopoverOpen) onFlagPopoverOpenChange?.(false);
    };
  }, [flagPopoverOpen, onFlagPopoverOpenChange]);

  useEffect(() => {
    onLecturePopoverOpenChange?.(lecturePopoverOpen);
    return () => {
      if (lecturePopoverOpen) onLecturePopoverOpenChange?.(false);
    };
  }, [lecturePopoverOpen, onLecturePopoverOpenChange]);

  useEffect(() => {
    if (!isActive) {
      setFlagPopoverOpen(false);
      setLecturePopoverOpen(false);
      setAmbossPopoverOpen(false);
    }
  }, [isActive]);

  useEffect(() => {
    if (focusMode) {
      setFlagPopoverOpen(false);
      setLecturePopoverOpen(false);
    }
  }, [focusMode]);

  function reveal() {
    onReveal();
  }

  function startEdit() {
    setLecturePopoverOpen(false);
    setFlagPopoverOpen(false);
    if (card.ioEdit) {
      if (card.rich) setRichReady(false);
      setEditing(true);
      return;
    }
    if (!card.editFields) return;
    if (card.rich) setRichReady(false);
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
        onNotify?.(isDryRun ? formatDryRunRatingToast(rating) : 'تم تسجيل التقييم');
      } finally {
        inFlight.current = false;
        setSaving(false);
      }
    });
  }

  function selectFlag(nextFlag: AnkiFlag) {
    setFlagPopoverOpen(false);
    (flagBtnRef.current ?? focusDockRef.current)?.focus({ preventScroll: true });
    const meta = getAnkiFlagMeta(nextFlag);
    run(async () => {
      await store.setCardFlag(card.cardId, nextFlag);
      onNotify?.(nextFlag === 0 ? 'تمت إزالة العلامة' : `تم تعيين علامة ${meta.label}`);
    });
  }

  useEffect(() => {
    if (!isActive) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (editing || shortcutsDisabled || flagPopoverOpen || lecturePopoverOpen || ambossPopoverOpen || isAmbossPopoverPinnedInDom()) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey && (key === 'f' || key === 'd')) return;
      if (event.key === ' ' && available && !revealed) {
        const tag = event.target instanceof Element ? event.target.tagName.toLowerCase() : '';
        if (tag === 'button' || tag === 'a' || tag === 'summary') return;
        event.preventDefault();
        reveal();
      } else if (/^[1-4]$/.test(event.key) && revealed && available) {
        event.preventDefault();
        rate(Number(event.key) as AnkiEase);
      } else if (key === 'f' && !event.shiftKey) {
        if (focusMode && !focusDockRef.current) return;
        event.preventDefault();
        setLecturePopoverOpen(false);
        setFlagPopoverOpen(true);
      } else if (key === 's') {
        event.preventDefault();
        skip();
      } else if (event.key === '!') {
        event.preventDefault();
        suspend();
      } else if (key === 'e' && revealed && canEdit) {
        event.preventDefault();
        startEdit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <section className="eq-anki-stage" data-testid="anki-flashcard-stage" tabIndex={0} aria-label="بطاقة أنكي">
      {!focusMode && <AnkiReviewHeader controls={rim} typeBadge={typeBadge} lectureButton={lectureBtnRef}
        lectureOpen={lecturePopoverOpen} onLecture={() => {
          setFlagPopoverOpen(false);
          setLecturePopoverOpen(open => !open);
        }} onEdit={revealed && canEdit && !editing ? startEdit : undefined} onSkip={skip} onSuspend={suspend} />}
      <AnkiFlagPopover open={isActive && flagPopoverOpen} anchor={focusMode ? focusDockRef : flagBtnRef} flag={activeFlag}
        onDismiss={() => setFlagPopoverOpen(false)} onSelect={selectFlag} />
      {isActive && lecturePopoverOpen && !focusMode && <AnkiLecturePopover open anchor={lectureBtnRef}
        lectures={lectures} linkedId={card.linkedLectureId} onDismiss={() => setLecturePopoverOpen(false)}
        onSelect={id => {
          setLecturePopoverOpen(false);
          lectureBtnRef.current?.focus({ preventScroll: true });
          run(() => store.linkCardToLecture(card.cardId, id));
        }} />}
      <div className="eq-anki-scroll" data-testid="anki-card-scroll">
        <div className="eq-anki-inner">
          {!focusMode && <div className="eq-anki-crumb">
            <span><bdi>{card.deckName}</bdi>{plainIoHeader && <> · <strong dir="auto">{cardTitle}</strong></>}</span>
            {linkedLecture && <span className="eq-anki-linked" title={linkedLecture.title}>
              <Link2 size={12} /><bdi>{linkedLecture.title}</bdi>
            </span>}
          </div>}
          {!editing && (
            <div className="eq-anki-card-body">
              {card.rich || available ? (
                card.rich ? (
                  <AnkiRichCard
                    card={card.rich}
                    revealed={revealed}
                    media={store.readCardMedia}
                    dark={dark}
                    isActive={isActive}
                    onReady={setRichReady}
                    onReveal={() => { if (available && !revealed) reveal(); }}
                    headerShownInTopBar={Boolean(plainIoHeader)}
                    revealedClozeIndices={revealedClozeIndices}
                    onRevealedClozeIndicesChange={onRevealedClozeIndicesChange}
                    amboss={ambossConfig}
                    onAmbossPopoverOpenChange={open => {
                      setAmbossPopoverOpen(open);
                      onAmbossPopoverOpenChange?.(open);
                    }}
                    hiddenResourceFields={hiddenResourceFields}
                  />
                ) : (
                  <div
                    className="eq-anki-card-stack"
                    data-anki-layout="vertical"
                  >
                    <div className="eq-anki-prompt">
                      <p className="my-auto whitespace-pre-wrap break-words text-lg leading-relaxed" dir="auto">
                        {card.prompt}
                      </p>
                    </div>
                    {revealed && (
                      <aside
                        data-anki-side-scroll
                        aria-label="الإجابة والشرح"
                        className="eq-anki-extra"
                      >
                        <div className="space-y-2">
                          <div className="eq-anki-eyebrow" dir="ltr">
                            ANSWER
                          </div>
                          <p
                            className="whitespace-pre-wrap break-words text-base leading-relaxed"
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
                <div className="eq-anki-prompt eq-anki-empty">
                  <p className="text-sm sm:text-base">
                    {card.kind === 'image-occlusion'
                      ? 'بطاقة إخفاء الصور. راجعها في تطبيق أنكي.'
                      : 'محتوى هذه البطاقة يحتاج تطبيق أنكي لعرضه.'}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <a href="anki://" className="eq-anki-button">فتح AnkiMobile</a>
                    <button className="eq-anki-button" onClick={skip}>تخطّي البطاقة</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {editing && card.ioEdit && (
            <div className="p-4 sm:p-5">
              <Suspense fallback={<p className="text-sm">جارٍ تحميل محرّر إخفاء الصور…</p>}>
                <AnkiIoEditor
                  mode="edit"
                  isActive={isActive}
                  media={store.readCardMedia}
                  ioKind={card.ioEdit.kind}
                  maskFieldName={card.ioEdit.maskFieldName}
                  questionMaskName={card.ioEdit.questionMaskName}
                  originalMaskName={card.ioEdit.originalMaskName}
                  modelFields={card.ioEdit.modelFields}
                  initialImageName={card.ioEdit.imageName}
                  initialOcclusion={card.ioEdit.occlusion}
                  initialFields={card.ioEdit.fields}
                  initialTags={card.tags}
                  availableTags={store.allTags}
                  onCancel={() => {
                    if (card.rich) setRichReady(false);
                    setEditing(false);
                  }}
                  onSave={async payload => {
                    await store.editIoNote(card, payload.occlusion, payload.changedFields, {
                      tags: payload.tags,
                      maskMedia: payload.maskMedia,
                      maskSvg: payload.maskSvg,
                      maskFieldName: payload.maskFieldName,
                      extraMedia: payload.extraMedia,
                    });
                    if (card.rich) setRichReady(false);
                    setEditing(false);
                  }}
                />
              </Suspense>
            </div>
          )}
          {editing && !card.ioEdit && (
            <AnkiCardEditor
              card={card}
              isActive={isActive}
              readCardMedia={store.readCardMedia}
              availableTags={store.allTags}
              saving={saving}
              onCancel={() => {
                if (card.rich) setRichReady(false);
                setEditing(false);
              }}
              onSave={async (values, added, removedIds, tags) => {
                await store.editCard(card, values, added, removedIds, tags);
                if (card.rich) setRichReady(false);
                setEditing(false);
                onNotify?.('تم حفظ التعديل');
              }}
            />
          )}
        </div>
      </div>
      {!editing && (card.rich || available || !focusMode) && (
        <AnkiReviewDock focusMode={focusMode} dockRef={focusDockRef} flag={activeFlag} flagButton={flagBtnRef}
          flagOpen={flagPopoverOpen} onFlag={() => {
            setLecturePopoverOpen(false);
            setFlagPopoverOpen(open => !open);
          }} undo={undo}>
          {revealed && available ? <AnkiRatingButtons intervals={ratingIntervals} disabled={saving} onRate={rate} />
            : (card.rich || available) && <button type="button" className="eq-anki-reveal" disabled={!available}
              data-testid="anki-show-answer-btn" onClick={reveal}>
              إظهار الإجابة <kbd className="eq-anki-kbd">Space</kbd>
            </button>}
        </AnkiReviewDock>
      )}
    </section>
  );
}

export function AnkiView({
  initialSubTab,
  initialSettingsSection = 'pc',
  store,
  lectures,
  theme,
  onJumpToSmle,
  onOpenUnifiedSettings,
  isActive = true,
  focusMode = false,
}: Props) {
  const [subTab, setSubTab] = useState(initialSubTab);
  const [settingsSection, setSettingsSection] = useState<AnkiSettingsSection>(initialSettingsSection);
  const [error, setError] = useState('');
  const [skipped, setSkipped] = useState<Set<number>>(() => new Set());
  const [previewCardId, setPreviewCardId] = useState<number>();
  const [previewConflictId, setPreviewConflictId] = useState<string>();
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [previewOpening, setPreviewOpening] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [deckPickerOpen, setDeckPickerOpen] = useState(false);
  const [addNoteOpen, setAddNoteOpen] = useState(false);
  const [stageEditing, setStageEditing] = useState(false);
  const [flagPopoverOpen, setFlagPopoverOpen] = useState(false);
  const [lecturePopoverOpen, setLecturePopoverOpen] = useState(false);
  const [ambossPopoverOpen, setAmbossPopoverOpen] = useState(false);
  const [cardRevealState, setCardRevealState] = useState<{ key: string; revealed: boolean; clozeIndices: Set<number> }>({
    key: '',
    revealed: false,
    clozeIndices: new Set(),
  });
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [optimisticHiddenFields, setOptimisticHiddenFields] = useState<readonly string[] | null>(null);
  const pendingHiddenRef = useRef<readonly string[]>(EMPTY_RESOURCE_FIELDS);
  const hiddenInFlightRef = useRef(0);
  const hiddenWriteChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    if (!isActive) {
      setFilterOpen(false);
      setDeckPickerOpen(false);
      setAddNoteOpen(false);
      setFlagPopoverOpen(false);
      setLecturePopoverOpen(false);
      setAmbossPopoverOpen(false);
    }
  }, [isActive]);
  useEffect(() => {
    if (!canAddNote) setAddNoteOpen(false);
  }, [canAddNote]);
  useEffect(() => {
    if (!isActive || subTab !== 'review' || !canAddNote || conflictsOpen || previewConflictId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (filterOpen || deckPickerOpen || addNoteOpen || stageEditing || flagPopoverOpen || lecturePopoverOpen || ambossPopoverOpen || isAmbossPopoverPinnedInDom()) return;
      if (event.key.toLowerCase() === 'a') {
        event.preventDefault();
        setAddNoteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, subTab, canAddNote, conflictsOpen, previewConflictId, filterOpen, deckPickerOpen, addNoteOpen, stageEditing, flagPopoverOpen, lecturePopoverOpen, ambossPopoverOpen]);
  useEffect(() => {
    if (focusMode) {
      setFilterOpen(false);
      setDeckPickerOpen(false);
    }
  }, [focusMode]);
  useEffect(() => {
    if (subTab === 'settings' && store.online && !store.previewMode && !store.dryRunMode) void store.prepareDrive();
  }, [subTab, store.prepareDrive, store.online, store.previewMode, store.dryRunMode]);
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
  const activeCardKey = active
    ? [store.profileId, active.cardId, active.previousReviewId, active.baseRevision.card, active.baseRevision.note].join('/')
    : '';
  const isCardRevealed = Boolean(active && cardRevealState.key === activeCardKey && cardRevealState.revealed);
  const partialClozeIndices = active && cardRevealState.key === activeCardKey ? cardRevealState.clozeIndices : EMPTY_CLOZE_SET;
  const hasCardReveal = isCardRevealed || partialClozeIndices.size > 0;
  const latestUndoable = store.profileQueue
    .filter(row => row.event.kind === 'review' || row.event.kind === 'card-suspend')
    .at(-1);
  const canUndoLatest = latestUndoable?.status === 'pending' && !latestUndoable.submitted && !latestUndoable.drive;
  const latestUndoKind = latestUndoable?.event.kind;
  const undoAction = resolveUndoAction(hasCardReveal, canUndoLatest);
  const canUndo = undoAction !== 'none';

  const clearCardReveal = useCallback(() => {
    setCardRevealState({ key: '', revealed: false, clozeIndices: new Set() });
  }, []);

  const handleSmartUndo = useCallback(() => {
    if (undoAction === 'hide') {
      clearCardReveal();
      showToast('تم إخفاء الإجابة');
      return;
    }
    if (undoAction === 'undo-review') {
      clearCardReveal();
      if (latestUndoKind === 'card-suspend') {
        run(async () => {
          await store.undoSuspend();
          showToast('تم التراجع عن تعليق البطاقة');
        });
        return;
      }
      run(async () => {
        await store.undoReview();
        showToast('تم التراجع عن آخر تقييم');
      });
    }
  }, [undoAction, latestUndoKind, clearCardReveal, showToast, store.undoReview, store.undoSuspend]);

  useEffect(() => {
    if (!isActive || subTab !== 'review' || conflictsOpen || previewConflictId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      if (filterOpen || deckPickerOpen || addNoteOpen || stageEditing || flagPopoverOpen || lecturePopoverOpen || ambossPopoverOpen || isAmbossPopoverPinnedInDom()) return;
      if (event.key.toLowerCase() === 'z' && canUndo) {
        event.preventDefault();
        handleSmartUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, subTab, conflictsOpen, previewConflictId, filterOpen, deckPickerOpen, addNoteOpen, stageEditing, flagPopoverOpen, lecturePopoverOpen, ambossPopoverOpen, canUndo, handleSmartUndo]);
  const previewConflictRow = store.previewMode && previewConflictId
    ? store.profileQueue.find(row => row.event.id === previewConflictId && row.status === 'conflict')
    : undefined;
  const conflictCount = store.profileQueue.filter(row => row.status === 'conflict').length;
  const showEmptyQuickPill = !store.previewMode && store.profiles.length === 0;
  const showHeaderQuickPill = !store.previewMode && inIframe;
  const remainingCount = Math.max(0, store.reviewCards.length - skipped.size);
  const goal = Math.max(1, store.config.dailyCardGoal);
  const progressPct = Math.min(100, Math.max(0, Math.round((store.snapshot.reviewedToday / goal) * 100)));
  const deckPickerDecks = store.snapshot.decks.map(item => ({
    deckName: item.deckName,
    dueCount: item.dueCards,
  }));
  const hasActiveProfile = Boolean(store.profileId);
  const deckPickerDueCards = hasActiveProfile ? store.snapshot.dueCards : undefined;
  const deckPickerTotalDue = hasActiveProfile ? store.snapshot.dueCards.length : remainingCount;
  const storedHiddenResourceFields = store.config.hiddenResourceFields ?? EMPTY_RESOURCE_FIELDS;
  const hiddenResourceFields = optimisticHiddenFields ?? storedHiddenResourceFields;
  useEffect(() => {
    if (hiddenInFlightRef.current === 0) {
      pendingHiddenRef.current = storedHiddenResourceFields;
    }
  }, [storedHiddenResourceFields]);

  const updateHiddenResourceFields = useCallback((updater: (current: readonly string[]) => string[]) => {
    const base = hiddenInFlightRef.current > 0 ? pendingHiddenRef.current : storedHiddenResourceFields;
    const next = updater(base);
    pendingHiddenRef.current = next;
    hiddenInFlightRef.current += 1;
    setOptimisticHiddenFields(next);
    run(async () => {
      const task = hiddenWriteChainRef.current.then(() => store.updateConfig({ hiddenResourceFields: next }));
      hiddenWriteChainRef.current = task.catch(() => {});
      try {
        await task;
      } finally {
        hiddenInFlightRef.current -= 1;
        if (hiddenInFlightRef.current === 0) setOptimisticHiddenFields(null);
      }
    });
  }, [storedHiddenResourceFields, store.updateConfig]);

  const availableResourceFields = useMemo(() => {
    const known = collectCardKnownFieldNames(
      [...store.snapshot.dueCards, ...store.reviewCards],
      hiddenResourceFields,
    );
    return discoverProfileResourceFieldNames(store.newNoteModels, [], known);
  }, [store.snapshot.dueCards, store.reviewCards, store.newNoteModels, hiddenResourceFields]);

  const toggleDryRun = () => {
    setSkipped(new Set());
    clearCardReveal();
    if (store.dryRunMode) {
      store.exitDryRunMode();
    } else {
      store.enterDryRunMode();
    }
  };

  const openSettings = (section: AnkiSettingsSection) => {
    setFilterOpen(false);
    if (onOpenUnifiedSettings) onOpenUnifiedSettings(section);
    else {
      setSettingsSection(section);
      setSubTab('settings');
    }
  };
  const rim: AnkiRimControls = {
    deck: store.profileId && <AnkiDeckPicker value={store.settings.deck}
      onChange={deck => run(() => store.updateSettings({ deck }))} decks={deckPickerDecks}
      dueCards={deckPickerDueCards} totalDueCount={deckPickerTotalDue}
      isActive={isActive && !focusMode} onOpenChange={setDeckPickerOpen} />,
    filter: <button ref={filterBtnRef} type="button" className="eq-anki-tool"
      data-testid="anki-filter-btn" aria-haspopup="dialog" aria-expanded={filterOpen}
      onClick={() => setFilterOpen(open => !open)}><SlidersHorizontal size={14} /> تصفية</button>,
    reviewed: store.snapshot.reviewedToday,
    goal: store.config.dailyCardGoal,
      onAdd: canAddNote ? () => setAddNoteOpen(true) : undefined,
  };
  const undo: AnkiUndoControl = { action: undoAction, onClick: handleSmartUndo };

  return (
    <div className="eq-anki-ws" dir="rtl" aria-label="مراجعة أنكي">
      {!focusMode && (
        <AnkiModeBanner preview={store.previewMode} dryRun={store.dryRunMode} review={subTab === 'review'}
          cardId={active?.cardId} previewNotice={store.previewNotice} dryRunNotice={store.dryRunNotice}
          onExitPreview={closePreview} onExitDryRun={toggleDryRun} onConflict={openPreviewConflict}
          onDismissNotice={store.clearDryRunNotice} onJump={id => {
            setSkipped(current => {
              if (!current.has(id)) return current;
              const next = new Set(current);
              next.delete(id);
              return next;
            });
            setPreviewCardId(id);
          }} />
      )}
      {isActive && !focusMode && subTab === 'review' && <AnkiBridgeStatus store={store} compact />}
      {!focusMode && !store.previewMode && conflictCount > 0 && (
        <div className="eq-banner" data-tone="warning" data-testid="anki-sync-conflict-banner">
          <span role="status">تعارضات المزامنة ({conflictCount})</span>
          <button type="button" className="eq-anki-button anki-conflict-trigger"
            onClick={() => setConflictsOpen(true)}>عرض التعارضات</button>
        </div>
      )}
      {isActive && conflictsOpen && <ConflictResolver store={store} close={() => setConflictsOpen(false)} />}
      {isActive && previewConflictRow && (
        <ConflictResolver row={previewConflictRow} store={store} close={() => setPreviewConflictId(undefined)} />
      )}
      {!focusMode && (error || store.snapshot.lastError) && <p role="alert" data-testid="anki-action-error"
        className="eq-anki-error">{error || store.snapshot.lastError}</p>}
      {!focusMode && active && subTab === 'review' && showHeaderQuickPill && (
        <button type="button" className="eq-anki-button eq-anki-preview-entry" disabled={previewOpening}
          data-testid="anki-preview-quick-btn" onClick={openPreview}>تفعيل وضع معاينة البطاقات</button>
      )}
      {subTab === 'review' ? (
        <>
          <AnkiFilterPopover open={isActive && !focusMode && filterOpen} anchor={filterBtnRef} store={store}
            remaining={remainingCount} run={run} onDismiss={() => setFilterOpen(false)}
            onToggleDryRun={toggleDryRun} onSettings={openSettings}
            availableResourceFields={availableResourceFields}
            hiddenResourceFields={hiddenResourceFields}
            onChangeHiddenResourceFields={updateHiddenResourceFields} />
          <div className="eq-anki-frame">
            {!focusMode && <div className="eq-anki-prog-line" role="progressbar" aria-valuemin={0}
              aria-valuemax={100} aria-valuenow={progressPct} aria-label="تقدم المراجعة اليومي"
              style={{ width: progressPct + '%' }} />}
            {active ? <ReviewStage key={activeCardKey}
              card={active} store={store} lectures={lectures} run={run} dark={theme === 'dark'}
              isActive={isActive} focusMode={focusMode} rim={rim} undo={undo}
              hiddenResourceFields={hiddenResourceFields}
              shortcutsDisabled={!isActive || conflictsOpen || Boolean(previewConflictRow) || filterOpen || deckPickerOpen || addNoteOpen}
              onNotify={showToast}
              onEditingChange={setStageEditing}
              onFlagPopoverOpenChange={setFlagPopoverOpen}
              onLecturePopoverOpenChange={setLecturePopoverOpen}
              onAmbossPopoverOpenChange={setAmbossPopoverOpen}
              revealed={isCardRevealed}
              revealedClozeIndices={partialClozeIndices}
              onReveal={() => setCardRevealState({ key: activeCardKey, revealed: true, clozeIndices: new Set() })}
              onRevealedClozeIndicesChange={next => setCardRevealState({ key: activeCardKey, revealed: false, clozeIndices: next })}
              skip={() => {
                clearCardReveal();
                if (previewCardId === active.cardId) setPreviewCardId(undefined);
                setSkipped(current => new Set([...current, active.cardId]));
                showToast('تم تخطي البطاقة');
              }}
              suspend={() => {
                clearCardReveal();
                if (previewCardId === active.cardId) setPreviewCardId(undefined);
                const isDryRun = store.dryRunMode;
                run(async () => {
                  await store.suspendCard(active);
                  showToast(isDryRun ? 'وضع التجربة: تعليق (لم يُحفظ)' : 'تم تعليق البطاقة');
                });
              }} />

              : <>
                {!focusMode && <AnkiReviewHeader controls={rim} />}
                <div className="eq-anki-scroll">
                  <AnkiEmptyState profile={hasActiveProfile} skipped={skipped.size > 0} previewOpening={previewOpening}
                    onSetup={() => openSettings('pc')} onRestore={() => setSkipped(new Set())}
                    onPreview={!store.previewMode && (showEmptyQuickPill || showHeaderQuickPill) ? openPreview : undefined} />
                </div>
                {!focusMode && canUndo && <AnkiReviewDock focusMode={false} undo={undo} />}
              </>}
          </div>
          {isActive && canAddNote && (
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
        <div className="eq-anki-scroll"><AnkiSettingsView
          store={store}
          run={run}
          section={settingsSection}
          onSectionChange={setSettingsSection}
          previewOpening={previewOpening}
          onOpenPreview={openPreview}
          onClosePreview={closePreview}
          onJumpToSmle={onJumpToSmle}
        /></div>
      )}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="anki-toast"
          className="eq-anki-toast"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
