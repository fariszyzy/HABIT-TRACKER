import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { openAnkiDb } from './ankiDb.ts';
import { DriveError, type DriveFile } from './ankiDrive.ts';
import {
  __resetEqaaSyncForTests,
  assertNoLocalSecretsInPayload,
  buildEqaaStatePayload,
  EQAA_STATE_APP_PROP,
  EQAA_STATE_FILENAME,
  EQAA_STORAGE_KEYS,
  mergeEqaaStatePayloads,
  subscribeEqaaStateChanged,
  syncEqaaStateWithDrive,
  type EqaaDriveClientLike,
  type EqaaLocalSnapshot,
  type EqaaStatePayload,
  type EqaaStorageLike,
} from './eqaaDriveSync.ts';
import { __configureGoogleDriveAuthForTests, disconnectGoogleDrive, getGoogleDriveAuthState } from './googleDriveAuth.ts';
import type { Habit } from '../types/habit.ts';
import type { LectureTopic, SmleSettings } from '../types/smle.ts';

function createMemoryStorage(initial: Record<string, string> = {}): EqaaStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
  };
}

function makeHabit(id: string, title: string, reminderTime = '08:00'): Habit {
  return {
    id,
    title,
    note: '',
    habitType: 'build',
    icon: 'target',
    color: '#2557D6',
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: '2026-12-01',
    endDate: '',
    reminderTime,
    archived: false,
    order: 0,
  };
}

function makeLecture(id: string, title: string): LectureTopic {
  return {
    id,
    title,
    specialty: 'Internal Medicine',
    highYieldNotes: 'Notes',
    resourceLink: '',
    fsrs: {
      due: '2026-12-28',
      stability: 3,
      difficulty: 5,
      elapsed_days: 1,
      scheduled_days: 1,
      reps: 1,
      lapses: 0,
      state: 'review',
      last_review: '2026-12-27',
    },
    reviewHistory: [],
    createdAtKey: '2026-12-20',
  };
}

const SAMPLE_SMLE_SETTINGS: SmleSettings = {
  dailyLectureGoal: 3,
  examDate: '2027-06-01',
  desiredRetention: 0.88,
  maxInterval: 180,
  linkedHabitId: 'smle_spaced_retrieval',
};

