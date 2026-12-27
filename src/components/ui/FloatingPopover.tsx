import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { dismissOnEscape } from './overlayDismiss';
import { placePopover } from './popoverGeometry';

interface FloatingPopoverProps {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  onDismiss: () => void;
  children: ReactNode;
  label: string;
  id?: string;
  className?: string;
  testId?: string;
}

export function FloatingPopover({ open, anchor, onDismiss, children, label, id, className, testId }: FloatingPopoverProps) {
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const trigger = anchor.current;
    const element = panel.current;
    if (!open || !trigger || !element) return;
    const viewport = window.visualViewport;
    const rtl = getComputedStyle(trigger).direction === 'rtl';
    element.dir = rtl ? 'rtl' : 'ltr';

    function position() {
      if (!element || !trigger || !trigger.isConnected) return;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const right = left + (viewport?.width ?? document.documentElement.clientWidth);
      const bottom = top + (viewport?.height ?? document.documentElement.clientHeight);
      element.style.maxWidth = `${Math.max(0, right - left - 16)}px`;
      const bounds = element.getBoundingClientRect();
      const borderHeight = bounds.height - element.clientHeight;
      const result = placePopover(trigger.getBoundingClientRect(), { left, top, right, bottom },
        { width: bounds.width, height: Math.max(bounds.height, element.scrollHeight + borderHeight) }, rtl);
      element.style.left = `${result.left}px`;
      element.style.top = `${result.top}px`;
      element.style.maxHeight = `${result.maxHeight}px`;
      element.style.visibility = 'visible';
    }

    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(element) && !path.includes(trigger)) onDismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
      dismissOnEscape(event, () => {
        trigger.focus({ preventScroll: true });
        onDismiss();
      });
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(trigger);
    observer.observe(element);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, anchor, onDismiss]);

  return open && typeof document !== 'undefined' ? createPortal(
    <div id={id} ref={panel} className={className ? 'eq-popover ' + className : 'eq-popover'} data-testid={testId} role="dialog" aria-label={label}>{children}</div>,
    document.body,
  ) : null;
}
