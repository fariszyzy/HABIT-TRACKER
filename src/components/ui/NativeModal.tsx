import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { acquireBodyScrollLock } from '../../utils/scrollLock';

interface NativeModalProps {
  onDismiss: () => void;
  labelledBy: string;
  className: string;
  testId: string;
  dir?: 'rtl' | 'ltr';
  children: ReactNode;
}

export function NativeModal({ onDismiss, labelledBy, className, testId, dir, children }: NativeModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const backdropPointer = useRef<number | null>(null);
  const backdropClick = useRef(false);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement;
    element.showModal();
    const unlock = acquireBodyScrollLock();
    return () => {
      element.close();
      unlock();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const content = (
    <dialog ref={dialog} className={`eq-native-modal ${className}`} data-testid={testId} dir={dir}
      aria-labelledby={labelledBy}
      onCancel={event => {
        if (event.target !== event.currentTarget || event.defaultPrevented) return;
        event.preventDefault();
        onDismiss();
      }}
      onPointerDown={event => {
        backdropClick.current = false;
        backdropPointer.current = event.target === event.currentTarget && event.button === 0 ? event.pointerId : null;
      }}
      onPointerUp={event => {
        backdropClick.current = backdropPointer.current === event.pointerId &&
          document.elementFromPoint(event.clientX, event.clientY) === event.currentTarget;
        backdropPointer.current = null;
      }}
      onPointerCancel={() => { backdropPointer.current = null; backdropClick.current = false; }}
      onClick={event => {
        const dismiss = backdropClick.current && event.target === event.currentTarget;
        backdropClick.current = false;
        if (dismiss) onDismiss();
      }}>
      {children}
    </dialog>
  );

  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
