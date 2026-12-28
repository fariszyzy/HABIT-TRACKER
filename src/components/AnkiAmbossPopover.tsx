import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BookmarkCheck, BookmarkPlus, Check, ExternalLink, Loader2, Maximize2, RefreshCw, X } from 'lucide-react';
import type { AmbossConnectionStatus, AmbossDefinition, AmbossRecognizedPhrase } from '../types/anki';
import {
  AMBOSS_DISMISS_GRACE_MS,
  getAmbossMonotonicNow,
  isSafeAmbossMediaUrl,
  isSafeAmbossUrl,
  shouldIgnoreAmbossDismiss,
} from '../lib/ankiAmboss';
import {
  AMBOSS_AUTH_EXPIRED_MESSAGE,
  AMBOSS_ERROR_MESSAGE,
  AMBOSS_OFFLINE_MESSAGE,
} from '../lib/ankiAmbossClient';

export interface AmbossAnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface AnkiAmbossPopoverProps {
  phrase: AmbossRecognizedPhrase;
  anchorRect: AmbossAnchorRect;
  status: AmbossConnectionStatus;
  definition?: AmbossDefinition;
  error?: string;
  pinned?: boolean;
  dryRun?: boolean;
  previewMode?: boolean;
  saveTargetField?: string | null;
  alreadySaved?: boolean;
  onSaveToCard?: (definition: AmbossDefinition) => Promise<{ ok: boolean; fieldName?: string; alreadySaved?: boolean; reason?: string }>;
  onOpenImage?: (image: { src: string; alt: string; restoreFocus?: () => void }) => void;
  onHoverEnter?: () => void;
  onHoverLeave?: () => void;
  onRetry: () => void;
  onClose: () => void;
  restoreFocus?: () => void;
  openedAtRef?: MutableRefObject<number>;
}

const POPOVER_WIDTH = 420;
const POPOVER_MAX_HEIGHT = 520;
const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 8;
const NARROW_BREAKPOINT = 640;

const ALLOWED_INLINE_TAGS = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'span', 'div', 'a', 'sup', 'sub']);
const DROPPED_SUBTREE_TAGS = new Set(['script', 'style', 'noscript', 'iframe', 'template']);

