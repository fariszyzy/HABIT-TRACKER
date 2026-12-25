import assert from 'node:assert/strict';
import { test } from 'node:test';
import { State } from 'ts-fsrs';
import type { PcCard, SchedulerClock } from '../types/anki';
import { formatAnkiInterval, previewRatingIntervals, provisionalReview } from './ankiSchedule';

const baseCard = (overrides: Partial<PcCard> = {}): PcCard => ({
  cardId: 1,
  note: 1,
  deckName: 'Default',
  modelName: 'Basic',
  ord: 0,
  mod: 1,
  queue: 0,
  type: 0,
  due: 1,
  lapses: 0,
  interval: 0,
  left: 0,
  reps: 0,
  question: 'Q',
  answer: 'A',
  dueOffset: 0,
  lastReview: null,
  stability: null,
  difficulty: null,
  ...overrides,
});

const dayClock: SchedulerClock = { today: 30, nextRollover: '2026-06-16T01:00:00.000Z' };
const noon = new Date('2026-06-15T09:00:00.000Z'); // 12:00 UTC+3

test('formatAnkiInterval formats compact Arabic intervals with unambiguous hours vs years', () => {
  assert.equal(formatAnkiInterval(0, false), '0 ث');
  assert.equal(formatAnkiInterval(30, false), '<30 ث');
  assert.equal(formatAnkiInterval(59.6, false), '<1 د');
  assert.equal(formatAnkiInterval(60, false), '<1 د');
  assert.equal(formatAnkiInterval(315, false), '<5 د');
  assert.equal(formatAnkiInterval(330, false), '<6 د');
  assert.equal(formatAnkiInterval(600, false), '<10 د');
  assert.equal(formatAnkiInterval(900, false), '<15 د');
  assert.equal(formatAnkiInterval(1200, false), '20 د');
  assert.equal(formatAnkiInterval(1350, false), '23 د');
  assert.equal(formatAnkiInterval(1500, false), '25 د');
  assert.equal(formatAnkiInterval(1800, false), '30 د');
  assert.equal(formatAnkiInterval(43_200, false), '12 س');
  assert.equal(formatAnkiInterval(54_000, false), '15 س');
  assert.equal(formatAnkiInterval(86_400, true), '1 ي');
  assert.equal(formatAnkiInterval(4 * 86_400, true), '4 ي');
  assert.equal(formatAnkiInterval(30 * 86_400, true), '30 ي');
  assert.equal(formatAnkiInterval(36 * 86_400, true), '1.2 ش');
  assert.equal(formatAnkiInterval(61 * 86_400, true), '2 ش');
  assert.equal(formatAnkiInterval(89 * 86_400, true), '2.9 ش');
  assert.equal(formatAnkiInterval(365 * 86_400, true), '1 عام');
  assert.equal(formatAnkiInterval(511 * 86_400, true), '1.4 عام');
});

test('previewRatingIntervals matches Anki 26.11 new card step rules (2-step, 1-step, cap, fractional)', () => {
  // 2-step [1, 10]: Hard = midpoint (330s -> <6 د)
  assert.deepEqual(
    previewRatingIntervals(baseCard(), undefined, { new: { delays: [1, 10] }, lapse: { delays: [10] } }, dayClock, noon),
    { 1: '<1 د', 2: '<6 د', 3: '<10 د', 4: '8 ي' },
  );

  // 1-step [10]: Hard = 1.5 * 600s = 900s -> <15 د, Good graduates to 2d
  assert.deepEqual(
    previewRatingIntervals(baseCard(), undefined, { new: { delays: [10] }, lapse: { delays: [10] } }, dayClock, noon),
    { 1: '<10 د', 2: '<15 د', 3: '2 ي', 4: '8 ي' },
  );

  // 1-step [1440], [2000], [3000]: Hard uses Anki day-step rule
  assert.deepEqual(
    previewRatingIntervals(baseCard(), undefined, { new: { delays: [1440] }, lapse: { delays: [10] } }, dayClock, noon),
    { 1: '1 ي', 2: '2 ي', 3: '2 ي', 4: '8 ي' },
  );
  assert.deepEqual(
    previewRatingIntervals(baseCard(), undefined, { new: { delays: [2000] }, lapse: { delays: [10] } }, dayClock, noon),
    { 1: '1 ي', 2: '2 ي', 3: '2 ي', 4: '8 ي' },
  );
  assert.deepEqual(
    previewRatingIntervals(baseCard(), undefined, { new: { delays: [3000] }, lapse: { delays: [10] } }, dayClock, noon),
    { 1: '2 ي', 2: '3 ي', 3: '2 ي', 4: '8 ي' },
  );

  // 1-step [900] at 12:00 with 04:00 rollover (+16h): Again 15h stays intraday, Hard 22.5h snaps to 1 ي
  assert.deepEqual(
    previewRatingIntervals(baseCard(), undefined, { new: { delays: [900] }, lapse: { delays: [10] } }, dayClock, noon),
    { 1: '15 س', 2: '1 ي', 3: '2 ي', 4: '8 ي' },
  );

  // Fractional step [0.5, 10]: 30s and 315s (5.25m -> <5 د)
  assert.deepEqual(
    previewRatingIntervals(baseCard(), undefined, { new: { delays: [0.5, 10] }, lapse: { delays: [10] } }, dayClock, noon),
    { 1: '<30 ث', 2: '<5 د', 3: '<10 د', 4: '8 ي' },
  );
});

