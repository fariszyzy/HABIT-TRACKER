import type { AnkiDb } from './ankiDb';
import type { MediaRef, PendingEvent, QueuedEvent } from '../types/anki';
import { ownMediaName, requiredMedia, sha256 } from './ankiMedia';
export { requiredMedia, sha256 } from './ankiMedia';

const scope = 'https://www.googleapis.com/auth/drive.file';
const clientId = '607987178129-oker83jaj9p9ccafg9d86hal0t8al21g.apps.googleusercontent.com';
const folderMime = 'application/vnd.google-apps.folder';
const marker = { key: 'htAnkiSyncRoot', value: 'htanki-v1-48ba17df' };
const fileFields = 'id,name,mimeType,parents,appProperties,trashed,size,sha256Checksum,modifiedTime,headRevisionId';
const driveApi = 'https://www.googleapis.com/drive/v3';
const uploadApi = 'https://www.googleapis.com/upload/drive/v3';
interface TokenReply { access_token?: string; expires_in?: number; error?: string; scope?: string }
interface Gis {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (reply: TokenReply) => void;
    error_callback: () => void;
  }): { requestAccessToken(options: { prompt: string }): void };
  hasGrantedAllScopes(reply: TokenReply, scope: string): boolean;
}
const gis = () => (window as Window & { google?: { accounts?: { oauth2?: Gis } } }).google?.accounts?.oauth2;

let scriptLoad: Promise<void> | undefined;
export function loadGoogleIdentity() {
  if (gis()) return Promise.resolve();
  scriptLoad ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    const fail = () => {
      script.remove();
      reject(new Error('تعذّر تحميل تسجيل الدخول إلى Google.'));
    };
    const timer = window.setTimeout(fail, 12_000);
    script.onload = () => {
      clearTimeout(timer);
      if (gis()) resolve();
      else fail();
    };
    script.onerror = () => {
      clearTimeout(timer);
      fail();
    };
    document.head.append(script);
  }).catch(error => {
    scriptLoad = undefined;
    throw error;
  });
  return scriptLoad;
}

export interface DriveToken { value: string; expiresAt: number }

export const DRIVE_TOKEN_TIMEOUT_MS = 45_000;

export interface RequestDriveTokenOptions {
  prompt?: '' | 'select_account';
}

export function requestDriveToken(
  timeoutMs = DRIVE_TOKEN_TIMEOUT_MS,
  options: RequestDriveTokenOptions = {},
): Promise<DriveToken> {
  const oauth = gis();
  if (!oauth) return Promise.reject(new Error('حمّل تسجيل الدخول أولاً ثم اضغط مرة أخرى.'));
  const prompt = options.prompt ?? 'select_account';
  return new Promise((resolve, reject) => {
    let settled = false;
    const clear = () => globalThis.clearTimeout(timer);
    const finishResolve = (token: DriveToken) => {
      if (settled) return;
      settled = true;
      clear();
      resolve(token);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clear();
      reject(err);
    };
    const timer = globalThis.setTimeout(() => {
      finishReject(new Error('انتهت مهلة تفويض Google Drive. حاول مرة أخرى أو افتح التطبيق من المتصفح.'));
    }, timeoutMs);
    const fail = () => finishReject(new Error('تعذّر تفويض Google Drive. أعد الاتصال.'));
    try {
      oauth.initTokenClient({
        client_id: clientId,
        scope,
        include_granted_scopes: false,
        callback: reply => {
          const expires = Number(reply.expires_in);
          if (reply.error || !reply.access_token || !Number.isFinite(expires) || expires <= 0 ||
              !oauth.hasGrantedAllScopes(reply, scope)) return fail();
          finishResolve({ value: reply.access_token, expiresAt: Date.now() + expires * 1000 });
        },
        error_callback: fail,
      }).requestAccessToken({ prompt });
    } catch {
      fail();
    }
  });
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  appProperties?: Record<string, string>;
  trashed?: boolean;
  size?: string;
  sha256Checksum?: string;
  modifiedTime?: string;
  headRevisionId?: string;
}

