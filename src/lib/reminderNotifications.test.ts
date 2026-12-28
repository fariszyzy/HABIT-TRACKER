import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PUSH_DEVICE_ID_STORAGE_KEY,
  PUSH_SERVICE_URL_STORAGE_KEY,
  PUSH_STATE_CHANGED_EVENT,
  buildReminderSchedulePayload,
  fetchVapidPublicKey,
  getNotificationPlatformInfo,
  getOrCreatePushDeviceId,
  getPushDeliveryMode,
  hasReminderFired,
  loadFiredReminders,
  makeReminderNotificationTag,
  markReminderFired,
  parseReminderTimeMinutes,
  readStoredPushSyncMeta,
  saveFiredReminders,
  sendCloudPushTest,
  showReminderNotification,
  subscribeToWebPush,
  syncPushReminders,
  unsubscribeFromWebPush,
  urlBase64ToUint8Array,
  validatePushServiceUrl,
  writeStoredPushSyncMeta,
} from './reminderNotifications.ts';
import type { Habit } from '../types/habit.ts';

const TODAY = '2026-12-28'; // Monday (weekday index 1)

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'hab_1',
    title: 'تمرين صباحي',
    note: '',
    habitType: 'build',
    icon: 'dumbbell',
    color: '#0F8A5F',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: '2026-12-01',
    endDate: '',
    reminderTime: '08:00',
    archived: false,
    order: 0,
    ...overrides,
  };
}

