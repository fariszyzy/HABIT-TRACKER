import {
  HABIT_CONSTRAINTS,
  type Habit,
  type HabitExcusesMap,
  type HabitLogsMap,
} from '../types/habit';
import { addDays, isHabitDueOnDate, makeLogKey } from '../utils/habitEngine';

export const CLOUD_WORKER_URL_STORAGE_KEY = 'iqa_cloud_worker_url_v1';
export const PUSH_SERVICE_URL_STORAGE_KEY = 'iqa_push_service_url_v1';
export const PUSH_AUTH_TOKEN_STORAGE_KEY = 'iqa_push_auth_token_v1';
export const PUSH_DEVICE_ID_STORAGE_KEY = 'iqa_push_device_id_v1';
export const FIRED_REMINDERS_STORAGE_KEY = 'iqa_fired_reminders_v1';
export const PUSH_SYNC_META_STORAGE_KEY = 'iqa_push_sync_meta_v1';
export const PUSH_STATE_CHANGED_EVENT = 'eqaa:push-state-changed';

export const REMINDER_CATCH_UP_MINUTES = 15;
const SW_READY_TIMEOUT_MS = 4_000;
const EVERY_N_DAYS_MUTE_HORIZON_DAYS = 14;
const NOTIFICATION_ICON = '/pwa-192x192.png';

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';
export type PushDeliveryMode = 'web-push-active' | 'local-sw';

export interface NotificationDeliveryResult {
  delivered: boolean;
  channel: 'sw' | 'window' | 'failed';
  error?: string;
}

export interface ReminderNotificationPayload {
  title: string;
  body: string;
  tag: string;
  url?: string;
  habitId?: string;
  dateKey?: string;
}

export interface NotificationPlatformInfo {
  isIOS: boolean;
  isStandalone: boolean;
  requiresHomeScreenInstall: boolean;
  supportsNotificationApi: boolean;
  supportsServiceWorker: boolean;
  supportsPushManager: boolean;
}

export interface ReminderScheduleEntry {
  habitId: string;
  title: string;
  timeHHMM: string;
  daysOfWeek: number[];
  enabled: boolean;
  mutedDateKeys: string[];
}

export interface PushSyncMeta {
  deviceId: string;
  pushUrl: string;
  active: boolean;
  subscribedAt: string;
  endpoint?: string;
}

export type FiredRemindersMap = Record<string, string[]>;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getSafeStorage(explicit?: StorageLike | null): StorageLike | null {
  if (explicit !== undefined) return explicit;
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    return null;
  }
  return null;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err.trim()) return err.trim();
  return 'حدث خطأ غير متوقع أثناء تنفيذ العملية.';
}

export function makeReminderNotificationTag(habitId: string, dateKey: string): string {
  return `eqaa-habit-${habitId}-${dateKey}`;
}

export function buildHabitReminderTitle(habit: Pick<Habit, 'title'>): string {
  return `إيقاع — ${habit.title}`;
}

export function buildHabitReminderBody(habit: Pick<Habit, 'habitType'>): string {
  return habit.habitType === 'quit'
    ? 'تذكير بالثبات وتسجيل تقدمك اليوم في إيقاع.'
    : 'حان وقت إنجاز عادتك وتسجيلها في إيقاع.';
}

export function parseReminderTimeMinutes(value: string): number | null {
  const trimmed = value.trim();
  if (!HABIT_CONSTRAINTS.reminderTimePattern.test(trimmed)) return null;
  const [hh, mm] = trimmed.split(':').map(Number);
  return hh * 60 + mm;
}

