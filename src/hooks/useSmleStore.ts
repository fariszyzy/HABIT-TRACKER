import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  FsrsRating,
  LectureFormInput,
  LectureReviewEntry,
  LectureTopic,
  RetrievalMode,
  SmleSettings,
  SMLE_CONSTRAINTS,
} from '../types/smle';
import {
  countRetrievedToday,
  createDefaultSmleSettings,
  createNewFsrsState,
  getLectureRetrievabilityPct,
  scheduleFsrsReview,
} from '../lib/fsrs';
import {
  bulkCreateCloudSmleLectures,
  createCloudSmleLecture,
  deleteCloudSmleLecture,
  deleteCloudSmleLectures,
  hasAnyCloudSmleLectures,
  mergeLocalSmleToCloud,
  recordCloudSmleReview,
  resetCloudSmleLecture,
  sanitizeFsrsState,
  sanitizeLectureFormInput,
  sanitizeReviewHistory,
  sanitizeSmleNotes,
  sanitizeSmleSettings,
  saveCloudSmleSettings,
  subscribeSmleLectures,
  subscribeSmleSettings,
  updateCloudSmleLecture,
  updateCloudSmleLectureNotes,
  type SmleNotesSaveOutcome,
} from '../lib/smleFirestoreStore';
import { createDeterministicSmleSeed, isSeedLectureId } from '../utils/smleSeedData';
import { auth } from '../lib/firebase';
import { ensureUserProfile } from '../lib/firestoreStore';
import {
  analyzeBulkLectureLines,
  SMLE_BULK_CAP,
} from '../components/SmleLectureDrawer';

export const LOCAL_SMLE_LECTURES_KEY = 'iqa_smle_lectures_v1';
const LOCAL_SMLE_SETTINGS_KEY = 'iqa_smle_settings_v1';
export const DEMO_LECTURES_CLEARED_KEY = 'iqa_demo_lectures_cleared_v1';

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

interface LocalSmleState {
  lectures: LectureTopic[];
  settings: SmleSettings;
}

export interface SubmitReviewPayload {
  lectureId: string;
  rating: FsrsRating;
  mode: RetrievalMode;
  blurtText?: string;
  qbankCorrect?: number;
  qbankTotal?: number;
}

export interface SubmitReviewResult {
  updatedLecture: LectureTopic;
  retrievedTodayAfter: number;
  reachedGoal: boolean;
}

function generateLectureId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `lec_${Date.now().toString(36)}_${rand}`;
}

export function loadLocalSmleState(
  todayKey: string,
  storage: StorageLike | null = typeof localStorage !== 'undefined' ? localStorage : null
): LocalSmleState {
  let demoCleared = false;
  let settings = createDefaultSmleSettings(todayKey);
  try {
    demoCleared = storage?.getItem(DEMO_LECTURES_CLEARED_KEY) === '1';
    const rawLectures = storage?.getItem(LOCAL_SMLE_LECTURES_KEY) ?? null;
    const rawSettings = storage?.getItem(LOCAL_SMLE_SETTINGS_KEY) ?? null;

    if (rawSettings) {
      settings = sanitizeSmleSettings(JSON.parse(rawSettings) as Partial<SmleSettings>, todayKey);
    }

    if (rawLectures !== null) {
      const parsed = JSON.parse(rawLectures) as Partial<LectureTopic>[];
      if (Array.isArray(parsed)) {
        const lectures: LectureTopic[] = parsed
          .map((item, idx) => {
            const clean = sanitizeLectureFormInput({
              title: String(item.title ?? ''),
              specialty: String(item.specialty ?? 'Other'),
              highYieldNotes: String(item.highYieldNotes ?? ''),
              resourceLink: String(item.resourceLink ?? ''),
              resourceUrl: typeof item.resourceUrl === 'string' ? item.resourceUrl : undefined,
              resourceUrls: Array.isArray(item.resourceUrls) ? item.resourceUrls : undefined,
            });
            const createdAtKey =
              typeof item.createdAtKey === 'string' &&
              SMLE_CONSTRAINTS.datePattern.test(item.createdAtKey)
                ? item.createdAtKey
                : todayKey;
            return {
              id:
                typeof item.id === 'string' && /^[a-zA-Z0-9_\-]{1,128}$/.test(item.id)
                  ? item.id
                  : `lec_norm_${idx}`,
              ...clean,
              fsrs: sanitizeFsrsState(item.fsrs, todayKey),
              reviewHistory: sanitizeReviewHistory(item.reviewHistory, todayKey),
              createdAtKey,
            };
          })
          .filter((l) => l.title.length > 0);
        return { lectures, settings };
      }
    }
  } catch {
    // Fallback below
  }

  if (demoCleared) {
    return { lectures: [], settings };
  }

  const seeded = createDeterministicSmleSeed(todayKey);
  try {
    storage?.setItem(LOCAL_SMLE_LECTURES_KEY, JSON.stringify(seeded.lectures));
    storage?.setItem(LOCAL_SMLE_SETTINGS_KEY, JSON.stringify(seeded.settings));
  } catch {
    // Ignore storage quota errors
  }
  return seeded;
}

