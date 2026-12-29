import type { CSSProperties } from 'react';
import { progressRatio } from '../../utils/habitProgress';
import { formatHabitCount } from './HabitCountAction';
import { Check, Snowflake } from 'lucide-react';
import { ARABIC_WEEKDAYS, type CellStatus, type ElapsedWeekStats, type Habit } from '../../types/habit';
import { computeHabitHaloRuns, isPendingHabitCell } from '../../utils/habitPresentation';
import { QuitShieldIcon } from '../QuitShieldIcon';

export const HABIT_STATUS_LABEL: Record<CellStatus, string> = {
  completed: 'منجزة', excused: 'معذورة', due_today: 'متبقية', missed: 'فائتة',
  rest: 'راحة', upcoming: 'قادمة', outside: 'خارج المدة',
};

export function HabitDoneGlyph({ quit }: { quit: boolean }) {
  return quit ? <QuitShieldIcon className="eq-h-done-glyph" filled />
    : <Check className="eq-h-done-glyph" aria-hidden="true" strokeWidth={2.7} />;
}

interface HabitHaloStripProps {
  habit: Habit;
  week: ElapsedWeekStats;
  selected: string;
  onToggle: (id: string, dateKey: string) => void;
}

export function HabitHaloStrip({ habit, week, selected, onToggle }: HabitHaloStripProps) {
  const breakdown = week.perHabit[habit.id];
  const cells = week.days.map(day => {
    const progress = breakdown.progress?.[day.dateKey];
    return { status: breakdown.cells[day.dateKey], isFuture: day.isFuture, progress,
      ratio: progress ? progressRatio(progress) : 0 };
  });
  const halos = computeHabitHaloRuns(cells);
  return (
    <div className="eq-h-strip">
      <div className="eq-h-columns" role="group" aria-label={'أسبوع ' + habit.title}>
      {week.days.map((day, index) => {
        const { status, isFuture, progress, ratio } = cells[index];
        const shownStatus = isFuture && status === 'completed' ? 'upcoming' : status;
        const halo = halos[index];
        const enabled = !isFuture && (status === 'completed' || isPendingHabitCell(status))
          && (!progress || progress.target === 1 || ratio < 1);
        const label = ARABIC_WEEKDAYS[index].full + '، ' + HABIT_STATUS_LABEL[shownStatus]
          + (progress && progress.target > 1 ? `، ${formatHabitCount(progress)}` : '');
        return (
          <button type="button" key={day.dateKey} className="eq-h-cell" disabled={!enabled}
            data-testid={'habit-cell-' + habit.id + '-' + day.dateKey}
            data-status={shownStatus} data-progress={ratio > 0 && ratio < 1 ? (ratio >= .5 ? 'qualified' : 'partial') : undefined}
            style={{ '--eq-h-progress': ratio * 100 + '%' } as CSSProperties} data-selected={day.dateKey === selected}
            data-halo={halo.position} data-bridged-rest={halo.bridgedRest} data-bridged-excuse={halo.bridgedExcuse}
            aria-label={label} aria-pressed={enabled || status === 'completed' ? status === 'completed' : undefined}
            title={label} onClick={() => onToggle(habit.id, day.dateKey)}>
            {halo.before && <span className={'eq-h-halo-before ' + halo.before} aria-hidden="true" />}
            {halo.after && <span className={'eq-h-halo-after ' + halo.after} aria-hidden="true" />}
            <span className={shownStatus === 'rest' ? 'eq-h-rest-dot' : 'eq-h-square'} aria-hidden="true">
              {shownStatus === 'completed' && <HabitDoneGlyph quit={habit.habitType === 'quit'} />}
              {shownStatus === 'excused' && <Snowflake size={12} />}
            </span>
          </button>
        );
      })}
      </div>
      <bdi dir="ltr" className="eq-h-rate eq-ltr-iso eq-tabular" aria-label="الالتزام خلال الأيام المنقضية"
        data-met={breakdown.elapsedPercentage !== null && breakdown.elapsedPercentage >= 50}>
        {breakdown.elapsedPercentage === null ? '—' : breakdown.elapsedPercentage + '%'}
      </bdi>
    </div>
  );
}
