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

const IMG_TAG_RE = /<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
const SRC_ATTR_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const STAGED_MEDIA_SRC_RE = /^ht_[0-9a-f]{64}\.(?:png|jpg|webp|gif)$/i;
const IMAGE_FIELD_NAME_RE = /^(?:picture|image|photo|diagram|illustration|img)$/i;
const DANGEROUS_HTML_RE = /<(?:script|iframe|object|embed|template|noscript)\b|\bon(?:error|load|click|mouse\w+|focus|blur|key\w+)\s*=|javascript:|\b(?:href|src|xlink:href|action|formaction|poster|data|background|srcset)\s*=\s*(?:"\s*data\s*:\s*(?!image\/)|'\s*data\s*:\s*(?!image\/)|data\s*:\s*(?!image\/))|url\s*\(\s*(?:"\s*data\s*:\s*(?!image\/)|'\s*data\s*:\s*(?!image\/)|data\s*:\s*(?!image\/))|\{\{(?:c\d+::)?(?:image-occlusion|occlusion):/i;
export const BLOB_SRC_RE = /\bsrc\s*=\s*(?:"\s*blob:|'\s*blob:|blob:)/i;
const TRAILING_BR_RE = /(?:<br\s*\/?>\s*)$/i;
const LEADING_BR_RE = /^(?:\s*<br\s*\/?>)+/i;
const HTML_TAG_RE = /<[^>]+>/g;
const DROP_SUBTREE_RE = /<(script|style|template|noscript|iframe|object|embed|form|textarea|select|button)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const DROP_VOID_TAG_RE = /<(?:script|style|template|noscript|iframe|object|embed|canvas|form|input|select|textarea|button|link|meta|base)\b[^>]*\/?>/gi;
const EVENT_ATTR_RE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const UNSAFE_URL_ATTR_RE = /\s+(?:href|src|xlink:href|action|formaction)\s*=\s*(?:"\s*(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/))[^"]*"|'\s*(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/))[^']*'|(?:\s*(?:javascript:|vbscript:|blob:|data\s*:\s*(?!image\/))[^\s>]*))/gi;
const HAS_HTML_TAG_RE = /<[a-z!/][^>]*>/i;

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
  const sanitized = raw
    .replace(DROP_SUBTREE_RE, '')
    .replace(DROP_VOID_TAG_RE, '')
    .replace(/<[^>]+>/g, tag => {
      if (tag.startsWith('</')) return tag;
      return tag
        .replace(EVENT_ATTR_RE, '')
        .replace(UNSAFE_URL_ATTR_RE, '');
    });
  return sanitized.replace(/\r\n?|\n/g, '<br>');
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

export function stagedImgTag(name: string): string {
  return `<img src="${name}">`;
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
  if (parts.hasRichHtml) return value;
  return value.replace(/\r\n?/g, '\n').replace(/\n/g, '<br>');
}

/**
 * Reassembles saved field HTML from the edited text, retained original <img> tags,
 * and newly attached staged filenames. Never emits ephemeral blob: URLs.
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
      const needsBreak = body.trim().length > 0 && !TRAILING_BR_RE.test(body);
      const sep = needsBreak ? (img.leadingBreak || '<br>') : '';
      body += sep + img.rawTag;
    }
  }

  for (const name of safeAdded) {
    const needsBreak = body.trim().length > 0 && !TRAILING_BR_RE.test(body);
    body += (needsBreak ? '<br>' : '') + stagedImgTag(name);
  }

  return body;
}

/**
 * Validates edited non-image text for safe saving while preserving legitimate
 * Anki formatting tags, [sound:...], and cloze deletions.
 */
export function isSafeComposedFieldEdit(originalText: string, editedText: string): boolean {
  if (editedText.length > 100_000) return false;
  if (DANGEROUS_HTML_RE.test(editedText)) return false;
  if (BLOB_SRC_RE.test(editedText)) return false;

  const originalClozeOrdinals = [...originalText.matchAll(/\{\{c(\d+)::([^{}]+)\}\}/gi)]
    .map(match => match[1])
    .sort()
    .join(',');
  if (originalClozeOrdinals) {
    const editedClozeOrdinals = [...editedText.matchAll(/\{\{c(\d+)::([^{}]+)\}\}/gi)]
      .map(match => match[1])
      .sort()
      .join(',');
    if (originalClozeOrdinals !== editedClozeOrdinals) return false;
    if (/[{}]{2}/.test(editedText.replace(/\{\{c\d+::[^{}]+\}\}/gi, ''))) return false;
  }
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
