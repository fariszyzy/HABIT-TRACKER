import {
  DecayBand,
  FsrsCardState,
  FsrsRating,
  FsrsState,
  LectureTopic,
  SmleSettings,
  SMLE_CONSTRAINTS,
  SMLE_LINKED_HABIT_ID,
} from '../types/smle';
import { addDays, diffDays } from '../utils/habitEngine';

/**
 * Default FSRS-5 / 4.5 parameter weights (19 parameters: w0..w18).
 * Engineered for long-term retention over multi-year horizons.
 */
export const FSRS_DEFAULT_WEIGHTS = [
  0.40255, // w0: initial stability Again
  1.18385, // w1: initial stability Hard
  3.173,   // w2: initial stability Good
  15.69105,// w3: initial stability Easy
  7.1949,  // w4: initial difficulty base
  0.5345,  // w5: initial difficulty rating slope
  1.4604,  // w6: difficulty delta
  0.0046,  // w7: difficulty mean reversion
  1.54575, // w8: stability recall factor
  0.1192,  // w9: stability decay exponent
  1.01925, // w10: retrievability recall factor
  1.9395,  // w11: forget stability base
  0.11,    // w12: forget difficulty exponent
  0.29605, // w13: forget stability exponent
  2.2698,  // w14: forget retrievability factor
  0.2315,  // w15: hard penalty
  2.9898,  // w16: easy bonus
  0.51655, // w17: short-term (same-day) stability factor
  0.6621,  // w18: short-term offset
] as const;

export interface FsrsConfig {
  request_retention: number;
  maximum_interval: number;
  w?: readonly number[];
}

export const DEFAULT_FSRS_CONFIG: FsrsConfig = {
  request_retention: 0.85,
  maximum_interval: 180,
  w: FSRS_DEFAULT_WEIGHTS,
};

export interface FsrsScheduleOutcome {
  rating: FsrsRating;
  nextState: FsrsState;
  intervalDays: number;
}

export interface FsrsRatingPreviewMap {
  1: FsrsScheduleOutcome;
  2: FsrsScheduleOutcome;
  3: FsrsScheduleOutcome;
  4: FsrsScheduleOutcome;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function createDefaultSmleSettings(todayKey: string): SmleSettings {
  return {
    dailyLectureGoal: 2,
    examDate: addDays(todayKey, 730), // ~2 years from today
    desiredRetention: 0.85,
    maxInterval: 180,
    linkedHabitId: SMLE_LINKED_HABIT_ID,
  };
}

export function createNewFsrsState(todayKey: string): FsrsState {
  return {
    due: todayKey,
    stability: 0,
    difficulty: 0,
    elapsed_days: 0,
    scheduled_days: 0,
    reps: 0,
    lapses: 0,
    state: 'new',
    last_review: '',
  };
}

/**
 * Exact Retrievability (Decay Indicator) Formula:
 *   R(t, S) = (1 + t / (9 * S)) ^ (-1)
 * where t = elapsed days since last_review, S = stability in days.
 */
export function computeRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  const t = Math.max(0, elapsedDays);
  const r = 1 / (1 + t / (9 * stability));
  return clamp(r, 0, 1);
}

/**
 * Inverse of R(t, S) = (1 + t / (9 * S)) ^ (-1):
 *   I(r, S) = 9 * S * (1 / r - 1)
 */
export function computeNextInterval(
  stability: number,
  requestRetention: number,
  maximumInterval: number
): number {
  const safeRetention = clamp(requestRetention, SMLE_CONSTRAINTS.minRetention, SMLE_CONSTRAINTS.maxRetention);
  const safeMax = clamp(Math.round(maximumInterval), SMLE_CONSTRAINTS.minMaxInterval, SMLE_CONSTRAINTS.maxMaxInterval);
  const raw = 9 * Math.max(0.1, stability) * (1 / safeRetention - 1);
  return clamp(Math.round(raw), 1, safeMax);
}

function initStability(rating: FsrsRating, w: readonly number[]): number {
  return Math.max(0.1, w[rating - 1]);
}

