import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { TopBar } from './TopBar.tsx';
import { SmleSettingsContent } from './SmleSettingsDrawer.tsx';
import {
  SETTINGS_CATEGORIES,
  UnifiedSettingsView,
  type SettingsCategory,
  type UnifiedSettingsViewProps,
} from './UnifiedSettingsView.tsx';
import { DEFAULT_ANKI_AMBOSS_SETTINGS, DEFAULT_ANKI_CONFIG } from '../types/anki.ts';
import { DEFAULT_PROFILE_SETTINGS } from '../lib/ankiDb.ts';
import { createDefaultSmleSettings } from '../lib/fsrs.ts';
import type { Habit } from '../types/habit.ts';
import type { useAnkiStore } from '../hooks/useAnkiStore.ts';

const TODAY = '2026-12-26';

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'hab_1',
    title: 'مراجعة أنكي',
    note: '',
    habitType: 'build',
    icon: 'brain',
    color: '#0F8A5F',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: TODAY,
    endDate: '',
    reminderTime: '19:30',
    archived: false,
    order: 0,
    ...overrides,
  };
}

function makeAnkiStoreStub(
  overrides: Partial<ReturnType<typeof useAnkiStore>> = {}
): ReturnType<typeof useAnkiStore> {
  return {
    config: DEFAULT_ANKI_CONFIG,
    snapshot: {
      status: 'idle',
      isLiveConnected: false,
      lastSyncedAt: null,
      lastError: null,
      decks: [],
      dueCards: [],
      reviewedToday: 0,
      reviewedDateKey: TODAY,
    },
    profiles: [{ profileId: 'p1', profileName: 'Faris', collectionId: 'c1', lastSyncedAt: null, cardCount: 0, selection: DEFAULT_PROFILE_SETTINGS }],
    profileId: 'p1',
    settings: DEFAULT_PROFILE_SETTINGS,
    reviewCards: [],
    listing: undefined,
    progress: undefined,
    queue: { pending: 0, backedUp: 0 },
    connectBridge: async () => false,
    disconnectBridge: () => {},
    forgetBridgeToken: async () => {},
    reconnectBridge: async () => false,
    hasSavedToken: false,
    bridgeNotice: undefined,
    syncWithAnkiDesktop: async () => {},
    syncChanges: async () => {},
    collectionId: 'c1',
    previewMode: false,
    previewNotice: undefined,
    enterPreviewMode: async () => {},
    exitPreviewMode: () => {},
    triggerPreviewConflict: () => undefined,
    dryRunMode: false,
    dryRunNotice: undefined,
    enterDryRunMode: () => {},
    exitDryRunMode: () => {},
    clearDryRunNotice: () => {},
    ambossSettings: DEFAULT_ANKI_AMBOSS_SETTINGS,
    ambossCredential: undefined,
    ambossMeta: {
      hasTemplateSnippet: false,
      hasManualSnippet: true,
      activeSource: 'manual',
      status: 'ready',
      cachedDefinitionsCount: 5,
    },
    updateAmbossSettings: async () => {},
    saveManualAmbossSnippet: async () => ({ ok: true }),
    clearManualAmbossCredential: async () => {},
    clearAmbossDefinitionCache: async () => {},
    retryAmbossConnection: async () => {},
    scheduleAmbossDefinitionCachePersist: () => {},
    saveAmbossDefinitionToCard: async () => {},
    reportAmbossStatus: () => {},
    getRatingIntervals: () => undefined,
    updateConfig: async () => {},
    selectProfile: async () => {},
    updateSettings: async () => {},
    updateDeckSpecialty: async () => {},
    linkCardToLecture: async () => {},
    setCardFlag: async () => {},
    toggleFlagCard: async () => {},
    answerCard: async () => {},
    editCard: async () => {},
    readCardMedia: async () => undefined,
    online: true,
    mediaUsage: { files: 0, bytes: 0 },
    mediaMessage: undefined,
    createNote: async () => {},
    createIoNote: async () => {},
    editIoNote: async () => {},
    newNoteModels: [],
    noteDecks: [],
    profileQueue: [],
    resolveConflict: async () => {},
    triggerDriveIngest: async () => {},
    undoReview: async () => {},
    clearLibraryMedia: async () => {},
    driveConnected: false,
    driveReady: false,
    driveLoading: false,
    driveConnecting: false,
    driveBusy: false,
    driveError: undefined,
    prepareDrive: async () => {},
    connectDrive: async () => {},
    backup: async () => {},
    disconnectDrive: () => {},
    exportPending: async () => {},
    ...overrides,
  } as ReturnType<typeof useAnkiStore>;
}

