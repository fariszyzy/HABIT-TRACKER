import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EqaaAccountUser } from '../lib/googleDriveAuth';
import {
  recordEqaaDeletes,
  recordEqaaSmleSettingsChange,
  recordEqaaUpserts,
  scheduleEqaaDriveSync,
  subscribeEqaaStateChanged,
} from '../lib/eqaaDriveSync';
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
  sanitizeFsrsState,
  sanitizeLectureFormInput,
  sanitizeReviewHistory,
  sanitizeSmleNotes,
  sanitizeSmleSettings,
  type SmleNotesSaveOutcome,
} from '../lib/smleFirestoreStore';
import { createDeterministicSmleSeed, isSeedLectureId } from '../utils/smleSeedData';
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
  crossedGoal: boolean;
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

function persistLocalSmleState(next: LocalSmleState): void {
  try {
    localStorage.setItem(LOCAL_SMLE_LECTURES_KEY, JSON.stringify(next.lectures));
    localStorage.setItem(LOCAL_SMLE_SETTINGS_KEY, JSON.stringify(next.settings));
  } catch {
    // ignore quota errors
  }
}

export function useSmleStore(_user: EqaaAccountUser | null, _authReady: boolean, todayKey: string) {
  const [localState, setLocalState] = useState<LocalSmleState>(() => loadLocalSmleState(todayKey));
  const [smleError, setSmleError] = useState<string | null>(null);
  const localStateRef = useRef(localState);
  localStateRef.current = localState;

  const changeLocalState = useCallback((change: (previous: LocalSmleState) => LocalSmleState) => {
    const next = change(localStateRef.current);
    localStateRef.current = next;
    persistLocalSmleState(next);
    setLocalState(next);
  }, []);

  // Refresh SMLE state whenever unified Google Drive sync merges newer remote changes
  useEffect(() => {
    return subscribeEqaaStateChanged((snapshot) => {
      const normalizedLectures: LectureTopic[] = snapshot.smleLectures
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
            typeof item.createdAtKey === 'string' && SMLE_CONSTRAINTS.datePattern.test(item.createdAtKey)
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
      const nextSettings = snapshot.smleSettings
        ? sanitizeSmleSettings(snapshot.smleSettings, todayKey)
        : localStateRef.current.settings;
      const next: LocalSmleState = { lectures: normalizedLectures, settings: nextSettings };
      localStateRef.current = next;
      setLocalState(next);
    });
  }, [todayKey]);

  const lectures = localState.lectures;
  const settings = localState.settings;
  const cloudNotesReady = true;

  const updateLectureNotes = useCallback(async (
    _draftUid: string | null, lectureId: string, notes: string,
  ): Promise<SmleNotesSaveOutcome> => {
    const current = localStateRef.current.lectures;
    if (!current.some(lecture => lecture.id === lectureId)) {
      return { ok: false, error: 'هذه المحاضرة غير موجودة.' };
    }
    const highYieldNotes = sanitizeSmleNotes(notes);
    const nextLectures = current.map(lecture =>
      lecture.id === lectureId ? { ...lecture, highYieldNotes } : lecture
    );
    try {
      localStorage.setItem(LOCAL_SMLE_LECTURES_KEY, JSON.stringify(nextLectures));
      const next = { ...localStateRef.current, lectures: nextLectures };
      localStateRef.current = next;
      setLocalState(next);
      recordEqaaUpserts('smleLectures', [lectureId]);
      scheduleEqaaDriveSync();
      return { ok: true };
    } catch {
      return { ok: false, error: 'تعذّر حفظ ملاحظات المحاضرة على هذا الجهاز.' };
    }
  }, []);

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
      changeLocalState((prev) => ({
        ...prev,
        lectures: [...prev.lectures, newLecture],
      }));
      recordEqaaUpserts('smleLectures', [newLecture.id]);
      scheduleEqaaDriveSync();
      return newLecture;
    },
    [changeLocalState, todayKey]
  );

  const bulkAddLectures = useCallback(
    async (rawLines: string, specialty: string): Promise<number> => {
      const cleanSpecialty =
        specialty.trim().slice(0, SMLE_CONSTRAINTS.specialtyMaxLength) || 'Other';
      const existingTitles = localStateRef.current.lectures.map((l) => l.title);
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

      changeLocalState((prev) => ({
        ...prev,
        lectures: [...prev.lectures, ...created],
      }));
      recordEqaaUpserts('smleLectures', created.map((l) => l.id));
      scheduleEqaaDriveSync();
      return created.length;
    },
    [changeLocalState, todayKey]
  );

  const updateLecture = useCallback(
    async (lectureId: string, rawInput: LectureFormInput): Promise<void> => {
      const clean = sanitizeLectureFormInput(rawInput);
      if (!clean.title) {
        throw new Error('عنوان المحاضرة مطلوب.');
      }
      changeLocalState((prev) => ({
        ...prev,
        lectures: prev.lectures.map((l) => (l.id === lectureId ? applyLectureUpdate(l, clean) : l)),
      }));
      recordEqaaUpserts('smleLectures', [lectureId]);
      scheduleEqaaDriveSync();
    },
    [changeLocalState]
  );

  const deleteLecture = useCallback(
    async (lectureId: string): Promise<void> => {
      changeLocalState((prev) => ({
        ...prev,
        lectures: prev.lectures.filter((l) => l.id !== lectureId),
      }));
      recordEqaaDeletes('smleLectures', [lectureId]);
      scheduleEqaaDriveSync();
    },
    [changeLocalState]
  );

  const removeDemoLectures = useCallback(async (): Promise<number> => {
    const matchedIds = localStateRef.current.lectures
      .filter((l) => isSeedLectureId(l.id))
      .map((l) => l.id);

    try {
      localStorage.setItem(DEMO_LECTURES_CLEARED_KEY, '1');
    } catch {
      // ignore storage quota errors
    }

    if (matchedIds.length > 0) {
      changeLocalState((prev) => ({
        ...prev,
        lectures: prev.lectures.filter((l) => !isSeedLectureId(l.id)),
      }));
      recordEqaaDeletes('smleLectures', matchedIds);
      scheduleEqaaDriveSync();
    }

    return matchedIds.length;
  }, [changeLocalState]);

  const resetLectureSchedule = useCallback(
    async (lectureId: string): Promise<void> => {
      const freshFsrs = createNewFsrsState(todayKey);
      changeLocalState((prev) => ({
        ...prev,
        lectures: prev.lectures.map((l) =>
          l.id === lectureId ? { ...l, fsrs: freshFsrs } : l
        ),
      }));
      recordEqaaUpserts('smleLectures', [lectureId]);
      scheduleEqaaDriveSync();
    },
    [changeLocalState, todayKey]
  );

  const submitReview = useCallback(
    async (payload: SubmitReviewPayload): Promise<SubmitReviewResult | null> => {
      const currentLectures = localStateRef.current.lectures;
      const currentSettings = localStateRef.current.settings;
      const target = currentLectures.find((l) => l.id === payload.lectureId);
      if (!target) return null;

      const rBefore = getLectureRetrievabilityPct(target, todayKey);
      const outcome = scheduleFsrsReview(target.fsrs, payload.rating, todayKey, {
        request_retention: currentSettings.desiredRetention,
        maximum_interval: currentSettings.maxInterval,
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

      const nextList = currentLectures.map((l) => (l.id === target.id ? updatedLecture : l));
      const retrievedTodayAfter = countRetrievedToday(nextList, todayKey);
      const reachedGoal = retrievedTodayAfter >= currentSettings.dailyLectureGoal;
      const crossedGoal = reachedGoal && countRetrievedToday(currentLectures, todayKey) < currentSettings.dailyLectureGoal;

      changeLocalState((prev) => ({
        ...prev,
        lectures: prev.lectures.map((l) =>
          l.id === target.id
            ? { ...l, fsrs: outcome.nextState, reviewHistory: nextHistory }
            : l
        ),
      }));
      recordEqaaUpserts('smleLectures', [target.id]);
      scheduleEqaaDriveSync();

      return {
        updatedLecture,
        retrievedTodayAfter,
        reachedGoal,
        crossedGoal,
      };
    },
    [changeLocalState, todayKey]
  );

  const updateSettings = useCallback(
    async (partial: Partial<SmleSettings>): Promise<SmleSettings> => {
      const merged = sanitizeSmleSettings(
        { ...localStateRef.current.settings, ...partial },
        todayKey
      );
      changeLocalState((prev) => ({
        ...prev,
        settings: merged,
      }));
      recordEqaaSmleSettingsChange();
      scheduleEqaaDriveSync();
      return merged;
    },
    [changeLocalState, todayKey]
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
        : localStateRef.current.settings;

      changeLocalState(() => ({
        lectures: cleanedLectures,
        settings: cleanedSettings,
      }));
      recordEqaaUpserts('smleLectures', cleanedLectures.map((l) => l.id));
      recordEqaaSmleSettingsChange();
      scheduleEqaaDriveSync();

      return `تم استيراد ${cleanedLectures.length} محاضرة وإعدادات SMLE بنجاح.`;
    },
    [changeLocalState, todayKey]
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
