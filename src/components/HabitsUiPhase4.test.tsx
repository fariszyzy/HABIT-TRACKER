import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  computeMatrixFilterCounts,
  filterAndSortMatrixHabits,
  groupMatrixHabitsByToday,
  HabitMatrixBoard,
  splitUpcomingHabits,
} from './HabitMatrixBoard.tsx';
import { formatHeroSubtext, WeeklyHeroSummary } from './WeeklyHeroSummary.tsx';
import { DayDetailDrawer } from './DayDetailDrawer.tsx';
import { HabitDrawer } from './HabitDrawer.tsx';
import { resolveEditorEscapeAction } from './AnkiCardEditor.tsx';
import { computeElapsedWeekStats, getWeekStartKey, makeLogKey } from '../utils/habitEngine.ts';
import { createDeterministicSeedData } from '../utils/seedData.ts';
import { Habit } from '../types/habit.ts';
import { SMLE_LINKED_HABIT_ID } from '../types/smle.ts';

const TODAY = '2026-12-25'; // Friday

function makeSeedWithSmleAndFreeze() {
  const seed = createDeterministicSeedData(TODAY);
  const smleHabit: Habit = {
    id: SMLE_LINKED_HABIT_ID,
    title: 'SMLE Spaced Retrieval',
    note: 'استرجاع نشط يومي لمحاضرات SMLE',
    habitType: 'build',
    icon: 'brain',
    color: '#0F8A5F',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: TODAY,
    endDate: '',
    reminderTime: '',
    archived: false,
    order: 6,
  };
  const habits = [...seed.habits, smleHabit];
  const weekStart = getWeekStartKey(TODAY);
  const stats = computeElapsedWeekStats(habits, seed.logs, weekStart, TODAY, seed.excuses);
  return { ...seed, habits, weekStart, stats };
}

