import type { AnkiDb } from './ankiDb';
import type { CollectionSnapshot, LocalMedia, MediaRef, PcCard, PcModel, PcNote, PendingEvent } from '../types/anki';
import { validateAnkiBridgeUrl } from './ankiCloze';
import { bridgeResponseCode, bridgeSignal, WRONG_ANKI_PROFILE, type AnkiBridgeRequest } from './ankiConnect';

export const MAX_MEDIA_BYTES = 32 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
export const MAX_SVG_BYTES = 2 * 1024 * 1024;

export const UPLOAD_EXTENSIONS_BY_MIME: Record<string, readonly string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'image/svg+xml': ['svg'],
  'audio/mpeg': ['mp3'],
  'audio/ogg': ['ogg', 'opus'],
  'audio/wav': ['wav'],
  'audio/mp4': ['m4a'],
};

const M4A_BRANDS = new Set(['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'iso2', 'dash']);
const SVG_FORBIDDEN_TAGS = new Set([
  'script', 'foreignobject', 'iframe', 'object', 'embed', 'applet', 'link', 'meta',
  'base', 'form', 'input', 'button', 'textarea', 'select', 'audio', 'video', 'source',
  'track', 'canvas', 'portal', 'animate', 'animatetransform', 'animatemotion', 'set',
  'handler', 'listener',
]);
const SVG_URI_ATTRS = new Set(['href', 'src', 'formaction', 'action', 'poster', 'data', 'background']);
const SVG_DANGEROUS_CSS_TOKENS = [
  'expression(', '@import', 'behavior:', 'javascript:', 'vbscript:',
  'data:text/html', 'data:image/svg+xml',
];
const SVG_CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\s*\)/gi;
const SVG_SAFE_DATA_URI_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=]+$/;
const SVG_SAFE_LOCAL_RASTER_RE = /^[a-zA-Z0-9._-]+\.(?:png|jpg|jpeg|gif|webp)$/;
const SVG_PRE_PARSE_FORBIDDEN_RE = /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i;
const OWN_MEDIA_NAME_RE = /^ht_([0-9a-f]{64})\.(?:png|jpg|jpeg|webp|gif|mp3|ogg|opus|wav|m4a|svg)$/;
const STAGED_IMG_REF_RE = /\bsrc\s*=\s*["'](ht_[0-9a-f]{64}\.(?:png|jpg|jpeg|webp|gif|svg))["']/gi;
const STAGED_SOUND_REF_RE = /\[sound:(ht_[0-9a-f]{64}\.(?:mp3|ogg|opus|wav|m4a))\]/gi;

const libraryTypes: Record<string, string> = {
  png: 'image/png', apng: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', mp3: 'audio/mpeg', wav: 'audio/wav',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4',
  aac: 'audio/aac', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
};

export function mediaSizeLimit(mime: string): number {
  if (mime === 'image/svg+xml') return MAX_SVG_BYTES;
  if (mime.startsWith('audio/')) return MAX_AUDIO_BYTES;
  return MAX_MEDIA_BYTES;
}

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

export interface BridgeMediaSession {
  url: string; token: string; profileId: string; collectionId?: string;
  signal?: AbortSignal;
  request?: AnkiBridgeRequest;
}

async function mediaRequest(session: BridgeMediaSession, path: string, options: RequestInit = {}) {
  const base = validateAnkiBridgeUrl(session.url);
  if (!base.valid || !/^[0-9a-f]{64}$/.test(session.profileId)) throw new Error('اتصال الجسر غير صالح.');
  const url = new URL(path, base.normalized);
  url.searchParams.set('profile', session.profileId);
  if (path === '/media' && session.collectionId) url.searchParams.set('collection', session.collectionId);
  session.signal?.throwIfAborted();
  const send = () => fetch(url, {
    ...options,
    headers: { ...options.headers, Authorization: 'Bearer ' + session.token },
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal: bridgeSignal(60_000, session.signal),
  }).catch(() => {
    session.signal?.throwIfAborted();
    throw new Error('تعذّر الاتصال بجسر الحاسوب. بقيت النسخة المحلية متاحة.');
  });
  const response = await (session.request ? session.request(send) : send());
  session.signal?.throwIfAborted();
  if (response.status === 409 && await bridgeResponseCode(response) === 'wrong_profile') throw new Error(WRONG_ANKI_PROFILE);
  return response;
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
      session.signal?.throwIfAborted();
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
  return OWN_MEDIA_NAME_RE.exec(name)?.[1];
}

export function isValidOwnMediaNameForMime(name: string, mime: string, hash: string): boolean {
  const exts = UPLOAD_EXTENSIONS_BY_MIME[mime];
  if (!exts) return false;
  return exts.some(ext => name === `ht_${hash}.${ext}`);
}

export function mediaRef(file: LocalMedia): MediaRef {
  const { id, name, mime, size, sha256 } = file;
  return { id, name, mime, size, sha256 };
}

export class AnkiMediaConflict extends Error {
  constructor(public evidence: import('../types/anki').ConflictMediaEvidence, message: string) {
    super(message);
  }
}

export async function requiredMedia(db: AnkiDb, event: PendingEvent) {
  const items: { ref: MediaRef; file: LocalMedia; sha256: string }[] = [];
  if (event.kind === 'note-edit' || event.kind === 'note-create') {
    const refs = new Set(event.media_refs.map(ref => ref.name));
    for (const content of Object.values(event.fields)) {
      STAGED_IMG_REF_RE.lastIndex = 0;
      for (const match of content.matchAll(STAGED_IMG_REF_RE)) {
        if (!refs.has(match[1])) throw new AnkiMediaConflict({ name: match[1], status: 'missing-local' }, 'مرجع ملف الوسائط مفقود.');
      }
      STAGED_SOUND_REF_RE.lastIndex = 0;
      for (const match of content.matchAll(STAGED_SOUND_REF_RE)) {
        if (!refs.has(match[1])) throw new AnkiMediaConflict({ name: match[1], status: 'missing-local' }, 'مرجع ملف الوسائط مفقود.');
      }
    }
  }
  for (const ref of event.media_refs) {
    const file = await db.getMedia(event.profileId, ref.id);
    const own = ownMediaName(ref.name);
    const limit = mediaSizeLimit(ref.mime);
    if (!file || file.status !== 'local' || file.size !== ref.size || file.blob.size !== ref.size ||
        file.size <= 0 || file.size > limit ||
        file.name !== ref.name || file.mime !== ref.mime || (own && (ref.id !== own || own !== ref.sha256 ||
          !isValidOwnMediaNameForMime(ref.name, ref.mime, own))) ||
        !/^[a-zA-Z0-9_-]+$/.test(ref.id) || !libraryMediaName(encodeURIComponent(ref.name))) {
      throw new AnkiMediaConflict({ name: ref.name, sha256: ref.sha256, status: file ? 'changed-local' : 'missing-local' },
        'ملف وسائط مطلوب مفقود أو غير صالح.');
    }
    const checksum = await sha256(file.blob);
    if (checksum !== ref.sha256 || checksum !== file.sha256) {
      throw new AnkiMediaConflict({ name: ref.name, sha256: ref.sha256, status: 'changed-local' }, 'بصمة ملف الوسائط غير مطابقة.');
    }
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
        if (old.ok && !verified(old)) {
          const pcSha256 = old.headers.get('X-Media-SHA256') ?? undefined;
          throw new AnkiMediaConflict({ name: ref.name, sha256: ref.sha256, pcSha256,
            status: pcSha256 && pcSha256 !== ref.sha256 ? 'changed-pc' : 'unverified-pc' },
          'تعذّر التحقق من نسخة الوسائط على الحاسوب.');
        }
        if (old.status !== 404 && !old.ok) throw new Error('تعذّر التحقق من نسخة الوسائط على الحاسوب.');
        const response = await mediaRequest(session, '/media', {
          method: 'POST', body: file.blob,
          headers: { 'Content-Type': ref.mime, 'X-Media-SHA256': ref.sha256, 'X-Media-Filename': ref.name },
        });
        const ack = response.ok ? await response.json() : undefined;
        if (ack?.name !== ref.name || ack?.sha256 !== ref.sha256 || ack?.size !== ref.size || ack?.mime !== ref.mime) {
          throw new Error('لم يؤكّد الجسر حفظ الملف. بقي التعديل في قائمة الانتظار.');
        }
        const check = await mediaRequest(session, path, { method: 'HEAD' });
        if (!verified(check)) {
          const pcSha256 = check.headers.get('X-Media-SHA256') ?? undefined;
          if (check.status === 404 || check.ok) {
            throw new AnkiMediaConflict({ name: ref.name, sha256: ref.sha256, pcSha256,
              status: check.status === 404 ? 'missing-pc' : pcSha256 && pcSha256 !== ref.sha256 ? 'changed-pc' : 'unverified-pc' },
            'لم تتطابق الوسائط بعد الإرسال إلى الحاسوب.');
          }
          throw new Error('لم يؤكّد الجسر حفظ الملف. بقي التعديل في قائمة الانتظار.');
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

export function detectAudioMimeFromMagic(
  prefix: Uint8Array,
  filenameHint?: string,
): { mime: string; ext: 'mp3' | 'ogg' | 'opus' | 'wav' | 'm4a' } | undefined {
  if (
    prefix.length >= 10 &&
    prefix[0] === 0x49 && prefix[1] === 0x44 && prefix[2] === 0x33 &&
    prefix[3] !== 0xff &&
    prefix[6] < 0x80 && prefix[7] < 0x80 && prefix[8] < 0x80 && prefix[9] < 0x80
  ) {
    return { mime: 'audio/mpeg', ext: 'mp3' };
  }
  if (prefix.length >= 4 && prefix[0] === 0xff && (prefix[1] & 0xe0) === 0xe0) {
    const version = (prefix[1] >> 3) & 0x03;
    const layer = (prefix[1] >> 1) & 0x03;
    const bitrate = (prefix[2] >> 4) & 0x0f;
    const sampleRate = (prefix[2] >> 2) & 0x03;
    if (version !== 0x01 && layer !== 0x00 && bitrate !== 0x0f && sampleRate !== 0x03) {
      return { mime: 'audio/mpeg', ext: 'mp3' };
    }
  }
  if (
    prefix.length >= 28 &&
    prefix[0] === 0x4f && prefix[1] === 0x67 && prefix[2] === 0x67 && prefix[3] === 0x53 &&
    prefix[4] === 0
  ) {
    const hintExt = filenameHint?.split('.').at(-1)?.toLowerCase();
    return { mime: 'audio/ogg', ext: hintExt === 'opus' ? 'opus' : 'ogg' };
  }
  if (
    prefix.length >= 12 &&
    String.fromCharCode(...prefix.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...prefix.slice(8, 12)) === 'WAVE'
  ) {
    return { mime: 'audio/wav', ext: 'wav' };
  }
  if (
    prefix.length >= 12 &&
    String.fromCharCode(...prefix.slice(4, 8)) === 'ftyp' &&
    M4A_BRANDS.has(String.fromCharCode(...prefix.slice(8, 12)))
  ) {
    return { mime: 'audio/mp4', ext: 'm4a' };
  }
  return undefined;
}

function collapseSvgToken(value: string): string {
  return value.replace(/[\x00-\x20\x7f]+/g, '').toLowerCase();
}

function isSafeSvgUri(value: string): boolean {
  if (value.includes('\\') || value.includes('\x00')) return false;
  const stripped = value.trim();
  if (!stripped) return false;
  const collapsed = collapseSvgToken(stripped);
  if (collapsed.startsWith('#')) return !collapsed.includes(':');
  if (SVG_SAFE_DATA_URI_RE.test(collapsed)) return true;
  if (collapsed.includes(':') || collapsed.startsWith('//') || stripped.includes('/') || stripped.includes('..')) {
    return false;
  }
  return SVG_SAFE_LOCAL_RASTER_RE.test(stripped);
}

function isSafeSvgCss(text: string): boolean {
  const collapsed = collapseSvgToken(text);
  if (SVG_DANGEROUS_CSS_TOKENS.some(token => collapsed.includes(token))) return false;
  SVG_CSS_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SVG_CSS_URL_RE.exec(text)) !== null) {
    const target = match[1] ?? match[2] ?? match[3] ?? '';
    if (!isSafeSvgUri(target)) return false;
  }
  return true;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function parseSvgXmlFallback(svgText: string): { ok: true } | { ok: false; reason: string } {
  // Remove XML declaration and comments cleanly first (rejecting unclosed comments).
  let work = svgText.trim();
  if (work.startsWith('<?xml')) {
    const declEnd = work.indexOf('?>');
    if (declEnd < 0) return { ok: false, reason: 'ملف SVG غير صالح.' };
    work = work.slice(declEnd + 2).trim();
  }
  while (work.includes('<!--')) {
    const start = work.indexOf('<!--');
    const end = work.indexOf('-->', start + 4);
    if (end < 0) return { ok: false, reason: 'ملف SVG غير صالح.' };
    work = work.slice(0, start) + work.slice(end + 3);
  }
  work = work.trim();

  const stack: string[] = [];
  let rootSeen = false;
  let pos = 0;

  while (pos < work.length) {
    const lt = work.indexOf('<', pos);
    if (lt < 0) {
      if (stack.length > 0 || work.slice(pos).trim().length > 0) {
        return { ok: false, reason: 'ملف SVG غير متوازن.' };
      }
      break;
    }
    const textChunk = work.slice(pos, lt);
    if (!rootSeen && textChunk.trim().length > 0) {
      return { ok: false, reason: 'ملف SVG غير صالح.' };
    }
    if (stack[stack.length - 1] === 'style' && textChunk.length > 0) {
      if (!isSafeSvgCss(decodeXmlEntities(textChunk))) {
        return { ok: false, reason: 'يحتوي ملف SVG على أنماط غير آمنة.' };
      }
    }
    const gt = work.indexOf('>', lt + 1);
    if (gt < 0) return { ok: false, reason: 'ملف SVG غير مكتمل.' };
    const token = work.slice(lt + 1, gt);
    pos = gt + 1;

    if (token.startsWith('?') || token.startsWith('!')) {
      return { ok: false, reason: 'يحتوي ملف SVG على توجيهات غير مسموحة.' };
    }
    if (token.startsWith('/')) {
      const closeName = token.slice(1).trim();
      const localClose = closeName.split(':').at(-1)?.toLowerCase() ?? '';
      if (!stack.length || stack.pop() !== localClose) {
        return { ok: false, reason: 'وسوم SVG غير متوازنة.' };
      }
      continue;
    }

    const selfClosing = token.endsWith('/');
    const body = selfClosing ? token.slice(0, -1).trim() : token.trim();
    const nameMatch = /^([a-zA-Z_][\w:.-]*)/.exec(body);
    if (!nameMatch) return { ok: false, reason: 'وسم SVG غير صالح.' };
    const localTag = nameMatch[1].split(':').at(-1)!.toLowerCase();

    if (!rootSeen) {
      if (localTag !== 'svg') return { ok: false, reason: 'يجب أن يبدأ الملف بوسم <svg>.' };
      rootSeen = true;
    } else if (stack.length === 0) {
      return { ok: false, reason: 'يجب أن يحتوي ملف SVG على عنصر جذر واحد.' };
    }
    if (SVG_FORBIDDEN_TAGS.has(localTag)) {
      return { ok: false, reason: `يحتوي ملف SVG على وسم غير آمن (${localTag}).` };
    }

    let attrRest = body.slice(nameMatch[0].length);
    const attrRe = /^\s+([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/;
    while (attrRest.trim().length > 0) {
      const am = attrRe.exec(attrRest);
      if (!am) return { ok: false, reason: 'سمة SVG غير صالحة.' };
      const rawAttr = am[1];
      const decodedVal = decodeXmlEntities(am[2] ?? am[3] ?? '');
      const localAttr = rawAttr.split(':').at(-1)!.toLowerCase();
      if (localAttr.startsWith('on')) {
        return { ok: false, reason: 'يحتوي ملف SVG على معالج أحداث غير آمن.' };
      }
      const collapsedVal = collapseSvgToken(decodedVal);
      if (
        collapsedVal.includes('javascript:') ||
        collapsedVal.includes('vbscript:') ||
        collapsedVal.includes('data:text/html') ||
        collapsedVal.includes('data:image/svg+xml')
      ) {
        return { ok: false, reason: 'يحتوي ملف SVG على رابط غير آمن.' };
      }
      if (localAttr === 'style' && !isSafeSvgCss(decodedVal)) {
        return { ok: false, reason: 'يحتوي ملف SVG على تنسيق غير آمن.' };
      }
      if (SVG_URI_ATTRS.has(localAttr) && !isSafeSvgUri(decodedVal)) {
        return { ok: false, reason: 'يحتوي ملف SVG على مرجع خارجي أو غير آمن.' };
      }
      attrRest = attrRest.slice(am[0].length);
    }

    if (!selfClosing) stack.push(localTag);
  }

  if (!rootSeen || stack.length > 0) {
    return { ok: false, reason: 'ملف SVG غير مكتمل.' };
  }
  return { ok: true };
}

/**
 * Fail-closed SVG mask validator matching anki-sync-bridge `validate_svg_bytes`.
 */
export function validateSvgMarkup(svgText: string): { ok: true } | { ok: false; reason: string } {
  if (!svgText || svgText.includes('\x00')) {
    return { ok: false, reason: 'ملف SVG فارغ أو تالف.' };
  }
  const byteLen = new TextEncoder().encode(svgText).byteLength;
  if (byteLen === 0 || byteLen > MAX_SVG_BYTES) {
    return { ok: false, reason: 'الحد الأقصى لملف SVG هو 2 ميغابايت.' };
  }
  if (SVG_PRE_PARSE_FORBIDDEN_RE.test(svgText)) {
    return { ok: false, reason: 'يحتوي ملف SVG على DOCTYPE أو ENTITY غير مسموح به.' };
  }

  if (typeof DOMParser !== 'undefined') {
    let doc: Document;
    try {
      doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    } catch {
      return { ok: false, reason: 'تعذّر قراءة ملف SVG.' };
    }
    if (doc.getElementsByTagName('parsererror').length > 0) {
      return { ok: false, reason: 'ملف SVG غير متوافق أو غير مكتمل.' };
    }
    const root = doc.documentElement;
    if (!root || root.localName.toLowerCase() !== 'svg') {
      return { ok: false, reason: 'يجب أن يكون العنصر الجذر <svg>.' };
    }
    const all = [root, ...Array.from(root.getElementsByTagName('*'))];
    for (const el of all) {
      const localTag = el.localName.toLowerCase();
      if (!localTag || SVG_FORBIDDEN_TAGS.has(localTag)) {
        return { ok: false, reason: `يحتوي ملف SVG على وسم غير آمن (${localTag}).` };
      }
      if (localTag === 'style' && el.textContent && !isSafeSvgCss(el.textContent)) {
        return { ok: false, reason: 'يحتوي ملف SVG على أنماط غير آمنة.' };
      }
      for (const attr of Array.from(el.attributes)) {
        const localAttr = (attr.localName || attr.name.split(':').at(-1) || '').toLowerCase();
        if (localAttr.startsWith('on')) {
          return { ok: false, reason: 'يحتوي ملف SVG على معالج أحداث غير آمن.' };
        }
        const collapsedVal = collapseSvgToken(attr.value);
        if (
          collapsedVal.includes('javascript:') ||
          collapsedVal.includes('vbscript:') ||
          collapsedVal.includes('data:text/html') ||
          collapsedVal.includes('data:image/svg+xml')
        ) {
          return { ok: false, reason: 'يحتوي ملف SVG على رابط غير آمن.' };
        }
        if (localAttr === 'style' && !isSafeSvgCss(attr.value)) {
          return { ok: false, reason: 'يحتوي ملف SVG على تنسيق غير آمن.' };
        }
        if (SVG_URI_ATTRS.has(localAttr) && !isSafeSvgUri(attr.value)) {
          return { ok: false, reason: 'يحتوي ملف SVG على مرجع خارجي أو غير آمن.' };
        }
      }
    }
    return { ok: true };
  }

  return parseSvgXmlFallback(svgText);
}

export interface PreparedAttachmentResult {
  media: LocalMedia;
  width?: number;
  height?: number;
  originalName?: string;
}

export async function prepareAudioAttachment(file: File): Promise<LocalMedia> {
  if (!file.size || file.size > MAX_AUDIO_BYTES) {
    throw new Error('الحد الأقصى للملف الصوتي 15 ميغابايت.');
  }
  const prefix = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const detected = detectAudioMimeFromMagic(prefix, file.name);
  if (!detected) {
    throw new Error('صيغة الملف الصوتي غير مدعومة (MP3 أو OGG أو OPUS أو WAV أو M4A).');
  }
  const blob = file.slice(0, file.size, detected.mime);
  const hash = await sha256(blob);
  return {
    id: hash,
    sha256: hash,
    name: `ht_${hash}.${detected.ext}`,
    mime: detected.mime,
    size: blob.size,
    blob,
    status: 'local',
  };
}

export async function prepareSvgAttachment(input: File | string): Promise<LocalMedia> {
  let text: string;
  if (typeof input === 'string') {
    text = input;
  } else {
    if (!input.size || input.size > MAX_SVG_BYTES) {
      throw new Error('الحد الأقصى لملف SVG هو 2 ميغابايت.');
    }
    const rawBytes = new Uint8Array(await input.arrayBuffer());
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
    } catch {
      throw new Error('يجب أن يكون ملف SVG بترميز UTF-8 صالح.');
    }
  }
  const check = validateSvgMarkup(text);
  if (!check.ok) {
    throw new Error(check.reason);
  }
  const encoded = new TextEncoder().encode(text);
  if (encoded.byteLength > MAX_SVG_BYTES) {
    throw new Error('الحد الأقصى لملف SVG هو 2 ميغابايت.');
  }
  const blob = new Blob([encoded], { type: 'image/svg+xml' });
  const hash = await sha256(blob);
  return {
    id: hash,
    sha256: hash,
    name: `ht_${hash}.svg`,
    mime: 'image/svg+xml',
    size: blob.size,
    blob,
    status: 'local',
  };
}

export async function prepareAnyMediaAttachment(file: File): Promise<PreparedAttachmentResult> {
  const lower = file.name.toLowerCase();
  if (file.type.startsWith('audio/') || /\.(?:mp3|ogg|opus|wav|m4a)$/.test(lower)) {
    return { media: await prepareAudioAttachment(file), originalName: file.name || undefined };
  }
  if (file.type === 'image/svg+xml' || lower.endsWith('.svg')) {
    return { media: await prepareSvgAttachment(file), originalName: file.name || undefined };
  }
  return prepareAttachmentWithMeta(file, true);
}

/**
 * Validates and prepares an image attachment at full original resolution and quality.
 * Supported raster formats (PNG, JPEG, GIF, WebP) preserve their exact original bytes
 * with zero canvas downscaling or re-compression. Safe SVGs are validated fail-closed.
 */
export async function prepareAttachment(file: File, original = true): Promise<LocalMedia> {
  const result = await prepareAttachmentWithMeta(file, original);
  return result.media;
}

export async function prepareAttachmentWithMeta(file: File, original = true): Promise<PreparedAttachmentResult> {
  const lower = file.name.toLowerCase();
  if (file.type === 'image/svg+xml' || lower.endsWith('.svg')) {
    const media = await prepareSvgAttachment(file);
    return { media, originalName: file.name || undefined };
  }
  if (!file.size || file.size > MAX_MEDIA_BYTES) throw new Error('الحد الأقصى للصورة 32 ميغابايت.');
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (PNG أو JPEG أو WebP أو GIF أو SVG).');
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
  const ext = UPLOAD_EXTENSIONS_BY_MIME[blob.type]?.[0];
  if (!ext) throw new Error('صيغة ملف الصورة غير مدعومة.');
  const media: LocalMedia = {
    id: hash,
    sha256: hash,
    name: `ht_${hash}.${ext}`,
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
