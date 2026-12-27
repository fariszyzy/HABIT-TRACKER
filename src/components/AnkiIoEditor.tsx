import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MousePointer2, Square, Circle, Hand, Undo2, Redo2, Trash2, ZoomIn, ZoomOut, RotateCcw, Plus, Magnet,
} from 'lucide-react';
import type { LocalMedia } from '../types/anki';
import {
  clamp01,
  closetRectsToIoMasks,
  extractIoImageName,
  ioMasksToClosetRects,
  nativeIoOrdinals,
  parseClosetIoOneByOne,
  parseLegacyIoSvgMasks,
  parseNativeIo,
  parseSvgViewBox,
  serializeIoOneByOne,
  serializeLegacyIoSvgMasks,
  serializeNativeIo,
  type IoMask,
} from '../lib/ankiIo';
import { areTagSetsEqual, normalizeAnkiTags } from '../lib/ankiFieldHtml';
import { prepareAttachment, prepareSvgAttachment } from '../lib/ankiMedia';
import { AnkiRichTextEditor } from './AnkiRichTextEditor';
import { AnkiTagInput } from './AnkiTagInput';

type Tool = 'select' | 'rect' | 'ellipse' | 'pan';
type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type IoEditorKind = 'native' | 'io-one-by-one' | 'legacy-io-enhanced';

const MIN_MASK_SIZE = 0.015;
const SNAP_THRESHOLD = 0.012;
const HANDLES: { id: Handle; x: (m: IoMask) => number; y: (m: IoMask) => number; cursor: string }[] = [
  { id: 'nw', x: m => m.left, y: m => m.top, cursor: 'nwse-resize' },
  { id: 'n', x: m => m.left + m.width / 2, y: m => m.top, cursor: 'ns-resize' },
  { id: 'ne', x: m => m.left + m.width, y: m => m.top, cursor: 'nesw-resize' },
  { id: 'e', x: m => m.left + m.width, y: m => m.top + m.height / 2, cursor: 'ew-resize' },
  { id: 'se', x: m => m.left + m.width, y: m => m.top + m.height, cursor: 'nwse-resize' },
  { id: 's', x: m => m.left + m.width / 2, y: m => m.top + m.height, cursor: 'ns-resize' },
  { id: 'sw', x: m => m.left, y: m => m.top + m.height, cursor: 'nesw-resize' },
  { id: 'w', x: m => m.left, y: m => m.top + m.height / 2, cursor: 'ew-resize' },
];

const PROTECTED_IO_FIELDS = new Set([
  'Occlusion', 'Image', 'I0', 'One by one', 'ankihub_id',
  'ID (hidden)', 'Question Mask', 'Answer Mask', 'Original Mask',
]);

const btn = 'inline-flex min-h-9 items-center justify-center gap-1 rounded-lg border border-[var(--eq-border)] bg-[var(--eq-surface)] px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default';
const btnActive = btn + ' !bg-[var(--eq-anki-cta)] !text-[var(--eq-anki-cta-text)] !border-[var(--eq-border)]';
const fieldInput = 'block w-full min-w-0 rounded-xl border border-[var(--eq-border)] bg-[var(--eq-surface-warm)] px-3 py-2 text-sm';

const isEditableTarget = (target: EventTarget | null) => {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (target as HTMLElement).isContentEditable;
};