export function applyLectureUpdate(lecture: LectureTopic, clean: LectureFormInput): LectureTopic {
  const { resourceUrl: _oldUrl, resourceUrls: _oldUrls, ...rest } = lecture;
  void _oldUrl;
  void _oldUrls;
  return { ...rest, ...clean };
}

export function getAutomaticSmleMigration(state: LocalSmleState): LocalSmleState | null {
  const lectures = state.lectures.filter(lecture => !isSeedLectureId(lecture.id));
  return lectures.length ? { lectures, settings: state.settings } : null;
}

export function useSmleStore(user: User | null, authReady: boolean, todayKey: string) {
  const [localState, setLocalState] = useState<LocalSmleState>(() => loadLocalSmleState(todayKey));
  const [cloudSnapshot, setCloudSnapshot] = useState<{
    uid: string; lectures: LectureTopic[]; ready: boolean;
  } | null>(null);
  const [cloudConfig, setCloudConfig] = useState<{ uid: string; settings: SmleSettings } | null>(null);
  const [smleError, setSmleError] = useState<string | null>(null);
  const settingsExistsRef = useRef(false);
  const autoMigratedUidRef = useRef<string | null>(null);
  const localStateRef = useRef(localState);
  const changeLocalState = useCallback((change: (previous: LocalSmleState) => LocalSmleState) => {
    const next = change(localStateRef.current);
    localStateRef.current = next;
    setLocalState(next);
  }, []);

  // Persist local SMLE data safely
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_SMLE_LECTURES_KEY, JSON.stringify(localState.lectures));
      localStorage.setItem(LOCAL_SMLE_SETTINGS_KEY, JSON.stringify(localState.settings));
    } catch {
      // ignore quota errors
    }
  }, [localState]);

  const uid = user?.uid ?? null;

  // Subscribe to Firestore SMLE collections when signed in
  useLayoutEffect(() => {
    setCloudSnapshot(null);
    setCloudConfig(null);
    settingsExistsRef.current = false;
    if (!uid) autoMigratedUidRef.current = null;
  }, [authReady, uid]);

  useEffect(() => {
    if (!authReady || !uid) return;
    let active = true;
    let unsubLectures: (() => void) | undefined;
    let unsubSettings: (() => void) | undefined;

    ensureUserProfile(uid, user?.displayName || 'مستخدم إيقاع')
      .then(async () => {
        if (!active) return;

        // Auto-migrate local SMLE lectures if cloud has none yet
        if (autoMigratedUidRef.current !== uid) {
          autoMigratedUidRef.current = uid;
          try {
            const hasCloud = await hasAnyCloudSmleLectures(uid);
            const migration = !hasCloud && getAutomaticSmleMigration(localStateRef.current);
            if (migration && active) {
              await mergeLocalSmleToCloud(
                uid,
                user?.displayName || 'مستخدم إيقاع',
                migration.lectures,
                migration.settings,
                todayKey
              );
            }
          } catch {
            // Non-fatal: subscription still proceeds
          }
        }

        if (!active) return;
        unsubLectures = subscribeSmleLectures(
          uid,
          todayKey,
          (items, fromCache) => {
            if (active) setCloudSnapshot({ uid, lectures: items, ready: !fromCache });
          },
          (err) => {
            if (!active) return;
            setCloudSnapshot(previous => previous?.uid === uid ? { ...previous, ready: false } : previous);
            setSmleError(
              err instanceof Error ? err.message : 'تعذّر تحميل محاضرات SMLE من السحابة.'
            );
          }
        );

        unsubSettings = subscribeSmleSettings(
          uid,
          todayKey,
          (settings, exists) => {
            if (!active) return;
            settingsExistsRef.current = exists;
            setCloudConfig(settings ? { uid, settings } : null);
          },
          (err) => {
            if (!active) return;
            setSmleError(
              err instanceof Error ? err.message : 'تعذّر تحميل إعدادات SMLE من السحابة.'
            );
          }
        );
      })
      .catch((err) => {
        if (active) {
          setSmleError(err instanceof Error ? err.message : 'تعذّر الاتصال بخدمة مزامنة SMLE.');
        }
      });

    return () => {
      active = false;
      if (unsubLectures) unsubLectures();
      if (unsubSettings) unsubSettings();
    };
  }, [authReady, uid, user?.displayName, todayKey]);

  const currentSnapshot = authReady && uid && cloudSnapshot?.uid === uid ? cloudSnapshot : null;
  const cloudNotesReady = currentSnapshot?.ready === true;
  const lectures = currentSnapshot?.lectures ?? localState.lectures;
  const cloudSettings = currentSnapshot && cloudConfig?.uid === uid ? cloudConfig.settings : null;
  const settings = useMemo<SmleSettings>(
    () => cloudSettings ?? localState.settings,
    [cloudSettings, localState.settings]
  );

  const noteAccess = useRef({ authReady, uid, currentSnapshot });
  useLayoutEffect(() => {
    noteAccess.current = { authReady, uid, currentSnapshot };
  }, [authReady, uid, currentSnapshot]);

  const updateLectureNotes = useCallback(async (
    draftUid: string | null, lectureId: string, notes: string,
  ): Promise<SmleNotesSaveOutcome> => {
    const access = noteAccess.current;
    if (!access.authReady || access.uid !== draftUid || (auth.currentUser?.uid ?? null) !== draftUid ||
      (draftUid && !access.currentSnapshot?.ready)) {
      return { ok: false, error: 'انتظر اكتمال تحميل المحاضرات.' };
    }
    const current = access.currentSnapshot?.lectures ?? localStateRef.current.lectures;
    if (!current.some(lecture => lecture.id === lectureId)) {
      return { ok: false, error: 'هذه المحاضرة غير موجودة.' };
    }
    if (draftUid) return updateCloudSmleLectureNotes(draftUid, lectureId, notes);
    const highYieldNotes = sanitizeSmleNotes(notes);
    const nextLectures = current.map(lecture => lecture.id === lectureId ? { ...lecture, highYieldNotes } : lecture);
    try {
      localStorage.setItem(LOCAL_SMLE_LECTURES_KEY, JSON.stringify(nextLectures));
      changeLocalState(previous => ({ ...previous, lectures: nextLectures }));
      return { ok: true };
    } catch {
      return { ok: false, error: 'تعذّر حفظ ملاحظات المحاضرة على هذا الجهاز.' };
    }
  }, [changeLocalState]);

  const retrievedToday = useMemo(
    () => countRetrievedToday(lectures, todayKey),
    [lectures, todayKey]
  );

  const demoLectureCount = useMemo(
    () => lectures.filter((l) => isSeedLectureId(l.id)).length,
    [lectures]
  );

  const clearSmleError = useCallback(() => setSmleError(null), []);

  const addLecture = useCallback(
    async (rawInput: LectureFormInput): Promise<LectureTopic> => {
      const clean = sanitizeLectureFormInput(rawInput);
      if (!clean.title) {
        throw new Error('الرجاء إدخال عنوان المحاضرة.');
      }
      const newLecture: LectureTopic = {
        id: generateLectureId(),
        ...clean,
        fsrs: createNewFsrsState(todayKey),
        reviewHistory: [],
        createdAtKey: todayKey,
      };

      if (user) {
        await createCloudSmleLecture(user.uid, newLecture);
      } else {
        changeLocalState((prev) => ({
          ...prev,
          lectures: [...prev.lectures, newLecture],
        }));
      }
      return newLecture;
    },
    [changeLocalState, todayKey, user]
  );

  const bulkAddLectures = useCallback(
    async (rawLines: string, specialty: string): Promise<number> => {
      const cleanSpecialty =
        specialty.trim().slice(0, SMLE_CONSTRAINTS.specialtyMaxLength) || 'Other';
      const existingTitles = lectures.map((l) => l.title);
      const { titles: lines } = analyzeBulkLectureLines(rawLines, existingTitles, SMLE_BULK_CAP);

      if (lines.length === 0) return 0;

      const created: LectureTopic[] = lines.map((title, idx) => ({
        id: `lec_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        specialty: cleanSpecialty,
        highYieldNotes: '',
        resourceLink: '',
        fsrs: createNewFsrsState(todayKey),
        reviewHistory: [],
        createdAtKey: todayKey,
      }));

      if (user) {
        await bulkCreateCloudSmleLectures(user.uid, created);
      } else {
        changeLocalState((prev) => ({
          ...prev,
          lectures: [...prev.lectures, ...created],
        }));
      }
      return created.length;
    },
    [changeLocalState, lectures, todayKey, user]
  );

  const updateLecture = useCallback(
    async (lectureId: string, rawInput: LectureFormInput): Promise<void> => {
      const clean = sanitizeLectureFormInput(rawInput);
      if (!clean.title) {
        throw new Error('عنوان المحاضرة مطلوب.');
      }

      if (user) {
        await updateCloudSmleLecture(user.uid, lectureId, clean);
      } else {
        changeLocalState((prev) => ({
          ...prev,
          lectures: prev.lectures.map((l) => (l.id === lectureId ? applyLectureUpdate(l, clean) : l)),
        }));
      }
    },
    [changeLocalState, user]
  );

  const deleteLecture = useCallback(
    async (lectureId: string): Promise<void> => {
      if (user) {
        await deleteCloudSmleLecture(user.uid, lectureId);
      } else {
        changeLocalState((prev) => ({
          ...prev,
          lectures: prev.lectures.filter((l) => l.id !== lectureId),
        }));
      }
    },
    [changeLocalState, user]
  );

  const removeDemoLectures = useCallback(async (): Promise<number> => {
    const matchedActiveIds = lectures.filter((l) => isSeedLectureId(l.id)).map((l) => l.id);

    if (user && matchedActiveIds.length > 0) {
      await deleteCloudSmleLectures(user.uid, matchedActiveIds);
    }

    const nextLocalLectures = localStateRef.current.lectures.filter((l) => !isSeedLectureId(l.id));
    const localChanged = nextLocalLectures.length !== localStateRef.current.lectures.length;

    try {
      localStorage.setItem(DEMO_LECTURES_CLEARED_KEY, '1');
      if (localChanged) {
        localStorage.setItem(LOCAL_SMLE_LECTURES_KEY, JSON.stringify(nextLocalLectures));
      }
    } catch {
      // ignore storage quota errors
    }

    if (localChanged) {
      changeLocalState((prev) => ({
        ...prev,
        lectures: prev.lectures.filter((l) => !isSeedLectureId(l.id)),
      }));
    }

    return matchedActiveIds.length;
  }, [changeLocalState, lectures, user]);

  const resetLectureSchedule = useCallback(
    async (lectureId: string): Promise<void> => {
      const freshFsrs = createNewFsrsState(todayKey);
      if (user) {
        await resetCloudSmleLecture(user.uid, lectureId, freshFsrs, todayKey);
      } else {
        changeLocalState((prev) => ({
          ...prev,
          lectures: prev.lectures.map((l) =>
            l.id === lectureId ? { ...l, fsrs: freshFsrs } : l
          ),
        }));
      }
    },
    [changeLocalState, todayKey, user]
  );

  const submitReview = useCallback(
    async (payload: SubmitReviewPayload): Promise<SubmitReviewResult | null> => {
      const target = lectures.find((l) => l.id === payload.lectureId);
      if (!target) return null;

      const rBefore = getLectureRetrievabilityPct(target, todayKey);
      const outcome = scheduleFsrsReview(target.fsrs, payload.rating, todayKey, {
        request_retention: settings.desiredRetention,
        maximum_interval: settings.maxInterval,
      });

      const entry: LectureReviewEntry = {
        date: todayKey,
        rating: payload.rating,
        mode: payload.mode,
        retrievabilityAtReview: rBefore,
      };

      if (payload.mode === 'blurt' && payload.blurtText && payload.blurtText.trim().length > 0) {
        entry.blurtText = payload.blurtText.trim().slice(0, SMLE_CONSTRAINTS.blurtMaxLength);
      }

      if (
        payload.mode === 'qbank' &&
        typeof payload.qbankTotal === 'number' &&
        payload.qbankTotal > 0
      ) {
        const total = Math.max(1, Math.min(500, Math.round(payload.qbankTotal)));
        const correct = Math.max(0, Math.min(total, Math.round(payload.qbankCorrect ?? 0)));
        entry.qbankCorrect = correct;
        entry.qbankTotal = total;
        entry.qbankScore = Math.round((correct / total) * 100);
      }

      const nextHistory = [...target.reviewHistory, entry].slice(
        -SMLE_CONSTRAINTS.maxReviewHistory
      );
      const updatedLecture: LectureTopic = {
        ...target,
        fsrs: outcome.nextState,
        reviewHistory: nextHistory,
      };

      const nextList = lectures.map((l) => (l.id === target.id ? updatedLecture : l));
      const retrievedTodayAfter = countRetrievedToday(nextList, todayKey);
      const reachedGoal = retrievedTodayAfter >= settings.dailyLectureGoal;

      if (user) {
        await recordCloudSmleReview(user.uid, target.id, outcome.nextState, nextHistory, todayKey);
      } else {
        changeLocalState((prev) => ({
          ...prev,
          lectures: prev.lectures.map((l) => l.id === target.id
            ? { ...l, fsrs: outcome.nextState, reviewHistory: nextHistory } : l),
        }));
      }

      return {
        updatedLecture,
        retrievedTodayAfter,
        reachedGoal,
      };
    },
    [changeLocalState, lectures, settings.desiredRetention, settings.maxInterval, settings.dailyLectureGoal, todayKey, user]
  );

  const updateSettings = useCallback(
    async (partial: Partial<SmleSettings>): Promise<SmleSettings> => {
      const merged = sanitizeSmleSettings({ ...settings, ...partial }, todayKey);
      if (user) {
        const saved = await saveCloudSmleSettings(
          user.uid,
          merged,
          todayKey,
          settingsExistsRef.current
        );
        if (saved) settingsExistsRef.current = true;
        setCloudConfig({ uid: user.uid, settings: merged });
      } else {
        changeLocalState((prev) => ({
          ...prev,
          settings: merged,
        }));
      }
      return merged;
    },
    [changeLocalState, settings, todayKey, user]
  );

  const exportSmleBackupJson = useCallback((): string => {
    return JSON.stringify(
      {
        app: 'iqa-smle-spaced-retrieval',
        version: 1,
        exportedAt: new Date().toISOString(),
        settings,
        lectures,
      },
      null,
      2
    );
  }, [settings, lectures]);

  const importSmleBackupJson = useCallback(
    async (rawJson: string): Promise<string> => {
      const parsed = JSON.parse(rawJson) as {
        lectures?: Partial<LectureTopic>[];
        settings?: Partial<SmleSettings>;
      };
      if (!parsed || !Array.isArray(parsed.lectures)) {
        throw new Error('ملف النسخة الاحتياطية غير صالح أو لا يحتوي على قائمة محاضرات SMLE.');
      }

      const cleanedLectures: LectureTopic[] = parsed.lectures
        .slice(0, 200)
        .map((item) => {
          const clean = sanitizeLectureFormInput({
            title: String(item.title ?? ''),
            specialty: String(item.specialty ?? 'Other'),
            highYieldNotes: String(item.highYieldNotes ?? ''),
            resourceLink: String(item.resourceLink ?? ''),
            resourceUrl: typeof item.resourceUrl === 'string' ? item.resourceUrl : undefined,
            resourceUrls: Array.isArray(item.resourceUrls) ? item.resourceUrls : undefined,
          });
          const id =
            typeof item.id === 'string' && /^[a-zA-Z0-9_\-]{1,128}$/.test(item.id)
              ? item.id
              : generateLectureId();
          const createdAtKey =
            typeof item.createdAtKey === 'string' &&
            SMLE_CONSTRAINTS.datePattern.test(item.createdAtKey)
              ? item.createdAtKey
              : todayKey;
          return {
            id,
            ...clean,
            fsrs: sanitizeFsrsState(item.fsrs, todayKey),
            reviewHistory: sanitizeReviewHistory(item.reviewHistory, todayKey),
            createdAtKey,
          };
        })
        .filter((l) => l.title.length > 0);

      const cleanedSettings = parsed.settings
        ? sanitizeSmleSettings(parsed.settings, todayKey)
        : settings;

      if (user) {
        const existingIds = new Set(currentSnapshot?.lectures.map((l) => l.id));
        const added = await mergeLocalSmleToCloud(
          user.uid,
          user.displayName || 'مستخدم إيقاع',
          cleanedLectures,
          cleanedSettings,
          todayKey,
          existingIds
        );
        return `تم استيراد ${added} محاضرة جديدة وتحديث الإعدادات في حسابك السحابي.`;
      } else {
        changeLocalState(() => ({
          lectures: cleanedLectures,
          settings: cleanedSettings,
        }));
        return `تم استيراد ${cleanedLectures.length} محاضرة وإعدادات SMLE بنجاح.`;
      }
    },
    [changeLocalState, currentSnapshot, settings, todayKey, user]
  );

  return {
    lectures,
    settings,
    retrievedToday,
    demoLectureCount,
    smleError,
    clearSmleError,
    addLecture,
    bulkAddLectures,
    updateLecture,
    updateLectureNotes,
    cloudNotesReady,
    deleteLecture,
    removeDemoLectures,
    resetLectureSchedule,
    submitReview,
    updateSettings,
    exportSmleBackupJson,
    importSmleBackupJson,
  };
}
