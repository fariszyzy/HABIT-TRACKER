import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Habit, HabitProgressMap } from '../../types/habit';
import { computeElapsedWeekStats, getWeekStartKey, makeLogKey } from '../../utils/habitEngine';
import {
  formatCompactHabitCount,
  getCountAdjustmentSteps,
  getSegmentTapTargetCount,
  shouldUseContinuousProgressBar,
} from './HabitCountAction';
import { HabitRow } from './HabitRow';

const TODAY = '2026-01-06';
const noop = () => {};

function makeHabit(id: string, overrides: Partial<Habit> = {}): Habit {
  return {
    id,
    title: id,
    note: '',
    habitType: 'build',
    dailyTarget: 1,
    icon: 'target',
    color: '#2557D6',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: '2026-01-04',
    endDate: '',
    reminderTime: '',
    archived: false,
    order: 0,
    ...overrides,
  };
}

function renderRow(habit: Habit, progressMap: HabitProgressMap = {}, logs: Record<string, boolean> = {}) {
  const week = computeElapsedWeekStats([habit], logs, getWeekStartKey(TODAY), TODAY, {}, progressMap);
  return renderToStaticMarkup(
    <HabitRow
      habit={habit}
      week={week}
      selected={TODAY}
      today={TODAY}
      logs={logs}
      excuses={{}}
      habitProgress={progressMap}
      onToggle={noop}
      onAdjust={noop}
      onEdit={noop}
      onLaunchSmle={noop}
    />
  );
}

describe('Tactile Segmented Progress Bar pure logic', () => {
  it('computes segment tap target counts including toggle-down on current edge', () => {
    assert.equal(getSegmentTapTargetCount(0, 1, 2), 1);
    assert.equal(getSegmentTapTargetCount(0, 2, 2), 2);
    assert.equal(getSegmentTapTargetCount(1, 1, 2), 0);
    assert.equal(getSegmentTapTargetCount(1, 2, 2), 2);
    assert.equal(getSegmentTapTargetCount(2, 2, 2), 1);
    assert.equal(getSegmentTapTargetCount(2, 1, 2), 1);
    assert.equal(getSegmentTapTargetCount(0, 3, 5), 3);
    assert.equal(getSegmentTapTargetCount(3, 3, 5), 2);
    assert.equal(getSegmentTapTargetCount(4, 2, 5), 2);
  });

  it('produces minimal +1/-1 adjustment steps for direct segment jumps', () => {
    assert.deepEqual(getCountAdjustmentSteps(0, 0), []);
    assert.deepEqual(getCountAdjustmentSteps(0, 3), [1, 1, 1]);
    assert.deepEqual(getCountAdjustmentSteps(3, 2), [-1]);
    assert.deepEqual(getCountAdjustmentSteps(4, 1), [-1, -1, -1]);
  });

  it('switches to continuous progress bar strictly when target > 5', () => {
    assert.equal(shouldUseContinuousProgressBar(2), false);
    assert.equal(shouldUseContinuousProgressBar(3), false);
    assert.equal(shouldUseContinuousProgressBar(5), false);
    assert.equal(shouldUseContinuousProgressBar(6), true);
    assert.equal(shouldUseContinuousProgressBar(8), true);
  });

  it('formats compact Arabic-Indic fraction matching app numeral conventions', () => {
    assert.equal(formatCompactHabitCount({ count: 0, target: 2 }), '٠/٢');
    assert.equal(formatCompactHabitCount({ count: 1, target: 2 }), '١/٢');
    assert.equal(formatCompactHabitCount({ count: 5, target: 8 }), '٥/٨');
  });
});

describe('HabitRow segmented layout and zero-column-shift structure', () => {
  it('places only the single aligned action button before the icon badge on both single and multi-count rows', () => {
    const single = makeHabit('single', { title: 'قراءة' });
    const multi = makeHabit('adhkar', {
      title: 'أذكار الصباح والمساء',
      dailyTarget: 2,
      reminderTime: '07:00',
      color: '#7C3AED',
    });
    const singleHtml = renderRow(single);
    const multiHtml = renderRow(multi, { [makeLogKey('adhkar', TODAY)]: { count: 1, target: 2 } });

    // Action tile immediately precedes HabitIconTile with no inline pill/decrement injected between them
    assert.match(singleHtml, /<div class="eq-h-identity"><button[^>]*class="eq-h-toggle"[^>]*>.*?<\/button><span class="eq-h-icon"/s);
    assert.match(multiHtml, /<div class="eq-h-identity"><button[^>]*class="eq-h-toggle eq-h-count-tile"[^>]*>.*?<\/button><span class="eq-h-icon"/s);
    assert.doesNotMatch(multiHtml, /eq-h-count-badge/);
    assert.doesNotMatch(multiHtml, /eq-h-count-minus/);

    // Segmented progress bar and reminder coexist inside .eq-h-meta below the title
    assert.match(multiHtml, /class="eq-h-meta" data-counted="true">.*?data-testid="habit-count-adhkar".*?07:00/s);
  });

  it('renders 0/N, partial, and completed states cleanly for segmented targets (2..5)', () => {
    const adhkar = makeHabit('adhkar', { title: 'أذكار الصباح والمساء', dailyTarget: 2, reminderTime: '07:00' });

    const emptyHtml = renderRow(adhkar);
    assert.match(emptyHtml, /data-progress-state="empty"[^>]*data-testid="habit-increment-adhkar"/);
    assert.match(emptyHtml, /data-mode="segmented"/);
    assert.equal((emptyHtml.match(/class="eq-h-seg-btn"/g) ?? []).length, 2);
    assert.equal((emptyHtml.match(/data-filled="true"/g) ?? []).length, 0);
    assert.match(emptyHtml, />٠\/٢<\/bdi>/);
    assert.doesNotMatch(emptyHtml, /habit-decrement-adhkar/);

    const partialHtml = renderRow(adhkar, { [makeLogKey('adhkar', TODAY)]: { count: 1, target: 2 } });
    assert.match(partialHtml, /data-progress-state="partial"/);
    assert.equal((partialHtml.match(/data-filled="true"/g) ?? []).length, 1);
    assert.match(partialHtml, />١\/٢<\/bdi>/);
    assert.match(partialHtml, /data-testid="habit-decrement-adhkar"/);

    const fullHtml = renderRow(
      adhkar,
      { [makeLogKey('adhkar', TODAY)]: { count: 2, target: 2 } },
      { [makeLogKey('adhkar', TODAY)]: true },
    );
    assert.match(fullHtml, /data-status="completed" data-progress-state="full"/);
    assert.equal((fullHtml.match(/data-filled="true"/g) ?? []).length, 2);
    assert.match(fullHtml, />٢\/٢<\/bdi>/);
    assert.match(fullHtml, /data-testid="habit-decrement-adhkar"/);
  });

  it('renders continuous smooth progress bar fallback when target > 5', () => {
    const water = makeHabit('water', { title: 'شرب الماء', dailyTarget: 8, color: '#0B7A8A' });
    const html = renderRow(water, { [makeLogKey('water', TODAY)]: { count: 3, target: 8 } });

    assert.match(html, /data-mode="continuous"/);
    assert.match(html, /data-testid="habit-progress-bar-water"/);
    assert.match(html, /--eq-h-progress:37\.5%/);
    assert.doesNotMatch(html, /class="eq-h-seg-btn"/);
    assert.match(html, />٣\/٨<\/bdi>/);
    assert.match(html, /data-testid="habit-decrement-water"/);
  });
});
