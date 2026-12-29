import { createDayJournalDrafts, type DayJournalSource } from './DayJournalEditor';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { HabitDayFolio } from './habits/HabitDayFolio';
import { HabitFocusList } from './habits/HabitFocusList';
import { HabitHaloStrip } from './habits/HabitHaloStrip';
import { HabitDrawer } from './HabitDrawer';
import { DayDetailDrawer } from './DayDetailDrawer';
import { allowsCelebration } from './ui/CelebrationOverlay';
import { JournalLog } from './timeline/JournalLog';
import { habitCelebration, subscribeCelebrations, celebrate } from '../utils/celebration';
import { loadCelebrationPreference, CELEBRATION_STORAGE_KEY } from '../hooks/useCelebrationPreference';
import { computeDaySnapshot, computeElapsedWeekStats, computeHabitLongestStreak, computeHabitStreak, computeMonthlyAnalytics, getWeekStartKey, makeLogKey } from '../utils/habitEngine';
import { getHabitDayProgress } from '../utils/habitProgress';
import { computeYearAnalytics } from '../utils/yearAnalytics';
import { buildEqaaStatePayload, mergeEqaaStatePayloads, normalizeRemotePayload, payloadToSnapshot, type EqaaLocalSnapshot } from '../lib/eqaaDriveSync';
import type { Habit, HabitProgressMap } from '../types/habit';
import { SMLE_LINKED_HABIT_ID } from '../types/smle';

const today = '2026-01-06';
const yesterday = '2026-01-05';
const sunday = '2026-01-04';
const key = (id: string, date = today) => makeLogKey(id, date);
const habit = (id: string, dailyTarget?: number, startDate = today): Habit => ({
  id, title: id, dailyTarget, habitType: 'build', cadenceType: 'daily', durationType: 'infinite',
  startDate, endDate: '', archived: false, order: 0, weekdays: [], intervalDays: 2,
  everyOtherOffset: 0, note: '', reminderTime: '', icon: 'target', color: '#2557D6',
});
const noop = () => {};
const save = async () => {};
const journal: DayJournalSource = { scope: 'local', ready: true, notes: {},
  save: async () => ({ ok: true }), drafts: createDayJournalDrafts() };

test('1/5 + 1/1 + 2/4 contributes 1.7 across daily, elapsed week, month and year', () => {
  const habits = [habit('Water', 5), habit('Exercise'), habit('Reading', 4)];
  const logs = { [key('Exercise')]: true };
  const progress = { [key('Water')]: { count: 1, target: 5 }, [key('Reading')]: { count: 2, target: 4 } };
  const day = computeDaySnapshot(habits, logs, today, {}, progress);
  const week = computeElapsedWeekStats(habits, logs, getWeekStartKey(today), today, {}, progress);
  const month = computeMonthlyAnalytics(habits, logs, {}, 2026, 0, today, progress);
  const year = computeYearAnalytics(2026, habits, logs, {}, today, progress);
  assert.equal(day.contribution, 1.7);
  assert.ok(Math.abs(day.contribution * 100 / 3 - 56.6666666667) < 1e-9);
  assert.deepEqual([day.percentage, week.todayPercentage, week.elapsedPercentage, month.monthPercentage, year.annualAdherencePct],
    [57, 57, 57, 57, 57]);
  assert.deepEqual([day.completedHabits.length, week.elapsedCompleted, month.totalCompleted, year.totalCompletions, year.perfectDaysCount], [1, 1, 1, 1, 0]);
  const folio = renderToStaticMarkup(<HabitDayFolio week={week} selected={today} today={today} habits={habits}
    upcoming={[]} journal={journal} journalActive={false} onInspect={noop} onEdit={noop} />);
  assert.match(folio, /١ من ٣ مكتملة/);
  assert.match(folio, /57%/);
  const focus = renderToStaticMarkup(<HabitFocusList habits={habits} logs={logs} excuses={{}}
    today={today} habitProgress={progress} onAdjust={noop} onToggle={noop} onClose={noop} />);
  assert.match(focus, /57%/);
  assert.match(focus, /aria-valuemax="5" aria-valuenow="1"/);
  assert.match(focus, /data-state="qualified"/);
  const detail = renderToStaticMarkup(<DayDetailDrawer dateKey={today} todayKey={today} habits={habits}
    logs={logs} excuses={{}} habitProgress={progress} logNotes={{}} journal={journal} onClose={noop}
    onAdjust={noop} onToggleDay={noop} onToggleExcused={noop} onSaveHabitLogNote={save} />);
  assert.match(detail, /57%/);
  assert.match(detail, /habit-decrement-Water/);
});

