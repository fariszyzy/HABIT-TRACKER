import type { useAnkiStore } from '../../hooks/useAnkiStore';
import { ANKI_STARTING, ANKI_SYNC_ACTIVE, isWrongAnkiProfile, WRONG_ANKI_PROFILE } from '../../lib/ankiConnect';

type BridgeStatusStore = Pick<ReturnType<typeof useAnkiStore>,
  'snapshot' | 'queue' | 'desktopApplied' | 'bridgeStarting' | 'ankiWebBusy' | 'ankiWebNotice' | 'previewMode' | 'dryRunMode'>;

const warnings: Record<string, string> = {
  full_sync_required: 'يلزم إجراء مزامنة كاملة. افتح أنكي على الحاسوب واختر يدوياً رفع المجموعة إلى أنكي ويب أو تنزيلها منه.',
  auth_required: 'سجّل الدخول إلى أنكي ويب من تطبيق أنكي على الحاسوب ثم أعد المحاولة.',
  wrong_profile: WRONG_ANKI_PROFILE,
  anki_sync_active: ANKI_SYNC_ACTIVE,
  media_sync_disabled: 'مزامنة الوسائط معطّلة في أنكي على الحاسوب. فعّل مزامنة الوسائط في إعدادات أنكي، ثم أعد المزامنة مع أنكي ويب.',
  addon_update_required: 'حدّث إضافة الجسر في أنكي على الحاسوب ليتمكّن التطبيق من تأكيد اكتمال المزامنة. يمكنك التحقّق منها في أنكي.',
  error: 'تعذّرت المزامنة مع أنكي ويب. تحقّق من الخطأ في أنكي على الحاسوب ثم أعد المحاولة.',
};

export function AnkiBridgeStatus({ store, compact = false }: { store: BridgeStatusStore; compact?: boolean }) {
  if (store.previewMode || store.dryRunMode) return null;
  const health = store.snapshot.bridgeHealth;
  const sync = health?.ankiweb_sync;
  const starting = store.bridgeStarting || (store.ankiWebBusy && health?.anki_lifecycle === 'starting');
  const mediaSyncing = sync?.media_status === 'pending' || sync?.media_status === 'syncing';
  const launchFailed = health?.anki_lifecycle === 'error';
  const syncError = sync?.last_error_message || sync?.last_error;
  const warning = isWrongAnkiProfile(health) ? WRONG_ANKI_PROFILE
    : warnings[health?.error ?? ''] ?? warnings[sync?.last_error_code ?? ''] ?? warnings[sync?.collection_status ?? ''] ??
      (sync?.media_status === 'error' || (sync?.pending && sync.media_status === 'unknown')
        ? 'لم يتأكّد اكتمال مزامنة الوسائط. تحقّق من إعدادات الوسائط في أنكي على الحاسوب ثم أعد المزامنة مع أنكي ويب.'
        : (syncError || sync?.last_error_code) ? warnings.error : undefined);
  const launchError = launchFailed && !isWrongAnkiProfile(health) ? health.last_launch_error ?? health.error : undefined;
  const synced = !warning && sync?.collection_status === 'synced' &&
    (sync.media_status === 'synced' || sync.media_status === 'idle');
  const applied = !synced && (store.desktopApplied || sync?.last_write_committed_at);
  const webPending = !warning && (sync?.collection_status === 'pending' || sync?.collection_status === 'syncing');
  const syncedAt = sync?.last_synced_at ?? sync?.last_collection_sync_at;
  const date = syncedAt && Number.isFinite(Date.parse(syncedAt)) ? new Date(syncedAt) : undefined;
  const visible = store.queue.pending > 0 || starting || applied || synced || mediaSyncing ||
    webPending || warning || store.ankiWebNotice || health?.anki_lifecycle === 'error';
  if (!visible) return null;
  return (
    <div className={`anki-bridge-status ${compact ? 'anki-bridge-status-compact' : ''}`}
      role="status" aria-live="polite" data-testid={compact ? 'anki-bridge-status-compact' : 'anki-bridge-status'}>
      <div className="anki-bridge-status-labels">
        {store.queue.pending > 0 && <span className="anki-status-pill anki-status-pill-muted">محفوظ محلياً</span>}
        {starting && <span className="anki-status-pill anki-status-pill-warn">{ANKI_STARTING}</span>}
        {applied && <span className="anki-status-pill anki-status-pill-ok">مُطبّق على الحاسوب</span>}
        {synced && <span className="anki-status-pill anki-status-pill-ok">متزامن مع أنكي ويب</span>}
        {synced && date && <time dateTime={date.toISOString()}>{date.toLocaleString('ar-SA')}</time>}
        {webPending && !mediaSyncing && <span>مزامنة المجموعة مع أنكي ويب قيد الانتظار أو التنفيذ…</span>}
        {mediaSyncing && !warning && <span>الوسائط قيد المزامنة مع أنكي ويب...</span>}
      </div>
      {launchFailed && !isWrongAnkiProfile(health) && <p>تعذّر تشغيل أنكي. افتحه على الحاسوب ثم أعد المحاولة.</p>}
      {warning && <p>{warning}</p>}
      {(launchError || syncError) && <p><bdi>{launchError || syncError}</bdi></p>}
      {store.ankiWebNotice && store.ankiWebNotice !== warning && <p>{store.ankiWebNotice}</p>}
    </div>
  );
}
