import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeKeyboardViewportMetrics,
  computeScrollOffsetToRevealElement,
} from './keyboardViewport.ts';
import {
  computeAutoGrowHeight,
  flattenSingleLineText,
} from '../components/AutoGrowTextarea.tsx';

describe('Keyboard-aware viewport & AutoGrowTextarea helpers', () => {
  it('detects virtual keyboard opening on iPad landscape and computes exact visible height', () => {
    // Full screen, no keyboard
    const closed = computeKeyboardViewportMetrics({
      innerHeight: 820,
      vvHeight: 820,
      vvOffsetTop: 0,
    });
    assert.equal(closed.isKeyboardOpen, false);
    assert.equal(closed.visibleHeight, 820);
    assert.equal(closed.keyboardInset, 0);

    // Small Safari address bar change (< 120px) is NOT treated as keyboard
    const urlBar = computeKeyboardViewportMetrics({
      innerHeight: 820,
      vvHeight: 750,
      vvOffsetTop: 0,
    });
    assert.equal(urlBar.isKeyboardOpen, false);
    assert.equal(urlBar.visibleHeight, 750);

    // iPad landscape keyboard covering ~430px
    const ipadKb = computeKeyboardViewportMetrics({
      innerHeight: 820,
      vvHeight: 370,
      vvOffsetTop: 20,
    });
    assert.equal(ipadKb.isKeyboardOpen, true);
    assert.equal(ipadKb.visibleHeight, 370);
    assert.equal(ipadKb.offsetTop, 20);
    assert.equal(ipadKb.keyboardInset, 430);
  });

  it('computes scrollTop delta to reveal clipped fields below or above the visible drawer band', () => {
    // Already cleanly inside visible band -> null (no unnecessary scroll jump)
    assert.equal(
      computeScrollOffsetToRevealElement({
        elTop: 120,
        elBottom: 170,
        containerTop: 80,
        containerBottom: 320,
        currentScrollTop: 40,
      }),
      null
    );

    // Clipped below drawer footer when keyboard shrinks viewport -> scroll down to reveal
    const scrollDown = computeScrollOffsetToRevealElement({
      elTop: 310,
      elBottom: 370,
      containerTop: 80,
      containerBottom: 320,
      currentScrollTop: 40,
      paddingTop: 16,
      paddingBottom: 24,
    });
    // visibleBottom = 296, delta = 370 - 296 = 74 -> 40 + 74 = 114
    assert.equal(scrollDown, 114);

    // Clipped above drawer header -> scroll up to reveal
    const scrollUp = computeScrollOffsetToRevealElement({
      elTop: 60,
      elBottom: 105,
      containerTop: 80,
      containerBottom: 320,
      currentScrollTop: 100,
      paddingTop: 16,
      paddingBottom: 24,
    });
    // visibleTop = 96, delta = 60 - 96 = -36 -> 100 - 36 = 64
    assert.equal(scrollUp, 64);
  });

  it('auto-grows textarea cleanly between minHeight and maxHeight and flattens pasted newlines in singleLine mode', () => {
    assert.deepEqual(computeAutoGrowHeight(36, 44, 220), { height: 44, scrollable: false });
    assert.deepEqual(computeAutoGrowHeight(112, 44, 220), { height: 112, scrollable: false });
    assert.deepEqual(computeAutoGrowHeight(420, 44, 220), { height: 220, scrollable: true });

    assert.equal(
      flattenSingleLineText('Heart Failure\nManagement\r\n(HFrEF)'),
      'Heart Failure Management (HFrEF)'
    );
  });

  it('does NOT jump page scroll or inflate .eq-main padding when an already-visible Habits journal textarea is focused', async () => {
    const { ensureElementVisibleInScrollParent, shouldApplyPageKeyboardInset } = await import('./keyboardViewport.ts');
    const origHTMLElement = globalThis.HTMLElement;
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;

    let scrollCalls = 0;
    class FakeEl {
      tagName = 'TEXTAREA';
      isConnected = true;
      isContentEditable = false;
      parentElement: FakeEl | null = null;
      ownerDocument: unknown = null;
      scrollHeight = 140;
      clientHeight = 140;
      clientTop = 0;
      scrollTop = 0;
      classList = { contains: () => false };
      matches() { return false; }
      getAttribute() { return null; }
      getBoundingClientRect() {
        // Matches real iPad landscape repro: top is well above 430px keyboard, bottom extends below it
        return { top: 324, bottom: 556, left: 40, right: 320, width: 280, height: 232 };
      }
      scrollTo() { scrollCalls += 1; }
    }

    const body = Object.assign(new FakeEl(), { tagName: 'BODY' });
    const scrollingEl = Object.assign(new FakeEl(), { tagName: 'HTML', scrollTop: 0 });
    const ta = Object.assign(new FakeEl(), { tagName: 'TEXTAREA', parentElement: body });
    const topBar = Object.assign(new FakeEl(), {
      tagName: 'HEADER',
      getBoundingClientRect: () => ({ top: 0, bottom: 53, left: 0, right: 1180, width: 1180, height: 53 }),
    });
    const doc = {
      body,
      scrollingElement: scrollingEl,
      querySelector: (sel: string) => (sel === '.eq-topbar' ? topBar : null),
    };
    const win = {
      innerHeight: 820,
      getComputedStyle: () => ({ overflowY: 'visible', position: 'static' }),
    };
    ta.ownerDocument = doc;
    (doc as unknown as { defaultView: unknown }).defaultView = win;

    Object.assign(globalThis, { HTMLElement: FakeEl, window: win, document: doc });
    try {
      const kbMetrics = { visibleHeight: 430, offsetTop: 0, keyboardInset: 390, isKeyboardOpen: true };
      // Textarea top is well above 430px keyboard (top 324, head bottom 396 <= 414) -> NO page inset inflation and NO jump!
      assert.equal(shouldApplyPageKeyboardInset(ta as unknown as HTMLElement, kbMetrics), false);
      ensureElementVisibleInScrollParent(ta as unknown as HTMLElement, 'auto', kbMetrics);
      assert.equal(scrollCalls, 0);

      // Textarea genuinely covered by keyboard (top 403) -> DO apply page inset so user can scroll to type
      ta.getBoundingClientRect = () => ({ top: 403, bottom: 635, left: 40, right: 320, width: 280, height: 232 });
      assert.equal(shouldApplyPageKeyboardInset(ta as unknown as HTMLElement, kbMetrics), true);
    } finally {
      Object.assign(globalThis, { HTMLElement: origHTMLElement, window: origWindow, document: origDocument });
    }
  });
});
