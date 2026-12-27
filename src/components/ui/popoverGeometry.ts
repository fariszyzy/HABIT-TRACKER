interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const GAP = 6;
const MARGIN = 8;

export function placePopover(
  anchor: Rect, viewport: Rect, size: { width: number; height: number }, rtl: boolean,
) {
  const minLeft = viewport.left + MARGIN;
  const maxWidth = Math.max(0, viewport.right - MARGIN - minLeft);
  const desiredLeft = rtl ? anchor.right - size.width : anchor.left;
  const left = Math.min(Math.max(minLeft, desiredLeft), minLeft + Math.max(0, maxWidth - size.width));
  const minTop = viewport.top + MARGIN;
  const maxBottom = Math.max(minTop, viewport.bottom - MARGIN);
  const belowStart = Math.min(maxBottom, Math.max(minTop, anchor.bottom + GAP));
  const aboveEnd = Math.max(minTop, Math.min(maxBottom, anchor.top - GAP));
  const below = maxBottom - belowStart;
  const above = aboveEnd - minTop;
  const flip = size.height > below && above > below;
  const maxHeight = flip ? above : below;
  const top = flip ? aboveEnd - Math.min(size.height, maxHeight) : belowStart;
  return { left, top, maxWidth, maxHeight };
}
