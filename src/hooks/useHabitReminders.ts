import { useEffect, useRef } from 'react';
import { Habit, HabitExcusesMap, HabitLogsMap } from '../types/habit';
import { isHabitDueOnDate, makeLogKey } from '../utils/habitEngine';
import {
  PUSH_STATE_CHANGED_EVENT,
  REMINDER_CATCH_UP_MINUTES,
  buildHabitReminderBody,
  buildHabitReminderTitle,
  buildReminderSchedulePayload,
  getBrowserTimezone,
  getPushDeliveryMode,
  hasReminderFired,
  loadFiredReminders,
  makeReminderNotificationTag,
  markReminderFired,
  parseReminderTimeMinutes,
  readNotificationPermissionState,
  resolvePushServiceBaseUrl,
  saveFiredReminders,
  showReminderNotification,
  syncPushReminders,
  type FiredRemindersMap,
} from '../lib/reminderNotifications';

const CHECK_INTERVAL_MS = 30_000;
const PUSH_SYNC_DEBOUNCE_MS = 400;
const FAILED_RETRY_COOLDOWN_MS = 60_000;

/**
 * Checks due habit reminders with a 15-minute catch-up window, persists fired keys
 * per day in localStorage, delivers through ServiceWorkerRegistration.showNotification()
 * first (iPadOS 16.4+ compatible), and syncs schedule updates when Web Push is active.
 */
export function useHabitReminders(
  habits: Habit[],
  logs: HabitLogsMap,
  excuses: HabitExcusesMap,
  todayKey: string
) {
  const firedRef = useRef<FiredRemindersMap>({});
  const hydratedDateRef = useRef<string>('');
  const inFlightRef = useRef<Set<string>>(new Set());
  const failedAtRef = useRef<Map<string, number>>(new Map());
  const pushUnreachableRef = useRef<boolean>(false);
  const lastSyncedFingerprintRef = useRef<string | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const latestRef = useRef({ habits, logs, excuses, todayKey });

  latestRef.current = { habits, logs, excuses, todayKey };

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (hydratedDateRef.current !== todayKey) {
      firedRef.current = loadFiredReminders(todayKey);
      hydratedDateRef.current = todayKey;
      failedAtRef.current.clear();
    }

    let cancelled = false;

    const shouldSuppressForeground = () => {
      if (getPushDeliveryMode() !== 'web-push-active') return false;
      if (pushUnreachableRef.current) return false;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
      return true;
    };

    const checkReminders = () => {
      if (cancelled) return;
      if (readNotificationPermissionState() !== 'granted') return;
      if (shouldSuppressForeground()) return;

      const state = latestRef.current;
      const now = new Date();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();

      for (const habit of state.habits) {
        if (habit.archived || !habit.reminderTime) continue;
        const reminderMinutes = parseReminderTimeMinutes(habit.reminderTime);
        if (reminderMinutes === null) continue;
        if (
          nowMinutes < reminderMinutes ||
          nowMinutes > reminderMinutes + REMINDER_CATCH_UP_MINUTES
        ) {
          continue;
        }
        if (!isHabitDueOnDate(habit, state.todayKey)) continue;

        const key = makeLogKey(habit.id, state.todayKey);
        if (state.logs[key] || state.excuses[key]) continue;
        if (hasReminderFired(firedRef.current, habit.id, state.todayKey)) continue;

        const tag = makeReminderNotificationTag(habit.id, state.todayKey);
        if (inFlightRef.current.has(tag)) continue;

        const prevFailedAt = failedAtRef.current.get(tag);
        if (prevFailedAt !== undefined && Date.now() - prevFailedAt < FAILED_RETRY_COOLDOWN_MS) {
          continue;
        }

        inFlightRef.current.add(tag);
        void showReminderNotification({
          title: buildHabitReminderTitle(habit),
          body: buildHabitReminderBody(habit),
          tag,
          url: '/',
          habitId: habit.id,
          dateKey: state.todayKey,
        }).then((result) => {
          inFlightRef.current.delete(tag);
          if (result.delivered) {
            failedAtRef.current.delete(tag);
            firedRef.current = markReminderFired(firedRef.current, habit.id, state.todayKey);
            saveFiredReminders(firedRef.current, state.todayKey);
          } else {
            failedAtRef.current.set(tag, Date.now());
            console.warn(
              `[Eqaa reminders] Failed to display reminder (${habit.id}): ${result.error ?? 'unknown error'}`
            );
          }
        });
      }
    };

    const runPushSync = async (force = false) => {
      if (cancelled) return;
      if (getPushDeliveryMode() !== 'web-push-active') {
        lastSyncedFingerprintRef.current = null;
        pushUnreachableRef.current = false;
        return;
      }
      const baseUrl = resolvePushServiceBaseUrl();
      if (!baseUrl) return;

      const state = latestRef.current;
      const timezone = getBrowserTimezone();
      const schedule = buildReminderSchedulePayload(
        state.habits,
        state.logs,
        state.excuses,
        state.todayKey
      );
      const fingerprint = JSON.stringify({ baseUrl, timezone, schedule });
      if (!force && lastSyncedFingerprintRef.current === fingerprint && !pushUnreachableRef.current) {
        return;
      }

      const result = await syncPushReminders({
        habits: state.habits,
        logs: state.logs,
        excuses: state.excuses,
        todayKey: state.todayKey,
        baseUrl,
        timezone,
      });

      if (cancelled) return;

      if (result.ok) {
        pushUnreachableRef.current = false;
        lastSyncedFingerprintRef.current = fingerprint;
      } else if (result.subscriptionMissing) {
        pushUnreachableRef.current = false;
        lastSyncedFingerprintRef.current = null;
        checkReminders();
      } else if (result.unreachable) {
        pushUnreachableRef.current = true;
        checkReminders();
      } else {
        console.warn(
          `[Eqaa reminders] Cloud push schedule sync failed: ${result.error ?? 'unknown error'}`
        );
      }
    };

    const schedulePushSync = (force = false) => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      if (getPushDeliveryMode() !== 'web-push-active') {
        lastSyncedFingerprintRef.current = null;
        pushUnreachableRef.current = false;
        return;
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        void runPushSync(force);
      }, PUSH_SYNC_DEBOUNCE_MS);
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        checkReminders();
        if (pushUnreachableRef.current) void runPushSync(true);
      }
    };

    const handleFocus = () => {
      checkReminders();
    };

    const handleOnline = () => {
      checkReminders();
      if (getPushDeliveryMode() === 'web-push-active') {
        void runPushSync(true);
      }
    };

    const handlePushStateChanged = () => {
      if (getPushDeliveryMode() === 'web-push-active') {
        void runPushSync(true);
      } else {
        lastSyncedFingerprintRef.current = null;
        pushUnreachableRef.current = false;
        checkReminders();
      }
    };

    checkReminders();
    schedulePushSync(false);

    const timer = window.setInterval(checkReminders, CHECK_INTERVAL_MS);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    window.addEventListener(PUSH_STATE_CHANGED_EVENT, handlePushStateChanged);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener(PUSH_STATE_CHANGED_EVENT, handlePushStateChanged);
    };
  }, [habits, logs, excuses, todayKey]);
}
