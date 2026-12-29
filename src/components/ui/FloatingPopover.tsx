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
  portalContainer?: HTMLElement;
}

export function FloatingPopover({ open, anchor, onDismiss, children, label, id, className, testId, portalContainer }: FloatingPopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const container = open && typeof document !== 'undefined'
    ? (portalContainer ?? anchor.current?.closest('dialog[open]') ?? document.body)
    : null;

  useLayoutEffect(() => {
    const trigger = anchor.current;
    const element = panel.current;
    if (!open || !trigger || !element) return;
    const dialog = element.closest('dialog[open]');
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
    const dismissAndRestoreFocus = () => {
      trigger.focus({ preventScroll: true });
      onDismiss();
    };
    const escape = (event: KeyboardEvent) => {
      const targetDialog = event.target instanceof Element ? event.target.closest('dialog[open]') : null;
      if (dialog !== targetDialog) return;
      dismissOnEscape(event, dismissAndRestoreFocus);
    };
    // A native close request can arrive before a nested dialog has restored focus.
    const cancel = (event: Event) => {
      if (event.target !== dialog || event.defaultPrevented) return;
      event.preventDefault();
      dismissAndRestoreFocus();
    };
    position();
    let frame: number | undefined;
    const schedulePosition = () => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        position();
      });
    };
    const observer = new ResizeObserver(schedulePosition);
    observer.observe(trigger);
    observer.observe(element);
    window.addEventListener('resize', schedulePosition);
    window.addEventListener('scroll', schedulePosition, true);
    viewport?.addEventListener('resize', schedulePosition);
    viewport?.addEventListener('scroll', schedulePosition);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    dialog?.addEventListener('cancel', cancel, true);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', schedulePosition);
      window.removeEventListener('scroll', schedulePosition, true);
      viewport?.removeEventListener('resize', schedulePosition);
      viewport?.removeEventListener('scroll', schedulePosition);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      dialog?.removeEventListener('cancel', cancel, true);
    };
  }, [open, anchor, onDismiss, container]);

  return container ? createPortal(
    <div id={id} ref={panel} className={className ? 'eq-popover ' + className : 'eq-popover'} data-testid={testId} role="dialog" aria-label={label}>{children}</div>,
    container,
  ) : null;
}
