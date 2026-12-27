import { useSyncExternalStore } from 'react';
import { openAnkiDb, type AnkiDb, type DriveAuthSession } from './ankiDb';
import { validateAnkiBridgeUrl } from './ankiCloze';
import {
  AnkiDrive,
  fetchDriveAccountProfile,
  loadGoogleIdentity,
  requestDriveToken,
  type DriveAccountProfile,
  type DriveToken,
} from './ankiDrive';

export const DRIVE_TOKEN_SAFETY_MARGIN_MS = 2 * 60_000;

export type DriveAuthStatus = 'disconnected' | 'connected' | 'needs_reconnect' | 'connecting';

export interface EqaaAccountUser {
  uid: string;
  displayName: string | null;
  email: string | null;
}

export interface GoogleDriveAuthState {
  status: DriveAuthStatus;
  accessToken: string | null;
  expiresAt: number | null;
  userDisplayName: string;
  userEmail: string;
  connectedAt: number | null;
  source: DriveAuthSession['source'] | null;
  hydrated: boolean;
  gisReady: boolean;
  gisLoading: boolean;
  error: string | null;
  user: EqaaAccountUser | null;
}

export interface NativeDriveTokenReply {
  accessToken?: string;
  access_token?: string;
  expiresAt?: number;
  expires_in?: number;
  userDisplayName?: string;
  userEmail?: string;
}

declare global {
  interface Window {
    eqaaNative?: {
      getDriveAccessToken?: () => Promise<NativeDriveTokenReply | null | undefined>;
      setFocusMode?: (enabled: boolean) => void;
    };
  }
}

export interface DriveAuthDeps {
  openDb?: () => Promise<AnkiDb>;
  loadGis?: () => Promise<void>;
  requestGisToken?: (timeoutMs?: number, options?: { prompt?: '' | 'select_account' }) => Promise<DriveToken>;
  fetchAbout?: (token: DriveToken, signal?: AbortSignal) => Promise<DriveAccountProfile>;
  fetchFn?: typeof fetch;
  now?: () => number;
  getNativeBridge?: () => Window['eqaaNative'] | undefined;
  isOnline?: () => boolean;
}

const defaultDeps = (): Required<DriveAuthDeps> => ({
  openDb: () => openAnkiDb(),
  loadGis: () => loadGoogleIdentity(),
  requestGisToken: (timeoutMs, options) => requestDriveToken(timeoutMs, options),
  fetchAbout: (token, signal) => fetchDriveAccountProfile(token, signal),
  fetchFn: (...args) => fetch(...args),
  now: () => Date.now(),
  getNativeBridge: () => (typeof window !== 'undefined' ? window.eqaaNative : undefined),
  isOnline: () => (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true),
});

function deriveUser(state: {
  status: DriveAuthStatus;
  userDisplayName: string;
  userEmail: string;
  connectedAt: number | null;
}): EqaaAccountUser | null {
  if (state.status === 'disconnected' && !state.userEmail && !state.connectedAt) return null;
  const email = state.userEmail.trim();
  const displayName = state.userDisplayName.trim();
  if (!email && !displayName && !state.connectedAt) return null;
  const uid = email ? `drive:${email.toLowerCase()}` : 'drive:connected';
  return {
    uid,
    displayName: displayName || email || 'حساب Google Drive',
    email: email || null,
  };
}

function makeInitialState(): GoogleDriveAuthState {
  return {
    status: 'disconnected',
    accessToken: null,
    expiresAt: null,
    userDisplayName: '',
    userEmail: '',
    connectedAt: null,
    source: null,
    hydrated: false,
    gisReady: false,
    gisLoading: false,
    error: null,
    user: null,
  };
}

function isTokenUsable(expiresAt: number | null | undefined, nowMs: number): boolean {
  return typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt - nowMs > DRIVE_TOKEN_SAFETY_MARGIN_MS;
}