export function renderSafeAmbossNode(node: Node, key: string): ReactNode {
  if (node.nodeType === 3 /* Node.TEXT_NODE */) {
    return node.textContent;
  }
  if (node.nodeType !== 1 /* Node.ELEMENT_NODE */) return null;
  const el = node as Element;
  const tag = (el.localName || el.tagName).toLowerCase();
  if (DROPPED_SUBTREE_TAGS.has(tag)) {
    return null;
  }
  if (!ALLOWED_INLINE_TAGS.has(tag)) {
    return [...el.childNodes].map((child, idx) => renderSafeAmbossNode(child, `${key}-${idx}`));
  }
  if (tag === 'br') return <br key={key} />;
  const children = [...el.childNodes].map((child, idx) => renderSafeAmbossNode(child, `${key}-${idx}`));
  switch (tag) {
    case 'p': return <p key={key} className="mb-1.5 last:mb-0">{children}</p>;
    case 'div': return <div key={key} className="mb-1 last:mb-0">{children}</div>;
    case 'b':
    case 'strong': return <strong key={key} className="font-semibold">{children}</strong>;
    case 'i':
    case 'em': return <em key={key}>{children}</em>;
    case 'u': return <u key={key}>{children}</u>;
    case 'sup': return <sup key={key}>{children}</sup>;
    case 'sub': return <sub key={key}>{children}</sub>;
    case 'ul': return <ul key={key} className="list-disc pl-4 my-1 space-y-0.5">{children}</ul>;
    case 'ol': return <ol key={key} className="list-decimal pl-4 my-1 space-y-0.5">{children}</ol>;
    case 'li': return <li key={key}>{children}</li>;
    case 'a': {
      const safeHref = isSafeAmbossUrl(el.getAttribute('href'));
      if (!safeHref) return <span key={key}>{children}</span>;
      return (
        <a
          key={key}
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-[#0fcad4] underline-offset-2 hover:opacity-80"
        >
          {children}
        </a>
      );
    }
    default:
      return <span key={key}>{children}</span>;
  }
}

function SafeAmbossHtml({ html }: { html: string }) {
  const nodes = useMemo(() => {
    if (!html || typeof DOMParser === 'undefined') return null;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return [...doc.body.childNodes].map((child, idx) => renderSafeAmbossNode(child, `n-${idx}`));
  }, [html]);

  if (!nodes) {
    return <p className="whitespace-pre-wrap">{html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}</p>;
  }
  return <>{nodes}</>;
}

export interface PopoverLayout {
  mode: 'floating' | 'sheet';
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
  placeAbove: boolean;
}

export function computeAmbossPopoverLayout(
  rect: AmbossAnchorRect,
  vw: number,
  vh: number,
  offsetLeft = 0,
  offsetTop = 0,
  layoutVh?: number,
): PopoverLayout {
  const safeVw = Number.isFinite(vw) && vw > 0 ? vw : 1024;
  const safeVh = Number.isFinite(vh) && vh > 0 ? vh : 768;
  const safeLayoutVh = Number.isFinite(layoutVh) && (layoutVh as number) > 0 ? (layoutVh as number) : safeVh;
  const safeOffsetLeft = Number.isFinite(offsetLeft) ? offsetLeft : 0;
  const safeOffsetTop = Number.isFinite(offsetTop) ? offsetTop : 0;

  const minLeft = safeOffsetLeft + VIEWPORT_MARGIN;
  const maxRight = safeOffsetLeft + safeVw - VIEWPORT_MARGIN;
  const minTop = safeOffsetTop + VIEWPORT_MARGIN;
  const maxBottom = safeOffsetTop + safeVh - VIEWPORT_MARGIN;

  const spaceBelow = maxBottom - rect.bottom;
  const spaceAbove = rect.top - minTop;

  if (safeVw < NARROW_BREAKPOINT || (spaceBelow < 180 && spaceAbove < 180)) {
    const sheetBottom = safeOffsetTop !== 0 || safeLayoutVh > safeVh + 40
      ? Math.max(0, safeLayoutVh - (safeOffsetTop + safeVh))
      : 0;
    return {
      mode: 'sheet',
      left: 0,
      bottom: sheetBottom,
      width: safeVw,
      maxHeight: Math.max(160, Math.min(Math.round(safeVh * 0.72), 480)),
      placeAbove: false,
    };
  }

  const width = Math.min(POPOVER_WIDTH, Math.max(220, safeVw - VIEWPORT_MARGIN * 2));
  let left = rect.left;
  if (left + width > maxRight) {
    left = maxRight - width;
  }
  if (left < minLeft) left = minLeft;

  const placeAbove = spaceBelow < 220 && spaceAbove > spaceBelow;
  const clampedBottomEdge = Math.min(maxBottom, rect.top - ANCHOR_GAP);
  const effectiveSpaceAbove = Math.max(0, clampedBottomEdge - minTop);
  const useExplicitTopForAbove = safeOffsetTop !== 0;
  const top = placeAbove
    ? (useExplicitTopForAbove
      ? Math.max(minTop, clampedBottomEdge - Math.max(120, Math.min(POPOVER_MAX_HEIGHT, effectiveSpaceAbove)))
      : undefined)
    : Math.min(Math.max(minTop, maxBottom - 160), Math.max(minTop, rect.bottom + ANCHOR_GAP));
  const maxHeight = placeAbove
    ? Math.max(120, Math.min(POPOVER_MAX_HEIGHT, effectiveSpaceAbove))
    : Math.max(80, Math.min(POPOVER_MAX_HEIGHT, maxBottom - (top as number)));
  const bottom = placeAbove && !useExplicitTopForAbove
    ? Math.max(VIEWPORT_MARGIN, safeLayoutVh - clampedBottomEdge)
    : undefined;

  return { mode: 'floating', left, top, bottom, width, maxHeight, placeAbove };
}

function readVisualViewportBounds() {
  if (typeof window === 'undefined') {
    return { vw: 1024, vh: 768, offsetLeft: 0, offsetTop: 0, layoutVh: 768 };
  }
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return {
      vw: vv.width,
      vh: vv.height,
      offsetLeft: vv.offsetLeft || 0,
      offsetTop: vv.offsetTop || 0,
      layoutVh: window.innerHeight > 0 ? window.innerHeight : vv.height,
    };
  }
  return {
    vw: window.innerWidth,
    vh: window.innerHeight,
    offsetLeft: 0,
    offsetTop: 0,
    layoutVh: window.innerHeight,
  };
}

