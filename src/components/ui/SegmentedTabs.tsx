import type { KeyboardEvent, ReactNode } from 'react';
import type { ProgressTone } from './ProgressRing';

interface Segment<Id extends string> {
  id: Id;
  label: ReactNode;
  count?: number;
  tone?: ProgressTone;
  panelId: string;
}

interface SegmentedTabsProps<Id extends string> {
  id: string;
  label: string;
  tabs: readonly Segment<Id>[];
  value: Id;
  onChange: (id: Id) => void;
  variant?: 'pill' | 'folder';
}

export function SegmentedTabs<Id extends string>({
  id, label, tabs, value, onChange, variant = 'pill',
}: SegmentedTabsProps<Id>) {
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
    let next: number;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      case forward: next = (index + 1) % tabs.length; break;
      case backward: next = (index - 1 + tabs.length) % tabs.length; break;
      default: return;
    }
    event.preventDefault();
    const tab = tabs[next];
    onChange(tab.id);
    document.getElementById(`${id}-${tab.id}`)?.focus();
  }

  return (
    <div className="eq-segments" data-variant={variant} role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button key={tab.id} id={`${id}-${tab.id}`} type="button" role="tab"
          aria-selected={tab.id === value} aria-controls={tab.panelId}
          tabIndex={tab.id === value || (index === 0 && !tabs.some(item => item.id === value)) ? 0 : -1}
          className={variant === 'folder' ? 'eq-segment eq-book-tab' : 'eq-segment'}
          onClick={() => onChange(tab.id)} onKeyDown={event => onKeyDown(event, index)}>
          {tab.tone && <span className="eq-segment-dot" style={{ background: `var(--eq-${tab.tone})` }} aria-hidden="true" />}
          {tab.label}
          {tab.count != null && <bdi className="eq-nav-badge" dir="ltr">{tab.count}</bdi>}
        </button>
      ))}
    </div>
  );
}