test('50% and 60% connect halo endpoints across freeze while 40% only preserves a streak today', () => {
  const water = habit('Water', 5, sunday);
  const progress: HabitProgressMap = {
    [key('Water', sunday)]: { count: 3, target: 5 }, [key('Water')]: { count: 1, target: 2 },
  };
  const excuses = { [key('Water', yesterday)]: true };
  const week = computeElapsedWeekStats([water], {}, sunday, today, excuses, progress);
  assert.equal(week.elapsedPercentage, 55);
  assert.equal(week.todayPercentage, 50);
  assert.equal(computeMonthlyAnalytics([water], {}, excuses, 2026, 0, today, progress).monthPercentage, 55);
  assert.equal(computeYearAnalytics(2026, [water], {}, excuses, today, progress).annualAdherencePct, 55);
  assert.equal(computeHabitStreak(water, {}, today, excuses, progress), 2);
  assert.deepEqual(computeHabitLongestStreak(water, {}, today, excuses, progress), { longestStreak: 2, totalCompleted: 0 });
  const halo = renderToStaticMarkup(<HabitHaloStrip habit={water} week={week} selected={today} onToggle={noop} />);
  assert.match(halo, /data-progress="qualified"[^>]*data-halo="start"/);
  assert.match(halo, /data-bridged-excuse="true"/);
  assert.match(halo, /data-progress="qualified"[^>]*data-halo="end"/);
  assert.equal((halo.match(/class="eq-h-halo-(?:before|after) skip"/g) ?? []).length, 4);
  progress[key('Water')] = { count: 2, target: 5 };
  assert.equal(computeDaySnapshot([water], {}, today, excuses, progress).percentage, 40);
  assert.equal(computeHabitStreak(water, {}, today, excuses, progress), 1);
  assert.equal(computeHabitStreak(water, {}, '2026-01-07', excuses, progress), 0);
});