function makeUnifiedProps(
  category: SettingsCategory,
  overrides: Partial<UnifiedSettingsViewProps> = {}
): UnifiedSettingsViewProps {
  return {
    activeCategory: category,
    onCategoryChange: () => {},
    returnTarget: null,
    onReturn: () => {},
    themePreference: 'dark',
    onSelectTheme: () => {},
    focusMode: false,
    onToggleFocusMode: () => {},
    todayKey: TODAY,
    habits: [makeHabit()],
    onUpdateHabitReminder: async () => {},
    sync: {
      user: null,
      authReady: true,
      cloudLoaded: false,
      cloudHabitCount: 0,
      localHabitCount: 1,
      unsyncedLocalCount: 0,
      isDemoSeedOnly: false,
      syncError: null,
      syncNotice: null,
      isAuthBusy: false,
      isMigrating: false,
      onGoogleSignIn: () => {},
      onSignOut: () => {},
      onMergeLocal: () => {},
      onResetDemo: () => {},
      onStartFresh: () => {},
      onExportBackup: () => '{}',
      onImportBackup: async () => 'ok',
    },
    smle: {
      settings: {
        ...createDefaultSmleSettings(TODAY),
        dailyLectureGoal: 3,
        desiredRetention: 0.88,
        maxInterval: 270,
      },
      hasLinkedHabit: true,
      onSaveSettings: async () => {},
      onEnsureLinkedHabit: async () => {},
      onExportBackup: () => '{}',
      onImportBackup: async () => 'ok',
    },
    ankiStore: makeAnkiStoreStub(),
    ankiInitialSection: 'all',
    onJumpToSmle: () => {},
    ...overrides,
  };
}