export function readNotificationPermissionState(): NotificationPermissionState {
  if (typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestReminderPermission(): Promise<{
  permission: NotificationPermissionState;
  error?: string;
}> {
  if (typeof Notification === 'undefined' || typeof Notification.requestPermission !== 'function') {
    return {
      permission: 'unsupported',
      error: 'هذا المتصفح لا يدعم إذن الإشعارات.',
    };
  }
  try {
    const result = await Notification.requestPermission();
    return { permission: result };
  } catch (err) {
    return {
      permission: readNotificationPermissionState(),
      error: getErrorMessage(err),
    };
  }
}

export function getNotificationPlatformInfo(): NotificationPlatformInfo {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;

  const ua = (nav?.userAgent ?? '').toLowerCase();
  const platform = nav?.platform ?? '';
  const maxTouchPoints = typeof nav?.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
  const isIPadOS = platform === 'MacIntel' && maxTouchPoints > 1;
  const isIOS = /iphone|ipad|ipod/.test(ua) || isIPadOS;

  const navStandalone = (nav as { standalone?: boolean } | undefined)?.standalone === true;
  let mediaStandalone = false;
  try {
    mediaStandalone = Boolean(win?.matchMedia?.('(display-mode: standalone)').matches);
  } catch {
    mediaStandalone = false;
  }
  const isStandalone = navStandalone || mediaStandalone;

  const supportsNotificationApi = typeof Notification !== 'undefined';
  const supportsServiceWorker = Boolean(nav && 'serviceWorker' in nav && nav.serviceWorker);
  const supportsPushManager =
    supportsServiceWorker &&
    (typeof PushManager !== 'undefined' || Boolean(win && 'PushManager' in win));

  return {
    isIOS,
    isStandalone,
    requiresHomeScreenInstall: isIOS && !isStandalone,
    supportsNotificationApi,
    supportsServiceWorker,
    supportsPushManager,
  };
}

export function dispatchPushStateChanged(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(PUSH_STATE_CHANGED_EVENT));
  } catch {
    // Environments without CustomEvent ignore broadcast
  }
}

function awaitWithTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(message));
    }, timeoutMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Displays a notification using ServiceWorkerRegistration.showNotification() FIRST
 * (mandatory for iPadOS 16.4+ Standalone PWA where `new Notification()` throws TypeError).
 * Falls back to `new Notification()` ONLY when Service Workers are unavailable.
 */
export async function showReminderNotification(
  payload: ReminderNotificationPayload
): Promise<NotificationDeliveryResult> {
  const options: NotificationOptions = {
    body: payload.body,
    tag: payload.tag,
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_ICON,
    dir: 'rtl',
    lang: 'ar',
    data: {
      url: payload.url ?? '/',
      ...(payload.habitId ? { habitId: payload.habitId } : {}),
      ...(payload.dateKey ? { dateKey: payload.dateKey } : {}),
    },
  };

  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const swContainer = nav && 'serviceWorker' in nav ? nav.serviceWorker : undefined;

  if (swContainer && swContainer.ready) {
    let registration: ServiceWorkerRegistration;
    try {
      registration = await awaitWithTimeout(
        swContainer.ready,
        SW_READY_TIMEOUT_MS,
        'انتهت مهلة انتظار جاهزية عامل الخدمة (Service Worker).'
      );
    } catch (err) {
      return {
        delivered: false,
        channel: 'failed',
        error: getErrorMessage(err),
      };
    }

    if (registration && typeof registration.showNotification === 'function') {
      try {
        await registration.showNotification(payload.title, options);
        return { delivered: true, channel: 'sw' };
      } catch (err) {
        return {
          delivered: false,
          channel: 'failed',
          error: getErrorMessage(err),
        };
      }
    }
  }

  if (typeof Notification !== 'undefined') {
    try {
      new Notification(payload.title, options);
      return { delivered: true, channel: 'window' };
    } catch (err) {
      return {
        delivered: false,
        channel: 'failed',
        error: getErrorMessage(err),
      };
    }
  }

  return {
    delivered: false,
    channel: 'failed',
    error: 'لا تتوفر واجهة إشعارات مدعومة في هذا المتصفح.',
  };
}

