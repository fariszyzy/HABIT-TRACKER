import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNewFsrsState, getDecayBand, type PrioritizedLecture } from '../lib/fsrs';
import type { LectureTopic } from '../types/smle';
import {
  aggregateSmleSpecialties, averageRetention, formatSmleDue, formatSmleLastReviewed, getRetentionTheme,
  getReviewPips, groupSmleQueue, selectSmleQueue,
} from './smlePresentation';

const TODAY = '2026-12-25';

function lecture(id: string, specialty = 'Internal Medicine'): LectureTopic {
  return { id, title: id, specialty, highYieldNotes: '', resourceLink: '', createdAtKey: TODAY,
    reviewHistory: [], fsrs: createNewFsrsState(TODAY) };
}

test('retention themes use the live decay thresholds and exact state labels', () => {
  assert.deepEqual(
    [null, 69, 70, 84, 85].map(getRetentionTheme),
    [
      { band: 'new', tone: 'info', stateLabel: 'محاضرة جديدة', label: 'NEW' },
      { band: 'critical', tone: 'danger', stateLabel: 'تلاشي عالٍ', label: '69%' },
      { band: 'fading', tone: 'warning', stateLabel: 'مستحقة اليوم', label: '70%' },
      { band: 'fading', tone: 'warning', stateLabel: 'مستحقة اليوم', label: '84%' },
      { band: 'fresh', tone: 'success', stateLabel: 'راسخة', label: '85%' },
    ],
  );
});

test('reviews use three slots minimum and cap visible pips after five, including reps over 100', () => {
  assert.deepEqual(getReviewPips(0), [false, false, false]);
  assert.deepEqual(getReviewPips(2), [true, true, false]);
  assert.deepEqual(getReviewPips(4), [true, true, true, true]);
  assert.deepEqual(getReviewPips(125), [true, true, true, true, true]);
});

test('specialty aggregates include presets and saved custom labels and omit null retention from averages', () => {
  const items: PrioritizedLecture[] = [
    ['Internal Medicine', 70], ['Internal Medicine', 85], ['Internal Medicine', null],
    ['Rheumatology', 90], ['Genetics', null],
  ].map(([name, value], index) => {
    const pct = value as number | null;
    return { lecture: lecture(String(index), String(name)), retrievabilityPct: pct,
      daysSinceLastReview: null, decayBand: getDecayBand(pct) };
  });
  const groups = aggregateSmleSpecialties(items);
  assert.deepEqual(groups.find(group => group.name === 'Internal Medicine'), { name: 'Internal Medicine', count: 3, average: 78 });
  assert.deepEqual(groups.find(group => group.name === 'Rheumatology'), { name: 'Rheumatology', count: 1, average: 90 });
  assert.deepEqual(groups.find(group => group.name === 'Genetics'), { name: 'Genetics', count: 1, average: null });
  assert.deepEqual(groups.find(group => group.name === 'Other'), { name: 'Other', count: 0, average: null });
  assert.equal(averageRetention(items), 82);
  assert.equal(averageRetention([items[4]]), null);
});

test('review dates distinguish past, present, future, and never-reviewed states', () => {
  assert.equal(formatSmleDue('2026-12-20', TODAY), 'متأخرة منذ 5 أيام');
  assert.equal(formatSmleDue(TODAY, TODAY), 'موعدها اليوم');
  assert.equal(formatSmleDue('2026-12-26', TODAY), 'موعدها غداً');
  assert.equal(formatSmleDue('2027-01-03', TODAY), 'بعد 9 أيام');
  assert.equal(formatSmleDue('2026-02-31', TODAY), 'موعد غير محدد');
  assert.equal(formatSmleLastReviewed('', TODAY), 'لم تُراجع بعد');
  assert.equal(formatSmleLastReviewed(TODAY, TODAY), 'رُوجعت اليوم');
  assert.equal(formatSmleLastReviewed('2026-12-24', TODAY), 'رُوجعت أمس');
  assert.equal(formatSmleLastReviewed('2026-12-26', TODAY), 'آخر مراجعة بتاريخ مستقبلي');
});

test('queue keeps workspace decay grouping and ranks Habits by overdue, due, then new without reviewed-today lectures', () => {
  const reviewed = (id: string, due: string, stability: number, lastReview = '2026-12-15'): LectureTopic => {
    const item = lecture(id);
    return { ...item, fsrs: { ...item.fsrs, due, stability, last_review: lastReview, reps: 2, state: 'review' } };
  };
  const solidOverdue = reviewed('solid-overdue', '2026-12-24', 100);
  const fadingDue = reviewed('fading-due', TODAY, 2);
  const worseFuture = reviewed('more-faded-but-future', '2027-01-03', 1);
  const completedByHistory = reviewed('history-today', TODAY, 3);
  completedByHistory.reviewHistory.push({ rating: 3, mode: 'blurt', date: TODAY, retrievabilityAtReview: 60 });
  const { prioritized, due } = selectSmleQueue([
    lecture('new'), worseFuture, fadingDue, completedByHistory, solidOverdue,
    reviewed('reviewed-today', TODAY, 1, TODAY),
  ], TODAY);
  assert.deepEqual(due.map(item => [item.lecture.id, item.status]), [
    ['solid-overdue', 'overdue'], ['fading-due', 'due'], ['new', 'new'],
  ]);
  const groups = groupSmleQueue(prioritized);
  assert.equal(groups[0].items[0].lecture.id, worseFuture.id);
  assert.ok(groups.find(group => group.key === 'solid')?.items.some(item => item.lecture.id === solidOverdue.id));
});
