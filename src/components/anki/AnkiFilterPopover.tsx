import type { ReactNode, RefObject } from 'react';
import { ExternalLink, Settings } from 'lucide-react';
import type { useAnkiStore } from '../../hooks/useAnkiStore';
import { formatLastSyncedArabic } from '../../lib/ankiCloze';
import type { ReviewHorizon } from '../../types/anki';
import { FloatingPopover } from '../ui/FloatingPopover';

const horizons: Record<ReviewHorizon, string> = {
  today: 'اليوم', next7: 'الأيام السبعة القادمة', whole: 'المجموعة كاملة',
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="eq-anki-field">{label}{children}</label>;
}

export function AnkiFilterPopover({ open, anchor, store, remaining, run, onDismiss, onToggleDryRun, onSettings }: {
  open: boolean;
  anchor: RefObject<HTMLButtonElement | null>;
  store: ReturnType<typeof useAnkiStore>;
  remaining: number;
  run: (task: () => Promise<unknown>) => void;
  onDismiss: () => void;
  onToggleDryRun: () => void;
  onSettings: (section: 'pc' | 'all') => void;
}) {
  const connected = Boolean(store.snapshot.isLiveConnected || store.listing);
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
