import {
  normalizeAnkiFlag,
  type AnkiBridgeConfig,
  type AnkiFlag,
  type AnkiReviewCard,
  type CardSuspendEvent,
  type NoteEditEvent,
  type PcCard,
  type PcModel,
  type PcNote,
  type ProvisionalSchedule,
  type QueuedEvent,
  type ReviewEvent,
} from '../types/anki';
import { inferSpecialtyFromDeck, validateAnkiBridgeUrl } from './ankiCloze';
import { BridgeError, readBridgeDecks, type BridgeDecks } from './ankiConnect';
import { inSelection, type AnkiDb, type LocalAnkiProfile, type ProfileSettings } from './ankiDb';
import { cardContent } from './ankiRender';
import { schedulerOffset } from './ankiSchedule';

export type CardContentResult = ReturnType<typeof cardContent>;
export type CardContentParser = (
  card: PcCard,
  note: PcNote,
  model?: PcModel,
  edit?: NoteEditEvent,
) => CardContentResult;

export const DRY_RUN_WRITE_BLOCKED_NOTICE = 'وضع التجربة نشط — لن يتم حفظ التعديلات.';
export const BRIDGE_OFFLINE_NOTICE = 'الحاسوب غير متصل حالياً — يمكنك متابعة المراجعة من البطاقات المحفوظة.';
export const BRIDGE_TOKEN_REJECTED_MESSAGE = 'رمز الجهاز غير صالح.';

const modelSignatureCache = new WeakMap<PcModel, string>();

function getModelSignature(model: PcModel | undefined): string {
  if (!model) return '';
  const cached = modelSignatureCache.get(model);
  if (cached !== undefined) return cached;
  const signature = JSON.stringify([model.id, model.name, model.css, model.fields, model.templates]);
  modelSignatureCache.set(model, signature);
  return signature;
}

export class CardContentCache {
  private scopeKey = '';
  private entries = new Map<number, { key: string; value: CardContentResult }>();

  setScope(profileId: string, collectionId?: string) {
    const nextScope = `${profileId}|${collectionId ?? ''}`;
    if (nextScope !== this.scopeKey) {
      this.scopeKey = nextScope;
      this.entries.clear();
    }
  }

  get(
    card: PcCard,
    note: PcNote,
    model: PcModel | undefined,
    edit: NoteEditEvent | undefined,
    parser: CardContentParser = cardContent,
  ): CardContentResult {
    const key = `${card.cardId}|${card.mod}|${note.mod}|${edit?.id ?? ''}|${getModelSignature(model)}`;
    const existing = this.entries.get(card.cardId);
    if (existing && existing.key === key) return existing.value;
    const value = parser(card, note, model, edit);
    this.entries.set(card.cardId, { key, value });
    return value;
  }

  prune(activeIds: Set<number>) {
    for (const cardId of this.entries.keys()) {
      if (!activeIds.has(cardId)) this.entries.delete(cardId);
    }
  }
}

