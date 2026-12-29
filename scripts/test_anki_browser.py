"""Run Phase 7B browser regressions against a local Vite dev URL."""

import argparse
import json

from playwright.sync_api import expect, sync_playwright


FIXTURE = r"""async () => {
  const refresh = (await import('/@react-refresh')).default;
  refresh.injectIntoGlobalHook(window);
  window.$RefreshReg$ = () => {};
  window.$RefreshSig$ = () => type => type;
  window.__vite_plugin_react_preamble_installed__ = true;
  const entry = await (await fetch('/src/main.tsx')).text();
  const reactPath = name => entry.match(new RegExp('"/node_modules/\\.vite/deps/' + name + '\\.js[^"]*"'))?.[0].slice(1, -1);
  const { default: ReactDOM } = await import(reactPath('react-dom_client'));
  const { default: React } = await import(reactPath('react-dom_client').replace('react-dom_client.js', 'react.js'));
  const { AnkiBridgeStatus } = await import('/src/components/anki/AnkiBridgeStatus.tsx');
  const { ConflictResolver } = await import('/src/components/anki/AnkiConflictInspector.tsx');
  const { useAnkiStore } = await import('/src/hooks/useAnkiStore.ts');
  const { AnkiDb, openAnkiDb } = await import('/src/lib/ankiDb.ts');
  const { AnkiDrive } = await import('/src/lib/ankiDrive.ts');
  const { sha256 } = await import('/src/lib/ankiMedia.ts');
  const { readBridgeDecks, requestAnkiWebSync } = await import('/src/lib/ankiConnect.ts');
  const h = React.createElement;
  const root = ReactDOM.createRoot(document.getElementById('root'));
  const active = { profileId: 'a'.repeat(64), collectionId: 'phase-7b' };
  const createdAt = new Date().toISOString();
  const scheduler = { today: 20, nextRollover: new Date(Date.now() + 86400000).toISOString() };
  const note = { noteId: 1, modelId: 3, modelName: 'Basic', mod: 10, tags: ['cached'],
    fields: { Front: { value: 'Cached field', order: 0 } } };
  const card = { cardId: 2, note: 1, deckId: 4, deckName: 'Cached deck', modelName: 'Basic',
    ord: 0, mod: 10, queue: 2, due: 20, interval: 10, lapses: 0,
    question: 'Cached field', answer: '', dueOffset: 0 };
  const db = await openAnkiDb();
  await db.installSnapshot({ ...active, profileName: 'Fixture', snapshotId: 'snapshot',
    capturedAt: createdAt, reviewedToday: 0, scheduler, selection: {deck: card.deckName, subdecks: false, horizon: 'whole'},
    decks: [{ id: 4, name: card.deckName, config: {}, stats: {} }],
    models: [{ id: 3, name: 'Basic', fields: ['Front'], css: '', templates: {} }], notes: [note], cards: [card] });
  const identity = { id: crypto.randomUUID(), ...active, createdAt, noteId: 1 };
  const pc = {
    card: { cardId: 2, note: 1, deckId: 4, deckName: 'Authoritative PC deck', ord: 0, mod: 12,
      modTimestamp: 12, queue: -1, suspended: true, flags: 0, lastReview: 60, due: 20,
      interval: 10, type: 2, left: 0, reps: 5, lapses: 0, stability: null, difficulty: null },
    note: { noteId: 1, modelId: 3, modelName: 'Basic', mod: 12, modTimestamp: 12,
      tags: ['PC-tag'], fields: { Front: { value: 'Authoritative PC field', order: 0 } } },
  };
  const mediaDisabled = { pending: true, collection_status: 'synced', media_status: 'unknown',
    last_error_code: 'media_sync_disabled',
    last_error_message: 'Enable media sync in Anki Desktop, then request AnkiWeb sync again.', last_error: 'media disabled' };
  const stopped = { ready: false, anki_lifecycle: 'error', last_launch_error: 'wrong_profile' };
  function Render({ health, notice }) {
    return h(AnkiBridgeStatus, { store: { snapshot: { bridgeHealth: health }, queue: { pending: 0 }, ankiWebNotice: notice } });
  }
  return window.fixture = {
    async renderStatus(scenario) {
      const post = globalThis.fetch;
      const bridge = 'https://bridge.invalid';
      let health;
      let notice;
      globalThis.fetch = async (url, init) => {
        const path = new URL(url).pathname;
        if (path === '/v1/health') return Response.json(scenario === 'profile' ? stopped : {
          ready: true, ...active, capabilities: { ankiweb_sync: true },
        });
        return Response.json({ error: 'anki_sync_active' }, { status: 503 });
      };
      try {
        if (scenario === 'media') health = { ankiweb_sync: mediaDisabled };
        if (scenario === 'profile') {
          await readBridgeDecks(bridge, 'fixture', { onHealth: sample => { health = sample; } })
            .catch(error => { notice = error.code === 'wrong_profile' ? undefined : error.message; });
        }
        if (scenario === 'active') await requestAnkiWebSync(bridge, 'fixture', new AbortController().signal)
          .catch(error => { notice = error.message; });
      } finally { globalThis.fetch = post; }
      root.render(h(Render, { health, notice }));
    },
    async renderConflict() {
      const event = { ...identity, kind: 'card-suspend', cardId: 2, suspended: true,
        previousQueue: 2, baseRevision: { card: 10, note: 10 }, media_refs: [] };
      await db.recordSuspend(event);
      await db.applySync(active.profileId, active.collectionId, 0, [
        { ...active, cursor: 1, scheduler, reviewedToday: 0, hasMore: false, changes: [],
          deletedCardIds: [2], deletedNoteIds: [1] },
      ], [{ eventId: event.id, status: 'conflict', result: { reason: 'intervening_note_edit', pc } }]);
      const local = await db.readProfile(active.profileId);
      if (local.cards.length || local.notes.size) throw new Error('Active stores were not pruned');
      const [row] = await db.queue(active.profileId);
      root.render(h(ConflictResolver, { row, store: { profileQueue: [row] }, close() {} }));
    },
    async startBackup() {
      const blob = new Blob(['fixture media'], { type: 'image/png' });
      const hash = await sha256(blob);
      const ref = { id: hash, sha256: hash, name: 'ht_' + hash + '.png', mime: blob.type, size: blob.size };
      await db.recordEdit({ ...identity, kind: 'note-edit', media_refs: [ref], fields: { Front: 'Edited' },
        baseRevision: { note: 10 } }, null, [{ ...ref, blob, status: 'local' }]);
      await db.saveDriveAuthSession({ accessToken: 'fixture', expiresAt: Date.now() + 600000,
        userDisplayName: 'Fixture', userEmail: 'fixture@example.invalid', connectedAt: createdAt, source: 'gis' });
      let notify;
      const lookupStarted = new Promise(resolve => { notify = resolve; });
      let release;
      const lookupGate = new Promise(resolve => { release = resolve; });
      const getMedia = AnkiDb.prototype.getMedia;
      AnkiDb.prototype.getMedia = async function (...args) {
        notify();
        await lookupGate;
        return getMedia.apply(this, args);
      };
      AnkiDrive.prototype.resolveRoot = async () => 'root';
      AnkiDrive.prototype.child = async (_, name) => name;
      AnkiDrive.prototype.existingMedia = async () => undefined;
      let uploads = 0;
      let ids = 0;
      AnkiDrive.prototype.newId = async () => 'fixture' + ++ids;
      AnkiDrive.prototype.upload = async id => { uploads++; return id; };
      function BackupHarness() {
        window.store = useAnkiStore();
        return null;
      }
      root.render(h(BackupHarness));
      await Promise.race([lookupStarted, new Promise((_, reject) => setTimeout(() => {
        reject(new Error('Backup did not reach media lookup: ' + JSON.stringify(window.store?.driveError)));
      }, 5000))]);
      return window.finishBackup = async mode => {
        const put = IDBObjectStore.prototype.put;
        let writes = 0;
        IDBObjectStore.prototype.put = function (...args) {
          writes++;
          return put.apply(this, args);
        };
        if (mode === 'preview') await window.store.enterPreviewMode();
        else window.store.enterDryRunMode();
        release();
        return () => ({ uploads, writes });
      };
    },
  };
}"""


