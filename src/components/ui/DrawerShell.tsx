import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { acquireBodyScrollLock } from '../../utils/scrollLock';
import { IconButton } from './IconButton';
import { dismissOnEscape } from './overlayDismiss';

interface DrawerShellProps {
  open: boolean;
  onDismiss: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  edge?: 'start' | 'end' | 'left';
  dir?: 'rtl' | 'ltr';
  className?: string;
  testId?: string;
}

export function DrawerShell({
  open, onDismiss, title, children, footer, edge = 'end', dir, className, testId,
}: DrawerShellProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!open || !dialog.current) return;
    const element = dialog.current;
    const unlock = acquireBodyScrollLock();
    element.showModal();
    return () => {
      element.close();
      unlock();
    };
  }, [open]);

  if (!open) return null;
  const content = (
    <dialog ref={dialog} className={className ? `eq-drawer ${className}` : 'eq-drawer'}
      data-testid={testId} data-edge={edge} dir={dir} aria-label={title}
      onCancel={event => { event.preventDefault(); onDismiss(); }}
      onKeyDown={event => dismissOnEscape(event.nativeEvent, onDismiss)}
      onClick={event => { if (event.target === event.currentTarget) onDismiss(); }}>
      <div className="eq-drawer-panel">
        <div className="eq-drawer-surface">
          <header className="eq-drawer-heading">
            <h2>{title}</h2>
            <IconButton label="إغلاق" onClick={onDismiss}><X size={18} aria-hidden="true" /></IconButton>
          </header>
          <div className="eq-drawer-body eq-form-scroll">{children}</div>
          {footer != null && <div className="eq-drawer-footer">{footer}</div>}
        </div>
      </div>
    </dialog>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
