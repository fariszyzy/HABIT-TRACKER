import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { UnifiedSettingsView, type UnifiedSettingsViewProps } from '../components/UnifiedSettingsView.tsx';
import { DEFAULT_ANKI_AMBOSS_SETTINGS, DEFAULT_ANKI_CONFIG } from '../types/anki.ts';
import { DEFAULT_PROFILE_SETTINGS, openAnkiDb } from './ankiDb.ts';
import {
  __configureGoogleDriveAuthForTests,
  connectGoogleDriveInteractive,
  disconnectGoogleDrive,
  getGoogleDriveAuthState,
  hydrateGoogleDriveAuth,
  markDriveTokenExpired,
  refreshDriveAccessTokenSilently,
} from './googleDriveAuth.ts';
import { createDefaultSmleSettings } from './fsrs.ts';
import type { useAnkiStore } from '../hooks/useAnkiStore.ts';

const TODAY = '2026-12-27';

function makeSettingsProps(overrides: Partial<UnifiedSettingsViewProps> = {}): UnifiedSettingsViewProps {
  const ankiStore = {
    config: DEFAULT_ANKI_CONFIG,
    snapshot: {
      status: 'idle',
      isLiveConnected: false,
      lastSyncedAt: null,
      lastError: null,
      decks: [],
      dueCards: [],
      reviewedToday: 0,
      streakDays: 0,
    },
    profiles: [],
    profileId: undefined,
    settings: DEFAULT_PROFILE_SETTINGS,
    reviewCards: [],
    queue: { pending: 0, backedUp: 0 },
    collectionId: undefined,
    previewMode: false,
    dryRunMode: false,
    ambossSettings: DEFAULT_ANKI_AMBOSS_SETTINGS,
    ambossMeta: {
      hasTemplateSnippet: false,
      hasManualSnippet: false,
      activeSource: null,
      status: 'disabled',
      cachedDefinitionsCount: 0,
    },
    online: true,
    mediaUsage: { files: 0, bytes: 0 },
    newNoteModels: [],
    noteDecks: [],
    profileQueue: [],
    driveConnected: false,
    driveReady: false,
    driveLoading: false,
    driveConnecting: false,
    driveBusy: false,
    prepareDrive: async () => false,
    connectDrive: async () => {},
    backup: async () => {},
    disconnectDrive: () => {},
    exportPending: async () => {},
    resolveConflict: async () => {},
    triggerDriveIngest: async () => {},
    updateConfig: async () => {},
    selectProfile: async () => {},
    updateSettings: async () => {},
    updateDeckSpecialty: async () => {},
    connectBridge: async () => false,
    reconnectBridge: async () => false,
    forgetBridgeToken: async () => {},
    disconnectBridge: () => {},
    syncWithAnkiDesktop: async () => {},
    syncChanges: async () => {},
    clearLibraryMedia: async () => {},
    updateAmbossSettings: async () => {},
    saveManualAmbossSnippet: async () => ({ ok: true }),
    clearManualAmbossCredential: async () => {},
    clearAmbossDefinitionCache: async () => {},
    retryAmbossConnection: async () => {},
    enterPreviewMode: async () => {},
    exitPreviewMode: () => {},
    triggerPreviewConflict: () => undefined,
    enterDryRunMode: () => {},
    exitDryRunMode: () => {},
    clearDryRunNotice: () => {},
  } as unknown as ReturnType<typeof useAnkiStore>;

  return {
    activeCategory: 'anki',
    onCategoryChange: () => {},
    returnTarget: 'anki',
    onReturn: () => {},
    themePreference: 'light',
    onSelectTheme: () => {},
    focusMode: true,
    onToggleFocusMode: () => {},
    todayKey: TODAY,
    habits: [],
    onUpdateHabitReminder: async () => {},
    sync: {
      user: null,
      authReady: true,
      cloudLoaded: false,
      cloudHabitCount: 0,
      localHabitCount: 0,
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
    },
    smle: {
      settings: createDefaultSmleSettings(TODAY),
      hasLinkedHabit: true,
      onSaveSettings: async () => {},
      onEnsureLinkedHabit: async () => {},
      onExportBackup: () => '{}',
      onImportBackup: async () => 'ok',
    },
    ankiStore,
    onJumpToSmle: () => {},
    ...overrides,
  };
}

