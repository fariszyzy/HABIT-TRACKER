import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { getWeekdayIndex } from '../../utils/habitEngine';
import type { YearDay, YearMonth } from '../../utils/yearAnalytics';

export function YearTapestry({ days, months, onInspectDay }: {
  days: YearDay[];
  months: YearMonth[];
  onInspectDay: (dateKey: string) => void;
}) {
  const [hover, setHover] = useState<YearDay | null>(null);
  const [focus, setFocus] = useState<YearDay | null>(null);
  const today = days.findIndex(day => day.state === 'today');
  const [tabStop, setTabStop] = useState(Math.max(0, today));
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const offset = getWeekdayIndex(days[0].dateKey);
  const weekCount = Math.ceil((days.length + offset) / 7);

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const delta: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: 7, ArrowRight: -7 };
    const step = delta[event.key];
    if (step === undefined) return;
    event.preventDefault();
    buttons.current[Math.min(days.length - 1, Math.max(0, index + step))]?.focus();
  }

  return <section className="eq-tl-year-section" aria-label="نسيج العام">
    <div className="eq-tl-section-head"><h2>نسيج الـ {days.length} يومًا</h2><small>الالتزام اليومي</small></div>
    <div className="eq-tl-tapestry-scroll" style={{ '--eq-tl-week-count': weekCount } as CSSProperties}>
      <div className="eq-tl-tapestry-months" aria-hidden="true">
        {months.map(month => {
          const first = days.findIndex(day => day.monthIndex === month.monthIndex);
          return <span key={month.monthIndex} style={{ gridColumn: 1 + Math.floor((first + offset) / 7) }}>{month.name}</span>;
        })}
      </div>
      <div className="eq-tl-tapestry" role="group" aria-label="أيام العام، استخدم الأسهم للتنقل">
        {days.map((day, index) => <button key={day.dateKey} type="button" className="eq-tl-tapestry-cell"
          ref={element => { buttons.current[index] = element; }} tabIndex={index === tabStop ? 0 : -1}
          data-date={day.dateKey} data-level={day.intensity} data-state={day.state}
          style={{ gridRow: (index + offset) % 7 + 1, gridColumn: 1 + Math.floor((index + offset) / 7) }}
          aria-label={day.tooltip} title={day.tooltip} aria-disabled={day.state === 'future' || undefined}
          aria-current={day.state === 'today' ? 'date' : undefined}
          onMouseEnter={() => setHover(day)} onMouseLeave={() => setHover(null)}
          onFocus={() => { setFocus(day); setTabStop(index); }} onBlur={() => setFocus(null)}
          onKeyDown={event => move(event, index)}
          onClick={() => { if (day.state !== 'future') onInspectDay(day.dateKey); }} />)}
      </div>
    </div>
    <div className="eq-tl-tapestry-foot">
      <div className="eq-tl-legend" aria-label="شدة الالتزام">أقل
        {[0, 1, 2, 3, 4].map(level => <i key={level} data-level={level} aria-hidden="true" />)} أكثر
      </div>
      <span role="status">{(hover ?? focus)?.tooltip ?? 'اختر يومًا لمراجعة إنجازه'}</span>
    </div>
  </section>;
}