function withGlobals(
  overrides: Record<string, unknown>,
  fn: () => Promise<void> | void
): Promise<void> | void {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [k, v] of Object.entries(overrides)) {
    saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, {
      value: v,
      configurable: true,
      writable: true,
    });
  }
  const restore = () => {
    for (const [k, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete (globalThis as Record<string, unknown>)[k];
    }
  };
  try {
    const out = fn();
    if (out && typeof (out as Promise<void>).then === 'function') {
      return (out as Promise<void>).finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

describe('reminderNotifications — SW display, VAPID conversion, URL validation, push sync', () => {
  it('validates push service URLs strictly (HTTPS or localhost only, no creds)', () => {
    assert.equal(validatePushServiceUrl('  https://push.eqaa.app/// '), 'https://push.eqaa.app');
    assert.equal(validatePushServiceUrl('https://push.eqaa.app/api/'), 'https://push.eqaa.app/api');
    assert.equal(validatePushServiceUrl('http://localhost:8787/'), 'http://localhost:8787');
    assert.equal(validatePushServiceUrl('http://127.0.0.1:8787/push/'), 'http://127.0.0.1:8787/push');
    assert.equal(validatePushServiceUrl('http://insecure.example.com'), null);
    assert.equal(validatePushServiceUrl('javascript:alert(1)'), null);
    assert.equal(validatePushServiceUrl('https://user:pass@push.eqaa.app'), null);
    assert.equal(validatePushServiceUrl('   '), null);
  });

  it('converts URL-safe base64 VAPID keys into Uint8Array and rejects invalid input', () => {
    const sample = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
    const b64url = Buffer.from(sample).toString('base64url');
    assert.deepEqual([...urlBase64ToUint8Array(b64url)], [...sample]);
    assert.throws(() => urlBase64ToUint8Array(''));
    assert.throws(() => urlBase64ToUint8Array('not valid!@#'));
    assert.throws(() => urlBase64ToUint8Array('abcde')); // length % 4 === 1
  });

  it('parses HH:MM times strictly and builds deterministic tags', () => {
    assert.equal(parseReminderTimeMinutes('00:00'), 0);
    assert.equal(parseReminderTimeMinutes('08:30'), 510);
    assert.equal(parseReminderTimeMinutes('23:59'), 1439);
    assert.equal(parseReminderTimeMinutes('24:00'), null);
    assert.equal(parseReminderTimeMinutes('8:00'), null);
    assert.equal(parseReminderTimeMinutes(''), null);
    assert.equal(makeReminderNotificationTag('hab_1', TODAY), `eqaa-habit-hab_1-${TODAY}`);
  });

  it('detects iPadOS Safari tab vs installed Standalone PWA accurately', async () => {
    await withGlobals(
      {
        navigator: {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
          platform: 'MacIntel',
          maxTouchPoints: 5,
          standalone: false,
        },
        window: { matchMedia: () => ({ matches: false }) },
      },
      () => {
        const info = getNotificationPlatformInfo();
        assert.equal(info.isIOS, true);
        assert.equal(info.isStandalone, false);
        assert.equal(info.requiresHomeScreenInstall, true);
      }
    );

    await withGlobals(
      {
        navigator: {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
          platform: 'MacIntel',
          maxTouchPoints: 5,
          standalone: true,
        },
        window: { matchMedia: () => ({ matches: false }) },
      },
      () => {
        const info = getNotificationPlatformInfo();
        assert.equal(info.isIOS, true);
        assert.equal(info.isStandalone, true);
        assert.equal(info.requiresHomeScreenInstall, false);
      }
    );
  });

  it('prefers SW showNotification, reports failure loudly instead of swallowing, and falls back only when SW is absent', async () => {
    let swArgs: [string, NotificationOptions | undefined] | null = null;
    await withGlobals(
      {
        navigator: {
          serviceWorker: {
            ready: Promise.resolve({
              showNotification: async (title: string, opts?: NotificationOptions) => {
                swArgs = [title, opts];
              },
            }),
          },
        },
        Notification: class {
          static permission = 'granted';
          constructor() {
            throw new TypeError('Illegal constructor');
          }
        },
      },
      async () => {
        const res = await showReminderNotification({
          title: 'إيقاع — اختبار',
          body: 'تجربة',
          tag: 'eqaa-habit-test-2026-12-28',
        });
        assert.deepEqual(res, { delivered: true, channel: 'sw' });
        assert.equal(swArgs?.[0], 'إيقاع — اختبار');
        assert.equal(swArgs?.[1]?.tag, 'eqaa-habit-test-2026-12-28');
      }
    );

    // SW throws -> must return failed with error, NOT fall back to Notification or swallow
    await withGlobals(
      {
        navigator: {
          serviceWorker: {
            ready: Promise.resolve({
              showNotification: async () => {
                throw new Error('SW permission denied');
              },
            }),
          },
        },
        Notification: class {
          static permission = 'granted';
          constructor() {
            throw new Error('Should not have called window Notification');
          }
        },
      },
      async () => {
        const res = await showReminderNotification({
          title: 'test',
          body: 'body',
          tag: 't1',
        });
        assert.equal(res.delivered, false);
        assert.equal(res.channel, 'failed');
        assert.match(res.error ?? '', /SW permission denied/);
      }
    );

    // No SW at all -> falls back to window Notification
    let windowTitle = '';
    await withGlobals(
      {
        navigator: {},
        Notification: class {
          static permission = 'granted';
          constructor(title: string) {
            windowTitle = title;
          }
        },
      },
      async () => {
        const res = await showReminderNotification({
          title: 'window fallback',
          body: 'body',
          tag: 't2',
        });
        assert.deepEqual(res, { delivered: true, channel: 'window' });
        assert.equal(windowTitle, 'window fallback');
      }
    );
  });

  it('builds normalized reminder schedule with mutedDateKeys for completed/excused/every_n_days habits', () => {
    const habits: Habit[] = [
      makeHabit({ id: 'h_done', title: 'منجزة', reminderTime: '08:00' }),
      makeHabit({ id: 'h_excused', title: 'معذورة', reminderTime: '09:00' }),
      makeHabit({ id: 'h_alt', title: 'يوم عن يوم', cadenceType: 'every_other_day', everyOtherOffset: 1, reminderTime: '10:00' }),
      makeHabit({ id: 'h_every3', title: 'كل 3 أيام', cadenceType: 'every_n_days', startDate: '2026-12-27', intervalDays: 3, reminderTime: '11:00' }),
      makeHabit({ id: 'h_none', title: 'بلا تذكير', reminderTime: '' }),
    ];

    const payload = buildReminderSchedulePayload(
      habits,
      { [`h_done_${TODAY}`]: true },
      { [`h_excused_${TODAY}`]: true },
      TODAY
    );

    assert.equal(payload.length, 4);
    assert.deepEqual(payload.map((r) => r.habitId), ['h_alt', 'h_done', 'h_every3', 'h_excused']);

    const doneEntry = payload.find((r) => r.habitId === 'h_done')!;
    assert.deepEqual(doneEntry.daysOfWeek, [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(doneEntry.enabled, true);
    assert.deepEqual(doneEntry.mutedDateKeys, [TODAY]);

    const excusedEntry = payload.find((r) => r.habitId === 'h_excused')!;
    assert.deepEqual(excusedEntry.mutedDateKeys, [TODAY]);

    const altEntry = payload.find((r) => r.habitId === 'h_alt')!;
    assert.deepEqual(altEntry.daysOfWeek, [1, 3, 5]);
    assert.deepEqual(altEntry.mutedDateKeys, []);

    const every3 = payload.find((r) => r.habitId === 'h_every3')!;
    assert.ok(every3.mutedDateKeys.includes('2026-12-28'), '2026-12-28 is not due (start 2026-12-27, every 3 days)');
    assert.ok(!every3.mutedDateKeys.includes('2026-12-30'), '2026-12-30 IS due (delta 3)');
  });

  it('prunes fired reminders from previous dates when loading/saving', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      'iqa_fired_reminders_v1',
      JSON.stringify({ '2026-12-27': ['old_hab'], [TODAY]: ['h1'] })
    );
    const loaded = loadFiredReminders(TODAY, storage);
    assert.deepEqual(loaded, { [TODAY]: ['h1'] });
    assert.equal(hasReminderFired(loaded, 'h1', TODAY), true);
    assert.equal(hasReminderFired(loaded, 'old_hab', '2026-12-27'), false);

    const updated = markReminderFired(loaded, 'h2', TODAY);
    saveFiredReminders(updated, TODAY, storage);
    assert.deepEqual(loadFiredReminders(TODAY, storage), { [TODAY]: ['h1', 'h2'] });
  });

  it('runs full Web Push REST contract: vapid key, subscribe, sync (including 410 expiry), test, unsubscribe', async () => {
    const storage = new MemoryStorage();
    storage.setItem(PUSH_SERVICE_URL_STORAGE_KEY, 'https://push.eqaa.test');
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
    let unsubscribed = false;
    let subscribeKey: BufferSource | undefined;

    const fakeSub = {
      endpoint: 'https://web.push.apple.com/mock-endpoint',
      toJSON: () => ({ endpoint: 'https://web.push.apple.com/mock-endpoint', keys: { p256dh: 'p', auth: 'a' } }),
      unsubscribe: async () => {
        unsubscribed = true;
        return true;
      },
    };

    const vapidKeyB64 = Buffer.from(new Uint8Array(65).fill(7)).toString('base64url');
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ url, method, body });
      if (url.endsWith('/push/vapid-public-key')) {
        return new Response(JSON.stringify({ publicKey: vapidKeyB64 }), { status: 200 });
      }
      if (url.endsWith('/push/reminders') && method === 'PUT' && body?.deviceId === 'expired-device') {
        return new Response(JSON.stringify({ error: 'gone' }), { status: 410 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    await withGlobals(
      {
        PushManager: class {},
        window: { matchMedia: () => ({ matches: true }) },
        navigator: {
          userAgent: 'iPad',
          platform: 'MacIntel',
          maxTouchPoints: 5,
          standalone: true,
          serviceWorker: {
            ready: Promise.resolve({
              pushManager: {
                getSubscription: async () => null,
                subscribe: async (opts: { applicationServerKey: BufferSource }) => {
                  subscribeKey = opts.applicationServerKey;
                  return fakeSub;
                },
              },
            }),
          },
        },
        Notification: { permission: 'granted' },
      },
      async () => {
        assert.equal(await fetchVapidPublicKey('https://push.eqaa.test', mockFetch), vapidKeyB64);

        const subRes = await subscribeToWebPush({
          habits: [makeHabit({ id: 'h_push' })],
          logs: { [`h_push_${TODAY}`]: true },
          excuses: {},
          todayKey: TODAY,
          storage,
          fetchImpl: mockFetch,
        });
        assert.equal(subRes.ok, true);
        assert.equal(subRes.mode, 'web-push-active');
        assert.equal(getPushDeliveryMode(storage), 'web-push-active');
        assert.ok(subscribeKey instanceof Uint8Array && subscribeKey.byteLength === 65);

        const deviceId = getOrCreatePushDeviceId(storage);
        assert.equal(storage.getItem(PUSH_DEVICE_ID_STORAGE_KEY), deviceId);
        const postCall = calls.find((c) => c.method === 'POST' && c.url.endsWith('/push/subscribe'));
        assert.ok(postCall);
        assert.equal(postCall.body?.deviceId, deviceId);
        const postedReminders = postCall.body?.reminders as Array<{ habitId: string; mutedDateKeys: string[] }>;
        assert.deepEqual(postedReminders[0].mutedDateKeys, [TODAY]);

        const testRes = await sendCloudPushTest({ storage, fetchImpl: mockFetch });
        assert.equal(testRes.ok, true);

        const syncRes = await syncPushReminders({
          habits: [makeHabit({ id: 'h_push' })],
          logs: {},
          excuses: {},
          todayKey: TODAY,
          storage,
          fetchImpl: mockFetch,
        });
        assert.equal(syncRes.ok, true);

        // 410 clears stored push sync meta so local fallback resumes
        const expiredRes = await syncPushReminders({
          habits: [makeHabit({ id: 'h_push' })],
          logs: {},
          excuses: {},
          todayKey: TODAY,
          deviceId: 'expired-device',
          storage,
          fetchImpl: mockFetch,
        });
        assert.equal(expiredRes.subscriptionMissing, true);
        assert.equal(readStoredPushSyncMeta(storage), null);
        assert.equal(getPushDeliveryMode(storage), 'local-sw');

        const unsubRes = await unsubscribeFromWebPush({ storage, fetchImpl: mockFetch });
        assert.equal(unsubRes.ok, true);
        assert.ok(
          calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/push/subscribe')),
          'Expected DELETE /push/subscribe'
        );
        assert.equal(unsubscribed, false, 'getSubscription returned null so unsubscribe skipped');
      }
    );
  });

  for (const retryFailure of [401, 503, 'network'] as const) {
    it(`Astra delta: 401 -> ${retryFailure} persists the foreground reminder fallback`, async () => {
      const storage = new MemoryStorage();
      const pushUrl = 'https://push.eqaa.test';
      const oldDeviceId = getOrCreatePushDeviceId(storage);
      storage.setItem(PUSH_SERVICE_URL_STORAGE_KEY, pushUrl);
      writeStoredPushSyncMeta({
        deviceId: oldDeviceId,
        pushUrl,
        active: true,
        subscribedAt: new Date().toISOString(),
        endpoint: 'https://web.push.apple.com/endpoint-v1',
      }, storage);
      // The previous subscription metadata survived token loss and endpoint rotation.
      const endpoint = 'https://web.push.apple.com/endpoint-v2';
      const requests: { deviceId: string; subscription: { endpoint: string } }[] = [];
      const deliveryModesOnChange: string[] = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        if (String(input) === `${pushUrl}/push/vapid-public-key`) {
          return Response.json({ publicKey: Buffer.alloc(65, 9).toString('base64url') });
        }
        assert.equal(String(input), `${pushUrl}/push/subscribe`);
        assert.equal(new Headers(init?.headers).get('Authorization'), null);
        requests.push(JSON.parse(String(init?.body)));
        if (requests.length === 1) return new Response(null, { status: 401 });
        if (retryFailure === 'network') throw new TypeError('Network request failed');
        return new Response(null, { status: retryFailure });
      };

      await withGlobals({
        PushManager: class {},
        window: {
          localStorage: storage,
          dispatchEvent: (event: Event) => {
            if (event.type === PUSH_STATE_CHANGED_EVENT) deliveryModesOnChange.push(getPushDeliveryMode());
          },
        },
        navigator: {
          onLine: true,
          serviceWorker: {
            ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint }) } }),
          },
        },
        Notification: { permission: 'granted' },
      }, async () => {
        assert.equal(getPushDeliveryMode(), 'web-push-active');
        const result = await subscribeToWebPush({ habits: [], logs: {}, excuses: {}, todayKey: TODAY, fetchImpl });
        assert.equal(result.ok, false);
        assert.equal(result.mode, 'local-sw');
        assert.equal(requests.length, 2);
        assert.equal(requests[0].deviceId, oldDeviceId);
        assert.notEqual(requests[1].deviceId, oldDeviceId);
        assert.ok(requests.every(request => request.subscription.endpoint === endpoint));
        // This is the mode read by the hook's foreground suppression guard.
        assert.equal(getPushDeliveryMode(), 'local-sw');
        assert.equal(readStoredPushSyncMeta(storage), null);
        assert.deepEqual(deliveryModesOnChange, ['local-sw']);
      });
    });
  }

  it('Astra repro 4b: re-subscribing after pushToken is cleared and endpoint rotates rotates deviceId and succeeds without 401 lockout', async () => {
    const storage = new MemoryStorage();
    storage.setItem(PUSH_SERVICE_URL_STORAGE_KEY, 'https://push.eqaa.test');
    let endpoint = 'https://web.push.apple.com/endpoint-v1';
    const devices = new Map<string, { endpoint: string; token: string }>();
    let tokenSeq = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/push/vapid-public-key')) {
        return new Response(
          JSON.stringify({ publicKey: Buffer.from(new Uint8Array(65).fill(9)).toString('base64url') }),
          { status: 200 },
        );
      }
      if (url.endsWith('/push/subscribe') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { deviceId: string; subscription: { endpoint: string } };
        const auth = new Headers(init?.headers).get('Authorization');
        const existing = devices.get(body.deviceId);
        if (existing) {
          if (auth) {
            if (auth !== `Bearer ${existing.token}`) {
              return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
            }
          } else if (existing.endpoint !== body.subscription.endpoint) {
            return new Response(JSON.stringify({ error: 'device_token_required' }), { status: 401 });
          }
        }
        const pushToken = `tok-${++tokenSeq}`;
        devices.set(body.deviceId, { endpoint: body.subscription.endpoint, token: pushToken });
        return new Response(JSON.stringify({ ok: true, pushToken }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    await withGlobals(
      {
        PushManager: class {},
        window: { matchMedia: () => ({ matches: true }) },
        navigator: {
          userAgent: 'iPad',
          platform: 'MacIntel',
          maxTouchPoints: 5,
          standalone: true,
          serviceWorker: {
            ready: Promise.resolve({
              pushManager: {
                getSubscription: async () => ({
                  endpoint,
                  toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
                  unsubscribe: async () => true,
                }),
              },
            }),
          },
        },
        Notification: { permission: 'granted' },
      },
      async () => {
        // Initial subscribe succeeds
        const first = await subscribeToWebPush({
          habits: [],
          logs: {},
          excuses: {},
          todayKey: TODAY,
          storage,
          fetchImpl: mockFetch,
        });
        assert.equal(first.ok, true);
        const firstDeviceId = first.deviceId!;

        // Simulate pushToken cleared (e.g., partial storage loss) and browser rotated push endpoint
        storage.removeItem('iqa_push_auth_token_v1');
        endpoint = 'https://web.push.apple.com/endpoint-v2';

        // Re-subscribing must recover cleanly (rotate deviceId and obtain a new pushToken)
        const second = await subscribeToWebPush({
          habits: [],
          logs: {},
          excuses: {},
          todayKey: TODAY,
          storage,
          fetchImpl: mockFetch,
        });
        assert.equal(second.ok, true, `Expected re-subscribe recovery, got: ${second.error}`);
        assert.notEqual(second.deviceId, firstDeviceId);
        assert.equal(storage.getItem('iqa_push_auth_token_v1'), 'tok-2');
      },
    );
  });
});