export interface DriveAccountProfile {
  displayName: string;
  emailAddress: string;
}

export async function fetchDriveAccountProfile(
  token: DriveToken,
  signal?: AbortSignal,
): Promise<DriveAccountProfile> {
  if (Date.now() >= token.expiresAt) throw new DriveError(401);
  const url = new URL(driveApi + '/about');
  url.searchParams.set('fields', 'user(displayName,emailAddress)');
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token.value },
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new DriveError(response.status);
  const data = await response.json() as { user?: { displayName?: string; emailAddress?: string } };
  return {
    displayName: typeof data.user?.displayName === 'string' ? data.user.displayName : '',
    emailAddress: typeof data.user?.emailAddress === 'string' ? data.user.emailAddress : '',
  };
}

export class DriveError extends Error {
  constructor(public status: number) {
    super(status === 401 ? 'انتهى تفويض Drive. أعد الاتصال.' : 'تعذّر إتمام نسخة Drive (' + status + ').');
  }
}

const validId = (value: string) => /^[a-zA-Z0-9_-]+$/.test(value);

export class AnkiDrive {
  constructor(private token: DriveToken, readonly signal?: AbortSignal, private checkMode?: () => void) {}

  assertActive() {
    this.signal?.throwIfAborted();
    this.checkMode?.();
  }

  private async call<T>(url: URL, options: RequestInit = {}): Promise<T> {
    if (Date.now() >= this.token.expiresAt) throw new DriveError(401);
    const headers = new Headers(options.headers);
    headers.set('Authorization', 'Bearer ' + this.token.value);
    const timeout = AbortSignal.timeout(60_000);
    this.assertActive();
    const response = await fetch(url, {
      ...options, headers, cache: 'no-store', redirect: 'error', credentials: 'omit',
      signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout,
    }).catch(cause => {
      this.assertActive();
      throw new Error('تعذّر الاتصال بـ Drive. بقيت التغييرات محفوظة على هذا الجهاز.', { cause });
    });
    this.assertActive();
    if (!response.ok) throw new DriveError(response.status);
    return response.json() as Promise<T>;
  }

  private async list(q: string) {
    const found: DriveFile[] = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    do {
      const url = new URL(driveApi + '/files');
      url.search = new URLSearchParams({
        q, spaces: 'drive', fields: 'nextPageToken,incompleteSearch,files(' + fileFields + ')',
        ...(pageToken ? { pageToken } : {}),
      }).toString();
      const result = await this.call<{ files: DriveFile[]; nextPageToken?: string; incompleteSearch?: boolean }>(url);
      if (result.incompleteSearch || (result.nextPageToken && seen.has(result.nextPageToken))) {
        throw new Error('تعذّر التحقق من مجلد Drive كاملاً.');
      }
      found.push(...result.files);
      pageToken = result.nextPageToken;
      if (pageToken) seen.add(pageToken);
    } while (pageToken);
    return found;
  }

  private async get(id: string) {
    if (!validId(id)) throw new Error('معرّف ملف Drive غير صالح.');
    const url = new URL(driveApi + '/files/' + id);
    url.searchParams.set('fields', fileFields);
    return this.call<DriveFile>(url);
  }

  async resolveRoot(hint?: string) {
    const found = await this.list("trashed = false and mimeType = '" + folderMime +
      "' and appProperties has { key='" + marker.key + "' and value='" + marker.value + "' }");
    const valid = (file?: DriveFile) => file && validId(file.id) && !file.trashed && file.mimeType === folderMime &&
      file.appProperties?.[marker.key] === marker.value;
    if (found.length === 1 && valid(found[0])) return found[0].id;
    if (!found.length && hint && validId(hint)) {
      try {
        const cached = await this.get(hint);
        if (cached.id === hint && valid(cached)) return hint;
      } catch (error) {
        if (!(error instanceof DriveError) || error.status !== 404) throw error;
      }
    }
    throw new Error('تعذّر العثور على مجلد نسخ أنكي المميّز أو وُجد أكثر من مجلد.');
  }