function initDifficulty(rating: FsrsRating, w: readonly number[]): number {
  const d0 = w[4] - Math.exp(w[5] * (rating - 1)) + 1;
  return clamp(d0, 1, 10);
}

function nextDifficulty(currentD: number, rating: FsrsRating, w: readonly number[]): number {
  const d0Easy = initDifficulty(4, w);
  const deltaD = -w[6] * (rating - 3);
  const linearDamping = currentD + deltaD * ((10 - currentD) / 9);
  const meanReverted = w[7] * d0Easy + (1 - w[7]) * linearDamping;
  return clamp(meanReverted, 1, 10);
}

function nextRecallStability(
  d: number,
  s: number,
  r: number,
  rating: 2 | 3 | 4,
  w: readonly number[]
): number {
  const hardPenalty = rating === 2 ? w[15] : 1;
  const easyBonus = rating === 4 ? w[16] : 1;
  const gain =
    Math.exp(w[8]) *
    (11 - d) *
    Math.pow(Math.max(0.1, s), -w[9]) *
    (Math.exp(w[10] * (1 - r)) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (gain + 1));
}

function nextForgetStability(d: number, s: number, r: number, w: readonly number[]): number {
  const sForget =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(s + 1, w[13]) - 1) *
    Math.exp(w[14] * (1 - r));
  return clamp(sForget, 0.1, Math.max(0.1, s));
}

function shortTermStability(s: number, rating: FsrsRating, w: readonly number[]): number {
  return Math.max(0.1, s * Math.exp(w[17] * (rating - 3 + w[18])));
}

/**
 * Pure, deterministic FSRS-4.5/5 scheduler step for all 4 ratings at once.
 * Enforces intuitive monotonic intervals: Again (1d) <= Hard <= Good <= Easy <= maximum_interval.
 */
export function previewFsrsRatings(
  current: FsrsState,
  reviewDateKey: string,
  config: Partial<FsrsConfig> = {}
): FsrsRatingPreviewMap {
  const w = config.w ?? FSRS_DEFAULT_WEIGHTS;
  const retention = clamp(
    config.request_retention ?? DEFAULT_FSRS_CONFIG.request_retention,
    SMLE_CONSTRAINTS.minRetention,
    SMLE_CONSTRAINTS.maxRetention
  );
  const maxInterval = clamp(
    Math.round(config.maximum_interval ?? DEFAULT_FSRS_CONFIG.maximum_interval),
    SMLE_CONSTRAINTS.minMaxInterval,
    SMLE_CONSTRAINTS.maxMaxInterval
  );

  const isBrandNew = current.state === 'new' || !current.last_review || current.stability <= 0;
  const elapsed = isBrandNew ? 0 : Math.max(0, diffDays(current.last_review, reviewDateKey));
  const currentR = isBrandNew ? 0 : computeRetrievability(elapsed, current.stability);

  const computeRaw = (rating: FsrsRating): { s: number; d: number; interval: number; state: FsrsCardState } => {
    if (isBrandNew) {
      const s = initStability(rating, w);
      const d = initDifficulty(rating, w);
      const interval = rating === 1 ? 1 : computeNextInterval(s, retention, maxInterval);
      const nextState: FsrsCardState = rating === 1 ? 'learning' : 'review';
      return { s, d, interval, state: nextState };
    }

    const d = nextDifficulty(current.difficulty || initDifficulty(3, w), rating, w);

    if (rating === 1) {
      const s =
        elapsed === 0
          ? Math.min(current.stability, shortTermStability(current.stability, 1, w))
          : nextForgetStability(d, current.stability, currentR, w);
      return { s, d, interval: 1, state: 'relearning' };
    }

    const s =
      elapsed === 0
        ? shortTermStability(current.stability, rating, w)
        : nextRecallStability(d, current.stability, currentR, rating, w);

    const interval = computeNextInterval(s, retention, maxInterval);
    return { s, d, interval, state: 'review' };
  };

  const r1 = computeRaw(1);
  const r2 = computeRaw(2);
  const r3 = computeRaw(3);
  const r4 = computeRaw(4);

  // Enforce intuitive monotonic ordering while respecting maximum_interval
  const i1 = 1;
  const i2 = clamp(Math.max(r2.interval, i1), 1, maxInterval);
  const i3 = clamp(
    Math.max(r3.interval, i2 < maxInterval ? i2 + 1 : i2),
    1,
    maxInterval
  );
  const i4 = clamp(
    Math.max(r4.interval, i3 < maxInterval ? i3 + 1 : i3),
    1,
    maxInterval
  );

  const buildOutcome = (
    rating: FsrsRating,
    raw: { s: number; d: number; state: FsrsCardState },
    intervalDays: number
  ): FsrsScheduleOutcome => ({
    rating,
    intervalDays,
    nextState: {
      due: addDays(reviewDateKey, intervalDays),
      stability: roundTo2(raw.s),
      difficulty: roundTo2(raw.d),
      elapsed_days: elapsed,
      scheduled_days: intervalDays,
      reps: current.reps + 1,
      lapses: rating === 1 && !isBrandNew ? current.lapses + 1 : current.lapses,
      state: raw.state,
      last_review: reviewDateKey,
    },
  });

  return {
    1: buildOutcome(1, r1, i1),
    2: buildOutcome(2, r2, i2),
    3: buildOutcome(3, r3, i3),
    4: buildOutcome(4, r4, i4),
  };
}

