import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Flame, TrendingDown, TrendingUp, Trophy } from 'lucide-react';
import { ARABIC_WEEKDAYS, Habit, HabitExcusesMap, HabitLogsMap } from '../types/habit';
import { formatDaysCount, formatLoggedAchievements } from '../utils/arabicGrammar';
import { computeMonthlyAnalytics, formatArabicShortDate, parseDateKeyUTC } from '../utils/habitEngine';
import { resolveHabitIcon } from '../utils/habitIcons';

interface MonthlyInsightsSectionProps {
  habits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  onInspectDay: (dateKey: string) => void;
}

const HEATMAP_STYLES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-[#F5F2EC] text-[#A8A29E]',
  1: 'bg-[#F6E4D1] text-[#8C5B2E]',
  2: 'bg-[#E6C59E] text-[#5C3A1B]',
  3: 'bg-[#6CB894] text-white',
  4: 'bg-[#0F8A5F] text-white font-semibold',
};

export function MonthlyInsightsSection({
  habits,
  logs,
  excuses,
  todayKey,
  onInspectDay,
}: MonthlyInsightsSectionProps) {
  const todayDt = parseDateKeyUTC(todayKey);
  const [monthOffset, setMonthOffset] = useState(0);

  const { viewYear, viewMonth } = useMemo(() => {
    const dt = new Date(Date.UTC(todayDt.getUTCFullYear(), todayDt.getUTCMonth() + monthOffset, 1));
    return { viewYear: dt.getUTCFullYear(), viewMonth: dt.getUTCMonth() };
  }, [todayDt, monthOffset]);

  const analytics = useMemo(
    () => computeMonthlyAnalytics(habits, logs, excuses, viewYear, viewMonth, todayKey),
    [habits, logs, excuses, viewYear, viewMonth, todayKey]
  );

  const delta = analytics.weekOverWeekDelta;

  return (
    <section className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#1C1917]/[0.08] pb-3">
        <div>
          <h2 className="font-display text-lg font-bold text-[#1C1917]">
            النظرة الشهرية وسلاسل الالتزام
          </h2>
          <p className="text-xs text-[#78716C] mt-0.5">
            اضغط على أي يوم في الخريطة الشهرية لاستعراض عاداته وملاحظاته.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMonthOffset((m) => m - 1)}
            aria-label="الشهر السابق"
            className="w-9 h-9 rounded-xl bg-white border border-[#1C1917]/[0.08] text-[#57534E] hover:text-[#1C1917] inline-flex items-center justify-center cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setMonthOffset(0)}
            className="h-9 px-3.5 rounded-xl bg-white border border-[#1C1917]/[0.08] text-xs font-semibold text-[#1C1917] whitespace-nowrap cursor-pointer"
          >
            {analytics.monthLabel}
          </button>
          <button
            type="button"
            disabled={monthOffset >= 0}
            onClick={() => setMonthOffset((m) => Math.min(0, m + 1))}
            aria-label="الشهر القادم"
            className="w-9 h-9 rounded-xl bg-white border border-[#1C1917]/[0.08] text-[#57534E] hover:text-[#1C1917] inline-flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-default"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 3 Compact Editorial Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="card-editorial rounded-2xl p-4 space-y-1">
          <div className="text-xs text-[#78716C]">التزام {analytics.monthLabel}</div>
          <div className="font-display text-2xl font-bold text-[#1C1917] tabular-nums">
            {analytics.monthPercentage !== null ? `${analytics.monthPercentage}%` : '—'}
          </div>
          <div className="text-xs text-[#78716C]">
            {formatLoggedAchievements(analytics.totalCompleted)}
          </div>
        </div>

        <div className="card-editorial rounded-2xl p-4 space-y-1">
          <div className="text-xs text-[#78716C] flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-[#D9820B]" aria-hidden="true" />
            <span>أفضل أسبوع في الشهر</span>
          </div>
          <div className="font-display text-2xl font-bold text-[#0F8A5F] tabular-nums">
            {analytics.bestWeekPercentage !== null ? `${analytics.bestWeekPercentage}%` : '—'}
          </div>
          <div className="text-xs text-[#78716C] truncate">
            {analytics.bestWeekRange || 'لا توجد بيانات كافية بعد'}
          </div>
        </div>

        <div className="card-editorial rounded-2xl p-4 space-y-1">
          <div className="text-xs text-[#78716C]">مقارنة بالأسبوع الماضي</div>
          <div className="font-display text-2xl font-bold tabular-nums flex items-center gap-1.5">
            {delta !== null ? (
              <>
                <span className={delta >= 0 ? 'text-[#0F8A5F]' : 'text-[#C53520]'}>
                  {delta > 0 ? `+${delta}%` : `${delta}%`}
                </span>
                {delta >= 0 ? (
                  <TrendingUp className="w-4 h-4 text-[#0F8A5F]" aria-hidden="true" />
                ) : (
                  <TrendingDown className="w-4 h-4 text-[#C53520]" aria-hidden="true" />
                )}
              </>
            ) : (
              <span className="text-[#1C1917]">
                {analytics.currentWeekPct !== null ? `${analytics.currentWeekPct}%` : '—'}
              </span>
            )}
          </div>
          <div className="text-xs text-[#78716C]">
            {analytics.previousWeekPct !== null
              ? `الأسبوع السابق كان ${analytics.previousWeekPct}%`
              : 'أسبوعك الأول في التسجيل'}
          </div>
        </div>
      </div>

      {/* Heatmap Calendar + Habit Streak Leaderboard */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Monthly Heatmap Grid */}
        <div className="lg:col-span-7 card-editorial rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-sm font-bold text-[#1C1917]">
              خريطة الالتزام اليومية
            </span>
            <div className="flex items-center gap-1.5 text-[10px] text-[#78716C]">
              <span>أقل</span>
              {([0, 1, 2, 3, 4] as const).map((lvl) => (
                <span
                  key={lvl}
                  className={`w-3 h-3 rounded-[4px] ${HEATMAP_STYLES[lvl]}`}
                  aria-hidden="true"
                />
              ))}
              <span>100%</span>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center">
            {ARABIC_WEEKDAYS.map((d) => (
              <div key={d.index} className="text-[11px] font-medium text-[#A8A29E] pb-1">
                {d.short}
              </div>
            ))}

            {Array.from({ length: analytics.leadingEmptySlots }).map((_, idx) => (
              <div key={`empty-${idx}`} aria-hidden="true" />
            ))}

            {analytics.days.map((cell) => (
              <button
                key={cell.dateKey}
                type="button"
                onClick={() => onInspectDay(cell.dateKey)}
                title={`${formatArabicShortDate(cell.dateKey)}${
                  cell.percentage !== null ? ` · ${cell.percentage}% (${cell.completedCount}/${cell.scheduledCount})` : ''
                }`}
                className={`h-10 rounded-xl text-xs font-mono tabular-nums flex flex-col items-center justify-center transition-transform hover:scale-[1.04] cursor-pointer ${
                  cell.isFuture
                    ? 'bg-[#FAF8F4] text-[#D6D0C6]'
                    : HEATMAP_STYLES[cell.intensity]
                } ${cell.isToday ? 'ring-2 ring-[#1C1917] ring-offset-1' : ''}`}
              >
                <span>{cell.dayNumber}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Streaks Per Habit */}
        <div className="lg:col-span-5 card-editorial rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="font-display text-sm font-bold text-[#1C1917]">
              أطول سلاسل الالتزام
            </span>
            <Flame className="w-4 h-4 text-[#D9820B]" aria-hidden="true" />
          </div>

          {analytics.habitStreaks.length === 0 ? (
            <p className="text-xs text-[#78716C] py-4">
              أضف عاداتك وسجّل إنجازاتك لتظهر سلاسل التزامك هنا.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[360px] overflow-y-auto pl-1">
              {analytics.habitStreaks.map(({ habit, currentStreak, longestStreak, totalCompleted }) => {
                const Icon = resolveHabitIcon(habit.icon, habit.habitType);
                return (
                  <div
                    key={habit.id}
                    className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF8F4] px-3 py-2.5 border border-[#1C1917]/[0.05]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${habit.color}1C`, color: habit.color }}
                        aria-hidden="true"
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#1C1917] truncate">
                          {habit.title}
                        </div>
                        <div className="text-[11px] text-[#78716C]">
                          {formatLoggedAchievements(totalCompleted)}
                        </div>
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      <div className="text-xs font-semibold text-[#1C1917] tabular-nums">
                        الحالية: {formatDaysCount(currentStreak)}
                      </div>
                      <div className="text-[11px] text-[#A68460] tabular-nums">
                        الأطول: {formatDaysCount(longestStreak)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
