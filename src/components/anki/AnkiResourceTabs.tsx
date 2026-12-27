import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Image, X } from 'lucide-react';

export interface CardResourceItem {
  id: string;
  name: string;
  html: string;
  hasMedia: boolean;
}

export function AnkiResourceTabs({ resources, renderFrame }: {
  resources: CardResourceItem[];
  renderFrame: (resource: CardResourceItem, onMeasured: () => void) => ReactNode;
}) {
  const panelId = useId();
  const [activeId, setActiveId] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const needsScroll = useRef(false);
  const active = resources.find(item => item.id === activeId);

  function revealPanel() {
    if (!needsScroll.current || !panel.current) return;
    needsScroll.current = false;
    panel.current.scrollIntoView({ block: 'nearest' });
  }

  useEffect(() => {
    if (!activeId) return;
    const timer = window.setTimeout(revealPanel, 180);
    return () => window.clearTimeout(timer);
  }, [activeId]);

  if (!resources.length) return null;
  return (
    <div className="eq-anki-resources" data-testid="anki-resource-tabs">
      <div className="eq-anki-resource-row" dir="ltr" role="group" aria-label="مصادر وملاحظات البطاقة">
        {resources.map(item => (
          <button key={item.id} type="button" dir="auto" aria-expanded={activeId === item.id}
            aria-controls={activeId === item.id ? panelId : undefined} data-testid={'anki-resource-tab-' + item.id}
            className="eq-anki-resource-pill" onClick={event => {
              const opening = activeId !== item.id;
              trigger.current = event.currentTarget;
              needsScroll.current = opening;
              setActiveId(opening ? item.id : undefined);
            }}>
            {item.hasMedia && <Image size={13} aria-label="وسائط" />}
            {item.name}
          </button>
        ))}
      </div>
      {active && (
        <div key={active.id} ref={panel} id={panelId} className="eq-anki-resource-panel"
          data-testid="anki-resource-reading-panel" dir="ltr" role="region" aria-label={active.name}>
          <div className="eq-anki-resource-heading">
            <strong dir="auto">{active.name}</strong>
            <button type="button" className="eq-anki-tool" aria-label="إغلاق الملاحظة"
              data-testid="anki-resource-panel-close" onClick={() => {
                needsScroll.current = false;
                setActiveId(undefined);
                trigger.current?.focus({ preventScroll: true });
              }}><X size={15} /></button>
          </div>
          {renderFrame(active, revealPanel)}
        </div>
      )}
    </div>
  );
}
