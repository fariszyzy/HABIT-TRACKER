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
  /** Primary resource URL kept synced with resourceUrls[0] (or '' when empty) for legacy readers. */
  resourceLink: string;
  /** Legacy alias synced with resourceUrls[0] when present. */
  resourceUrl?: string;
  /** Normalized list of safe resource URLs (omitted when empty). */
  resourceUrls?: string[];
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
  resourceUrl?: string;
  resourceUrls?: string[];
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
  resourceUrlsMaxCount: 15,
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

const SAFE_RESOURCE_SCHEME_PATTERN =
  /^(?:https?|obsidian|notion|anki|logseq|remnote|bear|craftdocs|goodnotes|notability|upnote|ms-word|ms-powerpoint):\/\//i;
const DANGEROUS_RESOURCE_SCHEME_PATTERN = /^(?:javascript|data|vbscript|file|blob):/i;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;

/**
 * Allows safe web and app deep links (http/https, obsidian, notion, and similar study apps)
 * while strictly blocking dangerous schemes (javascript:, data:, vbscript:, file:, blob:).
 */
export function isAllowedLectureResourceUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > SMLE_CONSTRAINTS.resourceLinkMaxLength) return false;
  if (CONTROL_CHAR_PATTERN.test(trimmed)) return false;
  if (DANGEROUS_RESOURCE_SCHEME_PATTERN.test(trimmed)) return false;
  return SAFE_RESOURCE_SCHEME_PATTERN.test(trimmed);
}

/**
 * Merges resourceUrls, legacy resourceUrl, and legacy resourceLink (including newline-packed
 * multi-link strings from cloud storage), trims whitespace, drops blanks and unsafe schemes,
 * and deduplicates while preserving order.
 */
export function normalizeLectureResourceUrls(input: {
  resourceUrls?: readonly unknown[] | null;
  resourceUrl?: unknown;
  resourceLink?: unknown;
}): string[] {
  const rawCandidates: string[] = [];
  if (Array.isArray(input.resourceUrls)) {
    for (const item of input.resourceUrls) {
      if (typeof item === 'string') rawCandidates.push(item);
    }
  }
  if (typeof input.resourceUrl === 'string') {
    rawCandidates.push(input.resourceUrl);
  }
  if (typeof input.resourceLink === 'string') {
    rawCandidates.push(input.resourceLink);
  }

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const candidate of rawCandidates) {
    const parts = candidate.split(/\r?\n/);
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || !isAllowedLectureResourceUrl(trimmed)) continue;
      if (seen.has(trimmed)) continue;
      seen.add(trimmed);
      normalized.push(trimmed);
      if (normalized.length >= SMLE_CONSTRAINTS.resourceUrlsMaxCount) {
        return normalized;
      }
    }
  }

  return normalized;
}

/**
 * Builds a concise, human-readable label for a safe lecture resource URL.
 */
export function formatResourceLinkLabel(url: string): {
  label: string;
  host: string;
  kind: 'web' | 'obsidian' | 'notion' | 'app';
} {
  const trimmed = url.trim();
  if (/^obsidian:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const fileParam = parsed.searchParams.get('file');
      if (fileParam) {
        const clean = decodeURIComponent(fileParam).replace(/\.md$/i, '').split('/').pop() || '';
        if (clean) return { label: `Obsidian · ${clean.slice(0, 28)}`, host: 'obsidian', kind: 'obsidian' };
      }
      const vaultParam = parsed.searchParams.get('vault');
      if (vaultParam) {
        return { label: `Obsidian · ${decodeURIComponent(vaultParam).slice(0, 24)}`, host: 'obsidian', kind: 'obsidian' };
      }
    } catch {
      // Fallback below
    }
    return { label: 'Obsidian', host: 'obsidian', kind: 'obsidian' };
  }

  if (/^notion:\/\//i.test(trimmed)) {
    return { label: 'Notion', host: 'notion', kind: 'notion' };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (host === 'drive.google.com') return { label: 'Google Drive', host, kind: 'web' };
      if (host === 'docs.google.com') return { label: 'Google Docs', host, kind: 'web' };
      if (host === 'youtube.com' || host === 'youtu.be' || host === 'm.youtube.com') {
        return { label: 'YouTube', host, kind: 'web' };
      }
      if (host.includes('notion.so') || host.includes('notion.site')) {
        return { label: 'Notion', host, kind: 'notion' };
      }
      if (host.includes('amboss.com')) return { label: 'AMBOSS', host, kind: 'web' };
      if (host.includes('uptodate.com')) return { label: 'UpToDate', host, kind: 'web' };
      return { label: host || 'رابط خارجي', host, kind: 'web' };
    } catch {
      return { label: 'رابط خارجي', host: '', kind: 'web' };
    }
  }

  const schemeMatch = trimmed.match(/^([a-z0-9+.\-]+):\/\//i);
  const scheme = schemeMatch ? schemeMatch[1] : 'app';
  const titled = scheme.charAt(0).toUpperCase() + scheme.slice(1);
  return { label: titled, host: scheme, kind: 'app' };
}
