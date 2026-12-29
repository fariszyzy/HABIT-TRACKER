import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Habit } from '../types/habit';
import { makeLogKey } from '../utils/habitEngine';
import { computeYearAnalytics } from '../utils/yearAnalytics';
import { createDayJournalDrafts, type DayJournalSource } from './DayJournalEditor';
import { TimelineView } from './TimelineView';
import { JournalLog } from './timeline/JournalLog';
import { YearOverview } from './timeline/YearOverview';

const todayKey = '2026-02-02';
const habit: Habit = {
  id: 'read', title: 'قراءة هادئة', note: '', habitType: 'build', icon: 'book', color: '#2557D6',
  cadenceType: 'daily', everyOtherOffset: 0, weekdays: [], intervalDays: 2,
  durationType: 'infinite', startDate: '2026-02-01', endDate: '', reminderTime: '', archived: false, order: 0,
};
const ongoing = habit;
const active = { ...habit, id: 'active', title: 'تحدٍ نشط', durationType: 'custom' as const, endDate: '2026-02-10' };
const upcoming = { ...active, id: 'upcoming', title: 'مشروع قادم', startDate: '2026-02-04' };
const finished = { ...active, id: 'finished', title: 'تحدٍ منتهٍ', startDate: '2026-01-01', endDate: '2026-01-02' };
const archived = { ...habit, id: 'archived', title: 'عادة مؤرشفة', archived: true };
const logs = { [makeLogKey(habit.id, '2026-02-01')]: true };
const noAction = () => {};

function journal(overrides: Partial<DayJournalSource> = {}): DayJournalSource {
  return { ready: true, scope: 'local', notes: {}, drafts: createDayJournalDrafts(),
    save: async () => ({ ok: true }), ...overrides };
}

test('Timeline exposes three tabs with a bounded current month and all spine and archive groups', () => {
  const html = renderToStaticMarkup(<TimelineView habits={[ongoing, active, upcoming, finished]} archivedHabits={[archived]}
    {...{ todayKey, logs }} excuses={{}} journal={journal()} archiveOpen onArchiveOpenChange={noAction} onEdit={noAction}
    onArchive={noAction} onRestoreArchived={noAction} onDeleteArchived={noAction} onInspectDay={noAction} />);
  assert.equal([...html.matchAll(/role="tab"/g)].length, 3);
  assert.match(html, /aria-selected="true"[^>]*>.*?الشهر والمسار/);
  assert.match(html, /سجل المذكرات/);
  assert.match(html, /نظرة سنوية.*2026/);
  assert.match(html, /aria-label="الشهر القادم" disabled/);
  assert.match(html, /aria-label="ملخص الشهر"/);
  assert.match(html, /عادات مؤقتة نشطة الآن.*تحدٍ نشط.*اليوم.*مشروع قادم/s);
  assert.match(html, /<details[^>]*>.*عادات مستمرة بلا نهاية.*قراءة هادئة/s);
  assert.match(html, /timeline-archive-drawer.*تحدٍ منتهٍ.*أرشفة.*عادة مؤرشفة.*استعادة.*حذف/s);
  assert.doesNotMatch(html, /حذف نهائي/);
});

test('Year Overview displays real scores, a full tapestry, and reachable month pillar buttons', () => {
  const analytics = computeYearAnalytics(2026, [habit], logs, {}, todayKey);
  const html = renderToStaticMarkup(<YearOverview {...{ analytics, todayKey }} onInspectDay={noAction} onSelectMonth={noAction} />);
  assert.match(html, /data-testid="timeline-year-completions">1</);
  assert.match(html, /365 يومًا/);
  assert.equal([...html.matchAll(/class="eq-tl-tapestry-cell"/g)].length, 365);
  assert.equal([...html.matchAll(/class="eq-tl-pillar"/g)].length, 12);
  assert.match(html, /data-date="2026-02-01" data-level="4"/);
  assert.match(html, /data-date="2026-02-03" data-level="0" data-state="future"/);
  assert.match(html, /data-date="2026-02-02"[^>]*aria-current="date"/);
  assert.match(html, /disabled="" aria-label="مارس 2026/);
  assert.match(html, /الأقوى/);
  assert.doesNotMatch(html, /2,240|320 لتر|64 جلسة|\+77/);
});

test('Journal hides unhydrated snapshots and renders actual synced scores and completion dots', () => {
  const source = journal({ ready: false, scope: null, notes: { '2026-02-01': 'مذكرة خاصة' } });
  const render = (state: DayJournalSource) => renderToStaticMarkup(<JournalLog source={state} habits={[habit]} {...{ logs, todayKey }}
    monthKey="2026-02" excuses={{}} onInspectDay={noAction} />);
  assert.doesNotMatch(render(source), /مذكرة خاصة/);
  assert.match(render(source), /جارٍ تحميل المذكرة/);
  assert.match(render(source), /textarea[^>]+disabled/);
  const hydrated = render({ ...source, ready: true, scope: 'local' });
  assert.match(hydrated, /مذكرة خاصة/);
  assert.match(hydrated, /--eq-tl-habit-color:#2557D6/);
  assert.match(hydrated, />1\/1<\/bdi>/);
});

test('Timeline journal uses the account/date draft for rejected saves and retries', async () => {
  const notes: Record<string, string> = {};
  const source = journal({ notes });
  const draftKey = JSON.stringify([source.scope, todayKey]);
  source.drafts.edit(draftKey, 'مسودة قابلة للاستعادة');
  await source.drafts.save(draftKey, async () => ({ ok: false, error: 'تعذّر الحفظ' }));
  assert.deepEqual(source.drafts.get(draftKey), { text: 'مسودة قابلة للاستعادة', status: 'failed', error: 'تعذّر الحفظ' });
  await source.drafts.save(draftKey, async text => {
    notes[todayKey] = text;
    return { ok: true };
  });
  assert.equal(notes[todayKey], 'مسودة قابلة للاستعادة');
  source.drafts.acknowledge(draftKey, notes[todayKey]);
  assert.equal(source.drafts.get(draftKey)?.status, 'clean');
});

test('Month Folio, Spine, and Journal scope different habit colors to their own entries', () => {
  const teal = { ...active, color: '#0B7A8A' };
  const bothLogs = { ...logs, [makeLogKey(teal.id, '2026-02-01')]: true, [makeLogKey(teal.id, todayKey)]: true };
  const source = journal({ notes: { '2026-02-01': 'مذكرة' } });
  const habits = [ongoing, teal];
  const html = renderToStaticMarkup(<TimelineView {...{ habits, todayKey }} archivedHabits={[]} logs={bothLogs}
    excuses={{}} journal={source} archiveOpen={false} onArchiveOpenChange={noAction} onEdit={noAction}
    onArchive={noAction} onRestoreArchived={noAction} onDeleteArchived={noAction} onInspectDay={noAction} />);
  assert.match(html, /class="eq-tl-spine-card"[^>]+--eq-tl-habit-color:#0B7A8A/);
  assert.match(html, /class="eq-tl-rank"[^>]+--eq-tl-habit-color:#0B7A8A/);
  assert.doesNotMatch(html, /class="eq-tl-(?:archive-link|folio-head)"[^>]+--eq-tl-habit-color/);
  const journalHtml = renderToStaticMarkup(<JournalLog {...{ habits, source, todayKey }} logs={bothLogs}
    excuses={{}} monthKey="2026-02" onInspectDay={noAction} />);
  assert.match(journalHtml, /role="img"[^>]+--eq-tl-habit-color:#2557D6/);
  assert.match(journalHtml, /role="img"[^>]+--eq-tl-habit-color:#0B7A8A/);
});
