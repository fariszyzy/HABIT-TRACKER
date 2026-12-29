import { Archive, ChevronLeft } from 'lucide-react';
import type { Habit, MonthlyAnalytics } from '../../types/habit';
import { formatDaysCount, formatScheduledRatioPhrase } from '../../utils/arabicGrammar';
import { resolveHabitIcon } from '../../utils/habitIcons';
import type { YearAnalytics } from '../../utils/yearAnalytics';
import { ProgressRing } from '../ui/ProgressRing';
import { habitColorStyle } from './habitColorStyle';

export function TimelineFolio({ month, year, archiveCount, onOpenArchive, onEdit }: {
  month: MonthlyAnalytics;
  year: YearAnalytics | null;
  archiveCount: number;
  onOpenArchive: () => void;
  onEdit: (habit: Habit) => void;
}) {
  const { weekOverWeekDelta: delta, currentWeekPct, bestWeekRange, bestWeekPercentage } = month;
  const percentage = year ? year.annualAdherencePct : month.monthPercentage;
  const title = year ? 'التزام العام' : 'التزام الشهر';
  const headline = year ? title : delta !== null && delta > 0 ? 'أسبوعك أفضل من السابق'
    : delta === 0 ? 'حافظت على إيقاعك' : 'إيقاعك هذا الأسبوع';
  const ranking = year ? year.topHabitsByYearCompletions.slice(0, 4).map(({ habit, count }) => ({
    habit, value: String(count), fill: count / year.topHabitsByYearCompletions[0].count * 100,
  })) : month.habitStreaks.filter(item => item.currentStreak > 0).slice(0, 4).map(item => ({
    habit: item.habit, value: formatDaysCount(item.currentStreak), fill: item.currentStreak / item.longestStreak * 100,
  }));
  const insight = year ? year.strongestQuarter && <>أقوى ربع · <bdi dir="ltr">Q{year.strongestQuarter.quarter} · {year.strongestQuarter.adherencePct}%</bdi></>
    : delta === null ? 'تظهر المقارنة بعد تسجيل أسبوعين'
      : <>مقارنة بالأسبوع السابق · <bdi dir="ltr">{delta > 0 ? '+' : ''}{delta}</bdi> نقطة مئوية</>;
  const footer = year ? [
    { label: 'أقوى شهر', value: year.bestMonth?.name ?? '—', detail: year.bestMonth?.adherencePct },
    { label: 'الاتساق السنوي', value: percentage == null ? '—' : percentage + '%', detail: null },
  ] : [
    { label: 'التزام الأسبوع', value: currentWeekPct == null ? '—' : currentWeekPct + '%', detail: null },
    { label: 'أفضل أسبوع', value: bestWeekRange ?? '—', detail: bestWeekPercentage },
  ];
  return <aside className="eq-tl-folio" aria-label={year ? 'ملخص العام' : 'ملخص الشهر'}>
    <div className="eq-tl-folio-head">
      <ProgressRing size={58} strokeWidth={5} tone={percentage === 100 ? 'success' : 'accent'} value={percentage ?? 0} label={title}
        centerLabel={percentage === null ? '—' : percentage + '%'} />
      <div className="eq-tl-insight">
        <h2>{headline}</h2>
        <span>{year ? `أنجزت ${year.totalCompletions} مرة في ${year.year}`
          : month.totalScheduled ? formatScheduledRatioPhrase(month.totalCompleted, month.totalScheduled)
            : 'لا توجد مهام مستحقة في هذا الشهر.'}</span>
        {insight && <small>{insight}</small>}
      </div>
    </div>
    <section>
      <div className="eq-tl-section-head"><h3>{year ? 'أكثر العادات إنجازًا' : 'سلاسل الالتزام الحالية'}</h3></div>
      {!ranking.length && <small>تظهر إنجازات العادات هنا.</small>}
      {ranking.map(({ habit, value, fill }) => {
        const Icon = resolveHabitIcon(habit.icon, habit.habitType);
        return <button type="button" className="eq-tl-rank" key={habit.id} style={habitColorStyle(habit.color)} onClick={() => onEdit(habit)}>
          <span className="eq-tl-between">
            <span className="eq-tl-identity"><span className="eq-tl-habit-icon"><Icon size={15} aria-hidden="true" /></span><bdi dir="auto">{habit.title}</bdi></span>
            <strong><bdi>{value}</bdi></strong>
          </span>
          <span className="eq-tl-track" aria-hidden="true"><span style={{ width: fill + '%' }} /></span>
        </button>;
      })}
    </section>
    <button type="button" className="eq-tl-archive-link" onClick={onOpenArchive}>
      <span><Archive size={15} aria-hidden="true" /> الأرشيف والعادات المنتهية</span>
      <span><bdi>{archiveCount}</bdi><ChevronLeft size={14} aria-hidden="true" /></span>
    </button>
    <div className="eq-tl-folio-footer">
      {footer.map(({ label, value, detail }) => <div key={label}>
        <small>{label}</small><strong><bdi>{value}</bdi></strong>
        {detail != null && <small><bdi dir="ltr">{detail}%</bdi></small>}
      </div>)}
    </div>
  </aside>;
}
