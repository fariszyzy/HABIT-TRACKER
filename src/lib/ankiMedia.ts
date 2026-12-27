import type { AnkiDb } from './ankiDb';
import type { CollectionSnapshot, LocalMedia, MediaRef, PcCard, PcModel, PcNote, PendingEvent } from '../types/anki';
import { validateAnkiBridgeUrl } from './ankiCloze';

export const MAX_MEDIA_BYTES = 32 * 1024 * 1024;
const imageExtensions: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
};
const libraryTypes: Record<string, string> = {
  png: 'image/png', apng: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', mp3: 'audio/mpeg', wav: 'audio/wav',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4',
  aac: 'audio/aac', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
};

export async function sha256(blob: Blob) {
  const checksum = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(checksum), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function libraryMediaName(value: string) {
  let name: string;
  try { name = decodeURIComponent(value.trim()); }
  catch { return undefined; }
  const ext = name.split('.').at(-1)?.toLowerCase() ?? '';
  if (name.length > 255 || /[\\/:*?"<>|\x00-\x1f\x7f]|[ .]$/.test(name) ||
      /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(name) ||
      !name.includes('.') || !Object.hasOwn(libraryTypes, ext)) return undefined;
  return { name, mime: libraryTypes[ext] };
}

export const soundPattern = /\[sound:([^\]\r\n]+)\]/gi;
export const cssUrlPattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\s*\)/gi;

export function cssUnescape(value: string) {
  return value.replace(/\\(?:([\da-f]{1,6})\s?|([^\r\n\f]))/gi, (_match, hex, character) => {
    const point = parseInt(hex, 16);
    return hex ? point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '\uFFFD' : character;
  });
}

