import { crystalDewAudio } from './crystalDewAudio';

export type CelebrationTier = 'increment' | 'penultimate' | 'habit-complete' | 'all-done' | 'smle-goal';

export type CelebrationOrigin = { x: number; y: number };

export type CelebrationMeta = {
  habitId?: string;
  habitTitle?: string;
  step?: number;
  target?: number;
  origin?: CelebrationOrigin;
};

export type Celebration = { tier: CelebrationTier; color: string } & CelebrationMeta;

const allDoneKey = 'iqa_celebrated_perfect_day_v1';
let lastPerfectDay: string | undefined;
const listeners = new Set<(event: Celebration) => void>();

let pendingOrigin: { habitId: string; origin: CelebrationOrigin; at: number } | null = null;
let batchDepth = 0;
let batchedAction: (() => void) | null = null;

export function habitCelebration(
  isLiveToday: boolean,
  before: number,
  after: number,
  target: number,
  firstPerfectDay: boolean,
): CelebrationTier | null {
  if (!isLiveToday || after <= before) return null;
  if (after < target) {
    return target >= 2 && after === target - 1 ? 'penultimate' : 'increment';
  }
  return firstPerfectDay ? 'all-done' : 'habit-complete';
}

export function getCelebrationToastMessage(event: Celebration): string | null {
  if (event.tier === 'all-done') return 'أنجزت جميع عادات اليوم! 🏆';
  if (event.tier === 'smle-goal') return 'أنجزت هدف SMLE اليومي! 🏆';
  if (event.tier === 'habit-complete') {
    return event.habitTitle ? `أحسنت! أتممت «${event.habitTitle}» ✨` : 'أحسنت! اكتملت العادة ✨';
  }
  return null;
}

export function setCelebrationOrigin(habitId: string, element: Element | null): void {
  if (!element || typeof element.getBoundingClientRect !== 'function') return;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;
  pendingOrigin = {
    habitId,
    origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
    at: Date.now(),
  };
}

export function consumeCelebrationOrigin(habitId?: string): CelebrationOrigin | undefined {
  if (!pendingOrigin) return undefined;
  const fresh = Date.now() - pendingOrigin.at < 1500;
  const match = !habitId || pendingOrigin.habitId === habitId;
  const origin = fresh && match ? pendingOrigin.origin : undefined;
  pendingOrigin = null;
  return origin;
}

export function runCelebrationBatch(fn: () => void): void {
  batchDepth++;
  try {
    fn();
  } finally {
    batchDepth--;
    if (batchDepth === 0 && batchedAction) {
      const action = batchedAction;
      batchedAction = null;
      action();
    }
  }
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

function playCelebrationAudio(event: Celebration): void {
  switch (event.tier) {
    case 'increment':
      crystalDewAudio.playStep(event.step ?? 1, event.target);
      break;
    case 'penultimate':
      crystalDewAudio.playPenultimate();
      break;
    case 'habit-complete':
      crystalDewAudio.playComplete();
      break;
    case 'all-done':
    case 'smle-goal':
      crystalDewAudio.playAllDone();
      break;
  }
}

export function celebrate(tier: CelebrationTier, color: string, meta?: CelebrationMeta): void {
  const emit = () => {
    const resolvedOrigin = meta?.origin ?? (meta?.habitId ? consumeCelebrationOrigin(meta.habitId) : undefined);
    const event: Celebration = meta
      ? {
          tier,
          color,
          ...(meta.habitId !== undefined ? { habitId: meta.habitId } : {}),
          ...(meta.habitTitle !== undefined ? { habitTitle: meta.habitTitle } : {}),
          ...(meta.step !== undefined ? { step: meta.step } : {}),
          ...(meta.target !== undefined ? { target: meta.target } : {}),
          ...(resolvedOrigin ? { origin: resolvedOrigin } : {}),
        }
      : { tier, color };
    playCelebrationAudio(event);
    for (const listener of listeners) listener(event);
  };
  if (batchDepth > 0) {
    batchedAction = emit;
    return;
  }
  emit();
}

export function notifyHabitUndo(): void {
  const emit = () => {
    pendingOrigin = null;
    crystalDewAudio.playUndo();
  };
  if (batchDepth > 0) {
    batchedAction = emit;
    return;
  }
  emit();
}

export function subscribeCelebrations(listener: (event: Celebration) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
