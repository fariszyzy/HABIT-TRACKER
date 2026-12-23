import {
  DEFAULT_ANKI_CONFIG, type AnkiBridgeConfig, type CollectionSnapshot, type DriveReservation,
  type LocalMedia, type NoteEditEvent, type PendingEvent, type QueuedEvent, type ReviewEvent,
  type ReviewHorizon,
} from '../types/anki';

export interface ProfileSettings {
  deck: string;
  horizon: ReviewHorizon;
  subdecks: boolean;
}

export const DEFAULT_PROFILE_SETTINGS: ProfileSettings = { deck: '', horizon: 'today', subdecks: true };

export type CollectionMeta = Omit<CollectionSnapshot, 'cards' | 'notes' | 'decks' | 'models'> & {
  lastSyncTimestamp: string;
  cursor: string;
};

type CardPreference = { flagged?: boolean; lectureId?: string | null };
type Progress = { id: string; rating: ReviewEvent['rating']; createdAt: string };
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

  private async run<T>(names: Store[], mode: IDBTransactionMode, action: (tx: IDBTransaction) => Promise<T>) {
    const tx = this.db.transaction(names, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('تعذّر حفظ البيانات محلياً.'));
    });
    // A failed request may abort before the operation unwinds.
    void done.catch(() => {});
    try {
      const value = await action(tx);
      await done;
      return value;
    } catch (error) {
      try { tx.abort(); } catch { /* Already finished. */ }
      throw error;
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
    return this.run(['settings'], 'readonly', async tx =>
      await this.get<AnkiBridgeConfig>(tx, 'settings', 'connection') ?? DEFAULT_ANKI_CONFIG);
  }

  async updateConnection(changes: Partial<AnkiBridgeConfig>) {
    return this.run(['settings'], 'readwrite', async tx => {
      const old = await this.get<AnkiBridgeConfig>(tx, 'settings', 'connection') ?? DEFAULT_ANKI_CONFIG;
      this.put(tx, 'settings', 'connection', { ...old, ...changes });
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
    await this.run([...entityStores, 'collections', 'settings', 'cardPreferences', 'specialties'], 'readwrite', async tx => {
      const current = await this.get<CollectionMeta>(tx, 'collections', profile);
      if (current && Date.parse(current.capturedAt) > Date.parse(meta.capturedAt)) return;
      if (!meta.selection.deck && meta.selection.horizon === 'whole') {
        for (const store of entityStores) tx.objectStore(store).delete(range(profile));
      } else {
        tx.objectStore('decks').delete(range(profile));
        tx.objectStore('models').delete(range(profile));
        const cached = await this.entries<CollectionSnapshot['cards'][number]>(tx, 'cards', profile);
        for (const { key, value } of cached) {
          if (inSelection(value, meta.selection, meta.capturedAt)) tx.objectStore('cards').delete(key);
        }
      }
      for (const card of cards) this.put(tx, 'cards', [profile, card.cardId], { ...card, observedAt: meta.capturedAt });
      for (const note of notes) this.put(tx, 'notes', [profile, note.noteId], note);
      for (const deck of decks) this.put(tx, 'decks', [profile, deck.id], deck);
      for (const model of models) this.put(tx, 'models', [profile, model.name], model);
      this.put(tx, 'collections', profile, {
        ...meta, lastSyncTimestamp: new Date().toISOString(), cursor: meta.snapshotId,
      } satisfies CollectionMeta);
      this.put(tx, 'settings', 'profile', profile);
      this.put(tx, 'settings', [profile, 'review'], meta.selection);
      if (legacy && !await this.get(tx, 'settings', 'legacy-migrated')) {
        for (const card of cards) {
          const flagged = legacy.flags[card.cardId];
          const lectureId = legacy.links[card.cardId];
          if (typeof flagged === 'boolean' || typeof lectureId === 'string') {
            this.put(tx, 'cardPreferences', [profile, card.cardId], { flagged, lectureId: lectureId || null });
          }
        }
        for (const deck of decks) {
          const specialty = legacy.specialties[deck.name];
          if (typeof specialty === 'string') this.put(tx, 'specialties', [profile, deck.name], specialty);
        }
        this.put(tx, 'settings', 'legacy-migrated', true);
      }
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
      this.put(tx, 'cardPreferences', key, { ...old, ...changes });
    });
  }

  async recordReview(event: ReviewEvent, previousReviewId: string | null, date: string) {
    return this.run(['cards', 'notes', 'reviews', 'queue', 'progress', 'daily'], 'readwrite', async tx => {
      const key = [event.profileId, event.cardId];
      const eventKey = [event.profileId, event.id];
      if (await this.get(tx, 'reviews', eventKey)) return;
      const progress = await this.get<Progress>(tx, 'progress', key);
      const card = await this.get<CollectionSnapshot['cards'][number]>(tx, 'cards', key);
      const note = await this.get<CollectionSnapshot['notes'][number]>(tx, 'notes', [event.profileId, event.noteId]);
      if ((progress?.id ?? null) !== previousReviewId || (progress && progress.rating !== 1) ||
          card?.note !== event.noteId || card.mod !== event.baseRevision.card || note?.mod !== event.baseRevision.note) {
        throw new Error('تغيّرت البطاقة في نافذة أخرى. أعد عرضها قبل التقييم.');
      }
      tx.objectStore('reviews').add({ key: eventKey, value: event });
      this.enqueue(tx, event);
      this.put(tx, 'progress', key, { id: event.id, rating: event.rating, createdAt: event.createdAt });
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

  async reserveDrive(event: PendingEvent, reservation: DriveReservation) {
    return this.run(['queue'], 'readwrite', async tx => {
      const key = [event.profileId, event.id];
      const row = await this.get<QueuedEvent>(tx, 'queue', key);
      if (!row) throw new Error('الدفعة غير متاحة.');
      if (row.drive) return row.drive;
      this.put(tx, 'queue', key, { ...row, drive: reservation });
      return reservation;
    });
  }

  async markBackedUp(event: PendingEvent, batchFileId: string, mediaFileIds: Record<string, string>) {
    await this.run(['queue'], 'readwrite', async tx => {
      const key = [event.profileId, event.id];
      const row = await this.get<QueuedEvent>(tx, 'queue', key);
      if (!row || row.drive?.batchFileId !== batchFileId) throw new Error('تعذّر التحقق من نسخة Drive.');
      this.put(tx, 'queue', key, { ...row, status: 'backed-up-awaiting-merge', drive: { ...row.drive, mediaFileIds } });
    });
  }

  async rootHint() {
    return this.run(['settings'], 'readonly', tx => this.get<string>(tx, 'settings', 'drive-root'));
  }

  async deviceId() {
    return this.run(['settings'], 'readwrite', async tx => {
      const previous = await this.get<string>(tx, 'settings', 'device');
      if (previous) return previous;
      const id = crypto.randomUUID();
      this.put(tx, 'settings', 'device', id);
      return id;
    });
  }

  async saveRootHint(id: string) {
    await this.run(['settings'], 'readwrite', async tx => this.put(tx, 'settings', 'drive-root', id));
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

  async reserveDriveMedia(root: string, folder: string, sha256: string, proposed: string) {
    return this.run(['settings'], 'readwrite', async tx => {
      const key = ['drive-media', root, folder, sha256];
      const saved = await this.get<string>(tx, 'settings', key);
      if (saved) return saved;
      this.put(tx, 'settings', key, proposed);
      return proposed;
    });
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
  if (settings.horizon === 'whole') return true;
  if (card.queue < 0 || card.queue === 4) return false;
  if (card.queue === 0) return false;
  if (card.dueOffset === 0) return true;
  if (card.queue === 1 || (card.queue === 3 && card.due > 1_000_000_000)) {
    return card.due * 1000 <= Date.parse(at) + (settings.horizon === 'next7' ? 7 * 86_400_000 : 0);
  }
  if (card.dueOffset === null) return false;
  const elapsed = Math.max(0, Math.floor((Date.parse(at) - Date.parse(card.observedAt ?? at)) / 86_400_000));
  return card.dueOffset <= elapsed + (settings.horizon === 'next7' ? 7 : 0);
}
