import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';

type Listener = (event: unknown) => void;

interface ClientStub {
  url: string;
  focused?: boolean;
  visibilityState?: string;
  focusedCalled: boolean;
  navigatedTo?: string;
  focus(): Promise<ClientStub>;
  navigate(url: string): Promise<ClientStub>;
}

function loadBuiltSw(clientsList: ClientStub[] = []) {
  const swPath = resolve(process.cwd(), 'dist/sw.js');
  assert.ok(existsSync(swPath), 'dist/sw.js must exist (run npm run build first)');
  const source = readFileSync(swPath, 'utf8');

  const listeners = new Map<string, Listener[]>();
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  const openedUrls: string[] = [];
  let skipWaitingCount = 0;
  let clientsClaimCount = 0;

  const selfMock = {
    location: { origin: 'https://eqaa.test', href: 'https://eqaa.test/sw.js' },
    registration: {
      scope: 'https://eqaa.test/',
      showNotification: async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      },
    },
    clients: {
      claim: async () => {
        clientsClaimCount += 1;
      },
      matchAll: async () => clientsList,
      openWindow: async (url: string) => {
        openedUrls.push(url);
        return null;
      },
    },
    skipWaiting: async () => {
      skipWaitingCount += 1;
    },
    addEventListener: (type: string, cb: Listener) => {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    },
    removeEventListener: () => {},
    caches: undefined,
  };

  const sandbox = {
    self: selfMock,
    location: selfMock.location,
    URL,
    Request: class MockRequest {
      url: string;
      method = 'GET';
      constructor(url: string) {
        this.url = url;
      }
    },
    Response: class MockResponse {},
    Headers: class MockHeaders {},
    caches: {
      open: async () => ({
        put: async () => {},
        match: async () => undefined,
        keys: async () => [],
        delete: async () => false,
      }),
      keys: async () => [],
      delete: async () => false,
      match: async () => undefined,
    },
    fetch: async () => ({ ok: true, status: 200 }),
    console,
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(source, sandbox, { filename: 'dist/sw.js' });

  const emit = async (type: string, event: Record<string, unknown>) => {
    const waiters: Promise<unknown>[] = [];
    const ev = {
      ...event,
      waitUntil: (p: Promise<unknown>) => {
        waiters.push(p);
      },
    };
    for (const cb of listeners.get(type) ?? []) {
      cb(ev);
    }
    await Promise.all(waiters);
  };

  return {
    source,
    listeners,
    shown,
    openedUrls,
    emit,
    getSkipWaitingCount: () => skipWaitingCount,
    getClientsClaimCount: () => clientsClaimCount,
  };
}

describe('compiled dist/sw.js runtime behavior', () => {
  it('registers push, notificationclick, and SKIP_WAITING handlers plus precache manifest', async () => {
    const sw = loadBuiltSw();
    assert.ok(sw.listeners.has('push'), 'Expected push listener');
    assert.ok(sw.listeners.has('notificationclick'), 'Expected notificationclick listener');
    assert.ok(sw.listeners.has('message'), 'Expected message listener');
    assert.match(sw.source, /index\.html/, 'Expected index.html in precache manifest');
    assert.match(sw.source, /manifest\.webmanifest/, 'Expected manifest.webmanifest in precache manifest');

    const before = sw.getSkipWaitingCount();
    await sw.emit('message', { data: { type: 'SKIP_WAITING' } });
    assert.equal(sw.getSkipWaitingCount(), before + 1);
  });

  it('handles standard JSON push payloads with RTL Arabic options and deterministic tag', async () => {
    const sw = loadBuiltSw();
    await sw.emit('push', {
      data: {
        text: () =>
          JSON.stringify({
            title: 'إيقاع — قراءة',
            body: 'حان وقت إنجاز عادتك.',
            habitId: 'hab_9',
            dateKey: '2026-12-28',
            url: '/habits?focus=hab_9',
          }),
      },
    });

    assert.equal(sw.shown.length, 1);
    assert.equal(sw.shown[0].title, 'إيقاع — قراءة');
    assert.equal(sw.shown[0].options.tag, 'eqaa-habit-hab_9-2026-12-28');
    assert.equal(sw.shown[0].options.icon, '/pwa-192x192.png');
    assert.equal(sw.shown[0].options.badge, '/pwa-192x192.png');
    assert.equal(sw.shown[0].options.dir, 'rtl');
    assert.equal(sw.shown[0].options.lang, 'ar');
    assert.deepEqual(
      { ...(sw.shown[0].options.data as Record<string, unknown>) },
      {
        url: '/habits?focus=hab_9',
        habitId: 'hab_9',
        dateKey: '2026-12-28',
      }
    );
  });

  it('handles Declarative Web Push payloads, plain-text fallbacks, and blocks cross-origin URLs', async () => {
    const sw = loadBuiltSw();
    await sw.emit('push', {
      data: {
        text: () =>
          JSON.stringify({
            web_push: 8030,
            notification: {
              title: 'إعلان Declarative',
              body: 'تذكير خلفية',
              navigate: 'https://evil.example/steal',
              tag: 'decl-1',
            },
          }),
      },
    });

    assert.equal(sw.shown.length, 1);
    assert.equal(sw.shown[0].title, 'إعلان Declarative');
    assert.equal(sw.shown[0].options.tag, 'decl-1');
    assert.equal((sw.shown[0].options.data as { url: string }).url, '/');

    await sw.emit('push', {
      data: { text: () => 'تذكير نصي بسيط' },
    });
    assert.equal(sw.shown.length, 2);
    assert.equal(sw.shown[1].title, 'إيقاع');
    assert.equal(sw.shown[1].options.body, 'تذكير نصي بسيط');
  });

  it('closes notification and focuses/navigates existing window or opens a new window', async () => {
    let closedCount = 0;
    const existing: ClientStub = {
      url: 'https://eqaa.test/',
      focused: false,
      visibilityState: 'hidden',
      focusedCalled: false,
      async focus() {
        this.focusedCalled = true;
        return this;
      },
      async navigate(url: string) {
        this.navigatedTo = url;
        return this;
      },
    };

    const sw1 = loadBuiltSw([existing]);
    await sw1.emit('notificationclick', {
      notification: {
        data: { url: '/?tab=habits' },
        close: () => {
          closedCount += 1;
        },
      },
    });
    assert.equal(closedCount, 1);
    assert.equal(existing.navigatedTo, 'https://eqaa.test/?tab=habits');
    assert.equal(existing.focusedCalled, true);

    const sw2 = loadBuiltSw([]);
    await sw2.emit('notificationclick', {
      notification: {
        data: { url: '/?tab=habits' },
        close: () => {
          closedCount += 1;
        },
      },
    });
    assert.equal(closedCount, 2);
    assert.deepEqual(sw2.openedUrls, ['https://eqaa.test/?tab=habits']);
  });
});