  async child(root: string, name: 'pending' | 'pending_media') {
    if (!validId(root)) throw new Error('معرّف مجلد Drive غير صالح.');
    const found = await this.list("'" + root + "' in parents and trashed = false and mimeType = '" +
      folderMime + "' and name = '" + name + "'");
    const file = found[0];
    if (found.length !== 1 || !validId(file.id) || file.trashed || file.mimeType !== folderMime ||
        file.name !== name || !file.parents?.includes(root)) throw new Error('تحقّق من مجلدات نسخ أنكي في Drive.');
    return file.id;
  }

  async newId() {
    const result = await this.call<{ ids: string[] }>(new URL(driveApi + '/files/generateIds?count=1&space=drive'));
    if (result.ids.length !== 1 || !validId(result.ids[0])) throw new Error('لم يعُد Drive بمعرّف صالح.');
    return result.ids[0];
  }

  async existingMedia(folder: string, ref: MediaRef) {
    if (!validId(folder) || !ownMediaName(ref.name)) throw new Error('بيانات الملف غير صالحة.');
    const found = await this.list("'" + folder + "' in parents and trashed = false and name = '" + ref.name + "'");
    if (!found.length) return undefined;
    if (found.length !== 1 || !this.matches(found[0], folder, ref.name, ref.mime, ref.size, ref.sha256)) {
      throw new Error('تعذّر التحقق من نسخة الوسائط في Drive.');
    }
    return found[0].id;
  }

  private matches(file: DriveFile, parent: string, name: string, mime: string, size: number, checksum: string) {
    return validId(file.id) && file.name === name && !file.trashed && file.mimeType === mime &&
      file.parents?.includes(parent) && file.size === String(size) && file.sha256Checksum === checksum;
  }

  async upload(id: string, parent: string, name: string, mimeType: string, blob: Blob) {
    if (!validId(id) || !validId(parent) || !/^[a-z\d][a-z\d.!#$&^_+\-]*\/[a-z\d][a-z\d.!#$&^_+\-]*$/i.test(mimeType)) {
      throw new Error('بيانات الملف غير صالحة.');
    }
    const boundary = 'anki-' + crypto.randomUUID();
    const delimiter = '--' + boundary + '\r\n';
    const body = new Blob([
      delimiter + 'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify({ id, name, parents: [parent], mimeType }) + '\r\n',
      delimiter + 'Content-Type: ' + mimeType + '\r\n\r\n', blob,
      '\r\n--' + boundary + '--\r\n',
    ]);
    let uploaded: DriveFile;
    const url = new URL(uploadApi + '/files');
    url.search = new URLSearchParams({ uploadType: 'multipart', fields: fileFields }).toString();
    try {
      uploaded = await this.call<DriveFile>(url, {
        method: 'POST', body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      });
    } catch (error) {
      if (!(error instanceof DriveError) || error.status !== 409) throw error;
      uploaded = await this.get(id);
    }
    if (uploaded.id !== id || !this.matches(uploaded, parent, name, mimeType, blob.size, await sha256(blob))) {
      throw new Error('تعذّر التحقق من محتوى الملف في Drive.');
    }
    return uploaded.id;
  }

  async findAppFile(parent: string, name: string, propKey: string, propValue: string): Promise<DriveFile | undefined> {
    if (!validId(parent)) throw new Error('معرّف مجلد Drive غير صالح.');
    const safePropKey = propKey.replace(/'/g, '');
    const safePropValue = propValue.replace(/'/g, '');
    const found = await this.list(
      "'" + parent + "' in parents and trashed = false and appProperties has { key='" +
      safePropKey + "' and value='" + safePropValue + "' }",
    );
    if (found.length === 1 && validId(found[0].id)) return found[0];
    if (found.length > 1) {
      // Deterministic newest match if duplicates ever occurred on two offline devices creating simultaneously
      return [...found]
        .filter(file => validId(file.id) && !file.trashed)
        .sort((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''))[0];
    }
    const safeName = name.replace(/'/g, '');
    const byName = await this.list(
      "'" + parent + "' in parents and trashed = false and name = '" + safeName + "'",
    );
    if (!byName.length) return undefined;
    return [...byName]
      .filter(file => validId(file.id) && !file.trashed)
      .sort((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''))[0];
  }

  async getFileMeta(id: string): Promise<DriveFile> {
    return this.get(id);
  }

  async downloadJson<T>(id: string): Promise<T> {
    if (!validId(id)) throw new Error('معرّف ملف Drive غير صالح.');
    if (Date.now() >= this.token.expiresAt) throw new DriveError(401);
    const url = new URL(driveApi + '/files/' + id);
    url.searchParams.set('alt', 'media');
    const timeout = AbortSignal.timeout(60_000);
    this.assertActive();
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + this.token.value },
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout,
    }).catch(cause => {
      throw new Error('تعذّر تحميل بيانات المزامنة من Drive.', { cause });
    });
    if (!response.ok) throw new DriveError(response.status);
    return response.json() as Promise<T>;
  }

  async createAppJsonFile(
    parent: string,
    name: string,
    appProperties: Record<string, string>,
    payload: unknown,
  ): Promise<DriveFile> {
    if (!validId(parent)) throw new Error('معرّف مجلد Drive غير صالح.');
    const boundary = 'eqaa-' + crypto.randomUUID();
    const delimiter = '--' + boundary + '\r\n';
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const metadata = { name, parents: [parent], mimeType: 'application/json', appProperties };
    const body = new Blob([
      delimiter + 'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) + '\r\n',
      delimiter + 'Content-Type: application/json\r\n\r\n', blob,
      '\r\n--' + boundary + '--\r\n',
    ]);
    const url = new URL(uploadApi + '/files');
    url.search = new URLSearchParams({ uploadType: 'multipart', fields: fileFields }).toString();
    return this.call<DriveFile>(url, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
    });
  }