def open_fixture(browser, url, width, theme):
    ctx = browser.new_context(viewport={'width': width, 'height': 770}, is_mobile=True, has_touch=True,
                              color_scheme=theme, service_workers='block', reduced_motion='reduce')
    origin = url.rstrip('/')
    ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(origin + '/') else route.abort())
    ctx.route('**/__phase7b_fixture', lambda route: route.fulfill(content_type='text/html', body=f"""
      <!doctype html><html lang="ar" dir="rtl" data-theme="{theme}">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/src/index.css"><div id="root"></div></html>"""))
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(origin + '/__phase7b_fixture')
    page.evaluate(FIXTURE)
    return ctx, page, errors


def check_backup(browser, url, engine, mode, baseline):
    ctx, page, errors = open_fixture(browser, url, 320, 'light')
    try:
        page.evaluate("async () => { await fixture.startBackup(); }")
        page.evaluate("async mode => { window.backupCounts = await finishBackup(mode); }", mode)
        page.wait_for_function("() => !store.driveBusy")
        result = page.evaluate('backupCounts()')
        print(engine, mode, 'backup', json.dumps(result), flush=True)
        assert not errors, errors
        assert result['uploads'] > 0 and result['writes'] > 0 if baseline else result == {'uploads': 0, 'writes': 0}, result
    finally:
        ctx.close()


