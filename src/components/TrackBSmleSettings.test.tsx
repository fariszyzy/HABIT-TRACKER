import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  formatResourceLinkLabel,
  isAllowedLectureResourceUrl,
  normalizeLectureResourceUrls,
  SMLE_CONSTRAINTS,
  SMLE_LINKED_HABIT_ID,
  type LectureTopic,
} from '../types/smle.ts';
import {
  sanitizeLectureFormInput,
  serializeFirestoreResourceLink,
} from '../lib/smleFirestoreStore.ts';
import { createNewFsrsState } from '../lib/fsrs.ts';
import {
  analyzeBulkLectureLines,
  applyPasteToProgressiveRows,
  createInitialResourceLinkRows,
  normalizeProgressiveRows,
  removeProgressiveRowAt,
  SMLE_BULK_CAP,
  SMLE_RESOURCE_LINKS_CAP,
  SmleLectureDrawer,
  updateProgressiveRowAt,
} from './SmleLectureDrawer.tsx';
import { LectureInspector } from './smle/LectureInspector.tsx';
import {
  createDeterministicSeedData,
  isSeedHabitId,
  removeSeedHabitsFromLocalData,
  SEED_HABIT_IDS,
} from '../utils/seedData.ts';
import {
  createDeterministicSmleSeed,
  isSeedLectureId,
  SEED_LECTURE_IDS,
} from '../utils/smleSeedData.ts';
import {
  DEMO_HABITS_CLEARED_KEY,
  getAutomaticHabitMigration,
  loadLocalHabitsState,
  LOCAL_HABITS_KEY,
} from '../hooks/useHabitStore.ts';
import {
  applyLectureUpdate,
  DEMO_LECTURES_CLEARED_KEY,
  getAutomaticSmleMigration,
  loadLocalSmleState,
  LOCAL_SMLE_LECTURES_KEY,
} from '../hooks/useSmleStore.ts';
import { UnifiedSettingsView, type UnifiedSettingsViewProps } from './UnifiedSettingsView.tsx';
import { DEFAULT_ANKI_AMBOSS_SETTINGS, DEFAULT_ANKI_CONFIG } from '../types/anki.ts';
import { DEFAULT_PROFILE_SETTINGS } from '../lib/ankiDb.ts';
import { createDefaultSmleSettings } from '../lib/fsrs.ts';
import type { useAnkiStore } from '../hooks/useAnkiStore.ts';

const TODAY = '2026-12-27';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

function makeLecture(overrides: Partial<LectureTopic> = {}): LectureTopic {
  return {
    id: 'lec_test_1',
    title: 'Heart Failure',
    specialty: 'Internal Medicine',
    highYieldNotes: 'GDMT 4 pillars',
    resourceLink: '',
    fsrs: createNewFsrsState(TODAY),
    reviewHistory: [],
    createdAtKey: TODAY,
    ...overrides,
  };
}

