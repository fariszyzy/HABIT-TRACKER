import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BellPlus,
  BookOpen,
  Cloud,
  Download,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { EqaaAccountUser } from '../lib/googleDriveAuth';
import type { useAnkiStore } from '../hooks/useAnkiStore';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { ThemePreference } from '../hooks/useThemeMode';
import { checkForPwaUpdate, forceRefreshPwaShell } from '../lib/pwaUpdate';
import {
  PUSH_STATE_CHANGED_EVENT,
  dispatchPushStateChanged,
  getNotificationPlatformInfo,
  getPushDeliveryMode,
  readNotificationPermissionState,
  requestReminderPermission,
  resolvePushServiceBaseUrl,
  sendCloudPushTest,
  showReminderNotification,
  subscribeToWebPush,
  type NotificationPermissionState,
  type PushDeliveryMode,
} from '../lib/reminderNotifications';
import { HABIT_CONSTRAINTS, type Habit } from '../types/habit';
import type { SmleSettings } from '../types/smle';
import {
  AnkiSettingsView,
  ConflictResolver,
  type AnkiSettingsSection,
} from './AnkiSettingsView';
import { PWAInstallGuideModal } from './PWAInstallButton';
import { SmleSettingsContent } from './SmleSettingsDrawer';
import { SyncView } from './SyncView';

export type SettingsCategory = 'general' | 'habits' | 'smle' | 'anki';
export type SettingsReturnTarget = 'anki' | 'smle' | null;

export interface UnifiedSettingsViewProps {
  activeCategory: SettingsCategory;
  onCategoryChange: (category: SettingsCategory) => void;
  returnTarget?: SettingsReturnTarget;
  onReturn?: () => void;
  // General & Appearance
  themePreference: ThemePreference;
  onSelectTheme: (preference: ThemePreference) => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  celebrations?: { enabled: boolean; setEnabled: (value: boolean) => void };
  soundEffects?: { enabled: boolean; setEnabled: (value: boolean) => void };
  // Demo / Preview Data Cleanup
  demoData?: {
    habitCount: number;
    lectureCount: number;
    onRemoveAll: () => Promise<{ habits: number; lectures: number }>;
  };
  // Habits & Cloud Sync
  todayKey: string;
  habits: Habit[];
  onUpdateHabitReminder: (habitId: string, reminderTime: string) => Promise<void>;
  sync: {
    user: EqaaAccountUser | null;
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
  };
  // SMLE
  smle: {
    settings: SmleSettings;
    hasLinkedHabit: boolean;
    onSaveSettings: (partial: Partial<SmleSettings>) => Promise<void>;
    onEnsureLinkedHabit: () => Promise<void>;
    onExportBackup: () => string;
    onImportBackup: (rawJson: string) => Promise<string>;
  };
  // Anki & AMBOSS
  ankiStore: ReturnType<typeof useAnkiStore>;
  ankiInitialSection?: AnkiSettingsSection;
  onJumpToSmle: () => void;
}

export const SETTINGS_CATEGORIES: {
  id: SettingsCategory;
  label: string;
  Icon: typeof SlidersHorizontal;
}[] = [
  { id: 'general', label: 'عام والمظهر', Icon: Sun },
  { id: 'habits', label: 'العادات والتذكيرات', Icon: Cloud },
  { id: 'smle', label: 'مراجعة SMLE', Icon: SlidersHorizontal },
  { id: 'anki', label: 'أنكي و AMBOSS', Icon: BookOpen },
];

const THEME_CHOICES: {
  id: ThemePreference;
  label: string;
  ariaLabel: string;
  Icon: typeof Sun;
}[] = [
  { id: 'light', label: 'فاتح', ariaLabel: 'المظهر الفاتح', Icon: Sun },
  { id: 'dark', label: 'داكن', ariaLabel: 'المظهر الداكن', Icon: Moon },
  { id: 'system', label: 'النظام', ariaLabel: 'اتّباع مظهر النظام', Icon: Monitor },
];