describe('Wave 1 Reproduction & Regression Suite', () => {
  it('repro 1: AnkiDb persists drive-auth-session across DB reopen while keeping tokens strictly device-local', async () => {
    const dbName = `repro-drive-auth-${crypto.randomUUID()}`;
    const nowMs = Date.now();
    const db1 = await openAnkiDb(dbName);
    try {
      await db1.saveDriveAuthSession({
        accessToken: 'ya29.test-token',
        expiresAt: nowMs + 30 * 60_000,
        userDisplayName: 'Test User',
        userEmail: 'test@example.com',
        connectedAt: nowMs,
        source: 'gis',
      });
    } finally {
      db1.close();
    }

    const db2 = await openAnkiDb(dbName);
    try {
      const restored = await db2.getDriveAuthSession();
      assert.equal(restored?.accessToken, 'ya29.test-token');
      assert.equal(restored?.userEmail, 'test@example.com');
      assert.equal(restored?.userDisplayName, 'Test User');

      __configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          fetchAbout: async () => ({ displayName: 'Test User', emailAddress: 'test@example.com' }),
          requestGisToken: async () => {
            throw new Error('Should not prompt GIS when cached token is valid');
          },
        },
        { db: db2 },
      );
      const state = await hydrateGoogleDriveAuth(db2);
      assert.equal(state.status, 'connected');
      assert.equal(state.accessToken, 'ya29.test-token');
      assert.equal(state.user?.email, 'test@example.com');
      assert.equal(state.hydrated, true);
    } finally {
      await disconnectGoogleDrive();
      db2.close();
    }
  });

  it('repro 2: useHabitStore, useSmleStore, and SyncView do not invoke Firebase Auth/Firestore', () => {
    const habitSrc = readFileSync(resolve('src/hooks/useHabitStore.ts'), 'utf8');
    const smleSrc = readFileSync(resolve('src/hooks/useSmleStore.ts'), 'utf8');
    const syncViewSrc = readFileSync(resolve('src/components/SyncView.tsx'), 'utf8');
    const unifiedSrc = readFileSync(resolve('src/components/UnifiedSettingsView.tsx'), 'utf8');
    const firebaseSrc = readFileSync(resolve('src/lib/firebase.ts'), 'utf8');
    const firestoreSrc = readFileSync(resolve('src/lib/firestoreStore.ts'), 'utf8');
    const smleFirestoreSrc = readFileSync(resolve('src/lib/smleFirestoreStore.ts'), 'utf8');

    assert.doesNotMatch(habitSrc, /signInWithGoogle|onAuthStateChanged|firebase\/auth|firestoreStore/);
    assert.doesNotMatch(smleSrc, /firebase\/auth|subscribeSmleLectures|createCloudSmleLecture/);
    assert.doesNotMatch(syncViewSrc, /firebase\/auth|المتابعة بحساب Google/);
    assert.doesNotMatch(unifiedSrc, /firebase\/auth/);
    assert.doesNotMatch(firebaseSrc, /signInWithPopup|getFirestore|initializeAuth|firebase\/app/);
    assert.doesNotMatch(firestoreSrc, /firebase\/firestore/);
    assert.doesNotMatch(smleFirestoreSrc, /firebase\/firestore/);
  });

  it('repro 3: UnifiedSettingsView hides settings-return-btn when focusMode is active', () => {
    const htmlFocusAnki = renderToStaticMarkup(
      createElement(UnifiedSettingsView, makeSettingsProps({ focusMode: true, returnTarget: 'anki' }))
    );
    assert.doesNotMatch(htmlFocusAnki, /data-testid="settings-return-btn"/);

    const htmlFocusSmle = renderToStaticMarkup(
      createElement(UnifiedSettingsView, makeSettingsProps({ focusMode: true, returnTarget: 'smle' }))
    );
    assert.doesNotMatch(htmlFocusSmle, /data-testid="settings-return-btn"/);

    const htmlNormal = renderToStaticMarkup(
      createElement(UnifiedSettingsView, makeSettingsProps({ focusMode: false, returnTarget: 'anki' }))
    );
    assert.match(htmlNormal, /data-testid="settings-return-btn"/);
  });

  it('enforces multi-tier silent renewal order: native -> bridge (fail-soft 404) -> GIS silent -> needs_reconnect', async () => {
    const db = await openAnkiDb(`repro-tiers-${crypto.randomUUID()}`);
    const nowMs = Date.now();
    const gisPrompts: string[] = [];
    let bridgeCalls = 0;

    try {
      await db.updateConnection({ url: 'https://desktop-test.tail0fc5bf.ts.net:9443' });
      await db.saveBridgeToken('dev-tok-123');
      await db.saveDriveAuthSession({
        accessToken: 'expired-tok',
        expiresAt: nowMs - 10_000,
        userDisplayName: 'Faris',
        userEmail: 'faris@example.com',
        connectedAt: nowMs - 3_600_000,
        source: 'gis',
      });

      // Tier 2: native iPadOS bridge wins when present
      __configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          getNativeBridge: () => ({
            getDriveAccessToken: async () => ({
              accessToken: 'ya29.native',
              expiresAt: nowMs + 30 * 60_000,
            }),
          }),
          fetchFn: async () => {
            bridgeCalls++;
            throw new Error('Bridge should not run when native bridge returns valid token');
          },
          fetchAbout: async () => ({ displayName: 'Faris', emailAddress: 'faris@example.com' }),
        },
        { db },
      );
      const nativeState = await hydrateGoogleDriveAuth(db);
      assert.equal(nativeState.status, 'connected');
      assert.equal(nativeState.source, 'native');
      assert.equal(nativeState.accessToken, 'ya29.native');
      assert.equal(bridgeCalls, 0);

      // Tier 3: bridge broker succeeds when native bridge absent
      await markDriveTokenExpired();
      __configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          getNativeBridge: () => undefined,
          fetchFn: async (input) => {
            bridgeCalls++;
            assert.equal(String(input), 'https://desktop-test.tail0fc5bf.ts.net:9443/v1/drive/token');
            return new Response(
              JSON.stringify({ access_token: 'ya29.bridge', expires_in: 3600 }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          },
          fetchAbout: async () => ({ displayName: 'Faris', emailAddress: 'faris@example.com' }),
        },
        { db, resetState: false },
      );
      const bridgeTok = await refreshDriveAccessTokenSilently({ skipCache: true });
      assert.equal(bridgeTok?.value, 'ya29.bridge');
      assert.equal(getGoogleDriveAuthState().source, 'bridge');
      assert.equal(bridgeCalls, 1);

      // Tier 4: bridge returns 404 (fail-soft) -> GIS silent prompt:'' -> connected
      await markDriveTokenExpired();
      __configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          getNativeBridge: () => undefined,
          loadGis: async () => {},
          fetchFn: async () => new Response('not found', { status: 404 }),
          requestGisToken: async (_t, opts) => {
            gisPrompts.push(opts?.prompt ?? 'select_account');
            return { value: 'ya29.gis-silent', expiresAt: nowMs + 3600_000 };
          },
          fetchAbout: async () => ({ displayName: 'Faris', emailAddress: 'faris@example.com' }),
        },
        { db, resetState: false },
      );
      const silentTok = await refreshDriveAccessTokenSilently({ skipCache: true });
      assert.equal(silentTok?.value, 'ya29.gis-silent');
      assert.deepEqual(gisPrompts, ['']);

      // When all silent tiers fail, status becomes needs_reconnect while keeping account metadata
      await markDriveTokenExpired();
      __configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          getNativeBridge: () => undefined,
          loadGis: async () => {},
          fetchFn: async () => new Response('not allowed', { status: 405 }),
          requestGisToken: async () => {
            throw new Error('silent failed');
          },
        },
        { db, resetState: false },
      );
      const failedTok = await refreshDriveAccessTokenSilently({ skipCache: true });
      assert.equal(failedTok, null);
      assert.equal(getGoogleDriveAuthState().status, 'needs_reconnect');
      assert.equal(getGoogleDriveAuthState().userEmail, 'faris@example.com');
      assert.equal(getGoogleDriveAuthState().userDisplayName, 'Faris');
    } finally {
      await disconnectGoogleDrive();
      db.close();
    }
  });

  it('connects interactively using select_account only on user action, fetches Drive about profile, and persists', async () => {
    const db = await openAnkiDb(`repro-interactive-${crypto.randomUUID()}`);
    const nowMs = Date.now();
    const prompts: string[] = [];
    const prevFetch = globalThis.fetch;

    try {
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('/drive/v3/files?')) {
          return new Response(
            JSON.stringify({
              files: [{
                id: 'root_123',
                name: 'HabitTracker-AnkiSync',
                mimeType: 'application/vnd.google-apps.folder',
                appProperties: { htAnkiSyncRoot: 'htanki-v1-48ba17df' },
                trashed: false,
              }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      __configureGoogleDriveAuthForTests(
        {
          now: () => nowMs,
          getNativeBridge: () => undefined,
          loadGis: async () => {},
          requestGisToken: async (_t, opts) => {
            prompts.push(opts?.prompt ?? 'select_account');
            return { value: 'ya29.interactive', expiresAt: nowMs + 3600_000 };
          },
          fetchAbout: async () => ({ displayName: 'Faris Med', emailAddress: 'faris.med@gmail.com' }),
        },
        { db },
      );

      const token = await connectGoogleDriveInteractive();
      assert.equal(token?.value, 'ya29.interactive');
      assert.deepEqual(prompts, ['select_account']);
      assert.equal(getGoogleDriveAuthState().status, 'connected');
      assert.equal(getGoogleDriveAuthState().userDisplayName, 'Faris Med');
      assert.equal(getGoogleDriveAuthState().userEmail, 'faris.med@gmail.com');

      const stored = await db.getDriveAuthSession();
      assert.equal(stored?.accessToken, 'ya29.interactive');
      assert.equal(stored?.userEmail, 'faris.med@gmail.com');
      assert.equal(await db.rootHint(), 'root_123');
    } finally {
      globalThis.fetch = prevFetch;
      await disconnectGoogleDrive();
      db.close();
    }
  });

  it('static invariant: drive-auth-session is never referenced in Anki export or sync modules', () => {
    for (const file of ['src/lib/ankiExport.ts', 'src/lib/ankiDrive.ts', 'src/lib/ankiSync.ts']) {
      const content = readFileSync(resolve(file), 'utf8');
      assert.ok(!content.includes('drive-auth-session'), `${file} must not reference drive-auth-session`);
    }
    const useAnkiSrc = readFileSync(resolve('src/hooks/useAnkiStore.ts'), 'utf8');
    assert.ok(!useAnkiSrc.includes('useState<DriveToken>'), 'useAnkiStore must not keep isolated driveToken state');
    assert.ok(useAnkiSrc.includes('useGoogleDriveAuth'), 'useAnkiStore must consume shared googleDriveAuth');
  });
});