function makeSettingsProps(overrides: Partial<UnifiedSettingsViewProps> = {}): UnifiedSettingsViewProps {
  const ankiStore = {
    config: DEFAULT_ANKI_CONFIG,
    snapshot: {
      status: 'idle',
      isLiveConnected: false,
      lastSyncedAt: null,
      lastError: null,
      decks: [],
      dueCards: [],
      reviewedToday: 0,
      reviewedDateKey: TODAY,
    },
    profiles: [
      {
        profileId: 'p1',
        profileName: 'Faris',
        collectionId: 'c1',
        lastSyncedAt: null,
        cardCount: 0,
        selection: DEFAULT_PROFILE_SETTINGS,
      },
    ],
    profileId: 'p1',
    settings: DEFAULT_PROFILE_SETTINGS,
    reviewCards: [],
    queue: { pending: 0, backedUp: 0 },
    collectionId: 'c1',
    previewMode: false,
    dryRunMode: false,
    ambossSettings: DEFAULT_ANKI_AMBOSS_SETTINGS,
    ambossMeta: {
      hasTemplateSnippet: false,
      hasManualSnippet: false,
      activeSource: null,
      status: 'disabled',
      cachedDefinitionsCount: 0,
    },
    online: true,
    mediaUsage: { files: 0, bytes: 0 },
    newNoteModels: [],
    noteDecks: [],
    profileQueue: [],
    driveConnected: false,
    driveReady: false,
    driveLoading: false,
    driveConnecting: false,
    driveBusy: false,
  } as unknown as ReturnType<typeof useAnkiStore>;

  return {
    activeCategory: 'general',
    onCategoryChange: () => {},
    themePreference: 'light',
    onSelectTheme: () => {},
    focusMode: false,
    onToggleFocusMode: () => {},
    todayKey: TODAY,
    habits: [],
    onUpdateHabitReminder: async () => {},
    sync: {
      user: null,
      authReady: true,
      cloudLoaded: false,
      cloudHabitCount: 0,
      localHabitCount: 0,
      unsyncedLocalCount: 0,
      isDemoSeedOnly: false,
      syncError: null,
      syncNotice: null,
      isAuthBusy: false,
      isMigrating: false,
      onGoogleSignIn: () => {},
      onSignOut: () => {},
      onMergeLocal: () => {},
      onResetDemo: () => {},
      onStartFresh: () => {},
      onExportBackup: () => '{}',
      onImportBackup: async () => 'ok',
    },
    smle: {
      settings: createDefaultSmleSettings(TODAY),
      hasLinkedHabit: true,
      onSaveSettings: async () => {},
      onEnsureLinkedHabit: async () => {},
      onExportBackup: () => '{}',
      onImportBackup: async () => 'ok',
    },
    ankiStore,
    onJumpToSmle: () => {},
    ...overrides,
  };
}

