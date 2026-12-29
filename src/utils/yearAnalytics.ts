import { adherencePercent, progressRatio } from './habitProgress';
import { ARABIC_MONTHS, type DayNotesMap, type Habit, type HabitExcusesMap, type HabitLogsMap, type HabitProgressMap } from '../types/habit';
import { addDays, computeDaySnapshot, diffDays, formatArabicShortDate, getHabitLifecycleState } from './habitEngine';
import { formatScheduledRatioPhrase } from './arabicGrammar';

type Counts = { completed: number; scheduled: number; contribution: number };
type DayState = 'elapsed' | 'today' | 'future' | 'excused-only' | 'unscheduled';

export interface YearDay extends Counts {
  dateKey: string;
  monthIndex: number;
  state: DayState;
  intensity: 0 | 1 | 2 | 3 | 4;
  tooltip: string;
}

export interface YearMonth extends Counts {
  monthIndex: number;
  name: string;
  adherencePct: number | null;
  perfectDays: number;
  isBest: boolean;
  isCurrent: boolean;
}

type YearStreak = { habit: Habit; count: number; endDate: string; monthIndex: number };
type HabitTotal = { habit: Habit; count: number };
export type ImpactTile = ({ kind: 'habit' } & HabitTotal) | { kind: 'challenges'; count: number };
export type YearMilestone = { kind: 'challenge'; habit: Habit; dateKey: string }
  | ({ kind: 'streak' } & YearStreak)
  | { kind: 'month'; month: YearMonth };

const percent = ({ contribution, scheduled }: Counts) => adherencePercent(contribution, scheduled);

function strongest<T extends Counts>(periods: T[]): T | null {
  return periods.reduce<T | null>((best, period) => {
    if (!period.scheduled) return best;
    if (!best || period.contribution * best.scheduled > best.contribution * period.scheduled) return period;
    return best;
  }, null);
}