export function buildReviewCards(
  profile: LocalAnkiProfile,
  now: string,
  cache?: CardContentCache,
  parser: CardContentParser = cardContent,
) {
  const settings = profile.settings;
  const cards: AnkiReviewCard[] = [];
  const dueCards: AnkiReviewCard[] = [];
  const counts = new Map<string, { total: number; due: number }>();
  const activeIds = new Set<number>();
  if (cache && profile.meta) {
    cache.setScope(profile.meta.profileId, profile.meta.collectionId);
  }
  for (const card of profile.cards) {
    if (card.queue === -1 || card.suspended === true) continue;
    const note = profile.notes.get(card.note);
    if (!note) continue;
    activeIds.add(card.cardId);
    const progress = profile.progress.get(card.cardId);
    const pending = profile.edits.get(card.note);
    const prefs = profile.preferences.get(card.cardId);
    const edit = pending?.baseRevision.note === note.mod ? pending : undefined;
    const activeTags = edit?.tags !== undefined ? edit.tags : note.tags;
    const model = profile.models.get(card.modelName);
    const content = cache ? cache.get(card, note, model, edit, parser) : parser(card, note, model, edit);
    const specialty = profile.specialties.get(card.deckName) ?? inferSpecialtyFromDeck(card.deckName, activeTags);
    const cardFlag = prefs && (prefs.flag !== undefined || prefs.flagged !== undefined)
      ? normalizeAnkiFlag(prefs.flag, prefs.flagged)
      : normalizeAnkiFlag(card.flags);
    const record: AnkiReviewCard = {
      ...content,
      cardId: card.cardId,
      noteId: card.note,
      deckName: card.deckName,
      specialty,
      tags: activeTags,
      flag: cardFlag,
      flagged: cardFlag > 0,
      lapses: card.lapses,
      linkedLectureId: prefs?.lectureId ?? null,
      baseRevision: {
        card: card.mod,
        note: note.mod,
        ...(profile.meta?.collectionId ? { last_review: typeof card.lastReview === 'number' ? card.lastReview : null } : {}),
      },
      previousReviewId: progress?.id ?? null,
    };
    const count = counts.get(card.deckName) ?? { total: 0, due: 0 };
    count.total++;
    const clock = profile.meta?.scheduler;
    const observed = clock && (card.queue === 2 || card.queue === 3)
      ? { ...card, dueOffset: card.due - clock.today - schedulerOffset(clock, Date.parse(now)), observedAt: now }
      : card;
    const provisionalDue = progress?.provisional && Date.parse(progress.provisional.dueAt) <= Date.parse(now);
    if (!progress || (progress.provisional ? provisionalDue : progress.rating === 1)) {
      if (provisionalDue || inSelection(observed, { deck: '', subdecks: true, horizon: 'today' }, now)) {
        count.due++;
        dueCards.push(record);
      }
      if (inSelection(observed, provisionalDue ? { ...settings, horizon: 'whole' } : settings, now)) cards.push(record);
    }
    counts.set(card.deckName, count);
  }
  cache?.prune(activeIds);
  cards.sort((a, b) => {
    const first = profile.progress.get(a.cardId)?.createdAt ?? '';
    const second = profile.progress.get(b.cardId)?.createdAt ?? '';
    return first.localeCompare(second);
  });
  const decks = profile.decks.map(deck => ({
    deckName: deck.name,
    specialty: profile.specialties.get(deck.name) ?? inferSpecialtyFromDeck(deck.name),
    totalCards: counts.get(deck.name)?.total ?? 0,
    dueCards: counts.get(deck.name)?.due ?? 0,
  })).sort((a, b) => a.deckName.localeCompare(b.deckName));
  return { reviewCards: cards, dueCards, decks };
}

export interface BridgeConnectResult {
  url: string;
  token: string;
  listing: BridgeDecks;
  hasSavedToken: boolean;
}

export type AutoReconnectResult =
  | { status: 'no-token'; hasSavedToken: false }
  | { status: 'invalid-url'; hasSavedToken: true }
  | { status: 'connected'; url: string; token: string; listing: BridgeDecks; hasSavedToken: true }
  | { status: 'unauthorized'; hasSavedToken: boolean; cleared: boolean; message: string }
  | { status: 'offline'; hasSavedToken: true; message: string };

export function shouldApplyAutoReconnect(context: {
  canceled: boolean;
  previewMode: boolean;
  dryRunMode: boolean;
  currentGen: number;
  requestGen: number;
  hasActiveBridge: boolean;
}): boolean {
  return !context.canceled
    && !context.previewMode
    && !context.dryRunMode
    && context.currentGen === context.requestGen
    && !context.hasActiveBridge;
}

const isUnauthorizedBridgeError = (failure: unknown) =>
  (failure instanceof BridgeError && failure.status === 401) ||
  (failure instanceof Error && failure.message === BRIDGE_TOKEN_REJECTED_MESSAGE);

