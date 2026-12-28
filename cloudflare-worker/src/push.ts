import {
  base64UrlDecode,
  extractBearerToken,
  jsonResponse,
  parseJsonBody,
  randomBase64Url,
  sha256Hex,
  timingSafeEqualString,
  validatePushEndpointUrl,
  type Env,
  type KvStore,
} from './env.ts';
import { sendWebPush, type WebPushSubscription } from './webpush.ts';

const PUSH_DEV_PREFIX = 'push:dev:';
const PUSH_SENT_PREFIX = 'push:sent:';
const SENT_DEDUP_TTL_SECONDS = 172_800; // 48 hours
const FALLBACK_TIMEZONE = 'Asia/Riyadh';
const MAX_REMINDERS_PER_DEVICE = 100;
const MAX_MUTED_DATES_PER_REMINDER = 60;
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{4,128}$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ReminderScheduleEntry {
  habitId: string;
  title: string;
  timeHHMM: string;
  daysOfWeek: number[];
  enabled: boolean;
  mutedDateKeys: string[];
}

export interface StoredPushDevice {
  deviceId: string;
  subscription: WebPushSubscription;
  timezone: string;
  reminders: ReminderScheduleEntry[];
  pushTokenHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocalTimeSlot {
  dateKey: string;
  timeHHMM: string;
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 80) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getLocalTimeSlot(nowMs: number, requestedTimeZone: string): LocalTimeSlot {
  const timeZone = isValidTimeZone(requestedTimeZone) ? requestedTimeZone : FALLBACK_TIMEZONE;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(nowMs));
  const partMap = new Map<string, string>();
  for (const part of parts) {
    partMap.set(part.type, part.value);
  }
  const year = partMap.get('year') ?? '1970';
  const month = partMap.get('month') ?? '01';
  const day = partMap.get('day') ?? '01';
  const rawHour = partMap.get('hour') ?? '00';
  const hour = rawHour === '24' ? '00' : rawHour;
  const minute = partMap.get('minute') ?? '00';
  const weekdayStr = partMap.get('weekday') ?? 'Sun';
  const dayOfWeek = WEEKDAY_MAP[weekdayStr] ?? 0;
  return {
    dateKey: `${year}-${month}-${day}`,
    timeHHMM: `${hour}:${minute}`,
    dayOfWeek,
  };
}

function validateDeviceId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return DEVICE_ID_RE.test(trimmed) ? trimmed : null;
}

function validateSubscription(raw: unknown): WebPushSubscription | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sub = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof sub.endpoint !== 'string') return null;
  const endpointUrl = validatePushEndpointUrl(sub.endpoint);
  if (!endpointUrl) return null;
  if (!sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') {
    return null;
  }
  try {
    const p256dhBytes = base64UrlDecode(sub.keys.p256dh);
    const authBytes = base64UrlDecode(sub.keys.auth);
    if (p256dhBytes.byteLength !== 65 || p256dhBytes[0] !== 0x04) return null;
    if (authBytes.byteLength < 16) return null;
  } catch {
    return null;
  }
  return {
    endpoint: endpointUrl.href,
    keys: {
      p256dh: sub.keys.p256dh.trim(),
      auth: sub.keys.auth.trim(),
    },
  };
}

function validateReminders(raw: unknown): ReminderScheduleEntry[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > MAX_REMINDERS_PER_DEVICE) return null;
  const out: ReminderScheduleEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const entry = item as Partial<ReminderScheduleEntry>;
    if (typeof entry.habitId !== 'string' || !entry.habitId.trim() || entry.habitId.length > 100) {
      return null;
    }
    if (typeof entry.title !== 'string' || !entry.title.trim() || entry.title.length > 140) {
      return null;
    }
    if (typeof entry.timeHHMM !== 'string' || !TIME_HHMM_RE.test(entry.timeHHMM.trim())) {
      return null;
    }
    if (!Array.isArray(entry.daysOfWeek)) return null;
    const days = Array.from(
      new Set(entry.daysOfWeek.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6)),
    ).sort((a, b) => a - b);
    if (typeof entry.enabled !== 'boolean') return null;
    const muted = Array.isArray(entry.mutedDateKeys)
      ? Array.from(
          new Set(
            entry.mutedDateKeys
              .filter((d): d is string => typeof d === 'string' && DATE_KEY_RE.test(d.trim()))
              .map((d) => d.trim()),
          ),
        ).slice(0, MAX_MUTED_DATES_PER_REMINDER)
      : [];

    out.push({
      habitId: entry.habitId.trim(),
      title: entry.title.trim(),
      timeHHMM: entry.timeHHMM.trim(),
      daysOfWeek: days,
      enabled: entry.enabled,
      mutedDateKeys: muted,
    });
  }
  return out;
}

