import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  applyOptimisticLogOverrides,
  computeDaySnapshot,
  computeElapsedWeekStats,
  computeHabitDurationProgress,
  computeHabitLongestStreak,
  computeHabitStreak,
  computeMonthlyAnalytics,
  formatArabicWeekRange,
  getWeekStartKey,
  isHabitActiveOnDate,
  isHabitScheduledOnDate,
  makeLogKey,
  sanitizeHabitInput,
  validateHabitFormInput,
} from './habitEngine';
import {
  formatCompletedRatioSentence,
  formatConsecutiveDays,
  formatDaysCount,
  formatHabitsCount,
  formatLocalHabitsCount,
  formatLoggedAchievements,
  formatRemainingDays,
  formatScheduledRatioPhrase,
  formatStartsInDays,
} from './arabicGrammar';
import { Habit, HabitExcusesMap, HabitLogsMap } from '../types/habit';

function makeHabit(overrides: Partial<Habit>): Habit {
  return {
    id: 'h1',
    title: 'الذهاب للنادي',
    note: '',
    habitType: 'build',
    icon: 'dumbbell',
    color: '#E0432C',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 2, 4, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: '2026-12-01',
    endDate: '',
    reminderTime: '',
    archived: false,
    order: 0,
    ...overrides,
  };
}

test('week starts on Sunday for Arabic calendar', () => {
  assert.equal(getWeekStartKey('2026-12-20'), '2026-12-20');
  assert.equal(getWeekStartKey('2026-12-22'), '2026-12-20');
  assert.equal(getWeekStartKey('2026-12-26'), '2026-12-20');
});

test('every_other_day offset 0 schedules 4 days/week: Sun, Tue, Thu, Sat', () => {
  const gym = makeHabit({ cadenceType: 'every_other_day', everyOtherOffset: 0 });
  const weekStart = '2026-12-20';
  const scheduledFlags = Array.from({ length: 7 }, (_, i) =>
    isHabitScheduledOnDate(gym, addDays(weekStart, i))
  );
  assert.deepEqual(scheduledFlags, [true, false, true, false, true, false, true]);
  assert.equal(scheduledFlags.filter(Boolean).length, 4);
});

test('elapsed-week percentage on Sunday is 100% when Sunday habits are done (future days ignored)', () => {
  const weekStart = '2026-12-20';
  const todaySunday = '2026-12-20';

  const habits = [
    makeHabit({ id: 'gym', cadenceType: 'every_other_day', everyOtherOffset: 0 }),
    makeHabit({ id: 'read', cadenceType: 'daily' }),
  ];

  const logs: HabitLogsMap = {
    [makeLogKey('gym', '2026-12-20')]: true,
    [makeLogKey('read', '2026-12-20')]: true,
  };

  const stats = computeElapsedWeekStats(habits, logs, weekStart, todaySunday);
  assert.equal(stats.elapsedDaysCount, 1);
  assert.equal(stats.elapsedScheduled, 2);
  assert.equal(stats.elapsedCompleted, 2);
  assert.equal(stats.elapsedPercentage, 100);
});

test('elapsed-week percentage on Monday ignores Gym skip day and future Tue-Sat', () => {
  const weekStart = '2026-12-20';
  const todayMonday = '2026-12-21';

  const habits = [
    makeHabit({ id: 'gym', cadenceType: 'every_other_day', everyOtherOffset: 0 }),
    makeHabit({ id: 'read', cadenceType: 'daily' }),
  ];

  const logs: HabitLogsMap = {
    [makeLogKey('gym', '2026-12-20')]: true,
    [makeLogKey('read', '2026-12-20')]: true,
    [makeLogKey('read', '2026-12-21')]: true,
  };

  const stats = computeElapsedWeekStats(habits, logs, weekStart, todayMonday);
  assert.equal(stats.elapsedScheduled, 3);
  assert.equal(stats.elapsedCompleted, 3);
  assert.equal(stats.elapsedPercentage, 100);
});

