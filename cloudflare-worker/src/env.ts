export interface KvPutOptions {
  expirationTtl?: number;
}

export interface KvListOptions {
  prefix?: string;
  cursor?: string;
  limit?: number;
}

export interface KvListResult {
  keys: Array<{ name: string }>;
  list_complete: boolean;
  cursor?: string;
}

export interface KvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: KvPutOptions): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: KvListOptions): Promise<KvListResult>;
}

export interface Env {
  EQAA_KV: KvStore;
  ALLOWED_ORIGINS?: string;
  WORKER_PUBLIC_ORIGIN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_ENC_KEY?: string;
}

export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
  'https://habit-tracker-967679824552.europe-west2.run.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:4173',
];

const MAX_JSON_BODY_BYTES = 64 * 1024;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const buffer = new ArrayBuffer(total);
  const out = new Uint8Array(buffer);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

export function utf8Encode(text: string): Uint8Array<ArrayBuffer> {
  return toBytes(textEncoder.encode(text));
}

export function utf8Decode(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

export function toBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(toArrayBuffer(bytes));
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.trim();
  if (!cleaned || !/^[A-Za-z0-9\-_]+=*$/.test(cleaned)) {
    throw new Error('Invalid base64url string.');
  }
  const unpadded = cleaned.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) {
    throw new Error('Invalid base64url length.');
  }
  const padded = unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function decodeKey32Bytes(raw: string | undefined): Uint8Array<ArrayBuffer> | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const buffer = new ArrayBuffer(32);
    const out = new Uint8Array(buffer);
    for (let i = 0; i < 32; i++) {
      out[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  try {
    const normalized = trimmed.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const decoded = base64UrlDecode(normalized);
    return decoded.byteLength === 32 ? decoded : null;
  } catch {
    return null;
  }
}

export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(new ArrayBuffer(byteLength));
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function sha256Bytes(input: string | Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const data = typeof input === 'string' ? utf8Encode(input) : toBytes(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = await sha256Bytes(input);
  let hex = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

interface EncryptedEnvelope {
  v: 1;
  iv: string;
  ct: string;
}

export async function encryptJsonWithAesGcm(
  keyBytes: Uint8Array<ArrayBuffer>,
  value: unknown,
): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const plaintext = utf8Encode(JSON.stringify(value));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, cryptoKey, plaintext),
  );
  const envelope: EncryptedEnvelope = {
    v: 1,
    iv: base64UrlEncode(iv),
    ct: base64UrlEncode(ciphertext),
  };
  return JSON.stringify(envelope);
}

export async function decryptJsonWithAesGcm<T>(
  keyBytes: Uint8Array<ArrayBuffer>,
  serialized: string,
): Promise<T> {
  const parsed = JSON.parse(serialized) as Partial<EncryptedEnvelope>;
  if (!parsed || parsed.v !== 1 || typeof parsed.iv !== 'string' || typeof parsed.ct !== 'string') {
    throw new Error('Invalid encrypted envelope.');
  }
  const iv = base64UrlDecode(parsed.iv);
  const ct = base64UrlDecode(parsed.ct);
  if (iv.byteLength !== 12 || ct.byteLength < 16) {
    throw new Error('Invalid encrypted envelope parameters.');
  }
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    cryptoKey,
    ct,
  );
  return JSON.parse(utf8Decode(new Uint8Array(plaintext))) as T;
}

export function parseAllowedOrigins(env: Env): Set<string> {
  const raw = (env.ALLOWED_ORIGINS ?? '').trim();
  const candidates = raw
    ? raw.split(',').map((item) => item.trim()).filter(Boolean)
    : [...DEFAULT_ALLOWED_ORIGINS];
  const allowed = new Set<string>();
  for (const candidate of candidates) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return allowed;
}

export function isAllowedOrigin(origin: string | null, allowedOrigins: Set<string>): boolean {
  if (!origin) return false;
  try {
    return allowedOrigins.has(new URL(origin).origin);
  } catch {
    return false;
  }
}

export function validateReturnToUrl(raw: string | null, allowedOrigins: Set<string>): string | null {
  if (!raw || !raw.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (!allowedOrigins.has(parsed.origin)) return null;
  return `${parsed.origin}${parsed.pathname}${parsed.search}`;
}

export function getWorkerPublicOrigin(request: Request, env: Env): string {
  const explicit = (env.WORKER_PUBLIC_ORIGIN ?? '').trim();
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall back to request URL origin
    }
  }
  return new URL(request.url).origin;
}

function isDisallowedPushHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const normalized = host.replace(/\.+$/, '');
  if (!normalized) return true;
  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized.endsWith('.home.arpa') ||
    normalized.endsWith('.lan')
  ) {
    return true;
  }
  // Fail-closed: block all IPv6 literals (loopback, ULA, link-local, IPv4-mapped/compatible).
  // Real Web Push providers (APNs, FCM, Mozilla) always use HTTPS DNS hostnames.
  // Guarding strictly on `:` ensures DNS hostnames like `fcm.googleapis.com` are never treated as IPv6.
  if (normalized.includes(':')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(normalized);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    const c = Number(ipv4[3]);
    const d = Number(ipv4[4]);
    if (a > 255 || b > 255 || c > 255 || d > 255) {
      return true;
    }
    if (
      a === 0 ||
      a === 10 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT / Tailscale
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return true;
    }
  }
  return false;
}

export function validatePushEndpointUrl(raw: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return null;
  }
  if (isDisallowedPushHostname(parsed.hostname)) {
    return null;
  }
  return parsed;
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export function applySecurityAndCorsHeaders(
  headers: Headers,
  corsOrigin: string | null,
): Headers {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  if (!headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'no-store');
  }
  if (corsOrigin) {
    headers.set('Access-Control-Allow-Origin', corsOrigin);
    headers.set('Vary', 'Origin');
  }
  return headers;
}

export function jsonResponse(
  body: unknown,
  status: number,
  corsOrigin: string | null,
): Response {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  applySecurityAndCorsHeaders(headers, corsOrigin);
  return new Response(JSON.stringify(body), { status, headers });
}

export function redirectResponse(location: string, status = 302): Response {
  const headers = new Headers({
    Location: location,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  return new Response(null, { status, headers });
}

export function handleCorsPreflight(
  request: Request,
  allowedOrigins: Set<string>,
): Response {
  const origin = request.headers.get('Origin');
  if (!origin || !isAllowedOrigin(origin, allowedOrigins)) {
    return jsonResponse({ error: 'origin_not_allowed' }, 403, null);
  }
  const normalizedOrigin = new URL(origin).origin;
  const headers = new Headers({
    'Access-Control-Allow-Origin': normalizedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  });
  applySecurityAndCorsHeaders(headers, normalizedOrigin);
  return new Response(null, { status: 204, headers });
}

export async function parseJsonBody<T>(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const raw = await request.text();
  if (utf8Encode(raw).byteLength > maxBytes) {
    return { ok: false, error: 'payload_too_large' };
  }
  try {
    const data = JSON.parse(raw) as T;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: 'invalid_json_object' };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
}
