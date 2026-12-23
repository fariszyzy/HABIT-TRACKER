export type AnkiConnectionStatus = 'idle' | 'syncing' | 'connected' | 'error';

export type AnkiEase = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface AnkiDeckMapping {
  deckName: string;
  specialty: string;
  tagPrefix: string;
  totalCards: number;
  dueCards: number;
}

export interface AnkiReviewCard {
  cardId: number;
  noteId: number;
  deckName: string;
  specialty: string;
  tags: string[];
  /** Raw front/cloze text (Anki {{c1::answer::hint}} or plain text) */
  frontRaw: string;
  /** Optional back/extra high-yield notes */
  extraRaw: string;
  /** Which cloze ordinal is active for this card (1-based) */
  clozeOrdinal: number;
  /** Whether the card is flagged by the user */
  flagged: boolean;
  /** Number of lapses (used to surface leeches/trouble cards on linked SMLE lectures) */
  lapses: number;
  /** Current interval in days (from AnkiConnect if live) */
  intervalDays: number;
  /** Optional linked LectureTopic ID in SMLE module */
  linkedLectureId: string | null;
  /** Source of card: live from PC AnkiConnect or local preview deck */
  source: 'anki' | 'preview';
}

export interface AnkiBridgeConfig {
  /** e.g. http://127.0.0.1:8765 or https://anki-bridge.local:8765 */
  url: string;
  /** Optional AnkiConnect API key — kept strictly in local device storage */
  apiKey: string;
  /** Auto-sync when opening the app */
  autoSyncOnOpen: boolean;
  /** Daily Anki card review goal */
  dailyCardGoal: number;
}

export interface AnkiSyncSnapshot {
  status: AnkiConnectionStatus;
  lastSyncedAt: string | null;
  lastError: string | null;
  ankiVersion: number | null;
  reviewedToday: number;
  streakDays: number;
  decks: AnkiDeckMapping[];
  dueCards: AnkiReviewCard[];
  isLiveConnected: boolean;
}

export interface LectureAnkiSummary {
  dueCount: number;
  lapseCount: number;
  linkedCardCount: number;
}

export const ANKI_CONSTRAINTS = {
  minDailyCardGoal: 10,
  maxDailyCardGoal: 500,
  maxBridgeUrlLength: 300,
  maxApiKeyLength: 200,
  defaultBridgeUrl: 'http://127.0.0.1:8765',
  defaultDailyCardGoal: 100,
} as const;
