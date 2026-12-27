import { X } from 'lucide-react';
import { ARABIC_WEEKDAYS, type Habit, type HabitExcusesMap, type HabitLogsMap } from '../../types/habit';
import { computeDaySnapshot, formatArabicShortDate, getWeekdayIndex } from '../../utils/habitEngine';
import { IconButton } from '../ui/IconButton';
import { ProgressRing } from '../ui/ProgressRing';
import { HabitDayAction, HabitIconTile } from './HabitRow';

interface HabitFocusListProps {
  habits: Habit[]; logs: HabitLogsMap; excuses: HabitExcusesMap; today: string;
  onToggle: (habitId: string, dateKey: string) => void; onClose: () => void;
}

export function HabitFocusList({ habits, logs, excuses, today, onToggle, onClose }: HabitFocusListProps) {
  const day = computeDaySnapshot(habits, logs, today, excuses);
  const completed = new Set(day.completedHabits.map(habit => habit.id));
  const excused = new Set(day.excusedHabits.map(habit => habit.id));
  const scheduled = day.dueHabits.length - excused.size;
  const weekday = ARABIC_WEEKDAYS[getWeekdayIndex(today)].full;
  return (
    <section className="eq-h-focus" dir="rtl" aria-labelledby="eq-h-focus-title" data-testid="habit-focus-list">
      <div className="eq-h-focus-head">
        <ProgressRing value={completed.size} max={scheduled || 1} size={54} label="إنجاز اليوم"
          tone={day.percentage === 100 ? 'success' : 'accent'} centerLabel={day.percentage === null ? '—' : day.percentage + '%'} />
        <div>
          <h1 id="eq-h-focus-title">وضع التركيز · {weekday} {formatArabicShortDate(today)}</h1>
          <p>أنجزت {completed.size} من {scheduled} عادات</p>
        </div>
        <IconButton data-testid="focus-mode-exit" label="إنهاء التركيز" onClick={onClose}><X size={20} /></IconButton>
      </div>
      {day.dueHabits.length ? <ul>
        {day.dueHabits.map(habit => <li key={habit.id}>
          <HabitDayAction habit={habit} status={completed.has(habit.id) ? 'completed' : excused.has(habit.id) ? 'excused' : 'due_today'}
            onToggle={() => onToggle(habit.id, today)} />
          <HabitIconTile habit={habit} />
          <bdi dir="auto">{habit.title}</bdi>
        </li>)}
      </ul> : <p className="eq-h-empty">لا توجد عادات مجدولة اليوم.</p>}
    </section>
  );
}
