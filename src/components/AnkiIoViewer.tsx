import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, Minus, Plus, RotateCcw } from 'lucide-react';
import type { AmbossRecognizedPhrase, RichAnkiCard } from '../types/anki';
import type { AmbossSelectionPayload, AnkiAmbossFrameConfig } from './AnkiRichCard';
import {
  extractIoImageName,
  parseClosetIoOneByOne,
  parseLegacyIoSvgMasks,
  parseNativeIo,
  parseSvgViewBox,
  type ParsedLegacyIoSvg,
  type ParsedNativeIo,
} from '../lib/ankiIo';
import type { CardResourceItem } from './anki/AnkiResourceTabs';
import { ankiResourceHasMedia, isResourceFieldHidden } from '../lib/ankiResourceFields';

type ReadMedia = (name: string) => Promise<Blob | undefined>;
export interface AnkiIoAmbossFrameProps {
  amboss?: AnkiAmbossFrameConfig;
  onAmbossSelect?: (payload: AmbossSelectionPayload) => void;
  onAmbossHoverLeave?: () => void;
  onAmbossDismiss?: (doc?: Document | null) => void;
  onAmbossOutsideClick?: () => void;
  onAmbossEscape?: () => boolean;
  onAmbossCycle?: (direction: 'next' | 'prev') => boolean;
  registerFrame?: (frameId: string, iframe: HTMLIFrameElement | null, phraseLookup?: Map<HTMLElement, AmbossRecognizedPhrase>) => void;
  lastTouchAtRef?: React.MutableRefObject<number>;
}
type FrameComponent = React.ComponentType<{
  markup: string; css: string; dark: boolean; media: ReadMedia;
  covered: number; hideMasks: boolean; requireImage: boolean; onReady: (ready: boolean) => void;
  frameId?: string;
  isQuestionSide?: boolean;
  isActive?: boolean;
  surfaceBg?: string;
} & AnkiIoAmbossFrameProps>;
type ResourceTabsComponent = React.ComponentType<{
  resources: CardResourceItem[];
  resetKey: string;
  css: string;
  dark: boolean;
  media: ReadMedia;
  isActive?: boolean;
  surfaceBg?: string;
} & AnkiIoAmbossFrameProps>;

const floatingIconBtn = 'eq-anki-io-icon';
const floatingActionPill = 'eq-anki-io-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold cursor-pointer transition-opacity hover:opacity-95 disabled:opacity-45 disabled:cursor-default whitespace-nowrap';

export const isEditableTarget = (target: EventTarget | null) => {
  if (typeof document !== 'undefined' && document.querySelector('dialog[open], [role="dialog"]')) return true;
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  if (target.closest('dialog, [role="dialog"]')) return true;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (target as HTMLElement).isContentEditable;
};

const LEGACY_IO_RESOURCE_FIELDS: readonly [string, string][] = [
  ['io-remarks', 'Remarks'],
  ['io-sources', 'Sources'],
  ['io-extra-1', 'Extra 1'],
  ['io-extra-2', 'Extra 2'],
  ['io-footer', 'Footer'],
  ['io-comments', 'Comments'],
  ['io-extra', 'Extra'],
  ['io-personal', 'Personal Notes'],
  ['io-missed', 'Missed Questions'],
];

export function resolveLegacyIoResources(
  fields: Record<string, string>,
  hiddenResourceFields?: readonly string[],
): CardResourceItem[] {
  return LEGACY_IO_RESOURCE_FIELDS
    .filter(([, name]) => Boolean(fields[name]?.trim()) && !isResourceFieldHidden(name, hiddenResourceFields))
    .map(([id, name]) => ({
      id,
      name,
      hasMedia: ankiResourceHasMedia(fields[name] ?? ''),
      html: '<div class="ht-resource-panel-content" dir="auto">' + fields[name] + '</div>',
    }));
}

export function computeIoTargetIndices(
  parsed: ParsedNativeIo | undefined,
  ordinal: number,
  isLegacyIo: boolean,
): number[] {
  if (!parsed) return [];
  const exact = parsed.masks.flatMap((mask, index) => mask.ordinal === ordinal ? [index] : []);
  if (exact.length > 0 || !isLegacyIo) return exact;
  const fallback = parsed.masks.flatMap((mask, index) => mask.ordinal === 1 ? [index] : []);
  return fallback.length > 0 ? fallback : parsed.masks.map((_, index) => index);
}

