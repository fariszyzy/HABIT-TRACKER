import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createWorkerHandler } from '../src/index.ts';
import {
  base64UrlDecode,
  base64UrlEncode,
  concatBytes,
  utf8Decode,
  utf8Encode,
  validatePushEndpointUrl,
  type Env,
  type KvListOptions,
  type KvListResult,
  type KvPutOptions,
  type KvStore,
} from '../src/env.ts';
import {
  encryptWebPushPayload,
  normalizeEcdsaSignatureToP1363,
  sendWebPush,
} from '../src/webpush.ts';

class MemoryKv implements KvStore {
  public readonly store = new Map<string, string>();
  public readonly ttls = new Map<string, number | undefined>();
  public pageSize = 1000;
  public ghostKeys: string[] = [];

  async get(key: string): Promise<string | null> {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  async put(key: string, value: string, options?: KvPutOptions): Promise<void> {
    this.store.set(key, value);
    this.ttls.set(key, options?.expirationTtl);
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
    this.ttls.delete(key);
  }

  async list(options?: KvListOptions): Promise<KvListResult> {
    const prefix = options?.prefix ?? '';
    const limit = Math.max(1, Math.min(options?.limit ?? this.pageSize, this.pageSize));
    const offset = options?.cursor ? Number.parseInt(options.cursor, 10) : 0;
    const allKeys = Array.from(new Set([...this.store.keys(), ...this.ghostKeys]))
      .filter((k) => k.startsWith(prefix))
      .sort();
    const slice = allKeys.slice(offset, offset + limit);
    const nextOffset = offset + slice.length;
    const listComplete = nextOffset >= allKeys.length;
    return {
      keys: slice.map((name) => ({ name })),
      list_complete: listComplete,
      ...(listComplete ? {} : { cursor: String(nextOffset) }),
    };
  }
}

async function generateVapidKeys() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  assert.ok(privJwk.d, 'Expected JWK d scalar');
  return {
    publicKey: base64UrlEncode(pubRaw),
    privateKey: privJwk.d,
    publicKeyCrypto: pair.publicKey,
  };
}

async function generateSubscriberKeys() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair;
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(auth);
  return {
    keyPair: pair,
    p256dh: base64UrlEncode(pubRaw),
    p256dhRaw: pubRaw,
    auth: base64UrlEncode(auth),
    authRaw: auth,
  };
}

/**
 * Independent RFC 8291 (`aes128gcm`) receiver decryption using pure Web Crypto API.
 * Proves the Worker's encrypted output is mathematically exact and decodable by Apple APNs / browsers.
 */
async function decryptRfc8291(params: {
  ciphertextBody: Uint8Array;
  subscriberPrivateKey: CryptoKey;
  subscriberPublicRaw: Uint8Array;
  authSecret: Uint8Array;
}): Promise<string> {
  const { ciphertextBody, subscriberPrivateKey, subscriberPublicRaw, authSecret } = params;
  assert.ok(ciphertextBody.byteLength > 86 + 16, 'Encrypted body too short');

  const salt = ciphertextBody.slice(0, 16);
  const view = new DataView(
    ciphertextBody.buffer,
    ciphertextBody.byteOffset,
    ciphertextBody.byteLength,
  );
  const rs = view.getUint32(16, false);
  const idlen = ciphertextBody[20];
  assert.equal(rs, 4096, 'Record size must be 4096');
  assert.equal(idlen, 65, 'Server public key length must be 65');

  const serverPubRaw = ciphertextBody.slice(21, 21 + idlen);
  const encryptedRecord = ciphertextBody.slice(21 + idlen);

  const serverPubKey = await crypto.subtle.importKey(
    'raw',
    serverPubRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: serverPubKey },
      subscriberPrivateKey,
      256,
    ),
  );

  const ecdhKeyMaterial = await crypto.subtle.importKey('raw', ecdhSecret, 'HKDF', false, ['deriveBits']);
  const keyInfo = concatBytes(
    utf8Encode('WebPush: info\0'),
    subscriberPublicRaw,
    serverPubRaw,
  );
  const ikm = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(authSecret), info: keyInfo },
      ecdhKeyMaterial,
      256,
    ),
  );

  const ikmMaterial = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const cekBytes = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info: utf8Encode('Content-Encoding: aes128gcm\0') },
      ikmMaterial,
      128,
    ),
  );
  const nonceBytes = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info: utf8Encode('Content-Encoding: nonce\0') },
      ikmMaterial,
      96,
    ),
  );

  const cekKey = await crypto.subtle.importKey(
    'raw',
    cekBytes,
    { name: 'AES-GCM', length: 128 },
    false,
    ['decrypt'],
  );
  const padded = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonceBytes, tagLength: 128 },
      cekKey,
      encryptedRecord,
    ),
  );
  assert.ok(padded.byteLength >= 1, 'Decrypted plaintext empty');
  assert.equal(padded[padded.byteLength - 1], 0x02, 'Final RFC 8188 delimiter must be 0x02');
  return utf8Decode(padded.slice(0, padded.byteLength - 1));
}