export function validatePushServiceUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) return null;

  const isLocalhost =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]';

  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalhost)) {
    return null;
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

function readEnvCloudWorkerUrl(): string {
  try {
    const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
    if (typeof metaEnv?.VITE_EQAA_CLOUD_URL === 'string' && metaEnv.VITE_EQAA_CLOUD_URL.trim()) {
      return metaEnv.VITE_EQAA_CLOUD_URL;
    }
    if (typeof metaEnv?.VITE_EQAA_PUSH_URL === 'string' && metaEnv.VITE_EQAA_PUSH_URL.trim()) {
      return metaEnv.VITE_EQAA_PUSH_URL;
    }
    // AI Studio's GitHub import can omit .env.production from the published source.
    return import.meta.env?.PROD ? 'https://eqaa-cloud-worker.fariszyzy.workers.dev' : '';
  } catch {
    return '';
  }
}

export function hasBakedCloudWorkerUrl(): boolean {
  return Boolean(validatePushServiceUrl(readEnvCloudWorkerUrl()));
}

export function resolveCloudWorkerBaseUrl(storageOverride?: StorageLike | null): string | null {
  const storage = getSafeStorage(storageOverride);
  try {
    const cloudStored = storage?.getItem(CLOUD_WORKER_URL_STORAGE_KEY) ?? '';
    const validCloud = validatePushServiceUrl(cloudStored);
    if (validCloud) return validCloud;
    const pushStored = storage?.getItem(PUSH_SERVICE_URL_STORAGE_KEY) ?? '';
    const validPush = validatePushServiceUrl(pushStored);
    if (validPush) return validPush;
  } catch {
    // Ignore storage read errors and fall back to build-time env
  }

  return validatePushServiceUrl(readEnvCloudWorkerUrl());
}

export function resolvePushServiceBaseUrl(storageOverride?: StorageLike | null): string | null {
  return resolveCloudWorkerBaseUrl(storageOverride);
}

export function readStoredPushAuthToken(storageOverride?: StorageLike | null): string | null {
  const storage = getSafeStorage(storageOverride);
  try {
    const raw = storage?.getItem(PUSH_AUTH_TOKEN_STORAGE_KEY)?.trim() ?? '';
    return raw || null;
  } catch {
    return null;
  }
}

export function writeStoredPushAuthToken(token: string, storageOverride?: StorageLike | null): void {
  const storage = getSafeStorage(storageOverride);
  const trimmed = token.trim();
  try {
    if (!trimmed) storage?.removeItem(PUSH_AUTH_TOKEN_STORAGE_KEY);
    else storage?.setItem(PUSH_AUTH_TOKEN_STORAGE_KEY, trimmed);
  } catch {
    // Ignore storage write errors
  }
}

export function clearStoredPushAuthToken(storageOverride?: StorageLike | null): void {
  const storage = getSafeStorage(storageOverride);
  try {
    storage?.removeItem(PUSH_AUTH_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

function generateRandomDeviceId(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    if (typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  }
  return `eqaa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function getOrCreatePushDeviceId(storageOverride?: StorageLike | null): string {
  const storage = getSafeStorage(storageOverride);
  try {
    const existing = storage?.getItem(PUSH_DEVICE_ID_STORAGE_KEY)?.trim();
    if (existing) return existing;
  } catch {
    // Ignore read error and generate ephemeral ID
  }
  const generated = generateRandomDeviceId();
  try {
    storage?.setItem(PUSH_DEVICE_ID_STORAGE_KEY, generated);
  } catch {
    // Ignore write error in restricted storage modes
  }
  return generated;
}

export function clearStoredPushDeviceId(storageOverride?: StorageLike | null): void {
  const storage = getSafeStorage(storageOverride);
  try {
    storage?.removeItem(PUSH_DEVICE_ID_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function rotatePushDeviceId(storageOverride?: StorageLike | null): string {
  clearStoredPushDeviceId(storageOverride);
  return getOrCreatePushDeviceId(storageOverride);
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64Url.trim();
  if (!cleaned || !/^[A-Za-z0-9\-_]+=*$/.test(cleaned)) {
    throw new Error('مفتاح VAPID العام غير صالح.');
  }
  const unpadded = cleaned.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) {
    throw new Error('طول مفتاح VAPID العام غير صالح.');
  }
  const padded = unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export function getBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim() ? tz.trim() : 'UTC';
  } catch {
    return 'UTC';
  }
}

function resolveScheduleDaysOfWeek(habit: Habit): number[] {
  switch (habit.cadenceType) {
    case 'daily':
      return [0, 1, 2, 3, 4, 5, 6];
    case 'every_other_day':
      return habit.everyOtherOffset === 1 ? [1, 3, 5] : [0, 2, 4, 6];
    case 'specific_days':
      return Array.from(
        new Set(habit.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
      ).sort((a, b) => a - b);
    case 'every_n_days':
      return [0, 1, 2, 3, 4, 5, 6];
    default:
      return [];
  }
}

export function buildReminderSchedulePayload(
  habits: Habit[],
  logs: HabitLogsMap,
  excuses: HabitExcusesMap,
  todayKey: string
): ReminderScheduleEntry[] {
  const entries: ReminderScheduleEntry[] = [];

  for (const habit of habits) {
    const timeHHMM = (habit.reminderTime ?? '').trim();
    if (!timeHHMM || !HABIT_CONSTRAINTS.reminderTimePattern.test(timeHHMM)) continue;

    const daysOfWeek = resolveScheduleDaysOfWeek(habit);
    const mutedSet = new Set<string>();
    const logKey = makeLogKey(habit.id, todayKey);
    const isCompletedOrExcusedToday = Boolean(logs[logKey] || excuses[logKey]);

    if (isCompletedOrExcusedToday || !isHabitDueOnDate(habit, todayKey)) {
      mutedSet.add(todayKey);
    }

    if (habit.cadenceType === 'every_n_days' || habit.startDate > todayKey) {
      for (let offset = 0; offset < EVERY_N_DAYS_MUTE_HORIZON_DAYS; offset++) {
        const dk = addDays(todayKey, offset);
        if (!isHabitDueOnDate(habit, dk)) {
          mutedSet.add(dk);
        }
      }
    }

    const enabled =
      !habit.archived &&
      daysOfWeek.length > 0 &&
      (!habit.endDate || todayKey <= habit.endDate);

    entries.push({
      habitId: habit.id,
      title: habit.title,
      timeHHMM,
      daysOfWeek,
      enabled,
      mutedDateKeys: Array.from(mutedSet).sort(),
    });
  }

  entries.sort((a, b) => a.habitId.localeCompare(b.habitId));
  return entries;
}

export function loadFiredReminders(
  todayKey: string,
  storageOverride?: StorageLike | null
): FiredRemindersMap {
  const storage = getSafeStorage(storageOverride);
  try {
    const raw = storage?.getItem(FIRED_REMINDERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: FiredRemindersMap = {};
    const record = parsed as Record<string, unknown>;
    const todayList = record[todayKey];
    if (Array.isArray(todayList)) {
      result[todayKey] = Array.from(
        new Set(todayList.filter((item): item is string => typeof item === 'string' && item.length > 0))
      );
    }
    return result;
  } catch {
    return {};
  }
}

export function saveFiredReminders(
  map: FiredRemindersMap,
  todayKey: string,
  storageOverride?: StorageLike | null
): void {
  const storage = getSafeStorage(storageOverride);
  const pruned: FiredRemindersMap = {};
  if (Array.isArray(map[todayKey]) && map[todayKey].length > 0) {
    pruned[todayKey] = Array.from(new Set(map[todayKey]));
  }
  try {
    if (Object.keys(pruned).length === 0) {
      storage?.removeItem(FIRED_REMINDERS_STORAGE_KEY);
    } else {
      storage?.setItem(FIRED_REMINDERS_STORAGE_KEY, JSON.stringify(pruned));
    }
  } catch {
    // Ignore storage write quota errors
  }
}

export function hasReminderFired(map: FiredRemindersMap, habitId: string, dateKey: string): boolean {
  const list = map[dateKey];
  return Array.isArray(list) && list.includes(habitId);
}

export function markReminderFired(
  map: FiredRemindersMap,
  habitId: string,
  dateKey: string
): FiredRemindersMap {
  const current = Array.isArray(map[dateKey]) ? map[dateKey] : [];
  if (current.includes(habitId)) {
    return { [dateKey]: current };
  }
  return { [dateKey]: [...current, habitId] };
}

export function readStoredPushSyncMeta(storageOverride?: StorageLike | null): PushSyncMeta | null {
  const storage = getSafeStorage(storageOverride);
  try {
    const raw = storage?.getItem(PUSH_SYNC_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PushSyncMeta>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.deviceId !== 'string' ||
      typeof parsed.pushUrl !== 'string' ||
      typeof parsed.active !== 'boolean'
    ) {
      return null;
    }
    const validUrl = validatePushServiceUrl(parsed.pushUrl);
    if (!validUrl) return null;
    return {
      deviceId: parsed.deviceId,
      pushUrl: validUrl,
      active: parsed.active,
      subscribedAt: typeof parsed.subscribedAt === 'string' ? parsed.subscribedAt : '',
      ...(typeof parsed.endpoint === 'string' ? { endpoint: parsed.endpoint } : {}),
    };
  } catch {
    return null;
  }
}

export function writeStoredPushSyncMeta(
  meta: PushSyncMeta,
  storageOverride?: StorageLike | null
): void {
  const storage = getSafeStorage(storageOverride);
  try {
    storage?.setItem(PUSH_SYNC_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage write errors
  }
}

export function clearStoredPushSyncMeta(storageOverride?: StorageLike | null): void {
  const storage = getSafeStorage(storageOverride);
  try {
    storage?.removeItem(PUSH_SYNC_META_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function getPushDeliveryMode(storageOverride?: StorageLike | null): PushDeliveryMode {
  const baseUrl = resolvePushServiceBaseUrl(storageOverride);
  if (!baseUrl) return 'local-sw';
  const meta = readStoredPushSyncMeta(storageOverride);
  if (!meta || !meta.active || meta.pushUrl !== baseUrl) return 'local-sw';
  return 'web-push-active';
}

function getFetch(explicit?: typeof fetch): typeof fetch {
  if (explicit) return explicit;
  if (typeof fetch !== 'function') {
    throw new Error('واجهة الشبكة fetch غير متاحة في هذه البيئة.');
  }
  return fetch;
}

export async function fetchVapidPublicKey(
  baseUrl: string,
  fetchImpl?: typeof fetch
): Promise<string> {
  const normalized = validatePushServiceUrl(baseUrl);
  if (!normalized) {
    throw new Error('رابط خادم إشعارات Push غير صالح (يجب أن يكون HTTPS أو localhost).');
  }
  const response = await getFetch(fetchImpl)(`${normalized}/push/vapid-public-key`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`تعذّر جلب مفتاح VAPID (رمز ${response.status}).`);
  }
  const data = (await response.json()) as { publicKey?: unknown };
  if (typeof data?.publicKey !== 'string' || !data.publicKey.trim()) {
    throw new Error('استجابة خادم Push لا تحتوي على مفتاح VAPID صالح.');
  }
  return data.publicKey.trim();
}

export interface SubscribeWebPushResult {
  ok: boolean;
  mode: PushDeliveryMode;
  deviceId?: string;
  reason?:
    | 'no_push_url'
    | 'ios_requires_install'
    | 'permission_not_granted'
    | 'unsupported'
    | 'subscribe_failed';
  error?: string;
}

export async function subscribeToWebPush(params: {
  habits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  baseUrl?: string | null;
  storage?: StorageLike | null;
  fetchImpl?: typeof fetch;
}): Promise<SubscribeWebPushResult> {
  const fallBackToLocal = (reason: SubscribeWebPushResult['reason'], error: string): SubscribeWebPushResult => {
    // Missing active metadata is the persisted local-sw state read by getPushDeliveryMode.
    clearStoredPushSyncMeta(params.storage);
    dispatchPushStateChanged();
    return { ok: false, mode: 'local-sw', reason, error };
  };

  const baseUrl =
    params.baseUrl !== undefined
      ? params.baseUrl
        ? validatePushServiceUrl(params.baseUrl)
        : null
      : resolvePushServiceBaseUrl(params.storage);

  if (!baseUrl) {
    return fallBackToLocal('no_push_url', 'لم يُضبط رابط خادم إشعارات الخلفية بعد.');
  }

  const platform = getNotificationPlatformInfo();
  if (platform.requiresHomeScreenInstall) {
    return fallBackToLocal('ios_requires_install', 'افتح التطبيق من الشاشة الرئيسية للآيباد لتفعيل إشعارات الخلفية.');
  }

  if (readNotificationPermissionState() !== 'granted') {
    return fallBackToLocal('permission_not_granted', 'يرجى منح إذن الإشعارات أولاً.');
  }

  if (!platform.supportsPushManager || typeof navigator === 'undefined' || !navigator.serviceWorker) {
    return fallBackToLocal('unsupported', 'هذا المتصفح لا يدعم Web Push.');
  }

  try {
    const publicKey = await fetchVapidPublicKey(baseUrl, params.fetchImpl);
    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    const registration = await awaitWithTimeout(
      navigator.serviceWorker.ready,
      SW_READY_TIMEOUT_MS,
      'انتهت مهلة انتظار جاهزية Service Worker.'
    );
    const existingSub = await registration.pushManager.getSubscription();
    const subscription =
      existingSub ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      }));

    let deviceId = getOrCreatePushDeviceId(params.storage);
    const timezone = getBrowserTimezone();
    const reminders = buildReminderSchedulePayload(
      params.habits,
      params.logs,
      params.excuses,
      params.todayKey
    );

    const serializedSub = typeof subscription.toJSON === 'function' ? subscription.toJSON() : subscription;
    const postSubscribe = (targetDeviceId: string, bearerToken: string | null) =>
      getFetch(params.fetchImpl)(`${baseUrl}/push/subscribe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
        },
        body: JSON.stringify({
          deviceId: targetDeviceId,
          subscription: serializedSub,
          timezone,
          reminders,
        }),
      });

    const existingAuthToken = readStoredPushAuthToken(params.storage);
    let response = await postSubscribe(deviceId, existingAuthToken);
    if (response.status === 401) {
      clearStoredPushAuthToken(params.storage);
      deviceId = rotatePushDeviceId(params.storage);
      response = await postSubscribe(deviceId, null);
    }

    if (!response.ok) {
      throw new Error(`فشل تسجيل الاشتراك على خادم الإشعارات (رمز ${response.status}).`);
    }

    const subscribeReply = (await response.json().catch(() => null)) as { pushToken?: unknown } | null;
    if (typeof subscribeReply?.pushToken === 'string' && subscribeReply.pushToken.trim()) {
      writeStoredPushAuthToken(subscribeReply.pushToken, params.storage);
    }

    writeStoredPushSyncMeta(
      {
        deviceId,
        pushUrl: baseUrl,
        active: true,
        subscribedAt: new Date().toISOString(),
        endpoint: subscription.endpoint,
      },
      params.storage
    );
    dispatchPushStateChanged();

    return {
      ok: true,
      mode: 'web-push-active',
      deviceId,
    };
  } catch (err) {
    return fallBackToLocal('subscribe_failed', getErrorMessage(err));
  }
}

