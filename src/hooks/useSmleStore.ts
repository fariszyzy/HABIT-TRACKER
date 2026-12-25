import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  hasAnyCloudSmleLectures,
  mergeLocalSmleToCloud,
  recordCloudSmleReview,
  resetCloudSmleLecture,
  sanitizeFsrsState,
  sanitizeLectureFormInput,
  sanitizeReviewHistory,
  sanitizeSmleSettings,
  saveCloudSmleSettings,
  subscribeSmleLectures,
  subscribeSmleSettings,
  updateCloudSmleLecture,
} from '../lib/smleFirestoreStore';
import { createDeterministicSmleSeed } from '../utils/smleSeedData';
import { ensureUserProfile } from '../lib/firestoreStore';
import {
  analyzeBulkLectureLines,
  SMLE_BULK_CAP,
} from '../components/SmleLectureDrawer';

const LOCAL_SMLE_LECTURES_KEY = 'iqa_smle_lectures_v1';
const LOCAL_SMLE_SETTINGS_KEY = 'iqa_smle_settings_v1';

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

function loadLocalSmle(todayKey: string): LocalSmleState {
  try {
    const rawLectures = localStorage.getItem(LOCAL_SMLE_LECTURES_KEY);
    const rawSettings = localStorage.getItem(LOCAL_SMLE_SETTINGS_KEY);

    const settings = rawSettings
      ? sanitizeSmleSettings(JSON.parse(rawSettings) as Partial<SmleSettings>, todayKey)
      : createDefaultSmleSettings(todayKey);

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
    // Fallback to deterministic seed bundle
  }

  const seeded = createDeterministicSmleSeed(todayKey);
  try {
    localStorage.setItem(LOCAL_SMLE_LECTURES_KEY, JSON.stringify(seeded.lectures));
    localStorage.setItem(LOCAL_SMLE_SETTINGS_KEY, JSON.stringify(seeded.settings));
  } catch {
    // Ignore storage quota errors
  }
  return seeded;
}

export function useSmleStore(user: User | null, authReady: boolean, todayKey: string) {
  const [localState, setLocalState] = useState<LocalSmleState>(() => loadLocalSmle(todayKey));
  const [cloudLectures, setCloudLectures] = useState<LectureTopic[]>([]);
  const [cloudSettings, setCloudSettings] = useState<SmleSettings | null>(null);
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [smleError, setSmleError] = useState<string | null>(null);
  const settingsExistsRef = useRef(false);
  const autoMigratedUidRef = useRef<string | null>(null);
  const localStateRef = useRef(localState);
  localStateRef.current = localState;

  // Persist local SMLE data safely
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_SMLE_LECTURES_KEY, JSON.stringify(localState.lectures));
      localStorage.setItem(LOCAL_SMLE_SETTINGS_KEY, JSON.stringify(localState.settings));
    } catch {
      // ignore quota errors
    }
  }, [localState]);

  // Reset cloud state on sign-out
  const uid = user?.uid;
  useEffect(() => {
    if (!uid) {
      setCloudLoaded(false);
      setCloudLectures([]);
      setCloudSettings(null);
      settingsExistsRef.current = false;
      autoMigratedUidRef.current = null;
    }
  }, [uid]);

  // Subscribe to Firestore SMLE collections when signed in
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
            if (!hasCloud && localStateRef.current.lectures.length > 0 && active) {
              await mergeLocalSmleToCloud(
                uid,
                user?.displayName || 'مستخدم إيقاع',
                localStateRef.current.lectures,
                localStateRef.current.settings,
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
          (items) => {
            setCloudLectures(items);
            setCloudLoaded(true);
          },
          (err) => {
            setSmleError(
              err instanceof Error ? err.message : 'تعذّر تحميل محاضرات SMLE من السحابة.'
            );
          }
        );

        unsubSettings = subscribeSmleSettings(
          uid,
          todayKey,
          (settings, exists) => {
            settingsExistsRef.current = exists;
            if (settings) {
              setCloudSettings(settings);
            }
          },
          (err) => {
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

  const useCloudView = Boolean(user && cloudLoaded);
  const lectures = useCloudView ? cloudLectures : localState.lectures;
  const settings = useMemo<SmleSettings>(
    () => (useCloudView && cloudSettings ? cloudSettings : localState.settings),
    [useCloudView, cloudSettings, localState.settings]
  );

  const retrievedToday = useMemo(
    () => countRetrievedToday(lectures, todayKey),
    [lectures, todayKey]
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
        setLocalState((prev) => ({
          ...prev,
          lectures: [...prev.lectures, newLecture],
        }));
      }
      return newLecture;
    },
    [todayKey, user]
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
        setLocalState((prev) => ({
          ...prev,
          lectures: [...prev.lectures, ...created],
        }));
      }
      return created.length;
    },
    [lectures, todayKey, user]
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
        setLocalState((prev) => ({
          ...prev,
          lectures: prev.lectures.map((l) => (l.id === lectureId ? { ...l, ...clean } : l)),
        }));
      }
    },
    [user]
  );

  const deleteLecture = useCallback(
    async (lectureId: string): Promise<void> => {
      if (user) {
        await deleteCloudSmleLecture(user.uid, lectureId);
      } else {
        setLocalState((prev) => ({
          ...prev,
          lectures: prev.lectures.filter((l) => l.id !== lectureId),
        }));
      }
    },
    [user]
  );

  const resetLectureSchedule = useCallback(
    async (lectureId: string): Promise<void> => {
      const freshFsrs = createNewFsrsState(todayKey);
      if (user) {
        await resetCloudSmleLecture(user.uid, lectureId, freshFsrs, todayKey);
      } else {
        setLocalState((prev) => ({
          ...prev,
          lectures: prev.lectures.map((l) =>
            l.id === lectureId ? { ...l, fsrs: freshFsrs } : l
          ),
        }));
      }
    },
    [todayKey, user]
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
        setLocalState((prev) => ({
          ...prev,
          lectures: prev.lectures.map((l) => (l.id === target.id ? updatedLecture : l)),
        }));
      }

      return {
        updatedLecture,
        retrievedTodayAfter,
        reachedGoal,
      };
    },
    [lectures, settings.desiredRetention, settings.maxInterval, settings.dailyLectureGoal, todayKey, user]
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
        setCloudSettings(merged);
      } else {
        setLocalState((prev) => ({
          ...prev,
          settings: merged,
        }));
      }
      return merged;
    },
    [settings, todayKey, user]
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
        const existingIds = new Set(cloudLectures.map((l) => l.id));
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
        setLocalState({
          lectures: cleanedLectures,
          settings: cleanedSettings,
        });
        return `تم استيراد ${cleanedLectures.length} محاضرة وإعدادات SMLE بنجاح.`;
      }
    },
    [cloudLectures, settings, todayKey, user]
  );

  return {
    lectures,
    settings,
    retrievedToday,
    smleError,
    clearSmleError,
    addLecture,
    bulkAddLectures,
    updateLecture,
    deleteLecture,
    resetLectureSchedule,
    submitReview,
    updateSettings,
    exportSmleBackupJson,
    importSmleBackupJson,
  };
}
