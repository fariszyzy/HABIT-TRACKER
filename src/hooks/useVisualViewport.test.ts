import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readVisualViewport } from '../utils/keyboardViewport';
import { syncVisualViewport } from './useVisualViewport';

function viewportFixture(viewport?: EventTarget & { height: number; offsetTop: number }) {
  const properties = new Map<string, string>();
  const attributes = new Set<string>();
  const doc = Object.assign(new EventTarget(), {
    activeElement: null,
    documentElement: {
      style: {
        setProperty: (key: string, value: string) => properties.set(key, value),
        removeProperty: (key: string) => properties.delete(key),
      },
      toggleAttribute: (key: string, enabled: boolean) => enabled ? attributes.add(key) : attributes.delete(key),
      removeAttribute: (key: string) => attributes.delete(key),
    },
  });
  let frameId = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const win = Object.assign(new EventTarget(), {
    document: doc,
    visualViewport: viewport,
    innerHeight: 820,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  });
  const flush = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach(callback => callback(0));
  };
  return { win: win as unknown as Window, properties, attributes, frames, flush };
}

test('useVisualViewport leaves the CSS viewport fallback in place without visualViewport', () => {
  const { win, properties, attributes, flush } = viewportFixture();
  const stop = syncVisualViewport(win);
  assert.deepEqual(readVisualViewport(win), {
    visibleHeight: 820, offsetTop: 0, keyboardInset: 0, isKeyboardOpen: false,
  });
  win.dispatchEvent(new Event('resize'));
  flush();
  assert.equal(properties.size, 0);
  assert.equal(attributes.size, 0);
  stop();
});

test('useVisualViewport follows resize and pan, resets after dismissal, and cancels work on unmount', () => {
  const viewport = Object.assign(new EventTarget(), { height: 820, offsetTop: 0 });
  const { win, properties, attributes, frames, flush } = viewportFixture(viewport);
  const stop = syncVisualViewport(win);
  viewport.height = 370;
  viewport.dispatchEvent(new Event('resize'));
  flush();
  assert.equal(properties.get('--app-vv-height'), '370px');
  assert.equal(properties.get('--app-kb-inset'), '450px');
  assert.ok(attributes.has('data-keyboard-open'));

  viewport.offsetTop = 20;
  viewport.dispatchEvent(new Event('scroll'));
  flush();
  assert.equal(properties.get('--app-vv-offset-top'), '20px');
  assert.equal(properties.get('--app-kb-inset'), '430px');

  viewport.height = 820;
  viewport.offsetTop = 0;
  viewport.dispatchEvent(new Event('resize'));
  flush();
  assert.equal(properties.size, 0);
  assert.equal(attributes.size, 0);

  viewport.height = 370;
  viewport.dispatchEvent(new Event('resize'));
  flush();
  viewport.dispatchEvent(new Event('scroll'));
  assert.equal(frames.size, 1);
  stop();
  viewport.dispatchEvent(new Event('resize'));
  viewport.dispatchEvent(new Event('scroll'));
  win.dispatchEvent(new Event('resize'));
  assert.equal(frames.size, 0);
  assert.equal(properties.size, 0);
  assert.equal(attributes.size, 0);
});