describe('Track B — Item #5: Progressive SMLE Multi-Links', () => {
  it('normalizes legacy resourceUrl, resourceLink, and resourceUrls[] while allowing safe schemes and blocking dangerous ones', () => {
    assert.equal(isAllowedLectureResourceUrl('https://drive.google.com/file/d/123'), true);
    assert.equal(isAllowedLectureResourceUrl('http://localhost:8080/slides'), true);
    assert.equal(isAllowedLectureResourceUrl('obsidian://open?vault=SMLE&file=HF.md'), true);
    assert.equal(isAllowedLectureResourceUrl('notion://www.notion.so/page-id'), true);
    assert.equal(isAllowedLectureResourceUrl('javascript:alert(1)'), false);
    assert.equal(isAllowedLectureResourceUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isAllowedLectureResourceUrl('vbscript:msgbox(1)'), false);
    assert.equal(isAllowedLectureResourceUrl('file:///etc/passwd'), false);

    const normalized = normalizeLectureResourceUrls({
      resourceUrls: [
        '  https://drive.google.com/file/d/123  ',
        '',
        'javascript:alert(1)',
        'obsidian://open?vault=SMLE&file=HF.md',
        'data:text/html,boom',
        'https://drive.google.com/file/d/123',
      ],
      resourceUrl: 'https://amboss.com/us/library/hf',
      resourceLink: 'notion://www.notion.so/hf\nvbscript:bad\nobsidian://open?vault=SMLE&file=HF.md',
    });

    assert.deepEqual(normalized, [
      'https://drive.google.com/file/d/123',
      'obsidian://open?vault=SMLE&file=HF.md',
      'https://amboss.com/us/library/hf',
      'notion://www.notion.so/hf',
    ]);

    // Legacy single resourceUrl only
    assert.deepEqual(
      normalizeLectureResourceUrls({ resourceUrl: '  obsidian://open?vault=SMLE&file=DKA  ' }),
      ['obsidian://open?vault=SMLE&file=DKA']
    );
  });

  it('sanitizes lecture save payload, keeps legacy fields synced, omits when empty, and packs Firestore resourceLink safely', () => {
    const emptyClean = sanitizeLectureFormInput({
      title: 'Test',
      specialty: 'Surgery',
      highYieldNotes: '',
      resourceLink: 'javascript:alert(1)',
    });
    assert.equal(emptyClean.resourceLink, '');
    assert.equal('resourceUrls' in emptyClean, false);
    assert.equal('resourceUrl' in emptyClean, false);
    assert.equal(serializeFirestoreResourceLink([]), '');

    const multiClean = sanitizeLectureFormInput({
      title: 'Heart Failure',
      specialty: 'Internal Medicine',
      highYieldNotes: 'Notes',
      resourceLink: 'https://drive.google.com/file/d/1',
      resourceUrls: [
        'https://drive.google.com/file/d/1',
        'obsidian://open?vault=SMLE&file=HF',
        'javascript:void(0)',
      ],
    });
    assert.equal(multiClean.resourceLink, 'https://drive.google.com/file/d/1');
    assert.equal(multiClean.resourceUrl, 'https://drive.google.com/file/d/1');
    assert.deepEqual(multiClean.resourceUrls, [
      'https://drive.google.com/file/d/1',
      'obsidian://open?vault=SMLE&file=HF',
    ]);

    const packed = serializeFirestoreResourceLink(multiClean.resourceUrls ?? []);
    assert.equal(packed, 'https://drive.google.com/file/d/1\nobsidian://open?vault=SMLE&file=HF');
    // Unpacking back via normalizeLectureResourceUrls restores full list
    assert.deepEqual(normalizeLectureResourceUrls({ resourceLink: packed }), multiClean.resourceUrls);

    // Oversized cloud link bundle throws a clear error instead of silently truncating
    const tooLong = Array.from({ length: 12 }, (_, i) => `https://example.com/${'a'.repeat(50)}/${i}`);
    assert.throws(() => serializeFirestoreResourceLink(tooLong), /500/);
  });

  it('spawns and removes progressive resource link rows cleanly up to the 15-link cap', () => {
    let rows = createInitialResourceLinkRows(null);
    assert.deepEqual(rows, ['']);

    rows = updateProgressiveRowAt(rows, 0, 'https://example.com/1', SMLE_RESOURCE_LINKS_CAP);
    assert.deepEqual(rows, ['https://example.com/1', '']);

    rows = updateProgressiveRowAt(rows, 1, 'obsidian://open?vault=SMLE&file=One', SMLE_RESOURCE_LINKS_CAP);
    assert.deepEqual(rows, ['https://example.com/1', 'obsidian://open?vault=SMLE&file=One', '']);

    // Removing first row keeps remaining row + trailing empty box
    rows = removeProgressiveRowAt(rows, 0, SMLE_RESOURCE_LINKS_CAP);
    assert.deepEqual(rows, ['obsidian://open?vault=SMLE&file=One', '']);

    // Removing last populated row keeps one empty input visible
    rows = removeProgressiveRowAt(rows, 0, SMLE_RESOURCE_LINKS_CAP);
    assert.deepEqual(rows, ['']);

    // Cap at 15 rows with no extra trailing box once full
    const full = Array.from({ length: SMLE_RESOURCE_LINKS_CAP }, (_, i) => `https://example.com/${i + 1}`);
    const normalizedFull = normalizeProgressiveRows(full, SMLE_RESOURCE_LINKS_CAP);
    assert.equal(normalizedFull.length, SMLE_CONSTRAINTS.resourceUrlsMaxCount);
    assert.equal(normalizedFull[SMLE_RESOURCE_LINKS_CAP - 1], `https://example.com/${SMLE_RESOURCE_LINKS_CAP}`);
  });

  it('renders multiple safe links in LectureInspector and pre-populates progressive inputs in SmleLectureDrawer edit mode', () => {
    const lecture = makeLecture({
      resourceLink: 'https://drive.google.com/file/d/abc',
      resourceUrls: [
        'https://drive.google.com/file/d/abc',
        'obsidian://open?vault=SMLE&file=HF.md',
        'notion://www.notion.so/hf-notes',
        'javascript:alert(1)',
      ],
    });

    assert.equal(formatResourceLinkLabel('https://drive.google.com/file/d/abc').label, 'Google Drive');
    assert.equal(formatResourceLinkLabel('obsidian://open?vault=SMLE&file=HF.md').label, 'Obsidian · HF');
    assert.equal(formatResourceLinkLabel('notion://www.notion.so/hf-notes').label, 'Notion');

    const inspectorHtml = renderToStaticMarkup(
      <LectureInspector
        item={{ lecture, retrievabilityPct: 82, decayBand: 'fading', daysSinceLastReview: 5 }}
        todayKey={TODAY}
        editing={false}
        onAnki={() => {}}
        onRetrieve={() => {}}
        onEdit={() => {}}
      />
    );
    assert.match(inspectorHtml, /data-testid="smle-inspector-link-0"[^>]*href="https:\/\/drive\.google\.com\/file\/d\/abc"[^>]*rel="noopener noreferrer"/);
    assert.match(inspectorHtml, /Google Drive/);
    assert.match(inspectorHtml, /Obsidian · HF/);
    assert.match(inspectorHtml, /Notion/);
    assert.doesNotMatch(inspectorHtml, /javascript:alert/);

    const drawerHtml = renderToStaticMarkup(
      <SmleLectureDrawer
        open
        editingLecture={lecture}
        todayKey={TODAY}
        existingSpecialties={[]}
        onClose={() => {}}
        onSaveSingle={async () => {}}
        onBulkAdd={async () => 0}
        onResetSchedule={async () => {}}
        onDelete={async () => {}}
      />
    );
    // 3 safe existing links + 1 trailing empty box
    assert.match(drawerHtml, /data-testid="smle-link-input"/);
    assert.match(drawerHtml, /data-testid="smle-link-input-1"/);
    assert.match(drawerHtml, /data-testid="smle-link-input-2"/);
    assert.match(drawerHtml, /data-testid="smle-link-input-3"/);
    assert.match(drawerHtml, /data-testid="smle-link-count"[^>]*>3 \/ 15</);
    assert.match(drawerHtml, /data-testid="smle-link-remove-0"/);
    assert.doesNotMatch(drawerHtml, /javascript:alert/);
  });
});

