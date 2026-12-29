import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDayJournalDrafts, DayJournalEditor, type DayJournalSource } from './DayJournalEditor';
import { DayDetailDrawer } from './DayDetailDrawer.tsx';
import { HabitDrawer } from './HabitDrawer.tsx';
import { HabitFocusList } from './habits/HabitFocusList';
import { HabitHaloStrip } from './habits/HabitHaloStrip';
import { HabitsWorkspace } from './habits/HabitsWorkspace';
import { createDeterministicSmleSeed } from '../utils/smleSeedData';
import { buildSmlePreviewQueue } from '../utils/habitPresentation';
import { TimelineView } from './TimelineView.tsx';
import { resolveEditorEscapeAction } from './AnkiCardEditor.tsx';
import { computeElapsedWeekStats, getWeekStartKey, makeLogKey, validateHabitFormInput } from '../utils/habitEngine.ts';
import { createDeterministicSeedData } from '../utils/seedData.ts';
import { Habit, HABIT_CONSTRAINTS, HABIT_PALETTE } from '../types/habit.ts';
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

const noop = () => {};
const journalSource = (overrides: Partial<DayJournalSource> = {}): DayJournalSource => ({
  scope: 'local', ready: true, notes: {}, drafts: createDayJournalDrafts(), save: async () => ({ ok: true }), ...overrides,
});

it('samples the least-used active palette colors on create and keeps the saved color on edit', (t) => {
  const { habits: [sample] } = makeSeedWithSmleAndFreeze();
  const palette = HABIT_PALETTE.map(({ hex }) => hex);
  const habits = palette.flatMap((color, index) => [
    { ...sample, id: 'active-' + index, startDate: TODAY, endDate: '', archived: false,
      color: color.toLowerCase() },
    { ...sample, id: 'other-' + index, startDate: TODAY, endDate: '', color, archived: index < 2 },
  ]);
  const random = t.mock.method(Math, 'random', () => 0.99);
  const render = (editingHabit: Habit | null, existing = habits) => renderToStaticMarkup(
    <HabitDrawer open editingHabit={editingHabit} habits={existing} todayKey={TODAY}
      onClose={noop} onSave={async () => {}} />,
  );
  assert.match(render(null), new RegExp('--eq-h-color:' + palette[1]));
  random.mock.mockImplementation(() => 0);
  assert.match(render(null, habits.filter(habit => habit.color.toLowerCase() !== palette[3].toLowerCase())),
    new RegExp('--eq-h-color:' + palette[3]));
  const samples = random.mock.callCount();
  assert.match(render(habits[3]), new RegExp('--eq-h-color:' + palette[1]));
  assert.equal(random.mock.callCount(), samples);
});

