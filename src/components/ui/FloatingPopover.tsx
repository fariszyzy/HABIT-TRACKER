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
  maxHeightCap?: number;
}

export function FloatingPopover({
  open, anchor, onDismiss, children, label, id, className, testId, portalContainer, maxHeightCap,
}: FloatingPopoverProps) {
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
      const rawTop = viewport?.offsetTop ?? 0;
      const topbarBottom = !dialog
        ? Math.max(0, Math.round(document.querySelector('.eq-topbar')?.getBoundingClientRect().bottom ?? 0))
        : 0;
      const top = Math.max(rawTop, topbarBottom);
      const right = left + (viewport?.width ?? document.documentElement.clientWidth);
      const bottom = rawTop + (viewport?.height ?? document.documentElement.clientHeight);
      const vhCap = maxHeightCap ? Math.min(maxHeightCap, Math.round((bottom - rawTop) * 0.6)) : null;
      element.style.maxWidth = `${Math.max(0, right - left - 16)}px`;
      const bounds = element.getBoundingClientRect();
      const borderHeight = bounds.height - element.clientHeight;
      const naturalHeight = Math.max(bounds.height, element.scrollHeight + borderHeight);
      const desiredHeight = vhCap !== null ? Math.min(naturalHeight, vhCap) : naturalHeight;
      const result = placePopover(trigger.getBoundingClientRect(), { left, top, right, bottom },
        { width: bounds.width, height: desiredHeight }, rtl);
      const appliedMaxHeight = vhCap !== null ? Math.min(result.maxHeight, vhCap) : result.maxHeight;
      element.style.left = `${result.left}px`;
      element.style.top = `${result.top}px`;
      element.style.maxHeight = `${Math.max(120, appliedMaxHeight)}px`;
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
