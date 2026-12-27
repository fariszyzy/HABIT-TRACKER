import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronDown, ExternalLink, Settings } from 'lucide-react';
import type { useAnkiStore } from '../../hooks/useAnkiStore';
import { formatLastSyncedArabic } from '../../lib/ankiCloze';
import {
  collectCardKnownFieldNames,
  discoverProfileResourceFieldNames,
  isResourceFieldHidden,
  normalizeResourceFieldName,
  toggleHiddenResourceField,
} from '../../lib/ankiResourceFields';
import type { ReviewHorizon } from '../../types/anki';
import { FloatingPopover } from '../ui/FloatingPopover';

const horizons: Record<ReviewHorizon, string> = {
  today: 'اليوم', next7: 'الأيام السبعة القادمة', whole: 'المجموعة كاملة',
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="eq-anki-field">{label}{children}</label>;
}

const EMPTY_RESOURCE_FIELDS: readonly string[] = [];

export function AnkiFilterPopover({
  open, anchor, store, remaining, run, onDismiss, onToggleDryRun, onSettings,
  availableResourceFields, hiddenResourceFields, onChangeHiddenResourceFields,
}: {
  open: boolean;
  anchor: RefObject<HTMLButtonElement | null>;
  store: ReturnType<typeof useAnkiStore>;
  remaining: number;
  run: (task: () => Promise<unknown>) => void;
  onDismiss: () => void;
  onToggleDryRun: () => void;
  onSettings: (section: 'pc' | 'all') => void;
  availableResourceFields?: readonly string[];
  hiddenResourceFields?: readonly string[];
  onChangeHiddenResourceFields?: (updater: (current: readonly string[]) => string[]) => void;
}) {
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [localHidden, setLocalHidden] = useState<readonly string[] | null>(null);
  const pendingHiddenRef = useRef<readonly string[]>(EMPTY_RESOURCE_FIELDS);
  const inFlightRef = useRef(0);
  const writeChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const connected = Boolean(store.snapshot.isLiveConnected || store.listing);
  const sourceHidden = hiddenResourceFields ?? store.config.hiddenResourceFields ?? EMPTY_RESOURCE_FIELDS;
  const hiddenFields = onChangeHiddenResourceFields ? sourceHidden : (localHidden ?? sourceHidden);

  useEffect(() => {
    if (inFlightRef.current === 0) {
      pendingHiddenRef.current = sourceHidden;
    }
  }, [sourceHidden]);

  useEffect(() => {
    if (!open) setResourcesOpen(false);
  }, [open]);

  const applyHiddenUpdate = (updater: (current: readonly string[]) => string[]) => {
    if (onChangeHiddenResourceFields) {
      onChangeHiddenResourceFields(updater);
      return;
    }
    const base = inFlightRef.current > 0 ? pendingHiddenRef.current : sourceHidden;
    const next = updater(base);
    pendingHiddenRef.current = next;
    inFlightRef.current += 1;
    setLocalHidden(next);
    run(async () => {
      const task = writeChainRef.current.then(() => store.updateConfig({ hiddenResourceFields: next }));
      writeChainRef.current = task.catch(() => {});
      try {
        await task;
      } finally {
        inFlightRef.current -= 1;
        if (inFlightRef.current === 0) setLocalHidden(null);
      }
    });
  };

  const resourceFields = useMemo(() => {
    if (availableResourceFields) return availableResourceFields;
    const known = collectCardKnownFieldNames(
      [...store.snapshot.dueCards, ...store.reviewCards],
      hiddenFields,
    );
    return discoverProfileResourceFieldNames(store.newNoteModels, [], known);
  }, [availableResourceFields, store.snapshot.dueCards, store.reviewCards, store.newNoteModels, hiddenFields]);

  const hiddenCount = useMemo(() => {
    const keys = new Set(hiddenFields.map(normalizeResourceFieldName).filter(Boolean));
    return keys.size;
  }, [hiddenFields]);

  return (
    <FloatingPopover open={open} anchor={anchor} onDismiss={onDismiss}
      label="تصفية المراجعة" className="eq-anki-popover" testId="anki-filter-popover">
      {store.profiles.length > 0 && <Field label="ملف أنكي المحفوظ">
        <select className="eq-anki-input" data-testid="anki-profile-select" value={store.profileId ?? ''}
          disabled={store.dryRunMode || store.previewMode} onChange={event => {
            const id = event.target.value;
            run(() => store.selectProfile(id));
          }}>
          {store.profiles.map(profile => <option key={profile.profileId} value={profile.profileId}>{profile.profileName}</option>)}
        </select>
      </Field>}
      <Field label="الفترة">
        <select className="eq-anki-input" data-testid="anki-horizon-select" value={store.settings.horizon}
          onChange={event => {
            const horizon = event.target.value as ReviewHorizon;
            run(() => store.updateSettings({ horizon }));
          }}>
          {Object.entries(horizons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </Field>
      <label className="eq-anki-actions">
        <input type="checkbox" data-testid="anki-subdecks-checkbox" checked={store.settings.subdecks}
          onChange={event => {
            const subdecks = event.target.checked;
            run(() => store.updateSettings({ subdecks }));
          }} />
        عرض المجموعات الفرعية
      </label>

      <div className="eq-anki-popover-row flex-col !items-stretch gap-1.5" data-testid="anki-filter-resource-section">
        <button
          type="button"
          data-testid="anki-filter-resource-toggle"
          aria-expanded={resourcesOpen}
          onClick={() => setResourcesOpen(current => !current)}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-start font-semibold text-[var(--eq-ink)] hover:bg-[var(--eq-surface-warm)] cursor-pointer touch-manipulation"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span>أزرار الحقول الإضافية</span>
            {hiddenCount > 0 && (
              <span
                data-testid="anki-filter-resource-badge"
                className="rounded-full bg-[var(--eq-today)] px-2 py-0.5 text-[10px] font-semibold text-[var(--eq-accent)] whitespace-nowrap"
              >
                مخفي {hiddenCount}
              </span>
            )}
          </span>
          <ChevronDown
            size={14}
            aria-hidden="true"
            className={`shrink-0 text-[var(--eq-ink-secondary)] transition-transform ${resourcesOpen ? 'rotate-180' : ''}`}
          />
        </button>
        {resourcesOpen && (
          <div className="space-y-1.5 rounded-lg border border-[var(--eq-border-soft)] bg-[var(--eq-surface)] p-2" data-testid="anki-filter-resource-panel">
            <div className="flex items-center justify-between gap-2">
              <small className="text-[11px] text-[var(--eq-ink-secondary)]">يُطبّق على جميع البطاقات</small>
              {hiddenCount > 0 && (
                <button
                  type="button"
                  data-testid="anki-filter-resource-show-all"
                  onClick={() => applyHiddenUpdate(() => [])}
                  className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-[var(--eq-accent)] hover:bg-[var(--eq-today)] cursor-pointer whitespace-nowrap touch-manipulation"
                >
                  إظهار الكل
                </button>
              )}
            </div>
            {resourceFields.length === 0 ? (
              <p className="py-1 text-[11px] text-[var(--eq-ink-secondary)]">
                لا توجد حقول إضافية في البطاقات الحالية.
              </p>
            ) : (
              <div className="max-h-56 overflow-y-auto space-y-0.5 pe-0.5" data-testid="anki-filter-resource-list">
                {resourceFields.map(name => {
                  const visible = !isResourceFieldHidden(name, hiddenFields);
                  return (
                    <label
                      key={name}
                      data-testid={`anki-filter-resource-item-${name}`}
                      className="flex min-h-[34px] items-center justify-between gap-2 rounded-md px-2 py-1 text-xs hover:bg-[var(--eq-surface-warm)] cursor-pointer touch-manipulation"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={visible}
                          onChange={event => {
                            const visible = event.target.checked;
                            applyHiddenUpdate(current => toggleHiddenResourceField(current, name, visible));
                          }}
                        />
                        <bdi dir="ltr" className={`truncate ${visible ? 'text-[var(--eq-ink)]' : 'text-[var(--eq-ink-secondary)] line-through'}`}>
                          {name}
                        </bdi>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {!store.previewMode && <div className="eq-anki-popover-row">
        <div><strong>وضع التجربة</strong><small>تفعيل أزرار التقييم دون حفظ في أنكي</small></div>
        <button type="button" className="eq-anki-button" aria-pressed={store.dryRunMode}
          data-testid="anki-dry-run-toggle-btn" onClick={onToggleDryRun}>{store.dryRunMode ? 'نشط' : 'تفعيل'}</button>
      </div>}
      <button type="button" className="eq-anki-popover-row eq-anki-option" data-testid="anki-connection-pill"
        onClick={() => onSettings('pc')}>
        <span>{connected ? 'متصل بالحاسوب' : 'غير متصل'}<small>{formatLastSyncedArabic(store.snapshot.lastSyncedAt)}</small></span>
        <span data-testid="anki-remaining-count">المتبقي {remaining}</span>
      </button>
      <div className="eq-anki-popover-row">
        <button type="button" className="eq-anki-tool" data-testid="anki-filter-settings-btn" onClick={() => onSettings('all')}>
          <Settings size={15} /> الإعدادات
        </button>
        <a href="anki://" className="eq-anki-tool" data-testid="anki-open-mobile-link">فتح AnkiMobile <ExternalLink size={13} /></a>
      </div>
    </FloatingPopover>
  );
}
