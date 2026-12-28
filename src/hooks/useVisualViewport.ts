import { useEffect } from 'react';
import {
  computePageKeyboardInset,
  ensureElementVisibleInScrollParent,
  isEditableField,
  readVisualViewport,
} from '../utils/keyboardViewport';

const VIEWPORT_JITTER_PX = 8;

/** Publish one set of viewport measurements for the workspace and all portaled forms. */
export function syncVisualViewport(win: Window): () => void {
  const doc = win.document;
  const root = doc.documentElement;
  const viewport = win.visualViewport;
  let frame: number | undefined;
  let revealOnFocus = false;
  let wasKeyboardOpen = false;
  let lastVvHeight: number | null = null;
  let lastOffsetTop: number | null = null;
  let lastKbInset: number | null = null;
  let lastPageKbInset: number | null = null;

  const setPixels = (property: string, value: number | null) => {
    if (value === null) root.style.removeProperty(property);
    else root.style.setProperty(property, `${value}px`);
  };

  const updatePixels = (property: string, value: number | null, prev: number | null): number | null => {
    if (value === null) {
      if (prev !== null) root.style.removeProperty(property);
      return null;
    }
    if (prev !== null && Math.abs(value - prev) < VIEWPORT_JITTER_PX) {
      return prev;
    }
    root.style.setProperty(property, `${value}px`);
    return value;
  };

  const sync = () => {
    frame = undefined;
    const metrics = readVisualViewport(win);
    const { visibleHeight, offsetTop, keyboardInset, isKeyboardOpen } = metrics;
    const nextVvHeight = visibleHeight !== win.innerHeight || offsetTop ? visibleHeight : null;
    const nextOffsetTop = offsetTop || null;
    const nextKbInset = isKeyboardOpen ? keyboardInset : null;

    lastVvHeight = updatePixels('--app-vv-height', nextVvHeight, lastVvHeight);
    lastOffsetTop = updatePixels('--app-vv-offset-top', nextOffsetTop, lastOffsetTop);
    lastKbInset = updatePixels('--app-kb-inset', nextKbInset, lastKbInset);
    root.toggleAttribute('data-keyboard-open', isKeyboardOpen);

    const active = doc.activeElement;
    const pageKbInset = computePageKeyboardInset(active, metrics);
    lastPageKbInset = updatePixels('--app-kb-page-inset', pageKbInset > 0 ? pageKbInset : null, lastPageKbInset);
    root.toggleAttribute('data-kb-page-inset', pageKbInset > 0);

    // Only scroll to reveal on explicit focusin or the closed->open keyboard transition.
    // Never fight iPadOS native caret scrolling on repeated visualViewport scroll events.
    const keyboardJustOpened = !wasKeyboardOpen && isKeyboardOpen;
    if ((revealOnFocus || keyboardJustOpened) && isEditableField(active)) {
      ensureElementVisibleInScrollParent(active, 'auto', metrics);
    }
    wasKeyboardOpen = isKeyboardOpen;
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
  const handleBlur = () => {
    schedule();
  };

  sync();
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', schedule);
  win.addEventListener('resize', schedule);
  doc.addEventListener('focusin', handleFocus);
  doc.addEventListener('focusout', handleBlur);

  return () => {
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    viewport?.removeEventListener('resize', schedule);
    viewport?.removeEventListener('scroll', schedule);
    win.removeEventListener('resize', schedule);
    doc.removeEventListener('focusin', handleFocus);
    doc.removeEventListener('focusout', handleBlur);
    setPixels('--app-vv-height', null);
    setPixels('--app-vv-offset-top', null);
    setPixels('--app-kb-inset', null);
    setPixels('--app-kb-page-inset', null);
    root.removeAttribute('data-keyboard-open');
    root.removeAttribute('data-kb-page-inset');
  };
}

export function useVisualViewport(): void {
  useEffect(() => {
    if (typeof window !== 'undefined') return syncVisualViewport(window);
  }, []);
}
