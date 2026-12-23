import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextInterval,
  computeRetrievability,
  countRetrievedToday,
  createNewFsrsState,
  DEFAULT_FSRS_CONFIG,
  getDecayBand,
  getLectureRetrievabilityPct,
  previewFsrsRatings,
  scheduleFsrsReview,
  sortLecturesByPriority,
} from './fsrs';
import { LectureTopic } from '../types/smle';

function makeLecture(id: string, title: string, overrides: Partial<LectureTopic> = {}): LectureTopic {
  return {
    id,
    title,
    specialty: 'Internal Medicine',
    highYieldNotes: '',
    resourceLink: '',
    fsrs: createNewFsrsState('2026-12-22'),
    reviewHistory: [],
    createdAtKey: '2026-12-01',
    ...overrides,
  };
}

test('retrievability formula R(t, S) = (1 + t / (9 * S))^-1 matches mathematical definition', () => {
  assert.equal(computeRetrievability(0, 10), 1);
  // At t = S, R = (1 + 1/9)^-1 = 0.9 exactly
  assert.ok(Math.abs(computeRetrievability(10, 10) - 0.9) < 1e-9);
  // At t = 9 * S, R = 0.5 exactly
  assert.ok(Math.abs(computeRetrievability(90, 10) - 0.5) < 1e-9);
  // Unreviewed / stability 0 -> 0
  assert.equal(computeRetrievability(5, 0), 0);
});

test('default FSRS config uses 0.85 retention and 180-day maximum interval', () => {
  assert.equal(DEFAULT_FSRS_CONFIG.request_retention, 0.85);
  assert.equal(DEFAULT_FSRS_CONFIG.maximum_interval, 180);
  // At retention 0.85, I(0.85, 10) = round(9 * 10 * (1/0.85 - 1)) = round(15.88) = 16
  assert.equal(computeNextInterval(10, 0.85, 180), 16);
  // Maximum interval strictly caps at 180 days
  assert.equal(computeNextInterval(500, 0.85, 180), 180);
});

test('previewFsrsRatings produces monotonic intervals for New lecture and Again always schedules 1d', () => {
  const newCard = createNewFsrsState('2026-12-22');
  const previews = previewFsrsRatings(newCard, '2026-12-22');

  assert.equal(previews[1].intervalDays, 1);
  assert.ok(previews[2].intervalDays >= previews[1].intervalDays);
  assert.ok(previews[3].intervalDays > previews[2].intervalDays);
  assert.ok(previews[4].intervalDays > previews[3].intervalDays);
  assert.ok(previews[4].intervalDays <= 180);
  assert.equal(previews[3].nextState.due, '2026-12-27'); // Good on new card (~5d at 0.85 retention)
});

test('repeated Good reviews grow stability steadily and cap at maximum_interval (180d)', () => {
  let state = createNewFsrsState('2026-01-01');
  let date = '2026-01-01';
  let prevStability = 0;

  for (let i = 0; i < 6; i++) {
    const out = scheduleFsrsReview(state, 3, date, {
      request_retention: 0.85,
      maximum_interval: 180,
    });
    assert.ok(out.nextState.stability > prevStability, `stability should grow on rep ${i + 1}`);
    assert.ok(out.intervalDays <= 180, 'interval must never exceed 180 days');
    prevStability = out.nextState.stability;
    state = out.nextState;
    date = state.due;
  }

  assert.equal(state.reps, 6);
  assert.equal(state.lapses, 0);
});

test('Again rating on reviewed card increments lapses, drops stability, and schedules 1d', () => {
  const reviewed = scheduleFsrsReview(createNewFsrsState('2026-11-01'), 4, '2026-11-01').nextState;
  const lapsed = scheduleFsrsReview(reviewed, 1, '2026-12-10');

  assert.equal(lapsed.intervalDays, 1);
  assert.equal(lapsed.nextState.lapses, 1);
  assert.equal(lapsed.nextState.state, 'relearning');
  assert.ok(lapsed.nextState.stability < reviewed.stability);
  assert.equal(lapsed.nextState.due, '2026-12-11');
});

test('decay bands classify New, Green (>=85%), Amber (70-84%), and Red (<70%)', () => {
  assert.equal(getDecayBand(null), 'new');
  assert.equal(getDecayBand(100), 'fresh');
  assert.equal(getDecayBand(85), 'fresh');
  assert.equal(getDecayBand(84), 'fading');
  assert.equal(getDecayBand(70), 'fading');
  assert.equal(getDecayBand(69), 'critical');
  assert.equal(getDecayBand(12), 'critical');
});

test('anti-backlog priority queue sorts lowest retrievability first and places New lectures after reviewed ones', () => {
  const today = '2026-12-22';

  const fresh = makeLecture('l_fresh', 'Fresh Topic', {
    fsrs: {
      due: '2027-01-10',
      stability: 30,
      difficulty: 5,
      elapsed_days: 5,
      scheduled_days: 20,
      reps: 3,
      lapses: 0,
      state: 'review',
      last_review: '2026-12-20', // 2d ago -> R ~ 99%
    },
  });

  const fading = makeLecture('l_fading', 'Fading Topic', {
    fsrs: {
      due: '2026-12-22',
      stability: 10,
      difficulty: 5.5,
      elapsed_days: 10,
      scheduled_days: 16,
      reps: 2,
      lapses: 0,
      state: 'review',
      last_review: '2026-12-02', // 20d ago -> R = 1/(1+20/90) = 82%
    },
  });

  const critical = makeLecture('l_critical', 'Critical Topic', {
    fsrs: {
      due: '2026-12-01',
      stability: 5,
      difficulty: 6.2,
      elapsed_days: 5,
      scheduled_days: 8,
      reps: 1,
      lapses: 0,
      state: 'review',
      last_review: '2026-11-22', // 30d ago -> R = 1/(1+30/45) = 60%
    },
  });

  const brandNew = makeLecture('l_new', 'Brand New Topic');

  assert.equal(getLectureRetrievabilityPct(brandNew, today), null);

  const sorted = sortLecturesByPriority([brandNew, fresh, fading, critical], today);
  assert.deepEqual(
    sorted.map((s) => s.lecture.id),
    ['l_critical', 'l_fading', 'l_fresh', 'l_new']
  );
  assert.equal(sorted[0].decayBand, 'critical');
  assert.equal(sorted[1].decayBand, 'fading');
  assert.equal(sorted[2].decayBand, 'fresh');
  assert.equal(sorted[3].decayBand, 'new');
});

test('countRetrievedToday counts unique lectures reviewed on todayKey accurately', () => {
  const today = '2026-12-22';
  const l1 = makeLecture('a', 'A', {
    fsrs: { ...createNewFsrsState(today), last_review: today, state: 'review', stability: 4 },
    reviewHistory: [
      { date: today, rating: 3, mode: 'blurt', blurtText: 'Key points', retrievabilityAtReview: null },
      { date: today, rating: 4, mode: 'qbank', qbankScore: 90, retrievabilityAtReview: 100 },
    ],
  });
  const l2 = makeLecture('b', 'B', {
    fsrs: { ...createNewFsrsState(today), last_review: '2026-12-20', state: 'review', stability: 8 },
  });
  const l3 = makeLecture('c', 'C');

  assert.equal(countRetrievedToday([l1, l2, l3], today), 1);
});
