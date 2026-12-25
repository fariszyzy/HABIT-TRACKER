import { fsrs, State, type Card, type StepUnit } from 'ts-fsrs';
import type { AnkiEase, PcCard, ProvisionalSchedule, SchedulerClock } from '../types/anki';

const day = 86_400_000;
const daySecs = 86_400;
const learnAheadSecs = 1_200;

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

interface PreviousSchedule {
  provisional?: ProvisionalSchedule;
  createdAt: string;
}

interface ScheduledOutcome {
  schedule: ProvisionalSchedule;
  displaySeconds: number;
  isDayBased: boolean;
}

export function maxDuration(preset: unknown) {
  const cap = (preset as DeckPreset | undefined)?.maxTaken;
  return typeof cap === 'number' && Number.isFinite(cap) && cap >= 0 ? cap * 1000 : Infinity;
}

export function schedulerOffset(clock: SchedulerClock, now: number) {
  return Math.floor((now - Date.parse(clock.nextRollover)) / day) + 1;
}

function parseStepSeconds(values: number[] | undefined, fallback: number[]): number[] {
  return (values ?? fallback)
    .filter(value => Number.isFinite(value) && value > 0)
    .map(value => Math.round(value * 60));
}

function computeStepOutcome(
  stepsSecs: number[],
  state: State,
  curStep: number,
  rating: AnkiEase,
): { scheduledSecs: number; nextStep: number } | undefined {
  if (!stepsSecs.length || curStep >= stepsSecs.length) return undefined;
  if (state === State.Review) {
    return rating === 1 ? { scheduledSecs: stepsSecs[0], nextStep: 0 } : undefined;
  }
  if (rating === 1) {
    return { scheduledSecs: stepsSecs[0], nextStep: 0 };
  }
  if (rating === 2) {
    if (curStep === 0) {
      if (stepsSecs.length === 1) {
        const first = stepsSecs[0];
        if (first >= daySecs) {
          return { scheduledSecs: (Math.round(first / daySecs) + 1) * daySecs, nextStep: 0 };
        }
        return { scheduledSecs: Math.min(Math.round(first * 1.5), first + daySecs), nextStep: 0 };
      }
      return { scheduledSecs: Math.round((stepsSecs[0] + stepsSecs[1]) / 2), nextStep: 0 };
    }
    return { scheduledSecs: stepsSecs[curStep], nextStep: curStep };
  }
  if (rating === 3 && curStep + 1 < stepsSecs.length) {
    return { scheduledSecs: stepsSecs[curStep + 1], nextStep: curStep + 1 };
  }
  return undefined;
}

function formatCompactDecimal(value: number) {
  return value.toFixed(1).replace(/\.0$/, '');
}

export function formatAnkiInterval(seconds: number, isDayBased: boolean): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  if (isDayBased || safe >= daySecs) {
    const days = Math.max(1, Math.round(safe / daySecs));
    if (days < 31) return `${days} ي`;
    if (days < 365) return `${formatCompactDecimal(days / 30.4375)} ش`;
    return `${formatCompactDecimal(days / 365)} عام`;
  }
  const prefix = safe > 0 && safe < learnAheadSecs ? '<' : '';
  if (safe < 59.5) return `${prefix}${Math.round(safe)} ث`;
  if (safe < 3_600) return `${prefix}${Math.round(safe / 60)} د`;
  return `${prefix}${formatCompactDecimal(safe / 3_600)} س`;
}

function resolveScheduleContext(
  card: PcCard,
  previous: PreviousSchedule | undefined,
  preset: unknown,
  clock: SchedulerClock,
  at: Date,
) {
  const current = previous?.provisional;
  const config = (preset ?? {}) as DeckPreset;
  const rollover = Date.parse(clock.nextRollover);
  if (!Number.isFinite(rollover)) return undefined;
  const state = current?.state ?? (card.type === 1 ? State.Learning : card.type === 2 ? State.Review :
    card.type === 3 ? State.Relearning : State.New);
  const stability = current?.stability ?? (typeof card.stability === 'number' && Number.isFinite(card.stability)
    ? card.stability : undefined);
  const difficulty = current?.difficulty ?? (typeof card.difficulty === 'number' && Number.isFinite(card.difficulty)
    ? card.difficulty : undefined);
  const learningSecs = parseStepSeconds(config.new?.delays, [1, 10]);
  const relearningSecs = parseStepSeconds(config.lapse?.delays, [10]);
  const stepsSecs = state === State.Relearning || state === State.Review ? relearningSecs : learningSecs;
  const remaining = typeof card.left === 'number' ? card.left % 1000 : 0;
  const curStep = current?.step ?? (remaining ? Math.max(0, stepsSecs.length - remaining) : 0);
  const maxIvl = typeof config.rev?.maxIvl === 'number' && Number.isFinite(config.rev.maxIvl) && config.rev.maxIvl > 0
    ? config.rev.maxIvl : 36500;
  const last = current && previous ? new Date(previous.createdAt) :
    typeof card.lastReview === 'number' ? new Date(card.lastReview) : undefined;
  const schedulerDay = (instant: number) => schedulerOffset(clock, instant);
  const elapsed = last ? Math.max(0, schedulerDay(at.getTime()) - schedulerDay(last.getTime())) : 0;
  const currentDue = current ? Date.parse(current.dueAt) : card.queue === 1 ? card.due * 1000 : at.getTime();
  const weights = [config.fsrsParams6, config.fsrsParams5, config.fsrsParams]
    .find(w => Array.isArray(w) && [17, 19, 21].includes(w.length) && w.every(Number.isFinite));
  const toUnits = (secs: number[]): StepUnit[] => secs.map((s): StepUnit => `${Math.max(1, Math.round(s / 60))}m`);
  const scheduler = fsrs({
    request_retention: config.desiredRetention ?? 0.9,
    maximum_interval: maxIvl,
    ...(weights ? { w: weights } : {}),
    enable_fuzz: false,
    enable_short_term: true,
    learning_steps: toUnits(learningSecs),
    relearning_steps: toUnits(relearningSecs),
  });
  const fsrsCard: Card = {
    due: new Date(currentDue),
    state,
    stability: stability ?? 0,
    difficulty: difficulty ?? 0,
    elapsed_days: elapsed,
    scheduled_days: current?.interval ?? card.interval,
    reps: current?.reps ?? (typeof card.reps === 'number' ? card.reps : 0),
    lapses: current?.lapses ?? card.lapses,
    learning_steps: curStep,
    ...(last ? { last_review: new Date(at.getTime() - elapsed * day) } : {}),
  };
  return {
    rollover,
    schedulerDay,
    state,
    stability,
    stepsSecs,
    curStep,
    maxIvl,
    scheduler,
    fsrsCard,
  };
}

