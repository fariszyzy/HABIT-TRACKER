import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNewFsrsState } from '../lib/fsrs';
import type { CellStatus, Habit } from '../types/habit';
import type { LectureTopic } from '../types/smle';
import { addDays, computeElapsedWeekStats, getWeekStartKey, makeLogKey } from './habitEngine';
import { buildSmlePreviewQueue, computeHabitHaloRuns, getFiniteHabitPill } from './habitPresentation';
import { createDeterministicSeedData } from './seedData';

const TODAY = '2026-12-23';
const elapsed = (...statuses: CellStatus[]) => statuses.map(status => ({ status, isFuture: false }));
const positions = (runs: ReturnType<typeof computeHabitHaloRuns>) => runs.map(run => run.position);

test('three consecutive completions form a solid start, middle and end', () => {
  const runs = computeHabitHaloRuns(elapsed('completed', 'completed', 'completed'));
  assert.deepEqual(positions(runs), ['start', 'middle', 'end']);
  assert.deepEqual(runs.map(run => [run.before, run.after]), [[null, 'daily'], ['daily', 'daily'], ['daily', null]]);
});

test('every-other-day completion joins across rest and identifies just the bridged dates', () => {
  const runs = computeHabitHaloRuns(elapsed('rest', 'completed', 'rest', 'completed', 'rest', 'completed', 'rest'));
  assert.deepEqual(positions(runs), [null, 'start', 'middle', 'middle', 'middle', 'end', null]);
  assert.deepEqual(runs.map(run => run.bridgedRest), [false, false, true, false, true, false, false]);
  assert.equal(runs[2].before, 'skip');
  assert.equal(runs[2].after, 'skip');
});

test('excused dates freeze a streak and stay distinct from completed and rest', () => {
  const runs = computeHabitHaloRuns(elapsed('completed', 'excused', 'completed', 'completed'));
  assert.deepEqual(runs[1], { before: 'skip', after: 'skip', position: 'middle', bridgedExcuse: true, bridgedRest: false });
  assert.equal(runs[2].before, 'skip');
  assert.equal(runs[2].after, 'daily');
});

test('a missing scheduled date breaks a run across surrounding rest dates', () => {
  const runs = computeHabitHaloRuns(elapsed('completed', 'rest', 'missed', 'rest', 'completed', 'completed'));
  assert.deepEqual(positions(runs), [null, null, null, null, 'start', 'end']);
});

test('active-duration boundaries and upcoming dates never join runs, including a future log', () => {
  const seed = createDeterministicSeedData(TODAY);
  const base: Habit = { ...seed.habits[0], cadenceType: 'daily', startDate: '2026-12-21', endDate: '2026-12-24' };
  const logs = Object.fromEntries(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-24', '2026-12-25']
    .map(day => [makeLogKey(base.id, day), true]));
  const upcoming = { ...base, id: 'upcoming', startDate: '2026-12-24', endDate: '' };
  const stats = computeElapsedWeekStats([base, upcoming], logs, getWeekStartKey(TODAY), TODAY);
  const cells = (id: string) => stats.days.map(day => ({ status: stats.perHabit[id].cells[day.dateKey], isFuture: day.isFuture }));
  assert.deepEqual(positions(computeHabitHaloRuns(cells(base.id))), [null, 'start', 'end', null, null, null, null]);
  assert.ok(computeHabitHaloRuns(cells(upcoming.id)).every(run => run.position === null));
  const futureBreak = computeHabitHaloRuns([...elapsed('completed'), { status: 'rest', isFuture: true }, ...elapsed('completed')]);
  assert.deepEqual(positions(futureBreak), [null, null, null]);
  assert.equal(stats.elapsedScheduled, 3);
  assert.equal(stats.elapsedPercentage, 67);
});

test('finite habit urgency uses inclusive remaining days from the engine', () => {
  const base = { ...createDeterministicSeedData(TODAY).habits[0], startDate: addDays(TODAY, -2) };
  assert.deepEqual(getFiniteHabitPill({ ...base, endDate: TODAY }, {}, TODAY), { daysRemaining: 1, urgent: true });
  assert.deepEqual(getFiniteHabitPill({ ...base, endDate: addDays(TODAY, 1) }, {}, TODAY), { daysRemaining: 2, urgent: false });
  assert.equal(getFiniteHabitPill({ ...base, endDate: addDays(TODAY, -1) }, {}, TODAY), null);
  assert.equal(getFiniteHabitPill({ ...base, endDate: '' }, {}, TODAY), null);
  assert.equal(getFiniteHabitPill({ ...base, startDate: addDays(TODAY, 1), endDate: addDays(TODAY, 3) }, {}, TODAY), null);
});

test('SMLE preview prioritizes live due dates with FSRS retention, excludes todays reviews and tracks goal', () => {
  const lecture = (id: string, due: number, reviewed?: number): LectureTopic => ({
    id, title: id, specialty: 'Other', highYieldNotes: '', resourceLink: '', createdAtKey: TODAY, reviewHistory: [],
    fsrs: {
      ...createNewFsrsState(TODAY), due: addDays(TODAY, due),
      ...(reviewed !== undefined && { last_review: addDays(TODAY, reviewed), state: 'review', stability: 4, reps: 1 }),
    },
  });
  const newItem = lecture('New', 0);
  const today = lecture('Today', 0, -8);
  const overdue = lecture('Overdue', -1, -7);
  const fadingLater = lecture('Future', 1, -50);
  const reviewed = lecture('Retrieved', 0, 0);
  const history = { ...lecture('Retrieved in history', -1, -5), reviewHistory: [
    { date: TODAY, rating: 3 as const, mode: 'blurt' as const, retrievabilityAtReview: 65 },
  ] };
  const queue = buildSmlePreviewQueue([history, newItem, today, fadingLater, overdue, reviewed], TODAY, 2, 3);
  assert.deepEqual(queue.items.map(item => [item.lecture.id, item.status]), [
    ['Overdue', 'overdue'], ['Today', 'due'], ['New', 'new'],
  ]);
  assert.equal(typeof queue.items[0].retrievabilityPct, 'number');
  assert.equal(queue.items[2].retrievabilityPct, null);
  assert.equal(queue.done, 2);
  assert.equal(queue.goal, 3);
  assert.equal(queue.goalReached, false);
  assert.equal(buildSmlePreviewQueue([], TODAY, 3, 3).goalReached, true);
});
