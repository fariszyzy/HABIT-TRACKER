import type { ReactNode, RefObject } from 'react';
import { Link2, PauseCircle, Pencil, Plus, SkipForward } from 'lucide-react';

export interface AnkiRimControls {
  deck: ReactNode;
  filter: ReactNode;
  reviewed: number;
  goal: number;
  onAdd?: () => void;
}

export function AnkiReviewHeader({ controls, typeBadge, lectureButton, lectureOpen, onLecture, onEdit, onSkip, onSuspend }: {
  controls: AnkiRimControls;
  typeBadge?: string;
  lectureButton?: RefObject<HTMLButtonElement | null>;
  lectureOpen?: boolean;
  onLecture?: () => void;
  onEdit?: () => void;
  onSkip?: () => void;
  onSuspend?: () => void;
}) {
  return (
    <header className="eq-anki-rim" data-testid="anki-review-bar">
      <div className="eq-anki-actions eq-anki-rim-start">
        {controls.deck}
        {controls.filter}
        <div className="eq-anki-rim-meta">
          {typeBadge && <bdi className="eq-anki-type">{typeBadge}</bdi>}
          <span className="eq-anki-daily" data-testid="anki-progress-strip">
            {controls.reviewed} من {controls.goal} اليوم
          </span>
        </div>
      </div>
      <div className="eq-anki-actions eq-anki-rim-end">
        {onLecture && <button ref={lectureButton} type="button" className="eq-anki-tool"
          data-testid="anki-link-lecture-btn" aria-haspopup="dialog" aria-expanded={lectureOpen}
          aria-label="ربط بمحاضرة" onClick={onLecture}><Link2 size={14} /><span>ربط بمحاضرة</span></button>}
        {onEdit && <button type="button" className="eq-anki-tool" data-testid="anki-edit-card-btn"
          aria-label="تعديل البطاقة محلياً" title="تعديل البطاقة محلياً (E)" onClick={onEdit}>
          <Pencil size={14} /><span>تعديل</span><kbd className="eq-anki-kbd">E</kbd>
        </button>}
        {controls.onAdd && <button type="button" className="eq-anki-tool" data-testid="anki-open-add-note-btn"
          aria-label="إضافة ملاحظة" onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            controls.onAdd?.();
          }}>
          <Plus size={14} /><span>بطاقة</span><kbd className="eq-anki-kbd">A</kbd>
        </button>}
        {onSkip && <button type="button" className="eq-anki-tool" data-testid="anki-skip-card"
          title="S" aria-label="تخطي البطاقة" onClick={onSkip}>
          <SkipForward size={14} /><span>تخطي</span><kbd className="eq-anki-kbd">S</kbd>
        </button>}
        {onSuspend && <button type="button" className="eq-anki-tool eq-anki-tool-suspend" data-testid="anki-suspend-card"
          title="تعليق البطاقة (!)" aria-label="تعليق البطاقة" onClick={onSuspend}>
          <PauseCircle size={14} /><span>تعليق</span><kbd className="eq-anki-kbd">!</kbd>
        </button>}
      </div>
    </header>
  );
}
