export interface KeyboardViewportInput {
  innerHeight: number;
  vvHeight?: number;
  vvOffsetTop?: number;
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
  const safeInner = Number.isFinite(innerHeight) ? Math.max(0, innerHeight) : 0;
  const safeVvHeight =
    vvHeight != null && Number.isFinite(vvHeight) && vvHeight > 0 ? vvHeight : safeInner;
  const maxOffsetTop = Math.max(0, safeInner - safeVvHeight);
  const rawOffsetTop =
    vvOffsetTop != null && Number.isFinite(vvOffsetTop) ? Math.max(0, vvOffsetTop) : 0;
  const safeOffsetTop = Math.min(rawOffsetTop, maxOffsetTop);
  const keyboardInset = Math.max(0, safeInner - safeVvHeight - safeOffsetTop);
  return {
    visibleHeight: safeVvHeight,
    offsetTop: safeOffsetTop,
    keyboardInset,
    isKeyboardOpen: safeInner - safeVvHeight >= KEYBOARD_OPEN_THRESHOLD_PX,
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
  const visibleBand = visibleBottom - visibleTop;

  if (visibleBand <= 0) return null;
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
  if (node.matches(':disabled, [readonly]')) return false;
  if (node.tagName === 'TEXTAREA') return true;
  if (node.tagName === 'INPUT') {
    const type = (node.getAttribute('type') || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return node.isContentEditable;
}

export function readVisualViewport(win: Window): KeyboardViewportMetrics {
  const viewport = win.visualViewport;
  // Pinch zoom also shrinks the viewport. Keep its panning separate from keyboard layout.
  const unzoomed = viewport && Math.abs((viewport.scale ?? 1) - 1) < .01;
  return computeKeyboardViewportMetrics({
    innerHeight: win.innerHeight,
    vvHeight: unzoomed ? viewport.height : undefined,
    vvOffsetTop: unzoomed ? viewport.offsetTop : undefined,
  });
}

export function ensureElementVisibleInScrollParent(
  el: HTMLElement,
  behavior: ScrollBehavior = 'auto',
  viewport = typeof window === 'undefined' ? undefined : readVisualViewport(window),
): void {
  if (!viewport || !el.isConnected) return;

  const { ownerDocument: doc } = el;
  const win = doc.defaultView;
  if (!win) return;

  const viewportBottom = Math.min(win.innerHeight, viewport.offsetTop + viewport.visibleHeight);
  const revealWithin = (container: Element, top: number, bottom: number) => {
    const field = el.getBoundingClientRect();
    const containerTop = Math.max(top, viewport.offsetTop);
    const containerBottom = Math.min(bottom, viewportBottom);
    if (containerBottom <= containerTop) return;
    const next = computeScrollOffsetToRevealElement({
      elTop: field.top,
      elBottom: field.bottom,
      containerTop,
      containerBottom,
      currentScrollTop: container.scrollTop,
    });
    if (next !== null && Math.abs(next - container.scrollTop) >= 1) {
      container.scrollTo({ top: next, behavior });
    }
  };

  // Stop at a fixed overlay or at the bounded Anki workspace.
  for (let parent = el.parentElement; parent && parent !== doc.body; parent = parent.parentElement) {
    const { overflowY, position } = win.getComputedStyle(parent);
    if ((overflowY === 'auto' || overflowY === 'scroll') && parent.scrollHeight > parent.clientHeight) {
      const top = parent.getBoundingClientRect().top + parent.clientTop;
      revealWithin(parent, top, top + parent.clientHeight);
    }
    if (position === 'fixed' || parent.classList.contains('eq-anki-app')) return;
  }

  if (viewport.isKeyboardOpen && doc.scrollingElement) {
    const topBar = doc.querySelector('.eq-topbar')?.getBoundingClientRect();
    const top = topBar && topBar.top <= viewport.offsetTop ? topBar.bottom : viewport.offsetTop;
    revealWithin(doc.scrollingElement, top, viewportBottom);
  }
}
