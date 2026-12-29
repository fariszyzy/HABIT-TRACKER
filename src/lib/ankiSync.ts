import type { PcCard, PcModel, PcNote, ReviewEvent, SyncDelta, SyncReceipt } from '../types/anki';
import type { AnkiDb } from './ankiDb';
import { eventManifest, requiredMedia } from './ankiDrive';
import { AnkiMediaConflict, cacheMediaForNotes, stageEventMedia } from './ankiMedia';
import { BridgeError, bridgeFailure, bridgeResponseCode, bridgeSignal, checkBridgeProfile, readBridgeHealth, sendConflictResolutions,
  type AnkiBridgeRequest } from './ankiConnect';
import { reviewDependents } from './ankiConflicts';

interface SyncSession {
  url: string;
  token: string;
  profileId: string;
  collectionId: string;
  signal?: AbortSignal;
  request?: AnkiBridgeRequest;
  conflictResolutions?: boolean;
  paginatedConflictResolutions?: boolean;
}

export async function acknowledgePendingResolutions(db: AnkiDb, session: SyncSession, all?: Awaited<ReturnType<AnkiDb['queue']>>) {
  const { profileId, collectionId, signal } = session;
  const pending = (all ?? await db.queue(profileId)).flatMap(row => row.event.collectionId === collectionId &&
    row.resolutionAck && !row.resolutionAcknowledged ? [row.resolutionAck] : []);
  if (!pending.length) return;
  const pageSize = 50;
  let supported = session.conflictResolutions;
  let paginated = session.paginatedConflictResolutions;
  if (supported === undefined) {
    const health = await readBridgeHealth(session.url, session.token, { signal });
    checkBridgeProfile(health);
    supported = health.capabilities?.conflict_resolutions === true;
    paginated = health.capabilities?.paginated_conflict_resolutions === true;
  }
  if (!supported) return 'حدّث جسر أنكي على الحاسوب لإرسال قرارات حلّ التعارض ومتابعة المزامنة. بقيت القرارات محفوظة محلياً.';

  if (pending.length > pageSize && paginated !== true) {
    return 'حدّث جسر أنكي على الحاسوب ليتمكّن من تأكيد قرارات حلّ التعارض على عدة صفحات. بقيت القرارات محفوظة محلياً.';
  }
  for (let offset = 0; offset < pending.length; offset += pageSize) {
    const batch = pending.slice(offset, offset + pageSize);
    const hasMore = offset + pageSize < pending.length;
    let acknowledged: string[];
    try {
      acknowledged = await sendConflictResolutions(session, batch, hasMore, signal, session.request);
    } catch (failure) {
      signal?.throwIfAborted();
      if (failure instanceof BridgeError) {
        if (failure.code !== 'wrong_profile' &&
            (failure.status === 409 || failure.status === 400 && failure.code === 'ambiguous_batch_acknowledgment')) {
          return failure.message;
        }
        throw failure;
      }
      throw new BridgeError('تعذّر إرسال تأكيد حلّ التعارض إلى الحاسوب. بقي الحل محفوظاً محلياً، أعد المحاولة.');
    }
    signal?.throwIfAborted();
    if (acknowledged.length) await db.acknowledgeConflictResolutions(profileId, collectionId, acknowledged);
    if (new Set(acknowledged).size !== batch.length) {
      return 'لم يؤكّد الحاسوب جميع قرارات حلّ التعارض. بقيت القرارات محفوظة محلياً، أعد المحاولة.';
    }
  }
}