export interface SyncPushRemindersResult {
  ok: boolean;
  unreachable?: boolean;
  subscriptionMissing?: boolean;
  status?: number;
  error?: string;
}

export async function syncPushReminders(params: {
  habits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  baseUrl?: string | null;
  deviceId?: string;
  timezone?: string;
  storage?: StorageLike | null;
  fetchImpl?: typeof fetch;
}): Promise<SyncPushRemindersResult> {
  const baseUrl =
    params.baseUrl !== undefined
      ? params.baseUrl
        ? validatePushServiceUrl(params.baseUrl)
        : null
      : resolvePushServiceBaseUrl(params.storage);

  if (!baseUrl) {
    return { ok: false, error: 'لم يُضبط رابط خادم إشعارات الخلفية.' };
  }

  const deviceId = params.deviceId ?? getOrCreatePushDeviceId(params.storage);
  const timezone = params.timezone ?? getBrowserTimezone();
  const reminders = buildReminderSchedulePayload(
    params.habits,
    params.logs,
    params.excuses,
    params.todayKey
  );

  try {
    const pushToken = readStoredPushAuthToken(params.storage);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(pushToken ? { Authorization: `Bearer ${pushToken}` } : {}),
    };
    const response = await getFetch(params.fetchImpl)(`${baseUrl}/push/reminders`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        deviceId,
        timezone,
        reminders,
      }),
    });

    if (response.status === 401 || response.status === 404 || response.status === 410) {
      clearStoredPushSyncMeta(params.storage);
      clearStoredPushAuthToken(params.storage);
      if (response.status === 401) {
        clearStoredPushDeviceId(params.storage);
      }
      dispatchPushStateChanged();
      return {
        ok: false,
        subscriptionMissing: true,
        status: response.status,
        error: 'انتهى اشتراك إشعارات الخلفية على الخادم. يرجى إعادة التفعيل.',
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        unreachable: response.status >= 500,
        status: response.status,
        error: `تعذّرت مزامنة التذكيرات مع خادم الإشعارات (رمز ${response.status}).`,
      };
    }

    return { ok: true, status: response.status };
  } catch (err) {
    return {
      ok: false,
      unreachable: true,
      error: getErrorMessage(err),
    };
  }
}

