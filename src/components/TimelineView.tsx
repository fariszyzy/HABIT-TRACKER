import { Archive, ArchiveRestore, Pencil, Plus, Trash2 } from 'lucide-react';
import { Habit, HabitExcusesMap, HabitLogsMap } from '../types/habit';
import { formatDaysCount, formatHabitsCount, formatStartsInDays } from '../utils/arabicGrammar';
import {
  computeHabitDurationProgress,
  computeHabitStreak,
  describeHabitCadence,
  formatArabicShortDate,
} from '../utils/habitEngine';
import { resolveHabitIcon } from '../utils/habitIcons';
import { MonthlyInsightsSection } from './MonthlyInsightsSection';

interface TimelineViewProps {
  habits: Habit[];
  archivedHabits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  onEdit: (habit: Habit) => void;
  onArchive: (habitId: string) => void;
  onRestoreArchived: (habitId: string) => void;
  onDeleteArchived: (habitId: string) => void;
  onInspectDay: (dateKey: string) => void;
  onOpenNewHabit: () => void;
}

function HabitIdentity({ habit }: { habit: Habit }) {
  const Icon = resolveHabitIcon(habit.icon, habit.habitType);
  return (
    <div className="tl-identity">
      <span className="tl-habit-icon"><Icon aria-hidden="true" /></span>
      <b>{habit.title}</b>
    </div>
  );
}

export function TimelineView({
  habits, archivedHabits, logs, excuses, todayKey,
  onEdit, onArchive, onRestoreArchived, onDeleteArchived, onInspectDay, onOpenNewHabit,
}: TimelineViewProps) {
  const visible = habits.filter((habit) => !habit.archived);
  const enriched = visible.map((habit) => ({
    habit,
    progress: computeHabitDurationProgress(habit, logs, todayKey, excuses),
  }));
  const schedule = [
    {
      key: 'active',
      title: 'عادات مؤقتة نشطة الآن',
      entries: enriched.filter(({ habit, progress }) => progress.state === 'active' && habit.endDate),
    },
    {
      key: 'upcoming',
      title: 'مشاريع وعادات قادمة',
      entries: enriched.filter(({ progress }) => progress.state === 'upcoming'),
    },
  ].filter(({ entries }) => entries.length > 0);
  const groups = [
    {
      key: 'ongoing',
      title: 'عادات مستمرة بلا نهاية',
      entries: enriched.filter(({ habit, progress }) => progress.state === 'active' && !habit.endDate),
    },
    {
      key: 'finished',
      title: 'عادات ومشاريع منتهية',
      entries: enriched.filter(({ progress }) => progress.state === 'completed'),
    },
    {
      key: 'archived',
      title: 'الأرشيف',
      entries: archivedHabits.map((habit) => ({ habit, progress: null })),
    },
  ].filter(({ entries }) => entries.length > 0);

  return (
    <div className="timeline-view" dir="rtl">
      <div className="tl-between">
        <h1 className="font-display">على الخط الزمني</h1>
        <button type="button" onClick={onOpenNewHabit} className="tl-primary">
          <Plus aria-hidden="true" /> جدولة عادة أو مشروع
        </button>
      </div>

      <MonthlyInsightsSection habits={visible} logs={logs} excuses={excuses} todayKey={todayKey} onInspectDay={onInspectDay} />

      {schedule.map(({ key, title, entries }) => (
        <section className="tl-panel" data-schedule={key} aria-labelledby={'tl-' + key} key={key}>
          <h2 id={'tl-' + key} className="font-display">
            {title} <small>{formatHabitsCount(entries.length)}</small>
          </h2>
          <div className="tl-milestones">
            {entries.map(({ habit, progress }) => {
              const upcoming = key === 'upcoming';
              const duration = progress.totalDurationDays ?? 1;
              const elapsed = duration === 1 ? 100 : ((progress.elapsedDurationDays - 1) / (duration - 1)) * 100;
              return (
                <article className="tl-milestone" key={habit.id}>
                  <div className="tl-between">
                    <HabitIdentity habit={habit} />
                    <span className="tl-gold">
                      {upcoming ? formatStartsInDays(progress.daysUntilStart) : <>منجز {progress.completedSoFar} من {progress.scheduledSoFar} حتى اليوم</>}
                    </span>
                  </div>
                  <div className="tl-rail" aria-hidden="true">
                    {!upcoming && <span style={{ width: elapsed + '%' }} />}
                  </div>
                  <div className="tl-between tl-rail-dates">
                    <span>{formatArabicShortDate(habit.startDate)}</span>
                    {!upcoming && <span className="tl-gold">اليوم · {formatArabicShortDate(todayKey)}</span>}
                    <span>{habit.endDate ? formatArabicShortDate(habit.endDate) : 'بلا نهاية'}</span>
                  </div>
                  <button type="button" className="tl-action" aria-label={'تعديل عادة ' + habit.title} onClick={() => onEdit(habit)}>
                    <Pencil aria-hidden="true" /> تعديل
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      ))}

      <section className="tl-panel tl-ledger" aria-label="سجل العادات والمشاريع">
        {groups.length === 0 ? <p className="tl-empty">ستظهر هنا عاداتك المستمرة والمنتهية والمؤرشفة.</p> : (
          <>
            <div className="tl-ledger-head">
              <span>المجموعة</span><span>العادة</span><span>الفترة والإنجاز</span><span>الإجراء</span>
            </div>
            {groups.map(({ key, title, entries }) => (
              <section className="tl-ledger-group" data-group={key} aria-labelledby={'tl-' + key} key={key}>
                <h2 id={'tl-' + key} className="font-display">
                  {title} <small>{formatHabitsCount(entries.length)}</small>
                </h2>
                <div>
                  {entries.map(({ habit, progress }) => (
                    <article className="tl-ledger-row" key={habit.id}>
                      <HabitIdentity habit={habit} />
                      <div className="tl-ledger-period">
                        <div>
                          {describeHabitCadence(habit)} · {formatArabicShortDate(habit.startDate)}
                          {habit.endDate && <> – {formatArabicShortDate(habit.endDate)}</>}
                        </div>
                        {key === 'ongoing' && <strong className="tl-green">سلسلة {formatDaysCount(computeHabitStreak(habit, logs, todayKey, excuses))}</strong>}
                        {key === 'finished' && <strong className="tl-green">التزام {progress?.overallPercentage == null ? '—' : <bdi dir="ltr">{progress.overallPercentage}%</bdi>}</strong>}
                      </div>
                      <div className="tl-actions">
                        {key === 'archived' ? (
                          <>
                            <button type="button" className="tl-action tl-green" onClick={() => onRestoreArchived(habit.id)}
                              aria-label={'استعادة عادة ' + habit.title + ' من الأرشيف'}>
                              <ArchiveRestore aria-hidden="true" /> استعادة
                            </button>
                            <button type="button" className="tl-action" onClick={() => onDeleteArchived(habit.id)}
                              aria-label={'حذف عادة ' + habit.title + ' نهائياً'}>
                              <Trash2 aria-hidden="true" /> حذف
                            </button>
                          </>
                        ) : (
                          <>
                            <button type="button" className="tl-action" aria-label={'تعديل عادة ' + habit.title} onClick={() => onEdit(habit)}>
                              <Pencil aria-hidden="true" /> تعديل
                            </button>
                            <button type="button" className="tl-action" aria-label={'أرشفة عادة ' + habit.title} onClick={() => onArchive(habit.id)}>
                              <Archive aria-hidden="true" /> أرشفة
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </section>
    </div>
  );
}
