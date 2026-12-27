import {
  FsrsCardState,
  FsrsRating,
  FsrsState,
  LectureFormInput,
  LectureReviewEntry,
  normalizeLectureResourceUrls,
  SmleSettings,
  SMLE_CONSTRAINTS,
  SMLE_LINKED_HABIT_ID,
} from '../types/smle';
import { createDefaultSmleSettings, createNewFsrsState } from './fsrs';

/**
 * Firestore cloud persistence for SMLE has been retired in favor of unified
 * Google Drive state sync (`src/lib/eqaaDriveSync.ts`).
 *
 * Pure validation and normalization helpers are preserved here with zero
 * Firebase/Firestore runtime imports.
 */

const VALID_STATES: readonly FsrsCardState[] = ['new', 'learning', 'review', 'relearning'];

export type SmleNotesSaveOutcome = { ok: boolean; error?: string };

export function sanitizeSmleNotes(notes: string): string {
  return notes.trim().slice(0, SMLE_CONSTRAINTS.highYieldNotesMaxLength);
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, Math.round(val * 100) / 100));
}

/**
 * Packs normalized resource URLs into a newline-separated `resourceLink` string
 * capped at `SMLE_CONSTRAINTS.resourceLinkMaxLength` (500 chars) for legacy readers.
 */
export function serializeFirestoreResourceLink(urls: readonly string[]): string {
  const clean = normalizeLectureResourceUrls({ resourceUrls: urls });
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  const packed = clean.join('\n');
  if (packed.length > SMLE_CONSTRAINTS.resourceLinkMaxLength) {
    throw new Error(
      `إجمالي طول الروابط يتجاوز حد المزامنة السحابية الحالي (${SMLE_CONSTRAINTS.resourceLinkMaxLength} حرفاً). قلّل عدد الروابط أو استخدم روابط أقصر.`
    );
  }
  return packed;
}

export function sanitizeLectureFormInput(raw: LectureFormInput): LectureFormInput {
  const title = (raw.title || '').trim().slice(0, SMLE_CONSTRAINTS.titleMaxLength);
  const specialty =
    (raw.specialty || '').trim().slice(0, SMLE_CONSTRAINTS.specialtyMaxLength) || 'Other';
  const highYieldNotes = sanitizeSmleNotes(raw.highYieldNotes || '');
  const resourceUrls = normalizeLectureResourceUrls({
    resourceUrls: raw.resourceUrls,
    resourceUrl: raw.resourceUrl,
    resourceLink: raw.resourceLink,
  });

  if (resourceUrls.length === 0) {
    return {
      title,
      specialty,
      highYieldNotes,
      resourceLink: '',
    };
  }

  return {
    title,
    specialty,
    highYieldNotes,
    resourceLink: resourceUrls[0],
    resourceUrl: resourceUrls[0],
    resourceUrls,
  };
}

export function sanitizeFsrsState(raw: Partial<FsrsState> | undefined, fallbackDateKey: string): FsrsState {
  const base = createNewFsrsState(fallbackDateKey);
  if (!raw || typeof raw !== 'object') return base;

  const due =
    typeof raw.due === 'string' && SMLE_CONSTRAINTS.datePattern.test(raw.due)
      ? raw.due
      : fallbackDateKey;
  const lastReview =
    typeof raw.last_review === 'string' &&
    (raw.last_review === '' || SMLE_CONSTRAINTS.datePattern.test(raw.last_review))
      ? raw.last_review
      : '';
  const state: FsrsCardState = VALID_STATES.includes(raw.state as FsrsCardState)
    ? (raw.state as FsrsCardState)
    : 'new';

  return {
    due,
    stability: clampNum(Number(raw.stability ?? 0), 0, 5000),
    difficulty: clampNum(Number(raw.difficulty ?? 0), 0, 10),
    elapsed_days: clampInt(Number(raw.elapsed_days ?? 0), 0, 5000),
    scheduled_days: clampInt(Number(raw.scheduled_days ?? 0), 0, 3650),
    reps: clampInt(Number(raw.reps ?? 0), 0, 10000),
    lapses: clampInt(Number(raw.lapses ?? 0), 0, 10000),
    state,
    last_review: lastReview,
  };
}

