import { useState, type RefObject } from 'react';
import { Check } from 'lucide-react';
import type { LectureTopic } from '../../types/smle';
import { FloatingPopover } from '../ui/FloatingPopover';

export function AnkiLecturePopover({ open, anchor, lectures, linkedId, onDismiss, onSelect }: {
  open: boolean;
  anchor: RefObject<HTMLButtonElement | null>;
  lectures: LectureTopic[];
  linkedId: string | null;
  onDismiss: () => void;
  onSelect: (id: string | null) => void;
}) {
  const [query, setQuery] = useState('');
  const search = query.trim().toLocaleLowerCase();
  return (
    <FloatingPopover open={open} anchor={anchor} onDismiss={onDismiss}
      label="اختيار المحاضرة المرتبطة" className="eq-anki-popover" testId="anki-link-lecture-popover">
      <input type="search" className="eq-anki-input" value={query} onChange={event => setQuery(event.target.value)}
        placeholder="ابحث عن محاضرة..." aria-label="ابحث عن محاضرة" />
      <div role="listbox" aria-label="قائمة المحاضرات">
        <button type="button" role="option" aria-selected={!linkedId} className="eq-anki-option" onClick={() => onSelect(null)}>
          دون ارتباط{!linkedId && <Check size={14} />}
        </button>
        {lectures.filter(lecture => lecture.title.toLocaleLowerCase().includes(search)).map(lecture => (
          <button key={lecture.id} type="button" role="option" aria-selected={linkedId === lecture.id}
            className="eq-anki-option" onClick={() => onSelect(lecture.id)}>
            <span dir="auto">{lecture.title}</span>{linkedId === lecture.id && <Check size={14} />}
          </button>
        ))}
      </div>
      {!lectures.length && <small>لا توجد محاضرات مضافة بعد في قسم SMLE.</small>}
    </FloatingPopover>
  );
}
