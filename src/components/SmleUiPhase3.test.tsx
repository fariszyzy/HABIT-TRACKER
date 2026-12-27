import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  filterSmleQueue,
  formatExamCountdownParts,
  getSmleStatusCounts,
  groupSmleQueue,
} from '../utils/smlePresentation';
import { SmleView, type SmleViewProps } from './SmleView.tsx';
import { SmleRatingChoices, SmleRetrievalModal } from './SmleRetrievalModal';
import { createSmleNoteDrafts, smleNoteKey } from './smle/smleNoteDrafts';
import {
  analyzeBulkLectureLines,
  parseBulkLectureLines,
  SMLE_BULK_CAP,
  SmleLectureDrawer,
} from './SmleLectureDrawer.tsx';
import {
  clampRetentionSliderPct,
  formatMaxIntervalLabel,
  SmleSettingsDrawer,
} from './SmleSettingsDrawer.tsx';
import { createDefaultSmleSettings, createNewFsrsState, formatCompactInterval, previewFsrsRatings, sortLecturesByPriority } from '../lib/fsrs.ts';
import { createDeterministicSmleSeed } from '../utils/smleSeedData.ts';
import type { LectureTopic } from '../types/smle.ts';

const TODAY = '2026-12-25';

function makeSmleViewProps(overrides: Partial<SmleViewProps> = {}): SmleViewProps {
  const seed = createDeterministicSmleSeed(TODAY);
  return {
    lectures: seed.lectures,
    settings: seed.settings,
    todayKey: TODAY,
    retrievedToday: 0,
    hasLinkedHabit: true,
    smleNotice: null,
    lectureAnkiMap: {},
    onOpenAnkiReview: () => {},
    onDismissNotice: () => {},
    onAddLecture: async (input) => ({
      id: 'new_1',
      ...input,
      fsrs: createNewFsrsState(TODAY),
      reviewHistory: [],
      createdAtKey: TODAY,
    }),
    onBulkAddLectures: async () => 0,
    onUpdateLecture: async () => {},
    onDeleteLecture: async () => {},
    onResetLectureSchedule: async () => {},
    onSubmitReview: async () => {},
    onUpdateSettings: async () => {},
    onEnsureLinkedHabit: async () => {},
    onExportBackup: () => '{}',
    onImportBackup: async () => 'ok',
    ...overrides,
  };
}

