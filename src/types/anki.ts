export type AnkiConnectionStatus = 'idle' | 'syncing' | 'connected' | 'error';
export type AnkiEase = 1 | 2 | 3 | 4;
export type AnkiFlag = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type ReviewHorizon = 'today' | 'next7' | 'whole';

export interface AnkiFlagMeta {
  value: AnkiFlag;
  label: string;
  englishLabel: string;
  color: string;
}

export const ANKI_FLAGS: readonly AnkiFlagMeta[] = [
  { value: 0, label: 'بدون علامة', englishLabel: 'None', color: '' },
  { value: 1, label: 'أحمر', englishLabel: 'Red', color: '#dc2626' },
  { value: 2, label: 'برتقالي', englishLabel: 'Orange', color: '#ea580c' },
  { value: 3, label: 'أخضر', englishLabel: 'Green', color: '#16a34a' },
  { value: 4, label: 'أزرق', englishLabel: 'Blue', color: '#2563eb' },
  { value: 5, label: 'وردي', englishLabel: 'Pink', color: '#db2777' },
  { value: 6, label: 'فيروزي', englishLabel: 'Turquoise', color: '#0d9488' },
  { value: 7, label: 'بنفسجي', englishLabel: 'Purple', color: '#9333ea' },
] as const;

export function getAnkiFlagMeta(flag: AnkiFlag): AnkiFlagMeta {
  return ANKI_FLAGS[flag] ?? ANKI_FLAGS[0];
}

export function normalizeAnkiFlag(raw: unknown, legacyFlagged?: boolean): AnkiFlag {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    const masked = raw & 7;
    if (masked >= 1 && masked <= 7) return masked as AnkiFlag;
    if (raw === 0) return 0;
  }
  return legacyFlagged ? 1 : 0;
}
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
  hiddenResourceFields?: string[];
}