  async updateAppJsonFile(
    id: string,
    name: string,
    appProperties: Record<string, string>,
    payload: unknown,
  ): Promise<DriveFile> {
    if (!validId(id)) throw new Error('معرّف ملف Drive غير صالح.');
    const boundary = 'eqaa-' + crypto.randomUUID();
    const delimiter = '--' + boundary + '\r\n';
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const metadata = { name, mimeType: 'application/json', appProperties };
    const body = new Blob([
      delimiter + 'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) + '\r\n',
      delimiter + 'Content-Type: application/json\r\n\r\n', blob,
      '\r\n--' + boundary + '--\r\n',
    ]);
    const url = new URL(uploadApi + '/files/' + id);
    url.search = new URLSearchParams({ uploadType: 'multipart', fields: fileFields }).toString();
    return this.call<DriveFile>(url, {
      method: 'PATCH',
      body,
      headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
    });
  }
}

export function batchName(event: PendingEvent, device: string) {
  const timestamp = event.createdAt.replace(/[-:.]/g, '');
  return 'batch_' + timestamp + '_' + device + '_' + event.id + '.json';
}

export function eventManifest(
  event: PendingEvent,
  device: string,
  media: { ref: MediaRef; sha256: string }[],
  fileIds: Record<string, string> = {},
) {
  const shared = { event_id: event.id, note_id: event.noteId };
  return {
    schema_version: 1,
    batch_id: event.id,
    created_at: event.createdAt,
    device_id: device,
    profile_id: event.profileId,
    ...(event.collectionId ? { collection_id: event.collectionId } : {}),
    review_events: event.kind === 'review' ? [{
      ...shared, card_id: event.cardId, reviewed_at: event.createdAt, duration_ms: event.durationMs, rating: event.rating,
      base_revision: event.baseRevision,
      ...(event.previousReviewId ? { previous_review_id: event.previousReviewId } : {}),
    }] : [],
    note_operations: (event.kind === 'note-edit' || event.kind === 'note-create') ? [{
      ...shared, edited_at: event.createdAt, fields: event.fields,
      ...(event.kind === 'note-edit' ? {
        base_revision: event.baseRevision,
        ...(event.baseFields !== undefined
          ? { base_fields: Object.keys(event.fields).length > 0 ? event.baseFields : {} }
          : (Object.keys(event.fields).length === 0 ? { base_fields: {} } : {})),
        ...(event.tags !== undefined ? { tags: event.tags } : {}),
        ...(event.tags !== undefined && event.baseTags !== undefined ? { baseTags: event.baseTags } : {}),
      } : {
        kind: event.kind, model_id: event.modelId, deck_id: event.deckId, temporary_cards: event.temporaryCards,
        ...(event.tags !== undefined ? { tags: event.tags } : {}),
      }),
    }] : [],
    ...(event.kind === 'card-suspend' ? {
      card_operations: [{
        ...shared,
        kind: event.kind,
        card_id: event.cardId,
        suspended: event.suspended,
        suspended_at: event.createdAt,
        ...(event.baseRevision ? { base_revision: event.baseRevision } : {}),
      }],
    } : {}),
    media_refs: media.map(({ ref, sha256: checksum }) => ({
      media_id: ref.id, filename: ref.name, sha256: checksum, size_bytes: ref.size, mime_type: ref.mime,
      ...(fileIds[ref.id] ? { drive_file_id: fileIds[ref.id] } : {}),
    })),
  };
}

