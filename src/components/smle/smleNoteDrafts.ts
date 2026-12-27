import type { SmleNotesSaveOutcome } from '../../lib/smleFirestoreStore';

type Draft = {
  text: string;
  status: 'dirty' | 'saving' | 'saved' | 'synced' | 'failed';
  error?: string;
  request?: symbol;
};

export const smleNoteKey = (uid: string | null, lectureId: string) => JSON.stringify([uid, lectureId]);

export function createSmleNoteDrafts() {
  const drafts = new Map<string, Draft>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());
  const put = (key: string, draft: Draft) => {
    drafts.set(key, draft);
    notify();
  };

  return {
    get: (key: string) => drafts.get(key),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    edit(key: string, text: string) {
      const request = drafts.get(key)?.request;
      put(key, { text, status: request ? 'saving' : 'dirty', request });
    },
    acknowledge(key: string, snapshot: string, allowTrim = false) {
      const draft = drafts.get(key);
      if (draft?.status !== 'saved') return;
      if (draft.text === snapshot || (allowTrim && draft.text.trim() === snapshot)) {
        put(key, { text: '', status: 'synced' });
      }
    },
    normalize(key: string, snapshot?: string) {
      const draft = drafts.get(key);
      if (!draft || draft.status !== 'saved') return;
      const trimmed = draft.text.trim();
      if (snapshot !== undefined && trimmed === snapshot) {
        put(key, { text: '', status: 'synced' });
      } else if (draft.text !== trimmed) {
        put(key, { text: trimmed, status: 'saved' });
      }
    },
    clear(key: string) {
      if (drafts.delete(key)) notify();
    },
    async save(key: string, write: (text: string) => Promise<SmleNotesSaveOutcome>) {
      const draft = drafts.get(key);
      if (!draft || (draft.status !== 'dirty' && draft.status !== 'failed')) return;

      const request = Symbol();
      const rawText = draft.text;
      put(key, { text: rawText, status: 'saving', request });
      const trimmed = rawText.trim();
      let outcome: SmleNotesSaveOutcome;
      try {
        outcome = await write(trimmed);
      } catch {
        outcome = { ok: false };
      }
      const current = drafts.get(key);
      if (current?.request !== request) return;
      if (current.text !== rawText) {
        put(key, { text: current.text, status: 'dirty' });
      } else if (outcome.ok) {
        put(key, { text: rawText, status: 'saved' });
      } else {
        put(key, { text: rawText, status: 'failed', error: outcome.error ?? 'تعذّر حفظ ملاحظات المحاضرة.' });
      }
    },
  };
}

export interface SmleNotesSource {
  uid: string | null;
  authReady: boolean;
  cloudReady: boolean;
  drafts: ReturnType<typeof createSmleNoteDrafts>;
  save: (uid: string | null, lectureId: string, notes: string) => Promise<SmleNotesSaveOutcome>;
}
