import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CloudUpload, Eraser, Minimize2, X } from 'lucide-react';
import { AppView, TopBar } from './components/TopBar';
import { WeeklyHeroSummary } from './components/WeeklyHeroSummary';
import {
  HabitMatrixBoard,
  HabitMatrixFilter,
  HabitMatrixSort,
} from './components/HabitMatrixBoard';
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
import {
  addDays,
  computeElapsedWeekStats,
  getWeekStartKey,
} from './utils/habitEngine';
import { useKeyboardViewportSync } from './utils/keyboardViewport';

const AnkiView = lazy(() => import('./components/AnkiView').then(module => ({ default: module.AnkiView })));
const SMLE_HABIT_INIT_KEY = 'iqa_smle_habit_init_v1';

export default function App() {
  useKeyboardViewportSync();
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
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [filterTab, setFilterTab] = useState<HabitMatrixFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<HabitMatrixSort>('priority');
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
    setSettingsReturnTarget(null);
    if (view === 'anki') {
      setHasVisitedAnki(true);
      setAnkiSubTab('review');
    }
    setActiveView(view);
  }, []);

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

  const currentWeekStart = useMemo(() => getWeekStartKey(store.todayKey), [store.todayKey]);
  const selectedWeekStart = useMemo(
    () => addDays(currentWeekStart, weekOffset * 7),
    [currentWeekStart, weekOffset]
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

  const weekStats = useMemo(
    () =>
      computeElapsedWeekStats(
        visibleHabits,
        store.logs,
        selectedWeekStart,
        store.todayKey,
        store.excuses
      ),
    [visibleHabits, store.logs, selectedWeekStart, store.todayKey, store.excuses]
  );

  const currentWeekStats = useMemo(
    () =>
      weekOffset === 0
        ? weekStats
        : computeElapsedWeekStats(
            visibleHabits,
            store.logs,
            currentWeekStart,
            store.todayKey,
            store.excuses
          ),
    [
      weekOffset,
      weekStats,
      visibleHabits,
      store.logs,
      currentWeekStart,
      store.todayKey,
      store.excuses,
    ]
  );

  const todayRemainingCount = Math.max(
    0,
    currentWeekStats.todayScheduled - currentWeekStats.todayCompleted
  );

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
    <div className={`min-h-screen bg-[#F6F3EE] text-[#1C1917] flex flex-col${activeView === 'timeline' ? ' timeline-page' : ''}`}>
      {!focusMode && (
        <TopBar
          activeView={activeView}
          onSelectView={handleSelectView}
          onOpenNewHabit={handleOpenNew}
          ankiDueCount={anki.snapshot.dueCards.length}
          theme={theme}
          themePreference={themePreference}
          onSelectTheme={setThemePreference}
          onToggleTheme={toggleTheme}
          focusMode={focusMode}
          onToggleFocusMode={() => setFocusMode((v) => !v)}
        />
      )}

      {focusMode && (
        <button
          type="button"
          onClick={() => setFocusMode(false)}
          data-testid="focus-mode-exit"
          aria-label="إنهاء التركيز"
          className="focus-mode-exit-btn fixed top-3 left-3 sm:top-4 sm:left-4 z-40 inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Minimize2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>إنهاء التركيز</span>
        </button>
      )}

      <main className={`flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-8 pb-16 ${focusMode ? 'pt-14 sm:pt-14' : ''}`}>
        {!focusMode && showSlimDriveAlert && (
          <section
            role="status"
            dir="rtl"
            data-testid="anki-drive-reconnect"
            className="mt-3 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)] px-3.5 py-2 text-xs sm:text-sm text-[var(--anki-text)]"
          >
            <p className="min-w-0 font-medium">
              <span>نسخ أنكي إلى Drive متوقف</span>
              <span className="mx-1.5 opacity-60">·</span>
              <span className="tabular-nums">{anki.queue.pending} معلّقة</span>
              {!anki.online && <span className="ms-1.5 text-xs text-[var(--anki-text-muted)]">(غير متصل بالإنترنت)</span>}
              {anki.driveError && anki.online && <span className="ms-1.5 text-xs text-[var(--anki-again)]">{anki.driveError}</span>}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="anki-drive-reconnect-button"
                disabled={!anki.online || anki.dryRunMode || anki.driveLoading || anki.driveConnecting || anki.driveBusy}
                title={anki.dryRunMode ? 'معطّل أثناء وضع التجربة' : undefined}
                className="inline-flex min-h-8 items-center rounded-lg bg-[#292524] px-3 py-1 text-xs font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-default"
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
                  className="inline-flex min-h-8 items-center rounded-lg border border-[var(--anki-amber-border)] bg-[var(--anki-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--anki-text)] cursor-pointer hover:bg-[var(--anki-surface-inset)] disabled:opacity-50"
                  onClick={() => void anki.syncChanges()}
                >
                  مزامنة مع الحاسوب
                </button>
              )}
              <button
                type="button"
                data-testid="anki-drive-alert-settings"
                onClick={() => openUnifiedSettings('anki', activeView === 'anki' ? 'anki' : null, 'drive')}
                className="inline-flex min-h-8 items-center rounded-lg border border-[var(--anki-amber-border)] bg-[var(--anki-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--anki-text)] cursor-pointer hover:bg-[var(--anki-surface-inset)]"
              >
                الإعدادات
              </button>
              <button
                type="button"
                data-testid="anki-drive-alert-dismiss"
                aria-label="إخفاء تنبيه Drive"
                onClick={() => setDismissedDriveAlertAtCount(anki.queue.pending)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--anki-amber)] hover:bg-black/5 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </section>
        )}
        {/* Dismissible Cloud Sync Error Notice (visible across views) */}
        {!focusMode && store.syncError && !(activeView === 'settings' && settingsCategory === 'habits') && (
          <div
            role="alert"
            className="mt-5 rounded-2xl bg-[#FDF0EE] border border-[#E0432C]/25 px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-[#A82A18]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{store.syncError}</span>
            </div>
            <button
              type="button"
              onClick={store.clearSyncError}
              aria-label="إغلاق تنبيه الخطأ"
              className="w-7 h-7 rounded-lg text-[#A82A18]/80 hover:text-[#A82A18] hover:bg-[#E0432C]/10 inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Helpful Non-Blocking Merge Bar if User Signed in to Google with Unsynced Local Habits */}
        {!focusMode && store.user && store.cloudLoaded && store.unsyncedLocalCount > 0 && !(activeView === 'settings' && settingsCategory === 'habits') && (
          <div className="mt-5 rounded-2xl bg-white border border-[#A68460]/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <p className="text-xs sm:text-sm text-[#57534E]">
              لديك{' '}
              <strong className="text-[#1C1917]">
                {formatLocalHabitsCount(store.unsyncedLocalCount)}
              </strong>{' '}
              على هذا الجهاز لم تُدمج بعد مع حسابك السحابي.
            </p>
            <button
              type="button"
              disabled={store.isMigrating}
              onClick={() => void store.mergeLocalIntoCloud()}
              className="h-9 px-4 rounded-full bg-[#1C1917] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#292524] transition-colors self-start sm:self-auto shrink-0 cursor-pointer disabled:opacity-50"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>{store.isMigrating ? 'جاري الدمج...' : 'دمج العادات المحلية الآن'}</span>
            </button>
          </div>
        )}

        {activeView === 'habits' && (
          <>
            <WeeklyHeroSummary
              stats={weekStats}
              todayKey={store.todayKey}
              isCurrentWeek={weekOffset === 0}
              todayScheduledCount={currentWeekStats.todayScheduled}
              todayRemainingCount={todayRemainingCount}
              onPrevWeek={() => setWeekOffset((w) => w - 1)}
              onNextWeek={() => setWeekOffset((w) => w + 1)}
              onJumpToday={() => setWeekOffset(0)}
              onInspectDay={(dk) => setInspectedDateKey(dk)}
            />

            <HabitMatrixBoard
              habits={visibleHabits}
              archivedCount={archivedHabits.length}
              weekStats={weekStats}
              currentWeekStats={currentWeekStats}
              logs={store.logs}
              excuses={store.excuses}
              logNotes={store.logNotes}
              dayNotes={store.dayNotes}
              todayKey={store.todayKey}
              linkedSmleHabitId={linkedSmleHabitId}
              smleProgress={{ done: smle.retrievedToday, goal: smle.settings.dailyLectureGoal }}
              filterTab={filterTab}
              searchQuery={searchQuery}
              sortMode={sortMode}
              onFilterChange={setFilterTab}
              onSearchChange={setSearchQuery}
              onSortChange={setSortMode}
              onToggleDay={handleToggleDay}
              onInspectDay={(dk) => setInspectedDateKey(dk)}
              onEditHabit={handleOpenEdit}
              onOpenNewHabit={handleOpenNew}
              onOpenSmle={() => setActiveView('smle')}
              onOpenArchive={() => setActiveView('timeline')}
            />

            {/* Quiet Start-Fresh Strip shown only while user is still viewing untouched demo seeds */}
            {store.isDemoSeedOnly && !dismissedFreshTip && (
              <div className="mt-5 rounded-2xl border border-[#1C1917]/[0.07] bg-white/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#78716C]">
                  هذه أمثلة تجريبية لاستعراض إيقاع — جاهز لإضافة عاداتك الخاصة؟
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={store.startFresh}
                    className="h-8 px-3.5 rounded-full border border-[#1C1917]/15 bg-white text-xs font-medium text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Eraser className="w-3.5 h-3.5 text-[#A68460]" />
                    <span>بدء صفحة بيضاء</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedFreshTip(true)}
                    aria-label="إخفاء التنبيه"
                    className="w-7 h-7 rounded-full text-[#A8A29E] hover:text-[#1C1917] inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {activeView === 'smle' && (
          <SmleView
            lectures={smle.lectures}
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
            onOpenSettings={() => openUnifiedSettings('smle', 'smle')}
          />
        )}

        {hasVisitedAnki && (
          <div className={activeView === 'anki' ? '' : 'hidden'} aria-hidden={activeView !== 'anki'}>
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
            onEdit={handleOpenEdit}
            onArchive={(id) => void handleArchiveHabit(id)}
            onRestoreArchived={(id) => void store.setHabitArchived(id, false)}
            onDeleteArchived={(id) => void store.removeHabit(id)}
            onInspectDay={(dk) => setInspectedDateKey(dk)}
            onOpenNewHabit={handleOpenNew}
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
        dayNotes={store.dayNotes}
        onClose={() => setInspectedDateKey(null)}
        onToggleDay={handleToggleDay}
        onToggleExcused={handleToggleExcused}
        onSaveHabitLogNote={store.saveHabitLogNote}
        onSaveDayNote={store.saveDayNote}
        onEditHabit={(habit) => {
          setInspectedDateKey(null);
          handleOpenEdit(habit);
        }}
      />

      <OfflineIndicator />
    </div>
  );
}
