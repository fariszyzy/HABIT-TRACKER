import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ARABIC_WEEKDAYS, HABIT_CONSTRAINTS, type DayNotesMap } from '../types/habit';
import { getWeekdayIndex } from '../utils/habitEngine';

type SaveDayNote = (dateKey: string, content: string) => Promise<{ ok: boolean; error?: string }>;
type Draft = {
  text: string;
  status: 'dirty' | 'saving' | 'saved' | 'clean' | 'failed';
  error?: string;
};

/** One draft collection per app, shared with drawers and retained when the date changes. */
export function createDayJournalDrafts() {
  const drafts = new Map<string, Draft>();
  const listeners = new Set<() => void>();
  const put = (key: string, draft: Draft) => {
    drafts.set(key, draft);
    listeners.forEach(listener => listener());
  };
  return {
    get: (key: string) => drafts.get(key),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    edit(key: string, text: string) {
      put(key, { text, status: drafts.get(key)?.status === 'saving' ? 'saving' : 'dirty' });
    },
    acknowledge(key: string, note: string, allowTrim = false) {
      const draft = drafts.get(key);
      if (draft?.status !== 'saved') return;
      if (draft.text === note || (allowTrim && draft.text.trim() === note)) {
        put(key, { text: '', status: 'clean' });
      }
    },
    normalize(key: string, note?: string) {
      const draft = drafts.get(key);
      if (!draft || draft.status !== 'saved') return;
      const trimmed = draft.text.trim();
      if (note !== undefined && trimmed === note) {
        put(key, { text: '', status: 'clean' });
      } else if (draft.text !== trimmed) {
        put(key, { text: trimmed, status: 'saved' });
      }
    },
    async save(key: string, commit: (content: string) => ReturnType<SaveDayNote>) {
      const draft = drafts.get(key);
      if (!draft || (draft.status !== 'dirty' && draft.status !== 'failed')) return;
      const rawText = draft.text;
      put(key, { text: rawText, status: 'saving' });
      const trimmed = rawText.trim();
      let result: Awaited<ReturnType<SaveDayNote>>;
      try {
        result = await commit(trimmed);
      } catch {
        result = { ok: false };
      }
      const latest = drafts.get(key)!;
      if (latest.text !== rawText) put(key, { text: latest.text, status: 'dirty' });
      else if (result.ok) put(key, { text: rawText, status: 'saved' });
      else put(key, { text: rawText, status: 'failed', error: result.error ?? 'تعذّر حفظ ملاحظة اليوم.' });
    },
  };
}

export interface DayJournalSource {
  scope: string | null;
  ready: boolean;
  notes: DayNotesMap;
  drafts: ReturnType<typeof createDayJournalDrafts>;
  save: SaveDayNote;
}

interface DayJournalEditorProps {
  dateKey: string;
  source: DayJournalSource;
  active?: boolean;
  autoSave?: boolean;
}

const noServerDraft = () => undefined;

export function DayJournalEditor({ dateKey, source, active = true, autoSave = true }: DayJournalEditorProps) {
  const { scope, ready, notes, drafts, save } = source;
  const key = JSON.stringify([scope, dateKey]);
  return <JournalDraftField key={key} {...{ dateKey, keyId: key, scope, ready, drafts, save, active, autoSave }}
    snapshot={notes[dateKey] ?? ''} />;
}

function JournalDraftField({
  dateKey, keyId, scope, ready, drafts, save, active, autoSave, snapshot,
}: Omit<DayJournalSource, 'notes'> & {
  dateKey: string; keyId: string; active: boolean; autoSave: boolean; snapshot: string;
}) {
  const id = useId();
  const [composing, setComposing] = useState(false);
  const getDraft = useCallback(() => drafts.get(keyId), [drafts, keyId]);
  const draft = useSyncExternalStore(drafts.subscribe, getDraft, noServerDraft);
  const saveRef = useRef(save);
  const snapshotRef = useRef(snapshot);
  useLayoutEffect(() => { saveRef.current = save; }, [save]);
  useLayoutEffect(() => { snapshotRef.current = snapshot; }, [snapshot]);

  const canWrite = active && ready && scope !== null && !composing;
  const saveDraft = useCallback(() => {
    if (canWrite) void drafts.save(keyId, content => saveRef.current(dateKey, content));
  }, [canWrite, dateKey, drafts, keyId]);

  useLayoutEffect(() => { drafts.acknowledge(keyId, snapshot); }, [draft, drafts, keyId, snapshot]);
  useLayoutEffect(() => () => { drafts.normalize(keyId, snapshotRef.current); }, [drafts, keyId]);
  useLayoutEffect(() => {
    if (!canWrite || !autoSave || draft?.status !== 'dirty') return;
    const timer = window.setTimeout(saveDraft, 700);
    return () => window.clearTimeout(timer);
  }, [autoSave, canWrite, draft, saveDraft]);

  const text = draft && draft.status !== 'clean' ? draft.text : snapshot;
  const failed = draft?.status === 'failed';
  const status = failed ? draft.error : !ready ? 'جارٍ تحميل المذكرة…'
    : draft?.status === 'saving' ? 'جارٍ الحفظ...'
    : draft?.status === 'saved' || draft?.status === 'clean' ? 'تم الحفظ'
    : autoSave ? 'حفظ تلقائي' : 'حفظ يدوي';

  return (
    <div className="eq-h-journal" data-testid="day-journal-editor">
      <div className="eq-h-journal-head">
        <label htmlFor={id}>مذكرة {ARABIC_WEEKDAYS[getWeekdayIndex(dateKey)].full} {Number(dateKey.slice(-2))}</label>
        <div className="eq-h-journal-status">
          <span id={id + '-status'} role={failed ? 'alert' : 'status'}>{status}</span>
          {(draft?.status === 'dirty' || failed) && <button type="button" className="eq-h-inline-action"
            data-testid="day-journal-save-btn" disabled={!canWrite} onClick={saveDraft}>
            {failed ? 'إعادة المحاولة' : 'حفظ'}
          </button>}
        </div>
      </div>
      <textarea id={id} rows={4} value={text} maxLength={HABIT_CONSTRAINTS.dayNoteMaxLength}
        disabled={scope === null || !active}
        readOnly={!ready}
        data-testid="day-journal-textarea"
        onChange={event => { if (ready) drafts.edit(keyId, event.target.value); }}
        onBlur={() => drafts.normalize(keyId, snapshotRef.current)}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        placeholder={!ready ? 'جارٍ تحميل المذكرة…' : 'ماذا لاحظت اليوم؟'} aria-describedby={id + '-status'} />
    </div>
  );
}
