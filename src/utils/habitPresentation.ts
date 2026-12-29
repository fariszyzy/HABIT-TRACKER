import { selectSmleQueue } from './smlePresentation';
import type { CellStatus, Habit, HabitExcusesMap, HabitLogsMap, HabitProgressMap } from '../types/habit';
import type { LectureTopic } from '../types/smle';
import { computeHabitDurationProgress } from './habitEngine';

export interface HaloCell {
  status: CellStatus;
  isFuture: boolean;
  ratio?: number;
}

type HaloKind = 'daily' | 'skip';

export interface HabitHalo {
  before: HaloKind | null;
  after: HaloKind | null;
  position: 'start' | 'middle' | 'end' | null;
  bridgedRest: boolean;
  bridgedExcuse: boolean;
}

/** Runs have completed endpoints. Only elapsed rest and excused dates can join them. */
export function computeHabitHaloRuns(cells: readonly HaloCell[]): HabitHalo[] {
  const runs = cells.map((): HabitHalo => ({
    before: null, after: null, position: null, bridgedRest: false, bridgedExcuse: false,
  }));
  let previousCompletion = -1;
  cells.forEach(({ status, isFuture, ratio = 0 }, index) => {
    const qualifies = status === 'completed' || (isPendingHabitCell(status) && ratio >= .5);
    if (isFuture || (!qualifies && status !== 'rest' && status !== 'excused')) {
      previousCompletion = -1;
      return;
    }
    if (!qualifies) return;
    if (previousCompletion >= 0) {
      const kind = index === previousCompletion + 1 ? 'daily' : 'skip';
      for (let day = previousCompletion; day < index; day++) {
        runs[day].after = kind;
        runs[day + 1].before = kind;
        runs[day].bridgedRest = cells[day].status === 'rest';
        runs[day].bridgedExcuse = cells[day].status === 'excused';
      }
    }
    previousCompletion = index;
  });
  for (const run of runs) {
    if (run.before) run.position = run.after ? 'middle' : 'end';
    else if (run.after) run.position = 'start';
  }
  return runs;
}

export function getFiniteHabitPill(
  habit: Habit, logs: HabitLogsMap, todayKey: string, excuses: HabitExcusesMap = {}, habitProgress?: HabitProgressMap,
) {
  if (!habit.endDate) return null;
  const progress = computeHabitDurationProgress(habit, logs, todayKey, excuses, habitProgress);
  if (progress.state !== 'active' || progress.daysRemaining === null) return null;
  return { daysRemaining: progress.daysRemaining, urgent: progress.daysRemaining <= 1 };
}

export function buildSmlePreviewQueue(
  lectures: LectureTopic[], todayKey: string, retrievedToday: number, dailyLectureGoal: number,
) {
  return {
    items: selectSmleQueue(lectures, todayKey).due.slice(0, 3), done: retrievedToday, goal: dailyLectureGoal,
    goalReached: retrievedToday >= dailyLectureGoal,
  };
}

export type SmlePreviewQueue = ReturnType<typeof buildSmlePreviewQueue>;
export type HabitSort = 'priority' | 'rate' | 'freq';
export type HabitFilter = 'all' | 'scheduled' | 'build' | 'quit';

export function isPendingHabitCell(status: CellStatus) {
  return status === 'due_today' || status === 'missed';
}
