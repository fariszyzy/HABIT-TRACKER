import {
  DEFAULT_ANKI_AMBOSS_SETTINGS, DEFAULT_ANKI_CONFIG, normalizeAnkiFlag,
  type AmbossDefinitionCacheMap, type AnkiAmbossCredential, type AnkiAmbossSettings, type AnkiBridgeConfig, type AnkiFlag,
  type CardSuspendEvent, type CollectionSnapshot, type DriveReservation,
  type LocalMedia, type NoteCreateEvent, type NoteEditEvent, type PcCard, type PcDeck, type PcModel, type PcNote,
  type PendingEvent, type QueuedEvent, type ReviewEvent,
  type ConflictPcEvidence, type ConflictResolutionAck, type ConflictResolutionChoice,
  type ReviewHorizon, type SyncReceipt, type SyncDelta, type ProvisionalSchedule,
} from '../types/anki';

export const AMBOSS_DEF_CACHE_MAX_ENTRIES = 500;

export function pruneAmbossDefinitionCacheEntries(
  raw: AmbossDefinitionCacheMap,
  maxEntries = AMBOSS_DEF_CACHE_MAX_ENTRIES,
): AmbossDefinitionCacheMap {
  const valid = Object.entries(raw).filter(([, entry]) => (
    entry &&
    typeof entry === 'object' &&
    entry.definition &&
    typeof entry.definition === 'object' &&
    typeof entry.definition.eid === 'string' &&
    entry.definition.eid.trim().length > 0 &&
    typeof entry.definition.title === 'string' &&
    typeof entry.lastAccessedAt === 'number' &&
    Number.isFinite(entry.lastAccessedAt)
  ));
  if (valid.length <= maxEntries) {
    return Object.fromEntries(valid);
  }
  valid.sort((a, b) => b[1].lastAccessedAt - a[1].lastAccessedAt);
  return Object.fromEntries(valid.slice(0, maxEntries));
}
import { toLocalDateKey } from '../utils/habitEngine';
import { mediaNames, requiredMedia } from './ankiMedia';
import { buildConflictReplacement, conflictEvidence, conflictPc, reviewDependents } from './ankiConflicts';
import { stripAnkiHtml } from './ankiCloze';

export interface DriveAuthSession {
  accessToken: string;
  expiresAt: number;
  userDisplayName: string;
  userEmail: string;
  connectedAt: number;
  source: 'gis' | 'native' | 'bridge' | 'cloud';
}

export interface EqaaSyncMeta {
  fileId?: string;
  modifiedTime?: string;
  headRevisionId?: string;
  lastSyncedAt?: string;
  lastPushAt?: string;
  lastError?: string;
  deviceId?: string;
  /** Per-record ISO updatedAt timestamps keyed by domain:id */
  updatedAt?: {
    habits?: Record<string, string>;
    logs?: Record<string, string>;
    habitProgress?: Record<string, string>;
    excuses?: Record<string, string>;
    logNotes?: Record<string, string>;
    dayNotes?: Record<string, string>;
    smleLectures?: Record<string, string>;
    smleSettings?: string;
  };
  /** Per-record ISO delete tombstones keyed by domain:id */
  tombstones?: {
    habits?: Record<string, string>;
    logs?: Record<string, string>;
    habitProgress?: Record<string, string>;
    excuses?: Record<string, string>;
    logNotes?: Record<string, string>;
    dayNotes?: Record<string, string>;
    smleLectures?: Record<string, string>;
  };
}

export interface ProfileSettings {
  deck: string;
  horizon: ReviewHorizon;
  subdecks: boolean;
}

export const DEFAULT_PROFILE_SETTINGS: ProfileSettings = { deck: '', horizon: 'today', subdecks: true };

export type CollectionMeta = Omit<CollectionSnapshot, 'cards' | 'notes' | 'decks' | 'models'> & {
  lastSyncTimestamp: string;
  cursor: string;
  deltaCursor?: number;
};

type CardPreference = { flag?: AnkiFlag; flagged?: boolean; lectureId?: string | null };
type Progress = { id: string; rating: ReviewEvent['rating']; createdAt: string; provisional?: ProvisionalSchedule };
type Entry<T> = { key: IDBValidKey; value: T };
type LibraryMedia = { hash: string; mime: string; size: number };
type StoredMedia = Omit<LocalMedia, 'blob'> & { blob: Blob | ArrayBuffer };

function restoreMedia(file: StoredMedia): LocalMedia {
  return { ...file, blob: file.blob instanceof Blob ? file.blob : new Blob([file.blob], { type: file.mime }) };
}
const entityStores = ['cards', 'notes', 'decks', 'models'] as const;
const stores = [
  ...entityStores, 'collections', 'settings', 'specialties', 'cardPreferences', 'reviews',
  'queue', 'progress', 'daily', 'noteEdits', 'media', 'libraryMedia', 'libraryBlobs',
] as const;
type Store = typeof stores[number];

const request = <T>(result: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  result.onsuccess = () => resolve(result.result);
  result.onerror = () => reject(result.error);
});
const range = (profile: string) => IDBKeyRange.bound([profile], [profile, []], false, true);

export function openAnkiDb(name = 'habit-tracker-anki'): Promise<AnkiDb> {
  const open = indexedDB.open(name, 2);
  open.onupgradeneeded = () => {
    for (const store of stores) {
      if (!open.result.objectStoreNames.contains(store)) open.result.createObjectStore(store, { keyPath: 'key' });
    }
  };
  open.onblocked = () => { /* An existing tab closes on versionchange. */ };
  return request(open).then(db => {
    db.onversionchange = () => db.close();
    return new AnkiDb(db);
  });
}

export class AnkiDb {
  private binaryFallback = false;
  constructor(private db: IDBDatabase) {}
  close() { this.db.close(); }