it('keeps the day drawer Freeze button in the action slot after completion', () => {
  const { habits: [habit] } = makeSeedWithSmleAndFreeze();
  const render = (done: boolean) => renderToStaticMarkup(
    <DayDetailDrawer dateKey={TODAY} todayKey={TODAY}
      habits={[{ ...habit, cadenceType: 'daily', startDate: TODAY, endDate: '' }]}
      logs={{ [makeLogKey(habit.id, TODAY)]: done }} excuses={{}} logNotes={{}} journal={journalSource()}
      onClose={noop} onToggleDay={noop} onToggleExcused={noop} onSaveHabitLogNote={async () => {}} onEditHabit={noop} />,
  );
  assert.match(render(false), /day-drawer-freeze-[^"]+" data-slot-hidden="false"[^>]*>.*?<button[^>]*day-drawer-note-toggle-/s);
  assert.match(render(true), /day-drawer-freeze-[^"]+" disabled="" data-slot-hidden="true"[^>]*>.*?<button[^>]*day-drawer-note-toggle-/s);
});

describe('Phase 2 Open Book Habits', () => {
  it('renders seven folder tabs, the selected folio, elapsed adherence, SMLE trigger and upcoming inset', () => {
    const { habits, logs, excuses, stats } = makeSeedWithSmleAndFreeze();
    const lectures = createDeterministicSmleSeed(TODAY).lectures;
    const upcoming = { ...habits[0], id: 'test-upcoming', startDate: '2027-01-01', title: 'عادة قادمة للاختبار' };
    const html = renderToStaticMarkup(
      <HabitsWorkspace habits={[...habits, upcoming]} archiveCount={2} logs={logs} excuses={excuses} today={TODAY}
        journal={journalSource({ notes: { [TODAY]: 'ملاحظة الاختبار' } })}
        linkedSmleId={SMLE_LINKED_HABIT_ID} smle={buildSmlePreviewQueue(lectures, TODAY, 1, 3)}
        onToggle={noop} onInspect={noop} onEdit={noop} onAdd={noop} onArchive={noop} onLaunchSmle={noop} />,
    );
    assert.equal((html.match(/role="tab"/g) ?? []).length, 7);
    assert.match(html, /id="eq-h-tab-2026-12-25"[^>]*aria-selected="true"/);
    assert.match(html, /role="tabpanel" aria-labelledby="eq-h-tab-2026-12-25"/);
    assert.match(html, new RegExp('data-testid="habit-week-adherence"[^>]*>.*?' + stats.elapsedPercentage + '%'));
    assert.match(html, /data-testid="habit-day-ribbon"/);
    assert.match(html, /data-testid="habit-day-folio"[^>]*aria-label="ملخص الجمعة"/);
    assert.match(html, /ملاحظة الاختبار/);
    assert.match(html, /تفاصيل اليوم/);
    assert.match(html, /data-testid="habit-smle-queue"[^>]*>(?:(?!<\/button>).)*التالي:.*?1\/3/s);
    assert.doesNotMatch(html, /#09/);
    assert.doesNotMatch(html, /type="checkbox"/);
    assert.match(html, /data-testid="upcoming-habit-test-upcoming"/);
    assert.doesNotMatch(html, /data-testid="habit-row-test-upcoming"/);
    assert.match(html, /تصفية العادات.*ترتيب العادات.*الأرشيف/s);
    assert.match(html, /id="eq-h-tab-2026-12-26"[\s\S]*?<span class="eq-h-spectrum"[^>]*>(?:<i data-status="upcoming"[^>]*><\/i>)+<\/span>/);
    assert.match(html, /id="eq-h-tab-2026-12-25"[\s\S]*?<i data-status="completed"/);
    assert.match(html, /id="eq-h-tab-2026-12-25"[\s\S]*?<i data-status="due_today"/);
  });

  it('shows dashed bridges, the selected quiet rest square, disabled future cells, and quit shields', () => {
    const { habits } = makeSeedWithSmleAndFreeze();
    const habit: Habit = {
      ...habits[0], id: 'quit', habitType: 'quit', cadenceType: 'specific_days',
      weekdays: [0, 2, 4, 6], startDate: '2026-12-20', endDate: '',
    };
    const logs = { 'quit_2026-12-20': true, 'quit_2026-12-22': true, 'quit_2026-12-26': true };
    const week = computeElapsedWeekStats([habit], logs, getWeekStartKey(TODAY), TODAY, { 'quit_2026-12-24': true });
    const html = renderToStaticMarkup(<HabitHaloStrip habit={habit} week={week} selected="2026-12-21" onToggle={noop} />);
    assert.match(html, /data-testid="habit-cell-quit-2026-12-21"[^>]*data-status="rest"[^>]*data-selected="true"[^>]*data-bridged-rest="true"/);
    assert.match(html, /eq-h-halo-before skip/);
    assert.match(html, /eq-h-done-glyph[^>]*>.*?M12 2\.75/s);
    assert.match(html, /disabled="" data-testid="habit-cell-quit-2026-12-26" data-status="upcoming"/);
    assert.match(html, /data-status="excused"/);
    assert.match(html, />100%<\/bdi>/);
  });

  it('enables many-mode from nine active habits and leaves archived habits out of the workspace', () => {
    const { habits } = makeSeedWithSmleAndFreeze();
    const active = Array.from({ length: 9 }, (_, index) => ({
      ...habits[0], id: 'active-' + index, startDate: TODAY, endDate: '', order: index,
    }));
    const html = renderToStaticMarkup(
      <HabitsWorkspace habits={[...active, { ...active[0], id: 'archive', archived: true }]} archiveCount={1}
        logs={{}} excuses={{}} today={TODAY} journal={journalSource()} linkedSmleId={SMLE_LINKED_HABIT_ID}
        smle={buildSmlePreviewQueue([], TODAY, 0, 3)} onToggle={noop} onInspect={noop}
        onEdit={noop} onAdd={noop} onArchive={noop} onLaunchSmle={noop} />,
    );
    assert.match(html, /data-many="true"/);
    assert.match(html, /عرض 9 من 9 عادة/);
    assert.doesNotMatch(html, /habit-row-archive/);
  });

  it('renders Focus for scheduled habits including the quit shield and excludes future habits', () => {
    const { habits } = makeSeedWithSmleAndFreeze();
    const base = { ...habits[0], startDate: TODAY, endDate: '', cadenceType: 'daily' } as const;
    const quit = { ...base, id: 'quit', habitType: 'quit' } as const;
    const html = renderToStaticMarkup(<HabitFocusList
      habits={[base, quit, { ...base, id: 'future', startDate: '2026-12-26' }]}
      logs={{ [makeLogKey(quit.id, TODAY)]: true }} excuses={{}} today={TODAY}
      onClose={noop} onToggle={noop} />);
    assert.match(html, /أنجزت 1 من 2 عادات/);
    assert.match(html, /data-testid="habit-toggle-quit"[^>]*aria-pressed="true".*?M12 2\.75/s);
    assert.doesNotMatch(html, /habit-toggle-future/);
    assert.match(html, /data-testid="focus-mode-exit"/);
  });

  it('keeps an initial journal read-only before auth and invokes no saves during rendering', () => {
    let writes = 0;
    const html = renderToStaticMarkup(<DayJournalEditor dateKey={TODAY}
      source={journalSource({ scope: null, ready: false, save: async () => { writes++; return { ok: true }; } })} />);
    assert.match(html, /textarea[^>]*disabled=""/);
    assert.match(html, /جارٍ تحميل المذكرة/);
    assert.equal(writes, 0);
  });

  it('isolates dates and accounts, retains rejected text, and lets the user retry', async () => {
    const { drafts } = journalSource();
    const here = JSON.stringify(['cloud:uid1', TODAY]);
    const otherDate = JSON.stringify(['cloud:uid1', '2026-12-24']);
    const otherUser = JSON.stringify(['cloud:uid2', TODAY]);
    await drafts.save(here, async () => { assert.fail('clean journal must not save'); });
    drafts.edit(here, ' my note ');
    drafts.acknowledge(here, 'incoming snapshot');
    await drafts.save(here, async note => {
      assert.equal(note, 'my note');
      return { ok: false, error: 'permission denied' };
    });
    assert.deepEqual(drafts.get(here), { text: ' my note ', status: 'failed', error: 'permission denied' });
    assert.equal(drafts.get(otherDate), undefined);
    assert.equal(drafts.get(otherUser), undefined);
    await drafts.save(here, async () => ({ ok: true }));
    drafts.acknowledge(here, 'incoming snapshot');
    assert.equal(drafts.get(here)?.text, ' my note ');
    drafts.acknowledge(here, 'my note');
    assert.equal(drafts.get(here)?.status, 'saved');
    drafts.normalize(here, 'my note');
    assert.equal(drafts.get(here)?.status, 'clean');
  });

  it('keeps newer typing and serializes saves while a previous journal write is in flight', async () => {
    const { drafts } = journalSource();
    let finish!: () => void;
    const hold = new Promise<void>(resolve => { finish = resolve; });
    drafts.edit(TODAY, 'first');
    const saving = drafts.save(TODAY, async () => { await hold; return { ok: true }; });
    drafts.edit(TODAY, 'second');
    await drafts.save(TODAY, async () => { assert.fail('already saving'); });
    finish();
    await saving;
    assert.deepEqual(drafts.get(TODAY), { text: 'second', status: 'dirty' });
  });

  it('locks DayJournalEditor as readOnly during signed-in cloud hydration and shows cloud notes when ready', () => {
    const pendingHtml = renderToStaticMarkup(
      <DayJournalEditor
        dateKey={TODAY}
        source={journalSource({ scope: 'cloud:uid1', ready: false, notes: {} })}
      />,
    );
    assert.match(pendingHtml, /<textarea[^>]*readOnly=""/);
    assert.match(pendingHtml, /placeholder="جارٍ تحميل المذكرة…"/);
    assert.match(pendingHtml, /جارٍ تحميل المذكرة…/);
    assert.doesNotMatch(pendingHtml, /<textarea[^>]*disabled=""/);

    const readyHtml = renderToStaticMarkup(
      <DayJournalEditor
        dateKey={TODAY}
        source={journalSource({ scope: 'cloud:uid1', ready: true, notes: { [TODAY]: 'مذكرة سحابية محفوظة' } })}
      />,
    );
    assert.doesNotMatch(readyHtml, /readOnly=""/);
    assert.match(readyHtml, /مذكرة سحابية محفوظة/);
    assert.match(readyHtml, /placeholder="ماذا لاحظت اليوم؟"/);

    const editorSrc = readFileSync(resolve('src/components/DayJournalEditor.tsx'), 'utf8');
    assert.ok(editorSrc.includes('readOnly={!ready}'));
    assert.ok(editorSrc.includes('if (ready) drafts.edit(keyId, event.target.value)'));
  });
});

describe('Habits Drawer regression tests', () => {
  it('renders DayDetailDrawer with grouped habits, freeze/update actions, and auto-expanded journal accordion', () => {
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
        journal={journalSource({ notes: { [TODAY]: 'يوم منتج جداً' } })}
        onClose={noop}
        onToggleDay={noop}
        onToggleExcused={noop}
        onSaveHabitLogNote={async () => {}}
        onEditHabit={noop}
      />,
    );

    assert.match(htmlWithNote, /الجمعة \/ 25 ديسمبر 2026/);
    assert.match(htmlWithNote, /المجدولة اليوم \(4\)/);
    assert.doesNotMatch(htmlWithNote, /المنجزة والمجمدة/);
    assert.match(htmlWithNote, /مجمدة اليوم \(لا تكسر السلسلة\)/);
    assert.match(htmlWithNote, /قرأت فصلين/);
    assert.match(htmlWithNote, /في يوم راحة مجدول \(2\)/);
    assert.match(htmlWithNote, /data-testid="day-journal-accordion" open=""/);
    assert.match(htmlWithNote, /يوم منتج جداً/);
    assert.match(htmlWithNote, /day-drawer-freeze-/);
    assert.match(htmlWithNote, /day-drawer-edit-/);

    const htmlNoNote = renderToStaticMarkup(
      <DayDetailDrawer
        dateKey={TODAY}
        todayKey={TODAY}
        habits={data.habits}
        logs={data.logs}
        excuses={{}}
        logNotes={{}}
        journal={journalSource({ notes: {} })}
        onClose={noop}
        onToggleDay={noop}
        onToggleExcused={noop}
        onSaveHabitLogNote={async () => {}}
      />,
    );
    assert.doesNotMatch(htmlNoNote, /data-testid="day-journal-accordion" open=""/);
  });

  it('renders streamlined HabitDrawer with live preview at top, 3 collapsed accordions, and Edit archive/delete actions', () => {
    const data = makeSeedWithSmleAndFreeze();

    const addHtml = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={null}
        todayKey={TODAY}
        onClose={noop}
        onSave={async () => {}}
        onArchive={async () => {}}
        onDelete={async () => {}}
      />,
    );

    assert.ok(
      addHtml.indexOf('habit-live-preview') < addHtml.indexOf('habit-type-build'),
      'Live preview must be pinned above type toggle',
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
        onClose={noop}
        onSave={async () => {}}
        onArchive={async () => {}}
        onDelete={async () => {}}
      />,
    );
    assert.match(editHtml, /تعديل العادة/);
    assert.match(editHtml, /الذهاب للنادي الرياضي/);
    assert.match(editHtml, /🔔 17:30/);
    assert.match(editHtml, /حفظ التعديلات/);
    assert.match(editHtml, /habit-archive-btn/);
    assert.match(editHtml, /habit-delete-btn/);

    const drawerSrc = readFileSync(resolve('src/components/HabitDrawer.tsx'), 'utf8');
    assert.ok(drawerSrc.includes('habit-delete-confirm-btn'));
    assert.ok(drawerSrc.includes('تأكيد الحذف'));
  });

  it('renders every_n_days input as editable string value inside HabitDrawer', () => {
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
        onClose={noop}
        onSave={async () => {}}
      />,
    );
    assert.match(html, /data-testid="habit-interval-days-input"[^>]*value="3"/);
  });

  it('defaults new Quit habits to valid hex color #0F8A5F and surfaces color errors visibly', () => {
    assert.equal(HABIT_PALETTE[2].hex, '#0F8A5F');
    assert.match(HABIT_PALETTE[2].hex, HABIT_CONSTRAINTS.colorPattern);

    const validationErrors = validateHabitFormInput({
      title: 'قطع السكر المضاف',
      note: '',
      habitType: 'quit',
      icon: 'shield-check',
      color: HABIT_PALETTE[2].hex,
      cadenceType: 'daily',
      everyOtherOffset: 0,
      weekdays: [0, 2, 4, 6],
      intervalDays: 2,
      durationType: 'infinite',
      startDate: TODAY,
      endDate: '',
      reminderTime: '',
    });
    assert.deepEqual(validationErrors, {});

    const drawerSrc = readFileSync(resolve('src/components/HabitDrawer.tsx'), 'utf8');
    assert.ok(!drawerSrc.includes("'var(--eq-success)'"));
    assert.match(drawerSrc, /DEFAULT_QUIT_COLOR = '#0F8A5F'/);
    assert.ok(drawerSrc.includes('errors.color'));
    assert.ok(drawerSrc.includes('data-testid="habit-color-error"'));
  });

  it('removes امتناع from HabitDrawer UI and renders clean single-chevron icon accordions', () => {
    const data = makeSeedWithSmleAndFreeze();

    const addHtml = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={null}
        todayKey={TODAY}
        onClose={noop}
        onSave={async () => {}}
      />,
    );
    assert.match(addHtml, /data-testid="habit-type-quit"[^>]*>.*?<span>قطع عادة<\/span>/s);
    assert.doesNotMatch(addHtml, /امتناع/);

    const editHabit: Habit = {
      ...data.habits[0],
      reminderTime: '08:15',
      note: 'ملاحظة مهمة',
      durationType: 'week',
      endDate: '2026-12-31',
    };
    const editHtml = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={editHabit}
        todayKey={TODAY}
        onClose={noop}
        onSave={async () => {}}
      />,
    );
    assert.doesNotMatch(editHtml, /امتناع/);

    for (const accId of ['habit-acc-duration', 'habit-acc-reminder', 'habit-acc-note']) {
      const match = editHtml.match(new RegExp(`data-testid="${accId}"[^>]*>\\s*<summary[^>]*>([\\s\\S]*?)<\\/summary>`));
      assert.ok(match, `Missing summary for ${accId}`);
      const summaryHtml = match[1];
      assert.equal((summaryHtml.match(/eq-h-opt-acc-chevron/g) ?? []).length, 1, `${accId} must have one chevron`);
      assert.equal((summaryHtml.match(/eq-h-opt-acc-icon/g) ?? []).length, 1, `${accId} must have one leading icon`);
      assert.equal((summaryHtml.match(/eq-h-opt-acc-title/g) ?? []).length, 1, `${accId} must have a separate title slot`);
      assert.equal((summaryHtml.match(/eq-h-opt-acc-value/g) ?? []).length, 1, `${accId} must have a separate summary slot`);
      assert.doesNotMatch(summaryHtml, /[◄▾📅🔔📝]/, `${accId} summary must not use raw arrows or OS emojis`);
    }

    const reminderSummaryMatch = editHtml.match(/data-testid="habit-reminder-summary"[^>]*>([\s\S]*?)<\/span>/);
    assert.ok(reminderSummaryMatch, 'Missing reminder summary');
    assert.match(reminderSummaryMatch[1], /08:15/);
    assert.doesNotMatch(reminderSummaryMatch[1], /[🔔▾]/);

    const addReminderSummaryMatch = addHtml.match(/data-testid="habit-reminder-summary"[^>]*>([\s\S]*?)<\/span>/);
    assert.ok(addReminderSummaryMatch, 'Missing add reminder summary');
    assert.match(addReminderSummaryMatch[1], /اختياري/);
    assert.doesNotMatch(addReminderSummaryMatch[1], /[🔔▾]/);
  });

  it('renders 4-option cadence segmented control and locks/unlocks weekday strip cleanly', () => {
    const data = makeSeedWithSmleAndFreeze();

    const dailyHtml = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={null}
        todayKey={TODAY}
        onClose={noop}
        onSave={async () => {}}
      />,
    );
    assert.match(dailyHtml, /data-testid="habit-freq-daily"[^>]*aria-pressed="true"/);
    assert.match(dailyHtml, /data-testid="habit-freq-every_other_day"[^>]*aria-pressed="false"/);
    assert.match(dailyHtml, /data-testid="habit-freq-specific_days"[^>]*aria-pressed="false"/);
    assert.match(dailyHtml, /data-testid="habit-freq-every_n_days"[^>]*aria-pressed="false"/);
    assert.match(dailyHtml, /class="eq-h-day-pickers"[^>]*data-locked="true"/);
    assert.match(dailyHtml, /مفعّلة يومياً — اضغط على أي يوم لتخصيص أيام محددة/);
    for (let i = 0; i < 7; i++) {
      assert.match(dailyHtml, new RegExp(`data-testid="habit-day-btn-${i}"[^>]*aria-pressed="true"`));
    }

    const specificHabit: Habit = {
      ...data.habits[0],
      id: 'specific_test',
      cadenceType: 'specific_days',
      weekdays: [0, 2, 4],
    };
    const specificHtml = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={specificHabit}
        todayKey={TODAY}
        onClose={noop}
        onSave={async () => {}}
      />,
    );
    assert.match(specificHtml, /data-testid="habit-freq-specific_days"[^>]*aria-pressed="true"/);
    assert.match(specificHtml, /class="eq-h-day-pickers"[^>]*data-locked="false"/);
    assert.doesNotMatch(specificHtml, /مفعّلة يومياً — اضغط على أي يوم لتخصيص أيام محددة/);
    for (const dayIdx of [0, 2, 4]) {
      assert.match(specificHtml, new RegExp(`data-testid="habit-day-btn-${dayIdx}"[^>]*aria-pressed="true"`));
    }
    for (const dayIdx of [1, 3, 5, 6]) {
      assert.match(specificHtml, new RegExp(`data-testid="habit-day-btn-${dayIdx}"[^>]*aria-pressed="false"`));
    }

    const altHabit: Habit = {
      ...data.habits[0],
      id: 'alt_test',
      cadenceType: 'every_other_day',
      everyOtherOffset: 1,
    };
    const altHtml = renderToStaticMarkup(
      <HabitDrawer
        open
        editingHabit={altHabit}
        todayKey={TODAY}
        onClose={noop}
        onSave={async () => {}}
      />,
    );
    assert.match(altHtml, /data-testid="habit-freq-every_other_day"[^>]*aria-pressed="true"/);
    assert.match(altHtml, /إثنين · أربعاء · جمعة/);
    assert.match(altHtml, /class="eq-h-day-pickers"[^>]*data-locked="false"/);
  });

  it('keeps the sticky Habits subbar tied to the active workspace scroller', () => {
    const workspace = readFileSync(resolve('src/components/habits/HabitsWorkspace.tsx'), 'utf8');
    assert.match(workspace, /closest\('\.eq-main'\)/);
    assert.match(workspace, /scroller\.scrollTop > 4/);
    assert.match(workspace, /scroller\.addEventListener\('scroll',/);

    const habitsCss = readFileSync(resolve('src/styles/eqaa-habits.css'), 'utf8');
    assert.match(habitsCss, /\.eq-h-subbar\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/);
    assert.match(habitsCss, /\.eq-h-subbar\[data-stuck="true"\]/);
    assert.match(habitsCss, /\.eq-h-opt-acc-summary::-webkit-details-marker\s*\{\s*display:\s*none;\s*\}/);
    assert.match(habitsCss, /grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(habitsCss, /@media\s*\(max-width:\s*420px\)[\s\S]*?repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  });
});

describe('Existing overlay Escape precedence', () => {
  it('enforces AnkiImageLightbox Escape precedence inside AnkiCardEditor', () => {
    assert.equal(resolveEditorEscapeAction(true, false), 'close-lightbox');
    assert.equal(resolveEditorEscapeAction(true, true), 'close-lightbox');
    assert.equal(resolveEditorEscapeAction(false, true), 'ignore');
    assert.equal(resolveEditorEscapeAction(false, false), 'close-editor');
  });
});

const monthTimelineProps = {
  todayKey: TODAY, excuses: {}, archivedHabits: [], archiveOpen: false,
  journal: journalSource(),
  onArchiveOpenChange: noop, onEdit: noop, onArchive: noop,
  onRestoreArchived: noop, onDeleteArchived: noop, onInspectDay: noop,
};

describe('Timeline monthly adherence', () => {
  it('renders an empty month and preserves real adherence, excuses, and future dates', () => {
    const empty = renderToStaticMarkup(<TimelineView {...monthTimelineProps} habits={[]} logs={{}} />);
    assert.match(empty, /ملخص الشهر/);
    assert.match(empty, /role="progressbar"[^>]+aria-valuenow="0"/);
    assert.match(empty, /لا توجد مهام مستحقة في هذا الشهر/);
    assert.match(empty, /class="eq-tl-day" data-state="empty"/);
    assert.match(empty, /خريطة الالتزام اليومية/);
    assert.doesNotMatch(empty, /NaN/);

    const { habits } = makeSeedWithSmleAndFreeze();
    const habit = { ...habits[0], startDate: '2026-12-23', cadenceType: 'daily' } as const;
    const html = renderToStaticMarkup(<TimelineView {...monthTimelineProps} habits={[habit]}
      logs={{ [makeLogKey(habit.id, TODAY)]: true }}
      excuses={{ [makeLogKey(habit.id, '2026-12-24')]: true }} />);
    assert.match(html, /aria-valuenow="50"/);
    assert.match(html, /data-state="done" data-date="2026-12-25"/);
    assert.match(html, /data-state="excused" data-date="2026-12-24"/);
    assert.match(html, /data-state="missed" data-date="2026-12-23"/);
    assert.match(html, /data-state="future" data-date="2026-12-26"/);
  });

  it('caps أقوى سلاسل الالتزام to the top 4 habits sorted by current streak then best streak', () => {
    const { habits } = makeSeedWithSmleAndFreeze();
    const base: Habit = { ...habits[0], cadenceType: 'daily', startDate: '2026-12-01' };
    const sixHabits: Habit[] = [
      { ...base, id: 'h1', title: 'Habit One' },
      { ...base, id: 'h2', title: 'Habit Two' },
      { ...base, id: 'h3', title: 'Habit Three' },
      { ...base, id: 'h4', title: 'Habit Four' },
      { ...base, id: 'h5', title: 'Habit Five' },
      { ...base, id: 'h6', title: 'Habit Six' },
    ];
    const streakLogs: Record<string, boolean> = {};
    const addDaysBack = (id: string, count: number, offset = 0) => {
      for (let i = 0; i < count; i++) {
        const day = 25 - offset - i;
        streakLogs[makeLogKey(id, `2026-12-${String(day).padStart(2, '0')}`)] = true;
      }
    };
    addDaysBack('h1', 1); // current 1, longest 1
    addDaysBack('h2', 6); // current 6, longest 6
    addDaysBack('h3', 3); // current 3, longest 3
    addDaysBack('h4', 5); // current 5, longest 5
    addDaysBack('h5', 2); // current 2, longest 2
    addDaysBack('h5', 8, 5); // extra older streak so longest is higher while current stays 2
    addDaysBack('h6', 4); // current 4, longest 4

    const html = renderToStaticMarkup(
      <TimelineView
        {...monthTimelineProps}
        habits={sixHabits}
        logs={streakLogs}
        excuses={{}}
        todayKey={TODAY}
        onInspectDay={() => {}}
      />
    );
    const streakMatches = [...html.matchAll(/class="eq-tl-rank"[\s\S]*?<span class="eq-tl-identity">[\s\S]*?<\/svg><\/span><bdi dir="auto">([^<]+)<\/bdi>/g)].map(m => m[1]);
    assert.equal(streakMatches.length, 4);
    assert.deepEqual(streakMatches, ['Habit Two', 'Habit Four', 'Habit Six', 'Habit Three']);
  });
});
