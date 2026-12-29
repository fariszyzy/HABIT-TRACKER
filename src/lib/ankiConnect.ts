import type {
  AnkiBridgeLifecycle, AnkiWebSync, CollectionSnapshot, ConflictResolutionAck, DownloadSelection, PcCard, PcDeck, PcNote,
} from '../types/anki';
import { validateAnkiBridgeUrl } from './ankiCloze';

type BootstrapPage = Omit<CollectionSnapshot, 'cards' | 'notes'> & {
  cards: PcCard[];
  notes: PcNote[];
  offset: number;
  totalCards: number;
  cursor: string | null;
};

export class BridgeError extends Error {
  constructor(message: string, public status?: number, public code?: string) {
    super(message);
    this.name = 'BridgeError';
  }
}

export const ANKI_STARTING = 'جاري تشغيل أنكي على الحاسوب...';
export const WRONG_ANKI_PROFILE = 'ملف أنكي المفتوح مختلف عن الملف المحدّد في الجسر. افتح الملف الصحيح على الحاسوب ثم أعد المحاولة.';
export const ANKI_SYNC_ACTIVE = 'تطبيق أنكي على الحاسوب يجري مزامنة حالياً، حاول مرة أخرى بعد لحظات';
const BRIDGE_BUSY = 'الجسر مشغول بعملية أخرى على المجموعة. أعد المحاولة بعد قليل.';

export interface BridgeHealth extends AnkiBridgeLifecycle {
  ready: boolean;
  profileId?: string;
  collectionId?: string;
  drivePoller?: DrivePollerStatus;
}

interface BridgeObservation {
  signal?: AbortSignal;
  onHealth?: (health: AnkiBridgeLifecycle) => void;
}

type ReadinessOptions = BridgeObservation & { launch?: boolean; onStarting?: (starting: boolean) => void };
export type AnkiBridgeRequest = (request: () => Promise<Response>) => Promise<Response>;

