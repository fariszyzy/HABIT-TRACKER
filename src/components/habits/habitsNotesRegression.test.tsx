import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDayJournalDrafts, type DayJournalSource } from '../DayJournalEditor';
import { DayDetailDrawer } from '../DayDetailDrawer';
import { HabitsWorkspace } from './HabitsWorkspace';
import { createSmleNoteDrafts, smleNoteKey } from '../smle/smleNoteDrafts';
import { buildSmlePreviewQueue } from '../../utils/habitPresentation';
import { makeLogKey } from '../../utils/habitEngine';
import { syncVisualViewport } from '../../hooks/useVisualViewport';
import type { Habit } from '../../types/habit';

const TODAY = '2026-12-25'; // Friday
const noop = () => {};

function makeHabits(): Habit[] {
  const base: Habit = {
    id: 'h0',
    title: 'Habit 0',
    note: '',
    habitType: 'build',
    icon: 'check',
    color: '#0F8A5F',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: '2026-12-01',
    endDate: '',
    reminderTime: '',
    archived: false,
    order: 0,
  };
  return [
    { ...base, id: 'h1', title: 'First Habit', order: 0 },
    { ...base, id: 'h2', title: 'Second Habit', order: 1 },
    { ...base, id: 'h3', title: 'Third Habit', order: 2 },
  ];
}

function journalSource(): DayJournalSource {
  return {
    scope: 'local',
    ready: true,
    notes: {},
    drafts: createDayJournalDrafts(),
    save: async () => ({ ok: true }),
  };
}

function rowOrder(html: string, prefix: string): string[] {
  const re = new RegExp(`data-testid="${prefix}([^"]+)"`, 'g');
  return [...html.matchAll(re)].map((m) => m[1]);
}

