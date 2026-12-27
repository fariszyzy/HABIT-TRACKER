import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { DrawerShell } from './DrawerShell';

test('RTL drawer anchors its panel and scrolls fields independently of the footer', () => {
  const html = renderToStaticMarkup(
    <DrawerShell open dir="rtl" edge="left" title="Test" onDismiss={() => {}} footer={<button>Save</button>}>
      <textarea />
    </DrawerShell>,
  );
  assert.match(html, /data-edge="left" dir="rtl"/);
  assert.match(html, /eq-drawer-panel.*eq-drawer-surface.*eq-drawer-body eq-form-scroll.*<textarea.*eq-drawer-footer/s);

  const css = readFileSync('src/styles/eqaa-primitives.css', 'utf8');
  assert.match(css, /\.eq-drawer:modal\s*\{[^}]*overflow: clip/);
  assert.match(css, /\.eq-drawer-panel\s*\{[^}]*top: var\(--app-vv-offset-top, 0px\)[^}]*height: var\(--app-vv-height, 100dvh\)/);
  assert.match(css, /\[data-edge='end'\]:dir\(rtl\)[^{}]*\{\s*--eq-drawer-entry-x: -100%/s);
  assert.match(css, /translate3d\(var\(--eq-drawer-entry-x\), 0, 0\)/);
  assert.match(css, /prefers-reduced-motion: reduce[^}]*animation: none/);
  assert.match(css, /eq-form-scroll\s*\{\s*scroll-padding-bottom: 24px/);
});

test('production source has no remaining quit copy containing امتناع', () => {
  const files = readdirSync('src', { recursive: true, withFileTypes: true });
  for (const file of files) {
    if (!file.isFile() || /\.test\./.test(file.name)) continue;
    const path = join(file.parentPath, file.name);
    assert.doesNotMatch(readFileSync(path, 'utf8'), /امتناع/, path);
  }
});
