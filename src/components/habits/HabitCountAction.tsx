import type { CSSProperties } from 'react';
import { Check, Minus, Plus, Snowflake } from 'lucide-react';
import type { Habit, HabitDayProgress } from '../../types/habit';
import { progressRatio } from '../../utils/habitProgress';

const arabicDigits = new Intl.NumberFormat('ar-u-nu-arab', { useGrouping: false });

export function formatHabitCount({ count, target }: HabitDayProgress) {
  return `${arabicDigits.format(count)} / ${arabicDigits.format(target)}`;
}

export function HabitCountAction({ habit, progress, disabled, frozen, onAdjust }: {
  habit: Habit; progress: HabitDayProgress; disabled: boolean; frozen?: boolean;
  onAdjust: (delta: 1 | -1) => void;
}) {
  const { count, target } = progress;
  const ratio = progressRatio(progress);
  const full = ratio === 1;
  const label = formatHabitCount(progress);
  return <div className="eq-h-count" data-testid={'habit-count-' + habit.id}
    data-state={full ? 'full' : ratio >= .5 ? 'qualified' : count ? 'partial' : 'empty'}
    style={{ '--eq-h-color': habit.color, '--eq-h-progress': ratio * 100 + '%' } as CSSProperties}>
    <button type="button" className="eq-h-toggle eq-h-count-plus" disabled={disabled || full}
      data-status={full ? 'completed' : frozen ? 'excused' : undefined} data-testid={'habit-increment-' + habit.id}
      aria-label={full ? `اكتمل هدف ${habit.title}` : `زيادة عداد ${habit.title}`} onClick={() => onAdjust(1)}>
      {full ? <Check size={18} aria-hidden="true" /> : frozen ? <Snowflake size={15} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
    </button>
    <bdi dir="ltr" className="eq-h-count-badge" role="progressbar" aria-label={habit.title}
      aria-valuemin={0} aria-valuemax={target} aria-valuenow={count} aria-valuetext={label}>{label}</bdi>
    <button type="button" className="eq-h-toggle eq-h-count-minus" disabled={disabled || count === 0}
      data-testid={'habit-decrement-' + habit.id} aria-label={`إنقاص عداد ${habit.title}`} onClick={() => onAdjust(-1)}>
      <Minus size={16} aria-hidden="true" />
    </button>
  </div>;
}
