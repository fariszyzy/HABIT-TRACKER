import { Sparkles } from 'lucide-react';
import type { YearAnalytics } from '../../utils/yearAnalytics';
import { ImpactTiles } from './ImpactTiles';
import { Milestones } from './Milestones';
import { MonthPillars } from './MonthPillars';
import { YearTapestry } from './YearTapestry';

export function YearOverview({ analytics, todayKey, onSelectMonth, onInspectDay }: {
  analytics: YearAnalytics;
  todayKey: string;
  onSelectMonth: (index: number) => void;
  onInspectDay: (dateKey: string) => void;
}) {
  const { year, totalCompletions, perfectDaysCount, longestYearStreak, impactTiles, days, months, milestones } = analytics;
  return <>
    <section className="eq-tl-year-hero">
      <div className="eq-tl-year-hero-top">
        <div>
          <div className="eq-tl-kicker"><Sparkles size={14} aria-hidden="true" /> حصاد عام {year}</div>
          <h2><bdi data-testid="timeline-year-completions">{totalCompletions}</bdi> إنجازًا خلال العام</h2>
        </div>
        <div className="eq-tl-year-kpis">
          <div><strong>{perfectDaysCount}</strong><small>أيام مثالية</small></div>
          <div><strong>{longestYearStreak?.count ?? 0}</strong><small>أطول سلسلة</small></div>
        </div>
      </div>
      <ImpactTiles tiles={impactTiles} />
    </section>
    <YearTapestry key={year} days={days} months={months} onInspectDay={onInspectDay} />
    <MonthPillars months={months} year={year} todayKey={todayKey} onSelectMonth={onSelectMonth} />
    <Milestones milestones={milestones} />
  </>;
}