function HabitRemindersCard({
  todayKey,
  habits,
  onUpdateHabitReminder,
}: {
  todayKey: string;
  habits: Habit[];
  onUpdateHabitReminder: (habitId: string, reminderTime: string) => Promise<void>;
}) {
  const [permission, setPermission] = useState<NotificationPermissionState>(() =>
    readNotificationPermissionState()
  );
  const [deliveryMode, setDeliveryMode] = useState<PushDeliveryMode>(() => getPushDeliveryMode());
  const [pushConfigured, setPushConfigured] = useState<boolean>(() =>
    Boolean(resolvePushServiceBaseUrl())
  );
  const [platformInfo, setPlatformInfo] = useState(() => getNotificationPlatformInfo());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isActivating, setIsActivating] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [draftTimes, setDraftTimes] = useState<Record<string, string>>({});
  const [editingIds, setEditingIds] = useState<Record<string, boolean>>({});
  const latestDraftRef = useRef<Record<string, string>>({});
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [notice, setNotice] = useState<{ text: string; tone: 'neutral' | 'ok' | 'error' } | null>(
    null
  );

  useEffect(() => {
    const refreshStatus = () => {
      setPermission(readNotificationPermissionState());
      setDeliveryMode(getPushDeliveryMode());
      setPushConfigured(Boolean(resolvePushServiceBaseUrl()));
      setPlatformInfo(getNotificationPlatformInfo());
    };
    refreshStatus();
    if (typeof window === 'undefined') return;
    window.addEventListener(PUSH_STATE_CHANGED_EVENT, refreshStatus);
    window.addEventListener('focus', refreshStatus);
    return () => {
      window.removeEventListener(PUSH_STATE_CHANGED_EVENT, refreshStatus);
      window.removeEventListener('focus', refreshStatus);
    };
  }, []);

  const openTimeEditor = (habitId: string) => {
    setEditingIds((prev) => ({ ...prev, [habitId]: true }));
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        const input = inputRefs.current[habitId];
        if (!input) return;
        input.focus();
        try {
          (input as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
        } catch {
          // Browsers without showPicker or requiring direct gesture fall back to focused input
        }
      });
    }
  };

  const closeTimeEditor = (habitId: string) => {
    setEditingIds((prev) => {
      if (!prev[habitId]) return prev;
      const next = { ...prev };
      delete next[habitId];
      return next;
    });
  };

  const handleActivateNotifications = async () => {
    if (isActivating) return;
    setIsActivating(true);
    setNotice(null);
    try {
      const currentPlatform = getNotificationPlatformInfo();
      setPlatformInfo(currentPlatform);
      if (currentPlatform.requiresHomeScreenInstall) {
        setNotice({
          tone: 'error',
          text: 'افتح التطبيق من الشاشة الرئيسية للآيباد لتفعيل الإشعارات.',
        });
        return;
      }

      const permResult =
        readNotificationPermissionState() === 'granted'
          ? { permission: 'granted' as const }
          : await requestReminderPermission();
      setPermission(permResult.permission);

      if (permResult.permission === 'unsupported') {
        setNotice({
          tone: 'error',
          text: permResult.error ?? 'هذا المتصفح لا يدعم الإشعارات.',
        });
        return;
      }

      if (permResult.permission === 'denied') {
        setNotice({
          tone: 'error',
          text: 'تم رفض الإشعارات من المتصفح. يمكنك السماح بها لاحقاً من إعدادات الموقع أو الجهاز.',
        });
        return;
      }

      if (permResult.permission !== 'granted') {
        setNotice({
          tone: 'neutral',
          text: 'لم يتم منح إذن الإشعارات بعد. اضغط «تفعيل الإشعارات» للموافقة.',
        });
        return;
      }

      const hasPushUrl = Boolean(resolvePushServiceBaseUrl());
      setPushConfigured(hasPushUrl);
      if (hasPushUrl) {
        const subResult = await subscribeToWebPush({
          habits,
          logs: {},
          excuses: {},
          todayKey,
        });
        setDeliveryMode(subResult.mode);
        if (subResult.ok) {
          setNotice({
            tone: 'ok',
            text: 'تم تفعيل إشعارات الخلفية (Web Push) ومزامنة تذكيراتك بنجاح.',
          });
        } else {
          setNotice({
            tone: 'error',
            text: `تم منح الإذن داخل التطبيق، لكن تعذّر تفعيل إشعارات الخلفية: ${subResult.error ?? 'خطأ غير معروف.'}`,
          });
        }
      } else {
        setDeliveryMode('local-sw');
        setNotice({
          tone: 'ok',
          text: 'تم تفعيل الإشعارات داخل التطبيق عبر Service Worker. ستعمل إشعارات الخلفية فور ربط خادم الإشعارات.',
        });
      }
    } finally {
      setIsActivating(false);
    }
  };

  const handleSendTestNotification = async () => {
    if (isTesting || permission !== 'granted') return;
    setIsTesting(true);
    setNotice(null);
    try {
      const localResult = await showReminderNotification({
        title: 'إيقاع — إشعار تجريبي',
        body: 'ممتاز! إشعارات إيقاع تعمل بنجاح على هذا الجهاز.',
        tag: `eqaa-test-${Date.now()}`,
        url: '/',
      });

      const activePush = getPushDeliveryMode() === 'web-push-active';
      if (activePush) {
        const cloudResult = await sendCloudPushTest();
        if (localResult.delivered && cloudResult.ok) {
          setNotice({
            tone: 'ok',
            text: 'تم إرسال الإشعار التجريبي محلياً وعبر خادم إشعارات الخلفية بنجاح.',
          });
        } else if (localResult.delivered && !cloudResult.ok) {
          setNotice({
            tone: 'error',
            text: `نجح الإشعار المحلي، لكن تعذّر اختبار خادم الخلفية: ${cloudResult.error ?? 'خطأ غير معروف.'}`,
          });
        } else if (!localResult.delivered && cloudResult.ok) {
          setNotice({
            tone: 'ok',
            text: `تم إرسال اختبار خادم الخلفية بنجاح (تنبيه محلي: ${localResult.error ?? 'تعذّر العرض'}).`,
          });
        } else {
          setNotice({
            tone: 'error',
            text: `تعذّر إرسال الإشعار التجريبي: ${localResult.error ?? cloudResult.error ?? 'خطأ غير معروف.'}`,
          });
        }
        return;
      }

      if (localResult.delivered) {
        setNotice({
          tone: 'ok',
          text:
            localResult.channel === 'sw'
              ? 'تم إرسال إشعار تجريبي عبر Service Worker بنجاح.'
              : 'تم إرسال إشعار تجريبي عبر المتصفح بنجاح.',
        });
      } else {
        setNotice({
          tone: 'error',
          text: `تعذّر عرض الإشعار التجريبي: ${localResult.error ?? 'خطأ غير معروف.'}`,
        });
      }
    } finally {
      setIsTesting(false);
    }
  };

  const handleChangeTime = async (habitId: string, time: string) => {
    const trimmed = time.trim();
    if (trimmed && !HABIT_CONSTRAINTS.reminderTimePattern.test(trimmed)) {
      setNotice({
        tone: 'error',
        text: 'صيغة وقت التذكير غير صحيحة (استخدم HH:MM بنظام 24 ساعة).',
      });
      return;
    }

    latestDraftRef.current[habitId] = trimmed;
    setDraftTimes((prev) => ({ ...prev, [habitId]: trimmed }));
    setBusyId(habitId);
    setNotice(null);
    try {
      await onUpdateHabitReminder(habitId, trimmed);
      dispatchPushStateChanged();
      if (latestDraftRef.current[habitId] === trimmed) {
        delete latestDraftRef.current[habitId];
        setDraftTimes((prev) => {
          if (!(habitId in prev)) return prev;
          const next = { ...prev };
          delete next[habitId];
          return next;
        });
      }
    } catch {
      if (latestDraftRef.current[habitId] === trimmed) {
        delete latestDraftRef.current[habitId];
        setDraftTimes((prev) => {
          if (!(habitId in prev)) return prev;
          const next = { ...prev };
          delete next[habitId];
          return next;
        });
      }
      setNotice({ tone: 'error', text: 'تعذّر حفظ وقت التذكير. حاول مرة أخرى.' });
    } finally {
      setBusyId((current) => (current === habitId ? null : current));
    }
  };

  const permissionBadge = platformInfo.requiresHomeScreenInstall
    ? { className: 'anki-status-pill anki-status-pill-warn', label: 'افتح من الشاشة الرئيسية' }
    : permission === 'granted' && deliveryMode === 'web-push-active'
      ? { className: 'anki-status-pill anki-status-pill-ok', label: 'مفعّلة (إشعارات الخلفية Web Push)' }
      : permission === 'granted'
        ? {
            className: 'anki-status-pill anki-status-pill-ok',
            label: 'مفعّلة (داخل التطبيق فقط — بانتظار خادم الإشعارات)',
          }
        : permission === 'denied'
          ? { className: 'anki-status-pill anki-status-pill-warn', label: 'مرفوضة من المتصفح' }
          : permission === 'unsupported'
            ? { className: 'anki-status-pill anki-status-pill-muted', label: 'غير مدعومة' }
            : { className: 'anki-status-pill anki-status-pill-muted', label: 'غير مفعّلة' };

  const showActivateBtn =
    !platformInfo.requiresHomeScreenInstall &&
    (permission === 'default' ||
      (permission === 'granted' && pushConfigured && deliveryMode !== 'web-push-active'));

  return (
    <section className="anki-s-card" data-testid="settings-habit-reminders-card">
      <div className="anki-s-card-header">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="us-group-icon" aria-hidden="true">
            <Bell className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="anki-s-card-title">تذكيرات العادات</h2>
            <p className="anki-s-card-subtitle">
              {pushConfigured
                ? 'تنبيهات خلفية عبر خادم إيقاع السحابي (تعمل حتى عند إغلاق التطبيق أو نوم الحاسوب).'
                : 'تنبيه لطيف عبر Service Worker إذا كانت العادة مجدولة اليوم ولم تكتمل أو تُعذر بعد.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span data-testid="settings-notification-status" className={permissionBadge.className}>
            <span className="anki-status-dot" aria-hidden="true" />
            <span>{permissionBadge.label}</span>
          </span>
          {showActivateBtn && (
            <button
              type="button"
              disabled={isActivating}
              data-testid="settings-notification-request-btn"
              onClick={() => void handleActivateNotifications()}
              className="anki-v3-btn anki-v3-btn-primary !min-h-8 !px-3 !text-xs"
            >
              {isActivating
                ? 'جاري التفعيل...'
                : permission === 'granted'
                  ? 'تفعيل إشعارات الخلفية'
                  : 'تفعيل الإشعارات'}
            </button>
          )}
          <button
            type="button"
            disabled={permission !== 'granted' || isTesting}
            data-testid="settings-notification-test-btn"
            onClick={() => void handleSendTestNotification()}
            className="anki-v3-btn !min-h-8 !px-3 !text-xs"
          >
            {isTesting ? 'جاري الإرسال...' : 'إرسال إشعار تجريبي'}
          </button>
        </div>
      </div>

      {platformInfo.requiresHomeScreenInstall && (
        <p
          role="status"
          data-testid="settings-ios-install-hint"
          className="us-banner"
          style={{
            borderColor: 'var(--anki-amber-border)',
            backgroundColor: 'var(--anki-amber-bg)',
            color: 'var(--anki-amber)',
          }}
        >
          افتح التطبيق من الشاشة الرئيسية للآيباد لتفعيل الإشعارات (اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»، وبعدها افتح «إيقاع» من الأيقونة المثبّتة).
        </p>
      )}

      {!platformInfo.requiresHomeScreenInstall && permission === 'denied' && (
        <p
          role="status"
          data-testid="settings-notification-denied-hint"
          className="us-banner"
        >
          تم رفض إذن الإشعارات سابقاً. لإعادة تفعيلها، افتح إعدادات المتصفح أو إعدادات الآيباد ثم اسمح بالإشعارات لتطبيق «إيقاع».
        </p>
      )}

      {notice && (
        <p
          role={notice.tone === 'error' ? 'alert' : 'status'}
          data-testid="settings-notification-notice"
          className={`us-banner${notice.tone === 'ok' ? ' us-banner-ok' : ''}`}
          style={
            notice.tone === 'error'
              ? {
                  borderColor: 'var(--eq-danger-bd)',
                  backgroundColor: 'var(--eq-danger-bg)',
                  color: 'var(--eq-danger)',
                }
              : undefined
          }
        >
          {notice.text}
        </p>
      )}

      {habits.length === 0 ? (
        <p className="text-xs text-[var(--anki-text-muted)]">
          لا توجد عادات نشطة حالياً. أضف عادة لتحديد وقت تذكير يومي لها.
        </p>
      ) : (
        <div className="anki-s-rows">
          {habits.map((habit) => {
            const isBusy = busyId === habit.id;
            const displayedTime = habit.id in draftTimes ? draftTimes[habit.id] : habit.reminderTime;
            const isEditing = Boolean(editingIds[habit.id]);
            const showTimeInput = Boolean(displayedTime) || isEditing;
            return (
              <div key={habit.id} className="anki-s-row" data-testid={`settings-reminder-row-${habit.id}`}>
                <div className="anki-s-row-meta">
                  <span className="anki-s-row-label">{habit.title}</span>
                  <span className="anki-s-row-hint">
                    {displayedTime
                      ? `تذكير يومي عند ${displayedTime} (اضغط إلغاء لحذفه).`
                      : 'دون تذكير حالياً — اضغط لإضافة وقت تذكير يومي.'}
                  </span>
                </div>
                <div className="anki-s-row-control">
                  {showTimeInput ? (
                    <>
                      <input
                        ref={(el) => {
                          inputRefs.current[habit.id] = el;
                        }}
                        type="time"
                        dir="ltr"
                        aria-label={`وقت تذكير ${habit.title}`}
                        data-testid={`settings-reminder-time-${habit.id}`}
                        value={displayedTime}
                        onChange={(event) => {
                          const nextVal = event.target.value;
                          void handleChangeTime(habit.id, nextVal);
                          if (!nextVal) closeTimeEditor(habit.id);
                        }}
                        className="anki-v3-input !w-[132px] tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-label={displayedTime ? `إلغاء تذكير ${habit.title}` : `إغلاق اختيار وقت ${habit.title}`}
                        data-testid={displayedTime ? `settings-reminder-clear-${habit.id}` : `settings-reminder-cancel-${habit.id}`}
                        onClick={() => {
                          closeTimeEditor(habit.id);
                          if (displayedTime) void handleChangeTime(habit.id, '');
                        }}
                        className="anki-v3-btn !min-h-10 !px-3 !text-xs"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>إلغاء</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`إضافة تذكير لعادة ${habit.title}`}
                      data-testid={`settings-reminder-add-${habit.id}`}
                      onClick={() => openTimeEditor(habit.id)}
                      className="anki-v3-btn !min-h-10 !px-3.5 !text-xs gap-1.5"
                    >
                      <BellPlus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>إضافة تذكير</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function getReturnLabel(target: SettingsReturnTarget): string {
  if (target === 'anki') return 'العودة للمراجعة';
  if (target === 'smle') return 'العودة لمراجعة SMLE';
  return 'العودة';
}

function GeneralSettingsSection({
  themePreference,
  onSelectTheme,
  focusMode,
  onToggleFocusMode,
  celebrations,
  soundEffects,
  demoData,
}: {
  themePreference: ThemePreference;
  onSelectTheme: (preference: ThemePreference) => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  demoData?: UnifiedSettingsViewProps['demoData'];
  celebrations?: UnifiedSettingsViewProps['celebrations'];
  soundEffects?: UnifiedSettingsViewProps['soundEffects'];
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);
  const [confirmRemoveDemo, setConfirmRemoveDemo] = useState(false);
  const [isRemovingDemo, setIsRemovingDemo] = useState(false);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  const demoHabitCount = demoData?.habitCount ?? 0;
  const demoLectureCount = demoData?.lectureCount ?? 0;
  const totalDemoCount = demoHabitCount + demoLectureCount;

  useEffect(() => {
    if (totalDemoCount === 0 && confirmRemoveDemo) {
      setConfirmRemoveDemo(false);
    }
  }, [totalDemoCount, confirmRemoveDemo]);

  const handleConfirmRemoveDemo = async () => {
    if (!demoData || isRemovingDemo || totalDemoCount === 0) return;
    setIsRemovingDemo(true);
    setDemoError(null);
    setDemoNotice(null);
    try {
      const removed = await demoData.onRemoveAll();
      setConfirmRemoveDemo(false);
      setDemoNotice(
        `تم حذف ${removed.habits} من العادات التجريبية و${removed.lectures} من محاضرات SMLE التجريبية. لن تُضاف هذه الأمثلة تلقائياً مرة أخرى.`
      );
    } catch (err) {
      setDemoError(
        err instanceof Error ? err.message : 'تعذّر حذف بعض البيانات التجريبية. تحقق من الاتصال وحاول مجدداً.'
      );
    } finally {
      setIsRemovingDemo(false);
    }
  };

  const handleInstall = () => {
    if (isInstallable) {
      void install();
    } else {
      setShowInstallGuide(true);
    }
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
      } else if (result === 'unsupported') {
        setUpdateNotice('ميزة تحديث التطبيق غير متاحة في هذا المتصفح.');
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

  return (
    <div className="space-y-4 min-w-0" data-testid="settings-section-general">
      {/* Group 1: Appearance & Focus */}
      <section className="anki-s-card">
        <div className="anki-s-card-header">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="us-group-icon" aria-hidden="true">
              <Sun className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="anki-s-card-title">المظهر والتركيز</h2>
              <p className="anki-s-card-subtitle">تخصيص إضاءة الواجهة ووضع القراءة والمراجعة المركّزة.</p>
            </div>
          </div>
        </div>

        <div className="anki-s-rows">
          <div className="anki-s-row">
            <div className="anki-s-row-meta">
              <span className="anki-s-row-label">مظهر إيقاع</span>
              <span className="anki-s-row-hint">اختر بين المظهر الفاتح أو الداكن أو اتّباع مظهر النظام.</span>
            </div>
            <div className="anki-s-row-control">
              <div
                role="group"
                aria-label="مظهر إيقاع"
                data-testid="settings-theme-switch"
                className="theme-seg inline-flex items-center shrink-0"
              >
                {THEME_CHOICES.map(({ id, label, ariaLabel, Icon }) => {
                  const pressed = themePreference === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`settings-theme-${id}`}
                      aria-pressed={pressed}
                      aria-label={ariaLabel}
                      onClick={() => onSelectTheme(id)}
                      className="theme-seg-btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {celebrations && <div className="anki-s-row">
            <div className="anki-s-row-meta"><span className="anki-s-row-label">تأثيرات الاحتفال والتحفيز</span></div>
            <div className="anki-s-row-control">
              <label className="anki-switch">
                <input type="checkbox" role="switch" className="anki-switch-input" aria-label="تأثيرات الاحتفال والتحفيز"
                  checked={celebrations.enabled} data-testid="settings-celebrations-toggle"
                  onChange={event => celebrations.setEnabled(event.target.checked)} />
                <span className="anki-switch-track" aria-hidden="true"><span className="anki-switch-thumb" /></span>
              </label>
            </div>
          </div>}

          {soundEffects && <div className="anki-s-row">
            <div className="anki-s-row-meta">
              <span className="anki-s-row-label">الأصوات التفاعلية (كريستال وندى)</span>
              <span className="anki-s-row-hint">نغمات زجاجية هادئة عند تسجيل الخطوات وإتمام العادات اليومية.</span>
            </div>
            <div className="anki-s-row-control">
              <label className="anki-switch">
                <input type="checkbox" role="switch" className="anki-switch-input" aria-label="الأصوات التفاعلية (كريستال وندى)"
                  checked={soundEffects.enabled} data-testid="settings-sound-toggle"
                  onChange={event => soundEffects.setEnabled(event.target.checked)} />
                <span className="anki-switch-track" aria-hidden="true"><span className="anki-switch-thumb" /></span>
              </label>
            </div>
          </div>}

          <div className="anki-s-row">
            <div className="anki-s-row-meta">
              <span className="anki-s-row-label">وضع التركيز</span>
              <span className="anki-s-row-hint">
                إخفاء الشريط العلوي والتنبيهات مؤقتاً، مع بقاء زر «إنهاء التركيز» متاحاً في الزاوية.
              </span>
            </div>
            <div className="anki-s-row-control">
              <label className="anki-switch" aria-label="وضع التركيز">
                <input
                  type="checkbox"
                  role="switch"
                  className="anki-switch-input"
                  checked={focusMode}
                  data-testid="settings-focus-toggle"
                  onChange={onToggleFocusMode}
                />
                <span className="anki-switch-track" aria-hidden="true">
                  <span className="anki-switch-thumb" />
                </span>
              </label>
            </div>
          </div>
        </div>
      </section>

      {/* Group 2: PWA App Install & Updates */}
      <section className="anki-s-card">
        <div className="anki-s-card-header">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="us-group-icon" aria-hidden="true">
              <Smartphone className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="anki-s-card-title">تطبيق إيقاع</h2>
              <p className="anki-s-card-subtitle">تثبيت التطبيق على الشاشة الرئيسية وتحديث نسخة الواجهة أوفلاين.</p>
            </div>
          </div>
        </div>

        <div className="anki-s-rows">
          <div className="anki-s-row">
            <div className="anki-s-row-meta">
              <span className="anki-s-row-label">تثبيت التطبيق</span>
              <span className="anki-s-row-hint">
                {isInstalled
                  ? '«إيقاع» مثبّت حالياً كتطبيق مستقل على هذا الجهاز.'
                  : 'افتحه بملء الشاشة على iPhone أو iPad أو الكمبيوتر مع عمل سريع دون اتصال.'}
              </span>
            </div>
            <div className="anki-s-row-control">
              {isInstalled ? (
                <span
                  data-testid="settings-pwa-installed-badge"
                  className="anki-status-pill anki-status-pill-ok"
                >
                  <span className="anki-status-dot" aria-hidden="true" />
                  <span>مثبّت على هذا الجهاز</span>
                </span>
              ) : (
                <button
                  type="button"
                  data-testid="settings-pwa-install-btn"
                  onClick={handleInstall}
                  className="anki-v3-btn anki-v3-btn-primary"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isInstallable ? 'تثبيت الآن' : 'طريقة التثبيت'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="anki-s-row">
            <div className="anki-s-row-meta">
              <span className="anki-s-row-label">تحديث نسخة التطبيق</span>
              <span className="anki-s-row-hint">
                يفحص التحديثات أو يعيد تحميل الواجهة دون المساس بعاداتك أو بطاقات أنكي المحفوظة أوفلاين.
              </span>
            </div>
            <div className="anki-s-row-control">
              <button
                type="button"
                disabled={isCheckingUpdate}
                data-testid="settings-pwa-check-update-btn"
                onClick={() => void handleCheckUpdate()}
                className="anki-v3-btn anki-v3-btn-primary"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingUpdate ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{isCheckingUpdate ? 'جاري الفحص...' : 'فحص التحديثات'}</span>
              </button>
              <button
                type="button"
                disabled={isCheckingUpdate}
                data-testid="settings-pwa-refresh-btn"
                onClick={() => void handleForceRefresh()}
                className="anki-v3-btn"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>إعادة تحميل الواجهة</span>
              </button>
            </div>
          </div>
        </div>

        {updateNotice && (
          <div role="status" className="us-banner" data-testid="settings-pwa-update-notice">
            <span>{updateNotice}</span>
          </div>
        )}
      </section>

      {/* Group 3: Demo / Preview Data Cleanup */}
      {demoData && (
        <section className="anki-s-card" data-testid="settings-demo-data-card">
          <div className="anki-s-card-header">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="us-group-icon" aria-hidden="true">
                <Trash2 className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="anki-s-card-title">البيانات التجريبية</h2>
                <p className="anki-s-card-subtitle">
                  إزالة عادات ومحاضرات المعاينة الجاهزة دفعة واحدة دون المساس ببياناتك الخاصة أو عادة SMLE المرتبطة.
                </p>
              </div>
            </div>
            <span
              data-testid="settings-demo-status-badge"
              className={
                totalDemoCount === 0
                  ? 'anki-status-pill anki-status-pill-ok'
                  : 'anki-status-pill anki-status-pill-muted'
              }
            >
              <span className="anki-status-dot" aria-hidden="true" />
              <span>{totalDemoCount === 0 ? 'لا توجد بيانات تجريبية' : `${totalDemoCount} عنصر تجريبي`}</span>
            </span>
          </div>

          <div className="anki-s-rows">
            <div className="anki-s-row">
              <div className="anki-s-row-meta">
                <span className="anki-s-row-label">العناصر التجريبية المتبقية</span>
                <span className="anki-s-row-hint tabular-nums">
                  العادات التجريبية:{' '}
                  <strong data-testid="settings-demo-habit-count">{demoHabitCount}</strong>
                  {' · '}
                  محاضرات SMLE التجريبية:{' '}
                  <strong data-testid="settings-demo-lecture-count">{demoLectureCount}</strong>
                </span>
              </div>
              <div className="anki-s-row-control">
                {confirmRemoveDemo && totalDemoCount > 0 ? (
                  <div className="flex flex-wrap items-center gap-2" data-testid="settings-demo-confirm-wrap">
                    <button
                      type="button"
                      disabled={isRemovingDemo}
                      data-testid="settings-demo-confirm-btn"
                      onClick={() => void handleConfirmRemoveDemo()}
                      className="anki-v3-btn"
                      style={{
                        borderColor: 'var(--eq-danger)',
                        backgroundColor: 'var(--eq-danger-bg)',
                        color: 'var(--eq-danger)',
                        fontWeight: 700,
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isRemovingDemo ? 'جاري الحذف...' : `تأكيد الحذف (${totalDemoCount})`}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isRemovingDemo}
                      data-testid="settings-demo-cancel-btn"
                      onClick={() => setConfirmRemoveDemo(false)}
                      className="anki-v3-btn"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={totalDemoCount === 0 || isRemovingDemo}
                    data-testid="settings-demo-remove-btn"
                    onClick={() => {
                      setDemoNotice(null);
                      setDemoError(null);
                      setConfirmRemoveDemo(true);
                    }}
                    className="anki-v3-btn"
                    style={
                      totalDemoCount > 0
                        ? {
                            borderColor: 'var(--eq-danger-bd)',
                            color: 'var(--eq-danger)',
                          }
                        : undefined
                    }
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{totalDemoCount === 0 ? 'تم مسح البيانات التجريبية' : 'حذف جميع البيانات التجريبية'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {demoNotice && (
            <div role="status" className="us-banner" data-testid="settings-demo-notice">
              <span>{demoNotice}</span>
            </div>
          )}
          {demoError && (
            <div
              role="alert"
              className="us-banner"
              data-testid="settings-demo-error"
              style={{
                borderColor: 'var(--eq-danger-bd)',
                backgroundColor: 'var(--eq-danger-bg)',
                color: 'var(--eq-danger)',
              }}
            >
              <span>{demoError}</span>
            </div>
          )}
        </section>
      )}

      <PWAInstallGuideModal
        open={showInstallGuide}
        isIOS={isIOS}
        onClose={() => setShowInstallGuide(false)}
      />
    </div>
  );
}

function AnkiSettingsPanel({
  store,
  initialSection = 'all',
  onJumpToSmle,
}: {
  store: ReturnType<typeof useAnkiStore>;
  initialSection?: AnkiSettingsSection;
  onJumpToSmle: () => void;
}) {
  const [section, setSection] = useState<AnkiSettingsSection>(initialSection);
  const [error, setError] = useState('');
  const [previewOpening, setPreviewOpening] = useState(false);
  const [previewConflictId, setPreviewConflictId] = useState<string>();

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const run = (task: () => Promise<unknown>) => {
    setError('');
    void task().catch((failure) => {
      setError(failure instanceof Error ? failure.message : 'تعذّر إتمام العملية.');
    });
  };

  const openPreview = () => {
    if (previewOpening) return;
    setPreviewOpening(true);
    setError('');
    void store
      .enterPreviewMode()
      .then(() => setPreviewConflictId(undefined))
      .catch((failure) => {
        setError(failure instanceof Error ? failure.message : 'تعذّر فتح وضع المعاينة.');
      })
      .finally(() => setPreviewOpening(false));
  };

  const closePreview = () => {
    setPreviewConflictId(undefined);
    store.exitPreviewMode();
  };

  const openPreviewConflict = () => {
    const id = store.triggerPreviewConflict();
    if (id) setPreviewConflictId(id);
  };

  const previewConflictRow =
    store.previewMode && previewConflictId
      ? store.profileQueue.find((row) => row.event.id === previewConflictId && row.status === 'conflict')
      : undefined;

  return (
    <div className="space-y-4 min-w-0" data-testid="settings-section-anki">
      {store.previewMode && (
        <aside
          data-testid="anki-preview-banner"
          role="region"
          aria-label="وضع معاينة البطاقات"
          className="rounded-2xl border border-[var(--eq-warning-bd)] bg-[var(--eq-warning-bg)] px-3.5 py-2.5 text-[var(--eq-ink)] space-y-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs sm:text-sm font-semibold">وضع المعاينة — لن تتم مزامنة أي بيانات</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className="anki-v3-btn !min-h-8 !py-1 !px-2.5 !text-xs"
                data-testid="anki-preview-conflict-btn"
                onClick={openPreviewConflict}
              >
                معاينة نافذة التعارض
              </button>
              <button
                type="button"
                className="anki-v3-btn anki-v3-btn-primary !min-h-8 !py-1 !px-2.5 !text-xs"
                data-testid="anki-preview-exit-btn"
                onClick={closePreview}
              >
                الخروج من وضع المعاينة
              </button>
            </div>
          </div>
          {store.previewNotice && (
            <p
              role="status"
              data-testid="anki-preview-notice"
              className="rounded-xl bg-[var(--eq-surface)] px-3 py-1 text-xs font-medium text-[var(--eq-ink-secondary)]"
            >
              {store.previewNotice}
            </p>
          )}
        </aside>
      )}

      {store.dryRunMode && (
        <aside
          data-testid="anki-dry-run-banner"
          role="region"
          aria-label="وضع التجربة"
          className="anki-dry-run-banner rounded-2xl px-3.5 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs sm:text-sm font-semibold">
              وضع التجربة نشط — تعديلات أنكي و AMBOSS معطّلة مؤقتاً.
            </p>
            <button
              type="button"
              className="anki-v3-btn anki-v3-btn-primary !min-h-8 !py-1 !px-3 !text-xs shrink-0"
              data-testid="anki-dry-run-exit-btn"
              onClick={store.exitDryRunMode}
            >
              خروج
            </button>
          </div>
        </aside>
      )}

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

      {(error || store.snapshot.lastError) && (
        <p
          role="alert"
          data-testid="anki-action-error"
          className="rounded-xl bg-[var(--anki-again-bg)] border border-[var(--anki-again-border)] text-[var(--anki-again)] p-3 text-sm"
        >
          {error || store.snapshot.lastError}
        </p>
      )}

      {previewConflictRow && (
        <ConflictResolver
          row={previewConflictRow}
          store={store}
          close={() => setPreviewConflictId(undefined)}
        />
      )}

      <AnkiSettingsView
        embedded
        store={store}
        run={run}
        section={section}
        onSectionChange={setSection}
        previewOpening={previewOpening}
        onOpenPreview={openPreview}
        onClosePreview={closePreview}
        onJumpToSmle={onJumpToSmle}
      />
    </div>
  );
}

export function UnifiedSettingsView({
  activeCategory,
  onCategoryChange,
  returnTarget = null,
  onReturn,
  themePreference,
  onSelectTheme,
  focusMode,
  onToggleFocusMode,
  celebrations,
  soundEffects,
  demoData,
  todayKey,
  habits,
  onUpdateHabitReminder,
  sync,
  smle,
  ankiStore,
  ankiInitialSection = 'all',
  onJumpToSmle,
}: UnifiedSettingsViewProps) {
  return (
    <div className="us-page eq-settings" data-testid="unified-settings-view" dir="rtl">
      <header className="us-header">
        <div className="min-w-0 space-y-1">
          <h1 className="us-title">الإعدادات</h1>
          <p className="us-subtitle">
            كل إعدادات إيقاع ومزامنة البيانات وتفضيلات الدراسة في مكان واحد.
          </p>
        </div>

        {!focusMode && returnTarget && onReturn && (
          <button
            type="button"
            data-testid="settings-return-btn"
            onClick={onReturn}
            className="anki-v3-btn shrink-0"
          >
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{getReturnLabel(returnTarget)}</span>
          </button>
        )}
      </header>

      <div className="us-shell">
        <nav
          className="us-nav"
          aria-label="أقسام الإعدادات الموحّدة"
          data-testid="unified-settings-nav"
        >
          {SETTINGS_CATEGORIES.map(({ id, label, Icon }) => {
            const active = activeCategory === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`settings-cat-${id}`}
                aria-pressed={active}
                aria-current={active ? 'page' : undefined}
                onClick={() => onCategoryChange(id)}
                className={`us-nav-btn${active ? ' us-nav-btn-active' : ''}`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="us-main">
          {activeCategory === 'general' && (
            <GeneralSettingsSection
              themePreference={themePreference}
              onSelectTheme={onSelectTheme}
              focusMode={focusMode}
              onToggleFocusMode={onToggleFocusMode}
              celebrations={celebrations}
              soundEffects={soundEffects}
              demoData={demoData}
            />
          )}

          {activeCategory === 'habits' && (
            <div className="space-y-4 min-w-0" data-testid="settings-section-habits">
              <SyncView
                embedded
                user={sync.user}
                todayKey={todayKey}
                authReady={sync.authReady}
                cloudLoaded={sync.cloudLoaded}
                cloudHabitCount={sync.cloudHabitCount}
                localHabitCount={sync.localHabitCount}
                unsyncedLocalCount={sync.unsyncedLocalCount}
                isDemoSeedOnly={sync.isDemoSeedOnly}
                syncError={sync.syncError}
                syncNotice={sync.syncNotice}
                isAuthBusy={sync.isAuthBusy}
                isMigrating={sync.isMigrating}
                onGoogleSignIn={sync.onGoogleSignIn}
                onSignOut={sync.onSignOut}
                onMergeLocal={sync.onMergeLocal}
                onResetDemo={sync.onResetDemo}
                onStartFresh={sync.onStartFresh}
                onExportBackup={sync.onExportBackup}
                onImportBackup={sync.onImportBackup}
                renderAfterCloudCard={
                  <HabitRemindersCard
                    todayKey={todayKey}
                    habits={habits}
                    onUpdateHabitReminder={onUpdateHabitReminder}
                  />
                }
              />
            </div>
          )}

          {activeCategory === 'smle' && (
            <div className="min-w-0" data-testid="settings-section-smle">
              <SmleSettingsContent
                variant="inline"
                settings={smle.settings}
                todayKey={todayKey}
                hasLinkedHabit={smle.hasLinkedHabit}
                onSaveSettings={smle.onSaveSettings}
                onEnsureLinkedHabit={smle.onEnsureLinkedHabit}
                onExportBackup={smle.onExportBackup}
                onImportBackup={smle.onImportBackup}
              />
            </div>
          )}

          {activeCategory === 'anki' && (
            <AnkiSettingsPanel
              store={ankiStore}
              initialSection={ankiInitialSection}
              onJumpToSmle={onJumpToSmle}
            />
          )}
        </div>
      </div>
    </div>
  );
}
