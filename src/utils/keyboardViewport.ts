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
  paddingTop = 8,
  paddingBottom = 8,
}: RevealScrollInput): number | null {
  if (containerBottom <= containerTop) return null;
  if (elTop >= containerTop && elBottom <= containerBottom) return null;

  const visibleTop = containerTop + paddingTop;
  const visibleBottom = containerBottom - paddingBottom;
  const targetFits = elBottom - elTop <= visibleBottom - visibleTop;

  // For a tall field without caret geometry, preserve any part that's already visible.
  if (!targetFits && elTop < containerBottom && elBottom > containerTop) return null;
  const delta = elTop < containerTop
    ? (targetFits ? elTop - visibleTop : elBottom - visibleBottom)
    : (targetFits ? elBottom - visibleBottom : elTop - visibleTop);
  return Math.max(0, currentScrollTop + delta);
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

function getActiveCaretRect(field: HTMLElement): DOMRect | null {
  if (!field.isContentEditable) return null;
  const selection = field.ownerDocument.getSelection();
  if (!selection?.focusNode || !field.contains(selection.focusNode)) return null;
  const caret = field.ownerDocument.createRange();
  caret.setStart(selection.focusNode, selection.focusOffset);
  caret.collapse(true);
  const rect = caret.getBoundingClientRect();
  return rect.height > 0 ? rect : null;
}

export function ensureElementVisibleInScrollParent(
  field: HTMLElement,
  behavior: ScrollBehavior,
  viewport: KeyboardViewportMetrics,
): void {
  if (!field.isConnected) return;
  const owner = field.closest<HTMLElement>('.eq-main, .eq-form-scroll, .eq-anki-scroll');
  if (!owner || owner.scrollHeight <= owner.clientHeight) return;

  const ownerTop = owner.getBoundingClientRect().top + owner.clientTop;
  const containerTop = Math.max(ownerTop, viewport.offsetTop);
  const containerBottom = Math.min(ownerTop + owner.clientHeight, viewport.offsetTop + viewport.visibleHeight);
  const bounds = field.getBoundingClientRect();
  const intersects = bounds.top < containerBottom && bounds.bottom > containerTop;

  let target: Pick<DOMRect, 'top' | 'bottom'> = (intersects && getActiveCaretRect(field)) || bounds;
  // The browser follows the caret inside native textareas. Reveal one line if the field is obscured.
  if (field.tagName === 'TEXTAREA' && intersects) {
    const style = field.ownerDocument.defaultView?.getComputedStyle(field);
    const lineHeight = Math.min(bounds.height, parseFloat(style?.lineHeight ?? '') || 1.2 * parseFloat(style?.fontSize ?? '16'));
    const visibleHeight = Math.min(bounds.bottom, containerBottom) - Math.max(bounds.top, containerTop);
    if (visibleHeight >= lineHeight) return;
    target = bounds.top >= containerTop
      ? { top: bounds.top, bottom: bounds.top + lineHeight }
      : { top: bounds.bottom - lineHeight, bottom: bounds.bottom };
  }

  const next = computeScrollOffsetToRevealElement({
    elTop: target.top,
    elBottom: target.bottom,
    containerTop,
    containerBottom,
    currentScrollTop: owner.scrollTop,
    paddingBottom: field.tagName === 'TEXTAREA' ? 16 : 8,
  });
  if (next === null) return;
  const bounded = Math.min(next, owner.scrollHeight - owner.clientHeight);
  if (Math.abs(bounded - owner.scrollTop) >= 1) owner.scrollTo({ top: bounded, behavior });
}
