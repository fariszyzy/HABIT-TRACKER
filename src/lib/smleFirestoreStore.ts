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
  FsrsCardState,
  FsrsRating,
  FsrsState,
  LectureFormInput,
  LectureReviewEntry,
  LectureTopic,
  normalizeLectureResourceUrls,
  SmleSettings,
  SMLE_CONSTRAINTS,
  SMLE_LINKED_HABIT_ID,
} from '../types/smle';
import { createDefaultSmleSettings, createNewFsrsState } from './fsrs';
import { ensureUserProfile } from './firestoreStore';

const VALID_STATES: readonly FsrsCardState[] = ['new', 'learning', 'review', 'relearning'];

export type SmleNotesSaveOutcome = { ok: boolean; error?: string };

export function sanitizeSmleNotes(notes: string): string {
  return notes.trim().slice(0, SMLE_CONSTRAINTS.highYieldNotesMaxLength);
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, Math.round(val * 100) / 100));
}

/**
 * Packs normalized resource URLs into the existing Firestore `resourceLink` field so
 * multi-link lectures persist cleanly under current `firestore.rules` (which enforce
 * `hasOnly([...,'resourceLink',...])` and `size <= 500`).
 */
export function serializeFirestoreResourceLink(urls: readonly string[]): string {
  const clean = normalizeLectureResourceUrls({ resourceUrls: urls });
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  const packed = clean.join('\n');
  if (packed.length > SMLE_CONSTRAINTS.resourceLinkMaxLength) {
    throw new Error(
      `إجمالي طول الروابط يتجاوز حد المزامنة السحابية الحالي (${SMLE_CONSTRAINTS.resourceLinkMaxLength} حرفاً). قلّل عدد الروابط أو استخدم روابط أقصر.`
    );
  }
  return packed;
}

export function sanitizeLectureFormInput(raw: LectureFormInput): LectureFormInput {
  const title = (raw.title || '').trim().slice(0, SMLE_CONSTRAINTS.titleMaxLength);
  const specialty =
    (raw.specialty || '').trim().slice(0, SMLE_CONSTRAINTS.specialtyMaxLength) || 'Other';
  const highYieldNotes = sanitizeSmleNotes(raw.highYieldNotes || '');
  const resourceUrls = normalizeLectureResourceUrls({
    resourceUrls: raw.resourceUrls,
    resourceUrl: raw.resourceUrl,
    resourceLink: raw.resourceLink,
  });

  if (resourceUrls.length === 0) {
    return {
      title,
      specialty,
      highYieldNotes,
      resourceLink: '',
    };
  }

  return {
    title,
    specialty,
    highYieldNotes,
    resourceLink: resourceUrls[0],
    resourceUrl: resourceUrls[0],
    resourceUrls,
  };
}

export function sanitizeFsrsState(raw: Partial<FsrsState> | undefined, fallbackDateKey: string): FsrsState {
  const base = createNewFsrsState(fallbackDateKey);
  if (!raw || typeof raw !== 'object') return base;

  const due =
    typeof raw.due === 'string' && SMLE_CONSTRAINTS.datePattern.test(raw.due)
      ? raw.due
      : fallbackDateKey;
  const lastReview =
    typeof raw.last_review === 'string' &&
    (raw.last_review === '' || SMLE_CONSTRAINTS.datePattern.test(raw.last_review))
      ? raw.last_review
      : '';
  const state: FsrsCardState = VALID_STATES.includes(raw.state as FsrsCardState)
    ? (raw.state as FsrsCardState)
    : 'new';

  return {
    due,
    stability: clampNum(Number(raw.stability ?? 0), 0, 5000),
    difficulty: clampNum(Number(raw.difficulty ?? 0), 0, 10),
    elapsed_days: clampInt(Number(raw.elapsed_days ?? 0), 0, 5000),
    scheduled_days: clampInt(Number(raw.scheduled_days ?? 0), 0, 3650),
    reps: clampInt(Number(raw.reps ?? 0), 0, 10000),
    lapses: clampInt(Number(raw.lapses ?? 0), 0, 10000),
    state,
    last_review: lastReview,
  };
}

