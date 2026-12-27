import type { YearMonth } from '../../utils/yearAnalytics';

export function MonthPillars({ months, year, todayKey, onSelectMonth }: {
  months: YearMonth[];
  year: number;
  todayKey: string;
  onSelectMonth: (index: number) => void;
}) {
  return <section className="eq-tl-year-section" aria-label="الالتزام حسب الشهر">
    <div className="eq-tl-section-head"><h2>إيقاع الشهور</h2><small>اختر شهرًا لعرض تقويمه</small></div>
    <div className="eq-tl-pillars">
      {months.map(month => <button key={month.monthIndex} type="button" className="eq-tl-pillar"
        data-current={month.isCurrent} data-best={month.isBest}
        disabled={year === Number(todayKey.slice(0, 4)) && month.monthIndex >= Number(todayKey.slice(5, 7))}
        aria-label={`${month.name} ${year} · ${month.adherencePct === null ? 'لا عادات مستحقة' : month.adherencePct + '%'}`}
        onClick={() => onSelectMonth(month.monthIndex)}>
        {month.isBest && <span className="eq-tl-best">الأقوى</span>}
        <bdi dir="ltr">{month.adherencePct === null ? '—' : month.adherencePct + '%'}</bdi>
        <span className="eq-tl-pillar-track" aria-hidden="true"><i style={{ height: (month.adherencePct ?? 0) + '%' }} /></span>
        <span>{month.name}</span>
      </button>)}
    </div>
  </section>;
}
