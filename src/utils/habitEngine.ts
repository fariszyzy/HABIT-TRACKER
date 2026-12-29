import { adherencePercent, getDailyTarget, getHabitDayProgress, isDailyTarget, progressRatio } from './habitProgress';
import type { HabitProgressMap } from '../types/habit';
import {
  ARABIC_MONTHS,
  ARABIC_WEEKDAYS,
  CellStatus,
  DurationType,
  ElapsedWeekStats,
  Habit,
  HabitDurationProgress,
  HabitExcusesMap,
  HabitFormInput,
  HabitLifecycleState,
  HabitLogsMap,
  HabitStreakSummary,
  HABIT_CONSTRAINTS,
  MonthlyAnalytics,
  MonthlyDayCell,
} from '../types/habit';
import {
  formatEveryNDays,
  formatRemainingDays,
  formatStartsInDays,
  formatWeeklyDaysPhrase,
} from './arabicGrammar';

export function makeLogKey(habitId: string, dateKey: string): string {
  return `${habitId}_${dateKey}`;
}

export function toLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDateKeyUTC(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatUTCDateKey(utcDate: Date): string {
  const year = utcDate.getUTCFullYear();
  const month = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDays(dateKey: string, delta: number): string {
  const dt = parseDateKeyUTC(dateKey);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return formatUTCDateKey(dt);
}

export function diffDays(fromKey: string, toKey: string): number {
  const from = parseDateKeyUTC(fromKey).getTime();
  const to = parseDateKeyUTC(toKey).getTime();
  return Math.round((to - from) / 86400000);
}

/** 0 = Sunday .. 6 = Saturday */
export function getWeekdayIndex(dateKey: string): number {
  return parseDateKeyUTC(dateKey).getUTCDay();
}

/** Week starts on Sunday (0) and ends on Saturday (6). */
export function getWeekStartKey(dateKey: string): string {
  const dayIndex = getWeekdayIndex(dateKey);
  return addDays(dateKey, -dayIndex);
}

export function getWeekDateKeys(weekStartKey: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStartKey, i));
}

export function formatArabicShortDate(dateKey: string): string {
  const dt = parseDateKeyUTC(dateKey);
  const day = dt.getUTCDate();
  const month = ARABIC_MONTHS[dt.getUTCMonth()];
  return `${day} ${month}`;
}

export function formatArabicWeekRange(weekStartKey: string): string {
  const weekEndKey = addDays(weekStartKey, 6);
  const startDt = parseDateKeyUTC(weekStartKey);
  const endDt = parseDateKeyUTC(weekEndKey);
  if (startDt.getUTCMonth() === endDt.getUTCMonth() && startDt.getUTCFullYear() === endDt.getUTCFullYear()) {
    return `${startDt.getUTCDate()} – ${endDt.getUTCDate()} ${ARABIC_MONTHS[endDt.getUTCMonth()]} ${endDt.getUTCFullYear()}`;
  }
  if (startDt.getUTCFullYear() !== endDt.getUTCFullYear()) {
    return `${startDt.getUTCDate()} ${ARABIC_MONTHS[startDt.getUTCMonth()]} ${startDt.getUTCFullYear()} – ${endDt.getUTCDate()} ${ARABIC_MONTHS[endDt.getUTCMonth()]} ${endDt.getUTCFullYear()}`;
  }
  return `${startDt.getUTCDate()} ${ARABIC_MONTHS[startDt.getUTCMonth()]} – ${endDt.getUTCDate()} ${ARABIC_MONTHS[endDt.getUTCMonth()]}`;
}

export function computeEndDateForDuration(
  startDate: string,
  durationType: DurationType,
  customEndDate: string
): string {
  if (durationType === 'infinite') return '';
  if (durationType === 'week') return addDays(startDate, 6);
  if (durationType === 'month') return addDays(startDate, 29);
  return customEndDate;
}

/**
 * Checks whether a habit is within its active date window on a given day.
 * Archived habits are never active.
 */
export function isHabitActiveOnDate(habit: Habit, dateKey: string): boolean {
  if (habit.archived) return false;
  if (dateKey < habit.startDate) return false;
  if (habit.endDate && dateKey > habit.endDate) return false;
  return true;
}

