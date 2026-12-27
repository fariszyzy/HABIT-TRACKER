import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SMLE_CONSTRAINTS, type LectureTopic } from '../../types/smle';
import { smleNoteKey, type SmleNotesSource } from './smleNoteDrafts';

const noServerDraft = () => undefined;

export function LectureNotesEditor({ lecture, source, paused }: {
  lecture: LectureTopic;
  source?: SmleNotesSource;
  paused: boolean;
}) {
  const id = useId();
  const [editedHere, setEditedHere] = useState(false);
  const [composing, setComposing] = useState(false);
  const lectureId = lecture.id;
  const uid = source?.uid ?? null;
  const drafts = source?.drafts;
  const write = source?.save;
  const key = smleNoteKey(uid, lectureId);
  const snapshot = lecture.highYieldNotes;
  const subscribe = drafts?.subscribe ?? (() => () => {});
  const getDraft = useCallback(() => drafts?.get(key), [drafts, key]);
  const draft = useSyncExternalStore(subscribe, getDraft, noServerDraft);
  const ready = Boolean(source?.authReady && (uid === null || source.cloudReady));
  const canSave = ready && !paused && !composing;
  const save = useCallback(() => {
    if (canSave && write) void drafts?.save(key, text => write(uid, lectureId, text));
  }, [canSave, drafts, key, lectureId, uid, write]);

  const snapshotRef = useRef(snapshot);
  const readyRef = useRef(ready);
  useLayoutEffect(() => {
    snapshotRef.current = snapshot;
    readyRef.current = ready;
  }, [ready, snapshot]);

  useLayoutEffect(() => {
    if (ready) drafts?.acknowledge(key, snapshot);
  }, [draft, drafts, key, ready, snapshot]);

  useLayoutEffect(() => () => {
    if (readyRef.current) drafts?.normalize(key, snapshotRef.current);
  }, [drafts, key]);

  useLayoutEffect(() => {
    if (!canSave || uid === null || !editedHere || draft?.status !== 'dirty') return;
    const timer = window.setTimeout(save, 700);
    return () => window.clearTimeout(timer);
  }, [canSave, draft, editedHere, save, uid]);

  const failed = draft?.status === 'failed';
  const status = failed ? draft.error
    : !ready ? 'جارٍ تحميل الملاحظات…'
    : draft?.status === 'saving' ? 'جارٍ الحفظ…'
    : draft?.status === 'saved' || draft?.status === 'synced' ? 'تم الحفظ'
    : uid === null ? 'حفظ يدوي' : 'حفظ تلقائي';
  const text = draft && draft.status !== 'synced' ? draft.text : snapshot;

  return (
    <div className="eq-smle-notes">
      <div className="eq-smle-notes-label">
        <label htmlFor={id}>ملاحظات الاسترجاع السريع</label>
        <div className="eq-smle-notes-status">
          <span id={id + '-status'} role={failed ? 'alert' : 'status'}>{status}</span>
          {(draft?.status === 'dirty' || failed) &&
            <button type="button" data-testid="smle-note-save" disabled={!canSave} onClick={save}>
              {failed ? 'إعادة المحاولة' : 'حفظ'}
            </button>}
        </div>
      </div>
      <textarea id={id} data-testid="smle-note-input" dir="auto" value={text} readOnly={!ready || paused}
        aria-describedby={id + '-status'} maxLength={SMLE_CONSTRAINTS.highYieldNotesMaxLength}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        onChange={event => { setEditedHere(true); drafts?.edit(key, event.target.value); }}
        onBlur={() => { if (ready) drafts?.normalize(key, snapshotRef.current); }}
        placeholder="دوّن النقاط الحرجة أو الأرقام التي تنساها دائماً…" />
    </div>
  );
}
