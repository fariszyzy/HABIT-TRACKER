export interface ExistingFieldImage {
  id: string;
  src: string;
  rawTag: string;
  /** Preceding line-break separator (e.g. "<br>") removed cleanly when the image is deleted. */
  leadingBreak: string;
  isStaged: boolean;
}

export interface FieldContentParts {
  originalRaw: string;
  /** Editable text with <img> tags removed cleanly. */
  text: string;
  /** Existing <img> elements found in the field, in document order. */
  images: ExistingFieldImage[];
  /** True when the field has any meaningful non-image content (text, clozes, [sound:...], etc.). */
  hasNonImageContent: boolean;
  /** True when non-image text contains HTML tags other than plain <br> line breaks. */
  hasRichHtml: boolean;
}

export const MAX_ANKI_TAGS = 200;
export const MAX_ANKI_TAG_LENGTH = 200;

const IMG_TAG_RE = /<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
const SRC_ATTR_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
export const STAGED_MEDIA_SRC_RE = /^ht_[0-9a-f]{64}\.(?:png|jpg|jpeg|webp|gif|svg)$/i;
export const STAGED_AUDIO_SRC_RE = /^ht_[0-9a-f]{64}\.(?:mp3|ogg|opus|wav|m4a)$/i;
const IMAGE_FIELD_NAME_RE = /^(?:picture|image|photo|diagram|illustration|img)$/i;
const DANGEROUS_HTML_RE = /<(?:script|iframe|object|embed|template|noscript)\b|\bon(?:error|load|click|mouse\w+|focus|blur|key\w+)\s*=|javascript:|\b(?:href|src|xlink:href|action|formaction|poster|data|background|srcset)\s*=\s*(?:"\s*data\s*:\s*(?!image\/)|'\s*data\s*:\s*(?!image\/)|data\s*:\s*(?!image\/))|url\s*\(\s*(?:"\s*data\s*:\s*(?!image\/)|'\s*data\s*:\s*(?!image\/)|data\s*:\s*(?!image\/))|\{\{(?:c\d+::)?(?:image-occlusion|occlusion):/i;
export const BLOB_SRC_RE = /\bsrc\s*=\s*(?:"\s*blob:|'\s*blob:|blob:)/i;
const TRAILING_BR_RE = /(?:<br\s*\/?>\s*)$/i;
const LEADING_BR_RE = /^(?:\s*<br\s*\/?>)+/i;
const HTML_TAG_RE = /<[^>]+>/g;
const DROP_SUBTREE_RE = /<(script|style|template|noscript|iframe|object|embed|form|textarea|select|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const DROP_VOID_TAG_RE = /<(?:script|style|template|noscript|iframe|object|embed|canvas|form|input|select|textarea|button|link|meta|base)\b[^>]*\/?>/gi;
const EVENT_ATTR_RE = /\s+on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const UNSAFE_URL_ATTR_RE = /\s+(?:href|src|xlink:href|action|formaction|poster|data|background|srcset)\s*=\s*(?:"\s*(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/(?:png|jpeg|jpg|gif|webp);base64,))[^"]*"|'\s*(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/(?:png|jpeg|jpg|gif|webp);base64,))[^']*'|(?:\s*(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/(?:png|jpeg|jpg|gif|webp);base64,))[^\s>]*))/gi;
const UNSAFE_CSS_URL_RE = /url\s*\(\s*(?:"\s*(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/(?:png|jpeg|jpg|gif|webp);base64,))[^"]*"|'\s*(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/(?:png|jpeg|jpg|gif|webp);base64,))[^']*'|(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/(?:png|jpeg|jpg|gif|webp);base64,))[^)]*)\s*\)/gi;
const HAS_HTML_TAG_RE = /<[a-z!/][^>]*>/i;
const CLOZE_TOKEN_RE = /\{\{c([1-9]\d{0,3})::([^{}]*)\}\}/gi;
const ANY_EVENT_ATTR_RE = /\bon[a-z][a-z0-9_-]*\s*=/i;

export function isSafeUrlForAnkiLink(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return !trimmed.includes(':');
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Sanitizes Anki field HTML while preserving legitimate formatting tags
 * (`<b>`, `<i>`, `<u>`, `<s>`, `<sub>`, `<sup>`, `<span>`, `<font>`, `<div>`,
 * `<br>`, `<p>`, `<ul>`, `<ol>`, `<li>`, `<a>`, `<img>`, `<table>`, `<code>`, `<pre>`),
 * MathJax (`\(...\)`, `\[...\]`), Cloze (`{{cN::...}}`), and `[sound:...]`.
 */
export function sanitizeAnkiFieldHtml(raw: string): string {
  const source = raw ?? '';
  if (!source || !HAS_HTML_TAG_RE.test(source)) return source;

  return source
    .replace(DROP_SUBTREE_RE, '')
    .replace(DROP_VOID_TAG_RE, '')
    .replace(/<[^>]+>/g, tag => {
      if (tag.startsWith('<!--')) return '';
      if (tag.startsWith('</')) {
        const closeName = /^<\/\s*([a-z][a-z0-9]*)/i.exec(tag)?.[1]?.toLowerCase();
        if (!closeName || /^(?:script|style|template|noscript|iframe|object|embed|canvas|form|input|select|textarea|button|link|meta|base)$/.test(closeName)) {
          return '';
        }
        return tag;
      }
      const openName = /^<\s*([a-z][a-z0-9]*)/i.exec(tag)?.[1]?.toLowerCase();
      if (!openName) return tag;
      let cleaned = tag
        .replace(EVENT_ATTR_RE, '')
        .replace(UNSAFE_URL_ATTR_RE, '')
        .replace(/\s+data-anki-(?:src|sound)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
      // Neutralize unsafe CSS url(...) inside style attributes
      cleaned = cleaned.replace(/(\bstyle\s*=\s*)("([^"]*)"|'([^']*)')/gi, (_m, prefix, _quoted, dq, sq) => {
        const quote = dq !== undefined ? '"' : "'";
        const styleVal = (dq ?? sq ?? '')
          .replace(UNSAFE_CSS_URL_RE, 'none')
          .replace(/(?:expression\s*\(|behavior\s*:|javascript:|vbscript:)/gi, '');
        return `${prefix}${quote}${styleVal}${quote}`;
      });
      return cleaned;
    });
}

/**
 * Formats an edited cloze text fragment for local preview while preserving safe inline HTML
 * (`<b>`, `<i>`, `<u>`, `<br>`, lists, colors) and sanitizing unsafe tags/attributes/URLs.
 */
export function formatEditedClozeFragment(value: string): string {
  const raw = value ?? '';
  if (!HAS_HTML_TAG_RE.test(raw)) {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/\r\n?|\n/g, '<br>');
  }
  return sanitizeAnkiFieldHtml(raw).replace(/\r\n?|\n/g, '<br>');
}

export function decodeBasicHtmlAttr(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

export function extractImgSrc(rawTag: string): string {
  const match = SRC_ATTR_RE.exec(rawTag);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
  return decodeBasicHtmlAttr(raw.trim());
}

export function isImageFieldName(name: string): boolean {
  return IMAGE_FIELD_NAME_RE.test(name.trim());
}

export function isStagedMediaName(src: string): boolean {
  return STAGED_MEDIA_SRC_RE.test(src.trim());
}

export function isStagedAudioName(src: string): boolean {
  return STAGED_AUDIO_SRC_RE.test(src.trim());
}

export function stagedImgTag(name: string): string {
  return `<img src="${name}">`;
}

export function stagedSoundTag(name: string): string {
  return `[sound:${name}]`;
}

export function extractClozeOrdinals(text: string): number[] {
  const set = new Set<number>();
  CLOZE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CLOZE_TOKEN_RE.exec(text)) !== null) {
    set.add(Number(match[1]));
  }
  return [...set].sort((a, b) => a - b);
}

export function getMaxClozeOrdinal(text: string): number {
  const ordinals = extractClozeOrdinals(text);
  return ordinals.length > 0 ? ordinals[ordinals.length - 1] : 1;
}

export function getNextClozeOrdinal(text: string): number {
  const ordinals = extractClozeOrdinals(text);
  return ordinals.length > 0 ? ordinals[ordinals.length - 1] + 1 : 1;
}

export function getRemovedClozeOrdinals(originalText: string, editedText: string): number[] {
  const original = extractClozeOrdinals(originalText);
  if (original.length === 0) return [];
  const nextSet = new Set(extractClozeOrdinals(editedText));
  return original.filter(ord => !nextSet.has(ord));
}

export function wrapSelectionInCloze(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  ordinal: number,
  hint?: string,
): { text: string; caretStart: number; caretEnd: number } {
  const safeOrd = Math.max(1, Math.floor(ordinal));
  const start = Math.max(0, Math.min(text.length, selectionStart));
  const end = Math.max(start, Math.min(text.length, selectionEnd));
  const selected = text.slice(start, end);
  const cleanHint = hint?.replace(/[{}]/g, '').trim();
  const hintSuffix = cleanHint ? `::${cleanHint}` : '';
  const replacement = `{{c${safeOrd}::${selected}${hintSuffix}}}`;
  const nextText = text.slice(0, start) + replacement + text.slice(end);
  const innerStart = start + `{{c${safeOrd}::`.length;
  const innerEnd = innerStart + selected.length;
  return {
    text: nextText,
    caretStart: selected.length > 0 ? start + replacement.length : innerStart,
    caretEnd: selected.length > 0 ? start + replacement.length : innerEnd,
  };
}

export function validateAnkiTag(raw: string): { ok: true; tag: string } | { ok: false; reason: string } {
  const tag = raw.trim();
  if (!tag) return { ok: false, reason: 'الوسم فارغ.' };
  if (tag.length > MAX_ANKI_TAG_LENGTH) {
    return { ok: false, reason: `الحد الأقصى لطول الوسم ${MAX_ANKI_TAG_LENGTH} حرفاً.` };
  }
  if (/\s/.test(tag)) {
    return { ok: false, reason: 'لا يمكن أن يحتوي الوسم على مسافات داخلية.' };
  }
  return { ok: true, tag };
}

/**
 * Normalizes tags identically to anki-sync-bridge: trimmed, no internal whitespace,
 * max 200 chars/tag, max 200 tags, case-insensitive deduplication preserving first casing.
 */
export function normalizeAnkiTags(rawTags: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawTags) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim();
    if (!tag || tag.length > MAX_ANKI_TAG_LENGTH || /\s/.test(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= MAX_ANKI_TAGS) break;
  }
  return out;
}

export function areTagSetsEqual(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const normA = new Set(normalizeAnkiTags(a ?? []).map(t => t.toLowerCase()));
  const normB = new Set(normalizeAnkiTags(b ?? []).map(t => t.toLowerCase()));
  if (normA.size !== normB.size) return false;
  for (const item of normA) {
    if (!normB.has(item)) return false;
  }
  return true;
}

/**
 * Splits a note field's HTML into editable non-image text and structured
 * existing <img> elements without destroying attributes, clozes, or [sound:...].
 */
export function splitFieldHtml(raw: string): FieldContentParts {
  const originalRaw = raw ?? '';
  const images: ExistingFieldImage[] = [];
  let text = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  IMG_TAG_RE.lastIndex = 0;
  while ((match = IMG_TAG_RE.exec(originalRaw)) !== null) {
    const rawTag = match[0];
    const src = extractImgSrc(rawTag);
    let before = originalRaw.slice(lastIndex, match.index);
    let leadingBreak = '';

    const trailingBr = TRAILING_BR_RE.exec(before);
    if (trailingBr) {
      leadingBreak = trailingBr[0];
      before = before.slice(0, trailingBr.index);
    }

    text += before;
    images.push({
      id: `existing-${images.length}`,
      src,
      rawTag,
      leadingBreak,
      isStaged: isStagedMediaName(src),
    });
    lastIndex = IMG_TAG_RE.lastIndex;
  }

  text += originalRaw.slice(lastIndex);
  // Only trim leading <br> left behind when the very first element was an <img> followed by <br>.
  if (images.length > 0 && !originalRaw.slice(0, originalRaw.indexOf(images[0].rawTag)).replace(/<br\s*\/?>/gi, '').trim()) {
    text = text.replace(LEADING_BR_RE, '');
  }

  const normalizedForCheck = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&nbsp;/gi, ' ')
    .replace(HTML_TAG_RE, (tag) => (tag.toLowerCase().startsWith('<br') ? '\n' : ''));
  const hasNonImageContent = normalizedForCheck.trim().length > 0;
  const nonBreakTags = text.replace(/<br\s*\/?>/gi, '');
  const hasRichHtml = /<[a-z!/][^>]*>/i.test(nonBreakTags);

  return {
    originalRaw,
    text,
    images,
    hasNonImageContent,
    hasRichHtml,
  };
}

/**
 * Converts HTML <br> tags to newline characters for comfortable textarea editing
 * ONLY when the field has no complex HTML tags (plain text + clozes + [sound:...]).
 */
export function fieldTextToEditorValue(parts: FieldContentParts): string {
  if (parts.hasRichHtml) return parts.text;
  return parts.text.replace(/<br\s*\/?>/gi, '\n');
}

export function editorValueToFieldText(value: string, parts: FieldContentParts): string {
  if (parts.hasRichHtml || HAS_HTML_TAG_RE.test(value)) return value;
  return value.replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
}

/**
 * Reassembles saved field HTML from the edited text, retained original <img> tags,
 * and newly attached staged filenames. Never emits ephemeral blob: URLs or duplicates inline staged imgs.
 */
export function composeFieldHtml(
  parts: FieldContentParts,
  editedTextValue: string,
  removedExistingIds: ReadonlySet<string>,
  addedFilenames: readonly string[],
): string {
  const safeAdded = addedFilenames
    .map(name => name.trim())
    .filter(name => name.length > 0 && !name.toLowerCase().startsWith('blob:') && isStagedMediaName(name));

  const retainedImages = parts.images.filter(img => {
    if (removedExistingIds.has(img.id)) return false;
    // Hard safety guard: never serialize ephemeral blob: URLs back into saved HTML.
    if (img.src.trim().toLowerCase().startsWith('blob:') || BLOB_SRC_RE.test(img.rawTag)) return false;
    return true;
  });

  const initialEditorValue = fieldTextToEditorValue(parts);
  const textUnchanged = editedTextValue === initialEditorValue;
  const nothingChanged = textUnchanged &&
    retainedImages.length === parts.images.length &&
    safeAdded.length === 0;

  if (nothingChanged) {
    // Preserve exact original HTML verbatim (guarding against any pre-existing blob: src).
    return BLOB_SRC_RE.test(parts.originalRaw)
      ? parts.originalRaw.replace(IMG_TAG_RE, tag => (BLOB_SRC_RE.test(tag) ? '' : tag))
      : parts.originalRaw;
  }

  let body: string;
  if (textUnchanged && parts.images.length > 0) {
    // Reconstruct directly from originalRaw by removing ONLY deleted <img> tags (+ their paired <br>).
    const removedSet = new Set(
      parts.images.filter(img => removedExistingIds.has(img.id) || img.src.trim().toLowerCase().startsWith('blob:') || BLOB_SRC_RE.test(img.rawTag))
        .map(img => img.id),
    );
    let rebuilt = '';
    let idx = 0;
    let imgIdx = 0;
    let match: RegExpExecArray | null;
    IMG_TAG_RE.lastIndex = 0;
    while ((match = IMG_TAG_RE.exec(parts.originalRaw)) !== null) {
      const current = parts.images[imgIdx++];
      let before = parts.originalRaw.slice(idx, match.index);
      if (current && removedSet.has(current.id)) {
        if (current.leadingBreak && before.endsWith(current.leadingBreak)) {
          before = before.slice(0, before.length - current.leadingBreak.length);
        }
        rebuilt += before;
      } else {
        rebuilt += before + match[0];
      }
      idx = IMG_TAG_RE.lastIndex;
    }
    rebuilt += parts.originalRaw.slice(idx);
    body = rebuilt.replace(LEADING_BR_RE, '');
  } else {
    body = editorValueToFieldText(editedTextValue, parts);
    // Strip any accidentally pasted blob: img tags from text.
    body = body.replace(IMG_TAG_RE, tag => (BLOB_SRC_RE.test(tag) ? '' : tag));

    for (const img of retainedImages) {
      // Do not duplicate an image that is already embedded inline in the edited body.
      if (img.src && body.includes(img.src)) continue;
      const needsBreak = body.trim().length > 0 && !TRAILING_BR_RE.test(body);
      const sep = needsBreak ? (img.leadingBreak || '<br>') : '';
      body += sep + img.rawTag;
    }
  }

  for (const name of safeAdded) {
    // Do not append an image that the user inserted inline via the rich text editor.
    if (body.includes(name)) continue;
    const needsBreak = body.trim().length > 0 && !TRAILING_BR_RE.test(body);
    body += (needsBreak ? '<br>' : '') + stagedImgTag(name);
  }

  return body;
}

/**
 * Validates edited non-image text for safe saving while preserving legitimate
 * Anki formatting tags, MathJax, [sound:...], and adding/editing/renumbering/removing Cloze ordinals.
 */
export function isSafeComposedFieldEdit(_originalText: string, editedText: string): boolean {
  if (editedText.length > 100_000) return false;
  if (DANGEROUS_HTML_RE.test(editedText)) return false;
  if (BLOB_SRC_RE.test(editedText)) return false;

  // Reject any inline event handler attribute (e.g. onclick=, onmouseover=) inside HTML tags.
  HTML_TAG_RE.lastIndex = 0;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = HTML_TAG_RE.exec(editedText)) !== null) {
    const tag = tagMatch[0];
    if (!tag.startsWith('</') && ANY_EVENT_ATTR_RE.test(tag)) return false;
    if (/\bvbscript:/i.test(tag)) return false;
  }

  // Reject invalid c0 Cloze syntax or clearly unclosed {{cN:: directives.
  if (/\{\{c0+::/i.test(editedText)) return false;
  const withoutValidCloze = editedText.replace(CLOZE_TOKEN_RE, '');
  if (/\{\{c\d+::/i.test(withoutValidCloze)) return false;

  return true;
}

/**
 * Returns true if a field should be considered empty for primary vs collapsible grouping.
 */
export function isFieldVisuallyEmpty(raw: string, pendingAttachmentCount = 0): boolean {
  if (pendingAttachmentCount > 0) return false;
  const parts = splitFieldHtml(raw);
  return !parts.hasNonImageContent && parts.images.length === 0;
}
