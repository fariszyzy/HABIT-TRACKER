import { useMemo, useState } from 'react';
import { CalendarDays, ChartNoAxesColumnIncreasing, ChevronLeft, ChevronRight } from 'lucide-react';
import { ARABIC_MONTHS, ARABIC_WEEKDAYS, Habit, HabitExcusesMap, HabitLogsMap, MonthlyDayCell } from '../types/habit';
import { formatArabicCount, formatDaysCount, formatScheduledRatioPhrase } from '../utils/arabicGrammar';
import { computeMonthlyAnalytics, formatArabicShortDate, parseDateKeyUTC } from '../utils/habitEngine';
import { resolveHabitIcon } from '../utils/habitIcons';

interface MonthlyInsightsSectionProps {
  habits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  onInspectDay: (dateKey: string) => void;
}

const DAY_LABELS = {
  empty: 'بلا تسجيل', done: 'مكتمل', partial: 'جزئي',
  frozen: 'مجمّد', missed: 'فائت', future: 'قادم', today: 'اليوم',
};

function dayState(cell: MonthlyDayCell) {
  if (cell.isFuture) return 'future';
  if (cell.completedCount > 0) {
    return cell.completedCount === cell.scheduledCount ? 'done' : 'partial';
  }
  if (cell.excusedCount > 0) return 'frozen';
  if (cell.scheduledCount > 0 && !cell.isToday) return 'missed';
  return 'empty';
}

function describeDay(cell: MonthlyDayCell) {
  const state = dayState(cell);
  const counts = cell.scheduledCount > 0 ? formatScheduledRatioPhrase(cell.completedCount, cell.scheduledCount) : '';
  return [formatArabicShortDate(cell.dateKey), DAY_LABELS[state], counts].filter(Boolean).join(' · ');
}

