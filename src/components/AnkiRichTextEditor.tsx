import { useCallback, useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Bold,
  Code2,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Palette,
  RemoveFormatting,
  Strikethrough,
  Subscript,
  Superscript,
  Underline,
  Volume2,
} from 'lucide-react';
import type { LocalMedia } from '../types/anki';
import {
  getMaxClozeOrdinal,
  getNextClozeOrdinal,
  isSafeUrlForAnkiLink,
  sanitizeAnkiFieldHtml,
  stagedImgTag,
  stagedSoundTag,
  wrapSelectionInCloze,
} from '../lib/ankiFieldHtml';
import { prepareAnyMediaAttachment, prepareAudioAttachment } from '../lib/ankiMedia';

export const TEXT_COLOR_SWATCHES = [
  { label: 'أسود', color: '#1A1917' },
  { label: 'أحمر', color: '#C62828' },
  { label: 'برتقالي', color: '#D47A14' },
  { label: 'أخضر', color: '#128554' },
  { label: 'أزرق', color: '#2557D6' },
  { label: 'بنفسجي', color: '#7B1FA2' },
  { label: 'فيروزي', color: '#0E7B7A' },
] as const;

export const HIGHLIGHT_COLOR_SWATCHES = [
  { label: 'أصفر دافئ', color: '#FFF3B0' },
  { label: 'أخضر نعناعي', color: '#D4F5E3' },
  { label: 'أزرق فاتح', color: '#DCEBFF' },
  { label: 'خوخي', color: '#FFE4CC' },
  { label: 'وردي فاتح', color: '#FDE2EC' },
  { label: 'خزامي', color: '#ECE3FF' },
] as const;

const IMG_DISPLAY_RE = /<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
const SOUND_DISPLAY_RE = /\[sound:([^\]\r\n]+)\]/gi;
const SOUND_CHIP_RE = /<span\b[^>]*\bdata-anki-sound\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>[\s\S]*?<\/span>/gi;
const SRC_ATTR_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const DATA_ANKI_SRC_RE = /\bdata-anki-src\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function unescapeAttr(val: string): string {
  return val
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

/**
 * Pure helper: converts canonical Anki field HTML into safe WYSIWYG display HTML.
 * Replaces local media names with blob URLs while keeping canonical names in `data-anki-src`
 * and turns `[sound:filename]` into non-editable playable chips with `data-anki-sound`.
 */
export function htmlToWysiwygDisplay(
  rawHtml: string,
  mediaUrlMap: ReadonlyMap<string, string> = new Map(),
): string {
  const safe = sanitizeAnkiFieldHtml(rawHtml ?? '');
  const withImages = safe.replace(IMG_DISPLAY_RE, tag => {
    const srcMatch = SRC_ATTR_RE.exec(tag);
    const origSrc = unescapeAttr((srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim());
    if (!origSrc) return '';
    const blobUrl = mediaUrlMap.get(origSrc);
    const safeSrc = blobUrl ?? origSrc;
    const withoutSrc = tag.replace(/\s+\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/i, '');
    return withoutSrc.replace(/^<img\b/i, `<img src="${escapeAttr(safeSrc)}" data-anki-src="${escapeAttr(origSrc)}"`);
  });
  return withImages.replace(SOUND_DISPLAY_RE, (_full, rawName: string) => {
    const name = rawName.trim();
    const safeName = escapeAttr(name);
    return `<span contenteditable="false" data-anki-sound="${safeName}" role="button" tabindex="0" title="تشغيل الصوت ${safeName}" style="display:inline-flex;align-items:center;gap:4px;padding:1px 8px;margin:0 2px;border-radius:999px;border:1px solid var(--anki-border);background:var(--anki-surface-inset);font-size:12px;cursor:pointer;vertical-align:middle;">🔊 ${safeName}</span>`;
  });
}

/**
 * Pure helper: converts WYSIWYG innerHTML back to canonical Anki field HTML.
 * Restores `<img src="filename">` (never leaks `blob:` URLs or `data-anki-src`),
 * restores `[sound:filename]`, and runs fail-safe HTML sanitization.
 */
export function wysiwygToCanonicalHtml(displayHtml: string): string {
  let canonical = (displayHtml ?? '')
    .replace(SOUND_CHIP_RE, (_m, dq: string | undefined, sq: string | undefined) => {
      const name = unescapeAttr(dq ?? sq ?? '').trim();
      return name ? stagedSoundTag(name) : '';
    })
    .replace(IMG_DISPLAY_RE, tag => {
      const dataMatch = DATA_ANKI_SRC_RE.exec(tag);
      if (dataMatch) {
        const origName = unescapeAttr((dataMatch[1] ?? dataMatch[2] ?? '').trim());
        if (!origName || /^blob:/i.test(origName)) return '';
        const cleaned = tag
          .replace(/\s+\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/i, '')
          .replace(/\s+\bdata-anki-src\s*=\s*(?:"[^"]*"|'[^']*')/i, '');
        return cleaned.replace(/^<img\b/i, `<img src="${escapeAttr(origName)}"`);
      }
      const srcMatch = SRC_ATTR_RE.exec(tag);
      const srcVal = unescapeAttr((srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim());
      if (/^blob:/i.test(srcVal)) return '';
      return tag;
    });

  canonical = sanitizeAnkiFieldHtml(canonical);
  return canonical;
}

export function applyClozeWrapAction(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  mode: 'new' | 'same',
  hint?: string,
): { text: string; caretStart: number; caretEnd: number; ordinal: number } {
  const ordinal = mode === 'new' ? getNextClozeOrdinal(value) : getMaxClozeOrdinal(value);
  const res = wrapSelectionInCloze(value, selectionStart, selectionEnd, ordinal, hint);
  return { ...res, ordinal };
}

function collectMediaNamesInHtml(rawHtml: string): string[] {
  const names = new Set<string>();
  IMG_DISPLAY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IMG_DISPLAY_RE.exec(rawHtml)) !== null) {
    const srcMatch = SRC_ATTR_RE.exec(m[0]);
    const src = unescapeAttr((srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim());
    if (src && !/^data:/i.test(src) && !/^blob:/i.test(src) && !/^https?:/i.test(src)) {
      names.add(src);
    }
  }
  SOUND_DISPLAY_RE.lastIndex = 0;
  while ((m = SOUND_DISPLAY_RE.exec(rawHtml)) !== null) {
    const name = m[1].trim();
    if (name) names.add(name);
  }
  return [...names];
}

export interface AnkiRichTextEditorProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (nextHtml: string) => void;
  readCardMedia?: (name: string) => Promise<Blob | undefined>;
  onAddMedia?: (media: LocalMedia, meta?: { width?: number; height?: number; originalName?: string }) => void;
  onError?: (message: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  showClozeTools?: boolean;
  showMediaTools?: boolean;
  testId?: string;
  minHeight?: number;
  rows?: number;
}

const tbBtn =
  'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-transparent px-1.5 text-xs font-semibold text-[var(--anki-text)] hover:border-[var(--anki-border)] hover:bg-[var(--anki-surface-inset)] active:scale-[0.97] cursor-pointer disabled:opacity-40 disabled:cursor-default whitespace-nowrap transition-colors';
const tbBtnActive =
  'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-[var(--anki-amber)] bg-[var(--anki-amber-bg)] px-1.5 text-xs font-bold text-[var(--anki-amber)] shadow-[inset_0_0_0_1px_var(--anki-amber-border)] cursor-pointer disabled:opacity-40 whitespace-nowrap transition-colors';

interface ActiveFormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeThrough: boolean;
  subscript: boolean;
  superscript: boolean;
  insertUnorderedList: boolean;
  insertOrderedList: boolean;
  foreColor: string | null;
  hiliteColor: string | null;
}

const EMPTY_ACTIVE_FORMATS: ActiveFormatState = {
  bold: false,
  italic: false,
  underline: false,
  strikeThrough: false,
  subscript: false,
  superscript: false,
  insertUnorderedList: false,
  insertOrderedList: false,
  foreColor: null,
  hiliteColor: null,
};

function isRangeInsideEditor(el: HTMLElement | null, range: Range | null): range is Range {
  if (!el || !range) return false;
  const { startContainer, endContainer, commonAncestorContainer } = range;
  if (!startContainer.isConnected || !endContainer.isConnected) return false;
  return el.contains(commonAncestorContainer);
}

function queryCmdStateSafe(cmd: string): boolean {
  try {
    return typeof document !== 'undefined' && typeof document.queryCommandState === 'function'
      ? Boolean(document.queryCommandState(cmd))
      : false;
  } catch {
    return false;
  }
}

function queryCmdValueSafe(cmd: string): string {
  try {
    return typeof document !== 'undefined' && typeof document.queryCommandValue === 'function'
      ? String(document.queryCommandValue(cmd) ?? '').trim()
      : '';
  } catch {
    return '';
  }
}

function normalizeActiveColor(raw: string | null | undefined, kind: 'fg' | 'bg'): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'transparent' || trimmed === 'inherit' || trimmed === 'initial' || trimmed === 'none') {
    return null;
  }
  if (kind === 'bg' && (trimmed === 'rgba(0, 0, 0, 0)' || trimmed === 'rgb(255, 255, 255)' || trimmed === '#ffffff')) {
    return null;
  }
  if (kind === 'fg' && (trimmed === 'rgb(0, 0, 0)' || trimmed === 'rgb(26, 25, 23)' || trimmed === 'rgb(28, 25, 23)' || trimmed === 'rgb(244, 242, 235)')) {
    return null;
  }
  return raw.trim();
}

