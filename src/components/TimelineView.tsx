import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CalendarDays, ChartNoAxesColumnIncreasing, ChevronLeft, ChevronRight, NotebookPen } from 'lucide-react';
import { ARABIC_MONTHS, type Habit, type HabitExcusesMap, type HabitProgressMap, type HabitLogsMap } from '../types/habit';
import { computeHabitDurationProgress, computeMonthlyAnalytics, parseDateKeyUTC } from '../utils/habitEngine';
import { computeYearAnalytics } from '../utils/yearAnalytics';
import type { DayJournalSource } from './DayJournalEditor';
import { MonthlyInsightsSection } from './MonthlyInsightsSection';
import { ArchiveDrawer } from './timeline/ArchiveDrawer';
import { JournalLog } from './timeline/JournalLog';
import { TimelineFolio } from './timeline/TimelineFolio';
import { TimelineSpine } from './timeline/TimelineSpine';
import { YearOverview } from './timeline/YearOverview';

interface TimelineViewProps {
  habits: Habit[];
  archivedHabits: Habit[];
  logs: HabitLogsMap;
  habitProgress?: HabitProgressMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  journal: DayJournalSource;
  archiveOpen: boolean;
  onArchiveOpenChange: (open: boolean) => void;
  onEdit: (habit: Habit) => void;
  onArchive: (habitId: string) => void;
  onRestoreArchived: (habitId: string) => void;
  onDeleteArchived: (habitId: string) => void;
  onInspectDay: (dateKey: string) => void;
}

const TABS = [
  { key: 'month', title: 'الشهر والمسار', Icon: CalendarDays },
  { key: 'journal', title: 'سجل المذكرات', Icon: NotebookPen },
  { key: 'year', title: 'نظرة سنوية', Icon: ChartNoAxesColumnIncreasing },
] as const;

export function TimelineView({
  habits, archivedHabits, logs, excuses, habitProgress, todayKey, journal, archiveOpen, onArchiveOpenChange,
  onEdit, onArchive, onRestoreArchived, onDeleteArchived, onInspectDay,
}: TimelineViewProps) {
  const today = parseDateKeyUTC(todayKey);
  const currentYear = today.getUTCFullYear();
  const currentMonth = currentYear * 12 + today.getUTCMonth();
  const [monthPosition, setMonthPosition] = useState(currentMonth);
  const [yearPosition, setYearPosition] = useState(currentYear);
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('month');
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const yearly = tab === 'year';
  const month = Math.min(monthPosition, currentMonth);
  const year = Math.min(yearPosition, currentYear);
  const monthYear = Math.floor(month / 12);
  const monthIndex = month % 12;
  const monthKey = `${monthYear}-${String(monthIndex + 1).padStart(2, '0')}`;
  const monthly = useMemo(() => computeMonthlyAnalytics(habits, logs, excuses, monthYear, monthIndex, todayKey, habitProgress),
    [habits, logs, excuses, monthYear, monthIndex, todayKey, habitProgress]);
  const annual = useMemo(() => yearly ? computeYearAnalytics(year, habits, logs, excuses, todayKey, habitProgress) : null,
    [yearly, year, habits, logs, excuses, todayKey, habitProgress]);
  const spine = useMemo(() => habits.filter(habit => !habit.archived).map(habit => ({
    habit, progress: computeHabitDurationProgress(habit, logs, todayKey, excuses, habitProgress),
  })), [habits, logs, excuses, todayKey, habitProgress]);
  const finished = spine.filter(({ progress }) => progress.state === 'completed');
  const period = yearly ? 'عام ' + year : ARABIC_MONTHS[monthIndex] + ' ' + monthYear;

  function changePeriod(delta: number) {
    if (yearly) setYearPosition(Math.min(currentYear, year + delta));
    else setMonthPosition(Math.min(currentMonth, month + delta));
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = TABS.length - 1;
    const target = event.key === 'ArrowLeft' ? (index + 1) % TABS.length
      : event.key === 'ArrowRight' ? (index + last) % TABS.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (target === null) return;
    event.preventDefault();
    setTab(TABS[target].key);
    tabButtons.current[target]?.focus();
  }

  return <div className="eq-tl-workspace" dir="rtl" data-testid="timeline-workspace">
    <header className="eq-tl-subbar">
      <h1>الخط الزمني</h1>
      <div className="eq-tl-date-pill">
        <button type="button" aria-label={yearly ? 'العام السابق' : 'الشهر السابق'} onClick={() => changePeriod(-1)}>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
        <button type="button" className="eq-tl-date-label" title={yearly ? 'العودة إلى العام الحالي' : 'العودة إلى الشهر الحالي'}
          onClick={() => { if (yearly) setYearPosition(currentYear); else setMonthPosition(currentMonth); }}>{period}</button>
        <button type="button" aria-label={yearly ? 'العام القادم' : 'الشهر القادم'}
          disabled={yearly ? year === currentYear : month === currentMonth} onClick={() => changePeriod(1)}>
          <ChevronLeft size={15} aria-hidden="true" />
        </button>
      </div>
    </header>
    <div className="eq-tl-tabs-grid">
      <div className="eq-tl-tabs" role="tablist" aria-label="الخط الزمني">
        {TABS.map(({ key, title, Icon }, index) => <button key={key} type="button" role="tab"
          ref={element => { tabButtons.current[index] = element; }} id={`eq-tl-tab-${key}`}
          className="eq-tl-tab" aria-selected={tab === key} aria-controls="eq-tl-panel"
          tabIndex={tab === key ? 0 : -1} onKeyDown={event => handleTabKey(event, index)} onClick={() => setTab(key)}>
          <Icon size={15} aria-hidden="true" /> <span>{title}{key === 'year' && <> <bdi>{year}</bdi></>}</span>
        </button>)}
      </div>
    </div>
    <div className="eq-tl-book">
      <div className="eq-tl-main" id="eq-tl-panel" role="tabpanel" aria-labelledby={`eq-tl-tab-${tab}`}>
        {tab === 'month' && <>
          <MonthlyInsightsSection key={monthKey} analytics={monthly} onInspectDay={onInspectDay} />
          <TimelineSpine entries={spine} todayKey={todayKey} onEdit={onEdit} onArchive={onArchive} />
        </>}
        {tab === 'journal' && <JournalLog source={journal} {...{ habits, logs, excuses, habitProgress, todayKey, monthKey, onInspectDay }} />}
        {annual && <YearOverview analytics={annual} todayKey={todayKey} onInspectDay={onInspectDay}
          onSelectMonth={index => {
            setMonthPosition(Math.min(currentMonth, year * 12 + index));
            setTab('month');
            tabButtons.current[0]?.focus();
          }} />}
      </div>
      <TimelineFolio month={monthly} year={annual} archiveCount={finished.length + archivedHabits.length}
        onOpenArchive={() => onArchiveOpenChange(true)} onEdit={onEdit} />
    </div>
    {archiveOpen && <ArchiveDrawer finished={finished} archived={archivedHabits} onClose={() => onArchiveOpenChange(false)}
      onEdit={onEdit} onArchive={onArchive} onRestore={onRestoreArchived} onDelete={onDeleteArchived} />}
  </div>;
}