describe('Eqaa Unified Google Drive Sync Suite', () => {
  it('performs deterministic LWW merge and prevents tombstones from resurrecting deleted records', () => {
    const local: EqaaStatePayload = {
      version: 1,
      updatedAt: '2026-12-27T10:00:00.000Z',
      deviceId: 'ipad',
      habits: {
        items: {
          hab_keep_local: { value: makeHabit('hab_keep_local', 'Local newer', '09:00'), updatedAt: '2026-12-27T10:05:00.000Z' },
          hab_deleted_remote: { value: makeHabit('hab_deleted_remote', 'Old copy'), updatedAt: '2026-12-27T09:00:00.000Z' },
          hab_tie_delete: { value: makeHabit('hab_tie_delete', 'Tie live'), updatedAt: '2026-12-27T10:00:00.000Z' },
        },
        tombstones: {},
      },
      logs: {
        items: { 'hab_keep_local_2026-12-27': { value: true, updatedAt: '2026-12-27T10:05:00.000Z' } },
        tombstones: {},
      },
      excuses: { items: {}, tombstones: {} },
      logNotes: { items: {}, tombstones: {} },
      dayNotes: {
        items: { '2026-12-27': { value: 'Old day note', updatedAt: '2026-12-27T08:00:00.000Z' } },
        tombstones: {},
      },
      smleLectures: {
        items: { lec_1: { value: makeLecture('lec_1', 'Heart Failure'), updatedAt: '2026-12-27T09:00:00.000Z' } },
        tombstones: { lec_deleted: '2026-12-27T11:00:00.000Z' },
      },
      smleSettings: { value: { ...SAMPLE_SMLE_SETTINGS, dailyLectureGoal: 2 }, updatedAt: '2026-12-27T09:00:00.000Z' },
    };

    const remote: EqaaStatePayload = {
      version: 1,
      updatedAt: '2026-12-27T10:30:00.000Z',
      deviceId: 'pc',
      habits: {
        items: {
          hab_keep_local: { value: makeHabit('hab_keep_local', 'Remote older', '07:00'), updatedAt: '2026-12-27T09:30:00.000Z' },
          hab_remote_only: { value: makeHabit('hab_remote_only', 'From PC', '20:30'), updatedAt: '2026-12-27T10:15:00.000Z' },
        },
        tombstones: {
          hab_deleted_remote: '2026-12-27T10:00:00.000Z',
          hab_tie_delete: '2026-12-27T10:00:00.000Z',
        },
      },
      logs: { items: {}, tombstones: {} },
      excuses: { items: {}, tombstones: {} },
      logNotes: { items: {}, tombstones: {} },
      dayNotes: {
        items: { '2026-12-27': { value: 'Newer PC note', updatedAt: '2026-12-27T10:20:00.000Z' } },
        tombstones: {},
      },
      smleLectures: {
        items: { lec_deleted: { value: makeLecture('lec_deleted', 'Should stay deleted'), updatedAt: '2026-12-27T10:00:00.000Z' } },
        tombstones: {},
      },
      smleSettings: { value: SAMPLE_SMLE_SETTINGS, updatedAt: '2026-12-27T10:25:00.000Z' },
    };

    const mergedLR = mergeEqaaStatePayloads(local, remote, 'ipad');
    const mergedRL = mergeEqaaStatePayloads(remote, local, 'ipad');

    assert.equal(mergedLR.habits.items.hab_keep_local?.value.title, 'Local newer');
    assert.equal(mergedLR.habits.items.hab_keep_local?.value.reminderTime, '09:00');
    assert.equal(mergedLR.habits.items.hab_remote_only?.value.reminderTime, '20:30');
    assert.equal(mergedLR.habits.items.hab_deleted_remote, undefined);
    assert.equal(mergedLR.habits.tombstones.hab_deleted_remote, '2026-12-27T10:00:00.000Z');
    assert.equal(mergedLR.habits.items.hab_tie_delete, undefined);
    assert.equal(mergedLR.dayNotes.items['2026-12-27']?.value, 'Newer PC note');
    assert.equal(mergedLR.smleLectures.items.lec_deleted, undefined);
    assert.equal(mergedLR.smleLectures.items.lec_1?.value.title, 'Heart Failure');
    assert.equal(mergedLR.smleSettings?.value.dailyLectureGoal, 3);

    // Commutativity check
    assert.deepEqual(mergedLR.habits, mergedRL.habits);
    assert.deepEqual(mergedLR.dayNotes, mergedRL.dayNotes);
    assert.deepEqual(mergedLR.smleLectures, mergedRL.smleLectures);
    assert.deepEqual(mergedLR.smleSettings, mergedRL.smleSettings);
  });

  it('strictly rejects forbidden device-local secrets from cloud payloads', () => {
    const cleanSnapshot: EqaaLocalSnapshot = {
      habits: [makeHabit('h1', 'Read')],
      logs: { 'h1_2026-12-27': true },
      excuses: {},
      logNotes: {},
      dayNotes: { '2026-12-27': 'Great day' },
      smleLectures: [makeLecture('l1', 'Asthma')],
      smleSettings: SAMPLE_SMLE_SETTINGS,
    };
    const payload = buildEqaaStatePayload(cleanSnapshot, undefined, 'dev-1', '2026-12-27T12:00:00.000Z');
    assert.doesNotThrow(() => assertNoLocalSecretsInPayload(payload));

    for (const secretKey of ['bridge-token', 'amboss-credential', 'amboss-def-cache', 'drive-auth-session', 'accessToken']) {
      assert.throws(() => assertNoLocalSecretsInPayload({ [secretKey]: 'secret-value' }), /رفض رفع بيانات محلية حساسة/);
    }
  });

  it('performs conflict-safe download + merge + upload against marked root folder eqaa-state-v1.json', async () => {
    __resetEqaaSyncForTests();
    const db = await openAnkiDb(`eqaa-sync-test-${crypto.randomUUID()}`);
    const storage = createMemoryStorage({
      [EQAA_STORAGE_KEYS.habits]: JSON.stringify([makeHabit('h_local', 'From iPad')]),
      [EQAA_STORAGE_KEYS.logs]: JSON.stringify({ 'h_local_2026-12-27': true }),
      [EQAA_STORAGE_KEYS.excuses]: JSON.stringify({}),
      [EQAA_STORAGE_KEYS.logNotes]: JSON.stringify({}),
      [EQAA_STORAGE_KEYS.dayNotes]: JSON.stringify({ '2026-12-27': 'iPad note' }),
      [EQAA_STORAGE_KEYS.smleLectures]: JSON.stringify([]),
      [EQAA_STORAGE_KEYS.smleSettings]: JSON.stringify(SAMPLE_SMLE_SETTINGS),
    });

    const remotePayload: EqaaStatePayload = {
      version: 1,
      updatedAt: '2026-12-27T11:00:00.000Z',
      deviceId: 'pc',
      habits: {
        items: { h_pc: { value: makeHabit('h_pc', 'From PC', '21:15'), updatedAt: '2026-12-27T11:00:00.000Z' } },
        tombstones: {},
      },
      logs: { items: {}, tombstones: {} },
      excuses: { items: {}, tombstones: {} },
      logNotes: { items: {}, tombstones: {} },
      dayNotes: { items: {}, tombstones: {} },
      smleLectures: {
        items: { l_pc: { value: makeLecture('l_pc', 'DKA'), updatedAt: '2026-12-27T11:00:00.000Z' } },
        tombstones: {},
      },
      smleSettings: { value: SAMPLE_SMLE_SETTINGS, updatedAt: '2026-12-27T10:00:00.000Z' },
    };

    const updatedUploads: Array<{ name: string; appProps: Record<string, string>; payload: EqaaStatePayload }> = [];
    const notified: EqaaLocalSnapshot[] = [];
    const unsub = subscribeEqaaStateChanged((snap) => notified.push(snap));

    const fakeDrive: EqaaDriveClientLike = {
      resolveRoot: async () => 'root_marked_id',
      findAppFile: async (parent, name, key, value) => {
        assert.equal(parent, 'root_marked_id');
        assert.equal(name, EQAA_STATE_FILENAME);
        assert.equal(key, EQAA_STATE_APP_PROP.key);
        assert.equal(value, EQAA_STATE_APP_PROP.value);
        return {
          id: 'state_file_1',
          name: EQAA_STATE_FILENAME,
          mimeType: 'application/json',
          modifiedTime: '2026-12-27T11:00:00.000Z',
          headRevisionId: 'rev_2',
        } satisfies DriveFile;
      },
      getFileMeta: async () => { throw new Error('Should not be called before fileId is saved'); },
      downloadJson: async <T>() => remotePayload as T,
      createAppJsonFile: async () => { throw new Error('Should update existing file, not create'); },
      updateAppJsonFile: async (id, name, appProps, payload) => {
        assert.equal(id, 'state_file_1');
        updatedUploads.push({ name, appProps, payload: payload as EqaaStatePayload });
        return {
          id,
          name,
          mimeType: 'application/json',
          modifiedTime: '2026-12-27T12:00:00.000Z',
          headRevisionId: 'rev_3',
        };
      },
    };

    try {
      const result = await syncEqaaStateWithDrive({
        db,
        token: { value: 'ya29.valid', expiresAt: Date.now() + 30 * 60_000 },
        drive: fakeDrive,
        storage,
        now: () => '2026-12-27T12:00:00.000Z',
      });
      assert.equal(result.ok, true);
      assert.equal(result.mergedFromRemote, true);
      assert.equal(result.uploaded, true);
      assert.equal(notified.length, 1);
      assert.deepEqual(notified[0].habits.map((h) => h.id).sort(), ['h_local', 'h_pc']);
      assert.deepEqual(notified[0].smleLectures.map((l) => l.id), ['l_pc']);
      assert.equal(updatedUploads.length, 1);
      assert.deepEqual(Object.keys(updatedUploads[0].payload.habits.items).sort(), ['h_local', 'h_pc']);
      assert.equal(await db.rootHint(), 'root_marked_id');

      const storedHabits = JSON.parse(storage.getItem(EQAA_STORAGE_KEYS.habits) ?? '[]') as Habit[];
      assert.deepEqual(storedHabits.map((h) => h.id).sort(), ['h_local', 'h_pc']);
    } finally {
      unsub();
      db.close();
      __resetEqaaSyncForTests();
    }
  });

  it('transitions shared auth store to needs_reconnect on Drive 401 without dropping account metadata', async () => {
    __resetEqaaSyncForTests();
    const db = await openAnkiDb(`eqaa-sync-401-${crypto.randomUUID()}`);
    try {
      await db.saveDriveAuthSession({
        accessToken: 'ya29.stale',
        expiresAt: Date.now() + 30 * 60_000,
        userDisplayName: 'Faris',
        userEmail: 'faris@example.com',
        connectedAt: Date.now() - 10_000,
        source: 'gis',
      });
      __configureGoogleDriveAuthForTests({}, { db });
      await db.getDriveAuthSession();
      const { hydrateGoogleDriveAuth } = await import('./googleDriveAuth.ts');
      await hydrateGoogleDriveAuth(db);
      assert.equal(getGoogleDriveAuthState().status, 'connected');

      const failingDrive: EqaaDriveClientLike = {
        resolveRoot: async () => { throw new DriveError(401); },
        findAppFile: async () => undefined,
        getFileMeta: async () => { throw new DriveError(401); },
        downloadJson: async () => { throw new DriveError(401); },
        createAppJsonFile: async () => { throw new DriveError(401); },
        updateAppJsonFile: async () => { throw new DriveError(401); },
      };

      const res = await syncEqaaStateWithDrive({
        db,
        token: { value: 'ya29.stale', expiresAt: Date.now() + 30 * 60_000 },
        drive: failingDrive,
        storage: createMemoryStorage(),
      });
      assert.equal(res.ok, false);
      assert.equal(getGoogleDriveAuthState().status, 'needs_reconnect');
      assert.equal(getGoogleDriveAuthState().userEmail, 'faris@example.com');
    } finally {
      await disconnectGoogleDrive();
      db.close();
      __resetEqaaSyncForTests();
    }
  });
});
