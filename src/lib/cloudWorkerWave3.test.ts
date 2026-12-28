import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SyncView } from '../components/SyncView.tsx';
import { openAnkiDb } from './ankiDb.ts';
import { assertNoLocalSecretsInPayload } from './eqaaDriveSync.ts';
import * as googleDriveAuth from './googleDriveAuth.ts';
import * as reminderNotifications from './reminderNotifications.ts';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => (map.has(key) ? (map.get(key) ?? null) : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('Wave 3 Cloud Worker & Permanent Drive Auth (repro + regression)', () => {
  it('repro 1: Cloudflare Worker files exist for push, cron, and Google Drive OAuth broker', () => {
    const required = [
      'cloudflare-worker/package.json',
      'cloudflare-worker/tsconfig.json',
      'cloudflare-worker/wrangler.toml',
      'cloudflare-worker/.dev.vars.example',
      'cloudflare-worker/src/index.ts',
      'cloudflare-worker/src/webpush.ts',
      'cloudflare-worker/src/push.ts',
      'cloudflare-worker/src/driveAuth.ts',
    ];
    for (const rel of required) {
      assert.ok(existsSync(resolve(rel)), `Missing required Wave 3 file: ${rel}`);
    }
    const gitignore = readFileSync(resolve('.gitignore'), 'utf8');
    assert.match(gitignore, /^\.dev\.vars$/m, 'Root .gitignore must ignore .dev.vars');
  });

  it('repro 2: googleDriveAuth exchanges #eqaa_drive_otp, scrubs URL hash, persists cloud session token, and renews silently when PC Bridge is offline', async () => {
    const db = await openAnkiDb(`wave3-drive-otp-${crypto.randomUUID()}`);
    const nowMs = Date.now();
    const calls: Array<{ url: string; method: string; auth: string | null; body: string | null }> = [];
    const replacedUrls: string[] = [];
    const navigatedUrls: string[] = [];
    const cloudUrl = 'https://eqaa-cloud.example.workers.dev';

    try {
      const dbAny = db as unknown as Record<string, unknown>;
      assert.equal(typeof dbAny.getDriveCloudSessionToken, 'function', 'AnkiDb must expose getDriveCloudSessionToken');
      assert.equal(typeof dbAny.saveDriveCloudSessionToken, 'function', 'AnkiDb must expose saveDriveCloudSessionToken');
      assert.equal(typeof dbAny.clearDriveCloudSessionToken, 'function', 'AnkiDb must expose clearDriveCloudSessionToken');

      const configure = googleDriveAuth.__configureGoogleDriveAuthForTests as (
        overrides: Record<string, unknown>,
        options?: { resetState?: boolean; db?: typeof db | null }
      ) => void;

      configure(
        {
          now: () => nowMs,
          getCloudWorkerUrl: () => cloudUrl,
          getNativeBridge: () => undefined,
          getLocation: () => ({
            href: 'https://habit-tracker.example/app?tab=habits#eqaa_drive_otp=otp-abc-123',
            origin: 'https://habit-tracker.example',
            pathname: '/app',
            search: '?tab=habits',
            hash: '#eqaa_drive_otp=otp-abc-123',
          }),
          replaceHash: (cleanUrl: string) => {
            replacedUrls.push(cleanUrl);
          },
          navigateTo: (url: string) => {
            navigatedUrls.push(url);
          },
          fetchFn: async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            const headers = new Headers(init?.headers);
            calls.push({
              url,
              method: init?.method ?? 'GET',
              auth: headers.get('Authorization'),
              body: typeof init?.body === 'string' ? init.body : null,
            });
            if (url === `${cloudUrl}/auth/google/exchange`) {
              return new Response(
                JSON.stringify({
                  sessionToken: 'sess-opaque-xyz',
                  accessToken: 'ya29.from-otp',
                  expiresAt: nowMs + 3600_000,
                  userDisplayName: 'Faris',
                  userEmail: 'faris@example.com',
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
              );
            }
            if (url === `${cloudUrl}/auth/google/token`) {
              if (headers.get('Authorization') === 'Bearer sess-opaque-xyz') {
                return new Response(
                  JSON.stringify({
                    accessToken: 'ya29.renewed-24x7',
                    expiresAt: nowMs + 7200_000,
                    userDisplayName: 'Faris',
                    userEmail: 'faris@example.com',
                  }),
                  { status: 200, headers: { 'Content-Type': 'application/json' } }
                );
              }
              return new Response(JSON.stringify({ error: 'session_revoked' }), { status: 401 });
            }
            if (url === `${cloudUrl}/auth/google/disconnect`) {
              return new Response(JSON.stringify({ ok: true }), { status: 200 });
            }
            throw new Error(`Unexpected fetch: ${url}`);
          },
        },
        { db }
      );

      // 1) App boot exchanges OTP and scrubs URL hash immediately
      const hydrated = await googleDriveAuth.hydrateGoogleDriveAuth(db);
      assert.deepEqual(replacedUrls, ['/app?tab=habits']);
      assert.equal(hydrated.status, 'connected');
      assert.equal(hydrated.accessToken, 'ya29.from-otp');
      assert.equal(hydrated.source, 'cloud');
      assert.equal((hydrated as unknown as Record<string, unknown>).cloudSessionActive, true);
      assert.equal(await (dbAny.getDriveCloudSessionToken as () => Promise<string>)(), 'sess-opaque-xyz');

      // 2) After 60 min token expiry with PC Bridge offline, Cloud Worker renews silently
      await googleDriveAuth.markDriveTokenExpired();
      const renewed = await googleDriveAuth.refreshDriveAccessTokenSilently({ skipCache: true });
      assert.equal(renewed?.value, 'ya29.renewed-24x7');
      assert.equal(googleDriveAuth.getGoogleDriveAuthState().status, 'connected');
      assert.equal(googleDriveAuth.getGoogleDriveAuthState().source, 'cloud');

      // 3) Revoked session (401 session_revoked) clears cloudSessionToken & enters needs_reconnect
      await googleDriveAuth.markDriveTokenExpired();
      configure(
        {
          now: () => nowMs,
          getCloudWorkerUrl: () => cloudUrl,
          getNativeBridge: () => undefined,
          getLocation: () => ({
            href: 'https://habit-tracker.example/app?tab=habits',
            origin: 'https://habit-tracker.example',
            pathname: '/app',
            search: '?tab=habits',
            hash: '',
          }),
          navigateTo: (url: string) => navigatedUrls.push(url),
          fetchFn: async (input: RequestInfo | URL) => {
            if (String(input) === `${cloudUrl}/auth/google/token`) {
              return new Response(JSON.stringify({ error: 'session_revoked' }), { status: 401 });
            }
            throw new Error(`Should not call ${String(input)}`);
          },
          requestGisToken: async () => {
            throw new Error('Must NOT fall back to GIS when Cloud Worker reports session_revoked');
          },
        },
        { db, resetState: false }
      );
      const afterRevoke = await googleDriveAuth.refreshDriveAccessTokenSilently({ skipCache: true });
      assert.equal(afterRevoke, null);
      const revokedState = googleDriveAuth.getGoogleDriveAuthState();
      assert.equal(revokedState.status, 'needs_reconnect');
      assert.equal((revokedState as unknown as Record<string, unknown>).cloudSessionActive, false);
      assert.equal(await (dbAny.getDriveCloudSessionToken as () => Promise<string>)(), '');

      // 4) Interactive reconnect uses top-level redirect to /auth/google/start
      await googleDriveAuth.connectGoogleDriveInteractive();
      assert.equal(navigatedUrls.length, 1);
      assert.match(navigatedUrls[0], /^https:\/\/eqaa-cloud\.example\.workers\.dev\/auth\/google\/start\?return_to=/);

      // 5) Disconnect notifies Cloud Worker and clears stored token
      await (dbAny.saveDriveCloudSessionToken as (t: string) => Promise<void>)('sess-to-revoke');
      configure(
        {
          now: () => nowMs,
          getCloudWorkerUrl: () => cloudUrl,
          fetchFn: async (input: RequestInfo | URL, init?: RequestInit) => {
            calls.push({
              url: String(input),
              method: init?.method ?? 'GET',
              auth: new Headers(init?.headers).get('Authorization'),
              body: null,
            });
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
          },
        },
        { db, resetState: false }
      );
      await googleDriveAuth.disconnectGoogleDrive();
      assert.ok(
        calls.some(
          (c) =>
            c.url === `${cloudUrl}/auth/google/disconnect` &&
            c.method === 'POST' &&
            c.auth === 'Bearer sess-to-revoke'
        )
      );
      assert.equal(await (dbAny.getDriveCloudSessionToken as () => Promise<string>)(), '');
    } finally {
      await googleDriveAuth.disconnectGoogleDrive();
      db.close();
    }
  });

  it('repro 3: eqaaDriveSync forbids cloud session and push token keys from cloud payloads', () => {
    for (const secretKey of ['drive-cloud-session', 'cloudSessionToken', 'sessionToken', 'pushToken', 'iqa_push_auth_token_v1']) {
      assert.throws(
        () => assertNoLocalSecretsInPayload({ [secretKey]: 'secret-value' }),
        /رفض رفع بيانات محلية حساسة/
      );
    }
  });

  it('repro 4: reminderNotifications persists pushToken and sends Bearer auth on PUT/POST/DELETE', async () => {
    const rn = reminderNotifications as Record<string, unknown>;
    assert.equal(typeof rn.resolveCloudWorkerBaseUrl, 'function', 'Must export resolveCloudWorkerBaseUrl');
    assert.equal(typeof rn.readStoredPushAuthToken, 'function', 'Must export readStoredPushAuthToken');

    const storage = createMemoryStorage({
      iqa_cloud_worker_url_v1: 'https://eqaa-cloud.example.workers.dev/',
    });
    assert.equal(
      (rn.resolveCloudWorkerBaseUrl as (s: typeof storage) => string | null)(storage),
      'https://eqaa-cloud.example.workers.dev'
    );

    const authHeaders: Array<{ url: string; method: string; auth: string | null }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      authHeaders.push({ url, method, auth: new Headers(init?.headers).get('Authorization') });
      if (url.endsWith('/push/vapid-public-key')) {
        return new Response(
          JSON.stringify({ publicKey: Buffer.from(new Uint8Array(65).fill(4)).toString('base64url') }),
          { status: 200 }
        );
      }
      if (url.endsWith('/push/subscribe') && method === 'POST') {
        return new Response(JSON.stringify({ ok: true, pushToken: 'ptok-secret-123' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const savedNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const savedWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const savedNotif = Object.getOwnPropertyDescriptor(globalThis, 'Notification');
    const savedPush = Object.getOwnPropertyDescriptor(globalThis, 'PushManager');
    Object.defineProperty(globalThis, 'PushManager', { value: class {}, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'Notification', { value: { permission: 'granted' }, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', { value: { matchMedia: () => ({ matches: true }) }, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        userAgent: 'iPad',
        platform: 'MacIntel',
        maxTouchPoints: 5,
        standalone: true,
        serviceWorker: {
          ready: Promise.resolve({
            pushManager: {
              getSubscription: async () => ({
                endpoint: 'https://web.push.apple.com/mock',
                toJSON: () => ({ endpoint: 'https://web.push.apple.com/mock', keys: { p256dh: 'p', auth: 'a' } }),
                unsubscribe: async () => true,
              }),
            },
          }),
        },
      },
      configurable: true,
      writable: true,
    });

    try {
      const subRes = await reminderNotifications.subscribeToWebPush({
        habits: [],
        logs: {},
        excuses: {},
        todayKey: '2026-12-28',
        storage,
        fetchImpl: mockFetch,
      });
      assert.equal(subRes.ok, true);
      assert.equal((rn.readStoredPushAuthToken as (s: typeof storage) => string | null)(storage), 'ptok-secret-123');

      await reminderNotifications.syncPushReminders({
        habits: [],
        logs: {},
        excuses: {},
        todayKey: '2026-12-28',
        storage,
        fetchImpl: mockFetch,
      });
      await reminderNotifications.sendCloudPushTest({ storage, fetchImpl: mockFetch });
      await reminderNotifications.unsubscribeFromWebPush({ storage, fetchImpl: mockFetch });

      const put = authHeaders.find((c) => c.method === 'PUT' && c.url.endsWith('/push/reminders'));
      const test = authHeaders.find((c) => c.method === 'POST' && c.url.endsWith('/push/test'));
      const del = authHeaders.find((c) => c.method === 'DELETE' && c.url.endsWith('/push/subscribe'));
      assert.equal(put?.auth, 'Bearer ptok-secret-123');
      assert.equal(test?.auth, 'Bearer ptok-secret-123');
      assert.equal(del?.auth, 'Bearer ptok-secret-123');
      assert.equal((rn.readStoredPushAuthToken as (s: typeof storage) => string | null)(storage), null);
    } finally {
      if (savedNav) Object.defineProperty(globalThis, 'navigator', savedNav);
      if (savedWin) Object.defineProperty(globalThis, 'window', savedWin);
      if (savedNotif) Object.defineProperty(globalThis, 'Notification', savedNotif);
      if (savedPush) Object.defineProperty(globalThis, 'PushManager', savedPush);
    }
  });

  it('handles #eqaa_drive_error hash scrub, PC Bridge fallback on Cloud 5xx without GIS popup, and SyncView permanent session indicator', async () => {
    const db = await openAnkiDb(`wave3-edge-${crypto.randomUUID()}`);
    const nowMs = Date.now();
    const replacedUrls: string[] = [];
    let gisCalled = false;
    const cloudUrl = 'https://eqaa-cloud.example.workers.dev';

    try {
      await db.updateConnection({ url: 'https://desktop-test.tail0fc5bf.ts.net:9443' });
      await db.saveBridgeToken('bridge-dev-tok');
      await db.saveDriveCloudSessionToken('sess-live');

      // 1) eqaa_drive_error scrubs hash, preserves cached account badge/session, and sets Arabic cancel notice
      await db.saveDriveAuthSession({
        accessToken: 'ya29.existing-valid',
        expiresAt: nowMs + 3600_000,
        userDisplayName: 'Faris Cached',
        userEmail: 'faris.cached@example.com',
        connectedAt: nowMs - 60_000,
        source: 'cloud',
      });
      googleDriveAuth.__configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          getCloudWorkerUrl: () => cloudUrl,
          getLocation: () => ({
            href: 'https://habit-tracker.example/#eqaa_drive_error=access_denied',
            origin: 'https://habit-tracker.example',
            pathname: '/',
            search: '',
            hash: '#eqaa_drive_error=access_denied',
          }),
          replaceHash: (clean) => replacedUrls.push(clean),
        },
        { db }
      );
      const errState = await googleDriveAuth.hydrateGoogleDriveAuth(db);
      assert.deepEqual(replacedUrls, ['/']);
      assert.match(errState.error ?? '', /إلغاء ربط/);
      assert.equal(errState.status, 'connected');
      assert.equal(errState.userEmail, 'faris.cached@example.com');
      assert.equal(errState.userDisplayName, 'Faris Cached');
      assert.equal(errState.cloudSessionActive, true);

      // 2) Cloud 503 fails soft to PC Bridge; when both fail, does NOT invoke GIS silent when Cloud URL is configured
      googleDriveAuth.__configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          getCloudWorkerUrl: () => cloudUrl,
          getNativeBridge: () => undefined,
          loadGis: async () => {
            gisCalled = true;
          },
          requestGisToken: async () => {
            gisCalled = true;
            throw new Error('GIS should not run when Cloud Worker URL is configured');
          },
          fetchFn: async (input) => {
            const url = String(input);
            if (url === `${cloudUrl}/auth/google/token`) {
              return new Response('unavailable', { status: 503 });
            }
            if (url.endsWith('/v1/drive/token')) {
              return new Response(JSON.stringify({ access_token: 'ya29.pc-fallback', expires_in: 3600 }), { status: 200 });
            }
            throw new Error(`Unexpected fetch: ${url}`);
          },
          fetchAbout: async () => ({ displayName: 'Faris', emailAddress: 'faris@example.com' }),
        },
        { db, resetState: false }
      );
      const fallbackTok = await googleDriveAuth.refreshDriveAccessTokenSilently({ skipCache: true });
      assert.equal(fallbackTok?.value, 'ya29.pc-fallback');
      assert.equal(googleDriveAuth.getGoogleDriveAuthState().source, 'bridge');
      assert.equal(gisCalled, false);

      // 3) SyncView shows permanent session message when cloudSessionActive is true & renders collapsed cloud URL editor
      googleDriveAuth.__configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          getCloudWorkerUrl: () => cloudUrl,
          getLocation: () => ({
            href: 'https://habit-tracker.example/?tab=settings#eqaa_drive_otp=otp-ui-test',
            origin: 'https://habit-tracker.example',
            pathname: '/',
            search: '?tab=settings',
            hash: '#eqaa_drive_otp=otp-ui-test',
          }),
          replaceHash: () => {},
          fetchFn: async (input) => {
            if (String(input) === `${cloudUrl}/auth/google/exchange`) {
              return new Response(
                JSON.stringify({
                  sessionToken: 'sess-ui',
                  accessToken: 'ya29.ui',
                  expiresAt: nowMs + 3600_000,
                  userDisplayName: 'Faris',
                  userEmail: 'faris@example.com',
                }),
                { status: 200 }
              );
            }
            return new Response(JSON.stringify({ files: [] }), { status: 200 });
          },
        },
        { db }
      );
      await googleDriveAuth.hydrateGoogleDriveAuth(db);
      const html = renderToStaticMarkup(
        createElement(SyncView, {
          user: googleDriveAuth.getGoogleDriveAuthState().user,
          todayKey: '2026-12-28',
          authReady: true,
          cloudLoaded: true,
          cloudHabitCount: 1,
          localHabitCount: 1,
          unsyncedLocalCount: 0,
          isDemoSeedOnly: false,
          syncError: null,
          syncNotice: null,
          isAuthBusy: false,
          isMigrating: false,
          onGoogleSignIn: () => {},
          onSignOut: () => {},
          onMergeLocal: () => {},
          onResetDemo: () => {},
          onStartFresh: () => {},
          onExportBackup: () => '{}',
          onImportBackup: async () => 'ok',
        })
      );
      assert.match(html, /data-testid="unified-drive-session-mode"/);
      assert.match(html, /جلسة دائمة مفعّلة · لا حاجة لإعادة الربط/);
      assert.match(html, /data-testid="unified-cloud-url-input"/);
    } finally {
      await googleDriveAuth.disconnectGoogleDrive();
      db.close();
    }
  });
});
