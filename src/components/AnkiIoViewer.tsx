import { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import type { RichAnkiCard } from '../types/anki';
import { extractIoImageName, parseClosetIoOneByOne, parseNativeIo, parseSvgViewBox } from '../lib/ankiIo';
import { escapeAnkiMarkup } from '../lib/ankiFrame';

type ReadMedia = (name: string) => Promise<Blob | undefined>;
type FrameComponent = React.ComponentType<{
  markup: string; css: string; dark: boolean; media: ReadMedia;
  covered: number; hideMasks: boolean; requireImage: boolean; onReady: (ready: boolean) => void;
}>;

const control = 'min-h-10 rounded-xl border border-[#78716C]/30 bg-white/90 px-3 py-2 text-start text-sm cursor-pointer disabled:opacity-50 disabled:cursor-default';
const zoomBtn = 'inline-flex h-9 min-w-9 items-center justify-center rounded-lg border border-[#1C1917]/15 bg-white px-2 text-sm font-medium cursor-pointer disabled:opacity-40';

const isEditableTarget = (target: EventTarget | null) => {
  if (!(target instanceof Element)) return false;
  if (target.closest('dialog')) return true;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (target as HTMLElement).isContentEditable;
};

export function AnkiIoViewer({
  card, revealed, media, dark, onReady, TextFrame,
}: {
  card: RichAnkiCard;
  revealed: boolean;
  media: ReadMedia;
  dark: boolean;
  onReady: (ready: boolean) => void;
  TextFrame: FrameComponent;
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

  const [imgUrl, setImgUrl] = useState<string>();
  const [imgSize, setImgSize] = useState<{ width: number; height: number }>();
  const [svgFallback, setSvgFallback] = useState<{ width: number; height: number }>();
  const [imgFailed, setImgFailed] = useState(false);

  const [hideMasks, setHideMasks] = useState(false);
  const [revealedSteps, setRevealedSteps] = useState<Set<number>>(() => new Set());
  const [revealedCloset, setRevealedCloset] = useState<Set<number>>(() => new Set());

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
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [card.fields.Occlusion, card.fields.I0, card.ordinal, imageName]);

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

  const targetIndices = useMemo(() => {
    if (!nativeIo) return [];
    return nativeIo.masks.flatMap((mask, index) => mask.ordinal === card.ordinal ? [index] : []);
  }, [nativeIo, card.ordinal]);

  const masksValid = isOneByOne ? closetRects.length > 0 : Boolean(nativeIo && targetIndices.length > 0);
  const resolvedDims = useMemo(() => {
    if (isOneByOne && svgFallback) return svgFallback;
    if (imgSize && imgSize.width > 0 && imgSize.height > 0) return imgSize;
    return svgFallback;
  }, [isOneByOne, svgFallback, imgSize]);

  useEffect(() => {
    if (imgFailed || !masksValid) {
      onReady(false);
      return;
    }
    if (imgUrl && imgSize && imgSize.width > 0 && imgSize.height > 0) {
      onReady(true);
    }
  }, [imgFailed, masksValid, imgUrl, imgSize, revealed, onReady]);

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
    if (!revealed) return;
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
      if (Math.hypot(dx, dy) > 6) g.moved = true;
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

  const backHtml = useMemo(() => {
    if (!revealed) return '';
    if (isOneByOne) {
      const sections: [string, string | undefined][] = [
        ['Extra', card.fields.Extra],
        ['Personal Notes', card.fields['Personal Notes']],
        ['Missed Questions', card.fields['Missed Questions']],
      ];
      return sections
        .filter(([, value]) => Boolean(value?.trim()))
        .map(([label, value]) => '<details><summary>' + escapeAnkiMarkup(label) + '</summary><div dir="auto">' + value + '</div></details>')
        .join('');
    }
    const parts: string[] = [];
    if (card.fields['Back Extra']?.trim()) {
      parts.push('<div class="extra" dir="auto">' + card.fields['Back Extra'] + '</div>');
    }
    if (card.fields.Comments?.trim()) {
      parts.push('<details><summary>Comments</summary><div dir="auto">' + card.fields.Comments + '</div></details>');
    }
    return parts.join('');
  }, [revealed, isOneByOne, card.fields]);

  const viewBox = isOneByOne
    ? `0 0 ${resolvedDims?.width ?? 1} ${resolvedDims?.height ?? 1}`
    : '0 0 1 1';

  const noopReady = useRef(() => {});

  if (!masksValid) {
    return <p role="status">يحتاج قالب البطاقة إلى تطبيق أنكي لعرضه.</p>;
  }

  return (
    <div className="grid gap-3" data-testid="anki-rich-card" data-anki-mode={card.mode}>
      {headerHtml && (
        <TextFrame markup={headerHtml} css={card.css} dark={dark} media={media}
          covered={0} hideMasks={false} requireImage={false} onReady={noopReady.current} />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5" dir="ltr">
          <button type="button" className={zoomBtn} data-testid="anki-io-zoom-out"
            aria-label="تصغير الصورة" disabled={zoom <= 1} onClick={() => changeZoom(zoom / 1.35)}>
            <ZoomOut className="w-4 h-4" aria-hidden="true" />
          </button>
          <span className="min-w-12 text-center text-xs font-medium text-[#57534E]" data-testid="anki-io-zoom-level">
            {Math.round(zoom * 100)}%
          </span>
          <button type="button" className={zoomBtn} data-testid="anki-io-zoom-in"
            aria-label="تكبير الصورة" disabled={zoom >= 5} onClick={() => changeZoom(zoom * 1.35)}>
            <ZoomIn className="w-4 h-4" aria-hidden="true" />
          </button>
          <button type="button" className={zoomBtn} data-testid="anki-io-zoom-reset"
            aria-label="إعادة ضبط الحجم" disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
            onClick={() => changeZoom(1)}>
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
        {isOneByOne && (
          <span className="text-xs font-medium text-[#57534E]" data-testid="anki-io-closet-progress">
            مكشوف: {revealedCloset.size} / {closetRects.length}
          </span>
        )}
      </div>

      <div
        ref={viewportRef}
        dir="ltr"
        className="relative overflow-hidden rounded-xl border border-[#1C1917]/10 bg-black/5 touch-none select-none"
        style={{ minHeight: 160 }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {imgFailed ? (
          <p role="alert" className="p-4 text-sm">الصورة غير محفوظة محلياً لهذه البطاقة.</p>
        ) : imgUrl ? (
          <div className="flex justify-center" style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'top center',
          }}>
            <div className="relative inline-block max-w-full leading-none" data-testid="anki-io-stage">
              <img
                src={imgUrl}
                alt="صورة بطاقة إخفاء الصور"
                draggable={false}
                className="block h-auto max-h-[65vh] max-w-full select-none"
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
                        style={{ cursor: revealed ? 'pointer' : 'default' }}
                        onClick={event => {
                          if (!revealed || gesture.current?.moved) return;
                          event.stopPropagation();
                          setRevealedCloset(prev => {
                            const next = new Set(prev);
                            if (next.has(index)) next.delete(index);
                            else next.add(index);
                            return next;
                          });
                        }}
                      />
                    );
                  }) : nativeIo?.masks.map((mask, index) => {
                    const active = mask.ordinal === card.ordinal;
                    if (!active && !nativeIo.occludeInactive) return null;
                    const stepwise = revealed && card.oneByOne;
                    const outline = active && revealed && (!stepwise || revealedSteps.has(index));
                    const fill = hideMasks ? 'transparent' : outline ? 'transparent' : active ? '#ff8b80' : '#fffeba';
                    const stroke = hideMasks ? 'none' : outline ? '#b03626' : '#30291e';
                    const strokeWidth = outline ? 2.5 : 2;
                    const transform = mask.angle
                      ? `rotate(${mask.angle} ${mask.left + mask.width / 2} ${mask.top + mask.height / 2})`
                      : undefined;
                    const commonProps = {
                      fill,
                      stroke,
                      strokeWidth,
                      vectorEffect: 'non-scaling-stroke' as const,
                      visibility: hideMasks ? ('hidden' as const) : ('visible' as const),
                      transform,
                      'data-ht-mask': outline ? 'outline' : active ? 'target' : 'inactive',
                      'data-ordinal': mask.ordinal,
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
          <p role="status" className="p-4 text-sm">جارٍ تحميل الصورة…</p>
        )}
      </div>

      {revealed && isOneByOne && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={control} data-testid="anki-io-reveal-next"
            disabled={revealedCloset.size >= closetRects.length} onClick={revealNextCloset}>
            إظهار القناع التالي
          </button>
          <button type="button" className={control} data-testid="anki-io-toggle-all"
            onClick={toggleAllCloset}>
            {revealedCloset.size < closetRects.length ? 'إظهار الكل' : 'إخفاء الكل'}
          </button>
        </div>
      )}

      {revealed && !isOneByOne && (
        <div className="flex flex-wrap gap-2">
          {card.oneByOne && targetIndices.length > 0 && (
            <button type="button" className={control} data-testid="anki-io-reveal-next"
              disabled={revealedSteps.size >= targetIndices.length} onClick={revealNextNativeStep}>
              إظهار القناع التالي
            </button>
          )}
          <button type="button" className={control} data-testid="anki-io-toggle-masks"
            aria-pressed={hideMasks} onClick={() => setHideMasks(v => !v)}>
            إظهار أو إخفاء الأقنعة
          </button>
        </div>
      )}

      {backHtml && (
        <TextFrame markup={backHtml} css={card.css} dark={dark} media={media}
          covered={0} hideMasks={false} requireImage={false} onReady={noopReady.current} />
      )}
    </div>
  );
}
