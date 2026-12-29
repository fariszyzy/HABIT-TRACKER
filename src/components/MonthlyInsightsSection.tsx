import { formatHabitCount } from './habits/HabitCountAction';
import { habitColorStyle } from './timeline/habitColorStyle';
import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { ARABIC_WEEKDAYS, type MonthlyAnalytics, type MonthlyDayCell } from '../types/habit';
import { formatScheduledRatioPhrase } from '../utils/arabicGrammar';
import { formatArabicShortDate } from '../utils/habitEngine';

const LABELS = {
  done: 'مكتمل', partial: 'جزئي', missed: 'فائت', today: 'اليوم', future: 'قادم',
  excused: 'معذور', empty: 'غير مجدول',
};

function status(cell: MonthlyDayCell): keyof typeof LABELS {
  if (cell.isFuture) return 'future';
  if (cell.percentage === 100) return 'done';
  if (cell.intensity > 0) return 'partial';
  if (cell.isToday) return 'today';
  if (cell.scheduledCount > 0) return 'missed';
  return cell.excusedCount > 0 ? 'excused' : 'empty';
}

function description(cell: MonthlyDayCell) {
  const score = cell.scheduledCount > 0
    ? formatScheduledRatioPhrase(cell.completedCount, cell.scheduledCount) : null;
  return [formatArabicShortDate(cell.dateKey), LABELS[status(cell)], score, cell.percentage === null ? null : cell.percentage + '%'].filter(Boolean).join(' · ');
}

export function MonthlyInsightsSection({ analytics, onInspectDay }: {
  analytics: MonthlyAnalytics;
  onInspectDay: (dateKey: string) => void;
}) {
  const { days, leadingEmptySlots } = analytics;
  const [selected, setSelected] = useState(days.find(day => day.isToday)?.dateKey ?? days[0].dateKey);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const displayed = days.find(day => day.dateKey === (hovered ?? focused ?? selected));

  return <section className="eq-tl-calendar-section" aria-labelledby="eq-tl-calendar-title">
    <h2 id="eq-tl-calendar-title" className="eq-tl-visually-hidden">خريطة الالتزام اليومية</h2>
    <div className="eq-tl-calendar">
      {ARABIC_WEEKDAYS.map(day => <span className="eq-tl-weekday" key={day.index}>{day.short}</span>)}
      {Array.from({ length: leadingEmptySlots }, (_, i) => <span key={i} aria-hidden="true" />)}
      {days.map(cell => <button key={cell.dateKey} type="button" className="eq-tl-day" data-state={status(cell)}
        data-date={cell.dateKey} aria-current={cell.isToday ? 'date' : undefined}
        aria-pressed={cell.dateKey === selected} aria-label={description(cell)}
        onMouseEnter={() => setHovered(cell.dateKey)} onMouseLeave={() => setHovered(null)}
        onFocus={() => setFocused(cell.dateKey)} onBlur={() => setFocused(null)}
        onClick={() => { setSelected(cell.dateKey); onInspectDay(cell.dateKey); }}>{cell.dayNumber}</button>)}
    </div>
    <div className="eq-tl-legend">
      {Object.entries(LABELS).map(([state, label]) => <span key={state}>
        <i data-state={state} aria-hidden="true" />{label}
      </span>)}
    </div>
    <div className="eq-tl-day-info">
      <CalendarDays size={15} aria-hidden="true" />
      <span role="status">{displayed && description(displayed)}</span>
      <button type="button" className="eq-tl-action" onClick={() => onInspectDay(selected)}>تفاصيل اليوم</button>
    </div>
    {!!displayed?.countedHabits?.length && <div className="eq-tl-counted-day" aria-label="عدادات العادات">
      {displayed.countedHabits.map(({ habit, entry }) => <span key={habit.id} style={habitColorStyle(habit.color)}>
        <bdi dir="auto">{habit.title}</bdi> <bdi dir="ltr">{formatHabitCount(entry)}</bdi>
      </span>)}
    </div>}
  </section>;
}
