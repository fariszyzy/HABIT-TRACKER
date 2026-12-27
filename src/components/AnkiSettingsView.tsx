import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Copy, Eye, EyeOff, KeyRound, RefreshCw, Trash2 } from 'lucide-react';
import type { useAnkiStore } from '../hooks/useAnkiStore';
import { AMBOSS_HIGHLIGHT_COLOR_PRESETS } from '../lib/ankiAmboss';
import { DEFAULT_PROFILE_SETTINGS, type ProfileSettings } from '../lib/ankiDb';
import { formatLastSyncedArabic } from '../lib/ankiCloze';
import { buildDeckTree } from '../lib/ankiDeckTree';
import {
  collectCardKnownFieldNames,
  discoverProfileResourceFieldNames,
  isResourceFieldHidden,
  normalizeResourceFieldName,
  toggleHiddenResourceField,
} from '../lib/ankiResourceFields';
import type { QueuedEvent, ReviewHorizon } from '../types/anki';
import { useGoogleDriveAuth } from '../lib/googleDriveAuth';
import { AnkiDeckPicker } from './AnkiDeckPicker';

const EMPTY_RESOURCE_FIELDS: readonly string[] = [];

export type AnkiSettingsSection = 'pc' | 'drive' | 'prefs' | 'dev' | 'all';

type Store = ReturnType<typeof useAnkiStore>;
type Action = (task: () => Promise<unknown>) => void;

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

function maskSegment(segment: string): string {
  if (segment.length <= 2) return '••';
  if (segment.length <= 5) return `${segment[0]}•••${segment[segment.length - 1]}`;
  return `${segment.slice(0, 3)}••••${segment.slice(-2)}`;
}

function opaqueMask(trimmed: string): string {
  if (trimmed.length <= 6 || /[@:]/.test(trimmed)) return '••••';
  return `${trimmed.slice(0, 2)}••••${trimmed.slice(-2)}`;
}

/**
 * Masks the middle characters of a bridge endpoint hostname while preserving
 * scheme, tailnet/domain suffix, and port. Never throws on malformed or empty inputs.
 */
export function maskBridgeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    if (!isHttp || !parsed.hostname) {
      return opaqueMask(trimmed);
    }
    const portPart = parsed.port ? `:${parsed.port}` : '';
    const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    const host = parsed.hostname;
    let maskedHost = host;

    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
      const octets = host.split('.');
      maskedHost = `${octets[0]}.•••.•••.${octets[3]}`;
    } else if (host.startsWith('[') && host.endsWith(']')) {
      maskedHost = '[••••]';
    } else {
      const labels = host.split('.').filter(Boolean);
      if (labels.length >= 2) {
        maskedHost = [maskSegment(labels[0]), ...labels.slice(1)].join('.');
      } else if (labels.length === 1) {
        maskedHost = maskSegment(labels[0]);
      }
    }

    return `${parsed.protocol}//${maskedHost}${portPart}${pathPart}`;
  } catch {
    return opaqueMask(trimmed);
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for sandboxed iframes or denied clipboard permission.
  }
  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

const horizonOptions: Record<ReviewHorizon, string> = {
  today: 'اليوم',
  next7: 'الأيام السبعة القادمة',
  whole: 'المجموعة كاملة',
};

const conflictLabels: Record<string, string> = {
  overlapping_fields: 'تعديلان على الحقل نفسه',
  overlapping_tags: 'تعارض في الوسوم بين الحاسوب والجهاز المحلي',
  intervening_review_or_schedule: 'تغيّر موعد البطاقة أو تمت مراجعتها على جهاز آخر',
  intervening_note_edit: 'تغيّر نص البطاقة على جهاز آخر',
  note_deleted: 'حُذفت الملاحظة على الحاسوب',
  card_deleted_or_moved: 'حُذفت البطاقة أو نُقلت',
  card_suspension_failed: 'تعذّر تعليق البطاقة في أنكي',
  card_operation_unavailable: 'تعذّر تنفيذ إجراء البطاقة حالياً',
  previous_review_unresolved: 'المراجعة السابقة تحتاج إلى حل',
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium text-[var(--anki-text)]">
      <span>{label}</span>
      {children}
    </label>
  );
}

function ToggleSwitch({
  checked,
  disabled,
  testId,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  testId?: string;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="anki-switch" aria-label={label}>
      <input
        type="checkbox"
        role="switch"
        className="anki-switch-input"
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onChange={event => onChange(event.target.checked)}
      />
      <span className="anki-switch-track" aria-hidden="true">
        <span className="anki-switch-thumb" />
      </span>
    </label>
  );
}

