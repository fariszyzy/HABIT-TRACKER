export const SMLE_SPECIALTIES = [
  'Internal Medicine',
  'Surgery',
  'Pediatrics',
  'OB/GYN',
  'Psychiatry',
  'Family Medicine',
  'ENT & Ophtho',
  'Other',
] as const;

export type PresetSpecialty = (typeof SMLE_SPECIALTIES)[number];

export type FsrsRating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy
export type FsrsCardState = 'new' | 'learning' | 'review' | 'relearning';
export type RetrievalMode = 'blurt' | 'qbank';
export type DecayBand = 'new' | 'fresh' | 'fading' | 'critical';

export interface FsrsState {
  /** YYYY-MM-DD next suggested review date */
  due: string;
  /** Current memory stability S in days */
  stability: number;
  /** Item difficulty D in [1..10] */
  difficulty: number;
  /** Elapsed days since previous review */
  elapsed_days: number;
  /** Scheduled interval in days assigned at last review */
  scheduled_days: number;
  /** Total completed review sessions */
  reps: number;
  /** Total lapses (Again ratings after review) */
  lapses: number;
  /** FSRS learning state */
  state: FsrsCardState;
  /** YYYY-MM-DD of most recent review, or '' when never reviewed */
  last_review: string;
}

export interface LectureReviewEntry {
  /** YYYY-MM-DD */
  date: string;
  rating: FsrsRating;
  mode: RetrievalMode;
  blurtText?: string;
  qbankCorrect?: number;
  qbankTotal?: number;
  qbankScore?: number;
  /** Estimated retrievability (0..100) right before this review, or null if New */
  retrievabilityAtReview: number | null;
}

export interface LectureTopic {
  id: string;
  title: string;
  specialty: string;
  highYieldNotes: string;
  resourceLink: string;
  fsrs: FsrsState;
  reviewHistory: LectureReviewEntry[];
  /** YYYY-MM-DD */
  createdAtKey: string;
}

export interface LectureFormInput {
  title: string;
  specialty: string;
  highYieldNotes: string;
  resourceLink: string;
}

export interface SmleSettings {
  dailyLectureGoal: number;
  /** YYYY-MM-DD */
  examDate: string;
  /** Desired retention in [0.70..0.97], default 0.85 for 2-year horizon */
  desiredRetention: number;
  /** Maximum interval in days, default 180 */
  maxInterval: number;
  /** Linked Habit ID in the main Habit Tracker */
  linkedHabitId: string;
}

export const SMLE_LINKED_HABIT_ID = 'smle_spaced_retrieval';

export const SMLE_CONSTRAINTS = {
  titleMinLength: 1,
  titleMaxLength: 120,
  specialtyMinLength: 1,
  specialtyMaxLength: 40,
  highYieldNotesMaxLength: 3000,
  resourceLinkMaxLength: 500,
  blurtMaxLength: 2000,
  maxReviewHistory: 100,
  minDailyGoal: 1,
  maxDailyGoal: 20,
  minRetention: 0.7,
  maxRetention: 0.97,
  minMaxInterval: 30,
  maxMaxInterval: 365,
  datePattern: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
} as const;
