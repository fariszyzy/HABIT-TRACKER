import type { CSSProperties } from 'react';
import { NotebookPen } from 'lucide-react';
import { ARABIC_WEEKDAYS, type Habit, type HabitExcusesMap, type HabitLogsMap } from '../../types/habit';
import { formatArabicShortDate, getWeekdayIndex } from '../../utils/habitEngine';
import { buildJournalEntries } from '../../utils/yearAnalytics';
import { DayJournalEditor, type DayJournalSource } from '../DayJournalEditor';

export function JournalLog({ source, habits, logs, excuses, todayKey, monthKey, onInspectDay }: {
  source: DayJournalSource;
  habits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  monthKey: string;
  onInspectDay: (key: string) => void;
}) {
  const ready = source.ready && source.scope !== null;
  const entries = ready ? buildJournalEntries(source.notes, habits, logs, excuses, todayKey)
    .filter(({ dateKey }) => dateKey < todayKey && dateKey.startsWith(monthKey + '-')) : [];

  return <>
    <section className="eq-tl-compose" aria-label="مذكرة اليوم">
      <div className="eq-tl-section-head"><h2><NotebookPen size={15} aria-hidden="true" /> مفكّرة اليوم</h2></div>
      <DayJournalEditor dateKey={todayKey} source={source} />
    </section>
    <section aria-label="المذكرات السابقة">
      {ready && !entries.length && <p className="eq-tl-journal-item eq-tl-muted">لا توجد مذكرات سابقة في هذا الشهر.</p>}
      {entries.map(({ dateKey, text, completed, scheduled, completedHabits }) => <article className="eq-tl-journal-item" key={dateKey}>
        <div className="eq-tl-between">
          <button className="eq-tl-identity" type="button" onClick={() => onInspectDay(dateKey)}>
            {ARABIC_WEEKDAYS[getWeekdayIndex(dateKey)].full} {formatArabicShortDate(dateKey)}
          </button>
          <div className="eq-tl-actions">
            <span className="eq-tl-dots">
              {completedHabits.map(habit => <span key={habit.id} role="img" aria-label={habit.title} title={habit.title}
                style={{ '--eq-tl-habit-color': habit.color } as CSSProperties} />)}
            </span>
            <bdi className="eq-tl-badge" data-tone="green" dir="ltr">{completed}/{scheduled}</bdi>
          </div>
        </div>
        <p dir="auto">{text}</p>
      </article>)}
    </section>
  </>;
}
