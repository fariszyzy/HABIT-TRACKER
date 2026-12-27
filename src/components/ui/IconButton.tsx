import type { ComponentPropsWithoutRef } from 'react';

type IconButtonProps = Omit<ComponentPropsWithoutRef<'button'>, 'aria-label'> & { label: string };

export function IconButton({ label, children, className = '', title = label, ...props }: IconButtonProps) {
  return (
    <button {...props} type="button" aria-label={label} title={title} className={`eq-ibtn ${className}`}>
      {children}
    </button>
  );
}
