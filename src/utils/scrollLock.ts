let activeLocks = 0;
let prevBodyOverflow = '';
let prevHtmlOverscroll = '';
let hadWorkspaceLock = false;

export function acquireBodyScrollLock(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (activeLocks === 0) {
    prevBodyOverflow = document.body.style.overflow;
    prevHtmlOverscroll = document.documentElement.style.overscrollBehavior;
    hadWorkspaceLock = document.documentElement.hasAttribute('data-eq-scroll-locked');
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';
    document.documentElement.setAttribute('data-eq-scroll-locked', '');
  }
  activeLocks += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLocks = Math.max(0, activeLocks - 1);
    if (activeLocks === 0) {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overscrollBehavior = prevHtmlOverscroll;
      document.documentElement.toggleAttribute('data-eq-scroll-locked', hadWorkspaceLock);
    }
  };
}
