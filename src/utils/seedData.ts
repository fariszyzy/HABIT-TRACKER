import type { HabitProgressMap } from '../types/habit';
import {
  DayNotesMap,
  Habit,
  HabitExcusesMap,
  HabitLogNotesMap,
  HabitLogsMap,
} from '../types/habit';
import { addDays, getWeekStartKey, isHabitDueOnDate, makeLogKey } from './habitEngine';

/** Deterministic IDs for built-in demo/preview habits. Never includes SMLE_LINKED_HABIT_ID or user habits. */
export const SEED_HABIT_IDS = [
  'seed_gym',
  'seed_reading',
  'seed_hydration',
  'seed_no_sugar',
  'seed_english',
  'seed_future_project',
] as const;

const SEED_HABIT_ID_SET = new Set<string>(SEED_HABIT_IDS);
export const SEED_DAY_NOTE = 'بداية أسبوع قوية ومنظمة، الطاقة كانت ممتازة من الصباح.';

export function isSeedHabitId(habitId: string): boolean {
  return SEED_HABIT_ID_SET.has(habitId);
}

export function extractHabitIdFromLogKey(logKey: string): string {
  const lastUnderscore = logKey.lastIndexOf('_');
  return lastUnderscore > 0 ? logKey.slice(0, lastUnderscore) : '';
}

export function isSeedHabitLogKey(logKey: string): boolean {
  return SEED_HABIT_ID_SET.has(extractHabitIdFromLogKey(logKey));
}

export interface LocalHabitBundle {
  habits: Habit[];
  logs: HabitLogsMap;
  habitProgress?: HabitProgressMap;
  excuses: HabitExcusesMap;
  logNotes: HabitLogNotesMap;
  dayNotes: DayNotesMap;
}

/**
 * Removes only deterministic demo habits and logs/excuses/logNotes attached exclusively
 * to those demo habit IDs. Preserves all user-created habits, linked SMLE habit, and dayNotes.
 */
export function removeSeedHabitsFromLocalData(data: LocalHabitBundle): {
  next: LocalHabitBundle;
  removedHabitIds: string[];
} {
  const removedHabitIds = data.habits.filter((h) => isSeedHabitId(h.id)).map((h) => h.id);
  const removedIdSet = new Set(removedHabitIds);
  const nextHabits = data.habits.filter((h) => !isSeedHabitId(h.id));

  const nextLogs: HabitLogsMap = {};
  for (const [k, v] of Object.entries(data.logs)) {
    if (!removedIdSet.has(extractHabitIdFromLogKey(k)) && !isSeedHabitLogKey(k)) nextLogs[k] = v;
  }

  const nextExcuses: HabitExcusesMap = {};
  for (const [k, v] of Object.entries(data.excuses)) {
    if (!removedIdSet.has(extractHabitIdFromLogKey(k)) && !isSeedHabitLogKey(k)) nextExcuses[k] = v;
  }

  const nextLogNotes: HabitLogNotesMap = {};
  for (const [k, v] of Object.entries(data.logNotes)) {
    if (!removedIdSet.has(extractHabitIdFromLogKey(k)) && !isSeedHabitLogKey(k)) nextLogNotes[k] = v;
  }

  return {
    next: {
      habits: nextHabits,
      logs: nextLogs,
      ...(data.habitProgress && { habitProgress: Object.fromEntries(Object.entries(data.habitProgress)
        .filter(([key]) => !removedIdSet.has(extractHabitIdFromLogKey(key)) && !isSeedHabitLogKey(key))) }),
      excuses: nextExcuses,
      logNotes: nextLogNotes,
      dayNotes: data.dayNotes,
    },
    removedHabitIds,
  };
}

