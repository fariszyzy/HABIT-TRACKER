import { ExternalLink, Layers, Play } from 'lucide-react';
import { isSafeResourceLink, type PrioritizedLecture } from '../../lib/fsrs';
import type { LectureAnkiSummary } from '../../types/anki';
import { formatSmleDue, formatSmleLastReviewed, getRetentionTheme, smleDayDifference } from '../../utils/smlePresentation';
import { LectureNotesEditor } from './LectureNotesEditor';
import { smleNoteKey, type SmleNotesSource } from './smleNoteDrafts';

export function LectureInspector({ item, todayKey, anki, notes, editing, onAnki, onRetrieve, onEdit }: {
  item?: PrioritizedLecture;
  todayKey: string;
  anki?: LectureAnkiSummary;
  notes?: SmleNotesSource;
  editing: boolean;
  onAnki: () => void;
  onRetrieve: () => void;
  onEdit: () => void;
}) {
  if (!item) return <aside className="eq-smle-folio" aria-label="تفاصيل المحاضرة">
    <p className="eq-smle-folio-empty">اختر محاضرة للمعاينة</p>
  </aside>;

  const { lecture, retrievabilityPct } = item;
  const { tone, label, stateLabel } = getRetentionTheme(retrievabilityPct);

  return (
    <aside className="eq-smle-folio" data-testid="smle-inspector" data-lecture={lecture.id} aria-label="تفاصيل المحاضرة">
      <header className="eq-smle-inspector-head" data-tone={tone}>
        <div className="eq-smle-inspector-top">
          <span className="eq-smle-inspector-state">{stateLabel}<bdi>{label}</bdi></span>
          <bdi className="eq-smle-tag">{lecture.specialty}</bdi>
        </div>
        <h2 className="eq-med-title" dir="ltr">{lecture.title}</h2>
        <div className="eq-smle-inspector-meta">
          <span>{formatSmleLastReviewed(lecture.fsrs.last_review, todayKey)}</span>
          <span>المراجعات <bdi dir="ltr">{lecture.fsrs.reps}×</bdi></span>
          <strong data-overdue={(smleDayDifference(todayKey, lecture.fsrs.due) ?? 0) < 0}>
            {formatSmleDue(lecture.fsrs.due, todayKey)}
          </strong>
        </div>
      </header>
      <div className="eq-smle-inspector-body">
        {(isSafeResourceLink(lecture.resourceLink) || Boolean(anki?.linkedCardCount)) &&
          <div className="eq-smle-inspector-links">
            {isSafeResourceLink(lecture.resourceLink) && <a className="eq-smle-chip" href={lecture.resourceLink}
              target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden="true" />المصدر</a>}
            {anki && anki.linkedCardCount > 0 && <button type="button" className="eq-smle-chip" onClick={onAnki}>
              <Layers size={13} aria-hidden="true" /> أنكي: {anki.dueCount} مستحقة · {anki.lapseCount} تعثّر
            </button>}
          </div>}
        <LectureNotesEditor key={smleNoteKey(notes?.uid ?? null, lecture.id)} lecture={lecture} source={notes}
          paused={editing} />
        <footer className="eq-smle-inspector-actions">
          <button type="button" className="eq-smle-primary" data-testid="smle-inspector-retrieve" onClick={onRetrieve}>
            <Play size={14} aria-hidden="true" />ابدأ الاسترجاع الآن
          </button>
          <button type="button" className="eq-smle-chip" onClick={onEdit}>تعديل</button>
        </footer>
      </div>
    </aside>
  );
}