export function bridgeSignal(timeout: number, signal?: AbortSignal): AbortSignal {
  const deadline = AbortSignal.timeout(timeout);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

async function bridgeRead(
  url: string, token: string, route: string, timeout: number, signal?: AbortSignal,
  method = 'GET', query?: Record<string, string>, request?: AnkiBridgeRequest,
) {
  const check = validateAnkiBridgeUrl(url);
  if (!check.valid || !token.trim()) throw new BridgeError('أدخل رابط الجسر ورمز الجهاز أولاً.');
  const endpoint = new URL(route, check.normalized);
  if (query) endpoint.search = new URLSearchParams(query).toString();
  const send = () => fetch(endpoint, {
    method, headers: { Authorization: 'Bearer ' + token.trim() },
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: bridgeSignal(timeout, signal),
  }).catch(() => {
    signal?.throwIfAborted();
    throw new BridgeError('تعذّر الوصول إلى جسر أنكي. يمكنك استخدام البطاقات المحفوظة.');
  });
  signal?.throwIfAborted();
  const response = await (request ? request(send) : send());
  signal?.throwIfAborted();
  if (response.status === 401) throw new BridgeError('رمز الجهاز غير صالح.', 401);
  return response;
}

async function bridgeGet<T>(
  url: string, token: string, route: string, query?: Record<string, string>, timeout = 90_000,
  signal?: AbortSignal, request?: AnkiBridgeRequest,
) {
  const response = await bridgeRead(url, token, route, timeout, signal, 'GET', query, request);
  if (!response.ok) {
    const code = await bridgeResponseCode(response);
    throw bridgeFailure(response.status, code, 'تعذّر قراءة أنكي. افتح الملف المطلوب على الحاسوب وحاول مجدداً.');
  }
  return response.json() as Promise<T>;
}

export async function bridgeResponseCode(response: Response): Promise<string | undefined> {
  const body = await response.clone().json().catch(() => undefined);
  return isWrongAnkiProfile(body) ? 'wrong_profile'
    : typeof body?.error === 'string' ? body.error
    : typeof body?.last_launch_error === 'string' ? body.last_launch_error : undefined;
}

export function isWrongAnkiProfile(report?: AnkiBridgeLifecycle | null) {
  return report?.error === 'wrong_profile' || report?.last_launch_error === 'wrong_profile' ||
    report?.ankiweb_sync?.collection_status === 'wrong_profile';
}

export function bridgeFailure(status: number, code: string | undefined, fallback: string) {
  const message = code === 'wrong_profile' ? WRONG_ANKI_PROFILE
    : code === 'anki_sync_active' ? ANKI_SYNC_ACTIVE
    : code === 'bridge_busy' ? BRIDGE_BUSY : fallback;
  return new BridgeError(message, status, code);
}

export async function readBridgeHealth(url: string, token: string, options: BridgeObservation = {}) {
  const health = await bridgeGet<BridgeHealth>(url, token, '/v1/health', undefined, 2_700, options.signal);
  options.signal?.throwIfAborted();
  options.onHealth?.(health);
  return health;
}

function waitBetweenHealthChecks(delay: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, delay);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function checkLaunchError(health: AnkiBridgeLifecycle) {
  checkBridgeProfile(health);
  if (health.anki_lifecycle === 'error') throw new BridgeError('تعذّر تشغيل أنكي على الحاسوب. افتحه يدوياً ثم أعد المحاولة.');
}

export function checkBridgeProfile(health: AnkiBridgeLifecycle) {
  if (isWrongAnkiProfile(health)) throw new BridgeError(WRONG_ANKI_PROFILE, 409, 'wrong_profile');
}

export function createBridgeReadiness(url: string, token: string, options: ReadinessOptions = {}) {
  let recovered = false;
  let lastHealth: BridgeHealth | undefined;
  const sample = async (signal = options.signal) => {
    const health = await readBridgeHealth(url, token, { ...options, signal });
    checkBridgeProfile(health);
    return lastHealth = health;
  };
  async function recover() {
    recovered = true;
    const signal = bridgeSignal(60_000, options.signal);
    options.onStarting?.(true);
    try {
      const response = await bridgeRead(url, token, '/anki/ensure-ready', 8_000, signal, 'POST');
      if (response.status !== 404 && response.status !== 405) {
        const report = await response.json() as AnkiBridgeLifecycle;
        signal.throwIfAborted();
        options.onHealth?.(report);
        if (isWrongAnkiProfile(report)) throw new BridgeError(WRONG_ANKI_PROFILE, 409, 'wrong_profile');
        if (!response.ok) {
          throw bridgeFailure(response.status, report.error ?? report.last_launch_error ?? undefined,
            'تعذّر تشغيل أنكي على الحاسوب. افتحه يدوياً ثم أعد المحاولة.');
        }
      }
      for (let delay = 1_500; ; delay = Math.min(delay + 500, 2_500)) {
        await waitBetweenHealthChecks(delay, signal);
        const health = await sample(signal).catch(failure => {
          if (failure instanceof BridgeError && failure.code === 'anki_not_ready') return undefined;
          throw failure;
        });
        if (!health) continue;
        if (health.ready) return health;
        checkLaunchError(health);
      }
    } catch (failure) {
      options.signal?.throwIfAborted();
      if (signal.aborted) throw new BridgeError('انتهت مهلة تشغيل أنكي. افتحه على الحاسوب ثم أعد المحاولة.');
      throw failure;
    } finally {
      options.onStarting?.(false);
    }
  }
  return {
    async check() {
      const health = await sample();
      if (health.ready) return health;
      checkLaunchError(health);
      if (options.launch && !recovered && health.capabilities?.ensure_ready === true &&
          (health.anki_lifecycle === 'starting' || health.anki_lifecycle === 'stopped')) {
        return recover();
      }
      throw new BridgeError('أنكي غير جاهز. افتحه على الحاسوب ثم أعد المحاولة.');
    },
    async request(send: () => Promise<Response>) {
      options.signal?.throwIfAborted();
      let response = await send();
      let code = response.status === 503 ? await bridgeResponseCode(response) : undefined;
      if (options.launch && !recovered && code === 'anki_not_ready') {
        const health = lastHealth ?? await sample();
        if (health.capabilities?.ensure_ready === true) {
          await recover();
          options.signal?.throwIfAborted();
          response = await send();
          code = response.status === 503 ? await bridgeResponseCode(response) : undefined;
        }
      }
      if (code === 'anki_sync_active') throw new BridgeError(ANKI_SYNC_ACTIVE, 503, code);
      return response;
    },
  };
}

const transient = (stage?: string) => stage === 'pending' || stage === 'syncing';

function ankiWebSyncInProgress(health: AnkiBridgeLifecycle) {
  const sync = health.ankiweb_sync;
  if (isWrongAnkiProfile(health) || health.anki_lifecycle === 'error' || sync?.last_error_code === 'addon_update_required' ||
      sync?.last_error_code === 'media_sync_disabled' ||
      sync?.media_status === 'error' ||
      (sync && ['full_sync_required', 'auth_required', 'wrong_profile', 'error'].includes(sync.collection_status))) return false;
  return health.anki_lifecycle === 'starting' || transient(sync?.collection_status) || transient(sync?.media_status);
}

export async function watchAnkiWebSync(
  url: string, token: string, initial: AnkiBridgeLifecycle | undefined, options: BridgeObservation,
) {
  const signal = bridgeSignal(90_000, options.signal);
  try {
    // A Desktop commit has no AnkiWeb receipt. Take one health sample to decide whether to wait.
    let health = initial ?? await readBridgeHealth(url, token, { ...options, signal });
    for (let delay = 1_500; ankiWebSyncInProgress(health); delay = Math.min(delay + 500, 2_500)) {
      await waitBetweenHealthChecks(delay, signal);
      health = await readBridgeHealth(url, token, { ...options, signal });
    }
  } catch (failure) {
    options.signal?.throwIfAborted();
    if (signal.aborted) throw new BridgeError('انتهت مهلة متابعة أنكي ويب. تحقّق من حالة المزامنة على الحاسوب.');
    throw failure;
  }
}

export async function requestAnkiWebSync(url: string, token: string, signal: AbortSignal, onHealth?: BridgeObservation['onHealth']) {
  const health = await readBridgeHealth(url, token, { signal, onHealth });
  checkBridgeProfile(health);
  if (health.capabilities?.ankiweb_sync !== true) return undefined;
  const response = await bridgeRead(url, token, '/sync/ankiweb', 8_000, signal, 'POST');
  if (response.status === 404 || response.status === 405) return undefined;
  if (response.status !== 202) {
    throw bridgeFailure(response.status, await bridgeResponseCode(response), 'تعذّر طلب المزامنة مع أنكي ويب.');
  }
  const reply = await response.json() as { ankiweb_sync?: AnkiWebSync };
  if (!reply.ankiweb_sync) throw new BridgeError('تعذّر قراءة حالة المزامنة مع أنكي ويب.');
  return reply.ankiweb_sync;
}

export interface DrivePollerStatus {
  enabled: boolean;
  running: boolean;
  intervalSeconds: number;
  lastIngestAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  archivedBatches: number;
  heldBatches: number;
}

export interface BridgeDeckSummary {
  activeCards: number;
  suspendedCards: number;
  totalCards: number;
}

export interface BridgeDecks {
  profileId: string;
  profileName: string;
  collectionId?: string;
  syncWriteEnabled?: boolean;
  drivePoller?: DrivePollerStatus;
  summary?: BridgeDeckSummary;
  decks: (Pick<PcDeck, 'name' | 'id'> & {
    activeCount?: number;
    suspendedCount?: number;
    totalCount?: number;
  })[];
}

export async function readBridgeDecks(url: string, token: string, options: ReadinessOptions = {}) {
  const readiness = createBridgeReadiness(url, token, options);
  const health = await readiness.check();
  const listing = await bridgeGet<BridgeDecks>(url, token, '/v1/decks', undefined, 8_000, options.signal, readiness.request);
  if (listing.profileId !== health.profileId || listing.collectionId !== health.collectionId ||
      !Array.isArray(listing.decks)) throw new Error('تغيّر ملف أنكي النشط.');
  return { ...listing, ...(listing.drivePoller ?? health.drivePoller ? { drivePoller: listing.drivePoller ?? health.drivePoller } : {}) };
}

export async function triggerBridgeDriveIngest(url: string, token: string, signal?: AbortSignal) {
  const check = validateAnkiBridgeUrl(url);
  if (!check.valid || !token.trim()) throw new Error('أدخل رابط الجسر ورمز الجهاز أولاً.');
  let response: Response;
  try {
    response = await fetch(new URL('/sync/drive/ingest', check.normalized), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: bridgeSignal(60_000, signal),
    });
  } catch {
    signal?.throwIfAborted();
    throw new Error('تعذّر الوصول إلى جسر أنكي.');
  }
  if (response.status === 401) throw new BridgeError('رمز الجهاز غير صالح.', 401);
  if (response.status === 405) throw new BridgeError('دمج نسخ Drive غير مفعّل على هذا الجسر.', 405);
  if (!response.ok) throw bridgeFailure(response.status, await bridgeResponseCode(response), 'تعذّر دمج نسخ Drive حالياً.');
  return response.json() as Promise<{ ok: boolean; drivePoller?: DrivePollerStatus }>;
}

