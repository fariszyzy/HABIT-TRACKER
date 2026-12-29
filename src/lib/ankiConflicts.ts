import type {
  ConflictPcEvidence, ConflictResolutionChoice, NoteEditEvent, PcNote, PendingEvent, QueuedEvent, ReviewEvent,
} from '../types/anki';
import { areTagSetsEqual, isSafeComposedFieldEdit } from './ankiFieldHtml';
import { mediaNames } from './ankiMedia';
import { isProtectedNoteField } from './ankiRender';

// Legacy records may contain preview URLs. Evidence is inert and never stores those URLs.
const objectUrl = /\bblob:[^\s"'<>\\)]+/gi;
const invalidMedia = /\bblob:|\[معاينة محلية\]/i;
export function conflictEvidence<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_key, item) =>
    typeof item === 'string' ? item.replace(objectUrl, '[معاينة محلية]') : item,
  )) as T;
}

export function conflictPc(row: QueuedEvent): ConflictPcEvidence {
  return row.latestConflictPc ?? row.conflictSnapshot?.pc ?? row.conflict?.pc ?? {
    note: row.conflict?.details?.note,
    card: row.conflict?.details?.card,
  };
}

export function reviewDependents(rows: QueuedEvent[], roots: ReadonlyMap<string, ReviewEvent>) {
  const children = new Map<string, (QueuedEvent & { event: ReviewEvent })[]>();
  for (const row of rows) {
    if (row.status === 'resolved' || row.event.kind !== 'review' || !row.event.previousReviewId) continue;
    const group = children.get(row.event.previousReviewId) ?? [];
    group.push({ ...row, event: row.event });
    children.set(row.event.previousReviewId, group);
  }
  const visited = new Set(roots.keys());
  const next = [...roots.values()];
  const dependents: (QueuedEvent & { event: ReviewEvent })[] = [];
  for (const root of next) {
    for (const child of children.get(root.id) ?? []) {
      if (visited.has(child.event.id) || child.event.cardId !== root.cardId ||
          child.event.collectionId !== root.collectionId || child.event.profileId !== root.profileId) continue;
      visited.add(child.event.id);
      next.push(child.event);
      dependents.push(child);
    }
  }
  return dependents;
}

export function noteConflictFields(row: QueuedEvent, pc = conflictPc(row)) {
  const event = row.conflictSnapshot?.web ?? row.event;
  if (event.kind !== 'note-edit') return [];
  const reported = row.conflict?.details?.fields ?? {};
  return [...new Set([...Object.keys(event.fields), ...Object.keys(reported)])].map(name => {
    const field = reported[name];
    const base = event.baseFields?.[name] ?? field?.base;
    const web = event.fields[name] ?? field?.offline;
    const desktop = pc.note ? pc.note.fields[name]?.value : field?.pc;
    return {
      name, base, web, desktop,
      overlapping: desktop !== web && (base === undefined || desktop !== base),
      protected: protectedField(pc.note, name),
    };
  });
}

function protectedField(note: PcNote | null | undefined, name: string) {
  const model = note?.modelName ?? '';
  const mode = /mcq/i.test(model) ? 'mcq' : /match/i.test(model) ? 'match'
    : /word catcher/i.test(model) ? 'word' : /^(Basic|Cloze|AnKing)/i.test(model) ? 'basic' : undefined;
  return isProtectedNoteField(mode, name) ||
    Boolean((/occlusion|^IO-one by one/i.test(model) || note && ('Occlusion' in note.fields || 'I0' in note.fields)) &&
      isProtectedNoteField('io', name));
}

export function noteConflictTags(row: QueuedEvent, pc = conflictPc(row)) {
  const event = row.conflictSnapshot?.web ?? row.event;
  const reported = row.conflict?.details?.tags;
  if (event.kind !== 'note-edit' || (!event.tags && !reported)) return;
  const web = event.tags ?? reported?.offline ?? [];
  const desktop = pc.note?.tags ?? reported?.pc;
  const base = event.baseTags ?? reported?.base;
  return { web, desktop, base, overlapping: Boolean(reported) ||
    !base || !desktop || (!areTagSetsEqual(desktop, base) && !areTagSetsEqual(desktop, web)) };
}

export function canRebaseConflict(row: QueuedEvent) {
  const { event, conflict } = row;
  const pc = conflictPc(row);
  if (!event.collectionId || event.kind === 'review') return false;
  if (conflict?.reason === 'note_deleted' || conflict?.reason === 'card_deleted_or_moved') return false;
  if (conflict?.details?.media?.some(item => ['changed-pc', 'missing-local', 'changed-local', 'unverified-pc'].includes(item.status))) return false;
  if (event.kind === 'note-edit') return Boolean(pc.note && pc.note.noteId === event.noteId);
  if (event.kind === 'card-suspend') return Boolean(pc.card?.cardId === event.cardId &&
    pc.card.note === event.noteId && pc.note?.noteId === event.noteId);
  // Retrying an ambiguous creation could create a duplicate. Retry only known pre-apply failures.
  return conflict?.details?.applied !== true && !pc.note && !conflict?.details?.noteId &&
    !conflict?.details?.cards && (conflict?.details?.applied === false ||
      ['media_missing', 'missing_media', 'missing_pc_media'].includes(conflict?.reason ?? ''));
}

