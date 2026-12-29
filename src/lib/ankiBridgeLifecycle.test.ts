import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnkiWebSync } from '../types/anki';
import * as bridge from './ankiConnect';

const url = 'https://bridge.invalid';
const token = 'phase-6b-fixture';
const identity = { profileId: 'profile', collectionId: 'collection' };
const capabilities = { ensure_ready: true, ankiweb_sync: true, conflict_resolutions: true, conflict_evidence_snapshots: true };
const ready = { ready: true, ...identity, anki_lifecycle: 'running', capabilities };
const web = (collection_status: AnkiWebSync['collection_status'], media_status: AnkiWebSync['media_status'] = 'idle',
  last_error_code: string | null = null): AnkiWebSync => ({
  pending: collection_status === 'pending', collection_status, media_status, last_error_code,
  last_write_committed_at: null, last_collection_sync_at: null, last_media_sync_at: null,
  last_synced_at: null, retry_at: null, last_error_message: null, last_error: null,
});
const json = (body: unknown, status = 200) => Response.json(body, { status });

test('Phase 7B recognizes wrong_profile from health last_launch_error', async t => {
  t.mock.method(globalThis, 'fetch', async () => json({
    ready: false, last_launch_error: 'wrong_profile', anki_lifecycle: 'error',
  }));
  await assert.rejects(bridge.readBridgeDecks(url, token, { launch: true }), { code: 'wrong_profile' });
});

test('Phase 7B maps both HTTP 409 launch-error fields and retryable Desktop sync', async t => {
  let body: { last_launch_error?: string; error?: string } = {};
  let status = 409;
  t.mock.method(globalThis, 'fetch', async (endpoint: URL) => endpoint.pathname === '/v1/health'
    ? json({ ready: false, anki_lifecycle: 'stopped', capabilities })
    : json({ status: 'error', anki_lifecycle: 'error', ...body }, status));
  for (body of [{ last_launch_error: 'wrong_profile' }, { error: 'wrong_profile' }]) {
    await assert.rejects(bridge.readBridgeDecks(url, token, { launch: true }), {
      status: 409, code: 'wrong_profile', message: bridge.WRONG_ANKI_PROFILE,
    });
  }
  status = 503;
  body = { error: 'anki_sync_active' };
  await assert.rejects(bridge.requestAnkiWebSync(url, token, new AbortController().signal), {
    status: 503, code: 'anki_sync_active', message: bridge.ANKI_SYNC_ACTIVE,
  });
});

test('Phase 7B stops AnkiWeb polling on media_sync_disabled even with pending media work', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => json(ready));
  for (const media of ['unknown', 'pending'] as const) {
    await bridge.watchAnkiWebSync(url, token, { ankiweb_sync: {
      ...web('synced', media, 'media_sync_disabled'), pending: true,
      last_error_message: 'Enable media sync in Anki Desktop, then request AnkiWeb sync again.',
    } }, {});
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('Phase 7B omits new routes against a legacy Bridge with rejected preflights', async t => {
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (endpoint: URL) => {
    paths.push(endpoint.pathname);
    if (endpoint.pathname === '/v1/health') return json({ ready: false, anki_lifecycle: 'stopped' });
    throw new TypeError('CORS preflight returned HTTP 403');
  });
  await assert.rejects(bridge.readBridgeDecks(url, token, { launch: true }));
  assert.equal(await bridge.requestAnkiWebSync(url, token, new AbortController().signal).catch(() => 'preflight'), undefined);
  assert.ok(paths.every(path => path === '/v1/health'), paths.join(', '));
});

test('stopped Desktop launches on Connect and the original deck request resumes', async t => {
  const states = [{ ready: false, anki_lifecycle: 'stopped', capabilities },
    { ready: false, anki_lifecycle: 'starting', capabilities }, ready];
  const calls = t.mock.method(globalThis, 'fetch', async (endpoint: URL, init: RequestInit) => {
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer ' + token);
    if (endpoint.pathname === '/v1/health') return json(states.shift());
    if (endpoint.pathname === '/anki/ensure-ready') {
      assert.equal(init.method, 'POST');
      assert.equal(init.body, undefined);
      return json({ status: 'starting', anki_lifecycle: 'starting' }, 202);
    }
    return json({ ...identity, decks: [] });
  });
  const seen: string[] = [];
  const listing = await bridge.readBridgeDecks(url, token, {
    launch: true, onHealth: health => seen.push(health.anki_lifecycle ?? ''),
  });
  assert.equal(listing.collectionId, identity.collectionId);
  assert.deepEqual(seen, ['stopped', 'starting', 'starting', 'running']);
  assert.deepEqual(calls.mock.calls.map(call => (call.arguments[0] as URL).pathname),
    ['/v1/health', '/anki/ensure-ready', '/v1/health', '/v1/health', '/v1/decks']);
});

test('manual AnkiWeb sync uses an empty POST and handles busy and absent endpoints', async t => {
  let status = 202;
  const sync = web('pending');
  t.mock.method(globalThis, 'fetch', async (endpoint: URL, init: RequestInit) => {
    if (endpoint.pathname === '/v1/health') return json(ready);
    assert.equal(endpoint.pathname, '/sync/ankiweb');
    assert.equal(init.method, 'POST');
    assert.equal(init.body, undefined);
    return json(status === 202 ? { ankiweb_sync: sync } : { error: 'bridge_busy' }, status);
  });
  assert.deepEqual(await bridge.requestAnkiWebSync(url, token, new AbortController().signal), sync);
  for (status of [404, 405]) assert.equal(await bridge.requestAnkiWebSync(url, token, new AbortController().signal), undefined);
  status = 503;
  await assert.rejects(bridge.requestAnkiWebSync(url, token, new AbortController().signal), { code: 'bridge_busy' });
});