export async function sendConflictResolutions(
  session: { url: string; token: string; profileId: string; collectionId: string },
  resolutions: ConflictResolutionAck[], hasMore: boolean, signal?: AbortSignal, request?: AnkiBridgeRequest,
): Promise<string[]> {
  if (!resolutions.length) return [];
  signal?.throwIfAborted();
  const send = () => fetch(new URL('/sync/conflict-resolutions', session.url), {
    method: 'POST', headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile_id: session.profileId, collection_id: session.collectionId, has_more: hasMore, resolutions }),
    credentials: 'omit', cache: 'no-store', redirect: 'error', signal: bridgeSignal(10_000, signal),
  });
  const response = await (request ? request(send) : send());
  signal?.throwIfAborted();
  if (!response.ok) {
    const code = await bridgeResponseCode(response);
    let fallback = 'تعذّر إرسال تأكيد حلّ التعارض إلى الحاسوب. بقي الحل محفوظاً محلياً، أعد المحاولة.';
    if (response.status === 409) {
      switch (code) {
        case 'resolution_id_reused':
          fallback = 'استُخدم معرّف تأكيد الحل سابقاً لقرار مختلف. بقي الحل محفوظاً محلياً.';
          break;
        case 'event_id_reused':
          fallback = 'استُخدم معرّف الحدث أو الدفعة سابقاً لعملية مختلفة. بقي الحل محفوظاً محلياً.';
          break;
        default:
          fallback = 'رفض الجسر تأكيد حلّ التعارض بسبب اختلاف المجموعة. بقي الحل محفوظاً محلياً.';
      }
    }
    if (response.status === 400 && code === 'ambiguous_batch_acknowledgment') {
      fallback = 'تضمّ الدفعة عدة عمليات وتعذّر تحديد العملية المقصودة بتأكيد الحل. بقي الحل محفوظاً محلياً.';
    }
    throw bridgeFailure(response.status, code, fallback);
  }
  const reply = await response.json().catch(() => undefined);
  if (reply?.profileId !== session.profileId || reply.collectionId !== session.collectionId ||
      !Array.isArray(reply.acknowledgedEventIds)) return [];
  const sent = new Set(resolutions.map(item => item.resolvedEventId));
  return reply.acknowledgedEventIds.filter((id: unknown): id is string => typeof id === 'string' && sent.has(id));
}