function buildOutcome(
  ctx: NonNullable<ReturnType<typeof resolveScheduleContext>>,
  at: Date,
  rating: AnkiEase,
  goodGraduatedDays?: number,
): ScheduledOutcome {
  const answer = ctx.scheduler.next(ctx.fsrsCard, at, rating).card;
  const stepOutcome = computeStepOutcome(ctx.stepsSecs, ctx.state, ctx.curStep, rating);
  const atDay = ctx.schedulerDay(at.getTime());

  if (stepOutcome) {
    const rawDue = at.getTime() + stepOutcome.scheduledSecs * 1000;
    const dueDay = ctx.schedulerDay(rawDue);
    const isDayBased = dueDay > atDay;
    const intervalDays = isDayBased ? Math.max(1, dueDay - atDay) : 0;
    const due = isDayBased ? ctx.rollover + (dueDay - 1) * day : rawDue;
    const nextState = ctx.state === State.Review ? State.Relearning :
      ctx.state === State.New ? State.Learning : ctx.state;
    return {
      schedule: {
        dueAt: new Date(due).toISOString(),
        state: nextState,
        stability: answer.stability,
        difficulty: answer.difficulty,
        interval: intervalDays,
        step: stepOutcome.nextStep,
        reps: answer.reps,
        lapses: answer.lapses,
      },
      displaySeconds: isDayBased ? intervalDays * daySecs : stepOutcome.scheduledSecs,
      isDayBased,
    };
  }

  let intervalDays = Math.min(ctx.maxIvl, Math.max(1, answer.scheduled_days));
  if (rating === 4 && (ctx.state === State.Learning || ctx.state === State.Relearning)) {
    intervalDays = Math.min(ctx.maxIvl, Math.max(intervalDays, Math.max(1, goodGraduatedDays ?? 1) + 1));
  } else if (rating === 4 && ctx.state === State.New && goodGraduatedDays !== undefined) {
    intervalDays = Math.min(ctx.maxIvl, Math.max(intervalDays, goodGraduatedDays + 1));
  }
  const due = ctx.rollover + (atDay + intervalDays - 1) * day;
  return {
    schedule: {
      dueAt: new Date(due).toISOString(),
      state: State.Review,
      stability: answer.stability,
      difficulty: answer.difficulty,
      interval: intervalDays,
      step: 0,
      reps: answer.reps,
      lapses: answer.lapses,
    },
    displaySeconds: intervalDays * daySecs,
    isDayBased: true,
  };
}

export function provisionalReview(
  card: PcCard,
  previous: PreviousSchedule | undefined,
  preset: unknown,
  clock: SchedulerClock,
  at: Date,
  rating: AnkiEase,
): ProvisionalSchedule {
  const ctx = resolveScheduleContext(card, previous, preset, clock, at);
  if (!ctx) throw new Error('Invalid scheduler clock.');
  let goodGraduatedDays: number | undefined;
  if (rating === 4 && ctx.state !== State.Review) {
    const good = buildOutcome(ctx, at, 3);
    if (good.schedule.state === State.Review) goodGraduatedDays = good.schedule.interval;
  }
  return buildOutcome(ctx, at, rating, goodGraduatedDays).schedule;
}

export function previewRatingIntervals(
  card: PcCard,
  previous: PreviousSchedule | undefined,
  preset: unknown,
  clock: SchedulerClock | undefined,
  at: Date,
): Record<AnkiEase, string> | undefined {
  if (!clock) return undefined;
  const ctx = resolveScheduleContext(card, previous, preset, clock, at);
  if (!ctx) return undefined;
  if (ctx.state !== State.New && ctx.stability === undefined) return undefined;

  const again = buildOutcome(ctx, at, 1);
  const hard = buildOutcome(ctx, at, 2);
  const good = buildOutcome(ctx, at, 3);
  const goodGraduatedDays = ctx.state !== State.Review && good.schedule.state === State.Review
    ? good.schedule.interval
    : undefined;
  const easy = buildOutcome(ctx, at, 4, goodGraduatedDays);
  return {
    1: formatAnkiInterval(again.displaySeconds, again.isDayBased),
    2: formatAnkiInterval(hard.displaySeconds, hard.isDayBased),
    3: formatAnkiInterval(good.displaySeconds, good.isDayBased),
    4: formatAnkiInterval(easy.displaySeconds, easy.isDayBased),
  };
}