async function listDeviceIds(kv: KvStore): Promise<string[]> {
  const ids = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await kv.list({
      prefix: PUSH_DEV_PREFIX,
      ...(cursor ? { cursor } : {}),
    });
    for (const entry of page.keys) {
      if (!entry?.name?.startsWith(PUSH_DEV_PREFIX)) continue;
      const deviceId = entry.name.slice(PUSH_DEV_PREFIX.length);
      if (DEVICE_ID_RE.test(deviceId)) {
        ids.add(deviceId);
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return Array.from(ids);
}

async function removeDeviceRecord(kv: KvStore, deviceId: string): Promise<void> {
  await kv.delete(`${PUSH_DEV_PREFIX}${deviceId}`);
}

async function readStoredDevice(kv: KvStore, deviceId: string): Promise<StoredPushDevice | null> {
  const raw = await kv.get(`${PUSH_DEV_PREFIX}${deviceId}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredPushDevice;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.deviceId !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function verifyDeviceToken(request: Request, record: StoredPushDevice): Promise<boolean> {
  const token = extractBearerToken(request);
  if (!token || !record.pushTokenHash) return false;
  const presentedHash = await sha256Hex(token);
  return timingSafeEqualString(presentedHash, record.pushTokenHash);
}

export function handleGetVapidPublicKey(env: Env, corsOrigin: string | null): Response {
  const publicKey = (env.VAPID_PUBLIC_KEY ?? '').trim();
  if (!publicKey) {
    return jsonResponse({ error: 'vapid_not_configured' }, 503, corsOrigin);
  }
  return jsonResponse({ publicKey }, 200, corsOrigin);
}

export async function handlePostPushSubscribe(
  request: Request,
  env: Env,
  corsOrigin: string | null,
  nowMs = Date.now(),
): Promise<Response> {
  const parsed = await parseJsonBody<{
    deviceId?: unknown;
    subscription?: unknown;
    timezone?: unknown;
    reminders?: unknown;
  }>(request);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400, corsOrigin);
  }

  const deviceId = validateDeviceId(parsed.data.deviceId);
  if (!deviceId) {
    return jsonResponse({ error: 'invalid_device_id' }, 400, corsOrigin);
  }
  const subscription = validateSubscription(parsed.data.subscription);
  if (!subscription) {
    return jsonResponse({ error: 'invalid_subscription' }, 400, corsOrigin);
  }
  const timezone = typeof parsed.data.timezone === 'string' ? parsed.data.timezone.trim() : '';
  if (!isValidTimeZone(timezone)) {
    return jsonResponse({ error: 'invalid_timezone' }, 400, corsOrigin);
  }
  const reminders = validateReminders(parsed.data.reminders ?? []);
  if (!reminders) {
    return jsonResponse({ error: 'invalid_reminders' }, 400, corsOrigin);
  }

  const existing = await readStoredDevice(env.EQAA_KV, deviceId);
  if (existing) {
    const providedToken = extractBearerToken(request);
    if (providedToken) {
      const ok = await verifyDeviceToken(request, existing);
      if (!ok) {
        return jsonResponse({ error: 'unauthorized' }, 401, corsOrigin);
      }
    } else if (existing.subscription.endpoint !== subscription.endpoint) {
      return jsonResponse({ error: 'device_token_required' }, 401, corsOrigin);
    }
  }

  const pushToken = randomBase64Url(32);
  const pushTokenHash = await sha256Hex(pushToken);
  const isoNow = new Date(nowMs).toISOString();

  const record: StoredPushDevice = {
    deviceId,
    subscription,
    timezone,
    reminders,
    pushTokenHash,
    createdAt: existing?.createdAt ?? isoNow,
    updatedAt: isoNow,
  };

  await env.EQAA_KV.put(`${PUSH_DEV_PREFIX}${deviceId}`, JSON.stringify(record));

  return jsonResponse({ ok: true, pushToken }, 200, corsOrigin);
}

export async function handlePutPushReminders(
  request: Request,
  env: Env,
  corsOrigin: string | null,
  nowMs = Date.now(),
): Promise<Response> {
  const parsed = await parseJsonBody<{
    deviceId?: unknown;
    timezone?: unknown;
    reminders?: unknown;
  }>(request);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400, corsOrigin);
  }

  const deviceId = validateDeviceId(parsed.data.deviceId);
  if (!deviceId) {
    return jsonResponse({ error: 'invalid_device_id' }, 400, corsOrigin);
  }
  const timezone = typeof parsed.data.timezone === 'string' ? parsed.data.timezone.trim() : '';
  if (!isValidTimeZone(timezone)) {
    return jsonResponse({ error: 'invalid_timezone' }, 400, corsOrigin);
  }
  const reminders = validateReminders(parsed.data.reminders);
  if (!reminders) {
    return jsonResponse({ error: 'invalid_reminders' }, 400, corsOrigin);
  }

  const existing = await readStoredDevice(env.EQAA_KV, deviceId);
  if (!existing) {
    return jsonResponse({ error: 'subscription_not_found' }, 404, corsOrigin);
  }
  if (!(await verifyDeviceToken(request, existing))) {
    return jsonResponse({ error: 'unauthorized' }, 401, corsOrigin);
  }

  const next: StoredPushDevice = {
    ...existing,
    timezone,
    reminders,
    updatedAt: new Date(nowMs).toISOString(),
  };
  await env.EQAA_KV.put(`${PUSH_DEV_PREFIX}${deviceId}`, JSON.stringify(next));
  return jsonResponse({ ok: true }, 200, corsOrigin);
}

export async function handleDeletePushSubscribe(
  request: Request,
  env: Env,
  corsOrigin: string | null,
): Promise<Response> {
  const parsed = await parseJsonBody<{ deviceId?: unknown }>(request);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400, corsOrigin);
  }
  const deviceId = validateDeviceId(parsed.data.deviceId);
  if (!deviceId) {
    return jsonResponse({ error: 'invalid_device_id' }, 400, corsOrigin);
  }

  const existing = await readStoredDevice(env.EQAA_KV, deviceId);
  if (!existing) {
    return jsonResponse({ error: 'subscription_not_found' }, 404, corsOrigin);
  }
  if (!(await verifyDeviceToken(request, existing))) {
    return jsonResponse({ error: 'unauthorized' }, 401, corsOrigin);
  }

  await removeDeviceRecord(env.EQAA_KV, deviceId);
  return jsonResponse({ ok: true }, 200, corsOrigin);
}

export async function handlePostPushTest(
  request: Request,
  env: Env,
  corsOrigin: string | null,
  fetchImpl?: typeof fetch,
  nowMs = Date.now(),
): Promise<Response> {
  const parsed = await parseJsonBody<{ deviceId?: unknown }>(request);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400, corsOrigin);
  }
  const deviceId = validateDeviceId(parsed.data.deviceId);
  if (!deviceId) {
    return jsonResponse({ error: 'invalid_device_id' }, 400, corsOrigin);
  }

  const existing = await readStoredDevice(env.EQAA_KV, deviceId);
  if (!existing) {
    return jsonResponse({ error: 'subscription_not_found' }, 404, corsOrigin);
  }
  if (!(await verifyDeviceToken(request, existing))) {
    return jsonResponse({ error: 'unauthorized' }, 401, corsOrigin);
  }

  const slot = getLocalTimeSlot(nowMs, existing.timezone);
  let result: Awaited<ReturnType<typeof sendWebPush>>;
  try {
    result = await sendWebPush({
      subscription: existing.subscription,
      payload: {
        title: 'تذكير تجريبي من إيقاع',
        body: 'ممتاز! إشعارات الخلفية تعمل بنجاح حتى عند إغلاق التطبيق.',
        tag: `eqaa-test-${slot.dateKey}`,
        url: '/?tab=habits',
      },
      env,
      fetchImpl,
      nowMs,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : '';
    const isConfigError = /VAPID/i.test(errMsg);
    console.error('[push-test] sendWebPush failed', {
      errorType: err instanceof Error ? err.name : 'UnknownError',
      isConfigError,
    });
    return jsonResponse(
      { ok: false, error: isConfigError ? 'vapid_not_configured' : 'push_delivery_failed' },
      isConfigError ? 503 : 502,
      corsOrigin,
    );
  }

  if (result.expired) {
    await removeDeviceRecord(env.EQAA_KV, deviceId);
    return jsonResponse(
      { ok: false, error: 'subscription_expired', status: result.status },
      410,
      corsOrigin,
    );
  }

  if (!result.ok) {
    return jsonResponse(
      { ok: false, error: 'push_delivery_failed', status: result.status },
      502,
      corsOrigin,
    );
  }

  return jsonResponse({ ok: true, status: result.status }, 200, corsOrigin);
}

export interface ScheduledPushSummary {
  checkedDevices: number;
  sentCount: number;
  prunedDevices: number;
}

export async function handleScheduledPush(
  env: Env,
  nowMs = Date.now(),
  fetchImpl?: typeof fetch,
): Promise<ScheduledPushSummary> {
  const deviceIds = await listDeviceIds(env.EQAA_KV);
  if (deviceIds.length === 0) {
    return { checkedDevices: 0, sentCount: 0, prunedDevices: 0 };
  }

  let sentCount = 0;
  let prunedDevices = 0;

  for (const deviceId of deviceIds) {
    const device = await readStoredDevice(env.EQAA_KV, deviceId);
    // Skip silently if a newly created key is not yet visible on read (KV eventual consistency).
    if (!device) {
      continue;
    }

    const currentSlot = getLocalTimeSlot(nowMs, device.timezone);
    const graceSlot = getLocalTimeSlot(nowMs - 60_000, device.timezone);
    const candidateSlots: LocalTimeSlot[] =
      graceSlot.dateKey === currentSlot.dateKey && graceSlot.timeHHMM === currentSlot.timeHHMM
        ? [currentSlot]
        : [currentSlot, graceSlot];

    for (const reminder of device.reminders) {
      if (!reminder.enabled) continue;
      const matchingSlot = candidateSlots.find(
        (slot) =>
          reminder.timeHHMM === slot.timeHHMM &&
          reminder.daysOfWeek.includes(slot.dayOfWeek) &&
          !reminder.mutedDateKeys.includes(slot.dateKey),
      );
      if (!matchingSlot) continue;

      const sentKey = `${PUSH_SENT_PREFIX}${deviceId}:${reminder.habitId}:${matchingSlot.dateKey}`;
      const alreadySent = await env.EQAA_KV.get(sentKey);
      if (alreadySent) continue;

      let pushResult: Awaited<ReturnType<typeof sendWebPush>>;
      try {
        pushResult = await sendWebPush({
          subscription: device.subscription,
          payload: {
            title: `إيقاع — ${reminder.title}`,
            body: 'حان وقت إنجاز عادتك وتسجيلها في إيقاع.',
            tag: `eqaa-habit-${reminder.habitId}-${matchingSlot.dateKey}`,
            url: '/?tab=habits',
            habitId: reminder.habitId,
            dateKey: matchingSlot.dateKey,
          },
          env,
          fetchImpl,
          nowMs,
        });
      } catch (err) {
        console.error('[push-cron] sendWebPush failed', {
          deviceId,
          habitId: reminder.habitId,
          errorType: err instanceof Error ? err.name : 'UnknownError',
        });
        continue;
      }

      if (pushResult.expired) {
        await removeDeviceRecord(env.EQAA_KV, deviceId);
        prunedDevices++;
        break;
      }

      if (pushResult.ok) {
        await env.EQAA_KV.put(sentKey, '1', { expirationTtl: SENT_DEDUP_TTL_SECONDS });
        sentCount++;
      }
    }
  }

  return {
    checkedDevices: deviceIds.length,
    sentCount,
    prunedDevices,
  };
}