test('previewRatingIntervals matches Anki 26.11 learning mid-step and final-step rules', () => {
  const preset3 = { new: { delays: [1, 10, 30] }, lapse: { delays: [10, 30] } };
  const s3Step0 = baseCard({ type: 1, queue: 1, left: 3, reps: 1, stability: 0.212, difficulty: 6.413, lastReview: noon.getTime() - 60_000 });
  const s3Step1 = baseCard({ type: 1, queue: 1, left: 2, reps: 2, stability: 0.2467, difficulty: 6.402, lastReview: noon.getTime() - 60_000 });
  const s3Step2 = baseCard({ type: 1, queue: 1, left: 1, reps: 3, stability: 0.2842, difficulty: 6.391, lastReview: noon.getTime() - 60_000 });
  assert.deepEqual(previewRatingIntervals(s3Step0, undefined, preset3, dayClock, noon), { 1: '<1 د', 2: '<6 د', 3: '<10 د', 4: '2 ي' });
  assert.deepEqual(previewRatingIntervals(s3Step1, undefined, preset3, dayClock, noon), { 1: '<1 د', 2: '<10 د', 3: '30 د', 4: '2 ي' });
  assert.deepEqual(previewRatingIntervals(s3Step2, undefined, preset3, dayClock, noon), { 1: '<1 د', 2: '30 د', 3: '1 ي', 4: '2 ي' });

  const preset2 = { new: { delays: [5, 25] }, lapse: { delays: [15] }, desiredRetention: 0.85 };
  const learnMid = baseCard({ type: 1, queue: 1, left: 2, reps: 1, stability: 0.212, difficulty: 6.413, lastReview: noon.getTime() - 300_000 });
  const learnFinal = baseCard({ type: 1, queue: 1, left: 1, reps: 2, stability: 0.2467, difficulty: 6.402, lastReview: noon.getTime() - 300_000 });
  assert.deepEqual(previewRatingIntervals(learnMid, undefined, preset2, dayClock, noon), { 1: '<5 د', 2: '<15 د', 3: '25 د', 4: '2 ي' });
  assert.deepEqual(previewRatingIntervals(learnFinal, undefined, preset2, dayClock, noon), { 1: '<5 د', 2: '25 د', 3: '1 ي', 4: '2 ي' });

  // Verify provisionalReview matches final-step Easy ordering (2d, not 1d)
  const easy = provisionalReview(learnFinal, undefined, preset2, dayClock, noon, 4);
  assert.equal(easy.state, State.Review);
  assert.equal(easy.interval, 2);
});

