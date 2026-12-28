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
export const BLOB_SRC_RE = /\bsrc\s*=\s*(?:"\s*blob:|'\s*blob:|blob:)/i;
const TRAILING_BR_RE = /(?:<br\s*\/?>\s*)$/i;
const LEADING_BR_RE = /^(?:\s*<br\s*\/?>)+/i;
const HTML_TAG_RE = /<[^>]+>/g;
const MAYBE_HTML_RE = /<[a-zA-Z/!?]/;
const HAS_HTML_TAG_RE = /<[a-z!/][^>]*>/i;
const CLOZE_TOKEN_RE = /\{\{c([1-9]\d{0,3})::([^{}]*)\}\}/gi;
const IO_DIRECTIVE_RE = /\{\{(?:c\d+::)?(?:image-occlusion|occlusion):/i;

const ALLOWED_HTML_TAGS = new Set([
  'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup',
  'span', 'font', 'div', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote',
  'pre', 'code', 'kbd', 'mark', 'small', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'a', 'img', 'audio', 'source', 'ruby', 'rt', 'rp', 'center',
]);

const VOID_HTML_TAGS = new Set(['br', 'hr', 'img', 'source']);

const DROP_SUBTREE_TAGS = new Set([
  'script', 'style', 'svg', 'math', 'iframe', 'frame', 'frameset',
  'object', 'embed', 'applet', 'template', 'noscript',
  'form', 'input', 'button', 'textarea', 'select',
  'meta', 'link', 'base', 'canvas',
]);

const DROP_RAWTEXT_TAGS = new Set(['script', 'style', 'textarea']);

const DROP_VOID_TAGS = new Set(['embed', 'frame', 'input', 'meta', 'link', 'base']);

const GLOBAL_ALLOWED_ATTRS = new Set(['class', 'dir', 'lang', 'title', 'style']);

const TAG_ALLOWED_ATTRS: Record<string, ReadonlySet<string>> = {
  a: new Set(['href', 'target', 'rel']),
  img: new Set(['src', 'alt', 'width', 'height', 'loading', 'decoding']),
  audio: new Set(['src', 'controls', 'preload']),
  source: new Set(['src', 'type']),
  font: new Set(['color', 'face', 'size']),
  div: new Set(['align', 'data-ht-amboss-saved']),
  p: new Set(['align']),
  h1: new Set(['align']),
  h2: new Set(['align']),
  h3: new Set(['align']),
  h4: new Set(['align']),
  h5: new Set(['align']),
  h6: new Set(['align']),
  ol: new Set(['start', 'type', 'reversed']),
  table: new Set(['border', 'cellpadding', 'cellspacing', 'width', 'align']),
  thead: new Set(['align', 'valign']),
  tbody: new Set(['align', 'valign']),
  tfoot: new Set(['align', 'valign']),
  tr: new Set(['align', 'valign']),
  th: new Set(['colspan', 'rowspan', 'align', 'valign', 'width']),
  td: new Set(['colspan', 'rowspan', 'align', 'valign', 'width']),
};

const ALLOWED_STYLE_PROPS = new Set([
  'color',
  'background-color',
  'background',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-align',
  'font-size',
  'direction',
]);

const UNSAFE_STYLE_VALUE_RE = /(?:url\s*\(|expression\s*\(|behavior\s*:|@import|javascript:|vbscript:|data:|[<>"'\\]|\/\*|\*\/)/i;
const RASTER_DATA_URI_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]*$/i;
const URL_SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
const SAFE_ATTR_DATA_RE = /^[^\u0000-\u001f\u007f<>]*$/;

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  colon: ':',
  tab: '\t',
  newline: '\n',
  semi: ';',
  sol: '/',
  lpar: '(',
  rpar: ')',
  equals: '=',
  num: '#',
  lbrace: '{',
  rbrace: '}',
  lcub: '{',
  rcub: '}',
};

function decodeHtmlEntitiesOnce(input: string): string {
  return input.replace(
    /&#[xX]([0-9a-fA-F]+);?|&#([0-9]+);?|&([a-zA-Z]+);/g,
    (full, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
      if (name === undefined) {
        const cp = hex === undefined ? Number.parseInt(dec ?? '', 10) : Number.parseInt(hex, 16);
        if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '';
        return String.fromCodePoint(cp);
      }
      const key = name.toLowerCase();
      return Object.hasOwn(NAMED_HTML_ENTITIES, key) ? NAMED_HTML_ENTITIES[key] : full;
    },
  );
}

function decodeHtmlEntities(input: string): string {
  let out = input;
  for (let pass = 0; pass < 3; pass++) {
    if (!out.includes('&')) break;
    const next = decodeHtmlEntitiesOnce(out);
    if (next === out) break;
    out = next;
  }
  return out;
}

function stripAsciiControlsAndWhitespace(value: string): string {
  return value.replace(/[\u0000-\u0020\u007f]+/g, '');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isAllowedAttrForTag(tagName: string, attrName: string): boolean {
  if (attrName.startsWith('on')) return false;
  if (GLOBAL_ALLOWED_ATTRS.has(attrName)) return true;
  const tagSet = TAG_ALLOWED_ATTRS[tagName];
  return Boolean(tagSet && tagSet.has(attrName));
}

function isSafeLinkHref(rawValue: string): boolean {
  const decoded = decodeHtmlEntities(rawValue).trim();
  const compact = stripAsciiControlsAndWhitespace(decoded);
  if (!compact) return false;
  if (compact.startsWith('#')) return !compact.includes(':');
  if (compact.startsWith('//') || compact.startsWith('\\\\')) return false;
  const schemeMatch = URL_SCHEME_RE.exec(compact);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'https' && scheme !== 'http' && scheme !== 'mailto') return false;
    try {
      const parsed = new URL(decoded);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
    } catch {
      return false;
    }
  }
  // Safe relative path without scheme separator before /, ?, #
  const beforeQuery = compact.split(/[/?#]/, 1)[0];
  return !beforeQuery.includes(':');
}

function isSafeMediaSrc(rawValue: string, allowRasterDataUri: boolean): boolean {
  const decoded = decodeHtmlEntities(rawValue).trim();
  const compact = stripAsciiControlsAndWhitespace(decoded);
  if (!compact) return false;
  if (compact.startsWith('//') || compact.startsWith('\\\\')) return false;
  if (allowRasterDataUri && RASTER_DATA_URI_RE.test(compact)) {
    return true;
  }
  const schemeMatch = URL_SCHEME_RE.exec(compact);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'https' && scheme !== 'http') return false;
    try {
      const parsed = new URL(decoded);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }
  return !compact.includes('\\') && !compact.includes(':');
}

function sanitizeStyleValue(rawStyle: string): { value: string; valid: boolean } {
  const decoded = decodeHtmlEntities(rawStyle).trim();
  if (!decoded) return { value: '', valid: true };
  if (UNSAFE_STYLE_VALUE_RE.test(decoded)) {
    // Attempt partial keep only for declarations that are individually safe
    const parts = decoded.split(';');
    const kept: string[] = [];
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx <= 0) continue;
      const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const val = trimmed.slice(colonIdx + 1).trim();
      if (!ALLOWED_STYLE_PROPS.has(prop) || !val || UNSAFE_STYLE_VALUE_RE.test(val)) continue;
      kept.push(`${prop}: ${val}`);
    }
    return { value: kept.join('; '), valid: false };
  }

  const parts = decoded.split(';');
  const kept: string[] = [];
  let valid = true;
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) {
      valid = false;
      continue;
    }
    const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (!ALLOWED_STYLE_PROPS.has(prop) || !val || UNSAFE_STYLE_VALUE_RE.test(val)) {
      valid = false;
      continue;
    }
    kept.push(`${prop}: ${val}`);
  }
  return { value: kept.join('; '), valid };
}

interface ParsedAttr {
  name: string;
  value: string;
}

function sanitizeAttributesForTag(
  tagName: string,
  attrs: readonly ParsedAttr[],
): { sanitized: ParsedAttr[]; allValid: boolean } {
  const out: ParsedAttr[] = [];
  let allValid = true;
  let hasTargetBlank = false;
  let relIndex = -1;

  for (const attr of attrs) {
    const name = attr.name.toLowerCase();
    const rawVal = attr.value;
    if (!isAllowedAttrForTag(tagName, name)) {
      allValid = false;
      continue;
    }

    if (name === 'style') {
      const styleRes = sanitizeStyleValue(rawVal);
      if (!styleRes.valid) allValid = false;
      if (styleRes.value) out.push({ name: 'style', value: styleRes.value });
      continue;
    }

    if (tagName === 'a' && name === 'href') {
      const decoded = decodeHtmlEntities(rawVal).trim();
      if (!isSafeLinkHref(decoded)) {
        allValid = false;
        continue;
      }
      out.push({ name: 'href', value: decoded });
      continue;
    }

    if (tagName === 'a' && name === 'target') {
      const targetVal = rawVal.trim().toLowerCase();
      if (targetVal === '_blank') {
        hasTargetBlank = true;
        out.push({ name: 'target', value: '_blank' });
      } else if (targetVal === '_self') {
        out.push({ name: 'target', value: '_self' });
      } else {
        allValid = false;
      }
      continue;
    }

    if (tagName === 'a' && name === 'rel') {
      relIndex = out.length;
      out.push({ name: 'rel', value: 'noopener noreferrer' });
      continue;
    }

    if (name === 'src' && (tagName === 'img' || tagName === 'audio' || tagName === 'source')) {
      const decoded = decodeHtmlEntities(rawVal).trim();
      if (!isSafeMediaSrc(decoded, tagName === 'img')) {
        allValid = false;
        continue;
      }
      out.push({ name: 'src', value: decoded });
      continue;
    }

    if (tagName === 'source' && name === 'type') {
      const typeVal = rawVal.trim().toLowerCase();
      if (!/^audio\/[a-z0-9.+-]+(?:;\s*codecs=[a-z0-9.,\s-]+)?$/i.test(typeVal)) {
        allValid = false;
        continue;
      }
      out.push({ name: 'type', value: typeVal });
      continue;
    }

    if (tagName === 'div' && name === 'data-ht-amboss-saved') {
      const val = rawVal.trim();
      if (!val || val.length > 200 || !SAFE_ATTR_DATA_RE.test(val)) {
        allValid = false;
        continue;
      }
      out.push({ name: 'data-ht-amboss-saved', value: val });
      continue;
    }

    if (tagName === 'font' && name === 'color') {
      const val = decodeHtmlEntities(rawVal).trim();
      if (!val || UNSAFE_STYLE_VALUE_RE.test(val)) {
        allValid = false;
        continue;
      }
      out.push({ name: 'color', value: val });
      continue;
    }

    out.push({ name, value: rawVal });
  }

  if (tagName === 'a' && hasTargetBlank) {
    if (relIndex >= 0) {
      out[relIndex] = { name: 'rel', value: 'noopener noreferrer' };
    } else {
      out.push({ name: 'rel', value: 'noopener noreferrer' });
    }
  }

  return { sanitized: out, allValid };
}

function formatOpenTag(tagName: string, attrs: readonly ParsedAttr[]): string {
  if (attrs.length === 0) return `<${tagName}>`;
  const rendered = attrs.map(attr => `${attr.name}="${escapeHtmlAttr(attr.value)}"`).join(' ');
  return `<${tagName} ${rendered}>`;
}

function isAsciiAlpha(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiAlnumOrDash(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    ch === '-' ||
    ch === ':' ||
    ch === '_'
  );
}

function isHtmlWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

interface TokenScanResult {
  html: string;
  safe: boolean;
}

/**
 * Fail-closed HTML5-style character tokenizer/parser used in Node/SSR environments
 * where DOMParser is unavailable. Handles quoted attributes containing `>`,
 * slash-separated attributes (`<img/onerror=...>`), nested dropped containers
 * (`<svg>`, `<math>`, `<script>`, `<style>`, etc.), rawtext tags, comments,
 * and malformed/unclosed tags.
 */
function runTokenizerPass(source: string): TokenScanResult {
  const len = source.length;
  let i = 0;
  let out = '';
  let safe = true;
  const openAllowedStack: string[] = [];
  const dropStack: string[] = [];

  const emitText = (chunk: string) => {
    if (dropStack.length === 0) {
      out += escapeHtmlText(decodeHtmlEntitiesOnce(chunk));
    }
  };

  while (i < len) {
    const lt = source.indexOf('<', i);
    if (lt === -1) {
      emitText(source.slice(i));
      break;
    }

    if (lt > i) {
      emitText(source.slice(i, lt));
    }

    // If inside rawtext dropped element (<script>, <style>, <textarea>), scan until matching closing tag.
    if (dropStack.length > 0 && DROP_RAWTEXT_TAGS.has(dropStack[dropStack.length - 1])) {
      const target = dropStack[dropStack.length - 1];
      if (source[lt + 1] === '/') {
        let j = lt + 2;
        while (j < len && isAsciiAlnumOrDash(source[j])) j++;
        const closeName = source.slice(lt + 2, j).toLowerCase();
        if (closeName === target) {
          while (j < len && source[j] !== '>') j++;
          dropStack.pop();
          i = j < len ? j + 1 : len;
          continue;
        }
      }
      i = lt + 1;
      continue;
    }

    // Standalone '<' at EOF or followed by non-tag character (e.g. "K+ < 3.5") is plain text.
    const next = source[lt + 1];
    if (!next || (!isAsciiAlpha(next) && next !== '/' && next !== '!' && next !== '?')) {
      emitText('<');
      i = lt + 1;
      continue;
    }

    // Comments: <!-- ... -->
    if (source.startsWith('<!--', lt)) {
      safe = false;
      const endComment = source.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Bogus comments / declarations: <!...> or <?...>
    if (next === '!' || next === '?') {
      safe = false;
      const gt = source.indexOf('>', lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    // Closing tag: </name ...>
    if (next === '/') {
      let j = lt + 2;
      while (j < len && isHtmlWhitespace(source[j])) j++;
      const nameStart = j;
      while (j < len && isAsciiAlnumOrDash(source[j])) j++;
      const closeName = source.slice(nameStart, j).toLowerCase();
      const gt = source.indexOf('>', j);
      if (!closeName || gt === -1) {
        safe = false;
        i = gt === -1 ? len : gt + 1;
        continue;
      }
      i = gt + 1;

      if (dropStack.length > 0) {
        if (dropStack[dropStack.length - 1] === closeName) {
          dropStack.pop();
        }
        continue;
      }

      if (DROP_SUBTREE_TAGS.has(closeName)) {
        safe = false;
        continue;
      }

      if (!ALLOWED_HTML_TAGS.has(closeName) || VOID_HTML_TAGS.has(closeName)) {
        safe = false;
        continue;
      }

      const matchIdx = openAllowedStack.lastIndexOf(closeName);
      if (matchIdx !== -1) {
        while (openAllowedStack.length > matchIdx) {
          const popped = openAllowedStack.pop()!;
          out += `</${popped}>`;
        }
      }
      continue;
    }

    // Opening or self-closing tag: <tagName attrs...>
    let j = lt + 1;
    const nameStart = j;
    while (j < len && isAsciiAlnumOrDash(source[j])) j++;
    const tagName = source.slice(nameStart, j).toLowerCase();
    if (!tagName) {
      safe = false;
      i = lt + 1;
      continue;
    }

    // Parse attributes accurately: handle quotes containing '>', slash-separated attrs, unquoted attrs.
    const attrs: ParsedAttr[] = [];
    let closed = false;
    let selfClosing = false;

    while (j < len) {
      while (j < len && (isHtmlWhitespace(source[j]) || source[j] === '/')) {
        if (source[j] === '/' && source[j + 1] === '>') {
          selfClosing = true;
          j += 2;
          closed = true;
          break;
        }
        j++;
      }
      if (closed) break;
      if (j >= len) break;
      if (source[j] === '>') {
        j++;
        closed = true;
        break;
      }

      const attrNameStart = j;
      while (j < len && !isHtmlWhitespace(source[j]) && source[j] !== '=' && source[j] !== '>' && source[j] !== '/') {
        j++;
      }
      const attrName = source.slice(attrNameStart, j).toLowerCase();
      if (!attrName) {
        j++;
        continue;
      }

      while (j < len && isHtmlWhitespace(source[j])) j++;

      let attrValue = '';
      if (j < len && source[j] === '=') {
        j++;
        while (j < len && isHtmlWhitespace(source[j])) j++;
        if (j < len && (source[j] === '"' || source[j] === "'")) {
          const quote = source[j++];
          const valStart = j;
          const endQuote = source.indexOf(quote, j);
          if (endQuote === -1) {
            attrValue = source.slice(valStart);
            j = len;
          } else {
            attrValue = source.slice(valStart, endQuote);
            j = endQuote + 1;
          }
        } else {
          const valStart = j;
          while (j < len && !isHtmlWhitespace(source[j]) && source[j] !== '>') {
            if (source[j] === '/' && source[j + 1] === '>') break;
            j++;
          }
          attrValue = source.slice(valStart, j);
        }
      }

      attrs.push({ name: attrName, value: decodeHtmlEntities(attrValue) });
    }

    if (!closed) {
      safe = false;
      i = len;
      continue;
    }

    i = j;

    if (dropStack.length > 0) {
      if (DROP_SUBTREE_TAGS.has(tagName) && !DROP_VOID_TAGS.has(tagName) && !selfClosing) {
        dropStack.push(tagName);
      }
      continue;
    }

    if (DROP_SUBTREE_TAGS.has(tagName)) {
      safe = false;
      if (!DROP_VOID_TAGS.has(tagName) && !selfClosing) {
        dropStack.push(tagName);
      }
      continue;
    }

    if (!ALLOWED_HTML_TAGS.has(tagName)) {
      safe = false;
      // Unknown non-dangerous wrapper tag: unwrap (drop the tag, keep safe children).
      continue;
    }

    const { sanitized, allValid } = sanitizeAttributesForTag(tagName, attrs);
    if (!allValid) safe = false;

    out += formatOpenTag(tagName, sanitized);
    if (!VOID_HTML_TAGS.has(tagName) && !selfClosing) {
      openAllowedStack.push(tagName);
    }
  }

  while (openAllowedStack.length > 0) {
    out += `</${openAllowedStack.pop()!}>`;
  }

  return { html: out, safe };
}

function walkDomNodes(
  nodes: ArrayLike<Node>,
  out: { html: string; safe: boolean },
): void {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.nodeType === 3) {
      // Text node
      out.html += escapeHtmlText(node.nodeValue ?? '');
      continue;
    }
    if (node.nodeType === 8) {
      // Comment node
      out.safe = false;
      continue;
    }
    if (node.nodeType !== 1) {
      continue;
    }
    const el = node as Element;
    const tagName = el.tagName.toLowerCase();
    const ns = el.namespaceURI;
    if (ns && ns !== 'http://www.w3.org/1999/xhtml') {
      out.safe = false;
      continue;
    }
    if (DROP_SUBTREE_TAGS.has(tagName)) {
      out.safe = false;
      continue;
    }
    if (!ALLOWED_HTML_TAGS.has(tagName)) {
      out.safe = false;
      // Unwrap unknown non-dangerous wrapper tags (e.g. <details>, <summary>) keeping safe child nodes.
      walkDomNodes(el.childNodes, out);
      continue;
    }

    const rawAttrs: ParsedAttr[] = [];
    for (let a = 0; a < el.attributes.length; a++) {
      const attr = el.attributes[a];
      rawAttrs.push({ name: attr.name, value: attr.value });
    }
    const { sanitized, allValid } = sanitizeAttributesForTag(tagName, rawAttrs);
    if (!allValid) out.safe = false;

    out.html += formatOpenTag(tagName, sanitized);
    if (!VOID_HTML_TAGS.has(tagName)) {
      walkDomNodes(el.childNodes, out);
      out.html += `</${tagName}>`;
    }
  }
}

function parseAndSanitizeHtml(source: string): TokenScanResult {
  if (!source || !MAYBE_HTML_RE.test(source)) {
    return { html: source, safe: true };
  }

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const out = { html: '', safe: true };
    if (doc.head && doc.head.childNodes.length > 0) {
      // Head-hoisted tags (<meta>, <link>, <base>, <script>, <style>) are forbidden in field edits.
      out.safe = false;
    }
    walkDomNodes(doc.body.childNodes, out);
    return out;
  }

  return runTokenizerPass(source);
}

export function isSafeUrlForAnkiLink(rawUrl: string): boolean {
  const decoded = decodeHtmlEntities(rawUrl ?? '').trim();
  const compact = stripAsciiControlsAndWhitespace(decoded);
  if (!compact) return false;
  if (compact.startsWith('#')) return !compact.includes(':');
  try {
    const parsed = new URL(decoded);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Sanitizes Anki field HTML using a strict allowlist DOMParser tree walk in browsers
 * and a matching fail-closed character tokenizer in Node/SSR environments.
 * Preserves safe Anki formatting tags, MathJax, Cloze (`{{cN::...}}`), and `[sound:...]`.
 */
export function sanitizeAnkiFieldHtml(raw: string): string {
  const source = raw ?? '';
  if (!source || !MAYBE_HTML_RE.test(source)) return source;
  return parseAndSanitizeHtml(source).html;
}

/**
 * Formats an edited cloze text fragment for local preview while preserving safe inline HTML
 * (`<b>`, `<i>`, `<u>`, `<br>`, lists, colors) and sanitizing unsafe tags/attributes/URLs.
 */
export function formatEditedClozeFragment(value: string): string {
  const raw = value ?? '';
  if (!MAYBE_HTML_RE.test(raw)) {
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
  if (IO_DIRECTIVE_RE.test(editedText)) return false;
  if (BLOB_SRC_RE.test(editedText)) return false;

  // Validate against the exact same allowlist parser and decoded-attribute checks as sanitizeAnkiFieldHtml.
  if (MAYBE_HTML_RE.test(editedText)) {
    if (!parseAndSanitizeHtml(editedText).safe) return false;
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