export async function backupPending(db: AnkiDb, drive: AnkiDrive, profile: string) {
  drive.assertActive();
  const queue = (await db.queue(profile)).filter(row => row.status === 'pending');
  if (!queue.length) return;
  const root = await drive.resolveRoot(await db.rootHint());
  drive.assertActive();
  const [pendingId, mediaFolderId, device] = await Promise.all([
    drive.child(root, 'pending'), drive.child(root, 'pending_media'), db.deviceId(drive.signal),
  ]);
  drive.assertActive();
  await db.saveRootHint(root, drive.signal);
  for (const row of queue) await backupBatch(row);

  async function backupBatch(row: QueuedEvent) {
    drive.assertActive();
    const event = row.event;
    const media = await requiredMedia(db, event);
    drive.assertActive();
    let reservation = row.drive;
    if (!reservation) {
      const mediaFileIds: Record<string, string> = Object.create(null);
      for (const { ref } of media) {
        if (mediaFileIds[ref.id]) continue;
        if (ownMediaName(ref.name)) {
          const existing = await drive.existingMedia(mediaFolderId, ref);
          const proposed = existing ?? await drive.newId();
          drive.assertActive();
          mediaFileIds[ref.id] = existing ?? await db.reserveDriveMedia(root, mediaFolderId, ref.sha256, proposed, drive.signal);
        } else {
          mediaFileIds[ref.id] = await drive.newId();
        }
      }
      const batchFileId = await drive.newId();
      drive.assertActive();
      reservation = await db.reserveDrive(event, { rootId: root, pendingId, mediaFolderId, batchFileId, mediaFileIds }, drive.signal);
    }
    if (reservation.rootId !== root || reservation.pendingId !== pendingId || reservation.mediaFolderId !== mediaFolderId) {
      throw new Error('تغيّر مجلد النسخ بعد بدء النسخ. أعد الاتصال بالمجلد الأصلي.');
    }
    const verified: Record<string, string> = Object.create(null);
    for (const { ref, file } of media) {
      if (verified[ref.id]) continue;
      const owned = ownMediaName(ref.name);
      const name = owned ? ref.name : event.id + '_' + ref.id + '_' + ref.name;
      const existing = owned ? await drive.existingMedia(mediaFolderId, ref) : undefined;
      verified[ref.id] = existing ?? await drive.upload(
        reservation.mediaFileIds[ref.id], mediaFolderId, name, ref.mime, file.blob,
      );
    }
    const body = new Blob([JSON.stringify(eventManifest(event, device, media, verified))], { type: 'application/json' });
    const batchId = await drive.upload(reservation.batchFileId, pendingId, batchName(event, device), body.type, body);
    drive.assertActive();
    await db.markBackedUp(event, batchId, verified, drive.signal);
  }
}