describe('Phase 3 Unified Settings Window', () => {
  it('1. TopBar replaces المزامنة with الإعدادات while omitting theme toggle (kept in Settings) and preserving focus toggle', () => {
    const html = renderToStaticMarkup(
      <TopBar
        activeView="settings"
        onSelectView={() => {}}
        onOpenNewHabit={() => {}}
        theme="dark"
        themePreference="system"
        onSelectTheme={() => {}}
        focusMode={false}
        onToggleFocusMode={() => {}}
      />
    );

    assert.match(html, />الإعدادات</);
    assert.doesNotMatch(html, />المزامنة</);
    assert.doesNotMatch(html, /data-testid="topbar-theme-switch"/);
    assert.match(html, /data-testid="topbar-focus-toggle"/);
  });

  it('2. renders all 4 unified categories and marks the active one', () => {
    assert.deepEqual(
      SETTINGS_CATEGORIES.map((c) => c.label),
      ['عام والمظهر', 'العادات والتذكيرات', 'مراجعة SMLE', 'أنكي و AMBOSS']
    );

    const html = renderToStaticMarkup(
      <UnifiedSettingsView {...makeUnifiedProps('general', { themePreference: 'dark' })} />
    );

    for (const cat of SETTINGS_CATEGORIES) {
      assert.match(html, new RegExp(`data-testid="settings-cat-${cat.id}"`));
      assert.match(html, new RegExp(cat.label));
    }
    assert.match(html, /data-testid="settings-cat-general"[^>]*aria-pressed="true"/);
    assert.match(html, /data-testid="settings-theme-dark"[^>]*aria-pressed="true"/);
    assert.match(html, /data-testid="settings-focus-toggle"/);
    assert.match(html, /data-testid="settings-pwa-install-btn"/);
    assert.match(html, /data-testid="settings-pwa-check-update-btn"/);
    assert.match(html, /data-testid="settings-pwa-refresh-btn"/);
  });

  it('3. renders Habits & Reminders category with embedded SyncView (no duplicate PWA cards) and real reminder inputs', () => {
    const html = renderToStaticMarkup(
      <UnifiedSettingsView
        {...makeUnifiedProps('habits', {
          habits: [
            makeHabit(),
            { ...makeHabit(), id: 'hab_2', title: 'شرب 2 لتر ماء', reminderTime: '' },
          ],
        })}
      />
    );

    assert.match(html, /data-testid="settings-section-habits"/);
    assert.match(html, /data-testid="unified-drive-sync-card"/);
    assert.match(html, /مزامنة Google Drive الموحدة/);
    assert.match(html, /ربط Google Drive/);
    assert.match(html, /تصدير نسخة احتياطية \(JSON\)/);
    assert.match(html, /data-testid="settings-habit-reminders-card"/);
    const reminderInput = html.match(/<input[^>]*data-testid="settings-reminder-time-hab_1"[^>]*>/);
    assert.ok(reminderInput, 'Reminder time input should be rendered');
    assert.match(reminderInput[0], /dir="ltr"/);
    assert.match(reminderInput[0], /value="19:30"/);
    assert.match(html, /data-testid="settings-reminder-clear-hab_1"/);
    // Habit without reminder shows clean add-reminder button instead of blank time input
    assert.match(html, /data-testid="settings-reminder-add-hab_2"/);
    assert.match(html, /إضافة تذكير/);
    assert.doesNotMatch(html, /data-testid="settings-reminder-time-hab_2"/);
    // Zero duplicate PWA cards inside Habits category
    assert.doesNotMatch(html, /تحديث نسخة التطبيق/);
    assert.doesNotMatch(html, /تثبيت «إيقاع» على الشاشة الرئيسية/);
  });

  it('4. renders inline SMLE settings with strictly LTR Desired Retention slider and live countdown', () => {
    const html = renderToStaticMarkup(<UnifiedSettingsView {...makeUnifiedProps('smle')} />);

    assert.match(html, /data-testid="settings-section-smle"/);
    assert.match(html, /data-testid="smle-settings-inline"/);
    assert.match(html, /dir="ltr" data-testid="smle-retention-slider-wrap"/);
    assert.match(html, /id="smle-retention-range"[^>]*min="80"[^>]*max="92"[^>]*step="1"[^>]*value="88"/);
    assert.match(html, /88%/);
    assert.match(html, /data-testid="smle-max-interval-value"[^>]*>270 يوماً</);
    assert.match(html, /data-testid="smle-goal-value"[^>]*>3</);
    assert.match(html, /data-testid="smle-inline-countdown"/);
    assert.match(html, /data-testid="smle-export-json-btn"/);
    assert.match(html, /data-testid="smle-import-json-btn"/);

    // Ensure standalone SmleSettingsContent renders clean inline without dialog backdrop
    const inlineOnly = renderToStaticMarkup(
      <SmleSettingsContent
        variant="inline"
        settings={createDefaultSmleSettings(TODAY)}
        todayKey={TODAY}
        hasLinkedHabit={false}
        onSaveSettings={async () => {}}
        onEnsureLinkedHabit={async () => {}}
        onExportBackup={() => '{}'}
        onImportBackup={async () => 'ok'}
      />
    );
    assert.doesNotMatch(inlineOnly, /smle-drawer-backdrop/);
    assert.match(inlineOnly, /إضافة عادة SMLE الآن/);
  });

  it('5. renders embedded Anki & AMBOSS settings preserving Dry-Run & UI Preview zero-write guards and contextual return button', () => {
    const dryRunHtml = renderToStaticMarkup(
      <UnifiedSettingsView
        {...makeUnifiedProps('anki', {
          returnTarget: 'anki',
          ankiStore: makeAnkiStoreStub({
            dryRunMode: true,
            dryRunNotice: 'وضع التجربة نشط — لم يتم الحفظ.',
          }),
        })}
      />
    );

    assert.match(dryRunHtml, /data-testid="settings-return-btn"/);
    assert.match(dryRunHtml, /العودة للمراجعة/);
    assert.match(dryRunHtml, /anki-settings-embedded/);
    assert.match(dryRunHtml, /data-testid="anki-dry-run-banner"/);
    assert.match(dryRunHtml, /data-testid="anki-amboss-settings-card"/);
    const dryEnable = dryRunHtml.match(/<input[^>]*data-testid="anki-amboss-enable-toggle"[^>]*>/);
    assert.ok(dryEnable, 'AMBOSS enable toggle should render');
    assert.match(dryEnable[0], /disabled=""/);
    const dryClear = dryRunHtml.match(/<button[^>]*data-testid="anki-amboss-clear-btn"[^>]*>/);
    assert.ok(dryClear, 'AMBOSS clear button should render');
    assert.match(dryClear[0], /disabled=""/);
    assert.match(dryRunHtml, /data-testid="anki-amboss-mode-notice"/);

    const previewHtml = renderToStaticMarkup(
      <UnifiedSettingsView
        {...makeUnifiedProps('anki', {
          returnTarget: 'smle',
          ankiStore: makeAnkiStoreStub({
            previewMode: true,
            ambossSettings: { ...DEFAULT_ANKI_AMBOSS_SETTINGS, enabled: false },
            ambossMeta: {
              hasTemplateSnippet: false,
              hasManualSnippet: false,
              activeSource: null,
              status: 'disabled',
              cachedDefinitionsCount: 0,
            },
          }),
        })}
      />
    );

    assert.equal(DEFAULT_ANKI_AMBOSS_SETTINGS.enabled, true);
    assert.match(previewHtml, /العودة لمراجعة SMLE/);
    assert.match(previewHtml, /data-testid="anki-preview-banner"/);
    const prevEnable = previewHtml.match(/<input[^>]*data-testid="anki-amboss-enable-toggle"[^>]*>/);
    assert.ok(prevEnable, 'AMBOSS enable toggle should render in preview mode');
    assert.match(prevEnable[0], /disabled=""/);
    assert.doesNotMatch(prevEnable[0], /checked=""/);
    assert.match(previewHtml, /معطّل في وضع المعاينة/);
  });

  it('6. renders Habit Reminders permission states, iPadOS non-standalone guidance, and test-notification trigger', () => {
    const withGlobals = (overrides: Record<string, unknown>, fn: () => void) => {
      const saved = new Map<string, PropertyDescriptor | undefined>();
      for (const [k, v] of Object.entries(overrides)) {
        saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
        Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
      }
      try {
        fn();
      } finally {
        for (const [k, desc] of saved.entries()) {
          if (desc) Object.defineProperty(globalThis, k, desc);
          else delete (globalThis as Record<string, unknown>)[k];
        }
      }
    };

    const makeStorage = (initial: Record<string, string> = {}) => {
      const map = new Map(Object.entries(initial));
      return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => map.set(k, v),
        removeItem: (k: string) => map.delete(k),
      };
    };

    // Case A: iPadOS Safari tab (non-standalone)
    withGlobals(
      {
        navigator: {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
          platform: 'MacIntel',
          maxTouchPoints: 5,
          standalone: false,
        },
        window: { matchMedia: () => ({ matches: false }), localStorage: makeStorage() },
        Notification: { permission: 'default' },
      },
      () => {
        const html = renderToStaticMarkup(<UnifiedSettingsView {...makeUnifiedProps('habits')} />);
        assert.match(html, /data-testid="settings-ios-install-hint"/);
        assert.match(html, /افتح التطبيق من الشاشة الرئيسية للآيباد لتفعيل الإشعارات/);
        assert.match(html, /افتح من الشاشة الرئيسية/);
        const testBtn = html.match(/<button[^>]*data-testid="settings-notification-test-btn"[^>]*>/);
        assert.ok(testBtn);
        assert.match(testBtn[0], /\bdisabled=""/);
      }
    );

    // Case B: Permission default on desktop/standalone -> shows activate button & disabled test button
    withGlobals(
      {
        navigator: { userAgent: 'Mozilla/5.0 Windows', platform: 'Win32', maxTouchPoints: 0 },
        window: { matchMedia: () => ({ matches: false }), localStorage: makeStorage() },
        Notification: { permission: 'default' },
      },
      () => {
        const html = renderToStaticMarkup(<UnifiedSettingsView {...makeUnifiedProps('habits')} />);
        assert.match(html, /غير مفعّلة/);
        assert.match(html, /data-testid="settings-notification-request-btn"/);
        assert.match(html, /تفعيل الإشعارات/);
        const testBtn = html.match(/<button[^>]*data-testid="settings-notification-test-btn"[^>]*>/);
        assert.ok(testBtn);
        assert.match(testBtn[0], /\bdisabled=""/);
        assert.match(html, /إرسال إشعار تجريبي/);
      }
    );

    // Case C: Permission granted (local SW only — no push URL configured) -> test button enabled
    withGlobals(
      {
        navigator: { userAgent: 'iPad', platform: 'MacIntel', maxTouchPoints: 5, standalone: true },
        window: { matchMedia: () => ({ matches: true }), localStorage: makeStorage() },
        Notification: { permission: 'granted' },
      },
      () => {
        const html = renderToStaticMarkup(<UnifiedSettingsView {...makeUnifiedProps('habits')} />);
        assert.match(html, /مفعّلة \(داخل التطبيق فقط — بانتظار خادم الإشعارات\)/);
        const testBtn = html.match(/<button[^>]*data-testid="settings-notification-test-btn"[^>]*>/);
        assert.ok(testBtn);
        assert.doesNotMatch(testBtn[0], /disabled=""/);
      }
    );

    // Case D: Permission granted + Web Push active
    withGlobals(
      {
        navigator: { userAgent: 'iPad', platform: 'MacIntel', maxTouchPoints: 5, standalone: true },
        window: {
          matchMedia: () => ({ matches: true }),
          localStorage: makeStorage({
            iqa_push_service_url_v1: 'https://push.eqaa.test',
            iqa_push_sync_meta_v1: JSON.stringify({
              deviceId: 'dev-1',
              pushUrl: 'https://push.eqaa.test',
              active: true,
              subscribedAt: '2026-12-28T00:00:00Z',
            }),
          }),
        },
        Notification: { permission: 'granted' },
      },
      () => {
        const html = renderToStaticMarkup(<UnifiedSettingsView {...makeUnifiedProps('habits')} />);
        assert.match(html, /مفعّلة \(إشعارات الخلفية Web Push\)/);
      }
    );

    // Case E: Permission denied
    withGlobals(
      {
        navigator: { userAgent: 'Mozilla/5.0 Windows', platform: 'Win32', maxTouchPoints: 0 },
        window: { matchMedia: () => ({ matches: false }), localStorage: makeStorage() },
        Notification: { permission: 'denied' },
      },
      () => {
        const html = renderToStaticMarkup(<UnifiedSettingsView {...makeUnifiedProps('habits')} />);
        assert.match(html, /مرفوضة من المتصفح/);
        assert.match(html, /data-testid="settings-notification-denied-hint"/);
      }
    );
  });
});
