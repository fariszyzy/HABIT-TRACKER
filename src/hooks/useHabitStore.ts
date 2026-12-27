import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  connectGoogleDriveInteractive,
  disconnectGoogleDrive,
  hydrateGoogleDriveAuth,
  refreshDriveAccessTokenSilently,
  setGoogleDriveAuthError,
  useGoogleDriveAuth,
} from '../lib/googleDriveAuth';
import {
  initEqaaSyncMeta,
  recordEqaaDeletes,
  recordEqaaUpserts,
  scheduleEqaaDriveSync,
  subscribeEqaaStateChanged,
  syncEqaaStateWithDrive,
  useEqaaSyncStatus,
} from '../lib/eqaaDriveSync';
import {
  DayNotesMap,
  Habit,
  HabitExcusesMap,
  HabitFormInput,
  HabitLogNotesMap,
  HabitLogsMap,
  HABIT_CONSTRAINTS,
} from '../types/habit';
import { formatHabitsCount } from '../utils/arabicGrammar';
import {
  makeLogKey,
  sanitizeHabitInput,
  toLocalDateKey,
} from '../utils/habitEngine';
import {
  createDeterministicSeedData,
  extractHabitIdFromLogKey,
  isSeedHabitId,
  SEED_DAY_NOTE,
  removeSeedHabitsFromLocalData,
  type LocalHabitBundle,
} from '../utils/seedData';

export const LOCAL_HABITS_KEY = 'iqa_habits_v1';
const LOCAL_LOGS_KEY = 'iqa_logs_v1';
const LOCAL_EXCUSES_KEY = 'iqa_excuses_v1';
const LOCAL_LOG_NOTES_KEY = 'iqa_log_notes_v1';
const LOCAL_DAY_NOTES_KEY = 'iqa_day_notes_v1';
export const DEMO_HABITS_CLEARED_KEY = 'iqa_demo_habits_cleared_v1';

type LocalState = LocalHabitBundle;

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

function normalizeHabit(raw: Partial<Habit>, index: number): Habit {
  const habitType = raw.habitType === 'quit' ? 'quit' : 'build';
  return {
    id: String(raw.id || `hab_${index}`),
    title: String(raw.title || ''),
    note: String(raw.note || ''),
    habitType,
    icon:
      typeof raw.icon === 'string' && HABIT_CONSTRAINTS.iconPattern.test(raw.icon)
        ? raw.icon
        : habitType === 'quit'
          ? 'shield-check'
          : 'target',
    color: String(raw.color || '#2557D6'),
    cadenceType: raw.cadenceType || 'daily',
    everyOtherOffset: raw.everyOtherOffset === 1 ? 1 : 0,
    weekdays: Array.isArray(raw.weekdays) ? raw.weekdays : [0, 2, 4, 6],
    intervalDays: Number(raw.intervalDays || 2),
    durationType: raw.durationType || 'infinite',
    startDate: String(raw.startDate || toLocalDateKey(new Date())),
    endDate: String(raw.endDate || ''),
    reminderTime:
      typeof raw.reminderTime === 'string' &&
      HABIT_CONSTRAINTS.reminderTimePattern.test(raw.reminderTime)
        ? raw.reminderTime
        : '',
    archived: Boolean(raw.archived),
    order: typeof raw.order === 'number' ? raw.order : index,
  };
}

