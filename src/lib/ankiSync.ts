import type { PcCard, PcModel, PcNote, SyncDelta, SyncReceipt } from '../types/anki';
import type { AnkiDb } from './ankiDb';
import { eventManifest, requiredMedia } from './ankiDrive';
import { cacheMediaForNotes, stageEventMedia } from './ankiMedia';

interface SyncSession {
  url: string;
  token: string;
  profileId: string;
  collectionId: string;
}

export async function synchronize(
  db: AnkiDb,
  session: SyncSession,
  onMediaProgress?: (loaded: number, total: number) => void,
) {
  const { profileId, collectionId } = session;
  const local = await db.readProfile(profileId);
  if (local.meta?.collectionId !== collectionId) throw new Error('نزّل نفس مجموعة أنكي قبل إرسال التغييرات.');
  const cursor = local.meta.deltaCursor ?? 0;
  const all = await db.queue(profileId);
  const queue = all.filter(row => row.event.collectionId === collectionId &&
    (row.status === 'pending' || row.status === 'backed-up-awaiting-merge'));
  const identity = { profile_id: profileId, collection_id: collectionId };
  const receipts = new Map<string, SyncReceipt>();
  const device = await db.deviceId();

  for (let offset = 0; offset < queue.length; offset += 50) {
    const rows = queue.slice(offset, offset + 50);
    const ids = rows.map(row => row.event.id);
    const status = await request<{ events: SyncReceipt[] }>('/sync/status', { ...identity, event_ids: ids });
    record(status.events, ids);
    const batches = [];
    for (const row of rows) {
      const event = row.event;
      const known = receipts.get(event.id)?.status;
      if (known === 'applied' || known === 'conflict') continue;
      const refs = await requiredMedia(db, event);
      await stageEventMedia(db, session, [event]);
      if (!await db.submit(event)) continue;
      batches.push(eventManifest(event, device, refs));
    }
    if (batches.length) {
      const sent = await request<{ events: SyncReceipt[] }>('/sync/push', { ...identity, batches });
      record(sent.events, batches.map(batch => batch.batch_id));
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
  await db.applySync(profileId, collectionId, cursor, pages, [...receipts.values()]);
  const updatedNotes = new Map<number, PcNote>();
  const updatedCards = new Map<number, PcCard>();
  const updatedModels = new Map<string, PcModel>();
  for (const page of pages) {
    for (const model of page.models ?? []) updatedModels.set(model.name, model);
    for (const change of page.changes) {
      if (change.record === null) continue;
      if (change.kind === 'notes') updatedNotes.set(change.id, change.record);
      else if (change.record.queue !== -1) updatedCards.set(change.id, change.record);
    }
  }
  let missingMedia = 0;
  if (updatedNotes.size || updatedCards.size) {
    missingMedia = await cacheMediaForNotes(
      db,
      { url: session.url, token: session.token, profileId, collectionId },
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
    legacy: all.filter(row => !row.event.collectionId && row.status !== 'resolved').length,
    missingMedia,
    conflicts,
    tagConflicts,
  };

  function record(events: SyncReceipt[], requested: string[]) {
    if (!Array.isArray(events) || events.length !== requested.length ||
      new Set(events.map(item => item.eventId)).size !== requested.length || events.some(item => !requested.includes(item.eventId))) {
      throw new Error('لم يُؤكّد الحاسوب كل التغييرات المطلوبة.');
    }
    for (const event of events) receipts.set(event.eventId, event);
  }

  async function request<T>(path: string, data?: unknown): Promise<T> {
    const response = await fetch(new URL(path, session.url), {
      method: data === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + session.token,
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data), credentials: 'omit', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(90_000),
    });
    if (response.status === 409) throw new Error('تغيّر ملف أنكي أو تعذّر التحقق من التغييرات. بقيت القائمة محفوظة.');
    if (!response.ok) throw new Error('تعذّرت المزامنة مع الحاسوب. بقيت القائمة محفوظة.');
    const reply = await response.json();
    if (reply.profileId !== profileId || reply.collectionId !== collectionId) throw new Error('تغيّر ملف أنكي النشط.');
    return reply as T;
  }
}