function makeEncKeyBase64(): string {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = (i * 13 + 7) & 0xff;
  return base64UrlEncode(bytes);
}

describe('eqaa-cloud-worker', () => {
  for (const host of [
    'localhost.', 'localhost..', 'foo.local.', 'sub.localhost.', 'printer.local.',
    '127.0.0.1.', 'service.internal.', 'router.home.arpa.', 'printer.lan.', '.',
  ]) {
    it(`Astra delta: rejects the local push hostname ${host}`, () => {
      assert.equal(validatePushEndpointUrl(`https://${host}/push`), null);
    });
  }

  it('serves /health and enforces strict Origin CORS on preflight and state-changing requests', async () => {
    const kv = new MemoryKv();
    const env: Env = {
      EQAA_KV: kv,
      ALLOWED_ORIGINS: 'https://habit-tracker-967679824552.europe-west2.run.app,http://localhost:3000',
    };
    const worker = createWorkerHandler();

    const health = await worker.fetch(
      new Request('https://eqaa-worker.test/health', {
        headers: { Origin: 'http://localhost:3000' },
      }),
      env,
    );
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, service: 'eqaa-cloud-worker' });
    assert.equal(health.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');
    assert.equal(health.headers.get('X-Content-Type-Options'), 'nosniff');

    const goodPreflight = await worker.fetch(
      new Request('https://eqaa-worker.test/push/reminders', {
        method: 'OPTIONS',
        headers: { Origin: 'https://habit-tracker-967679824552.europe-west2.run.app' },
      }),
      env,
    );
    assert.equal(goodPreflight.status, 204);
    assert.equal(
      goodPreflight.headers.get('Access-Control-Allow-Origin'),
      'https://habit-tracker-967679824552.europe-west2.run.app',
    );

    const badPreflight = await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      env,
    );
    assert.equal(badPreflight.status, 403);

    const badPost = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/token', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
      }),
      env,
    );
    assert.equal(badPost.status, 403);
  });

  it('encrypts RFC 8291 aes128gcm payloads that decrypt verbatim and enforces size/silent-push limits', async () => {
    const sub = await generateSubscriberKeys();
    const original = {
      title: 'إيقاع — قراءة القرآن',
      body: 'حان وقت إنجاز عادتك وتسجيلها في إيقاع.',
      tag: 'eqaa-habit-hab_1-2026-12-28',
      url: '/?tab=habits',
      habitId: 'hab_1',
      dateKey: '2026-12-28',
    };

    const encrypted = await encryptWebPushPayload({
      payloadText: JSON.stringify(original),
      p256dh: sub.p256dh,
      auth: sub.auth,
    });
    const decryptedText = await decryptRfc8291({
      ciphertextBody: encrypted,
      subscriberPrivateKey: sub.keyPair.privateKey,
      subscriberPublicRaw: sub.p256dhRaw,
      authSecret: sub.authRaw,
    });
    assert.deepEqual(JSON.parse(decryptedText), original);

    await assert.rejects(
      () =>
        encryptWebPushPayload({
          payloadText: 'x'.repeat(3800),
          p256dh: sub.p256dh,
          auth: sub.auth,
        }),
      /exceeds 3799 bytes/,
    );

    const vapid = await generateVapidKeys();
    await assert.rejects(
      () =>
        sendWebPush({
          subscription: { endpoint: 'https://web.push.apple.com/sub', keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload: { title: '', body: '', tag: 'silent', url: '/' },
          env: {
            EQAA_KV: new MemoryKv(),
            VAPID_PUBLIC_KEY: vapid.publicKey,
            VAPID_PRIVATE_KEY: vapid.privateKey,
            VAPID_SUBJECT: 'mailto:test@example.com',
          },
        }),
      /Silent pushes are forbidden/,
    );
  });

  it('signs valid ES256 VAPID JWTs with Apple APNs headers and converts DER signatures to raw 64-byte P1363', async () => {
    const vapid = await generateVapidKeys();
    const sub = await generateSubscriberKeys();
    const nowMs = Date.parse('2026-12-28T05:00:00Z');
    let capturedHeaders: Headers | null = null;
    let capturedBody: Uint8Array | null = null;

    const result = await sendWebPush({
      subscription: {
        endpoint: 'https://web.push.apple.com/QH123abc',
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      },
      payload: {
        title: 'تذكير تجريبي من إيقاع',
        body: 'اختبار Apple APNs',
        tag: 'eqaa-test-2026-12-28',
        url: '/?tab=habits',
      },
      env: {
        EQAA_KV: new MemoryKv(),
        VAPID_PUBLIC_KEY: vapid.publicKey,
        VAPID_PRIVATE_KEY: vapid.privateKey,
        VAPID_SUBJECT: 'mailto:faris@example.com',
      },
      nowMs,
      fetchImpl: async (_input, init) => {
        capturedHeaders = new Headers(init?.headers);
        capturedBody = init?.body instanceof Uint8Array ? init.body : null;
        return new Response(null, { status: 201 });
      },
    });

    assert.deepEqual(result, { ok: true, status: 201, expired: false });
    const headers = capturedHeaders as Headers | null;
    assert.ok(headers && capturedBody);
    assert.equal(headers.get('Content-Encoding'), 'aes128gcm');
    assert.equal(headers.get('Content-Type'), 'application/octet-stream');
    assert.equal(headers.get('TTL'), '3600');
    assert.equal(headers.get('Urgency'), 'high');

    const authHeader = headers.get('Authorization') ?? '';
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(authHeader);
    assert.ok(match, `Invalid Authorization header: ${authHeader}`);
    assert.equal(match[2], vapid.publicKey);

    const [hB64, pB64, sB64] = match[1].split('.');
    const sigBytes = base64UrlDecode(sB64);
    assert.equal(sigBytes.byteLength, 64, 'ES256 JWT signature must be raw 64-byte (r || s)');

    const verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      vapid.publicKeyCrypto,
      sigBytes,
      utf8Encode(`${hB64}.${pB64}`),
    );
    assert.equal(verified, true, 'VAPID JWT ES256 signature must verify with public key');

    const jwtPayload = JSON.parse(utf8Decode(base64UrlDecode(pB64))) as {
      aud: string;
      exp: number;
      sub: string;
    };
    const nowSec = Math.floor(nowMs / 1000);
    assert.equal(jwtPayload.aud, 'https://web.push.apple.com');
    assert.equal(jwtPayload.sub, 'mailto:faris@example.com');
    assert.ok(jwtPayload.exp > nowSec && jwtPayload.exp <= nowSec + 12 * 3600);

    // DER -> raw 64-byte P1363 helper check (33-byte leading-zero r + 31-byte s)
    const rVal = new Uint8Array(32).fill(0xaa);
    const sVal = new Uint8Array(31).fill(0x55);
    const der = concatBytes(
      new Uint8Array([0x30, 2 + 33 + 2 + 31, 0x02, 33, 0x00]),
      rVal,
      new Uint8Array([0x02, 31]),
      sVal,
    );
    const normalized = normalizeEcdsaSignatureToP1363(der);
    assert.equal(normalized.byteLength, 64);
    assert.deepEqual(normalized.slice(0, 32), rVal);
    assert.equal(normalized[32], 0x00);
    assert.deepEqual(normalized.slice(33), sVal);
  });

  it('handles push subscribe/auth/update/test/unsubscribe and enforces per-device Bearer token', async () => {
    const kv = new MemoryKv();
    const vapid = await generateVapidKeys();
    const sub = await generateSubscriberKeys();
    const sentBodies: Uint8Array[] = [];
    let nextPushStatus = 201;

    const env: Env = {
      EQAA_KV: kv,
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:faris@example.com',
    };
    const worker = createWorkerHandler({
      now: () => Date.parse('2026-12-28T05:00:00Z'),
      fetchImpl: async (_url, init) => {
        if (init?.body instanceof Uint8Array) sentBodies.push(init.body);
        return new Response(null, { status: nextPushStatus });
      },
    });

    const keyRes = await worker.fetch(new Request('https://eqaa-worker.test/push/vapid-public-key'), env);
    assert.deepEqual(await keyRes.json(), { publicKey: vapid.publicKey });

    // Reject private push endpoint
    const badSubRes = await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'ipad-1',
          subscription: { endpoint: 'https://192.168.100.1/push', keys: { p256dh: sub.p256dh, auth: sub.auth } },
          timezone: 'Asia/Riyadh',
          reminders: [],
        }),
      }),
      env,
    );
    assert.equal(badSubRes.status, 400);

    // Valid subscribe
    const subRes = await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'ipad-1',
          subscription: { endpoint: 'https://web.push.apple.com/dev1', keys: { p256dh: sub.p256dh, auth: sub.auth } },
          timezone: 'Asia/Riyadh',
          reminders: [
            {
              habitId: 'hab_1',
              title: 'تمرين',
              timeHHMM: '08:00',
              daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
              enabled: true,
              mutedDateKeys: [],
            },
          ],
        }),
      }),
      env,
    );
    assert.equal(subRes.status, 200);
    const { pushToken } = (await subRes.json()) as { ok: boolean; pushToken: string };
    assert.ok(pushToken.length >= 32);

    // Raw pushToken must NOT appear in KV
    const storedDev = await kv.get('push:dev:ipad-1');
    assert.ok(storedDev && !storedDev.includes(pushToken));

    // Reject missing or forged Bearer token on PUT, POST /push/test, DELETE
    const forgedHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token' };
    const putDenied = await worker.fetch(
      new Request('https://eqaa-worker.test/push/reminders', {
        method: 'PUT',
        headers: forgedHeaders,
        body: JSON.stringify({ deviceId: 'ipad-1', timezone: 'Asia/Riyadh', reminders: [] }),
      }),
      env,
    );
    assert.equal(putDenied.status, 401);

    const testDenied = await worker.fetch(
      new Request('https://eqaa-worker.test/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: 'ipad-1' }),
      }),
      env,
    );
    assert.equal(testDenied.status, 401);

    const delDenied = await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'DELETE',
        headers: forgedHeaders,
        body: JSON.stringify({ deviceId: 'ipad-1' }),
      }),
      env,
    );
    assert.equal(delDenied.status, 401);

    // Authorized PUT updates schedule
    const goodHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${pushToken}` };
    const putOk = await worker.fetch(
      new Request('https://eqaa-worker.test/push/reminders', {
        method: 'PUT',
        headers: goodHeaders,
        body: JSON.stringify({
          deviceId: 'ipad-1',
          timezone: 'Asia/Riyadh',
          reminders: [
            {
              habitId: 'hab_1',
              title: 'تمرين صباحي',
              timeHHMM: '08:00',
              daysOfWeek: [1],
              enabled: true,
              mutedDateKeys: [],
            },
          ],
        }),
      }),
      env,
    );
    assert.equal(putOk.status, 200);

    // Authorized test sends real Arabic test notification
    const testOk = await worker.fetch(
      new Request('https://eqaa-worker.test/push/test', {
        method: 'POST',
        headers: goodHeaders,
        body: JSON.stringify({ deviceId: 'ipad-1' }),
      }),
      env,
    );
    assert.equal(testOk.status, 200);
    assert.equal(sentBodies.length, 1);
    const decryptedTest = JSON.parse(
      await decryptRfc8291({
        ciphertextBody: sentBodies[0],
        subscriberPrivateKey: sub.keyPair.privateKey,
        subscriberPublicRaw: sub.p256dhRaw,
        authSecret: sub.authRaw,
      }),
    ) as { title: string };
    assert.equal(decryptedTest.title, 'تذكير تجريبي من إيقاع');

    // Authorized DELETE cleans up KV device record (and never creates push:index)
    const delOk = await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'DELETE',
        headers: goodHeaders,
        body: JSON.stringify({ deviceId: 'ipad-1' }),
      }),
      env,
    );
    assert.equal(delOk.status, 200);
    assert.equal(await kv.get('push:dev:ipad-1'), null);
    assert.equal(await kv.get('push:index'), null);
    assert.deepEqual((await kv.list({ prefix: 'push:dev:' })).keys, []);

    // Re-subscribe then simulate 410 on /push/test -> auto-prunes
    const resub = await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'ipad-2',
          subscription: { endpoint: 'https://web.push.apple.com/gone', keys: { p256dh: sub.p256dh, auth: sub.auth } },
          timezone: 'Asia/Riyadh',
          reminders: [],
        }),
      }),
      env,
    );
    const { pushToken: tok2 } = (await resub.json()) as { pushToken: string };
    nextPushStatus = 410;
    const testGone = await worker.fetch(
      new Request('https://eqaa-worker.test/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok2}` },
        body: JSON.stringify({ deviceId: 'ipad-2' }),
      }),
      env,
    );
    assert.equal(testGone.status, 410);
    assert.equal(await kv.get('push:dev:ipad-2'), null);
    assert.equal(await kv.get('push:index'), null);
    assert.deepEqual((await kv.list({ prefix: 'push:dev:' })).keys, []);
  });

  it('dispatches Cron reminders in Asia/Riyadh (UTC+3), honors daysOfWeek/mutedDateKeys, deduplicates, handles midnight grace, and prunes 410', async () => {
    const kv = new MemoryKv();
    const vapid = await generateVapidKeys();
    const subA = await generateSubscriberKeys();
    const subB = await generateSubscriberKeys();
    const delivered: Array<{ endpoint: string; payload: { habitId: string; dateKey: string; tag: string } }> = [];
    let currentNow = Date.parse('2026-12-28T05:00:00Z'); // Monday 08:00 Asia/Riyadh

    const env: Env = {
      EQAA_KV: kv,
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:faris@example.com',
    };
    const worker = createWorkerHandler({
      now: () => currentNow,
      fetchImpl: async (url, init) => {
        const endpoint = String(url);
        if (endpoint.includes('/expired')) {
          return new Response(null, { status: 410 });
        }
        const body = init?.body as Uint8Array;
        const json = await decryptRfc8291({
          ciphertextBody: body,
          subscriberPrivateKey: subA.keyPair.privateKey,
          subscriberPublicRaw: subA.p256dhRaw,
          authSecret: subA.authRaw,
        });
        delivered.push({ endpoint, payload: JSON.parse(json) });
        return new Response(null, { status: 201 });
      },
    });

    await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'dev-active',
          subscription: { endpoint: 'https://web.push.apple.com/active', keys: { p256dh: subA.p256dh, auth: subA.auth } },
          timezone: 'Asia/Riyadh',
          reminders: [
            { habitId: 'h_due', title: 'واجب اليوم', timeHHMM: '08:00', daysOfWeek: [1], enabled: true, mutedDateKeys: [] },
            { habitId: 'h_muted', title: 'منجز', timeHHMM: '08:00', daysOfWeek: [1], enabled: true, mutedDateKeys: ['2026-12-28'] },
            { habitId: 'h_wrong_day', title: 'يوم آخر', timeHHMM: '08:00', daysOfWeek: [2], enabled: true, mutedDateKeys: [] },
            { habitId: 'h_midnight', title: 'نهاية اليوم', timeHHMM: '00:00', daysOfWeek: [2], enabled: true, mutedDateKeys: [] },
          ],
        }),
      }),
      env,
    );
    await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'dev-expired',
          subscription: { endpoint: 'https://web.push.apple.com/expired', keys: { p256dh: subB.p256dh, auth: subB.auth } },
          timezone: 'Asia/Riyadh',
          reminders: [
            { habitId: 'h_due', title: 'منتهي', timeHHMM: '08:00', daysOfWeek: [1], enabled: true, mutedDateKeys: [] },
          ],
        }),
      }),
      env,
    );

    // Tick 1: Monday 08:00 Riyadh -> fires h_due only, prunes dev-expired
    await worker.scheduled({}, env);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].payload.habitId, 'h_due');
    assert.equal(delivered[0].payload.dateKey, '2026-12-28');
    assert.equal(delivered[0].payload.tag, 'eqaa-habit-h_due-2026-12-28');
    assert.equal(await kv.get('push:dev:dev-expired'), null);
    assert.equal(await kv.get('push:index'), null);
    assert.deepEqual((await kv.list({ prefix: 'push:dev:' })).keys.map((k) => k.name), ['push:dev:dev-active']);

    // Tick 2: 1 minute later (still inside grace window) -> deduplicated, 0 new sends
    currentNow = Date.parse('2026-12-28T05:01:00Z');
    await worker.scheduled({}, env);
    assert.equal(delivered.length, 1);

    // Tick 3: Midnight grace window rollover (Tuesday 00:01 Riyadh = 2026-12-28T21:01Z) catches 00:00 reminder
    currentNow = Date.parse('2026-12-28T21:01:00Z');
    await worker.scheduled({}, env);
    assert.equal(delivered.length, 2);
    assert.equal(delivered[1].payload.habitId, 'h_midnight');
    assert.equal(delivered[1].payload.dateKey, '2026-12-29');
  });

  it('brokers Google Drive OAuth with open-redirect protection, single-use state/OTP, encrypted refresh token, invalid_grant purge, and disconnect', async () => {
    const kv = new MemoryKv();
    let nowMs = Date.parse('2026-12-28T06:00:00Z');
    const rawRefreshToken = 'synthetic-refresh-token-for-worker-unit-test';
    let rotatedRefreshToken: string | undefined;
    let googleTokenMode: 'ok' | 'invalid_grant' = 'ok';
    let revokeCalledWith = '';
    let tokenBodySeen = '';

    const env: Env = {
      EQAA_KV: kv,
      ALLOWED_ORIGINS: 'https://habit-tracker-967679824552.europe-west2.run.app,http://localhost:3000',
      GOOGLE_CLIENT_ID: 'client-id.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'client-secret-value',
      SESSION_ENC_KEY: makeEncKeyBase64(),
    };

    const worker = createWorkerHandler({
      now: () => nowMs,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          tokenBodySeen = String(init?.body ?? '');
          const params = new URLSearchParams(tokenBodySeen);
          if (params.get('grant_type') === 'authorization_code') {
            return new Response(
              JSON.stringify({
                access_token: 'ya29.initial-access',
                refresh_token: rawRefreshToken,
                expires_in: 3600,
              }),
              { status: 200 },
            );
          }
          if (params.get('grant_type') === 'refresh_token') {
            if (googleTokenMode === 'invalid_grant') {
              return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
            }
            return new Response(
              JSON.stringify({
                access_token: 'ya29.refreshed-access',
                expires_in: 3600,
                ...(rotatedRefreshToken ? { refresh_token: rotatedRefreshToken } : {}),
              }),
              { status: 200 },
            );
          }
        }
        if (url.startsWith('https://www.googleapis.com/drive/v3/about')) {
          return new Response(
            JSON.stringify({ user: { displayName: 'Faris', emailAddress: 'faris@example.com' } }),
            { status: 200 },
          );
        }
        if (url === 'https://oauth2.googleapis.com/revoke') {
          revokeCalledWith = new URLSearchParams(String(init?.body ?? '')).get('token') ?? '';
          return new Response('', { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    });

    // 1) Open redirect rejected
    const badStart = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/start?return_to=https://evil.example/cb'),
      env,
    );
    assert.equal(badStart.status, 400);

    // 2) Valid start redirects to Google OAuth with PKCE S256 & drive.file scope
    const startRes = await worker.fetch(
      new Request(
        'https://eqaa-worker.test/auth/google/start?return_to=https://habit-tracker-967679824552.europe-west2.run.app/?tab=settings',
      ),
      env,
    );
    assert.equal(startRes.status, 302);
    const googleUrl = new URL(startRes.headers.get('Location')!);
    assert.equal(googleUrl.origin, 'https://accounts.google.com');
    assert.equal(googleUrl.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
    assert.equal(googleUrl.searchParams.get('access_type'), 'offline');
    assert.equal(googleUrl.searchParams.get('prompt'), 'consent');
    assert.equal(googleUrl.searchParams.get('code_challenge_method'), 'S256');
    const state = googleUrl.searchParams.get('state')!;
    assert.ok(state);

    // 3) Denied callback redirects cleanly with hash error & consumes state
    const denyStart = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/start?return_to=http://localhost:3000/'),
      env,
    );
    const denyState = new URL(denyStart.headers.get('Location')!).searchParams.get('state')!;
    const denyCb = await worker.fetch(
      new Request(`https://eqaa-worker.test/auth/google/callback?error=access_denied&state=${encodeURIComponent(denyState)}`),
      env,
    );
    assert.equal(denyCb.status, 302);
    assert.equal(denyCb.headers.get('Location'), 'http://localhost:3000/#eqaa_drive_error=access_denied');

    // Replaying consumed state fails
    const replayState = await worker.fetch(
      new Request(`https://eqaa-worker.test/auth/google/callback?code=abc&state=${encodeURIComponent(denyState)}`),
      env,
    );
    assert.equal(replayState.status, 400);

    // 4) Successful callback encrypts refresh_token in KV & returns OTP in URL hash only
    const cbRes = await worker.fetch(
      new Request(`https://eqaa-worker.test/auth/google/callback?code=auth-code-123&state=${encodeURIComponent(state)}`),
      env,
    );
    assert.equal(cbRes.status, 302);
    const redirectLocation = cbRes.headers.get('Location')!;
    assert.ok(redirectLocation.startsWith('https://habit-tracker-967679824552.europe-west2.run.app/?tab=settings#eqaa_drive_otp='));
    const redirectedUrl = new URL(redirectLocation);
    assert.equal(redirectedUrl.searchParams.get('eqaa_drive_otp'), null, 'OTP must never be in query string');
    const otp = new URLSearchParams(redirectedUrl.hash.slice(1)).get('eqaa_drive_otp')!;
    assert.ok(otp);
    assert.ok(tokenBodySeen.includes('code_verifier='), 'Token exchange must pass PKCE code_verifier');

    // Assert NO raw refresh_token or access_token appears in ANY KV entry
    for (const [k, v] of kv.store.entries()) {
      assert.ok(!v.includes(rawRefreshToken), `Raw refresh token leaked in KV key ${k}`);
      assert.ok(!v.includes('ya29.initial-access'), `Raw access token leaked in KV key ${k}`);
    }

    // 5) Exchange OTP once -> succeeds; replay -> 401
    const ex1 = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp }),
      }),
      env,
    );
    assert.equal(ex1.status, 200);
    const exData = (await ex1.json()) as {
      sessionToken: string;
      accessToken: string;
      expiresAt: number;
      userDisplayName: string;
      userEmail: string;
    };
    assert.equal(exData.accessToken, 'ya29.initial-access');
    assert.equal(exData.userDisplayName, 'Faris');
    assert.equal(exData.userEmail, 'faris@example.com');
    assert.ok(exData.sessionToken.length >= 32);

    const exReplay = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp }),
      }),
      env,
    );
    assert.equal(exReplay.status, 401);

    // 6) Refresh token via POST /auth/google/token
    nowMs += 3600_000;
    const tokRes = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/token', {
        method: 'POST',
        headers: { Authorization: `Bearer ${exData.sessionToken}` },
      }),
      env,
    );
    assert.equal(tokRes.status, 200);
    assert.equal(((await tokRes.json()) as { accessToken: string }).accessToken, 'ya29.refreshed-access');

    // 7) Disconnect revokes at Google and deletes KV session
    const discRes = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/disconnect', {
        method: 'POST',
        headers: { Authorization: `Bearer ${exData.sessionToken}` },
      }),
      env,
    );
    assert.equal(discRes.status, 200);
    assert.equal(revokeCalledWith, rawRefreshToken);

    const afterDisc = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/token', {
        method: 'POST',
        headers: { Authorization: `Bearer ${exData.sessionToken}` },
      }),
      env,
    );
    assert.equal(afterDisc.status, 401);

    // 8) invalid_grant purges KV session & returns session_revoked
    const s2 = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/start?return_to=http://localhost:3000/'),
      env,
    );
    const st2 = new URL(s2.headers.get('Location')!).searchParams.get('state')!;
    const cb2 = await worker.fetch(
      new Request(`https://eqaa-worker.test/auth/google/callback?code=c2&state=${encodeURIComponent(st2)}`),
      env,
    );
    const otp2 = new URLSearchParams(new URL(cb2.headers.get('Location')!).hash.slice(1)).get('eqaa_drive_otp')!;
    const ex2 = (await (
      await worker.fetch(
        new Request('https://eqaa-worker.test/auth/google/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ otp: otp2 }),
        }),
        env,
      )
    ).json()) as { sessionToken: string };

    googleTokenMode = 'invalid_grant';
    const revokedRes = await worker.fetch(
      new Request('https://eqaa-worker.test/auth/google/token', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ex2.sessionToken}` },
      }),
      env,
    );
    assert.equal(revokedRes.status, 401);
    assert.deepEqual(await revokedRes.json(), { error: 'session_revoked' });
    const driveKeysLeft = [...kv.store.keys()].filter((k) => k.startsWith('drive:sess:'));
    assert.equal(driveKeysLeft.length, 0, 'invalid_grant must delete revoked session from KV');
  });

  it('Astra repro 1: validatePushEndpointUrl allows FCM/APNs DNS hosts and blocks IPv6/IPv4-mapped/CGNAT/private literals', () => {
    // Must allow legitimate DNS push endpoints (including fc/fd/fe prefixes)
    assert.ok(validatePushEndpointUrl('https://fcm.googleapis.com/fcm/send/abc123'), 'FCM endpoint must be allowed');
    assert.ok(validatePushEndpointUrl('https://web.push.apple.com/QH123abc'), 'APNs endpoint must be allowed');
    assert.ok(validatePushEndpointUrl('https://updates.push.services.mozilla.com/wpush/v2/abc'), 'Mozilla push endpoint must be allowed');

    // Must block IPv6 literals, IPv4-mapped IPv6, link-local, ULA, CGNAT/Tailscale, loopback, private, and non-HTTPS
    const blocked = [
      'https://[::ffff:127.0.0.1]/push',
      'https://[::ffff:7f00:1]/push',
      'https://[fe81::1]/push',
      'https://[fe80::1]/push',
      'https://[::1]/push',
      'https://[fc00::1]/push',
      'https://[fd12::1]/push',
      'https://100.81.136.110/push',
      'https://100.64.0.1/push',
      'https://100.127.255.254/push',
      'https://127.0.0.1/push',
      'https://0.0.0.0/push',
      'https://10.0.0.1/push',
      'https://172.16.0.1/push',
      'https://192.168.1.1/push',
      'https://169.254.169.254/push',
      'https://224.0.0.1/push',
      'https://localhost/push',
      'http://fcm.googleapis.com/fcm/send/abc123',
    ];
    for (const url of blocked) {
      assert.equal(validatePushEndpointUrl(url), null, `Must block disallowed push endpoint: ${url}`);
    }
  });

  it('Astra repro 4a: handleScheduledPush survives missing KV device & single-device sendWebPush throw without push:index, and /push/test catches errors', async () => {
    const kv = new MemoryKv();
    const vapid = await generateVapidKeys();
    const subA = await generateSubscriberKeys();
    const subB = await generateSubscriberKeys();
    const nowMs = Date.parse('2026-12-28T05:00:00Z'); // Monday 08:00 Asia/Riyadh
    const env: Env = {
      EQAA_KV: kv,
      ALLOWED_ORIGINS: 'http://localhost:3000',
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:faris@example.com',
    };
    const deliveredTo: string[] = [];
    let throwOnFirst = false;

    const worker = createWorkerHandler({
      now: () => nowMs,
      fetchImpl: async (url) => {
        const endpoint = String(url);
        if (throwOnFirst && endpoint.includes('/dev-a')) {
          throw new TypeError('simulated transient APNs network failure');
        }
        deliveredTo.push(endpoint);
        return new Response(null, { status: 201 });
      },
    });

    const subARes = await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'dev-a',
          subscription: { endpoint: 'https://web.push.apple.com/dev-a', keys: { p256dh: subA.p256dh, auth: subA.auth } },
          timezone: 'Asia/Riyadh',
          reminders: [{ habitId: 'h1', title: 'Habit A', timeHHMM: '08:00', daysOfWeek: [1], enabled: true, mutedDateKeys: [] }],
        }),
      }),
      env,
    );
    const { pushToken: tokA } = (await subARes.json()) as { pushToken: string };

    await worker.fetch(
      new Request('https://eqaa-worker.test/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'dev-b',
          subscription: { endpoint: 'https://web.push.apple.com/dev-b', keys: { p256dh: subB.p256dh, auth: subB.auth } },
          timezone: 'Asia/Riyadh',
          reminders: [{ habitId: 'h2', title: 'Habit B', timeHHMM: '08:00', daysOfWeek: [1], enabled: true, mutedDateKeys: [] }],
        }),
      }),
      env,
    );

    // No push:index should be relied upon or written
    assert.equal(await kv.get('push:index'), null, 'push:index must not be stored');

    // Force KV pagination (1 key/page) + a ghost key whose get() returns null (eventual consistency)
    kv.pageSize = 1;
    kv.ghostKeys = ['push:dev:dev-ghost'];
    let ghostDeleted = false;
    const origDelete = kv.delete.bind(kv);
    kv.delete = async (key: string) => {
      if (key === 'push:dev:dev-ghost') ghostDeleted = true;
      await origDelete(key);
    };

    // A transient throw on dev-a or missing get() on dev-ghost must NOT delete dev-ghost or abort dev-b
    throwOnFirst = true;
    await worker.scheduled({}, env);
    assert.equal(ghostDeleted, false, 'Must NOT delete device key when get() is transiently null');
    assert.deepEqual(deliveredTo, ['https://web.push.apple.com/dev-b']);

    // /push/test must return clean CORS-wrapped 502 on upstream network throw
    const testErrRes = await worker.fetch(
      new Request('https://eqaa-worker.test/push/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          Authorization: `Bearer ${tokA}`,
        },
        body: JSON.stringify({ deviceId: 'dev-a' }),
      }),
      env,
    );
    assert.equal(testErrRes.status, 502);
    assert.equal(testErrRes.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');

    // /push/test must return clean CORS-wrapped 503 when VAPID keys are missing
    const noVapidRes = await worker.fetch(
      new Request('https://eqaa-worker.test/push/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          Authorization: `Bearer ${tokA}`,
        },
        body: JSON.stringify({ deviceId: 'dev-a' }),
      }),
      { ...env, VAPID_PRIVATE_KEY: '' },
    );
    assert.equal(noVapidRes.status, 503);
    assert.equal(noVapidRes.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');
  });
});