export function computeYearAnalytics(
  year: number, habits: Habit[], logs: HabitLogsMap, excuses: HabitExcusesMap, todayKey: string, habitProgress: HabitProgressMap = {},
) {
  const start = `${year}-01-01`;
  const dayCount = diffDays(start, `${year + 1}-01-01`);
  const months: YearMonth[] = ARABIC_MONTHS.map((name, monthIndex) => ({
    monthIndex, name, completed: 0, contribution: 0, scheduled: 0, adherencePct: null, perfectDays: 0, isBest: false,
    isCurrent: year === Number(todayKey.slice(0, 4)) && monthIndex === Number(todayKey.slice(5, 7)) - 1,
  }));
  const visible = habits.filter(habit => !habit.archived);
  const totals = new Map(visible.map(habit => [habit.id, { habit, count: 0, running: 0 }]));
  let longestYearStreak: YearStreak | null = null;
  const days: YearDay[] = [];

  for (let i = 0; i < dayCount; i++) {
    const dateKey = addDays(start, i);
    const monthIndex = Number(dateKey.slice(5, 7)) - 1;
    const month = months[monthIndex];
    const future = dateKey > todayKey;
    const snapshot = future ? null : computeDaySnapshot(visible, logs, dateKey, excuses, habitProgress);
    const completed = snapshot?.completedHabits.length ?? 0;
    const scheduled = completed + (snapshot?.uncompletedHabits.length ?? 0);
    const perfect = scheduled > 0 && completed === scheduled;
    const contribution = snapshot?.contribution ?? 0;
    month.contribution += contribution;
    month.completed += completed;
    month.scheduled += scheduled;
    if (perfect) month.perfectDays++;

    for (const habit of snapshot?.dueHabits ?? []) {
      const progress = snapshot?.progressByHabit[habit.id];
      if (!progress) continue;
      const ratio = progressRatio(progress);
      const total = totals.get(habit.id)!;
      if (ratio === 1) total.count++;
      if (ratio < .5) {
        if (dateKey !== todayKey) total.running = 0;
        continue;
      }
      total.running++;
      if (total.running > (longestYearStreak?.count ?? 0)) {
        longestYearStreak = { habit, count: total.running, endDate: dateKey, monthIndex };
      }
    }

    const excusedOnly = !scheduled && Boolean(snapshot?.excusedHabits.length);
    const state: DayState = future ? 'future' : dateKey === todayKey ? 'today'
      : excusedOnly ? 'excused-only' : scheduled ? 'elapsed' : 'unscheduled';
    const ratio = scheduled ? contribution / scheduled : 0;
    const intensity = perfect ? 4 : ratio >= .75 ? 3 : ratio >= .4 ? 2 : ratio > 0 ? 1 : 0;
    const score = future ? 'يوم قادم' : excusedOnly ? 'يوم معذور' : !scheduled ? 'لا عادات مستحقة'
      : `${formatScheduledRatioPhrase(completed, scheduled)} ? ${adherencePercent(contribution, scheduled)}%${perfect ? ' · يوم مثالي' : ''}`;
    days.push({ dateKey, monthIndex, state, intensity, completed, scheduled, contribution,
      tooltip: `${formatArabicShortDate(dateKey)} ${year} · ${state === 'today' ? 'اليوم · ' : ''}${score}` });
  }

  months.forEach(month => { month.adherencePct = percent(month); });
  const bestMonth = strongest(months);
  if (bestMonth) bestMonth.isBest = true;
  const quarters = Array.from({ length: 4 }, (_, i) => months.slice(i * 3, i * 3 + 3).reduce(
    (quarter, month) => ({ quarter: i + 1, completed: quarter.completed + month.completed,
      scheduled: quarter.scheduled + month.scheduled, contribution: quarter.contribution + month.contribution }),
    { quarter: i + 1, completed: 0, scheduled: 0, contribution: 0 },
  ));
  const quarter = strongest(quarters);
  const topHabitsByYearCompletions = [...totals.values()].filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count).map(({ habit, count }) => ({ habit, count }));
  const completedChallenges = visible.filter(habit => habit.endDate.startsWith(`${year}-`)
    && getHabitLifecycleState(habit, todayKey) === 'completed')
    .sort((a, b) => b.endDate.localeCompare(a.endDate));
  const impactTiles: ImpactTile[] = topHabitsByYearCompletions.slice(0, 3)
    .map(tile => ({ kind: 'habit', ...tile }));
  impactTiles.push({ kind: 'challenges', count: completedChallenges.length });

  const milestones: YearMilestone[] = [];
  const challenge = completedChallenges[0];
  if (challenge) milestones.push({ kind: 'challenge', habit: challenge, dateKey: challenge.endDate });
  if (longestYearStreak) milestones.push({ kind: 'streak', ...longestYearStreak });
  if (bestMonth?.contribution) milestones.push({ kind: 'month', month: bestMonth });

  const totalCompletions = months.reduce((sum, month) => sum + month.completed, 0);
  const totalEligibleScheduled = months.reduce((sum, month) => sum + month.scheduled, 0);
  return { year, days, months, bestMonth, totalCompletions, totalEligibleScheduled, longestYearStreak,
    annualAdherencePct: adherencePercent(months.reduce((sum, month) => sum + month.contribution, 0), totalEligibleScheduled),
    perfectDaysCount: months.reduce((sum, month) => sum + month.perfectDays, 0),
    strongestQuarter: quarter && { quarter: quarter.quarter, completed: quarter.completed,
      scheduled: quarter.scheduled, adherencePct: percent(quarter) },
    topHabitsByYearCompletions, impactTiles, milestones };
}

export type YearAnalytics = ReturnType<typeof computeYearAnalytics>;

export function buildJournalEntries(
  notes: DayNotesMap, habits: Habit[], logs: HabitLogsMap, excuses: HabitExcusesMap, todayKey: string, habitProgress: HabitProgressMap = {},
) {
  return Object.entries(notes).filter(([dateKey, text]) => dateKey <= todayKey && text.trim())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([dateKey, text]) => {
      const { completedHabits, uncompletedHabits, progressByHabit, percentage } = computeDaySnapshot(habits, logs, dateKey, excuses, habitProgress);
      const recordedHabits = [...completedHabits, ...uncompletedHabits].flatMap(habit => {
        const entry = progressByHabit[habit.id];
        return entry.count > 0 ? [{ habit, entry }] : [];
      });
      return { dateKey, text, completedHabits, recordedHabits, percentage, completed: completedHabits.length,
        scheduled: completedHabits.length + uncompletedHabits.length };
    });
}