export function AnkiAmbossPopover({
  phrase,
  anchorRect,
  status,
  definition,
  error,
  pinned = false,
  dryRun = false,
  previewMode = false,
  saveTargetField = null,
  alreadySaved = false,
  onSaveToCard,
  onOpenImage,
  onHoverEnter,
  onHoverLeave,
  onRetry,
  onClose,
  restoreFocus,
  openedAtRef: externalOpenedAtRef,
}: AnkiAmbossPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const internalOpenedAtRef = useRef<number>(getAmbossMonotonicNow());
  const openedAtRef = externalOpenedAtRef ?? internalOpenedAtRef;
  const [mounted, setMounted] = useState(false);
  const [viewport, setViewport] = useState(readVisualViewportBounds);
  const [failedMedia, setFailedMedia] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [localSaved, setLocalSaved] = useState(alreadySaved);

  useEffect(() => {
    setMounted(true);
    if (!Number.isFinite(openedAtRef.current) || openedAtRef.current <= 0) {
      openedAtRef.current = getAmbossMonotonicNow();
    }
  }, [openedAtRef]);

  useEffect(() => {
    if (!externalOpenedAtRef) {
      openedAtRef.current = getAmbossMonotonicNow();
    }
    setFailedMedia(new Set());
    setSaving(false);
    setSavedNotice(null);
    setSaveError(null);
    setLocalSaved(alreadySaved);
  }, [phrase.phraseGroupId, alreadySaved, externalOpenedAtRef, openedAtRef]);

  useEffect(() => {
    const onResize = () => {
      setViewport(readVisualViewportBounds());
    };
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    vv?.addEventListener('resize', onResize);
    vv?.addEventListener('scroll', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      vv?.removeEventListener('resize', onResize);
      vv?.removeEventListener('scroll', onResize);
    };
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (document.querySelector('dialog[open]')) return;
      // Guard against iPadOS / touch ghost pointerdown events from the same tap that opened this popover.
      if (shouldIgnoreAmbossDismiss(openedAtRef.current, getAmbossMonotonicNow(), AMBOSS_DISMISS_GRACE_MS)) return;
      const target = event.target as Node | null;
      const targetEl = target && target.nodeType === 3 ? target.parentElement : (target as Element | null);
      if (targetEl && typeof targetEl.closest === 'function' && targetEl.closest('.ht-amboss-marker, [data-testid="anki-amboss-hit"]')) return;
      if (popoverRef.current && target && !popoverRef.current.contains(target)) {
        onClose();
      }
    };
    // Registered on window in capture phase so Escape ALWAYS closes:
    // AnkiImageLightbox -> AnkiAmbossPopover -> AnkiCardEditor / other modals.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }
      onClose();
      restoreFocus?.();
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose, restoreFocus, openedAtRef]);

  const safeMedia = useMemo(() => (
    (definition?.media ?? [])
      .map(item => {
        const url = isSafeAmbossMediaUrl(item.canonicalUrl);
        return url ? { ...item, canonicalUrl: url } : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null && !failedMedia.has(item.canonicalUrl))
      .slice(0, 2)
  ), [definition?.media, failedMedia]);

  if (!mounted || typeof document === 'undefined') return null;

  const layout = computeAmbossPopoverLayout(anchorRect, viewport.vw, viewport.vh, viewport.offsetLeft, viewport.offsetTop, viewport.layoutVh);
  const isSheet = layout.mode === 'sheet';
  const safeArticleUrl = isSafeAmbossUrl(definition?.articleUrl);

  const title = definition?.title || phrase.term;
  const isReadOnlyMode = dryRun || previewMode;
  const isSaved = alreadySaved || localSaved;

  const handleSave = async () => {
    if (!definition || !onSaveToCard || isReadOnlyMode || isSaved || saving || !saveTargetField) return;
    setSaving(true);
    setSaveError(null);
    setSavedNotice(null);
    try {
      const result = await onSaveToCard(definition);
      if (result.ok) {
        setLocalSaved(true);
        const field = result.fieldName || saveTargetField;
        setSavedNotice(result.alreadySaved ? 'محفوظة في البطاقة ✓' : `تم الحفظ في ${field} ✓`);
      } else {
        setSaveError(result.reason || 'تعذّر حفظ الشرح في البطاقة.');
      }
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : 'تعذّر حفظ الشرح في البطاقة.');
    } finally {
      setSaving(false);
    }
  };

  const dialogClasses = isSheet
    ? 'fixed inset-x-0 bottom-0 z-[55] flex w-full max-w-full flex-col overflow-hidden rounded-t-2xl border-t border-[var(--anki-border-strong)] bg-[var(--anki-surface)] text-[var(--anki-text)] shadow-2xl pb-[env(safe-area-inset-bottom)]'
    : 'fixed z-[55] flex flex-col overflow-hidden rounded-2xl border border-[var(--anki-border-strong)] bg-[var(--anki-surface)] text-[var(--anki-text)] shadow-2xl max-w-[calc(100vw-16px)]';

  const dialogStyle = isSheet
    ? { maxHeight: layout.maxHeight, bottom: layout.bottom ?? 0 }
    : {
      left: layout.left,
      top: layout.top,
      bottom: layout.bottom,
      width: layout.width,
      maxHeight: layout.maxHeight,
    };

  const showFooter = status === 'ready' && Boolean(definition) && (Boolean(safeArticleUrl) || Boolean(onSaveToCard));

  const body = (
    <>
      {isSheet && (
        <div
          aria-hidden="true"
          data-testid="anki-amboss-backdrop"
          className="fixed inset-0 z-[54] bg-black/35 backdrop-blur-[1px] touch-manipulation"
          onPointerDown={event => {
            if (shouldIgnoreAmbossDismiss(openedAtRef.current, getAmbossMonotonicNow(), AMBOSS_DISMISS_GRACE_MS)) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onClick={event => {
            if (shouldIgnoreAmbossDismiss(openedAtRef.current, getAmbossMonotonicNow(), AMBOSS_DISMISS_GRACE_MS)) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            onClose();
            restoreFocus?.();
          }}
        />
      )}
      <div
        ref={popoverRef}
        role="dialog"
        aria-label={`AMBOSS: ${title}`}
        data-testid="anki-amboss-popover"
        data-amboss-layout={layout.mode}
        data-amboss-pinned={pinned ? 'true' : 'false'}
        dir="ltr"
        onMouseEnter={() => onHoverEnter?.()}
        onMouseLeave={() => onHoverLeave?.()}
        className={dialogClasses + ' eq-anki-overlay'}
        style={dialogStyle}
      >
        {isSheet && (
          <div className="shrink-0 flex justify-center pt-2 pb-1 bg-[var(--anki-surface-subtle)]" aria-hidden="true">
            <span className="h-1 w-10 rounded-full bg-[var(--anki-border-strong)]" />
          </div>
        )}
        <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="anki-amboss-eyebrow text-[10px] font-bold uppercase tracking-wider">AMBOSS</p>
            <h3 className="truncate text-sm font-bold text-[var(--anki-text)]">{title}</h3>
          </div>
          <button
            type="button"
            data-testid="anki-amboss-popover-close"
            aria-label="إغلاق تلميح AMBOSS"
            onClick={() => {
              onClose();
              restoreFocus?.();
            }}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-inset)] hover:text-[var(--anki-text)] cursor-pointer touch-manipulation"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden px-3.5 py-3 text-[13px] leading-relaxed [overflow-wrap:anywhere]">
          {status === 'loading' && (
            <div className="flex items-center gap-2 py-4 text-[var(--anki-text-muted)]" role="status" dir="rtl">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
              <span>جارٍ تحميل التعريف من AMBOSS…</span>
            </div>
          )}

          {status === 'auth_expired' && (
            <div className="space-y-2 py-1 text-start" role="alert" dir="rtl">
              <p className="font-semibold text-[var(--anki-again)]">
                {error || AMBOSS_AUTH_EXPIRED_MESSAGE}
              </p>
            </div>
          )}

          {(status === 'offline' || status === 'error') && (
            <div className="space-y-2.5 py-1 text-start" role="alert" dir="rtl">
              <p className="text-[var(--anki-text-muted)]">
                {error || (status === 'offline' ? AMBOSS_OFFLINE_MESSAGE : AMBOSS_ERROR_MESSAGE)}
              </p>
              <button
                type="button"
                data-testid="anki-amboss-retry-btn"
                onClick={onRetry}
                className="anki-v3-btn !min-h-8 !px-3 !text-xs gap-1.5 touch-manipulation"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          )}

          {status === 'ready' && definition && (
            <div className="space-y-2.5 text-left min-w-0">
              {definition.synonyms.length > 0 && (
                <p className="text-[11px] text-[var(--anki-text-muted)]">
                  <span className="font-semibold">Also: </span>
                  {definition.synonyms.join(', ')}
                </p>
              )}
              {definition.translation && (
                <p className="rounded-lg bg-[var(--anki-surface-inset)] px-2.5 py-1.5 text-xs text-[var(--anki-text)]">
                  {definition.translation}
                </p>
              )}
              {definition.abstract ? (
                <div className="text-[var(--anki-text)] min-w-0">
                  <SafeAmbossHtml html={definition.abstract} />
                </div>
              ) : (
                <p className="text-xs text-[var(--anki-text-muted)]">
                  {phrase.articleTitle
                    ? `Open "${phrase.articleTitle}" in AMBOSS Library for details.`
                    : 'Open in AMBOSS Library for full details.'}
                </p>
              )}

              {safeMedia.length > 0 && (
                <div
                  className="grid grid-cols-1 gap-2.5 pt-1"
                  data-testid="anki-amboss-media-strip"
                >
                  {safeMedia.map(item => (
                    <figure
                      key={item.eid}
                      className="anki-amboss-figure relative overflow-hidden rounded-xl border border-[var(--anki-border-strong)] bg-[#eef0f3]"
                    >
                      <button
                        type="button"
                        data-testid="anki-amboss-media-zoom-trigger"
                        aria-label={item.title ? `تكبير الصورة: ${item.title}` : 'تكبير الصورة'}
                        disabled={!onOpenImage}
                        onClick={event => {
                          if (!onOpenImage) return;
                          const trigger = event.currentTarget;
                          onOpenImage({
                            src: item.canonicalUrl,
                            alt: item.title || title,
                            restoreFocus: () => {
                              if (trigger.isConnected) trigger.focus();
                            },
                          });
                        }}
                        className="block w-full border-0 bg-transparent p-0 cursor-zoom-in disabled:cursor-default touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--anki-teal,#80d4d3)]"
                      >
                        <img
                          src={item.canonicalUrl}
                          alt={item.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={() => {
                            setFailedMedia(prev => {
                              const next = new Set(prev);
                              next.add(item.canonicalUrl);
                              return next;
                            });
                          }}
                          className="anki-amboss-figure-img block w-full h-auto"
                        />
                      </button>
                      {onOpenImage && (
                        <button
                          type="button"
                          data-testid="anki-amboss-media-zoom-btn"
                          aria-label={item.title ? `تكبير: ${item.title}` : 'تكبير الصورة'}
                          onClick={event => {
                            const btn = event.currentTarget;
                            onOpenImage({
                              src: item.canonicalUrl,
                              alt: item.title || title,
                              restoreFocus: () => {
                                if (btn.isConnected) btn.focus();
                              },
                            });
                          }}
                          className="anki-amboss-expand-btn absolute top-2 right-2 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer touch-manipulation"
                        >
                          <Maximize2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>تكبير</span>
                        </button>
                      )}
                      {item.title && (
                        <figcaption className="border-t border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--anki-text-muted)]">
                          {item.title}
                        </figcaption>
                      )}
                    </figure>
                  ))}
                </div>
              )}

              {definition.destinations.length > 1 && (
                <ul className="space-y-1 border-t border-[var(--anki-border)] pt-2">
                  {definition.destinations.slice(0, 4).map((dest, idx) => {
                    const destUrl = isSafeAmbossUrl(dest.publicUrl);
                    return (
                      <li key={`${dest.articleEid}-${idx}`} className="text-xs min-w-0">
                        {destUrl ? (
                          <a
                            href={destUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="anki-amboss-dest-link inline-flex max-w-full items-center gap-1 font-medium hover:underline"
                          >
                            <span className="truncate">{dest.label}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="text-[var(--anki-text-muted)]">{dest.label}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {saveError && (
                <p role="alert" dir="rtl" className="text-xs text-[var(--anki-again)]" data-testid="anki-amboss-save-error">
                  {saveError}
                </p>
              )}
              {savedNotice && !alreadySaved && (
                <p role="status" dir="rtl" className="text-xs font-medium text-[var(--anki-good)]" data-testid="anki-amboss-save-success">
                  {savedNotice}
                </p>
              )}
            </div>
          )}
        </div>

        {showFooter && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-3.5 py-2">
            <div className="min-w-0" dir="rtl">
              {onSaveToCard && (
                isSaved ? (
                  <span
                    data-testid="anki-amboss-saved-badge"
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--anki-good-bg)] border border-[var(--anki-good-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--anki-good)] whitespace-nowrap"
                  >
                    <BookmarkCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>محفوظة في البطاقة</span>
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </span>
                ) : isReadOnlyMode ? (
                  <button
                    type="button"
                    disabled
                    data-testid="anki-amboss-save-card-btn"
                    title="غير متاح في وضع التجربة"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--anki-border)] bg-[var(--anki-surface-inset)] px-2.5 py-1 text-[11px] font-semibold text-[var(--anki-text-muted)] opacity-75 cursor-not-allowed whitespace-nowrap"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>غير متاح في وضع التجربة</span>
                  </button>
                ) : saveTargetField ? (
                  <button
                    type="button"
                    data-testid="anki-amboss-save-card-btn"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--anki-border-strong)] bg-[var(--anki-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--anki-text)] hover:bg-[var(--anki-surface-inset)] disabled:opacity-60 cursor-pointer whitespace-nowrap touch-manipulation"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <BookmarkPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>{saving ? 'جارٍ الحفظ…' : `حفظ في ${saveTargetField}`}</span>
                  </button>
                ) : (
                  <span
                    data-testid="anki-amboss-no-field-hint"
                    className="inline-flex items-center rounded-lg border border-[var(--anki-border)] px-2 py-1 text-[11px] text-[var(--anki-text-muted)] whitespace-nowrap"
                  >
                    لا يوجد حقل قابل للتعديل
                  </span>
                )
              )}
            </div>

            {safeArticleUrl && (
              <a
                href={safeArticleUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="anki-amboss-article-link"
                className="anki-amboss-lib-link inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap touch-manipulation"
              >
                <span>Open in AMBOSS Library</span>
                <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </div>
    </>
  );

  return createPortal(body, document.body);
}