test('terminal AnkiWeb states make zero follow-up health requests', async t => {
  let current = web('idle');
  const fetch = t.mock.method(globalThis, 'fetch', async () => json({ ...ready, ankiweb_sync: current }));
  for (const state of ['synced', 'idle', 'full_sync_required', 'auth_required', 'wrong_profile', 'error'] as const) {
    await bridge.watchAnkiWebSync(url, token, { ankiweb_sync: web(state) }, {
      signal: new AbortController().signal,
    });
  }
  await bridge.watchAnkiWebSync(url, token, { ankiweb_sync: web('pending', 'pending', 'addon_update_required') }, {
    signal: new AbortController().signal,
  });
  assert.equal(fetch.mock.callCount(), 0);

  for (current of [
    web('synced'), web('idle'), web('full_sync_required'), web('auth_required'), web('wrong_profile'), web('error'),
    web('pending', 'pending', 'addon_update_required'),
  ]) {
    const previous = fetch.mock.callCount();
    await bridge.watchAnkiWebSync(url, token, undefined, {});
    assert.equal(fetch.mock.callCount(), previous + 1);
  }
});

test('a 503 startup response retries the same Anki request exactly once after readiness', async t => {
  const paths: string[] = [];
  const readiness = bridge.createBridgeReadiness(url, token, { launch: true });
  let first = true;
  t.mock.method(globalThis, 'fetch', async (endpoint: URL) => {
    paths.push(endpoint.pathname);
    if (endpoint.pathname === '/anki/ensure-ready') return json({ status: 'starting' }, 202);
    return json(ready);
  });
  const send = async () => {
    paths.push('/sync/push');
    if (first) {
      first = false;
      return json({ error: 'anki_not_ready' }, 503);
    }
    return json({ ...identity, events: [] });
  };
  assert.equal((await readiness.request(send)).status, 200);
  assert.deepEqual(paths, ['/sync/push', '/v1/health', '/anki/ensure-ready', '/v1/health', '/sync/push']);
});

test('legacy health and unsupported ensure-ready remain compatible', async t => {
  let legacy = true;
  let unsupported = 404;
  let probes = 0;
  let launches = 0;
  t.mock.method(globalThis, 'fetch', async (endpoint: URL) => {
    if (endpoint.pathname === '/v1/health') return legacy ? json({ ready: true, ...identity })
      : json(probes++ ? ready : { ready: false, anki_lifecycle: 'starting', capabilities });
    if (endpoint.pathname === '/anki/ensure-ready') {
      launches++;
      return json({}, unsupported);
    }
    return json({ ...identity, decks: [] });
  });
  assert.equal((await bridge.readBridgeDecks(url, token, { launch: true })).profileId, identity.profileId);
  assert.equal(launches, 0);
  legacy = false;
  for (unsupported of [404, 405]) {
    probes = 0;
    assert.equal((await bridge.readBridgeDecks(url, token, { launch: true })).profileId, identity.profileId);
  }
  assert.equal(launches, 2);
});

test('passive reconnect samples stopped state once and leaves Desktop stopped', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => json({ ready: false, anki_lifecycle: 'stopped' }));
  await assert.rejects(bridge.readBridgeDecks(url, token), /غير جاهز/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('AnkiWeb waits for media after collection sync and stops at the first complete sample', async t => {
  const states = [web('synced', 'syncing'), web('synced', 'synced')];
  const fetch = t.mock.method(globalThis, 'fetch', async () => json({ ...ready, ankiweb_sync: states.shift() }));
  await bridge.watchAnkiWebSync(url, token, { ankiweb_sync: web('pending') }, {});
  assert.equal(fetch.mock.callCount(), 2);
});

test('abort clears a scheduled health probe and cancels one already in flight', async t => {
  const controller = new AbortController();
  const initial = { ankiweb_sync: web('pending') };
  const fetch = t.mock.method(globalThis, 'fetch', (_url: URL, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    controller.abort();
    assert.equal(init.signal?.aborted, true);
    reject(init.signal?.reason);
  }));
  const beforeProbe = new AbortController();
  const waiting = bridge.watchAnkiWebSync(url, token, initial, { signal: beforeProbe.signal });
  beforeProbe.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(bridge.watchAnkiWebSync(url, token, undefined, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('readiness and AnkiWeb observers apply separate hard caps and retain the fast health timeout', async t => {
  const durations: number[] = [];
  const capped: AbortController[] = [];
  t.mock.method(AbortSignal, 'timeout', (duration: number) => {
    durations.push(duration);
    const controller = new AbortController();
    if (duration === 60_000 || duration === 90_000) capped.push(controller);
    return controller.signal;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (endpoint: URL) =>
    endpoint.pathname === '/v1/health' ? json({ ready: false, anki_lifecycle: 'starting', capabilities }) : json({ status: 'starting' }, 202));
  const starting = bridge.createBridgeReadiness(url, token, {
    launch: true, onStarting: value => { if (value) queueMicrotask(() => capped.at(-1)?.abort()); },
  });
  await assert.rejects(starting.check(), /انتهت مهلة تشغيل أنكي/);
  const watching = bridge.watchAnkiWebSync(url, token, { ankiweb_sync: web('pending') }, {});
  capped.at(-1)?.abort();
  await assert.rejects(watching, /انتهت مهلة متابعة أنكي ويب/);
  assert.deepEqual(durations, [2_700, 60_000, 8_000, 90_000]);
  assert.equal(fetch.mock.callCount(), 2);
});
