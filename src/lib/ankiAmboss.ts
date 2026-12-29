import type {
  AmbossDefinition,
  AmbossMediaItem,
  AmbossRecognizedPhrase,
  AnkiAmbossCredential,
  NoteEditEvent,
  PcModel,
  PcNote,
  RichAnkiCard,
} from '../types/anki';
import { isProtectedNoteField } from './ankiRender';

export const AMBOSS_HIGHLIGHT_COLOR_PRESETS = [
  { color: '#0fcad4', label: 'فيروزي AMBOSS' },
  { color: '#b47b3a', label: 'كهرماني دافئ' },
  { color: '#3b82f6', label: 'أزرق طبي' },
  { color: '#64748b', label: 'رمادي هادئ' },
] as const;

export const AMBOSS_SAVE_FIELD_PRIORITY = [
  'Extra',
  'Back Extra',
  'Explanation',
  'Lecture Notes',
  'Missed Questions',
  'Notes',
  'Back',
] as const;

export type AmbossSnippetParseResult =
  | { ok: true; credential: AnkiAmbossCredential }
  | { ok: false; reason: string };

const SNIPPET_SCRIPT_RE = /<script\b([^>]*)>/gi;
const ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const HEADER_UNSAFE_RE = /[\r\n\0]/;
const SAFE_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const SAFE_ARTICLE_EID_RE = /^[A-Za-z0-9_~-]+$/;
const SKIP_TAGS = new Set([
  'script', 'style', 'noscript', 'svg', 'textarea', 'input', 'button', 'select', 'iframe', 'template',
]);
const INLINE_HIDDEN_STYLE_RE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important)?\s*(?:;|$)/i;

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&lt;': '<',
  '&gt;': '>',
};

function decodeHtmlEntities(raw: string): string {
  return raw.replace(/&(?:amp|quot|#39|#x27|lt|gt);/gi, m => ENTITY_MAP[m.toLowerCase()] ?? m);
}

function decodeBase64Utf8(raw: string): string | null {
  const cleaned = raw.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned || /[^A-Za-z0-9+/=]/.test(cleaned)) return null;
  const remainder = cleaned.length % 4;
  if (remainder === 1) return null;
  const padded = remainder === 0 ? cleaned : cleaned + '='.repeat(4 - remainder);
  try {
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(padded, 'base64');
      // Reject severely corrupted strings that failed round-trip length check.
      if (buf.length === 0) return null;
      return buf.toString('utf8');
    }
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function parseAttributes(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null);
  ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_RE.exec(attrString)) !== null) {
    const key = match[1].toLowerCase();
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(rawValue);
  }
  return attrs;
}

function extractAddonBase64(input: string): { ok: true; base64: string } | { ok: false; reason: string } {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: 'المحتوى فارغ.' };
  if (trimmed.includes('<')) {
    SNIPPET_SCRIPT_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SNIPPET_SCRIPT_RE.exec(trimmed)) !== null) {
      const attrs = parseAttributes(match[1]);
      if (attrs.id?.toLowerCase() === 'amboss-snippet' && typeof attrs['data-addon'] === 'string') {
        const value = attrs['data-addon'].trim();
        if (value) return { ok: true, base64: value };
      }
    }
    return { ok: false, reason: 'لم يُعثر على وسم amboss-snippet صالح يحتوي data-addon.' };
  }
  return { ok: true, base64: trimmed };
}

/**
 * Safely parses an AMBOSS Mobile snippet (`<script id="amboss-snippet" data-addon="...">`
 * or raw base64 `data-addon` value) without ever executing scripts or echoing secrets.
 */
export function parseAmbossSnippet(
  input: string,
  source: 'template' | 'manual' = 'manual',
): AmbossSnippetParseResult {
  if (typeof input !== 'string') {
    return { ok: false, reason: 'صيغة غير صالحة.' };
  }
  const extracted = extractAddonBase64(input);
  if (!extracted.ok) return extracted;

  const decoded = decodeBase64Utf8(extracted.base64);
  if (!decoded) {
    return { ok: false, reason: 'تعذّر فك ترميز بيانات data-addon.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return { ok: false, reason: 'بيانات data-addon ليست JSON صالحاً.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'بنية بيانات AMBOSS غير مكتملة.' };
  }

  const record = parsed as Record<string, unknown>;
  const anonId = typeof record.anonId === 'string' ? record.anonId.trim() : '';
  const userId = typeof record.userId === 'string'
    ? record.userId.trim()
    : (typeof record.userId === 'number' && Number.isFinite(record.userId) ? String(record.userId) : '');
  const token = typeof record.token === 'string' ? record.token.trim() : '';

  if (!anonId || !userId || !token) {
    return { ok: false, reason: 'بيانات AMBOSS ناقصة (تتطلب anonId و userId و token).' };
  }
  if (HEADER_UNSAFE_RE.test(anonId) || HEADER_UNSAFE_RE.test(userId) || HEADER_UNSAFE_RE.test(token)) {
    return { ok: false, reason: 'بيانات AMBOSS تحتوي أحرفاً غير مسموح بها.' };
  }

  return {
    ok: true,
    credential: {
      anonId,
      userId,
      token,
      source,
      updatedAt: Date.now(),
    },
  };
}