export function loadLocalHabitsState(
  todayKey: string,
  storage: StorageLike | null = typeof localStorage !== 'undefined' ? localStorage : null
): LocalState {
  let demoCleared = false;
  let preservedDayNotes: DayNotesMap = {};
  try {
    demoCleared = storage?.getItem(DEMO_HABITS_CLEARED_KEY) === '1';
    const rawHabits = storage?.getItem(LOCAL_HABITS_KEY) ?? null;
    const rawLogs = storage?.getItem(LOCAL_LOGS_KEY) ?? null;
    const rawExcuses = storage?.getItem(LOCAL_EXCUSES_KEY) ?? null;
    const rawLogNotes = storage?.getItem(LOCAL_LOG_NOTES_KEY) ?? null;
    const rawDayNotes = storage?.getItem(LOCAL_DAY_NOTES_KEY) ?? null;
    if (rawDayNotes) {
      const parsedDayNotes = JSON.parse(rawDayNotes) as DayNotesMap;
      if (parsedDayNotes && typeof parsedDayNotes === 'object') {
        preservedDayNotes = parsedDayNotes;
      }
    }
    if (rawHabits !== null) {
      const parsedHabits = JSON.parse(rawHabits) as Partial<Habit>[];
      if (Array.isArray(parsedHabits)) {
        return {
          habits: parsedHabits.map((h, i) => normalizeHabit(h, i)),
          logs: rawLogs ? (JSON.parse(rawLogs) as HabitLogsMap) : {},
          excuses: rawExcuses ? (JSON.parse(rawExcuses) as HabitExcusesMap) : {},
          logNotes: rawLogNotes ? (JSON.parse(rawLogNotes) as HabitLogNotesMap) : {},
          dayNotes: preservedDayNotes,
        };
      }
    }
  } catch {
    // fallback below
  }

  if (demoCleared) {
    return {
      habits: [],
      logs: {},
      excuses: {},
      logNotes: {},
      dayNotes: preservedDayNotes,
    };
  }

  const seeded = createDeterministicSeedData(todayKey);
  try {
    storage?.setItem(LOCAL_HABITS_KEY, JSON.stringify(seeded.habits));
    storage?.setItem(LOCAL_LOGS_KEY, JSON.stringify(seeded.logs));
    storage?.setItem(LOCAL_EXCUSES_KEY, JSON.stringify(seeded.excuses));
    storage?.setItem(LOCAL_LOG_NOTES_KEY, JSON.stringify(seeded.logNotes));
    storage?.setItem(LOCAL_DAY_NOTES_KEY, JSON.stringify(seeded.dayNotes));
  } catch {
    // ignore storage quota errors
  }
  return seeded;
}

export function getAutomaticHabitMigration(data: LocalState): LocalState | null {
  const { next } = removeSeedHabitsFromLocalData(data);
  const dayNotes = Object.fromEntries(Object.entries(next.dayNotes).filter(([, note]) => note !== SEED_DAY_NOTE));
  return next.habits.length || Object.keys(dayNotes).length ? { ...next, dayNotes } : null;
}

function generateHabitId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `hab_${Date.now().toString(36)}_${rand}`;
}

function persistLocalBundle(next: LocalState): void {
  try {
    localStorage.setItem(LOCAL_HABITS_KEY, JSON.stringify(next.habits));
    localStorage.setItem(LOCAL_LOGS_KEY, JSON.stringify(next.logs));
    localStorage.setItem(LOCAL_EXCUSES_KEY, JSON.stringify(next.excuses));
    localStorage.setItem(LOCAL_LOG_NOTES_KEY, JSON.stringify(next.logNotes));
    localStorage.setItem(LOCAL_DAY_NOTES_KEY, JSON.stringify(next.dayNotes));
  } catch {
    // ignore storage errors
  }
}

