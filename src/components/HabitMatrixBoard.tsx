import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ARABIC_WEEKDAYS,
  CellStatus,
  DayNotesMap,
  ElapsedWeekStats,
  Habit,
  HabitExcusesMap,
  HabitLogNotesMap,
  HabitLogsMap,
} from '../types/habit';
import { formatConsecutiveDays, formatDaysCount } from '../utils/arabicGrammar';
import {
  computeHabitStreak,
  describeHabitCadence,
  describeHabitDuration,
  diffDays,
  formatArabicShortDate,
  getHabitLifecycleState,
} from '../utils/habitEngine';
import { resolveHabitIcon } from '../utils/habitIcons';

export type HabitMatrixFilter = 'all' | 'pending' | 'today' | 'build' | 'quit';
export type HabitMatrixSort = 'priority' | 'rate' | 'freq';

export interface HabitMatrixCounts {
  all: number;
  pending: number;
  today: number;
  build: number;
  quit: number;
}

export interface HabitMatrixRowGroup {
  key: 'pending' | 'done' | 'rest' | 'other';
  label: string;
  items: Habit[];
}

export interface HabitMatrixBoardProps {
  habits: Habit[];
  archivedCount: number;
  weekStats: ElapsedWeekStats;
  currentWeekStats?: ElapsedWeekStats;
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  logNotes: HabitLogNotesMap;
  dayNotes: DayNotesMap;
  todayKey: string;
  linkedSmleHabitId: string;
  smleProgress: { done: number; goal: number };
  filterTab: HabitMatrixFilter;
  searchQuery: string;
  sortMode: HabitMatrixSort;
  onFilterChange: (next: HabitMatrixFilter) => void;
  onSearchChange: (next: string) => void;
  onSortChange: (next: HabitMatrixSort) => void;
  onToggleDay: (habitId: string, dateKey: string) => void;
  onInspectDay: (dateKey: string) => void;
  onEditHabit: (habit: Habit) => void;
  onOpenNewHabit: () => void;
  onOpenSmle: () => void;
  onOpenArchive?: () => void;
}

const SORT_LABELS: Record<HabitMatrixSort, string> = {
  priority: 'الأولوية اليوم',
  rate: 'الأعلى التزاماً',
  freq: 'الأكثر تكراراً',
};

function isScheduledTodayStatus(status: CellStatus | undefined): boolean {
  return status === 'completed' || status === 'due_today' || status === 'missed' || status === 'excused';
}

export function splitUpcomingHabits(
  habits: Habit[],
  todayKey: string,
  weekEndKey: string
): { matrixHabits: Habit[]; upcomingHabits: Habit[] } {
  const matrixHabits: Habit[] = [];
  const upcomingHabits: Habit[] = [];
  for (const h of habits) {
    const lifecycle = getHabitLifecycleState(h, todayKey);
    if (h.startDate > weekEndKey || lifecycle === 'upcoming') {
      upcomingHabits.push(h);
    } else {
      matrixHabits.push(h);
    }
  }
  return { matrixHabits, upcomingHabits };
}

export function computeMatrixFilterCounts(
  matrixHabits: Habit[],
  weekStats: ElapsedWeekStats,
  todayKey: string
): HabitMatrixCounts {
  let pending = 0;
  let today = 0;
  let build = 0;
  let quit = 0;

  for (const h of matrixHabits) {
    const status = weekStats.perHabit[h.id]?.cells[todayKey];
    if (status === 'due_today') pending += 1;
    if (isScheduledTodayStatus(status)) today += 1;
    if (h.habitType === 'quit') quit += 1;
    else build += 1;
  }

  return { all: matrixHabits.length, pending, today, build, quit };
}

