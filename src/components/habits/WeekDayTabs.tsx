import type { CSSProperties, KeyboardEvent } from 'react';
import { ARABIC_WEEKDAYS, type CellStatus, type ElapsedWeekStats, type Habit } from '../../types/habit';
import { formatArabicShortDate } from '../../utils/habitEngine';

interface WeekDayTabsProps {
  stats: ElapsedWeekStats;
  habits: Habit[];
  selected: string;
  onSelect: (dateKey: string) => void;
}

function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number, days: string[], onSelect: WeekDayTabsProps['onSelect']) {
  const targets: Record<string, number> = {
    ArrowLeft: (index + 1) % days.length, ArrowRight: (index + days.length - 1) % days.length,
    Home: 0, End: days.length - 1,
  };
  const target = targets[event.key];
  if (target === undefined) return;
  event.preventDefault();
  onSelect(days[target]);
  event.currentTarget.parentElement?.querySelectorAll('button')[target]?.focus();
}

export function isScheduledCell(status: CellStatus) {
  return status !== 'rest' && status !== 'outside';
}

export function WeekDayTabs({ stats, habits, selected, onSelect }: WeekDayTabsProps) {
  return (
    <div className="eq-h-tabs-grid">
      <div className="eq-h-tabs" role="tablist" aria-label="أيام الأسبوع">
        {stats.days.map((day, index) => {
          const { dateKey, weekdayIndex, isToday, completedCount, scheduledCount } = day;
          const weekday = ARABIC_WEEKDAYS[weekdayIndex];
          const scheduled = habits.filter(habit => isScheduledCell(stats.perHabit[habit.id].cells[dateKey]));
          const full = scheduledCount > 0 && completedCount === scheduledCount;
          return (
            <button type="button" role="tab" key={dateKey} id={'eq-h-tab-' + dateKey}
              data-testid={'habit-week-tab-' + dateKey} data-today={isToday}
              aria-selected={dateKey === selected} aria-controls="eq-h-day-panel"
              aria-label={isToday ? 'اليوم، ' + formatArabicShortDate(dateKey) : weekday.full + '، ' + formatArabicShortDate(dateKey)}
              tabIndex={dateKey === selected ? 0 : -1} onClick={() => onSelect(dateKey)}
              onKeyDown={event => moveTab(event, index, stats.weekDates, onSelect)}>
              <strong>
                <span className="eq-h-tab-day">{isToday ? 'اليوم' : weekday.short}</span>
                <bdi className="eq-tabular eq-h-tab-num">{Number(dateKey.slice(-2))}</bdi>
              </strong>
              <span className="eq-h-spectrum" aria-hidden="true">
                {scheduled.slice(0, 6).map(habit => {
                  const status = day.isFuture ? 'upcoming' : stats.perHabit[habit.id].cells[dateKey];
                  return <i key={habit.id} data-status={status}
                    style={{ '--eq-h-color': habit.color } as CSSProperties} />;
                })}
                {scheduled.length > 6 && <bdi className="eq-tabular eq-ltr-iso">+{scheduled.length - 6}</bdi>}
              </span>
              <bdi dir="ltr" className="eq-h-fraction eq-ltr-iso eq-tabular" data-full={full}>
                {completedCount}/{scheduledCount}
              </bdi>
            </button>
          );
        })}
      </div>
    </div>
  );
}
