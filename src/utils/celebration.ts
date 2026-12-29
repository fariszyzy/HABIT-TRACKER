export type CelebrationTier = 'increment' | 'habit-complete' | 'all-done' | 'smle-goal';
export type Celebration = { tier: CelebrationTier; color: string };

const allDoneKey = 'iqa_celebrated_perfect_day_v1';
let lastPerfectDay: string | undefined;
const listeners = new Set<(event: Celebration) => void>();

export function habitCelebration(isLiveToday: boolean, before: number, after: number, target: number, firstPerfectDay: boolean): CelebrationTier | null {
  if (!isLiveToday || after <= before) return null;
  if (after < target) return 'increment';
  return firstPerfectDay ? 'all-done' : 'habit-complete';
}

export function markAllDone(dateKey: string): boolean {
  if (lastPerfectDay === dateKey) return false;
  lastPerfectDay = dateKey;
  try {
    if (localStorage.getItem(allDoneKey) === dateKey) return false;
    localStorage.setItem(allDoneKey, dateKey);
  } catch {
    // Keep the in-memory guard if storage is unavailable.
  }
  return true;
}

export function celebrate(tier: CelebrationTier, color: string): void {
  for (const listener of listeners) listener({ tier, color });
}

export function subscribeCelebrations(listener: (event: Celebration) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
