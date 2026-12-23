import { useEffect, useRef } from 'react';
import { Habit, HabitExcusesMap, HabitLogsMap } from '../types/habit';
import { isHabitDueOnDate, makeLogKey } from '../utils/habitEngine';

/**
 * Checks once per minute whether any active uncompleted habit has a reminder matching HH:MM
 * and fires a gentle Browser Notification (if user granted Notification permission).
 */
export function useHabitReminders(
  habits: Habit[],
  logs: HabitLogsMap,
  excuses: HabitExcusesMap,
  todayKey: string
) {
  const notifiedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return;

    const checkReminders = () => {
      if (Notification.permission !== 'granted') return;
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const currentHHMM = `${hh}:${mm}`;

      for (const habit of habits) {
        if (habit.archived || !habit.reminderTime) continue;
        if (habit.reminderTime !== currentHHMM) continue;
        if (!isHabitDueOnDate(habit, todayKey)) continue;

        const key = makeLogKey(habit.id, todayKey);
        if (logs[key] || excuses[key]) continue;

        const notifyId = `${key}_${currentHHMM}`;
        if (notifiedKeysRef.current.has(notifyId)) continue;
        notifiedKeysRef.current.add(notifyId);

        const body =
          habit.habitType === 'quit'
            ? 'تذكير بالثبات وتسجيل امتناعك اليوم في إيقاع.'
            : 'حان وقت إنجاز عادتك وتسجيلها في إيقاع.';

        try {
          new Notification(`إيقاع — ${habit.title}`, {
            body,
            icon: '/pwa-192x192.png',
            dir: 'rtl',
            lang: 'ar',
          });
        } catch {
          // Ignore environments blocking direct Notification constructor
        }
      }
    };

    checkReminders();
    const timer = window.setInterval(checkReminders, 30_000);
    return () => window.clearInterval(timer);
  }, [habits, logs, excuses, todayKey]);
}