/**
 * Checks whether a habit is scheduled on a given day according to its cadence pattern.
 * Does NOT check startDate/endDate bounds (use isHabitActiveOnDate for that).
 */
export function isHabitScheduledOnDate(habit: Habit, dateKey: string): boolean {
  const weekday = getWeekdayIndex(dateKey);
  switch (habit.cadenceType) {
    case 'daily':
      return true;
    case 'every_other_day':
      // offset 0 -> Sun(0), Tue(2), Thu(4), Sat(6) = 4 days/week
      // offset 1 -> Mon(1), Wed(3), Fri(5) = 3 days/week
      return weekday % 2 === habit.everyOtherOffset;
    case 'specific_days':
      return habit.weekdays.includes(weekday);
    case 'every_n_days': {
      const interval = Math.max(2, Math.min(30, habit.intervalDays || 2));
      const delta = diffDays(habit.startDate, dateKey);
      return delta >= 0 && delta % interval === 0;
    }
    default:
      return false;
  }
}

export function isHabitDueOnDate(habit: Habit, dateKey: string): boolean {
  return isHabitActiveOnDate(habit, dateKey) && isHabitScheduledOnDate(habit, dateKey);
}

export function getHabitLifecycleState(habit: Habit, todayKey: string): HabitLifecycleState {
  if (habit.archived) return 'archived';
  if (todayKey < habit.startDate) return 'upcoming';
  if (habit.endDate && todayKey > habit.endDate) return 'completed';
  return 'active';
}

export function describeHabitCadence(habit: Habit): string {
  switch (habit.cadenceType) {
    case 'daily':
      return 'يومي · 7 أيام بالأسبوع';
    case 'every_other_day':
      return habit.everyOtherOffset === 0
        ? 'يوم عن يوم · 4 أيام (أحد، ثلاثاء، خميس، سبت)'
        : 'يوم عن يوم · 3 أيام (إثنين، أربعاء، جمعة)';
    case 'specific_days': {
      const sorted = [...habit.weekdays].sort((a, b) => a - b);
      if (sorted.length === 0) return 'أيام مخصصة';
      const names = sorted.map((idx) => ARABIC_WEEKDAYS[idx]?.short ?? '').join('، ');
      return `${formatWeeklyDaysPhrase(sorted.length)} (${names})`;
    }
    case 'every_n_days':
      return formatEveryNDays(habit.intervalDays);
    default:
      return 'يومي';
  }
}

export function describeHabitDuration(habit: Habit, todayKey: string): string {
  const state = getHabitLifecycleState(habit, todayKey);
  if (state === 'archived') {
    return 'مؤرشفة';
  }
  if (state === 'upcoming') {
    const days = diffDays(todayKey, habit.startDate);
    return formatStartsInDays(days);
  }
  if (!habit.endDate || habit.durationType === 'infinite') {
    return 'مستمرة بلا نهاية';
  }
  if (state === 'completed') {
    return `انتهت في ${formatArabicShortDate(habit.endDate)}`;
  }
  const remaining = diffDays(todayKey, habit.endDate) + 1;
  return formatRemainingDays(remaining);
}

/**
 * Core Elapsed-Week Calculation Engine.
 * - Only days where dateKey <= todayKey are counted in elapsedScheduled & elapsedCompleted.
 * - Future days in the current week are NEVER penalized in the denominator.
 * - Excused / Freeze days (sick/travel) are ALSO excluded from elapsedScheduled so they never penalize the user.
 */
