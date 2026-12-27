import { Play } from 'lucide-react';
import type { PrioritizedLecture } from '../../lib/fsrs';
import { formatSmleDue, getRetentionTheme } from '../../utils/smlePresentation';

export function LectureRow({ item, todayKey, selected, onSelect, onRetrieve }: {
  item: PrioritizedLecture;
  todayKey: string;
  selected: boolean;
  onSelect: () => void;
  onRetrieve: () => void;
}) {
  const { lecture, retrievabilityPct } = item;
  const { band, tone, label, stateLabel } = getRetentionTheme(retrievabilityPct);
  const solid = band === 'fresh';
  return (
    <article className="eq-smle-row" data-testid={`smle-lecture-${lecture.id}`} data-selected={selected}>
      <button type="button" className="eq-smle-row-select" onClick={onSelect} aria-pressed={selected}
        aria-label={lecture.title}>
        <span className="eq-smle-ret-pill" data-tone={tone} title={stateLabel}><bdi>{label}</bdi></span>
        <span className="eq-smle-row-content">
          <bdi className="eq-med-title" dir="ltr" title={lecture.title}>{lecture.title}</bdi>
          <span className="eq-smle-row-meta">
            <bdi className="eq-smle-tag">{lecture.specialty}</bdi>
            {solid && <span className="eq-smle-next">
              {formatSmleDue(lecture.fsrs.due, todayKey)}
            </span>}
          </span>
        </span>
      </button>
      <button type="button" className="eq-smle-quiet" data-muted={solid}
        data-testid={`smle-retrieve-${lecture.id}`} onClick={onRetrieve}>
        {!solid && <Play size={13} aria-hidden="true" />}
        {solid ? 'مراجعة مبكرة' : band === 'new' ? 'ابدأ الاسترجاع' : 'استرجاع الآن'}
      </button>
    </article>
  );
}
