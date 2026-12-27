import type { RefObject } from 'react';
import { Check } from 'lucide-react';
import { ANKI_FLAGS, type AnkiFlag } from '../../types/anki';
import { FloatingPopover } from '../ui/FloatingPopover';

export function AnkiFlagPopover({ open, anchor, flag, onDismiss, onSelect }: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  flag: AnkiFlag;
  onDismiss: () => void;
  onSelect: (flag: AnkiFlag) => void;
}) {
  return (
    <FloatingPopover open={open} anchor={anchor} onDismiss={onDismiss}
      label="اختيار علامة البطاقة" className="eq-anki-popover eq-anki-flag-picker" testId="anki-flag-popover">
      {[...ANKI_FLAGS.slice(1), ANKI_FLAGS[0]].map(item => (
        <button key={item.value} type="button" className="eq-anki-option"
          data-testid={'anki-flag-option-' + item.value} aria-pressed={flag === item.value}
          onClick={() => onSelect(item.value)}>
          <span className="eq-anki-actions">
            {!!item.value && <span className="eq-anki-flag-dot" style={{ backgroundColor: item.color }} aria-hidden="true" />}
            {item.value ? item.label : 'إزالة العلامة'}
          </span>
          {flag === item.value && <Check size={14} />}
        </button>
      ))}
    </FloatingPopover>
  );
}
