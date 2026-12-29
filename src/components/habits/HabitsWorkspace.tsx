import { getDailyTarget } from '../../utils/habitProgress';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ARABIC_WEEKDAYS, type ElapsedWeekStats, type Habit, type HabitExcusesMap, type HabitProgressMap, type HabitLogsMap } from '../../types/habit';
import { addDays, computeElapsedWeekStats, getHabitLifecycleState, getWeekdayIndex, getWeekStartKey } from '../../utils/habitEngine';
import { isPendingHabitCell, type HabitFilter, type HabitSort, type SmlePreviewQueue } from '../../utils/habitPresentation';
import { subscribeCelebrations } from '../../utils/celebration';
import type { DayJournalSource } from '../DayJournalEditor';
import { HabitDayFolio } from './HabitDayFolio';
import { HabitFilters } from './HabitFilters';
import { HabitRow } from './HabitRow';
import { isScheduledCell, WeekDayTabs } from './WeekDayTabs';

interface HabitsWorkspaceProps {
  active?: boolean;
  habits: Habit[]; archiveCount: number; logs: HabitLogsMap; excuses: HabitExcusesMap; today: string;
  journal: DayJournalSource; journalActive?: boolean; linkedSmleId: string; smle: SmlePreviewQueue;
  habitProgress?: HabitProgressMap;
  onAdjust?: (id: string, date: string, delta: 1 | -1) => void;
  onToggle: (habitId: string, dateKey: string) => void; onInspect: (dateKey: string) => void;
  onEdit: (habit: Habit) => void; onAdd: () => void; onArchive: () => void; onLaunchSmle: (id: string) => void;
}

function compareRows(a: Habit, b: Habit, week: ElapsedWeekStats, sort: HabitSort) {
  const first = week.perHabit[a.id];
  const second = week.perHabit[b.id];
  if (sort === 'rate') return (second.elapsedPercentage ?? -1) - (first.elapsedPercentage ?? -1) || a.order - b.order;
  if (sort === 'freq') return second.elapsedScheduled - first.elapsedScheduled
    || second.fullWeekScheduled - first.fullWeekScheduled || a.order - b.order;
  return a.order - b.order;
}