function parseTokenReply(raw: unknown, nowMs: number): {
  token: DriveToken;
  userDisplayName?: string;
  userEmail?: string;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const accessToken = typeof data.accessToken === 'string'
    ? data.accessToken.trim()
    : typeof data.access_token === 'string'
      ? data.access_token.trim()
      : '';
  if (!accessToken) return null;

  let expiresAt = NaN;
  if (typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt)) {
    expiresAt = data.expiresAt;
  } else if (typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) && data.expires_in > 0) {
    expiresAt = nowMs + data.expires_in * 1000;
  }
  if (!isTokenUsable(expiresAt, nowMs)) return null;

  return {
    token: { value: accessToken, expiresAt },
    userDisplayName: typeof data.userDisplayName === 'string' ? data.userDisplayName.trim() : undefined,
    userEmail: typeof data.userEmail === 'string' ? data.userEmail.trim() : undefined,
  };
}

const listeners = new Set<() => void>();
let currentState: GoogleDriveAuthState = makeInitialState();
let deps: Required<DriveAuthDeps> = defaultDeps();
let activeDb: AnkiDb | null = null;
let ownedDb = false;
let hydratePromise: Promise<GoogleDriveAuthState> | null = null;
let renewPromise: Promise<DriveToken | null> | null = null;
let abortController: AbortController | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function setState(patch: Partial<Omit<GoogleDriveAuthState, 'user'>>) {
  const nextBase = { ...currentState, ...patch };
  currentState = {
    ...nextBase,
    user: deriveUser(nextBase),
  };
  emit();
}