export function useHabitStore() {
  const [todayKey] = useState<string>(() => toLocalDateKey(new Date()));
  const [localData, setLocalData] = useState<LocalState>(() =>
    loadLocalHabitsState(toLocalDateKey(new Date()))
  );

  const driveAuth = useGoogleDriveAuth();
  const syncStatus = useEqaaSyncStatus();
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [localSyncError, setLocalSyncError] = useState<string | null>(null);

  const localDataRef = useRef(localData);
  localDataRef.current = localData;
  const initialPullDoneRef = useRef(false);

  const changeLocalData = useCallback((updater: (prev: LocalState) => LocalState): LocalState => {
    const next = updater(localDataRef.current);
    localDataRef.current = next;
    persistLocalBundle(next);
    setLocalData(next);
    return next;
  }, []);

  // Hydrate unified Google Drive auth & sync metadata once on mount
  useEffect(() => {
    void hydrateGoogleDriveAuth();
    void initEqaaSyncMeta();
  }, []);

  // Listen for merged remote updates written by eqaaDriveSync
  useEffect(() => {
    return subscribeEqaaStateChanged((snapshot) => {
      const next: LocalState = {
        habits: snapshot.habits.map((h, i) => normalizeHabit(h, i)),
        logs: snapshot.logs,
        excuses: snapshot.excuses,
        logNotes: snapshot.logNotes,
        dayNotes: snapshot.dayNotes,
      };
      localDataRef.current = next;
      setLocalData(next);
    });
  }, []);

  // Pull & merge on Drive connect, startup, visibility return, and coming back online
  useEffect(() => {
    if (!driveAuth.hydrated) return;

    const triggerPull = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (driveAuth.status === 'connected') {
        void syncEqaaStateWithDrive();
      } else if (driveAuth.status === 'needs_reconnect') {
        void refreshDriveAccessTokenSilently().then((token) => {
          if (token) void syncEqaaStateWithDrive({ token });
        });
      }
    };

    if (driveAuth.status === 'connected' && !initialPullDoneRef.current) {
      initialPullDoneRef.current = true;
      triggerPull();
    } else if (driveAuth.status !== 'connected') {
      initialPullDoneRef.current = false;
    }

    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        triggerPull();
      }
    };
    const onOnline = () => triggerPull();

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [driveAuth.hydrated, driveAuth.status]);

  const user = driveAuth.user;
  const authReady = driveAuth.hydrated;
  const isConnected = driveAuth.status === 'connected';
  const habits = localData.habits;
  const logs = localData.logs;
  const excuses = localData.excuses;
  const logNotes = localData.logNotes;
  const dayNotes = localData.dayNotes;
  const dayNotesReady = true;

  const syncError = localSyncError ?? syncStatus.lastError ?? driveAuth.error;
  const clearSyncError = useCallback(() => {
    setLocalSyncError(null);
    setGoogleDriveAuthError(null);
  }, []);

  const isDemoSeedOnly = useMemo(
    () => !user && habits.length > 0 && habits.every((h) => isSeedHabitId(h.id)),
    [user, habits]
  );

  const demoHabitCount = useMemo(
    () => habits.filter((h) => isSeedHabitId(h.id)).length,
    [habits]
  );

  const addHabit = useCallback(
    async (rawInput: HabitFormInput): Promise<Habit> => {
      const clean = sanitizeHabitInput(rawInput);
      const id = generateHabitId();
      const currentHabits = localDataRef.current.habits;
      const nextOrder = currentHabits.length > 0 ? Math.max(...currentHabits.map((h) => h.order)) + 1 : 0;
      const newHabit: Habit = {
        id,
        ...clean,
        archived: false,
        order: nextOrder,
      };
      changeLocalData((prev) => ({
        ...prev,
        habits: [...prev.habits, newHabit],
      }));
      recordEqaaUpserts('habits', [id]);
      scheduleEqaaDriveSync();
      return newHabit;
    },
    [changeLocalData]
  );

  const ensureLinkedHabit = useCallback(
    async (habitId: string, rawInput: HabitFormInput): Promise<Habit> => {
      const currentHabits = localDataRef.current.habits;
      const existing = currentHabits.find((h) => h.id === habitId);
      if (existing) {
        if (existing.archived) {
          changeLocalData((prev) => ({
            ...prev,
            habits: prev.habits.map((h) => (h.id === habitId ? { ...h, archived: false } : h)),
          }));
          recordEqaaUpserts('habits', [habitId]);
          scheduleEqaaDriveSync();
          return { ...existing, archived: false };
        }
        return existing;
      }

      const clean = sanitizeHabitInput(rawInput);
      const nextOrder = currentHabits.length > 0 ? Math.max(...currentHabits.map((h) => h.order)) + 1 : 0;
      const created: Habit = {
        id: habitId,
        ...clean,
        archived: false,
        order: nextOrder,
      };
      changeLocalData((prev) => {
        if (prev.habits.some((h) => h.id === habitId)) return prev;
        return {
          ...prev,
          habits: [...prev.habits, created],
        };
      });
      recordEqaaUpserts('habits', [habitId]);
      scheduleEqaaDriveSync();
      return created;
    },
    [changeLocalData]
  );

  const updateHabit = useCallback(
    async (habitId: string, rawInput: HabitFormInput): Promise<void> => {
      const clean = sanitizeHabitInput(rawInput);
      changeLocalData((prev) => ({
        ...prev,
        habits: prev.habits.map((h) => (h.id === habitId ? { ...h, ...clean } : h)),
      }));
      recordEqaaUpserts('habits', [habitId]);
      scheduleEqaaDriveSync();
    },
    [changeLocalData]
  );

  const setHabitArchived = useCallback(
    async (habitId: string, archived: boolean): Promise<void> => {
      changeLocalData((prev) => ({
        ...prev,
        habits: prev.habits.map((h) => (h.id === habitId ? { ...h, archived } : h)),
      }));
      recordEqaaUpserts('habits', [habitId]);
      scheduleEqaaDriveSync();
    },
    [changeLocalData]
  );

  const moveHabitOrder = useCallback(
    async (habitId: string, direction: 'up' | 'down'): Promise<void> => {
      const activeList = [...localDataRef.current.habits]
        .filter((h) => !h.archived)
        .sort((a, b) => a.order - b.order);
      const idx = activeList.findIndex((h) => h.id === habitId);
      if (idx === -1) return;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= activeList.length) return;

      const reordered = [...activeList];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(targetIdx, 0, moved);

      const updates = reordered.map((h, i) => ({ id: h.id, order: i }));
      const orderMap = new Map(updates.map((u) => [u.id, u.order]));

      changeLocalData((prev) => ({
        ...prev,
        habits: prev.habits
          .map((h) => (orderMap.has(h.id) ? { ...h, order: orderMap.get(h.id)! } : h))
          .sort((a, b) => a.order - b.order),
      }));
      recordEqaaUpserts('habits', updates.map((u) => u.id));
      scheduleEqaaDriveSync();
    },
    [changeLocalData]
  );

  const removeHabit = useCallback(
    async (habitId: string): Promise<void> => {
      const removedLogs: string[] = [];
      const removedExcuses: string[] = [];
      const removedLogNotes: string[] = [];
      const prefix = `${habitId}_`;
      const prev = localDataRef.current;
      for (const k of Object.keys(prev.logs)) {
        if (k.startsWith(prefix)) removedLogs.push(k);
      }
      for (const k of Object.keys(prev.excuses)) {
        if (k.startsWith(prefix)) removedExcuses.push(k);
      }
      for (const k of Object.keys(prev.logNotes)) {
        if (k.startsWith(prefix)) removedLogNotes.push(k);
      }

      changeLocalData((curr) => {
        const nextLogs: HabitLogsMap = {};
        const nextExcuses: HabitExcusesMap = {};
        const nextLogNotes: HabitLogNotesMap = {};
        for (const [k, v] of Object.entries(curr.logs)) {
          if (!k.startsWith(prefix)) nextLogs[k] = v;
        }
        for (const [k, v] of Object.entries(curr.excuses)) {
          if (!k.startsWith(prefix)) nextExcuses[k] = v;
        }
        for (const [k, v] of Object.entries(curr.logNotes)) {
          if (!k.startsWith(prefix)) nextLogNotes[k] = v;
        }
        return {
          ...curr,
          habits: curr.habits.filter((h) => h.id !== habitId),
          logs: nextLogs,
          excuses: nextExcuses,
          logNotes: nextLogNotes,
        };
      });

      const at = new Date().toISOString();
      recordEqaaDeletes('habits', [habitId], at);
      if (removedLogs.length) recordEqaaDeletes('logs', removedLogs, at);
      if (removedExcuses.length) recordEqaaDeletes('excuses', removedExcuses, at);
      if (removedLogNotes.length) recordEqaaDeletes('logNotes', removedLogNotes, at);
      scheduleEqaaDriveSync();
    },
    [changeLocalData]
  );

  const toggleCompletion = useCallback(
    async (habitId: string, dateKey: string): Promise<boolean> => {
      const key = makeLogKey(habitId, dateKey);
      const nextCompleted = !localDataRef.current.logs[key];
      const hadExcuse = Boolean(localDataRef.current.excuses[key]);
      changeLocalData((prev) => {
        const nextLogs = { ...prev.logs };
        const nextExcuses = { ...prev.excuses };
        if (nextCompleted) {
          nextLogs[key] = true;
          delete nextExcuses[key];
        } else {
          delete nextLogs[key];
        }
        return { ...prev, logs: nextLogs, excuses: nextExcuses };
      });
      const at = new Date().toISOString();
      if (nextCompleted) {
        recordEqaaUpserts('logs', [key], at);
        if (hadExcuse) recordEqaaDeletes('excuses', [key], at);
      } else {
        recordEqaaDeletes('logs', [key], at);
      }
      scheduleEqaaDriveSync();
      return nextCompleted;
    },
    [changeLocalData]
  );

  const setCompletionForDate = useCallback(
    async (habitId: string, dateKey: string, completed: boolean): Promise<void> => {
      const key = makeLogKey(habitId, dateKey);
      if (Boolean(localDataRef.current.logs[key]) === completed) {
        return;
      }
      const hadExcuse = Boolean(localDataRef.current.excuses[key]);
      changeLocalData((prev) => {
        const nextLogs = { ...prev.logs };
        const nextExcuses = { ...prev.excuses };
        if (completed) {
          nextLogs[key] = true;
          delete nextExcuses[key];
        } else {
          delete nextLogs[key];
        }
        return { ...prev, logs: nextLogs, excuses: nextExcuses };
      });
      const at = new Date().toISOString();
      if (completed) {
        recordEqaaUpserts('logs', [key], at);
        if (hadExcuse) recordEqaaDeletes('excuses', [key], at);
      } else {
        recordEqaaDeletes('logs', [key], at);
      }
      scheduleEqaaDriveSync();
    },
    [changeLocalData]
  );

  const toggleExcused = useCallback(
    async (habitId: string, dateKey: string): Promise<boolean> => {
      const key = makeLogKey(habitId, dateKey);
      const nextExcused = !localDataRef.current.excuses[key];
      const hadLog = Boolean(localDataRef.current.logs[key]);
      changeLocalData((prev) => {
        const nextLogs = { ...prev.logs };
        const nextExcuses = { ...prev.excuses };
        if (nextExcused) {
          nextExcuses[key] = true;
          delete nextLogs[key];
        } else {
          delete nextExcuses[key];
        }
        return { ...prev, logs: nextLogs, excuses: nextExcuses };
      });
      const at = new Date().toISOString();
      if (nextExcused) {
        recordEqaaUpserts('excuses', [key], at);
        if (hadLog) recordEqaaDeletes('logs', [key], at);
      } else {
        recordEqaaDeletes('excuses', [key], at);
      }
      scheduleEqaaDriveSync();
      return nextExcused;
    },
    [changeLocalData]
  );

  const saveHabitLogNote = useCallback(
    async (habitId: string, dateKey: string, rawNote: string): Promise<void> => {
      const key = makeLogKey(habitId, dateKey);
      const clean = rawNote.trim().slice(0, HABIT_CONSTRAINTS.logNoteMaxLength);
      changeLocalData((prev) => {
        const nextLogNotes = { ...prev.logNotes };
        if (clean) nextLogNotes[key] = clean;
        else delete nextLogNotes[key];
        return { ...prev, logNotes: nextLogNotes };
      });
      if (clean) recordEqaaUpserts('logNotes', [key]);
      else recordEqaaDeletes('logNotes', [key]);
      scheduleEqaaDriveSync();
    },
    [changeLocalData]
  );

  const saveDayNote = useCallback(
    async (dateKey: string, rawContent: string): Promise<{ ok: boolean; error?: string }> => {
      const clean = rawContent.trim().slice(0, HABIT_CONSTRAINTS.dayNoteMaxLength);
      const nextDayNotes = { ...localDataRef.current.dayNotes };
      if (clean) nextDayNotes[dateKey] = clean;
      else delete nextDayNotes[dateKey];
      try {
        localStorage.setItem(LOCAL_DAY_NOTES_KEY, JSON.stringify(nextDayNotes));
      } catch {
        return { ok: false, error: 'تعذّر حفظ ملاحظة اليوم على هذا الجهاز.' };
      }
      const next = { ...localDataRef.current, dayNotes: nextDayNotes };
      localDataRef.current = next;
      setLocalData(next);
      if (clean) recordEqaaUpserts('dayNotes', [dateKey]);
      else recordEqaaDeletes('dayNotes', [dateKey]);
      scheduleEqaaDriveSync();
      return { ok: true };
    },
    []
  );

  const handleGoogleSignIn = useCallback(async () => {
    setLocalSyncError(null);
    setSyncNotice(null);
    const token = await connectGoogleDriveInteractive();
    if (!token) return;
    const result = await syncEqaaStateWithDrive({ token, forceUpload: true });
    if (result.ok) {
      setSyncNotice('تم ربط Google Drive ومزامنة بياناتك بنجاح.');
    } else if (result.error) {
      setLocalSyncError(result.error);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setLocalSyncError(null);
    setSyncNotice(null);
    await disconnectGoogleDrive();
  }, []);

  const mergeLocalIntoCloud = useCallback(async () => {
    setLocalSyncError(null);
    setSyncNotice(null);
    const result = await syncEqaaStateWithDrive({ forceUpload: true });
    if (result.ok) {
      setSyncNotice(
        result.mergedFromRemote
          ? 'تم سحب ودمج أحدث التغييرات من Google Drive بنجاح.'
          : 'بياناتك متزامنة بالكامل مع Google Drive.'
      );
    } else if (result.error) {
      setLocalSyncError(result.error);
    }
  }, []);

  const resetDemoData = useCallback(() => {
    try {
      localStorage.removeItem(DEMO_HABITS_CLEARED_KEY);
    } catch {
      // ignore storage errors
    }
    const fresh = createDeterministicSeedData(todayKey);
    changeLocalData(() => fresh);
    const at = new Date().toISOString();
    recordEqaaUpserts('habits', fresh.habits.map((h) => h.id), at);
    recordEqaaUpserts('logs', Object.keys(fresh.logs), at);
    recordEqaaUpserts('excuses', Object.keys(fresh.excuses), at);
    recordEqaaUpserts('logNotes', Object.keys(fresh.logNotes), at);
    recordEqaaUpserts('dayNotes', Object.keys(fresh.dayNotes), at);
    scheduleEqaaDriveSync();
    setSyncNotice('تمت استعادة العادات التجريبية بنجاح.');
  }, [changeLocalData, todayKey]);

  const startFresh = useCallback(() => {
    const prev = localDataRef.current;
    try {
      localStorage.setItem(DEMO_HABITS_CLEARED_KEY, '1');
    } catch {
      // ignore storage errors
    }
    changeLocalData(() => ({
      habits: [],
      logs: {},
      excuses: {},
      logNotes: {},
      dayNotes: {},
    }));
    const at = new Date().toISOString();
    if (prev.habits.length) recordEqaaDeletes('habits', prev.habits.map((h) => h.id), at);
    if (Object.keys(prev.logs).length) recordEqaaDeletes('logs', Object.keys(prev.logs), at);
    if (Object.keys(prev.excuses).length) recordEqaaDeletes('excuses', Object.keys(prev.excuses), at);
    if (Object.keys(prev.logNotes).length) recordEqaaDeletes('logNotes', Object.keys(prev.logNotes), at);
    if (Object.keys(prev.dayNotes).length) recordEqaaDeletes('dayNotes', Object.keys(prev.dayNotes), at);
    scheduleEqaaDriveSync();
    setSyncNotice('تم مسح العادات التجريبية — يمكنك الآن البدء بصفحة بيضاء.');
  }, [changeLocalData]);

  const removeDemoHabits = useCallback(async (): Promise<number> => {
    const prev = localDataRef.current;
    const { next: cleanedLocal, removedHabitIds } = removeSeedHabitsFromLocalData(prev);
    const removedIdSet = new Set(removedHabitIds);
    const removedLogs = Object.keys(prev.logs).filter((k) => removedIdSet.has(extractHabitIdFromLogKey(k)));
    const removedExcuses = Object.keys(prev.excuses).filter((k) => removedIdSet.has(extractHabitIdFromLogKey(k)));
    const removedLogNotes = Object.keys(prev.logNotes).filter((k) => removedIdSet.has(extractHabitIdFromLogKey(k)));

    try {
      localStorage.setItem(DEMO_HABITS_CLEARED_KEY, '1');
    } catch {
      // ignore storage errors
    }

    changeLocalData(() => cleanedLocal);
    const at = new Date().toISOString();
    if (removedHabitIds.length) recordEqaaDeletes('habits', removedHabitIds, at);
    if (removedLogs.length) recordEqaaDeletes('logs', removedLogs, at);
    if (removedExcuses.length) recordEqaaDeletes('excuses', removedExcuses, at);
    if (removedLogNotes.length) recordEqaaDeletes('logNotes', removedLogNotes, at);
    scheduleEqaaDriveSync();

    return removedHabitIds.length;
  }, [changeLocalData]);

  const exportBackupJson = useCallback((): string => {
    return JSON.stringify(
      {
        app: 'iqa-habit-tracker',
        version: 1,
        exportedAt: new Date().toISOString(),
        habits,
        logs,
        excuses,
        logNotes,
        dayNotes,
      },
      null,
      2
    );
  }, [habits, logs, excuses, logNotes, dayNotes]);

  const importBackupJson = useCallback(
    async (rawJson: string): Promise<string> => {
      const parsed = JSON.parse(rawJson) as Partial<LocalState>;
      if (!parsed || !Array.isArray(parsed.habits)) {
        throw new Error('ملف النسخة الاحتياطية غير صالح أو لا يحتوي على قائمة عادات.');
      }

      const sanitizedHabits: Habit[] = parsed.habits
        .slice(0, 60)
        .map((h, i) => {
          const norm = normalizeHabit(h, i);
          const clean = sanitizeHabitInput(norm);
          const safeId =
            typeof norm.id === 'string' && /^[a-zA-Z0-9_\-]{1,64}$/.test(norm.id)
              ? norm.id
              : generateHabitId();
          return {
            id: safeId,
            ...clean,
            archived: Boolean(norm.archived),
            order: i,
          };
        })
        .filter((h) => h.title.length > 0);

      const cleanLogs: HabitLogsMap = {};
      if (parsed.logs && typeof parsed.logs === 'object') {
        for (const [k, v] of Object.entries(parsed.logs)) {
          if (v === true && k.includes('_')) cleanLogs[k] = true;
        }
      }

      const cleanExcuses: HabitExcusesMap = {};
      if (parsed.excuses && typeof parsed.excuses === 'object') {
        for (const [k, v] of Object.entries(parsed.excuses)) {
          if (v === true && !cleanLogs[k] && k.includes('_')) cleanExcuses[k] = true;
        }
      }

      const cleanLogNotes: HabitLogNotesMap = {};
      if (parsed.logNotes && typeof parsed.logNotes === 'object') {
        for (const [k, v] of Object.entries(parsed.logNotes)) {
          if (typeof v === 'string' && v.trim().length > 0 && k.includes('_')) {
            cleanLogNotes[k] = v.trim().slice(0, HABIT_CONSTRAINTS.logNoteMaxLength);
          }
        }
      }

      const cleanDayNotes: DayNotesMap = {};
      if (parsed.dayNotes && typeof parsed.dayNotes === 'object') {
        for (const [dk, v] of Object.entries(parsed.dayNotes)) {
          if (
            HABIT_CONSTRAINTS.datePattern.test(dk) &&
            typeof v === 'string' &&
            v.trim().length > 0
          ) {
            cleanDayNotes[dk] = v.trim().slice(0, HABIT_CONSTRAINTS.dayNoteMaxLength);
          }
        }
      }

      changeLocalData(() => ({
        habits: sanitizedHabits,
        logs: cleanLogs,
        excuses: cleanExcuses,
        logNotes: cleanLogNotes,
        dayNotes: cleanDayNotes,
      }));
      const at = new Date().toISOString();
      recordEqaaUpserts('habits', sanitizedHabits.map((h) => h.id), at);
      recordEqaaUpserts('logs', Object.keys(cleanLogs), at);
      recordEqaaUpserts('excuses', Object.keys(cleanExcuses), at);
      recordEqaaUpserts('logNotes', Object.keys(cleanLogNotes), at);
      recordEqaaUpserts('dayNotes', Object.keys(cleanDayNotes), at);
      scheduleEqaaDriveSync();

      const msg = `تم استيراد ${formatHabitsCount(sanitizedHabits.length)} وسجلاتها بنجاح.`;
      setSyncNotice(msg);
      return msg;
    },
    [changeLocalData]
  );

  return {
    todayKey,
    habits,
    logs,
    excuses,
    logNotes,
    dayNotes,
    dayNotesReady,
    isDemoSeedOnly,
    demoHabitCount,
    localHabitCount: localData.habits.length,
    unsyncedLocalCount: 0,
    authReady,
    user,
    isCloudMode: isConnected,
    cloudLoaded: isConnected,
    syncError,
    syncNotice,
    clearSyncError,
    isAuthBusy: driveAuth.status === 'connecting' || driveAuth.gisLoading,
    isMigrating: syncStatus.syncing,
    addHabit,
    ensureLinkedHabit,
    updateHabit,
    setHabitArchived,
    moveHabitOrder,
    removeHabit,
    toggleCompletion,
    setCompletionForDate,
    toggleExcused,
    saveHabitLogNote,
    saveDayNote,
    handleGoogleSignIn,
    handleSignOut,
    mergeLocalIntoCloud,
    resetDemoData,
    startFresh,
    removeDemoHabits,
    exportBackupJson,
    importBackupJson,
  };
}
