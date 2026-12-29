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
  it('moves only the nearest designated scroll owner by the minimum needed', async () => {
    const { ensureElementVisibleInScrollParent } = await import('./keyboardViewport');
    const moved: string[] = [];
    const box = (top: number, bottom: number) => ({ top, bottom, height: bottom - top });
    const scrollable = (name: string) => ({
      clientTop: 0, clientHeight: 100, scrollHeight: 500, scrollTop: 0,
      classList: { contains: () => false },
      getBoundingClientRect: () => box(220, 320),
      scrollTo: ({ top }: ScrollToOptions) => moved.push(`${name}:${top}`),
    });
    const owner = scrollable('owner');
    const inner = { ...scrollable('inner'), parentElement: owner };
    const field = {
      isConnected: true, parentElement: inner, closest: () => owner,
      tagName: 'INPUT', getBoundingClientRect: () => box(305, 340),
      ownerDocument: {
        scrollingElement: scrollable('document'), querySelector: () => null,
        defaultView: { innerHeight: 770, getComputedStyle: () => ({ overflowY: 'auto', position: 'static' }) },
      },
    };
    const viewport = { visibleHeight: 420, offsetTop: 0, keyboardInset: 350, isKeyboardOpen: true };
    ensureElementVisibleInScrollParent(field as unknown as HTMLElement, 'auto', viewport);
    assert.deepEqual(moved, ['owner:28']);
    moved.length = 0;
    field.getBoundingClientRect = () => box(280, 318);
    ensureElementVisibleInScrollParent(field as unknown as HTMLElement, 'auto', viewport);
    assert.deepEqual(moved, []);

    field.tagName = 'TEXTAREA';
    field.getBoundingClientRect = () => box(290, 450);
    ensureElementVisibleInScrollParent(field as unknown as HTMLElement, 'auto', viewport);
    assert.deepEqual(moved, [], 'an already visible line of the journal textarea stays in place');
  });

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

});
