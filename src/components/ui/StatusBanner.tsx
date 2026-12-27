import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';

type BannerDismiss = { label: string; onClick: () => void; testId?: string };

interface StatusBannerProps {
  tone?: 'info' | 'warning' | 'error' | 'success';
  children: ReactNode;
  actions?: ReactNode;
  dismiss?: BannerDismiss;
  testId?: string;
  className?: string;
}

export function StatusBanner({
  tone = 'info', children, actions, dismiss, testId, className = '',
}: StatusBannerProps) {
  return (
    <section dir="rtl" role={tone === 'error' ? 'alert' : 'status'} data-testid={testId}
      data-tone={tone} className={`eq-banner ${className}`}>
      <div className="eq-banner-message">{children}</div>
      {(actions || dismiss) && (
        <div className="eq-banner-actions">
          {actions}
          {dismiss && <IconButton label={dismiss.label} onClick={dismiss.onClick} data-testid={dismiss.testId}>
            <X size={15} aria-hidden="true" />
          </IconButton>}
        </div>
      )}
    </section>
  );
}
