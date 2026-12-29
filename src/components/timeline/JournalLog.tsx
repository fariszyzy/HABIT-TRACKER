import { formatHabitCount } from '../habits/HabitCountAction';
import { progressRatio } from '../../utils/habitProgress';
import { NotebookPen } from 'lucide-react';
import { ARABIC_WEEKDAYS, type Habit, type HabitExcusesMap, type HabitLogsMap, type HabitProgressMap } from '../../types/habit';
import { formatArabicShortDate, getWeekdayIndex } from '../../utils/habitEngine';
import { buildJournalEntries } from '../../utils/yearAnalytics';
import { DayJournalEditor, type DayJournalSource } from '../DayJournalEditor';
import { habitColorStyle } from './habitColorStyle';

export function JournalLog({ source, habits, logs, excuses, habitProgress, todayKey, monthKey, onInspectDay }: {
  source: DayJournalSource;
  habits: Habit[];
  logs: HabitLogsMap;
  habitProgress?: HabitProgressMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  monthKey: string;
  onInspectDay: (key: string) => void;
}) {
  const ready = source.ready && source.scope !== null;
  const entries = ready ? buildJournalEntries(source.notes, habits, logs, excuses, todayKey, habitProgress)
    .filter(({ dateKey }) => dateKey < todayKey && dateKey.startsWith(monthKey + '-')) : [];

  return <>
    <section className="eq-tl-compose" aria-label="مذكرة اليوم">
      <div className="eq-tl-section-head"><h2><NotebookPen size={15} aria-hidden="true" /> مفكّرة اليوم</h2></div>
      <DayJournalEditor dateKey={todayKey} source={source} />
    </section>
    <section aria-label="المذكرات السابقة">
      {ready && !entries.length && <p className="eq-tl-journal-item eq-tl-muted">لا توجد مذكرات سابقة في هذا الشهر.</p>}
      {entries.map(({ dateKey, text, completed, scheduled, recordedHabits, percentage }) => <article className="eq-tl-journal-item" key={dateKey}>
        <div className="eq-tl-between">
          <button className="eq-tl-identity" type="button" onClick={() => onInspectDay(dateKey)}>
            {ARABIC_WEEKDAYS[getWeekdayIndex(dateKey)].full} {formatArabicShortDate(dateKey)}
          </button>
          <div className="eq-tl-actions">
            <span className="eq-tl-dots">
              {recordedHabits.map(({ habit, entry }) => {
                const title = entry.target > 1 ? `${habit.title} · ${formatHabitCount(entry)}` : habit.title;
                return <span key={habit.id} role="img" aria-label={title} title={title}
                  data-partial={entry.count < entry.target}
                  style={{ ...habitColorStyle(habit.color), backgroundSize: progressRatio(entry) * 100 + '% 100%' }} />;
              })}
            </span>
            <bdi className="eq-tl-badge" data-tone="green" dir="ltr">{completed}/{scheduled}</bdi>
            {percentage !== null && recordedHabits.some(({ entry }) => entry.target > 1)
              && <bdi className="eq-tl-badge" dir="ltr">{percentage}%</bdi>}
          </div>
        </div>
        <p dir="auto">{text}</p>
      </article>)}
    </section>
  </>;
}