type InlineFormat = 'bold' | 'italic' | 'underline';
type InlineFormats = Pick<ActiveFormatState, InlineFormat>;

function caretInsertionNode(range: Range): Node {
  let node = range.startContainer;
  const atEnd = range.startOffset === node.childNodes.length;
  if (node.nodeType === 1 && node.childNodes.length) {
    node = node.childNodes[atEnd ? range.startOffset - 1 : range.startOffset];
    while (node.childNodes.length) {
      node = node.childNodes[atEnd ? node.childNodes.length - 1 : 0];
    }
  }
  return node;
}

function readInlineFormats(el: HTMLElement, node: Node): InlineFormats {
  let bold: boolean | undefined;
  let italic: boolean | undefined;
  let underline = false;
  for (let current: Node | null = node; current && current !== el; current = current.parentNode) {
    if (current.nodeType !== 1) continue;
    const element = current as HTMLElement;
    const tag = element.tagName.toUpperCase();
    const style = element.style;
    const computed = el.ownerDocument.defaultView?.getComputedStyle(element);
    const weight = style?.fontWeight;
    const slant = style?.fontStyle;
    if (bold === undefined) {
      if (weight === 'normal' || /^\d+$/.test(weight ?? '')) bold = Number(weight) >= 600;
      else if (tag === 'B' || tag === 'STRONG' || weight === 'bold' || weight === 'bolder'
        || computed?.fontWeight === 'bold' || Number(computed?.fontWeight) >= 600) bold = true;
    }
    if (italic === undefined) {
      if (slant === 'normal') italic = false;
      else if (tag === 'I' || tag === 'EM' || /^(?:italic|oblique)\b/.test(slant || computed?.fontStyle || '')) italic = true;
    }
    underline ||= tag === 'U' || /\bunderline\b/.test(style?.textDecoration || computed?.textDecorationLine || '');
    if (bold !== undefined && italic !== undefined && underline) break;
  }
  return { bold: bold ?? false, italic: italic ?? false, underline };
}

function readRangeInlineFormats(el: HTMLElement, range: Range | null): InlineFormats {
  if (range?.collapsed) return readInlineFormats(el, caretInsertionNode(range));
  let formats: InlineFormats | undefined;
  if (range) {
    const walker = el.ownerDocument.createTreeWalker(range.commonAncestorContainer, 4 /* SHOW_TEXT */);
    // TreeWalker skips its root, which can itself be the selected text node.
    let node = walker.root.nodeType === 3 ? walker.root : walker.nextNode();
    for (; node; node = walker.nextNode()) {
      if (!range.intersectsNode(node)) continue;
      const text = (node as Text).data;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : text.length;
      if (!text.slice(start, end).trim()) continue;
      const next = readInlineFormats(el, node);
      formats = formats ? {
        bold: formats.bold && next.bold,
        italic: formats.italic && next.italic,
        underline: formats.underline && next.underline,
      } : next;
      if (!formats.bold && !formats.italic && !formats.underline) break;
    }
  }
  return formats ?? { bold: queryCmdStateSafe('bold'), italic: queryCmdStateSafe('italic'), underline: queryCmdStateSafe('underline') };
}

