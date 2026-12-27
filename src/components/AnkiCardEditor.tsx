import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { ChevronDown, ImagePlus, Info, Trash2, Upload, ZoomIn } from 'lucide-react';
import type { AnkiEditField, AnkiReviewCard, LocalMedia } from '../types/anki';
import {
  fieldTextToEditorValue,
  getRemovedClozeOrdinals,
  isImageFieldName,
  splitFieldHtml,
  type ExistingFieldImage,
  type FieldContentParts,
} from '../lib/ankiFieldHtml';
import { prepareAttachmentWithMeta } from '../lib/ankiMedia';
import { AnkiImageLightbox, type LightboxImage } from './AnkiImageLightbox';
import { AnkiRichTextEditor } from './AnkiRichTextEditor';
import { AnkiTagInput } from './AnkiTagInput';

export interface NewAttachmentEntry {
  media: LocalMedia;
  previewUrl: string;
  width?: number;
  height?: number;
  originalName?: string;
}

export interface PartitionedEditFields {
  primaryFields: AnkiEditField[];
  emptyAuxiliaryFields: AnkiEditField[];
}

export function partitionEditFields(fields: readonly AnkiEditField[]): PartitionedEditFields {
  const primaryFields: AnkiEditField[] = [];
  const emptyAuxiliaryFields: AnkiEditField[] = [];
  for (const field of fields) {
    if (field.primary !== false) {
      primaryFields.push(field);
    } else {
      emptyAuxiliaryFields.push(field);
    }
  }
  return { primaryFields, emptyAuxiliaryFields };
}

export function formatAttachmentMeta(sizeBytes: number, width?: number, height?: number): string {
  const kb = Math.max(1, Math.ceil(sizeBytes / 1024));
  const sizeLabel = kb >= 1024 ? `${(sizeBytes / 1048576).toFixed(1)} م.ب` : `${kb} ك.ب`;
  return width && height ? `${width}×${height} · ${sizeLabel}` : sizeLabel;
}

export interface AnkiCardEditorProps {
  card: AnkiReviewCard;
  readCardMedia: (name: string) => Promise<Blob | undefined>;
  onSave: (
    values: Record<string, string>,
    added: Record<string, LocalMedia[]>,
    removed: Record<string, string[]>,
    tags?: string[],
  ) => Promise<void>;
  onCancel: () => void;
  saving?: boolean;
  isActive?: boolean;
  initialTags?: string[];
  availableTags?: readonly string[];
}

/**
 * Resolves Escape key precedence inside AnkiCardEditor when AnkiImageLightbox may be open.
 * Explicit guard prevents Escape from bubbling/falling through to editor dismissal while zoomed.
 */
export function resolveEditorEscapeAction(
  lightboxOpen: boolean,
  isBusy: boolean,
  ambossPopoverOpen = false,
): 'close-lightbox' | 'close-editor' | 'ignore' {
  if (lightboxOpen) return 'close-lightbox';
  if (ambossPopoverOpen) return 'ignore';
  if (isBusy) return 'ignore';
  return 'close-editor';
}

interface ResolvedThumbState {
  url?: string;
  missing?: boolean;
  loading?: boolean;
}