test('future project habit starting in 30 days does not affect current week denominator', () => {
  const weekStart = '2026-12-20';
  const today = '2026-12-22';

  const activeHabit = makeHabit({ id: 'daily1', cadenceType: 'daily', startDate: '2026-12-01' });
  const futureProject = makeHabit({
    id: 'proj1',
    title: 'مشروع بعد شهر',
    cadenceType: 'daily',
    durationType: 'custom',
    startDate: '2027-01-21',
    endDate: '2027-02-20',
  });

  assert.equal(isHabitActiveOnDate(futureProject, today), false);
  const logs: HabitLogsMap = {
    [makeLogKey('daily1', '2026-12-20')]: true,
    [makeLogKey('daily1', '2026-12-21')]: true,
    [makeLogKey('daily1', '2026-12-22')]: true,
  };

  const stats = computeElapsedWeekStats([activeHabit, futureProject], logs, weekStart, today);
  assert.equal(stats.elapsedPercentage, 100);
  const projProgress = computeHabitDurationProgress(futureProject, logs, today);
  assert.equal(projProgress.state, 'upcoming');
  assert.equal(projProgress.daysUntilStart, 30);
});

test('excused freeze day excludes scheduled day from elapsed denominator and preserves streaks', () => {
  const weekStart = '2026-12-20';
  const today = '2026-12-22'; // Tue
  const daily = makeHabit({ id: 'read', cadenceType: 'daily', startDate: '2026-12-19' });

  const logs: HabitLogsMap = {
    [makeLogKey('read', '2026-12-19')]: true,
    [makeLogKey('read', '2026-12-20')]: true,
    // 2026-12-21 is excused (sick/travel)
    [makeLogKey('read', '2026-12-22')]: true,
  };
  const excuses: HabitExcusesMap = {
    [makeLogKey('read', '2026-12-21')]: true,
  };

  const stats = computeElapsedWeekStats([daily], logs, weekStart, today, excuses);
  assert.equal(stats.elapsedScheduled, 2); // Sun + Tue (Mon excused)
  assert.equal(stats.elapsedCompleted, 2);
  assert.equal(stats.elapsedPercentage, 100);
  assert.equal(stats.perHabit.read.cells['2026-12-21'], 'excused');
  assert.equal(stats.perHabit.read.elapsedExcused, 1);

  // Streak across Sat(done) -> Sun(done) -> Mon(excused) -> Tue(done) = 3 completed days without breaking
  assert.equal(computeHabitStreak(daily, logs, today, excuses), 3);
  const longest = computeHabitLongestStreak(daily, logs, today, excuses);
  assert.equal(longest.longestStreak, 3);
  assert.equal(longest.totalCompleted, 3);

  const mondaySnap = computeDaySnapshot([daily], logs, '2026-12-21', excuses);
  assert.equal(mondaySnap.excusedHabits.length, 1);
  assert.equal(mondaySnap.uncompletedHabits.length, 0);
  assert.equal(mondaySnap.percentage, null);
});

test('monthly analytics computes daily heatmap, best week, and streak summaries', () => {
  const habit = makeHabit({ id: 'read', cadenceType: 'daily', startDate: '2026-12-01' });
  const logs: HabitLogsMap = {
    [makeLogKey('read', '2026-12-18')]: true,
    [makeLogKey('read', '2026-12-19')]: true,
    [makeLogKey('read', '2026-12-20')]: true,
    [makeLogKey('read', '2026-12-21')]: true,
    [makeLogKey('read', '2026-12-22')]: true,
  };

  const analytics = computeMonthlyAnalytics([habit], logs, {}, 2026, 11, '2026-12-22');
  assert.equal(analytics.days.length, 31);
  assert.equal(analytics.totalCompleted, 5);
  assert.equal(analytics.totalScheduled, 22);
  assert.equal(analytics.monthPercentage, Math.round((5 / 22) * 100));
  assert.equal(analytics.bestWeekPercentage, 100);
  assert.equal(analytics.habitStreaks[0].currentStreak, 5);
  assert.equal(analytics.habitStreaks[0].longestStreak, 5);
});

