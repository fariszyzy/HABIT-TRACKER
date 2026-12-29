import { useCallback, useId, useRef, useState } from 'react';
import { ChevronDown, Play } from 'lucide-react';
import type { SmlePreviewQueue } from '../../utils/habitPresentation';
import { FloatingPopover } from '../ui/FloatingPopover';

const LABELS = { overdue: 'متأخرة', due: 'مستحقة اليوم', new: 'جديدة' };

export function SmleQueuePopover({ queue, onLaunch }: {
  queue: SmlePreviewQueue;
  onLaunch: (lectureId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  const next = queue.items[0]?.lecture;
  const count = <bdi dir="ltr" className="eq-tabular eq-ltr-iso">{queue.done}/{queue.goal}</bdi>;
  return (
    <>
      <button type="button" className="eq-h-smle-trigger" ref={anchor} onClick={() => setOpen(value => !value)}
        aria-controls={open ? id : undefined} aria-expanded={open} aria-haspopup="dialog"
        data-testid="habit-smle-queue">
        {queue.goalReached ? <span>أُنجز الطابور اليوم ✓</span>
          : next ? <span>التالي: <bdi className="eq-med-title" dir="auto">{next.title}</bdi></span>
          : <span>لا توجد محاضرات مستحقة</span>}
        {!queue.goalReached && <><span aria-hidden="true">·</span>{count}<ChevronDown size={13} aria-hidden="true" /></>}
      </button>
      <FloatingPopover
        open={open}
        id={id}
        anchor={anchor}
        onDismiss={close}
        label="طابور استرجاع SMLE"
        className="eq-h-smle-floating"
        maxHeightCap={380}
      >
        <section className="eq-h-smle-popover" data-testid="habit-smle-popover">
          <div className="eq-h-smle-head">
            <strong>طابور الاسترجاع <bdi dir="ltr">SMLE</bdi></strong>
            {count}
          </div>
          <div className="eq-h-smle-list">
            {queue.items.length === 0 && <p className="eq-h-smle-empty">لا توجد محاضرات مستحقة أو جديدة.</p>}
            {queue.items.map(({ lecture, status, retrievabilityPct }) => (
              <div key={lecture.id} className="eq-h-smle-item">
                <div className="eq-h-smle-copy">
                  <span className="eq-h-smle-title"><bdi dir="auto">{lecture.title}</bdi></span>
                  <small className="eq-h-smle-meta" data-status={status}>
                    {LABELS[status]}
                    {retrievabilityPct !== null && <> · الاستبقاء <bdi className="eq-tabular">{retrievabilityPct}%</bdi></>}
                  </small>
                </div>
                <button
                  type="button"
                  className="eq-h-button eq-h-smle-launch"
                  aria-label={`بدء جلسة ${lecture.title}`}
                  onClick={() => { close(); onLaunch(lecture.id); }}
                >
                  <Play size={13} aria-hidden="true" />
                  <span>بدء جلسة</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      </FloatingPopover>
    </>
  );
}
