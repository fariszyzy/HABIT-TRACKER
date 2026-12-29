import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw, X } from 'lucide-react';
import { acquireBodyScrollLock } from '../utils/scrollLock';

export interface LightboxImage {
  src: string;
  alt: string;
  restoreFocus?: () => void;
}

interface AnkiImageLightboxProps {
  image: LightboxImage | null;
  onClose: () => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.5;

export function AnkiImageLightbox({ image, onClose }: AnkiImageLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const lastActiveRef = useRef<HTMLElement | null>(null);
  const restoreCallbackRef = useRef<(() => void) | undefined>(undefined);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!image) {
      if (dialog?.open) dialog.close();
      return;
    }

    setZoom(1);
    restoreCallbackRef.current = image.restoreFocus;
    lastActiveRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = acquireBodyScrollLock();

    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
      closeBtnRef.current?.focus();
    }

    return () => {
      if (dialog?.open) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
      unlock();
      const restore = restoreCallbackRef.current;
      restoreCallbackRef.current = undefined;
      const prev = lastActiveRef.current;
      lastActiveRef.current = null;
      requestAnimationFrame(() => {
        if (restore) {
          restore();
        } else if (prev?.isConnected) {
          prev.focus();
        }
      });
    };
  }, [image]);

  if (!image) return null;

  const clampZoom = (next: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100));

  return (
    <dialog
      ref={dialogRef}
      data-testid="anki-image-lightbox"
      aria-label={image.alt ? `معاينة الصورة: ${image.alt}` : 'معاينة الصورة بالحجم الكامل'}
      className="eq-anki-overlay anki-lightbox-dialog m-0 h-dvh max-h-none w-screen max-w-none bg-transparent p-0 text-white backdrop:bg-black/80 backdrop:backdrop-blur-sm"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === '+' || event.key === '=') {
          event.preventDefault();
          event.stopPropagation();
          setZoom(z => clampZoom(z + ZOOM_STEP));
        } else if (event.key === '-') {
          event.preventDefault();
          event.stopPropagation();
          setZoom(z => clampZoom(z - ZOOM_STEP));
        } else if (event.key === '0') {
          event.preventDefault();
          event.stopPropagation();
          setZoom(1);
        }
      }}
      onClick={event => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="flex h-full w-full flex-col"
        onClick={event => {
          if (event.target === event.currentTarget) {
            onClose();
          }
        }}
      >
        {/* Top Controls Bar */}
        <div className="eq-anki-lightbox-controls shrink-0 flex items-center justify-between gap-3 px-4 pb-3 sm:px-6 pointer-events-none">
          <div
            className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2 py-1 backdrop-blur-md"
            dir="ltr"
          >
            <button
              type="button"
              data-testid="anki-lightbox-zoom-out"
              aria-label="تصغير الصورة"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom(z => clampZoom(z - ZOOM_STEP))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/90 hover:bg-white/15 disabled:opacity-35 cursor-pointer"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              data-testid="anki-lightbox-zoom-reset"
              aria-label="إعادة ضبط الحجم إلى 100%"
              onClick={() => setZoom(1)}
              className="inline-flex h-8 min-w-14 items-center justify-center gap-1 rounded-full px-2 text-xs font-semibold tabular-nums text-white hover:bg-white/15 cursor-pointer"
            >
              <span>{Math.round(zoom * 100)}%</span>
              {zoom !== 1 && <RotateCcw className="h-3 w-3 opacity-75" aria-hidden="true" />}
            </button>
            <button
              type="button"
              data-testid="anki-lightbox-zoom-in"
              aria-label="تكبير الصورة"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom(z => clampZoom(z + ZOOM_STEP))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/90 hover:bg-white/15 disabled:opacity-35 cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            data-testid="anki-lightbox-close"
            aria-label="إغلاق الصورة"
            onClick={onClose}
            className="pointer-events-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur-md transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#C9A47B] cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Centered Image Area */}
        <div
          className="flex-1 min-h-0 flex items-center justify-center overflow-auto p-3 sm:p-6"
          onClick={event => {
            if (event.target === event.currentTarget) {
              onClose();
            }
          }}
        >
          <img
            src={image.src}
            alt={image.alt}
            referrerPolicy="no-referrer"
            data-testid="anki-lightbox-image"
            draggable={false}
            onClick={() => setZoom(z => (z === 1 ? 2 : 1))}
            className={`anki-lightbox-img max-h-[85vh] max-w-[95vw] rounded-xl object-contain shadow-2xl transition-transform duration-150 ${
              zoom > 1 ? 'cursor-zoom-out' : 'cursor-zoom-in'
            }`}
            style={{
              transform: `scale(${zoom})`,
              transformOrigin: 'center center',
            }}
          />
        </div>

        {image.alt && (
          <p className="shrink-0 px-4 pb-4 text-center text-xs text-white/80" dir="auto">
            {image.alt}
          </p>
        )}
      </div>
    </dialog>
  );
}
