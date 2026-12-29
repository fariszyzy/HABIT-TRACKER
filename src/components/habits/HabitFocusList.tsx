import { X } from 'lucide-react';
import { ARABIC_WEEKDAYS, type Habit, type HabitExcusesMap, type HabitLogsMap, type HabitProgressMap } from '../../types/habit';
import { computeDaySnapshot, formatArabicShortDate, getWeekdayIndex } from '../../utils/habitEngine';
import { IconButton } from '../ui/IconButton';
import { ProgressRing } from '../ui/ProgressRing';
import { getHabitDayProgress } from '../../utils/habitProgress';
import { HabitCountAction } from './HabitCountAction';
import { HabitDayAction, HabitIconTile } from './HabitRow';

interface HabitFocusListProps {
  habits: Habit[]; logs: HabitLogsMap; excuses: HabitExcusesMap; today: string;
  habitProgress?: HabitProgressMap;
  onAdjust?: (habitId: string, dateKey: string, delta: 1 | -1) => void;
  onToggle: (habitId: string, dateKey: string) => void; onClose: () => void;
}

export function HabitFocusList({ habits, logs, excuses, today, habitProgress, onToggle, onAdjust, onClose }: HabitFocusListProps) {
  const day = computeDaySnapshot(habits, logs, today, excuses, habitProgress);
  const completed = new Set(day.completedHabits.map(habit => habit.id));
  const excused = new Set(day.excusedHabits.map(habit => habit.id));
  const scheduled = day.dueHabits.length - excused.size;
  const weekday = ARABIC_WEEKDAYS[getWeekdayIndex(today)].full;
  return (
    <section className="eq-h-focus" dir="rtl" aria-labelledby="eq-h-focus-title" data-testid="habit-focus-list">
      <div className="eq-h-focus-head">
        <ProgressRing value={day.contribution} max={scheduled || 1} size={54} label="إنجاز اليوم"
          tone={completed.size > 0 && completed.size === scheduled ? 'success' : 'accent'} centerLabel={day.percentage === null ? '—' : day.percentage + '%'} />
        <div>
          <h1 id="eq-h-focus-title">وضع التركيز · {weekday} {formatArabicShortDate(today)}</h1>
          <p>أنجزت {completed.size} من {scheduled} عادات</p>
        </div>
        <IconButton data-testid="focus-mode-exit" label="إنهاء التركيز" onClick={onClose}><X size={20} /></IconButton>
      </div>
      {day.dueHabits.length ? <ul>
        {day.dueHabits.map(habit => {
          const progress = day.progressByHabit[habit.id] ?? getHabitDayProgress(habit, today, {});
          const frozen = excused.has(habit.id);
          return <li key={habit.id}>
            {progress.target > 1
              ? <HabitCountAction habit={habit} progress={progress} frozen={frozen} disabled={frozen || !onAdjust}
                onAdjust={delta => onAdjust?.(habit.id, today, delta)} />
              : <HabitDayAction habit={habit} status={completed.has(habit.id) ? 'completed' : frozen ? 'excused' : 'due_today'}
                onToggle={() => onToggle(habit.id, today)} />}
            <HabitIconTile habit={habit} />
            <bdi dir="auto">{habit.title}</bdi>
          </li>;
        })}
      </ul> : <p className="eq-h-empty">لا توجد عادات مجدولة اليوم.</p>}
    </section>
  );
}