export async function connectBridgeSession(
  db: AnkiDb,
  rawUrl: string,
  suppliedToken: string,
  remember: boolean,
  readDecks: typeof readBridgeDecks = readBridgeDecks,
  signal?: AbortSignal,
): Promise<BridgeConnectResult> {
  const url = validateAnkiBridgeUrl(rawUrl);
  if (!url.valid) throw new Error('أدخل عنوان HTTPS للجسر أو عنوان HTTP محلياً.');
  const trimmed = suppliedToken.trim();
  const saved = trimmed ? '' : (await db.savedBridgeToken()).trim();
  const effectiveToken = trimmed || saved;
  signal?.throwIfAborted();
  if (!effectiveToken) throw new BridgeError('أدخل رابط الجسر ورمز الجهاز أولاً.');

  let decks: BridgeDecks;
  try {
    decks = await readDecks(url.normalized, effectiveToken);
  } catch (failure) {
    signal?.throwIfAborted();
    if (isUnauthorizedBridgeError(failure)) {
      await db.clearBridgeTokenIfMatches(effectiveToken);
    }
    throw failure;
  }

  signal?.throwIfAborted();
  await db.updateConnection({ url: url.normalized, rememberBridgeToken: remember });
  signal?.throwIfAborted();
  if (remember) await db.saveBridgeToken(effectiveToken);
  else await db.clearBridgeToken();
  return { url: url.normalized, token: effectiveToken, listing: decks, hasSavedToken: remember };
}

export async function autoReconnectBridge(
  db: AnkiDb,
  config: AnkiBridgeConfig,
  readDecks: typeof readBridgeDecks = readBridgeDecks,
  options?: { canClearToken?: () => boolean },
): Promise<AutoReconnectResult> {
  const savedToken = (await db.savedBridgeToken()).trim();
  if (!savedToken) return { status: 'no-token', hasSavedToken: false };
  const url = validateAnkiBridgeUrl(config.url);
  if (!url.valid) return { status: 'invalid-url', hasSavedToken: true };
  try {
    const listing = await readDecks(url.normalized, savedToken);
    return { status: 'connected', url: url.normalized, token: savedToken, listing, hasSavedToken: true };
  } catch (failure) {
    if (isUnauthorizedBridgeError(failure)) {
      if (options?.canClearToken && !options.canClearToken()) {
        return { status: 'unauthorized', hasSavedToken: true, cleared: false, message: BRIDGE_TOKEN_REJECTED_MESSAGE };
      }
      const cleared = await db.clearBridgeTokenIfMatches(savedToken);
      return { status: 'unauthorized', hasSavedToken: !cleared, cleared, message: BRIDGE_TOKEN_REJECTED_MESSAGE };
    }
    return { status: 'offline', hasSavedToken: true, message: BRIDGE_OFFLINE_NOTICE };
  }
}

export interface DryRunState {
  profileId: string;
  config: AnkiBridgeConfig;
  settings: ProfileSettings;
  preferences: LocalAnkiProfile['preferences'];
  specialties: LocalAnkiProfile['specialties'];
  progress: LocalAnkiProfile['progress'];
  baseProgress: LocalAnkiProfile['progress'];
  edits: LocalAnkiProfile['edits'];
  daily: LocalAnkiProfile['daily'];
  suspendedCardIds: Set<number>;
  queue: QueuedEvent[];
}

export function createDryRunState(profile: LocalAnkiProfile, config: AnkiBridgeConfig): DryRunState {
  return {
    profileId: profile.meta?.profileId ?? '',
    config: { ...config },
    settings: { ...profile.settings },
    preferences: new Map(profile.preferences),
    specialties: new Map(profile.specialties),
    progress: new Map(profile.progress),
    baseProgress: new Map(profile.progress),
    edits: new Map(profile.edits),
    daily: new Map(profile.daily),
    suspendedCardIds: new Set(),
    queue: [],
  };
}

