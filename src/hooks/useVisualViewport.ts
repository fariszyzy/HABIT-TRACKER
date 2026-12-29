import { useEffect } from 'react';
import { ensureElementVisibleInScrollParent, isEditableField, readVisualViewport } from '../utils/keyboardViewport';

export function syncVisualViewport(win: Window): () => void {
  const doc = win.document;
  const root = doc.documentElement;
  const viewport = win.visualViewport;
  let frame: number | undefined;
  let focused = false;
  let last = readVisualViewport(win);

  const sync = () => {
    frame = undefined;
    const metrics = readVisualViewport(win);
    const { visibleHeight, offsetTop, isKeyboardOpen } = metrics;
    if (viewport && visibleHeight !== win.innerHeight) {
      root.style.setProperty('--app-vv-height', `${visibleHeight}px`);
    } else {
      root.style.removeProperty('--app-vv-height');
    }
    if (offsetTop) root.style.setProperty('--app-vv-offset-top', `${offsetTop}px`);
    else root.style.removeProperty('--app-vv-offset-top');
    root.toggleAttribute('data-keyboard-open', isKeyboardOpen);

    // Reveal on focus or a smaller visible area. Native caret scrolling owns typing and viewport panning.
    const active = doc.activeElement;
    if (isKeyboardOpen && (focused || !last.isKeyboardOpen || visibleHeight < last.visibleHeight) && isEditableField(active)) {
      ensureElementVisibleInScrollParent(active, 'auto', metrics);
    }
    last = metrics;
    focused = false;
  };

  const schedule = () => {
    if (frame === undefined) frame = win.requestAnimationFrame(sync);
  };
  const handleFocus = (event: FocusEvent) => {
    if (!isEditableField(event.target)) return;
    focused = true;
    schedule();
  };

  sync();
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', schedule);
  win.addEventListener('resize', schedule);
  doc.addEventListener('focusin', handleFocus);
  return () => {
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    viewport?.removeEventListener('resize', schedule);
    viewport?.removeEventListener('scroll', schedule);
    win.removeEventListener('resize', schedule);
    doc.removeEventListener('focusin', handleFocus);
    root.style.removeProperty('--app-vv-height');
    root.style.removeProperty('--app-vv-offset-top');
    root.removeAttribute('data-keyboard-open');
  };
}

export function useVisualViewport(): void {
  useEffect(() => {
    if (typeof window !== 'undefined') return syncVisualViewport(window);
  }, []);
}
