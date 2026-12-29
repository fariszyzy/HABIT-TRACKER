import type { CSSProperties } from 'react';
import { Bell, Minus, Plus, Snowflake } from 'lucide-react';
import type { CellStatus, ElapsedWeekStats, Habit, HabitExcusesMap, HabitLogsMap, HabitProgressMap } from '../../types/habit';
import { resolveHabitIcon } from '../../utils/habitIcons';
import { formatRemainingDays } from '../../utils/arabicGrammar';
import { getFiniteHabitPill, isPendingHabitCell, type SmlePreviewQueue } from '../../utils/habitPresentation';
import { HABIT_STATUS_LABEL, HabitDoneGlyph, HabitHaloStrip } from './HabitHaloStrip';
import { getHabitDayProgress } from '../../utils/habitProgress';
import { setCelebrationOrigin } from '../../utils/celebration';
import { HabitCountToggle, HabitSegmentedProgress } from './HabitCountAction';
import { SmleQueuePopover } from './SmleQueuePopover';

export function HabitIconTile({ habit }: { habit: Habit }) {
  const Icon = resolveHabitIcon(habit.icon, habit.habitType);
  return <span className="eq-h-icon" style={{ '--eq-h-color': habit.color } as CSSProperties}>
    <Icon size={17} aria-hidden="true" />
  </span>;
}

export function HabitDayAction({ habit, status, onToggle }: {
  habit: Habit; status: CellStatus; onToggle: () => void;
}) {
  const done = status === 'completed';
  const enabled = done || isPendingHabitCell(status);
  const label = enabled ? (done ? 'إلغاء إنجاز ' : 'إنجاز ') + habit.title : HABIT_STATUS_LABEL[status] + '، ' + habit.title;
  return (
    <button type="button" className="eq-h-toggle" data-status={status} style={{ '--eq-h-color': habit.color } as CSSProperties}
      data-testid={'habit-toggle-' + habit.id} disabled={!enabled} aria-pressed={enabled ? done : undefined}
      aria-label={label} title={label} onClick={(event) => {
        setCelebrationOrigin(habit.id, event.currentTarget);
        onToggle();
      }}>
      {done ? <HabitDoneGlyph quit={habit.habitType === 'quit'} />
        : enabled ? <Plus size={17} aria-hidden="true" />
        : status === 'excused' ? <Snowflake size={15} aria-hidden="true" /> : <Minus size={14} aria-hidden="true" />}
    </button>
  );
}

interface HabitRowProps {
  habit: Habit; week: ElapsedWeekStats; selected: string; today: string;
  logs: HabitLogsMap; excuses: HabitExcusesMap; smle?: SmlePreviewQueue;
  habitProgress?: HabitProgressMap;
  celebrating?: boolean;
  onAdjust?: (habitId: string, dateKey: string, delta: 1 | -1) => void;
  onToggle: (habitId: string, dateKey: string) => void;
  onEdit: (habit: Habit) => void; onLaunchSmle: (id: string) => void;
}

export function HabitRow({ habit, week, selected, today, logs, excuses, habitProgress, smle, celebrating, onToggle, onAdjust, onEdit, onLaunchSmle }: HabitRowProps) {
  const selectedStatus = week.perHabit[habit.id].cells[selected];
  const status = selected > today && selectedStatus === 'completed' ? 'upcoming' : selectedStatus;
  const progress = week.perHabit[habit.id].progress?.[selected] ?? getHabitDayProgress(habit, selected, {}, {});
  const remaining = getFiniteHabitPill(habit, logs, today, excuses, habitProgress);
  const isMultiCount = progress.target > 1;
  const countDisabled = !onAdjust || (status !== 'completed' && !isPendingHabitCell(status));
  const hasMeta = isMultiCount || Boolean(habit.reminderTime || remaining || smle);
  return (
    <article className="eq-h-row" data-testid={'habit-row-' + habit.id} data-celebrating={celebrating ? 'true' : undefined} style={{ '--eq-h-color': habit.color } as CSSProperties}>
      <div className="eq-h-identity">
        {isMultiCount
          ? <HabitCountToggle habit={habit} progress={progress} status={status} disabled={countDisabled}
            onIncrement={() => onAdjust?.(habit.id, selected, 1)} />
          : <HabitDayAction habit={habit} status={status} onToggle={() => onToggle(habit.id, selected)} />}
        <HabitIconTile habit={habit} />
        <div className="eq-h-identity-copy">
          <button type="button" className="eq-h-title" onClick={() => onEdit(habit)} title={habit.title}>
            <bdi dir="auto">{habit.title}</bdi>
          </button>
          {hasMeta && <div className="eq-h-meta" data-counted={isMultiCount || undefined}>
            {isMultiCount && <HabitSegmentedProgress habit={habit} progress={progress} disabled={countDisabled}
              onAdjust={delta => onAdjust?.(habit.id, selected, delta)} />}
            {habit.reminderTime && <span title="وقت التذكير"><Bell size={12} aria-hidden="true" />
              <bdi dir="ltr" className="eq-ltr-iso eq-tabular">{habit.reminderTime}</bdi></span>}
            {remaining && <span className="eq-h-remaining" data-urgent={remaining.urgent}>
              {remaining.urgent ? 'ينتهي اليوم' : formatRemainingDays(remaining.daysRemaining)}
            </span>}
            {smle && <SmleQueuePopover queue={smle} onLaunch={onLaunchSmle} />}
          </div>}
        </div>
      </div>
      <HabitHaloStrip habit={habit} week={week} selected={selected} onToggle={onToggle} />
    </article>
  );
}
