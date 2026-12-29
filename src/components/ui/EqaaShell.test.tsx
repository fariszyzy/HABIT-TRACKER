import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { TopBar } from '../TopBar';
import type { AppView } from '../TopBar';
import { placePopover } from './popoverGeometry';
import { dismissOnEscape } from './overlayDismiss';
import { ProgressRing } from './ProgressRing';
import { SegmentedTabs } from './SegmentedTabs';

test('popover flips and clamps inside a scrolled visual viewport for both directions', () => {
  const viewport = { left: 30, top: 100, right: 350, bottom: 400 };
  const anchor = { left: 300, right: 348, top: 360, bottom: 392 };
  assert.deepEqual(placePopover(anchor, viewport, { width: 240, height: 300 }, true),
    { left: 102, top: 108, maxWidth: 304, maxHeight: 246 });
  assert.deepEqual(placePopover(anchor, viewport, { width: 500, height: 300 }, false),
    { left: 38, top: 108, maxWidth: 304, maxHeight: 246 });
  assert.deepEqual(placePopover({ left: 4, top: 20, right: 24, bottom: 48 }, viewport,
    { width: 100, height: 80 }, false), { left: 38, top: 108, maxWidth: 304, maxHeight: 284 });
});

test('Escape dismisses one overlay and respects an already handled Escape', () => {
  let dismissed = 0;
  const dismiss = () => { dismissed += 1; };
  const escape = new Event('keydown', { cancelable: true });
  Object.defineProperty(escape, 'key', { value: 'Escape' });
  dismissOnEscape(escape as KeyboardEvent, dismiss);
  assert.equal(escape.defaultPrevented, true);
  dismissOnEscape(escape as KeyboardEvent, dismiss);
  dismissOnEscape(new Event('keydown') as KeyboardEvent, dismiss);
  assert.equal(dismissed, 1);
});

test('TopBar renders all primary targets, due count, Settings, and context actions', () => {
  const views: AppView[] = ['habits', 'smle', 'anki', 'timeline', 'settings'];
  for (const activeView of views) {
    const html = renderToStaticMarkup(
      <TopBar activeView={activeView} onSelectView={() => {}} onOpenNewHabit={() => {}}
        ankiDueCount={12} onToggleFocusMode={() => {}} />,
    );
    assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
    assert.match(html, /eq-mobile-nav/);
    for (const label of ['العادات', 'مراجعة', 'SMLE', 'أنكي', 'الخط الزمني', 'الإعدادات']) {
      assert.ok(html.includes(label));
    }
    assert.match(html, /data-testid="topbar-anki-due-badge">12</);
    assert.match(html, activeView === 'timeline' ? /جدولة عادة أو مشروع/ : /إضافة عادة جديدة/);
  }
  const custom = renderToStaticMarkup(
    <TopBar activeView="smle" onSelectView={() => {}} onOpenNewHabit={() => {}}
      primaryAction={<button type="button">Context action</button>} />,
  );
  assert.match(custom, /Context action/);
  assert.match(custom, /إضافة عادة جديدة/);
});

test('progress clamps accessible values and folder tabs reference their panels', () => {
  const progress = renderToStaticMarkup(<ProgressRing label="Reviewed" value={13} max={12} centerLabel="12/12" />);
  assert.match(progress, /aria-valuemax="12" aria-valuenow="12"/);
  assert.match(progress, /<bdi dir="ltr"[^>]*>12\/12<\/bdi>/);
  const tabs = renderToStaticMarkup(<SegmentedTabs id="sections" label="Sections" variant="folder" value="first"
    tabs={[{ id: 'first', label: 'First', count: 0, tone: 'success', panelId: 'first-panel' },
      { id: 'second', label: 'Second', panelId: 'second-panel' }]}
    onChange={() => {}} />);
  assert.match(tabs, /role="tablist"/);
  assert.match(tabs, /aria-selected="true" aria-controls="first-panel" tabindex="0"/i);
  assert.match(tabs, /aria-selected="false" aria-controls="second-panel" tabindex="-1"/i);
});

test('PWAInstallGuideModal wires capture-phase Escape dismissal and cleanup', () => {
  const src = readFileSync(resolve('src/components/PWAInstallButton.tsx'), 'utf8');
  assert.ok(src.includes("if (event.key !== 'Escape') return;"));
  assert.ok(src.includes('event.stopPropagation();'));
  assert.ok(src.includes("window.addEventListener('keydown', onKeyDown, true);"));
  assert.match(src, /return \(\) => \{\s*window\.removeEventListener\('keydown', onKeyDown, true\);\s*unlock\(\);/);
});
