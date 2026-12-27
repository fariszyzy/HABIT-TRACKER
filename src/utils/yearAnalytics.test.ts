import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Habit } from '../types/habit';
import { addDays, makeLogKey } from './habitEngine';
import { buildJournalEntries, computeYearAnalytics } from './yearAnalytics';

const habit: Habit = {
  id: 'read', title: 'قراءة', note: '', habitType: 'build', icon: 'book', color: '#0F8A5F',
  cadenceType: 'daily', everyOtherOffset: 0, weekdays: [], intervalDays: 2,
  durationType: 'infinite', startDate: '2024-01-01', endDate: '', reminderTime: '', archived: false, order: 0,
};
const entries = (id: string, ...dates: string[]) => Object.fromEntries(dates.map(date => [makeLogKey(id, date), true]));

test('year analytics uses the exact Gregorian calendar and returns a calm empty-year result', () => {
  const leap = computeYearAnalytics(2024, [], {}, {}, '2026-12-27');
  const normal = computeYearAnalytics(2026, [], {}, {}, '2026-12-27');
  assert.equal(leap.days.length, 366);
  assert.equal(normal.days.length, 365);
  assert.equal(leap.days.find(day => day.dateKey === '2024-02-29')?.state, 'unscheduled');
  assert.equal(normal.days.some(day => day.dateKey.endsWith('02-29')), false);
  assert.equal(new Set(leap.days.map(day => day.dateKey)).size, 366);
  assert.equal(normal.months.length, 12);
  assert.equal(normal.months[11].isCurrent, true);
  assert.equal(normal.bestMonth, null);
  assert.equal(normal.annualAdherencePct, null);
  assert.equal(normal.strongestQuarter, null);
  assert.equal(normal.longestYearStreak, null);
  assert.deepEqual(normal.milestones, []);
  assert.deepEqual(normal.impactTiles, [{ kind: 'challenges', count: 0 }]);
});

test('annual adherence is weighted and counts perfect days, excluding excuses and future records', () => {
  const first = { ...habit, startDate: '2026-01-31' };
  const second = { ...habit, id: 'water', startDate: '2026-02-01' };
  const logs = { ...entries(first.id, '2026-01-31', '2026-02-04'), ...entries(second.id, '2026-02-01') };
  const excuses = { ...entries(first.id, '2026-02-02'), ...entries(second.id, '2026-02-02') };
  const result = computeYearAnalytics(2026, [first, second], logs, excuses, '2026-02-03');
  assert.equal(result.months[0].adherencePct, 100);
  assert.equal(result.months[1].adherencePct, 25);
  assert.equal(result.totalCompletions, 2);
  assert.equal(result.totalEligibleScheduled, 5);
  assert.equal(result.annualAdherencePct, 40);
  assert.equal(result.perfectDaysCount, 1);
  assert.equal(result.days.find(day => day.dateKey === '2026-02-01')?.intensity, 2);
  assert.equal(result.days.find(day => day.dateKey === '2026-02-02')?.state, 'excused-only');
  assert.equal(result.days.find(day => day.dateKey === '2026-02-03')?.state, 'today');
  assert.equal(result.days.find(day => day.dateKey === '2026-02-04')?.state, 'future');
  assert.match(result.days.find(day => day.dateKey === '2026-01-31')!.tooltip, /يناير 2026.*يوم مثالي/);
});

test('streaks bridge rest and excuses, break on eligible misses, and stay inside the year', () => {
  const scheduled = { ...habit, startDate: '2025-12-27', cadenceType: 'every_n_days' as const };
  const logs = entries(habit.id, '2025-12-27', '2025-12-29', '2025-12-31', '2026-01-02', '2026-01-06', '2026-01-10');
  const result = computeYearAnalytics(2026, [scheduled], logs, entries(habit.id, '2026-01-04'), '2026-01-10');
  assert.deepEqual(result.longestYearStreak, { habit: scheduled, count: 2, endDate: '2026-01-06', monthIndex: 0 });
  const full = entries(habit.id, ...Array.from({ length: 368 }, (_, i) => addDays('2023-12-31', i)));
  const leap = computeYearAnalytics(2024, [{ ...habit, startDate: '2023-12-31' }], full, {}, '2025-01-01');
  assert.equal(leap.longestYearStreak?.count, 366);
  assert.equal(leap.longestYearStreak?.endDate, '2024-12-31');
});

test('ranks months and quarters from real eligible ratios and derives the impact and milestones', () => {
  const jan = { ...habit, startDate: '2026-01-01', endDate: '2026-01-10', durationType: 'custom' as const };
  const april = { ...jan, id: 'walk', title: 'مشي', startDate: '2026-04-01', endDate: '2026-04-02' };
  const archived = { ...april, id: 'archived', archived: true };
  const future = { ...april, id: 'future', startDate: '2026-11-25', endDate: '2026-11-29' };
  const logs = {
    ...entries(jan.id, '2026-01-01', '2026-01-03', '2026-01-04'),
    ...entries(april.id, '2026-04-01', '2026-04-02'),
    ...entries(archived.id, '2026-04-01'),
  };
  const result = computeYearAnalytics(2026, [jan, april, archived, future], logs, {}, '2026-11-24');
  assert.equal(result.bestMonth?.name, 'أبريل');
  assert.equal(result.bestMonth?.isBest, true);
  assert.deepEqual(result.strongestQuarter, { quarter: 2, completed: 2, scheduled: 2, adherencePct: 100 });
  assert.deepEqual(result.topHabitsByYearCompletions, [{ habit: jan, count: 3 }, { habit: april, count: 2 }]);
  assert.deepEqual(result.impactTiles, [
    { kind: 'habit', habit: jan, count: 3 }, { kind: 'habit', habit: april, count: 2 },
    { kind: 'challenges', count: 2 },
  ]);
  assert.deepEqual(result.milestones, [
    { kind: 'challenge', habit: april, dateKey: '2026-04-02' },
    { kind: 'streak', habit: jan, count: 2, endDate: '2026-01-04', monthIndex: 0 },
    { kind: 'month', month: result.bestMonth },
  ]);
});

test('journal joins saved dates in descending order with eligible scores and real habit colors', () => {
  const notes = { '2024-02-29': 'أول يوم', '2024-03-01': 'اليوم التالي', '2024-03-02': ' ', '2025-01-01': 'قادم' };
  const rows = buildJournalEntries(notes, [habit], entries(habit.id, '2024-02-29'),
    entries(habit.id, '2024-03-01'), '2024-03-02');
  assert.deepEqual(rows.map(row => [row.dateKey, row.text, row.completed, row.scheduled]), [
    ['2024-03-01', 'اليوم التالي', 0, 0], ['2024-02-29', 'أول يوم', 1, 1],
  ]);
  assert.equal(rows[1].completedHabits[0].color, habit.color);
});