export function readActiveFormats(el: HTMLElement | null, range: Range | null): ActiveFormatState {
  if (!el) return EMPTY_ACTIVE_FORMATS;
  const editorRange = isRangeInsideEditor(el, range) ? range : null;
  const state: ActiveFormatState = {
    ...readRangeInlineFormats(el, editorRange),
    strikeThrough: queryCmdStateSafe('strikeThrough'),
    subscript: queryCmdStateSafe('subscript'),
    superscript: queryCmdStateSafe('superscript'),
    insertUnorderedList: queryCmdStateSafe('insertUnorderedList'),
    insertOrderedList: queryCmdStateSafe('insertOrderedList'),
    foreColor: normalizeActiveColor(queryCmdValueSafe('foreColor'), 'fg'),
    hiliteColor: normalizeActiveColor(queryCmdValueSafe('hiliteColor') || queryCmdValueSafe('backColor'), 'bg'),
  };

  // Preserve insertion-point behavior for the other toolbar controls.
  const activeNode = editorRange?.startContainer ?? el.ownerDocument.getSelection?.()?.anchorNode ?? null;
  let cur: Node | null = activeNode && el.contains(activeNode) ? activeNode : null;
  const win = el.ownerDocument.defaultView;
  while (cur && cur !== el) {
    if (cur.nodeType === 1) {
      const elem = cur as HTMLElement;
      const tag = elem.tagName.toUpperCase();
      if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') state.strikeThrough = true;
      else if (tag === 'SUB') state.subscript = true;
      else if (tag === 'SUP') state.superscript = true;
      else if (tag === 'UL') state.insertUnorderedList = true;
      else if (tag === 'OL') state.insertOrderedList = true;

      if (tag === 'FONT' && !state.foreColor) {
        state.foreColor = normalizeActiveColor(elem.getAttribute('color'), 'fg');
      }
      if (elem.style.color && !state.foreColor) {
        state.foreColor = normalizeActiveColor(elem.style.color, 'fg');
      }
      if ((elem.style.backgroundColor || elem.style.background) && !state.hiliteColor) {
        state.hiliteColor = normalizeActiveColor(elem.style.backgroundColor || elem.style.background, 'bg');
      }
      if (win && typeof win.getComputedStyle === 'function') {
        const cs = win.getComputedStyle(elem);
        if (cs.textDecorationLine.includes('line-through')) state.strikeThrough = true;
      }
    }
    cur = cur.parentNode;
  }
  return state;
}

function areActiveFormatsEqual(a: ActiveFormatState, b: ActiveFormatState): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strikeThrough === b.strikeThrough &&
    a.subscript === b.subscript &&
    a.superscript === b.superscript &&
    a.insertUnorderedList === b.insertUnorderedList &&
    a.insertOrderedList === b.insertOrderedList &&
    a.foreColor === b.foreColor &&
    a.hiliteColor === b.hiliteColor
  );
}