function clearExpiryTimer() {
  if (expiryTimer !== null) {
    globalThis.clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}

function scheduleExpiryCheck(expiresAt: number) {
  clearExpiryTimer();
  const delay = Math.max(0, expiresAt - deps.now() - DRIVE_TOKEN_SAFETY_MARGIN_MS);
  expiryTimer = globalThis.setTimeout(() => {
    expiryTimer = null;
    if (currentState.status !== 'connected') return;
    void refreshDriveAccessTokenSilently();
  }, Math.min(delay, 2_147_483_647));
}

async function getDb(): Promise<AnkiDb | null> {
  if (activeDb) return activeDb;
  try {
    activeDb = await deps.openDb();
    ownedDb = true;
    return activeDb;
  } catch {
    return null;
  }
}

export function attachGoogleDriveAuthDb(db: AnkiDb) {
  if (activeDb === db) return;
  if (ownedDb && activeDb) {
    try { activeDb.close(); } catch { /* Ignore */ }
  }
  activeDb = db;
  ownedDb = false;
}

export function subscribeGoogleDriveAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getGoogleDriveAuthState(): GoogleDriveAuthState {
  return currentState;
}

export function getActiveDriveToken(): DriveToken | null {
  if (currentState.status !== 'connected' || !currentState.accessToken || !currentState.expiresAt) return null;
  if (!isTokenUsable(currentState.expiresAt, deps.now())) return null;
  return { value: currentState.accessToken, expiresAt: currentState.expiresAt };
}

export function getGoogleDriveAbortSignal(): AbortSignal | undefined {
  return abortController?.signal;
}

export async function prepareGoogleIdentity(): Promise<boolean> {
  if (currentState.gisReady) return true;
  if (!deps.isOnline()) return false;
  if (currentState.gisLoading) return false;
  setState({ gisLoading: true });
  try {
    await deps.loadGis();
    setState({ gisReady: true, gisLoading: false, error: null });
    return true;
  } catch (failure) {
    setState({
      gisLoading: false,
      error: failure instanceof Error ? failure.message : 'تعذّر تحميل تسجيل الدخول إلى Google.',
    });
    return false;
  }
}

async function persistSession(session: DriveAuthSession, dbOverride?: AnkiDb | null) {
  const db = dbOverride ?? await getDb();
  if (!db) return;
  await db.saveDriveAuthSession(session).catch(() => {});
}

async function fetchProfileSafely(token: DriveToken, signal?: AbortSignal): Promise<DriveAccountProfile | null> {
  if (!deps.isOnline()) return null;
  try {
    return await deps.fetchAbout(token, signal);
  } catch {
    return null;
  }
}

async function tryNativeToken(nowMs: number): Promise<{
  token: DriveToken;
  source: 'native';
  userDisplayName?: string;
  userEmail?: string;
} | null> {
  const nativeFn = deps.getNativeBridge()?.getDriveAccessToken;
  if (typeof nativeFn !== 'function') return null;
  try {
    const reply = await nativeFn();
    const parsed = parseTokenReply(reply, nowMs);
    if (!parsed) return null;
    return { ...parsed, source: 'native' };
  } catch {
    return null;
  }
}

async function tryBridgeBrokerToken(nowMs: number, db: AnkiDb | null): Promise<{
  token: DriveToken;
  source: 'bridge';
  userDisplayName?: string;
  userEmail?: string;
} | null> {
  if (!db || !deps.isOnline()) return null;
  let rawUrl = '';
  let deviceToken = '';
  try {
    const [config, savedToken] = await Promise.all([db.connection(), db.savedBridgeToken()]);
    rawUrl = config.url;
    deviceToken = savedToken.trim();
  } catch {
    return null;
  }
  if (!rawUrl || !deviceToken) return null;
  const validated = validateAnkiBridgeUrl(rawUrl);
  if (!validated.valid) return null;

  try {
    const response = await deps.fetchFn(validated.normalized.replace(/\/+$/, '') + '/v1/drive/token', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + deviceToken,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 404 || response.status === 405 || !response.ok) return null;
    const json = await response.json().catch(() => null);
    const parsed = parseTokenReply(json, nowMs);
    if (!parsed) return null;
    return { ...parsed, source: 'bridge' };
  } catch {
    return null;
  }
}

async function tryGisSilentToken(): Promise<{ token: DriveToken; source: 'gis' } | null> {
  if (!deps.isOnline()) return null;
  try {
    if (!currentState.gisReady) {
      await deps.loadGis();
      setState({ gisReady: true });
    }
    const token = await deps.requestGisToken(15_000, { prompt: '' });
    if (!isTokenUsable(token.expiresAt, deps.now())) return null;
    return { token, source: 'gis' };
  } catch {
    return null;
  }
}

async function applyGrantedToken(
  token: DriveToken,
  source: DriveAuthSession['source'],
  options: {
    userDisplayName?: string;
    userEmail?: string;
    resolveRoot?: boolean;
    expectedGen: number;
    db?: AnkiDb | null;
  },
): Promise<boolean> {
  const db = options.db ?? await getDb();
  const nextAbort = new AbortController();

  if (options.resolveRoot && db) {
    const drive = new AnkiDrive(token, nextAbort.signal);
    const root = await drive.resolveRoot(await db.rootHint());
    await db.saveRootHint(root);
  }

  let displayName = options.userDisplayName ?? currentState.userDisplayName;
  let email = options.userEmail ?? currentState.userEmail;
  if (!displayName || !email || source === 'gis') {
    const about = await fetchProfileSafely(token, nextAbort.signal);
    if (about) {
      if (about.displayName) displayName = about.displayName;
      if (about.emailAddress) email = about.emailAddress;
    }
  }

  if (options.expectedGen !== generation) {
    nextAbort.abort();
    return false;
  }

  const connectedAt = currentState.connectedAt ?? deps.now();
  const session: DriveAuthSession = {
    accessToken: token.value,
    expiresAt: token.expiresAt,
    userDisplayName: displayName,
    userEmail: email,
    connectedAt,
    source,
  };
  await persistSession(session, db);

  if (options.expectedGen !== generation) {
    nextAbort.abort();
    return false;
  }

  abortController?.abort();
  abortController = nextAbort;
  setState({
    status: 'connected',
    accessToken: session.accessToken,
    expiresAt: session.expiresAt,
    userDisplayName: session.userDisplayName,
    userEmail: session.userEmail,
    connectedAt: session.connectedAt,
    source: session.source,
    hydrated: true,
    error: null,
  });
  scheduleExpiryCheck(session.expiresAt);
  return true;
}

export async function hydrateGoogleDriveAuth(dbOverride?: AnkiDb): Promise<GoogleDriveAuthState> {
  if (dbOverride) attachGoogleDriveAuthDb(dbOverride);
  if (currentState.hydrated) return currentState;
  if (hydratePromise) return hydratePromise;

  const expectedGen = generation;
  hydratePromise = (async () => {
    const db = await getDb();
    const cached = db ? await db.getDriveAuthSession().catch(() => undefined) : undefined;
    if (expectedGen !== generation) return currentState;

    const nowMs = deps.now();
    if (cached && isTokenUsable(cached.expiresAt, nowMs)) {
      abortController?.abort();
      abortController = new AbortController();
      setState({
        status: 'connected',
        accessToken: cached.accessToken,
        expiresAt: cached.expiresAt,
        userDisplayName: cached.userDisplayName,
        userEmail: cached.userEmail,
        connectedAt: cached.connectedAt,
        source: cached.source,
        hydrated: true,
        error: null,
      });
      scheduleExpiryCheck(cached.expiresAt);

      if ((!cached.userEmail || !cached.userDisplayName) && deps.isOnline()) {
        const token: DriveToken = { value: cached.accessToken, expiresAt: cached.expiresAt };
        void fetchProfileSafely(token, abortController.signal).then(async (about) => {
          if (!about || expectedGen !== generation || currentState.status !== 'connected') return;
          const nextDisplayName = about.displayName || currentState.userDisplayName;
          const nextEmail = about.emailAddress || currentState.userEmail;
          if (nextDisplayName === currentState.userDisplayName && nextEmail === currentState.userEmail) return;
          setState({ userDisplayName: nextDisplayName, userEmail: nextEmail });
          await persistSession({
            accessToken: cached.accessToken,
            expiresAt: cached.expiresAt,
            userDisplayName: nextDisplayName,
            userEmail: nextEmail,
            connectedAt: cached.connectedAt,
            source: cached.source,
          }, db);
        });
      }
      return currentState;
    }

    if (cached) {
      // Preserve known account metadata while attempting silent renewal (never popup).
      setState({
        status: 'needs_reconnect',
        accessToken: null,
        expiresAt: cached.expiresAt,
        userDisplayName: cached.userDisplayName,
        userEmail: cached.userEmail,
        connectedAt: cached.connectedAt,
        source: cached.source,
        hydrated: true,
        error: null,
      });
      await refreshDriveAccessTokenSilently();
      return currentState;
    }

    // Even without a cached session, allow a native iPadOS bridge (Wave 3) to supply a token silently.
    const native = await tryNativeToken(nowMs);
    if (native && expectedGen === generation) {
      await applyGrantedToken(native.token, native.source, {
        userDisplayName: native.userDisplayName,
        userEmail: native.userEmail,
        expectedGen,
        db,
      });
      return currentState;
    }

    if (expectedGen === generation) {
      setState({ hydrated: true });
    }
    return currentState;
  })().finally(() => {
    hydratePromise = null;
  });

  return hydratePromise;
}

/**
 * Multi-tier silent token renewal (never triggers an interactive popup):
 * 1. Cached valid token in IndexedDB (2-min safety margin)
 * 2. Wave 3 Native iPadOS Bridge (`window.eqaaNative.getDriveAccessToken`)
 * 3. Optional PC Bridge Broker (`POST <bridgeUrl>/v1/drive/token`)
 * 4. GIS silent token refresh (`prompt: ''`)
 */
export async function refreshDriveAccessTokenSilently(options?: {
  skipCache?: boolean;
  skipGis?: boolean;
}): Promise<DriveToken | null> {
  if (renewPromise) return renewPromise;
  const expectedGen = generation;

  renewPromise = (async () => {
    const db = await getDb();
    const nowMs = deps.now();

    // Tier 1: cached valid token
    if (!options?.skipCache) {
      const memToken = getActiveDriveToken();
      if (memToken) return memToken;
      const cached = db ? await db.getDriveAuthSession().catch(() => undefined) : undefined;
      if (cached && isTokenUsable(cached.expiresAt, nowMs) && expectedGen === generation) {
        abortController?.abort();
        abortController = new AbortController();
        setState({
          status: 'connected',
          accessToken: cached.accessToken,
          expiresAt: cached.expiresAt,
          userDisplayName: cached.userDisplayName,
          userEmail: cached.userEmail,
          connectedAt: cached.connectedAt,
          source: cached.source,
          hydrated: true,
          error: null,
        });
        scheduleExpiryCheck(cached.expiresAt);
        return { value: cached.accessToken, expiresAt: cached.expiresAt };
      }
    }

    // Tier 2: Wave 3 Native iPadOS Bridge
    const native = await tryNativeToken(deps.now());
    if (native && expectedGen === generation) {
      const applied = await applyGrantedToken(native.token, native.source, {
        userDisplayName: native.userDisplayName,
        userEmail: native.userEmail,
        expectedGen,
        db,
      });
      return applied ? native.token : null;
    }

    // Tier 3: Optional PC Bridge Broker (fail-soft on 404/405/offline)
    const broker = await tryBridgeBrokerToken(deps.now(), db);
    if (broker && expectedGen === generation) {
      const applied = await applyGrantedToken(broker.token, broker.source, {
        userDisplayName: broker.userDisplayName,
        userEmail: broker.userEmail,
        expectedGen,
        db,
      });
      return applied ? broker.token : null;
    }

    // Tier 4: GIS silent refresh (only if user previously connected so we never surprise new users)
    const hasExistingAccount = Boolean(currentState.connectedAt || currentState.userEmail || currentState.userDisplayName);
    if (!options?.skipGis && hasExistingAccount) {
      const silent = await tryGisSilentToken();
      if (silent && expectedGen === generation) {
        const applied = await applyGrantedToken(silent.token, silent.source, {
          expectedGen,
          db,
        });
        return applied ? silent.token : null;
      }
    }

    if (expectedGen === generation) {
      clearExpiryTimer();
      abortController?.abort();
      abortController = null;
      setState({
        status: hasExistingAccount ? 'needs_reconnect' : 'disconnected',
        accessToken: null,
        error: null,
      });
    }
    return null;
  })().finally(() => {
    renewPromise = null;
  });

  return renewPromise;
}

/**
 * Interactive user-initiated Google Drive connect / reconnect.
 * Tries silent tiers first (native -> bridge -> GIS prompt:'') before falling back
 * to interactive GIS (`prompt: 'select_account'`).
 */
export async function connectGoogleDriveInteractive(options?: {
  forceAccountPicker?: boolean;
}): Promise<DriveToken | null> {
  if (currentState.status === 'connecting') return null;
  const expectedGen = ++generation;
  setState({ status: 'connecting', error: null });

  try {
    const db = await getDb();

    if (!options?.forceAccountPicker) {
      const native = await tryNativeToken(deps.now());
      if (native && expectedGen === generation) {
        const ok = await applyGrantedToken(native.token, native.source, {
          userDisplayName: native.userDisplayName,
          userEmail: native.userEmail,
          resolveRoot: true,
          expectedGen,
          db,
        });
        return ok ? native.token : null;
      }

      const broker = await tryBridgeBrokerToken(deps.now(), db);
      if (broker && expectedGen === generation) {
        const ok = await applyGrantedToken(broker.token, broker.source, {
          userDisplayName: broker.userDisplayName,
          userEmail: broker.userEmail,
          resolveRoot: true,
          expectedGen,
          db,
        });
        return ok ? broker.token : null;
      }
    }

    const wasReady = currentState.gisReady;
    if (!wasReady) {
      setState({ gisLoading: true });
      try {
        await deps.loadGis();
        if (expectedGen !== generation) return null;
        setState({ gisReady: true, gisLoading: false });
      } catch (failure) {
        if (expectedGen !== generation) return null;
        setState({
          gisLoading: false,
          status: currentState.connectedAt ? 'needs_reconnect' : 'disconnected',
          error: failure instanceof Error ? failure.message : 'تعذّر تحميل تسجيل الدخول إلى Google.',
        });
        return null;
      }
    }

    let token: DriveToken | null = null;
    if (!options?.forceAccountPicker && (currentState.userEmail || currentState.connectedAt)) {
      try {
        token = await deps.requestGisToken(12_000, { prompt: '' });
      } catch {
        token = null;
      }
    }

    if (!token) {
      try {
        token = await deps.requestGisToken(undefined, { prompt: 'select_account' });
      } catch (failure) {
        if (expectedGen !== generation) return null;
        const msg = !wasReady
          ? 'تم تجهيز Google Drive — اضغط مرة أخرى للمتابعة إذا حظر المتصفح النافذة المنبثقة.'
          : failure instanceof Error
            ? failure.message
            : 'تعذّر الاتصال بـ Google Drive. حاول مرة أخرى.';
        setState({
          status: currentState.connectedAt ? 'needs_reconnect' : 'disconnected',
          accessToken: null,
          error: msg,
        });
        return null;
      }
    }

    if (expectedGen !== generation) return null;
    const ok = await applyGrantedToken(token, 'gis', {
      resolveRoot: true,
      expectedGen,
      db,
    });
    return ok ? token : null;
  } catch (failure) {
    if (expectedGen !== generation) return null;
    setState({
      status: currentState.connectedAt ? 'needs_reconnect' : 'disconnected',
      accessToken: null,
      error: failure instanceof Error ? failure.message : 'تعذّر إتمام الاتصال بـ Google Drive.',
    });
    return null;
  }
}

export async function markDriveTokenExpired(): Promise<void> {
  if (currentState.status === 'disconnected') return;
  clearExpiryTimer();
  abortController?.abort();
  abortController = null;
  const hasAccount = Boolean(currentState.connectedAt || currentState.userEmail || currentState.userDisplayName);
  setState({
    status: hasAccount ? 'needs_reconnect' : 'disconnected',
    accessToken: null,
  });
  const db = await getDb();
  if (db && hasAccount) {
    await persistSession({
      accessToken: '',
      expiresAt: 0,
      userDisplayName: currentState.userDisplayName,
      userEmail: currentState.userEmail,
      connectedAt: currentState.connectedAt ?? deps.now(),
      source: currentState.source ?? 'gis',
    }, db);
  }
}

export function setGoogleDriveAuthError(message: string | null) {
  setState({ error: message });
}

export async function disconnectGoogleDrive(): Promise<void> {
  generation++;
  clearExpiryTimer();
  abortController?.abort();
  abortController = null;
  const db = await getDb();
  if (db) {
    await db.clearDriveAuthSession().catch(() => {});
  }
  setState({
    status: 'disconnected',
    accessToken: null,
    expiresAt: null,
    userDisplayName: '',
    userEmail: '',
    connectedAt: null,
    source: null,
    error: null,
  });
}

export function useGoogleDriveAuth(): GoogleDriveAuthState {
  return useSyncExternalStore(
    subscribeGoogleDriveAuth,
    getGoogleDriveAuthState,
    getGoogleDriveAuthState,
  );
}

/** Test-only helper to isolate module state and inject fake dependencies. */
export function __configureGoogleDriveAuthForTests(
  overrides: DriveAuthDeps = {},
  options: { resetState?: boolean; db?: AnkiDb | null } = {},
) {
  generation++;
  clearExpiryTimer();
  abortController?.abort();
  abortController = null;
  hydratePromise = null;
  renewPromise = null;
  deps = { ...defaultDeps(), ...overrides };
  if (options.db !== undefined) {
    activeDb = options.db;
    ownedDb = false;
  } else {
    activeDb = null;
    ownedDb = false;
  }
  if (options.resetState !== false) {
    currentState = makeInitialState();
    emit();
  }
}