describe('Wave 1 Track 2 regressions — Habits order, viewport loop, autosave, header stability', () => {
  it('Item 2: keeps checked and excused habits strictly in place in HabitsWorkspace (priority & freq sorts)', () => {
    const habits = makeHabits();
    const logs = { [makeLogKey('h1', TODAY)]: true };
    const excuses = { [makeLogKey('h2', TODAY)]: true };

    const html = renderToStaticMarkup(
      <HabitsWorkspace
        habits={habits}
        archiveCount={0}
        logs={logs}
        excuses={excuses}
        today={TODAY}
        journal={journalSource()}
        linkedSmleId=""
        smle={buildSmlePreviewQueue([], TODAY, 0, 3)}
        onToggle={noop}
        onInspect={noop}
        onEdit={noop}
        onAdd={noop}
        onArchive={noop}
        onLaunchSmle={noop}
      />,
    );

    assert.doesNotMatch(html, /منجزة ومعذورة/, 'HabitsWorkspace must not render a separate منجزة ومعذورة bucket');
    assert.deepEqual(rowOrder(html, 'habit-row-'), ['h1', 'h2', 'h3']);
  });

  it('Item 2: keeps due habits in one unified order in DayDetailDrawer without splitting into المتبقية / المنجزة والمجمدة', () => {
    const habits = makeHabits();
    const logs = { [makeLogKey('h1', TODAY)]: true };
    const excuses = { [makeLogKey('h2', TODAY)]: true };

    const html = renderToStaticMarkup(
      <DayDetailDrawer
        dateKey={TODAY}
        todayKey={TODAY}
        habits={habits}
        logs={logs}
        excuses={excuses}
        logNotes={{}}
        journal={journalSource()}
        onClose={noop}
        onToggleDay={noop}
        onToggleExcused={noop}
        onSaveHabitLogNote={async () => {}}
      />,
    );

    assert.doesNotMatch(html, /day-drawer-done-group/, 'DayDetailDrawer must not split out a done/frozen group');
    assert.doesNotMatch(html, /المنجزة والمجمدة/, 'DayDetailDrawer must not show المنجزة والمجمدة heading');
    assert.deepEqual(rowOrder(html, 'day-drawer-item-'), ['h1', 'h2', 'h3']);
  });

  it('Item 3: visualViewport scroll events while typing do NOT trigger scrollTo loops', () => {
    const viewport = Object.assign(new EventTarget(), { height: 820, offsetTop: 0, scale: 1 });
    const properties = new Map<string, string>();
    const attributes = new Set<string>();

    let scrollCalls = 0;
    const origHTMLElement = globalThis.HTMLElement;
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;

    class FakeHTMLElement extends EventTarget {
      tagName = 'TEXTAREA';
      isConnected = true;
      isContentEditable = false;
      parentElement: FakeHTMLElement | null = null;
      ownerDocument: unknown = null;
      scrollHeight = 1000;
      clientHeight = 300;
      clientTop = 0;
      scrollTop = 100;
      classList = { contains: () => false };
      matches() { return false; }
      getAttribute() { return null; }
      getBoundingClientRect() {
        // Deliberately outside visible band to detect repeated scrollTo calls.
        return { top: 450, bottom: 520, left: 0, right: 300, width: 300, height: 70 };
      }
      scrollTo() {
        scrollCalls += 1;
      }
    }

    const body = Object.assign(new FakeHTMLElement(), { tagName: 'BODY' });
    const scrollParent = Object.assign(new FakeHTMLElement(), {
      tagName: 'DIV',
      parentElement: body,
      getBoundingClientRect: () => ({ top: 0, bottom: 300, left: 0, right: 300, width: 300, height: 300 }),
    });
    const htmlScrollingEl = Object.assign(new FakeHTMLElement(), { tagName: 'HTML' });
    const textarea = Object.assign(new FakeHTMLElement(), { tagName: 'TEXTAREA', parentElement: scrollParent });

    const doc = Object.assign(new EventTarget(), {
      body,
      activeElement: textarea,
      scrollingElement: htmlScrollingEl,
      querySelector: () => null,
      documentElement: {
        style: {
          setProperty: (k: string, v: string) => properties.set(k, v),
          removeProperty: (k: string) => properties.delete(k),
        },
        toggleAttribute: (k: string, on: boolean) => (on ? attributes.add(k) : attributes.delete(k)),
        removeAttribute: (k: string) => attributes.delete(k),
      },
    });
    textarea.ownerDocument = doc;
    scrollParent.ownerDocument = doc;

    let frameId = 0;
    const frames = new Map<number, FrameRequestCallback>();
    const win = Object.assign(new EventTarget(), {
      document: doc,
      visualViewport: viewport,
      innerHeight: 820,
      getComputedStyle: (el: FakeHTMLElement) => ({
        overflowY: el === scrollParent ? 'auto' : 'visible',
        position: 'static',
      }),
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        frames.set(++frameId, cb);
        return frameId;
      },
      cancelAnimationFrame: (id: number) => frames.delete(id),
    });
    (doc as unknown as { defaultView: unknown }).defaultView = win;
    const flush = () => {
      const cbs = [...frames.values()];
      frames.clear();
      cbs.forEach((cb) => cb(0));
    };

    Object.assign(globalThis, { HTMLElement: FakeHTMLElement, window: win, document: doc });
    try {
      const stop = syncVisualViewport(win as unknown as Window);

      // Keyboard opens -> transition false -> true allows ONE reveal pass (scrollParent + document.scrollingElement).
      viewport.height = 370;
      viewport.dispatchEvent(new Event('resize'));
      flush();
      const callsAfterOpen = scrollCalls;
      assert.ok(callsAfterOpen >= 1, 'keyboard open transition should reveal focused field once');

      // Repeated scroll events while keyboard stays open MUST NOT trigger scrollTo again.
      viewport.offsetTop = 12;
      viewport.dispatchEvent(new Event('scroll'));
      flush();
      viewport.offsetTop = 24;
      viewport.dispatchEvent(new Event('scroll'));
      flush();
      assert.equal(scrollCalls, callsAfterOpen, 'visualViewport scroll events while typing must not call scrollTo');

      stop();
    } finally {
      Object.assign(globalThis, { HTMLElement: origHTMLElement, window: origWindow, document: origDocument });
    }
  });

  it('Item 3: DayJournalEditor 700ms autosave preserves trailing space/newline in draft text while persisting trimmed text', async () => {
    const drafts = createDayJournalDrafts();
    const key = JSON.stringify(['local', TODAY]);
    let savedValue = '';

    drafts.edit(key, 'Hello world \n');
    await drafts.save(key, async (content) => {
      savedValue = content;
      return { ok: true };
    });

    assert.equal(savedValue, 'Hello world', 'storage receives trimmed text');
    assert.equal(drafts.get(key)?.text, 'Hello world \n', 'controlled textarea value must NOT lose trailing space/newline during autosave');
    assert.equal(drafts.get(key)?.status, 'saved');
  });

  it('Item 3: smleNoteDrafts autosave preserves trailing space/newline in draft text while persisting trimmed text', async () => {
    const drafts = createSmleNoteDrafts();
    const key = smleNoteKey('uid1', 'lec1');
    let savedValue = '';

    drafts.edit(key, 'Key point  \n');
    await drafts.save(key, async (content) => {
      savedValue = content;
      return { ok: true };
    });

    assert.equal(savedValue, 'Key point', 'storage receives trimmed text');
    assert.equal(drafts.get(key)?.text, 'Key point  \n', 'controlled textarea value must NOT lose trailing space/newline during autosave');
    assert.equal(drafts.get(key)?.status, 'saved');
  });

  it('Item 3: visualViewport ignores tiny < 8px jitter when updating CSS viewport properties', () => {
    const viewport = Object.assign(new EventTarget(), { height: 370, offsetTop: 0, scale: 1 });
    const properties = new Map<string, string>();
    const setCount = new Map<string, number>();
    const attributes = new Set<string>();
    const doc = Object.assign(new EventTarget(), {
      activeElement: null,
      documentElement: {
        style: {
          setProperty: (k: string, v: string) => {
            properties.set(k, v);
            setCount.set(k, (setCount.get(k) ?? 0) + 1);
          },
          removeProperty: (k: string) => properties.delete(k),
        },
        toggleAttribute: (k: string, on: boolean) => (on ? attributes.add(k) : attributes.delete(k)),
        removeAttribute: (k: string) => attributes.delete(k),
      },
    });
    let frameId = 0;
    const frames = new Map<number, FrameRequestCallback>();
    const win = Object.assign(new EventTarget(), {
      document: doc,
      visualViewport: viewport,
      innerHeight: 820,
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        frames.set(++frameId, cb);
        return frameId;
      },
      cancelAnimationFrame: (id: number) => frames.delete(id),
    });
    const flush = () => {
      const cbs = [...frames.values()];
      frames.clear();
      cbs.forEach((cb) => cb(0));
    };

    const stop = syncVisualViewport(win as unknown as Window);
    assert.equal(properties.get('--app-vv-height'), '370px');
    const initialSets = setCount.get('--app-vv-height') ?? 0;

    viewport.height = 374; // +4px jitter (< 8px)
    viewport.dispatchEvent(new Event('resize'));
    flush();
    assert.equal(setCount.get('--app-vv-height'), initialSets, 'tiny < 8px jitter must not rewrite --app-vv-height');
    assert.equal(properties.get('--app-vv-height'), '370px');

    viewport.height = 385; // +15px (>= 8px)
    viewport.dispatchEvent(new Event('resize'));
    flush();
    assert.equal(properties.get('--app-vv-height'), '385px');

    stop();
  });

  it('Item 3: AutoGrowTextarea does not call resizeNow in both onChange and onInput or force scroll on every char', () => {
    const src = readFileSync(resolve('src/components/AutoGrowTextarea.tsx'), 'utf8');
    const onChangeBody = src.match(/const handleChange[\s\S]*?const handleInput/)?.[0] ?? '';
    const onInputBody = src.match(/const handleInput[\s\S]*?const handleKeyDown/)?.[0] ?? '';
    assert.ok(
      !(onChangeBody.includes('resizeNow(true)') && onInputBody.includes('resizeNow(true)')),
      'AutoGrowTextarea must not call resizeNow(true) in both handleChange and handleInput',
    );
    assert.doesNotMatch(src, /ensureElementVisibleInScrollParent/, 'AutoGrowTextarea must not force scroll on every keystroke');
  });

  it('Item 3: eq-h-journal-head / eq-h-journal-status lock single-line non-wrapping height', () => {
    const css = readFileSync(resolve('src/styles/eqaa-habits.css'), 'utf8');
    assert.match(css, /\.eq-h-journal-status\s*\{[^}]*flex-wrap:\s*nowrap/);
    assert.match(css, /\.eq-h-journal-head\s*\{[^}]*flex-wrap:\s*nowrap/);
  });

  it('Item 3: eqaa-primitives.css does not collapse focused .eq-main journal/notes textareas', () => {
    const css = readFileSync(resolve('src/styles/eqaa-primitives.css'), 'utf8');
    assert.doesNotMatch(css, /html\[data-keyboard-open\]\s*:is\(\.eq-form-scroll,\s*\.eq-main\)\s*textarea:focus/);
    assert.match(css, /html\[data-keyboard-open\]\s*\.eq-form-scroll\s*textarea:focus/);
  });
});
