import { useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, HelpCircle } from 'lucide-react';
import {
  ARABIC_WEEKDAYS,
  DayNotesMap,
  ElapsedWeekStats,
  HabitLogNotesMap,
} from '../types/habit';
import { formatCompletedRatioSentence } from '../utils/arabicGrammar';
import { formatArabicShortDate, formatArabicWeekRange } from '../utils/habitEngine';

interface WeeklyHeroSummaryProps {
  stats: ElapsedWeekStats;
  todayKey: string;
  isCurrentWeek: boolean;
  todayScheduledCount: number;
  todayRemainingCount: number;
  dayNotes: DayNotesMap;
  logNotes: HabitLogNotesMap;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onJumpToday: () => void;
  onInspectDay: (dateKey: string) => void;
}

export function WeeklyHeroSummary({
  stats,
  todayKey,
  isCurrentWeek,
  todayScheduledCount,
  todayRemainingCount,
  dayNotes,
  logNotes,
  onPrevWeek,
  onNextWeek,
  onJumpToday,
  onInspectDay,
}: WeeklyHeroSummaryProps) {
  const [showRuleTip, setShowRuleTip] = useState(false);

  const pct = stats.elapsedPercentage;
  const pctColor =
    pct === null
      ? '#A68460'
      : pct === 100
        ? '#0F8A5F'
        : pct >= 70
          ? '#A68460'
          : '#C5532A';

  const lastElapsedDay =
    stats.elapsedDaysCount > 0 ? stats.days[stats.elapsedDaysCount - 1] : null;
  const elapsedRangeLabel =
    stats.elapsedDaysCount === 0
      ? 'أسبوع قادم لم يبدأ بعد'
      : stats.elapsedDaysCount === 7
        ? 'الأسبوع كامل (الأحد – السبت)'
        : stats.elapsedDaysCount === 1
          ? `الأحد فقط (${formatArabicShortDate(stats.weekStartKey)})`
          : `الأحد – ${ARABIC_WEEKDAYS[lastElapsedDay!.weekdayIndex].full} (${stats.elapsedDaysCount} من 7 أيام منقضية)`;

  const hasNoteForDate = (dateKey: string): boolean => {
    if (dayNotes[dateKey]?.trim()) return true;
    const suffix = `_${dateKey}`;
    return Object.entries(logNotes).some(([k, v]) => k.endsWith(suffix) && v.trim().length > 0);
  };

  return (
    <section className="pt-8 sm:pt-10 pb-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        {/* Clean Editorial Hero Statement */}
        <div className="space-y-2.5 max-w-2xl">
          <h1 className="font-display text-3xl sm:text-[42px] font-bold leading-[1.2] tracking-tight text-[#1C1917] [text-wrap:balance]">
            <span
              className="tabular-nums transition-colors duration-300"
              style={{ color: pctColor }}
              data-testid="weekly-elapsed-percentage"
            >
              {pct !== null ? `${pct}%` : '—'}
            </span>{' '}
            <span>التزامك من الأسبوع،</span>
            <br />
            <span className="tabular-nums">
              {formatCompletedRatioSentence(stats.elapsedCompleted, stats.elapsedScheduled)}
            </span>
          </h1>

          <div className="relative flex flex-wrap items-center gap-2 text-sm text-[#78716C] leading-relaxed">
            <span>{elapsedRangeLabel}</span>
            {isCurrentWeek && (
              <button
                type="button"
                onClick={() => setShowRuleTip((v) => !v)}
                aria-expanded={showRuleTip}
                aria-label="كيف تُحسب نسبة الأسبوع؟"
                title="كيف تُحسب نسبة الأسبوع؟"
                className="w-5 h-5 rounded-full text-[#A8A29E] hover:text-[#1C1917] hover:bg-[#1C1917]/[0.06] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
            )}
            {showRuleTip && (
              <div
                role="note"
                className="w-full sm:w-auto text-xs text-[#57534E] bg-white border border-[#1C1917]/[0.09] rounded-xl px-3 py-2 shadow-xs"
              >
                تُحسب النسبة من الأيام المنقضية فقط (من الأحد حتى اليوم)، ولا تُنقص الأيام القادمة أو
                أيام الراحة والعذر من نسبتك.
              </div>
            )}
          </div>
        </div>

        {/* Clean Week Navigator */}
        <div className="flex items-center gap-2 shrink-0 self-start lg:self-end">
          <button
            type="button"
            onClick={onPrevWeek}
            aria-label="الأسبوع السابق"
            className="w-10 h-10 rounded-xl bg-white border border-[#1C1917]/[0.07] text-[#57534E] hover:text-[#1C1917] hover:border-[#1C1917]/15 inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onJumpToday}
            className={`h-10 px-4 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
              isCurrentWeek
                ? 'bg-white border-[#1C1917]/[0.09] text-[#1C1917]'
                : 'bg-[#1C1917] border-[#1C1917] text-[#F6F3EE] hover:bg-[#292524]'
            }`}
          >
            {isCurrentWeek ? formatArabicWeekRange(stats.weekStartKey) : 'العودة لهذا الأسبوع'}
          </button>

          <button
            type="button"
            onClick={onNextWeek}
            aria-label="الأسبوع القادم"
            className="w-10 h-10 rounded-xl bg-white border border-[#1C1917]/[0.07] text-[#57534E] hover:text-[#1C1917] hover:border-[#1C1917]/15 inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Interactive 7-Day Chromatic Rhythm Ribbon */}
      <div className="mt-7 bg-white rounded-2xl border border-[#1C1917]/[0.06] px-4 sm:px-5 pt-3.5 pb-4 shadow-[0_1px_2px_rgba(41,33,24,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3 px-0.5">
          <span className="text-[11px] sm:text-xs text-[#78716C]">
            اضغط على أي يوم لعرض عاداته وإضافة ملاحظاتك
          </span>

          <button
            type="button"
            onClick={() => onInspectDay(todayKey)}
            className="h-8 px-3 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/[0.09] text-xs font-semibold text-[#1C1917] hover:bg-[#EFEAE2] hover:border-[#1C1917]/18 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-[#A68460] shrink-0" aria-hidden="true" />
            <span>مذكّرة وتفاصيل اليوم</span>
            {todayRemainingCount > 0 ? (
              <span className="text-[#A68460] font-mono font-medium tabular-nums">
                · متبقي {todayRemainingCount}
              </span>
            ) : todayScheduledCount > 0 ? (
              <span className="text-[#0F8A5F] font-medium">· مكتمل</span>
            ) : null}
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1.5 sm:gap-3">
          {stats.days.map((day) => {
            const dayName = ARABIC_WEEKDAYS[day.weekdayIndex];
            const dayNumber = day.dateKey.slice(8, 10);
            const dayPct =
              day.isElapsed && day.scheduledCount > 0
                ? Math.round((day.completedCount / day.scheduledCount) * 100)
                : 0;
            const hasNote = hasNoteForDate(day.dateKey);

            return (
              <button
                key={day.dateKey}
                type="button"
                onClick={() => onInspectDay(day.dateKey)}
                aria-label={`عرض تفاصيل وملاحظات يوم ${dayName.full} ${formatArabicShortDate(day.dateKey)}`}
                className={`relative text-right rounded-xl p-2 sm:p-2.5 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C1917] ${
                  day.isToday
                    ? 'bg-[#F6F3EE] ring-1 ring-[#1C1917]/15 hover:ring-[#1C1917]/30'
                    : day.isFuture
                      ? 'bg-[#FAF8F5] opacity-65 hover:opacity-100'
                      : 'bg-transparent hover:bg-[#F6F3EE]/80'
                }`}
              >
                <div className="flex flex-col sm:flex-row items-center sm:justify-between gap-0.5 sm:gap-1 mb-2">
                  <span
                    className={`text-[11px] sm:text-xs font-medium whitespace-nowrap ${
                      day.isToday
                        ? 'text-[#1C1917] font-semibold'
                        : day.isFuture
                          ? 'text-[#A8A29E]'
                          : 'text-[#57534E]'
                    }`}
                  >
                    <span className="sm:hidden">{dayName.letter}</span>
                    <span className="hidden sm:inline">{dayName.short}</span>
                  </span>
                  <div className="flex items-center gap-1">
                    {hasNote && (
                      <FileText className="w-3 h-3 text-[#A68460]" aria-label="يوجد ملاحظة" />
                    )}
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        day.isToday ? 'text-[#A68460] font-semibold' : 'text-[#A8A29E]'
                      }`}
                    >
                      {dayNumber}
                    </span>
                  </div>
                </div>

                {/* Stacked chromatic habit bars for this day */}
                <div className="h-2.5 w-full bg-[#EFEAE2] rounded-full overflow-hidden flex gap-[2px]">
                  {day.isElapsed && day.scheduledCount > 0
                    ? day.completedColors.map((hex, i) => (
                        <span
                          key={`${day.dateKey}-${i}`}
                          className="h-full transition-all duration-300"
                          style={{
                            width: `${100 / day.scheduledCount}%`,
                            backgroundColor: hex,
                          }}
                        />
                      ))
                    : null}
                </div>

                <div className="mt-1.5 flex items-center justify-center sm:justify-between text-[10px] sm:text-[11px] tabular-nums">
                  {day.isFuture ? (
                    <span className="text-[#A8A29E]">قادم</span>
                  ) : day.scheduledCount === 0 ? (
                    <span className="text-[#A8A29E]">
                      {day.excusedCount > 0 ? 'عذر' : 'راحة'}
                    </span>
                  ) : (
                    <>
                      <span
                        className={
                          dayPct === 100
                            ? 'text-[#0F8A5F] font-semibold font-mono'
                            : 'text-[#57534E] font-mono'
                        }
                      >
                        {day.completedCount}/{day.scheduledCount}
                      </span>
                      {day.dateKey === todayKey && (
                        <span className="text-[#A68460] font-medium hidden sm:inline">اليوم</span>
                      )}
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
