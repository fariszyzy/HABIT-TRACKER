import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth, signInWithGoogle, signOutUser } from '../lib/firebase';
import {
  createCloudHabit,
  deleteCloudHabit,
  deleteCloudHabitsAndLogs,
  ensureUserProfile,
  hasAnyCloudHabits,
  mergeLocalDataToCloud,
  reorderCloudHabits,
  setCloudDayNote,
  setCloudHabitArchived,
  setCloudLogNote,
  setCloudLogStatus,
  subscribeUserDayNotes,
  subscribeUserHabits,
  subscribeUserLogs,
  updateCloudHabit,
} from '../lib/firestoreStore';
import {
  DayNotesMap,
  Habit,
  HabitExcusesMap,
  HabitFormInput,
  HabitLogNotesMap,
  HabitLogsMap,
  HABIT_CONSTRAINTS,
} from '../types/habit';
import { formatHabitsCount, formatLocalHabitsCount } from '../utils/arabicGrammar';
import {
  applyOptimisticLogOverrides,
  makeLogKey,
  OptimisticLogOverride,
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

export function useHabitStore() {
  const [todayKey] = useState<string>(() => toLocalDateKey(new Date()));
  const [localData, setLocalData] = useState<LocalState>(() =>
    loadLocalHabitsState(toLocalDateKey(new Date()))
  );

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [cloudHabits, setCloudHabits] = useState<Habit[]>([]);
  const [cloudLogs, setCloudLogs] = useState<HabitLogsMap>({});
  const [cloudExcuses, setCloudExcuses] = useState<HabitExcusesMap>({});
  const [cloudLogNotes, setCloudLogNotes] = useState<HabitLogNotesMap>({});
  const [cloudDayNotes, setCloudDayNotes] = useState<{ uid: string; notes: DayNotesMap } | null>(null);
  const [dayNotesReadyUid, setDayNotesReadyUid] = useState<string | null>(null);
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [optimisticOverrides, setOptimisticOverrides] = useState<
    Record<string, OptimisticLogOverride>
  >({});

  const existingLogIdsRef = useRef<Set<string>>(new Set());
  const existingDayNoteIdsRef = useRef<Set<string>>(new Set());
  const dayNotesAuthUidRef = useRef<string | null>(null);
  const localDataRef = useRef(localData);
  localDataRef.current = localData;
  const localDayNotesRef = useRef(localData.dayNotes);
  localDayNotesRef.current = localData.dayNotes;
  const logWriteQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const seqRef = useRef(0);
  const optimisticRef = useRef<Record<string, OptimisticLogOverride>>({});

  // Persist local state safely
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_HABITS_KEY, JSON.stringify(localData.habits));
      localStorage.setItem(LOCAL_LOGS_KEY, JSON.stringify(localData.logs));
      localStorage.setItem(LOCAL_EXCUSES_KEY, JSON.stringify(localData.excuses));
      localStorage.setItem(LOCAL_LOG_NOTES_KEY, JSON.stringify(localData.logNotes));
      localStorage.setItem(LOCAL_DAY_NOTES_KEY, JSON.stringify(localData.dayNotes));
    } catch {
      // ignore storage errors
    }
  }, [localData]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      const nextUid = nextUser?.uid ?? null;
      if (dayNotesAuthUidRef.current !== nextUid) {
        dayNotesAuthUidRef.current = nextUid;
        setCloudDayNotes(null);
        setDayNotesReadyUid(null);
        existingDayNoteIdsRef.current = new Set();
      }
      setUser(nextUser);
      setAuthReady(true);
      setSyncError(null);
      if (!nextUser) {
        setCloudLoaded(false);
        setCloudHabits([]);
        setCloudLogs({});
        setCloudExcuses({});
        setCloudLogNotes({});
        setOptimisticOverrides({});
        optimisticRef.current = {};
        existingLogIdsRef.current = new Set();
        logWriteQueuesRef.current.clear();
      }
    });
    return unsub;
  }, []);

  // Subscribe to Firestore when authenticated
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;
    let active = true;
    let unsubHabits: (() => void) | undefined;
    let unsubLogs: (() => void) | undefined;
    let unsubDayNotes: (() => void) | undefined;

    ensureUserProfile(uid, user?.displayName || 'مستخدم إيقاع')
      .then(() => {
        if (!active) return;
        unsubHabits = subscribeUserHabits(
          uid,
          (items) => {
            setCloudHabits(items);
            setCloudLoaded(true);
          },
          (err) => {
            setSyncError(err instanceof Error ? err.message : 'تعذر تحميل العادات من السحابة.');
          }
        );
        unsubLogs = subscribeUserLogs(
          uid,
          (map, excusesMap, notesMap, existingIds) => {
            existingLogIdsRef.current = existingIds;
            setCloudLogs(map);
            setCloudExcuses(excusesMap);
            setCloudLogNotes(notesMap);
          },
          (err) => {
            setSyncError(err instanceof Error ? err.message : 'تعذر تحميل السجلات من السحابة.');
          }
        );
        unsubDayNotes = subscribeUserDayNotes(
          uid,
          (notesMap, existingDates, fromCache) => {
            if (!active || auth.currentUser?.uid !== uid) return;
            existingDayNoteIdsRef.current = existingDates;
            setCloudDayNotes({ uid, notes: notesMap });
            if (!fromCache) setDayNotesReadyUid(uid);
          },
          (err) => {
            if (!active || auth.currentUser?.uid !== uid) return;
            setDayNotesReadyUid(null);
            setSyncError(err instanceof Error ? err.message : 'تعذر تحميل ملاحظات الأيام.');
          }
        );
      })
      .catch((err) => {
        if (active) {
          setSyncError(err instanceof Error ? err.message : 'تعذر تهيئة حساب السحابة.');
        }
      });

    return () => {
      active = false;
      if (unsubHabits) unsubHabits();
      if (unsubLogs) unsubLogs();
      if (unsubDayNotes) unsubDayNotes();
    };
  }, [authReady, uid, user?.displayName]);

  const useCloudView = Boolean(user && cloudLoaded);
  const habits = useCloudView ? cloudHabits : localData.habits;
  const mergedCloud = useMemo(
    () =>
      useCloudView
        ? applyOptimisticLogOverrides(cloudLogs, cloudExcuses, optimisticOverrides)
        : null,
    [useCloudView, cloudLogs, cloudExcuses, optimisticOverrides]
  );
  const logs = mergedCloud ? mergedCloud.logs : localData.logs;
  const excuses = mergedCloud ? mergedCloud.excuses : localData.excuses;
  const logNotes = useCloudView ? cloudLogNotes : localData.logNotes;
  const dayNotesReady = authReady && (!uid || dayNotesReadyUid === uid);
  const dayNotes = uid
    ? (cloudDayNotes?.uid === uid ? cloudDayNotes.notes : {})
    : (authReady ? localData.dayNotes : {});

  const effectiveLogsRef = useRef<HabitLogsMap>(logs);
  const effectiveExcusesRef = useRef<HabitExcusesMap>(excuses);
  const logNotesRef = useRef<HabitLogNotesMap>(logNotes);
  effectiveLogsRef.current = logs;
  effectiveExcusesRef.current = excuses;
  logNotesRef.current = logNotes;

  const clearSyncError = useCallback(() => setSyncError(null), []);

  const isDemoSeedOnly = useMemo(
    () => !user && localData.habits.length > 0 && localData.habits.every((h) => isSeedHabitId(h.id)),
    [user, localData.habits]
  );

  const demoHabitCount = useMemo(
    () => habits.filter((h) => isSeedHabitId(h.id)).length,
    [habits]
  );

  const unsyncedLocalCount = useMemo(() => {
    if (!user || !cloudLoaded) return 0;
    const cloudIds = new Set(cloudHabits.map((h) => h.id));
    return localData.habits.filter((h) => !cloudIds.has(h.id)).length;
  }, [user, cloudLoaded, cloudHabits, localData.habits]);

  const addHabit = useCallback(
    async (rawInput: HabitFormInput): Promise<Habit> => {
      const clean = sanitizeHabitInput(rawInput);
      const id = generateHabitId();
      const nextOrder = habits.length > 0 ? Math.max(...habits.map((h) => h.order)) + 1 : 0;
      const newHabit: Habit = {
        id,
        ...clean,
        archived: false,
        order: nextOrder,
      };

      if (user) {
        await createCloudHabit(user.uid, id, clean, nextOrder);
      } else {
        setLocalData((prev) => ({
          ...prev,
          habits: [...prev.habits, newHabit],
        }));
      }
      return newHabit;
    },
    [habits, user]
  );

  const ensureLinkedHabit = useCallback(
    async (habitId: string, rawInput: HabitFormInput): Promise<Habit> => {
      const existing = habits.find((h) => h.id === habitId);
      if (existing) {
        if (existing.archived) {
          if (user) {
            await setCloudHabitArchived(user.uid, habitId, false);
          } else {
            setLocalData((prev) => ({
              ...prev,
              habits: prev.habits.map((h) => (h.id === habitId ? { ...h, archived: false } : h)),
            }));
          }
          return { ...existing, archived: false };
        }
        return existing;
      }

      const clean = sanitizeHabitInput(rawInput);
      const nextOrder = habits.length > 0 ? Math.max(...habits.map((h) => h.order)) + 1 : 0;
      const created: Habit = {
        id: habitId,
        ...clean,
        archived: false,
        order: nextOrder,
      };

      if (user) {
        await createCloudHabit(user.uid, habitId, clean, nextOrder);
      } else {
        setLocalData((prev) => {
          if (prev.habits.some((h) => h.id === habitId)) return prev;
          return {
            ...prev,
            habits: [...prev.habits, created],
          };
        });
      }
      return created;
    },
    [habits, user]
  );

  const updateHabit = useCallback(
    async (habitId: string, rawInput: HabitFormInput): Promise<void> => {
      const clean = sanitizeHabitInput(rawInput);
      const existing = habits.find((h) => h.id === habitId);
      const order = existing?.order ?? 0;

      if (user) {
        await updateCloudHabit(user.uid, habitId, clean, order);
      } else {
        setLocalData((prev) => ({
          ...prev,
          habits: prev.habits.map((h) => (h.id === habitId ? { ...h, ...clean } : h)),
        }));
      }
    },
    [habits, user]
  );

  const setHabitArchived = useCallback(
    async (habitId: string, archived: boolean): Promise<void> => {
      if (user) {
        await setCloudHabitArchived(user.uid, habitId, archived);
      } else {
        setLocalData((prev) => ({
          ...prev,
          habits: prev.habits.map((h) => (h.id === habitId ? { ...h, archived } : h)),
        }));
      }
    },
    [user]
  );

  const moveHabitOrder = useCallback(
    async (habitId: string, direction: 'up' | 'down'): Promise<void> => {
      const activeList = [...habits]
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

      if (user) {
        await reorderCloudHabits(user.uid, updates);
      } else {
        setLocalData((prev) => ({
          ...prev,
          habits: prev.habits
            .map((h) => (orderMap.has(h.id) ? { ...h, order: orderMap.get(h.id)! } : h))
            .sort((a, b) => a.order - b.order),
        }));
      }
    },
    [habits, user]
  );

  const removeHabit = useCallback(
    async (habitId: string): Promise<void> => {
      if (user) {
        await deleteCloudHabit(user.uid, habitId);
      } else {
        setLocalData((prev) => {
          const nextLogs: HabitLogsMap = {};
          const nextExcuses: HabitExcusesMap = {};
          const nextLogNotes: HabitLogNotesMap = {};
          const prefix = `${habitId}_`;
          for (const [k, v] of Object.entries(prev.logs)) {
            if (!k.startsWith(prefix)) nextLogs[k] = v;
          }
          for (const [k, v] of Object.entries(prev.excuses)) {
            if (!k.startsWith(prefix)) nextExcuses[k] = v;
          }
          for (const [k, v] of Object.entries(prev.logNotes)) {
            if (!k.startsWith(prefix)) nextLogNotes[k] = v;
          }
          return {
            ...prev,
            habits: prev.habits.filter((h) => h.id !== habitId),
            logs: nextLogs,
            excuses: nextExcuses,
            logNotes: nextLogNotes,
          };
        });
      }
    },
    [user]
  );

  const commitCloudLogStatus = useCallback(
    (
      uidToWrite: string,
      habitId: string,
      dateKey: string,
      nextCompleted: boolean,
      nextExcused: boolean
    ): Promise<void> => {
      const key = makeLogKey(habitId, dateKey);
      const mySeq = ++seqRef.current;
      const normalizedExcused = !nextCompleted && nextExcused;

      // Apply optimistic state synchronously for instant 0ms UI feedback
      const nextOverride: OptimisticLogOverride = {
        completed: nextCompleted,
        excused: normalizedExcused,
        seq: mySeq,
      };
      optimisticRef.current = { ...optimisticRef.current, [key]: nextOverride };
      setOptimisticOverrides(optimisticRef.current);
      setSyncError(null);

      // Update local ref immediately so rapid taps on the same habit never read stale state
      if (nextCompleted) {
        effectiveLogsRef.current = { ...effectiveLogsRef.current, [key]: true };
        const exCopy = { ...effectiveExcusesRef.current };
        delete exCopy[key];
        effectiveExcusesRef.current = exCopy;
      } else if (normalizedExcused) {
        const lgCopy = { ...effectiveLogsRef.current };
        delete lgCopy[key];
        effectiveLogsRef.current = lgCopy;
        effectiveExcusesRef.current = { ...effectiveExcusesRef.current, [key]: true };
      } else {
        const lgCopy = { ...effectiveLogsRef.current };
        delete lgCopy[key];
        effectiveLogsRef.current = lgCopy;
        const exCopy = { ...effectiveExcusesRef.current };
        delete exCopy[key];
        effectiveExcusesRef.current = exCopy;
      }

      const prevQueue = logWriteQueuesRef.current.get(key) ?? Promise.resolve();
      const existingNote = logNotesRef.current[key] || '';

      const nextTask = prevQueue
        .catch(() => {
          // Allow subsequent queued writes for this key to run even if an earlier one failed
        })
        .then(async () => {
          const knownExists = existingLogIdsRef.current.has(key);
          try {
            const wrote = await setCloudLogStatus(
              uidToWrite,
              habitId,
              dateKey,
              nextCompleted,
              normalizedExcused,
              existingNote,
              knownExists
            );
            if (wrote) {
              existingLogIdsRef.current.add(key);
            }
            // Mirror confirmed state into cloudLogs/cloudExcuses before clearing override to avoid flicker
            if (optimisticRef.current[key]?.seq === mySeq) {
              setCloudLogs((prev) => {
                const copy = { ...prev };
                if (nextCompleted) copy[key] = true;
                else delete copy[key];
                return copy;
              });
              setCloudExcuses((prev) => {
                const copy = { ...prev };
                if (normalizedExcused) copy[key] = true;
                else delete copy[key];
                return copy;
              });
              const rest = { ...optimisticRef.current };
              delete rest[key];
              optimisticRef.current = rest;
              setOptimisticOverrides(rest);
            }
          } catch {
            // Roll back optimistic override only if no newer tap superseded it
            if (optimisticRef.current[key]?.seq === mySeq) {
              const rest = { ...optimisticRef.current };
              delete rest[key];
              optimisticRef.current = rest;
              setOptimisticOverrides(rest);
              setSyncError('تعذّر حفظ التغيير في السحابة. تحقق من الاتصال وحاول مرة أخرى.');
            }
          }
        })
        .finally(() => {
          if (logWriteQueuesRef.current.get(key) === nextTask) {
            logWriteQueuesRef.current.delete(key);
          }
        });

      logWriteQueuesRef.current.set(key, nextTask);
      return nextTask;
    },
    []
  );

  const toggleCompletion = useCallback(
    async (habitId: string, dateKey: string): Promise<boolean> => {
      const key = makeLogKey(habitId, dateKey);
      const nextCompleted = !effectiveLogsRef.current[key];

      if (user && cloudLoaded) {
        void commitCloudLogStatus(user.uid, habitId, dateKey, nextCompleted, false);
        return nextCompleted;
      }

      if (user) {
        try {
          const wrote = await setCloudLogStatus(
            user.uid,
            habitId,
            dateKey,
            nextCompleted,
            false,
            logNotesRef.current[key] || ''
          );
          if (wrote) existingLogIdsRef.current.add(key);
        } catch {
          setSyncError('تعذّر حفظ الإنجاز في السحابة. حاول مرة أخرى.');
        }
        return nextCompleted;
      }

      setLocalData((prev) => {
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
      return nextCompleted;
    },
    [user, cloudLoaded, commitCloudLogStatus]
  );

  const setCompletionForDate = useCallback(
    async (habitId: string, dateKey: string, completed: boolean): Promise<void> => {
      const key = makeLogKey(habitId, dateKey);
      if (Boolean(effectiveLogsRef.current[key]) === completed) {
        return;
      }

      if (user && cloudLoaded) {
        void commitCloudLogStatus(user.uid, habitId, dateKey, completed, false);
        return;
      }

      if (user) {
        try {
          const wrote = await setCloudLogStatus(
            user.uid,
            habitId,
            dateKey,
            completed,
            false,
            logNotesRef.current[key] || ''
          );
          if (wrote) existingLogIdsRef.current.add(key);
        } catch {
          setSyncError('تعذّر حفظ الإنجاز في السحابة. حاول مرة أخرى.');
        }
        return;
      }

      setLocalData((prev) => {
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
    },
    [user, cloudLoaded, commitCloudLogStatus]
  );

  const toggleExcused = useCallback(
    async (habitId: string, dateKey: string): Promise<boolean> => {
      const key = makeLogKey(habitId, dateKey);
      const nextExcused = !effectiveExcusesRef.current[key];

      if (user && cloudLoaded) {
        void commitCloudLogStatus(user.uid, habitId, dateKey, false, nextExcused);
        return nextExcused;
      }

      if (user) {
        try {
          const wrote = await setCloudLogStatus(
            user.uid,
            habitId,
            dateKey,
            false,
            nextExcused,
            logNotesRef.current[key] || ''
          );
          if (wrote) existingLogIdsRef.current.add(key);
        } catch {
          setSyncError('تعذّر حفظ يوم العذر في السحابة. حاول مرة أخرى.');
        }
        return nextExcused;
      }

      setLocalData((prev) => {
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
      return nextExcused;
    },
    [user, cloudLoaded, commitCloudLogStatus]
  );

  const saveHabitLogNote = useCallback(
    async (habitId: string, dateKey: string, rawNote: string): Promise<void> => {
      const key = makeLogKey(habitId, dateKey);
      const clean = rawNote.trim().slice(0, HABIT_CONSTRAINTS.logNoteMaxLength);
      const isDone = Boolean(effectiveLogsRef.current[key]);
      const isExc = !isDone && Boolean(effectiveExcusesRef.current[key]);

      if (user) {
        const prevNote = logNotesRef.current[key];
        if (cloudLoaded) {
          setCloudLogNotes((prev) => {
            const copy = { ...prev };
            if (clean) copy[key] = clean;
            else delete copy[key];
            return copy;
          });
        }
        const prevQueue = logWriteQueuesRef.current.get(key) ?? Promise.resolve();
        const task = prevQueue
          .catch(() => {})
          .then(async () => {
            const knownExists = existingLogIdsRef.current.has(key);
            try {
              const wrote = await setCloudLogNote(
                user.uid,
                habitId,
                dateKey,
                clean,
                isDone,
                isExc,
                knownExists
              );
              if (wrote) existingLogIdsRef.current.add(key);
            } catch {
              setCloudLogNotes((prev) => {
                const copy = { ...prev };
                if (prevNote) copy[key] = prevNote;
                else delete copy[key];
                return copy;
              });
              setSyncError('تعذّر حفظ التحديث في السحابة. حاول مرة أخرى.');
            }
          })
          .finally(() => {
            if (logWriteQueuesRef.current.get(key) === task) {
              logWriteQueuesRef.current.delete(key);
            }
          });
        logWriteQueuesRef.current.set(key, task);
        await task;
      } else {
        setLocalData((prev) => {
          const nextLogNotes = { ...prev.logNotes };
          if (clean) {
            nextLogNotes[key] = clean;
          } else {
            delete nextLogNotes[key];
          }
          return { ...prev, logNotes: nextLogNotes };
        });
      }
    },
    [user, cloudLoaded]
  );

  const saveDayNote = useCallback(
    async (dateKey: string, rawContent: string): Promise<{ ok: boolean; error?: string }> => {
      if (!dayNotesReady || (auth.currentUser?.uid ?? null) !== (uid ?? null)) {
        return { ok: false, error: 'انتظر اكتمال تحميل ملاحظات اليوم.' };
      }
      const clean = rawContent.trim().slice(0, HABIT_CONSTRAINTS.dayNoteMaxLength);
      if (uid) {
        try {
          const knownExists = existingDayNoteIdsRef.current.has(dateKey) ? true : undefined;
          const wrote = await setCloudDayNote(uid, dateKey, clean, knownExists);
          if (wrote && auth.currentUser?.uid === uid) existingDayNoteIdsRef.current.add(dateKey);
        } catch {
          const error = 'تعذّر حفظ ملاحظة اليوم في السحابة. حاول مرة أخرى.';
          if (auth.currentUser?.uid === uid) setSyncError(error);
          return { ok: false, error };
        }
      } else {
        const nextDayNotes = { ...localDayNotesRef.current };
        if (clean) nextDayNotes[dateKey] = clean;
        else delete nextDayNotes[dateKey];
        try {
          localStorage.setItem(LOCAL_DAY_NOTES_KEY, JSON.stringify(nextDayNotes));
        } catch {
          return { ok: false, error: 'تعذّر حفظ ملاحظة اليوم على هذا الجهاز.' };
        }
        localDayNotesRef.current = nextDayNotes;
        setLocalData(prev => ({ ...prev, dayNotes: nextDayNotes }));
      }
      return { ok: true };
    },
    [dayNotesReady, uid]
  );

  const handleGoogleSignIn = useCallback(async () => {
    setIsAuthBusy(true);
    setSyncError(null);
    setSyncNotice(null);
    try {
      const cred = await signInWithGoogle();
      const signedInUser = cred.user;
      if (signedInUser) {
        await ensureUserProfile(signedInUser.uid, signedInUser.displayName || 'مستخدم إيقاع');
        const cloudHasData = await hasAnyCloudHabits(signedInUser.uid);
        const migration = !cloudHasData && getAutomaticHabitMigration(localDataRef.current);
        if (migration) {
          setIsMigrating(true);
          const count = await mergeLocalDataToCloud(
            signedInUser.uid,
            signedInUser.displayName || 'مستخدم إيقاع',
            migration.habits,
            migration.logs,
            migration.excuses,
            migration.logNotes,
            migration.dayNotes
          );
          setSyncNotice(
            count > 0
              ? `تم نقل ${formatHabitsCount(count)} وسجلاتك المحلية تلقائياً إلى حسابك في Google.`
              : 'تمت مزامنة ملاحظات أيامك المحلية مع حسابك السحابي.'
          );
        }
      }
    } catch (err) {
      setSyncError(
        err instanceof Error && err.message.includes('popup-closed')
          ? 'تم إغلاق نافذة تسجيل الدخول قبل إتمامها.'
          : 'تعذّر تسجيل الدخول بحساب Google. حاول مرة أخرى.'
      );
    } finally {
      setIsMigrating(false);
      setIsAuthBusy(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setIsAuthBusy(true);
    setSyncError(null);
    setSyncNotice(null);
    try {
      await signOutUser();
    } finally {
      setIsAuthBusy(false);
    }
  }, []);

  const mergeLocalIntoCloud = useCallback(async () => {
    if (!user) return;
    setIsMigrating(true);
    setSyncError(null);
    setSyncNotice(null);
    try {
      const existingIds = new Set(cloudHabits.map((h) => h.id));
      const addedCount = await mergeLocalDataToCloud(
        user.uid,
        user.displayName || 'مستخدم إيقاع',
        localData.habits,
        localData.logs,
        localData.excuses,
        localData.logNotes,
        localData.dayNotes,
        existingIds
      );
      setSyncNotice(
        addedCount > 0
          ? `تم دمج ${formatLocalHabitsCount(addedCount)} وملاحظاتها مع حسابك السحابي بنجاح.`
          : 'تمت مزامنة السجلات والملاحظات المحلية مع حسابك السحابي.'
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'تعذّر دمج العادات المحلية.');
    } finally {
      setIsMigrating(false);
    }
  }, [cloudHabits, localData, user]);

  const resetDemoData = useCallback(() => {
    if (user) return;
    try {
      localStorage.removeItem(DEMO_HABITS_CLEARED_KEY);
    } catch {
      // ignore storage errors
    }
    const fresh = createDeterministicSeedData(todayKey);
    setLocalData(fresh);
    setSyncNotice('تمت استعادة العادات التجريبية بنجاح.');
  }, [todayKey, user]);

  const startFresh = useCallback(() => {
    if (user) return;
    try {
      localStorage.setItem(DEMO_HABITS_CLEARED_KEY, '1');
    } catch {
      // ignore storage errors
    }
    setLocalData({
      habits: [],
      logs: {},
      excuses: {},
      logNotes: {},
      dayNotes: {},
    });
    setSyncNotice('تم مسح العادات التجريبية — يمكنك الآن البدء بصفحة بيضاء.');
  }, [user]);

  const removeDemoHabits = useCallback(async (): Promise<number> => {
    const matchedActiveIds = habits.filter((h) => isSeedHabitId(h.id)).map((h) => h.id);
    const matchedActiveIdSet = new Set(matchedActiveIds);

    if (user && matchedActiveIds.length > 0) {
      const logDocIds = Array.from(existingLogIdsRef.current).filter((logId) =>
        matchedActiveIdSet.has(extractHabitIdFromLogKey(logId))
      );
      await deleteCloudHabitsAndLogs(user.uid, matchedActiveIds, logDocIds);
      for (const logId of logDocIds) {
        existingLogIdsRef.current.delete(logId);
      }
      if (Object.keys(optimisticRef.current).length > 0) {
        const nextOpt: Record<string, OptimisticLogOverride> = {};
        for (const [k, v] of Object.entries(optimisticRef.current)) {
          if (!matchedActiveIdSet.has(extractHabitIdFromLogKey(k))) {
            nextOpt[k] = v;
          }
        }
        optimisticRef.current = nextOpt;
        setOptimisticOverrides(nextOpt);
      }
    }

    const { next: cleanedLocal, removedHabitIds: localRemovedIds } =
      removeSeedHabitsFromLocalData(localDataRef.current);

    try {
      localStorage.setItem(DEMO_HABITS_CLEARED_KEY, '1');
      if (
        localRemovedIds.length > 0 ||
        Object.keys(cleanedLocal.logs).length !== Object.keys(localDataRef.current.logs).length ||
        Object.keys(cleanedLocal.excuses).length !== Object.keys(localDataRef.current.excuses).length ||
        Object.keys(cleanedLocal.logNotes).length !== Object.keys(localDataRef.current.logNotes).length
      ) {
        localStorage.setItem(LOCAL_HABITS_KEY, JSON.stringify(cleanedLocal.habits));
        localStorage.setItem(LOCAL_LOGS_KEY, JSON.stringify(cleanedLocal.logs));
        localStorage.setItem(LOCAL_EXCUSES_KEY, JSON.stringify(cleanedLocal.excuses));
        localStorage.setItem(LOCAL_LOG_NOTES_KEY, JSON.stringify(cleanedLocal.logNotes));
        setLocalData(cleanedLocal);
      }
    } catch {
      // ignore storage errors
    }

    return matchedActiveIds.length;
  }, [habits, user]);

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

      if (user) {
        setIsMigrating(true);
        try {
          const existingIds = new Set(cloudHabits.map((h) => h.id));
          const added = await mergeLocalDataToCloud(
            user.uid,
            user.displayName || 'مستخدم إيقاع',
            sanitizedHabits,
            cleanLogs,
            cleanExcuses,
            cleanLogNotes,
            cleanDayNotes,
            existingIds
          );
          const msg = `تم استيراد ${formatHabitsCount(added)} إلى حسابك السحابي بنجاح.`;
          setSyncNotice(msg);
          return msg;
        } finally {
          setIsMigrating(false);
        }
      } else {
        setLocalData({
          habits: sanitizedHabits,
          logs: cleanLogs,
          excuses: cleanExcuses,
          logNotes: cleanLogNotes,
          dayNotes: cleanDayNotes,
        });
        const msg = `تم استيراد ${formatHabitsCount(sanitizedHabits.length)} وسجلاتها بنجاح.`;
        setSyncNotice(msg);
        return msg;
      }
    },
    [cloudHabits, user]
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
    unsyncedLocalCount,
    authReady,
    user,
    isCloudMode: Boolean(user),
    cloudLoaded,
    syncError,
    syncNotice,
    clearSyncError,
    isAuthBusy,
    isMigrating,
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
