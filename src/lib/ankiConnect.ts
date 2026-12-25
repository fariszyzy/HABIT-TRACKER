import type { CollectionSnapshot, DownloadSelection, PcCard, PcDeck, PcNote } from '../types/anki';
import { validateAnkiBridgeUrl } from './ankiCloze';

type BootstrapPage = Omit<CollectionSnapshot, 'cards' | 'notes'> & {
  cards: PcCard[];
  notes: PcNote[];
  offset: number;
  totalCards: number;
  cursor: string | null;
};

export class BridgeError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = 'BridgeError';
  }
}

async function bridgeGet<T>(url: string, token: string, route: string, query?: Record<string, string>, timeout = 90_000) {
  const check = validateAnkiBridgeUrl(url);
  if (!check.valid || !token.trim()) throw new BridgeError('أدخل رابط الجسر ورمز الجهاز أولاً.');
  const endpoint = new URL(route, check.normalized);
  if (query) endpoint.search = new URLSearchParams(query).toString();
  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers: { Authorization: 'Bearer ' + token.trim() },
      credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new BridgeError('تعذّر الوصول إلى جسر أنكي. يمكنك استخدام البطاقات المحفوظة.');
  }
  if (response.status === 401) throw new BridgeError('رمز الجهاز غير صالح.', 401);
  if (!response.ok) throw new BridgeError('تعذّر قراءة أنكي. افتح الملف المطلوب على الحاسوب وحاول مجدداً.', response.status);
  return response.json() as Promise<T>;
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

export async function readBridgeDecks(url: string, token: string) {
  const health = await bridgeGet<{ ready: boolean; profileId: string; collectionId?: string; drivePoller?: DrivePollerStatus }>(url, token, '/v1/health', undefined, 2_700);
  if (!health.ready) throw new Error('أنكي غير جاهز على الحاسوب.');
  const listing = await bridgeGet<BridgeDecks>(url, token, '/v1/decks', undefined, 8_000);
  if (listing.profileId !== health.profileId || listing.collectionId !== health.collectionId ||
      !Array.isArray(listing.decks)) throw new Error('تغيّر ملف أنكي النشط.');
  return { ...listing, ...(listing.drivePoller ?? health.drivePoller ? { drivePoller: listing.drivePoller ?? health.drivePoller } : {}) };
}

export async function triggerBridgeDriveIngest(url: string, token: string) {
  const check = validateAnkiBridgeUrl(url);
  if (!check.valid || !token.trim()) throw new Error('أدخل رابط الجسر ورمز الجهاز أولاً.');
  let response: Response;
  try {
    response = await fetch(new URL('/sync/drive/ingest', check.normalized), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new Error('تعذّر الوصول إلى جسر أنكي.');
  }
  if (response.status === 401) throw new BridgeError('رمز الجهاز غير صالح.', 401);
  if (response.status === 405) throw new BridgeError('دمج نسخ Drive غير مفعّل على هذا الجسر.', 405);
  if (!response.ok) throw new BridgeError('تعذّر دمج نسخ Drive حالياً.', response.status);
  return response.json() as Promise<{ ok: boolean; drivePoller?: DrivePollerStatus }>;
}

export async function downloadAnkiSnapshot(
  url: string, token: string, selection: DownloadSelection, profileId: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<CollectionSnapshot> {
  let snapshot: CollectionSnapshot | undefined;
  let cursor: string | null = null;
  let expectedCount = 0;
  const notes = new Map<number, PcNote>();
  const cardIds = new Set<number>();
  const cursors = new Set<string>();
  do {
    const page: BootstrapPage = await bridgeGet<BootstrapPage>(url, token, '/v1/bootstrap', cursor ?
      { cursor } : { profile: profileId, deck: selection.deck, subdecks: String(selection.subdecks), horizon: selection.horizon });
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