export function AnkiIoViewer({
  card, revealed, media, dark, onReady, onReveal, TextFrame, ResourceTabs, headerShownInTopBar, isActive = true,
  hiddenResourceFields, ambossFrameProps,
}: {
  card: RichAnkiCard;
  revealed: boolean;
  media: ReadMedia;
  dark: boolean;
  onReady: (ready: boolean) => void;
  onReveal?: () => void;
  TextFrame: FrameComponent;
  ResourceTabs?: ResourceTabsComponent;
  headerShownInTopBar?: boolean;
  isActive?: boolean;
  hiddenResourceFields?: readonly string[];
  ambossFrameProps?: AnkiIoAmbossFrameProps;
}) {
  const isOneByOne = card.mode === 'io-one-by-one';
  const imageName = useMemo(() => extractIoImageName(card.fields.Image), [card.fields.Image]);
  const nativeIo = useMemo(
    () => (isOneByOne ? undefined : parseNativeIo(card.fields.Occlusion, card.question)),
    [isOneByOne, card.fields.Occlusion, card.question],
  );
  const closetRects = useMemo(
    () => (isOneByOne ? parseClosetIoOneByOne(card.fields.I0) : []),
    [isOneByOne, card.fields.I0],
  );
  const legacyQuestionMask = card.legacyIo?.questionMaskName;
  const legacyOriginalMask = card.legacyIo?.originalMaskName;
  const isLegacyIo = !isOneByOne && !nativeIo && Boolean(legacyQuestionMask || legacyOriginalMask);
  const legacyMaskKey = isLegacyIo ? `${legacyQuestionMask ?? ''}|${legacyOriginalMask ?? ''}` : '';

  const [imgUrl, setImgUrl] = useState<string>();
  const [imgSize, setImgSize] = useState<{ width: number; height: number }>();
  const [svgFallback, setSvgFallback] = useState<{ width: number; height: number }>();
  const [imgFailed, setImgFailed] = useState(false);
  const [legacyState, setLegacyState] = useState<{
    key: string;
    status: 'loading' | 'loaded' | 'failed';
    parsed?: ParsedLegacyIoSvg;
  }>({ key: '', status: 'loading' });

  const [hideMasks, setHideMasks] = useState(false);
  const [revealedSteps, setRevealedSteps] = useState<Set<number>>(() => new Set());
  const [revealedCloset, setRevealedCloset] = useState<Set<number>>(() => new Set());
  const [reclosedNative, setReclosedNative] = useState<Set<number>>(() => new Set());
  const [peekedInactive, setPeekedInactive] = useState<Set<number>>(() => new Set());

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startDist: number; startZoom: number; startMid: { x: number; y: number }; startPan: { x: number; y: number };
    moved: boolean; singleStart?: { x: number; y: number };
  }>(undefined);

  useEffect(() => {
    setHideMasks(false);
    setRevealedSteps(new Set());
    setRevealedCloset(new Set());
    setReclosedNative(new Set());
    setPeekedInactive(new Set());
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [card.fields.Occlusion, card.fields.I0, legacyQuestionMask, legacyOriginalMask, card.ordinal, imageName]);

  useEffect(() => {
    if (!isLegacyIo) return;
    let canceled = false;
    setLegacyState({ key: legacyMaskKey, status: 'loading' });
    const candidates = [legacyQuestionMask, legacyOriginalMask]
      .filter((name, idx, arr): name is string => Boolean(name) && arr.indexOf(name) === idx);
    void (async () => {
      for (const maskName of candidates) {
        const blob = await media(maskName);
        if (canceled) return;
        if (!blob) continue;
        const svgText = await blob.text();
        if (canceled) return;
        const parsed = parseLegacyIoSvgMasks(svgText);
        if (parsed && parsed.masks.length > 0) {
          setLegacyState({ key: legacyMaskKey, status: 'loaded', parsed });
          return;
        }
      }
      if (!canceled) {
        setLegacyState({ key: legacyMaskKey, status: 'failed' });
      }
    })().catch(() => {
      if (!canceled) {
        setLegacyState({ key: legacyMaskKey, status: 'failed' });
      }
    });
    return () => {
      canceled = true;
    };
  }, [isLegacyIo, legacyMaskKey, legacyQuestionMask, legacyOriginalMask, media]);

  useEffect(() => {
    let canceled = false;
    let objectUrl: string | undefined;
    setImgUrl(undefined);
    setImgSize(undefined);
    setSvgFallback(undefined);
    setImgFailed(false);
    if (!imageName) {
      setImgFailed(true);
      onReady(false);
      return;
    }
    void media(imageName).then(async blob => {
      if (canceled) return;
      if (!blob) {
        setImgFailed(true);
        onReady(false);
        return;
      }
      if (blob.type === 'image/svg+xml' || /\.svg$/i.test(imageName)) {
        try {
          const text = await blob.text();
          if (!canceled) setSvgFallback(parseSvgViewBox(text));
        } catch { /* rely on img.naturalWidth */ }
      }
      if (canceled) return;
      objectUrl = URL.createObjectURL(blob);
      setImgUrl(objectUrl);
    }).catch(() => {
      if (!canceled) {
        setImgFailed(true);
        onReady(false);
      }
    });
    return () => {
      canceled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageName, media, onReady]);

  const legacyParsed = isLegacyIo && legacyState.key === legacyMaskKey && legacyState.status === 'loaded'
    ? legacyState.parsed
    : undefined;
  const legacyFailed = isLegacyIo && legacyState.key === legacyMaskKey && legacyState.status === 'failed';
  const isLegacyLoading = isLegacyIo && !legacyParsed && !legacyFailed;
  const legacyNativeIo = useMemo<ParsedNativeIo | undefined>(
    () => (legacyParsed ? { masks: legacyParsed.masks, occludeInactive: true, source: 'field' } : undefined),
    [legacyParsed],
  );
  const activeIo = isOneByOne ? undefined : (nativeIo ?? legacyNativeIo);

  const targetIndices = useMemo(
    () => computeIoTargetIndices(activeIo, card.ordinal, isLegacyIo),
    [activeIo, card.ordinal, isLegacyIo],
  );

  const masksValid = isOneByOne
    ? closetRects.length > 0
    : isLegacyIo
      ? Boolean(legacyParsed && legacyParsed.masks.length > 0 && targetIndices.length > 0)
      : Boolean(nativeIo && targetIndices.length > 0);
  const resolvedDims = useMemo(() => {
    if (isOneByOne && svgFallback) return svgFallback;
    if (imgSize && imgSize.width > 0 && imgSize.height > 0) return imgSize;
    return svgFallback ?? (legacyParsed ? { width: legacyParsed.width, height: legacyParsed.height } : undefined);
  }, [isOneByOne, svgFallback, imgSize, legacyParsed]);

  useEffect(() => {
    if (imgFailed || isLegacyLoading || !masksValid) {
      onReady(false);
      return;
    }
    if (imgUrl && imgSize && imgSize.width > 0 && imgSize.height > 0) {
      onReady(true);
    }
  }, [imgFailed, isLegacyLoading, masksValid, imgUrl, imgSize, revealed, onReady]);

  const revealNextCloset = () => {
    setRevealedCloset(prev => {
      const nextIndex = closetRects.findIndex((_, idx) => !prev.has(idx));
      if (nextIndex === -1) return prev;
      const next = new Set(prev);
      next.add(nextIndex);
      return next;
    });
  };

  const toggleAllCloset = () => {
    setRevealedCloset(prev => prev.size < closetRects.length ? new Set(closetRects.map((_, i) => i)) : new Set());
  };

  const revealNextNativeStep = () => {
    setRevealedSteps(prev => {
      const nextIdx = targetIndices.find(i => !prev.has(i));
      if (nextIdx === undefined) return prev;
      const next = new Set(prev);
      next.add(nextIdx);
      return next;
    });
  };

  useEffect(() => {
    if (!isActive || !revealed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === 'g') {
        event.preventDefault();
        if (isOneByOne) toggleAllCloset();
        else setHideMasks(v => !v);
      } else if (key === 'n') {
        if (isOneByOne) {
          event.preventDefault();
          revealNextCloset();
        } else if (card.oneByOne) {
          event.preventDefault();
          revealNextNativeStep();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const clampZoom = (z: number) => Math.min(5, Math.max(1, Math.round(z * 100) / 100));
  const changeZoom = (nextZoom: number) => {
    const clamped = clampZoom(nextZoom);
    if (clamped === 1) setPan({ x: 0, y: 0 });
    setZoom(clamped);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        startDist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
        startZoom: zoom,
        startMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        startPan: { ...pan },
        moved: true,
      };
    } else if (pointers.current.size === 1) {
      gesture.current = {
        startDist: 0,
        startZoom: zoom,
        startMid: { x: event.clientX, y: event.clientY },
        startPan: { ...pan },
        moved: false,
        singleStart: { x: event.clientX, y: event.clientY },
      };
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    if (!g) return;
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const nextZoom = clampZoom(g.startZoom * (dist / g.startDist));
      setZoom(nextZoom);
      setPan(nextZoom === 1 ? { x: 0, y: 0 } : {
        x: g.startPan.x + (mid.x - g.startMid.x),
        y: g.startPan.y + (mid.y - g.startMid.y),
      });
      g.moved = true;
    } else if (pointers.current.size === 1 && g.singleStart) {
      const dx = event.clientX - g.singleStart.x;
      const dy = event.clientY - g.singleStart.y;
      if (zoom > 1 && Math.hypot(dx, dy) > 10) {
        g.moved = true;
      }
      if (zoom > 1 && g.moved) {
        setPan({ x: g.startPan.x + dx, y: g.startPan.y + dy });
      }
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) {
      setTimeout(() => { gesture.current = undefined; }, 0);
    }
  };

  const headerHtml = card.fields.Header?.trim()
    ? '<div class="ht-io-header" dir="auto">' + card.fields.Header + '</div>'
    : '';

  const backExtraHtml = useMemo(() => {
    if (!revealed || isOneByOne) return '';
    return card.fields['Back Extra']?.trim()
      ? '<div class="extra" dir="auto">' + card.fields['Back Extra'] + '</div>'
      : '';
  }, [revealed, isOneByOne, card.fields]);

  const backResources = useMemo<CardResourceItem[]>(() => {
    if (!revealed) return [];
    if (isOneByOne) {
      const sections: [string, string, string | undefined][] = [
        ['io-extra', 'Extra', card.fields.Extra],
        ['io-personal', 'Personal Notes', card.fields['Personal Notes']],
        ['io-missed', 'Missed Questions', card.fields['Missed Questions']],
      ];
      return sections
        .filter(([, name, value]) => Boolean(value?.trim()) && !isResourceFieldHidden(name, hiddenResourceFields))
        .map(([id, name, value]) => ({
          id,
          name,
          hasMedia: ankiResourceHasMedia(value ?? ''),
          html: '<div class="ht-resource-panel-content" dir="auto">' + value + '</div>',
        }));
    }
    if (isLegacyIo) {
      return resolveLegacyIoResources(card.fields, hiddenResourceFields);
    }
    if (card.fields.Comments?.trim() && !isResourceFieldHidden('Comments', hiddenResourceFields)) {
      return [{
        id: 'io-comments',
        name: 'Comments',
        hasMedia: ankiResourceHasMedia(card.fields.Comments),
        html: '<div class="ht-resource-panel-content" dir="auto">' + card.fields.Comments + '</div>',
      }];
    }
    return [];
  }, [revealed, isOneByOne, isLegacyIo, card.fields, hiddenResourceFields]);

  const viewBox = isOneByOne
    ? `0 0 ${resolvedDims?.width ?? 1} ${resolvedDims?.height ?? 1}`
    : '0 0 1 1';

  const noopReady = useRef(() => {});
  const [viewportBox, setViewportBox] = useState<{ width: number; height: number }>();

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportBox({ width: rect.width, height: rect.height });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [revealed, masksValid]);

  const fittedStage = useMemo(() => {
    if (!resolvedDims || !viewportBox) return undefined;
    const isLarge = typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;
    const padX = isLarge ? 44 : 24;
    const padY = isLarge ? 104 : 92;
    const availW = Math.max(80, viewportBox.width - padX);
    const availH = Math.max(80, viewportBox.height - padY);
    const scale = Math.min(availW / resolvedDims.width, availH / resolvedDims.height);
    if (!Number.isFinite(scale) || scale <= 0) return undefined;
    return {
      width: Math.max(1, Math.floor(resolvedDims.width * scale)),
      height: Math.max(1, Math.floor(resolvedDims.height * scale)),
    };
  }, [resolvedDims, viewportBox]);

  const hasSideContent = revealed && (Boolean(backExtraHtml) || (Boolean(ResourceTabs) && backResources.length > 0));

  if (!masksValid && !isLegacyLoading) {
    return <p role="status">يحتاج قالب البطاقة إلى تطبيق أنكي لعرضه.</p>;
  }

  return (
    <div
      className={hasSideContent ? 'eq-anki-io eq-anki-io-split' : 'eq-anki-io'}
      data-testid="anki-rich-card"
      data-anki-mode={card.mode}
      data-io-source={isLegacyIo ? 'legacy-io-enhanced' : isOneByOne ? 'io-one-by-one' : 'native'}
    >
      {/* Primary Column (60% on reveal, centered full width on front) */}
      <div
        className="eq-anki-io-canvas"
      >
        {headerHtml && !headerShownInTopBar && (
          <div className="shrink-0 mb-2">
            <TextFrame markup={headerHtml} css={card.css} dark={dark} media={media}
              covered={0} hideMasks={false} requireImage={false} onReady={noopReady.current}
              frameId="header" isQuestionSide={!revealed} isActive={isActive}
              surfaceBg={dark ? '#2b2c2b' : '#FFFFFF'} {...ambossFrameProps} />
          </div>
        )}

        <div
          ref={viewportRef}
          dir="ltr"
          className={`eq-anki-io-frame relative w-full min-w-0 overflow-hidden rounded-2xl select-none ${zoom > 1 ? 'touch-none' : 'touch-pan-x touch-pan-y'}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* Floating Zoom Controls Pill (Top-Left inside image frame) */}
          <div
            className="eq-anki-io-pill absolute top-2.5 left-2.5 sm:top-3 sm:left-3 z-10 inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 sm:py-1"
            dir="ltr"
            onPointerDown={event => event.stopPropagation()}
            onClick={event => event.stopPropagation()}
          >
            <button type="button" className={floatingIconBtn} data-testid="anki-io-zoom-out"
              aria-label="تصغير الصورة" disabled={zoom <= 1} onClick={() => changeZoom(zoom / 1.35)}>
              <Minus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <span className="min-w-10 sm:min-w-11 text-center text-[11px] sm:text-xs font-semibold tabular-nums" data-testid="anki-io-zoom-level">
              {Math.round(zoom * 100)}%
            </span>
            <button type="button" className={floatingIconBtn} data-testid="anki-io-zoom-in"
              aria-label="تكبير الصورة" disabled={zoom >= 5} onClick={() => changeZoom(zoom * 1.35)}>
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button type="button" className={floatingIconBtn} data-testid="anki-io-zoom-reset"
              aria-label="إعادة ضبط الحجم" disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
              onClick={() => changeZoom(1)}>
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Floating Progress Badge for IO-one by one (Top-Right inside image frame) */}
          {isOneByOne && (
            <div
              dir="rtl"
              className="eq-anki-io-pill absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10 inline-flex items-center rounded-full px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-semibold tabular-nums"
              data-testid="anki-io-closet-progress"
              onPointerDown={event => event.stopPropagation()}
            >
              مكشوف: {revealedCloset.size} / {closetRects.length}
            </div>
          )}

          {/* Floating Mask Toggle Pill(s) (Bottom-Right inside image frame) */}
          {revealed && isOneByOne && (
            <div
              dir="rtl"
              className="absolute bottom-2.5 right-2.5 sm:bottom-3 sm:right-3 z-10 flex flex-wrap items-center justify-end gap-1.5"
              onPointerDown={event => event.stopPropagation()}
              onClick={event => event.stopPropagation()}
            >
              <button type="button" className={floatingActionPill} data-testid="anki-io-reveal-next"
                disabled={revealedCloset.size >= closetRects.length} onClick={revealNextCloset}>
                إظهار القناع التالي
              </button>
              <button type="button" className={floatingActionPill} data-testid="anki-io-toggle-all"
                onClick={toggleAllCloset}>
                {revealedCloset.size < closetRects.length ? (
                  <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{revealedCloset.size < closetRects.length ? 'إظهار الكل' : 'إخفاء الكل'}</span>
              </button>
            </div>
          )}

          {revealed && !isOneByOne && (
            <div
              dir="rtl"
              className="absolute bottom-2.5 right-2.5 sm:bottom-3 sm:right-3 z-10 flex flex-wrap items-center justify-end gap-1.5"
              onPointerDown={event => event.stopPropagation()}
              onClick={event => event.stopPropagation()}
            >
              {card.oneByOne && targetIndices.length > 0 && (
                <button type="button" className={floatingActionPill} data-testid="anki-io-reveal-next"
                  disabled={revealedSteps.size >= targetIndices.length} onClick={revealNextNativeStep}>
                  إظهار القناع التالي
                </button>
              )}
              <button
                type="button"
                className={floatingActionPill}
                data-testid="anki-io-toggle-masks"
                aria-label="إظهار أو إخفاء الأقنعة"
                aria-pressed={hideMasks}
                onClick={() => setHideMasks(v => !v)}
              >
                {hideMasks ? (
                  <Eye className="w-3.5 h-3.5 shrink-0 text-[var(--eq-accent)]" aria-hidden="true" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 shrink-0 text-[var(--eq-accent)]" aria-hidden="true" />
                )}
                <span>{hideMasks ? 'إظهار الأقنعة' : 'إخفاء الأقنعة'}</span>
              </button>
            </div>
          )}

          {imgFailed ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <p role="alert" dir="rtl" className="p-4 text-sm">الصورة غير محفوظة محلياً لهذه البطاقة.</p>
            </div>
          ) : imgUrl ? (
            <div
              className="absolute inset-0 flex items-center justify-center"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: 'center center',
              }}
            >
              <div
                className="relative inline-block leading-none"
                style={fittedStage ? { width: fittedStage.width, height: fittedStage.height } : undefined}
                data-testid="anki-io-stage"
              >
                <img
                  src={imgUrl}
                  alt="صورة بطاقة إخفاء الصور"
                  draggable={false}
                  className={
                    fittedStage
                      ? 'block h-full w-full object-contain select-none rounded-xl shadow-[0_1px_6px_rgba(28,25,23,0.06)]'
                      : 'block h-auto max-h-[30vh] lg:max-h-full max-w-full object-contain select-none rounded-xl'
                  }
                  data-testid="anki-io-image"
                  onLoad={event => {
                    const el = event.currentTarget;
                    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                      setImgSize({ width: el.naturalWidth, height: el.naturalHeight });
                    } else {
                      setImgFailed(true);
                    }
                  }}
                  onError={() => {
                    setImgFailed(true);
                    onReady(false);
                  }}
                />
                {imgSize && (
                  <svg
                    className="pointer-events-auto absolute inset-0 h-full w-full"
                    viewBox={viewBox}
                    preserveAspectRatio="none"
                    data-testid="anki-io-overlay"
                  >
                    {isOneByOne ? closetRects.map((rect, index) => {
                      const isRevealedRect = revealedCloset.has(index);
                      const isFirstPending = !isRevealedRect && closetRects.findIndex((_, i) => !revealedCloset.has(i)) === index;
                      return (
                        <rect
                          key={rect.id}
                          x={rect.x}
                          y={rect.y}
                          width={rect.width}
                          height={rect.height}
                          fill={isRevealedRect ? 'rgba(176, 54, 38, 0.06)' : isFirstPending ? '#ff8b80' : '#fffeba'}
                          stroke={isRevealedRect ? '#b03626' : '#30291e'}
                          strokeWidth={isRevealedRect ? 2 : 1.75}
                          vectorEffect="non-scaling-stroke"
                          data-testid={`anki-io-closet-mask-${index}`}
                          data-mask-state={isRevealedRect ? 'revealed' : isFirstPending ? 'active' : 'hidden'}
                          style={{ cursor: 'pointer' }}
                          onClick={event => {
                            if (gesture.current?.moved) return;
                            event.stopPropagation();
                            if (!revealed) {
                              onReveal?.();
                              setRevealedCloset(prev => {
                                const next = new Set(prev);
                                next.add(index);
                                return next;
                              });
                              return;
                            }
                            setRevealedCloset(prev => {
                              const next = new Set(prev);
                              if (next.has(index)) next.delete(index);
                              else next.add(index);
                              return next;
                            });
                          }}
                        />
                      );
                    }) : activeIo?.masks.map((mask, index) => {
                      const active = targetIndices.includes(index);
                      if (!active && !activeIo.occludeInactive) return null;
                      const stepwise = revealed && card.oneByOne;
                      const activeOpen = active && revealed && (stepwise ? revealedSteps.has(index) : !reclosedNative.has(index));
                      const inactiveOpen = !active && revealed && peekedInactive.has(index);
                      const outline = activeOpen || inactiveOpen;
                      const fill = hideMasks ? 'transparent' : outline ? 'transparent' : active ? '#ff8b80' : '#fffeba';
                      const stroke = hideMasks ? 'none' : outline ? '#b03626' : '#30291e';
                      const strokeWidth = outline ? 2.5 : 2;
                      const transform = mask.angle
                        ? `rotate(${mask.angle} ${mask.left + mask.width / 2} ${mask.top + mask.height / 2})`
                        : undefined;
                      const canTapMask = !hideMasks && (active || revealed);
                      const commonProps = {
                        fill,
                        stroke,
                        strokeWidth,
                        vectorEffect: 'non-scaling-stroke' as const,
                        visibility: hideMasks ? ('hidden' as const) : ('visible' as const),
                        transform,
                        'data-ht-mask': outline ? 'outline' : active ? 'target' : 'inactive',
                        'data-ordinal': mask.ordinal,
                        style: canTapMask ? { cursor: 'pointer' } : undefined,
                        onClick: canTapMask
                          ? (event: React.MouseEvent<SVGElement>) => {
                              if (gesture.current?.moved) return;
                              event.stopPropagation();
                              if (!revealed) {
                                if (active) {
                                  onReveal?.();
                                  if (card.oneByOne) {
                                    setRevealedSteps(prev => {
                                      const next = new Set(prev);
                                      next.add(index);
                                      return next;
                                    });
                                  }
                                }
                                return;
                              }
                              if (active) {
                                if (card.oneByOne) {
                                  setRevealedSteps(prev => {
                                    const next = new Set(prev);
                                    if (next.has(index)) next.delete(index);
                                    else next.add(index);
                                    return next;
                                  });
                                } else {
                                  setReclosedNative(prev => {
                                    const next = new Set(prev);
                                    if (next.has(index)) next.delete(index);
                                    else next.add(index);
                                    return next;
                                  });
                                }
                              } else {
                                setPeekedInactive(prev => {
                                  const next = new Set(prev);
                                  if (next.has(index)) next.delete(index);
                                  else next.add(index);
                                  return next;
                                });
                              }
                            }
                          : undefined,
                      };
                      if (mask.shape === 'ellipse') {
                        return (
                          <ellipse
                            key={mask.id}
                            cx={mask.left + mask.width / 2}
                            cy={mask.top + mask.height / 2}
                            rx={mask.width / 2}
                            ry={mask.height / 2}
                            {...commonProps}
                          />
                        );
                      }
                      if (mask.shape === 'polygon' && mask.points) {
                        return (
                          <polygon
                            key={mask.id}
                            points={mask.points.map(([x, y]) => `${x},${y}`).join(' ')}
                            {...commonProps}
                          />
                        );
                      }
                      return (
                        <rect
                          key={mask.id}
                          x={mask.left}
                          y={mask.top}
                          width={mask.width}
                          height={mask.height}
                          {...commonProps}
                        />
                      );
                    })}
                  </svg>
                )}
              </div>
            </div>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <p role="status" dir="rtl" className="p-4 text-sm">جارٍ تحميل الصورة…</p>
            </div>
          )}
        </div>
      </div>

      {/* Side Info & Explanation Panel (40% on desktop reveal, stacked below on < lg) */}
      {hasSideContent && (
        <aside
          data-anki-side-scroll
          aria-label="الشرح والملاحظات الإضافية"
          className="eq-anki-extras"
        >
          {backExtraHtml && (
            <div className="eq-anki-extra">
              <div className="eq-anki-eyebrow" dir="ltr">
                EXTRA
              </div>
              <TextFrame markup={backExtraHtml} css={card.css} dark={dark} media={media}
                covered={0} hideMasks={false} requireImage={false} onReady={noopReady.current}
                frameId="side" isQuestionSide={false} isActive={isActive}
                surfaceBg={dark ? '#2D2E2A' : '#FCFBF8'} {...ambossFrameProps} />
            </div>
          )}

          {ResourceTabs && backResources.length > 0 && (
            <ResourceTabs
              resources={backResources}
              resetKey={`${card.mode}-${card.ordinal}-${revealed ? '1' : '0'}-${imageName ?? ''}`}
              css={card.css}
              dark={dark}
              media={media}
              isActive={isActive}
              surfaceBg={dark ? '#252623' : '#FAF8F3'}
              {...ambossFrameProps}
            />
          )}
        </aside>
      )}
    </div>
  );
}