test('authentic Arabic pluralization rules (العدد والمعدود) handle 0, 1, 2, 3..10, 11..99', () => {
  assert.equal(formatLoggedAchievements(0), 'لا توجد إنجازات مسجلة');
  assert.equal(formatLoggedAchievements(1), 'إنجاز واحد مسجل');
  assert.equal(formatLoggedAchievements(2), 'إنجازان مسجلان');
  assert.equal(formatLoggedAchievements(3), '3 إنجازات مسجلة');
  assert.equal(formatLoggedAchievements(10), '10 إنجازات مسجلة');
  assert.equal(formatLoggedAchievements(11), '11 إنجازاً مسجلاً');
  assert.equal(formatLoggedAchievements(24), '24 إنجازاً مسجلاً');

  assert.equal(formatDaysCount(1), 'يوم واحد');
  assert.equal(formatDaysCount(2), 'يومان');
  assert.equal(formatDaysCount(5), '5 أيام');
  assert.equal(formatDaysCount(15), '15 يوماً');

  assert.equal(formatRemainingDays(1), 'متبقي يوم واحد');
  assert.equal(formatRemainingDays(2), 'متبقي يومان');
  assert.equal(formatRemainingDays(7), 'متبقي 7 أيام');
  assert.equal(formatRemainingDays(14), 'متبقي 14 يوماً');

  assert.equal(formatStartsInDays(1), 'تبدأ غداً');
  assert.equal(formatStartsInDays(2), 'تبدأ بعد يومين');
  assert.equal(formatStartsInDays(5), 'تبدأ بعد 5 أيام');
  assert.equal(formatStartsInDays(30), 'تبدأ بعد 30 يوماً');

  assert.equal(formatConsecutiveDays(1), 'يوم واحد متتالي');
  assert.equal(formatConsecutiveDays(2), 'يومان متتاليان');
  assert.equal(formatConsecutiveDays(4), '4 أيام متتالية');
  assert.equal(formatConsecutiveDays(12), '12 يوماً متتالياً');

  assert.equal(formatHabitsCount(1), 'عادة واحدة');
  assert.equal(formatHabitsCount(2), 'عادتان');
  assert.equal(formatHabitsCount(4), '4 عادات');
  assert.equal(formatHabitsCount(12), '12 عادة');

  assert.equal(formatLocalHabitsCount(1), 'عادة واحدة محلية');
  assert.equal(formatLocalHabitsCount(2), 'عادتان محليتان');
  assert.equal(formatLocalHabitsCount(5), '5 عادات محلية');

  assert.equal(formatCompletedRatioSentence(1, 3), '1 من 3 عادات منجزة.');
  assert.equal(formatCompletedRatioSentence(2, 2), '2 من عادتين منجزتين.');
  assert.equal(formatCompletedRatioSentence(10, 13), '10 من 13 عادة منجزة.');
  assert.equal(formatScheduledRatioPhrase(1, 1), 'أنجزت العادة المجدولة لهذا اليوم');
  assert.equal(formatScheduledRatioPhrase(3, 5), 'أنجزت 3 من 5 عادات مجدولة');
});

test('quit habit streak and past-day snapshot accurately separate done, missed, and rest habits', () => {
  const gym = makeHabit({
    id: 'gym',
    cadenceType: 'every_other_day',
    everyOtherOffset: 0,
    habitType: 'build',
  });
  const quitSugar = makeHabit({
    id: 'sugar',
    title: 'قطع السكر',
    habitType: 'quit',
    icon: 'candy-off',
    cadenceType: 'daily',
    startDate: '2026-12-20',
  });

  const logs: HabitLogsMap = {
    [makeLogKey('gym', '2026-12-20')]: true,
    [makeLogKey('sugar', '2026-12-20')]: true,
    [makeLogKey('sugar', '2026-12-21')]: true,
  };

  // On Monday 2026-12-21: gym is rest, sugar is done -> 100%
  const mondaySnap = computeDaySnapshot([gym, quitSugar], logs, '2026-12-21');
  assert.equal(mondaySnap.completedHabits.length, 1);
  assert.equal(mondaySnap.uncompletedHabits.length, 0);
  assert.equal(mondaySnap.restHabits.length, 1);
  assert.equal(mondaySnap.percentage, 100);

  // On Tuesday 2026-12-22: both due, neither logged yet -> streak for quitSugar stays 2 from Sun+Mon
  assert.equal(computeHabitStreak(quitSugar, logs, '2026-12-22'), 2);
});