export function mediaNames(markup: string) {
  const names = new Set<string>();
  const add = (value: string) => {
    const media = libraryMediaName(value);
    if (media) names.add(media.name);
  };
  if (typeof document !== 'undefined') {
    const doc = document.createElement('template');
    doc.innerHTML = markup;
    const visit = (root: DocumentFragment) => {
      for (const el of root.querySelectorAll('*')) {
        for (const attr of ['src', 'poster', 'href', 'xlink:href', 'data', 'background']) {
          const value = el.getAttribute(attr);
          if (value) add(value);
        }
        for (const entry of (el.getAttribute('srcset') ?? '').split(',')) {
          if (entry.trim()) add(entry.trim().split(/\s+/)[0]);
        }
        for (const match of (el.getAttribute('style') ?? '').matchAll(cssUrlPattern)) {
          add(cssUnescape(match[1] ?? match[2] ?? match[3]));
        }
        if (el instanceof HTMLTemplateElement) visit(el.content);
      }
    };
    visit(doc.content);
  } else {
    // Node fallback (unit tests / headless GC) without a DOM.
    for (const match of markup.matchAll(/\b(?:src|poster|href|xlink:href|data|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
      add(match[1] ?? match[2] ?? match[3]);
    }
    for (const match of markup.matchAll(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      for (const entry of (match[1] ?? match[2]).split(',')) {
        if (entry.trim()) add(entry.trim().split(/\s+/)[0]);
      }
    }
  }
  add(markup);
  for (const match of markup.matchAll(soundPattern)) add(match[1]);
  for (const match of markup.matchAll(cssUrlPattern)) add(cssUnescape(match[1] ?? match[2] ?? match[3]));
  return names;
}

export interface BridgeMediaSession { url: string; token: string; profileId: string; collectionId?: string }

function mediaRequest(session: BridgeMediaSession, path: string, options: RequestInit = {}) {
  const base = validateAnkiBridgeUrl(session.url);
  if (!base.valid || !/^[0-9a-f]{64}$/.test(session.profileId)) throw new Error('اتصال الجسر غير صالح.');
  const url = new URL(path, base.normalized);
  url.searchParams.set('profile', session.profileId);
  if (path === '/media' && session.collectionId) url.searchParams.set('collection', session.collectionId);
  return fetch(url, {
    ...options,
    headers: { ...options.headers, Authorization: 'Bearer ' + session.token },
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(60_000),
  }).catch(() => { throw new Error('تعذّر الاتصال بجسر الحاسوب. بقيت النسخة المحلية متاحة.'); });
}

export async function cacheMediaForNotes(
  db: AnkiDb, session: BridgeMediaSession, notes: PcNote[], models: PcModel[] = [],
  report: (loaded: number, total: number) => void = () => {}, cards: PcCard[] = [],
) {
  const usedModels = new Set(notes.map(note => note.modelName));
  const names = new Set<string>();
  const add = (text: string) => { for (const name of mediaNames(text)) names.add(name); };
  for (const note of notes) Object.values(note.fields).forEach(field => add(field.value));
  for (const model of models) {
    if (!usedModels.has(model.name)) continue;
    add(model.css);
    Object.values(model.templates).forEach(template => { add(template.Front); add(template.Back); });
  }
  for (const card of cards) { add(card.question); add(card.answer); }
  let loaded = 0;
  let missing = 0;
  report(loaded, names.size);
  for (const name of names) {
    const path = '/media/' + encodeURIComponent(name);
    const head = await mediaRequest(session, path, { method: 'HEAD' });
    if (head.status === 404 || head.status === 413) {
      missing++;
      report(++loaded, names.size);
      continue;
    }
    const mime = libraryMediaName(encodeURIComponent(name))!.mime;
    const size = Number(head.headers.get('Content-Length'));
    const hash = head.headers.get('X-Media-SHA256');
    if (!head.ok || !hash || !/^[0-9a-f]{64}$/.test(hash) ||
        head.headers.get('Content-Type') !== mime || size <= 0 || size > MAX_MEDIA_BYTES) {
      throw new Error('تعذّر التحقق من وسائط الحاسوب. أعد الاتصال بالجسر.');
    }
    if (!await db.linkLibraryMedia(session.profileId, name, hash, mime, size)) {
      const response = await mediaRequest(session, path);
      const blob = await response.blob();
      if (!response.ok || response.headers.get('X-Media-SHA256') !== hash ||
          blob.size !== size || blob.type !== mime || await sha256(blob) !== hash) {
        throw new Error('تغيّر ملف وسائط أثناء التنزيل. أعد المحاولة.');
      }
      await db.linkLibraryMedia(session.profileId, name, hash, mime, size, blob);
    }
    report(++loaded, names.size);
  }
  return missing;
}

export async function cacheSnapshotMedia(
  db: AnkiDb, session: BridgeMediaSession, snapshot: CollectionSnapshot,
  report: (loaded: number, total: number) => void,
) {
  return cacheMediaForNotes(db, session, snapshot.notes, snapshot.models, report, snapshot.cards);
}

export function ownMediaName(name: string) {
  return /^ht_([0-9a-f]{64})\.(?:png|jpg|webp|gif)$/.exec(name)?.[1];
}

export function mediaRef(file: LocalMedia): MediaRef {
  const { id, name, mime, size, sha256 } = file;
  return { id, name, mime, size, sha256 };
}

export async function requiredMedia(db: AnkiDb, event: PendingEvent) {
  const items: { ref: MediaRef; file: LocalMedia; sha256: string }[] = [];
  if (event.kind === 'note-edit' || event.kind === 'note-create') {
    const refs = new Set(event.media_refs.map(ref => ref.name));
    for (const content of Object.values(event.fields)) {
      for (const match of content.matchAll(/\bsrc\s*=\s*["'](ht_[0-9a-f]{64}\.(?:png|jpg|webp|gif))["']/gi)) {
        if (!refs.has(match[1])) throw new Error('ملف وسائط مطلوب مفقود أو غير صالح.');
      }
    }
  }
  for (const ref of event.media_refs) {
    const file = await db.getMedia(event.profileId, ref.id);
    const own = ownMediaName(ref.name);
    if (!file || file.status !== 'local' || file.size !== ref.size || file.blob.size !== ref.size ||
        file.name !== ref.name || file.mime !== ref.mime || (own && (ref.id !== own || own !== ref.sha256 ||
          ref.name !== 'ht_' + own + '.' + imageExtensions[ref.mime])) ||
        !/^[a-zA-Z0-9_-]+$/.test(ref.id) || !libraryMediaName(encodeURIComponent(ref.name))) {
      throw new Error('ملف وسائط مطلوب مفقود أو غير صالح.');
    }
    const checksum = await sha256(file.blob);
    if (checksum !== ref.sha256 || checksum !== file.sha256) throw new Error('بصمة ملف الوسائط غير مطابقة.');
    items.push({ ref, file, sha256: checksum });
  }
  return items;
}

export async function stagePcMedia(db: AnkiDb, session: BridgeMediaSession) {
  return stageEventMedia(db, session, (await db.queue(session.profileId))
    .filter(row => row.status !== 'resolved' && row.status !== 'conflict').map(row => row.event));
}

export async function stageEventMedia(db: AnkiDb, session: BridgeMediaSession, events: PendingEvent[]) {
  const staged = new Set<string>();
  for (const event of events) {
    if (event.profileId !== session.profileId || session.collectionId && event.collectionId !== session.collectionId) {
      throw new Error('اربط نفس مجموعة أنكي على الحاسوب.');
    }
    for (const { file, ref } of await requiredMedia(db, event)) {
      if (!ownMediaName(ref.name) || staged.has(ref.id)) continue;
      const path = '/media/' + encodeURIComponent(ref.name);
      const verified = (response: Response) => response.ok &&
        response.headers.get('X-Media-SHA256') === ref.sha256 &&
        Number(response.headers.get('Content-Length')) === ref.size &&
        response.headers.get('Content-Type') === ref.mime;
      const old = await mediaRequest(session, path, { method: 'HEAD' });
      if (!verified(old) || session.collectionId) {
        if (old.status !== 404 && !verified(old)) throw new Error('تعذّر التحقق من نسخة الوسائط على الحاسوب.');
        const response = await mediaRequest(session, '/media', {
          method: 'POST', body: file.blob,
          headers: { 'Content-Type': ref.mime, 'X-Media-SHA256': ref.sha256, 'X-Media-Filename': ref.name },
        });
        const ack = response.ok ? await response.json() : undefined;
        if (ack?.name !== ref.name || ack?.sha256 !== ref.sha256 || ack?.size !== ref.size ||
            ack?.mime !== ref.mime || !verified(await mediaRequest(session, path, { method: 'HEAD' }))) {
          throw new Error('لم يؤكّد الجسر حفظ الصورة. بقي التعديل في قائمة الانتظار.');
        }
      }
      staged.add(ref.id);
    }
  }
  return staged.size;
}

export function detectRasterMimeFromMagic(prefix: Uint8Array): string | undefined {
  if (
    prefix.length >= 8 &&
    prefix[0] === 0x89 && prefix[1] === 0x50 && prefix[2] === 0x4e && prefix[3] === 0x47 &&
    prefix[4] === 0x0d && prefix[5] === 0x0a && prefix[6] === 0x1a && prefix[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (prefix.length >= 3 && prefix[0] === 0xff && prefix[1] === 0xd8 && prefix[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    prefix.length >= 6 &&
    prefix[0] === 0x47 && prefix[1] === 0x49 && prefix[2] === 0x46 &&
    prefix[3] === 0x38 && (prefix[4] === 0x37 || prefix[4] === 0x39) && prefix[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    prefix.length >= 12 &&
    String.fromCharCode(...prefix.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...prefix.slice(8, 12)) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return undefined;
}

export interface PreparedAttachmentResult {
  media: LocalMedia;
  width?: number;
  height?: number;
  originalName?: string;
}

/**
 * Validates and prepares an image attachment at full original resolution and quality.
 * Supported raster formats (PNG, JPEG, GIF, WebP) preserve their exact original bytes
 * with zero canvas downscaling or re-compression.
 */
export async function prepareAttachment(file: File, original = true): Promise<LocalMedia> {
  const result = await prepareAttachmentWithMeta(file, original);
  return result.media;
}

export async function prepareAttachmentWithMeta(file: File, original = true): Promise<PreparedAttachmentResult> {
  if (!file.size || file.size > MAX_MEDIA_BYTES) throw new Error('الحد الأقصى للصورة 32 ميغابايت.');
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (PNG أو JPEG أو WebP أو GIF).');
  }
  const prefix = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const detectedMime = detectRasterMimeFromMagic(prefix);
  if (!file.type && !detectedMime) {
    throw new Error('صيغة ملف الصورة غير مدعومة.');
  }

  let blob: Blob;
  let width: number | undefined;
  let height: number | undefined;

  // For full-resolution supported raster formats, preserve exact original bytes when possible.
  const canPreserveRaw = original && Boolean(detectedMime);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('تعذّر قراءة الصورة.');
    width = image.naturalWidth;
    height = image.naturalHeight;

    if (canPreserveRaw && detectedMime) {
      blob = file.slice(0, file.size, detectedMime);
    } else {
      const ratio = original ? 1 : Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
      if (image.naturalWidth * image.naturalHeight * ratio ** 2 > 32_000_000) {
        throw new Error('أبعاد الصورة الأصلية كبيرة جداً.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('تعذّر تجهيز الصورة.');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const mime = original ? 'image/png' : 'image/webp';
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        result => result?.size && result.type === mime ? resolve(result) : reject(new Error('تعذّر حفظ الصورة بهذه الجودة.')),
        mime, 0.85,
      ));
    }
  } finally {
    URL.revokeObjectURL(url);
  }
  if (blob.size > MAX_MEDIA_BYTES) throw new Error('الحد الأقصى للصورة 32 ميغابايت.');
  const hash = await sha256(blob);
  const media: LocalMedia = {
    id: hash,
    sha256: hash,
    name: 'ht_' + hash + '.' + imageExtensions[blob.type],
    mime: blob.type,
    size: blob.size,
    blob,
    status: 'local',
  };
  return {
    media,
    width,
    height,
    originalName: file.name || undefined,
  };
}
