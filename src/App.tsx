import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowUpDown, CloudUpload, Eraser, Plus, Search, X } from 'lucide-react';
import { AppView, TopBar } from './components/TopBar';
import { WeeklyHeroSummary } from './components/WeeklyHeroSummary';
import { HabitCard } from './components/HabitCard';
import { HabitDrawer } from './components/HabitDrawer';
import { DayDetailDrawer } from './components/DayDetailDrawer';
import { TimelineView } from './components/TimelineView';
import { SyncView } from './components/SyncView';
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
  getHabitLifecycleState,
  getWeekStartKey,
  isHabitDueOnDate,
} from './utils/habitEngine';

const AnkiView = lazy(() => import('./components/AnkiView').then(module => ({ default: module.AnkiView })));
const SMLE_HABIT_INIT_KEY = 'iqa_smle_habit_init_v1';

type HabitFilterTab = 'all' | 'today' | 'build' | 'quit' | 'timed' | 'upcoming';
type SortMode = 'order' | 'percentage' | 'cadence';

export default function App() {
  const store = useHabitStore();
  const smle = useSmleStore(store.user, store.authReady, store.todayKey);
  const anki = useAnkiStore();
  const { theme, toggleTheme } = useThemeMode();
  const [activeView, setActiveView] = useState<AppView>('habits');
  const [ankiSubTab, setAnkiSubTab] = useState<AnkiSubTab>('review');
  const [focusMode, setFocusMode] = useState(false);
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [filterTab, setFilterTab] = useState<HabitFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('order');
  const [dismissedFreshTip, setDismissedFreshTip] = useState(false);
  const [smleNotice, setSmleNotice] = useState<string | null>(null);

  const lectureAnkiMap = useMemo(
    () => computeLectureAnkiMap(smle.lectures, anki.snapshot.dueCards),
    [smle.lectures, anki.snapshot.dueCards]
  );

  const openAnkiView = useCallback((tab: AnkiSubTab) => {
    setAnkiSubTab(tab);
    setActiveView('anki');
  }, []);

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

  // Filter tab counts (including "مجدولة اليوم" quick focus filter)
  const counts = useMemo(() => {
    let today = 0;
    let build = 0;
    let quit = 0;
    let timed = 0;
    let upcoming = 0;
    for (const h of visibleHabits) {
      const st = getHabitLifecycleState(h, store.todayKey);
      if (isHabitDueOnDate(h, store.todayKey)) today += 1;
      if (h.habitType === 'quit') quit += 1;
      else build += 1;
      if (st === 'upcoming') upcoming += 1;
      if (h.endDate) timed += 1;
    }
    return { all: visibleHabits.length, today, build, quit, timed, upcoming };
  }, [visibleHabits, store.todayKey]);

  const filteredHabits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = visibleHabits.filter((h) => {
      if (q && !h.title.toLowerCase().includes(q) && !h.note.toLowerCase().includes(q)) {
        return false;
      }
      const st = getHabitLifecycleState(h, store.todayKey);
      if (filterTab === 'today') return isHabitDueOnDate(h, store.todayKey);
      if (filterTab === 'build') return h.habitType !== 'quit';
      if (filterTab === 'quit') return h.habitType === 'quit';
      if (filterTab === 'timed') return Boolean(h.endDate);
      if (filterTab === 'upcoming') return st === 'upcoming';
      return true;
    });

    const sorted = [...list];
    if (sortMode === 'percentage') {
      sorted.sort((a, b) => {
        const pa = weekStats.perHabit[a.id]?.elapsedPercentage ?? -1;
        const pb = weekStats.perHabit[b.id]?.elapsedPercentage ?? -1;
        return pb - pa;
      });
    } else if (sortMode === 'cadence') {
      sorted.sort((a, b) => {
        const fa = weekStats.perHabit[a.id]?.fullWeekScheduled ?? 0;
        const fb = weekStats.perHabit[b.id]?.fullWeekScheduled ?? 0;
        return fb - fa;
      });
    } else {
      sorted.sort((a, b) => a.order - b.order);
    }
    return sorted;
  }, [visibleHabits, searchQuery, filterTab, sortMode, store.todayKey, weekStats.perHabit]);

  const canReorder =
    sortMode === 'order' &&
    filterTab === 'all' &&
    !searchQuery.trim() &&
    filteredHabits.length > 1;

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

  const handleMoveOrder = (habitId: string, direction: 'up' | 'down') => {
    void store.moveHabitOrder(habitId, direction);
  };

  const filterTabs: { id: HabitFilterTab; label: string; count: number }[] = [
    { id: 'all', label: 'الكل', count: counts.all },
    { id: 'today', label: 'مجدولة اليوم', count: counts.today },
    { id: 'build', label: 'بناء عادة', count: counts.build },
    { id: 'quit', label: 'قطع عادة', count: counts.quit },
    { id: 'timed', label: 'بمدة محددة', count: counts.timed },
    { id: 'upcoming', label: 'قادمة', count: counts.upcoming },
  ];

  return (
    <div className="min-h-screen bg-[#F6F3EE] text-[#1C1917] flex flex-col">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenNewHabit={handleOpenNew}
        ankiDueCount={anki.snapshot.dueCards.length}
        theme={theme}
        onToggleTheme={toggleTheme}
        focusMode={focusMode}
        onToggleFocusMode={() => setFocusMode((v) => !v)}
      />

      <main className="flex-1 max-w-[1160px] w-full mx-auto px-5 sm:px-8 pb-16">
        {!anki.previewMode && anki.queue.pending > 0 && (!anki.driveConnected || anki.driveError) && (
          <section role="status" dir="rtl" data-testid="anki-drive-reconnect"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#a36647] bg-[#fff4e4] p-4 text-[#292524]">
            <div>
              <p className="font-semibold">نسخ أنكي إلى Drive متوقف</p>
              <p className="text-sm">عمليات محفوظة على هذا الجهاز بانتظار النسخ ({anki.queue.pending})</p>
              {!anki.online && <p className="text-sm">اتصل بالإنترنت لإعادة ربط Drive.</p>}
              {anki.driveError && anki.online && <p className="text-sm">{anki.driveError}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" data-testid="anki-drive-reconnect-button"
                disabled={!anki.online || anki.driveLoading || anki.driveConnecting || anki.driveBusy ||
                  !anki.driveReady && !anki.driveError}
                className="min-h-10 rounded-xl bg-[#292524] px-4 py-2 font-semibold text-white disabled:opacity-60"
                onClick={() => void (anki.driveConnected ? anki.backup() : anki.connectDrive())}>
                {anki.driveConnected ? 'إعادة محاولة النسخ' :
                  anki.driveConnecting || anki.driveLoading || anki.online && !anki.driveReady && !anki.driveError
                    ? 'جارٍ تجهيز اتصال Drive…' :
                    anki.driveError && !anki.driveReady ? 'إعادة تحميل اتصال Drive' : 'إعادة ربط Drive'}
              </button>
              <button type="button" className="min-h-10 rounded-xl border border-[#a36647] px-3 py-2 text-sm"
                onClick={() => openAnkiView('settings')}>خيارات الاسترداد</button>
            </div>
          </section>
        )}
        {/* Dismissible Cloud Sync Error Notice (visible across views) */}
        {store.syncError && activeView !== 'sync' && (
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
        {store.user && store.cloudLoaded && store.unsyncedLocalCount > 0 && activeView !== 'sync' && (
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
              dayNotes={store.dayNotes}
              logNotes={store.logNotes}
              onPrevWeek={() => setWeekOffset((w) => w - 1)}
              onNextWeek={() => setWeekOffset((w) => w + 1)}
              onJumpToday={() => setWeekOffset(0)}
              onInspectDay={(dk) => setInspectedDateKey(dk)}
            />

            {/* Editorial Underline Filter & Sort Bar */}
            <section className="mt-2 mb-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1C1917]/[0.09]">
                {/* Underline Tabs */}
                <div
                  role="tablist"
                  aria-label="تصفية العادات"
                  className="flex items-center gap-5 sm:gap-6 overflow-x-auto no-scrollbar -mb-px"
                >
                  {filterTabs.map((tab) => {
                    const active = filterTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setFilterTab(tab.id)}
                        className={`relative py-3 text-sm whitespace-nowrap shrink-0 inline-flex items-baseline gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'text-[#1C1917] font-semibold'
                            : 'text-[#78716C] hover:text-[#1C1917]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="font-mono text-xs text-[#A8A29E] tabular-nums">
                          {tab.count}
                        </span>
                        {active && (
                          <span
                            className="absolute bottom-0 inset-x-0 h-[2px] bg-[#1C1917]"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Quiet Search & Sort Controls */}
                <div className="flex items-center gap-3 pb-2.5 md:pb-2 shrink-0">
                  <div className="relative flex-1 sm:flex-initial">
                    <Search
                      className="w-3.5 h-3.5 text-[#A8A29E] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ابحث عن عادة..."
                      aria-label="ابحث عن عادة"
                      className="w-full sm:w-44 h-9 pr-8 pl-7 rounded-xl bg-white/80 border border-[#1C1917]/[0.07] text-xs text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:bg-white focus:border-[#1C1917]/25 transition-colors"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="مسح البحث"
                        className="absolute left-2 top-1/2 -translate-y-1/2 text-[#A8A29E] hover:text-[#1C1917] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="relative flex items-center">
                    <ArrowUpDown
                      className="w-3.5 h-3.5 text-[#78716C] pointer-events-none ml-1.5"
                      aria-hidden="true"
                    />
                    <select
                      aria-label="ترتيب العادات"
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SortMode)}
                      className="h-9 bg-transparent text-xs font-medium text-[#57534E] hover:text-[#1C1917] focus:outline-none cursor-pointer"
                    >
                      <option value="order">الترتيب الافتراضي</option>
                      <option value="percentage">الأعلى التزاماً</option>
                      <option value="cadence">الأكثر تكراراً</option>
                    </select>
                  </div>
                </div>
              </div>
            </section>

            {/* 3-Column Editorial Habit Card Grid */}
            {filteredHabits.length === 0 ? (
              <div className="card-editorial rounded-2xl p-10 text-center space-y-3">
                <h2 className="font-display text-lg font-bold text-[#1C1917]">
                  {visibleHabits.length === 0
                    ? 'ابدأ ببناء أول عادة لك'
                    : 'لا توجد عادات مطابقة لهذا التصنيف'}
                </h2>
                <p className="text-sm text-[#78716C] max-w-md mx-auto">
                  {visibleHabits.length === 0
                    ? 'أضف عاداتك اليومية أو يوم عن يوم أو عادة تريد قطعها، وستُحسب نسبتك الأسبوعية تلقائياً.'
                    : 'جرّب تغيير التصفية أو أضف عادة جديدة تناسب جدولك.'}
                </p>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  {visibleHabits.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilterTab('all');
                        setSearchQuery('');
                      }}
                      className="h-10 px-4 rounded-full border border-[#1C1917]/15 text-sm font-medium text-[#1C1917] hover:bg-white transition-colors cursor-pointer"
                    >
                      عرض كل العادات
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleOpenNew}
                    className="h-10 px-5 rounded-full bg-[#1C1917] text-white text-sm font-medium inline-flex items-center gap-1.5 hover:bg-[#292524] transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>عادة جديدة</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredHabits.map((habit, idx) => {
                    const breakdown = weekStats.perHabit[habit.id];
                    if (!breakdown) return null;
                    const isSmleHabit = habit.id === linkedSmleHabitId;
                    return (
                      <HabitCard
                        key={habit.id}
                        habit={habit}
                        weekDates={weekStats.weekDates}
                        breakdown={breakdown}
                        logs={store.logs}
                        excuses={store.excuses}
                        logNotes={store.logNotes}
                        todayKey={store.todayKey}
                        canMoveUp={canReorder && idx > 0}
                        canMoveDown={canReorder && idx < filteredHabits.length - 1}
                        onMoveOrder={canReorder ? handleMoveOrder : undefined}
                        onToggleDay={handleToggleDay}
                        onEdit={handleOpenEdit}
                        smleProgress={
                          isSmleHabit
                            ? { done: smle.retrievedToday, goal: smle.settings.dailyLectureGoal }
                            : undefined
                        }
                        onOpenSmle={isSmleHabit ? () => setActiveView('smle') : undefined}
                      />
                    );
                  })}
                </div>

                {/* Quiet Start-Fresh Strip shown only while user is still viewing untouched demo seeds */}
                {store.isDemoSeedOnly && !dismissedFreshTip && (
                  <div className="mt-6 rounded-2xl border border-[#1C1917]/[0.07] bg-white/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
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
            ankiConfig={anki.config}
            ankiSnapshot={anki.snapshot}
            lectureAnkiMap={lectureAnkiMap}
            onOpenAnkiReview={() => openAnkiView('review')}
            onOpenAnkiSettings={() => openAnkiView('settings')}
            onSyncAnkiNow={() => anki.listing ? void anki.syncWithAnkiDesktop() : openAnkiView('settings')}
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

        {activeView === 'anki' && (
          <Suspense fallback={<p role="status">جارٍ فتح مراجعة أنكي…</p>}>
            <AnkiView
              initialSubTab={ankiSubTab}
              store={anki}
              lectures={smle.lectures}
              theme={theme}
              onToggleTheme={toggleTheme}
              onJumpToSmle={() => setActiveView('smle')}
            />
          </Suspense>
        )}

        {activeView === 'timeline' && (
          <TimelineView
            habits={visibleHabits}
            archivedHabits={archivedHabits}
            logs={store.logs}
            excuses={store.excuses}
            todayKey={store.todayKey}
            onEdit={handleOpenEdit}
            onRestoreArchived={(id) => void store.setHabitArchived(id, false)}
            onDeleteArchived={(id) => void store.removeHabit(id)}
            onInspectDay={(dk) => setInspectedDateKey(dk)}
            onOpenNewHabit={handleOpenNew}
          />
        )}

        {activeView === 'sync' && (
          <SyncView
            user={store.user}
            todayKey={store.todayKey}
            authReady={store.authReady}
            cloudLoaded={store.cloudLoaded}
            cloudHabitCount={store.habits.length}
            localHabitCount={store.localHabitCount}
            unsyncedLocalCount={store.unsyncedLocalCount}
            isDemoSeedOnly={store.isDemoSeedOnly}
            syncError={store.syncError}
            syncNotice={store.syncNotice}
            isAuthBusy={store.isAuthBusy}
            isMigrating={store.isMigrating}
            onGoogleSignIn={() => void store.handleGoogleSignIn()}
            onSignOut={() => void store.handleSignOut()}
            onMergeLocal={() => void store.mergeLocalIntoCloud()}
            onResetDemo={store.resetDemoData}
            onStartFresh={store.startFresh}
            onExportBackup={store.exportBackupJson}
            onImportBackup={store.importBackupJson}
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
        onSelectDate={(dk) => setInspectedDateKey(dk)}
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
