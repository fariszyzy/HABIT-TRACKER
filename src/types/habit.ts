export type HabitType = 'build' | 'quit';
export type CadenceType = 'daily' | 'every_other_day' | 'specific_days' | 'every_n_days';
export type DurationType = 'infinite' | 'week' | 'month' | 'custom';
export type HabitLifecycleState = 'active' | 'upcoming' | 'completed' | 'archived';

export interface Habit {
  id: string;
  title: string;
  note: string;
  habitType: HabitType;
  dailyTarget?: number;
  icon: string;
  color: string;
  cadenceType: CadenceType;
  /** 0 = Sun/Tue/Thu/Sat (4 days/week), 1 = Mon/Wed/Fri (3 days/week) */
  everyOtherOffset: 0 | 1;
  /** 0 = Sunday .. 6 = Saturday */
  weekdays: number[];
  /** Repeat every N days starting from startDate (2..30) */
  intervalDays: number;
  durationType: DurationType;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD or empty string '' for infinite */
  endDate: string;
  /** Optional daily reminder time 'HH:MM' or '' */
  reminderTime: string;
  archived: boolean;
  order: number;
}

export type HabitFormInput = Omit<Habit, 'id' | 'archived' | 'order'>;

/** Map of `${habitId}_${YYYY-MM-DD}` -> true when completed */
export type HabitLogsMap = Record<string, boolean>;

export interface HabitDayProgress {
  count: number;
  target: number;
}

/** A zero count retains the day's target and prevents stale progress from being restored. */
export type HabitProgressMap = Record<string, HabitDayProgress>;

/** Map of `${habitId}_${YYYY-MM-DD}` -> true when excused (freeze/sick/travel day) */
export type HabitExcusesMap = Record<string, boolean>;

/** Map of `${habitId}_${YYYY-MM-DD}` -> per-habit daily update note */
export type HabitLogNotesMap = Record<string, string>;

/** Map of `YYYY-MM-DD` -> general daily journal note */
export type DayNotesMap = Record<string, string>;

export type CellStatus =
  | 'completed'
  | 'excused'
  | 'due_today'
  | 'missed'
  | 'rest'
  | 'upcoming'
  | 'outside';

export interface DaySummary {
  dateKey: string;
  weekdayIndex: number;
  isElapsed: boolean;
  isToday: boolean;
  isFuture: boolean;
  scheduledCount: number;
  completedCount: number;
  contribution: number;
  excusedCount: number;
  completedColors: string[];
}

export interface HabitWeekBreakdown {
  habitId: string;
  elapsedScheduled: number;
  elapsedCompleted: number;
  elapsedExcused: number;
  elapsedPercentage: number | null;
  contribution: number;
  progress: HabitProgressMap;
  fullWeekScheduled: number;
  cells: Record<string, CellStatus>;
}

export interface ElapsedWeekStats {
  weekStartKey: string;
  weekEndKey: string;
  weekDates: string[];
  elapsedDaysCount: number;
  elapsedScheduled: number;
  elapsedCompleted: number;
  elapsedPercentage: number | null;
  todayScheduled: number;
  todayCompleted: number;
  todayPercentage: number | null;
  days: DaySummary[];
  perHabit: Record<string, HabitWeekBreakdown>;
}

export interface HabitDurationProgress {
  state: HabitLifecycleState;
  daysUntilStart: number;
  daysRemaining: number | null;
  totalDurationDays: number | null;
  elapsedDurationDays: number;
  scheduledSoFar: number;
  completedSoFar: number;
  overallPercentage: number | null;
}

export interface MonthlyDayCell {
  countedHabits?: { habit: Habit; entry: HabitDayProgress }[];
  dateKey: string;
  dayNumber: number;
  weekdayIndex: number;
  scheduledCount: number;
  completedCount: number;
  excusedCount: number;
  percentage: number | null;
  /** 0 = none/rest, 1 = <40%, 2 = 40-74%, 3 = 75-99%, 4 = 100% */
  intensity: 0 | 1 | 2 | 3 | 4;
  isToday: boolean;
  isFuture: boolean;
}

export interface HabitStreakSummary {
  habit: Habit;
  currentStreak: number;
  longestStreak: number;
  totalCompleted: number;
}

export interface MonthlyAnalytics {
  year: number;
  monthIndex: number; // 0..11
  monthLabel: string;
  leadingEmptySlots: number;
  days: MonthlyDayCell[];
  totalScheduled: number;
  totalCompleted: number;
  monthPercentage: number | null;
  bestWeekPercentage: number | null;
  bestWeekRange: string | null;
  currentWeekPct: number | null;
  previousWeekPct: number | null;
  weekOverWeekDelta: number | null;
  habitStreaks: HabitStreakSummary[];
}

export interface PaletteSwatch {
  id: string;
  nameAr: string;
  hex: string;
  softBg: string;
  borderHex: string;
}

export const HABIT_PALETTE: PaletteSwatch[] = [
  { id: 'vermilion', nameAr: 'قرمزي', hex: '#E0432C', softBg: '#FDF0EE', borderHex: '#C53520' },
  { id: 'cobalt', nameAr: 'كوبالت', hex: '#2557D6', softBg: '#EEF3FD', borderHex: '#1D47B5' },
  { id: 'emerald', nameAr: 'زمردي', hex: '#0F8A5F', softBg: '#ECF8F3', borderHex: '#0B6F4C' },
  { id: 'marigold', nameAr: 'كهرماني', hex: '#D9820B', softBg: '#FEF6E8', borderHex: '#B66B07' },
  { id: 'teal', nameAr: 'فيروزي', hex: '#0B7A8A', softBg: '#ECF7F9', borderHex: '#08606D' },
  { id: 'plum', nameAr: 'توتي', hex: '#B8256B', softBg: '#FBEFF5', borderHex: '#951C55' },
  { id: 'indigo', nameAr: 'نيلي', hex: '#4338CA', softBg: '#F0EFFE', borderHex: '#352BA8' },
  { id: 'ink', nameAr: 'فحمي', hex: '#1C1917', softBg: '#F1F0EC', borderHex: '#141413' },
];

export const ARABIC_WEEKDAYS = [
  { index: 0, full: 'الأحد', short: 'أحد', letter: 'ح' },
  { index: 1, full: 'الإثنين', short: 'إثنين', letter: 'ن' },
  { index: 2, full: 'الثلاثاء', short: 'ثلاثاء', letter: 'ث' },
  { index: 3, full: 'الأربعاء', short: 'أربعاء', letter: 'ر' },
  { index: 4, full: 'الخميس', short: 'خميس', letter: 'خ' },
  { index: 5, full: 'الجمعة', short: 'جمعة', letter: 'ج' },
  { index: 6, full: 'السبت', short: 'سبت', letter: 'س' },
] as const;

export const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

export const HABIT_CONSTRAINTS = {
  maxDailyTarget: 50,
  titleMinLength: 1,
  titleMaxLength: 80,
  noteMaxLength: 200,
  logNoteMaxLength: 240,
  dayNoteMaxLength: 600,
  iconPattern: /^[a-z0-9\-]+$/,
  colorPattern: /^#[0-9A-Fa-f]{6}$/,
  datePattern: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  reminderTimePattern: /^([01][0-9]|2[0-3]):[0-5][0-9]$/,
  minIntervalDays: 2,
  maxIntervalDays: 30,
} as const;