test('sanitizeHabitInput defaults icon/reminder safely and form validation rejects invalid inputs', () => {
  const cleanQuit = sanitizeHabitInput({
    title: '  ترك السهر  ',
    note: '',
    habitType: 'quit',
    icon: 'INVALID ICON!!',
    color: '#0F8A5F',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 1],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: '2026-12-20',
    endDate: '',
    reminderTime: '25:99',
  });
  assert.equal(cleanQuit.habitType, 'quit');
  assert.equal(cleanQuit.icon, 'shield-check');
  assert.equal(cleanQuit.reminderTime, '');

  const validReminder = sanitizeHabitInput({
    title: 'قراءة',
    note: '',
    habitType: 'build',
    icon: 'book-open',
    color: '#2557D6',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: '2026-12-20',
    endDate: '',
    reminderTime: '21:30',
  });
  assert.equal(validReminder.reminderTime, '21:30');

  const errs = validateHabitFormInput({
    title: '   ',
    note: '',
    habitType: 'build',
    icon: 'target',
    color: '#2557D6',
    cadenceType: 'specific_days',
    everyOtherOffset: 0,
    weekdays: [],
    intervalDays: 2,
    durationType: 'custom',
    startDate: '2026-12-25',
    endDate: '2026-12-20',
    reminderTime: '99:00',
  });
  assert.ok(errs.title);
  assert.ok(errs.weekdays);
  assert.ok(errs.endDate);
  assert.ok(errs.reminderTime);
});

test('applyOptimisticLogOverrides keeps freeze and check mutually exclusive across habits', () => {
  const kGym = makeLogKey('gym', '2026-12-22');
  const kRead = makeLogKey('read', '2026-12-22');
  const kSugar = makeLogKey('sugar', '2026-12-22');

  const baseLogs: HabitLogsMap = { [kGym]: true };
  const baseExcuses: HabitExcusesMap = { [kRead]: true };

  // Freeze gym (clears completed), check read (clears excused), check sugar (fresh)
  const merged = applyOptimisticLogOverrides(baseLogs, baseExcuses, {
    [kGym]: { completed: false, excused: true, seq: 1 },
    [kRead]: { completed: true, excused: false, seq: 2 },
    [kSugar]: { completed: true, excused: false, seq: 3 },
  });

  assert.equal(Boolean(merged.logs[kGym]), false);
  assert.equal(Boolean(merged.excuses[kGym]), true);
  assert.equal(Boolean(merged.logs[kRead]), true);
  assert.equal(Boolean(merged.excuses[kRead]), false);
  assert.equal(Boolean(merged.logs[kSugar]), true);
  assert.equal(Boolean(merged.excuses[kSugar]), false);

  // Unfreezing gym clears both flags
  const unfrozen = applyOptimisticLogOverrides(merged.logs, merged.excuses, {
    [kGym]: { completed: false, excused: false, seq: 4 },
  });
  assert.equal(Boolean(unfrozen.logs[kGym]), false);
  assert.equal(Boolean(unfrozen.excuses[kGym]), false);
  // Other habits remain intact
  assert.equal(Boolean(unfrozen.logs[kRead]), true);
  assert.equal(Boolean(unfrozen.logs[kSugar]), true);
});

test('formatArabicWeekRange includes both years on cross-year week ranges', () => {
  assert.equal(formatArabicWeekRange('2026-12-27'), '27 ديسمبر 2026 – 2 يناير 2027');
  assert.equal(formatArabicWeekRange('2026-12-20'), '20 – 26 ديسمبر 2026');
});


