import {
  base64UrlDecode,
  base64UrlEncode,
  concatBytes,
  toBytes,
  utf8Encode,
  validatePushEndpointUrl,
  type Env,
} from './env.ts';

export const MAX_PUSH_PAYLOAD_BYTES = 3800;
export const PUSH_RECORD_SIZE = 4096;
export const VAPID_EXP_SECONDS = 12 * 3600;
export const DEFAULT_PUSH_TTL_SECONDS = 3600;

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface WebPushSubscription {
  endpoint: string;
  keys: PushSubscriptionKeys;
}

export interface WebPushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  habitId?: string;
  dateKey?: string;
}

export interface SendWebPushResult {
  ok: boolean;
  status: number;
  expired: boolean;
}

function readDerLength(bytes: Uint8Array, offset: number): { length: number; nextOffset: number } {
  const first = bytes[offset];
  if (first === undefined) throw new Error('Truncated DER signature.');
  if ((first & 0x80) === 0) {
    return { length: first, nextOffset: offset + 1 };
  }
  const numBytes = first & 0x7f;
  if (numBytes === 0 || numBytes > 4 || offset + 1 + numBytes > bytes.byteLength) {
    throw new Error('Invalid DER signature length.');
  }
  let length = 0;
  for (let i = 0; i < numBytes; i++) {
    length = (length << 8) | bytes[offset + 1 + i];
  }
  return { length, nextOffset: offset + 1 + numBytes };
}

function leftPadTo32(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  let start = 0;
  while (start < bytes.byteLength && bytes[start] === 0) {
    start++;
  }
  const trimmed = bytes.subarray(start);
  if (trimmed.byteLength > 32) {
    throw new Error('ECDSA signature integer exceeds 32 bytes.');
  }
  const out = new Uint8Array(new ArrayBuffer(32));
  out.set(trimmed, 32 - trimmed.byteLength);
  return out;
}

/**
 * Web Crypto ECDSA returns IEEE P1363 raw 64-byte (r || s) directly.
 * If a DER SEQUENCE is ever encountered, convert it strictly to raw 64-byte (r || s).
 */
export function normalizeEcdsaSignatureToP1363(sig: Uint8Array): Uint8Array<ArrayBuffer> {
  if (sig.byteLength === 64) {
    return toBytes(sig);
  }
  if (sig[0] !== 0x30) {
    throw new Error(`Unexpected ECDSA signature length: ${sig.byteLength}`);
  }
  const seq = readDerLength(sig, 1);
  if (seq.nextOffset + seq.length !== sig.byteLength) {
    throw new Error('Invalid DER sequence bounds.');
  }
  let offset = seq.nextOffset;
  if (sig[offset] !== 0x02) throw new Error('Expected DER INTEGER for r.');
  const rLen = readDerLength(sig, offset + 1);
  const r = leftPadTo32(sig.subarray(rLen.nextOffset, rLen.nextOffset + rLen.length));
  offset = rLen.nextOffset + rLen.length;

  if (sig[offset] !== 0x02) throw new Error('Expected DER INTEGER for s.');
  const sLen = readDerLength(sig, offset + 1);
  const s = leftPadTo32(sig.subarray(sLen.nextOffset, sLen.nextOffset + sLen.length));
  if (sLen.nextOffset + sLen.length !== sig.byteLength) {
    throw new Error('Trailing bytes in DER ECDSA signature.');
  }
  return concatBytes(r, s);
}

async function importVapidPrivateKey(
  publicKeyB64u: string,
  privateKeyB64u: string,
): Promise<CryptoKey> {
  const pubBytes = base64UrlDecode(publicKeyB64u);
  const privBytes = base64UrlDecode(privateKeyB64u);
  if (pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('VAPID_PUBLIC_KEY must be an uncompressed 65-byte P-256 point.');
  }
  if (privBytes.byteLength !== 32) {
    throw new Error('VAPID_PRIVATE_KEY must be a 32-byte raw P-256 private scalar.');
  }
  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: base64UrlEncode(pubBytes.subarray(1, 33)),
    y: base64UrlEncode(pubBytes.subarray(33, 65)),
    d: base64UrlEncode(privBytes),
    ext: false,
    key_ops: ['sign'],
  };
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

export function validateVapidSubject(subject: string): string {
  const trimmed = subject.trim();
  if (!trimmed.startsWith('mailto:') && !trimmed.startsWith('https://')) {
    throw new Error('VAPID_SUBJECT must start with mailto: or https://');
  }
  return trimmed;
}

export async function createVapidAuthHeader(params: {
  endpoint: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  nowMs?: number;
}): Promise<string> {
  const parsedEndpoint = validatePushEndpointUrl(params.endpoint);
  if (!parsedEndpoint) {
    throw new Error('Push endpoint must be a public HTTPS URL.');
  }
  const sub = validateVapidSubject(params.vapidSubject);
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const header = base64UrlEncode(utf8Encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = base64UrlEncode(
    utf8Encode(
      JSON.stringify({
        aud: parsedEndpoint.origin,
        exp: nowSec + VAPID_EXP_SECONDS,
        sub,
      }),
    ),
  );
  const signingInput = `${header}.${payload}`;
  const signingKey = await importVapidPrivateKey(params.vapidPublicKey, params.vapidPrivateKey);
  const rawSig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      utf8Encode(signingInput),
    ),
  );
  const p1363Sig = normalizeEcdsaSignatureToP1363(rawSig);
  if (p1363Sig.byteLength !== 64) {
    throw new Error('ECDSA ES256 signature must be exactly 64 bytes.');
  }
  const jwt = `${signingInput}.${base64UrlEncode(p1363Sig)}`;
  return `vapid t=${jwt}, k=${params.vapidPublicKey.trim()}`;
}

