import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CloudUpload, Eraser, Minimize2, Plus } from 'lucide-react';
import { AppView, TopBar } from './components/TopBar';
import { StatusBanner } from './components/ui/StatusBanner';
import { createDayJournalDrafts, type DayJournalSource } from './components/DayJournalEditor';
import { HabitFocusList } from './components/habits/HabitFocusList';
import { HabitsWorkspace } from './components/habits/HabitsWorkspace';
import { HabitDrawer } from './components/HabitDrawer';
import { DayDetailDrawer } from './components/DayDetailDrawer';
import { TimelineView } from './components/TimelineView';
import {
  UnifiedSettingsView,
  type SettingsCategory,
  type SettingsReturnTarget,
} from './components/UnifiedSettingsView';
import type { AnkiSettingsSection } from './components/AnkiSettingsView';
import { SmleView } from './components/SmleView';
import { createSmleNoteDrafts } from './components/smle/smleNoteDrafts';
import type { AnkiSubTab } from './components/AnkiView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { useHabitStore } from './hooks/useHabitStore';
import { useHabitReminders } from './hooks/useHabitReminders';
import { SubmitReviewPayload, useSmleStore } from './hooks/useSmleStore';
import { useAnkiStore } from './hooks/useAnkiStore';
import { useThemeMode } from './hooks/useThemeMode';
import { computeLectureAnkiMap } from './lib/ankiCloze';
import { Habit, HabitFormInput } from './types/habit';
import { SMLE_LINKED_HABIT_ID } from './types/smle';
import { formatLocalHabitsCount } from './utils/arabicGrammar';
import { buildSmlePreviewQueue } from './utils/habitPresentation';
import { useVisualViewport } from './hooks/useVisualViewport';

const AnkiView = lazy(() => import('./components/AnkiView').then(module => ({ default: module.AnkiView })));
const SMLE_HABIT_INIT_KEY = 'iqa_smle_habit_init_v1';

declare global {
  interface Window {
    eqaaNative?: {
      setFocusMode?: (enabled: boolean) => void;
    };
  }
}

function detectIPadOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export default function App() {
  useVisualViewport();
  const store = useHabitStore();
  const smle = useSmleStore(store.user, store.authReady, store.todayKey);
  const anki = useAnkiStore();
  const { theme, preference: themePreference, setPreference: setThemePreference, toggleTheme } = useThemeMode();
  const [activeView, setActiveView] = useState<AppView>('habits');
  const [ankiSubTab, setAnkiSubTab] = useState<AnkiSubTab>('review');
  const [hasVisitedAnki, setHasVisitedAnki] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>('general');
  const [settingsReturnTarget, setSettingsReturnTarget] = useState<SettingsReturnTarget>(null);
  const [ankiSettingsInitialSection, setAnkiSettingsInitialSection] = useState<AnkiSettingsSection>('all');
  const [focusMode, setFocusMode] = useState(false);
  const [isIPadOS] = useState(detectIPadOS);
  const [journalDrafts] = useState(createDayJournalDrafts);
  const [smleNoteDrafts] = useState(createSmleNoteDrafts);
  const [smleAddRequested, setSmleAddRequested] = useState(false);
  const [initialSmleLectureId, setInitialSmleLectureId] = useState<string | null>(null);
  const [timelineArchiveOpen, setTimelineArchiveOpen] = useState(false);
  const [dismissedFreshTip, setDismissedFreshTip] = useState(false);
  const [dismissedDriveAlertAtCount, setDismissedDriveAlertAtCount] = useState<number | null>(null);
  const [smleNotice, setSmleNotice] = useState<string | null>(null);

  useEffect(() => {
    if (anki.driveConnected && !anki.driveError) {
      setDismissedDriveAlertAtCount(null);
    } else if (dismissedDriveAlertAtCount !== null && anki.queue.pending > dismissedDriveAlertAtCount) {
      setDismissedDriveAlertAtCount(null);
    }
  }, [anki.driveConnected, anki.driveError, anki.queue.pending, dismissedDriveAlertAtCount]);

  const showSlimDriveAlert =
    !anki.previewMode &&
    anki.queue.pending > 0 &&
    (!anki.driveConnected || Boolean(anki.driveError)) &&
    (dismissedDriveAlertAtCount === null || anki.queue.pending > dismissedDriveAlertAtCount);

  const canQuickSyncBridge = Boolean(
    anki.listing?.syncWriteEnabled &&
    anki.profileId &&
    anki.collectionId &&
    anki.listing.profileId === anki.profileId &&
    anki.listing.collectionId === anki.collectionId &&
    anki.snapshot.status !== 'syncing',
  );

  const lectureAnkiMap = useMemo(
    () => computeLectureAnkiMap(smle.lectures, anki.snapshot.dueCards),
    [smle.lectures, anki.snapshot.dueCards]
  );

  const handleSelectView = useCallback((view: AppView) => {
    if (view === 'settings') {
      if (activeView !== 'settings') {
        setSettingsReturnTarget(activeView === 'anki' || activeView === 'smle' ? activeView : null);
        setActiveView('settings');
      }
      return;
    }
    setSettingsReturnTarget(null);
    if (view === 'anki') {
      setHasVisitedAnki(true);
      setAnkiSubTab('review');
    }
    setActiveView(view);
  }, [activeView]);

  const openAnkiView = useCallback((tab: AnkiSubTab) => {
    setHasVisitedAnki(true);
    setSettingsReturnTarget(null);
    setAnkiSubTab(tab);
    setActiveView('anki');
  }, []);

  const openUnifiedSettings = useCallback(
    (
      category: SettingsCategory,
      returnTarget: SettingsReturnTarget = null,
      ankiSection: AnkiSettingsSection = 'all'
    ) => {
      setSettingsCategory(category);
      setSettingsReturnTarget(returnTarget);
      if (category === 'anki') {
        setAnkiSettingsInitialSection(ankiSection);
      }
      setActiveView('settings');
    },
    []
  );

  const handleReturnFromSettings = useCallback(() => {
    if (settingsReturnTarget === 'anki') {
      setHasVisitedAnki(true);
      setActiveView('anki');
    } else if (settingsReturnTarget === 'smle') {
      setActiveView('smle');
    } else {
      setActiveView('habits');
    }
    setSettingsReturnTarget(null);
  }, [settingsReturnTarget]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [inspectedDateKey, setInspectedDateKey] = useState<string | null>(null);
  const ensuredLocalSmleHabitRef = useRef(false);

  const linkedSmleHabitId = smle.settings.linkedHabitId || SMLE_LINKED_HABIT_ID;
  const hasLinkedSmleHabit = useMemo(
    () => store.habits.some((h) => h.id === linkedSmleHabitId && !h.archived),
    [store.habits, linkedSmleHabitId]
  );

  const buildLinkedSmleHabitInput = useCallback(
    (goal: number): HabitFormInput => ({
      title: 'SMLE Spaced Retrieval',
      note: `استرجاع نشط يومي لمحاضرات SMLE (الهدف: ${goal} يومياً)`,
      habitType: 'build',
      icon: 'brain',
      color: '#0F8A5F',
      cadenceType: 'daily',
      everyOtherOffset: 0,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      intervalDays: 2,
      durationType: 'infinite',
      startDate: store.todayKey,
      endDate: '',
      reminderTime: '',
    }),
    [store.todayKey]
  );

  const handleEnsureLinkedSmleHabit = useCallback(async () => {
    await store.ensureLinkedHabit(
      linkedSmleHabitId,
      buildLinkedSmleHabitInput(smle.settings.dailyLectureGoal)
    );
  }, [store, linkedSmleHabitId, buildLinkedSmleHabitInput, smle.settings.dailyLectureGoal]);

  // Seed the built-in daily SMLE habit once in local mode so it appears seamlessly in the Habit Tracker
  useEffect(() => {
    if (store.user || ensuredLocalSmleHabitRef.current) return;
    ensuredLocalSmleHabitRef.current = true;
    try {
      if (localStorage.getItem(SMLE_HABIT_INIT_KEY) === '1') return;
      localStorage.setItem(SMLE_HABIT_INIT_KEY, '1');
    } catch {
      // ignore storage errors
    }
    if (!store.habits.some((h) => h.id === linkedSmleHabitId)) {
      void store.ensureLinkedHabit(
        linkedSmleHabitId,
        buildLinkedSmleHabitInput(smle.settings.dailyLectureGoal)
      );
    }
  }, [
    store,
    linkedSmleHabitId,
    buildLinkedSmleHabitInput,
    smle.settings.dailyLectureGoal,
  ]);

  const handleSubmitSmleReview = useCallback(
    async (payload: SubmitReviewPayload) => {
      const result = await smle.submitReview(payload);
      if (result && result.reachedGoal) {
        await store.ensureLinkedHabit(
          linkedSmleHabitId,
          buildLinkedSmleHabitInput(smle.settings.dailyLectureGoal)
        );
        await store.setCompletionForDate(linkedSmleHabitId, store.todayKey, true);
        setSmleNotice(
          `أحسنت! اكتمل هدف اليوم (${result.retrievedTodayAfter}/${smle.settings.dailyLectureGoal}) وسُجّلت عادة SMLE Spaced Retrieval تلقائياً في متتبع العادات.`
        );
      }
    },
    [smle, store, linkedSmleHabitId, buildLinkedSmleHabitInput]
  );

  const visibleHabits = useMemo(
    () => store.habits.filter((h) => !h.archived),
    [store.habits]
  );

  const archivedHabits = useMemo(
    () => store.habits.filter((h) => h.archived),
    [store.habits]
  );

  // Schedule gentle browser notifications for habits with an optional daily reminderTime
  useHabitReminders(visibleHabits, store.logs, store.excuses, store.todayKey);

  const journal: DayJournalSource = {
    scope: !store.authReady ? null : store.user ? 'cloud:' + store.user.uid : 'local',
    notes: store.dayNotes,
    ready: store.dayNotesReady,
    drafts: journalDrafts,
    save: store.saveDayNote,
  };
  const smlePreview = useMemo(() => buildSmlePreviewQueue(
    smle.lectures, store.todayKey, smle.retrievedToday, smle.settings.dailyLectureGoal,
  ), [smle.lectures, store.todayKey, smle.retrievedToday, smle.settings.dailyLectureGoal]);

  const launchSmleLecture = (lectureId: string) => {
    setInitialSmleLectureId(lectureId);
    setActiveView('smle');
  };

  useEffect(() => {
    if (initialSmleLectureId && activeView === 'smle') setInitialSmleLectureId(null);
  }, [activeView, initialSmleLectureId]);

  const handleOpenNew = () => {
    setEditingHabit(null);
    setDrawerOpen(true);
  };

  const handleOpenEdit = (habit: Habit) => {
    setEditingHabit(habit);
    setDrawerOpen(true);
  };

  const handleSaveHabit = async (input: HabitFormInput, editingId?: string) => {
    if (editingId) {
      await store.updateHabit(editingId, input);
    } else {
      await store.addHabit(input);
    }
  };

  const handleArchiveHabit = async (habitId: string) => {
    await store.setHabitArchived(habitId, true);
  };

  const handleDeleteHabit = async (habitId: string) => {
    await store.removeHabit(habitId);
  };

  const handleToggleDay = (habitId: string, dateKey: string) => {
    void store.toggleCompletion(habitId, dateKey);
  };

  const handleToggleExcused = (habitId: string, dateKey: string) => {
    void store.toggleExcused(habitId, dateKey);
  };

  const handleUpdateHabitReminder = useCallback(
    async (habitId: string, reminderTime: string) => {
      const target = store.habits.find((h) => h.id === habitId);
      if (!target) return;
      await store.updateHabit(habitId, {
        title: target.title,
        note: target.note,
        habitType: target.habitType,
        icon: target.icon,
        color: target.color,
        cadenceType: target.cadenceType,
        everyOtherOffset: target.everyOtherOffset,
        weekdays: target.weekdays,
        intervalDays: target.intervalDays,
        durationType: target.durationType,
        startDate: target.startDate,
        endDate: target.endDate,
        reminderTime,
      });
    },
    [store]
  );

  useEffect(() => {
    if (focusMode) {
      document.documentElement.style.setProperty('--eq-topbar-height', '0px');
    }
    window.eqaaNative?.setFocusMode?.(focusMode);
  }, [focusMode]);

  useEffect(() => {
    if (!focusMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const blockers = document.querySelectorAll(
        'dialog[open], [role="dialog"], [data-testid="anki-amboss-popover"], [data-testid="anki-card-editor"], [data-testid="anki-io-editor"]'
      );
      const hasVisibleBlocker = Array.from(blockers).some((el) => {
        if (el.closest('.hidden, [aria-hidden="true"]')) return false;
        if (el instanceof HTMLElement && el.getClientRects().length === 0) return false;
        return true;
      });
      if (hasVisibleBlocker) {
        return;
      }
      setFocusMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode]);

  return (
    <div
      className={`eq-app min-h-[100dvh] flex flex-col ${activeView === 'anki' ? 'eq-anki-app' : ''} ${activeView === 'smle' ? 'eq-smle-shell' : ''}`}
      data-ipados={isIPadOS ? 'true' : undefined}
    >
      {!focusMode && (
        <TopBar
          activeView={activeView}
          onSelectView={handleSelectView}
          onOpenNewHabit={handleOpenNew}
          ankiDueCount={anki.snapshot.dueCards.length}
          focusMode={focusMode}
          onToggleFocusMode={() => setFocusMode((v) => !v)}
          primaryAction={activeView === 'smle' ? (
            <button type="button" className="eq-cta eq-smle-topbar-add" aria-label="إضافة محاضرة"
              title="إضافة محاضرة" data-testid="smle-add-lecture-btn" onClick={() => setSmleAddRequested(true)}>
              <Plus size={16} aria-hidden="true" /><span className="eq-cta-label">إضافة محاضرة</span>
            </button>
          ) : undefined}
        />
      )}

      {focusMode && activeView !== 'habits' && (
        <button
          type="button"
          onClick={() => setFocusMode(false)}
          data-testid="focus-mode-exit"
          aria-label="إنهاء التركيز"
          className="eq-focus-exit focus-mode-exit-btn fixed z-40 inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Minimize2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>إنهاء التركيز</span>
        </button>
      )}

      <main className={`eq-main flex-1 max-w-[1220px] w-full mx-auto ${activeView === 'anki' ? 'eq-anki-main' : ''} ${activeView === 'smle' ? 'eq-smle-app-main' : ''} ${activeView === 'timeline' ? 'eq-tl-app-main' : ''}`}>
        {!focusMode && showSlimDriveAlert && (
          <StatusBanner
            tone="warning"
            className="mt-3 mb-2"
            testId="anki-drive-reconnect"
            dismiss={{
              label: 'إخفاء تنبيه Drive',
              onClick: () => setDismissedDriveAlertAtCount(anki.queue.pending),
              testId: 'anki-drive-alert-dismiss',
            }}
            actions={<>
              <button
                type="button"
                data-testid="anki-drive-reconnect-button"
                disabled={!anki.online || anki.dryRunMode || anki.driveLoading || anki.driveConnecting || anki.driveBusy}
                title={anki.dryRunMode ? 'معطّل أثناء وضع التجربة' : undefined}
                className="eq-banner-action"
                onClick={() => void (anki.driveConnected ? anki.backup() : anki.connectDrive())}
              >
                {anki.driveConnected ? 'إعادة المحاولة' :
                  anki.driveLoading ? 'جارٍ تجهيز Drive…' :
                  anki.driveConnecting ? 'جارٍ الاتصال…' :
                  anki.driveError && !anki.driveReady ? 'إعادة تحميل Drive' : 'إعادة ربط Drive'}
              </button>
              {canQuickSyncBridge && (
                <button
                  type="button"
                  data-testid="anki-drive-quick-sync-button"
                  disabled={anki.dryRunMode}
                  className="eq-banner-action"
                  onClick={() => void anki.syncChanges()}
                >
                  مزامنة مع الحاسوب
                </button>
              )}
              <button
                type="button"
                data-testid="anki-drive-alert-settings"
                onClick={() => openUnifiedSettings('anki', activeView === 'anki' ? 'anki' : null, 'drive')}
                className="eq-banner-action"
              >
                الإعدادات
              </button>
            </>}
          >
            <p className="min-w-0 font-medium">
              <span>نسخ أنكي إلى Drive متوقف</span>
              <span className="mx-1.5 opacity-60">·</span>
              <span className="eq-tabular">{anki.queue.pending} معلّقة</span>
              {!anki.online && <span className="ms-1.5 text-xs text-[var(--eq-ink-secondary)]">(غير متصل بالإنترنت)</span>}
              {anki.driveError && anki.online && <span className="ms-1.5 text-xs text-[var(--eq-ink)]">{anki.driveError}</span>}
            </p>
          </StatusBanner>
        )}
        {/* Dismissible Cloud Sync Error Notice (visible across views) */}
        {!focusMode && store.syncError && !(activeView === 'settings' && settingsCategory === 'habits') && (
          <StatusBanner tone="error" className="mt-5"
            dismiss={{ label: 'إغلاق تنبيه الخطأ', onClick: store.clearSyncError }}>
            <div className="flex items-center gap-2">
              <AlertCircle className="eq-banner-icon w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{store.syncError}</span>
            </div>
          </StatusBanner>
        )}

        {/* Helpful Non-Blocking Merge Bar if User Signed in to Google with Unsynced Local Habits */}
        {!focusMode && store.user && store.cloudLoaded && store.unsyncedLocalCount > 0 && !(activeView === 'settings' && settingsCategory === 'habits') && (
          <StatusBanner className="mt-5" actions={
            <button
              type="button"
              disabled={store.isMigrating}
              onClick={() => void store.mergeLocalIntoCloud()}
              className="eq-banner-action"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>{store.isMigrating ? 'جاري الدمج...' : 'دمج العادات المحلية الآن'}</span>
            </button>
          }>
            <p>
              لديك{' '}
              <strong>
                {formatLocalHabitsCount(store.unsyncedLocalCount)}
              </strong>{' '}
              على هذا الجهاز لم تُدمج بعد مع حسابك السحابي.
            </p>
          </StatusBanner>
        )}

        <HabitsWorkspace
          active={activeView === 'habits' && !focusMode}
          habits={visibleHabits}
          archiveCount={archivedHabits.length}
          logs={store.logs}
          excuses={store.excuses}
          today={store.todayKey}
          journal={journal}
          journalActive={inspectedDateKey === null}
          linkedSmleId={linkedSmleHabitId}
          smle={smlePreview}
          onToggle={handleToggleDay}
          onInspect={setInspectedDateKey}
          onEdit={handleOpenEdit}
          onAdd={handleOpenNew}
          onArchive={() => { setTimelineArchiveOpen(true); setActiveView('timeline'); }}
          onLaunchSmle={launchSmleLecture}
        />
        {activeView === 'habits' && focusMode && (
          <HabitFocusList habits={visibleHabits} logs={store.logs} excuses={store.excuses} today={store.todayKey}
            onToggle={handleToggleDay} onClose={() => setFocusMode(false)} />
        )}

        {activeView === 'habits' && !focusMode && (
          <>
            {/* Quiet Start-Fresh Strip shown only while user is still viewing untouched demo seeds */}
            {store.isDemoSeedOnly && !dismissedFreshTip && (
              <StatusBanner className="mt-5"
                dismiss={{ label: 'إخفاء التنبيه', onClick: () => setDismissedFreshTip(true) }}
                actions={
                  <button type="button" onClick={store.startFresh} className="eq-banner-action">
                    <Eraser className="eq-banner-icon w-3.5 h-3.5" aria-hidden="true" />
                    <span>بدء صفحة بيضاء</span>
                  </button>
                }>
                هذه أمثلة تجريبية لاستعراض إيقاع — جاهز لإضافة عاداتك الخاصة؟
              </StatusBanner>
            )}
          </>
        )}

        {activeView === 'smle' && (
          <SmleView
            key={store.user?.uid ?? 'local'}
            lectures={smle.lectures}
            initialRetrievalLectureId={initialSmleLectureId}
            addRequested={smleAddRequested}
            onAddRequestHandled={() => setSmleAddRequested(false)}
            showAddAction={focusMode}
            notes={{
              uid: store.user?.uid ?? null,
              authReady: store.authReady,
              cloudReady: smle.cloudNotesReady,
              drafts: smleNoteDrafts,
              save: smle.updateLectureNotes,
            }}
            settings={smle.settings}
            todayKey={store.todayKey}
            retrievedToday={smle.retrievedToday}
            hasLinkedHabit={hasLinkedSmleHabit}
            smleNotice={smleNotice}
            lectureAnkiMap={lectureAnkiMap}
            onOpenAnkiReview={() => openAnkiView('review')}
            onDismissNotice={() => setSmleNotice(null)}
            onAddLecture={smle.addLecture}
            onBulkAddLectures={smle.bulkAddLectures}
            onUpdateLecture={smle.updateLecture}
            onDeleteLecture={smle.deleteLecture}
            onResetLectureSchedule={smle.resetLectureSchedule}
            onSubmitReview={handleSubmitSmleReview}
            onUpdateSettings={async (partial) => {
              await smle.updateSettings(partial);
            }}
            onEnsureLinkedHabit={handleEnsureLinkedSmleHabit}
            onExportBackup={smle.exportSmleBackupJson}
            onImportBackup={smle.importSmleBackupJson}
          />
        )}

        {hasVisitedAnki && (
          <div className={activeView === 'anki' ? 'eq-anki-host' : 'hidden'} aria-hidden={activeView !== 'anki'}>
            <Suspense fallback={<p role="status">جارٍ فتح مراجعة أنكي…</p>}>
              <AnkiView
                initialSubTab={ankiSubTab}
                store={anki}
                lectures={smle.lectures}
                theme={theme}
                onToggleTheme={toggleTheme}
                onJumpToSmle={() => handleSelectView('smle')}
                onOpenUnifiedSettings={(section = 'all') => openUnifiedSettings('anki', 'anki', section)}
                isActive={activeView === 'anki'}
                focusMode={focusMode}
              />
            </Suspense>
          </div>
        )}

        {activeView === 'timeline' && (
          <TimelineView
            habits={visibleHabits}
            archivedHabits={archivedHabits}
            logs={store.logs}
            excuses={store.excuses}
            todayKey={store.todayKey}
            journal={journal}
            archiveOpen={timelineArchiveOpen}
            onArchiveOpenChange={setTimelineArchiveOpen}
            onEdit={handleOpenEdit}
            onArchive={(id) => void handleArchiveHabit(id)}
            onRestoreArchived={(id) => void store.setHabitArchived(id, false)}
            onDeleteArchived={(id) => void store.removeHabit(id)}
            onInspectDay={(dk) => setInspectedDateKey(dk)}
          />
        )}

        {activeView === 'settings' && (
          <UnifiedSettingsView
            activeCategory={settingsCategory}
            onCategoryChange={(cat) => {
              setSettingsCategory(cat);
              if (cat === 'anki') setAnkiSettingsInitialSection('all');
            }}
            returnTarget={settingsReturnTarget}
            onReturn={handleReturnFromSettings}
            themePreference={themePreference}
            onSelectTheme={setThemePreference}
            focusMode={focusMode}
            onToggleFocusMode={() => setFocusMode((v) => !v)}
            demoData={{
              habitCount: store.demoHabitCount,
              lectureCount: smle.demoLectureCount,
              onRemoveAll: async () => {
                const habits = await store.removeDemoHabits();
                const lectures = await smle.removeDemoLectures();
                return { habits, lectures };
              },
            }}
            todayKey={store.todayKey}
            habits={visibleHabits}
            onUpdateHabitReminder={handleUpdateHabitReminder}
            sync={{
              user: store.user,
              authReady: store.authReady,
              cloudLoaded: store.cloudLoaded,
              cloudHabitCount: store.habits.length,
              localHabitCount: store.localHabitCount,
              unsyncedLocalCount: store.unsyncedLocalCount,
              isDemoSeedOnly: store.isDemoSeedOnly,
              syncError: store.syncError,
              syncNotice: store.syncNotice,
              isAuthBusy: store.isAuthBusy,
              isMigrating: store.isMigrating,
              onGoogleSignIn: () => void store.handleGoogleSignIn(),
              onSignOut: () => void store.handleSignOut(),
              onMergeLocal: () => void store.mergeLocalIntoCloud(),
              onResetDemo: store.resetDemoData,
              onStartFresh: store.startFresh,
              onExportBackup: store.exportBackupJson,
              onImportBackup: store.importBackupJson,
            }}
            smle={{
              settings: smle.settings,
              hasLinkedHabit: hasLinkedSmleHabit,
              onSaveSettings: async (partial) => {
                await smle.updateSettings(partial);
              },
              onEnsureLinkedHabit: handleEnsureLinkedSmleHabit,
              onExportBackup: smle.exportSmleBackupJson,
              onImportBackup: smle.importSmleBackupJson,
            }}
            ankiStore={anki}
            ankiInitialSection={ankiSettingsInitialSection}
            onJumpToSmle={() => handleSelectView('smle')}
          />
        )}
      </main>

      <HabitDrawer
        open={drawerOpen}
        editingHabit={editingHabit}
        todayKey={store.todayKey}
        onClose={() => setDrawerOpen(false)}
        onSave={handleSaveHabit}
        onArchive={handleArchiveHabit}
        onDelete={handleDeleteHabit}
      />

      <DayDetailDrawer
        dateKey={inspectedDateKey}
        todayKey={store.todayKey}
        habits={visibleHabits}
        logs={store.logs}
        excuses={store.excuses}
        logNotes={store.logNotes}
        journal={journal}
        onClose={() => setInspectedDateKey(null)}
        onToggleDay={handleToggleDay}
        onToggleExcused={handleToggleExcused}
        onSaveHabitLogNote={store.saveHabitLogNote}
        onEditHabit={(habit) => {
          setInspectedDateKey(null);
          handleOpenEdit(habit);
        }}
      />

      {focusMode && (anki.queue.pending > 0 || Boolean(store.syncError)) && <OfflineIndicator />}
    </div>
  );
}
