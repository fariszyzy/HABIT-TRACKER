import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ARABIC_WEEKDAYS, ElapsedWeekStats } from '../types/habit';
import { formatArabicWeekRange } from '../utils/habitEngine';

export interface WeeklyHeroSummaryProps {
  stats: ElapsedWeekStats;
  todayKey: string;
  isCurrentWeek: boolean;
  todayScheduledCount: number;
  todayRemainingCount: number;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onJumpToday: () => void;
  onInspectDay: (dateKey: string) => void;
}

export function formatHeroSubtext(stats: ElapsedWeekStats, isCurrentWeek: boolean): string {
  const range = formatArabicWeekRange(stats.weekStartKey);
  if (stats.elapsedDaysCount === 0) {
    return `${range} · أسبوع قادم لم يبدأ بعد`;
  }
  if (!isCurrentWeek && stats.elapsedDaysCount === 7) {
    return `${range} · أسبوع منقضٍ (7 من 7 أيام)`;
  }
  if (stats.elapsedDaysCount === 7) {
    return `الأحد – السبت · 7 من 7 أيام منقضية`;
  }
  if (stats.elapsedDaysCount === 1) {
    return `الأحد · 1 من 7 أيام منقضية`;
  }
  const lastElapsedDay = stats.days[stats.elapsedDaysCount - 1];
  const lastDayFull = ARABIC_WEEKDAYS[lastElapsedDay.weekdayIndex]?.full ?? 'اليوم';
  return `الأحد – ${lastDayFull} · ${stats.elapsedDaysCount} من 7 أيام منقضية`;
}

export function WeeklyHeroSummary({
  stats,
  todayKey,
  isCurrentWeek,
  todayScheduledCount,
  todayRemainingCount,
  onPrevWeek,
  onNextWeek,
  onJumpToday,
  onInspectDay,
}: WeeklyHeroSummaryProps) {
  const pct = stats.elapsedPercentage;
  const subtext = formatHeroSubtext(stats, isCurrentWeek);
  const allTodayDone = todayRemainingCount === 0 && todayScheduledCount > 0;
  const badgeText =
    todayRemainingCount > 0
      ? `متبقي ${todayRemainingCount}`
      : allTodayDone
        ? 'أنجزت اليوم ✓'
        : 'لا مهام اليوم';

  return (
    <section className="ht-hero" aria-label="ملخص الأسبوع">
      <div className="ht-hero-stat">
        <div
          className="ht-hero-pct"
          data-testid="weekly-elapsed-percentage"
        >
          {pct !== null ? `${pct}%` : '—'}
        </div>
        <div className="ht-hero-copy">
          <h1 data-testid="weekly-hero-headline">
            {stats.elapsedDaysCount === 0 ? (
              'لا توجد سجلات بعد لهذا الأسبوع'
            ) : (
              <>
                <span className="tabular-nums" data-testid="hero-done-count">
                  {stats.elapsedCompleted}
                </span>{' '}
                من{' '}
                <span className="tabular-nums" data-testid="hero-total-count">
                  {stats.elapsedScheduled}
                </span>{' '}
                عادة منجزة هذا الأسبوع
              </>
            )}
          </h1>
          <p data-testid="weekly-hero-subtext">{subtext}</p>
        </div>
      </div>

      <div className="ht-hero-controls">
        <button
          type="button"
          className="ht-today-pill-btn"
          data-testid="open-today-drawer-btn"
          onClick={() => onInspectDay(todayKey)}
        >
          <span>📝 تفاصيل ومذكرة اليوم</span>
          <span
            className={`ht-badge-rem ${todayRemainingCount === 0 ? 'done' : ''}`}
            data-testid="today-remaining-badge"
          >
            {badgeText}
          </span>
        </button>

        {!isCurrentWeek && (
          <button
            type="button"
            className="ht-week-jump-btn"
            data-testid="jump-current-week-btn"
            onClick={onJumpToday}
          >
            العودة لهذا الأسبوع
          </button>
        )}

        <div className="ht-week-nav" role="group" aria-label="التنقل بين الأسابيع">
          <button
            type="button"
            onClick={onPrevWeek}
            aria-label="الأسبوع السابق"
            data-testid="week-prev-btn"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
          <span data-testid="week-range-label">
            {formatArabicWeekRange(stats.weekStartKey)}
          </span>
          <button
            type="button"
            onClick={onNextWeek}
            aria-label="الأسبوع القادم"
            data-testid="week-next-btn"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
