import { Archive } from 'lucide-react';
import type { Habit, HabitDurationProgress } from '../../types/habit';
import { formatDaysCount, formatStartsInDays } from '../../utils/arabicGrammar';
import { describeHabitCadence, formatArabicShortDate } from '../../utils/habitEngine';
import { resolveHabitIcon } from '../../utils/habitIcons';
import { habitColorStyle } from './habitColorStyle';

export type SpineEntry = { habit: Habit; progress: HabitDurationProgress };

export function TimelineSpine({ entries, todayKey, onEdit, onArchive }: {
  entries: SpineEntry[];
  todayKey: string;
  onEdit: (habit: Habit) => void;
  onArchive: (id: string) => void;
}) {
  const temporary = entries.filter(({ habit, progress }) => progress.state === 'active' && habit.endDate);
  const ongoing = entries.filter(({ habit, progress }) => progress.state === 'active' && !habit.endDate);
  const upcoming = entries.filter(({ progress }) => progress.state === 'upcoming')
    .sort((a, b) => a.habit.startDate.localeCompare(b.habit.startDate));

  function card({ habit, progress }: SpineEntry) {
    const isUpcoming = progress.state === 'upcoming';
    const Icon = resolveHabitIcon(habit.icon, habit.habitType);
    return <article className="eq-tl-node" key={habit.id}>
      <div className="eq-tl-spine-card" data-upcoming={isUpcoming} style={habitColorStyle(habit.color)}>
        <div className="eq-tl-between">
          <button type="button" className="eq-tl-identity" onClick={() => onEdit(habit)}>
            <span className="eq-tl-habit-icon"><Icon size={15} aria-hidden="true" /></span>
            <bdi dir="auto">{habit.title}</bdi>
          </button>
          <div className="eq-tl-actions">
            {isUpcoming ? <span className="eq-tl-badge" data-tone="rose">{formatStartsInDays(progress.daysUntilStart)}</span>
              : <span className="eq-tl-badge">منجز <bdi dir="ltr">{progress.completedSoFar}/{progress.scheduledSoFar}{progress.overallPercentage === null ? '' : ` · ${progress.overallPercentage}%`}</bdi></span>}
            <button type="button" className="eq-tl-action" aria-label={'أرشفة عادة ' + habit.title} onClick={() => onArchive(habit.id)}>
              <Archive size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
        {progress.totalDurationDays && !isUpcoming && <div className="eq-tl-track" aria-hidden="true">
          <span style={{ width: (progress.elapsedDurationDays / progress.totalDurationDays * 100) + '%' }} />
        </div>}
        <div className="eq-tl-between eq-tl-muted">
          <span>{formatArabicShortDate(habit.startDate)}</span>
          {habit.endDate ? <span>{formatArabicShortDate(habit.endDate)}</span> : <span>{describeHabitCadence(habit)}</span>}
          {!isUpcoming && progress.daysRemaining !== null && <span>المتبقي {formatDaysCount(progress.daysRemaining)}</span>}
        </div>
      </div>
    </article>;
  }

  return <section className="eq-tl-spine" aria-label="مسار العادات والمشاريع">
    <div className="eq-tl-section-head"><h2>المسار الزمني</h2><small>العادات المؤقتة والمشاريع</small></div>
    <div className="eq-tl-rail">
      {temporary.length > 0 && <section className="eq-tl-spine-group" aria-label="عادات مؤقتة نشطة الآن">
        {temporary.map(card)}
      </section>}
      <div className="eq-tl-today"><span>اليوم · {formatArabicShortDate(todayKey)}</span><i /></div>
      {upcoming.length > 0 && <section className="eq-tl-spine-group" aria-label="مشاريع وعادات قادمة">
        {upcoming.map(card)}
      </section>}
      {ongoing.length > 0 && <details className="eq-tl-ongoing">
        <summary>عادات مستمرة بلا نهاية <bdi>({ongoing.length})</bdi></summary>
        <div className="eq-tl-spine-group">{ongoing.map(card)}</div>
      </details>}
      {!temporary.length && !upcoming.length && !ongoing.length && <p className="eq-tl-muted">ستظهر العادات المجدولة هنا.</p>}
    </div>
  </section>;
}