export function MonthlyInsightsSection({
  habits, logs, excuses, todayKey, onInspectDay,
}: MonthlyInsightsSectionProps) {
  const [monthOffset, setMonthOffset] = useState(0);
  const [pinnedDate, setPinnedDate] = useState(todayKey);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const today = parseDateKeyUTC(todayKey);
  const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + monthOffset, 1));
  const viewYear = month.getUTCFullYear();
  const viewMonth = month.getUTCMonth();
  const analytics = useMemo(
    () => computeMonthlyAnalytics(habits, logs, excuses, viewYear, viewMonth, todayKey),
    [habits, logs, excuses, viewYear, viewMonth, todayKey]
  );
  const {
    monthPercentage, totalCompleted, totalScheduled, weekOverWeekDelta: delta,
    bestWeekRange, currentWeekPct, previousWeekPct, habitStreaks, days,
  } = analytics;
  const percentage = monthPercentage ?? 0;
  const longest = habitStreaks.reduce((best, streak) => Math.max(best, streak.longestStreak), 0);
  const topHabitStreaks = useMemo(
    () =>
      habitStreaks
        .map((entry, index) => ({ entry, index }))
        .sort((a, b) => {
          if (b.entry.currentStreak !== a.entry.currentStreak) {
            return b.entry.currentStreak - a.entry.currentStreak;
          }
          if (b.entry.longestStreak !== a.entry.longestStreak) {
            return b.entry.longestStreak - a.entry.longestStreak;
          }
          return a.index - b.index;
        })
        .slice(0, 4)
        .map(({ entry }) => entry),
    [habitStreaks]
  );
  let headline = 'إيقاعك هذا الأسبوع';
  if (habits.length === 0) headline = 'خطوة صغيرة تبدأ بها عاداتك';
  else if (delta !== null && delta > 0) headline = 'أسبوعك أفضل من السابق';
  else if (delta === 0) headline = 'حافظت على إيقاعك';

  let comparison = 'ستظهر المقارنة بعد تسجيل أسبوعين';
  if (delta === 0) comparison = 'نفس نسبة الأسبوع الماضي';
  else if (delta !== null) comparison = 'الفرق عن الأسبوع الماضي ' + (delta > 0 ? '+' : '−') + Math.abs(delta) + ' نقطة مئوية';

  const taskTotal = formatArabicCount(totalScheduled, {
    zero: '0 مهمة', one: 'مهمة واحدة', two: 'مهمتين',
    few: 'مهام', many: 'مهمةً', other: 'مهمة',
  });
  const displayedDay = days.find((cell) => cell.dateKey === (hoveredDate ?? focusedDate ?? pinnedDate));
  const changeMonth = (offset: number) => {
    setHoveredDate(null);
    setFocusedDate(null);
    setMonthOffset(offset);
  };

  return (
    <section className="tl-month">
      <div className="tl-between">
        <h2 className="font-display">ملخص الشهر</h2>
        <div className="tl-month-nav">
          <button type="button" onClick={() => changeMonth(monthOffset - 1)} aria-label="الشهر السابق">
            <ChevronRight aria-hidden="true" />
          </button>
          <button type="button" onClick={() => changeMonth(0)} title="العودة إلى الشهر الحالي">
            {analytics.monthLabel}
          </button>
          <button type="button" onClick={() => changeMonth(monthOffset + 1)} disabled={monthOffset === 0} aria-label="الشهر القادم">
            <ChevronLeft aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="tl-panel tl-rhythm">
        <div className="tl-ring" role="meter" aria-label="التزام الشهر" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage}>
          <svg viewBox="0 0 110 110" fill="none" strokeWidth="8" aria-hidden="true">
            <circle className="tl-ring-track" cx="55" cy="55" r="48" />
            {percentage > 0 && (
              <circle className="tl-ring-fill" cx="55" cy="55" r="48" pathLength="100"
                strokeLinecap="round" strokeDasharray={percentage + ' 100'} transform="rotate(-90 55 55)" />
            )}
          </svg>
          <b dir="ltr">{percentage}%</b>
        </div>
        <div className="tl-rhythm-copy">
          <h3 className="font-display tl-green">{headline}</h3>
          <p>{totalScheduled > 0 ? 'أنجزت ' + totalCompleted + ' من أصل ' + taskTotal + ' في ' + ARABIC_MONTHS[viewMonth] : 'لا توجد مهام مستحقة في هذا الشهر.'}</p>
          <small>{comparison}{longest > 0 && (' · أطول سلسلة لديك ' + formatDaysCount(longest))}</small>
        </div>
        <div className="tl-rhythm-stats">
          <div><small>أفضل أسبوع</small><strong>{bestWeekRange ?? '—'}</strong></div>
          <div>
            <small>التزام الأسبوع</small>
            <strong className="tl-green">{currentWeekPct === null ? '—' : <bdi dir="ltr">{currentWeekPct}%</bdi>}</strong>
            {previousWeekPct !== null && <small>مقابل <bdi dir="ltr">{previousWeekPct}%</bdi> الأسبوع السابق</small>}
          </div>
        </div>
      </div>

      <div className="tl-month-grid">
        <section className="tl-panel" aria-labelledby="tl-calendar-heading">
          <div className="tl-between">
            <h2 id="tl-calendar-heading" className="font-display">خريطة الالتزام اليومية</h2>
            <CalendarDays className="tl-section-icon" aria-hidden="true" />
          </div>
          <div className="tl-calendar">
            {ARABIC_WEEKDAYS.map((day) => <small key={day.index}>{day.short}</small>)}
            {Array.from({ length: analytics.leadingEmptySlots }, (_, i) => <span key={i} aria-hidden="true" />)}
            {days.map((cell) => (
              <button
                key={cell.dateKey}
                type="button"
                className="tl-day"
                data-state={dayState(cell)}
                data-date={cell.dateKey}
                aria-current={cell.isToday ? 'date' : undefined}
                aria-label={describeDay(cell)}
                onMouseEnter={() => setHoveredDate(cell.dateKey)}
                onMouseLeave={() => setHoveredDate(null)}
                onFocus={() => setFocusedDate(cell.dateKey)}
                onBlur={() => setFocusedDate(null)}
                onClick={() => {
                  setPinnedDate(cell.dateKey);
                  onInspectDay(cell.dateKey);
                }}
              >
                {cell.dayNumber}
              </button>
            ))}
          </div>
          <div className="tl-legend">
            {Object.entries(DAY_LABELS).map(([state, label]) => (
              <span key={state}><i data-state={state} aria-hidden="true" />{label}</span>
            ))}
          </div>
          <div className="tl-dayinfo" role="status">
            <CalendarDays aria-hidden="true" />
            {displayedDay ? describeDay(displayedDay) : 'اختر يومًا لعرض تفاصيله.'}
          </div>
        </section>

        <section className="tl-panel">
          <div className="tl-between">
            <h2 className="font-display">أقوى سلاسل الالتزام</h2>
            <ChartNoAxesColumnIncreasing className="tl-section-icon" aria-hidden="true" />
          </div>
          {topHabitStreaks.length === 0 && <p className="tl-empty">تظهر سلاسل التزامك هنا بعد إضافة عاداتك.</p>}
          {topHabitStreaks.map(({ habit, currentStreak, longestStreak }) => {
            const Icon = resolveHabitIcon(habit.icon, habit.habitType);
            const width = longestStreak > 0 ? (currentStreak / longestStreak) * 100 : 0;
            return (
              <div className="tl-streak" key={habit.id}>
                <div className="tl-between">
                  <b className="tl-identity"><Icon aria-hidden="true" />{habit.title}</b>
                  <strong className="tl-green">{formatDaysCount(currentStreak)}</strong>
                </div>
                <div className="tl-streak-track" aria-hidden="true"><span style={{ width: width + '%' }} /></div>
                <small>أطول سلسلة · {formatDaysCount(longestStreak)}</small>
              </div>
            );
          })}
        </section>
      </div>
    </section>
  );
}