export function computeElapsedWeekStats(
  habits: Habit[],
  logs: HabitLogsMap,
  weekStartKey: string,
  todayKey: string,
  excuses: HabitExcusesMap = {},
  habitProgress: HabitProgressMap = {},
): ElapsedWeekStats {
  const weekDates = getWeekDateKeys(weekStartKey);
  const weekEndKey = weekDates[6];
  const visibleHabits = habits.filter((h) => !h.archived);

  let elapsedDaysCount = 0;
  let elapsedScheduled = 0;
  let elapsedCompleted = 0;
  let todayScheduled = 0;
  let todayCompleted = 0;
  let elapsedContribution = 0;
  let todayContribution = 0;

  const perHabit: ElapsedWeekStats['perHabit'] = {};
  for (const h of visibleHabits) {
    perHabit[h.id] = {
      habitId: h.id,
      elapsedScheduled: 0,
      elapsedCompleted: 0,
      contribution: 0,
      progress: {},
      elapsedExcused: 0,
      elapsedPercentage: null,
      fullWeekScheduled: 0,
      cells: {},
    };
  }

  const days = weekDates.map((dateKey, weekdayIndex) => {
    const isElapsed = dateKey <= todayKey;
    const isToday = dateKey === todayKey;
    const isFuture = dateKey > todayKey;
    if (isElapsed) elapsedDaysCount += 1;

    let dayScheduledCount = 0;
    let dayCompletedCount = 0;
    let dayExcusedCount = 0;
    let contribution = 0;
    const completedColors: string[] = [];

    for (const habit of visibleHabits) {
      const active = isHabitActiveOnDate(habit, dateKey);
      const scheduled = active && isHabitScheduledOnDate(habit, dateKey);
      const logKey = makeLogKey(habit.id, dateKey);
      const progress = getHabitDayProgress(habit, dateKey, logs, habitProgress);
      const ratio = progressRatio(progress);
      const completed = ratio === 1;
      const excused = !completed && Boolean(excuses[logKey]);
      const hb = perHabit[habit.id];

      let status: CellStatus;
      if (!active) {
        status = 'outside';
      } else if (!scheduled) {
        status = 'rest';
      } else {
        hb.fullWeekScheduled += 1;

        if (isFuture) {
          dayScheduledCount += 1;
          status = 'upcoming';
        } else if (excused) {
          // Excused / Freeze day: excluded from denominator so percentage isn't penalized
          status = 'excused';
          hb.elapsedExcused += 1;
          dayExcusedCount += 1;
        } else {
          // Elapsed scheduled day (Sunday .. today)
          dayScheduledCount += 1;
          elapsedScheduled += 1;
          hb.elapsedScheduled += 1;
          hb.progress[dateKey] = progress;
          hb.contribution += ratio;
          contribution += ratio;
          elapsedContribution += ratio;

          if (completed) {
            status = 'completed';
            elapsedCompleted += 1;
            hb.elapsedCompleted += 1;
            dayCompletedCount += 1;
            completedColors.push(habit.color);
          } else {
            status = isToday ? 'due_today' : 'missed';
          }

          if (isToday) {
            todayScheduled += 1;
            todayContribution += ratio;
            if (completed) todayCompleted += 1;
          }
        }
      }

      hb.cells[dateKey] = status;
    }

    return {
      dateKey,
      weekdayIndex,
      isElapsed,
      isToday,
      isFuture,
      scheduledCount: dayScheduledCount,
      completedCount: dayCompletedCount,
      excusedCount: dayExcusedCount,
      completedColors,
      contribution,
    };
  });

  for (const hb of Object.values(perHabit)) {
    hb.elapsedPercentage = adherencePercent(hb.contribution, hb.elapsedScheduled);
  }

  const elapsedPercentage = adherencePercent(elapsedContribution, elapsedScheduled);
  const todayPercentage = adherencePercent(todayContribution, todayScheduled);

  return {
    weekStartKey,
    weekEndKey,
    weekDates,
    elapsedDaysCount,
    elapsedScheduled,
    elapsedCompleted,
    elapsedPercentage,
    todayScheduled,
    todayCompleted,
    todayPercentage,
    days,
    perHabit,
  };
}

/**
 * Computes overall progress for a habit across its duration window up to todayKey.
 * Excused days do not inflate scheduledSoFar.
 */
