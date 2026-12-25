export type AnkiConnectionStatus = 'idle' | 'syncing' | 'connected' | 'error';
export type AnkiEase = 1 | 2 | 3 | 4;
export type ReviewHorizon = 'today' | 'next7' | 'whole';
export interface DownloadSelection {
  deck: string;
  subdecks: boolean;
  horizon: ReviewHorizon;
}

export interface AnkiDeckMapping {
  deckName: string;
  specialty: string;
  totalCards: number;
  dueCards: number;
}

export interface AnkiBridgeConfig {
  url: string;
  autoSyncOnOpen: boolean;
  dailyCardGoal: number;
  rememberBridgeToken: boolean;
  showRatingIntervals: boolean;
}

export const DEFAULT_ANKI_CONFIG: AnkiBridgeConfig = {
  url: 'https://desktop-omrjqs4.tail0fc5bf.ts.net:9443',
  autoSyncOnOpen: false,
  dailyCardGoal: 100,
  rememberBridgeToken: true,
  showRatingIntervals: true,
};

export interface PcDeck {
  id: number;
  name: string;
  config: unknown;
  stats: unknown;
}

export interface PcModel {
  name: string;
  id: number;
  fields: string[];
  templates: Record<string, { Front: string; Back: string }>;
  css: string;
}

export interface PcNote {
  noteId: number;
  modelName: string;
  tags: string[];
  fields: Record<string, { value: string; order: number }>;
  mod: number;
}

export interface PcCard {
  cardId: number;
  note: number;
  deckName: string;
  modelName: string;
  ord: number;
  mod: number;
  queue: number;
  due: number;
  lapses: number;
  interval: number;
  flags?: number;
  question: string;
  answer: string;
  /** Scheduler-day offset at capture. Null means outside the seven-day window. */
  dueOffset: number | null;
  observedAt?: string;
  [key: string]: unknown;
}

export interface CollectionSnapshot {
  profileId: string;
  collectionId?: string;
  deltaCursor?: number;
  scheduler?: SchedulerClock;
  profileName: string;
  snapshotId: string;
  capturedAt: string;
  reviewedToday: number;
  selection: DownloadSelection;
  decks: PcDeck[];
  models: PcModel[];
  cards: PcCard[];
  notes: PcNote[];
}

export interface SchedulerClock {
  today: number;
  nextRollover: string;
}

export interface AnkiReviewCard {
  cardId: number;
  noteId: number;
  deckName: string;
  specialty: string;
  tags: string[];
  flagged: boolean;
  lapses: number;
  linkedLectureId: string | null;
  kind: 'basic' | 'cloze' | 'image-occlusion' | 'unsupported';
  prompt: string;
  answer: string;
  rich?: RichAnkiCard;
  editFields?: { name: string; value: string; attachmentOnly?: boolean; attachments?: MediaRef[] }[];
  ioEdit?: {
    imageName: string;
    occlusion: string;
    fields: Record<string, string>;
    modelFields: string[];
  };
  baseRevision: { card: number; note: number; last_review?: number | null };
  previousReviewId: string | null;
}

export interface RichAnkiCard {
  mode: 'basic' | 'typed' | 'cloze' | 'anking' | 'word' | 'mcq' | 'match' | 'io' | 'io-one-by-one';
  css: string;
  question: string;
  answer: string;
  fields: Record<string, string>;
  ordinal: number;
  oneByOne: boolean;
  editedCloze?: string;
  clozeAttachments?: string;
  editedExtra?: string;
  choices?: string[];
  correctIndex?: number;
  pairs?: [string, string][];
}

export interface AnkiSyncSnapshot {
  status: AnkiConnectionStatus;
  lastSyncedAt: string | null;
  lastError: string | null;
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

export interface MediaRef {
  id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
}

export interface LocalMedia extends MediaRef {
  status: 'local';
  blob: Blob;
}

interface EventBase {
  id: string;
  profileId: string;
  collectionId?: string;
  createdAt: string;
  media_refs: MediaRef[];
}

export interface ReviewEvent extends EventBase {
  kind: 'review';
  cardId: number;
  noteId: number;
  rating: AnkiEase;
  durationMs: number;
  baseRevision: AnkiReviewCard['baseRevision'];
  previousReviewId?: string | null;
  provisional?: ProvisionalSchedule;
}

export interface ProvisionalSchedule {
  dueAt: string;
  state: number;
  stability: number;
  difficulty: number;
  interval: number;
  step: number;
  reps: number;
  lapses: number;
}

export interface NoteEditEvent extends EventBase {
  kind: 'note-edit';
  noteId: number;
  baseRevision: { note: number };
  fields: Record<string, string>;
  baseFields?: Record<string, string>;
}

export interface NoteCreateEvent extends EventBase {
  kind: 'note-create';
  noteId: string;
  deckId: number;
  modelId: number;
  fields: Record<string, string>;
  temporaryCards: Record<string, string>;
}

export type PendingEvent = ReviewEvent | NoteEditEvent | NoteCreateEvent;

export interface SyncConflict {
  reason: string;
  details?: { note?: PcNote; fields?: Record<string, { base: string; pc: string; offline: string }> };
}

export interface SyncReceipt {
  eventId: string;
  status: 'unknown' | 'pending' | 'applied' | 'conflict';
  result: SyncConflict | { noteId?: number; temporaryId?: string; cards?: Record<string, number> } | null;
}

export interface SyncDelta {
  profileId: string;
  collectionId: string;
  cursor: number;
  hasMore: boolean;
  scheduler: SchedulerClock;
  reviewedToday: number;
  models?: PcModel[];
  changes: ({ kind: 'cards'; id: number; record: PcCard | null } | { kind: 'notes'; id: number; record: PcNote | null })[];
}

export interface DriveReservation {
  rootId: string;
  pendingId: string;
  mediaFolderId: string;
  batchFileId: string;
  mediaFileIds: Record<string, string>;
}

export interface QueuedEvent {
  event: PendingEvent;
  status: 'pending' | 'backed-up-awaiting-merge' | 'conflict' | 'resolved';
  submitted?: boolean;
  conflict?: SyncConflict;
  drive?: DriveReservation;
}