export function scheduleFsrsReview(
  current: FsrsState,
  rating: FsrsRating,
  reviewDateKey: string,
  config: Partial<FsrsConfig> = {}
): FsrsScheduleOutcome {
  return previewFsrsRatings(current, reviewDateKey, config)[rating];
}

/**
 * Returns live estimated recall probability as 0..100 integer, or null for unreviewed ("New") lectures.
 */
export function getLectureRetrievabilityPct(
  lecture: Pick<LectureTopic, 'fsrs'>,
  todayKey: string
): number | null {
  if (lecture.fsrs.state === 'new' || !lecture.fsrs.last_review || lecture.fsrs.stability <= 0) {
    return null;
  }
  const elapsed = Math.max(0, diffDays(lecture.fsrs.last_review, todayKey));
  const r = computeRetrievability(elapsed, lecture.fsrs.stability);
  return Math.round(r * 100);
}

/**
 * Visual decay indicator thresholds:
 *  - New: null
 *  - Green (fresh): >= 85%
 *  - Amber (fading): 70%..84%
 *  - Red (critical): < 70%
 */
export function getDecayBand(pct: number | null): DecayBand {
  if (pct === null) return 'new';
  if (pct >= 85) return 'fresh';
  if (pct >= 70) return 'fading';
  return 'critical';
}

export interface PrioritizedLecture {
  lecture: LectureTopic;
  retrievabilityPct: number | null;
  decayBand: DecayBand;
  daysSinceLastReview: number | null;
}

/**
 * Anti-Backlog Priority Queue Sorting:
 * 1. Reviewed lectures sorted by LOWEST retrievability first (most faded at the top).
 * 2. Brand-new ("New") lectures waiting for their first retrieval session come right after reviewed lectures.
 */
