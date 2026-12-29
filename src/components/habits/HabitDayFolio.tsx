import { adherencePercent, progressRatio } from '../../utils/habitProgress';
import type { CSSProperties } from 'react';
import { ArrowUpLeft, Rocket } from 'lucide-react';
import { ARABIC_WEEKDAYS, type ElapsedWeekStats, type Habit } from '../../types/habit';
import { formatDaysCount } from '../../utils/arabicGrammar';
import { diffDays, formatArabicShortDate } from '../../utils/habitEngine';
import { DayJournalEditor, type DayJournalSource } from '../DayJournalEditor';
import { ProgressRing } from '../ui/ProgressRing';
import { isScheduledCell } from './WeekDayTabs';

interface HabitDayFolioProps {
  week: ElapsedWeekStats; selected: string; today: string; habits: Habit[]; upcoming: Habit[];
  journal: DayJournalSource; journalActive: boolean; celebratingAllDone?: boolean;
  onInspect: (dateKey: string) => void; onEdit: (habit: Habit) => void;
}

function UpcomingCard({ habit, today, onEdit }: { habit: Habit; today: string; onEdit: () => void }) {
  return (
    <button type="button" className="eq-h-upcoming-card" data-testid={'upcoming-habit-' + habit.id} onClick={onEdit}
      aria-label={'تعديل عادة قادمة، ' + habit.title}>
      <span className="eq-h-upcoming-icon"><Rocket size={15} aria-hidden="true" /></span>
      <span><strong><bdi dir="auto">{habit.title}</bdi></strong>
        <small>{habit.endDate ? formatArabicShortDate(habit.startDate) + ' – ' + formatArabicShortDate(habit.endDate)
          : 'تبدأ ' + formatArabicShortDate(habit.startDate)}</small>
      </span>
      <span className="eq-h-upcoming-count">{formatDaysCount(diffDays(today, habit.startDate))}</span>
    </button>
  );
}

export function HabitDayFolio({ week, selected, today, habits, upcoming, journal, journalActive, celebratingAllDone, onInspect, onEdit }: HabitDayFolioProps) {
  const day = week.days.find(item => item.dateKey === selected)!;
  const { scheduledCount, completedCount, weekdayIndex, isFuture } = day;
  const weekday = ARABIC_WEEKDAYS[weekdayIndex].full;
  const ribbon = habits.filter(habit => isScheduledCell(week.perHabit[habit.id].cells[selected]));
  const contribution = day.contribution ?? completedCount;
  const percentage = isFuture ? null : adherencePercent(contribution, scheduledCount);
  const arabic = new Intl.NumberFormat('ar-u-nu-arab');
  const isAllDone = percentage === 100 && scheduledCount > 0;
  return (
    <aside className="eq-h-folio" data-testid="habit-day-folio" aria-label={'ملخص ' + weekday}>
      <div className="eq-h-folio-head">
        <div>
          <h2>{weekday} {formatArabicShortDate(selected)}</h2>
          <div className="eq-h-folio-count">
            <p>{isFuture ? `عادات مجدولة: ${scheduledCount}` : `${arabic.format(completedCount)} من ${arabic.format(scheduledCount)} مكتملة`}</p>
            <button type="button" className="eq-h-inline-action" onClick={() => onInspect(selected)}>
              تفاصيل اليوم <ArrowUpLeft size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div
          className="eq-h-folio-ring"
          data-testid="habit-day-ring"
          data-all-done={isAllDone ? 'true' : undefined}
          data-celebrating={celebratingAllDone ? 'true' : undefined}
        >
          <ProgressRing value={contribution} max={scheduledCount || 1} size={40}
            tone={percentage === 100 ? 'success' : 'accent'} label="إنجاز اليوم"
            centerLabel={percentage === null ? '—' : percentage + '%'} />
        </div>
      </div>
      <div className="eq-h-ribbon" data-testid="habit-day-ribbon" aria-hidden="true">
        {ribbon.map(habit => {
          const { cells, progress } = week.perHabit[habit.id];
          const status = cells[selected];
          const entry = progress?.[selected];
          return <span key={habit.id} data-status={isFuture ? 'upcoming' : status}
            title={habit.title} style={{ '--eq-h-color': habit.color,
              '--eq-h-progress': entry ? progressRatio(entry) * 100 + '%' : '0%' } as CSSProperties} />;
        })}
      </div>
      <DayJournalEditor dateKey={selected} source={journal} active={journalActive} />
      {upcoming.length > 0 && <section className="eq-h-upcoming" aria-label="عادات قادمة">
        <UpcomingCard habit={upcoming[0]} today={today} onEdit={() => onEdit(upcoming[0])} />
        {upcoming.length > 1 && <details>
          <summary>+{upcoming.length - 1} عادات قادمة أخرى</summary>
          {upcoming.slice(1).map(habit => <UpcomingCard key={habit.id} habit={habit} today={today} onEdit={() => onEdit(habit)} />)}
        </details>}
      </section>}
    </aside>
  );
}