function renderConflictTags(tags: readonly string[], baseline: readonly string[]) {
  if (tags.length === 0) {
    return <span className="text-xs text-[var(--anki-text-muted)]">بدون وسوم</span>;
  }
  const baseKeys = new Set(baseline.map(tag => tag.toLowerCase()));
  return (
    <div className="flex flex-wrap gap-1.5" dir="ltr">
      {tags.map(tag => {
        const isAdded = !baseKeys.has(tag.toLowerCase());
        return (
          <span
            key={tag}
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium break-all ${
              isAdded
                ? 'border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)] text-[var(--anki-text)]'
                : 'border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] text-[var(--anki-text-muted)]'
            }`}
          >
            {isAdded ? `+ ${tag}` : tag}
          </span>
        );
      })}
    </div>
  );
}

export function ConflictResolver({ row, store, close }: { row: QueuedEvent; store: Store; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fields = row.conflict?.details?.fields;
  const tagConflict = row.conflict?.details?.tags;
  const isTagConflict = row.conflict?.reason === 'overlapping_tags' || Boolean(tagConflict);
  const [chosen, setChosen] = useState<string[]>([]);
  const [useLocalTags, setUseLocalTags] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function resolve(useOffline?: string[], useOfflineTags?: boolean) {
    setSaving(true);
    setError('');
    try {
      await store.resolveConflict(row, useOffline, useOfflineTags);
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّر حفظ الحل.');
    } finally {
      setSaving(false);
    }
  }

  const nonInterleaved = row.event.kind === 'note-edit' && (fields || tagConflict)
    ? Object.keys(row.event.fields).filter(
      name => !(fields && name in fields) && row.event.kind === 'note-edit' && row.event.fields[name] !== row.event.baseFields?.[name],
    )
    : [];
  const hasInteractiveDiff = Boolean(fields || tagConflict);
  const canApply = chosen.length > 0 || nonInterleaved.length > 0 || useLocalTags;

  return (
    <dialog
      ref={dialog}
      onCancel={event => { event.preventDefault(); if (!saving) close(); }}
      aria-labelledby="anki-conflict-title"
      data-testid="anki-conflict-resolver"
      className="eq-anki-overlay m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-xl overflow-auto rounded-2xl bg-[var(--anki-surface-subtle)] p-5 text-[var(--anki-text)] border border-[var(--anki-border)] backdrop:bg-black/50"
    >
      <div className="space-y-4">
        <h3 id="anki-conflict-title" className="font-display text-lg font-bold">
          {conflictLabels[row.conflict?.reason ?? ''] ?? 'تغيير يحتاج إلى مراجعة'}
        </h3>
        {hasInteractiveDiff ? (
          <>
            {fields && Object.entries(fields).map(([name, values]) => (
              <fieldset className="grid min-w-0 gap-2 rounded-xl border border-[var(--anki-border)] p-3" key={name}>
                <legend className="px-1 font-semibold" dir="auto">{name}</legend>
                <dl className="space-y-2 break-words text-sm">
                  <dt className="text-[var(--anki-text-muted)]">نسخة الحاسوب</dt>
                  <dd className="whitespace-pre-wrap rounded-lg bg-[var(--anki-surface)] border border-[var(--anki-border)] p-2 [overflow-wrap:anywhere]" dir="auto">
                    {values.pc}
                  </dd>
                  <dt className="text-[var(--anki-text-muted)]">التعديل المحلي</dt>
                  <dd className="whitespace-pre-wrap rounded-lg bg-[var(--anki-surface)] border border-[var(--anki-border)] p-2 [overflow-wrap:anywhere]" dir="auto">
                    {values.offline}
                  </dd>
                </dl>
                <label className="flex gap-2 text-sm items-center">
                  <input
                    type="checkbox"
                    disabled={saving}
                    checked={chosen.includes(name)}
                    onChange={event => setChosen(items => (
                      event.target.checked ? [...items, name] : items.filter(item => item !== name)
                    ))}
                  />
                  اختيار التعديل المحلي لهذا الحقل
                </label>
              </fieldset>
            ))}
            {tagConflict && (
              <fieldset
                className="grid min-w-0 gap-2 rounded-xl border border-[var(--anki-border)] p-3"
                data-testid="anki-conflict-tags-fieldset"
              >
                <legend className="px-1 font-semibold">الوسوم (Tags)</legend>
                <dl className="space-y-2 break-words text-sm">
                  <dt className="text-[var(--anki-text-muted)]">نسخة الحاسوب</dt>
                  <dd className="rounded-lg bg-[var(--anki-surface)] border border-[var(--anki-border)] p-2">
                    {renderConflictTags(tagConflict.pc, tagConflict.base)}
                  </dd>
                  <dt className="text-[var(--anki-text-muted)]">التعديل المحلي</dt>
                  <dd className="rounded-lg bg-[var(--anki-surface)] border border-[var(--anki-border)] p-2">
                    {renderConflictTags(tagConflict.offline, tagConflict.base)}
                  </dd>
                </dl>
                <label className="flex gap-2 text-sm items-center">
                  <input
                    type="checkbox"
                    disabled={saving}
                    checked={useLocalTags}
                    data-testid="anki-conflict-use-local-tags"
                    onChange={event => setUseLocalTags(event.target.checked)}
                  />
                  اختيار الوسوم المحلية
                </label>
              </fieldset>
            )}
          </>
        ) : (
          <p className="text-sm text-[var(--anki-text-muted)]">
            {isTagConflict
              ? 'تعارض في الوسوم. احتفظ بنسخة الحاسوب أو راجع التغيير المحلي في ملف التصدير.'
              : 'احتفظ بنسخة الحاسوب. يتوفر التغيير المحلي في ملف التصدير.'}
          </p>
        )}
        {error && <p role="alert" className="text-sm text-[var(--anki-again)]">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {hasInteractiveDiff && (
            <button
              type="button"
              className="anki-v3-btn anki-v3-btn-primary"
              disabled={saving || !canApply}
              data-testid="anki-conflict-apply"
              onClick={() => void resolve([...chosen, ...nonInterleaved], tagConflict ? useLocalTags : undefined)}
            >
              حفظ الاختيارات للمزامنة
            </button>
          )}
          <button
            type="button"
            className="anki-v3-btn"
            disabled={saving}
            data-testid="anki-conflict-keep-pc"
            onClick={() => void resolve()}
          >
            الاحتفاظ بنسخة الحاسوب
          </button>
          <button type="button" className="anki-v3-btn" disabled={saving} onClick={close}>
            إغلاق
          </button>
        </div>
      </div>
    </dialog>
  );
}

function ConflictRow({ store }: { store: Store }) {
  const [active, setActive] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLSpanElement>(null);
  const pending = store.profileQueue.filter(row => row.status === 'conflict');
  const next = pending.find(row => row.event.id === active);

  if (pending.length === 0) {
    return (
      <div className="anki-s-row" data-testid="anki-conflict-queue">
        <div className="anki-s-row-meta">
          <span tabIndex={-1} ref={heading} className="anki-s-row-label">
            تعارضات المزامنة (0)
          </span>
          <span className="anki-s-row-hint">لا توجد تعديلات متعارضة بين الحاسوب وهذا الجهاز.</span>
        </div>
        <div className="anki-s-row-control">
          <span className="anki-status-pill anki-status-pill-ok">
            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>لا توجد تعارضات</span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="anki-s-row flex-col items-stretch gap-3" data-testid="anki-conflict-queue">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span tabIndex={-1} ref={heading} className="anki-s-row-label">
          تعارضات المزامنة ({pending.length})
        </span>
        <span className="anki-status-pill anki-status-pill-warn">
          <span className="anki-status-dot" aria-hidden="true" />
          <span>يحتاج مراجعة</span>
        </span>
      </div>
      <div className="flex flex-col gap-2">
        {pending.map(row => (
          <div
            key={row.event.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-3 py-2.5"
          >
            <p className="text-sm text-[var(--anki-text)]">
              {conflictLabels[row.conflict?.reason ?? ''] ?? 'تغيير يحتاج إلى مراجعة'}
            </p>
            <button
              type="button"
              className="anki-v3-btn"
              onClick={event => {
                opener.current = event.currentTarget;
                setActive(row.event.id);
              }}
            >
              عرض التعارض
            </button>
          </div>
        ))}
      </div>
      {next && (
        <ConflictResolver
          row={next}
          store={store}
          close={() => {
            setActive(undefined);
            requestAnimationFrame(() => {
              (opener.current?.isConnected ? opener.current : heading.current)?.focus();
            });
          }}
        />
      )}
    </div>
  );
}

interface AnkiSettingsViewProps {
  store: Store;
  run: Action;
  section: AnkiSettingsSection;
  onSectionChange: (section: AnkiSettingsSection) => void;
  previewOpening: boolean;
  onOpenPreview: () => void;
  onClosePreview: () => void;
  onJumpToSmle: () => void;
  embedded?: boolean;
}

export function AnkiSettingsView({
  store,
  run,
  section,
  onSectionChange,
  previewOpening,
  onOpenPreview,
  onClosePreview,
  onJumpToSmle,
  embedded = false,
}: AnkiSettingsViewProps) {
  const [editedUrl, setEditedUrl] = useState<string>();
  const [token, setToken] = useState('');
  const [editingToken, setEditingToken] = useState(false);
  const [endpointRevealed, setEndpointRevealed] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [selection, setSelection] = useState<ProfileSettings>(DEFAULT_PROFILE_SETTINGS);
  const [includeMedia, setIncludeMedia] = useState(true);
  const [specialtyDeck, setSpecialtyDeck] = useState('');
  const [ambossSnippetInput, setAmbossSnippetInput] = useState('');
  const [ambossSnippetError, setAmbossSnippetError] = useState('');
  const [ambossSnippetSavedMsg, setAmbossSnippetSavedMsg] = useState('');
  const [ambossHelpOpen, setAmbossHelpOpen] = useState(false);
  const [ambossManualOpen, setAmbossManualOpen] = useState(false);
  const [optimisticHiddenFields, setOptimisticHiddenFields] = useState<readonly string[] | null>(null);
  const pendingHiddenRef = useRef<readonly string[]>(EMPTY_RESOURCE_FIELDS);
  const hiddenInFlightRef = useRef(0);
  const hiddenWriteChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const copyTimerRef = useRef<number | undefined>(undefined);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const driveAuth = useGoogleDriveAuth();
  const syncing = store.snapshot.status === 'syncing';
  const url = editedUrl ?? store.config.url;
  const listing = store.listing;
  const showCompactSaved = store.hasSavedToken && !store.previewMode && !editingToken;
  const pcConnected = Boolean(listing || store.snapshot.isLiveConnected);
  const driveActive = Boolean(store.driveConnected || listing?.drivePoller?.running);

  const resetDraft = () => {
    const next = resetBridgeDraft();
    setEditedUrl(next.editedUrl);
    setToken(next.token);
    setEditingToken(next.editingToken);
  };

  const handleCopyEndpoint = async () => {
    const ok = await copyTextSafe(url);
    if (!mountedRef.current) return;
    setCopyState(ok ? 'copied' : 'failed');
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setCopyState('idle');
    }, 2000);
  };

  const showPc = section === 'pc' || section === 'all';
  const showDrive = section === 'drive' || section === 'all';
  const showPrefs = section === 'prefs' || section === 'all';
  const showDev = section === 'dev' || section === 'all';

  useEffect(() => {
    if (showDrive && store.online && !store.previewMode && !store.dryRunMode && !store.driveConnected && !store.driveReady && !store.driveLoading && !store.driveError) {
      void store.prepareDrive();
    }
  }, [showDrive, store.online, store.previewMode, store.dryRunMode, store.driveConnected, store.driveReady, store.driveLoading, store.driveError, store.prepareDrive]);

  const chosenDeck = selection.deck ? listing?.decks.find(deck => deck.name === selection.deck) : undefined;
  const activeCount = chosenDeck?.activeCount ?? listing?.summary?.activeCards;
  const suspendedCount = chosenDeck?.suspendedCount ?? listing?.summary?.suspendedCards;
  const totalCount = chosenDeck?.totalCount ?? listing?.summary?.totalCards;
  const hasListingCounts =
    typeof activeCount === 'number' && typeof suspendedCount === 'number' && typeof totalCount === 'number';

  const downloadDeckInputs = listing
    ? listing.decks.map(deck => ({
      deckName: deck.name,
      dueCount: deck.activeCount ?? 0,
    }))
    : store.snapshot.decks.map(deck => ({
      deckName: deck.deckName,
      dueCount: deck.totalCards ?? deck.dueCards ?? 0,
    }));
  const downloadHasCounts = listing
    ? listing.decks.some(deck => typeof deck.activeCount === 'number')
    : false;
  const downloadTotalActive = listing
    ? (typeof listing.summary?.activeCards === 'number'
      ? listing.summary.activeCards
      : buildDeckTree(downloadDeckInputs, undefined, { preAggregated: true })
        .reduce((sum, node) => sum + node.totalDue, 0))
    : 0;

  const selectedSpecialtyDeck = store.snapshot.decks.find(item => item.deckName === specialtyDeck);
  const poller = listing?.drivePoller;
  const storedHiddenResourceFields = store.config.hiddenResourceFields ?? EMPTY_RESOURCE_FIELDS;
  const hiddenResourceFields = optimisticHiddenFields ?? storedHiddenResourceFields;
  useEffect(() => {
    if (hiddenInFlightRef.current === 0) {
      pendingHiddenRef.current = storedHiddenResourceFields;
    }
  }, [storedHiddenResourceFields]);

  const applyHiddenUpdate = (updater: (current: readonly string[]) => string[]) => {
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
        if (hiddenInFlightRef.current === 0 && mountedRef.current) setOptimisticHiddenFields(null);
      }
    });
  };
  const availableResourceFields = useMemo(() => {
    const known = collectCardKnownFieldNames(
      [...store.snapshot.dueCards, ...store.reviewCards],
      hiddenResourceFields,
    );
    return discoverProfileResourceFieldNames(store.newNoteModels, [], known);
  }, [store.snapshot.dueCards, store.reviewCards, store.newNoteModels, hiddenResourceFields]);
  const hiddenResourceCount = useMemo(
    () => new Set(hiddenResourceFields.map(normalizeResourceFieldName).filter(Boolean)).size,
    [hiddenResourceFields],
  );

  const navItems: { id: Exclude<AnkiSettingsSection, 'all'>; label: string; dot?: boolean }[] = [
    { id: 'pc', label: 'الحاسوب والتنزيل', dot: pcConnected },
    { id: 'drive', label: 'Drive والنسخ', dot: driveActive },
    { id: 'prefs', label: 'تفضيلات الدراسة' },
    { id: 'dev', label: 'أدوات المطور' },
  ];

  const statusBadge = listing && store.hasSavedToken
    ? { className: 'anki-status-pill anki-status-pill-ok', label: 'متصل • الرمز محفوظ' }
    : store.hasSavedToken
      ? { className: 'anki-status-pill anki-status-pill-warn', label: 'الرمز محفوظ محلياً' }
      : { className: 'anki-status-pill anki-status-pill-muted', label: 'غير متصل' };

  return (
    <div
      className={embedded ? 'eq-anki-settings anki-settings-shell anki-settings-embedded' : 'eq-anki-settings anki-settings-shell'}
      data-testid="anki-settings-shell"
    >
      <nav
        className={embedded ? 'anki-settings-nav anki-settings-subpills' : 'anki-settings-nav'}
        aria-label={embedded ? 'أقسام أنكي و AMBOSS' : 'أقسام الإعدادات'}
        data-testid="anki-settings-nav"
      >
        {embedded && (
          <button
            type="button"
            data-testid="anki-settings-nav-all"
            aria-current={section === 'all' ? 'page' : undefined}
            onClick={() => onSectionChange('all')}
            className={`anki-settings-nav-item ${section === 'all' ? 'anki-settings-nav-item-active' : ''}`}
          >
            <span>الكل</span>
          </button>
        )}
        {navItems.map(item => {
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`anki-settings-nav-${item.id}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSectionChange(item.id)}
              className={`anki-settings-nav-item ${active ? 'anki-settings-nav-item-active' : ''}`}
            >
              <span>{item.label}</span>
              {item.dot && <span className="anki-settings-nav-dot" aria-hidden="true" />}
            </button>
          );
        })}
        {!embedded && (
          <>
            <div className="anki-settings-nav-divider" aria-hidden="true" />
            <button
              type="button"
              data-testid="anki-settings-nav-all"
              aria-current={section === 'all' ? 'page' : undefined}
              onClick={() => onSectionChange('all')}
              className={`anki-settings-nav-item ${section === 'all' ? 'anki-settings-nav-item-active' : ''}`}
            >
              <span>عرض جميع الإعدادات</span>
            </button>
          </>
        )}
      </nav>

      <div className="anki-settings-main">
        {showPc && (
          <section className="anki-settings-section" data-testid="anki-settings-section-pc">
            <h2 className="anki-settings-section-title">الحاسوب والتنزيل</h2>

            {/* Card 1A: Connection status */}
            <div className="anki-s-card">
              <div className="anki-s-card-header">
                <div className="min-w-0">
                  <h3 className="anki-s-card-title">حالة الاتصال</h3>
                  <p className="anki-s-card-subtitle">اتصال آمن ومباشر بجسر أنكي على حاسوبك الشخصي.</p>
                </div>
                <span data-testid="anki-saved-token-indicator" className={statusBadge.className}>
                  {showCompactSaved ? <KeyRound className="h-3 w-3 shrink-0" aria-hidden="true" /> : <span className="anki-status-dot" aria-hidden="true" />}
                  <span>{statusBadge.label}</span>
                </span>
              </div>

              {showCompactSaved ? (
                <div className="space-y-4">
                  <div className="anki-endpoint-box" dir="ltr">
                    <code className="anki-endpoint-url" data-testid="anki-endpoint-url">
                      {endpointRevealed ? url : maskBridgeUrl(url)}
                    </code>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-testid="anki-endpoint-reveal-btn"
                        aria-pressed={endpointRevealed}
                        onClick={() => setEndpointRevealed(value => !value)}
                        className="anki-v3-btn !min-h-8 !px-2.5 !text-xs"
                        dir="rtl"
                      >
                        {endpointRevealed ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                        <span>{endpointRevealed ? 'إخفاء' : 'إظهار'}</span>
                      </button>
                      <button
                        type="button"
                        data-testid="anki-endpoint-copy-btn"
                        onClick={() => void handleCopyEndpoint()}
                        className="anki-v3-btn !min-h-8 !px-2.5 !text-xs"
                        dir="rtl"
                      >
                        {copyState === 'copied' ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                        <span>{copyState === 'copied' ? 'تم النسخ' : copyState === 'failed' ? 'تعذّر النسخ' : 'نسخ'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="anki-s-rows">
                    {store.profiles.length > 0 && (
                      <div className="anki-s-row">
                        <div className="anki-s-row-meta">
                          <span className="anki-s-row-label">ملف أنكي المحفوظ</span>
                          <span className="anki-s-row-hint">الملف النشط للبطاقات المحفوظة على هذا الجهاز.</span>
                        </div>
                        <div className="anki-s-row-control">
                          <select
                            aria-label="ملف أنكي المحفوظ"
                            data-testid="anki-settings-profile-select"
                            className="anki-v3-input !w-auto min-w-[160px]"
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
                        </div>
                      </div>
                    )}

                    <div className="anki-s-row">
                      <div className="anki-s-row-meta">
                        <span className="anki-s-row-label">إدارة الجلسة</span>
                        <span className="anki-s-row-hint">إعادة التحقق من الجسر أو تحديث رمز الجهاز المحفوظ محلياً.</span>
                      </div>
                      <div className="anki-s-row-control">
                        <button
                          type="button"
                          className="anki-v3-btn"
                          data-testid="anki-reconnect-bridge-btn"
                          disabled={syncing || store.dryRunMode}
                          onClick={() => run(store.reconnectBridge)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>إعادة الاتصال</span>
                        </button>
                        <button
                          type="button"
                          className="anki-v3-btn"
                          data-testid="anki-change-token-btn"
                          disabled={syncing || store.dryRunMode}
                          onClick={() => { setToken(''); setEditingToken(true); }}
                        >
                          تغيير الرمز
                        </button>
                        <button
                          type="button"
                          className="anki-v3-btn anki-v3-btn-danger"
                          data-testid="anki-forget-token-btn"
                          disabled={syncing || store.dryRunMode}
                          onClick={() => run(async () => {
                            await store.forgetBridgeToken();
                            resetDraft();
                          })}
                        >
                          نسيان الرمز
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <form
                  className="grid gap-4"
                  onSubmit={event => {
                    event.preventDefault();
                    const suppliedToken = token;
                    setToken('');
                    run(async () => {
                      const ok = await store.connectBridge(url, suppliedToken, store.config.rememberBridgeToken);
                      const next = nextBridgeDraftAfterConnect({ editedUrl, token: '', editingToken }, ok);
                      setEditedUrl(next.editedUrl);
                      setEditingToken(next.editingToken);
                    });
                  }}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="عنوان الجسر">
                      <input
                        dir="ltr"
                        className="anki-v3-input"
                        value={url}
                        type="url"
                        required
                        data-testid="anki-bridge-url-input"
                        onChange={event => {
                          setEditedUrl(event.target.value);
                          setToken('');
                          store.disconnectBridge();
                        }}
                        disabled={syncing || store.dryRunMode}
                      />
                    </Field>
                    <Field label="رمز الجهاز">
                      <input
                        dir="ltr"
                        className="anki-v3-input"
                        type="password"
                        required={!store.previewMode && !store.hasSavedToken}
                        autoComplete="off"
                        value={token}
                        disabled={syncing || store.dryRunMode}
                        placeholder={store.hasSavedToken && !store.previewMode ? 'محفوظ محلياً — أدخل رمزاً جديداً أو اتركه فارغاً' : undefined}
                        data-testid="anki-bridge-key-input"
                        onChange={event => setToken(event.target.value)}
                      />
                    </Field>
                  </div>

                  <div className="anki-s-row !border-t-0 !py-0">
                    <div className="anki-s-row-meta">
                      <span className="anki-s-row-label">تذكّر رمز الجهاز محلياً</span>
                      <span className="anki-s-row-hint">يُحفظ على هذا الجهاز فقط ولا يُرسل إلى السحابة أو النسخ الاحتياطية.</span>
                    </div>
                    <ToggleSwitch
                      checked={store.config.rememberBridgeToken}
                      disabled={syncing || store.previewMode || store.dryRunMode}
                      testId="anki-remember-token-toggle"
                      label="تذكّر رمز الجهاز محلياً على هذا الجهاز فقط"
                      onChange={checked => run(() => store.updateConfig({ rememberBridgeToken: checked }))}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      className="anki-v3-btn anki-v3-btn-primary"
                      data-testid="anki-test-connection-btn"
                      disabled={syncing || store.dryRunMode || (!store.previewMode && !token.trim() && !store.hasSavedToken)}
                    >
                      اتصال وعرض المجموعات
                    </button>
                    {store.hasSavedToken && !store.previewMode && (
                      <button type="button" className="anki-v3-btn" disabled={syncing} onClick={resetDraft}>
                        إلغاء
                      </button>
                    )}
                  </div>
                </form>
              )}

              {store.bridgeNotice && !store.previewMode && (
                <p role="status" className="text-xs text-[var(--anki-text-muted)]" data-testid="anki-bridge-notice">
                  {store.bridgeNotice}
                </p>
              )}
            </div>

            {/* Card 1B: Offline download scope */}
            <div className="anki-s-card">
              <div className="anki-s-card-header">
                <div className="min-w-0">
                  <h3 className="anki-s-card-title">نطاق التنزيل للمراجعة دون اتصال</h3>
                  <p className="anki-s-card-subtitle">
                    {listing
                      ? `الملف المتصل: ${listing.profileName}`
                      : 'اختر المجموعة والفترة لتنزيل البطاقات النشطة فقط.'}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid min-w-0 gap-1.5 text-sm font-medium text-[var(--anki-text)]">
                  <span>المجموعة</span>
                  <AnkiDeckPicker
                    value={selection.deck}
                    onChange={deck => setSelection(current => ({ ...current, deck }))}
                    decks={downloadDeckInputs}
                    totalDueCount={downloadTotalActive}
                    preAggregated={Boolean(listing)}
                    showCounts={downloadHasCounts}
                    countLabel="نشطة"
                    filterToggleLabel="النشطة فقط"
                    fullWidth
                    disabled={syncing || store.dryRunMode}
                    testIdPrefix="anki-download-deck"
                  />
                </div>
                <Field label="الفترة">
                  <select
                    className="anki-v3-input"
                    value={selection.horizon}
                    data-testid="anki-download-horizon-select"
                    disabled={syncing || store.dryRunMode}
                    onChange={event => setSelection(current => ({ ...current, horizon: event.target.value as ReviewHorizon }))}
                  >
                    {Object.entries(horizonOptions).map(([key, label]) => (
                      <option key={key} value={key}>{label}</option>
                    ))}
                  </select>
                </Field>
              </div>

              <div className="anki-s-rows">
                <div className="anki-s-row">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">عرض المجموعات الفرعية</span>
                    <span className="anki-s-row-hint">يشمل البطاقات داخل كل المجموعات المتفرعة من الاختيار.</span>
                  </div>
                  <ToggleSwitch
                    checked={selection.subdecks}
                    disabled={syncing || store.dryRunMode}
                    label="عرض المجموعات الفرعية"
                    onChange={checked => setSelection(current => ({ ...current, subdecks: checked }))}
                  />
                </div>
                <div className="anki-s-row">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">تنزيل الصور والوسائط لهذا النطاق</span>
                    <span className="anki-s-row-hint">يحفظ الصور والتسجيلات الصوتية محلياً لتعمل دون إنترنت.</span>
                  </div>
                  <ToggleSwitch
                    checked={includeMedia}
                    disabled={syncing || store.dryRunMode}
                    label="تنزيل الصور والوسائط لهذا النطاق"
                    onChange={checked => setIncludeMedia(checked)}
                  />
                </div>
              </div>

              <div className="anki-stat-grid anki-stat-grid-3" data-testid="anki-active-count-summary">
                <div className="anki-stat-tile">
                  <span className="anki-stat-value">{hasListingCounts ? activeCount.toLocaleString('en-US') : '—'}</span>
                  <span className="anki-stat-label">بطاقة نشطة</span>
                </div>
                <div className="anki-stat-tile">
                  <span className="anki-stat-value">{hasListingCounts ? suspendedCount.toLocaleString('en-US') : '—'}</span>
                  <span className="anki-stat-label">موقوفة مستبعدة</span>
                </div>
                <div className="anki-stat-tile">
                  <span className="anki-stat-value">{hasListingCounts ? totalCount.toLocaleString('en-US') : '—'}</span>
                  <span className="anki-stat-label">الإجمالي</span>
                </div>
              </div>

              {syncing && (
                <p role="status" className="text-sm text-[var(--anki-text-muted)]">
                  {store.progress
                    ? `${store.progress.media ? 'الوسائط المفحوصة ' : 'البطاقات المنزّلة '}${store.progress.loaded} / ${store.progress.total}`
                    : 'جارٍ قراءة أنكي…'}
                </p>
              )}

              <div className="anki-s-footer">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="anki-v3-btn anki-v3-btn-primary"
                    disabled={syncing || !listing || store.dryRunMode}
                    onClick={() => run(() => store.syncWithAnkiDesktop(selection, includeMedia))}
                  >
                    تنزيل للمراجعة دون اتصال
                  </button>
                  {listing?.syncWriteEnabled && (
                    <button
                      type="button"
                      className="anki-v3-btn"
                      data-testid="anki-sync-changes"
                      disabled={syncing || store.dryRunMode || listing.profileId !== store.profileId || listing.collectionId !== store.collectionId}
                      onClick={() => run(store.syncChanges)}
                    >
                      مزامنة التغييرات مع الحاسوب
                    </button>
                  )}
                </div>
                <span className="text-xs text-[var(--anki-text-muted)]">
                  {formatLastSyncedArabic(store.snapshot.lastSyncedAt)}
                </span>
              </div>

              {listing && !listing.syncWriteEnabled && (
                <p className="text-xs text-[var(--anki-amber)] bg-[var(--anki-amber-bg)] border border-[var(--anki-amber-border)] rounded-xl px-3 py-2">
                  اتصال الحاسوب للقراءة فقط. يمكنك نسخ التغييرات إلى Drive أو تصديرها.
                </p>
              )}
            </div>

            {/* Card 1C: Local media cache */}
            <div className="anki-s-card">
              <div className="anki-s-row !border-t-0 !py-0">
                <div className="anki-s-row-meta">
                  <h3 className="anki-s-card-title">وسائط الحاسوب المحفوظة</h3>
                  <span className="anki-s-row-hint tabular-nums">
                    {store.mediaUsage.files.toLocaleString('en-US')} ملف · {(store.mediaUsage.bytes / 1048576).toFixed(1)} ميغابايت
                  </span>
                </div>
                <div className="anki-s-row-control">
                  <button
                    type="button"
                    className="anki-v3-btn anki-v3-btn-danger-hover"
                    disabled={syncing || !store.mediaUsage.files || store.dryRunMode}
                    onClick={() => run(store.clearLibraryMedia)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>إخلاء وسائط مكتبة الحاسوب</span>
                  </button>
                </div>
              </div>
              {store.mediaMessage && (
                <p className="text-xs text-[var(--anki-text-muted)]" role="status">{store.mediaMessage}</p>
              )}
            </div>
          </section>
        )}

        {showDrive && (
          <section className="anki-settings-section" data-testid="anki-settings-section-drive">
            <h2 className="anki-settings-section-title">Drive والنسخ الاحتياطي</h2>

            {/* Card 2A: Google Drive sync */}
            <div className="anki-s-card">
              <div className="anki-s-card-header">
                <div className="min-w-0">
                  <h3 className="anki-s-card-title">مزامنة Google Drive</h3>
                  <p className="anki-s-card-subtitle">
                    {poller?.lastSuccessAt
                      ? `آخر دمج تلقائي: ${formatLastSyncedArabic(poller.lastSuccessAt)}`
                      : 'نسخ التغييرات المحلية احتياطياً لتُدمج لاحقاً مع أنكي على الحاسوب.'}
                  </p>
                  <p className="mt-1 text-xs text-[var(--anki-text-muted)]" data-testid="anki-drive-unified-note">
                    يستخدم نفس حساب Google Drive الموحّد عبر إيقاع (العادات، SMLE، وأنكي).
                  </p>
                  {(driveAuth.userEmail || driveAuth.userDisplayName) && (
                    <p className="mt-1 text-xs font-medium text-[var(--anki-text)]" data-testid="anki-drive-account-label">
                      <span>الحساب المرتبط: </span>
                      <span dir="auto">{driveAuth.userDisplayName || driveAuth.userEmail}</span>
                      {driveAuth.userEmail && driveAuth.userDisplayName && (
                        <span dir="ltr" className="text-[var(--anki-text-muted)]"> ({driveAuth.userEmail})</span>
                      )}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    data-testid="anki-browser-drive-status"
                    className={`anki-status-pill ${store.driveConnected ? 'anki-status-pill-ok' : 'anki-status-pill-warn'}`}
                  >
                    <span className="anki-status-dot" aria-hidden="true" />
                    <span>{store.driveConnected ? 'رفع المتصفح: متصل' : 'رفع المتصفح: غير متصل'}</span>
                  </span>
                  {poller && (
                    <span
                      data-testid="anki-drive-poller-status"
                      className={`anki-status-pill ${poller.running ? 'anki-status-pill-ok' : 'anki-status-pill-muted'}`}
                    >
                      <span className="anki-status-dot" aria-hidden="true" />
                      <span>{poller.running ? 'دمج الحاسوب التلقائي: نشط' : 'دمج الحاسوب التلقائي: متوقف'}</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="anki-stat-grid">
                <div className="anki-stat-tile">
                  <span className="anki-stat-value">{store.queue.pending}</span>
                  <span className="anki-stat-label">في انتظار النسخ</span>
                </div>
                <div className="anki-stat-tile">
                  <span className="anki-stat-value">{store.queue.backedUp}</span>
                  <span className="anki-stat-label">بانتظار الدمج</span>
                </div>
                <div className="anki-stat-tile">
                  <span className="anki-stat-value">{poller ? poller.archivedBatches : '—'}</span>
                  <span className="anki-stat-label">مؤرشفة</span>
                </div>
                <div className="anki-stat-tile">
                  <span className="anki-stat-value">{poller ? poller.heldBatches : '—'}</span>
                  <span className="anki-stat-label">دفعات معلّقة</span>
                </div>
              </div>

              {!poller && (
                <p className="text-xs text-[var(--anki-text-faint)]">
                  تظهر عدادات المؤرشفة والدفعات المعلّقة عند الاتصال بجسر الحاسوب مع تفعيل الدمج التلقائي.
                </p>
              )}

              {poller?.lastError && (
                <p role="alert" className="text-xs text-[var(--anki-again)] bg-[var(--anki-again-bg)] border border-[var(--anki-again-border)] rounded-xl px-3 py-2">
                  آخر خطأ في دمج Drive: {poller.lastError}
                </p>
              )}

              {store.driveError && (
                <p role="alert" className="text-xs text-[var(--anki-again)] bg-[var(--anki-again-bg)] border border-[var(--anki-again-border)] rounded-xl px-3 py-2">
                  {store.driveError}
                </p>
              )}

              <div className="anki-s-footer">
                <div className="flex flex-wrap items-center gap-2">
                  {store.driveConnected ? (
                    <>
                      <button
                        type="button"
                        className="anki-v3-btn anki-v3-btn-primary"
                        disabled={store.driveBusy || !store.queue.pending || store.dryRunMode}
                        onClick={() => run(store.backup)}
                      >
                        {store.driveBusy ? 'جارٍ النسخ…' : 'نسخ الآن'}
                      </button>
                      <button
                        type="button"
                        className="anki-v3-btn"
                        disabled={store.dryRunMode}
                        onClick={store.disconnectDrive}
                      >
                        قطع اتصال Drive
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      data-testid="anki-drive-connect-btn"
                      className="anki-v3-btn anki-v3-btn-primary"
                      disabled={store.dryRunMode || (!store.previewMode && (!store.online || store.driveLoading || store.driveConnecting))}
                      onClick={() => run(store.connectDrive)}
                    >
                      {store.previewMode
                        ? 'ربط Google Drive'
                        : store.driveLoading
                          ? 'جارٍ تجهيز Drive…'
                          : store.driveConnecting
                            ? 'جارٍ الاتصال بـ Drive…'
                            : driveAuth.status === 'needs_reconnect'
                              ? 'تحديث الاتصال'
                              : store.driveError && !store.driveReady
                                ? 'إعادة تحميل تسجيل الدخول'
                                : 'ربط Google Drive'}
                    </button>
                  )}
                  {listing?.syncWriteEnabled && poller && (
                    <button
                      type="button"
                      className="anki-v3-btn"
                      data-testid="anki-drive-ingest-btn"
                      disabled={syncing || store.dryRunMode}
                      onClick={() => run(store.triggerDriveIngest)}
                    >
                      دمج نسخ Drive الآن
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Card 2B: Manual export & conflict queue */}
            <div className="anki-s-card">
              <div className="anki-s-card-header">
                <h3 className="anki-s-card-title">التصدير وتعارضات المزامنة</h3>
              </div>

              <div className="anki-s-rows">
                <div className="anki-s-row">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">التصدير اليدوي</span>
                    <span className="anki-s-row-hint">تنزيل العمليات المعلّقة كملف احتياطي على جهازك.</span>
                  </div>
                  <div className="anki-s-row-control">
                    <button
                      type="button"
                      className="anki-v3-btn"
                      disabled={!store.profileId || store.dryRunMode}
                      onClick={() => run(() => store.exportPending(false))}
                    >
                      تصدير JSON
                    </button>
                    <button
                      type="button"
                      className="anki-v3-btn"
                      disabled={!store.profileId || store.dryRunMode}
                      onClick={() => run(() => store.exportPending(true))}
                    >
                      تصدير ZIP
                    </button>
                  </div>
                </div>

                {store.profileId && <ConflictRow key={store.profileId} store={store} />}
              </div>
            </div>
          </section>
        )}

        {showPrefs && (
          <section className="anki-settings-section" data-testid="anki-settings-section-prefs">
            <h2 className="anki-settings-section-title">تفضيلات الدراسة</h2>

            {/* Card 3A: Study preferences */}
            <div className="anki-s-card">
              <div className="anki-s-rows">
                <div className="anki-s-row">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">الهدف اليومي</span>
                    <span className="anki-s-row-hint">عدد البطاقات المستهدف يومياً (10 – 500).</span>
                  </div>
                  <form
                    className="anki-s-row-control"
                    onSubmit={event => {
                      event.preventDefault();
                      const goal = Number(new FormData(event.currentTarget).get('goal'));
                      run(() => store.updateConfig({ dailyCardGoal: goal }));
                    }}
                  >
                    <input
                      name="goal"
                      aria-label="الهدف اليومي"
                      className="anki-v3-input !w-24 text-center tabular-nums"
                      key={store.config.dailyCardGoal}
                      type="number"
                      min={10}
                      max={500}
                      defaultValue={store.config.dailyCardGoal}
                      disabled={store.dryRunMode}
                      required
                    />
                    <button type="submit" className="anki-v3-btn" disabled={store.dryRunMode}>
                      حفظ الهدف
                    </button>
                  </form>
                </div>

                <div className="anki-s-row">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">تحديث النطاق الأخير عند الاتصال</span>
                    <span className="anki-s-row-hint">يحدّث البطاقات تلقائياً فور توفر اتصال بالجسر.</span>
                  </div>
                  <ToggleSwitch
                    checked={store.config.autoSyncOnOpen}
                    disabled={store.dryRunMode}
                    label="تحديث النطاق الأخير عند الاتصال"
                    onChange={checked => run(() => store.updateConfig({ autoSyncOnOpen: checked }))}
                  />
                </div>

                <div className="anki-s-row">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">عرض أوقات المراجعة على أزرار التقييم</span>
                    <span className="anki-s-row-hint">تقدير المدة القادمة لكل تقييم بناءً على إعدادات FSRS.</span>
                  </div>
                  <ToggleSwitch
                    checked={store.config.showRatingIntervals}
                    disabled={store.dryRunMode}
                    testId="anki-show-rating-intervals-toggle"
                    label="عرض أوقات المراجعة على أزرار التقييم"
                    onChange={checked => run(() => store.updateConfig({ showRatingIntervals: checked }))}
                  />
                </div>
              </div>

              <p className="text-xs text-[var(--anki-text-faint)] pt-1 border-t border-[var(--anki-border)]">
                يمكنك تبديل المظهر النهاري والليلي مباشرة من الشريط العلوي.
              </p>
            </div>

            {/* Card 3A-bis: Global extra-field / hint buttons visibility */}
            <div className="anki-s-card" data-testid="anki-settings-resource-card">
              <div className="anki-s-card-header">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="anki-s-card-title">أزرار الحقول الإضافية</h3>
                    {hiddenResourceCount > 0 && (
                      <span
                        data-testid="anki-settings-resource-badge"
                        className="rounded-full bg-[var(--anki-amber-bg)] border border-[var(--anki-amber-border)] px-2 py-0.5 text-[11px] font-semibold text-[var(--anki-amber)] whitespace-nowrap"
                      >
                        مخفي {hiddenResourceCount}
                      </span>
                    )}
                  </div>
                  <p className="anki-s-card-subtitle">
                    يُطبّق على جميع البطاقات (بما فيها بطاقات إخفاء الصور) لإظهار أو إخفاء أزرار الموارد والتلميحات.
                  </p>
                </div>
                {hiddenResourceCount > 0 && (
                  <button
                    type="button"
                    data-testid="anki-settings-resource-show-all"
                    onClick={() => applyHiddenUpdate(() => [])}
                    className="anki-v3-btn !min-h-8 !px-3 !text-xs whitespace-nowrap"
                  >
                    إظهار الكل
                  </button>
                )}
              </div>

              {availableResourceFields.length === 0 ? (
                <p className="text-xs text-[var(--anki-text-muted)]">
                  لا توجد حقول إضافية في البطاقات الحالية.
                </p>
              ) : (
                <div
                  className="max-h-56 overflow-y-auto divide-y divide-[var(--anki-border)] rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface-subtle)]"
                  data-testid="anki-settings-resource-list"
                >
                  {availableResourceFields.map(name => {
                    const visible = !isResourceFieldHidden(name, hiddenResourceFields);
                    return (
                      <label
                        key={name}
                        data-testid={`anki-settings-resource-item-${name}`}
                        className="flex min-h-[40px] items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-[var(--anki-surface-inset)] cursor-pointer touch-manipulation"
                      >
                        <bdi
                          dir="ltr"
                          className={`min-w-0 truncate font-medium ${visible ? 'text-[var(--anki-text)]' : 'text-[var(--anki-text-muted)] line-through'}`}
                        >
                          {name}
                        </bdi>
                        <input
                          type="checkbox"
                          checked={visible}
                          onChange={event => {
                            const visible = event.target.checked;
                            applyHiddenUpdate(current => toggleHiddenResourceField(current, name, visible));
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Card 3B: Deck-to-specialty mapping */}
            {store.profileId && (
              <div className="anki-s-card">
                <div className="anki-s-card-header">
                  <div className="min-w-0">
                    <h3 className="anki-s-card-title">ربط المجموعات بالتخصصات</h3>
                    <p className="anki-s-card-subtitle">صنّف مجموعاتك لربطها بسلاسة مع محاضرات SMLE.</p>
                  </div>
                  <button type="button" className="anki-v3-btn" onClick={onJumpToSmle}>
                    الانتقال إلى المحاضرات ←
                  </button>
                </div>

                <Field label="المجموعة المحفوظة">
                  <select
                    className="anki-v3-input"
                    dir="auto"
                    value={specialtyDeck}
                    disabled={store.dryRunMode}
                    onChange={event => setSpecialtyDeck(event.target.value)}
                  >
                    <option value="">اختر مجموعة</option>
                    {store.snapshot.decks.map(item => (
                      <option key={item.deckName} value={item.deckName}>{item.deckName}</option>
                    ))}
                  </select>
                </Field>

                {selectedSpecialtyDeck && (
                  <form
                    className="flex flex-wrap items-end gap-2"
                    key={selectedSpecialtyDeck.deckName}
                    onSubmit={event => {
                      event.preventDefault();
                      const specialty = String(new FormData(event.currentTarget).get('specialty')).trim();
                      run(() => store.updateDeckSpecialty(selectedSpecialtyDeck.deckName, specialty || 'Other'));
                    }}
                  >
                    <div className="flex-1 min-w-[180px]">
                      <Field label="التخصص">
                        <input
                          className="anki-v3-input"
                          dir="auto"
                          name="specialty"
                          defaultValue={selectedSpecialtyDeck.specialty}
                          disabled={store.dryRunMode}
                        />
                      </Field>
                    </div>
                    <button type="submit" className="anki-v3-btn anki-v3-btn-primary" disabled={store.dryRunMode}>
                      حفظ التخصص
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Card 3C: Full Phase 2 Arabic RTL AMBOSS Settings */}
            <div className="anki-s-card" data-testid="anki-amboss-settings-card">
              <div className="anki-s-card-header">
                <div className="min-w-0">
                  <h3 className="anki-s-card-title">تلميحات AMBOSS</h3>
                  <p className="anki-s-card-subtitle">
                    تمييز المصطلحات الطبية وعرض تعريفات سريعة مع ذاكرة محلية فورية دون تنفيذ أي سكربتات خارجية.
                  </p>
                </div>
                <span
                  data-testid="anki-amboss-status-badge"
                  className={
                    store.ambossMeta?.status === 'auth_expired' || store.ambossMeta?.status === 'error'
                      ? 'anki-status-pill anki-status-pill-warn'
                      : store.ambossMeta?.status === 'offline'
                        ? 'anki-status-pill anki-status-pill-warn'
                        : store.ambossMeta?.activeSource
                          ? 'anki-status-pill anki-status-pill-ok'
                          : 'anki-status-pill anki-status-pill-muted'
                  }
                >
                  <span className="anki-status-dot" aria-hidden="true" />
                  <span>
                    {store.ambossMeta?.status === 'auth_expired'
                      ? 'انتهت صلاحية الربط — أعد المزامنة من أنكي الحاسوب'
                      : store.ambossMeta?.status === 'offline'
                        ? 'غير متصل'
                        : store.ambossMeta?.activeSource === 'manual'
                          ? 'ربط يدوي'
                          : store.ambossMeta?.activeSource === 'template'
                            ? 'تم الاكتشاف تلقائياً من القوالب'
                            : 'غير مرتبط'}
                  </span>
                </span>
              </div>

              {(store.dryRunMode || store.previewMode) && (
                <p className="text-xs text-[var(--anki-amber)] bg-[var(--anki-amber-bg)] border border-[var(--anki-amber-border)] rounded-xl px-3 py-2" data-testid="anki-amboss-mode-notice">
                  {store.dryRunMode
                    ? 'في وضع التجربة، تبقى التلميحات تعمل للقراءة فقط باستخدام الإعدادات المحفوظة — تغيير الإعدادات أو مسح الذاكرة معطّل.'
                    : 'معطّل في وضع المعاينة — لا يتم قراءة أو حفظ بيانات AMBOSS أو الاتصال بالخارج.'}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-3 py-2 text-xs">
                <span className="text-[var(--anki-text-muted)] tabular-nums" data-testid="anki-amboss-cache-count">
                  محفوظ محلياً: {(store.ambossMeta?.cachedDefinitionsCount ?? 0).toLocaleString('en-US')} مصطلح
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!store.previewMode && (store.ambossMeta?.status === 'auth_expired' || store.ambossMeta?.status === 'error' || store.ambossMeta?.status === 'offline') && (
                    <button
                      type="button"
                      data-testid="anki-amboss-settings-retry-btn"
                      onClick={() => run(store.retryAmbossConnection)}
                      className="anki-v3-btn !min-h-7 !px-2.5 !text-xs gap-1"
                    >
                      <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>إعادة المحاولة</span>
                    </button>
                  )}
                  {store.profileId && (store.ambossMeta?.hasManualSnippet || (store.ambossMeta?.cachedDefinitionsCount ?? 0) > 0) && (
                    <button
                      type="button"
                      data-testid="anki-amboss-clear-btn"
                      disabled={store.dryRunMode || store.previewMode}
                      onClick={() => {
                        setAmbossSnippetInput('');
                        setAmbossSnippetError('');
                        setAmbossSnippetSavedMsg('');
                        run(async () => {
                          if (store.ambossMeta?.hasManualSnippet) {
                            await store.clearManualAmbossCredential();
                          } else {
                            await store.clearAmbossDefinitionCache();
                          }
                        });
                      }}
                      className="anki-v3-btn anki-v3-btn-danger !min-h-7 !px-2.5 !text-xs gap-1"
                    >
                      <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{store.ambossMeta?.hasManualSnippet ? 'قطع الربط ومسح الذاكرة' : 'مسح الذاكرة المؤقتة'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="anki-s-rows">
                <div className="anki-s-row">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">تفعيل تلميحات AMBOSS</span>
                    <span className="anki-s-row-hint">يعمل افتراضياً بعد إظهار الإجابة فقط لتفادي كشف الحذف.</span>
                  </div>
                  <ToggleSwitch
                    checked={Boolean(store.ambossSettings?.enabled)}
                    disabled={!store.profileId || store.dryRunMode || store.previewMode}
                    testId="anki-amboss-enable-toggle"
                    label="تفعيل تلميحات AMBOSS"
                    onChange={checked => {
                      setAmbossSnippetError('');
                      setAmbossSnippetSavedMsg('');
                      run(() => store.updateAmbossSettings({ enabled: checked }));
                    }}
                  />
                </div>

                <div className="anki-s-row">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">إظهار التلميحات على الوجه الأمامي للسؤال</span>
                    <span className="anki-s-row-hint">تبقى الإجابات المخفية في بطاقات الحذف (Cloze) محمية ولن تُرسَل أو تُميَّز أبداً.</span>
                  </div>
                  <ToggleSwitch
                    checked={Boolean(store.ambossSettings?.showOnQuestion)}
                    disabled={!store.profileId || store.dryRunMode || store.previewMode}
                    testId="anki-amboss-show-on-question-toggle"
                    label="إظهار التلميحات على الوجه الأمامي للسؤال"
                    onChange={checked => {
                      run(() => store.updateAmbossSettings({ showOnQuestion: checked }));
                    }}
                  />
                </div>

                <div className="anki-s-row flex-wrap">
                  <div className="anki-s-row-meta">
                    <span className="anki-s-row-label">لون خط تمييز المصطلحات</span>
                    <span className="anki-s-row-hint">يتحدّث مباشرة في البطاقات المفتوحة دون إعادة الاتصال.</span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="لون خط تمييز المصطلحات"
                    data-testid="anki-amboss-color-presets"
                    className="flex flex-wrap items-center gap-2"
                  >
                    {AMBOSS_HIGHLIGHT_COLOR_PRESETS.map(preset => {
                      const active = (store.ambossSettings?.highlightColor || '#0fcad4').toLowerCase() === preset.color.toLowerCase();
                      return (
                        <button
                          key={preset.color}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          aria-label={preset.label}
                          title={preset.label}
                          data-testid={`anki-amboss-color-${preset.color.slice(1)}`}
                          disabled={!store.profileId || store.dryRunMode || store.previewMode}
                          onClick={() => run(() => store.updateAmbossSettings({ highlightColor: preset.color }))}
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                            active ? 'scale-105 border-[var(--anki-text)] ring-2 ring-[var(--anki-border-strong)]' : 'border-transparent hover:scale-105'
                          }`}
                          style={{ backgroundColor: preset.color }}
                        >
                          {active && <Check className="h-3.5 w-3.5 text-white drop-shadow" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {store.ambossMeta?.status === 'auth_expired' && !store.previewMode && (
                <p role="alert" className="text-xs text-[var(--anki-again)] bg-[var(--anki-again-bg)] border border-[var(--anki-again-border)] rounded-xl px-3 py-2">
                  انتهت صلاحية ربط AMBOSS — قم بالمزامنة من أنكي الحاسوب
                </p>
              )}

              {/* Collapsible Setup Instructions & Optional Manual Snippet Fallback */}
              <div className="space-y-2 pt-2 border-t border-[var(--anki-border)]">
                <button
                  type="button"
                  data-testid="anki-amboss-help-toggle"
                  aria-expanded={ambossHelpOpen}
                  onClick={() => setAmbossHelpOpen(open => !open)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-subtle)] hover:text-[var(--anki-text)] cursor-pointer transition-colors"
                >
                  <span>طريقة الإعداد من أنكي الحاسوب</span>
                  <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${ambossHelpOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
                {ambossHelpOpen && (
                  <ol className="list-decimal space-y-1.5 rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] ps-6 pe-3 py-2.5 text-xs leading-relaxed text-[var(--anki-text-muted)]">
                    <li>افتح إضافة AMBOSS في أنكي الحاسوب.</li>
                    <li>انتقل إلى <bdi dir="ltr" className="font-semibold text-[var(--anki-text)]">AMBOSS → Settings → Enable Mobile Support</bdi>.</li>
                    <li>أعد مزامنة البطاقات من جسر الحاسوب وسيتم اكتشاف الربط تلقائياً.</li>
                  </ol>
                )}

                {store.profileId && (
                  <div className="rounded-xl border border-[var(--anki-border)] overflow-hidden">
                    <button
                      type="button"
                      data-testid="anki-amboss-manual-toggle"
                      aria-expanded={ambossManualOpen}
                      onClick={() => setAmbossManualOpen(open => !open)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-subtle)] hover:text-[var(--anki-text)] cursor-pointer transition-colors"
                    >
                      <span>ربط يدوي احتياطي (لصق snippet أو data-addon)</span>
                      <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${ambossManualOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </button>
                    {ambossManualOpen && (
                      <form
                        className="space-y-2.5 border-t border-[var(--anki-border)] p-3"
                        onSubmit={event => {
                          event.preventDefault();
                          setAmbossSnippetError('');
                          setAmbossSnippetSavedMsg('');
                          const raw = ambossSnippetInput;
                          setAmbossSnippetInput('');
                          void store.saveManualAmbossSnippet(raw).then(result => {
                            if (result.ok) {
                              setAmbossSnippetSavedMsg('تم حفظ بيانات ربط AMBOSS محلياً على هذا الجهاز.');
                            } else {
                              setAmbossSnippetError(result.reason || 'تعذّر التحقق من بيانات AMBOSS.');
                            }
                          });
                        }}
                      >
                        <Field label="لصق snippet أو قيمة data-addon يدوياً (مقنّع)">
                          <input
                            type="password"
                            dir="ltr"
                            autoComplete="off"
                            value={ambossSnippetInput}
                            disabled={store.dryRunMode || store.previewMode}
                            placeholder={store.ambossMeta?.hasManualSnippet ? 'محفوظ محلياً — أدخل قيمة جديدة للاستبدال' : 'data-addon أو <script id="amboss-snippet" ...>'}
                            data-testid="anki-amboss-snippet-input"
                            onChange={event => {
                              setAmbossSnippetInput(event.target.value);
                              setAmbossSnippetError('');
                              setAmbossSnippetSavedMsg('');
                            }}
                            className="anki-v3-input"
                          />
                        </Field>
                        {ambossSnippetError && (
                          <p role="alert" className="text-xs text-[var(--anki-again)]" data-testid="anki-amboss-snippet-error">
                            {ambossSnippetError}
                          </p>
                        )}
                        {ambossSnippetSavedMsg && (
                          <p role="status" className="text-xs text-[var(--anki-good)]" data-testid="anki-amboss-snippet-saved">
                            {ambossSnippetSavedMsg}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="submit"
                            data-testid="anki-amboss-save-btn"
                            disabled={store.dryRunMode || store.previewMode || !ambossSnippetInput.trim()}
                            className="anki-v3-btn anki-v3-btn-primary"
                          >
                            حفظ
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {showDev && (
          <section className="anki-settings-section" data-testid="anki-settings-section-dev">
            <h2 className="anki-settings-section-title">أدوات المطور</h2>

            <div className="anki-s-card-dev" data-testid="anki-preview-settings-card">
              <div className="space-y-1">
                <h3 className="anki-s-card-title">وضع المعاينة للتصميم</h3>
                <p className="anki-s-card-subtitle">
                  استعرض جميع أنواع البطاقات ونوافذ المزامنة ببيانات تجريبية في الذاكرة فقط دون أي اتصال بالحاسوب أو Google Drive.
                </p>
              </div>
              <div>
                {store.previewMode ? (
                  <button
                    type="button"
                    data-testid="anki-preview-settings-exit-btn"
                    onClick={onClosePreview}
                    className="anki-v3-btn"
                  >
                    الخروج من وضع المعاينة
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={previewOpening}
                    data-testid="anki-preview-enable-btn"
                    onClick={onOpenPreview}
                    className="anki-v3-btn anki-v3-btn-primary"
                  >
                    تفعيل وضع معاينة البطاقات (UI Preview Mode)
                  </button>
                )}
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