  private async run<T>(
    names: Store[],
    mode: IDBTransactionMode,
    action: (tx: IDBTransaction) => Promise<T>,
    durability: IDBTransactionDurability = 'strict',
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    const tx = this.db.transaction(names, mode, mode === 'readwrite' ? { durability } : undefined);
    const abort = () => {
      try { tx.abort(); } catch { /* Already finished. */ }
    };
    signal?.addEventListener('abort', abort, { once: true });
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('تعذّر حفظ البيانات محلياً.'));
    });
    // A failed request may abort before the operation unwinds.
    void done.catch(() => {});
    try {
      const value = await action(tx);
      await done;
      signal?.throwIfAborted();
      return value;
    } catch (error) {
      abort();
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  private async get<T>(tx: IDBTransaction, store: Store, key: IDBValidKey): Promise<T | undefined> {
    return (await request<Entry<T> | undefined>(tx.objectStore(store).get(key)))?.value;
  }

  private async entries<T>(tx: IDBTransaction, store: Store, profile?: string) {
    return await request<Entry<T>[]>(tx.objectStore(store).getAll(profile ? range(profile) : undefined));
  }

  private put<T>(tx: IDBTransaction, store: Store, key: IDBValidKey, value: T) {
    tx.objectStore(store).put({ key, value });
  }

  async connection() {
    return this.run(['settings'], 'readonly', async tx => {
      const saved = await this.get<Partial<AnkiBridgeConfig>>(tx, 'settings', 'connection') ?? {};
      return {
        ...DEFAULT_ANKI_CONFIG,
        ...saved,
        hiddenResourceFields: Array.isArray(saved.hiddenResourceFields)
          ? saved.hiddenResourceFields
          : [],
      };
    });
  }

  async updateConnection(changes: Partial<AnkiBridgeConfig>) {
    return this.run(['settings'], 'readwrite', async tx => {
      const old = await this.get<Partial<AnkiBridgeConfig>>(tx, 'settings', 'connection');
      this.put(tx, 'settings', 'connection', { ...DEFAULT_ANKI_CONFIG, ...old, ...changes });
    });
  }

  async savedBridgeToken() {
    return this.run(['settings'], 'readonly', async tx => {
      const token = await this.get<string>(tx, 'settings', 'bridge-token');
      return typeof token === 'string' ? token : '';
    });
  }

  async saveBridgeToken(token: string) {
    const trimmed = token.trim();
    return this.run(['settings'], 'readwrite', async tx => {
      if (!trimmed) tx.objectStore('settings').delete('bridge-token');
      else this.put(tx, 'settings', 'bridge-token', trimmed);
    });
  }

  async clearBridgeToken() {
    return this.run(['settings'], 'readwrite', async tx => {
      tx.objectStore('settings').delete('bridge-token');
    });
  }

  async clearBridgeTokenIfMatches(expectedToken: string): Promise<boolean> {
    const trimmed = expectedToken.trim();
    if (!trimmed) return false;
    return this.run(['settings'], 'readwrite', async tx => {
      const stored = await this.get<string>(tx, 'settings', 'bridge-token');
      if (typeof stored !== 'string' || stored.trim() !== trimmed) return false;
      tx.objectStore('settings').delete('bridge-token');
      return true;
    }, 'strict');
  }

  async getAmbossSettings(profileId: string): Promise<AnkiAmbossSettings> {
    if (!profileId) return { ...DEFAULT_ANKI_AMBOSS_SETTINGS };
    return this.run(['settings'], 'readonly', async tx => {
      const saved = await this.get<Partial<AnkiAmbossSettings>>(tx, 'settings', [profileId, 'amboss-settings']);
      return {
        enabled: typeof saved?.enabled === 'boolean' ? saved.enabled : DEFAULT_ANKI_AMBOSS_SETTINGS.enabled,
        showOnQuestion: saved?.showOnQuestion === true,
        highlightColor: typeof saved?.highlightColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(saved.highlightColor)
          ? saved.highlightColor
          : DEFAULT_ANKI_AMBOSS_SETTINGS.highlightColor,
      };
    });
  }

  async saveAmbossSettings(profileId: string, changes: Partial<AnkiAmbossSettings>): Promise<AnkiAmbossSettings> {
    if (!profileId) throw new Error('الملف غير متاح.');
    return this.run(['settings'], 'readwrite', async tx => {
      const key = [profileId, 'amboss-settings'];
      const old = await this.get<Partial<AnkiAmbossSettings>>(tx, 'settings', key);
      const oldEnabled = typeof old?.enabled === 'boolean' ? old.enabled : DEFAULT_ANKI_AMBOSS_SETTINGS.enabled;
      const next: AnkiAmbossSettings = {
        enabled: changes.enabled ?? oldEnabled,
        showOnQuestion: changes.showOnQuestion ?? (old?.showOnQuestion === true),
        highlightColor: typeof changes.highlightColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(changes.highlightColor)
          ? changes.highlightColor
          : (typeof old?.highlightColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(old.highlightColor)
            ? old.highlightColor
            : DEFAULT_ANKI_AMBOSS_SETTINGS.highlightColor),
      };
      this.put(tx, 'settings', key, next);
      return next;
    }, 'strict');
  }

  async getAmbossCredential(profileId: string): Promise<AnkiAmbossCredential | undefined> {
    if (!profileId) return undefined;
    return this.run(['settings'], 'readonly', async tx => {
      const saved = await this.get<Partial<AnkiAmbossCredential>>(tx, 'settings', [profileId, 'amboss-credential']);
      if (!saved || typeof saved.anonId !== 'string' || typeof saved.userId !== 'string' || typeof saved.token !== 'string') {
        return undefined;
      }
      if (!saved.anonId.trim() || !saved.userId.trim() || !saved.token.trim()) return undefined;
      return {
        anonId: saved.anonId.trim(),
        userId: saved.userId.trim(),
        token: saved.token.trim(),
        source: saved.source === 'template' ? 'template' : 'manual',
        updatedAt: typeof saved.updatedAt === 'number' && Number.isFinite(saved.updatedAt) ? saved.updatedAt : Date.now(),
      };
    });
  }

  async saveAmbossCredential(profileId: string, credential: AnkiAmbossCredential): Promise<void> {
    if (!profileId) throw new Error('الملف غير متاح.');
    await this.run(['settings'], 'readwrite', async tx => {
      this.put(tx, 'settings', [profileId, 'amboss-credential'], credential);
    }, 'strict');
  }

  async clearAmbossCredential(profileId: string): Promise<void> {
    if (!profileId) return;
    await this.run(['settings'], 'readwrite', async tx => {
      tx.objectStore('settings').delete([profileId, 'amboss-credential']);
      tx.objectStore('settings').delete([profileId, 'amboss-def-cache']);
    }, 'strict');
  }

  async getAmbossDefinitionCache(profileId: string): Promise<AmbossDefinitionCacheMap> {
    if (!profileId) return {};
    return this.run(['settings'], 'readonly', async tx => {
      const saved = await this.get<AmbossDefinitionCacheMap>(tx, 'settings', [profileId, 'amboss-def-cache']);
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
      return pruneAmbossDefinitionCacheEntries(saved, AMBOSS_DEF_CACHE_MAX_ENTRIES);
    });
  }

  async saveAmbossDefinitionCache(profileId: string, entries: AmbossDefinitionCacheMap): Promise<void> {
    if (!profileId) throw new Error('الملف غير متاح.');
    const bounded = pruneAmbossDefinitionCacheEntries(entries, AMBOSS_DEF_CACHE_MAX_ENTRIES);
    await this.run(['settings'], 'readwrite', async tx => {
      this.put(tx, 'settings', [profileId, 'amboss-def-cache'], bounded);
    }, 'default');
  }

  async clearAmbossDefinitionCache(profileId: string): Promise<void> {
    if (!profileId) return;
    await this.run(['settings'], 'readwrite', async tx => {
      tx.objectStore('settings').delete([profileId, 'amboss-def-cache']);
    }, 'strict');
  }

  async readModels(profileId: string): Promise<PcModel[]> {
    if (!profileId) return [];
    return this.run(['models'], 'readonly', async tx =>
      (await this.entries<PcModel>(tx, 'models', profileId)).map(row => row.value),
    );
  }

  async readAllTags(profileId: string): Promise<string[]> {
    if (!profileId) return [];
    return this.run(['notes', 'noteEdits'], 'readonly', async tx => {
      const seen = new Set<string>();
      const out: string[] = [];
      const [rows, editRows] = await Promise.all([
        this.entries<PcNote>(tx, 'notes', profileId),
        this.entries<NoteEditEvent>(tx, 'noteEdits', profileId),
      ]);
      const editsByNote = new Map(editRows.map(row => [(row.key as [string, number])[1], row.value]));
      for (const { value: note } of rows) {
        const edit = editsByNote.get(note.noteId);
        const activeTags = edit && edit.baseRevision.note === note.mod && edit.tags !== undefined
          ? edit.tags
          : (note.tags ?? []);
        for (const raw of activeTags) {
          if (typeof raw !== 'string') continue;
          const tag = raw.trim();
          if (!tag) continue;
          const key = tag.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            out.push(tag);
          }
        }
      }
      return out.sort((a, b) => a.localeCompare(b));
    });
  }

  async profiles() {
    return this.run(['collections', 'settings'], 'readonly', async tx => ({
      profiles: (await this.entries<CollectionMeta>(tx, 'collections')).map(entry => entry.value),
      selected: await this.get<string>(tx, 'settings', 'profile'),
    }));
  }

  async selectProfile(id: string) {
    await this.run(['collections', 'settings'], 'readwrite', async tx => {
      if (!await this.get(tx, 'collections', id)) throw new Error('الملف غير متاح.');
      this.put(tx, 'settings', 'profile', id);
    });
  }

  async installSnapshot(snapshot: CollectionSnapshot, legacy?: {
    flags: Record<string, boolean>;
    links: Record<string, string>;
    specialties: Record<string, string>;
  }) {
    const { cards, notes, decks, models, ...meta } = snapshot;
    const profile = meta.profileId;
    await this.run([...entityStores, 'collections', 'settings', 'cardPreferences', 'specialties', 'progress', 'noteEdits',
      'queue', 'libraryMedia', 'libraryBlobs'], 'readwrite', async tx => {
      const current = await this.get<CollectionMeta>(tx, 'collections', profile);
      if (current && Date.parse(current.capturedAt) > Date.parse(meta.capturedAt)) return;
      const changedCollection = current && current.collectionId !== meta.collectionId;
      if (changedCollection) {
        for (const store of ['progress', 'noteEdits', 'cardPreferences', 'specialties', 'libraryMedia'] as const) {
          tx.objectStore(store).delete(range(profile));
        }
      }
      if (changedCollection || !meta.selection.deck && meta.selection.horizon === 'whole') {
        for (const store of entityStores) tx.objectStore(store).delete(range(profile));
      } else {
        tx.objectStore('decks').delete(range(profile));
        tx.objectStore('models').delete(range(profile));
        const cached = await this.entries<CollectionSnapshot['cards'][number]>(tx, 'cards', profile);
        for (const { key, value } of cached) {
          if (inSelection(value, meta.selection, meta.capturedAt)) tx.objectStore('cards').delete(key);
        }
      }
      const pendingSuspendIds = new Set(
        (await this.entries<QueuedEvent>(tx, 'queue', profile))
          .filter(({ value }) => value.status !== 'resolved' && value.status !== 'conflict' && value.event.kind === 'card-suspend' && value.event.suspended)
          .map(({ value }) => (value.event as CardSuspendEvent).cardId),
      );
      for (const card of cards) {
        if (card.queue === -1) continue;
        if (pendingSuspendIds.has(card.cardId)) {
          this.put(tx, 'cards', [profile, card.cardId], {
            ...card, observedAt: meta.capturedAt, queue: -1, suspended: true, previousQueue: card.queue,
          });
          continue;
        }
        this.put(tx, 'cards', [profile, card.cardId], { ...card, observedAt: meta.capturedAt });
      }
      for (const note of notes) this.put(tx, 'notes', [profile, note.noteId], note);
      for (const deck of decks) this.put(tx, 'decks', [profile, deck.id], deck);
      for (const model of models) this.put(tx, 'models', [profile, model.name], model);
      const validCursor = typeof meta.deltaCursor === 'number' && Number.isSafeInteger(meta.deltaCursor) && meta.deltaCursor >= 0
        ? meta.deltaCursor : undefined;
      this.put(tx, 'collections', profile, {
        ...meta, lastSyncTimestamp: new Date().toISOString(), cursor: meta.snapshotId,
        ...(validCursor !== undefined ? { deltaCursor: validCursor } : {}),
      } satisfies CollectionMeta);
      this.put(tx, 'settings', 'profile', profile);
      this.put(tx, 'settings', [profile, 'review'], meta.selection);
      if (legacy && !await this.get(tx, 'settings', 'legacy-migrated')) {
        for (const card of cards) {
          const flagged = legacy.flags[card.cardId];
          const lectureId = legacy.links[card.cardId];
          if (typeof flagged === 'boolean' || typeof lectureId === 'string') {
            const flag = normalizeAnkiFlag(undefined, flagged);
            this.put(tx, 'cardPreferences', [profile, card.cardId], { flag, flagged: flag > 0, lectureId: lectureId || null });
          }
        }
        for (const deck of decks) {
          const specialty = legacy.specialties[deck.name];
          if (typeof specialty === 'string') this.put(tx, 'specialties', [profile, deck.name], specialty);
        }
        this.put(tx, 'settings', 'legacy-migrated', true);
      }
      await this.pruneOrphanLibraryMediaTx(tx);
    });
  }

  async readProfile(profile: string) {
    return this.run([...entityStores, 'collections', 'settings', 'cardPreferences', 'specialties', 'progress', 'noteEdits', 'daily'], 'readonly', async tx => {
      const map = async <K, V>(store: Store) => new Map(
        (await this.entries<V>(tx, store, profile)).map(row => [(row.key as [string, K])[1], row.value]),
      );
      const list = async <V>(store: Store) => (await this.entries<V>(tx, store, profile)).map(row => row.value);
      const [meta, settings, cards, notes, decks, models, preferences, specialties, progress, edits, daily] = await Promise.all([
        this.get<CollectionMeta>(tx, 'collections', profile),
        this.get<ProfileSettings>(tx, 'settings', [profile, 'review']),
        list<CollectionSnapshot['cards'][number]>('cards'),
        map<number, CollectionSnapshot['notes'][number]>('notes'),
        list<CollectionSnapshot['decks'][number]>('decks'),
        map<string, CollectionSnapshot['models'][number]>('models'),
        map<number, CardPreference>('cardPreferences'),
        map<string, string>('specialties'),
        map<number, Progress>('progress'),
        map<number, NoteEditEvent>('noteEdits'),
        map<string, number>('daily'),
      ]);
      return { meta, settings: settings ?? DEFAULT_PROFILE_SETTINGS, cards, notes, decks, models, preferences, specialties, progress, edits, daily };
    });
  }

  async updateProfileSettings(profile: string, changes: Partial<ProfileSettings>) {
    await this.run(['settings'], 'readwrite', async tx => {
      const key = [profile, 'review'];
      const settings = await this.get<ProfileSettings>(tx, 'settings', key) ?? DEFAULT_PROFILE_SETTINGS;
      this.put(tx, 'settings', key, { ...settings, ...changes });
    });
  }

  async setSpecialty(profile: string, deck: string, specialty: string) {
    await this.run(['specialties'], 'readwrite', async tx => {
      this.put(tx, 'specialties', [profile, deck], specialty);
    });
  }

  async updateCardPreference(profile: string, id: number, changes: CardPreference) {
    await this.run(['cardPreferences'], 'readwrite', async tx => {
      const key = [profile, id];
      const old = await this.get<CardPreference>(tx, 'cardPreferences', key);
      const next: CardPreference = { ...old, ...changes };
      if (changes.flag !== undefined) {
        const flag = normalizeAnkiFlag(changes.flag);
        next.flag = flag;
        next.flagged = flag > 0;
      } else if (changes.flagged !== undefined) {
        const flag = normalizeAnkiFlag(undefined, changes.flagged);
        next.flag = flag;
        next.flagged = flag > 0;
      }
      this.put(tx, 'cardPreferences', key, next);
    }, 'default');
  }

  async recordReview(event: ReviewEvent, previousReviewId: string | null, date: string) {
    return this.run(['cards', 'notes', 'reviews', 'queue', 'progress', 'daily'], 'readwrite', async tx => {
      const key = [event.profileId, event.cardId];
      const eventKey = [event.profileId, event.id];
      if (await this.get(tx, 'reviews', eventKey)) return;
      const progress = await this.get<Progress>(tx, 'progress', key);
      const card = await this.get<CollectionSnapshot['cards'][number]>(tx, 'cards', key);
      const note = await this.get<CollectionSnapshot['notes'][number]>(tx, 'notes', [event.profileId, event.noteId]);
      if ((progress?.id ?? null) !== previousReviewId || (progress?.provisional
        ? Date.parse(progress.provisional.dueAt) > Date.parse(event.createdAt) : progress && progress.rating !== 1) ||
          card?.note !== event.noteId || card.mod !== event.baseRevision.card || note?.mod !== event.baseRevision.note) {
        throw new Error('تغيّرت البطاقة في نافذة أخرى. أعد عرضها قبل التقييم.');
      }
      tx.objectStore('reviews').add({ key: eventKey, value: event });
      this.enqueue(tx, event);
      this.put(tx, 'progress', key, {
        id: event.id, rating: event.rating, createdAt: event.createdAt,
        ...(event.provisional ? { provisional: event.provisional } : {}),
      });
      const dateKey = [event.profileId, date];
      this.put(tx, 'daily', dateKey, 1 + (await this.get<number>(tx, 'daily', dateKey) ?? 0));
    });
  }

  private async binaryWrite<T>(write: (asBytes: boolean) => Promise<T>) {
    if (this.binaryFallback) return write(true);
    try { return await write(false); }
    catch (failure) {
      // Some WebKit storage contexts accept structured-cloned binary buffers
      // but fail while preparing a Blob for the very same transaction.
      if (!(failure instanceof DOMException) || !['UnknownError', 'AbortError'].includes(failure.name)) throw failure;
      this.binaryFallback = true;
      return write(true);
    }
  }

  async recordEdit(event: NoteEditEvent, previousEditId: string | null, attachments: LocalMedia[] = []) {
    return this.binaryWrite(async asBytes => {
      const files = new Map(await Promise.all(attachments.map(async file => [
        file.id, { ...file, blob: asBytes ? await file.blob.arrayBuffer() : file.blob } satisfies StoredMedia,
      ] as const)));
      return this.saveEdit(event, previousEditId, files);
    });
  }

  private async saveEdit(event: NoteEditEvent, previousEditId: string | null, files: ReadonlyMap<string, StoredMedia>) {
    await this.run(['notes', 'noteEdits', 'queue', 'media'], 'readwrite', async tx => {
      const key = [event.profileId, event.noteId];
      if (await this.get(tx, 'queue', [event.profileId, event.id])) return;
      const old = await this.get<NoteEditEvent>(tx, 'noteEdits', key);
      const note = await this.get<CollectionSnapshot['notes'][number]>(tx, 'notes', key);
      if ((old?.id ?? null) !== previousEditId || note?.mod !== event.baseRevision.note) {
        throw new Error('تغيّرت الملاحظة. أعد فتح محرّر النص.');
      }
      for (const ref of event.media_refs) {
        const mediaKey = [event.profileId, ref.id];
        const stored = await this.get<StoredMedia>(tx, 'media', mediaKey);
        const file = stored ?? files.get(ref.id);
        const bytes = file?.blob instanceof Blob ? file.blob.size : file?.blob.byteLength;
        if (!file || file.status !== 'local' || file.sha256 !== ref.sha256 || file.name !== ref.name ||
            file.size !== ref.size || bytes !== ref.size || file.mime !== ref.mime) {
          throw new Error('ملف وسائط مطلوب مفقود أو غير صالح.');
        }
        if (!stored) this.put(tx, 'media', mediaKey, file);
      }
      this.enqueue(tx, event);
      this.put(tx, 'noteEdits', key, event);
    });
  }

  private enqueue(tx: IDBTransaction, event: PendingEvent) {
    tx.objectStore('queue').add({ key: [event.profileId, event.id], value: { event, status: 'pending' } satisfies QueuedEvent });
  }

  async queue(profile?: string) {
    return this.run(['queue'], 'readonly', async tx =>
      (await this.entries<QueuedEvent>(tx, 'queue', profile)).map(row => row.value)
        .sort((a, b) => a.event.createdAt.localeCompare(b.event.createdAt)));
  }

  async recordNewNote(event: NoteCreateEvent, attachments: LocalMedia[] = []) {
    return this.binaryWrite(async asBytes => {
      const files = new Map(await Promise.all(attachments.map(async file => [
        file.id, { ...file, blob: asBytes ? await file.blob.arrayBuffer() : file.blob } satisfies StoredMedia,
      ] as const)));
      await this.run(['collections', 'queue', 'media'], 'readwrite', async tx => {
        const meta = await this.get<CollectionMeta>(tx, 'collections', event.profileId);
        if (!meta?.collectionId || meta.collectionId !== event.collectionId) throw new Error('تغيّر ملف أنكي المحفوظ.');
        for (const ref of event.media_refs) {
          const mediaKey = [event.profileId, ref.id];
          const stored = await this.get<StoredMedia>(tx, 'media', mediaKey);
          const file = stored ?? files.get(ref.id);
          const bytes = file?.blob instanceof Blob ? file.blob.size : file?.blob.byteLength;
          if (!file || file.status !== 'local' || file.sha256 !== ref.sha256 || file.name !== ref.name ||
              file.size !== ref.size || bytes !== ref.size || file.mime !== ref.mime) {
            throw new Error('ملف وسائط مطلوب مفقود أو غير صالح.');
          }
          if (!stored) this.put(tx, 'media', mediaKey, file);
        }
        this.enqueue(tx, event);
      });
    });
  }

  async submit(event: PendingEvent) {
    return this.run(['queue', 'collections'], 'readwrite', async tx => {
      const key = [event.profileId, event.id];
      const meta = await this.get<CollectionMeta>(tx, 'collections', event.profileId);
      const row = await this.get<QueuedEvent>(tx, 'queue', key);
      if (!row || row.status === 'conflict' || row.status === 'resolved' || !event.collectionId ||
          event.collectionId !== meta?.collectionId) return false;
      this.put(tx, 'queue', key, { ...row, submitted: true });
      return true;
    });
  }

  async undoReview(profile: string) {
    await this.run(['queue', 'reviews', 'progress', 'daily'], 'readwrite', async tx => {
      const entries = await this.entries<QueuedEvent>(tx, 'queue', profile);
      const latest = entries.filter(({ value }) => value.event.kind === 'review')
        .sort((a, b) => b.value.event.createdAt.localeCompare(a.value.event.createdAt))[0]?.value;
      if (latest?.event.kind !== 'review' || latest.status !== 'pending' || latest.drive || latest.submitted) {
        throw new Error('يمكن التراجع عن آخر تقييم محلي قبل إرساله أو نسخه.');
      }
      const event = latest.event;
      await this.removePreview(tx, event);
      const previous = event.previousReviewId
        ? await this.get<QueuedEvent>(tx, 'queue', [profile, event.previousReviewId]) : undefined;
      if (previous?.event.kind === 'review' && previous.status !== 'resolved' && previous.status !== 'conflict') {
        const prior = previous.event;
        this.put(tx, 'progress', [profile, event.cardId], { id: prior.id, rating: prior.rating,
          createdAt: prior.createdAt, provisional: prior.provisional } satisfies Progress);
      }
      const date = [profile, toLocalDateKey(new Date(event.createdAt))];
      const count = await this.get<number>(tx, 'daily', date) ?? 0;
      if (count <= 1) tx.objectStore('daily').delete(date);
      else this.put(tx, 'daily', date, count - 1);
      tx.objectStore('reviews').delete([profile, event.id]);
      tx.objectStore('queue').delete([profile, event.id]);
    });
  }

  async recordSuspend(event: CardSuspendEvent) {
    return this.run(['cards', 'queue'], 'readwrite', async tx => {
      const key = [event.profileId, event.cardId];
      if (await this.get(tx, 'queue', [event.profileId, event.id])) return;
      const card = await this.get<PcCard>(tx, 'cards', key);
      if (!card || card.note !== event.noteId) {
        throw new Error('البطاقة غير متاحة محلياً.');
      }
      if (card.queue === -1 && event.suspended) return;
      const restoredQueue = typeof event.previousQueue === 'number'
        ? event.previousQueue
        : (typeof card.previousQueue === 'number' ? card.previousQueue : card.queue);
      const nextCard: PcCard = {
        ...card,
        queue: event.suspended ? -1 : restoredQueue,
        suspended: event.suspended,
        ...(event.suspended && card.queue !== -1 ? { previousQueue: card.queue } : {}),
      };
      if (!event.suspended) delete nextCard.previousQueue;
      this.put(tx, 'cards', key, nextCard);
      this.enqueue(tx, event);
    });
  }

  async undoSuspend(profile: string) {
    await this.run(['queue', 'cards'], 'readwrite', async tx => {
      const entries = await this.entries<QueuedEvent>(tx, 'queue', profile);
      const latest = entries.filter(({ value }) => value.event.kind === 'card-suspend')
        .sort((a, b) => b.value.event.createdAt.localeCompare(a.value.event.createdAt))[0]?.value;
      if (latest?.event.kind !== 'card-suspend' || latest.status !== 'pending' || latest.drive || latest.submitted) {
        throw new Error('يمكن التراجع عن آخر تعليق محلي قبل إرساله أو نسخه.');
      }
      const event = latest.event;
      const key = [profile, event.cardId];
      const card = await this.get<PcCard>(tx, 'cards', key);
      if (card && card.queue === -1 && event.suspended) {
        const restoredQueue = typeof event.previousQueue === 'number'
          ? event.previousQueue
          : (typeof card.previousQueue === 'number' ? card.previousQueue : 0);
        const restored: PcCard = { ...card, queue: restoredQueue };
        delete restored.suspended;
        delete restored.previousQueue;
        this.put(tx, 'cards', key, restored);
      }
      tx.objectStore('queue').delete([profile, event.id]);
    });
  }

  private async removePreview(tx: IDBTransaction, event: PendingEvent) {
    if (event.kind === 'review') {
      const key = [event.profileId, event.cardId];
      if ((await this.get<Progress>(tx, 'progress', key))?.id === event.id) tx.objectStore('progress').delete(key);
    } else if (event.kind === 'note-edit') {
      const key = [event.profileId, event.noteId];
      if ((await this.get<NoteEditEvent>(tx, 'noteEdits', key))?.id === event.id) {
        tx.objectStore('noteEdits').delete(key);
      }
    } else if (event.kind === 'card-suspend' && event.suspended) {
      const key = [event.profileId, event.cardId];
      const card = await this.get<PcCard>(tx, 'cards', key);
      if (card && card.queue === -1 && card.suspended) {
        const restoredQueue = typeof event.previousQueue === 'number'
          ? event.previousQueue
          : (typeof card.previousQueue === 'number' ? card.previousQueue : 0);
        const restored: PcCard = { ...card, queue: restoredQueue };
        delete restored.suspended;
        delete restored.previousQueue;
        this.put(tx, 'cards', key, restored);
      }
    }
  }

  private async pruneOrphanLibraryMediaTx(tx: IDBTransaction) {
    const referenced = new Set<string>();
    const add = (text: string) => { for (const name of mediaNames(text)) referenced.add(name); };
    const [notes, cards, models, queueRows, libraryEntries, blobKeys] = await Promise.all([
      this.entries<PcNote>(tx, 'notes'),
      this.entries<PcCard>(tx, 'cards'),
      this.entries<PcModel>(tx, 'models'),
      this.entries<QueuedEvent>(tx, 'queue'),
      this.entries<LibraryMedia>(tx, 'libraryMedia'),
      request<IDBValidKey[]>(tx.objectStore('libraryBlobs').getAllKeys()),
    ]);
    for (const { value: note } of notes) {
      Object.values(note.fields).forEach(field => add(field.value));
    }
    for (const { value: card } of cards) {
      add(card.question);
      add(card.answer);
    }
    for (const { value: model } of models) {
      add(model.css);
      Object.values(model.templates).forEach(template => { add(template.Front); add(template.Back); });
    }
    for (const { value: row } of queueRows) {
      if (row.status === 'resolved') continue;
      const evidence = row.conflictSnapshot?.pc;
      for (const field of Object.values(evidence?.note?.fields ?? {})) add(field.value);
      if (evidence?.card?.question) add(evidence.card.question);
      if (evidence?.card?.answer) add(evidence.card.answer);
      for (const ref of row.event.media_refs) referenced.add(ref.name);
      if (row.event.kind === 'note-edit' || row.event.kind === 'note-create') {
        Object.values(row.event.fields).forEach(value => add(value));
      }
    }
    const usedHashes = new Set<string>();
    let removedLinks = 0;
    for (const { key, value } of libraryEntries) {
      const name = (key as [string, string])[1];
      if (referenced.has(name)) {
        usedHashes.add(value.hash);
      } else {
        tx.objectStore('libraryMedia').delete(key);
        removedLinks++;
      }
    }
    let removedBlobs = 0;
    for (const key of blobKeys) {
      if (!usedHashes.has(key as string)) {
        tx.objectStore('libraryBlobs').delete(key);
        removedBlobs++;
      }
    }
    return { removedLinks, removedBlobs };
  }

  async pruneOrphanLibraryMedia() {
    return this.run(['notes', 'cards', 'models', 'queue', 'libraryMedia', 'libraryBlobs'], 'readwrite',
      tx => this.pruneOrphanLibraryMediaTx(tx));
  }

  async applySync(profile: string, collection: string, baseCursor: number, pages: SyncDelta[], receipts: SyncReceipt[]) {
    return this.run(['collections', 'cards', 'notes', 'models', 'queue', 'progress', 'noteEdits', 'settings',
      'decks', 'libraryMedia', 'libraryBlobs'], 'readwrite', async tx => {
      const meta = await this.get<CollectionMeta>(tx, 'collections', profile);
      if (meta?.collectionId !== collection || (meta.deltaCursor ?? 0) !== baseCursor) {
        throw new Error('تغيّر الملف المحفوظ أثناء المزامنة. أعد المحاولة.');
      }
      const observedAt = new Date().toISOString();
      const prunedCardIds = new Set<number>();
      const pcCards = new Map<number, PcCard | null>();
      const pcNotes = new Map<number, PcNote | null>();
      const prunedCards = new Map<number, PcCard | undefined>();
      const prunedNotes = new Map<number, PcNote | undefined>();
      const rows = await this.entries<QueuedEvent>(tx, 'queue', profile);
      const byId = new Map(rows.map(({ value }) => [value.event.id, value]));
      // Remove optimistic suspension before applying the authoritative desktop delta.
      for (const receipt of receipts) {
        const row = byId.get(receipt.eventId);
        if (row?.event.collectionId === collection && row.status !== 'resolved' && row.status !== 'conflict' &&
            row.event.kind === 'card-suspend' && receipt.status === 'conflict') await this.removePreview(tx, row.event);
      }
      for (const page of pages) {
        if (page.profileId !== profile || page.collectionId !== collection) throw new Error('تغيّر ملف أنكي النشط.');
        for (const model of page.models ?? []) {
          this.put(tx, 'models', [profile, model.name], model);
        }
        const changes: SyncDelta['changes'] = [
          ...page.changes,
          ...(page.deletedCardIds ?? []).map(id => ({ kind: 'cards' as const, id, record: null })),
          ...(page.deletedNoteIds ?? []).map(id => ({ kind: 'notes' as const, id, record: null })),
        ];
        for (const delta of changes) {
          const key = [profile, delta.id];
          if (delta.kind === 'cards') {
            pcCards.set(delta.id, delta.record);
            if (delta.record === null || delta.record.queue === -1) {
              if (!prunedCards.has(delta.id)) prunedCards.set(delta.id, await this.get<PcCard>(tx, 'cards', key));
              tx.objectStore('cards').delete(key);
              prunedCardIds.add(delta.id);
            } else {
              this.put(tx, 'cards', key, { ...delta.record, observedAt });
            }
          } else {
            pcNotes.set(delta.id, delta.record);
            if (delta.record === null) {
              if (!prunedNotes.has(delta.id)) prunedNotes.set(delta.id, await this.get<PcNote>(tx, 'notes', key));
              tx.objectStore('notes').delete(key);
            }
            else this.put(tx, 'notes', key, delta.record);
          }
        }
      }
      for (const { key, value: row } of rows) {
        if (row.status !== 'conflict' || row.event.collectionId !== collection) continue;
        const latest = conflictPc(row);
        const noteId = typeof row.event.noteId === 'number' ? row.event.noteId : latest.note?.noteId;
        const cardId = 'cardId' in row.event ? row.event.cardId : latest.card?.cardId;
        const updates: ConflictPcEvidence = {};
        if (noteId !== undefined && pcNotes.has(noteId)) updates.note = pcNotes.get(noteId);
        if (cardId !== undefined && pcCards.has(cardId)) updates.card = pcCards.get(cardId);
        if (Object.keys(updates).length) {
          this.put(tx, 'queue', key, { ...row, latestConflictPc: conflictEvidence({ ...latest, ...updates }) });
        }
      }
      for (const receipt of receipts) {
        const key = [profile, receipt.eventId];
        const row = await this.get<QueuedEvent>(tx, 'queue', key);
        if (!row || row.status === 'resolved' || row.event.collectionId !== collection ||
            (row.status === 'conflict' && receipt.status !== 'applied')) continue;
        if (receipt.status === 'applied') {
          const result = receipt.result;
          if (row.event.kind === 'note-create' && result && 'temporaryId' in result && result.cards) {
            const cards = Object.fromEntries(Object.entries(row.event.temporaryCards).flatMap(([ordinal, id]) => {
              const cardId = result.cards?.[ordinal];
              return cardId ? [[id, cardId]] : [];
            }));
            this.put(tx, 'settings', [profile, 'note-mapping', row.event.noteId], { noteId: result.noteId, cards });
          } else if (row.event.kind === 'card-suspend' && row.event.suspended) {
            tx.objectStore('cards').delete([profile, row.event.cardId]);
            prunedCardIds.add(row.event.cardId);
          }
          if (row.event.kind !== 'card-suspend') await this.removePreview(tx, row.event);
          tx.objectStore('queue').delete(key);
        } else if (receipt.status === 'conflict' && receipt.result && 'reason' in receipt.result) {
          const event = row.event;
          const { details, pc: reportedPc, reason } = receipt.result;
          const noteId = typeof event.noteId === 'number' ? event.noteId : details?.noteId ?? details?.note?.noteId;
          const cardId = 'cardId' in event ? event.cardId : details?.card?.cardId;
          const note = reportedPc ? reportedPc.note : details?.note !== undefined ? details.note
            : noteId === undefined ? undefined
            : pcNotes.has(noteId) ? pcNotes.get(noteId) ?? prunedNotes.get(noteId) ?? null
            : reason === 'note_deleted' ? null : await this.get<PcNote>(tx, 'notes', [profile, noteId]);
          const card = reportedPc ? reportedPc.card : details?.card !== undefined ? details.card
            : cardId === undefined ? [...pcCards.values(), ...prunedCards.values()].find(item => item && item.note === noteId)
            : pcCards.has(cardId) ? pcCards.get(cardId) ?? prunedCards.get(cardId) ?? null
            : await this.get<PcCard>(tx, 'cards', [profile, cardId]);
          const deck = event.kind === 'note-create'
            ? await this.get<PcDeck>(tx, 'decks', [profile, event.deckId]) : undefined;
          const model = event.kind === 'note-create'
            ? (await this.entries<PcModel>(tx, 'models', profile)).find(({ value }) => value.id === event.modelId)?.value : undefined;
          const title = stripAnkiHtml(card?.question || Object.values(note?.fields ?? {})[0]?.value ||
            (event.kind === 'note-create' || event.kind === 'note-edit' ? Object.values(event.fields)[0] : '') || '').slice(0, 180);
          if (event.kind !== 'card-suspend') await this.removePreview(tx, event);
          const pc = { note, card };
          const latest = {
            note: noteId !== undefined && pcNotes.has(noteId) ? pcNotes.get(noteId) : note,
            card: cardId !== undefined && pcCards.has(cardId) ? pcCards.get(cardId) : card,
          };
          if (noteId !== undefined && !pcNotes.has(noteId) && details?.note?.noteId === noteId) {
            const cached = await this.get<PcNote>(tx, 'notes', [profile, noteId]);
            if (cached && details.note.mod >= cached.mod) this.put(tx, 'notes', [profile, noteId], conflictEvidence(details.note));
            if (cached && details.note.mod < cached.mod) latest.note = cached;
          }
          if (cardId !== undefined && !pcCards.has(cardId) && details?.card?.cardId === cardId) {
            const cardKey = [profile, cardId];
            const cached = await this.get<PcCard>(tx, 'cards', cardKey);
            if (cached && details.card.mod < cached.mod) latest.card = cached;
            else if (details.card.queue === -1 || details.card.suspended) {
              tx.objectStore('cards').delete(cardKey);
              prunedCardIds.add(cardId);
            } else if (cached) {
              this.put(tx, 'cards', cardKey, { ...conflictEvidence(details.card), observedAt });
            }
          }
          this.put(tx, 'queue', key, {
            ...row, event: conflictEvidence(event), status: 'conflict', conflict: conflictEvidence(receipt.result),
            conflictSnapshot: conflictEvidence({
              capturedAt: observedAt, web: event, pc, title,
              deckName: deck?.name ?? card?.deckName, modelName: model?.name ?? note?.modelName ?? card?.modelName,
            }),
            ...(latest.note !== note || latest.card !== card ? { latestConflictPc: conflictEvidence(latest) } : {}),
          } satisfies QueuedEvent);
        }
      }
      if (prunedCardIds.size) {
        const queuedRows = await this.entries<QueuedEvent>(tx, 'queue', profile);
        const queuedReviewCards = new Set(queuedRows
          .filter(({ value }) => value.status !== 'resolved' && value.event.kind === 'review')
          .map(({ value }) => (value.event as ReviewEvent).cardId));
        for (const cardId of prunedCardIds) {
          if (!queuedReviewCards.has(cardId)) tx.objectStore('progress').delete([profile, cardId]);
        }
      }
      const [remainingCards, remainingNotes] = await Promise.all([
        this.entries<PcCard>(tx, 'cards', profile),
        this.entries<PcNote>(tx, 'notes', profile),
      ]);
      const activeNoteIds = new Set(remainingCards.map(({ value }) => value.note));
      for (const { key, value } of remainingNotes) {
        if (!activeNoteIds.has(value.noteId)) tx.objectStore('notes').delete(key);
      }
      const gc = await this.pruneOrphanLibraryMediaTx(tx);
      const last = pages.at(-1);
      if (last) this.put(tx, 'collections', profile, { ...meta, deltaCursor: last.cursor,
        reviewedToday: last.reviewedToday, capturedAt: observedAt, scheduler: last.scheduler,
        lastSyncTimestamp: observedAt } satisfies CollectionMeta);
      return gc;
    });
  }

  async resolveConflicts(rows: QueuedEvent[], choice: ConflictResolutionChoice, nextId: () => string, canWrite: () => boolean) {
    if (!canWrite() || !rows.length) return;
    const profile = rows[0].event.profileId;
    const resolvedAt = new Date().toISOString();
    const { meta } = await this.readProfile(profile);
    const plans = new Map(rows.map(row => [row.event.id, {
      row, replacement: buildConflictReplacement(row, meta?.collectionId, choice, nextId(), resolvedAt),
    }]));
    for (const { replacement } of plans.values()) {
      if (replacement) await requiredMedia(this, replacement);
    }
    if (!canWrite()) return;
    await this.run(['queue', 'collections', 'notes', 'cards', 'noteEdits', 'progress', 'daily', 'decks', 'models'], 'readwrite', async tx => {
      const currentMeta = await this.get<CollectionMeta>(tx, 'collections', profile);
      if (currentMeta?.collectionId !== meta?.collectionId) throw new Error('تغيّر ملف أنكي المحفوظ.');
      const entries = await this.entries<QueuedEvent>(tx, 'queue', profile);
      const pending = new Map(entries.map(({ value }) => [value.event.id, value]));
      const retiredReviews = new Map<string, ReviewEvent>();
      const rebaseTargets = new Set<string>();
      if (!canWrite()) return;
      for (const [id, { row, replacement }] of plans) {
        const current = pending.get(id);
        if (row.event.profileId !== profile || current?.status !== 'conflict') continue;
        if (choice.disposition !== 'keep-pc' && JSON.stringify(conflictPc(current)) !== JSON.stringify(conflictPc(row))) {
          throw new Error('تغيّرت نسخة الحاسوب. راجع المقارنة المحدّثة.');
        }
        if (replacement?.kind === 'note-edit') {
          const key = [profile, replacement.noteId];
          const note = await this.get<PcNote>(tx, 'notes', key);
          const edit = await this.get<NoteEditEvent>(tx, 'noteEdits', key);
          const target = 'note:' + replacement.noteId;
          if (note && note.mod !== replacement.baseRevision.note || edit || rebaseTargets.has(target)) {
            throw new Error('توجد نسخة أحدث أو تعديلات أخرى على هذه الملاحظة. حلّ التعارضات واحداً تلو الآخر بعد المزامنة.');
          }
          rebaseTargets.add(target);
          this.put(tx, 'noteEdits', key, replacement);
        } else if (replacement?.kind === 'card-suspend') {
          const key = [profile, replacement.cardId];
          const card = await this.get<PcCard>(tx, 'cards', key);
          const note = await this.get<PcNote>(tx, 'notes', [profile, replacement.noteId]);
          const target = 'card:' + replacement.cardId;
          const hasPendingSuspend = entries.some(({ value }) => value.event.kind === 'card-suspend' &&
            value.event.collectionId === replacement.collectionId && value.event.cardId === replacement.cardId &&
            (value.status === 'pending' || value.status === 'backed-up-awaiting-merge'));
          if (card && card.mod !== replacement.baseRevision?.card || note && note.mod !== replacement.baseRevision?.note || hasPendingSuspend ||
              rebaseTargets.has(target)) throw new Error('تغيّرت البطاقة أو توجد إجراءات أخرى عليها.');
          rebaseTargets.add(target);
          const evidence = conflictPc(current).card;
          if (evidence && replacement.suspended && card) this.put(tx, 'cards', key, {
            ...card, queue: -1, suspended: true, previousQueue: card.queue,
          });
        } else if (replacement?.kind === 'note-create') {
          const deck = await this.get<PcDeck>(tx, 'decks', [profile, replacement.deckId]);
          const model = (await this.entries<PcModel>(tx, 'models', profile)).find(({ value }) => value.id === replacement.modelId)?.value;
          if (!deck || !model || Object.keys(replacement.fields).some(name => !model.fields.includes(name))) {
            throw new Error('تغيّر قالب الملاحظة أو مجموعتها على الحاسوب.');
          }
        }
        if (replacement) this.enqueue(tx, replacement);
        if (current.event.kind === 'review') retiredReviews.set(id, current.event);
        retire(current, choice.disposition, replacement?.id);
      }
      // A dependent rating was calculated from a schedule that never applied.
      for (const row of reviewDependents([...pending.values()], retiredReviews)) {
        retiredReviews.set(row.event.id, row.event);
        retire(row, 'keep-pc');
      }
      for (const event of retiredReviews.values()) {
        await this.removePreview(tx, event);
        const date = [profile, toLocalDateKey(new Date(event.createdAt))];
        const count = await this.get<number>(tx, 'daily', date) ?? 0;
        if (count <= 1) tx.objectStore('daily').delete(date);
        else this.put(tx, 'daily', date, count - 1);
      }
      if (!canWrite()) throw new Error('وضع القراءة فقط نشط.');

      function retire(this: void, row: QueuedEvent, disposition: ConflictResolutionAck['disposition'], replacementEventId?: string) {
        tx.objectStore('queue').put({ key: [profile, row.event.id], value: {
          ...row, status: 'resolved', resolution: disposition,
          resolutionAck: { resolvedEventId: row.event.id, disposition, resolvedAt,
            ...(replacementEventId ? { replacementEventId } : {}) },
        } satisfies QueuedEvent });
      }
    });
  }

  async acknowledgeConflictResolutions(profile: string, collection: string, ids: string[]) {
    if (!ids.length) return;
    await this.run(['queue'], 'readwrite', async tx => {
      for (const id of ids) {
        const key = [profile, id];
        const row = await this.get<QueuedEvent>(tx, 'queue', key);
        if (row?.event.collectionId === collection && row.resolutionAck) {
          this.put(tx, 'queue', key, { ...row, resolutionAcknowledged: true });
        }
      }
    });
  }

  async reserveDrive(event: PendingEvent, reservation: DriveReservation, signal?: AbortSignal) {
    return this.run(['queue'], 'readwrite', async tx => {
      const key = [event.profileId, event.id];
      const row = await this.get<QueuedEvent>(tx, 'queue', key);
      if (!row) throw new Error('الدفعة غير متاحة.');
      if (row.drive) return row.drive;
      signal?.throwIfAborted();
      this.put(tx, 'queue', key, { ...row, drive: reservation });
      return reservation;
    }, 'strict', signal);
  }

  async markBackedUp(event: PendingEvent, batchFileId: string, mediaFileIds: Record<string, string>, signal?: AbortSignal) {
    await this.run(['queue'], 'readwrite', async tx => {
      const key = [event.profileId, event.id];
      const row = await this.get<QueuedEvent>(tx, 'queue', key);
      if (!row || row.status === 'resolved' || row.status === 'conflict') return;
      if (row.drive?.batchFileId !== batchFileId) throw new Error('تعذّر التحقق من نسخة Drive.');
      signal?.throwIfAborted();
      this.put(tx, 'queue', key, { ...row, status: 'backed-up-awaiting-merge', drive: { ...row.drive, mediaFileIds } });
    }, 'strict', signal);
  }

  async rootHint() {
    return this.run(['settings'], 'readonly', tx => this.get<string>(tx, 'settings', 'drive-root'));
  }

  async deviceId(signal?: AbortSignal) {
    return this.run(['settings'], 'readwrite', async tx => {
      const previous = await this.get<string>(tx, 'settings', 'device');
      if (previous) return previous;
      const id = crypto.randomUUID();
      signal?.throwIfAborted();
      this.put(tx, 'settings', 'device', id);
      return id;
    }, 'strict', signal);
  }

  async saveRootHint(id: string, signal?: AbortSignal) {
    await this.run(['settings'], 'readwrite', async tx => this.put(tx, 'settings', 'drive-root', id), 'strict', signal);
  }

  async getDriveAuthSession(): Promise<DriveAuthSession | undefined> {
    return this.run(['settings'], 'readonly', async tx => {
      const saved = await this.get<Partial<DriveAuthSession>>(tx, 'settings', 'drive-auth-session');
      if (!saved || typeof saved !== 'object') return undefined;
      if (typeof saved.accessToken !== 'string' || typeof saved.expiresAt !== 'number' || !Number.isFinite(saved.expiresAt)) {
        return undefined;
      }
      const source: DriveAuthSession['source'] =
        saved.source === 'native' || saved.source === 'bridge' || saved.source === 'cloud'
          ? saved.source
          : 'gis';
      return {
        accessToken: saved.accessToken,
        expiresAt: saved.expiresAt,
        userDisplayName: typeof saved.userDisplayName === 'string' ? saved.userDisplayName : '',
        userEmail: typeof saved.userEmail === 'string' ? saved.userEmail : '',
        connectedAt: typeof saved.connectedAt === 'number' && Number.isFinite(saved.connectedAt) ? saved.connectedAt : Date.now(),
        source,
      };
    });
  }

  async saveDriveAuthSession(session: DriveAuthSession, signal?: AbortSignal): Promise<void> {
    await this.run(['settings'], 'readwrite', async tx => {
      this.put(tx, 'settings', 'drive-auth-session', {
        accessToken: session.accessToken,
        expiresAt: session.expiresAt,
        userDisplayName: session.userDisplayName,
        userEmail: session.userEmail,
        connectedAt: session.connectedAt,
        source: session.source,
      } satisfies DriveAuthSession);
    }, 'strict', signal);
  }

  async clearDriveAuthSession(): Promise<void> {
    await this.run(['settings'], 'readwrite', async tx => {
      tx.objectStore('settings').delete('drive-auth-session');
    }, 'strict');
  }

  async getDriveCloudSessionToken(): Promise<string> {
    return this.run(['settings'], 'readonly', async tx => {
      const token = await this.get<string>(tx, 'settings', 'drive-cloud-session');
      return typeof token === 'string' ? token.trim() : '';
    });
  }

  async saveDriveCloudSessionToken(token: string): Promise<void> {
    const trimmed = token.trim();
    await this.run(['settings'], 'readwrite', async tx => {
      if (!trimmed) tx.objectStore('settings').delete('drive-cloud-session');
      else this.put(tx, 'settings', 'drive-cloud-session', trimmed);
    }, 'strict');
  }

  async clearDriveCloudSessionToken(): Promise<void> {
    await this.run(['settings'], 'readwrite', async tx => {
      tx.objectStore('settings').delete('drive-cloud-session');
    }, 'strict');
  }

  async getEqaaSyncMeta(): Promise<EqaaSyncMeta | undefined> {
    return this.run(['settings'], 'readonly', async tx => {
      const saved = await this.get<EqaaSyncMeta>(tx, 'settings', 'eqaa-sync-meta');
      if (!saved || typeof saved !== 'object') return undefined;
      return saved;
    });
  }

  async saveEqaaSyncMeta(meta: EqaaSyncMeta): Promise<void> {
    await this.run(['settings'], 'readwrite', async tx => {
      this.put(tx, 'settings', 'eqaa-sync-meta', meta);
    }, 'default');
  }

  async clearEqaaSyncMeta(): Promise<void> {
    await this.run(['settings'], 'readwrite', async tx => {
      tx.objectStore('settings').delete('eqaa-sync-meta');
    }, 'strict');
  }

  async addMedia(profile: string, media: LocalMedia) {
    await this.binaryWrite(async asBytes => {
      const value: StoredMedia = { ...media, blob: asBytes ? await media.blob.arrayBuffer() : media.blob };
      await this.run(['media'], 'readwrite', async tx => {
        tx.objectStore('media').add({ key: [profile, media.id], value });
      });
    });
  }

  async getMedia(profile: string, id: string) {
    const file = await this.run(['media'], 'readonly', tx => this.get<StoredMedia>(tx, 'media', [profile, id]));
    return file && restoreMedia(file);
  }

  async reserveDriveMedia(root: string, folder: string, sha256: string, proposed: string, signal?: AbortSignal) {
    return this.run(['settings'], 'readwrite', async tx => {
      const key = ['drive-media', root, folder, sha256];
      const saved = await this.get<string>(tx, 'settings', key);
      if (saved) return saved;
      signal?.throwIfAborted();
      this.put(tx, 'settings', key, proposed);
      return proposed;
    }, 'strict', signal);
  }

  async linkLibraryMedia(profile: string, name: string, hash: string, mime: string, size: number, blob?: Blob) {
    return this.binaryWrite(async asBytes => {
      const payload = blob && asBytes ? await blob.arrayBuffer() : blob;
      return this.run(['libraryMedia', 'libraryBlobs'], 'readwrite', async tx => {
        const present = await request(tx.objectStore('libraryBlobs').getKey(hash));
        if (!present && !payload) return false;
        if (!present) this.put(tx, 'libraryBlobs', hash, payload);
        this.put(tx, 'libraryMedia', [profile, name], { hash, mime, size } satisfies LibraryMedia);
        return true;
      });
    });
  }

  async cardMedia(profile: string, name: string) {
    return this.run(['libraryMedia', 'libraryBlobs', 'media'], 'readonly', async tx => {
      const hash = /^ht_([0-9a-f]{64})\./.exec(name)?.[1];
      if (hash) {
        const pending = await this.get<StoredMedia>(tx, 'media', [profile, hash]);
        if (pending?.name === name) return restoreMedia(pending).blob;
      }
      const cached = await this.get<LibraryMedia>(tx, 'libraryMedia', [profile, name]);
      if (!cached) return undefined;
      const blob = await this.get<Blob | ArrayBuffer>(tx, 'libraryBlobs', cached.hash);
      return blob instanceof Blob ? blob.slice(0, blob.size, cached.mime) :
        blob && new Blob([blob], { type: cached.mime });
    });
  }

  async libraryUsage() {
    return this.run(['libraryMedia'], 'readonly', async tx => {
      const entries = await this.entries<LibraryMedia>(tx, 'libraryMedia');
      const unique = new Map(entries.map(({ value }) => [value.hash, value.size]));
      return { files: unique.size, bytes: [...unique.values()].reduce((sum, bytes) => sum + bytes, 0) };
    });
  }

  async clearLibraryMedia() {
    await this.run(['libraryMedia', 'libraryBlobs'], 'readwrite', async tx => {
      tx.objectStore('libraryMedia').clear();
      tx.objectStore('libraryBlobs').clear();
    });
  }
}

export type LocalAnkiProfile = Awaited<ReturnType<AnkiDb['readProfile']>>;

export function inSelection(
  card: CollectionSnapshot['cards'][number], settings: ProfileSettings, at: string,
) {
  if (settings.deck && card.deckName !== settings.deck &&
      !(settings.subdecks && card.deckName.startsWith(settings.deck + '::'))) return false;
  if (card.queue === -1) return false;
  if (settings.horizon === 'whole') return true;
  if (card.queue < 0 || card.queue === 4) return false;
  if (card.queue === 0) return 'lastReview' in card;
  if (card.dueOffset === 0 && (card.queue !== 1 || !('lastReview' in card))) return true;
  if (card.queue === 1 || (card.queue === 3 && card.due > 1_000_000_000)) {
    return card.due * 1000 <= Date.parse(at) + (settings.horizon === 'next7' ? 7 * 86_400_000 : 0);
  }
  if (card.dueOffset === null) return false;
  const elapsed = Math.max(0, Math.floor((Date.parse(at) - Date.parse(card.observedAt ?? at)) / 86_400_000));
  return card.dueOffset <= elapsed + (settings.horizon === 'next7' ? 7 : 0);
}