export async function unsubscribeFromWebPush(params?: {
  baseUrl?: string | null;
  deviceId?: string;
  storage?: StorageLike | null;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; error?: string }> {
  const baseUrl =
    params?.baseUrl !== undefined
      ? params.baseUrl
        ? validatePushServiceUrl(params.baseUrl)
        : null
      : resolvePushServiceBaseUrl(params?.storage);
  const deviceId = params?.deviceId ?? getOrCreatePushDeviceId(params?.storage);

  let lastError: string | undefined;
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
      const reg = await awaitWithTimeout(
        navigator.serviceWorker.ready,
        SW_READY_TIMEOUT_MS,
        'انتهت مهلة انتظار Service Worker.'
      );
      const sub = await reg.pushManager?.getSubscription();
      if (sub) {
        await sub.unsubscribe();
      }
    }
  } catch (err) {
    lastError = getErrorMessage(err);
  }

  if (baseUrl) {
    try {
      const pushToken = readStoredPushAuthToken(params?.storage);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(pushToken ? { Authorization: `Bearer ${pushToken}` } : {}),
      };
      const response = await getFetch(params?.fetchImpl)(`${baseUrl}/push/subscribe`, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ deviceId }),
      });
      if (!response.ok && response.status !== 404) {
        lastError = lastError ?? `تعذّر حذف الاشتراك من الخادم (رمز ${response.status}).`;
      }
    } catch (err) {
      lastError = lastError ?? getErrorMessage(err);
    }
  }

  clearStoredPushSyncMeta(params?.storage);
  clearStoredPushAuthToken(params?.storage);
  clearStoredPushDeviceId(params?.storage);
  dispatchPushStateChanged();

  return lastError ? { ok: false, error: lastError } : { ok: true };
}