describe('Track B — Item #6: Progressive Bulk Lecture Title Boxes', () => {
  it('renders single-line progressive boxes with updated label instead of multiline textarea', () => {
    const html = renderToStaticMarkup(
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
    assert.match(html, />عناوين المحاضرات</);
    assert.doesNotMatch(html, /عنوان واحد في كل سطر/);
    assert.match(html, /<input[^>]*data-testid="smle-bulk-input"[^>]*dir="ltr"/);
    assert.match(html, /data-testid="smle-bulk-list"/);
    assert.doesNotMatch(html, /<textarea[^>]*data-testid="smle-bulk-input"/);
  });

  it('splits multi-line paste, preserves medical leading numbers, deduplicates case-insensitively, and enforces 100-item cap', () => {
    assert.equal(applyPasteToProgressiveRows([''], 0, 'Single Title', SMLE_BULK_CAP), null);

    const pasted = applyPasteToProgressiveRows(
      [''],
      0,
      '22q11.2 Deletion Syndrome\n5-Alpha Reductase Deficiency\n1st Trimester Bleeding\n- Heart Failure\n1. Asthma',
      SMLE_BULK_CAP
    );
    assert.ok(pasted);
    assert.deepEqual(pasted.rows, [
      '22q11.2 Deletion Syndrome',
      '5-Alpha Reductase Deficiency',
      '1st Trimester Bleeding',
      'Heart Failure',
      'Asthma',
      '',
    ]);
    assert.equal(pasted.focusIndex, 5);

    const analysis = analyzeBulkLectureLines(
      pasted.rows.concat(['heart failure', '22q11.2 deletion syndrome']).join('\n'),
      ['asthma'],
      SMLE_BULK_CAP
    );
    assert.deepEqual(analysis.titles, [
      '22q11.2 Deletion Syndrome',
      '5-Alpha Reductase Deficiency',
      '1st Trimester Bleeding',
      'Heart Failure',
    ]);
    assert.equal(analysis.duplicateCount, 3);

    const overCapPaste = applyPasteToProgressiveRows(
      [''],
      0,
      Array.from({ length: 105 }, (_, i) => `Topic ${i + 1}`).join('\n'),
      SMLE_BULK_CAP
    );
    assert.ok(overCapPaste);
    assert.equal(overCapPaste.rows.length, 105);
    const overCapAnalysis = analyzeBulkLectureLines(overCapPaste.rows.join('\n'), [], SMLE_BULK_CAP);
    assert.equal(overCapAnalysis.titles.length, 100);
    assert.equal(overCapAnalysis.isOverCap, true);
  });
});

describe('Track B — Item #9: Demo / Preview Data Cleanup', () => {
  it('removes only deterministic seed habits & seed logs while preserving user habits and linked SMLE habit', () => {
    const seeded = createDeterministicSeedData(TODAY);
    assert.deepEqual(
      seeded.habits.map((h) => h.id),
      [...SEED_HABIT_IDS]
    );
    assert.ok(SEED_HABIT_IDS.every((id) => isSeedHabitId(id)));
    assert.equal(isSeedHabitId(SMLE_LINKED_HABIT_ID), false);
    assert.equal(isSeedHabitId('seed_custom_user_habit'), false);

    const userHabit = {
      ...seeded.habits[0],
      id: 'hab_user_1',
      title: 'مراجعة يومية خاصة',
    };
    const smleHabit = {
      ...seeded.habits[0],
      id: SMLE_LINKED_HABIT_ID,
      title: 'SMLE Spaced Retrieval',
    };
    const userLogKey = `hab_user_1_${TODAY}`;
    const smleLogKey = `${SMLE_LINKED_HABIT_ID}_${TODAY}`;

    const { next, removedHabitIds } = removeSeedHabitsFromLocalData({
      habits: [...seeded.habits, userHabit, smleHabit],
      logs: { ...seeded.logs, [userLogKey]: true, [smleLogKey]: true },
      excuses: { [`seed_gym_${TODAY}`]: true, [`hab_user_1_2026-12-26`]: true },
      logNotes: { ...seeded.logNotes, [userLogKey]: 'ملاحظة خاصة' },
      dayNotes: { ...seeded.dayNotes },
    });

    assert.equal(removedHabitIds.length, SEED_HABIT_IDS.length);
    assert.deepEqual(
      next.habits.map((h) => h.id),
      ['hab_user_1', SMLE_LINKED_HABIT_ID]
    );
    assert.deepEqual(Object.keys(next.logs).sort(), [smleLogKey, userLogKey].sort());
    assert.deepEqual(Object.keys(next.excuses), ['hab_user_1_2026-12-26']);
    assert.deepEqual(Object.keys(next.logNotes), [userLogKey]);
    assert.deepEqual(next.dayNotes, seeded.dayNotes);
  });

  it('matches all deterministic SMLE seed lectures and prevents re-seeding after reload when cleared', () => {
    const smleSeed = createDeterministicSmleSeed(TODAY);
    assert.deepEqual(
      smleSeed.lectures.map((l) => l.id),
      [...SEED_LECTURE_IDS]
    );
    assert.ok(SEED_LECTURE_IDS.every((id) => isSeedLectureId(id)));
    assert.equal(isSeedLectureId('lec_user_custom'), false);

    // Simulated reload after clearing demo habits (even when localStorage habits key is missing or empty)
    const habitStorage = createMemoryStorage({
      [DEMO_HABITS_CLEARED_KEY]: '1',
      [LOCAL_HABITS_KEY]: '[]',
    });
    assert.equal(loadLocalHabitsState(TODAY, habitStorage).habits.length, 0);

    const habitStorageMissing = createMemoryStorage({
      [DEMO_HABITS_CLEARED_KEY]: '1',
    });
    assert.equal(loadLocalHabitsState(TODAY, habitStorageMissing).habits.length, 0);

    // Simulated reload after clearing demo SMLE lectures
    const smleStorage = createMemoryStorage({
      [DEMO_LECTURES_CLEARED_KEY]: '1',
      [LOCAL_SMLE_LECTURES_KEY]: '[]',
    });
    assert.equal(loadLocalSmleState(TODAY, smleStorage).lectures.length, 0);

    const smleStorageMissing = createMemoryStorage({
      [DEMO_LECTURES_CLEARED_KEY]: '1',
    });
    assert.equal(loadLocalSmleState(TODAY, smleStorageMissing).lectures.length, 0);
  });

  it('keeps cleared cloud collections empty when a fresh device still has local demo data', () => {
    const freshDevice = createMemoryStorage();
    const habits = loadLocalHabitsState(TODAY, freshDevice);
    const smle = loadLocalSmleState(TODAY, freshDevice);
    assert.equal(freshDevice.getItem(DEMO_HABITS_CLEARED_KEY), null);
    assert.equal(freshDevice.getItem(DEMO_LECTURES_CLEARED_KEY), null);
    assert.ok(habits.habits.length > 0);
    assert.ok(smle.lectures.length > 0);
    assert.equal(getAutomaticHabitMigration(habits), null);
    assert.equal(getAutomaticSmleMigration(smle), null);
    const userNotes = { '2026-12-26': 'ملاحظة خاصة' };
    assert.deepEqual(
      getAutomaticHabitMigration({ ...habits, dayNotes: { ...habits.dayNotes, ...userNotes } })?.dayNotes,
      userNotes,
    );

    const realHabit = { ...habits.habits[0], id: 'hab_real' };
    const realLecture = { ...smle.lectures[0], id: 'lec_real' };
    const habitMigration = getAutomaticHabitMigration({ ...habits, habits: [...habits.habits, realHabit] });
    assert.deepEqual(habitMigration?.habits, [realHabit]);
    assert.deepEqual(habitMigration?.logs, {});
    assert.deepEqual(
      getAutomaticSmleMigration({ ...smle, lectures: [...smle.lectures, realLecture] })?.lectures,
      [realLecture],
    );
  });

  it('renders Demo Data cleanup card inside General Settings with live counts and disabled empty state', () => {
    const withDemoHtml = renderToStaticMarkup(
      <UnifiedSettingsView
        {...makeSettingsProps({
          demoData: {
            habitCount: 6,
            lectureCount: 6,
            onRemoveAll: async () => ({ habits: 6, lectures: 6 }),
          },
        })}
      />
    );
    assert.match(withDemoHtml, /data-testid="settings-demo-data-card"/);
    assert.match(withDemoHtml, /البيانات التجريبية/);
    assert.match(withDemoHtml, /data-testid="settings-demo-habit-count"[^>]*>6</);
    assert.match(withDemoHtml, /data-testid="settings-demo-lecture-count"[^>]*>6</);
    assert.match(withDemoHtml, /data-testid="settings-demo-remove-btn"/);
    assert.match(withDemoHtml, /12 عنصر تجريبي/);
    assert.doesNotMatch(withDemoHtml, /data-testid="settings-demo-remove-btn"[^>]*disabled=""/);

    const emptyDemoHtml = renderToStaticMarkup(
      <UnifiedSettingsView
        {...makeSettingsProps({
          demoData: {
            habitCount: 0,
            lectureCount: 0,
            onRemoveAll: async () => ({ habits: 0, lectures: 0 }),
          },
        })}
      />
    );
    assert.match(emptyDemoHtml, /لا توجد بيانات تجريبية/);
    const removeBtn = emptyDemoHtml.match(/<button[^>]*data-testid="settings-demo-remove-btn"[^>]*>/);
    assert.ok(removeBtn);
    assert.match(removeBtn[0], /disabled=""/);
  });

  it('clears resourceUrl and resourceUrls in local lecture updates without resurrecting deleted links', () => {
    const existing = makeLecture({
      resourceLink: 'https://example.com/a',
      resourceUrl: 'https://example.com/a',
      resourceUrls: ['https://example.com/a', 'https://example.com/b'],
    });
    const clean = sanitizeLectureFormInput({
      title: existing.title,
      specialty: existing.specialty,
      highYieldNotes: existing.highYieldNotes,
      resourceLink: '',
    });

    const updated = applyLectureUpdate(existing, clean);
    assert.equal(updated.resourceLink, '');
    assert.equal(updated.resourceUrl, undefined);
    assert.equal(updated.resourceUrls, undefined);
    assert.equal('resourceUrl' in updated, false);
    assert.equal('resourceUrls' in updated, false);
    assert.deepEqual(normalizeLectureResourceUrls(updated), []);

    // Verify localStorage reload preserves cleared links with zero resurrection
    const storage = createMemoryStorage({
      [LOCAL_SMLE_LECTURES_KEY]: JSON.stringify([updated]),
    });
    const reloaded = loadLocalSmleState(TODAY, storage).lectures[0];
    assert.equal(reloaded.resourceLink, '');
    assert.equal(reloaded.resourceUrl, undefined);
    assert.equal(reloaded.resourceUrls, undefined);
    assert.deepEqual(normalizeLectureResourceUrls(reloaded), []);

    // Verify Firestore serialization also clears resourceLink
    assert.equal(serializeFirestoreResourceLink(clean.resourceUrls ?? []), '');
  });
});
