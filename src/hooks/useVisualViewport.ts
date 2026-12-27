import { useEffect } from 'react';
import {
  ensureElementVisibleInScrollParent,
  isEditableField,
  readVisualViewport,
} from '../utils/keyboardViewport';

/** Publish one set of viewport measurements for the workspace and all portaled forms. */
export function syncVisualViewport(win: Window): () => void {
  const doc = win.document;
  const root = doc.documentElement;
  const viewport = win.visualViewport;
  let frame: number | undefined;
  let revealOnFocus = false;

  const setPixels = (property: string, value: number | null) => {
    if (value === null) root.style.removeProperty(property);
    else root.style.setProperty(property, `${value}px`);
  };

  const sync = () => {
    frame = undefined;
    const metrics = readVisualViewport(win);
    const { visibleHeight, offsetTop, keyboardInset, isKeyboardOpen } = metrics;
    setPixels('--app-vv-height', visibleHeight !== win.innerHeight || offsetTop ? visibleHeight : null);
    setPixels('--app-vv-offset-top', offsetTop || null);
    setPixels('--app-kb-inset', isKeyboardOpen ? keyboardInset : null);
    root.toggleAttribute('data-keyboard-open', isKeyboardOpen);

    const active = doc.activeElement;
    if ((isKeyboardOpen || revealOnFocus) && isEditableField(active)) {
      ensureElementVisibleInScrollParent(active, 'auto', metrics);
    }
    revealOnFocus = false;
  };

  const schedule = () => {
    if (frame === undefined) frame = win.requestAnimationFrame(sync);
  };
  const handleFocus = (event: FocusEvent) => {
    if (!isEditableField(event.target)) return;
    revealOnFocus = true;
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
    setPixels('--app-vv-height', null);
    setPixels('--app-vv-offset-top', null);
    setPixels('--app-kb-inset', null);
    root.removeAttribute('data-keyboard-open');
  };
}

export function useVisualViewport(): void {
  useEffect(() => {
    if (typeof window !== 'undefined') return syncVisualViewport(window);
  }, []);
}