export function sanitizeReviewEntry(raw: Partial<LectureReviewEntry>, fallbackDateKey: string): LectureReviewEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const date =
    typeof raw.date === 'string' && SMLE_CONSTRAINTS.datePattern.test(raw.date)
      ? raw.date
      : fallbackDateKey;
  const ratingNum = Number(raw.rating);
  const rating: FsrsRating =
    ratingNum === 1 || ratingNum === 2 || ratingNum === 3 || ratingNum === 4 ? ratingNum : 3;
  const mode = raw.mode === 'qbank' ? 'qbank' : 'blurt';
  const retrievabilityAtReview =
    typeof raw.retrievabilityAtReview === 'number' && Number.isFinite(raw.retrievabilityAtReview)
      ? clampInt(raw.retrievabilityAtReview, 0, 100)
      : null;

  const entry: LectureReviewEntry = {
    date,
    rating,
    mode,
    retrievabilityAtReview,
  };

  if (typeof raw.blurtText === 'string' && raw.blurtText.trim().length > 0) {
    entry.blurtText = raw.blurtText.trim().slice(0, SMLE_CONSTRAINTS.blurtMaxLength);
  }
  if (typeof raw.qbankTotal === 'number' && raw.qbankTotal > 0) {
    const total = clampInt(raw.qbankTotal, 1, 500);
    const correct = clampInt(Number(raw.qbankCorrect ?? 0), 0, total);
    entry.qbankCorrect = correct;
    entry.qbankTotal = total;
    entry.qbankScore = Math.round((correct / total) * 100);
  } else if (typeof raw.qbankScore === 'number' && Number.isFinite(raw.qbankScore)) {
    entry.qbankScore = clampInt(raw.qbankScore, 0, 100);
  }

  return entry;
}

export function sanitizeReviewHistory(
  rawList: unknown,
  fallbackDateKey: string
): LectureReviewEntry[] {
  if (!Array.isArray(rawList)) return [];
  const cleaned: LectureReviewEntry[] = [];
  for (const item of rawList) {
    const entry = sanitizeReviewEntry(item as Partial<LectureReviewEntry>, fallbackDateKey);
    if (entry) cleaned.push(entry);
  }
  return cleaned.slice(-SMLE_CONSTRAINTS.maxReviewHistory);
}

export function sanitizeSmleSettings(
  raw: Partial<SmleSettings> | undefined,
  todayKey: string
): SmleSettings {
  const defaults = createDefaultSmleSettings(todayKey);
  if (!raw || typeof raw !== 'object') return defaults;

  const examDate =
    typeof raw.examDate === 'string' && SMLE_CONSTRAINTS.datePattern.test(raw.examDate)
      ? raw.examDate
      : defaults.examDate;
  const linkedHabitId =
    typeof raw.linkedHabitId === 'string' &&
    (raw.linkedHabitId === '' || /^[a-zA-Z0-9_\-]{1,128}$/.test(raw.linkedHabitId))
      ? raw.linkedHabitId
      : SMLE_LINKED_HABIT_ID;

  return {
    dailyLectureGoal: clampInt(
      Number(raw.dailyLectureGoal ?? defaults.dailyLectureGoal),
      SMLE_CONSTRAINTS.minDailyGoal,
      SMLE_CONSTRAINTS.maxDailyGoal
    ),
    examDate,
    desiredRetention: clampNum(
      Number(raw.desiredRetention ?? defaults.desiredRetention),
      SMLE_CONSTRAINTS.minRetention,
      SMLE_CONSTRAINTS.maxRetention
    ),
    maxInterval: clampInt(
      Number(raw.maxInterval ?? defaults.maxInterval),
      SMLE_CONSTRAINTS.minMaxInterval,
      SMLE_CONSTRAINTS.maxMaxInterval
    ),
    linkedHabitId,
  };
}