test('previewRatingIntervals handles review (custom retention/weights), relearning, and rollover', () => {
  // Review card with desiredRetention 0.85 (unfuzzed center values inside Anki's fuzz ranges [53,61]/[79,89]/[136,152])
  const revCard = baseCard({
    type: 2, queue: 2, due: 36, interval: 16, reps: 1,
    stability: 8.2956, difficulty: 1, lastReview: noon.getTime() - 10 * 86_400_000,
  });
  const preset = { new: { delays: [5, 25] }, lapse: { delays: [15] }, desiredRetention: 0.85 };
  assert.deepEqual(previewRatingIntervals(revCard, undefined, preset, dayClock, noon), {
    1: '<15 د', 2: '1.9 ش', 3: '2.8 ش', 4: '4.7 ش',
  });

  // Custom 21-param FSRS-6 weights change intervals cleanly compared with default weights at 0.9 retention
  const customWeights = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001,
    1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.3,
    2.8, 0.5425, 0.0912, 0.0658, 0.1542,
  ];
  const defaultAt90 = previewRatingIntervals(revCard, undefined, { ...preset, desiredRetention: 0.9 }, dayClock, noon);
  const customAt90 = previewRatingIntervals(revCard, undefined, { ...preset, desiredRetention: 0.9, fsrsParams6: customWeights }, dayClock, noon);
  assert.deepEqual(defaultAt90, { 1: '<15 د', 2: '30 ي', 3: '1.4 ش', 4: '2.5 ش' });
  assert.ok(customAt90 && customAt90[2] !== defaultAt90[2] && customAt90[4] !== defaultAt90[4]);

  // Relearning 1-step [15]: Hard = 22.5m -> 23 د
  const relearn1 = baseCard({
    type: 3, queue: 1, interval: 3, left: 1, reps: 2, lapses: 1,
    stability: 1.4253, difficulty: 7.027, lastReview: noon.getTime() - 600_000,
  });
  assert.deepEqual(previewRatingIntervals(relearn1, undefined, preset, dayClock, noon), {
    1: '<15 د', 2: '23 د', 3: '3 ي', 4: '5 ي',
  });

  // Relearning 2-step [5, 25] step 0 and step 1 (desiredRetention 0.9 -> unfuzzed Easy = 3d)
  const relearnPreset2 = { new: { delays: [1, 10] }, lapse: { delays: [5, 25] } };
  const rlStep0 = baseCard({ type: 3, queue: 1, left: 2, reps: 2, lapses: 1, stability: 1.4253, difficulty: 7.027, lastReview: noon.getTime() - 300_000 });
  const rlStep1 = baseCard({ type: 3, queue: 1, left: 1, reps: 3, lapses: 1, stability: 1.4631, difficulty: 7.015, lastReview: noon.getTime() - 300_000 });
  assert.deepEqual(previewRatingIntervals(rlStep0, undefined, relearnPreset2, dayClock, noon), { 1: '<5 د', 2: '<15 د', 3: '25 د', 4: '3 ي' });
  assert.deepEqual(previewRatingIntervals(rlStep1, undefined, relearnPreset2, dayClock, noon), { 1: '<5 د', 2: '25 د', 3: '1 ي', 4: '3 ي' });

  // Day rollover boundary (03:59 with rollover at 04:00): short-term steps snap to 1 ي
  const rollClock: SchedulerClock = { today: 29, nextRollover: '2026-06-15T01:00:00.000Z' };
  const beforeRoll = new Date('2026-06-15T00:59:00.000Z');
  assert.deepEqual(
    previewRatingIntervals(baseCard(), undefined, { new: { delays: [1, 10] }, lapse: { delays: [10] } }, rollClock, beforeRoll),
    { 1: '1 ي', 2: '1 ي', 3: '1 ي', 4: '8 ي' },
  );
  const afterAgain = baseCard({ type: 1, queue: 3, due: 30, left: 2, reps: 1, stability: 0.212, difficulty: 6.413, lastReview: beforeRoll.getTime() });
  assert.deepEqual(
    previewRatingIntervals(afterAgain, undefined, { new: { delays: [1, 10] }, lapse: { delays: [10] } }, rollClock, new Date(beforeRoll.getTime() + 30_000)),
    { 1: '1 ي', 2: '1 ي', 3: '1 ي', 4: '2 ي' },
  );
});

test('previewRatingIntervals returns undefined on missing/invalid clock or non-new card without stability', () => {
  assert.equal(previewRatingIntervals(baseCard(), undefined, {}, undefined, noon), undefined);
  assert.equal(previewRatingIntervals(baseCard(), undefined, {}, { today: 1, nextRollover: 'not-a-date' }, noon), undefined);
  assert.equal(previewRatingIntervals(baseCard({ type: 2, queue: 2, stability: null }), undefined, {}, dayClock, noon), undefined);
  assert.equal(previewRatingIntervals(baseCard({ type: 1, queue: 1, stability: undefined }), undefined, {}, dayClock, noon), undefined);
  assert.equal(previewRatingIntervals(baseCard({ type: 3, queue: 1, stability: Number.NaN }), undefined, {}, dayClock, noon), undefined);
});

test('N5: provisionalReview matches previewRatingIntervals when Good stays non-Review across multi-day step', () => {
  // New card with 2-day and 10-day learning steps: Good stays State.Learning with interval 10d (NOT graduated!).
  const longStepPreset = { new: { delays: [2880, 14400] }, lapse: { delays: [10] }, desiredRetention: 0.9 };
  const preview = previewRatingIntervals(baseCard(), undefined, longStepPreset, dayClock, noon);
  const good = provisionalReview(baseCard(), undefined, longStepPreset, dayClock, noon, 3);
  const easy = provisionalReview(baseCard(), undefined, longStepPreset, dayClock, noon, 4);
  assert.equal(good.state, State.Learning);
  assert.equal(good.interval, 10);
  assert.equal(easy.state, State.Review);
  assert.ok(preview);
  assert.equal(preview[4], `${easy.interval} ي`);
  // Previously provisionalReview bumped Easy to 11 ي (treating non-Review interval 10 as graduated!).
  assert.equal(easy.interval, 8);
});
