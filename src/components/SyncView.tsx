import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Download,
  Eraser,
  FileJson,
  HardDrive,
  LogOut,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react';
import {
  connectGoogleDriveInteractive,
  disconnectGoogleDrive,
  useGoogleDriveAuth,
  type EqaaAccountUser,
} from '../lib/googleDriveAuth';
import { syncEqaaStateWithDrive, useEqaaSyncStatus } from '../lib/eqaaDriveSync';
import { formatLastSyncedArabic } from '../lib/ankiCloze';
import {
  CLOUD_WORKER_URL_STORAGE_KEY,
  PUSH_STATE_CHANGED_EVENT,
  dispatchPushStateChanged,
  hasBakedCloudWorkerUrl,
  resolveCloudWorkerBaseUrl,
  validatePushServiceUrl,
} from '../lib/reminderNotifications';
import { formatLocalHabitsCount } from '../utils/arabicGrammar';
import { PWAInstallButton } from './PWAInstallButton';
import { checkForPwaUpdate, forceRefreshPwaShell } from '../lib/pwaUpdate';

interface SyncViewProps {
  user: EqaaAccountUser | null;
  todayKey: string;
  authReady: boolean;
  cloudLoaded: boolean;
  cloudHabitCount: number;
  localHabitCount: number;
  unsyncedLocalCount: number;
  isDemoSeedOnly: boolean;
  syncError: string | null;
  syncNotice: string | null;
  isAuthBusy: boolean;
  isMigrating: boolean;
  onGoogleSignIn: () => void;
  onSignOut: () => void;
  onMergeLocal: () => void;
  onResetDemo: () => void;
  onStartFresh: () => void;
  onExportBackup: () => string;
  onImportBackup: (rawJson: string) => Promise<string>;
  embedded?: boolean;
  renderAfterCloudCard?: React.ReactNode;
}