export function sanitizeReviewEntry(raw: Partial<LectureReviewEntry>, fallbackDateKey: string): LectureReviewEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const date =
    typeof raw.date === 'string' && SMLE_CONSTRAINTS.datePattern.test(raw.date)
      ? raw.date
      : fallbackDateKey;
  const ratingNum = Number(raw.rating);
  const rating: FsrsRating =
    ratingNum === 1 || ratingNum === 2 || ratingNum === 3 || ratingNum === 4 ? ratingNum : 3;
  const mode = raw.mode === 'qbank' ? 'qbank' : 'blurt';
  const retrievabilityAtReview =
    typeof raw.retrievabilityAtReview === 'number' && Number.isFinite(raw.retrievabilityAtReview)
      ? clampInt(raw.retrievabilityAtReview, 0, 100)
      : null;

  const entry: LectureReviewEntry = {
    date,
    rating,
    mode,
    retrievabilityAtReview,
  };

  if (typeof raw.blurtText === 'string' && raw.blurtText.trim().length > 0) {
    entry.blurtText = raw.blurtText.trim().slice(0, SMLE_CONSTRAINTS.blurtMaxLength);
  }
  if (typeof raw.qbankTotal === 'number' && raw.qbankTotal > 0) {
    const total = clampInt(raw.qbankTotal, 1, 500);
    const correct = clampInt(Number(raw.qbankCorrect ?? 0), 0, total);
    entry.qbankCorrect = correct;
    entry.qbankTotal = total;
    entry.qbankScore = Math.round((correct / total) * 100);
  } else if (typeof raw.qbankScore === 'number' && Number.isFinite(raw.qbankScore)) {
    entry.qbankScore = clampInt(raw.qbankScore, 0, 100);
  }

  return entry;
}

export function sanitizeReviewHistory(
  rawList: unknown,
  fallbackDateKey: string
): LectureReviewEntry[] {
  if (!Array.isArray(rawList)) return [];
  const cleaned: LectureReviewEntry[] = [];
  for (const item of rawList) {
    const entry = sanitizeReviewEntry(item as Partial<LectureReviewEntry>, fallbackDateKey);
    if (entry) cleaned.push(entry);
  }
  return cleaned.slice(-SMLE_CONSTRAINTS.maxReviewHistory);
}

export function sanitizeSmleSettings(
  raw: Partial<SmleSettings> | undefined,
  todayKey: string
): SmleSettings {
  const defaults = createDefaultSmleSettings(todayKey);
  if (!raw || typeof raw !== 'object') return defaults;

  const examDate =
    typeof raw.examDate === 'string' && SMLE_CONSTRAINTS.datePattern.test(raw.examDate)
      ? raw.examDate
      : defaults.examDate;
  const linkedHabitId =
    typeof raw.linkedHabitId === 'string' &&
    (raw.linkedHabitId === '' || /^[a-zA-Z0-9_\-]{1,128}$/.test(raw.linkedHabitId))
      ? raw.linkedHabitId
      : SMLE_LINKED_HABIT_ID;

  return {
    dailyLectureGoal: clampInt(
      Number(raw.dailyLectureGoal ?? defaults.dailyLectureGoal),
      SMLE_CONSTRAINTS.minDailyGoal,
      SMLE_CONSTRAINTS.maxDailyGoal
    ),
    examDate,
    desiredRetention: clampNum(
      Number(raw.desiredRetention ?? defaults.desiredRetention),
      SMLE_CONSTRAINTS.minRetention,
      SMLE_CONSTRAINTS.maxRetention
    ),
    maxInterval: clampInt(
      Number(raw.maxInterval ?? defaults.maxInterval),
      SMLE_CONSTRAINTS.minMaxInterval,
      SMLE_CONSTRAINTS.maxMaxInterval
    ),
    linkedHabitId,
  };
}

