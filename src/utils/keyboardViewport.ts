import { useEffect } from 'react';

export interface KeyboardViewportInput {
  innerHeight: number;
  vvHeight: number;
  vvOffsetTop: number;
}

export interface KeyboardViewportMetrics {
  visibleHeight: number;
  offsetTop: number;
  keyboardInset: number;
  isKeyboardOpen: boolean;
}

const KEYBOARD_OPEN_THRESHOLD_PX = 120;

export function computeKeyboardViewportMetrics({
  innerHeight,
  vvHeight,
  vvOffsetTop,
}: KeyboardViewportInput): KeyboardViewportMetrics {
  const safeInner = Math.max(0, Math.round(innerHeight));
  const safeVvHeight = Math.max(120, Math.round(vvHeight > 0 ? vvHeight : safeInner));
  const safeOffsetTop = Math.max(0, Math.round(vvOffsetTop || 0));
  const keyboardInset = Math.max(0, safeInner - safeVvHeight - safeOffsetTop);
  return {
    visibleHeight: safeVvHeight,
    offsetTop: safeOffsetTop,
    keyboardInset,
    isKeyboardOpen: keyboardInset >= KEYBOARD_OPEN_THRESHOLD_PX,
  };
}

export interface RevealScrollInput {
  elTop: number;
  elBottom: number;
  containerTop: number;
  containerBottom: number;
  currentScrollTop: number;
  paddingTop?: number;
  paddingBottom?: number;
}

/**
 * Computes the target scrollTop to keep a focused text field cleanly visible
 * inside a scrollable drawer/modal body without overshooting.
 */
export function computeScrollOffsetToRevealElement({
  elTop,
  elBottom,
  containerTop,
  containerBottom,
  currentScrollTop,
  paddingTop = 16,
  paddingBottom = 24,
}: RevealScrollInput): number | null {
  const visibleTop = containerTop + paddingTop;
  const visibleBottom = containerBottom - paddingBottom;
  const visibleBand = Math.max(0, visibleBottom - visibleTop);

  if (elTop >= visibleTop && elBottom <= visibleBottom) {
    return null;
  }

  // If the element is taller than the visible band (e.g. long textarea on a short iPad keyboard viewport),
  // align its bottom edge cleanly above the footer so the user sees the active typing line.
  if (elBottom - elTop > visibleBand) {
    const delta = elBottom - visibleBottom;
    return Math.max(0, Math.round(currentScrollTop + delta));
  }

  if (elBottom > visibleBottom) {
    const delta = elBottom - visibleBottom;
    return Math.max(0, Math.round(currentScrollTop + delta));
  }

  if (elTop < visibleTop) {
    const delta = elTop - visibleTop;
    return Math.max(0, Math.round(currentScrollTop + delta));
  }

  return null;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

export function isEditableField(node: EventTarget | null): node is HTMLElement {
  if (!node || typeof HTMLElement === 'undefined' || !(node instanceof HTMLElement)) {
    return false;
  }
  if (node.tagName === 'TEXTAREA') return true;
  if (node.tagName === 'INPUT') {
    const type = (node.getAttribute('type') || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return node.isContentEditable;
}

function findScrollableAncestor(el: HTMLElement): HTMLElement | null {
  let parent = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      parent.scrollHeight > parent.clientHeight + 2
    ) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

export function ensureElementVisibleInScrollParent(
  el: HTMLElement,
  behavior: ScrollBehavior = 'smooth'
): void {
  if (typeof window === 'undefined' || !el.isConnected) return;

  const container = findScrollableAncestor(el);
  if (container) {
    const elRect = el.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const nextScrollTop = computeScrollOffsetToRevealElement({
      elTop: elRect.top,
      elBottom: elRect.bottom,
      containerTop: containerRect.top,
      containerBottom: containerRect.bottom,
      currentScrollTop: container.scrollTop,
    });
    if (nextScrollTop !== null && Math.abs(nextScrollTop - container.scrollTop) >= 2) {
      if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top: nextScrollTop, behavior });
      } else {
        container.scrollTop = nextScrollTop;
      }
    }
    return;
  }

  // Fallback for page-level fields (e.g. inline AnkiCardEditor) when virtual keyboard is open
  if (document.documentElement.dataset.keyboardOpen === 'true') {
    el.scrollIntoView({ block: 'center', behavior });
  }
}

/**
 * Tracks window.visualViewport so fixed drawers and modals shrink cleanly above
 * the iPad/iOS/Android virtual keyboard and auto-scroll the active field into view.
 */
export function useKeyboardViewportSync(): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const root = document.documentElement;
    let focusTimers: number[] = [];

    const clearFocusTimers = () => {
      for (const id of focusTimers) window.clearTimeout(id);
      focusTimers = [];
    };

    const revealFocused = (behavior: ScrollBehavior = 'smooth') => {
      const active = document.activeElement;
      if (isEditableField(active)) {
        ensureElementVisibleInScrollParent(active, behavior);
      }
    };

    const syncViewport = () => {
      const vv = window.visualViewport;
      const metrics = computeKeyboardViewportMetrics({
        innerHeight: window.innerHeight,
        vvHeight: vv ? vv.height : window.innerHeight,
        vvOffsetTop: vv ? vv.offsetTop : 0,
      });

      root.style.setProperty('--app-vv-height', `${metrics.visibleHeight}px`);
      root.style.setProperty('--app-vv-offset-top', `${metrics.offsetTop}px`);
      root.style.setProperty('--app-kb-inset', `${metrics.keyboardInset}px`);
      root.dataset.keyboardOpen = metrics.isKeyboardOpen ? 'true' : 'false';

      if (metrics.isKeyboardOpen) {
        window.requestAnimationFrame(() => revealFocused('auto'));
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (!isEditableField(e.target)) return;
      clearFocusTimers();
      // Immediate pass + delayed passes to follow iOS/iPadOS keyboard slide animation
      window.requestAnimationFrame(() => {
        syncViewport();
        revealFocused('smooth');
      });
      focusTimers.push(
        window.setTimeout(() => {
          syncViewport();
          revealFocused('smooth');
        }, 160),
        window.setTimeout(() => {
          syncViewport();
          revealFocused('auto');
        }, 360)
      );
    };

    const handleFocusOut = () => {
      clearFocusTimers();
      focusTimers.push(window.setTimeout(syncViewport, 120));
    };

    syncViewport();

    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);

    return () => {
      clearFocusTimers();
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
      root.style.removeProperty('--app-vv-height');
      root.style.removeProperty('--app-vv-offset-top');
      root.style.removeProperty('--app-kb-inset');
      delete root.dataset.keyboardOpen;
    };
  }, []);
}
