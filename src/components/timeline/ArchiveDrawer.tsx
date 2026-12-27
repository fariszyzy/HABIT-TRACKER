import { useState } from 'react';
import type { Habit } from '../../types/habit';
import { formatArabicShortDate } from '../../utils/habitEngine';
import { DrawerShell } from '../ui/DrawerShell';
import type { SpineEntry } from './TimelineSpine';

export function ArchiveDrawer({ finished, archived, onClose, onEdit, onArchive, onRestore, onDelete }: {
  finished: SpineEntry[];
  archived: Habit[];
  onClose: () => void;
  onEdit: (habit: Habit) => void;
  onArchive: (id: string) => void;
  onRestore: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);

  return <DrawerShell open onDismiss={onClose} dir="rtl" title="الأرشيف والعادات المنتهية"
    className="eq-tl-archive-drawer" testId="timeline-archive-drawer">
    <section className="eq-tl-archive-group" aria-label="عادات ومشاريع منتهية">
      <h3>عادات ومشاريع منتهية</h3>
      {!finished.length && <p className="eq-tl-muted">لا توجد عادات منتهية.</p>}
      {finished.map(({ habit, progress }) => <article className="eq-tl-archive-card" key={habit.id}>
        <button type="button" className="eq-tl-identity" onClick={() => { onClose(); onEdit(habit); }}>
          <bdi dir="auto">{habit.title}</bdi>
        </button>
        <div className="eq-tl-between eq-tl-muted">
          <span>{formatArabicShortDate(habit.endDate)}</span>
          <bdi dir="ltr">{progress.completedSoFar}/{progress.scheduledSoFar}</bdi>
        </div>
        <div className="eq-tl-actions">
          <button type="button" className="eq-tl-action" onClick={() => { onClose(); onEdit(habit); }}>تعديل</button>
          <button type="button" className="eq-tl-action" onClick={() => onArchive(habit.id)}>أرشفة</button>
        </div>
      </article>)}
    </section>
    <section className="eq-tl-archive-group" aria-label="العادات المؤرشفة">
      <h3>العادات المؤرشفة</h3>
      {!archived.length && <p className="eq-tl-muted">الأرشيف فارغ.</p>}
      {archived.map(habit => <article className="eq-tl-archive-card" key={habit.id}>
        <button type="button" className="eq-tl-identity" onClick={() => { onClose(); onEdit(habit); }}>
          <bdi dir="auto">{habit.title}</bdi>
        </button>
        <div className="eq-tl-actions">
          <button type="button" className="eq-tl-action" onClick={() => onRestore(habit.id)}>استعادة</button>
          <button type="button" className="eq-tl-action" data-tone="danger"
            aria-expanded={confirmId === habit.id} onClick={() => setConfirmId(habit.id)}>حذف</button>
        </div>
        {confirmId === habit.id && <div className="eq-tl-confirm" role="group" aria-label="تأكيد حذف العادة">
          <p>حذف العادة وسجلها نهائيًا؟</p>
          <div className="eq-tl-actions">
            <button type="button" className="eq-tl-action" onClick={() => setConfirmId(null)}>إلغاء</button>
            <button type="button" className="eq-tl-action" data-tone="danger" onClick={() => {
              onDelete(habit.id);
              setConfirmId(null);
            }}>حذف نهائي</button>
          </div>
        </div>}
      </article>)}
    </section>
  </DrawerShell>;
}