export async function hasAnyCloudSmleLectures(uid: string): Promise<boolean> {
  const path = `users/${uid}/smleLectures`;
  try {
    const q = query(
      collection(db, 'users', uid, 'smleLectures'),
      where('ownerId', '==', uid),
      limit(1)
    );
    const snap = await getDocs(q);
    return !snap.empty;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeSmleLectures(
  uid: string,
  todayKey: string,
  onData: (lectures: LectureTopic[], fromCache: boolean) => void,
  onError: (err: unknown) => void
): () => void {
  const path = `users/${uid}/smleLectures`;
  const q = query(
    collection(db, 'users', uid, 'smleLectures'),
    where('ownerId', '==', uid),
    limit(250)
  );
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const items: LectureTopic[] = snapshot.docs.map((d) => {
        const data = d.data();
        const createdAtKey =
          typeof data.createdAtKey === 'string' && SMLE_CONSTRAINTS.datePattern.test(data.createdAtKey)
            ? data.createdAtKey
            : todayKey;
        const resourceUrls = normalizeLectureResourceUrls({
          resourceUrls: Array.isArray(data.resourceUrls) ? data.resourceUrls : undefined,
          resourceUrl: typeof data.resourceUrl === 'string' ? data.resourceUrl : undefined,
          resourceLink: typeof data.resourceLink === 'string' ? data.resourceLink : undefined,
        });
        return {
          id: d.id,
          title: String(data.title ?? ''),
          specialty: String(data.specialty ?? 'Other') || 'Other',
          highYieldNotes: String(data.highYieldNotes ?? ''),
          resourceLink: resourceUrls[0] ?? '',
          ...(resourceUrls.length > 0
            ? { resourceUrl: resourceUrls[0], resourceUrls }
            : {}),
          fsrs: sanitizeFsrsState(data.fsrs as Partial<FsrsState>, todayKey),
          reviewHistory: sanitizeReviewHistory(data.reviewHistory, todayKey),
          createdAtKey,
        };
      });
      onData(items, snapshot.metadata.fromCache);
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

export function subscribeSmleSettings(
  uid: string,
  todayKey: string,
  onData: (settings: SmleSettings | null, exists: boolean) => void,
  onError: (err: unknown) => void
): () => void {
  const path = `users/${uid}/smleSettings/config`;
  const ref = doc(db, 'users', uid, 'smleSettings', 'config');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null, false);
        return;
      }
      const data = snap.data();
      onData(sanitizeSmleSettings(data as Partial<SmleSettings>, todayKey), true);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function createCloudSmleLecture(
  uid: string,
  lecture: LectureTopic
): Promise<void> {
  const path = `users/${uid}/smleLectures/${lecture.id}`;
  const clean = sanitizeLectureFormInput(lecture);
  const packedLink = serializeFirestoreResourceLink(clean.resourceUrls ?? []);
  try {
    await setDoc(doc(db, 'users', uid, 'smleLectures', lecture.id), {
      ownerId: uid,
      title: clean.title,
      specialty: clean.specialty,
      highYieldNotes: clean.highYieldNotes,
      resourceLink: packedLink,
      fsrs: sanitizeFsrsState(lecture.fsrs, lecture.createdAtKey),
      reviewHistory: sanitizeReviewHistory(lecture.reviewHistory, lecture.createdAtKey),
      createdAtKey: lecture.createdAtKey,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function bulkCreateCloudSmleLectures(
  uid: string,
  lectures: LectureTopic[]
): Promise<void> {
  if (lectures.length === 0) return;
  const path = `users/${uid}/smleLectures`;
  try {
    // Firestore batch limit is 500; chunk safely at 100
    for (let i = 0; i < lectures.length; i += 100) {
      const chunk = lectures.slice(i, i + 100);
      const batch = writeBatch(db);
      for (const lecture of chunk) {
        const clean = sanitizeLectureFormInput(lecture);
        const packedLink = serializeFirestoreResourceLink(clean.resourceUrls ?? []);
        const ref = doc(db, 'users', uid, 'smleLectures', lecture.id);
        batch.set(ref, {
          ownerId: uid,
          title: clean.title,
          specialty: clean.specialty,
          highYieldNotes: clean.highYieldNotes,
          resourceLink: packedLink,
          fsrs: sanitizeFsrsState(lecture.fsrs, lecture.createdAtKey),
          reviewHistory: sanitizeReviewHistory(lecture.reviewHistory, lecture.createdAtKey),
          createdAtKey: lecture.createdAtKey,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudSmleLecture(
  uid: string,
  lectureId: string,
  rawInput: LectureFormInput
): Promise<void> {
  const path = `users/${uid}/smleLectures/${lectureId}`;
  const clean = sanitizeLectureFormInput(rawInput);
  const packedLink = serializeFirestoreResourceLink(clean.resourceUrls ?? []);
  try {
    await updateDoc(doc(db, 'users', uid, 'smleLectures', lectureId), {
      title: clean.title,
      specialty: clean.specialty,
      highYieldNotes: clean.highYieldNotes,
      resourceLink: packedLink,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCloudSmleLectureNotes(
  uid: string, lectureId: string, notes: string,
): Promise<SmleNotesSaveOutcome> {
  try {
    await updateDoc(doc(db, 'users', uid, 'smleLectures', lectureId), {
      highYieldNotes: sanitizeSmleNotes(notes),
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  } catch {
    return { ok: false, error: 'تعذّر حفظ ملاحظات المحاضرة.' };
  }
}

export async function recordCloudSmleReview(
  uid: string,
  lectureId: string,
  nextFsrs: FsrsState,
  nextHistory: LectureReviewEntry[],
  todayKey: string
): Promise<void> {
  const path = `users/${uid}/smleLectures/${lectureId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'smleLectures', lectureId), {
      fsrs: sanitizeFsrsState(nextFsrs, todayKey),
      reviewHistory: sanitizeReviewHistory(nextHistory, todayKey),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resetCloudSmleLecture(
  uid: string,
  lectureId: string,
  resetFsrs: FsrsState,
  todayKey: string
): Promise<void> {
  const path = `users/${uid}/smleLectures/${lectureId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'smleLectures', lectureId), {
      fsrs: sanitizeFsrsState(resetFsrs, todayKey),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudSmleLecture(
  uid: string,
  lectureId: string
): Promise<void> {
  const path = `users/${uid}/smleLectures/${lectureId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'smleLectures', lectureId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteCloudSmleLectures(
  uid: string,
  lectureIds: readonly string[]
): Promise<void> {
  if (lectureIds.length === 0) return;
  const path = `users/${uid}/smleLectures`;
  try {
    for (let i = 0; i < lectureIds.length; i += 400) {
      const chunk = lectureIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const lectureId of chunk) {
        batch.delete(doc(db, 'users', uid, 'smleLectures', lectureId));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCloudSmleSettings(
  uid: string,
  rawSettings: SmleSettings,
  todayKey: string,
  knownExists?: boolean
): Promise<boolean> {
  const path = `users/${uid}/smleSettings/config`;
  const ref = doc(db, 'users', uid, 'smleSettings', 'config');
  const clean = sanitizeSmleSettings(rawSettings, todayKey);

  const createDoc = () =>
    setDoc(ref, {
      ownerId: uid,
      dailyLectureGoal: clean.dailyLectureGoal,
      examDate: clean.examDate,
      desiredRetention: clean.desiredRetention,
      maxInterval: clean.maxInterval,
      linkedHabitId: clean.linkedHabitId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

  const updateExistingDoc = () =>
    updateDoc(ref, {
      dailyLectureGoal: clean.dailyLectureGoal,
      examDate: clean.examDate,
      desiredRetention: clean.desiredRetention,
      maxInterval: clean.maxInterval,
      linkedHabitId: clean.linkedHabitId,
      updatedAt: serverTimestamp(),
    });

  try {
    if (knownExists === true) {
      await updateExistingDoc();
      return true;
    }
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await createDoc();
    } else {
      await updateExistingDoc();
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function mergeLocalSmleToCloud(
  uid: string,
  displayName: string,
  localLectures: LectureTopic[],
  localSettings: SmleSettings,
  todayKey: string,
  existingCloudIds: Set<string> = new Set()
): Promise<number> {
  await ensureUserProfile(uid, displayName);
  const toUpload = localLectures
    .filter((l) => !existingCloudIds.has(l.id) && l.title.trim().length > 0)
    .slice(0, 200);

  if (toUpload.length > 0) {
    await bulkCreateCloudSmleLectures(uid, toUpload);
  }

  await saveCloudSmleSettings(uid, localSettings, todayKey);
  return toUpload.length;
}