export function HabitsWorkspace({
  active = true, habits, archiveCount, logs, excuses, today, habitProgress, onAdjust, journal, journalActive = true, linkedSmleId, smle,
  onToggle, onInspect, onEdit, onAdd, onArchive, onLaunchSmle,
}: HabitsWorkspaceProps) {
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState<HabitFilter>('all');
  const [pending, setPending] = useState(false);
  const [sort, setSort] = useState<HabitSort>('priority');
  const [search, setSearch] = useState('');
  const [pinnedRows, setPinnedRows] = useState<{ context: string; ids: string[] } | null>(null);
  const [subbarStuck, setSubbarStuck] = useState(false);
  const [celebratingHabitId, setCelebratingHabitId] = useState<string | null>(null);
  const [celebratingAllDone, setCelebratingAllDone] = useState(false);
  const subbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;
    let rowTimer = 0;
    let dayTimer = 0;
    const unsubscribe = subscribeCelebrations(event => {
      if ((event.tier === 'habit-complete' || event.tier === 'all-done') && event.habitId) {
        window.clearTimeout(rowTimer);
        setCelebratingHabitId(event.habitId);
        rowTimer = window.setTimeout(() => setCelebratingHabitId(null), 700);
      }
      if (event.tier === 'all-done') {
        window.clearTimeout(dayTimer);
        setCelebratingAllDone(true);
        dayTimer = window.setTimeout(() => setCelebratingAllDone(false), 1800);
      }
    });
    return () => {
      window.clearTimeout(rowTimer);
      window.clearTimeout(dayTimer);
      unsubscribe();
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const subbar = subbarRef.current;
    const scroller = subbar?.closest('.eq-main');
    if (!subbar || !scroller) return;
    let rafId = 0;

    const updateStuck = () => {
      rafId = 0;
      const isStuck = scroller.scrollTop > 4
        && subbar.getBoundingClientRect().top <= scroller.getBoundingClientRect().top + 1;
      setSubbarStuck((prev) => (prev === isStuck ? prev : isStuck));
    };

    const scheduleUpdate = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateStuck);
    };

    updateStuck();
    scroller.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      scroller.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [active]);

  const weekStart = addDays(getWeekStartKey(today), offset * 7);
  const week = useMemo(() => computeElapsedWeekStats(habits, logs, weekStart, today, excuses, habitProgress),
    [habits, logs, weekStart, today, excuses, habitProgress]);
  const selected = picked && week.weekDates.includes(picked) ? picked
    : offset === 0 ? today : addDays(weekStart, getWeekdayIndex(today));
  const rowContext = JSON.stringify([active, today, selected, weekStart, filter, pending, sort, search]);
  const pinnedIds = pinnedRows?.context === rowContext ? pinnedRows.ids : undefined;
  if (pinnedRows && !pinnedIds) setPinnedRows(null);
  if (!active) return null;

  const dayLabel = selected === today ? 'اليوم' : ARABIC_WEEKDAYS[getWeekdayIndex(selected)].full;
  const upcoming = habits.filter(habit => getHabitLifecycleState(habit, today) === 'upcoming')
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.order - b.order);
  const rows = habits.filter(habit => !habit.archived && habit.startDate <= today && habit.startDate <= week.weekEndKey);
  const many = rows.filter(habit => getHabitLifecycleState(habit, today) === 'active').length >= 9;
  const cell = (habit: Habit) => week.perHabit[habit.id].cells[selected];
  const pendingCount = rows.filter(habit => isPendingHabitCell(cell(habit))).length;
  const query = search.trim().toLowerCase();
  const matching = rows.filter(habit => {
    if (query && !habit.title.toLowerCase().includes(query) && !habit.note.toLowerCase().includes(query)) return false;
    if (pending && !isPendingHabitCell(cell(habit))) return false;
    if (filter === 'scheduled') return isScheduledCell(cell(habit));
    if (filter === 'build' || filter === 'quit') return (habit.habitType || 'build') === filter;
    return true;
  }).sort((a, b) => compareRows(a, b, week, sort));
  const filtered = pinnedIds ? [
    ...pinnedIds.flatMap(id => {
      const habit = rows.find(row => row.id === id);
      return habit ? [habit] : [];
    }),
    ...matching.filter(habit => !pinnedIds.includes(habit.id)),
  ] : matching;
  const pinRow = (id: string) => {
    // Capture the visible order before completion changes the pending filter or rate.
    if ((pending || sort === 'rate') && (!pinnedIds || !pinnedIds.includes(id))) {
      setPinnedRows({ context: rowContext, ids: filtered.map(habit => habit.id) });
    }
  };
  const toggleRow = (id: string, date: string) => {
    pinRow(id);
    onToggle(id, date);
  };
  const adjustRow = (id: string, date: string, delta: 1 | -1) => {
    pinRow(id);
    onAdjust?.(id, date, delta);
  };
  const isScheduledForDay = (habit: Habit) => {
    const status = cell(habit);
    return isPendingHabitCell(status) || (selected <= today && (status === 'completed' || status === 'excused'));
  };
  const groups = sort === 'priority' ? [
    { label: '', items: filtered.filter(isScheduledForDay) },
    { label: 'راحة مجدولة', items: filtered.filter(habit => cell(habit) === 'rest') },
    { label: 'خارج سجل اليوم', items: filtered.filter(habit => cell(habit) === 'outside'
      || cell(habit) === 'upcoming' || (selected > today && cell(habit) === 'completed')) },
  ] : [{ label: '', items: filtered }];

  return (
    <section className="eq-habits-workspace" dir="rtl" aria-label="العادات" data-testid="habits-workspace"
      data-counted={rows.some(habit => getDailyTarget(habit) > 1 ||
        Object.values(week.perHabit[habit.id].progress ?? {}).some(entry => entry.target > 1))}>
      <HabitFilters subbarRef={subbarRef} stuck={subbarStuck}
        weekStart={weekStart} isCurrent={offset === 0} percentage={week.elapsedPercentage}
        completed={week.elapsedCompleted} scheduled={week.elapsedScheduled}
        pending={pending} pendingCount={pendingCount} dayLabel={dayLabel} search={search}
        filter={filter} sort={sort} archiveCount={archiveCount} onSearch={setSearch} onPending={setPending}
        onFilter={setFilter} onSort={setSort} onArchive={onArchive}
        onWeek={direction => { setOffset(offset + direction); setPicked(null); }}
        onToday={() => { setOffset(0); setPicked(null); }} />
      <WeekDayTabs stats={week} habits={habits.filter(habit => !habit.archived)} selected={selected} onSelect={setPicked} />
      <div className="eq-h-book" id="eq-h-day-panel" role="tabpanel" aria-labelledby={'eq-h-tab-' + selected}>
        <div className="eq-h-list" data-many={many} data-testid="habit-list">
          <div className="eq-h-list-head">
            <span>{many ? `عرض ${filtered.length} من ${rows.length} عادة` : 'العادات'}</span>
            <div className="eq-h-strip-head" aria-hidden="true">
              <div className="eq-h-columns">
                {week.days.map(day => <span key={day.dateKey} data-selected={day.dateKey === selected}>
                  {ARABIC_WEEKDAYS[day.weekdayIndex].letter}</span>)}
              </div>
              <span>الأسبوع</span>
            </div>
          </div>
          {filtered.length === 0 && <div className="eq-h-empty">
            <p>{rows.length ? 'لا توجد عادات تطابق التصفية.' : 'لا توجد عادات في سجل هذا الأسبوع.'}</p>
            {(search || pending || filter !== 'all') && <button className="eq-h-button" type="button"
              onClick={() => { setSearch(''); setPending(false); setFilter('all'); }}>عرض كل العادات</button>}
            <button className="eq-h-button" type="button" onClick={onAdd}>إضافة عادة</button>
          </div>}
          {groups.filter(group => group.items.length).map(group => (
            <div key={group.label || 'scheduled'}>
              {group.label && <div className="eq-h-group">{group.label}</div>}
              {group.items.map(habit => <HabitRow key={habit.id} habit={habit} week={week} selected={selected}
                today={today} logs={logs} excuses={excuses} habitProgress={habitProgress} smle={habit.id === linkedSmleId ? smle : undefined}
                celebrating={celebratingHabitId === habit.id}
                onToggle={toggleRow} onAdjust={onAdjust ? adjustRow : undefined} onEdit={onEdit} onLaunchSmle={onLaunchSmle} />)}
            </div>
          ))}
        </div>
        <HabitDayFolio week={week} selected={selected} today={today} habits={habits.filter(habit => !habit.archived)}
          upcoming={upcoming} journal={journal} journalActive={journalActive} celebratingAllDone={celebratingAllDone}
          onInspect={onInspect} onEdit={onEdit} />
      </div>
    </section>
  );
}