def check_ui(browser, url, engine, width, theme, baseline):
    ctx, page, errors = open_fixture(browser, url, width, theme)
    try:
        status = page.get_by_test_id('anki-bridge-status')
        warnings = {
            'media': 'مزامنة الوسائط معطّلة',
            'profile': 'ملف أنكي المفتوح مختلف',
            'active': 'تطبيق أنكي على الحاسوب يجري مزامنة حالياً، حاول مرة أخرى بعد لحظات',
        }
        for scenario, warning in warnings.items():
            page.evaluate("async scenario => { await fixture.renderStatus(scenario); }", scenario)
            if baseline:
                page.evaluate('() => new Promise(requestAnimationFrame)')
                print(engine, scenario, 'warning', repr(status.inner_text() if status.count() else ''), flush=True)
                assert not status.count() or warning not in status.inner_text()
            else:
                expect(status).to_contain_text(warning)
                if scenario == 'media':
                    expect(status).to_contain_text('ثم أعد المزامنة مع أنكي ويب')
                assert page.evaluate('document.documentElement.scrollWidth - innerWidth') == 0
        if baseline:
            return
        page.evaluate("async () => { await fixture.renderConflict(); }")
        dialog = page.get_by_test_id('anki-conflict-resolver')
        expect(dialog).to_be_visible()
        expect(page.get_by_test_id('anki-conflict-close')).to_be_focused()
        original = dialog.get_by_text('نسخة الحاسوب الأصلية عند تسجيل التعارض', exact=True)
        if original.count():
            original.click()
        for value in ['معلّقة', '-1', 'Authoritative PC deck', 'Authoritative PC field', 'PC-tag']:
            expect(dialog).to_contain_text(value)
        assert page.evaluate('document.documentElement.scrollWidth - innerWidth') == 0
        assert dialog.evaluate('(e) => e.scrollWidth - e.clientWidth') == 0
        assert not errors, errors
        print(engine, theme, width, 'PASS warnings=3 conflict=1 overflow=0', flush=True)
    finally:
        ctx.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('--baseline', action='store_true', help='Reproduce the Phase 7 failures')
    args = parser.parse_args()
    with sync_playwright() as playwright:
        for engine in ['chromium', 'webkit']:
            browser = getattr(playwright, engine).launch()
            for mode in ['preview', 'dry-run']:
                check_backup(browser, args.url, engine, mode, args.baseline)
            for width in [320] if args.baseline else [320, 375]:
                for theme in ['light'] if args.baseline else ['light', 'dark']:
                    check_ui(browser, args.url, engine, width, theme, args.baseline)
            browser.close()
