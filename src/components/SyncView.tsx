import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  Eraser,
  FileJson,
  HardDrive,
  LogOut,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { formatHabitsCount, formatLocalHabitsCount } from '../utils/arabicGrammar';
import { PWAInstallButton } from './PWAInstallButton';
import { checkForPwaUpdate, forceRefreshPwaShell } from '../lib/pwaUpdate';

interface SyncViewProps {
  user: User | null;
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
  cloudLoaded,
  cloudHabitCount,
  localHabitCount,
  unsyncedLocalCount,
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [confirmFresh, setConfirmFresh] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);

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
            تُحفظ عاداتك وملاحظاتك تلقائياً على هذا الجهاز، وعند تسجيل الدخول بحساب Google تُنقل
            عاداتك المحلية تلقائياً إلى حسابك السحابي وتبقى متزامنة عبر جميع أجهزتك.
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

      {syncError && (
        <div
          role="alert"
          className="rounded-2xl bg-[var(--eq-danger-bg)] border border-[#E0432C]/25 px-4 py-3 text-sm text-[var(--eq-ink)]"
        >
          {syncError}
        </div>
      )}

      {/* Cloud Sync / Local Account Card */}
      {!authReady ? (
        <div className="eq-sync-card rounded-2xl p-6 text-sm text-[var(--eq-ink-secondary)]">
          جاري التحقق من حالة الحساب...
        </div>
      ) : user ? (
        <div className="eq-sync-card rounded-2xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-[var(--eq-success-bg)] text-[#0F8A5F] flex items-center justify-center shrink-0">
                <Cloud className="w-6 h-6" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-[var(--eq-ink)]">
                  {user.displayName || 'مستخدم إيقاع'}
                </h2>
                <p className="text-xs text-[var(--eq-ink-secondary)] mt-0.5">{user.email}</p>
              </div>
            </div>

            <span className="text-xs font-semibold text-[#0F8A5F]">المزامنة مفعّلة</span>
          </div>

          <div className="border-t border-[var(--eq-border)] pt-4 text-sm text-[var(--eq-ink-secondary)] flex items-center justify-between">
            <span>العادات المحفوظة سحابياً</span>
            <span className="font-mono font-semibold text-[var(--eq-ink)] tabular-nums">
              {cloudLoaded ? formatHabitsCount(cloudHabitCount) : '...'}
            </span>
          </div>

          {cloudLoaded && unsyncedLocalCount > 0 && (
            <div className="rounded-xl bg-[var(--eq-surface-warm)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-[var(--eq-ink-secondary)] leading-relaxed">
                لديك{' '}
                <strong className="text-[var(--eq-ink)]">
                  {formatLocalHabitsCount(unsyncedLocalCount)}
                </strong>{' '}
                غير مدمجة بعد في حسابك السحابي. يمكنك دمجها مع سجلاتها وملاحظاتها بضغطة واحدة.
              </div>
              <button
                type="button"
                disabled={isMigrating}
                onClick={onMergeLocal}
                className="h-10 px-4 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[var(--eq-ink-secondary)] transition-colors shrink-0 cursor-pointer disabled:opacity-50"
              >
                <CloudUpload className="w-4 h-4" />
                <span>{isMigrating ? 'جاري الدمج...' : 'دمج العادات المحلية مع السحابة'}</span>
              </button>
            </div>
          )}

          <div className="pt-2">
            <button
              type="button"
              disabled={isAuthBusy}
              onClick={onSignOut}
              className="h-10 px-4 rounded-xl border border-[var(--eq-border)] text-xs font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] hover:border-[var(--eq-border)] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="eq-sync-card rounded-2xl p-6 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-[var(--eq-accent-soft)] text-[var(--eq-accent)] flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[var(--eq-ink)]">
                الوضع المحلي النشط
              </h2>
              <p className="text-xs text-[var(--eq-ink-secondary)] mt-1 leading-relaxed">
                {localHabitCount > 0 ? (
                  <>
                    لديك حالياً{' '}
                    <strong className="text-[var(--eq-ink)]">
                      {formatLocalHabitsCount(localHabitCount)}
                    </strong>{' '}
                    محفوظة في هذا المتصفح. عند تسجيل الدخول بحساب Google سيتم نقلها وملاحظاتها
                    تلقائياً إلى السحابة دون فقدان أي بيانات.
                  </>
                ) : (
                  'صفحتك المحلية فارغة حالياً وجاهزة لبناء عاداتك الخاصة أو تسجيل الدخول للمزامنة.'
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={isAuthBusy || isMigrating}
              onClick={onGoogleSignIn}
              className="h-11 px-5 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-sm font-semibold inline-flex items-center gap-2.5 hover:bg-[var(--eq-ink-secondary)] transition-colors cursor-pointer disabled:opacity-50"
            >
              <Cloud className="w-4 h-4" />
              <span>
                {isMigrating
                  ? 'جاري نقل عاداتك...'
                  : isAuthBusy
                    ? 'جاري الاتصال...'
                    : 'المتابعة بحساب Google'}
              </span>
            </button>

            {localHabitCount > 0 && !confirmFresh && (
              <button
                type="button"
                onClick={() => setConfirmFresh(true)}
                className="h-11 px-4 rounded-full border border-[var(--eq-border)] text-xs font-medium text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] hover:border-[var(--eq-border)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>بدء صفحة بيضاء</span>
              </button>
            )}

            {!isDemoSeedOnly && (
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
        </div>
      )}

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