export function computeHabitDurationProgress(
  habit: Habit,
  logs: HabitLogsMap,
  todayKey: string,
  excuses: HabitExcusesMap = {},
  habitProgress: HabitProgressMap = {},
): HabitDurationProgress {
  const state = getHabitLifecycleState(habit, todayKey);
  const daysUntilStart = state === 'upcoming' ? diffDays(todayKey, habit.startDate) : 0;

  let totalDurationDays: number | null = null;
  let daysRemaining: number | null = null;
  if (habit.endDate) {
    totalDurationDays = Math.max(1, diffDays(habit.startDate, habit.endDate) + 1);
    if (state === 'active') {
      daysRemaining = Math.max(0, diffDays(todayKey, habit.endDate) + 1);
    } else if (state === 'upcoming') {
      daysRemaining = totalDurationDays;
    } else {
      daysRemaining = 0;
    }
  }

  if (state === 'upcoming') {
    return {
      state,
      daysUntilStart,
      daysRemaining,
      totalDurationDays,
      elapsedDurationDays: 0,
      scheduledSoFar: 0,
      completedSoFar: 0,
      overallPercentage: null,
    };
  }

  const endCap = habit.endDate && habit.endDate < todayKey ? habit.endDate : todayKey;
  const elapsedDurationDays = Math.max(0, diffDays(habit.startDate, endCap) + 1);

  const scanStart =
    elapsedDurationDays > 365 ? addDays(endCap, -364) : habit.startDate;
  const scanCount = Math.max(0, diffDays(scanStart, endCap) + 1);

  let scheduledSoFar = 0;
  let completedSoFar = 0;
  let contribution = 0;
  for (let i = 0; i < scanCount; i++) {
    const dk = addDays(scanStart, i);
    if (isHabitScheduledOnDate(habit, dk)) {
      const logKey = makeLogKey(habit.id, dk);
      const ratio = progressRatio(getHabitDayProgress(habit, dk, logs, habitProgress));
      if (ratio < 1 && excuses[logKey]) continue;
      scheduledSoFar += 1;
      contribution += ratio;
      if (ratio === 1) completedSoFar += 1;
    }
  }

  return {
    state,
    daysUntilStart,
    daysRemaining,
    totalDurationDays,
    elapsedDurationDays,
    scheduledSoFar,
    completedSoFar,
    overallPercentage:
      adherencePercent(contribution, scheduledSoFar),
  };
}

export function validateHabitFormInput(input: HabitFormInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (input.habitType === 'build' && input.dailyTarget !== undefined && !isDailyTarget(input.dailyTarget)) {
    errors.dailyTarget = 'اختر عدداً صحيحاً من ١ إلى ٥٠.';
  }
  const trimmedTitle = input.title.trim();
  if (trimmedTitle.length < HABIT_CONSTRAINTS.titleMinLength) {
    errors.title = 'يرجى كتابة اسم العادة أولاً.';
  } else if (trimmedTitle.length > HABIT_CONSTRAINTS.titleMaxLength) {
    errors.title = `اسم العادة يجب ألا يتجاوز ${HABIT_CONSTRAINTS.titleMaxLength} حرفاً.`;
  }

  if (input.note.trim().length > HABIT_CONSTRAINTS.noteMaxLength) {
    errors.note = `الملاحظة يجب ألا تتجاوز ${HABIT_CONSTRAINTS.noteMaxLength} حرفاً.`;
  }

  if (!HABIT_CONSTRAINTS.colorPattern.test(input.color)) {
    errors.color = 'اختر لوناً صحيحاً من اللوحة.';
  }

  if (input.cadenceType === 'specific_days' && input.weekdays.length === 0) {
    errors.weekdays = 'اختر يوماً واحداً على الأقل من أيام الأسبوع.';
  }

  if (
    input.cadenceType === 'every_n_days' &&
    (input.intervalDays < HABIT_CONSTRAINTS.minIntervalDays ||
      input.intervalDays > HABIT_CONSTRAINTS.maxIntervalDays)
  ) {
    errors.intervalDays = 'الفترة بين الأيام يجب أن تكون بين 2 و 30 يوماً.';
  }

  if (!HABIT_CONSTRAINTS.datePattern.test(input.startDate)) {
    errors.startDate = 'يرجى تحديد تاريخ بداية صحيح.';
  }

  if (input.durationType === 'custom') {
    if (!input.endDate || !HABIT_CONSTRAINTS.datePattern.test(input.endDate)) {
      errors.endDate = 'يرجى تحديد تاريخ نهاية للمدة المخصصة.';
    } else if (input.endDate < input.startDate) {
      errors.endDate = 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية أو مساوياً له.';
    }
  }

  if (input.reminderTime && !HABIT_CONSTRAINTS.reminderTimePattern.test(input.reminderTime)) {
    errors.reminderTime = 'صيغة وقت التذكير غير صحيحة.';
  }

  return errors;
}