export function SyncView({
  user,
  todayKey,
  authReady,
  localHabitCount,
  isDemoSeedOnly,
  syncError,
  syncNotice,
  isAuthBusy,
  isMigrating,
  onGoogleSignIn,
  onSignOut,
  onMergeLocal,
  onResetDemo,
  onStartFresh,
  onExportBackup,
  onImportBackup,
  embedded = false,
  renderAfterCloudCard,
}: SyncViewProps) {
  const driveAuth = useGoogleDriveAuth();
  const eqaaSync = useEqaaSyncStatus();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [confirmFresh, setConfirmFresh] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const bakedCloudUrl = hasBakedCloudWorkerUrl();
  const [activeCloudUrl, setActiveCloudUrl] = useState<string | null>(() => resolveCloudWorkerBaseUrl());
  const [cloudUrlDraft, setCloudUrlDraft] = useState<string>(() => resolveCloudWorkerBaseUrl() ?? '');
  const [cloudUrlMessage, setCloudUrlMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    const syncCloudUrl = () => {
      const resolved = resolveCloudWorkerBaseUrl();
      setActiveCloudUrl(resolved);
    };
    syncCloudUrl();
    if (typeof window === 'undefined') return;
    window.addEventListener(PUSH_STATE_CHANGED_EVENT, syncCloudUrl);
    return () => window.removeEventListener(PUSH_STATE_CHANGED_EVENT, syncCloudUrl);
  }, []);

  const handleSaveCloudUrl = () => {
    const trimmed = cloudUrlDraft.trim();
    if (!trimmed) {
      try {
        window.localStorage.removeItem(CLOUD_WORKER_URL_STORAGE_KEY);
      } catch {
        // Ignore restricted storage
      }
      setActiveCloudUrl(resolveCloudWorkerBaseUrl());
      setCloudUrlMessage({ text: 'تم مسح رابط الخادم المخصّص.', tone: 'ok' });
      dispatchPushStateChanged();
      return;
    }
    const validated = validatePushServiceUrl(trimmed);
    if (!validated) {
      setCloudUrlMessage({
        text: 'رابط غير صالح — استخدم HTTPS أو localhost فقط بدون بيانات دخول.',
        tone: 'error',
      });
      return;
    }
    try {
      window.localStorage.setItem(CLOUD_WORKER_URL_STORAGE_KEY, validated);
      setActiveCloudUrl(validated);
      setCloudUrlDraft(validated);
      setCloudUrlMessage({ text: 'تم حفظ رابط خادم إيقاع السحابي.', tone: 'ok' });
      dispatchPushStateChanged();
    } catch {
      setCloudUrlMessage({ text: 'تعذّر حفظ الرابط على هذا الجهاز.', tone: 'error' });
    }
  };

  const handleClearCloudUrl = () => {
    try {
      window.localStorage.removeItem(CLOUD_WORKER_URL_STORAGE_KEY);
    } catch {
      // Ignore restricted storage
    }
    setCloudUrlDraft('');
    setActiveCloudUrl(resolveCloudWorkerBaseUrl());
    setCloudUrlMessage({ text: 'تمت العودة للوضع المحلي (دون رابط مخصّص).', tone: 'ok' });
    dispatchPushStateChanged();
  };

  const effectiveStatus =
    driveAuth.status !== 'disconnected'
      ? driveAuth.status
      : user
        ? 'connected'
        : 'disconnected';
  const effectiveUser = driveAuth.user ?? user;
  const effectiveSyncing = eqaaSync.syncing || isMigrating;
  const effectiveAuthBusy = isAuthBusy || driveAuth.status === 'connecting' || driveAuth.gisLoading;
  const effectiveError = syncError ?? eqaaSync.lastError ?? driveAuth.error;
  const lastSyncedLabel = eqaaSync.lastSyncedAt ? formatLastSyncedArabic(eqaaSync.lastSyncedAt) : null;

  const statusPill =
    effectiveStatus === 'connected'
      ? { className: 'anki-status-pill anki-status-pill-ok', label: 'متصل' }
      : effectiveStatus === 'needs_reconnect'
        ? { className: 'anki-status-pill anki-status-pill-warn', label: 'بحاجة لتحديث الاتصال' }
        : effectiveStatus === 'connecting'
          ? { className: 'anki-status-pill anki-status-pill-muted', label: 'جارٍ الاتصال…' }
          : { className: 'anki-status-pill anki-status-pill-muted', label: 'وضع محلي فقط' };

  const handleConnectClick = () => {
    if (onGoogleSignIn) onGoogleSignIn();
    else void connectGoogleDriveInteractive();
  };

  const handleSyncNowClick = () => {
    if (onMergeLocal) onMergeLocal();
    else void syncEqaaStateWithDrive({ forceUpload: true });
  };

  const handleDisconnectClick = () => {
    if (onSignOut) onSignOut();
    else void disconnectGoogleDrive();
  };

  const handleCheckUpdate = async () => {
    setUpdateNotice(null);
    setIsCheckingUpdate(true);
    try {
      const result = await checkForPwaUpdate(true);
      if (result === 'offline') {
        setUpdateNotice('أنت حالياً بدون اتصال بالإنترنت. اتصل ثم حاول مرة أخرى.');
      } else if (result === 'updated') {
        setUpdateNotice('تم العثور على نسخة جديدة، جاري إعادة التحميل...');
      } else {
        setUpdateNotice('أنت على آخر نسخة متاحة. يمكنك استخدام «إعادة تحميل الواجهة» لو أردت فرض التحديث.');
      }
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleForceRefresh = async () => {
    setUpdateNotice(null);
    setIsCheckingUpdate(true);
    const result = await forceRefreshPwaShell();
    if (result === 'offline') {
      setIsCheckingUpdate(false);
      setUpdateNotice('أنت حالياً بدون اتصال بالإنترنت. لم يتم مسح الكاش للحفاظ على عمل التطبيق أوفلاين.');
    }
  };

  const handleDownloadBackup = () => {
    setBackupError(null);
    try {
      const json = onExportBackup();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `iqa-backup-${todayKey}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupMessage('تم تنزيل ملف النسخة الاحتياطية (JSON) على جهازك بنجاح.');
    } catch {
      setBackupError('تعذّر تصدير النسخة الاحتياطية. حاول مرة أخرى.');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBackupError(null);
    setBackupMessage(null);
    setIsImporting(true);
    try {
      const text = await file.text();
      const resultMsg = await onImportBackup(text);
      setBackupMessage(resultMsg);
    } catch (err) {
      setBackupError(
        err instanceof Error
          ? err.message
          : 'ملف النسخة الاحتياطية غير صالح أو تالف.'
      );
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className={embedded ? 'eq-sync space-y-4 min-w-0' : 'eq-sync py-8 sm:py-10 max-w-2xl space-y-6'}>
      {!embedded && (
        <div className="space-y-2">
          <h1 className="font-display text-3xl sm:text-[38px] font-bold text-[var(--eq-ink)]">
            المزامنة والبيانات
          </h1>
          <p className="text-sm text-[var(--eq-ink-secondary)] leading-relaxed">
            تُحفظ جميع بياناتك محلياً أولاً، وعند ربط حساب Google Drive تتزامن العادات والملاحظات
            والتذكيرات ومراجعة SMLE ونسخ أنكي الاحتياطية عبر اتصال واحد موحّد.
          </p>
        </div>
      )}

      {syncNotice && (
        <div
          role="status"
          className="rounded-2xl bg-[var(--eq-success-bg)] border border-[#0F8A5F]/20 px-4 py-3 text-sm text-[var(--eq-ink)] flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{syncNotice}</span>
        </div>
      )}

      {effectiveError && (
        <div
          role="alert"
          className="rounded-2xl bg-[var(--eq-danger-bg)] border border-[#E0432C]/25 px-4 py-3 text-sm text-[var(--eq-ink)]"
        >
          {effectiveError}
        </div>
      )}

      {/* Unified Google Drive Sync Card */}
      <section
        className="eq-sync-card rounded-2xl p-6 space-y-5"
        data-testid="unified-drive-sync-card"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                effectiveStatus === 'connected'
                  ? 'bg-[var(--eq-success-bg)] text-[#0F8A5F]'
                  : 'bg-[var(--eq-accent-soft)] text-[var(--eq-accent)]'
              }`}
            >
              {effectiveStatus === 'disconnected' ? (
                <HardDrive className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Cloud className="w-6 h-6" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-[var(--eq-ink)]">
                مزامنة Google Drive الموحدة
              </h2>
              <p className="text-xs text-[var(--eq-ink-secondary)] mt-1 leading-relaxed">
                اتصال واحد يجمع العادات والملاحظات والتذكيرات ومراجعة SMLE ونسخ أنكي الاحتياطية
                في مجلدك الخاص على Google Drive.
              </p>
            </div>
          </div>

          <span data-testid="unified-drive-status-badge" className={statusPill.className}>
            <span className="anki-status-dot" aria-hidden="true" />
            <span>{statusPill.label}</span>
          </span>
        </div>

        {!authReady && effectiveStatus === 'disconnected' ? (
          <p className="text-xs text-[var(--eq-ink-secondary)]">جاري استعادة حالة الاتصال...</p>
        ) : (
          <div className="border-t border-[var(--eq-border)] pt-4 space-y-2 text-xs text-[var(--eq-ink-secondary)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>الحساب المرتبط</span>
              <span
                data-testid="unified-drive-account"
                className="font-medium text-[var(--eq-ink)]"
              >
                {effectiveUser
                  ? `${effectiveUser.displayName || 'حساب Google Drive'}${effectiveUser.email ? ` (${effectiveUser.email})` : ''}`
                  : 'غير مرتبط — الحفظ محلي على هذا الجهاز'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>العادات المحلية</span>
              <span className="font-mono font-semibold text-[var(--eq-ink)] tabular-nums">
                {formatLocalHabitsCount(localHabitCount)}
              </span>
            </div>

            {lastSyncedLabel && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>آخر مزامنة</span>
                <span data-testid="unified-drive-last-synced" className="text-[var(--eq-ink)]">
                  {lastSyncedLabel}
                </span>
              </div>
            )}

            {(effectiveStatus === 'connected' || driveAuth.cloudSessionActive) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>تجديد الجلسة</span>
                <span
                  data-testid="unified-drive-session-mode"
                  className={
                    driveAuth.cloudSessionActive
                      ? 'font-medium text-[#0F8A5F]'
                      : 'text-[var(--eq-ink-secondary)]'
                  }
                >
                  {driveAuth.cloudSessionActive
                    ? 'جلسة دائمة مفعّلة · لا حاجة لإعادة الربط'
                    : activeCloudUrl
                      ? 'جلسة مؤقتة — أعد الربط لتفعيل التجديد الدائم'
                      : 'جلسة متصفح مؤقتة'}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {effectiveStatus === 'connected' ? (
            <>
              <button
                type="button"
                disabled={effectiveSyncing}
                data-testid="unified-drive-sync-now-btn"
                onClick={handleSyncNowClick}
                className="h-10 px-5 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[var(--eq-ink-secondary)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${effectiveSyncing ? 'animate-spin' : ''}`} />
                <span>{effectiveSyncing ? 'جارٍ المزامنة…' : 'مزامنة الآن'}</span>
              </button>
              <button
                type="button"
                disabled={effectiveAuthBusy}
                data-testid="unified-drive-disconnect-btn"
                onClick={handleDisconnectClick}
                className="h-10 px-4 rounded-full border border-[var(--eq-border)] text-xs font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>قطع الاتصال</span>
              </button>
            </>
          ) : effectiveStatus === 'needs_reconnect' ? (
            <>
              <button
                type="button"
                disabled={effectiveAuthBusy || effectiveSyncing}
                data-testid="unified-drive-reconnect-btn"
                onClick={handleConnectClick}
                className="h-10 px-5 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[var(--eq-ink-secondary)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${effectiveAuthBusy ? 'animate-spin' : ''}`} />
                <span>{effectiveAuthBusy ? 'جارٍ تحديث الاتصال…' : 'تحديث الاتصال'}</span>
              </button>
              <button
                type="button"
                disabled={effectiveAuthBusy}
                data-testid="unified-drive-disconnect-btn"
                onClick={handleDisconnectClick}
                className="h-10 px-4 rounded-full border border-[var(--eq-border)] text-xs font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>قطع الاتصال</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={effectiveAuthBusy || effectiveSyncing}
              data-testid="unified-drive-connect-btn"
              onClick={handleConnectClick}
              className="h-11 px-5 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-sm font-semibold inline-flex items-center gap-2.5 hover:bg-[var(--eq-ink-secondary)] transition-colors cursor-pointer disabled:opacity-50"
            >
              <Cloud className="w-4 h-4" />
              <span>
                {effectiveSyncing
                  ? 'جارٍ المزامنة…'
                  : effectiveAuthBusy
                    ? 'جارٍ الاتصال…'
                    : 'ربط Google Drive'}
              </span>
            </button>
          )}

          {effectiveStatus === 'disconnected' && localHabitCount > 0 && !confirmFresh && (
            <button
              type="button"
              onClick={() => setConfirmFresh(true)}
              className="h-11 px-4 rounded-full border border-[var(--eq-border)] text-xs font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] hover:border-[var(--eq-border)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>بدء صفحة بيضاء</span>
            </button>
          )}

          {effectiveStatus === 'disconnected' && !isDemoSeedOnly && (
            <button
              type="button"
              onClick={() => {
                setConfirmFresh(false);
                onResetDemo();
              }}
              className="h-11 px-4 rounded-full border border-[var(--eq-border)] text-xs font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة الأمثلة التجريبية</span>
            </button>
          )}
        </div>

        {!bakedCloudUrl && (
          <details className="border-t border-[var(--eq-border)] pt-3 text-xs text-[var(--eq-ink-secondary)]">
            <summary className="cursor-pointer select-none font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)]">
              إعدادات متقدمة: رابط خادم السحابة (للتجديد الدائم وإشعارات الخلفية)
            </summary>
            <div className="mt-3 space-y-2.5">
              <p className="leading-relaxed">
                {activeCloudUrl
                  ? `الخادم المفعّل حالياً: ${activeCloudUrl}`
                  : 'غير مضبوط بعد — يعمل التطبيق حالياً بوضع المتصفح المحلي.'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  dir="ltr"
                  inputMode="url"
                  value={cloudUrlDraft}
                  onChange={(e) => setCloudUrlDraft(e.target.value)}
                  placeholder="https://eqaa-cloud-worker.example.workers.dev"
                  aria-label="رابط خادم إيقاع السحابي"
                  data-testid="unified-cloud-url-input"
                  className="anki-v3-input flex-1 min-w-[200px] !h-9 !text-xs"
                />
                <button
                  type="button"
                  data-testid="unified-cloud-url-save-btn"
                  onClick={handleSaveCloudUrl}
                  className="h-9 px-3.5 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-xs font-semibold hover:bg-[var(--eq-ink-secondary)] transition-colors cursor-pointer"
                >
                  حفظ الرابط
                </button>
                {activeCloudUrl && (
                  <button
                    type="button"
                    data-testid="unified-cloud-url-clear-btn"
                    onClick={handleClearCloudUrl}
                    className="h-9 px-3 rounded-full border border-[var(--eq-border)] text-xs font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] transition-colors cursor-pointer"
                  >
                    مسح
                  </button>
                )}
              </div>
              {cloudUrlMessage && (
                <p
                  role={cloudUrlMessage.tone === 'error' ? 'alert' : 'status'}
                  data-testid="unified-cloud-url-notice"
                  className={cloudUrlMessage.tone === 'error' ? 'text-[#C63621]' : 'text-[#0F8A5F]'}
                >
                  {cloudUrlMessage.text}
                </p>
              )}
            </div>
          </details>
        )}

        {confirmFresh && (
          <div className="rounded-xl bg-[var(--eq-danger-bg)] border border-[#E0432C]/20 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-[#9A2515] leading-relaxed">
              سيتم مسح جميع العادات والسجلات المحلية للبدء بصفحة بيضاء. يمكنك تصدير نسخة احتياطية
              أولاً إن أردت.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onStartFresh();
                  setConfirmFresh(false);
                }}
                className="h-8 px-3.5 rounded-full bg-[#E0432C] text-white text-xs font-semibold hover:bg-[#C63621] transition-colors cursor-pointer"
              >
                تأكيد المسح
              </button>
              <button
                type="button"
                onClick={() => setConfirmFresh(false)}
                className="h-8 px-3 rounded-full bg-[var(--eq-surface)] text-xs font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] border border-[var(--eq-border)] transition-colors cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}
      </section>

      {renderAfterCloudCard}

      {/* PWA Install & Update Cards (shown only in standalone SyncView; Unified Settings houses them in General) */}
      {!embedded && (
        <>
          <PWAInstallButton variant="card" />

          <div className="eq-sync-card rounded-2xl p-6 space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-[var(--eq-surface-warm)] text-[var(--eq-accent)] flex items-center justify-center shrink-0">
                <RefreshCw className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-[var(--eq-ink)]">
                  تحديث نسخة التطبيق
                </h2>
                <p className="text-xs text-[var(--eq-ink-secondary)] mt-1 leading-relaxed">
                  يتحقق «إيقاع» تلقائياً من التحديثات عند فتحه. يمكنك هنا فحص التحديثات يدوياً أو
                  إعادة تحميل الواجهة فوراً دون المساس بعاداتك أو بطاقات أنكي المحفوظة أوفلاين.
                </p>
              </div>
            </div>

            {updateNotice && (
              <div
                role="status"
                className="rounded-xl bg-[var(--eq-surface-warm)] border border-[var(--eq-border)] px-3.5 py-2.5 text-xs text-[var(--eq-ink-secondary)]"
              >
                {updateNotice}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={isCheckingUpdate}
                onClick={() => void handleCheckUpdate()}
                className="h-10 px-4 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[var(--eq-ink-secondary)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
                <span>{isCheckingUpdate ? 'جاري الفحص...' : 'فحص التحديثات'}</span>
              </button>

              <button
                type="button"
                disabled={isCheckingUpdate}
                onClick={() => void handleForceRefresh()}
                className="h-10 px-4 rounded-full border border-[var(--eq-border)] bg-[var(--eq-surface)] text-[var(--eq-ink)] text-xs font-medium inline-flex items-center gap-2 hover:bg-[var(--eq-surface-warm)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة تحميل الواجهة</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* JSON Backup Export & Import Card */}
      <div className="eq-sync-card rounded-2xl p-6 space-y-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[var(--eq-surface-warm)] text-[var(--eq-accent)] flex items-center justify-center shrink-0">
            <FileJson className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-[var(--eq-ink)]">
              النسخ الاحتياطي ونقل البيانات
            </h2>
            <p className="text-xs text-[var(--eq-ink-secondary)] mt-1 leading-relaxed">
              صدّر جميع عاداتك وسجلات الإنجاز وأيام العذر وملاحظاتك في ملف JSON واحد، أو استعدها
              في أي وقت على أي جهاز.
            </p>
          </div>
        </div>

        {backupMessage && (
          <div
            role="status"
            className="rounded-xl bg-[var(--eq-success-bg)] border border-[#0F8A5F]/20 px-3.5 py-2.5 text-xs text-[var(--eq-ink)] flex items-center gap-2"
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{backupMessage}</span>
          </div>
        )}

        {backupError && (
          <div
            role="alert"
            className="rounded-xl bg-[var(--eq-danger-bg)] border border-[#E0432C]/25 px-3.5 py-2.5 text-xs text-[var(--eq-ink)]"
          >
            {backupError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="h-10 px-4 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[var(--eq-ink-secondary)] transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير نسخة احتياطية (JSON)</span>
          </button>

          <button
            type="button"
            disabled={isImporting}
            onClick={() => fileInputRef.current?.click()}
            className="h-10 px-4 rounded-full border border-[var(--eq-border)] bg-[var(--eq-surface)] text-[var(--eq-ink)] text-xs font-medium inline-flex items-center gap-2 hover:bg-[var(--eq-surface-warm)] transition-colors cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isImporting ? 'جاري الاستيراد...' : 'استيراد نسخة JSON'}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
            aria-label="اختيار ملف نسخة احتياطية JSON"
          />
        </div>
      </div>
    </div>
  );
}
