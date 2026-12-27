import { formatExamCountdownParts } from '../../utils/smlePresentation';
import { ProgressRing } from '../ui/ProgressRing';

export function SmleGoalPanel({ done, goal }: { done: number; goal: number }) {
  return (
    <div className="eq-smle-goal" data-testid="smle-daily-progress">
      <div><strong>هدف اليوم</strong><small>{done} من {goal} منجزة</small></div>
      <ProgressRing label="هدف اليوم" value={done} max={goal} size={36} strokeWidth={3.5}
        tone={done >= goal ? 'success' : 'accent'} centerLabel={`${done}/${goal}`} />
    </div>
  );
}

export function SmleExamCountdown({ todayKey, examDate, onOpen }: {
  todayKey: string; examDate: string; onOpen: () => void;
}) {
  const { lead, dateText, days } = formatExamCountdownParts(todayKey, examDate);
  return (
    <button type="button" className="eq-smle-exam" data-testid="smle-exam-countdown"
      onClick={onOpen} title="تعديل موعد الاختبار">
      <span className="eq-smle-exam-kicker">اختبار <bdi>SMLE</bdi></span>
      {days !== null && days !== 0
        ? <span className="eq-smle-exam-days"><bdi>{Math.abs(days)}</bdi>{' '}
            <span>{days > 0 ? 'يوماً' : 'يوماً مضت'}</span></span>
        : <strong className="eq-smle-exam-date">{days === 0 ? 'اليوم' : 'حدد الموعد'}</strong>}
      {days !== null && <time className="eq-smle-exam-date" dateTime={examDate} aria-label={`${lead}، ${dateText}`}>
        {dateText}
      </time>}
    </button>
  );
}
