import { fsrs, State, type StepUnit } from 'ts-fsrs';
import type { AnkiEase, PcCard, ProvisionalSchedule, SchedulerClock } from '../types/anki';

const day = 86_400_000;

interface DeckPreset {
  new?: { delays?: number[] };
  lapse?: { delays?: number[] };
  rev?: { maxIvl?: number };
  desiredRetention?: number;
  fsrsParams?: number[];
  fsrsParams5?: number[];
  fsrsParams6?: number[];
  maxTaken?: number;
}

export function maxDuration(preset: unknown) {
  const cap = (preset as DeckPreset | undefined)?.maxTaken;
  return typeof cap === 'number' && Number.isFinite(cap) && cap >= 0 ? cap * 1000 : Infinity;
}

export function schedulerOffset(clock: SchedulerClock, now: number) {
  return Math.floor((now - Date.parse(clock.nextRollover)) / day) + 1;
}

export function provisionalReview(card: PcCard, previous: { provisional?: ProvisionalSchedule; createdAt: string } | undefined, preset: unknown,
  clock: SchedulerClock, at: Date, rating: AnkiEase): ProvisionalSchedule {
  const current = previous?.provisional;
  const config = (preset ?? {}) as DeckPreset;
  const rollover = Date.parse(clock.nextRollover);
  const schedulerDay = (instant: number) => schedulerOffset(clock, instant);
  const last = current && previous ? new Date(previous.createdAt) :
    typeof card.lastReview === 'number' ? new Date(card.lastReview) : undefined;
  const state = current?.state ?? (card.type === 1 ? State.Learning : card.type === 2 ? State.Review :
    card.type === 3 ? State.Relearning : State.New);
  const delays = (values: number[] | undefined, fallback: number[]): StepUnit[] => (values ?? fallback)
    .filter(value => Number.isFinite(value) && value > 0).map((value): StepUnit => `${value}m`);
  const learning = delays(config.new?.delays, [1, 10]);
  const relearning = delays(config.lapse?.delays, [10]);
  const remaining = typeof card.left === 'number' ? card.left % 1000 : 0;
  const stepLength = state === State.Relearning ? relearning.length : learning.length;
  const weights = [config.fsrsParams6, config.fsrsParams5, config.fsrsParams]
    .find(w => Array.isArray(w) && [17, 19, 21].includes(w.length) && w.every(Number.isFinite));
  const scheduler = fsrs({
    request_retention: config.desiredRetention ?? 0.9, maximum_interval: config.rev?.maxIvl ?? 36500,
    ...(weights ? { w: weights } : {}), enable_fuzz: false, enable_short_term: true,
    learning_steps: learning, relearning_steps: relearning,
  });
  const elapsed = last ? Math.max(0, schedulerDay(at.getTime()) - schedulerDay(last.getTime())) : 0;
  const currentDue = current ? Date.parse(current.dueAt) : card.queue === 1 ? card.due * 1000 : at.getTime();
  const answer = scheduler.next({ due: new Date(currentDue), state,
    stability: current?.stability ?? (typeof card.stability === 'number' ? card.stability : 0),
    difficulty: current?.difficulty ?? (typeof card.difficulty === 'number' ? card.difficulty : 0),
    elapsed_days: elapsed, scheduled_days: current?.interval ?? card.interval,
    reps: current?.reps ?? (typeof card.reps === 'number' ? card.reps : 0), lapses: current?.lapses ?? card.lapses,
    learning_steps: current?.step ?? (remaining ? Math.max(0, stepLength - remaining) : 0),
    ...(last ? { last_review: new Date(at.getTime() - elapsed * day) } : {}),
  }, at, rating).card;
  let due = answer.due.getTime();
  if (answer.state === State.Review || schedulerDay(due) > schedulerDay(at.getTime())) {
    due = rollover + (schedulerDay(due) - 1) * day;
  }
  return { dueAt: new Date(due).toISOString(), state: answer.state, stability: answer.stability,
    difficulty: answer.difficulty, interval: answer.scheduled_days, step: answer.learning_steps,
    reps: answer.reps, lapses: answer.lapses };
}