describe('Phase 3 SMLE Review UI overhaul', () => {
  it('1. renders compact header with goal progress & exam countdown and removes AnkiDailyCard widget', () => {
    const html = renderToStaticMarkup(
      <SmleView
        {...makeSmleViewProps({
          retrievedToday: 1,
          settings: {
            ...createDefaultSmleSettings(TODAY),
            dailyLectureGoal: 2,
            examDate: '2028-12-24',
          },
        })}
      />
    );

    assert.match(html, /class="eq-smle-subbar"/);
    assert.match(html, /class="eq-smle-tabs-grid".*class="eq-smle-book".*class="eq-smle-rail".*class="eq-smle-main".*class="eq-smle-folio"/s);
    assert.match(html, />مراجعة SMLE</);
    assert.match(html, /data-testid="smle-daily-progress"/);
    assert.match(html, /role="progressbar"[^>]*aria-valuemax="2"[^>]*aria-valuenow="1"/);
    assert.match(html, /stroke-dasharray="50 100"/);
    assert.match(html, /1 من 2 منجزة/);
    assert.match(html, /data-testid="smle-exam-countdown"/);
    assert.match(html, /متبقي/);
    assert.match(html, /730<\/bdi> <span>يوماً/);
    assert.match(html, /data-testid="smle-add-lecture-btn"/);
    assert.doesNotMatch(html, /data-testid="smle-settings-btn"/);

    // Ensure AnkiDailyCard ("بطاقات اليوم") and bulky old hero box are completely gone
    assert.doesNotMatch(html, /بطاقات اليوم/);
    assert.doesNotMatch(html, /AnkiDailyCard/);
    assert.doesNotMatch(html, /الاسترجاع المتباعد · SMLE/);
    assert.doesNotMatch(html, /smle-bulk-add-btn/);

    // Past & same-day exam date handling
    const todayExam = formatExamCountdownParts(TODAY, TODAY);
    assert.equal(todayExam.lead, 'موعد اختبار SMLE اليوم');
    const pastExam = formatExamCountdownParts(TODAY, '2026-12-20');
    assert.equal(pastExam.lead, 'مضى على موعد الاختبار');
    assert.equal(pastExam.strongText, '5 أيام');
  });

  it('2. filters accurately by status tabs, specialty pills, and search query', () => {
    const seed = createDeterministicSmleSeed(TODAY);
    const prioritized = sortLecturesByPriority(seed.lectures, TODAY);
    const counts = getSmleStatusCounts(prioritized);

    assert.equal(counts.all, 6);
    assert.equal(counts.ready, 3); // HF (63%), Pre-eclampsia (79%), DKA (81%)
    assert.equal(counts.new, 2);   // Peds Asthma, MDD
    assert.equal(counts.solid, 1); // Appendicitis (95%)

    const readyOnly = filterSmleQueue(prioritized, 'ready', null, '');
    assert.equal(readyOnly.length, 3);
    assert.ok(readyOnly.every((i) => i.decayBand === 'critical' || i.decayBand === 'fading'));

    const newOnly = filterSmleQueue(prioritized, 'new', null, '');
    assert.deepEqual(
      newOnly.map((i) => i.lecture.id).sort(),
      ['smle_mdd_ssri', 'smle_peds_asthma']
    );

    const solidOnly = filterSmleQueue(prioritized, 'solid', null, '');
    assert.deepEqual(
      solidOnly.map((i) => i.lecture.id),
      ['smle_appendicitis']
    );

    const imOnly = filterSmleQueue(prioritized, 'all', 'Internal Medicine', '');
    assert.equal(imOnly.length, 2);

    const notesSearch = filterSmleQueue(prioritized, 'all', null, 'mgso4');
    assert.equal(notesSearch.length, 1);
    assert.equal(notesSearch[0].lecture.id, 'smle_peds_asthma');

    const titleSpecSearch = filterSmleQueue(prioritized, 'all', null, 'magnesium sulfate');
    assert.equal(titleSpecSearch.length, 1);
    assert.equal(titleSpecSearch[0].lecture.id, 'smle_preeclampsia');

    // Verify rendered status tabs & specialty pills
    const html = renderToStaticMarkup(<SmleView {...makeSmleViewProps()} />);
    assert.match(html, /data-testid="smle-status-all"[^>]*>.*?الكل.*?6/s);
    assert.match(html, /data-testid="smle-status-ready"[^>]*>.*?جاهزة اليوم.*?3/s);
    assert.match(html, /data-testid="smle-status-new"[^>]*>.*?جديدة.*?2/s);
    assert.match(html, /data-testid="smle-status-solid"[^>]*>.*?راسخة.*?1/s);
    assert.match(html, /كل التخصصات/);
    assert.match(html, /data-testid="smle-spec-Internal Medicine"/);
  });

  it('3. groups priority queue with ascending retrievability, defaults to List view, and supports Grid view, safe links & Anki badges', () => {
    const seed = createDeterministicSmleSeed(TODAY);
    // Add a safe obsidian:// link and an unsafe javascript: link to verify link safety
    const lecturesWithLinks: LectureTopic[] = seed.lectures.map((l) =>
      l.id === 'smle_hf_mgmt'
        ? { ...l, resourceLink: 'obsidian://open?vault=SMLE&file=HF', fsrs: { ...l.fsrs, reps: 143 }, reviewHistory: [] }
        : l.id === 'smle_dka_protocol'
          ? { ...l, resourceLink: 'javascript:alert(1)' }
          : l
    );

    const prioritized = sortLecturesByPriority(lecturesWithLinks, TODAY);
    const groups = groupSmleQueue(prioritized);

    assert.deepEqual(
      groups.map((g) => g.key),
      ['ready', 'new', 'solid']
    );
    assert.equal(groups[0].title, 'جاهزة للاسترجاع اليوم');
    assert.equal(groups[0].subtitle, 'مرتّبة من الأكثر تلاشياً');
    // Ascending retrievability inside ready group: HF < Pre-eclampsia < DKA
    assert.deepEqual(
      groups[0].items.map((i) => i.lecture.id),
      ['smle_hf_mgmt', 'smle_preeclampsia', 'smle_dka_protocol']
    );
    const rets = groups[0].items.map((i) => i.retrievabilityPct ?? 0);
    assert.ok(rets[0] <= rets[1] && rets[1] <= rets[2]);

    assert.equal(groups[1].title, 'محاضرات جديدة');
    assert.equal(groups[2].title, 'محاضرات راسخة');

    // Empty group omission check
    const onlyNewGroups = groupSmleQueue(filterSmleQueue(prioritized, 'new', null, ''));
    assert.deepEqual(
      onlyNewGroups.map((g) => g.key),
      ['new']
    );

    // Default List view markup
    const listHtml = renderToStaticMarkup(
      <SmleView
        {...makeSmleViewProps({
          lectures: lecturesWithLinks,
          lectureAnkiMap: {
            smle_hf_mgmt: { dueCount: 4, lapseCount: 1, linkedCardCount: 12 },
          },
        })}
      />
    );
    assert.match(listHtml, /data-view-mode="list"/);
    assert.match(listHtml, /eq-smle-list/);
    assert.match(listHtml, /data-testid="smle-view-grid"/);
    assert.match(listHtml, /dir="ltr"/);
    assert.match(listHtml, /eq-smle-row-meta/);
    assert.match(listHtml, /role="img"[^>]*title="143 مراجعة"[^>]*>(?:<span class="eq-smle-pip" data-filled="true" aria-hidden="true"><\/span>){5}/);
    assert.match(listHtml, /data-testid="smle-inspector" data-lecture="smle_hf_mgmt".*?data-tone="danger".*?تلاشي عالٍ.*?143×.*?متأخرة/s);
    assert.match(listHtml, /استرجاع الآن/);
    assert.match(listHtml, /ابدأ الاسترجاع/);
    assert.match(listHtml, /مراجعة مبكرة/);
    assert.match(listHtml, /obsidian:\/\/open\?vault=SMLE&amp;file=HF/);
    assert.doesNotMatch(listHtml, /javascript:alert/);
    assert.match(listHtml, /أنكي: 4 مستحقة/);

    // Zero lectures empty state
    const emptyHtml = renderToStaticMarkup(
      <SmleView {...makeSmleViewProps({ lectures: [] })} />
    );
    assert.match(emptyHtml, /data-testid="smle-empty-state"/);
    assert.match(emptyHtml, /أضف أول محاضرة طبية/);
  });

  it('4. unified Add/Edit drawer supports Single & Bulk modes and ignores blank lines accurately', () => {
    const parsed = parseBulkLectureLines(
      '\n  - Acute Coronary Syndrome  \n\n  2. Atrial Fibrillation\n   \n• Community-Acquired Pneumonia\n'
    );
    assert.deepEqual(parsed, [
      'Acute Coronary Syndrome',
      'Atrial Fibrillation',
      'Community-Acquired Pneumonia',
    ]);
    assert.equal(parseBulkLectureLines('   \n\n\t  ').length, 0);

    // Single mode (Add)
    const singleHtml = renderToStaticMarkup(
      <SmleLectureDrawer
        open
        initialTab="single"
        editingLecture={null}
        todayKey={TODAY}
        existingSpecialties={['Internal Medicine', 'Cardiology Custom']}
        onClose={() => {}}
        onSaveSingle={async () => {}}
        onBulkAdd={async () => 0}
        onResetSchedule={async () => {}}
        onDelete={async () => {}}
      />
    );
    assert.match(singleHtml, /data-testid="smle-drawer-mode-single"/);
    assert.match(singleHtml, /data-testid="smle-drawer-mode-bulk"/);
    assert.match(singleHtml, /data-testid="smle-single-fields"/);
    assert.match(singleHtml, /تُخفى تلقائياً أثناء التسميع/);
    assert.match(singleHtml, /Cardiology Custom/);
    assert.match(singleHtml, /obsidian:\/\//);

    // Bulk mode (Add)
    const bulkHtml = renderToStaticMarkup(
      <SmleLectureDrawer
        open
        initialTab="bulk"
        editingLecture={null}
        todayKey={TODAY}
        existingSpecialties={[]}
        onClose={() => {}}
        onSaveSingle={async () => {}}
        onBulkAdd={async () => 0}
        onResetSchedule={async () => {}}
        onDelete={async () => {}}
      />
    );
    assert.match(bulkHtml, /data-testid="smle-bulk-fields"/);
    assert.match(bulkHtml, /data-testid="smle-bulk-input"[^>]*dir="ltr"/);
    assert.match(bulkHtml, /data-testid="smle-bulk-count"[^>]*>0 محاضرة</);

    // Edit mode hides Single/Bulk switcher and exposes Delete control
    const seed = createDeterministicSmleSeed(TODAY);
    const editHtml = renderToStaticMarkup(
      <SmleLectureDrawer
        open
        editingLecture={{
          ...seed.lectures[0],
          reviewHistory: [1, 2, 3, 4, 5, 6].map(day => ({
            date: `2026-12-0${day}`, mode: 'blurt', rating: 3, retrievabilityAtReview: 80,
          })),
        }}
        todayKey={TODAY}
        existingSpecialties={[]}
        onClose={() => {}}
        onSaveSingle={async () => {}}
        onBulkAdd={async () => 0}
        onResetSchedule={async () => {}}
        onDelete={async () => {}}
      />
    );
    assert.doesNotMatch(editHtml, /data-testid="smle-drawer-mode-bulk"/);
    assert.match(editHtml, /تعديل المحاضرة/);
    assert.match(editHtml, /data-testid="smle-delete-lecture-btn"/);
    assert.match(editHtml, /<details[^>]*data-testid="smle-memory-summary"/);
    assert.match(editHtml, /data-testid="smle-reset-schedule-btn"/);
    assert.equal((editHtml.match(/data-testid="smle-review-history-entry"/g) ?? []).length, 5);
    assert.match(editHtml, /حفظ التعديلات/);
  });

  it('5. Settings drawer enforces explicit dir="ltr" retention slider, preset labels, and Save/Cancel controls', () => {
    assert.equal(clampRetentionSliderPct(0.85), 85);
    assert.equal(clampRetentionSliderPct(0.72), 80);
    assert.equal(clampRetentionSliderPct(0.96), 92);
    assert.equal(formatMaxIntervalLabel(180), '180 يوماً');
    assert.equal(formatMaxIntervalLabel(365), 'سنة');

    const settings = {
      ...createDefaultSmleSettings(TODAY),
      dailyLectureGoal: 3,
      desiredRetention: 0.87,
      maxInterval: 270,
    };

    const html = renderToStaticMarkup(
      <SmleSettingsDrawer
        open
        settings={settings}
        todayKey={TODAY}
        hasLinkedHabit
        onClose={() => {}}
        onSaveSettings={async () => {}}
        onEnsureLinkedHabit={async () => {}}
        onExportBackup={() => '{}'}
        onImportBackup={async () => 'ok'}
      />
    );

    assert.match(html, /class="eq-smle-slider" dir="ltr" data-testid="smle-retention-slider-wrap"/);
    assert.match(html, /id="smle-retention-range"[^>]*min="80"[^>]*max="92"[^>]*step="1"[^>]*value="87"/);
    assert.match(html, /87%/);
    assert.match(html, /80% \(أخف\)/);
    assert.match(html, /85% \(موصى به\)/);
    assert.match(html, /92% \(مكثف\)/);
    assert.match(html, /data-testid="smle-max-interval-value"[^>]*>270 يوماً</);
    assert.match(html, /data-testid="smle-max-interval-365"[^>]*>سنة</);
    assert.match(html, /مرتبط/);
    assert.match(html, /3 محاضرات/);
    assert.match(html, /data-testid="smle-goal-value"[^>]*>3</);
    assert.match(html, /data-testid="smle-save-settings-btn"/);
    assert.match(html, /data-testid="smle-cancel-settings-btn"/);
    assert.match(html, /data-testid="smle-export-json-btn"/);
    assert.match(html, /data-testid="smle-import-json-btn"/);
    assert.match(html, /بعد سنة/);
    assert.match(html, /بعد سنتين/);
  });

  it('keeps Blurt reference material hidden and all four real FSRS interval previews available', () => {
    const seed = createDeterministicSmleSeed(TODAY);
    const lecture = { ...seed.lectures[0], highYieldNotes: 'hidden fixture notes', resourceLink: 'https://example.test/source' };
    const modal = renderToStaticMarkup(<SmleRetrievalModal lecture={lecture} settings={seed.settings}
      todayKey={TODAY} onClose={() => {}} onSubmitReview={async () => {}} />);
    assert.match(modal, /التسميع الحر · Blurt/);
    assert.match(modal, /بنك الأسئلة · QBank/);
    assert.match(modal, /aria-expanded="false"[^>]*aria-controls="smle-reference"/);
    assert.doesNotMatch(modal, /hidden fixture notes|example.test/);
    const previews = previewFsrsRatings(lecture.fsrs, TODAY, {
      request_retention: seed.settings.desiredRetention, maximum_interval: seed.settings.maxInterval,
    });
    const ratings = renderToStaticMarkup(<SmleRatingChoices previews={previews} submitting={false} onRate={() => {}} />);
    const names = ['again', 'hard', 'good', 'easy'];
    for (const rating of [1, 2, 3, 4] as const) {
      const start = ratings.indexOf(`data-testid="fsrs-rate-${names[rating - 1]}"`);
      assert.ok(start >= 0);
      assert.ok(ratings.slice(start, ratings.indexOf('</button>', start)).includes(formatCompactInterval(previews[rating].intervalDays)));
    }
  });

  it('keeps cloud notes read-only until account and authoritative lecture snapshot are ready', () => {
    const notes = { uid: 'accountA', authReady: true, cloudReady: false, drafts: createSmleNoteDrafts(),
      save: async () => { assert.fail('mount must never save'); } };
    const input = (html: string) => html.match(/<textarea [^>]*data-testid="smle-note-input"[^>]*>/)?.[0];
    const cached = renderToStaticMarkup(<SmleView {...makeSmleViewProps({ notes })} />);
    const signingIn = renderToStaticMarkup(<SmleView {...makeSmleViewProps({
      notes: { ...notes, authReady: false, cloudReady: true },
    })} />);
    const ready = renderToStaticMarkup(<SmleView {...makeSmleViewProps({ notes: { ...notes, cloudReady: true } })} />);
    assert.match(input(cached) ?? '', /readonly/i);
    assert.match(input(signingIn) ?? '', /readonly/i);
    assert.doesNotMatch(input(ready) ?? '', /readonly/i);
    assert.match(ready, /حفظ تلقائي/);
    assert.doesNotMatch(ready, /تم الحفظ/);
  });

  it('keeps failed notes isolated by user and lecture, then acknowledges only a successful write', async () => {
    const drafts = createSmleNoteDrafts();
    const key = smleNoteKey('accountA', 'lecture');
    const otherAccount = smleNoteKey('accountB', 'lecture');
    const otherLecture = smleNoteKey('accountA', 'other');
    await drafts.save(key, async () => { assert.fail('missing drafts must never save'); });
    drafts.edit(key, '  draft note  ');
    await drafts.save(key, async () => ({ ok: false, error: 'denied' }));
    assert.deepEqual(drafts.get(key), { text: '  draft note  ', status: 'failed', error: 'denied' });
    assert.equal(drafts.get(otherAccount), undefined);
    assert.equal(drafts.get(otherLecture), undefined);
    await drafts.save(key, async text => { assert.equal(text, 'draft note'); return { ok: true }; });
    assert.equal(drafts.get(key)?.status, 'saved');
    drafts.acknowledge(key, 'prior snapshot');
    assert.equal(drafts.get(key)?.text, 'draft note');
    drafts.acknowledge(key, 'draft note');
    assert.equal(drafts.get(key)?.status, 'synced');
  });

  it('preserves typing during a pending notes write for the next save', async () => {
    const drafts = createSmleNoteDrafts();
    const key = smleNoteKey('account', 'lecture');
    let resolve!: (value: { ok: boolean }) => void;
    drafts.edit(key, 'first edit');
    const firstSave = drafts.save(key, () => new Promise(accept => { resolve = accept; }));
    drafts.edit(key, 'next edit');
    resolve({ ok: true });
    await firstSave;
    assert.deepEqual(drafts.get(key), { status: 'dirty', text: 'next edit' });
  });

  it('6. preserves medical titles starting with numbers, deduplicates case-insensitively, and reports >100 cap', () => {
    const parsed = parseBulkLectureLines(
      [
        '22q11.2 Deletion Syndrome',
        '5-Alpha Reductase Deficiency',
        '1st Trimester Bleeding',
        '1. Heart Failure',
        '- Asthma',
        '• COPD',
        '* Diabetes Mellitus',
        '2) Stroke',
      ].join('\n')
    );
    assert.deepEqual(parsed, [
      '22q11.2 Deletion Syndrome',
      '5-Alpha Reductase Deficiency',
      '1st Trimester Bleeding',
      'Heart Failure',
      'Asthma',
      'COPD',
      'Diabetes Mellitus',
      'Stroke',
    ]);

    const analysis = analyzeBulkLectureLines(
      [
        'Heart Failure',
        '  heart failure  ',
        'Asthma',
        '1. ASTHMA',
        '22q11.2 Deletion Syndrome',
      ].join('\n'),
      ['heart failure'],
      SMLE_BULK_CAP
    );
    assert.deepEqual(analysis.titles, ['Asthma', '22q11.2 Deletion Syndrome']);
    assert.equal(analysis.duplicateCount, 3);
    assert.equal(analysis.isOverCap, false);

    const manyLines = Array.from({ length: 105 }, (_, i) => `Lecture Topic ${i + 1}`).join('\n');
    const overCap = analyzeBulkLectureLines(manyLines, [], SMLE_BULK_CAP);
    assert.equal(overCap.uniqueNewCount, 105);
    assert.equal(overCap.titles.length, 100);
    assert.equal(overCap.isOverCap, true);
  });
});