export async function sendCloudPushTest(params?: {
  baseUrl?: string | null;
  deviceId?: string;
  storage?: StorageLike | null;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  const baseUrl =
    params?.baseUrl !== undefined
      ? params.baseUrl
        ? validatePushServiceUrl(params.baseUrl)
        : null
      : resolvePushServiceBaseUrl(params?.storage);
  if (!baseUrl) {
    return { ok: false, error: 'لم يُضبط رابط خادم إشعارات الخلفية.' };
  }
  const deviceId = params?.deviceId ?? getOrCreatePushDeviceId(params?.storage);

  try {
    const pushToken = readStoredPushAuthToken(params?.storage);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(pushToken ? { Authorization: `Bearer ${pushToken}` } : {}),
    };
    const response = await getFetch(params?.fetchImpl)(`${baseUrl}/push/test`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ deviceId }),
    });
    if (response.status === 401 || response.status === 404 || response.status === 410) {
      clearStoredPushSyncMeta(params?.storage);
      clearStoredPushAuthToken(params?.storage);
      if (response.status === 401) {
        clearStoredPushDeviceId(params?.storage);
      }
      dispatchPushStateChanged();
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `تعذّر إرسال إشعار تجريبي عبر الخادم (رمز ${response.status}).`,
      };
    }
    return { ok: true, status: response.status };
  } catch (err) {
    return {
      ok: false,
      error: getErrorMessage(err),
    };
  }
}