export function bulkWebConflicts(rows: QueuedEvent[]) {
  const targets = new Map<string, QueuedEvent[]>();
  for (const row of rows) {
    if (row.status === 'resolved') continue;
    const event = row.event;
    const target = event.collectionId + ':' + (event.kind === 'card-suspend' ? 'card:' + event.cardId
      : event.kind === 'note-edit' ? 'note:' + event.noteId : event.id);
    const group = targets.get(target) ?? [];
    group.push(row);
    targets.set(target, group);
  }
  return [...targets.values()].flatMap(group =>
    group.length === 1 && group[0].status === 'conflict' && canRebaseConflict(group[0]) ? group : []);
}

export function buildNoteConflictReplacement(
  row: QueuedEvent, collectionId: string | undefined, useOffline: string[] | undefined,
  useOfflineTags: boolean | undefined, nextId: () => string, createdAt: string,
): NoteEditEvent | undefined {
  if (row.event.kind !== 'note-edit' || (!useOffline && !useOfflineTags)) return;
  const result = buildConflictReplacement(row, collectionId, {
    disposition: 'merge', webFields: useOffline ?? [], webTags: useOfflineTags ?? true,
  }, nextId(), createdAt);
  return result?.kind === 'note-edit' ? result : undefined;
}

export function buildConflictReplacement(
  row: QueuedEvent, collectionId: string | undefined, choice: ConflictResolutionChoice,
  id: string, createdAt: string,
): PendingEvent | undefined {
  if (choice.disposition === 'keep-pc') return;
  const event = row.event;
  if (!canRebaseConflict(row) || event.collectionId !== collectionId) {
    throw new Error('تحتاج إعادة إرسال تعديل الموقع إلى نسخة موثّقة من الحاسوب.');
  }
  const pc = conflictPc(row);
  const identity = { id, supersedesEventId: event.id, createdAt };
  if (event.kind === 'card-suspend' && pc.card && pc.note) {
    if ((pc.card.suspended === true || pc.card.queue === -1) === event.suspended) return;
    const last = pc.card.lastReview;
    return { ...event, ...identity, previousQueue: event.suspended ? pc.card.queue : pc.card.previousQueue,
      baseRevision: { card: pc.card.mod, note: pc.note.mod, last_review: typeof last === 'number' ? last : null } };
  }
  if (event.kind === 'note-create') {
    // This replays the validated creation payload as a unit, including any IO geometry.
    if (Object.values(event.fields).some(value => invalidMedia.test(value) || !isSafeComposedFieldEdit('', value))) {
      throw new Error('تحتوي الملاحظة على مراجع معاينة محلية أو محتوى غير صالح.');
    }
    return { ...event, ...identity };
  }
  if (event.kind !== 'note-edit' || !pc.note) return;
  const fields = Object.fromEntries(noteConflictFields(row).flatMap(field => {
    if (!Object.hasOwn(event.fields, field.name) || !Object.hasOwn(pc.note!.fields, field.name) ||
        field.protected || field.web === field.desktop ||
        field.overlapping && choice.disposition === 'merge' && !choice.webFields.includes(field.name)) return [];
    const value = event.fields[field.name];
    if (invalidMedia.test(value) || invalidMedia.test(field.desktop ?? '') || !isSafeComposedFieldEdit(field.desktop ?? '', value)) {
      throw new Error('يحتوي الحقل على مرجع معاينة محلية أو محتوى غير صالح: ' + field.name);
    }
    return [[field.name, value]];
  }));
  const tags = noteConflictTags(row);
  const selectedTags = tags && event.tags && (!tags.overlapping || choice.disposition === 'keep-web' ||
    choice.disposition === 'merge' && choice.webTags) && !areTagSetsEqual(event.tags, pc.note.tags);
  if (!Object.keys(fields).length && !selectedTags) return;
  const names = new Set(Object.values(fields).flatMap(value => [...mediaNames(value)]));
  return {
    ...identity, kind: 'note-edit', profileId: event.profileId, collectionId, noteId: event.noteId,
    fields, baseRevision: { note: pc.note.mod },
    baseFields: Object.fromEntries(Object.keys(fields).map(name => [name, pc.note!.fields[name].value])),
    media_refs: event.media_refs.filter(ref => names.has(ref.name)),
    ...(selectedTags ? { tags: [...event.tags!], baseTags: [...pc.note.tags] } : {}),
  };
}
