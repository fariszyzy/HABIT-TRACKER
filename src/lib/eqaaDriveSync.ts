import { useSyncExternalStore } from 'react';
import { openAnkiDb, type AnkiDb, type EqaaSyncMeta } from './ankiDb';
import { AnkiDrive, DriveError, type DriveFile, type DriveToken } from './ankiDrive';
import {
  getActiveDriveToken,
  getGoogleDriveAbortSignal,
  getGoogleDriveAuthState,
  markDriveTokenExpired,
  refreshDriveAccessTokenSilently,
} from './googleDriveAuth';
import type {
  DayNotesMap,
  Habit,
  HabitExcusesMap,
  HabitLogNotesMap,
  HabitLogsMap,
  HabitDayProgress,
  HabitProgressMap,
} from '../types/habit';
import { getDailyTarget, isBinaryHabit, isHabitDayKey, normalizeDayProgress, normalizeHabitDays } from '../utils/habitProgress';
import type { LectureTopic, SmleSettings } from '../types/smle';

export const EQAA_STATE_FILENAME = 'eqaa-state-v1.json';
export const EQAA_STATE_APP_PROP = { key: 'eqaaState', value: 'v1' } as const;
export const EQAA_SYNC_DEBOUNCE_MS = 2_500;

export const EQAA_STORAGE_KEYS = {
  habits: 'iqa_habits_v1',
  logs: 'iqa_logs_v1',
  habitProgress: 'iqa_habit_progress_v1',
  excuses: 'iqa_excuses_v1',
  logNotes: 'iqa_log_notes_v1',
  dayNotes: 'iqa_day_notes_v1',
  smleLectures: 'iqa_smle_lectures_v1',
  smleSettings: 'iqa_smle_settings_v1',
} as const;

export const FORBIDDEN_CLOUD_SECRET_KEYS = [
  'bridge-token',
  'amboss-credential',
  'amboss-def-cache',
  'drive-auth-session',
  'drive-cloud-session',
  'cloudSessionToken',
  'sessionToken',
  'accessToken',
  'pushToken',
  'iqa_push_auth_token_v1',
] as const;

export type EqaaCollectionDomain =
  | 'habits'
  | 'logs'
  | 'habitProgress'
  | 'excuses'
  | 'logNotes'
  | 'dayNotes'
  | 'smleLectures';

export interface VersionedRecord<T> {
  value: T;
  updatedAt: string;
}

export interface EqaaVersionedMap<T> {
  items: Record<string, VersionedRecord<T>>;
  tombstones: Record<string, string>;
}

export interface EqaaStatePayload {
  version: 1;
  updatedAt: string;
  deviceId: string;
  habits: EqaaVersionedMap<Habit>;
  logs: EqaaVersionedMap<boolean>;
  habitProgress?: EqaaVersionedMap<HabitDayProgress>;
  excuses: EqaaVersionedMap<boolean>;
  logNotes: EqaaVersionedMap<string>;
  dayNotes: EqaaVersionedMap<string>;
  smleLectures: EqaaVersionedMap<LectureTopic>;
  smleSettings: VersionedRecord<SmleSettings> | null;
}

export interface EqaaLocalSnapshot {
  habits: Habit[];
  logs: HabitLogsMap;
  habitProgress?: HabitProgressMap;
  excuses: HabitExcusesMap;
  logNotes: HabitLogNotesMap;
  dayNotes: DayNotesMap;
  smleLectures: LectureTopic[];
  smleSettings: SmleSettings | null;
}

export interface EqaaDriveSyncStatus {
  syncing: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  dirty: boolean;
}

export interface EqaaStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export type EqaaStateChangeListener = (snapshot: EqaaLocalSnapshot) => void;

export interface EqaaSyncResult {
  ok: boolean;
  mergedFromRemote: boolean;
  uploaded: boolean;
  lastSyncedAt?: string;
  error?: string;
}

export function assertNoLocalSecretsInPayload(value: unknown): void {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  for (const key of FORBIDDEN_CLOUD_SECRET_KEYS) {
    if (serialized.includes(`"${key}"`)) {
      throw new Error(`تم رفض رفع بيانات محلية حساسة (${key}).`);
    }
  }
}

function emptyVersionedMap<T>(): EqaaVersionedMap<T> {
  return { items: {}, tombstones: {} };
}