describe('Phase 4 Habits Weekly Rhythm Matrix UI', () => {
  it('1. renders compact bronze hero with accurate current, past, and future week subtext and remaining badge', () => {
    const data = makeSeedWithSmleAndFreeze();
    const todayRem = Math.max(0, data.stats.todayScheduled - data.stats.todayCompleted);

    const html = renderToStaticMarkup(
      <WeeklyHeroSummary
        stats={data.stats}
        todayKey={TODAY}
        isCurrentWeek
        todayScheduledCount={data.stats.todayScheduled}
        todayRemainingCount={todayRem}
        onPrevWeek={() => {}}
        onNextWeek={() => {}}
        onJumpToday={() => {}}
        onInspectDay={() => {}}
      />
    );

    assert.match(html, /class="ht-hero"/);
    assert.match(html, /class="ht-hero-pct"/);
    assert.match(html, /عادة منجزة هذا الأسبوع/);
    assert.match(html, /الأحد – الجمعة · 6 من 7 أيام منقضية/);
    assert.match(html, /متبقي 2/);
    assert.match(html, /تفاصيل ومذكرة اليوم/);
    assert.doesNotMatch(html, /jump-current-week-btn/);

    // When 0 remaining and scheduled > 0 -> green done badge
    const doneHtml = renderToStaticMarkup(
      <WeeklyHeroSummary
        stats={data.stats}
        todayKey={TODAY}
        isCurrentWeek={false}
        todayScheduledCount={4}
        todayRemainingCount={0}
        onPrevWeek={() => {}}
        onNextWeek={() => {}}
        onJumpToday={() => {}}
        onInspectDay={() => {}}
      />
    );
    assert.match(doneHtml, /أنجزت اليوم ✓/);
    assert.match(doneHtml, /ht-badge-rem done/);
    assert.match(doneHtml, /العودة لهذا الأسبوع/);

    // Past & future subtext checks
    const pastStats = computeElapsedWeekStats(data.habits, data.logs, '2026-12-13', TODAY, data.excuses);
    assert.match(formatHeroSubtext(pastStats, false), /أسبوع منقضٍ/);
    const futureStats = computeElapsedWeekStats(data.habits, data.logs, '2026-12-27', TODAY, data.excuses);
    assert.match(formatHeroSubtext(futureStats, false), /أسبوع قادم لم يبدأ بعد/);
  });

  it('2. renders unified matrix with 7-day header once, priority groups, custom sort trigger, SMLE chip, and aligned footer', () => {
    const data = makeSeedWithSmleAndFreeze();
    const { matrixHabits, upcomingHabits } = splitUpcomingHabits(
      data.habits,
      TODAY,
      data.stats.weekEndKey
    );

    assert.equal(upcomingHabits.length, 1);
    assert.equal(upcomingHabits[0].id, 'seed_future_project');
    assert.ok(!matrixHabits.some((h) => h.id === 'seed_future_project'));

    const counts = computeMatrixFilterCounts(matrixHabits, data.stats, TODAY);
    assert.equal(counts.all, 6);
    assert.equal(counts.pending, 2); // seed_no_sugar + SMLE
    assert.equal(counts.today, 4);   // no_sugar, SMLE, reading, hydration
    assert.equal(counts.build, 5);
    assert.equal(counts.quit, 1);

    const groups = groupMatrixHabitsByToday(matrixHabits, data.stats, TODAY);
    assert.deepEqual(
      groups.map((g) => g.key),
      ['pending', 'done', 'rest']
    );
    assert.equal(groups[0].items.length, 2);
    assert.equal(groups[1].items.length, 2);
    assert.equal(groups[2].items.length, 2);

    const html = renderToStaticMarkup(
      <HabitMatrixBoard
        habits={data.habits}
        archivedCount={2}
        weekStats={data.stats}
        logs={data.logs}
        excuses={data.excuses}
        logNotes={data.logNotes}
        dayNotes={data.dayNotes}
        todayKey={TODAY}
        linkedSmleHabitId={SMLE_LINKED_HABIT_ID}
        smleProgress={{ done: 1, goal: 2 }}
        filterTab="all"
        searchQuery=""
        sortMode="priority"
        onFilterChange={() => {}}
        onSearchChange={() => {}}
        onSortChange={() => {}}
        onToggleDay={() => {}}
        onInspectDay={() => {}}
        onEditHabit={() => {}}
        onOpenNewHabit={() => {}}
        onOpenSmle={() => {}}
        onOpenArchive={() => {}}
      />
    );

    // Custom sort button, no native <select>
    assert.match(html, /data-testid="matrix-sort-trigger"/);
    assert.match(html, /الأولوية اليوم/);
    assert.doesNotMatch(html, /<select\b/);

    // 7 day headers rendered once + Today pill + note icon on Sunday
    assert.equal((html.match(/data-testid="matrix-head-day-/g) ?? []).length, 7);
    assert.match(html, /اليوم 25/);
    assert.match(html, /day-note-dot-2026-12-20/);

    // Priority groups
    assert.match(html, /متبقية اليوم \(2\)/);
    assert.match(html, /منجزة اليوم \(2\)/);
    assert.match(html, /يوم راحة اليوم \(2\)/);

    // SMLE chip and archived pill
    assert.match(html, /1\/2 طابور SMLE ↗/);
    assert.match(html, /الأرشيف/);

    // Aligned daily summary footer
    assert.match(html, /data-testid="matrix-summary-footer"/);
    assert.match(html, /ملخص الأيام/);
    assert.equal((html.match(/data-testid="matrix-foot-day-/g) ?? []).length, 7);

    // Separated upcoming strip
    assert.match(html, /data-testid="upcoming-habits-strip"/);
    assert.match(html, /تجهيز مشروع الإطلاق القادم/);
    assert.match(html, /لا تؤثر على التزام هذا الأسبوع/);

    // Filter/search/sort pure helpers
    const quitOnly = filterAndSortMatrixHabits(matrixHabits, data.stats, TODAY, 'quit', '', 'priority');
    assert.deepEqual(quitOnly.map((h) => h.id), ['seed_no_sugar']);

    const searchByNote = filterAndSortMatrixHabits(matrixHabits, data.stats, TODAY, 'all', 'حلويات', 'priority');
    assert.deepEqual(searchByNote.map((h) => h.id), ['seed_no_sugar']);

    const byRate = filterAndSortMatrixHabits(matrixHabits, data.stats, TODAY, 'all', '', 'rate');
    const firstRate = data.stats.perHabit[byRate[0].id].elapsedPercentage ?? 0;
    const lastRate = data.stats.perHabit[byRate[byRate.length - 1].id].elapsedPercentage ?? 0;
    assert.ok(firstRate >= lastRate);

    // Empty pending filter message
    const allDoneLogs = {
      ...data.logs,
      [makeLogKey('seed_no_sugar', TODAY)]: true,
      [makeLogKey(SMLE_LINKED_HABIT_ID, TODAY)]: true,
    };
    const allDoneStats = computeElapsedWeekStats(data.habits, allDoneLogs, data.weekStart, TODAY, {});
    const emptyPendingHtml = renderToStaticMarkup(
      <HabitMatrixBoard
        habits={data.habits}
        archivedCount={0}
        weekStats={allDoneStats}
        logs={allDoneLogs}
        excuses={{}}
        logNotes={{}}
        dayNotes={{}}
        todayKey={TODAY}
        linkedSmleHabitId={SMLE_LINKED_HABIT_ID}
        smleProgress={{ done: 2, goal: 2 }}
        filterTab="pending"
        searchQuery=""
        sortMode="priority"
        onFilterChange={() => {}}
        onSearchChange={() => {}}
        onSortChange={() => {}}
        onToggleDay={() => {}}
        onInspectDay={() => {}}
        onEditHabit={() => {}}
        onOpenNewHabit={() => {}}
        onOpenSmle={() => {}}
      />
    );
    assert.match(emptyPendingHtml, /🎉 أنجزت جميع عاداتك المتبقية اليوم!/);
    assert.doesNotMatch(emptyPendingHtml, /matrix-archive-link/);
  });

  it('3. renders redesigned DayDetailDrawer with grouped habits, freeze/update actions, and auto-expanded journal accordion', () => {
    const data = makeSeedWithSmleAndFreeze();
    const excuses = { [makeLogKey('seed_no_sugar', TODAY)]: true };

    const htmlWithNote = renderToStaticMarkup(
      <DayDetailDrawer
        dateKey={TODAY}
        todayKey={TODAY}
        habits={data.habits}
        logs={data.logs}
        excuses={excuses}
        logNotes={{ [makeLogKey('seed_reading', TODAY)]: 'قرأت فصلين' }}
        dayNotes={{ [TODAY]: 'يوم منتج جداً' }}
        onClose={() => {}}
        onToggleDay={() => {}}
        onToggleExcused={() => {}}
        onSaveHabitLogNote={async () => {}}
        onSaveDayNote={async () => {}}
        onEditHabit={() => {}}
      />
    );

    assert.match(htmlWithNote, /الجمعة، 25 ديسمبر 2026/);
    assert.match(htmlWithNote, /المتبقية \(1\)/);
    assert.match(htmlWithNote, /المنجزة والمجمدة \(3\)/);
    assert.match(htmlWithNote, /مجمدة اليوم \(لا تكسر السلسلة\)/);
    assert.match(htmlWithNote, /قرأت فصلين/);
    assert.match(htmlWithNote, /في يوم راحة مجدول \(2\)/);
    assert.match(htmlWithNote, /data-testid="day-journal-accordion" open=""/);
    assert.match(htmlWithNote, /يوم منتج جداً/);
    assert.match(htmlWithNote, /day-drawer-freeze-/);
    assert.match(htmlWithNote, /day-drawer-edit-/);

    // Closed by default when no note exists
    const htmlNoNote = renderToStaticMarkup(
      <DayDetailDrawer
        dateKey={TODAY}
        todayKey={TODAY}
        habits={data.habits}
        logs={data.logs}
        excuses={{}}
        logNotes={{}}
        dayNotes={{}}
        onClose={() => {}}
        onToggleDay={() => {}}
        onToggleExcused={() => {}}
        onSaveHabitLogNote={async () => {}}
        onSaveDayNote={async () => {}}
      />
    );
    assert.doesNotMatch(htmlNoNote, /data-testid="day-journal-accordion" open=""/);
  });

  it('4. renders streamlined HabitDrawer with live preview at top, 3 collapsed accordions, and Edit archive/delete actions', () => {
    const data = makeSeedWithSmleAndFreeze();

    const addHtml = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={null}
        todayKey={TODAY}
        onClose={() => {}}
        onSave={async () => {}}
        onArchive={async () => {}}
        onDelete={async () => {}}
      />
    );

    // Live preview appears BEFORE form type toggle
    assert.ok(
      addHtml.indexOf('habit-live-preview') < addHtml.indexOf('habit-type-build'),
      'Live preview must be pinned above type toggle'
    );
    assert.match(addHtml, /إضافة عادة جديدة/);
    assert.match(addHtml, /اسم العادة الجديدة/);
    assert.match(addHtml, /habit-acc-duration/);
    assert.match(addHtml, /habit-acc-reminder/);
    assert.match(addHtml, /habit-acc-note/);
    assert.doesNotMatch(addHtml, /habit-acc-duration" open=/);
    assert.doesNotMatch(addHtml, /habit-archive-btn/);
    assert.doesNotMatch(addHtml, /habit-delete-btn/);

    const editHtml = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={data.habits[0]}
        todayKey={TODAY}
        onClose={() => {}}
        onSave={async () => {}}
        onArchive={async () => {}}
        onDelete={async () => {}}
      />
    );
    assert.match(editHtml, /تعديل العادة/);
    assert.match(editHtml, /الذهاب للنادي الرياضي/);
    assert.match(editHtml, /🔔 17:30/);
    assert.match(editHtml, /حفظ التعديلات/);
    assert.match(editHtml, /habit-archive-btn/);
    assert.match(editHtml, /habit-delete-btn/);
  });

  it('5. enforces AnkiImageLightbox Escape precedence inside AnkiCardEditor', () => {
    assert.equal(resolveEditorEscapeAction(true, false), 'close-lightbox');
    assert.equal(resolveEditorEscapeAction(true, true), 'close-lightbox');
    assert.equal(resolveEditorEscapeAction(false, true), 'ignore');
    assert.equal(resolveEditorEscapeAction(false, false), 'close-editor');
  });

  it('6. preserves متبقية اليوم / مجدولة اليوم counts and filtered rows when viewing a past week', () => {
    const data = makeSeedWithSmleAndFreeze();
    const pastWeekStats = computeElapsedWeekStats(
      data.habits,
      data.logs,
      '2026-12-13',
      TODAY,
      data.excuses
    );

    const html = renderToStaticMarkup(
      <HabitMatrixBoard
        habits={data.habits}
        archivedCount={0}
        weekStats={pastWeekStats}
        currentWeekStats={data.stats}
        logs={data.logs}
        excuses={data.excuses}
        logNotes={data.logNotes}
        dayNotes={data.dayNotes}
        todayKey={TODAY}
        linkedSmleHabitId={SMLE_LINKED_HABIT_ID}
        smleProgress={{ done: 0, goal: 2 }}
        filterTab="pending"
        searchQuery=""
        sortMode="priority"
        onFilterChange={() => {}}
        onSearchChange={() => {}}
        onSortChange={() => {}}
        onToggleDay={() => {}}
        onInspectDay={() => {}}
        onEditHabit={() => {}}
        onOpenNewHabit={() => {}}
        onOpenSmle={() => {}}
      />
    );

    // Filter tabs reflect TODAY's counts from currentWeekStats, NOT 0 from pastWeekStats
    assert.match(html, /data-testid="matrix-filter-pending"[^>]*>.*?متبقية اليوم.*?2/s);
    assert.match(html, /data-testid="matrix-filter-today"[^>]*>.*?مجدولة اليوم.*?4/s);
    // Rows for pending habits are still rendered instead of showing an empty filter state
    assert.match(html, /data-testid="habit-row-seed_no_sugar"/);
    assert.match(html, new RegExp(`data-testid="habit-row-${SMLE_LINKED_HABIT_ID}"`));
    assert.doesNotMatch(html, /data-testid="matrix-empty-filter"/);
  });

  it('7. renders every_n_days input as editable string value inside HabitDrawer', () => {
    const data = makeSeedWithSmleAndFreeze();
    const everyNHabit: Habit = {
      ...data.habits[0],
      id: 'every_3_test',
      cadenceType: 'every_n_days',
      intervalDays: 3,
    };

    const html = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={everyNHabit}
        todayKey={TODAY}
        onClose={() => {}}
        onSave={async () => {}}
      />
    );
    assert.match(html, /data-testid="habit-interval-days-input"[^>]*value="3"/);
  });
});