export function AnkiCardEditor({
  card,
  readCardMedia,
  onSave,
  onCancel,
  saving: externalSaving = false,
  isActive = true,
  initialTags,
  availableTags,
}: AnkiCardEditorProps) {
  const editFields = card.editFields ?? [];

  const parsedByField = useMemo(() => {
    const map = new Map<string, FieldContentParts>();
    for (const field of editFields) {
      map.set(field.name, splitFieldHtml(field.value));
    }
    return map;
  }, [editFields]);

  const initialDraftMap = useMemo(() => {
    const initial: Record<string, string> = {};
    for (const field of editFields) {
      const parts = splitFieldHtml(field.value);
      initial[field.name] = fieldTextToEditorValue(parts);
    }
    return initial;
  }, [editFields]);

  const [draft, setDraft] = useState<Record<string, string>>(() => ({ ...initialDraftMap }));
  const [tags, setTags] = useState<string[]>(() => [...(initialTags ?? card.tags ?? [])]);
  const [removedExisting, setRemovedExisting] = useState<Record<string, string[]>>({});
  const [newAttachments, setNewAttachments] = useState<Record<string, NewAttachmentEntry[]>>({});
  const [expandedTextFields, setExpandedTextFields] = useState<Record<string, boolean>>({});
  const [dragField, setDragField] = useState<string | null>(null);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const [busyField, setBusyField] = useState<string | null>(null);
  const [localSaving, setLocalSaving] = useState(false);
  const [localError, setLocalError] = useState('');
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [resolvedThumbs, setResolvedThumbs] = useState<Record<string, ResolvedThumbState>>({});

  const formRef = useRef<HTMLFormElement | null>(null);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const createdUrlsRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef(false);
  const readMediaRef = useRef(readCardMedia);
  readMediaRef.current = readCardMedia;
  const lightboxOpenRef = useRef(false);
  lightboxOpenRef.current = lightboxImage !== null;
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  const isBusy = externalSaving || localSaving || busyField !== null;
  const isBusyRef = useRef(isBusy);
  isBusyRef.current = isBusy;

  const removedClozeOrdinals = useMemo(() => {
    const removed = new Set<number>();
    for (const field of editFields) {
      const orig = initialDraftMap[field.name] ?? '';
      const next = draft[field.name] ?? '';
      for (const ord of getRemovedClozeOrdinals(orig, next)) {
        removed.add(ord);
      }
    }
    return [...removed].sort((a, b) => a - b);
  }, [editFields, initialDraftMap, draft]);

  // Capture-phase Escape handling with explicit lightboxOpen & open-overlay guards so Escape closes
  // ONLY the top overlay (lightbox, AMBOSS popover, FloatingPopover, or another dialog) before the editor.
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const hasOtherDialog = Array.from(document.querySelectorAll('dialog[open], [role="dialog"]'))
        .some(el => el !== formRef.current && !formRef.current?.contains(el) && !el.contains(formRef.current));
      const hasOverlayOpen = Boolean(
        document.querySelector('[data-testid="anki-amboss-popover"], .eq-popover') || hasOtherDialog,
      );
      const action = resolveEditorEscapeAction(
        lightboxOpenRef.current,
        isBusyRef.current,
        hasOverlayOpen,
      );
      if (action === 'close-lightbox') {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === 'function') {
          event.stopImmediatePropagation();
        }
        setLightboxImage(null);
      } else if (action === 'close-editor') {
        event.preventDefault();
        event.stopPropagation();
        onCancelRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isActive]);

  // Resolve existing <img> sources from IndexedDB / Preview memory / data URLs.
  useEffect(() => {
    let canceled = false;
    const allocatedHere: string[] = [];

    const allExisting: { cacheKey: string; src: string }[] = [];
    for (const field of editFields) {
      const parts = parsedByField.get(field.name);
      if (!parts) continue;
      for (const img of parts.images) {
        if (!img.src) continue;
        allExisting.push({ cacheKey: `${field.name}:${img.id}`, src: img.src });
      }
    }

    if (allExisting.length === 0) return;

    setResolvedThumbs(prev => {
      const next = { ...prev };
      for (const item of allExisting) {
        if (!next[item.cacheKey]) {
          next[item.cacheKey] = item.src.startsWith('data:image/')
            ? { url: item.src, loading: false }
            : { loading: true };
        }
      }
      return next;
    });

    for (const item of allExisting) {
      if (item.src.startsWith('data:image/')) continue;
      if (item.src.startsWith('blob:')) {
        setResolvedThumbs(prev => ({ ...prev, [item.cacheKey]: { missing: true, loading: false } }));
        continue;
      }
      void readMediaRef.current(item.src).then(blob => {
        if (canceled) return;
        if (!blob) {
          setResolvedThumbs(prev => ({ ...prev, [item.cacheKey]: { missing: true, loading: false } }));
          return;
        }
        const url = URL.createObjectURL(blob);
        allocatedHere.push(url);
        createdUrlsRef.current.add(url);
        setResolvedThumbs(prev => ({ ...prev, [item.cacheKey]: { url, loading: false } }));
      }).catch(() => {
        if (!canceled) {
          setResolvedThumbs(prev => ({ ...prev, [item.cacheKey]: { missing: true, loading: false } }));
        }
      });
    }

    return () => {
      canceled = true;
      for (const url of allocatedHere) {
        if (createdUrlsRef.current.has(url)) {
          URL.revokeObjectURL(url);
          createdUrlsRef.current.delete(url);
        }
      }
    };
  }, [editFields, parsedByField]);

  // Cleanup any remaining preview object URLs on unmount.
  useEffect(() => {
    const urls = createdUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const { primaryFields, emptyAuxiliaryFields } = useMemo(
    () => partitionEditFields(editFields),
    [editFields],
  );

  const registerMediaEntry = useCallback((
    fieldName: string,
    media: LocalMedia,
    meta?: { width?: number; height?: number; originalName?: string },
  ) => {
    const previewUrl = media.mime.startsWith('image/') && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(media.blob)
      : '';
    if (previewUrl) createdUrlsRef.current.add(previewUrl);
    const entry: NewAttachmentEntry = {
      media,
      previewUrl,
      width: meta?.width,
      height: meta?.height,
      originalName: meta?.originalName,
    };
    setNewAttachments(current => {
      const existing = current[fieldName] ?? [];
      const merged = [...existing];
      const dupIndex = merged.findIndex(item => item.media.id === entry.media.id);
      if (dupIndex >= 0) {
        const oldUrl = merged[dupIndex].previewUrl;
        if (oldUrl && createdUrlsRef.current.has(oldUrl)) {
          URL.revokeObjectURL(oldUrl);
          createdUrlsRef.current.delete(oldUrl);
        }
        merged[dupIndex] = entry;
      } else {
        merged.push(entry);
      }
      return { ...current, [fieldName]: merged };
    });
  }, []);

  const attachFilesToField = useCallback(async (fieldName: string, files: File[]) => {
    const imageFiles = files.filter(file => !file.type || file.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      setLocalError('يرجى اختيار ملف صورة صالح.');
      return;
    }
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusyField(fieldName);
    setLocalError('');

    try {
      for (const file of imageFiles) {
        const prepared = await prepareAttachmentWithMeta(file, true);
        registerMediaEntry(fieldName, prepared.media, {
          width: prepared.width,
          height: prepared.height,
          originalName: prepared.originalName,
        });
      }
    } catch (failure) {
      setLocalError(failure instanceof Error ? failure.message : 'تعذّر إرفاق الصورة.');
    } finally {
      inFlightRef.current = false;
      setBusyField(null);
    }
  }, [registerMediaEntry]);

  const removeExistingImage = (fieldName: string, img: ExistingFieldImage) => {
    setRemovedExisting(current => ({
      ...current,
      [fieldName]: [...(current[fieldName] ?? []), img.id],
    }));
  };

  const removeNewAttachment = (fieldName: string, entry: NewAttachmentEntry) => {
    if (entry.previewUrl && createdUrlsRef.current.has(entry.previewUrl)) {
      URL.revokeObjectURL(entry.previewUrl);
      createdUrlsRef.current.delete(entry.previewUrl);
    }
    setNewAttachments(current => ({
      ...current,
      [fieldName]: (current[fieldName] ?? []).filter(item => item.media.id !== entry.media.id),
    }));
    // Also remove inline references if this attachment was inserted inside the rich editor.
    setDraft(current => {
      const val = current[fieldName] ?? '';
      if (!val.includes(entry.media.name)) return current;
      const escaped = entry.media.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cleaned = val
        .replace(new RegExp(`<img\\b[^>]*\\bsrc\\s*=\\s*["']${escaped}["'][^>]*>`, 'gi'), '')
        .replace(new RegExp(`\\[sound:${escaped}\\]`, 'gi'), '');
      return { ...current, [fieldName]: cleaned };
    });
  };

  const handlePasteInField = (fieldName: string, event: ClipboardEvent<HTMLElement>) => {
    // Rich text editor handles its own paste when focused inside contentEditable.
    if ((event.target as HTMLElement | null)?.isContentEditable) return;
    const items = event.clipboardData?.items;
    if (!items) return;
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0) {
      event.preventDefault();
      void attachFilesToField(fieldName, pastedImages);
    }
  };

  const handleDropOnField = (fieldName: string, event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragField(current => (current === fieldName ? null : current));
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length > 0) {
      void attachFilesToField(fieldName, files);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setLocalSaving(true);
    setLocalError('');
    try {
      const addedByField: Record<string, LocalMedia[]> = {};
      for (const [name, list] of Object.entries(newAttachments)) {
        if (list.length > 0) addedByField[name] = list.map(entry => entry.media);
      }
      await onSave(draft, addedByField, removedExisting, tags);
    } catch (failure) {
      setLocalError(failure instanceof Error ? failure.message : 'تعذّر حفظ التعديل.');
    } finally {
      inFlightRef.current = false;
      setLocalSaving(false);
    }
  };

  const renderFieldCard = (field: AnkiEditField) => {
    const parts = parsedByField.get(field.name) ?? splitFieldHtml(field.value);
    const removedIds = new Set(removedExisting[field.name] ?? []);
    const visibleExisting = parts.images.filter(img => !removedIds.has(img.id));
    const visibleNew = (newAttachments[field.name] ?? []).filter(entry => entry.media.mime.startsWith('image/'));
    const totalImages = visibleExisting.length + visibleNew.length;
    const isPureImageField =
      Boolean(field.isImageField || isImageFieldName(field.name)) ||
      (!parts.hasNonImageContent && visibleExisting.length > 0 && !(draft[field.name] ?? '').trim());
    const showEditor = !isPureImageField || Boolean(expandedTextFields[field.name]) || Boolean((draft[field.name] ?? '').trim());
    const isDragOver = dragField === field.name;

    return (
      <section
        key={field.name}
        data-testid={`anki-edit-field-${field.name}`}
        aria-label={field.name}
        onPaste={event => handlePasteInField(field.name, event)}
        onDragOver={event => {
          event.preventDefault();
          if (dragField !== field.name) setDragField(field.name);
        }}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) {
            setDragField(current => (current === field.name ? null : current));
          }
        }}
        onDrop={event => handleDropOnField(field.name, event)}
        className={`rounded-2xl border p-3 sm:p-3.5 space-y-2.5 transition-colors ${
          isDragOver
            ? 'border-[var(--anki-amber)] bg-[var(--anki-amber-bg)]'
            : 'border-[var(--anki-border)] bg-[var(--anki-surface-subtle)]'
        }`}
      >
        <input
          ref={el => { fileInputRefs.current[field.name] = el; }}
          type="file"
          accept="image/*"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          data-testid={`anki-edit-file-input-${field.name}`}
          onChange={event => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (files.length > 0) void attachFilesToField(field.name, files);
          }}
        />

        {/* Field Header Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <label
              htmlFor={showEditor ? `anki-edit-input-${field.name}` : undefined}
              dir="auto"
              className="text-xs sm:text-sm font-bold text-[var(--anki-text)] truncate"
            >
              {field.name}
            </label>
            {totalImages > 0 && (
              <span className="inline-flex items-center rounded-full border border-[var(--anki-border)] bg-[var(--anki-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--anki-text-muted)] tabular-nums">
                {totalImages === 1 ? 'صورة واحدة' : `${totalImages} صور`}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isPureImageField && !showEditor && (
              <button
                type="button"
                disabled={isBusy}
                data-testid={`anki-edit-show-text-${field.name}`}
                onClick={() => setExpandedTextFields(prev => ({ ...prev, [field.name]: true }))}
                className="inline-flex h-8 items-center rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface)] px-2.5 text-xs font-medium text-[var(--anki-text-muted)] hover:text-[var(--anki-text)] hover:bg-[var(--anki-surface-inset)] cursor-pointer disabled:opacity-50"
              >
                إضافة نص
              </button>
            )}
            {!isPureImageField && (
              <button
                type="button"
                disabled={isBusy}
                data-testid={`anki-edit-attach-btn-${field.name}`}
                aria-label={`إرفاق صورة إلى ${field.name}`}
                onClick={() => fileInputRefs.current[field.name]?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface)] px-2.5 text-xs font-semibold text-[var(--anki-text)] hover:border-[var(--anki-border-strong)] hover:bg-[var(--anki-surface-inset)] cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <ImagePlus className="h-3.5 w-3.5 shrink-0 text-[var(--anki-amber)]" aria-hidden="true" />
                <span>{busyField === field.name ? 'جارٍ الإرفاق…' : 'إرفاق صورة'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Rich Text / HTML Source Editor (skipped by default for pure image fields) */}
        {showEditor && (
          <AnkiRichTextEditor
            id={`anki-edit-input-${field.name}`}
            testId={`anki-edit-textarea-${field.name}`}
            rows={field.name === 'Text' || field.name === 'Extra' || field.name === 'Back Extra' || field.name === 'Lecture Notes' ? 4 : 3}
            minHeight={84}
            value={draft[field.name] ?? ''}
            disabled={isBusy}
            readCardMedia={readCardMedia}
            onAddMedia={(media, meta) => registerMediaEntry(field.name, media, meta)}
            onError={setLocalError}
            showClozeTools={card.kind === 'cloze' || field.name === 'Text' || /\{\{c\d+::/i.test(draft[field.name] ?? '')}
            placeholder={field.hasRichHtml ? 'محتوى الحقل (يدعم تنسيق HTML و{{c1::...}} و[sound:...])' : 'اكتب نص الحقل أو استخدم شريط التنسيق…'}
            onChange={nextHtml => setDraft(current => ({ ...current, [field.name]: nextHtml }))}
          />
        )}

        {/* Live Image Thumbnail Strip (existing + newly attached) */}
        {totalImages > 0 && (
          <div
            data-testid={`anki-edit-thumb-strip-${field.name}`}
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pt-0.5"
          >
            {visibleExisting.map(img => {
              const cacheKey = `${field.name}:${img.id}`;
              const thumb = resolvedThumbs[cacheKey];
              const previewUrl = thumb?.url ?? (img.src.startsWith('data:image/') ? img.src : undefined);
              return (
                <div
                  key={img.id}
                  data-testid={`anki-edit-thumb-card-${field.name}-${img.id}`}
                  className="group relative flex flex-col overflow-hidden rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface)]"
                >
                  {previewUrl ? (
                    <button
                      type="button"
                      data-testid={`anki-edit-thumb-${field.name}-${img.id}`}
                      aria-label={`تكبير الصورة ${img.src}`}
                      onClick={() => setLightboxImage({ src: previewUrl, alt: img.src })}
                      className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--anki-surface-inset)] cursor-zoom-in focus-visible:outline-2 focus-visible:outline-[#A68460]"
                    >
                      <img
                        src={previewUrl}
                        alt={img.src}
                        className="h-full w-full object-contain transition-transform duration-150 group-hover:scale-[1.03]"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-1.5 start-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100"
                      >
                        <ZoomIn className="h-3.5 w-3.5" />
                      </span>
                    </button>
                  ) : (
                    <div className="flex aspect-[4/3] w-full items-center justify-center bg-[var(--anki-surface-inset)] px-2 text-center text-[11px] text-[var(--anki-text-muted)]">
                      {thumb?.missing ? 'الصورة غير محفوظة محلياً' : 'جارٍ التحميل…'}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-1.5 border-t border-[var(--anki-border)] px-2 py-1.5">
                    <span className="min-w-0 truncate text-[11px] text-[var(--anki-text-muted)]" dir="ltr" title={img.src}>
                      {img.isStaged ? 'صورة مرفقة' : img.src}
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      data-testid={`anki-edit-remove-img-${field.name}-${img.id}`}
                      aria-label={`إزالة الصورة ${img.src} من ${field.name}`}
                      onClick={() => removeExistingImage(field.name, img)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold text-[var(--anki-again)] hover:bg-[var(--anki-again-bg)] cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>إزالة</span>
                    </button>
                  </div>
                </div>
              );
            })}

            {visibleNew.map(entry => (
              <div
                key={entry.media.id}
                data-testid={`anki-edit-thumb-card-${field.name}-${entry.media.id}`}
                className="group relative flex flex-col overflow-hidden rounded-xl border border-[var(--anki-amber-border)] bg-[var(--anki-surface)]"
              >
                <button
                  type="button"
                  data-testid={`anki-edit-thumb-${field.name}-${entry.media.id}`}
                  aria-label={`تكبير الصورة الجديدة ${entry.originalName ?? entry.media.name}`}
                  onClick={() => setLightboxImage({ src: entry.previewUrl, alt: entry.originalName ?? entry.media.name })}
                  className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--anki-surface-inset)] cursor-zoom-in focus-visible:outline-2 focus-visible:outline-[#A68460]"
                >
                  <img
                    src={entry.previewUrl}
                    alt={entry.originalName ?? entry.media.name}
                    className="h-full w-full object-contain transition-transform duration-150 group-hover:scale-[1.03]"
                  />
                  <span className="absolute top-1.5 start-1.5 rounded-md bg-[var(--anki-amber)] px-1.5 py-0.5 text-[10px] font-bold text-white">
                    جديدة
                  </span>
                </button>
                <div className="flex items-center justify-between gap-1.5 border-t border-[var(--anki-border)] px-2 py-1.5">
                  <div className="min-w-0">
                    {entry.originalName && (
                      <p className="truncate text-[11px] font-medium text-[var(--anki-text)]" dir="auto" title={entry.originalName}>
                        {entry.originalName}
                      </p>
                    )}
                    <p className="truncate text-[10px] text-[var(--anki-text-muted)] tabular-nums" dir="ltr">
                      {formatAttachmentMeta(entry.media.size, entry.width, entry.height)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    data-testid={`anki-edit-remove-img-${field.name}-${entry.media.id}`}
                    aria-label={`إزالة الصورة الجديدة ${entry.originalName ?? entry.media.name} من ${field.name}`}
                    onClick={() => removeNewAttachment(field.name, entry)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold text-[var(--anki-again)] hover:bg-[var(--anki-again-bg)] cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>إزالة</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Dedicated Arabic Dropzone for pure image fields */}
        {isPureImageField && (
          <button
            type="button"
            disabled={isBusy}
            data-testid={`anki-edit-attach-btn-${field.name}`}
            aria-label={`إرفاق صورة إلى ${field.name}`}
            onClick={() => fileInputRefs.current[field.name]?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--anki-border-strong)] bg-[var(--anki-surface)] px-4 py-3 text-xs sm:text-sm font-semibold text-[var(--anki-text)] transition-colors hover:border-[var(--anki-amber)] hover:bg-[var(--anki-amber-bg)] cursor-pointer disabled:opacity-50"
          >
            <Upload className="h-4 w-4 shrink-0 text-[var(--anki-amber)]" aria-hidden="true" />
            <span>{busyField === field.name ? 'جارٍ تجهيز الصورة…' : '+ إرفاق صورة (أو اسحب وأفلت / الصق بـ Ctrl+V)'}</span>
          </button>
        )}
      </section>
    );
  };

  return (
    <>
      <form
        ref={formRef}
        data-testid="anki-card-editor"
        className="eq-anki-editor eq-anki-card-editor"
        onSubmit={event => { void handleSubmit(event); }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[var(--anki-border)]">
          <p className="text-xs sm:text-sm font-bold text-[var(--anki-text)]">
            تعديل حقول البطاقة
          </p>
          <p className="text-[11px] text-[var(--anki-text-muted)]">
            تُحفظ الصور بالدقة الأصلية الكاملة
          </p>
        </div>

        {removedClozeOrdinals.length > 0 && (
          <div
            role="status"
            data-testid="anki-cloze-removal-banner"
            className="flex items-start gap-2 rounded-xl border border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)] px-3 py-2 text-xs text-[var(--anki-text)]"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--anki-amber)]" aria-hidden="true" />
            <p className="leading-relaxed">
              تمت إزالة رقم الحذف ({removedClozeOrdinals.map(n => `c${n}`).join('، ')}). سيقوم Anki Desktop بتنظيف البطاقة الفارغة تلقائياً عند المزامنة.
            </p>
          </div>
        )}

        {localError && (
          <p
            role="alert"
            data-testid="anki-edit-error"
            className="rounded-xl border border-[var(--anki-again-border)] bg-[var(--anki-again-bg)] px-3 py-2 text-xs sm:text-sm text-[var(--anki-again)]"
          >
            {localError}
          </p>
        )}

        <div className="eq-form-scroll min-h-0 overflow-y-auto space-y-3 pb-6">
          <div className="grid gap-3">
            {primaryFields.map(renderFieldCard)}
          </div>

          {emptyAuxiliaryFields.length > 0 && (
            <div className="rounded-2xl border border-[var(--anki-border)] bg-[var(--anki-surface)] overflow-hidden">
              <button
                type="button"
                data-testid="anki-edit-empty-fields-toggle"
                aria-expanded={emptyOpen}
                onClick={() => setEmptyOpen(open => !open)}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-subtle)] hover:text-[var(--anki-text)] cursor-pointer transition-colors"
              >
                <span>حقول إضافية فارغة ({emptyAuxiliaryFields.length})</span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 transition-transform duration-150 ${emptyOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {emptyOpen && (
                <div className="grid gap-3 border-t border-[var(--anki-border)] p-3">
                  {emptyAuxiliaryFields.map(renderFieldCard)}
                </div>
              )}
            </div>
          )}

          <AnkiTagInput
            tags={tags}
            onChange={setTags}
            availableTags={availableTags}
            disabled={isBusy}
            testIdPrefix="anki-edit-tags"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="submit"
            data-testid="anki-edit-save-btn"
            className="anki-v3-btn anki-v3-btn-primary"
            disabled={isBusy}
          >
            {localSaving ? 'جارٍ الحفظ…' : 'حفظ التعديل'}
          </button>
          <button
            type="button"
            data-testid="anki-edit-cancel-btn"
            className="anki-v3-btn"
            disabled={isBusy}
            onClick={onCancel}
          >
            إلغاء
          </button>
        </div>
      </form>

      <AnkiImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
    </>
  );
}
