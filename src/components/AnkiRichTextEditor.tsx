import { useCallback, useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from 'react';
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
  'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-transparent px-1.5 text-xs font-semibold text-[var(--anki-text)] hover:border-[var(--anki-border)] hover:bg-[var(--anki-surface-inset)] active:scale-[0.97] cursor-pointer disabled:opacity-40 disabled:cursor-default whitespace-nowrap';
const tbBtnActive =
  'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)] px-1.5 text-xs font-bold text-[var(--anki-amber)] cursor-pointer disabled:opacity-40 whitespace-nowrap';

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

  const editorRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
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
  useEffect(() => {
    if (sourceMode) return;
    const el = editorRef.current;
    if (!el) return;
    const isFocused = document.activeElement === el;
    const nextDisplay = htmlToWysiwygDisplay(value, mediaUrlsRef.current);
    if (value !== lastSyncedValueRef.current || (!isFocused && el.innerHTML !== nextDisplay) || mediaUrlVersion >= 0) {
      if (!isFocused || value !== lastSyncedValueRef.current) {
        el.innerHTML = nextDisplay;
        lastSyncedValueRef.current = value;
      } else if (mediaUrlsRef.current.size > 0) {
        // Hydrate preview src on inline <img> elements without disturbing caret!
        for (const img of Array.from(el.querySelectorAll('img[data-anki-src]'))) {
          const origName = img.getAttribute('data-anki-src') ?? '';
          const preview = mediaUrlsRef.current.get(origName);
          if (preview && img.getAttribute('src') !== preview) {
            img.setAttribute('src', preview);
          }
        }
      }
    }
  }, [value, sourceMode, mediaUrlVersion]);

  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  };

  const restoreSelection = () => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (sel && savedRangeRef.current && el.contains(savedRangeRef.current.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
  };

  const emitFromWysiwyg = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const canonical = wysiwygToCanonicalHtml(el.innerHTML);
    lastSyncedValueRef.current = canonical;
    onChange(canonical);
  }, [onChange]);

  const execCommand = (command: string, val?: string) => {
    if (disabled || sourceMode) return;
    restoreSelection();
    try {
      document.execCommand(command, false, val);
    } catch {
      // ignore unsupported command
    }
    saveSelection();
    emitFromWysiwyg();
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
          ta.focus();
          ta.setSelectionRange(wrapped.caretStart, wrapped.caretEnd);
        }
      });
      return;
    }
    restoreSelection();
    const sel = window.getSelection();
    const selectedText = sel && !sel.isCollapsed ? sel.toString() : '';
    const ord = mode === 'new' ? getNextClozeOrdinal(value) : getMaxClozeOrdinal(value);
    const cleanHint = hint?.replace(/[{}]/g, '').trim();
    const hintSuffix = cleanHint ? `::${cleanHint}` : '';
    const token = `{{c${ord}::${selectedText}${hintSuffix}}}`;
    try {
      document.execCommand('insertText', false, token);
    } catch {
      insertHtmlAtCursor(token);
      return;
    }
    saveSelection();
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
    restoreSelection();
    const sel = window.getSelection();
    const selected = sel?.toString() ?? '';
    const clozeMatch = /^\{\{c([1-9]\d{0,3})::([^{}:]+)(?:::([^{}]*))?\}\}$/.exec(selected.trim());
    if (clozeMatch) {
      const updated = `{{c${clozeMatch[1]}::${clozeMatch[2]}::${cleanHint}}}`;
      document.execCommand('insertText', false, updated);
      saveSelection();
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
    e.preventDefault();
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
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="عريض (Bold)" aria-label="عريض" onMouseDown={preventBlur} onClick={() => execCommand('bold')}>
          <Bold className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="مائل (Italic)" aria-label="مائل" onMouseDown={preventBlur} onClick={() => execCommand('italic')}>
          <Italic className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="تسطير (Underline)" aria-label="تسطير" onMouseDown={preventBlur} onClick={() => execCommand('underline')}>
          <Underline className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="يتوسطه خط" aria-label="يتوسطه خط" onMouseDown={preventBlur} onClick={() => execCommand('strikeThrough')}>
          <Strikethrough className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="منخفض (x₂)" aria-label="منخفض" onMouseDown={preventBlur} onClick={() => execCommand('subscript')}>
          <Subscript className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="مرتفع (x²)" aria-label="مرتفع" onMouseDown={preventBlur} onClick={() => execCommand('superscript')}>
          <Superscript className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--anki-border)]" aria-hidden="true" />

        <button
          type="button"
          className={activePopover === 'fg' ? tbBtnActive : tbBtn}
          disabled={disabled || sourceMode}
          title="لون النص"
          aria-label="لون النص"
          onMouseDown={preventBlur}
          onClick={() => { saveSelection(); setActivePopover(p => (p === 'fg' ? 'none' : 'fg')); }}
        >
          <Palette className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={activePopover === 'bg' ? tbBtnActive : tbBtn}
          disabled={disabled || sourceMode}
          title="تظليل الخلفية"
          aria-label="تظليل الخلفية"
          onMouseDown={preventBlur}
          onClick={() => { saveSelection(); setActivePopover(p => (p === 'bg' ? 'none' : 'bg')); }}
        >
          <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-[var(--anki-border)]" aria-hidden="true" />

        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="قائمة نقطية" aria-label="قائمة نقطية" onMouseDown={preventBlur} onClick={() => execCommand('insertUnorderedList')}>
          <List className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="قائمة مرقمة" aria-label="قائمة مرقمة" onMouseDown={preventBlur} onClick={() => execCommand('insertOrderedList')}>
          <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={activePopover === 'link' ? tbBtnActive : tbBtn}
          disabled={disabled}
          title="إدراج رابط"
          aria-label="إدراج رابط"
          onMouseDown={preventBlur}
          onClick={() => {
            saveSelection();
            const selText = typeof window !== 'undefined' ? (window.getSelection()?.toString() ?? '') : '';
            setLinkText(selText);
            setActivePopover(p => (p === 'link' ? 'none' : 'link'));
          }}
        >
          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button type="button" className={tbBtn} disabled={disabled || sourceMode} title="إزالة التنسيق" aria-label="إزالة التنسيق" onMouseDown={preventBlur} onClick={() => execCommand('removeFormat')}>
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
              onMouseDown={preventBlur}
              onClick={() => handleCloze('same')}
            >
              <span className="font-mono text-[11px] font-bold">[c=]</span>
            </button>
            <button
              type="button"
              className={activePopover === 'hint' ? tbBtnActive : tbBtn}
              disabled={disabled}
              title="إضافة تلميح Cloze"
              aria-label="تلميح Cloze"
              data-testid={testId ? `${testId}-cloze-hint` : undefined}
              onMouseDown={preventBlur}
              onClick={() => { saveSelection(); setActivePopover(p => (p === 'hint' ? 'none' : 'hint')); }}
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
              onMouseDown={preventBlur}
              onClick={() => { saveSelection(); imgInputRef.current?.click(); }}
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
              onMouseDown={preventBlur}
              onClick={() => { saveSelection(); audioInputRef.current?.click(); }}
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
          onInput={emitFromWysiwyg}
          onBlur={saveSelection}
          onMouseUp={saveSelection}
          onKeyUp={saveSelection}
          onClick={handleEditorClick}
          onKeyDown={handleEditorKeyDown}
          onPaste={handleWysiwygPaste}
          style={{ minHeight }}
          className="w-full px-3 py-2.5 text-sm leading-relaxed text-[var(--anki-text)] outline-none break-words [&_img]:max-h-48 [&_img]:max-w-full [&_img]:rounded-lg [&_ul]:list-disc [&_ul]:ps-5 [&_ol]:list-decimal [&_ol]:ps-5 [&_a]:underline [&_a]:text-[var(--anki-easy)] empty:before:content-[attr(data-placeholder)] empty:before:text-[var(--anki-text-muted)]"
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