export function filterAndSortMatrixHabits(
  matrixHabits: Habit[],
  weekStats: ElapsedWeekStats,
  todayKey: string,
  filterTab: HabitMatrixFilter,
  searchQuery: string,
  sortMode: HabitMatrixSort
): Habit[] {
  const q = searchQuery.trim().toLowerCase();
  const filtered = matrixHabits.filter((h) => {
    if (q && !h.title.toLowerCase().includes(q) && !h.note.toLowerCase().includes(q)) {
      return false;
    }
    const status = weekStats.perHabit[h.id]?.cells[todayKey];
    if (filterTab === 'pending') return status === 'due_today';
    if (filterTab === 'today') return isScheduledTodayStatus(status);
    if (filterTab === 'build') return h.habitType !== 'quit';
    if (filterTab === 'quit') return h.habitType === 'quit';
    return true;
  });

  const sorted = [...filtered];
  if (sortMode === 'rate') {
    sorted.sort((a, b) => {
      const pa = weekStats.perHabit[a.id]?.elapsedPercentage ?? -1;
      const pb = weekStats.perHabit[b.id]?.elapsedPercentage ?? -1;
      return pb - pa || a.order - b.order;
    });
  } else if (sortMode === 'freq') {
    sorted.sort((a, b) => {
      const fa = weekStats.perHabit[a.id]?.elapsedScheduled ?? 0;
      const fb = weekStats.perHabit[b.id]?.elapsedScheduled ?? 0;
      if (fb !== fa) return fb - fa;
      const wa = weekStats.perHabit[a.id]?.fullWeekScheduled ?? 0;
      const wb = weekStats.perHabit[b.id]?.fullWeekScheduled ?? 0;
      return wb - wa || a.order - b.order;
    });
  } else {
    sorted.sort((a, b) => a.order - b.order);
  }
  return sorted;
}

export function groupMatrixHabitsByToday(
  habits: Habit[],
  weekStats: ElapsedWeekStats,
  todayKey: string
): HabitMatrixRowGroup[] {
  const pending: Habit[] = [];
  const done: Habit[] = [];
  const rest: Habit[] = [];
  const other: Habit[] = [];

  for (const h of habits) {
    const status = weekStats.perHabit[h.id]?.cells[todayKey];
    if (status === 'due_today') pending.push(h);
    else if (status === 'completed' || status === 'excused') done.push(h);
    else if (status === 'rest') rest.push(h);
    else other.push(h);
  }

  return (
    [
      { key: 'pending', label: 'متبقية اليوم', items: pending },
      { key: 'done', label: 'منجزة اليوم', items: done },
      { key: 'rest', label: 'يوم راحة اليوم', items: rest },
      { key: 'other', label: 'خارج جدول اليوم', items: other },
    ] as HabitMatrixRowGroup[]
  ).filter((g) => g.items.length > 0);
}