async function hkdfDeriveBits(params: {
  ikm: Uint8Array<ArrayBuffer>;
  salt: Uint8Array<ArrayBuffer>;
  info: Uint8Array<ArrayBuffer>;
  lengthBytes: number;
}): Promise<Uint8Array<ArrayBuffer>> {
  const keyMaterial = await crypto.subtle.importKey('raw', params.ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: params.salt,
      info: params.info,
    },
    keyMaterial,
    params.lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

/**
 * Pure Web Crypto RFC 8291 (`aes128gcm`) Web Push content encryption.
 */
export async function encryptWebPushPayload(params: {
  payloadText: string;
  p256dh: string;
  auth: string;
  saltOverride?: Uint8Array<ArrayBuffer>;
  serverKeyPairOverride?: CryptoKeyPair;
}): Promise<Uint8Array<ArrayBuffer>> {
  const payloadBytes = utf8Encode(params.payloadText);
  if (payloadBytes.byteLength >= MAX_PUSH_PAYLOAD_BYTES) {
    throw new Error(`Push payload exceeds ${MAX_PUSH_PAYLOAD_BYTES - 1} bytes.`);
  }

  const uaPublicBytes = base64UrlDecode(params.p256dh);
  if (uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Subscriber p256dh must be an uncompressed 65-byte P-256 public key.');
  }
  const authBytes = base64UrlDecode(params.auth);
  if (authBytes.byteLength < 16) {
    throw new Error('Subscriber auth secret must be at least 16 bytes.');
  }

  const salt =
    params.saltOverride ??
    (() => {
      const s = new Uint8Array(new ArrayBuffer(16));
      crypto.getRandomValues(s);
      return s;
    })();
  if (salt.byteLength !== 16) {
    throw new Error('Salt must be exactly 16 bytes.');
  }

  const serverKeyPair =
    params.serverKeyPairOverride ??
    ((await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    )) as CryptoKeyPair);

  const serverPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey('raw', serverKeyPair.publicKey),
  );
  if (serverPublicBytes.byteLength !== 65 || serverPublicBytes[0] !== 0x04) {
    throw new Error('Generated ephemeral P-256 public key is invalid.');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      serverKeyPair.privateKey,
      256,
    ),
  );

  // RFC 8291 §3.3: IKM = HKDF-SHA256(salt=auth_secret, IKM=ecdh_secret, info="WebPush: info\0" || ua_pub || as_pub, L=32)
  const keyInfo = concatBytes(
    utf8Encode('WebPush: info\0'),
    uaPublicBytes,
    serverPublicBytes,
  );
  const ikm = await hkdfDeriveBits({
    ikm: ecdhSecret,
    salt: authBytes,
    info: keyInfo,
    lengthBytes: 32,
  });

  // RFC 8291 §3.4 / RFC 8188 §2.2-2.3: CEK (16 bytes) and NONCE (12 bytes)
  const cekBytes = await hkdfDeriveBits({
    ikm,
    salt,
    info: utf8Encode('Content-Encoding: aes128gcm\0'),
    lengthBytes: 16,
  });
  const nonceBytes = await hkdfDeriveBits({
    ikm,
    salt,
    info: utf8Encode('Content-Encoding: nonce\0'),
    lengthBytes: 12,
  });

  const cekKey = await crypto.subtle.importKey(
    'raw',
    cekBytes,
    { name: 'AES-GCM', length: 128 },
    false,
    ['encrypt'],
  );

  // Final record delimiter is 0x02 (RFC 8188 §2)
  const paddedPlaintext = concatBytes(payloadBytes, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonceBytes, tagLength: 128 },
      cekKey,
      paddedPlaintext,
    ),
  );

  // RFC 8188 header: salt(16) || rs(4, BE uint32) || idlen(1, 65) || keyid(65)
  const header = new Uint8Array(new ArrayBuffer(16 + 4 + 1 + 65));
  header.set(salt, 0);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(16, PUSH_RECORD_SIZE, false);
  header[20] = 65;
  header.set(serverPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

export async function sendWebPush(params: {
  subscription: WebPushSubscription;
  payload: WebPushPayload;
  env: Env;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<SendWebPushResult> {
  const { env, subscription, payload } = params;
  const vapidPublicKey = (env.VAPID_PUBLIC_KEY ?? '').trim();
  const vapidPrivateKey = (env.VAPID_PRIVATE_KEY ?? '').trim();
  const vapidSubject = (env.VAPID_SUBJECT ?? '').trim();
  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    throw new Error('VAPID environment secrets are not configured.');
  }
  if (!payload.title.trim() || !payload.body.trim()) {
    throw new Error('Silent pushes are forbidden: title and body are required.');
  }

  const endpointUrl = validatePushEndpointUrl(subscription.endpoint);
  if (!endpointUrl) {
    throw new Error('Invalid push endpoint URL.');
  }

  const payloadText = JSON.stringify(payload);
  const bodyBytes = await encryptWebPushPayload({
    payloadText,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  });

  const authorization = await createVapidAuthHeader({
    endpoint: endpointUrl.href,
    vapidPublicKey,
    vapidPrivateKey,
    vapidSubject,
    nowMs: params.nowMs,
  });

  const doFetch = params.fetchImpl ?? fetch;
  const response = await doFetch(endpointUrl.href, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(bodyBytes.byteLength),
      TTL: String(DEFAULT_PUSH_TTL_SECONDS),
      Urgency: 'high',
      Authorization: authorization,
    },
    body: bodyBytes,
  });

  return {
    ok: response.ok,
    status: response.status,
    expired: response.status === 404 || response.status === 410,
  };
}
