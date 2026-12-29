import type { ReactNode, RefObject } from 'react';
import { Flag, Undo2 } from 'lucide-react';
import { getAnkiFlagMeta, type AnkiEase, type AnkiFlag } from '../../types/anki';

export const ratings: { value: AnkiEase; label: string }[] = [
  { value: 1, label: 'مرة أخرى' }, { value: 2, label: 'صعب' },
  { value: 3, label: 'جيد' }, { value: 4, label: 'سهل' },
];

export function AnkiRatingButtons({ intervals, disabled, onRate }: {
  intervals?: Record<AnkiEase, string>;
  disabled?: boolean;
  onRate: (rating: AnkiEase) => void;
}) {
  return (
    <div className="eq-anki-ratings" aria-label="تقييم الإجابة">
      {ratings.map(({ value, label }) => (
        <button key={value} type="button" className={'eq-anki-notch-btn eq-anki-notch-' + value}
          disabled={disabled} data-testid={'anki-rate-' + value} onClick={() => onRate(value)}>
          {intervals?.[value] && <bdi dir="ltr" className="eq-anki-interval" data-testid={'anki-rate-interval-' + value}>{intervals[value]}</bdi>}
          <span className="eq-anki-actions">{label}<kbd className="eq-anki-kbd">{value}</kbd></span>
        </button>
      ))}
    </div>
  );
}

export type UndoActionKind = 'hide' | 'undo-review' | 'none';
export interface AnkiUndoControl { action: UndoActionKind; onClick: () => void }

export function AnkiReviewDock({ children, flag, flagButton, flagOpen, onFlag, undo, focusMode, dockRef }: {
  children?: ReactNode;
  flag?: AnkiFlag;
  flagButton?: RefObject<HTMLButtonElement | null>;
  flagOpen?: boolean;
  onFlag?: () => void;
  undo: AnkiUndoControl;
  focusMode: boolean;
  dockRef?: RefObject<HTMLDivElement | null>;
}) {
  const meta = getAnkiFlagMeta(flag ?? 0);
  const flagged = Boolean(flag);
  return (
    <div ref={dockRef} tabIndex={focusMode ? -1 : undefined} className="eq-anki-dock" data-anki-review-dock data-testid="anki-review-dock">
      {!focusMode && onFlag && (
        <button ref={flagButton} type="button" className="eq-anki-dock-side" aria-haspopup="dialog"
          aria-expanded={flagOpen} aria-label={flagged ? 'العلامة: ' + meta.label : 'وضع علامة'}
          data-testid="anki-flag-btn" data-anki-flag={flag} onClick={onFlag} style={flagged ? {
            color: meta.color, borderColor: meta.color + '55', backgroundColor: meta.color + '18',
          } : undefined}><Flag size={15} fill={flagged ? 'currentColor' : 'none'} />
          <span>{flagged ? meta.label : 'علامة'}</span><kbd className="eq-anki-kbd">F</kbd>
        </button>
      )}
      {children && <div className="eq-anki-dock-center">{children}</div>}
      {!focusMode && <button type="button" className="eq-anki-dock-side" data-testid="anki-undo-review"
        aria-label={undo.action === 'hide' ? 'إخفاء' : 'تراجع'}
        disabled={undo.action === 'none'} onClick={undo.onClick}><Undo2 size={15} />
        <span>{undo.action === 'hide' ? 'إخفاء' : 'تراجع'}</span><kbd className="eq-anki-kbd">Z</kbd>
      </button>}
    </div>
  );
}