export async function synchronize(
  db: AnkiDb,
  session: SyncSession,
  onMediaProgress?: (loaded: number, total: number) => void,
  onDesktopCommit?: () => void,
) {
  const { profileId, collectionId } = session;
  const local = await db.readProfile(profileId);
  if (local.meta?.collectionId !== collectionId) throw new Error('نزّل نفس مجموعة أنكي قبل إرسال التغييرات.');
  const cursor = local.meta.deltaCursor ?? 0;
  const all = await db.queue(profileId);
  const legacy = all.filter(row => !row.event.collectionId && row.status !== 'resolved').length;
  const resolutionError = await acknowledgePendingResolutions(db, session, all);
  if (resolutionError) return { applied: 0, legacy, missingMedia: 0, conflicts: 0, tagConflicts: 0, resolutionError };
  const queue = all.filter(row => row.event.collectionId === collectionId &&
    (row.status === 'pending' || row.status === 'backed-up-awaiting-merge'));
  const identity = { profile_id: profileId, collection_id: collectionId };
  const receipts = new Map<string, SyncReceipt>();
  const device = await db.deviceId();
  const reviewRoots = new Map<string, ReviewEvent>();
  for (const row of all) {
    if (row.event.kind === 'review' && row.event.collectionId === collectionId &&
        (row.status === 'conflict' || row.resolution === 'keep-pc')) reviewRoots.set(row.event.id, row.event);
  }

  for (let offset = 0; offset < queue.length; offset += 50) {
    const rows = queue.slice(offset, offset + 50);
    const ids = rows.map(row => row.event.id);
    const status = await request<{ events: SyncReceipt[] }>('/sync/status', { ...identity, event_ids: ids });
    record(status.events, ids);
    for (const row of rows) {
      if (row.event.kind === 'review' && receipts.get(row.event.id)?.status === 'conflict') {
        reviewRoots.set(row.event.id, row.event);
      }
    }
    const blockedReviews = new Set(reviewDependents(all, reviewRoots).map(row => row.event.id));
    const batches = [];
    for (const row of rows) {
      const event = row.event;
      const known = receipts.get(event.id)?.status;
      if (known === 'applied' || known === 'conflict') continue;
      if (blockedReviews.has(event.id)) {
        receipts.set(event.id, { eventId: event.id, status: 'conflict', result: { reason: 'previous_review_unresolved' } });
        continue;
      }
      let refs;
      try {
        refs = await requiredMedia(db, event);
        await stageEventMedia(db, session, [event]);
      } catch (error) {
        if (!(error instanceof AnkiMediaConflict)) throw error;
        receipts.set(event.id, { eventId: event.id, status: 'conflict', result: {
          reason: 'media_verification_failed', details: { media: [error.evidence], mediaError: error.message },
        } });
        continue;
      }
      session.signal?.throwIfAborted();
      if (!await db.submit(event)) continue;
      batches.push(eventManifest(event, device, refs));
    }
    if (batches.length) {
      const sent = await request<{ events: SyncReceipt[] }>('/sync/push', { ...identity, batches });
      record(sent.events, batches.map(batch => batch.batch_id));
      if (sent.events.some(event => event.status === 'applied')) onDesktopCommit?.();
      for (const row of rows) {
        if (row.event.kind === 'review' && receipts.get(row.event.id)?.status === 'conflict') {
          reviewRoots.set(row.event.id, row.event);
        }
      }
    }
  }
  if (queue.length === 0) await request('/sync/push', { ...identity, batches: [] });
  const pages: SyncDelta[] = [];
  let next = cursor;
  do {
    const query = new URLSearchParams({ profile: profileId, collection: collectionId, cursor: String(next) });
    const page = await request<SyncDelta>('/sync/delta?' + query);
    if (!Array.isArray(page.changes) || !Number.isSafeInteger(page.cursor) || page.cursor < next ||
        page.hasMore && page.cursor === next) throw new Error('استجابة مزامنة غير مكتملة.');
    next = page.cursor;
    pages.push(page);
  } while (pages.at(-1)?.hasMore);
  session.signal?.throwIfAborted();
  await db.applySync(profileId, collectionId, cursor, pages, [...receipts.values()]);
  const updatedNotes = new Map<number, PcNote>();
  const updatedCards = new Map<number, PcCard>();
  const updatedModels = new Map<string, PcModel>();
  for (const page of pages) {
    for (const model of page.models ?? []) updatedModels.set(model.name, model);
    for (const change of page.changes) {
      if (change.kind === 'notes') {
        if (change.record === null) updatedNotes.delete(change.id);
        else updatedNotes.set(change.id, change.record);
      } else if (change.record === null || change.record.queue === -1) {
        updatedCards.delete(change.id);
      } else updatedCards.set(change.id, change.record);
    }
    for (const id of page.deletedCardIds ?? []) updatedCards.delete(id);
    for (const id of page.deletedNoteIds ?? []) updatedNotes.delete(id);
  }
  let missingMedia = 0;
  if (updatedNotes.size || updatedCards.size) {
    missingMedia = await cacheMediaForNotes(
      db,
      session,
      [...updatedNotes.values()],
      [...updatedModels.values()],
      onMediaProgress,
      [...updatedCards.values()],
    );
  }
  const receiptList = [...receipts.values()];
  const conflicts = receiptList.filter(row => row.status === 'conflict').length;
  const tagConflicts = receiptList.filter(row => {
    if (row.status !== 'conflict' || !row.result || !('reason' in row.result)) return false;
    return row.result.reason === 'overlapping_tags' || Boolean(row.result.details?.tags);
  }).length;
  return {
    applied: receiptList.filter(row => row.status === 'applied').length,
    legacy,
    missingMedia,
    conflicts,
    tagConflicts,
    resolutionError,
  };

  function record(events: SyncReceipt[], requested: string[]) {
    if (!Array.isArray(events) || events.length !== requested.length ||
      new Set(events.map(item => item.eventId)).size !== requested.length || events.some(item => !requested.includes(item.eventId))) {
      throw new Error('لم يُؤكّد الحاسوب كل التغييرات المطلوبة.');
    }
    for (const event of events) receipts.set(event.eventId, event);
  }

  async function request<T>(path: string, data?: unknown): Promise<T> {
    session.signal?.throwIfAborted();
    const send = () => fetch(new URL(path, session.url), {
      method: data === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + session.token,
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data), credentials: 'omit', cache: 'no-store', redirect: 'error',
      signal: bridgeSignal(90_000, session.signal),
    });
    const response = await (session.request ? session.request(send) : send());
    session.signal?.throwIfAborted();
    if (!response.ok) throw bridgeFailure(response.status, await bridgeResponseCode(response), response.status === 409
      ? 'تغيّر ملف أنكي أو تعذّر التحقق من التغييرات. بقيت القائمة محفوظة.'
      : 'تعذّرت المزامنة مع الحاسوب. بقيت القائمة محفوظة.');
    const reply = await response.json();
    if (reply.profileId !== profileId || reply.collectionId !== collectionId) throw new Error('تغيّر ملف أنكي النشط.');
    return reply as T;
  }
}