export function sanitizeHabitInput(input: HabitFormInput): HabitFormInput {
  const resolvedEndDate = computeEndDateForDuration(
    input.startDate,
    input.durationType,
    input.endDate
  );
  const cleanWeekdays = Array.from(
    new Set(input.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  ).sort((a, b) => a - b);

  const habitType = input.habitType === 'quit' ? 'quit' : 'build';
  const fallbackIcon = habitType === 'quit' ? 'shield-check' : 'target';
  const cleanIcon =
    typeof input.icon === 'string' &&
    input.icon.length >= 1 &&
    input.icon.length <= 40 &&
    HABIT_CONSTRAINTS.iconPattern.test(input.icon)
      ? input.icon
      : fallbackIcon;

  const cleanReminderTime =
    typeof input.reminderTime === 'string' &&
    HABIT_CONSTRAINTS.reminderTimePattern.test(input.reminderTime.trim())
      ? input.reminderTime.trim()
      : '';

  return {
    title: input.title.trim().slice(0, HABIT_CONSTRAINTS.titleMaxLength),
    note: input.note.trim().slice(0, HABIT_CONSTRAINTS.noteMaxLength),
    habitType,
    dailyTarget: getDailyTarget(input),
    icon: cleanIcon,
    color: HABIT_CONSTRAINTS.colorPattern.test(input.color) ? input.color : '#2557D6',
    cadenceType: input.cadenceType,
    everyOtherOffset: input.everyOtherOffset === 1 ? 1 : 0,
    weekdays: cleanWeekdays,
    intervalDays: Math.max(
      HABIT_CONSTRAINTS.minIntervalDays,
      Math.min(HABIT_CONSTRAINTS.maxIntervalDays, Math.round(input.intervalDays || 2))
    ),
    durationType: input.durationType,
    startDate: input.startDate,
    endDate: resolvedEndDate,
    reminderTime: cleanReminderTime,
  };
}

/**
 * Computes consecutive scheduled completions up to todayKey.
 * Excused / Freeze days preserve the streak without adding to the count.
 */
export function computeHabitStreak(
  habit: Habit,
  logs: HabitLogsMap,
  todayKey: string,
  excuses: HabitExcusesMap = {},
  habitProgress: HabitProgressMap = {},
): number {
  if (habit.archived || todayKey < habit.startDate) return 0;
  const capEnd = habit.endDate && habit.endDate < todayKey ? habit.endDate : todayKey;
  let streak = 0;

  for (let i = 0; i < 365; i++) {
    const dk = addDays(capEnd, -i);
    if (dk < habit.startDate) break;
    if (!isHabitScheduledOnDate(habit, dk)) continue;
    const key = makeLogKey(habit.id, dk);
    const ratio = progressRatio(getHabitDayProgress(habit, dk, logs, habitProgress));
    if (ratio >= 0.5 && (ratio === 1 || !excuses[key])) {
      streak += 1;
    } else if (excuses[key]) {
      // Excused day freezes the streak cleanly
      continue;
    } else if (i === 0 && dk === todayKey) {
      // Allow streak up to yesterday if today is still in progress
      continue;
    } else {
      break;
    }
  }

  return streak;
}

/**
 * Computes longest consecutive scheduled streak in the last 365 days (honoring excused freeze days).
 */
export function computeHabitLongestStreak(
  habit: Habit,
  logs: HabitLogsMap,
  todayKey: string,
  excuses: HabitExcusesMap = {},
  habitProgress: HabitProgressMap = {},
): { longestStreak: number; totalCompleted: number } {
  if (todayKey < habit.startDate) return { longestStreak: 0, totalCompleted: 0 };
  const capEnd = habit.endDate && habit.endDate < todayKey ? habit.endDate : todayKey;
  const totalDays = Math.min(365, Math.max(0, diffDays(habit.startDate, capEnd) + 1));
  const scanStart = addDays(capEnd, -(totalDays - 1));

  let running = 0;
  let longest = 0;
  let totalCompleted = 0;

  for (let i = 0; i < totalDays; i++) {
    const dk = addDays(scanStart, i);
    if (dk < habit.startDate) continue;
    if (!isHabitScheduledOnDate(habit, dk)) continue;
    const key = makeLogKey(habit.id, dk);
    const ratio = progressRatio(getHabitDayProgress(habit, dk, logs, habitProgress));
    if (ratio >= 0.5 && (ratio === 1 || !excuses[key])) {
      running += 1;
      if (ratio === 1) totalCompleted += 1;
      if (running > longest) longest = running;
    } else if (excuses[key]) {
      // Freeze preserves running streak
      continue;
    } else {
      running = 0;
    }
  }

  return { longestStreak: longest, totalCompleted };
}

export interface DaySnapshot {
  dateKey: string;
  dueHabits: Habit[];
  completedHabits: Habit[];
  excusedHabits: Habit[];
  uncompletedHabits: Habit[];
  restHabits: Habit[];
  contribution: number;
  progressByHabit: HabitProgressMap;
  percentage: number | null;
}

/**
 * Returns full breakdown of completed, excused, uncompleted, and rest habits for any calendar date.
 */
export function computeDaySnapshot(
  habits: Habit[],
  logs: HabitLogsMap,
  dateKey: string,
  excuses: HabitExcusesMap = {},
  habitProgress: HabitProgressMap = {},
): DaySnapshot {
  const active = habits.filter((h) => !h.archived && isHabitActiveOnDate(h, dateKey));
  const dueHabits = active.filter((h) => isHabitScheduledOnDate(h, dateKey));
  const restHabits = active.filter((h) => !isHabitScheduledOnDate(h, dateKey));
  const completedHabits: Habit[] = [];
  const excusedHabits: Habit[] = [];
  const uncompletedHabits: Habit[] = [];
  const progressByHabit: HabitProgressMap = {};
  let contribution = 0;
  for (const habit of dueHabits) {
    const progress = getHabitDayProgress(habit, dateKey, logs, habitProgress);
    const ratio = progressRatio(progress);
    if (ratio === 1) completedHabits.push(habit);
    else if (excuses[makeLogKey(habit.id, dateKey)]) {
      excusedHabits.push(habit);
      continue;
    } else uncompletedHabits.push(habit);
    progressByHabit[habit.id] = progress;
    contribution += ratio;
  }
  const effectiveDue = completedHabits.length + uncompletedHabits.length;
  const percentage = adherencePercent(contribution, effectiveDue);

  return {
    dateKey,
    dueHabits,
    completedHabits,
    excusedHabits,
    uncompletedHabits,
    restHabits,
    contribution,
    progressByHabit,
    percentage,
  };
}

/**
 * Computes monthly heatmap calendar, best week, week-over-week comparison, and per-habit streak leaderboard.
 */
export function computeMonthlyAnalytics(
  habits: Habit[],
  logs: HabitLogsMap,
  excuses: HabitExcusesMap,
  year: number,
  monthIndex: number,
  todayKey: string,
  habitProgress: HabitProgressMap = {},
): MonthlyAnalytics {
  const visibleHabits = habits.filter((h) => !h.archived);
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const firstDayKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;
  const leadingEmptySlots = getWeekdayIndex(firstDayKey);

  let totalScheduled = 0;
  let totalCompleted = 0;
  let totalContribution = 0;

  const days: MonthlyDayCell[] = [];
  const weekStartsInMonth = new Set<string>();

  for (let day = 1; day <= daysInMonth; day++) {
    const dk = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const isFuture = dk > todayKey;
    const isToday = dk === todayKey;
    const weekdayIndex = getWeekdayIndex(dk);
    weekStartsInMonth.add(getWeekStartKey(dk));

    const snapshot = isFuture ? null : computeDaySnapshot(visibleHabits, logs, dk, excuses, habitProgress);
    const completedCount = snapshot?.completedHabits.length ?? 0;
    const scheduledCount = completedCount + (snapshot?.uncompletedHabits.length ?? 0);
    const excusedCount = snapshot?.excusedHabits.length ?? 0;
    const contribution = snapshot?.contribution ?? 0;
    totalScheduled += scheduledCount;
    totalCompleted += completedCount;
    totalContribution += contribution;

    const percentage = snapshot?.percentage ?? null;
    const ratio = scheduledCount ? contribution / scheduledCount : 0;
    const intensity = ratio === 1 ? 4 : ratio >= .75 ? 3 : ratio >= .4 ? 2 : ratio > 0 ? 1 : 0;

    const countedHabits = snapshot?.dueHabits.flatMap(habit => {
      const entry = snapshot.progressByHabit[habit.id];
      return entry && entry.target > 1 && entry.count > 0 ? [{ habit, entry }] : [];
    });
    days.push({
      countedHabits,
      dateKey: dk,
      dayNumber: day,
      weekdayIndex,
      scheduledCount,
      completedCount,
      excusedCount,
      percentage,
      intensity,
      isToday,
      isFuture,
    });
  }

  let bestWeekPercentage: number | null = null;
  let bestWeekRange: string | null = null;
  for (const ws of weekStartsInMonth) {
    if (ws > todayKey) continue;
    const st = computeElapsedWeekStats(visibleHabits, logs, ws, todayKey, excuses, habitProgress);
    if (st.elapsedPercentage !== null && st.elapsedScheduled > 0) {
      if (bestWeekPercentage === null || st.elapsedPercentage > bestWeekPercentage) {
        bestWeekPercentage = st.elapsedPercentage;
        bestWeekRange = formatArabicWeekRange(ws);
      }
    }
  }

  const currentWeekStart = getWeekStartKey(todayKey);
  const prevWeekStart = addDays(currentWeekStart, -7);
  const currentWeekStats = computeElapsedWeekStats(
    visibleHabits,
    logs,
    currentWeekStart,
    todayKey,
    excuses,
    habitProgress,
  );
  const prevWeekStats = computeElapsedWeekStats(
    visibleHabits,
    logs,
    prevWeekStart,
    todayKey,
    excuses,
    habitProgress,
  );

  const currentWeekPct = currentWeekStats.elapsedPercentage;
  const previousWeekPct = prevWeekStats.elapsedPercentage;
  const weekOverWeekDelta =
    currentWeekPct !== null && previousWeekPct !== null ? currentWeekPct - previousWeekPct : null;

  const habitStreaks: HabitStreakSummary[] = visibleHabits
    .map((habit) => {
      const currentStreak = computeHabitStreak(habit, logs, todayKey, excuses, habitProgress);
      const { longestStreak, totalCompleted: total } = computeHabitLongestStreak(
        habit,
        logs,
        todayKey,
        excuses,
        habitProgress,
      );
      return {
        habit,
        currentStreak,
        longestStreak: Math.max(longestStreak, currentStreak),
        totalCompleted: total,
      };
    })
    .sort((a, b) => b.currentStreak - a.currentStreak || b.longestStreak - a.longestStreak);

  return {
    year,
    monthIndex,
    monthLabel: `${ARABIC_MONTHS[monthIndex]} ${year}`,
    leadingEmptySlots,
    days,
    totalScheduled,
    totalCompleted,
    monthPercentage:
      adherencePercent(totalContribution, totalScheduled),
    bestWeekPercentage,
    bestWeekRange,
    currentWeekPct,
    previousWeekPct,
    weekOverWeekDelta,
    habitStreaks,
  };
}

export interface OptimisticLogOverride {
  completed: boolean;
  excused: boolean;
  seq: number;
}

/**
 * Pure helper applying pending optimistic completion/freeze toggles over base cloud maps.
 * Guarantees mutual exclusivity: completed=true clears excused, excused=true requires completed=false.
 */
export function applyOptimisticLogOverrides(
  baseLogs: HabitLogsMap,
  baseExcuses: HabitExcusesMap,
  overrides: Record<string, OptimisticLogOverride>
): { logs: HabitLogsMap; excuses: HabitExcusesMap } {
  const keys = Object.keys(overrides);
  if (keys.length === 0) {
    return { logs: baseLogs, excuses: baseExcuses };
  }
  const nextLogs: HabitLogsMap = { ...baseLogs };
  const nextExcuses: HabitExcusesMap = { ...baseExcuses };

  for (const key of keys) {
    const entry = overrides[key];
    if (entry.completed) {
      nextLogs[key] = true;
      delete nextExcuses[key];
    } else if (entry.excused) {
      delete nextLogs[key];
      nextExcuses[key] = true;
    } else {
      delete nextLogs[key];
      delete nextExcuses[key];
    }
  }
  return { logs: nextLogs, excuses: nextExcuses };
}