test('Drive preserves target snapshots and zeroes across JSON and stale merges', () => {
  const water = habit('Water', 9, yesterday);
  const logKey = key('Water', yesterday);
  const at = '2026-01-06T00:00:00.000Z';
  const later = '2026-01-06T00:00:01.000Z';
  const legacy: EqaaLocalSnapshot = { habits: [water], logs: { [logKey]: true }, excuses: {},
    logNotes: {}, dayNotes: {}, smleLectures: [], smleSettings: null };
  const old = buildEqaaStatePayload(legacy, undefined, 'legacy', at);
  delete old.habitProgress;
  const oldSnapshot = payloadToSnapshot(normalizeRemotePayload(old)!);
  assert.deepEqual(getHabitDayProgress(water, yesterday, oldSnapshot.logs), { count: 9, target: 9 });
  assert.deepEqual(getHabitDayProgress(water, today, oldSnapshot.logs), { count: 0, target: 9 });
  const partial = buildEqaaStatePayload({ ...legacy, logs: {}, habitProgress: { [logKey]: { count: 3, target: 5 } } }, undefined, 'a', later);
  const roundTrip = payloadToSnapshot(normalizeRemotePayload(JSON.parse(JSON.stringify(partial)))!);
  assert.equal(roundTrip.habits[0].dailyTarget, 9);
  assert.deepEqual(roundTrip.habitProgress?.[logKey], { count: 3, target: 5 });
  assert.equal(computeDaySnapshot([water], roundTrip.logs, yesterday, {}, roundTrip.habitProgress).percentage, 60);
  assert.equal(roundTrip.logs[logKey], undefined);
  const zero = buildEqaaStatePayload({ ...legacy, logs: {}, habitProgress: { [logKey]: { count: 0, target: 5 } } }, undefined, 'a', '2026-01-06T00:00:02.000Z');
  for (const stale of [old, partial]) {
    const merged = payloadToSnapshot(mergeEqaaStatePayloads(stale, zero));
    assert.deepEqual(merged.habitProgress?.[logKey], { count: 0, target: 5 });
    assert.equal(merged.logs[logKey], undefined);
  }
  const frozenAt = '2026-01-06T00:00:03.000Z';
  const frozen = buildEqaaStatePayload({ ...legacy, logs: {}, excuses: { [logKey]: true } },
    { tombstones: { habitProgress: { [logKey]: frozenAt }, logs: { [logKey]: frozenAt } } }, 'a', frozenAt);
  const frozenDay = payloadToSnapshot(mergeEqaaStatePayloads(frozen, partial));
  assert.equal(frozenDay.excuses[logKey], true);
  assert.equal(frozenDay.habitProgress?.[logKey], undefined);
  assert.equal(frozenDay.logs[logKey], undefined);
});

test('Quit and linked SMLE stay binary, and the journal renders colored partial progress', () => {
  const quit = { ...habit('Quit', 5), habitType: 'quit' as const };
  const smle = habit(SMLE_LINKED_HABIT_ID, 5);
  for (const editingHabit of [quit, smle]) {
    assert.equal(getHabitDayProgress(editingHabit, today, {}).target, 1);
    assert.doesNotMatch(renderToStaticMarkup(<HabitDrawer open editingHabit={editingHabit} todayKey={today}
      onSave={save} onClose={noop} />), /habit-daily-target/);
  }
  const water = habit('Water', 5, yesterday);
  const html = renderToStaticMarkup(<JournalLog habits={[water]} logs={{}} excuses={{}} todayKey={today} monthKey="2026-01"
    habitProgress={{ [key(water.id, yesterday)]: { target: 5, count: 3 } }} onInspectDay={noop}
    source={{ ...journal, notes: { [yesterday]: 'Journal' } }} />);
  assert.match(html, /Water · ٣ \/ ٥/);
  assert.match(html, /--eq-tl-habit-color:#2557D6/);
  assert.match(html, /60%/);
});

test('celebration tiers require forward live progress, and preference and motion gate animation', () => {
  assert.equal(habitCelebration(true, 0, 1, 5, false), 'increment');
  assert.equal(habitCelebration(true, 4, 5, 5, false), 'habit-complete');
  assert.equal(habitCelebration(true, 0, 1, 1, false), 'habit-complete');
  assert.equal(habitCelebration(true, 4, 5, 5, true), 'all-done');
  assert.equal(habitCelebration(true, 5, 4, 5, false), null);
  assert.equal(habitCelebration(true, 5, 5, 5, false), null);
  assert.equal(habitCelebration(false, 4, 5, 5, true), null);
  const events: unknown[] = [];
  const unsubscribe = subscribeCelebrations(event => events.push(event));
  celebrate('smle-goal', '#0F8A5F');
  unsubscribe();
  assert.deepEqual(events, [{ tier: 'smle-goal', color: '#0F8A5F' }]);
  assert.equal(loadCelebrationPreference(undefined), true);
  const storage = { getItem: (key: string) => key === CELEBRATION_STORAGE_KEY ? 'off' : null } as Storage;
  assert.equal(allowsCelebration(loadCelebrationPreference(storage), false), false);
  assert.equal(allowsCelebration(true, true), false);
  assert.equal(allowsCelebration(true, false), true);
});