export const DEFAULT_ANKI_CONFIG: AnkiBridgeConfig = {
  url: 'https://desktop-omrjqs4.tail0fc5bf.ts.net:9443',
  autoSyncOnOpen: false,
  dailyCardGoal: 100,
  rememberBridgeToken: true,
  showRatingIntervals: true,
  hiddenResourceFields: [],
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
  suspended?: boolean;
  previousQueue?: number;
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

export interface AnkiEditField {
  name: string;
  value: string;
  /** True when the field is a dedicated image field (e.g. Picture, Image). */
  isImageField?: boolean;
  /** True when the field should appear directly in the main edit form rather than the collapsible empty section. */
  primary?: boolean;
  /** True when the field is structural/protected (e.g., JSON Options/Pairs, IO geometry, ankihub_id). */
  protected?: boolean;
  /** True when the field originally contained non-image rich HTML markup. */
  hasRichHtml?: boolean;
  /** Pending media refs belonging to this field (from an unsynced local edit). */
  attachments?: MediaRef[];
}

export interface AnkiReviewCard {
  cardId: number;
  noteId: number;
  deckName: string;
  specialty: string;
  tags: string[];
  flag: AnkiFlag;
  flagged: boolean;
  lapses: number;
  linkedLectureId: string | null;
  kind: 'basic' | 'cloze' | 'image-occlusion' | 'unsupported';
  prompt: string;
  answer: string;
  rich?: RichAnkiCard;
  editFields?: AnkiEditField[];
  ioEdit?: {
    kind?: 'native' | 'io-one-by-one' | 'legacy-io-enhanced';
    imageName: string;
    occlusion: string;
    fields: Record<string, string>;
    modelFields: string[];
    maskFieldName?: string;
    questionMaskName?: string;
    answerMaskName?: string;
    originalMaskName?: string;
    tags?: string[];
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
  legacyIo?: {
    questionMaskName?: string;
    answerMaskName?: string;
    originalMaskName?: string;
  };
}

export type AnkiLifecycle = 'running' | 'starting' | 'stopped' | 'error';

export interface AnkiWebSync {
  pending: boolean;
  collection_status: 'idle' | 'pending' | 'syncing' | 'synced' | 'full_sync_required' | 'auth_required' | 'wrong_profile' | 'error';
  media_status: 'idle' | 'pending' | 'syncing' | 'synced' | 'unknown' | 'error';
  last_write_committed_at: string | null;
  last_collection_sync_at: string | null;
  last_media_sync_at: string | null;
  last_synced_at: string | null;
  retry_at: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  last_error: string | null;
}

export interface AnkiBridgeLifecycle {
  error?: string | null;
  anki_lifecycle?: AnkiLifecycle;
  bridge_launched?: boolean;
  profile?: string | null;
  last_launch_error?: string | null;
  ankiweb_sync?: AnkiWebSync;
  capabilities?: AnkiBridgeCapabilities;
}

export interface AnkiBridgeCapabilities {
  ensure_ready?: boolean;
  ankiweb_sync?: boolean;
  conflict_resolutions?: boolean;
  paginated_conflict_resolutions?: boolean;
  conflict_evidence_snapshots?: boolean;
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
  bridgeHealth?: AnkiBridgeLifecycle;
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
  supersedesEventId?: string;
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
  tags?: string[];
  baseTags?: string[];
}

export interface NoteCreateEvent extends EventBase {
  kind: 'note-create';
  noteId: string;
  deckId: number;
  modelId: number;
  fields: Record<string, string>;
  temporaryCards: Record<string, string>;
  tags?: string[];
  baseTags?: string[];
}

export interface CardSuspendEvent extends EventBase {
  kind: 'card-suspend';
  cardId: number;
  noteId: number;
  suspended: boolean;
  previousQueue?: number;
  baseRevision?: AnkiReviewCard['baseRevision'];
}

export type PendingEvent = ReviewEvent | NoteEditEvent | NoteCreateEvent | CardSuspendEvent;

export interface SyncConflict {
  reason: string;
  pc?: { card: ConflictPcCard | null; note: ConflictPcNote | null };
  details?: {
    note?: PcNote | null;
    card?: PcCard | null;
    fields?: Record<string, { base: string; pc: string; offline: string }>;
    tags?: { base: string[]; pc: string[]; offline: string[] };
    applied?: boolean;
    noteId?: number;
    cards?: Record<string, number>;
    media?: ConflictMediaEvidence[];
    [key: string]: unknown;
  };
}

export interface ConflictMediaEvidence {
  name: string;
  status: 'missing-local' | 'changed-local' | 'missing-pc' | 'changed-pc' | 'unverified-pc';
  sha256?: string;
  pcSha256?: string;
}

type ConflictPcNote = PcNote & { modelId?: number; modTimestamp?: number };
export type ConflictPcCard = Pick<PcCard, 'cardId' | 'note' | 'deckName' | 'queue' | 'ord' | 'mod' | 'due' | 'lapses' | 'interval'> &
  Partial<Pick<PcCard, 'question' | 'answer' | 'modelName' | 'suspended' | 'flags' | 'previousQueue'>> & {
    [key: string]: unknown;
  };

export interface ConflictPcEvidence {
  note?: ConflictPcNote | null;
  card?: ConflictPcCard | null;
}

export interface ConflictSnapshot {
  capturedAt: string;
  web: PendingEvent;
  pc: ConflictPcEvidence;
  title: string;
  deckName?: string;
  modelName?: string;
}

export type ConflictResolutionChoice =
  | { disposition: 'keep-pc' | 'keep-web' }
  | { disposition: 'merge'; webFields: string[]; webTags: boolean };

export interface ConflictResolutionAck {
  resolvedEventId: string;
  disposition: ConflictResolutionChoice['disposition'];
  replacementEventId?: string;
  resolvedAt: string;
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
  deletedCardIds?: number[];
  deletedNoteIds?: number[];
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
  conflictSnapshot?: ConflictSnapshot;
  latestConflictPc?: ConflictPcEvidence;
  resolution?: ConflictResolutionAck['disposition'];
  resolutionAck?: ConflictResolutionAck;
  resolutionAcknowledged?: boolean;
  drive?: DriveReservation;
}

export interface AnkiAmbossSettings {
  enabled: boolean;
  showOnQuestion: boolean;
  highlightColor: string;
}

export const DEFAULT_ANKI_AMBOSS_SETTINGS: AnkiAmbossSettings = {
  enabled: true,
  showOnQuestion: false,
  highlightColor: '#0fcad4',
};

export interface AnkiAmbossCredential {
  anonId: string;
  userId: string;
  token: string;
  source: 'template' | 'manual';
  updatedAt: number;
}

export type AmbossConnectionStatus =
  | 'disabled'
  | 'no_credential'
  | 'ready'
  | 'loading'
  | 'auth_expired'
  | 'offline'
  | 'error';

export interface AmbossRecognizedPhrase {
  term: string;
  phraseGroupId: string;
  articleId: string;
  articleTitle: string;
  anchorId: string | null;
  sectionTitle: string | null;
  hasPhraseGroup: boolean;
}

export interface AmbossDestination {
  label: string;
  articleEid: string;
  anchor: string | null;
  publicUrl: string | null;
}

export interface AmbossMediaItem {
  eid: string;
  title: string;
  canonicalUrl: string;
  aspectRatio?: number | null;
  copyright?: string | null;
}

export interface AmbossDefinition {
  eid: string;
  title: string;
  synonyms: string[];
  abstract: string;
  translation: string | null;
  destinations: AmbossDestination[];
  articleUrl: string | null;
  media?: AmbossMediaItem[];
}

export interface AmbossCachedDefinitionEntry {
  definition: AmbossDefinition;
  lastAccessedAt: number;
}

export type AmbossDefinitionCacheMap = Record<string, AmbossCachedDefinitionEntry>;

export interface AmbossMeta {
  hasTemplateSnippet: boolean;
  hasManualSnippet: boolean;
  activeSource: 'template' | 'manual' | null;
  status: AmbossConnectionStatus;
  cachedDefinitionsCount?: number;
}
