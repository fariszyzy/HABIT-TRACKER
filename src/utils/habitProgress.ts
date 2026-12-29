import { HABIT_CONSTRAINTS, type Habit, type HabitDayProgress, type HabitExcusesMap, type HabitLogsMap, type HabitProgressMap } from '../types/habit';
import { SMLE_LINKED_HABIT_ID } from '../types/smle';

export function isDailyTarget(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= HABIT_CONSTRAINTS.maxDailyTarget;
}

export function isBinaryHabit(habit: Pick<Habit, 'habitType'> & { id?: string }, linkedId = SMLE_LINKED_HABIT_ID) {
  return habit.habitType === 'quit' || habit.id === SMLE_LINKED_HABIT_ID || habit.id === linkedId;
}

export function getDailyTarget(habit: Pick<Habit, 'habitType' | 'dailyTarget'> & { id?: string }, linkedId?: string): number {
  return !isBinaryHabit(habit, linkedId) && isDailyTarget(habit.dailyTarget) ? habit.dailyTarget : 1;
}

export function isHabitDayKey(key: string) {
  if (!/^[\w-]+_\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const dateKey = key.slice(-10);
  const date = new Date(dateKey);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === dateKey;
}

export function normalizeDayProgress(raw: unknown, binary = false): HabitDayProgress | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { count, target } = raw as Partial<HabitDayProgress>;
  if (!isDailyTarget(target) || typeof count !== 'number' || !Number.isInteger(count) || count < 0) return undefined;
  return binary ? { count: Number(count >= target), target: 1 } : { count: Math.min(count, target), target };
}

export function normalizeProgressMap(raw: unknown, habits: Habit[], linkedId?: string): HabitProgressMap {
  if (!raw || typeof raw !== 'object') return {};
  const byId = new Map(habits.map(habit => [habit.id, habit]));
  const result: HabitProgressMap = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!isHabitDayKey(key)) continue;
    const habit = byId.get(key.slice(0, -11));
    if (!habit) continue;
    const entry = normalizeDayProgress(value, isBinaryHabit(habit, linkedId));
    if (entry) result[key] = entry;
  }
  return result;
}

export function normalizeHabitDays(habits: Habit[], logs: HabitLogsMap, excuses: HabitExcusesMap, raw: unknown, linkedId?: string) {
  const habitProgress = normalizeProgressMap(raw, habits, linkedId);
  const cleanLogs = Object.fromEntries(Object.entries(logs).filter(([, value]) => value === true));
  const cleanExcuses = Object.fromEntries(Object.entries(excuses).filter(([, value]) => value === true));
  for (const [key, entry] of Object.entries(habitProgress)) {
    if (cleanExcuses[key]) delete habitProgress[key];
    if (!cleanExcuses[key] && entry.count >= entry.target) cleanLogs[key] = true;
    else delete cleanLogs[key];
  }
  for (const key of Object.keys(cleanLogs)) delete cleanExcuses[key];
  return { logs: cleanLogs, excuses: cleanExcuses, habitProgress };
}

export function getHabitDayProgress(habit: Habit, dateKey: string, logs: HabitLogsMap, progress: HabitProgressMap = {}): HabitDayProgress {
  const key = `${habit.id}_${dateKey}`;
  const target = getDailyTarget(habit);
  return progress[key] ?? { count: logs[key] === true ? target : 0, target };
}

export function progressRatio({ count, target }: HabitDayProgress): number {
  return Math.min(count / target, 1);
}

/** Keep the existing whole-percent display and reserve 100% for full completion. */
export function adherencePercent(contribution: number, eligible: number): number | null {
  if (!eligible) return null;
  return contribution === eligible ? 100 : Math.min(99, Math.round(100 * contribution / eligible));
}