/**
 * Scans synced Anki model templates (`Front` and `Back`) for `#amboss-snippet`
 * without executing any template scripts.
 */
export function extractAmbossCredentialFromModels(models: readonly PcModel[]): AnkiAmbossCredential | undefined {
  for (const model of models) {
    const templates = model?.templates;
    if (!templates || typeof templates !== 'object') continue;
    for (const template of Object.values(templates)) {
      if (!template) continue;
      for (const side of [template.Front, template.Back]) {
        if (typeof side !== 'string' || !side.toLowerCase().includes('amboss-snippet')) continue;
        const result = parseAmbossSnippet(side, 'template');
        if (result.ok) return result.credential;
      }
    }
  }
  return undefined;
}

/** Redacts bearer tokens, AMBOSS snippet blobs, and credential JSON fields from any log/error string. */
export function redactAmbossText(text: string): string {
  if (!text) return '';
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(Authorization\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(X-Amboss-Anon-Id\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(data-addon\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '$1"[REDACTED]"')
    .replace(/("(?:token|anonId|userId)"\s*:\s*)"[^"]*"/gi, '$1"[REDACTED]"')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]');
}

export function hashAmbossText(text: string): string {
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function buildAmbossArticleUrl(articleEid: string, anchor?: string | null): string | null {
  const cleanEid = articleEid.trim();
  if (!SAFE_ARTICLE_EID_RE.test(cleanEid) || /^(?:null|undefined)$/i.test(cleanEid)) return null;
  const cleanAnchor = anchor && anchor !== 'undefined' && anchor !== 'null' ? anchor.trim() : '';
  return `https://next.amboss.com/us/article/${encodeURIComponent(cleanEid)}${
    cleanAnchor ? `#${encodeURIComponent(cleanAnchor)}` : ''
  }`;
}

export function isSafeAmbossUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'amboss.com' || host.endsWith('.amboss.com')) return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

export function isSafeAmbossMediaUrl(raw: string | null | undefined): string | null {
  return isSafeAmbossUrl(raw);
}

/** Strips HTML tags cleanly into plain text without executing markup. */
export function ambossHtmlToPlainText(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  return decodeHtmlEntities(
    raw
      .replace(/<(script|style|noscript|iframe|object|embed|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' '),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function sanitizeAmbossMedia(raw: unknown): AmbossMediaItem[] {
  if (!Array.isArray(raw)) return [];
  const out: AmbossMediaItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const canonicalUrl = isSafeAmbossMediaUrl(typeof rec.canonicalUrl === 'string' ? rec.canonicalUrl : null);
    if (!canonicalUrl) continue;
    const eid = typeof rec.eid === 'string' ? rec.eid.trim() : '';
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const aspectRatio = typeof rec.aspectRatio === 'number' && Number.isFinite(rec.aspectRatio) && rec.aspectRatio > 0
      ? rec.aspectRatio
      : null;
    const copyrightRec = rec.copyright && typeof rec.copyright === 'object' ? rec.copyright as Record<string, unknown> : null;
    const copyright = typeof copyrightRec?.html === 'string'
      ? ambossHtmlToPlainText(copyrightRec.html) || null
      : null;
    out.push({ eid: eid || canonicalUrl, title: title || 'AMBOSS image', canonicalUrl, aspectRatio, copyright });
  }
  return out;
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAmbossBodyForAnkiField(plain: string): string {
  // Neutralize accidental double braces so appended definitions never interfere with Cloze parsing.
  return escapeHtmlText(plain)
    .replace(/\{\{/g, '&#123;&#123;')
    .replace(/\}\}/g, '&#125;&#125;')
    .replace(/\r\n?|\n/g, '<br>');
}

function inferProtectedModeFromModel(modelName: string): RichAnkiCard['mode'] | undefined {
  const lower = modelName.trim().toLowerCase();
  if (lower.startsWith('ai-mcq')) return 'mcq';
  if (lower.startsWith('ai-match')) return 'match';
  if (lower === 'word catcher') return 'word';
  if (lower.startsWith('ankingoverhaul')) return 'anking';
  if (lower.startsWith('cloze') || lower.startsWith('getting started cloze')) return 'cloze';
  if (lower.startsWith('image occlusion')) return 'io';
  if (lower.startsWith('io-one by one')) return 'io-one-by-one';
  if (lower.startsWith('basic')) return 'basic';
  return undefined;
}

/**
 * Selects the safest editable auxiliary field present on a note for permanent AMBOSS saves.
 * Never selects protected structural fields (Occlusion, I0, One by one, ankihub_id, MCQ/Match/Word Audio).
 */
export function selectAmbossSaveTargetField(
  note: Pick<PcNote, 'modelName' | 'fields'>,
  editableFieldNames: readonly string[],
  mode?: RichAnkiCard['mode'],
): string | null {
  if (!note?.fields || !editableFieldNames.length) return null;
  const resolvedMode = mode ?? inferProtectedModeFromModel(note.modelName ?? '');
  if (resolvedMode === 'io' || resolvedMode === 'io-one-by-one') return null;

  const editableByLower = new Map<string, string>();
  for (const name of editableFieldNames) {
    if (!Object.hasOwn(note.fields, name)) continue;
    if (isProtectedNoteField(resolvedMode, name)) continue;
    editableByLower.set(name.trim().toLowerCase(), name);
  }

  for (const candidate of AMBOSS_SAVE_FIELD_PRIORITY) {
    const match = editableByLower.get(candidate.toLowerCase());
    if (match) return match;
  }
  return null;
}

const SAVED_AMBOSS_ATTR_RE = /data-ht-amboss-saved\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

export function isAmbossTermSavedInHtml(html: string | null | undefined, pgId: string): boolean {
  const target = pgId.trim();
  if (!html || !target) return false;
  SAVED_AMBOSS_ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SAVED_AMBOSS_ATTR_RE.exec(html)) !== null) {
    const decoded = decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (decoded === target) return true;
  }
  return false;
}

export function isAmbossTermSavedInNote(
  note: Pick<PcNote, 'fields'> | undefined,
  pgId: string,
  edit?: Pick<NoteEditEvent, 'fields'>,
): boolean {
  const target = pgId.trim();
  if (!note?.fields || !target) return false;
  for (const [name, field] of Object.entries(note.fields)) {
    const effective = edit && Object.hasOwn(edit.fields, name) ? edit.fields[name] : field.value;
    if (isAmbossTermSavedInHtml(effective, target)) return true;
  }
  return false;
}

/**
 * Appends a compact, strictly escaped, idempotent AMBOSS definition block to field HTML
 * without altering any existing HTML, Cloze syntax, `<img src>`, or `[sound:...]`.
 */
export function appendAmbossDefinitionToFieldHtml(
  existingHtml: string,
  definition: Pick<AmbossDefinition, 'eid' | 'title' | 'abstract' | 'synonyms'>,
): string {
  const base = existingHtml ?? '';
  const pgId = definition.eid.trim();
  if (!pgId) return base;
  if (isAmbossTermSavedInHtml(base, pgId)) return base;

  const titlePlain = ambossHtmlToPlainText(definition.title) || 'AMBOSS';
  const abstractPlain = ambossHtmlToPlainText(definition.abstract);
  const synonymsPlain = Array.isArray(definition.synonyms)
    ? definition.synonyms.map(s => ambossHtmlToPlainText(s)).filter(Boolean).slice(0, 4).join(', ')
    : '';

  const parts: string[] = [
    `<strong>AMBOSS: ${escapeAmbossBodyForAnkiField(titlePlain)}</strong>`,
  ];
  if (synonymsPlain) {
    parts.push(`<br><em>Also: ${escapeAmbossBodyForAnkiField(synonymsPlain)}</em>`);
  }
  if (abstractPlain) {
    parts.push(`<br>${escapeAmbossBodyForAnkiField(abstractPlain)}`);
  }

  const block = `<div class="ht-amboss-saved" data-ht-amboss-saved="${escapeHtmlText(pgId)}">${parts.join('')}</div>`;
  return base.trim() ? `${base}<br>${block}` : block;
}

export type AmbossEscapeAction = 'close-lightbox' | 'close-popover' | 'close-editor' | 'none';

export function resolveAmbossEscapeAction(state: {
  lightboxOpen: boolean;
  popoverOpen: boolean;
  editorOpen?: boolean;
}): AmbossEscapeAction {
  if (state.lightboxOpen) return 'close-lightbox';
  if (state.popoverOpen) return 'close-popover';
  if (state.editorOpen) return 'close-editor';
  return 'none';
}

export type AmbossClearReason = 'rescan' | 'recover' | 'unmount';

export function shouldDismissAmbossForClearedDoc(
  markerEl: Element | null | undefined,
  clearedDoc: Document | null | undefined,
): boolean {
  if (!markerEl) return true;
  if (clearedDoc && markerEl.ownerDocument === clearedDoc) return true;
  if (!markerEl.isConnected) return true;
  if (typeof markerEl.closest === 'function' && markerEl.closest('.ht-covered, [aria-hidden="true"]')) {
    return true;
  }
  return false;
}

export function shouldDismissAmbossForClearReason(
  reason: AmbossClearReason,
  markerEl: Element | null | undefined,
  clearedDoc: Document | null | undefined,
): boolean {
  if (reason !== 'recover') return false;
  return shouldDismissAmbossForClearedDoc(markerEl, clearedDoc);
}

export function isAmbossReviewShortcutKey(event: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (event.key === ' ' || event.key === '!') return true;
  const lower = event.key.toLowerCase();
  if (/^[1-4]$/.test(event.key)) return true;
  if (lower === 'z' || lower === 'a' || lower === 's' || lower === 'e') return true;
  if (lower === 'f' && !event.shiftKey) return true;
  return false;
}

export function computeNextAmbossMarkerIndex(
  currentIndex: number,
  count: number,
  direction: 'next' | 'prev',
): number {
  if (count <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= count) {
    return direction === 'next' ? 0 : count - 1;
  }
  return direction === 'next'
    ? (currentIndex + 1) % count
    : (currentIndex - 1 + count) % count;
}

export interface VisibleTextSegment {
  node: Text;
  start: number;
  end: number;
}

export interface VisibleCardTextResult {
  text: string;
  nodes: Text[];
  segments: VisibleTextSegment[];
}

function getTagName(el: Element): string {
  return (el.localName || el.tagName || '').toLowerCase();
}

function hasClass(el: Element, name: string): boolean {
  if (el.classList && typeof el.classList.contains === 'function') {
    return el.classList.contains(name);
  }
  const attr = el.getAttribute?.('class') ?? '';
  return attr.split(/\s+/).includes(name);
}

function hasAttr(el: Element, name: string): boolean {
  return typeof el.hasAttribute === 'function' ? el.hasAttribute(name) : el.getAttribute?.(name) != null;
}

function isElementHiddenForAmboss(el: Element, doc: Document): boolean {
  const tag = getTagName(el);
  if (SKIP_TAGS.has(tag)) return true;
  if (hasAttr(el, 'hidden') || hasAttr(el, 'inert')) return true;
  if ((el.getAttribute?.('aria-hidden') ?? '').toLowerCase() === 'true') return true;
  const contentEditable = el.getAttribute?.('contenteditable');
  if (contentEditable !== null && contentEditable !== undefined && contentEditable.toLowerCase() !== 'false') {
    return true;
  }
  if (
    hasClass(el, 'ht-covered') ||
    hasClass(el, 'ht-amboss-saved') ||
    hasAttr(el, 'data-ht-amboss-saved') ||
    (hasClass(el, 'amboss-marker') && hasAttr(el, 'data-phrase-id')) ||
    hasClass(el, 'ht-amboss-marker') ||
    hasAttr(el, 'data-ht-amboss-term') ||
    hasAttr(el, 'data-phrase-id')
  ) {
    return true;
  }

  // Inline style check works identically in real browsers and lightweight DOM mocks.
  const inlineStyle = el.getAttribute?.('style') ?? '';
  if (inlineStyle && INLINE_HIDDEN_STYLE_RE.test(inlineStyle)) return true;

  // Progressive Cloze visibility state (strict spoiler safety even before CSS runs).
  const parent = el.parentElement;
  if (hasClass(el, 'ht-cloze-a') && parent && hasClass(parent, 'ht-cloze-progressive') && hasClass(parent, 'ht-covered')) {
    return true;
  }
  if (hasClass(el, 'ht-cloze-q') && parent && hasClass(parent, 'ht-cloze-progressive') && !hasClass(parent, 'ht-covered')) {
    return true;
  }

  // Computed style check in real browsers / iframes.
  const view = doc.defaultView;
  if (view && typeof view.getComputedStyle === 'function') {
    try {
      const style = view.getComputedStyle(el);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return true;
    } catch {
      // Ignore detached / synthetic nodes.
    }
  }
  return false;
}

function isCollapsedDetailsChild(parent: Element, child: Node): boolean {
  if (getTagName(parent) !== 'details') return false;
  const isOpen = (parent as HTMLDetailsElement).open === true || hasAttr(parent, 'open');
  if (isOpen) return false;
  if (child.nodeType === 1 /* ELEMENT_NODE */) {
    return getTagName(child as Element) !== 'summary';
  }
  return true;
}

/**
 * Walks only eligible visible text nodes inside a card document.
 * Strictly skips covered Cloze blanks, hidden `.ht-cloze-a`/`.ht-cloze-q`,
 * `[aria-hidden="true"]`, collapsed resource panels, scripts/styles/controls,
 * and existing AMBOSS marker nodes.
 */
export function extractVisibleCardText(doc: Document): VisibleCardTextResult {
  const root = doc?.body;
  if (!root) return { text: '', nodes: [], segments: [] };

  const nodes: Text[] = [];
  const segments: VisibleTextSegment[] = [];
  let text = '';

  const walk = (node: Node) => {
    if (node.nodeType === 3 /* TEXT_NODE */) {
      const textNode = node as Text;
      const value = textNode.nodeValue ?? textNode.textContent ?? '';
      if (!value.trim()) return;
      if (text.length > 0 && !/\s$/.test(text) && !/^\s/.test(value)) {
        text += ' ';
      }
      const start = text.length;
      text += value;
      nodes.push(textNode);
      segments.push({ node: textNode, start, end: text.length });
      return;
    }
    if (node.nodeType !== 1 /* ELEMENT_NODE */) return;
    const el = node as Element;
    if (el !== root && isElementHiddenForAmboss(el, doc)) return;
    const children = el.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (isCollapsedDetailsChild(el, child)) continue;
      walk(child);
    }
  };

  walk(root);
  return { text: text.trim(), nodes, segments };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PHRASE_SEPARATOR_CHARS = '\\s\\u002D\\u2010\\u2011\\u2012\\u2013\\u2212';
const PHRASE_SEPARATOR = `[${PHRASE_SEPARATOR_CHARS}]+`;
const TERM_SEPARATOR = new RegExp(`(?<=[^${PHRASE_SEPARATOR_CHARS}])${PHRASE_SEPARATOR}(?=[^${PHRASE_SEPARATOR_CHARS}])`, 'u');
const WORD_CHARACTER = '[\\p{L}\\p{M}\\p{N}\\p{Pc}]';
const FUNCTION_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'can', 'did', 'do', 'does', 'for',
  'from', 'had', 'has', 'have', 'he', 'her', 'his', 'how', 'i', 'if', 'in', 'is', 'it', 'its',
  'may', 'my', 'no', 'nor', 'not', 'of', 'on', 'or', 'our', 'out', 'per', 'she', 'so', 'than',
  'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'to', 'up',
  'us', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'will', 'with', 'would', 'you',
]);

// Recognition returns article metadata, with no inline definition. A phrase-group
// flag alone cannot establish that a marker leads to usable content.
export function getEligibleAmbossArticleUrl(phrase: AmbossRecognizedPhrase): string | null {
  const term = phrase.term.trim();
  if (!/[\p{L}\p{N}]/u.test(term) || !phrase.phraseGroupId.trim() || /^(?:null|undefined)$/i.test(phrase.phraseGroupId.trim())) {
    return null;
  }
  if (FUNCTION_WORDS.has(term.toLowerCase()) && !/^[A-Z]{2,}$/.test(term)) return null;
  return buildAmbossArticleUrl(phrase.articleId, phrase.anchorId);
}

function orderHighlightPhrases(phrases: readonly AmbossRecognizedPhrase[]) {
  const candidates = [];
  for (const phrase of phrases) {
    if (!getEligibleAmbossArticleUrl(phrase)) continue;
    const words = phrase.term.trim().split(TERM_SEPARATOR);
    const key = words.join(' ').toLowerCase();
    const exactCase = words.length === 1 && (
      FUNCTION_WORDS.has(key) || /^[\p{L}\p{N}]{1,3}$/u.test(words[0]) || /^[A-Z0-9]{2,6}$/.test(words[0])
    );
    const title = phrase.articleTitle.trim();
    const quality = Number(Boolean(title) && !/^(?:null|undefined)$/i.test(title)) * 2 + Number(phrase.hasPhraseGroup);
    const escaped = words.map(escapeRegExp).join(PHRASE_SEPARATOR);
    const regex = new RegExp(`(?<!${WORD_CHARACTER})${escaped}(?!${WORD_CHARACTER})`, exactCase ? 'gu' : 'giu');
    candidates.push({ phrase, regex, key, quality, wordCount: words.length });
  }
  return candidates.sort((a, b) => b.wordCount - a.wordCount || b.key.length - a.key.length || b.quality - a.quality);
}

interface TextMatch {
  start: number;
  end: number;
  key: string;
  phrase: AmbossRecognizedPhrase;
}

function findNonOverlappingMatches(
  text: string,
  orderedPhrases: ReturnType<typeof orderHighlightPhrases>,
): TextMatch[] {
  const matches: TextMatch[] = [];
  const overlaps = (start: number, end: number) =>
    matches.some(existing => start < existing.end && end > existing.start);

  for (const { phrase, regex, key } of orderedPhrases) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (!overlaps(start, end)) {
        matches.push({ start, end, key, phrase });
      }
    }
  }
  matches.sort((a, b) => a.start - b.start);
  return matches;
}

export interface AmbossHighlightOptions {
  highlightColor?: string;
  attachListeners?: boolean;
  onHighlight?: (phrase: AmbossRecognizedPhrase, marker: HTMLElement) => void;
  onSelect: (phrase: AmbossRecognizedPhrase, el: HTMLElement, mode: 'hover' | 'click' | 'keyboard') => void;
  onHoverLeave?: (phrase: AmbossRecognizedPhrase, el: HTMLElement) => void;
}

export function updateAmbossMarkerStyle(doc: Document | null | undefined, highlightColor: string): void {
  if (!doc) return;
  const existing = doc.querySelector?.('style[data-ht-amboss-style]');
  if (!existing) return;
  existing.textContent = buildMarkerCss(highlightColor);
}

export const AMBOSS_TAP_MOVE_THRESHOLD_PX = 18;
export const AMBOSS_DISMISS_GRACE_MS = 450;
const AMBOSS_TAP_DEDUP_MS = 450;
export const AMBOSS_TOUCH_HOVER_SUPPRESS_MS = 1000;

export function getAmbossMonotonicNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function shouldIgnoreAmbossDismiss(
  openedAt: number,
  now = getAmbossMonotonicNow(),
  graceMs = AMBOSS_DISMISS_GRACE_MS,
): boolean {
  return Number.isFinite(openedAt) && now - openedAt < graceMs;
}

function isHoverPointerCapable(doc: Document): boolean {
  const view = doc.defaultView;
  if (!view || typeof view.matchMedia !== 'function') return true;
  try {
    return view.matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch {
    return true;
  }
}

function getTouchOrPointerPoint(event: Event): { x: number; y: number } | null {
  const touchEvent = event as TouchEvent;
  if (touchEvent.changedTouches && touchEvent.changedTouches.length > 0) {
    const touch = touchEvent.changedTouches[0];
    return { x: touch.clientX, y: touch.clientY };
  }
  if (touchEvent.touches && touchEvent.touches.length > 0) {
    const touch = touchEvent.touches[0];
    return { x: touch.clientX, y: touch.clientY };
  }
  const pointerEvent = event as PointerEvent;
  if (typeof pointerEvent.clientX === 'number' && typeof pointerEvent.clientY === 'number') {
    return { x: pointerEvent.clientX, y: pointerEvent.clientY };
  }
  return null;
}

function buildMarkerCss(highlightColor: string): string {
  const color = SAFE_COLOR_RE.test(highlightColor) ? highlightColor : '#0fcad4';
  return [
    '.ht-amboss-marker{',
    'background:inherit;',
    'color:inherit;',
    `border-bottom:2px solid ${color}!important;`,
    'padding-block:1px;',
    'padding-inline:1px;',
    'box-decoration-break:clone;',
    '-webkit-box-decoration-break:clone;',
    'cursor:pointer;',
    'touch-action:manipulation;',
    '-webkit-tap-highlight-color:transparent;',
    '-webkit-touch-callout:none;',
    '-webkit-user-select:none;',
    'user-select:none;',
    'border-radius:2px;',
    'transition:background-color 120ms ease;',
    '}',
    '.ht-amboss-marker:active,.ht-amboss-marker:focus-visible{',
    `background:${color}22;`,
    'outline:none;',
    '}',
    '@media (hover: hover) and (pointer: fine){',
    '.ht-amboss-marker:hover{',
    `background:${color}22;`,
    '}',
    '}',
    '.ht-amboss-marker:focus-visible{',
    `box-shadow:0 0 0 2px ${color}66;`,
    '}',
  ].join('');
}

function ensureMarkerStyle(doc: Document, highlightColor: string) {
  const css = buildMarkerCss(highlightColor);
  const existing = doc.querySelector?.('style[data-ht-amboss-style]');
  if (existing) {
    existing.textContent = css;
    return;
  }
  const style = doc.createElement('style');
  style.setAttribute('data-ht-amboss-style', '1');
  style.textContent = css;
  const host = doc.head ?? doc.body;
  host?.appendChild(style);
}

/**
 * Safely wraps recognized AMBOSS phrases inside eligible visible text nodes only.
 * Returns a cleanup function that detaches listeners added in this pass.
 */
export function applyAmbossHighlights(
  doc: Document,
  phrases: readonly AmbossRecognizedPhrase[],
  options: AmbossHighlightOptions,
): () => void {
  clearAmbossHighlights(doc);
  if (!phrases.length || !doc?.body) return () => {};

  const orderedPhrases = orderHighlightPhrases(phrases);
  if (!orderedPhrases.length) return () => {};

  ensureMarkerStyle(doc, options.highlightColor ?? '#0fcad4');

  const attachListeners = options.attachListeners !== false;
  const { nodes } = extractVisibleCardText(doc);
  const detachFns: Array<() => void> = [];

  // Track pointer modality across the whole card document so touch/Pencil taps on one
  // element never let a synthetic mouseenter on another marker open a hover-only popover.
  let docLastPointerType = '';
  let docLastTouchAt = -Infinity;
  const markTouchInteraction = (type: 'touch' | 'pen') => {
    docLastPointerType = type;
    docLastTouchAt = getAmbossMonotonicNow();
  };
  const onDocPointerDown = (event: Event) => {
    const pe = event as PointerEvent;
    const type = pe.pointerType || '';
    if (type === 'touch' || type === 'pen') {
      markTouchInteraction(type);
    } else if (type === 'mouse' && getAmbossMonotonicNow() - docLastTouchAt > AMBOSS_TOUCH_HOVER_SUPPRESS_MS) {
      docLastPointerType = 'mouse';
    }
  };
  const onDocTouchStart = () => {
    markTouchInteraction('touch');
  };
  if (attachListeners && typeof doc.addEventListener === 'function' && typeof doc.removeEventListener === 'function') {
    doc.addEventListener('pointerdown', onDocPointerDown, true);
    doc.addEventListener('touchstart', onDocTouchStart, { capture: true, passive: true });
    detachFns.push(() => {
      doc.removeEventListener('pointerdown', onDocPointerDown, true);
      doc.removeEventListener('touchstart', onDocTouchStart, true);
    });
  }

  const highlightedTerms = new Set<string>();
  for (const textNode of nodes) {
    const parent = textNode.parentNode;
    if (!parent) continue;
    const raw = textNode.nodeValue ?? textNode.textContent ?? '';
    const matches = findNonOverlappingMatches(raw, orderedPhrases).filter(({ key }) => {
      // Repeated phrases still reserve their spans so nested terms cannot leak through.
      if (highlightedTerms.has(key)) return false;
      highlightedTerms.add(key);
      return true;
    });
    if (!matches.length) continue;

    const fragment = doc.createDocumentFragment();
    let cursor = 0;

    for (const match of matches) {
      if (match.start > cursor) {
        fragment.appendChild(doc.createTextNode(raw.slice(cursor, match.start)));
      }
      const span = doc.createElement('span');
      span.className = 'ht-amboss-marker';
      span.setAttribute('data-ht-amboss-term', match.phrase.term);
      span.setAttribute('data-ht-amboss-guid', match.phrase.phraseGroupId);
      if (attachListeners) {
        span.setAttribute('role', 'button');
        span.setAttribute('tabindex', '0');
      } else {
        // Parent-DOM overlay buttons handle click/tap/hover/focus/Tab order on iPadOS & Desktop.
        span.setAttribute('tabindex', '-1');
      }
      span.textContent = raw.slice(match.start, match.end);
      options.onHighlight?.(match.phrase, span);

      if (!attachListeners) {
        fragment.appendChild(span);
        cursor = match.end;
        continue;
      }

      const phrase = match.phrase;
      let lastPointerType = '';
      let lastTapActivatedAt = -Infinity;
      let pointerStart: { id: number; x: number; y: number } | null = null;
      let touchStart: { id: number | null; x: number; y: number } | null = null;
      let touchCancelled = false;

      const isInsideLink = () => {
        try {
          return typeof span.closest === 'function' && Boolean(span.closest('a'));
        } catch {
          return false;
        }
      };

      const isTouchSuppressed = () => (
        lastPointerType === 'touch' ||
        lastPointerType === 'pen' ||
        docLastPointerType === 'touch' ||
        docLastPointerType === 'pen' ||
        getAmbossMonotonicNow() - docLastTouchAt < AMBOSS_TOUCH_HOVER_SUPPRESS_MS ||
        !isHoverPointerCapable(doc)
      );

      const activateFromTap = (event: Event) => {
        const now = getAmbossMonotonicNow();
        if (now - lastTapActivatedAt < AMBOSS_TAP_DEDUP_MS) {
          event.stopPropagation();
          if (event.type === 'click' && isInsideLink()) event.preventDefault();
          return;
        }
        lastTapActivatedAt = now;
        event.stopPropagation();
        if (event.type === 'click' && isInsideLink()) event.preventDefault();
        options.onSelect(phrase, span, 'click');
      };

      const preventGhostClick = (event: Event) => {
        if ((event as Event & { cancelable?: boolean }).cancelable !== false) {
          event.preventDefault();
        }
      };

      const onPointerDown = (event: Event) => {
        const pe = event as PointerEvent;
        lastPointerType = pe.pointerType || '';
        if (pe.pointerType === 'touch' || pe.pointerType === 'pen') {
          markTouchInteraction(pe.pointerType);
          event.stopPropagation();
          const pt = getTouchOrPointerPoint(event);
          pointerStart = pt ? { id: pe.pointerId ?? -1, x: pt.x, y: pt.y } : null;
        } else {
          if (pe.pointerType === 'mouse' && getAmbossMonotonicNow() - docLastTouchAt > AMBOSS_TOUCH_HOVER_SUPPRESS_MS) {
            docLastPointerType = 'mouse';
          }
          pointerStart = null;
        }
      };
      const onPointerMove = (event: Event) => {
        if (!pointerStart) return;
        const pe = event as PointerEvent;
        if (pe.pointerId !== undefined && pointerStart.id !== -1 && pe.pointerId !== pointerStart.id) return;
        const pt = getTouchOrPointerPoint(event);
        if (!pt) return;
        if (Math.hypot(pt.x - pointerStart.x, pt.y - pointerStart.y) > AMBOSS_TAP_MOVE_THRESHOLD_PX) {
          pointerStart = null;
        }
      };
      const onPointerUp = (event: Event) => {
        const pe = event as PointerEvent;
        if (pe.pointerType !== 'touch' && pe.pointerType !== 'pen') return;
        lastPointerType = pe.pointerType;
        markTouchInteraction(pe.pointerType);
        if (!pointerStart) return;
        if (pe.pointerId !== undefined && pointerStart.id !== -1 && pe.pointerId !== pointerStart.id) return;
        const pt = getTouchOrPointerPoint(event);
        const start = pointerStart;
        pointerStart = null;
        if (pt && Math.hypot(pt.x - start.x, pt.y - start.y) > AMBOSS_TAP_MOVE_THRESHOLD_PX) return;
        // Stop delayed compatibility click/mouseenter on touch & Pencil taps.
        preventGhostClick(event);
        activateFromTap(event);
      };
      const onPointerCancel = () => {
        pointerStart = null;
      };
      const onTouchStart = (event: Event) => {
        lastPointerType = 'touch';
        markTouchInteraction('touch');
        touchCancelled = false;
        const te = event as TouchEvent;
        const touch = te.touches?.[0];
        if (!touch) {
          touchStart = null;
          return;
        }
        touchStart = { id: typeof touch.identifier === 'number' ? touch.identifier : null, x: touch.clientX, y: touch.clientY };
      };
      const onTouchMove = (event: Event) => {
        if (!touchStart || touchCancelled) return;
        const pt = getTouchOrPointerPoint(event);
        if (!pt) return;
        if (Math.hypot(pt.x - touchStart.x, pt.y - touchStart.y) > AMBOSS_TAP_MOVE_THRESHOLD_PX) {
          touchCancelled = true;
          touchStart = null;
        }
      };
      const onTouchEnd = (event: Event) => {
        if (!touchStart || touchCancelled) {
          touchStart = null;
          touchCancelled = false;
          return;
        }
        const start = touchStart;
        touchStart = null;
        const pt = getTouchOrPointerPoint(event);
        if (pt && Math.hypot(pt.x - start.x, pt.y - start.y) > AMBOSS_TAP_MOVE_THRESHOLD_PX) return;
        // Prevent WebKit from firing a delayed ghost click onto the newly mounted backdrop or re-toggling.
        preventGhostClick(event);
        activateFromTap(event);
      };
      const onTouchCancel = () => {
        touchStart = null;
        touchCancelled = true;
      };
      const onClick = (event: Event) => {
        activateFromTap(event);
      };
      const onKeyDown = (event: Event) => {
        const key = (event as KeyboardEvent).key;
        if (key !== 'Enter' && key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        options.onSelect(phrase, span, 'keyboard');
      };
      const onMouseEnter = () => {
        // Ignore emulated mouseenter on iPadOS / touch / Pencil devices so taps always open pinned.
        if (isTouchSuppressed()) return;
        options.onSelect(phrase, span, 'hover');
      };
      const onMouseLeave = () => {
        if (isTouchSuppressed()) return;
        options.onHoverLeave?.(phrase, span);
      };

      span.addEventListener('pointerdown', onPointerDown);
      span.addEventListener('pointermove', onPointerMove);
      span.addEventListener('pointerup', onPointerUp);
      span.addEventListener('pointercancel', onPointerCancel);
      span.addEventListener('touchstart', onTouchStart, { passive: true });
      span.addEventListener('touchmove', onTouchMove, { passive: true });
      span.addEventListener('touchend', onTouchEnd);
      span.addEventListener('touchcancel', onTouchCancel);
      span.addEventListener('click', onClick);
      span.addEventListener('keydown', onKeyDown);
      span.addEventListener('mouseenter', onMouseEnter);
      if (options.onHoverLeave) span.addEventListener('mouseleave', onMouseLeave);

      detachFns.push(() => {
        span.removeEventListener('pointerdown', onPointerDown);
        span.removeEventListener('pointermove', onPointerMove);
        span.removeEventListener('pointerup', onPointerUp);
        span.removeEventListener('pointercancel', onPointerCancel);
        span.removeEventListener('touchstart', onTouchStart);
        span.removeEventListener('touchmove', onTouchMove);
        span.removeEventListener('touchend', onTouchEnd);
        span.removeEventListener('touchcancel', onTouchCancel);
        span.removeEventListener('click', onClick);
        span.removeEventListener('keydown', onKeyDown);
        span.removeEventListener('mouseenter', onMouseEnter);
        if (options.onHoverLeave) span.removeEventListener('mouseleave', onMouseLeave);
      });

      fragment.appendChild(span);
      cursor = match.end;
    }

    if (cursor < raw.length) {
      fragment.appendChild(doc.createTextNode(raw.slice(cursor)));
    }
    parent.replaceChild(fragment, textNode);
  }

  return () => {
    for (const fn of detachFns) fn();
    detachFns.length = 0;
  };
}

/**
 * Unwraps only `.ht-amboss-marker` spans created by Habit Tracker back into
 * normalized text nodes and removes the scoped AMBOSS marker `<style>` tag.
 * Leaves external `.amboss-marker` nodes untouched.
 */
export function clearAmbossHighlights(doc: Document | null | undefined): void {
  if (!doc) return;
  const styles = doc.querySelectorAll?.('style[data-ht-amboss-style]');
  if (styles) {
    for (const style of [...styles]) {
      style.parentNode?.removeChild(style);
    }
  }
  const markers = doc.querySelectorAll?.('.ht-amboss-marker');
  if (!markers) return;
  const parentsToNormalize = new Set<Node>();
  for (const marker of [...markers]) {
    const parent = marker.parentNode;
    if (!parent) continue;
    const text = marker.textContent ?? '';
    parent.replaceChild(doc.createTextNode(text), marker);
    parentsToNormalize.add(parent);
  }
  for (const parent of parentsToNormalize) {
    if (typeof (parent as { normalize?: () => void }).normalize === 'function') {
      (parent as { normalize: () => void }).normalize();
    }
  }
}