export function dryRunProfileView(base: LocalAnkiProfile, state: DryRunState): LocalAnkiProfile {
  if ((base.meta?.profileId ?? '') !== state.profileId) return base;
  const cards = state.suspendedCardIds.size
    ? base.cards.map(card => state.suspendedCardIds.has(card.cardId)
      ? { ...card, queue: -1, suspended: true, previousQueue: card.queue }
      : card)
    : base.cards;
  return {
    ...base,
    cards,
    settings: state.settings,
    preferences: state.preferences,
    specialties: state.specialties,
    progress: state.progress,
    edits: state.edits,
    daily: state.daily,
  };
}

export function applyDryRunSuspend(state: DryRunState, event: CardSuspendEvent): DryRunState {
  const suspendedCardIds = new Set(state.suspendedCardIds);
  if (event.suspended) suspendedCardIds.add(event.cardId);
  else suspendedCardIds.delete(event.cardId);
  return {
    ...state,
    suspendedCardIds,
    queue: [...state.queue, { event, status: 'pending' }],
  };
}

export function applyDryRunAnswer(
  state: DryRunState,
  event: ReviewEvent,
  dateKey: string,
  provisional?: ProvisionalSchedule,
): DryRunState {
  const progress = new Map(state.progress);
  progress.set(event.cardId, {
    id: event.id,
    rating: event.rating,
    createdAt: event.createdAt,
    ...(provisional ? { provisional } : {}),
  });
  const daily = new Map(state.daily);
  daily.set(dateKey, (daily.get(dateKey) ?? 0) + 1);
  return {
    ...state,
    progress,
    daily,
    queue: [...state.queue, { event, status: 'pending' }],
  };
}

export function applyDryRunUndo(state: DryRunState, dateKeyFor: (iso: string) => string): DryRunState {
  const latest = [...state.queue].reverse().find(item =>
    (item.event.kind === 'review' || item.event.kind === 'card-suspend') && item.status === 'pending');
  if (!latest) return state;
  if (latest.event.kind === 'card-suspend') {
    const suspendedCardIds = new Set(state.suspendedCardIds);
    if (latest.event.suspended) suspendedCardIds.delete(latest.event.cardId);
    else suspendedCardIds.add(latest.event.cardId);
    return {
      ...state,
      suspendedCardIds,
      queue: state.queue.filter(item => item.event.id !== latest.event.id),
    };
  }
  if (latest.event.kind !== 'review') return state;
  const event = latest.event;
  const progress = new Map(state.progress);
  const previous = event.previousReviewId
    ? state.queue.find(item => item.event.id === event.previousReviewId && item.event.kind === 'review' &&
        item.status !== 'resolved' && item.status !== 'conflict')
    : undefined;
  if (previous && previous.event.kind === 'review') {
    progress.set(event.cardId, {
      id: previous.event.id,
      rating: previous.event.rating,
      createdAt: previous.event.createdAt,
      ...(previous.event.provisional ? { provisional: previous.event.provisional } : {}),
    });
  } else {
    const original = state.baseProgress.get(event.cardId);
    if (original && original.id === event.previousReviewId) progress.set(event.cardId, original);
    else progress.delete(event.cardId);
  }
  const daily = new Map(state.daily);
  const dayKey = dateKeyFor(event.createdAt);
  const count = daily.get(dayKey) ?? 0;
  if (count <= 1) daily.delete(dayKey);
  else daily.set(dayKey, count - 1);
  return {
    ...state,
    progress,
    daily,
    queue: state.queue.filter(item => item.event.id !== event.id),
  };
}

export function applyDryRunPreference(
  state: DryRunState,
  cardId: number,
  changes: { flag?: AnkiFlag; flagged?: boolean; lectureId?: string | null },
): DryRunState {
  const preferences = new Map(state.preferences);
  const next = { ...preferences.get(cardId), ...changes };
  if (changes.flag !== undefined) {
    const flag = normalizeAnkiFlag(changes.flag);
    next.flag = flag;
    next.flagged = flag > 0;
  } else if (changes.flagged !== undefined) {
    const flag = normalizeAnkiFlag(undefined, changes.flagged);
    next.flag = flag;
    next.flagged = flag > 0;
  }
  preferences.set(cardId, next);
  return { ...state, preferences };
}