export function createDeterministicSeedData(todayKey: string): LocalHabitBundle {
  const weekStart = getWeekStartKey(todayKey);
  const weekEnd = addDays(weekStart, 6);
  const monthEnd = addDays(todayKey, 27);
  const futureStart = addDays(todayKey, 30);
  const futureEnd = addDays(futureStart, 29);

  const habits: Habit[] = [
    {
      id: 'seed_gym',
      title: 'الذهاب للنادي الرياضي',
      note: 'تمرين مقاومة وكارديو — يوم تمرين ويوم استشفاء',
      habitType: 'build',
      icon: 'dumbbell',
      color: '#E0432C',
      cadenceType: 'every_other_day',
      everyOtherOffset: 0,
      weekdays: [0, 2, 4, 6],
      intervalDays: 2,
      durationType: 'infinite',
      startDate: addDays(weekStart, -14),
      endDate: '',
      reminderTime: '17:30',
      archived: false,
      order: 0,
    },
    {
      id: 'seed_reading',
      title: 'قراءة 20 صفحة قبل النوم',
      note: 'بدون شاشات خلال النصف ساعة الأخيرة',
      habitType: 'build',
      icon: 'book-open',
      color: '#2557D6',
      cadenceType: 'daily',
      everyOtherOffset: 0,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      intervalDays: 2,
      durationType: 'infinite',
      startDate: addDays(weekStart, -21),
      endDate: '',
      reminderTime: '22:00',
      archived: false,
      order: 1,
    },
    {
      id: 'seed_hydration',
      title: 'شرب 2.5 لتر ماء',
      note: 'توزيع الماء طوال اليوم على 5 أكواب كبيرة',
      habitType: 'build',
      icon: 'droplets',
      color: '#0B7A8A',
      cadenceType: 'daily',
      everyOtherOffset: 0,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      intervalDays: 2,
      durationType: 'infinite',
      startDate: addDays(weekStart, -10),
      endDate: '',
      reminderTime: '',
      archived: false,
      order: 2,
    },
    {
      id: 'seed_no_sugar',
      title: 'قطع السكر المضاف',
      note: 'التوقف التام عن الحلويات والمشروبات المحلاة لمدة أسبوع',
      habitType: 'quit',
      icon: 'candy-off',
      color: '#0F8A5F',
      cadenceType: 'daily',
      everyOtherOffset: 0,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      intervalDays: 2,
      durationType: 'week',
      startDate: weekStart,
      endDate: weekEnd,
      reminderTime: '',
      archived: false,
      order: 3,
    },
    {
      id: 'seed_english',
      title: 'مراجعة المحادثة الإنجليزية',
      note: 'جلسة استماع وتلخيص 30 دقيقة لمدة شهر',
      habitType: 'build',
      icon: 'languages',
      color: '#D9820B',
      cadenceType: 'specific_days',
      everyOtherOffset: 0,
      weekdays: [0, 2, 4],
      intervalDays: 2,
      durationType: 'month',
      startDate: addDays(weekStart, -2),
      endDate: monthEnd,
      reminderTime: '20:00',
      archived: false,
      order: 4,
    },
    {
      id: 'seed_future_project',
      title: 'تجهيز مشروع الإطلاق القادم',
      note: 'ساعة عمل عميق يومياً عند بدء المشروع بعد شهر',
      habitType: 'build',
      icon: 'rocket',
      color: '#B8256B',
      cadenceType: 'daily',
      everyOtherOffset: 0,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      intervalDays: 2,
      durationType: 'custom',
      startDate: futureStart,
      endDate: futureEnd,
      reminderTime: '',
      archived: false,
      order: 5,
    },
  ];

  const logs: HabitLogsMap = {};
  const excuses: HabitExcusesMap = {};
  const logNotes: HabitLogNotesMap = {};
  const dayNotes: DayNotesMap = {};

  for (let offset = 0; offset < 7; offset++) {
    const dk = addDays(weekStart, offset);
    if (dk > todayKey) break;

    for (const habit of habits) {
      if (!isHabitDueOnDate(habit, dk)) continue;
      if (dk < todayKey) {
        logs[makeLogKey(habit.id, dk)] = true;
      } else if (dk === todayKey) {
        if (habit.id === 'seed_reading' || habit.id === 'seed_hydration') {
          logs[makeLogKey(habit.id, dk)] = true;
        }
      }
    }
  }

  // Seed realistic daily & per-habit notes on Sunday (start of week) if elapsed
  if (weekStart <= todayKey) {
    dayNotes[weekStart] = SEED_DAY_NOTE;
    logNotes[makeLogKey('seed_gym', weekStart)] = 'تمرين صدر وتراي 50 دقيقة مع زيادة الأوزان.';
    logNotes[makeLogKey('seed_no_sugar', weekStart)] = 'يوم نظيف بدون أي سكر مضاف حتى مع القهوة.';
  }

  return { habits, logs, excuses, logNotes, dayNotes };
}