export function AnkiRichTextEditor({
  id,
  name,
  value,
  onChange,
  readCardMedia,
  onAddMedia,
  onError,
  placeholder,
  disabled = false,
  required = false,
  showClozeTools = true,
  showMediaTools = true,
  testId,
  minHeight = 96,
  rows = 4,
}: AnkiRichTextEditorProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const [sourceMode, setSourceMode] = useState(false);
  const [activePopover, setActivePopover] = useState<'none' | 'fg' | 'bg' | 'link' | 'hint'>('none');
  const [linkUrl, setLinkUrl] = useState('https://');
  const [linkText, setLinkText] = useState('');
  const [clozeHint, setClozeHint] = useState('');
  const [localError, setLocalError] = useState('');
  const [busyMedia, setBusyMedia] = useState(false);
  const [mediaUrlVersion, setMediaUrlVersion] = useState(0);
  const [activeFormats, setActiveFormats] = useState<ActiveFormatState>(EMPTY_ACTIVE_FORMATS);

  const editorRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const pendingTypingRef = useRef<{ node: Node; offset: number; formats: Partial<InlineFormats> } | null>(null);
  const toolbarPointerDownRef = useRef(false);
  const lastBlurAtRef = useRef<number>(0);
  const mediaUrlsRef = useRef<Map<string, string>>(new Map());
  const localMediaBlobsRef = useRef<Map<string, Blob>>(new Map());
  const lastSyncedValueRef = useRef<string>(value);
  const activeAudioRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  const readMediaRef = useRef(readCardMedia);
  readMediaRef.current = readCardMedia;

  const reportError = useCallback((msg: string) => {
    setLocalError(msg);
    onError?.(msg);
  }, [onError]);

  const stopAudio = useCallback(() => {
    const active = activeAudioRef.current;
    if (!active) return;
    activeAudioRef.current = null;
    try { active.audio.pause(); } catch { /* ignore */ }
    URL.revokeObjectURL(active.url);
  }, []);

  useEffect(() => {
    const urls = mediaUrlsRef.current;
    return () => {
      stopAudio();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [stopAudio]);

  // Resolve inline image/audio preview URLs for WYSIWYG display.
  useEffect(() => {
    if (typeof window === 'undefined' || !value) return;
    const names = collectMediaNamesInHtml(value);
    let canceled = false;

    for (const mediaName of names) {
      if (mediaUrlsRef.current.has(mediaName)) continue;
      const localBlob = localMediaBlobsRef.current.get(mediaName);
      if (localBlob) {
        const url = URL.createObjectURL(localBlob);
        mediaUrlsRef.current.set(mediaName, url);
        setMediaUrlVersion(v => v + 1);
        continue;
      }
      if (!readMediaRef.current) continue;
      void readMediaRef.current(mediaName).then(blob => {
        if (canceled || !blob || mediaUrlsRef.current.has(mediaName)) return;
        const url = URL.createObjectURL(blob);
        mediaUrlsRef.current.set(mediaName, url);
        setMediaUrlVersion(v => v + 1);
      }).catch(() => { /* leave placeholder */ });
    }

    return () => {
      canceled = true;
    };
  }, [value]);

  // Keep contentEditable innerHTML synced when value changes externally or media URLs finish loading.
  // Never rewrite innerHTML when value already matches lastSyncedValueRef (e.g. during a brief blur
  // on toolbar button tap), because replacing innerHTML detaches savedRangeRef DOM nodes.
  useEffect(() => {
    if (sourceMode) return;
    const el = editorRef.current;
    if (!el) return;
    if (value !== lastSyncedValueRef.current || !el.hasChildNodes() && value) {
      el.innerHTML = htmlToWysiwygDisplay(value, mediaUrlsRef.current);
      lastSyncedValueRef.current = value;
      savedRangeRef.current = null;
      pendingTypingRef.current = null;
    } else if (mediaUrlsRef.current.size > 0) {
      // Hydrate preview src on inline <img> elements without disturbing caret or saved selection.
      for (const img of Array.from(el.querySelectorAll('img[data-anki-src]'))) {
        const origName = img.getAttribute('data-anki-src') ?? '';
        const preview = mediaUrlsRef.current.get(origName);
        if (preview && img.getAttribute('src') !== preview) {
          img.setAttribute('src', preview);
        }
      }
    }
  }, [value, sourceMode, mediaUrlVersion]);

  const refreshActiveFormats = useCallback((rangeOverride?: Range | null) => {
    if (sourceMode) {
      setActiveFormats(prev => (areActiveFormatsEqual(prev, EMPTY_ACTIVE_FORMATS) ? prev : EMPTY_ACTIVE_FORMATS));
      return;
    }
    const el = editorRef.current;
    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    const liveRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    const effectiveRange = rangeOverride !== undefined
      ? rangeOverride
      : (isRangeInsideEditor(el, liveRange) ? liveRange : (isRangeInsideEditor(el, savedRangeRef.current) ? savedRangeRef.current : null));
    const pending = pendingTypingRef.current;
    if (pending && (!effectiveRange?.collapsed || effectiveRange.startContainer !== pending.node || effectiveRange.startOffset !== pending.offset)) {
      pendingTypingRef.current = null;
    }
    const next = { ...readActiveFormats(el, effectiveRange), ...pendingTypingRef.current?.formats };
    setActiveFormats(prev => (areActiveFormatsEqual(prev, next) ? prev : next));
  }, [sourceMode]);

  const saveSelection = useCallback((allowOverwriteWithCollapsed = true) => {
    const el = editorRef.current;
    if (!el || typeof window === 'undefined') return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!isRangeInsideEditor(el, range)) return;
    const hadNonCollapsed = isRangeInsideEditor(el, savedRangeRef.current) && !savedRangeRef.current.collapsed;
    // On iPadOS, tapping a toolbar button can collapse selection or trigger blur (and WebKit/Chromium
    // may briefly re-focus on synthetic addRange) before click fires. Never clobber a valid
    // non-collapsed saved selection with a collapsed caret during blur, toolbar tap, or the
    // immediate post-blur window without an explicit interaction inside the editor.
    const withinPostBlurGrace = lastBlurAtRef.current > 0 && performance.now() - lastBlurAtRef.current < 500;
    if (
      range.collapsed &&
      hadNonCollapsed &&
      (!allowOverwriteWithCollapsed || toolbarPointerDownRef.current || document.activeElement !== el || withinPostBlurGrace)
    ) {
      return;
    }
    savedRangeRef.current = range.cloneRange();
    refreshActiveFormats(range);
  }, [refreshActiveFormats]);

  useEffect(() => {
    if (sourceMode || disabled || typeof document === 'undefined') return;
    const onSelectionChange = () => {
      const el = editorRef.current;
      if (!el) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!isRangeInsideEditor(el, range)) return;
      saveSelection(document.activeElement === el && !toolbarPointerDownRef.current);
    };
    const clearToolbarPointerFlag = () => {
      if (toolbarPointerDownRef.current) {
        window.setTimeout(() => { toolbarPointerDownRef.current = false; }, 0);
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('pointerup', clearToolbarPointerFlag, true);
    document.addEventListener('pointercancel', clearToolbarPointerFlag, true);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('pointerup', clearToolbarPointerFlag, true);
      document.removeEventListener('pointercancel', clearToolbarPointerFlag, true);
    };
  }, [sourceMode, disabled, saveSelection]);

  const restoreSelection = useCallback((): Range | null => {
    const el = editorRef.current;
    if (!el || typeof window === 'undefined') return null;
    const saved = isRangeInsideEditor(el, savedRangeRef.current) ? savedRangeRef.current : null;
    el.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (!sel) return null;
    const live = sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    const liveInside = isRangeInsideEditor(el, live);
    if (saved && (!liveInside || (live.collapsed && !saved.collapsed))) {
      const restored = saved.cloneRange();
      sel.removeAllRanges();
      sel.addRange(restored);
      return restored;
    }
    if (liveInside) return live;
    if (saved) {
      const restored = saved.cloneRange();
      sel.removeAllRanges();
      sel.addRange(restored);
      return restored;
    }
    return null;
  }, []);

  const emitFromWysiwyg = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const canonical = wysiwygToCanonicalHtml(el.innerHTML);
    lastSyncedValueRef.current = canonical;
    onChange(canonical);
  }, [onChange]);

  const execCommand = (command: string, val?: string) => {
    if (disabled || sourceMode) return;
    const range = restoreSelection();
    const isInlineToggle = command === 'bold' || command === 'italic' || command === 'underline';
    const pendingFormats = pendingTypingRef.current?.formats;
    const typingFormat = range?.collapsed && isInlineToggle
      ? !(pendingFormats?.[command] ?? readActiveFormats(editorRef.current, range)[command])
      : undefined;
    try {
      if (document.execCommand(command, false, val)) {
        const sel = window.getSelection();
        const caret = sel?.rangeCount ? sel.getRangeAt(0) : null;
        if (typingFormat !== undefined && isInlineToggle && caret?.collapsed && isRangeInsideEditor(editorRef.current, caret)) {
          // A collapsed formatting command sets the style of future input without changing the DOM.
          pendingTypingRef.current = {
            node: caret.startContainer,
            offset: caret.startOffset,
            formats: { ...pendingFormats, [command]: typingFormat },
          };
        } else if (command === 'removeFormat') {
          pendingTypingRef.current = null;
        }
      }
    } catch {
      // ignore unsupported command
    }
    saveSelection(true);
    emitFromWysiwyg();
    refreshActiveFormats();
  };

  const insertHtmlAtCursor = (canonicalSnippet: string) => {
    if (disabled) return;
    const sanitizedSnippet = sanitizeAnkiFieldHtml(canonicalSnippet);
    if (sourceMode) {
      const ta = textareaRef.current;
      const start = ta?.selectionStart ?? value.length;
      const end = ta?.selectionEnd ?? value.length;
      const next = value.slice(0, start) + sanitizedSnippet + value.slice(end);
      lastSyncedValueRef.current = next;
      onChange(next);
      requestAnimationFrame(() => {
        if (ta) {
          ta.focus();
          ta.setSelectionRange(start + sanitizedSnippet.length, start + sanitizedSnippet.length);
        }
      });
      return;
    }
    restoreSelection();
    const displaySnippet = htmlToWysiwygDisplay(sanitizedSnippet, mediaUrlsRef.current);
    try {
      document.execCommand('insertHTML', false, displaySnippet);
    } catch {
      if (editorRef.current) editorRef.current.innerHTML += displaySnippet;
    }
    saveSelection();
    emitFromWysiwyg();
  };

  const replaceRangeWithToken = (range: Range | null, token: string, emptyCaretOffset?: number) => {
    const el = editorRef.current;
    if (!el) return false;
    if (!isRangeInsideEditor(el, range)) {
      // Safe fallback: append at end of editor (never jump to start of line 1/2!)
      const endRange = el.ownerDocument.createRange();
      endRange.selectNodeContents(el);
      endRange.collapse(false);
      range = endRange;
    }
    range.deleteContents();
    const textNode = el.ownerDocument.createTextNode(token);
    range.insertNode(textNode);
    const nextRange = el.ownerDocument.createRange();
    if (emptyCaretOffset !== undefined) {
      nextRange.setStart(textNode, Math.min(emptyCaretOffset, token.length));
      nextRange.collapse(true);
    } else {
      nextRange.setStartAfter(textNode);
      nextRange.collapse(true);
    }
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(nextRange);
    savedRangeRef.current = nextRange.cloneRange();
    refreshActiveFormats(nextRange);
    return true;
  };

  const handleCloze = (mode: 'new' | 'same', hint?: string) => {
    if (disabled) return;
    setLocalError('');
    if (sourceMode) {
      const ta = textareaRef.current;
      const start = ta?.selectionStart ?? value.length;
      const end = ta?.selectionEnd ?? value.length;
      const wrapped = applyClozeWrapAction(value, start, end, mode, hint);
      lastSyncedValueRef.current = wrapped.text;
      onChange(wrapped.text);
      requestAnimationFrame(() => {
        if (ta) {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(wrapped.caretStart, wrapped.caretEnd);
        }
      });
      return;
    }
    const range = restoreSelection();
    const selectedText = range && !range.collapsed ? range.toString() : '';
    const ord = mode === 'new' ? getNextClozeOrdinal(value) : getMaxClozeOrdinal(value);
    const cleanHint = hint?.replace(/[{}]/g, '').trim();
    const hintSuffix = cleanHint ? `::${cleanHint}` : '';
    const token = `{{c${ord}::${selectedText}${hintSuffix}}}`;
    const emptyCaretOffset = selectedText ? undefined : `{{c${ord}::`.length;
    replaceRangeWithToken(range, token, emptyCaretOffset);
    emitFromWysiwyg();
  };

  const applyHintToCloze = () => {
    const cleanHint = clozeHint.replace(/[{}]/g, '').trim();
    setActivePopover('none');
    setClozeHint('');
    if (!cleanHint) return;
    if (sourceMode) {
      const ta = textareaRef.current;
      const start = ta?.selectionStart ?? value.length;
      const end = ta?.selectionEnd ?? value.length;
      const selected = value.slice(start, end);
      const clozeMatch = /^\{\{c([1-9]\d{0,3})::([^{}:]+)(?:::([^{}]*))?\}\}$/.exec(selected);
      if (clozeMatch) {
        const updated = `{{c${clozeMatch[1]}::${clozeMatch[2]}::${cleanHint}}}`;
        const next = value.slice(0, start) + updated + value.slice(end);
        lastSyncedValueRef.current = next;
        onChange(next);
        return;
      }
      handleCloze('same', cleanHint);
      return;
    }
    const range = restoreSelection();
    const selected = range && !range.collapsed ? range.toString() : '';
    const clozeMatch = /^\{\{c([1-9]\d{0,3})::([^{}:]+)(?:::([^{}]*))?\}\}$/.exec(selected.trim());
    if (clozeMatch) {
      const updated = `{{c${clozeMatch[1]}::${clozeMatch[2]}::${cleanHint}}}`;
      replaceRangeWithToken(range, updated);
      emitFromWysiwyg();
    } else {
      handleCloze('same', cleanHint);
    }
  };

  const applyLink = () => {
    const url = linkUrl.trim();
    if (!isSafeUrlForAnkiLink(url)) {
      reportError('الرابط غير صالح (يُسمح بـ https:// أو http:// أو mailto: فقط).');
      return;
    }
    setLocalError('');
    setActivePopover('none');
    const safeHref = escapeAttr(url);
    const displayText = linkText.trim() || url;
    const html = `<a href="${safeHref}">${escapeAttr(displayText)}</a>`;
    setLinkUrl('https://');
    setLinkText('');
    insertHtmlAtCursor(html);
  };

  const attachMediaFile = useCallback(async (file: File, kind: 'image' | 'audio') => {
    if (disabled) return;
    setBusyMedia(true);
    setLocalError('');
    try {
      const prepared = kind === 'audio'
        ? { media: await prepareAudioAttachment(file), originalName: file.name || undefined }
        : await prepareAnyMediaAttachment(file);
      const { media } = prepared;
      localMediaBlobsRef.current.set(media.name, media.blob);
      if (!mediaUrlsRef.current.has(media.name) && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const preview = URL.createObjectURL(media.blob);
        mediaUrlsRef.current.set(media.name, preview);
      }
      onAddMedia?.(media, { width: prepared.width, height: prepared.height, originalName: prepared.originalName });
      const tag = media.mime.startsWith('audio/') ? stagedSoundTag(media.name) : stagedImgTag(media.name);
      insertHtmlAtCursor(tag);
      setMediaUrlVersion(v => v + 1);
    } catch (failure) {
      reportError(failure instanceof Error ? failure.message : 'تعذّر إرفاق الملف.');
    } finally {
      setBusyMedia(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, onAddMedia, reportError, sourceMode, value]);

  const playSoundChip = async (soundName: string) => {
    stopAudio();
    const blob = localMediaBlobsRef.current.get(soundName) ?? await readMediaRef.current?.(soundName);
    if (!blob) {
      reportError(`الملف الصوتي غير محفوظ محلياً: ${soundName}`);
      return;
    }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeAudioRef.current = { audio, url };
    audio.onended = stopAudio;
    audio.onerror = () => {
      stopAudio();
      reportError('تعذّر تشغيل الملف الصوتي.');
    };
    try {
      await audio.play();
    } catch {
      stopAudio();
      reportError('تعذّر تشغيل الملف الصوتي.');
    }
  };

  const handleEditorClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const chip = target?.closest?.('[data-anki-sound]');
    if (!chip) return;
    const soundName = chip.getAttribute('data-anki-sound');
    if (soundName) {
      event.preventDefault();
      void playSoundChip(soundName);
    }
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLDivElement | HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'x') {
      event.preventDefault();
      toggleSourceMode();
    }
  };

  const handleWysiwygPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const items = event.clipboardData?.items;
    if (items) {
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void attachMediaFile(file, 'image');
            return;
          }
        } else if (item.type.startsWith('audio/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void attachMediaFile(file, 'audio');
            return;
          }
        }
      }
    }
    const html = event.clipboardData?.getData('text/html');
    if (html) {
      event.preventDefault();
      const safe = sanitizeAnkiFieldHtml(html);
      insertHtmlAtCursor(safe);
    }
  };

  const toggleSourceMode = () => {
    setActivePopover('none');
    if (!sourceMode) {
      if (editorRef.current) {
        const canonical = wysiwygToCanonicalHtml(editorRef.current.innerHTML);
        if (canonical !== value) {
          lastSyncedValueRef.current = canonical;
          onChange(canonical);
        }
      }
      setSourceMode(true);
    } else {
      const cleaned = sanitizeAnkiFieldHtml(value);
      lastSyncedValueRef.current = cleaned;
      if (cleaned !== value) onChange(cleaned);
      setSourceMode(false);
    }
  };

  const preventBlur = (e: MouseEvent<HTMLButtonElement>) => {
    saveSelection(false);
    e.preventDefault();
  };

  const handleToolbarPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    saveSelection(false);
    toolbarPointerDownRef.current = true;
    // Prevent stealing focus on mouse without breaking horizontal touch scroll inside toolbar.
    if (e.pointerType === 'mouse') {
      e.preventDefault();
    }
  };

  return (
    <div
      className="rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface)] overflow-hidden focus-within:border-[var(--anki-amber)]"
      data-testid={testId ? `${testId}-rich-wrapper` : undefined}
    >
      {/* Hidden file inputs (sr-only & aria-hidden for accessibility & tests) */}
      {showMediaTools && (
        <>
          <input
            ref={imgInputRef}
            type="file"
            accept="image/*"
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
            data-testid={testId ? `${testId}-img-input` : undefined}
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void attachMediaFile(file, 'image');
            }}
          />
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.mp3,.m4a,.ogg,.opus,.wav"
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
            data-testid={testId ? `${testId}-audio-input` : undefined}
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void attachMediaFile(file, 'audio');
            }}
          />
        </>
      )}

      {/* Compact horizontally scrollable toolbar (iPad touch-friendly) */}
      <div
        role="toolbar"
        aria-label="أدوات تنسيق النص"
        dir="ltr"
        className="flex items-center gap-0.5 overflow-x-auto border-b border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-1.5 py-1 scrollbar-thin"
      >
        <button type="button" className={activeFormats.bold ? tbBtnActive : tbBtn} aria-pressed={activeFormats.bold} disabled={disabled || sourceMode} title="عريض (Bold)" aria-label="عريض" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('bold')}>
          <Bold className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={activeFormats.italic ? tbBtnActive : tbBtn} aria-pressed={activeFormats.italic} disabled={disabled || sourceMode} title="مائل (Italic)" aria-label="مائل" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('italic')}>
          <Italic className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={activeFormats.underline ? tbBtnActive : tbBtn} aria-pressed={activeFormats.underline} disabled={disabled || sourceMode} title="تسطير (Underline)" aria-label="تسطير" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('underline')}>
          <Underline className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={activeFormats.strikeThrough ? tbBtnActive : tbBtn} aria-pressed={activeFormats.strikeThrough} disabled={disabled || sourceMode} title="يتوسطه خط" aria-label="يتوسطه خط" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('strikeThrough')}>
          <Strikethrough className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={activeFormats.subscript ? tbBtnActive : tbBtn} aria-pressed={activeFormats.subscript} disabled={disabled || sourceMode} title="منخفض (x₂)" aria-label="منخفض" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('subscript')}>
          <Subscript className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={activeFormats.superscript ? tbBtnActive : tbBtn} aria-pressed={activeFormats.superscript} disabled={disabled || sourceMode} title="مرتفع (x²)" aria-label="مرتفع" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('superscript')}>
          <Superscript className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--anki-border)]" aria-hidden="true" />

        <button
          type="button"
          className={activePopover === 'fg' || Boolean(activeFormats.foreColor) ? tbBtnActive : tbBtn}
          aria-pressed={activePopover === 'fg' || Boolean(activeFormats.foreColor)}
          disabled={disabled || sourceMode}
          title="لون النص"
          aria-label="لون النص"
          onPointerDown={handleToolbarPointerDown}
          onMouseDown={preventBlur}
          onClick={() => { saveSelection(false); setActivePopover(p => (p === 'fg' ? 'none' : 'fg')); }}
        >
          <span className="relative inline-flex flex-col items-center leading-none">
            <Palette className="h-3.5 w-3.5" aria-hidden="true" />
            {activeFormats.foreColor && (
              <span
                aria-hidden="true"
                className="mt-0.5 h-0.5 w-3.5 rounded-full"
                style={{ backgroundColor: activeFormats.foreColor }}
              />
            )}
          </span>
        </button>
        <button
          type="button"
          className={activePopover === 'bg' || Boolean(activeFormats.hiliteColor) ? tbBtnActive : tbBtn}
          aria-pressed={activePopover === 'bg' || Boolean(activeFormats.hiliteColor)}
          disabled={disabled || sourceMode}
          title="تظليل الخلفية"
          aria-label="تظليل الخلفية"
          onPointerDown={handleToolbarPointerDown}
          onMouseDown={preventBlur}
          onClick={() => { saveSelection(false); setActivePopover(p => (p === 'bg' ? 'none' : 'bg')); }}
        >
          <span className="relative inline-flex flex-col items-center leading-none">
            <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
            {activeFormats.hiliteColor && (
              <span
                aria-hidden="true"
                className="mt-0.5 h-0.5 w-3.5 rounded-full border border-black/15"
                style={{ backgroundColor: activeFormats.hiliteColor }}
              />
            )}
          </span>
        </button>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--anki-border)]" aria-hidden="true" />

        <button type="button" className={activeFormats.insertUnorderedList ? tbBtnActive : tbBtn} aria-pressed={activeFormats.insertUnorderedList} disabled={disabled || sourceMode} title="قائمة نقطية" aria-label="قائمة نقطية" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('insertUnorderedList')}>
          <List className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={activeFormats.insertOrderedList ? tbBtnActive : tbBtn} aria-pressed={activeFormats.insertOrderedList} disabled={disabled || sourceMode} title="قائمة مرقمة" aria-label="قائمة مرقمة" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('insertOrderedList')}>
          <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={activePopover === 'link' ? tbBtnActive : tbBtn}
          aria-pressed={activePopover === 'link'}
          disabled={disabled}
          title="إدراج رابط"
          aria-label="إدراج رابط"
          onPointerDown={handleToolbarPointerDown}
          onMouseDown={preventBlur}
          onClick={() => {
            saveSelection(false);
            const range = isRangeInsideEditor(editorRef.current, savedRangeRef.current) ? savedRangeRef.current : null;
            const selText = range && !range.collapsed ? range.toString() : (typeof window !== 'undefined' ? (window.getSelection()?.toString() ?? '') : '');
            setLinkText(selText);
            setActivePopover(p => (p === 'link' ? 'none' : 'link'));
          }}
        >
          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="إزالة التنسيق" aria-label="إزالة التنسيق" onPointerDown={handleToolbarPointerDown} onMouseDown={preventBlur} onClick={() => execCommand('removeFormat')}>
          <RemoveFormatting className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        {showClozeTools && (
          <>
            <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--anki-border)]" aria-hidden="true" />
            <button
              type="button"
              className={tbBtn}
              disabled={disabled}
              title="Cloze جديد (رقم تالٍ)"
              aria-label="Cloze جديد"
              data-testid={testId ? `${testId}-cloze-new` : undefined}
              onPointerDown={handleToolbarPointerDown}
              onMouseDown={preventBlur}
              onClick={() => handleCloze('new')}
            >
              <span className="font-mono text-[11px] font-bold">[...]</span>
            </button>
            <button
              type="button"
              className={tbBtn}
              disabled={disabled}
              title="Cloze بنفس الرقم"
              aria-label="Cloze بنفس الرقم"
              data-testid={testId ? `${testId}-cloze-same` : undefined}
              onPointerDown={handleToolbarPointerDown}
              onMouseDown={preventBlur}
              onClick={() => handleCloze('same')}
            >
              <span className="font-mono text-[11px] font-bold">[c=]</span>
            </button>
            <button
              type="button"
              className={activePopover === 'hint' ? tbBtnActive : tbBtn}
              aria-pressed={activePopover === 'hint'}
              disabled={disabled}
              title="إضافة تلميح Cloze"
              aria-label="تلميح Cloze"
              data-testid={testId ? `${testId}-cloze-hint` : undefined}
              onPointerDown={handleToolbarPointerDown}
              onMouseDown={preventBlur}
              onClick={() => { saveSelection(false); setActivePopover(p => (p === 'hint' ? 'none' : 'hint')); }}
            >
              <span className="font-mono text-[10px] font-bold">::hint</span>
            </button>
          </>
        )}

        {showMediaTools && (
          <>
            <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--anki-border)]" aria-hidden="true" />
            <button
              type="button"
              className={tbBtn}
              disabled={disabled || busyMedia}
              title="إدراج صورة داخل النص"
              aria-label="إدراج صورة"
              data-testid={testId ? `${testId}-insert-img` : undefined}
              onPointerDown={handleToolbarPointerDown}
              onMouseDown={preventBlur}
              onClick={() => { saveSelection(false); imgInputRef.current?.click(); }}
            >
              <ImagePlus className="h-3.5 w-3.5 text-[var(--anki-amber)]" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={tbBtn}
              disabled={disabled || busyMedia}
              title="إدراج ملف صوتي (.mp3/.m4a/.ogg/.wav)"
              aria-label="إدراج صوت"
              data-testid={testId ? `${testId}-insert-audio` : undefined}
              onPointerDown={handleToolbarPointerDown}
              onMouseDown={preventBlur}
              onClick={() => { saveSelection(false); audioInputRef.current?.click(); }}
            >
              <Volume2 className="h-3.5 w-3.5 text-[var(--anki-amber)]" aria-hidden="true" />
            </button>
          </>
        )}

        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--anki-border)]" aria-hidden="true" />

        <button
          type="button"
          className={sourceMode ? tbBtnActive : tbBtn}
          disabled={disabled}
          aria-pressed={sourceMode}
          title="تبديل وضع مصدر HTML (Ctrl+Shift+X)"
          aria-label="مصدر HTML"
          data-testid={testId ? `${testId}-source-toggle` : undefined}
          onMouseDown={preventBlur}
          onClick={toggleSourceMode}
        >
          <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-mono text-[10px]">&lt;&gt;</span>
        </button>
      </div>

      {/* Inline contextual sub-bars (color / highlight / link / cloze hint) */}
      {activePopover === 'fg' && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-[var(--anki-text-muted)]">لون النص:</span>
          {TEXT_COLOR_SWATCHES.map(swatch => (
            <button
              key={swatch.color}
              type="button"
              title={swatch.label}
              aria-label={`لون النص ${swatch.label}`}
              onMouseDown={preventBlur}
              onClick={() => { execCommand('foreColor', swatch.color); setActivePopover('none'); }}
              className="h-6 w-6 rounded-full border border-black/20 cursor-pointer"
              style={{ backgroundColor: swatch.color }}
            />
          ))}
          <button
            type="button"
            className="rounded-md border border-[var(--anki-border)] px-2 py-0.5 text-[11px] cursor-pointer"
            onMouseDown={preventBlur}
            onClick={() => { execCommand('removeFormat'); setActivePopover('none'); }}
          >
            مسح
          </button>
        </div>
      )}

      {activePopover === 'bg' && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-[var(--anki-text-muted)]">التظليل:</span>
          {HIGHLIGHT_COLOR_SWATCHES.map(swatch => (
            <button
              key={swatch.color}
              type="button"
              title={swatch.label}
              aria-label={`تظليل ${swatch.label}`}
              onMouseDown={preventBlur}
              onClick={() => { execCommand('hiliteColor', swatch.color); setActivePopover('none'); }}
              className="h-6 w-6 rounded-md border border-black/20 cursor-pointer"
              style={{ backgroundColor: swatch.color }}
            />
          ))}
          <button
            type="button"
            className="rounded-md border border-[var(--anki-border)] px-2 py-0.5 text-[11px] cursor-pointer"
            onMouseDown={preventBlur}
            onClick={() => { execCommand('hiliteColor', 'transparent'); setActivePopover('none'); }}
          >
            مسح
          </button>
        </div>
      )}

      {activePopover === 'link' && (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-2.5 py-2">
          <input
            type="url"
            dir="ltr"
            value={linkUrl}
            onChange={e => setLinkUrl(e.target.value)}
            placeholder="https://example.com"
            className="min-w-[160px] flex-1 rounded-lg border border-[var(--anki-border)] bg-[var(--anki-surface)] px-2 py-1 text-xs"
          />
          <input
            type="text"
            dir="auto"
            value={linkText}
            onChange={e => setLinkText(e.target.value)}
            placeholder="نص الرابط (اختياري)"
            className="min-w-[120px] flex-1 rounded-lg border border-[var(--anki-border)] bg-[var(--anki-surface)] px-2 py-1 text-xs"
          />
          <button type="button" onClick={applyLink} className="rounded-lg bg-[var(--anki-primary)] px-2.5 py-1 text-xs font-semibold text-[var(--anki-primary-text)] cursor-pointer">
            إدراج
          </button>
          <button type="button" onClick={() => setActivePopover('none')} className="rounded-lg border border-[var(--anki-border)] px-2 py-1 text-xs cursor-pointer">
            إلغاء
          </button>
        </div>
      )}

      {activePopover === 'hint' && (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-2.5 py-2">
          <input
            type="text"
            dir="auto"
            value={clozeHint}
            onChange={e => setClozeHint(e.target.value)}
            placeholder="أدخل تلميح الحذف (مثل: medication class)"
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyHintToCloze();
              }
            }}
            className="min-w-[160px] flex-1 rounded-lg border border-[var(--anki-border)] bg-[var(--anki-surface)] px-2 py-1 text-xs"
          />
          <button type="button" onClick={applyHintToCloze} className="rounded-lg bg-[var(--anki-primary)] px-2.5 py-1 text-xs font-semibold text-[var(--anki-primary-text)] cursor-pointer">
            تطبيق التلميح
          </button>
          <button type="button" onClick={() => setActivePopover('none')} className="rounded-lg border border-[var(--anki-border)] px-2 py-1 text-xs cursor-pointer">
            إلغاء
          </button>
        </div>
      )}

      {localError && (
        <p role="alert" className="border-b border-[var(--anki-again-border)] bg-[var(--anki-again-bg)] px-3 py-1.5 text-[11px] text-[var(--anki-again)]">
          {localError}
        </p>
      )}

      {/* Rich WYSIWYG surface */}
      {!sourceMode && (
        <div
          ref={editorRef}
          contentEditable={!disabled}
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-disabled={disabled}
          dir="auto"
          data-placeholder={placeholder}
          data-testid={testId ? `${testId}-wysiwyg` : undefined}
          onInput={() => { lastBlurAtRef.current = 0; pendingTypingRef.current = null; emitFromWysiwyg(); saveSelection(true); }}
          onFocus={() => refreshActiveFormats()}
          onBlur={() => { lastBlurAtRef.current = performance.now(); saveSelection(false); }}
          onPointerDown={() => { lastBlurAtRef.current = 0; }}
          onTouchStart={() => { lastBlurAtRef.current = 0; }}
          onMouseDown={() => { lastBlurAtRef.current = 0; }}
          onMouseUp={() => saveSelection(true)}
          onTouchEnd={() => saveSelection(true)}
          onPointerUp={() => saveSelection(true)}
          onKeyUp={() => saveSelection(true)}
          onClick={handleEditorClick}
          onKeyDown={e => { lastBlurAtRef.current = 0; handleEditorKeyDown(e); }}
          onPaste={handleWysiwygPaste}
          style={{ minHeight }}
          className="w-full px-3 py-2.5 text-sm font-normal leading-relaxed text-[var(--anki-text)] outline-none break-words [&_img]:max-h-48 [&_img]:max-w-full [&_img]:rounded-lg [&_ul]:list-disc [&_ul]:ps-5 [&_ol]:list-decimal [&_ol]:ps-5 [&_a]:underline [&_a]:text-[var(--anki-easy)] empty:before:content-[attr(data-placeholder)] empty:before:text-[var(--anki-text-muted)]"
        />
      )}

      {/* Synchronized raw HTML source textarea (visible in HTML source mode; sr-only backing in WYSIWYG for FormData & SSR) */}
      <textarea
        ref={textareaRef}
        id={fieldId}
        name={name}
        data-testid={testId}
        dir={sourceMode ? 'ltr' : 'auto'}
        rows={rows}
        required={required}
        disabled={disabled}
        readOnly={!sourceMode}
        tabIndex={sourceMode ? 0 : -1}
        aria-hidden={!sourceMode}
        value={value}
        placeholder={placeholder}
        onKeyDown={handleEditorKeyDown}
        onChange={e => {
          lastSyncedValueRef.current = e.target.value;
          onChange(e.target.value);
        }}
        style={sourceMode ? { minHeight } : undefined}
        className={
          sourceMode
            ? 'block w-full resize-y bg-[var(--anki-surface)] px-3 py-2.5 font-mono text-xs sm:text-sm leading-relaxed text-[var(--anki-text)] outline-none'
            : 'sr-only pointer-events-none'
        }
      />
    </div>
  );
}
