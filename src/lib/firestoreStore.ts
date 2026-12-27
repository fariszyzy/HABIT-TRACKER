import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  DayNotesMap,
  Habit,
  HabitExcusesMap,
  HabitFormInput,
  HabitLogNotesMap,
  HabitLogsMap,
  HABIT_CONSTRAINTS,
} from '../types/habit';
import { makeLogKey, sanitizeHabitInput } from '../utils/habitEngine';

export async function ensureUserProfile(uid: string, displayName: string): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    const cleanName = (displayName || 'مستخدم إيقاع').trim().slice(0, 80) || 'مستخدم إيقاع';
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        displayName: cleanName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function hasAnyCloudHabits(uid: string): Promise<boolean> {
  const path = `users/${uid}/habits`;
  try {
    const q = query(
      collection(db, 'users', uid, 'habits'),
      where('ownerId', '==', uid),
      limit(1)
    );
    const snap = await getDocs(q);
    return !snap.empty;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeUserHabits(
  uid: string,
  onData: (habits: Habit[]) => void,
  onError: (err: unknown) => void
): () => void {
  const path = `users/${uid}/habits`;
  const q = query(
    collection(db, 'users', uid, 'habits'),
    where('ownerId', '==', uid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: Habit[] = snapshot.docs.map((d) => {
        const data = d.data();
        const habitType = data.habitType === 'quit' ? 'quit' : 'build';
        return {
          id: d.id,
          title: String(data.title ?? ''),
          note: String(data.note ?? ''),
          habitType,
          icon:
            typeof data.icon === 'string' && data.icon.length > 0
              ? data.icon
              : habitType === 'quit'
                ? 'shield-check'
                : 'target',
          color: String(data.color ?? '#2557D6'),
          cadenceType: data.cadenceType ?? 'daily',
          everyOtherOffset: data.everyOtherOffset === 1 ? 1 : 0,
          weekdays: Array.isArray(data.weekdays) ? data.weekdays : [],
          intervalDays: Number(data.intervalDays ?? 2),
          durationType: data.durationType ?? 'infinite',
          startDate: String(data.startDate ?? ''),
          endDate: String(data.endDate ?? ''),
          reminderTime:
            typeof data.reminderTime === 'string' &&
            HABIT_CONSTRAINTS.reminderTimePattern.test(data.reminderTime)
              ? data.reminderTime
              : '',
          archived: Boolean(data.archived),
          order: Number(data.order ?? 0),
        };
      });
      items.sort((a, b) => a.order - b.order);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeUserLogs(
  uid: string,
  onData: (
    logs: HabitLogsMap,
    excuses: HabitExcusesMap,
    logNotes: HabitLogNotesMap,
    existingDocIds: Set<string>
  ) => void,
  onError: (err: unknown) => void
): () => void {
  const path = `users/${uid}/logs`;
  const q = query(
    collection(db, 'users', uid, 'logs'),
    where('ownerId', '==', uid),
    limit(500)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const map: HabitLogsMap = {};
      const excusesMap: HabitExcusesMap = {};
      const notesMap: HabitLogNotesMap = {};
      const existingDocIds = new Set<string>();
      for (const d of snapshot.docs) {
        existingDocIds.add(d.id);
        const data = d.data();
        if (typeof data.habitId === 'string' && typeof data.dateKey === 'string') {
          const key = makeLogKey(data.habitId, data.dateKey);
          if (data.completed) {
            map[key] = true;
          } else if (data.excused) {
            excusesMap[key] = true;
          }
          if (typeof data.note === 'string' && data.note.trim().length > 0) {
            notesMap[key] = data.note;
          }
        }
      }
      onData(map, excusesMap, notesMap, existingDocIds);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeUserDayNotes(
  uid: string,
  onData: (dayNotes: DayNotesMap, existingDateKeys: Set<string>, fromCache: boolean) => void,
  onError: (err: unknown) => void
): () => void {
  const path = `users/${uid}/dayNotes`;
  const q = query(
    collection(db, 'users', uid, 'dayNotes'),
    where('ownerId', '==', uid)
  );
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const map: DayNotesMap = {};
      const existingDateKeys = new Set<string>();
      for (const d of snapshot.docs) {
        existingDateKeys.add(d.id);
        const data = d.data();
        if (
          typeof data.dateKey === 'string' &&
          typeof data.content === 'string' &&
          data.content.trim().length > 0
        ) {
          map[data.dateKey] = data.content;
        }
      }
      onData(map, existingDateKeys, snapshot.metadata.fromCache);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function createCloudHabit(
  uid: string,
  habitId: string,
  rawInput: HabitFormInput,
  order: number
): Promise<void> {
  const input = sanitizeHabitInput(rawInput);
  const path = `users/${uid}/habits/${habitId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'habits', habitId), {
      ownerId: uid,
      title: input.title,
      note: input.note,
      habitType: input.habitType,
      icon: input.icon,
      color: input.color,
      cadenceType: input.cadenceType,
      everyOtherOffset: input.everyOtherOffset,
      weekdays: input.weekdays,
      intervalDays: input.intervalDays,
      durationType: input.durationType,
      startDate: input.startDate,
      endDate: input.endDate,
      reminderTime: input.reminderTime,
      archived: false,
      order: Math.max(0, Math.min(10000, Math.round(order))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudHabit(
  uid: string,
  habitId: string,
  rawInput: HabitFormInput,
  order: number
): Promise<void> {
  const input = sanitizeHabitInput(rawInput);
  const path = `users/${uid}/habits/${habitId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'habits', habitId), {
      title: input.title,
      note: input.note,
      habitType: input.habitType,
      icon: input.icon,
      color: input.color,
      cadenceType: input.cadenceType,
      everyOtherOffset: input.everyOtherOffset,
      weekdays: input.weekdays,
      intervalDays: input.intervalDays,
      durationType: input.durationType,
      startDate: input.startDate,
      endDate: input.endDate,
      reminderTime: input.reminderTime,
      order: Math.max(0, Math.min(10000, Math.round(order))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setCloudHabitArchived(
  uid: string,
  habitId: string,
  archived: boolean
): Promise<void> {
  const path = `users/${uid}/habits/${habitId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'habits', habitId), {
      archived,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reorderCloudHabits(
  uid: string,
  updates: { id: string; order: number }[]
): Promise<void> {
  if (updates.length === 0) return;
  const path = `users/${uid}/habits`;
  try {
    const batch = writeBatch(db);
    for (const item of updates) {
      batch.update(doc(db, 'users', uid, 'habits', item.id), {
        order: Math.max(0, Math.min(10000, Math.round(item.order))),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudHabit(uid: string, habitId: string): Promise<void> {
  const path = `users/${uid}/habits/${habitId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'habits', habitId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteCloudHabitsAndLogs(
  uid: string,
  habitIds: readonly string[],
  logDocIds: readonly string[]
): Promise<void> {
  if (habitIds.length === 0 && logDocIds.length === 0) return;
  const path = `users/${uid}/habits`;
  try {
    const ops: Array<{ kind: 'log' | 'habit'; id: string }> = [
      ...logDocIds.map((id) => ({ kind: 'log' as const, id })),
      ...habitIds.map((id) => ({ kind: 'habit' as const, id })),
    ];
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.kind === 'log') {
          batch.delete(doc(db, 'users', uid, 'logs', op.id));
        } else {
          batch.delete(doc(db, 'users', uid, 'habits', op.id));
        }
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function isFirestoreErrorCode(error: unknown, code: string): boolean {
  if (!error || typeof error !== 'object') return false;
  return 'code' in error && (error as { code?: unknown }).code === code;
}

export async function setCloudLogStatus(
  uid: string,
  habitId: string,
  dateKey: string,
  completed: boolean,
  excused: boolean,
  existingNote = '',
  knownExists?: boolean
): Promise<boolean> {
  const logId = makeLogKey(habitId, dateKey);
  const path = `users/${uid}/logs/${logId}`;
  const ref = doc(db, 'users', uid, 'logs', logId);
  const cleanNote = existingNote.trim().slice(0, HABIT_CONSTRAINTS.logNoteMaxLength);
  const normalizedExcused = !completed && excused;

  const createDoc = () =>
    setDoc(ref, {
      ownerId: uid,
      habitId,
      dateKey,
      completed,
      excused: normalizedExcused,
      note: cleanNote,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

  const updateExistingDoc = () =>
    updateDoc(ref, {
      completed,
      excused: normalizedExcused,
      updatedAt: serverTimestamp(),
    });

  try {
    if (knownExists === true) {
      try {
        await updateExistingDoc();
        return true;
      } catch (err) {
        if (isFirestoreErrorCode(err, 'not-found')) {
          await createDoc();
          return true;
        }
        throw err;
      }
    }

    if (knownExists === false) {
      if (!completed && !normalizedExcused && !cleanNote) return false;
      try {
        await createDoc();
        return true;
      } catch (err) {
        // Doc may already exist on another device (update rules forbid changing createdAt)
        if (isFirestoreErrorCode(err, 'permission-denied')) {
          await updateExistingDoc();
          return true;
        }
        throw err;
      }
    }

    // Fallback when caller doesn't know existence
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      if (!completed && !normalizedExcused && !cleanNote) return false;
      await createDoc();
    } else {
      await updateExistingDoc();
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setCloudLog(
  uid: string,
  habitId: string,
  dateKey: string,
  completed: boolean,
  existingNote = '',
  knownExists?: boolean
): Promise<boolean> {
  return setCloudLogStatus(uid, habitId, dateKey, completed, false, existingNote, knownExists);
}

export async function setCloudExcused(
  uid: string,
  habitId: string,
  dateKey: string,
  excused: boolean,
  existingNote = '',
  knownExists?: boolean
): Promise<boolean> {
  return setCloudLogStatus(uid, habitId, dateKey, false, excused, existingNote, knownExists);
}

export async function setCloudLogNote(
  uid: string,
  habitId: string,
  dateKey: string,
  rawNote: string,
  isCurrentlyCompleted: boolean,
  isCurrentlyExcused = false,
  knownExists?: boolean
): Promise<boolean> {
  const logId = makeLogKey(habitId, dateKey);
  const path = `users/${uid}/logs/${logId}`;
  const ref = doc(db, 'users', uid, 'logs', logId);
  const cleanNote = rawNote.trim().slice(0, HABIT_CONSTRAINTS.logNoteMaxLength);

  const createDoc = () =>
    setDoc(ref, {
      ownerId: uid,
      habitId,
      dateKey,
      completed: isCurrentlyCompleted,
      excused: !isCurrentlyCompleted && isCurrentlyExcused,
      note: cleanNote,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

  const updateExistingDoc = () =>
    updateDoc(ref, {
      note: cleanNote,
      updatedAt: serverTimestamp(),
    });

  try {
    if (knownExists === true) {
      try {
        await updateExistingDoc();
        return true;
      } catch (err) {
        if (isFirestoreErrorCode(err, 'not-found')) {
          await createDoc();
          return true;
        }
        throw err;
      }
    }

    if (knownExists === false) {
      if (!cleanNote && !isCurrentlyCompleted && !isCurrentlyExcused) return false;
      try {
        await createDoc();
        return true;
      } catch (err) {
        if (isFirestoreErrorCode(err, 'permission-denied')) {
          await updateExistingDoc();
          return true;
        }
        throw err;
      }
    }

    const snap = await getDoc(ref);
    if (!snap.exists()) {
      if (!cleanNote && !isCurrentlyCompleted && !isCurrentlyExcused) return false;
      await createDoc();
    } else {
      await updateExistingDoc();
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setCloudDayNote(
  uid: string,
  dateKey: string,
  rawContent: string,
  knownExists?: boolean
): Promise<boolean> {
  const path = `users/${uid}/dayNotes/${dateKey}`;
  const ref = doc(db, 'users', uid, 'dayNotes', dateKey);
  const cleanContent = rawContent.trim().slice(0, HABIT_CONSTRAINTS.dayNoteMaxLength);

  const createDoc = () =>
    setDoc(ref, {
      ownerId: uid,
      dateKey,
      content: cleanContent,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

  const updateExistingDoc = () =>
    updateDoc(ref, {
      content: cleanContent,
      updatedAt: serverTimestamp(),
    });

  try {
    if (knownExists === true) {
      try {
        await updateExistingDoc();
        return true;
      } catch (err) {
        if (isFirestoreErrorCode(err, 'not-found')) {
          await createDoc();
          return true;
        }
        throw err;
      }
    }

    if (knownExists === false) {
      if (!cleanContent) return false;
      try {
        await createDoc();
        return true;
      } catch (err) {
        if (isFirestoreErrorCode(err, 'permission-denied')) {
          await updateExistingDoc();
          return true;
        }
        throw err;
      }
    }

    const snap = await getDoc(ref);
    if (!snap.exists()) {
      if (!cleanContent) return false;
      await createDoc();
    } else {
      await updateExistingDoc();
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function mergeLocalDataToCloud(
  uid: string,
  displayName: string,
  localHabits: Habit[],
  localLogs: HabitLogsMap,
  localExcuses: HabitExcusesMap,
  localLogNotes: HabitLogNotesMap,
  localDayNotes: DayNotesMap,
  existingCloudHabitIds: Set<string> = new Set()
): Promise<number> {
  await ensureUserProfile(uid, displayName);
  const path = `users/${uid}/habits`;
  try {
    const habitsToUpload = localHabits
      .filter((h) => !existingCloudHabitIds.has(h.id))
      .slice(0, 40);

    if (habitsToUpload.length > 0) {
      const habitBatch = writeBatch(db);
      const baseOrder = existingCloudHabitIds.size;
      for (let i = 0; i < habitsToUpload.length; i++) {
        const h = habitsToUpload[i];
        const clean = sanitizeHabitInput(h);
        const ref = doc(db, 'users', uid, 'habits', h.id);
        habitBatch.set(ref, {
          ownerId: uid,
          title: clean.title,
          note: clean.note,
          habitType: clean.habitType,
          icon: clean.icon,
          color: clean.color,
          cadenceType: clean.cadenceType,
          everyOtherOffset: clean.everyOtherOffset,
          weekdays: clean.weekdays,
          intervalDays: clean.intervalDays,
          durationType: clean.durationType,
          startDate: clean.startDate,
          endDate: clean.endDate,
          reminderTime: clean.reminderTime,
          archived: Boolean(h.archived),
          order: baseOrder + i,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await habitBatch.commit();
    }

    const uploadedIds = new Set([
      ...existingCloudHabitIds,
      ...habitsToUpload.map((h) => h.id),
    ]);

    const allLogKeys = new Set([
      ...Object.keys(localLogs).filter((k) => localLogs[k]),
      ...Object.keys(localExcuses).filter((k) => localExcuses[k]),
      ...Object.keys(localLogNotes).filter((k) => (localLogNotes[k] || '').trim().length > 0),
    ]);

    const logBatch = writeBatch(db);
    let logWrites = 0;
    for (const key of allLogKeys) {
      const lastUnderscore = key.lastIndexOf('_');
      if (lastUnderscore <= 0) continue;
      const habitId = key.slice(0, lastUnderscore);
      const dateKey = key.slice(lastUnderscore + 1);
      if (!uploadedIds.has(habitId)) continue;
      if (!HABIT_CONSTRAINTS.datePattern.test(dateKey)) continue;

      const isCompleted = Boolean(localLogs[key]);
      const isExcused = !isCompleted && Boolean(localExcuses[key]);
      const logRef = doc(db, 'users', uid, 'logs', key);
      logBatch.set(logRef, {
        ownerId: uid,
        habitId,
        dateKey,
        completed: isCompleted,
        excused: isExcused,
        note: (localLogNotes[key] || '').trim().slice(0, HABIT_CONSTRAINTS.logNoteMaxLength),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      logWrites += 1;
      if (logWrites >= 200) break;
    }
    if (logWrites > 0) {
      await logBatch.commit();
    }

    const dayEntries = Object.entries(localDayNotes).filter(
      ([dk, content]) => HABIT_CONSTRAINTS.datePattern.test(dk) && content.trim().length > 0
    );
    if (dayEntries.length > 0) {
      const noteBatch = writeBatch(db);
      for (const [dk, content] of dayEntries.slice(0, 60)) {
        const ref = doc(db, 'users', uid, 'dayNotes', dk);
        noteBatch.set(ref, {
          ownerId: uid,
          dateKey: dk,
          content: content.trim().slice(0, HABIT_CONSTRAINTS.dayNoteMaxLength),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await noteBatch.commit();
    }

    return habitsToUpload.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