export function HabitMatrixBoard({
  habits,
  archivedCount,
  weekStats,
  currentWeekStats,
  logs,
  excuses,
  logNotes,
  dayNotes,
  todayKey,
  linkedSmleHabitId,
  smleProgress,
  filterTab,
  searchQuery,
  sortMode,
  onFilterChange,
  onSearchChange,
  onSortChange,
  onToggleDay,
  onInspectDay,
  onEditHabit,
  onOpenNewHabit,
  onOpenSmle,
  onOpenArchive,
}: HabitMatrixBoardProps) {
  const [sortOpen, setSortOpen] = useState(false);
  const sortWrapRef = useRef<HTMLDivElement>(null);
  const sortTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!sortOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (sortWrapRef.current && !sortWrapRef.current.contains(e.target as Node)) {
        setSortOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSortOpen(false);
        sortTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [sortOpen]);

  const todayStats = currentWeekStats ?? weekStats;
  const effectiveWeekEndKey =
    weekStats.weekEndKey > todayStats.weekEndKey ? weekStats.weekEndKey : todayStats.weekEndKey;

  const { matrixHabits, upcomingHabits } = useMemo(
    () => splitUpcomingHabits(habits, todayKey, effectiveWeekEndKey),
    [habits, todayKey, effectiveWeekEndKey]
  );

  const counts = useMemo(
    () => computeMatrixFilterCounts(matrixHabits, todayStats, todayKey),
    [matrixHabits, todayStats, todayKey]
  );

  const weekContainsToday = weekStats.weekDates.includes(todayKey);

  const displayList = useMemo(
    () =>
      filterAndSortMatrixHabits(
        matrixHabits,
        todayStats,
        todayKey,
        filterTab,
        searchQuery,
        sortMode
      ),
    [matrixHabits, todayStats, todayKey, filterTab, searchQuery, sortMode]
  );

  const shouldGroup =
    sortMode === 'priority' &&
    filterTab === 'all' &&
    !searchQuery.trim() &&
    weekContainsToday &&
    displayList.length > 0;

  const groupedRows = useMemo(
    () => (shouldGroup ? groupMatrixHabitsByToday(displayList, weekStats, todayKey) : []),
    [shouldGroup, displayList, weekStats, todayKey]
  );

  const hasNoteForDate = (dateKey: string): boolean => {
    if (dayNotes[dateKey]?.trim()) return true;
    const suffix = `_${dateKey}`;
    return Object.entries(logNotes).some(([k, v]) => k.endsWith(suffix) && v.trim().length > 0);
  };

  const filterTabs: { id: HabitMatrixFilter; label: string; count: number }[] = [
    { id: 'all', label: 'الكل', count: counts.all },
    { id: 'pending', label: 'متبقية اليوم', count: counts.pending },
    { id: 'today', label: 'مجدولة اليوم', count: counts.today },
    { id: 'build', label: 'بناء', count: counts.build },
    { id: 'quit', label: 'قطع عادة', count: counts.quit },
  ];

  const renderHabitRow = (habit: Habit) => {
    const breakdown = weekStats.perHabit[habit.id];
    if (!breakdown) return null;
    const Icon = resolveHabitIcon(habit.icon, habit.habitType);
    const isQuit = habit.habitType === 'quit';
    const isSmle = habit.id === linkedSmleHabitId;
    const softIcon = isQuit || isSmle;
    const todayStatus = breakdown.cells[todayKey];
    const isRestToday = weekContainsToday && todayStatus === 'rest';
    const streak = computeHabitStreak(habit, logs, todayKey, excuses);
    const durationText = describeHabitDuration(habit, todayKey);
    const pct = breakdown.elapsedPercentage;

    const metaText =
      streak > 0
        ? isQuit
          ? `امتناع ${formatDaysCount(streak)}${habit.endDate ? ` · ${durationText}` : ''}`
          : `🔥 ${formatConsecutiveDays(streak)}${habit.endDate ? ` · ${durationText}` : ''}`
        : durationText;

    return (
      <div
        key={habit.id}
        data-testid={`habit-row-${habit.id}`}
        className={`ht-m-grid ht-m-row ${isRestToday ? 'rest-row' : ''}`}
        style={{ ['--c' as string]: habit.color }}
      >
        {/* Col 1: Habit icon, name, streak/duration, reminder, SMLE chip */}
        <div className="ht-cell-habit">
          <div
            className={`ht-h-icon ${softIcon ? 'soft' : ''}`}
            aria-hidden="true"
          >
            <Icon className="w-4.5 h-4.5" strokeWidth={2} />
          </div>
          <div className="ht-h-info">
            <div className="ht-h-name" title={habit.title}>
              {habit.title}
            </div>
            <div className="ht-h-meta">
              <span>{metaText}</span>
              {habit.reminderTime && (
                <span className="inline-flex items-center gap-0.5 whitespace-nowrap tabular-nums">
                  · 🔔 {habit.reminderTime}
                </span>
              )}
              {isSmle && (
                <button
                  type="button"
                  className="ht-smle-chip"
                  data-testid="smle-queue-chip"
                  onClick={onOpenSmle}
                >
                  {smleProgress.done}/{smleProgress.goal} طابور SMLE ↗
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Cols 2-8: 7 day status cells */}
        {weekStats.weekDates.map((dk, idx) => {
          const status = breakdown.cells[dk] ?? 'outside';
          const isToday = dk === todayKey;
          const dayFull = ARABIC_WEEKDAYS[idx]?.full ?? '';

          let cellNode;
          if (status === 'completed') {
            cellNode = (
              <button
                type="button"
                className="ht-dot-btn done"
                data-testid={`cell-${habit.id}-${dk}`}
                data-status="completed"
                aria-label={`${habit.title} — ${dayFull} منجزة، اضغط للتراجع`}
                aria-pressed="true"
                title="منجزة — اضغط للتراجع"
                onClick={() => onToggleDay(habit.id, dk)}
              >
                {isQuit ? '🛡️' : '✓'}
              </button>
            );
          } else if (status === 'due_today' || status === 'missed') {
            cellNode = (
              <button
                type="button"
                className="ht-dot-btn todo"
                data-testid={`cell-${habit.id}-${dk}`}
                data-status={status}
                aria-label={`${habit.title} — ${dayFull}، اضغط للإنجاز`}
                aria-pressed="false"
                title="اضغط للإنجاز"
                onClick={() => onToggleDay(habit.id, dk)}
              >
                +
              </button>
            );
          } else if (status === 'excused') {
            cellNode = (
              <button
                type="button"
                className="ht-dot-btn frozen"
                data-testid={`cell-${habit.id}-${dk}`}
                data-status="excused"
                aria-label={`${habit.title} — ${dayFull} مجمّدة، اضغط للإنجاز`}
                aria-pressed="false"
                title="مجمدة — اضغط للإنجاز"
                onClick={() => onToggleDay(habit.id, dk)}
              >
                ❄️
              </button>
            );
          } else if (status === 'rest') {
            cellNode = (
              <span
                className="ht-dot-btn off"
                data-testid={`cell-${habit.id}-${dk}`}
                data-status="rest"
                aria-hidden="true"
                title="يوم راحة مجدول"
              >
                ·
              </span>
            );
          } else if (status === 'upcoming') {
            cellNode = (
              <span
                className="ht-dot-btn future"
                data-testid={`cell-${habit.id}-${dk}`}
                data-status="upcoming"
                aria-hidden="true"
                title="يوم قادم"
              />
            );
          } else {
            cellNode = (
              <span
                className="ht-dot-btn empty"
                data-testid={`cell-${habit.id}-${dk}`}
                data-status="outside"
                aria-hidden="true"
                title="خارج نطاق العادة"
              />
            );
          }

          return (
            <div
              key={dk}
              className={`ht-cell-day ${isToday ? 'is-today' : ''}`}
            >
              {cellNode}
            </div>
          );
        })}

        {/* Col 9: Weekly score stack + Edit button */}
        <div className="ht-cell-score">
          <div className="ht-score-stack">
            <div className="ht-score-pct">
              {pct !== null ? `${pct}%` : '—'}
            </div>
            <div className="ht-score-frac">
              {breakdown.elapsedCompleted}/{breakdown.elapsedScheduled}
            </div>
          </div>
          <button
            type="button"
            className="ht-row-edit"
            data-testid={`edit-habit-${habit.id}`}
            aria-label={`تعديل عادة ${habit.title}`}
            title="تعديل العادة"
            onClick={() => onEditHabit(habit)}
          >
            ✎
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <section className="ht-board" data-testid="habit-matrix-board" aria-label="جدول إيقاع العادات الأسبوعي">
        {/* Toolbar */}
        <div className="ht-board-toolbar">
          <div className="ht-ftabs" role="tablist" aria-label="تصفية العادات">
            {filterTabs.map((tab) => {
              const active = filterTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`matrix-filter-${tab.id}`}
                  className={`ht-ftab ${active ? 'active' : ''}`}
                  onClick={() => onFilterChange(tab.id)}
                >
                  <span>{tab.label}</span>
                  <span className="ht-fcount">{tab.count}</span>
                </button>
              );
            })}
            {archivedCount > 0 && onOpenArchive && (
              <button
                type="button"
                data-testid="matrix-archive-link"
                className="ht-ftab"
                onClick={onOpenArchive}
                title="عرض العادات المؤرشفة في الخط الزمني"
              >
                <span>الأرشيف</span>
                <span className="ht-fcount">{archivedCount}</span>
              </button>
            )}
          </div>

          <div className="ht-toolbar-right">
            <div className="ht-search-wrap">
              <input
                type="search"
                className="ht-search-input"
                data-testid="matrix-search-input"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="ابحث عن عادة..."
                aria-label="ابحث عن عادة"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="ht-search-clear"
                  aria-label="مسح البحث"
                  onClick={() => onSearchChange('')}
                >
                  ✕
                </button>
              )}
            </div>

            <div className="ht-sort-wrap" ref={sortWrapRef}>
              <button
                ref={sortTriggerRef}
                type="button"
                className="ht-sort-trigger"
                data-testid="matrix-sort-trigger"
                aria-haspopup="menu"
                aria-expanded={sortOpen}
                onClick={() => setSortOpen((v) => !v)}
              >
                <span>⇅</span>
                <span data-testid="matrix-sort-label">{SORT_LABELS[sortMode]}</span>
                <span>▾</span>
              </button>

              {sortOpen && (
                <div
                  role="menu"
                  aria-label="ترتيب العادات"
                  data-testid="matrix-sort-menu"
                  className="ht-sort-menu"
                >
                  {(['priority', 'rate', 'freq'] as HabitMatrixSort[]).map((opt) => {
                    const active = sortMode === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        data-testid={`matrix-sort-opt-${opt}`}
                        className={`ht-sort-opt ${active ? 'active' : ''}`}
                        onClick={() => {
                          onSortChange(opt);
                          setSortOpen(false);
                          sortTriggerRef.current?.focus();
                        }}
                      >
                        <span>{SORT_LABELS[opt]}</span>
                        {active && <span aria-hidden="true">✓</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Horizontally scrollable Matrix */}
        <div className="ht-matrix-wrap">
          <div className="ht-matrix">
            {/* Header Row (7 days written ONCE) */}
            <div className="ht-m-grid ht-m-head">
              <div className="ht-m-head-habit">العادة</div>
              {weekStats.days.map((day) => {
                const dayMeta = ARABIC_WEEKDAYS[day.weekdayIndex];
                const dayNum = Number(day.dateKey.slice(8, 10));
                const hasNote = hasNoteForDate(day.dateKey);
                return (
                  <button
                    key={day.dateKey}
                    type="button"
                    data-testid={`matrix-head-day-${day.dateKey}`}
                    className={`ht-m-head-day ${day.isToday ? 'is-today' : ''} ${day.isFuture ? 'is-future' : ''}`}
                    title={`عرض تفاصيل ${dayMeta.full}`}
                    onClick={() => onInspectDay(day.dateKey)}
                  >
                    <span className="dname">{dayMeta.short}</span>
                    <span className="dnum">
                      {hasNote && (
                        <span data-testid={`day-note-dot-${day.dateKey}`} aria-label="يوجد مذكرة">
                          📝
                        </span>
                      )}
                      {day.isToday ? `اليوم ${dayNum}` : dayNum}
                    </span>
                  </button>
                );
              })}
              <div className="ht-m-head-score">الأسبوع</div>
            </div>

            {/* Body Rows */}
            {matrixHabits.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-3" data-testid="matrix-empty-welcome">
                <p className="font-display text-base font-bold text-[var(--ht-text)]">
                  ابدأ ببناء أول عادة لك
                </p>
                <p className="text-sm text-[var(--ht-text-muted)] max-w-md mx-auto">
                  أضف عاداتك اليومية أو يوم عن يوم أو عادة تريد قطعها، وستُحسب نسبتك الأسبوعية تلقائياً.
                </p>
                <button
                  type="button"
                  className="ht-btn-primary"
                  onClick={onOpenNewHabit}
                >
                  + عادة جديدة
                </button>
              </div>
            ) : displayList.length === 0 ? (
              <div className="px-6 py-11 text-center space-y-3" data-testid="matrix-empty-filter">
                <p className="text-sm text-[var(--ht-text-muted)]">
                  {filterTab === 'pending' && !searchQuery.trim()
                    ? '🎉 أنجزت جميع عاداتك المتبقية اليوم!'
                    : 'لا توجد عادات مطابقة.'}
                </p>
                {(filterTab !== 'all' || searchQuery.trim()) && (
                  <button
                    type="button"
                    className="ht-btn-sec"
                    onClick={() => {
                      onFilterChange('all');
                      onSearchChange('');
                    }}
                  >
                    عرض كل العادات
                  </button>
                )}
              </div>
            ) : shouldGroup ? (
              groupedRows.map((group) => (
                <div key={group.key} data-testid={`matrix-group-${group.key}`}>
                  <div className="ht-m-group">
                    <span>
                      {group.label} ({group.items.length})
                    </span>
                  </div>
                  {group.items.map(renderHabitRow)}
                </div>
              ))
            ) : (
              displayList.map(renderHabitRow)
            )}

            {/* Aligned Daily Summary Footer Row */}
            <div className="ht-m-grid ht-m-foot" data-testid="matrix-summary-footer">
              <div className="ht-m-foot-label">
                <span>ملخص الأيام</span>
                <small>اضغط على أي يوم للتفاصيل</small>
              </div>
              {weekStats.days.map((day) => {
                const isFull =
                  !day.isFuture &&
                  day.scheduledCount > 0 &&
                  day.completedCount === day.scheduledCount;

                return (
                  <button
                    key={day.dateKey}
                    type="button"
                    data-testid={`matrix-foot-day-${day.dateKey}`}
                    className={`ht-m-foot-day ${day.isToday ? 'is-today' : ''}`}
                    aria-label={`ملخص يوم ${ARABIC_WEEKDAYS[day.weekdayIndex].full}`}
                    onClick={() => onInspectDay(day.dateKey)}
                  >
                    <div className="ht-day-segs" aria-hidden="true">
                      {day.isFuture ? (
                        <span />
                      ) : day.scheduledCount > 0 ? (
                        Array.from({ length: day.scheduledCount }, (_, i) => (
                          <span
                            key={i}
                            style={
                              day.completedColors[i]
                                ? { backgroundColor: day.completedColors[i] }
                                : undefined
                            }
                          />
                        ))
                      ) : (
                        <span />
                      )}
                    </div>
                    <span className={`ht-foot-score ${isFull ? 'full' : ''}`}>
                      {day.isFuture
                        ? 'قادم'
                        : day.scheduledCount === 0
                          ? day.excusedCount > 0
                            ? 'عذر'
                            : 'راحة'
                          : `${day.completedCount}/${day.scheduledCount}`}
                    </span>
                  </button>
                );
              })}
              <div
                className="ht-m-head-score"
                style={{ color: 'var(--ht-bronze)', fontWeight: 900 }}
                data-testid="matrix-footer-weekly-pct"
              >
                {weekStats.elapsedPercentage !== null ? `${weekStats.elapsedPercentage}%` : '—'}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Separated Upcoming Strip */}
      {upcomingHabits.length > 0 && (
        <div className="space-y-3" data-testid="upcoming-habits-strip">
          {upcomingHabits.map((habit) => {
            const Icon = resolveHabitIcon(habit.icon, habit.habitType);
            const daysUntil = Math.max(0, diffDays(todayKey, habit.startDate));
            const tagLabel =
              daysUntil === 0
                ? 'تبدأ اليوم'
                : daysUntil === 1
                  ? 'قادمة · غداً'
                  : daysUntil === 2
                    ? 'قادمة · بعد يومين'
                    : `قادمة · بعد ${formatDaysCount(daysUntil)}`;
            const rangeSummary = habit.endDate
              ? `تبدأ في ${formatArabicShortDate(habit.startDate)} حتى ${formatArabicShortDate(habit.endDate)}`
              : `تبدأ في ${formatArabicShortDate(habit.startDate)}`;
            return (
              <section
                key={habit.id}
                className="ht-upcoming-bar"
                data-testid={`upcoming-habit-${habit.id}`}
              >
                <div className="ht-up-left">
                  <div
                    className="ht-h-icon soft"
                    style={{ ['--c' as string]: habit.color }}
                    aria-hidden="true"
                  >
                    <Icon className="w-4.5 h-4.5" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--ht-text)]">
                      <span>{habit.title}</span>
                      <span className="ht-up-tag">{tagLabel}</span>
                    </div>
                    <div className="text-xs text-[var(--ht-text-muted)] mt-0.5">
                      {rangeSummary} · {describeHabitCadence(habit)} (لا تؤثر على التزام هذا الأسبوع)
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="ht-btn-sec !h-[34px] !text-xs"
                  onClick={() => onEditHabit(habit)}
                >
                  ✎ تعديل
                </button>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