export async function downloadAnkiSnapshot(
  url: string, token: string, selection: DownloadSelection, profileId: string,
  onProgress: (loaded: number, total: number) => void,
  signal?: AbortSignal, request?: AnkiBridgeRequest,
): Promise<CollectionSnapshot> {
  let snapshot: CollectionSnapshot | undefined;
  let cursor: string | null = null;
  let expectedCount = 0;
  const notes = new Map<number, PcNote>();
  const cardIds = new Set<number>();
  const cursors = new Set<string>();
  do {
    const page: BootstrapPage = await bridgeGet<BootstrapPage>(url, token, '/v1/bootstrap', cursor ?
      { cursor } : { profile: profileId, deck: selection.deck, subdecks: String(selection.subdecks), horizon: selection.horizon },
    undefined, signal, request);
    if (!snapshot) {
      if (page.profileId !== profileId || page.selection?.deck !== selection.deck ||
          page.selection?.subdecks !== selection.subdecks || page.selection?.horizon !== selection.horizon ||
          !Number.isFinite(Date.parse(page.capturedAt)) || !Array.isArray(page.decks) || !Array.isArray(page.models)) {
        throw new Error('تغيّر الملف أو نطاق التنزيل.');
      }
      expectedCount = page.totalCards;
      snapshot = { ...page, cards: [], notes: [] };
    }
    if (
      page.snapshotId !== snapshot.snapshotId || page.profileId !== snapshot.profileId || page.collectionId !== snapshot.collectionId ||
      page.offset !== snapshot.cards.length || expectedCount !== page.totalCards ||
      !Number.isSafeInteger(expectedCount) || expectedCount < 0 ||
      !Array.isArray(page.cards) || !Array.isArray(page.notes) ||
      (page.cursor !== null && (typeof page.cursor !== 'string' || !page.cards.length || cursors.has(page.cursor)))
    ) throw new Error('تنزيل غير مكتمل. بقيت النسخة المحفوظة متاحة.');

    for (const card of page.cards) {
      if (!Number.isSafeInteger(card.cardId) || !Number.isSafeInteger(card.mod) ||
          typeof card.question !== 'string' || typeof card.answer !== 'string' || cardIds.has(card.cardId)) {
        throw new Error('تنزيل غير مكتمل. بقيت النسخة المحفوظة متاحة.');
      }
      cardIds.add(card.cardId);
      snapshot.cards.push(card);
    }
    for (const note of page.notes) {
      if (!Number.isSafeInteger(note.noteId) || !Number.isSafeInteger(note.mod) || !note.fields || !Array.isArray(note.tags) ||
          (notes.has(note.noteId) && notes.get(note.noteId)?.mod !== note.mod)) {
        throw new Error('تغيّرت ملاحظة أثناء التنزيل. أعد المحاولة.');
      }
      notes.set(note.noteId, note);
    }
    cursor = page.cursor;
    if (cursor) cursors.add(cursor);
    if (snapshot.cards.length > expectedCount) throw new Error('عدد البطاقات المنزّلة غير مطابق.');
    onProgress(snapshot.cards.length, expectedCount);
  } while (cursor);

  if (!snapshot || snapshot.cards.length !== expectedCount || snapshot.cards.some(card => !notes.has(card.note))) {
    throw new Error('تنزيل غير مكتمل. بقيت النسخة المحفوظة متاحة.');
  }
  const { profileName, snapshotId, capturedAt, reviewedToday, decks, models, cards, collectionId, scheduler, deltaCursor } = snapshot;
  const validCursor = typeof deltaCursor === 'number' && Number.isSafeInteger(deltaCursor) && deltaCursor >= 0
    ? deltaCursor : undefined;
  return { profileId, profileName, snapshotId, capturedAt, reviewedToday, decks, models, selection, cards,
    ...(collectionId ? { collectionId, scheduler } : {}),
    ...(validCursor !== undefined ? { deltaCursor: validCursor } : {}),
    notes: [...notes.values()] };
}