function snapValue(val: number, candidates: number[]): number {
  let best = val;
  let bestDiff = SNAP_THRESHOLD;
  for (const c of candidates) {
    const diff = Math.abs(val - c);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return clamp01(best);
}

function detectIoKind(
  explicit: IoEditorKind | undefined,
  initialOcclusion: string | undefined,
  modelFields: readonly string[],
  questionMaskName?: string,
  originalMaskName?: string,
): IoEditorKind {
  if (explicit) return explicit;
  if (questionMaskName || originalMaskName) return 'legacy-io-enhanced';
  if (initialOcclusion?.trimStart().startsWith('<svg')) return 'legacy-io-enhanced';
  if (initialOcclusion && /\[\[rect\d+::/i.test(initialOcclusion)) return 'io-one-by-one';
  if (modelFields.includes('I0') && !modelFields.includes('Occlusion')) return 'io-one-by-one';
  if ((modelFields.includes('Question Mask') || modelFields.includes('Original Mask')) && !modelFields.includes('Occlusion')) {
    return 'legacy-io-enhanced';
  }
  return 'native';
}

export interface AnkiIoEditorSavePayload {
  deckId?: number;
  image?: LocalMedia;
  occlusion: string;
  hideAllGuessOne: boolean;
  fields: Record<string, string>;
  changedFields: Record<string, string>;
  ordinals: string[];
  tags?: string[];
  maskSvg?: string;
  maskMedia?: LocalMedia;
  maskFieldName?: string;
  extraMedia?: LocalMedia[];
}

export function AnkiIoEditor({
  mode,
  media,
  decks,
  defaultDeckId,
  modelFields,
  initialImageName,
  initialOcclusion,
  initialFields,
  initialTags,
  availableTags,
  ioKind,
  maskFieldName,
  questionMaskName,
  originalMaskName,
  onSave,
  onCancel,
  isActive = true,
}: {
  mode: 'create' | 'edit';
  media: (name: string) => Promise<Blob | undefined>;
  decks?: { id: number; name: string }[];
  defaultDeckId?: number;
  modelFields: string[];
  initialImageName?: string;
  initialOcclusion?: string;
  initialFields?: Record<string, string>;
  initialTags?: string[];
  availableTags?: readonly string[];
  ioKind?: IoEditorKind;
  maskFieldName?: string;
  questionMaskName?: string;
  originalMaskName?: string;
  onSave: (payload: AnkiIoEditorSavePayload) => Promise<void>;
  onCancel?: () => void;
  isActive?: boolean;
}) {
  const effectiveKind = useMemo(
    () => detectIoKind(ioKind, initialOcclusion, modelFields, questionMaskName, originalMaskName),
    [ioKind, initialOcclusion, modelFields, questionMaskName, originalMaskName],
  );
  const initialNative = useMemo(
    () => (effectiveKind === 'native' ? parseNativeIo(initialOcclusion) : undefined),
    [effectiveKind, initialOcclusion],
  );
  const initialClosetRects = useMemo(
    () => (effectiveKind === 'io-one-by-one' ? parseClosetIoOneByOne(initialOcclusion) : []),
    [effectiveKind, initialOcclusion],
  );
  const resolvedMaskName = useMemo(() => {
    if (effectiveKind !== 'legacy-io-enhanced') return undefined;
    return questionMaskName
      ?? originalMaskName
      ?? extractIoImageName(initialFields?.['Question Mask'])
      ?? extractIoImageName(initialFields?.['Original Mask'])
      ?? extractIoImageName(initialOcclusion);
  }, [effectiveKind, questionMaskName, originalMaskName, initialFields, initialOcclusion]);

  const optionalFieldNames = useMemo(
    () => modelFields.filter(name => !PROTECTED_IO_FIELDS.has(name)),
    [modelFields],
  );

  const [deckId, setDeckId] = useState<number | undefined>(() => defaultDeckId ?? decks?.[0]?.id);
  const [attachedImage, setAttachedImage] = useState<LocalMedia>();
  const [imgUrl, setImgUrl] = useState<string>();
  const [imgDims, setImgDims] = useState<{ width: number; height: number }>();
  const [svgViewBox, setSvgViewBox] = useState<{ width: number; height: number }>();
  const [imgError, setImgError] = useState('');

  const [masks, setMasks] = useState<IoMask[]>(() => initialNative?.masks ?? []);
  const [undoStack, setUndoStack] = useState<IoMask[][]>([]);
  const [redoStack, setRedoStack] = useState<IoMask[][]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [tool, setTool] = useState<Tool>(mode === 'create' ? 'rect' : 'select');
  const [activeOrdinal, setActiveOrdinal] = useState<number>(() => initialNative?.masks[0]?.ordinal ?? 1);
  const [hideAll, setHideAll] = useState<boolean>(() => initialNative?.occludeInactive ?? true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [fieldDraft, setFieldDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(optionalFieldNames.map(name => [name, initialFields?.[name] ?? ''])),
  );
  const [extraMedia, setExtraMedia] = useState<LocalMedia[]>([]);
  const [tags, setTags] = useState<string[]>(() => [...(initialTags ?? [])]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const hydratedClosetRef = useRef(false);
  const hydratedLegacyRef = useRef(false);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [draftMask, setDraftMask] = useState<IoMask>();
  const draftMaskRef = useRef<IoMask | undefined>(undefined);
  const updateDraft = (mask: IoMask | undefined) => {
    draftMaskRef.current = mask;
    setDraftMask(mask);
  };

  const viewportRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const interaction = useRef<
    | { type: 'draw'; start: { x: number; y: number } }
    | { type: 'move'; id: string; start: { x: number; y: number }; origin: IoMask; snapshot: IoMask[] }
    | { type: 'resize'; id: string; handle: Handle; start: { x: number; y: number }; origin: IoMask; snapshot: IoMask[] }
    | { type: 'pan'; start: { x: number; y: number }; startPan: { x: number; y: number } }
    | { type: 'pinch'; startDist: number; startZoom: number; startMid: { x: number; y: number }; startPan: { x: number; y: number } }
    | undefined
  >(undefined);
  const nextIdRef = useRef(initialNative?.masks.length ?? 0);

  const commitMasks = (next: IoMask[], recordUndo = true) => {
    if (recordUndo) {
      setUndoStack(stack => [...stack.slice(-39), masks]);
      setRedoStack([]);
    }
    setMasks(next);
  };

  const undo = () => {
    setUndoStack(stack => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      setRedoStack(redo => [...redo, masks]);
      setMasks(previous);
      return stack.slice(0, -1);
    });
  };

  const redo = () => {
    setRedoStack(stack => {
      if (!stack.length) return stack;
      const next = stack[stack.length - 1];
      setUndoStack(undoList => [...undoList, masks]);
      setMasks(next);
      return stack.slice(0, -1);
    });
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    commitMasks(masks.filter(m => m.id !== selectedId));
    setSelectedId(undefined);
  };

  const ordinalsList = useMemo(() => {
    const set = new Set([activeOrdinal, ...masks.map(m => m.ordinal)]);
    return [...set].sort((a, b) => a - b);
  }, [activeOrdinal, masks]);

  const assignGroup = (ordinal: number) => {
    setActiveOrdinal(ordinal);
    if (selectedId) {
      const target = masks.find(m => m.id === selectedId);
      if (target && target.ordinal !== ordinal) {
        commitMasks(masks.map(m => (m.id === selectedId ? { ...m, ordinal } : m)));
      }
    }
  };

  const addNewGroup = () => {
    const nextOrd = (ordinalsList.at(-1) ?? 0) + 1;
    setSelectedId(undefined);
    setActiveOrdinal(nextOrd);
  };

  // Load initial image (Edit mode) or attached image (Create mode)
  useEffect(() => {
    let canceled = false;
    let url: string | undefined;
    setImgError('');
    setSvgViewBox(undefined);
    setImgDims(undefined);
    if (attachedImage) {
      url = URL.createObjectURL(attachedImage.blob);
      setImgUrl(url);
      return () => { if (url) URL.revokeObjectURL(url); };
    }
    if (initialImageName) {
      void media(initialImageName).then(async blob => {
        if (canceled) return;
        if (!blob) { setImgError('الصورة غير محفوظة محلياً.'); return; }
        if (blob.type === 'image/svg+xml' || /\.svg$/i.test(initialImageName)) {
          try {
            const vb = parseSvgViewBox(await blob.text());
            if (vb && !canceled) setSvgViewBox(vb);
          } catch { /* fall back to img.naturalWidth */ }
        }
        url = URL.createObjectURL(blob);
        setImgUrl(url);
      }).catch(() => {
        if (!canceled) setImgError('تعذّر قراءة الصورة.');
      });
    } else {
      setImgUrl(undefined);
    }
    return () => {
      canceled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachedImage, initialImageName, media]);

  const resolvedDims = useMemo(() => {
    if (effectiveKind === 'io-one-by-one' && svgViewBox) return svgViewBox;
    if (effectiveKind === 'legacy-io-enhanced' && svgViewBox) return svgViewBox;
    return imgDims ?? svgViewBox;
  }, [effectiveKind, svgViewBox, imgDims]);

  // Hydrate Closet `IO-one by one` rectangles once image dimensions are available.
  useEffect(() => {
    if (effectiveKind !== 'io-one-by-one' || hydratedClosetRef.current || !resolvedDims) return;
    if (initialClosetRects.length === 0) return;
    hydratedClosetRef.current = true;
    const converted = closetRectsToIoMasks(initialClosetRects, resolvedDims.width, resolvedDims.height);
    setMasks(converted);
    setActiveOrdinal(converted[0]?.ordinal ?? 1);
    nextIdRef.current = converted.length;
  }, [effectiveKind, resolvedDims, initialClosetRects]);

  // Hydrate Legacy IO Enhanced SVG masks safely (inline SVG or media blob).
  useEffect(() => {
    if (effectiveKind !== 'legacy-io-enhanced' || hydratedLegacyRef.current) return;
    let canceled = false;
    void (async () => {
      let svgText: string | undefined;
      if (initialOcclusion?.trimStart().startsWith('<svg')) {
        svgText = initialOcclusion;
      } else if (resolvedMaskName) {
        const blob = await media(resolvedMaskName);
        if (blob) svgText = await blob.text();
      }
      if (canceled || !svgText) return;
      const parsed = parseLegacyIoSvgMasks(svgText);
      if (!parsed) {
        if (!canceled) setError('تعذّر قراءة قناع SVG بأمان.');
        return;
      }
      hydratedLegacyRef.current = true;
      setMasks(parsed.masks);
      setActiveOrdinal(parsed.masks[0]?.ordinal ?? 1);
      setSvgViewBox(curr => curr ?? { width: parsed.width, height: parsed.height });
      nextIdRef.current = parsed.masks.length;
    })().catch(() => {
      if (!canceled) setError('تعذّر تحميل أقنعة SVG لهذه البطاقة.');
    });
    return () => {
      canceled = true;
    };
  }, [effectiveKind, initialOcclusion, resolvedMaskName, media]);

  const attachFile = async (file: File) => {
    setImgError('');
    setError('');
    try {
      const prepared = await prepareAttachment(file);
      setAttachedImage(prepared);
    } catch (failure) {
      setImgError(failure instanceof Error ? failure.message : 'تعذّر تجهيز الصورة.');
    }
  };

  // Clipboard paste support (e.g. iPad screenshots) in Create mode
  useEffect(() => {
    if (!isActive || mode !== 'create') return;
    const onPaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void attachFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  // External keyboard shortcuts
  useEffect(() => {
    if (!isActive) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape' && mode === 'edit' && onCancel && !saving &&
        !event.ctrlKey && !event.metaKey && !event.altKey &&
        !document.querySelector('dialog[open], [role="dialog"]')) {
        event.preventDefault();
        onCancel();
        return;
      }
      if (isEditableTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (key === 'r') { event.preventDefault(); setTool('rect'); }
      else if (key === 'o') { event.preventDefault(); setTool('ellipse'); }
      else if (key === 'v') { event.preventDefault(); setTool('select'); }
      else if (key === 'h') { event.preventDefault(); setTool('pan'); }
      else if (key === 'm' && effectiveKind === 'native') { event.preventDefault(); setHideAll(v => !v); }
      else if (key === 'delete' || key === 'backspace') {
        if (selectedId) { event.preventDefault(); deleteSelected(); }
      } else if (/^[1-9]$/.test(key)) {
        event.preventDefault();
        assignGroup(Number(key));
      } else if (key === '+' || key === '=') {
        event.preventDefault();
        setZoom(z => Math.min(5, Math.round(z * 1.25 * 100) / 100));
      } else if (key === '-') {
        event.preventDefault();
        setZoom(z => {
          const next = Math.max(1, Math.round((z / 1.25) * 100) / 100);
          if (next === 1) setPan({ x: 0, y: 0 });
          return next;
        });
      } else if (key === '0') {
        event.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toNormalized = (clientX: number, clientY: number) => {
    const rect = imgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    };
  };

  const snapTargets = (excludeId?: string) => {
    const xs = [0, 1];
    const ys = [0, 1];
    if (snapEnabled) {
      for (const m of masks) {
        if (m.id === excludeId) continue;
        xs.push(m.left, m.left + m.width);
        ys.push(m.top, m.top + m.height);
      }
    }
    return { xs, ys };
  };

  const enterPinch = () => {
    const [a, b] = [...pointers.current.values()];
    if (interaction.current?.type === 'move' || interaction.current?.type === 'resize') {
      setMasks(interaction.current.snapshot);
    }
    updateDraft(undefined);
    interaction.current = {
      type: 'pinch',
      startDist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
      startZoom: zoom,
      startMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      startPan: { ...pan },
    };
  };

  const onViewportPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture?.(event.pointerId);

    if (pointers.current.size >= 2) {
      enterPinch();
      return;
    }

    if (tool === 'pan') {
      interaction.current = {
        type: 'pan',
        start: { x: event.clientX, y: event.clientY },
        startPan: { ...pan },
      };
      return;
    }

    if (!imgRef.current) return;
    const pt = toNormalized(event.clientX, event.clientY);

    if (tool === 'rect' || tool === 'ellipse') {
      const id = `mask-${Date.now()}-${nextIdRef.current++}`;
      interaction.current = { type: 'draw', start: pt };
      updateDraft({ id, ordinal: activeOrdinal, shape: tool, left: pt.x, top: pt.y, width: 0, height: 0 });
      return;
    }

    setSelectedId(undefined);
  };

  const onMaskPointerDown = (event: React.PointerEvent<SVGElement>, mask: IoMask) => {
    if (tool !== 'select') return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.stopPropagation();
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    viewportRef.current?.setPointerCapture?.(event.pointerId);
    if (pointers.current.size >= 2) {
      enterPinch();
      return;
    }
    setSelectedId(mask.id);
    setActiveOrdinal(mask.ordinal);
    if (mask.shape === 'polygon') return;
    const pt = toNormalized(event.clientX, event.clientY);
    interaction.current = { type: 'move', id: mask.id, start: pt, origin: mask, snapshot: masks };
  };

  const onHandlePointerDown = (event: React.PointerEvent<SVGCircleElement>, mask: IoMask, handle: Handle) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.stopPropagation();
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    viewportRef.current?.setPointerCapture?.(event.pointerId);
    if (pointers.current.size >= 2) {
      enterPinch();
      return;
    }
    const pt = toNormalized(event.clientX, event.clientY);
    interaction.current = { type: 'resize', id: mask.id, handle, start: pt, origin: mask, snapshot: masks };
  };

  const onViewportPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const act = interaction.current;
    if (!act) return;

    if (act.type === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const nextZoom = Math.min(5, Math.max(1, Math.round(act.startZoom * (dist / act.startDist) * 100) / 100));
      setZoom(nextZoom);
      setPan(nextZoom === 1 ? { x: 0, y: 0 } : {
        x: act.startPan.x + (mid.x - act.startMid.x),
        y: act.startPan.y + (mid.y - act.startMid.y),
      });
      return;
    }

    if (act.type === 'pan') {
      setPan({ x: act.startPan.x + (event.clientX - act.start.x), y: act.startPan.y + (event.clientY - act.start.y) });
      return;
    }

    if (pointers.current.size >= 2) return;
    const pt = toNormalized(event.clientX, event.clientY);

    if (act.type === 'draw') {
      const { xs, ys } = snapTargets();
      const x1 = snapEnabled ? snapValue(act.start.x, xs) : act.start.x;
      const y1 = snapEnabled ? snapValue(act.start.y, ys) : act.start.y;
      const x2 = snapEnabled ? snapValue(pt.x, xs) : pt.x;
      const y2 = snapEnabled ? snapValue(pt.y, ys) : pt.y;
      const prev = draftMaskRef.current;
      if (prev) {
        updateDraft({
          ...prev,
          left: Math.min(x1, x2),
          top: Math.min(y1, y2),
          width: Math.abs(x2 - x1),
          height: Math.abs(y2 - y1),
        });
      }
      return;
    }

    if (act.type === 'move') {
      const dx = pt.x - act.start.x;
      const dy = pt.y - act.start.y;
      const { xs, ys } = snapTargets(act.id);
      let left = clamp01(Math.min(1 - act.origin.width, act.origin.left + dx));
      let top = clamp01(Math.min(1 - act.origin.height, act.origin.top + dy));
      if (snapEnabled) {
        const sLeft = snapValue(left, xs);
        const sRight = snapValue(left + act.origin.width, xs) - act.origin.width;
        if (Math.abs(sLeft - left) < Math.abs(sRight - left)) left = sLeft;
        else left = sRight;
        const sTop = snapValue(top, ys);
        const sBottom = snapValue(top + act.origin.height, ys) - act.origin.height;
        if (Math.abs(sTop - top) < Math.abs(sBottom - top)) top = sTop;
        else top = sBottom;
        left = clamp01(Math.min(1 - act.origin.width, left));
        top = clamp01(Math.min(1 - act.origin.height, top));
      }
      setMasks(act.snapshot.map(m => (m.id === act.id ? { ...m, left, top } : m)));
      return;
    }

    if (act.type === 'resize') {
      const { xs, ys } = snapTargets(act.id);
      const sx = snapEnabled ? snapValue(pt.x, xs) : pt.x;
      const sy = snapEnabled ? snapValue(pt.y, ys) : pt.y;
      let left = act.origin.left;
      let top = act.origin.top;
      let right = act.origin.left + act.origin.width;
      let bottom = act.origin.top + act.origin.height;
      if (act.handle.includes('w')) left = Math.min(right - MIN_MASK_SIZE, sx);
      if (act.handle.includes('e')) right = Math.max(left + MIN_MASK_SIZE, sx);
      if (act.handle.includes('n')) top = Math.min(bottom - MIN_MASK_SIZE, sy);
      if (act.handle.includes('s')) bottom = Math.max(top + MIN_MASK_SIZE, sy);
      left = clamp01(left);
      top = clamp01(top);
      right = clamp01(right);
      bottom = clamp01(bottom);
      setMasks(act.snapshot.map(m => (m.id === act.id ? { ...m, left, top, width: right - left, height: bottom - top } : m)));
    }
  };

  const onViewportPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    const act = interaction.current;
    const activeDraft = draftMaskRef.current;
    if (act?.type === 'draw' && activeDraft) {
      if (activeDraft.width >= MIN_MASK_SIZE && activeDraft.height >= MIN_MASK_SIZE) {
        commitMasks([...masks, activeDraft]);
        setSelectedId(activeDraft.id);
      }
      updateDraft(undefined);
    } else if (act?.type === 'move' || act?.type === 'resize') {
      const prev = act.snapshot.find(m => m.id === act.id);
      const curr = masks.find(m => m.id === act.id);
      if (prev && curr && (prev.left !== curr.left || prev.top !== curr.top ||
          prev.width !== curr.width || prev.height !== curr.height)) {
        setUndoStack(stack => [...stack.slice(-39), act.snapshot]);
        setRedoStack([]);
      }
    }
    if (pointers.current.size === 0) {
      interaction.current = undefined;
    }
  };

  const selectedMask = masks.find(m => m.id === selectedId);
  // Keep rect, ellipse, AND polygon masks faithfully!
  const savableMasks = masks.filter(m =>
    m.shape === 'rect' || m.shape === 'ellipse' || (m.shape === 'polygon' && m.points && m.points.length >= 3),
  );
  const changedFieldsMap = useMemo(() => {
    const out: Record<string, string> = {};
    for (const name of optionalFieldNames) {
      const val = fieldDraft[name] ?? '';
      if (val !== (initialFields?.[name] ?? '')) out[name] = val;
    }
    return out;
  }, [optionalFieldNames, fieldDraft, initialFields]);
  const tagsChanged = initialTags !== undefined && !areTagSetsEqual(tags, initialTags);
  const validSave = (mode === 'edit' || Boolean(attachedImage)) &&
    (savableMasks.length > 0 || (mode === 'edit' && (Object.keys(changedFieldsMap).length > 0 || tagsChanged))) &&
    Boolean(imgUrl || (mode === 'edit' && (Object.keys(changedFieldsMap).length > 0 || tagsChanged)));

  const handleSave = async () => {
    setError('');
    if (!validSave) {
      setError('أرفق صورة وأضف قناعاً واحداً على الأقل.');
      return;
    }
    setSaving(true);
    try {
      const dims = resolvedDims ?? { width: 1000, height: 1000 };
      let occlusion = '';
      let ordinals: string[] = [];
      let maskSvg: string | undefined;
      let maskMedia: LocalMedia | undefined;
      const targetMaskField = maskFieldName ??
        (effectiveKind === 'io-one-by-one' ? 'I0' : effectiveKind === 'legacy-io-enhanced' ? 'Question Mask' : 'Occlusion');

      if (effectiveKind === 'io-one-by-one') {
        const rects = ioMasksToClosetRects(savableMasks, dims.width, dims.height);
        occlusion = serializeIoOneByOne(rects);
        ordinals = [...new Set(rects.map(r => String(r.ordinal)))];
      } else if (effectiveKind === 'legacy-io-enhanced') {
        maskSvg = serializeLegacyIoSvgMasks(savableMasks, dims.width, dims.height, { activeOrdinal, mode: 'question' });
        maskMedia = await prepareSvgAttachment(maskSvg);
        occlusion = maskSvg;
        ordinals = nativeIoOrdinals(savableMasks);
      } else {
        occlusion = serializeNativeIo(savableMasks, hideAll);
        ordinals = nativeIoOrdinals(savableMasks);
      }

      if (!occlusion && Object.keys(changedFieldsMap).length === 0 && !tagsChanged) {
        setError('الأقنعة المضافة غير صالحة.');
        return;
      }

      const normalizedTags = normalizeAnkiTags(tags);
      await onSave({
        deckId,
        image: attachedImage,
        occlusion,
        hideAllGuessOne: hideAll,
        fields: fieldDraft,
        changedFields: changedFieldsMap,
        ordinals,
        tags: normalizedTags,
        maskSvg,
        maskMedia,
        maskFieldName: targetMaskField,
        extraMedia: extraMedia.length > 0 ? extraMedia : undefined,
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'تعذّر حفظ بطاقة إخفاء الصور.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="eq-anki-editor space-y-3" data-testid="anki-io-editor" data-io-kind={effectiveKind}>
      {mode === 'create' && (
        <div className="grid gap-3 sm:grid-cols-2">
          {decks && decks.length > 0 && (
            <label className="grid gap-1 text-sm font-medium">
              المجموعة
              <select className={fieldInput} value={deckId ?? ''} data-testid="anki-io-deck-select"
                onChange={e => setDeckId(Number(e.target.value))}>
                {decks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
              </select>
            </label>
          )}
          <label className="grid gap-1 text-sm font-medium">
            صورة المخطط (أو الصق من الحافظة)
            <input type="file" accept="image/*" className={fieldInput} data-testid="anki-io-file-input"
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void attachFile(file);
              }} />
          </label>
        </div>
      )}

      {imgError && <p role="alert" className="text-sm text-red-700">{imgError}</p>}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--eq-border)] bg-[var(--eq-surface-warm)] p-2">
        <button type="button" className={tool === 'select' ? btnActive : btn} data-testid="anki-io-tool-select"
          onClick={() => setTool('select')} title="تحديد (V)">
          <MousePointer2 className="w-3.5 h-3.5" aria-hidden="true" /> تحديد
        </button>
        <button type="button" className={tool === 'rect' ? btnActive : btn} data-testid="anki-io-tool-rect"
          onClick={() => setTool('rect')} title="مستطيل (R)">
          <Square className="w-3.5 h-3.5" aria-hidden="true" /> مستطيل
        </button>
        <button type="button" className={tool === 'ellipse' ? btnActive : btn} data-testid="anki-io-tool-ellipse"
          onClick={() => setTool('ellipse')} title="بيضاوي (O)">
          <Circle className="w-3.5 h-3.5" aria-hidden="true" /> بيضاوي
        </button>
        <button type="button" className={tool === 'pan' ? btnActive : btn} data-testid="anki-io-tool-pan"
          onClick={() => setTool('pan')} title="تحريك (H)">
          <Hand className="w-3.5 h-3.5" aria-hidden="true" /> تحريك
        </button>

        <span className="mx-1 h-5 w-px bg-[var(--eq-border)]" aria-hidden="true" />

        <button type="button" className={btn} data-testid="anki-io-undo" disabled={!undoStack.length} onClick={undo} title="تراجع (Ctrl+Z)">
          <Undo2 className="w-3.5 h-3.5" aria-hidden="true" /> تراجع
        </button>
        <button type="button" className={btn} data-testid="anki-io-redo" disabled={!redoStack.length} onClick={redo} title="إعادة (Ctrl+Shift+Z)">
          <Redo2 className="w-3.5 h-3.5" aria-hidden="true" /> إعادة
        </button>
        <button type="button" className={btn} data-testid="anki-io-delete" disabled={!selectedId} onClick={deleteSelected} title="حذف (Delete)">
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> حذف
        </button>
        <button type="button" className={snapEnabled ? btnActive : btn} data-testid="anki-io-snap"
          aria-pressed={snapEnabled} onClick={() => setSnapEnabled(v => !v)}>
          <Magnet className="w-3.5 h-3.5" aria-hidden="true" /> محاذاة
        </button>

        <span className="mx-1 h-5 w-px bg-[var(--eq-border)]" aria-hidden="true" />

        <div className="flex items-center gap-1" dir="ltr">
          <button type="button" className={btn} aria-label="تصغير" disabled={zoom <= 1}
            onClick={() => {
              const next = Math.max(1, Math.round((zoom / 1.25) * 100) / 100);
              setZoom(next);
              if (next === 1) setPan({ x: 0, y: 0 });
            }}>
            <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <span className="min-w-10 text-center text-xs font-medium">{Math.round(zoom * 100)}%</span>
          <button type="button" className={btn} aria-label="تكبير" disabled={zoom >= 5}
            onClick={() => setZoom(z => Math.min(5, Math.round(z * 1.25 * 100) / 100))}>
            <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button type="button" className={btn} aria-label="إعادة ضبط التكبير" disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
            onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Group picker & hide mode */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="مجموعات الأقنعة">
          <span className="text-xs font-medium text-[var(--eq-ink-secondary)]">المجموعة:</span>
          {ordinalsList.map(ord => (
            <button key={ord} type="button" data-testid={`anki-io-group-${ord}`}
              className={activeOrdinal === ord ? btnActive : btn}
              onClick={() => assignGroup(ord)} dir="ltr">
              c{ord}
            </button>
          ))}
          <button type="button" className={btn} data-testid="anki-io-new-group" onClick={addNewGroup}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> مجموعة جديدة
          </button>
        </div>
        {effectiveKind === 'native' && (
          <button type="button" className={hideAll ? btnActive : btn} data-testid="anki-io-hide-mode"
            aria-pressed={hideAll} onClick={() => setHideAll(v => !v)}>
            {hideAll ? 'إخفاء الكل وتخمين واحد' : 'إخفاء واحد وتخمين واحد'}
          </button>
        )}
      </div>

      {/* Canvas Viewport */}
      <div
        ref={viewportRef}
        dir="ltr"
        className="relative overflow-hidden rounded-xl border border-[var(--eq-border)] bg-[var(--eq-surface-warm)] touch-none select-none"
        style={{ minHeight: 220, cursor: tool === 'pan' ? 'grab' : tool === 'select' ? 'default' : 'crosshair' }}
        data-testid="anki-io-editor-viewport"
        onPointerDown={onViewportPointerDown}
        onPointerMove={onViewportPointerMove}
        onPointerUp={onViewportPointerUp}
        onPointerCancel={onViewportPointerUp}
      >
        {imgUrl ? (
          <div className="flex justify-center" style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'top center',
          }}>
            <div className="relative inline-block max-w-full leading-none">
              <img
                ref={imgRef}
                src={imgUrl}
                alt="صورة للتعديل"
                draggable={false}
                onLoad={e => {
                  const el = e.currentTarget;
                  if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                    setImgDims({ width: el.naturalWidth, height: el.naturalHeight });
                  }
                }}
                className="block h-auto max-h-[60vh] max-w-full select-none"
              />
              <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none"
                data-testid="anki-io-editor-svg">
                {[...masks, ...(draftMask ? [draftMask] : [])].map(mask => {
                  const isSelected = mask.id === selectedId;
                  const fill = mask.ordinal === activeOrdinal ? 'rgba(255, 139, 128, 0.72)' : 'rgba(255, 254, 186, 0.78)';
                  const stroke = isSelected ? '#b03626' : '#30291e';
                  const sw = isSelected ? 3 : 1.75;
                  const props = {
                    fill, stroke, strokeWidth: sw, vectorEffect: 'non-scaling-stroke' as const,
                    style: { cursor: tool === 'select' ? 'move' : 'inherit' },
                    'data-mask-id': mask.id,
                    'data-mask-ordinal': mask.ordinal,
                    'data-mask-shape': mask.shape,
                    onPointerDown: (e: React.PointerEvent<SVGElement>) => onMaskPointerDown(e, mask),
                  };
                  if (mask.shape === 'ellipse') {
                    return <ellipse key={mask.id} cx={mask.left + mask.width / 2} cy={mask.top + mask.height / 2}
                      rx={mask.width / 2} ry={mask.height / 2} {...props} />;
                  }
                  if (mask.shape === 'polygon' && mask.points) {
                    return <polygon key={mask.id} points={mask.points.map(([x, y]) => `${x},${y}`).join(' ')} {...props} />;
                  }
                  return <rect key={mask.id} x={mask.left} y={mask.top} width={mask.width} height={mask.height} {...props} />;
                })}

                {selectedMask && selectedMask.shape !== 'polygon' && HANDLES.map(h => (
                  <g key={h.id}>
                    <circle
                      cx={h.x(selectedMask)}
                      cy={h.y(selectedMask)}
                      r={0.018}
                      fill="transparent"
                      style={{ cursor: h.cursor }}
                      onPointerDown={e => onHandlePointerDown(e, selectedMask, h.id)}
                    />
                    <circle
                      cx={h.x(selectedMask)}
                      cy={h.y(selectedMask)}
                      r={0.009}
                      fill="#ffffff"
                      stroke="#b03626"
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                      pointerEvents="none"
                    />
                  </g>
                ))}
              </svg>
              {/* Crisp non-distorted cN badges */}
              <div className="pointer-events-none absolute inset-0">
                {masks.map(mask => (
                  <span key={mask.id} dir="ltr"
                    className={`absolute rounded px-1 py-0.5 text-[10px] font-bold leading-none ${
                      mask.id === selectedId ? 'bg-[#b03626] text-white' : 'bg-[#292524]/85 text-white'
                    }`}
                    style={{ left: `${mask.left * 100}%`, top: `${mask.top * 100}%` }}>
                    c{mask.ordinal}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex min-h-[220px] items-center justify-center p-6 text-center text-sm text-[var(--eq-ink-secondary)]">
            اختر صورة أو الصقها هنا لبدء رسم الأقنعة
          </div>
        )}
      </div>

      {/* Optional rich text fields */}
      {optionalFieldNames.length > 0 && (
        <div className="grid gap-3">
          {optionalFieldNames.map(name => (
            <div key={name} className="grid gap-1 text-sm font-medium">
              <span dir="auto">{name}</span>
              <AnkiRichTextEditor
                testId={`anki-io-field-${name}`}
                value={fieldDraft[name] ?? ''}
                disabled={saving}
                rows={2}
                minHeight={72}
                showClozeTools={false}
                readCardMedia={media}
                onAddMedia={item => {
                  setExtraMedia(curr => curr.some(m => m.id === item.id) ? curr : [...curr, item]);
                }}
                onError={setError}
                onChange={nextHtml => setFieldDraft(curr => ({ ...curr, [name]: nextHtml }))}
              />
            </div>
          ))}
        </div>
      )}

      <AnkiTagInput
        tags={tags}
        onChange={setTags}
        availableTags={availableTags}
        disabled={saving}
        testIdPrefix="anki-io-tags"
      />

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-[var(--eq-ink-secondary)]" data-testid="anki-io-summary">
          الأقنعة: {savableMasks.length} · البطاقات: {effectiveKind === 'io-one-by-one' ? Math.max(savableMasks.length > 0 ? 1 : 0, nativeIoOrdinals(savableMasks).length) : nativeIoOrdinals(savableMasks).length}
        </span>
        <div className="flex gap-2">
          {onCancel && (
            <button type="button" className={btn} disabled={saving} onClick={onCancel}>إلغاء</button>
          )}
          <button type="button" className={btnActive} data-testid="anki-io-save-btn"
            disabled={saving || !validSave} onClick={() => void handleSave()}>
            {saving ? 'جارٍ الحفظ…' : mode === 'create' ? 'إضافة إلى قائمة المزامنة' : 'حفظ التعديل'}
          </button>
        </div>
      </div>
    </div>
  );
}