export function sortLecturesByPriority(
  lectures: LectureTopic[],
  todayKey: string
): PrioritizedLecture[] {
  const enriched: PrioritizedLecture[] = lectures.map((lecture) => {
    const pct = getLectureRetrievabilityPct(lecture, todayKey);
    const daysSinceLastReview =
      lecture.fsrs.last_review && SMLE_CONSTRAINTS.datePattern.test(lecture.fsrs.last_review)
        ? Math.max(0, diffDays(lecture.fsrs.last_review, todayKey))
        : null;
    return {
      lecture,
      retrievabilityPct: pct,
      decayBand: getDecayBand(pct),
      daysSinceLastReview,
    };
  });

  return enriched.sort((a, b) => {
    const aIsNew = a.retrievabilityPct === null;
    const bIsNew = b.retrievabilityPct === null;

    // Reviewed lectures surface before New lectures
    if (aIsNew !== bIsNew) return aIsNew ? 1 : -1;

    // Both New: preserve creation order then title
    if (aIsNew && bIsNew) {
      if (a.lecture.createdAtKey !== b.lecture.createdAtKey) {
        return a.lecture.createdAtKey.localeCompare(b.lecture.createdAtKey);
      }
      return a.lecture.title.localeCompare(b.lecture.title);
    }

    // Both reviewed: lowest retrievability first
    if (a.retrievabilityPct !== b.retrievabilityPct) {
      return (a.retrievabilityPct ?? 100) - (b.retrievabilityPct ?? 100);
    }

    // Tie-breaker: oldest review first
    const aDays = a.daysSinceLastReview ?? 0;
    const bDays = b.daysSinceLastReview ?? 0;
    if (aDays !== bDays) return bDays - aDays;

    return a.lecture.title.localeCompare(b.lecture.title);
  });
}

/**
 * Counts how many unique lectures have been retrieved on todayKey.
 */
export function countRetrievedToday(lectures: LectureTopic[], todayKey: string): number {
  let count = 0;
  for (const lecture of lectures) {
    const reviewedInHistory = lecture.reviewHistory.some((r) => r.date === todayKey);
    if (reviewedInHistory || lecture.fsrs.last_review === todayKey) {
      count += 1;
    }
  }
  return count;
}

/**
 * Formats an interval in days into a compact readable label (e.g., "1d", "18d", "6mo").
 */
export function formatCompactInterval(days: number): string {
  const n = Math.max(1, Math.round(days));
  if (n < 60) return `${n}d`;
  const months = Math.round((n / 30) * 10) / 10;
  return `${months}mo`;
}

/**
 * Formats an interval in days in natural Arabic.
 */
export function formatArabicInterval(days: number): string {
  const n = Math.max(1, Math.round(days));
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومان';
  if (n <= 10) return `${n} أيام`;
  return `${n} يوماً`;
}

/**
 * Formats FSRS stability in days using clear Arabic phrasing (e.g., "5.5 يوم", "22 يوماً").
 */
export function formatArabicStability(stabilityDays: number): string {
  const rounded = Math.round(Math.max(0.1, stabilityDays) * 10) / 10;
  if (Number.isInteger(rounded)) {
    return formatArabicInterval(rounded);
  }
  return `${rounded} يوم`;
}

/**
 * Formats days since last review in natural, clear Arabic.
 */
export function formatLastReviewedArabic(daysSince: number | null): string {
  if (daysSince === null) return 'لم تُراجع بعد';
  if (daysSince === 0) return 'رُوجعت اليوم';
  if (daysSince === 1) return 'رُوجعت أمس';
  if (daysSince === 2) return 'رُوجعت قبل يومين';
  if (daysSince <= 10) return `رُوجعت قبل ${daysSince} أيام`;
  return `رُوجعت قبل ${daysSince} يوماً`;
}

/**
 * Formats the next scheduled review date relative to today (zero overdue guilt).
 */
export function formatNextReviewRelativeArabic(dueDateKey: string, todayKey: string): string {
  if (!dueDateKey || !SMLE_CONSTRAINTS.datePattern.test(dueDateKey)) {
    return 'جاهزة للمراجعة الآن';
  }
  const delta = diffDays(todayKey, dueDateKey);
  if (delta < 0) return 'جاهزة للمراجعة الآن';
  if (delta === 0) return 'موعدها اليوم';
  if (delta === 1) return 'القادمة غداً';
  if (delta === 2) return 'القادمة بعد يومين';
  if (delta <= 10) return `القادمة بعد ${delta} أيام`;
  return `القادمة بعد ${delta} يوماً`;
}

/**
 * Validates that an optional resource link uses safe http(s) or obsidian/notion protocol.
 */
export function isSafeResourceLink(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  return /^(https?:\/\/|obsidian:\/\/|notion:\/\/)/i.test(trimmed);
}
