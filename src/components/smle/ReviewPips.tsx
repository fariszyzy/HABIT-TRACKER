import { formatReviewCount } from '../../utils/arabicGrammar';
import { getReviewPips } from '../../utils/smlePresentation';

export function ReviewPips({ reps }: { reps: number }) {
  const label = formatReviewCount(reps);
  return (
    <span className="eq-smle-pips" role="img" aria-label={label} title={label}>
      {getReviewPips(reps).map((filled, index) =>
        <span key={index} className="eq-smle-pip" data-filled={filled} aria-hidden="true" />)}
    </span>
  );
}
