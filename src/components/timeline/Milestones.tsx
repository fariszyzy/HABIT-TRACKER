import { Flag, Flame, Star } from 'lucide-react';
import { ARABIC_MONTHS } from '../../types/habit';
import { formatArabicShortDate } from '../../utils/habitEngine';
import type { YearMilestone } from '../../utils/yearAnalytics';

export function Milestones({ milestones }: { milestones: YearMilestone[] }) {
  return <section className="eq-tl-milestones">
    <div className="eq-tl-section-head"><h2>محطات العام</h2></div>
    {!milestones.length && <p className="eq-tl-muted">تظهر محطات العام مع تسجيل الإنجازات.</p>}
    <div className="eq-tl-milestone-grid">
      {milestones.map(item => {
        const Icon = item.kind === 'challenge' ? Flag : item.kind === 'streak' ? Flame : Star;
        const label = item.kind === 'challenge' ? 'تحدٍ منتهٍ' : item.kind === 'streak' ? 'أطول سلسلة' : 'أقوى شهر';
        return <article className="eq-tl-milestone" key={item.kind}>
          <div className="eq-tl-between"><small>{label}</small><Icon size={15} aria-hidden="true" /></div>
          <strong>{item.kind === 'month' ? item.month.name : <bdi dir="auto">{item.habit.title}</bdi>}</strong>
          <span>{item.kind === 'challenge' ? formatArabicShortDate(item.dateKey)
            : item.kind === 'streak' ? `${item.count} إنجاز متتالٍ · ${ARABIC_MONTHS[item.monthIndex]}`
            : <bdi dir="ltr">{item.month.adherencePct}%</bdi>}</span>
        </article>;
      })}
    </div>
  </section>;
}