function parseTimestampMs(iso: string | undefined | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function maxIso(a: string | undefined, b: string | undefined): string {
  const msA = parseTimestampMs(a);
  const msB = parseTimestampMs(b);
  if (msB > msA) return b!;
  if (msA > msB) return a!;
  return (a ?? b ?? '');
}

/**
 * Deterministic, commutative, idempotent per-record Last-Write-Wins merge with tombstones.
 * On identical timestamps between a live record and a tombstone, deletion wins so deleted
 * items are never resurrected across devices.
 */
export function mergeVersionedMap<T>(
  local: EqaaVersionedMap<T>,
  remote: EqaaVersionedMap<T>,
): EqaaVersionedMap<T> {
  const allIds = new Set<string>([
    ...Object.keys(local.items),
    ...Object.keys(local.tombstones),
    ...Object.keys(remote.items),
    ...Object.keys(remote.tombstones),
  ]);

  const items: Record<string, VersionedRecord<T>> = {};
  const tombstones: Record<string, string> = {};

  for (const id of allIds) {
    const lItem = local.items[id];
    const rItem = remote.items[id];
    const lTomb = local.tombstones[id];
    const rTomb = remote.tombstones[id];

    const bestTombIso = (lTomb || rTomb) ? maxIso(lTomb, rTomb) : '';
    const bestTombMs = parseTimestampMs(bestTombIso);

    let bestItem: VersionedRecord<T> | undefined;
    if (lItem && !rItem) bestItem = lItem;
    else if (rItem && !lItem) bestItem = rItem;
    else if (lItem && rItem) {
      const lMs = parseTimestampMs(lItem.updatedAt);
      const rMs = parseTimestampMs(rItem.updatedAt);
      if (rMs > lMs) bestItem = rItem;
      else if (lMs > rMs) bestItem = lItem;
      else {
        bestItem = JSON.stringify(rItem.value) >= JSON.stringify(lItem.value) ? rItem : lItem;
      }
    }

    const bestItemMs = parseTimestampMs(bestItem?.updatedAt);

    if (bestTombIso && (!bestItem || bestTombMs >= bestItemMs)) {
      tombstones[id] = bestTombIso;
    } else if (bestItem) {
      items[id] = bestItem;
    }
  }

  return { items, tombstones };
}

export function mergeEqaaStatePayloads(
  local: EqaaStatePayload,
  remote: EqaaStatePayload,
  deviceId = local.deviceId,
): EqaaStatePayload {
  const pickSettings = (): VersionedRecord<SmleSettings> | null => {
    if (!local.smleSettings && !remote.smleSettings) return null;
    if (local.smleSettings && !remote.smleSettings) return local.smleSettings;
    if (remote.smleSettings && !local.smleSettings) return remote.smleSettings;
    const lMs = parseTimestampMs(local.smleSettings!.updatedAt);
    const rMs = parseTimestampMs(remote.smleSettings!.updatedAt);
    if (rMs > lMs) return remote.smleSettings!;
    if (lMs > rMs) return local.smleSettings!;
    return JSON.stringify(remote.smleSettings!.value) >= JSON.stringify(local.smleSettings!.value)
      ? remote.smleSettings!
      : local.smleSettings!;
  };

  const merged: EqaaStatePayload = {
    version: 1,
    updatedAt: maxIso(local.updatedAt, remote.updatedAt) || new Date().toISOString(),
    deviceId,
    habits: mergeVersionedMap(local.habits, remote.habits),
    logs: mergeVersionedMap(local.logs, remote.logs),
    habitProgress: mergeVersionedMap(local.habitProgress ?? emptyVersionedMap(), remote.habitProgress ?? emptyVersionedMap()),
    excuses: mergeVersionedMap(local.excuses, remote.excuses),
    logNotes: mergeVersionedMap(local.logNotes, remote.logNotes),
    dayNotes: mergeVersionedMap(local.dayNotes, remote.dayNotes),
    smleLectures: mergeVersionedMap(local.smleLectures, remote.smleLectures),
    smleSettings: pickSettings(),
  };

  return reconcileHabitDays(merged);
}

function normalizeVersionedMap<T>(raw: unknown): EqaaVersionedMap<T> {
  if (!raw || typeof raw !== 'object') return emptyVersionedMap<T>();
  const obj = raw as { items?: unknown; tombstones?: unknown };
  const items: Record<string, VersionedRecord<T>> = {};
  const tombstones: Record<string, string> = {};

  if (obj.items && typeof obj.items === 'object' && !Array.isArray(obj.items)) {
    for (const [key, entry] of Object.entries(obj.items as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as { value?: T; updatedAt?: unknown };
      if (!('value' in rec) || typeof rec.updatedAt !== 'string') continue;
      items[key] = { value: rec.value as T, updatedAt: rec.updatedAt };
    }
  }
  if (obj.tombstones && typeof obj.tombstones === 'object' && !Array.isArray(obj.tombstones)) {
    for (const [key, ts] of Object.entries(obj.tombstones as Record<string, unknown>)) {
      if (typeof ts === 'string' && parseTimestampMs(ts) > 0) tombstones[key] = ts;
    }
  }
  return { items, tombstones };
}

export function normalizeRemotePayload(raw: unknown): EqaaStatePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<EqaaStatePayload>;
  if (obj.version !== 1) return null;
  const smleSettings =
    obj.smleSettings &&
    typeof obj.smleSettings === 'object' &&
    'value' in obj.smleSettings &&
    obj.smleSettings.value &&
    typeof obj.smleSettings.updatedAt === 'string'
      ? { value: obj.smleSettings.value as SmleSettings, updatedAt: obj.smleSettings.updatedAt }
      : null;

  return reconcileHabitDays({
    version: 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date(0).toISOString(),
    deviceId: typeof obj.deviceId === 'string' ? obj.deviceId : 'remote',
    habits: normalizeVersionedMap<Habit>(obj.habits),
    logs: normalizeVersionedMap<boolean>(obj.logs),
    habitProgress: normalizeVersionedMap<HabitDayProgress>(obj.habitProgress),
    excuses: normalizeVersionedMap<boolean>(obj.excuses),
    logNotes: normalizeVersionedMap<string>(obj.logNotes),
    dayNotes: normalizeVersionedMap<string>(obj.dayNotes),
    smleLectures: normalizeVersionedMap<LectureTopic>(obj.smleLectures),
    smleSettings,
  });
}

/**
 * Reconcile the progress entry, legacy completion, and freeze as one day.
 * A newer legacy edit still works. On a tie, freeze wins, then explicit progress.
 */
function reconcileHabitDays(payload: EqaaStatePayload): EqaaStatePayload {
  const linkedId = payload.smleSettings?.value.linkedHabitId;
  const habits = { ...payload.habits, items: { ...payload.habits.items } };
  for (const [key, item] of Object.entries(habits.items)) {
    if (!item.value || typeof item.value !== 'object') {
      delete habits.items[key];
      continue;
    }
    const dailyTarget = getDailyTarget(item.value, linkedId);
    if (item.value.dailyTarget !== undefined || dailyTarget > 1) {
      habits.items[key] = { ...item, value: { ...item.value, dailyTarget } };
    }
  }
  const progress = mergeVersionedMap<HabitDayProgress>(payload.habitProgress ?? emptyVersionedMap(), emptyVersionedMap());
  const logs = mergeVersionedMap(payload.logs, emptyVersionedMap());
  const excuses = mergeVersionedMap(payload.excuses, emptyVersionedMap());
  for (const key of new Set([...Object.keys(progress.items), ...Object.keys(progress.tombstones)])) {
    const item = progress.items[key];
    const habit = isHabitDayKey(key) ? habits.items[key.slice(0, -11)]?.value : undefined;
    const entry = habit && normalizeDayProgress(item?.value, isBinaryHabit(habit, linkedId));
    if (!entry) delete progress.items[key];
    const progressAt = entry ? item.updatedAt : progress.tombstones[key];
    if (!progressAt) continue;

    const log = logs.items[key];
    const logAt = log?.updatedAt ?? logs.tombstones[key];
    const excuse = excuses.items[key];
    const excuseAt = excuse?.value === true ? excuse.updatedAt : undefined;
    const progressMs = parseTimestampMs(progressAt);
    const logMs = parseTimestampMs(logAt);
    if (excuseAt && parseTimestampMs(excuseAt) >= Math.max(progressMs, logMs)) {
      delete logs.items[key];
      delete progress.items[key];
      logs.tombstones[key] = excuseAt;
      progress.tombstones[key] = excuseAt;
      continue;
    }

    const updatedAt = logMs > progressMs ? logAt! : progressAt;
    const next = logMs > progressMs
      ? (entry && { target: entry.target, count: log?.value === true ? entry.target : 0 })
      : entry;
    if (next) {
      progress.items[key] = { value: next, updatedAt };
      delete progress.tombstones[key];
    }
    const full = next ? next.count >= next.target : logMs > progressMs && log?.value === true;
    if (full) {
      logs.items[key] = { value: true, updatedAt };
      delete logs.tombstones[key];
    } else {
      delete logs.items[key];
      logs.tombstones[key] = updatedAt;
    }
    if (excuseAt) {
      delete excuses.items[key];
      excuses.tombstones[key] = updatedAt;
    }
  }
  const next = { ...payload, habits, habitProgress: progress, logs, excuses };
  assertNoLocalSecretsInPayload(next);
  return next;
}

export function buildEqaaStatePayload(
  snapshot: EqaaLocalSnapshot,
  meta: EqaaSyncMeta | undefined,
  deviceId: string,
  fallbackNow = new Date().toISOString(),
): EqaaStatePayload {
  const ts = meta?.updatedAt ?? {};
  const tombs = meta?.tombstones ?? {};

  const buildRecordMap = <T>(
    entries: Array<[string, T]>,
    domain: EqaaCollectionDomain,
  ): EqaaVersionedMap<T> => {
    const items: Record<string, VersionedRecord<T>> = {};
    const domainTs = ts[domain] ?? {};
    const tombstones: Record<string, string> = { ...(tombs[domain] ?? {}) };
    for (const [id, value] of entries) {
      const updatedAt = domainTs[id] ?? fallbackNow;
      items[id] = { value, updatedAt };
      // If a live record exists with a timestamp strictly newer than a tombstone, drop the stale tombstone.
      if (tombstones[id] && parseTimestampMs(updatedAt) > parseTimestampMs(tombstones[id])) {
        delete tombstones[id];
      }
    }
    return { items, tombstones };
  };

  const payload: EqaaStatePayload = {
    version: 1,
    updatedAt: fallbackNow,
    deviceId,
    habits: buildRecordMap(snapshot.habits.map((h) => [h.id, h]), 'habits'),
    logs: buildRecordMap(Object.entries(snapshot.logs).filter(([, v]) => v === true), 'logs'),
    habitProgress: buildRecordMap(Object.entries(snapshot.habitProgress ?? {}), 'habitProgress'),
    excuses: buildRecordMap(Object.entries(snapshot.excuses).filter(([, v]) => v === true), 'excuses'),
    logNotes: buildRecordMap(Object.entries(snapshot.logNotes).filter(([, v]) => v.trim().length > 0), 'logNotes'),
    dayNotes: buildRecordMap(Object.entries(snapshot.dayNotes).filter(([, v]) => v.trim().length > 0), 'dayNotes'),
    smleLectures: buildRecordMap(snapshot.smleLectures.map((l) => [l.id, l]), 'smleLectures'),
    smleSettings: snapshot.smleSettings
      ? { value: snapshot.smleSettings, updatedAt: ts.smleSettings ?? fallbackNow }
      : null,
  };

  return reconcileHabitDays(payload);
}

export function payloadToSnapshot(payload: EqaaStatePayload): EqaaLocalSnapshot {
  const habits = Object.values(payload.habits.items)
    .map((entry) => entry.value)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const logs: HabitLogsMap = {};
  for (const [key, entry] of Object.entries(payload.logs.items)) {
    if (entry.value === true) logs[key] = true;
  }

  const excuses: HabitExcusesMap = {};
  for (const [key, entry] of Object.entries(payload.excuses.items)) {
    if (entry.value === true && !logs[key]) excuses[key] = true;
  }

  const logNotes: HabitLogNotesMap = {};
  for (const [key, entry] of Object.entries(payload.logNotes.items)) {
    if (typeof entry.value === 'string' && entry.value.trim().length > 0) logNotes[key] = entry.value;
  }

  const dayNotes: DayNotesMap = {};
  for (const [key, entry] of Object.entries(payload.dayNotes.items)) {
    if (typeof entry.value === 'string' && entry.value.trim().length > 0) dayNotes[key] = entry.value;
  }

  const smleLectures = Object.values(payload.smleLectures.items).map((entry) => entry.value);

  return {
    habits,
    ...normalizeHabitDays(habits, logs, excuses, Object.fromEntries(
      Object.entries(payload.habitProgress?.items ?? {}).map(([key, entry]) => [key, entry.value]),
    ), payload.smleSettings?.value.linkedHabitId),
    logNotes,
    dayNotes,
    smleLectures,
    smleSettings: payload.smleSettings ? payload.smleSettings.value : null,
  };
}

export function payloadToSyncMeta(
  payload: EqaaStatePayload,
  fileMeta: { fileId: string; modifiedTime?: string; headRevisionId?: string; syncedAt: string },
  deviceId: string,
): EqaaSyncMeta {
  const extractTs = <T>(map: EqaaVersionedMap<T>): Record<string, string> =>
    Object.fromEntries(Object.entries(map.items).map(([id, entry]) => [id, entry.updatedAt]));

  return {
    fileId: fileMeta.fileId,
    modifiedTime: fileMeta.modifiedTime,
    headRevisionId: fileMeta.headRevisionId,
    lastSyncedAt: fileMeta.syncedAt,
    lastPushAt: fileMeta.syncedAt,
    deviceId,
    updatedAt: {
      habits: extractTs(payload.habits),
      logs: extractTs(payload.logs),
      habitProgress: extractTs(payload.habitProgress ?? emptyVersionedMap()),
      excuses: extractTs(payload.excuses),
      logNotes: extractTs(payload.logNotes),
      dayNotes: extractTs(payload.dayNotes),
      smleLectures: extractTs(payload.smleLectures),
      ...(payload.smleSettings ? { smleSettings: payload.smleSettings.updatedAt } : {}),
    },
    tombstones: {
      habits: { ...payload.habits.tombstones },
      logs: { ...payload.logs.tombstones },
      habitProgress: { ...payload.habitProgress?.tombstones },
      excuses: { ...payload.excuses.tombstones },
      logNotes: { ...payload.logNotes.tombstones },
      dayNotes: { ...payload.dayNotes.tombstones },
      smleLectures: { ...payload.smleLectures.tombstones },
    },
  };
}

function readJson<T>(storage: EqaaStorageLike | null, key: string, fallback: T): T {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function readLocalEqaaSnapshot(
  storage: EqaaStorageLike | null = typeof localStorage !== 'undefined' ? localStorage : null,
): EqaaLocalSnapshot {
  const habitsRaw = readJson<unknown>(storage, EQAA_STORAGE_KEYS.habits, []);
  const lecturesRaw = readJson<unknown>(storage, EQAA_STORAGE_KEYS.smleLectures, []);
  const settingsRaw = readJson<SmleSettings | null>(storage, EQAA_STORAGE_KEYS.smleSettings, null);
  return {
    habits: Array.isArray(habitsRaw) ? (habitsRaw as Habit[]) : [],
    logs: readJson<HabitLogsMap>(storage, EQAA_STORAGE_KEYS.logs, {}),
    habitProgress: readJson<HabitProgressMap>(storage, EQAA_STORAGE_KEYS.habitProgress, {}),
    excuses: readJson<HabitExcusesMap>(storage, EQAA_STORAGE_KEYS.excuses, {}),
    logNotes: readJson<HabitLogNotesMap>(storage, EQAA_STORAGE_KEYS.logNotes, {}),
    dayNotes: readJson<DayNotesMap>(storage, EQAA_STORAGE_KEYS.dayNotes, {}),
    smleLectures: Array.isArray(lecturesRaw) ? (lecturesRaw as LectureTopic[]) : [],
    smleSettings: settingsRaw && typeof settingsRaw === 'object' ? settingsRaw : null,
  };
}

export function writeLocalEqaaSnapshot(
  snapshot: EqaaLocalSnapshot,
  storage: EqaaStorageLike | null = typeof localStorage !== 'undefined' ? localStorage : null,
): void {
  if (!storage) return;
  storage.setItem(EQAA_STORAGE_KEYS.habits, JSON.stringify(snapshot.habits));
  storage.setItem(EQAA_STORAGE_KEYS.logs, JSON.stringify(snapshot.logs));
  storage.setItem(EQAA_STORAGE_KEYS.habitProgress, JSON.stringify(snapshot.habitProgress ?? {}));
  storage.setItem(EQAA_STORAGE_KEYS.excuses, JSON.stringify(snapshot.excuses));
  storage.setItem(EQAA_STORAGE_KEYS.logNotes, JSON.stringify(snapshot.logNotes));
  storage.setItem(EQAA_STORAGE_KEYS.dayNotes, JSON.stringify(snapshot.dayNotes));
  storage.setItem(EQAA_STORAGE_KEYS.smleLectures, JSON.stringify(snapshot.smleLectures));
  if (snapshot.smleSettings) {
    storage.setItem(EQAA_STORAGE_KEYS.smleSettings, JSON.stringify(snapshot.smleSettings));
  }
}

function stableComparable(payload: EqaaStatePayload): string {
  const sortObj = (obj: Record<string, unknown>) =>
    Object.keys(obj).sort().reduce<Record<string, unknown>>((acc, key) => {
      acc[key] = obj[key];
      return acc;
    }, {});
  const sortMap = <T>(m: EqaaVersionedMap<T>) => ({
    items: sortObj(m.items),
    tombstones: sortObj(m.tombstones),
  });
  return JSON.stringify({
    version: payload.version,
    habits: sortMap(payload.habits),
    logs: sortMap(payload.logs),
    habitProgress: sortMap(payload.habitProgress ?? emptyVersionedMap()),
    excuses: sortMap(payload.excuses),
    logNotes: sortMap(payload.logNotes),
    dayNotes: sortMap(payload.dayNotes),
    smleLectures: sortMap(payload.smleLectures),
    smleSettings: payload.smleSettings,
  });
}

// --- Module-level reactive sync state ---

const statusListeners = new Set<() => void>();
const stateChangeListeners = new Set<EqaaStateChangeListener>();
let syncStatus: EqaaDriveSyncStatus = {
  syncing: false,
  lastSyncedAt: null,
  lastError: null,
  dirty: false,
};
let syncInFlight: Promise<EqaaSyncResult> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let cachedDb: AnkiDb | null = null;
let memoryMeta: EqaaSyncMeta = {};
let localRevision = 0;

function emitStatus() {
  for (const listener of statusListeners) listener();
}

function setStatus(patch: Partial<EqaaDriveSyncStatus>) {
  syncStatus = { ...syncStatus, ...patch };
  emitStatus();
}

function notifyStateApplied(snapshot: EqaaLocalSnapshot) {
  for (const listener of stateChangeListeners) listener(snapshot);
}

export function subscribeEqaaSyncStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

export function getEqaaSyncStatus(): EqaaDriveSyncStatus {
  return syncStatus;
}

export function useEqaaSyncStatus(): EqaaDriveSyncStatus {
  return useSyncExternalStore(subscribeEqaaSyncStatus, getEqaaSyncStatus, getEqaaSyncStatus);
}

export function subscribeEqaaStateChanged(listener: EqaaStateChangeListener): () => void {
  stateChangeListeners.add(listener);
  return () => stateChangeListeners.delete(listener);
}

async function resolveDb(override?: AnkiDb): Promise<AnkiDb> {
  if (override) {
    cachedDb = override;
    return override;
  }
  if (cachedDb) return cachedDb;
  cachedDb = await openAnkiDb();
  return cachedDb;
}

async function loadMeta(db: AnkiDb): Promise<EqaaSyncMeta> {
  const stored = await db.getEqaaSyncMeta().catch(() => undefined);
  if (stored) {
    memoryMeta = {
      ...stored,
      updatedAt: { ...(stored.updatedAt ?? {}), ...(memoryMeta.updatedAt ?? {}) },
      tombstones: { ...(stored.tombstones ?? {}), ...(memoryMeta.tombstones ?? {}) },
    };
    if (stored.lastSyncedAt && !syncStatus.lastSyncedAt) {
      setStatus({ lastSyncedAt: stored.lastSyncedAt });
    }
  }
  return memoryMeta;
}

export function nextEqaaHabitDayTimestamp(key: string): string {
  const last = Math.max(...(['habitProgress', 'logs', 'excuses'] as const).flatMap(domain => [
    parseTimestampMs(memoryMeta.updatedAt?.[domain]?.[key]),
    parseTimestampMs(memoryMeta.tombstones?.[domain]?.[key]),
  ]));
  return new Date(Math.max(Date.now(), last + 1)).toISOString();
}

export function recordEqaaUpserts(
  domain: EqaaCollectionDomain,
  ids: readonly string[],
  at = new Date().toISOString(),
): void {
  if (!ids.length) return;
  const updatedAt = { ...(memoryMeta.updatedAt ?? {}) };
  const domainTs = { ...(updatedAt[domain] ?? {}) };
  const tombstones = { ...(memoryMeta.tombstones ?? {}) };
  const domainTombs = { ...(tombstones[domain] ?? {}) };
  for (const id of ids) {
    domainTs[id] = at;
    delete domainTombs[id];
  }
  updatedAt[domain] = domainTs;
  tombstones[domain] = domainTombs;
  memoryMeta = { ...memoryMeta, updatedAt, tombstones };
  localRevision += 1;
  setStatus({ dirty: true });
  void resolveDb()
    .then((db) => db.saveEqaaSyncMeta(memoryMeta))
    .catch(() => {});
}

export function recordEqaaDeletes(
  domain: EqaaCollectionDomain,
  ids: readonly string[],
  at = new Date().toISOString(),
): void {
  if (!ids.length) return;
  const updatedAt = { ...(memoryMeta.updatedAt ?? {}) };
  const domainTs = { ...(updatedAt[domain] ?? {}) };
  const tombstones = { ...(memoryMeta.tombstones ?? {}) };
  const domainTombs = { ...(tombstones[domain] ?? {}) };
  for (const id of ids) {
    domainTombs[id] = at;
    delete domainTs[id];
  }
  updatedAt[domain] = domainTs;
  tombstones[domain] = domainTombs;
  memoryMeta = { ...memoryMeta, updatedAt, tombstones };
  localRevision += 1;
  setStatus({ dirty: true });
  void resolveDb()
    .then((db) => db.saveEqaaSyncMeta(memoryMeta))
    .catch(() => {});
}

export function recordEqaaSmleSettingsChange(at = new Date().toISOString()): void {
  memoryMeta = {
    ...memoryMeta,
    updatedAt: { ...(memoryMeta.updatedAt ?? {}), smleSettings: at },
  };
  localRevision += 1;
  setStatus({ dirty: true });
  void resolveDb()
    .then((db) => db.saveEqaaSyncMeta(memoryMeta))
    .catch(() => {});
}

export interface EqaaDriveClientLike {
  resolveRoot(hint?: string): Promise<string>;
  findAppFile(parent: string, name: string, propKey: string, propValue: string): Promise<DriveFile | undefined>;
  getFileMeta(id: string): Promise<DriveFile>;
  downloadJson<T>(id: string): Promise<T>;
  createAppJsonFile(parent: string, name: string, appProperties: Record<string, string>, payload: unknown): Promise<DriveFile>;
  updateAppJsonFile(id: string, name: string, appProperties: Record<string, string>, payload: unknown): Promise<DriveFile>;
}

/**
 * Conflict-safe pull/merge/push for `eqaa-state-v1.json` inside the marked Anki Drive root folder.
 * Checks remote `modifiedTime`/`headRevisionId` before uploading so concurrent edits on iPad/PC merge cleanly.
 */
export async function syncEqaaStateWithDrive(options?: {
  db?: AnkiDb;
  token?: DriveToken;
  drive?: EqaaDriveClientLike;
  storage?: EqaaStorageLike | null;
  forceUpload?: boolean;
  now?: () => string;
}): Promise<EqaaSyncResult> {
  if (!options?.drive && syncInFlight) return syncInFlight;

  const task = (async (): Promise<EqaaSyncResult> => {
    setStatus({ syncing: true, lastError: null });
    const nowIso = options?.now?.() ?? new Date().toISOString();
    try {
      const db = await resolveDb(options?.db);
      const token = options?.token
        ?? getActiveDriveToken()
        ?? await refreshDriveAccessTokenSilently();
      if (!token) {
        const error = 'اتصل بـ Google Drive لمزامنة بياناتك.';
        setStatus({ syncing: false, lastError: null });
        return { ok: false, mergedFromRemote: false, uploaded: false, error };
      }

      const drive = options?.drive ?? new AnkiDrive(token, getGoogleDriveAbortSignal());
      const meta = await loadMeta(db);
      const deviceId = meta.deviceId ?? await db.deviceId();
      const storage = options?.storage !== undefined
        ? options.storage
        : (typeof localStorage !== 'undefined' ? localStorage : null);

      const rootId = await drive.resolveRoot(await db.rootHint());
      await db.saveRootHint(rootId);

      // Locate existing eqaa-state-v1.json (never touches pending/, pending_media/, archive/, snapshots/).
      let remoteFile: DriveFile | undefined;
      if (meta.fileId) {
        try {
          const candidate = await drive.getFileMeta(meta.fileId);
          if (!candidate.trashed) remoteFile = candidate;
        } catch (err) {
          if (!(err instanceof DriveError) || err.status !== 404) throw err;
        }
      }
      if (!remoteFile) {
        remoteFile = await drive.findAppFile(
          rootId,
          EQAA_STATE_FILENAME,
          EQAA_STATE_APP_PROP.key,
          EQAA_STATE_APP_PROP.value,
        );
      }

      const currentPayload = () => buildEqaaStatePayload(readLocalEqaaSnapshot(storage), memoryMeta, deviceId, nowIso);
      let localPayload = currentPayload();
      let mergedRevision = localRevision;

      let mergedPayload = localPayload;
      let mergedFromRemote = false;
      let remoteComparable: string | null = null;

      const remoteChanged = Boolean(
        remoteFile && (
          !meta.modifiedTime ||
          remoteFile.modifiedTime !== meta.modifiedTime ||
          (remoteFile.headRevisionId && remoteFile.headRevisionId !== meta.headRevisionId)
        ),
      );

      if (remoteFile && (remoteChanged || options?.forceUpload || !meta.lastSyncedAt)) {
        const rawRemote = await drive.downloadJson<unknown>(remoteFile.id);
        const remotePayload = normalizeRemotePayload(rawRemote);
        localPayload = currentPayload();
        mergedPayload = localPayload;
        mergedRevision = localRevision;
        if (remotePayload) {
          remoteComparable = stableComparable(remotePayload);
          mergedPayload = mergeEqaaStatePayloads(localPayload, remotePayload, deviceId);
          const localComparable = stableComparable(localPayload);
          if (stableComparable(mergedPayload) !== localComparable) {
            mergedFromRemote = true;
            const mergedSnapshot = payloadToSnapshot(mergedPayload);
            const mergedMeta = payloadToSyncMeta(mergedPayload, { fileId: remoteFile.id, syncedAt: nowIso }, deviceId);
            memoryMeta = { ...memoryMeta, updatedAt: mergedMeta.updatedAt, tombstones: mergedMeta.tombstones };
            writeLocalEqaaSnapshot(mergedSnapshot, storage);
            notifyStateApplied(mergedSnapshot);
          }
        }
      }

      assertNoLocalSecretsInPayload(mergedPayload);
      const mergedComparable = stableComparable(mergedPayload);
      const shouldUpload = Boolean(
        !remoteFile ||
        options?.forceUpload ||
        syncStatus.dirty ||
        remoteComparable === null ||
        mergedComparable !== remoteComparable,
      );

      let finalFile = remoteFile;
      let uploaded = false;
      if (shouldUpload) {
        const uploadPayload: EqaaStatePayload = {
          ...mergedPayload,
          updatedAt: nowIso,
          deviceId,
        };
        assertNoLocalSecretsInPayload(uploadPayload);
        finalFile = remoteFile
          ? await drive.updateAppJsonFile(
              remoteFile.id,
              EQAA_STATE_FILENAME,
              { [EQAA_STATE_APP_PROP.key]: EQAA_STATE_APP_PROP.value },
              uploadPayload,
            )
          : await drive.createAppJsonFile(
              rootId,
              EQAA_STATE_FILENAME,
              { [EQAA_STATE_APP_PROP.key]: EQAA_STATE_APP_PROP.value },
              uploadPayload,
            );
        uploaded = true;
      }

      const nextMeta = payloadToSyncMeta(
        mergedPayload,
        {
          fileId: finalFile!.id,
          modifiedTime: finalFile!.modifiedTime,
          headRevisionId: finalFile!.headRevisionId,
          syncedAt: nowIso,
        },
        deviceId,
      );
      if (localRevision === mergedRevision) memoryMeta = nextMeta;
      else {
        // Force a pull of this upload on the next pass while retaining new local timestamps.
        memoryMeta = { ...memoryMeta, fileId: nextMeta.fileId, modifiedTime: undefined, headRevisionId: undefined };
      }
      await db.saveEqaaSyncMeta(memoryMeta);
      const dirty = localRevision !== mergedRevision;
      setStatus({ syncing: false, lastSyncedAt: nowIso, lastError: null, dirty });
      if (dirty) scheduleEqaaDriveSync();
      return { ok: true, mergedFromRemote, uploaded, lastSyncedAt: nowIso };
    } catch (failure) {
      if (failure instanceof DriveError && failure.status === 401) {
        await markDriveTokenExpired();
      }
      const error = failure instanceof Error ? failure.message : 'تعذّرت مزامنة البيانات مع Google Drive.';
      setStatus({ syncing: false, lastError: error });
      return { ok: false, mergedFromRemote: false, uploaded: false, error };
    }
  })();

  if (!options?.drive) {
    syncInFlight = task.finally(() => {
      syncInFlight = null;
    });
    return syncInFlight;
  }
  return task;
}

export function scheduleEqaaDriveSync(delayMs = EQAA_SYNC_DEBOUNCE_MS): void {
  const auth = getGoogleDriveAuthState();
  if (auth.status !== 'connected') return;
  if (debounceTimer !== null) {
    globalThis.clearTimeout(debounceTimer);
  }
  debounceTimer = globalThis.setTimeout(() => {
    debounceTimer = null;
    if (getGoogleDriveAuthState().status === 'connected' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      void syncEqaaStateWithDrive();
    }
  }, delayMs);
}

export function cancelScheduledEqaaDriveSync(): void {
  if (debounceTimer !== null) {
    globalThis.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

export async function clearEqaaSyncMetadata(): Promise<void> {
  cancelScheduledEqaaDriveSync();
  memoryMeta = {};
  localRevision = 0;
  setStatus({ syncing: false, lastSyncedAt: null, lastError: null, dirty: false });
  try {
    const db = await resolveDb();
    await db.clearEqaaSyncMeta();
  } catch {
    // Ignore cleanup errors
  }
}

export async function initEqaaSyncMeta(db?: AnkiDb): Promise<void> {
  try {
    const resolved = await resolveDb(db);
    await loadMeta(resolved);
  } catch {
    // Non-fatal
  }
}

/** Test-only reset helper. */
export function __resetEqaaSyncForTests() {
  cancelScheduledEqaaDriveSync();
  syncInFlight = null;
  cachedDb = null;
  memoryMeta = {};
  localRevision = 0;
  syncStatus = { syncing: false, lastSyncedAt: null, lastError: null, dirty: false };
  emitStatus();
}
