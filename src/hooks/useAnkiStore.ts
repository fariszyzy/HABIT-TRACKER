import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ANKI_AMBOSS_SETTINGS, DEFAULT_ANKI_CONFIG, normalizeAnkiFlag,
  type AmbossConnectionStatus, type AmbossDefinition, type AmbossMeta, type AnkiAmbossCredential, type AnkiAmbossSettings,
  type AnkiBridgeConfig, type AnkiBridgeLifecycle, type AnkiEase, type AnkiFlag, type AnkiReviewCard, type AnkiSyncSnapshot, type CardSuspendEvent, type LocalMedia,
  type ConflictResolutionChoice, type NoteEditEvent, type QueuedEvent,
} from '../types/anki';
import { toLocalDateKey } from '../utils/habitEngine';
import { inferSpecialtyFromDeck, validateAnkiBridgeUrl } from '../lib/ankiCloze';
import {
  BridgeError, createBridgeReadiness, downloadAnkiSnapshot, readBridgeDecks, requestAnkiWebSync, triggerBridgeDriveIngest,
  watchAnkiWebSync, WRONG_ANKI_PROFILE, type BridgeDecks,
} from '../lib/ankiConnect';
import { DEFAULT_PROFILE_SETTINGS, openAnkiDb, type AnkiDb, type CollectionMeta, type LocalAnkiProfile, type ProfileSettings } from '../lib/ankiDb';
import {
  areTagSetsEqual,
  BLOB_SRC_RE,
  composeFieldHtml,
  editorValueToFieldText,
  fieldTextToEditorValue,
  isSafeComposedFieldEdit,
  normalizeAnkiTags,
  sanitizeAnkiFieldHtml,
  splitFieldHtml,
} from '../lib/ankiFieldHtml';
import { AnkiDrive, backupPending, DriveError } from '../lib/ankiDrive';
import {
  attachGoogleDriveAuthDb,
  connectGoogleDriveInteractive,
  disconnectGoogleDrive,
  getActiveDriveToken,
  getGoogleDriveAbortSignal,
  hydrateGoogleDriveAuth,
  markDriveTokenExpired,
  prepareGoogleIdentity,
  setGoogleDriveAuthError,
  useGoogleDriveAuth,
} from '../lib/googleDriveAuth';
import { downloadExport, emergencyExport } from '../lib/ankiExport';
import { cacheSnapshotMedia, mediaRef, ownMediaName, prepareSvgAttachment } from '../lib/ankiMedia';
import { acknowledgePendingResolutions, synchronize } from '../lib/ankiSync';
import { maxDuration, previewRatingIntervals, provisionalReview } from '../lib/ankiSchedule';
import {
  appendAmbossDefinitionToFieldHtml,
  extractAmbossCredentialFromModels,
  isAmbossTermSavedInNote,
  parseAmbossSnippet,
  selectAmbossSaveTargetField,
} from '../lib/ankiAmboss';
import {
  clearAmbossCache,
  exportAmbossDefinitionCache,
  getAmbossDefinitionCacheCount,
  hydrateAmbossDefinitionCache,
} from '../lib/ankiAmbossClient';
import { cardContent } from '../lib/ankiRender';
import {
  applyDryRunAnswer,
  applyDryRunPreference,
  applyDryRunSuspend,
  applyDryRunUndo,
  autoReconnectBridge,
  buildReviewCards,
  CardContentCache,
  connectBridgeSession,
  createDryRunState,
  DRY_RUN_WRITE_BLOCKED_NOTICE,
  dryRunProfileView,
  shouldApplyAutoReconnect,
  type DryRunState,
} from '../lib/ankiStoreHelpers';
import type { PreviewState } from '../lib/ankiPreview';

const PREVIEW_WRITE_DISABLED_NOTICE = 'وضع المعاينة نشط — لن يتم إرسال أي بيانات إلى الحاسوب أو Google Drive.';

const legacyKeys = {
  config: 'iqa_anki_bridge_config_v1',
  flags: 'iqa_anki_flagged_cards_v1',
  links: 'iqa_anki_card_lecture_links_v1',
  specialties: 'iqa_anki_deck_specialty_map_v1',
  log: 'iqa_anki_daily_progress_v1',
};

function legacyRecord<T>(key: string): Partial<T> {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}; }
  catch { return {}; }
}

function removeLegacy(...keys: string[]) {
  try { for (const key of keys) localStorage.removeItem(key); }
  catch { /* Third-party embedding may deny access to legacy storage. */ }
}

const unavailable = 'تعذّر الحفظ على هذا الجهاز.';
const message = (error: unknown) => error instanceof Error && error.name !== 'QuotaExceededError' &&
  error.name !== 'UnknownError' ? error.message : unavailable;
const operationId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export function resolveChainedEditTags(
  noteTags: readonly string[] | undefined,
  activeOld: Pick<NoteEditEvent, 'tags'> | undefined,
  requestedTags: readonly string[] | undefined,
): {
  tagsChanged: boolean;
  finalTags: string[] | undefined;
  finalBaseTags: string[] | undefined;
} {
  const currentTags = activeOld?.tags ?? noteTags ?? [];
  const effectiveBaseTags = currentTags;
  const normalizedNextTags = requestedTags !== undefined ? normalizeAnkiTags(requestedTags) : undefined;
  const tagsChanged = normalizedNextTags !== undefined && !areTagSetsEqual(normalizedNextTags, currentTags);
  const keepOldTags = normalizedNextTags === undefined && activeOld?.tags !== undefined;
  const finalTags = normalizedNextTags ?? (keepOldTags ? [...activeOld!.tags!] : undefined);
  const finalBaseTags = finalTags !== undefined ? normalizeAnkiTags(effectiveBaseTags) : undefined;
  return { tagsChanged, finalTags, finalBaseTags };
}

export { buildNoteConflictReplacement } from '../lib/ankiConflicts';

export function useAnkiStore(bridgeViewScope?: string) {
  const [db, setDb] = useState<AnkiDb>();
  const [config, setConfig] = useState(DEFAULT_ANKI_CONFIG);
  const [hasSavedToken, setHasSavedToken] = useState(false);
  const [bridgeNotice, setBridgeNotice] = useState<string>();
  const [bridgeHealth, setBridgeHealth] = useState<AnkiBridgeLifecycle>();
  const [bridgeStarting, setBridgeStarting] = useState(false);
  const [ankiWebBusy, setAnkiWebBusy] = useState(false);
  const [ankiWebUnsupported, setAnkiWebUnsupported] = useState(false);
  const [ankiWebNotice, setAnkiWebNotice] = useState<string>();
  const [desktopCommit, setDesktopCommit] = useState<{ collectionId: string }>();
  const [profiles, setProfiles] = useState<CollectionMeta[]>([]);
  const [profile, setProfile] = useState<LocalAnkiProfile>();
  const [queue, setQueue] = useState({ pending: 0, backedUp: 0 });
  const [profileQueue, setProfileQueue] = useState<QueuedEvent[]>([]);
  const [pendingProfiles, setPendingProfiles] = useState<string[]>([]);
  const [status, setStatus] = useState<AnkiSyncSnapshot['status']>('idle');
  const [error, setError] = useState<string | null>(null);
  const [listing, setListing] = useState<BridgeDecks>();
  const [progress, setProgress] = useState<{ loaded: number; total: number; media?: boolean }>();
  const [mediaUsage, setMediaUsage] = useState({ files: 0, bytes: 0 });
  const [mediaMessage, setMediaMessage] = useState<string>();
  const [mediaRevision, setMediaRevision] = useState(0);
  const driveAuth = useGoogleDriveAuth();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveLocalError, setDriveLocalError] = useState<string>();
  const [now, setNow] = useState(() => new Date());
  const [previewState, setPreviewState] = useState<PreviewState>();
  const [previewNotice, setPreviewNotice] = useState<string>();
  const [dryRunState, setDryRunState] = useState<DryRunState>();
  const [dryRunNotice, setDryRunNotice] = useState<string>();
  const [ambossSettings, setAmbossSettings] = useState<AnkiAmbossSettings>(DEFAULT_ANKI_AMBOSS_SETTINGS);
  const [ambossCredential, setAmbossCredential] = useState<AnkiAmbossCredential | undefined>(undefined);
  const [ambossHasTemplateSnippet, setAmbossHasTemplateSnippet] = useState(false);
  const [ambossHasManualSnippet, setAmbossHasManualSnippet] = useState(false);
  const [ambossStatus, setAmbossStatus] = useState<AmbossConnectionStatus>('disabled');
  const [ambossCacheCount, setAmbossCacheCount] = useState(0);
  const ambossGenRef = useRef(0);
  const ambossSaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const prevAmbossProfileRef = useRef<string | undefined>(undefined);
  const previewFactory = useRef<typeof import('../lib/ankiPreview') | undefined>(undefined);
  const previewMode = Boolean(previewState);
  const dryRunMode = Boolean(dryRunState);
  const driveConnected = !previewMode && driveAuth.status === 'connected' && Boolean(driveAuth.accessToken);
  const driveReady = driveAuth.gisReady;
  const driveLoading = driveAuth.gisLoading;
  const driveConnecting = driveAuth.status === 'connecting';
  const driveError = previewMode ? undefined : (driveLocalError ?? driveAuth.error ?? undefined);
  const previewModeRef = useRef(previewMode);
  previewModeRef.current = previewMode;
  const dryRunModeRef = useRef(dryRunMode);
  dryRunModeRef.current = dryRunMode;
  const profileRef = useRef<LocalAnkiProfile | undefined>(profile);
  profileRef.current = profile;
  const contentCache = useRef(new CardContentCache());
  const tabId = useRef(operationId());
  const channelRef = useRef<BroadcastChannel | undefined>(undefined);
  const prefSeqRef = useRef(new Map<string, number>());
  const autoReconnectAttempted = useRef(false);
  const bridgeGenRef = useRef(0);
  const bridge = useRef<{ url: string; token: string; listing: BridgeDecks } | undefined>(undefined);
  const busy = useRef(false);
  const bridgeWork = useRef<AbortController | undefined>(undefined);
  const passiveBridgeProbe = useRef<AbortController | undefined>(undefined);
  const cancelBridgeWork = useCallback(() => {
    bridgeWork.current?.abort();
    passiveBridgeProbe.current?.abort();
  }, []);
  const backupWork = useRef<AbortController | undefined>(undefined);
  const backupEpoch = useRef(0);
  const previewEntering = useRef(false);
  const cancelDriveBackup = useCallback(() => {
    backupEpoch.current++;
    backupWork.current?.abort();
  }, []);
  useEffect(() => cancelDriveBackup, [cancelDriveBackup]);
  const refreshVersion = useRef(0);

  const broadcastChanged = useCallback(() => {
    const payload = { type: 'changed', sender: tabId.current };
    if (channelRef.current) {
      try {
        channelRef.current.postMessage(payload);
        return;
      } catch { /* Recreate below if channel closed. */ }
    }
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('habit-tracker-anki');
      channel.postMessage(payload);
      channel.close();
    }
  }, []);

  const refresh = useCallback(async (local: AnkiDb) => {
    const version = ++refreshVersion.current;
    const [connection, all, token] = await Promise.all([local.connection(), local.profiles(), local.savedBridgeToken()]);
    const selected = all.selected;
    const [next, rows, usage] = await Promise.all([
      selected ? local.readProfile(selected) : undefined, local.queue(), local.libraryUsage(),
    ]);
    if (version !== refreshVersion.current) return undefined;
    setConfig(connection);
    setHasSavedToken(Boolean(token.trim()));
    setProfiles(all.profiles);
    setProfile(next);
    setMediaUsage(usage);
    const pending = [...new Set(rows.filter(row => row.status === 'pending').map(row => row.event.profileId))].sort();
    setPendingProfiles(previous => previous.length === pending.length &&
      previous.every((id, index) => id === pending[index]) ? previous : pending);
    setQueue({
      pending: rows.filter(row => row.status === 'pending').length,
      backedUp: rows.filter(row => row.status === 'backed-up-awaiting-merge').length,
    });
    setProfileQueue(rows.filter(row => row.event.profileId === selected));
    return { connection, hasToken: Boolean(token.trim()) };
  }, []);

  useEffect(() => {
    let canceled = false;
    let local: AnkiDb | undefined;
    const refreshLocal = () => {
      if (local) void refresh(local).catch(() => setError(unavailable));
      setNow(new Date());
    };
    const onChannelMessage = (event: MessageEvent) => {
      const data = event.data as { sender?: string } | undefined;
      if (data && typeof data === 'object' && data.sender === tabId.current) return;
      refreshLocal();
    };
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('habit-tracker-anki');
    channelRef.current = channel;
    channel?.addEventListener('message', onChannelMessage);
    const timer = setInterval(() => setNow(new Date()), 60_000);
    window.addEventListener('focus', refreshLocal);
    void openAnkiDb().then(async instance => {
      if (canceled) { instance.close(); return; }
      local = instance;
      const legacy = legacyRecord<AnkiBridgeConfig>(legacyKeys.config);
      if (Object.keys(legacy).length) {
        await instance.updateConnection({
          ...(typeof legacy.dailyCardGoal === 'number' ? { dailyCardGoal: Math.min(500, Math.max(10, legacy.dailyCardGoal)) } : {}),
          autoSyncOnOpen: legacy.autoSyncOnOpen === true,
        });
      }
      removeLegacy(legacyKeys.config, legacyKeys.log);
      const loaded = await refresh(instance);
      if (canceled) return;
      attachGoogleDriveAuthDb(instance);
      void hydrateGoogleDriveAuth(instance);
      setDb(instance);
      if (loaded?.hasToken && !autoReconnectAttempted.current && navigator.onLine && !document.hidden &&
          !previewModeRef.current && !dryRunModeRef.current && !bridge.current) {
        autoReconnectAttempted.current = true;
        const gen = ++bridgeGenRef.current;
        const probe = new AbortController();
        passiveBridgeProbe.current = probe;
        void autoReconnectBridge(instance, loaded.connection, (url, token) => readBridgeDecks(url, token, {
          signal: probe.signal,
          onHealth: health => { if (bridgeGenRef.current === gen) setBridgeHealth(health); },
        }), {
          canClearToken: () => !canceled && !probe.signal.aborted && !previewModeRef.current &&
            !dryRunModeRef.current && bridgeGenRef.current === gen,
        }).then(result => {
          if (probe.signal.aborted) return;
          if (!shouldApplyAutoReconnect({
            canceled,
            previewMode: previewModeRef.current,
            dryRunMode: dryRunModeRef.current,
            currentGen: bridgeGenRef.current,
            requestGen: gen,
            hasActiveBridge: Boolean(bridge.current),
          })) return;
          if (result.status === 'connected') {
            bridge.current = { url: result.url, token: result.token, listing: result.listing };
            setListing(result.listing);
            setStatus('connected');
            setBridgeNotice(undefined);
            setHasSavedToken(true);
          } else if (result.status === 'unauthorized') {
            if (result.cleared) {
              setHasSavedToken(false);
              setBridgeNotice(result.message);
              setStatus('idle');
            }
          } else if (result.status === 'offline') {
            setHasSavedToken(true);
            setBridgeNotice(result.message);
            setStatus('idle');
          }
        }).catch(() => { /* Keep cached cards and saved token intact. */ }).finally(() => {
          if (passiveBridgeProbe.current === probe) passiveBridgeProbe.current = undefined;
        });
      }
    }).catch(() => { if (!canceled) setError(unavailable); });
    return () => {
      canceled = true;
      local?.close();
      channel?.removeEventListener('message', onChannelMessage);
      channel?.close();
      if (channelRef.current === channel) channelRef.current = undefined;
      window.removeEventListener('focus', refreshLocal);
      clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    const onVisibilityChange = () => { if (document.hidden) cancelBridgeWork(); };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      cancelBridgeWork();
    };
  }, [bridgeViewScope, cancelBridgeWork]);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  const update = useCallback(async (action: (local: AnkiDb) => Promise<void>) => {
    if (!db) throw new Error(unavailable);
    if (dryRunModeRef.current) {
      setDryRunNotice(DRY_RUN_WRITE_BLOCKED_NOTICE);
      return;
    }
    await action(db);
    broadcastChanged();
    await refresh(db);
  }, [db, refresh, broadcastChanged]);

  const cancelAmbossCachePersist = useCallback(() => {
    if (ambossSaveTimerRef.current !== undefined) {
      clearTimeout(ambossSaveTimerRef.current);
      ambossSaveTimerRef.current = undefined;
    }
  }, []);

  useEffect(() => cancelAmbossCachePersist, [cancelAmbossCachePersist]);

  const enterPreviewMode = useCallback(async () => {
    if (previewEntering.current) return;
    previewEntering.current = true;
    cancelDriveBackup();
    cancelBridgeWork();
    let mod: typeof import('../lib/ankiPreview');
    try {
      mod = previewFactory.current ?? await import('../lib/ankiPreview');
    } finally {
      previewEntering.current = false;
    }
    previewFactory.current = mod;
    bridgeGenRef.current++;
    ambossGenRef.current++;
    cancelAmbossCachePersist();
    clearAmbossCache();
    setAmbossCredential(undefined);
    setAmbossCacheCount(0);
    setAmbossStatus('disabled');
    dryRunModeRef.current = false;
    setDryRunState(undefined);
    setDryRunNotice(undefined);
    setPreviewNotice(undefined);
    setError(null);
    previewModeRef.current = true;
    setPreviewState(mod.createPreviewState());
  }, [cancelAmbossCachePersist, cancelBridgeWork, cancelDriveBackup]);

  const exitPreviewMode = useCallback(() => {
    previewModeRef.current = false;
    ambossGenRef.current++;
    cancelAmbossCachePersist();
    clearAmbossCache();
    setAmbossCacheCount(0);
    setPreviewState(undefined);
    setPreviewNotice(undefined);
    setError(null);
  }, [cancelAmbossCachePersist]);

  const enterDryRunMode = useCallback(() => {
    if (previewEntering.current || previewModeRef.current || !profileRef.current) return;
    dryRunModeRef.current = true;
    cancelDriveBackup();
    cancelBridgeWork();
    bridgeGenRef.current++;
    cancelAmbossCachePersist();
    // Dry-Run keeps already-loaded AMBOSS credential and warm cache read-only in memory.
    setDryRunNotice(undefined);
    setError(null);
    setDryRunState(createDryRunState(profileRef.current, config));
  }, [config, cancelAmbossCachePersist, cancelBridgeWork, cancelDriveBackup]);

  const exitDryRunMode = useCallback(() => {
    dryRunModeRef.current = false;
    cancelAmbossCachePersist();
    setDryRunState(undefined);
    setDryRunNotice(undefined);
    setError(null);
  }, [cancelAmbossCachePersist]);

  const clearDryRunNotice = useCallback(() => {
    setDryRunNotice(undefined);
  }, []);

  const notifyDryRunBlocked = useCallback(() => {
    setDryRunNotice(DRY_RUN_WRITE_BLOCKED_NOTICE);
  }, []);

  useEffect(() => {
    if (!dryRunState) return;
    if (!profile || (profile.meta?.profileId ?? '') !== dryRunState.profileId) {
      dryRunModeRef.current = false;
      setDryRunState(undefined);
      setDryRunNotice(undefined);
    }
  }, [dryRunState, profile]);

  const triggerPreviewConflict = useCallback((): string | undefined => {
    if (!previewState || !previewFactory.current) return undefined;
    const existing = previewState.queue.find(row => row.status === 'conflict');
    if (existing) return existing.event.id;
    const conflict = previewFactory.current.createPreviewConflict(previewState.profile.notes);
    setPreviewState(current => current ? { ...current, queue: [...current.queue, conflict] } : current);
    return conflict.event.id;
  }, [previewState]);

  const notifyPreviewDisabled = useCallback(() => {
    setPreviewNotice(PREVIEW_WRITE_DISABLED_NOTICE);
  }, []);

  const updatePreviewProfile = useCallback(async (action: (state: PreviewState) => PreviewState) => {
    setPreviewState(current => current ? action(current) : current);
  }, []);

  const clearBridgeSession = () => {
    bridgeGenRef.current++;
    bridge.current = undefined;
    setListing(undefined);
    setStatus('idle');
    setBridgeNotice(undefined);
    setBridgeHealth(undefined);
    setAnkiWebUnsupported(false);
    setAnkiWebNotice(undefined);
    setDesktopCommit(undefined);
  };

  const disconnectBridge = () => {
    if (previewModeRef.current || dryRunModeRef.current) return;
    cancelBridgeWork();
    clearBridgeSession();
  };

  const dryRunMatchesProfile = Boolean(dryRunState && profile && (profile.meta?.profileId ?? '') === dryRunState.profileId);
  const activeDryRunState = dryRunMatchesProfile ? dryRunState : undefined;
  const activeConfig = previewState ? previewState.config : activeDryRunState ? activeDryRunState.config : config;
  const activeProfiles = previewState ? previewState.profiles : profiles;
  const activeProfile = previewState
    ? previewState.profile
    : activeDryRunState && profile ? dryRunProfileView(profile, activeDryRunState) : profile;
  const activeListing = previewState ? previewState.listing : listing;
  const activeProfileQueue = previewState ? previewState.queue : activeDryRunState ? activeDryRunState.queue : profileQueue;
  const activeQueue = useMemo(() => previewState ? {
    pending: previewState.queue.filter(row => row.status === 'pending').length,
    backedUp: previewState.queue.filter(row => row.status === 'backed-up-awaiting-merge').length,
  } : queue, [previewState, queue]);
  const activeMediaUsage = useMemo(() => {
    if (!previewState) return mediaUsage;
    let bytes = 0;
    for (const blob of previewState.media.values()) bytes += blob.size;
    return { files: previewState.media.size, bytes };
  }, [previewState, mediaUsage]);
  const activeStatus: AnkiSyncSnapshot['status'] = previewState ? 'connected' : status;
  const activeError = previewState ? null : error;
  const activeMediaMessage = previewState ? previewNotice : mediaMessage;

  const profileId = activeProfile?.meta?.profileId;
  const collectionId = activeProfile?.meta?.collectionId;
  const settings = activeProfile?.settings ?? DEFAULT_PROFILE_SETTINGS;
  const realProfileId = profile?.meta?.profileId;

  useEffect(() => {
    if (prevAmbossProfileRef.current && prevAmbossProfileRef.current !== realProfileId) {
      ambossGenRef.current++;
      cancelAmbossCachePersist();
      clearAmbossCache(prevAmbossProfileRef.current);
      setAmbossCacheCount(0);
    }
    prevAmbossProfileRef.current = realProfileId;
  }, [realProfileId, cancelAmbossCachePersist]);

  useEffect(() => {
    // Hard zero-read invariant: NEVER read stored AMBOSS credentials or cache in UI Preview Mode.
    // Dry-Run allows read-only credential + warm cache reads with ZERO IndexedDB writes.
    if (previewMode || !db || !realProfileId) {
      ambossGenRef.current++;
      cancelAmbossCachePersist();
      clearAmbossCache();
      setAmbossCredential(undefined);
      setAmbossCacheCount(0);
      setAmbossStatus('disabled');
      if (previewMode) {
        setAmbossHasManualSnippet(false);
        setAmbossHasTemplateSnippet(false);
      }
      return;
    }

    const gen = ++ambossGenRef.current;
    let canceled = false;

    void (async () => {
      const [nextSettings, warmCache] = await Promise.all([
        db.getAmbossSettings(realProfileId),
        db.getAmbossDefinitionCache(realProfileId),
      ]);
      if (canceled || gen !== ambossGenRef.current || previewModeRef.current) return;
      hydrateAmbossDefinitionCache(realProfileId, warmCache);
      setAmbossCacheCount(getAmbossDefinitionCacheCount(realProfileId));
      setAmbossSettings(nextSettings);

      const [manualCred, models] = await Promise.all([
        db.getAmbossCredential(realProfileId),
        nextSettings.enabled ? db.readModels(realProfileId) : Promise.resolve([]),
      ]);
      if (canceled || gen !== ambossGenRef.current || previewModeRef.current) return;

      const templateCred = nextSettings.enabled
        ? extractAmbossCredentialFromModels(models)
        : (profileRef.current?.meta?.profileId === realProfileId
          ? extractAmbossCredentialFromModels([...profileRef.current.models.values()])
          : undefined);

      setAmbossHasManualSnippet(Boolean(manualCred));
      setAmbossHasTemplateSnippet(Boolean(templateCred));

      if (!nextSettings.enabled) {
        setAmbossCredential(undefined);
        setAmbossStatus('disabled');
        return;
      }

      const activeCred = manualCred ?? templateCred;
      setAmbossCredential(prev => (
        prev && activeCred &&
        prev.anonId === activeCred.anonId &&
        prev.userId === activeCred.userId &&
        prev.token === activeCred.token &&
        prev.source === activeCred.source
      ) ? prev : activeCred);
      setAmbossStatus(activeCred ? 'ready' : 'no_credential');
    })().catch(() => {
      if (!canceled && gen === ambossGenRef.current) {
        setAmbossCredential(undefined);
        setAmbossStatus('error');
      }
    });

    return () => {
      canceled = true;
    };
  }, [db, realProfileId, previewMode, profile?.models, cancelAmbossCachePersist]);

  const scheduleAmbossDefinitionCachePersist = useCallback((targetProfileId: string) => {
    if (!db || !targetProfileId || previewModeRef.current || dryRunModeRef.current) return;
    setAmbossCacheCount(getAmbossDefinitionCacheCount(targetProfileId));
    if (ambossSaveTimerRef.current !== undefined) {
      clearTimeout(ambossSaveTimerRef.current);
    }
    const gen = ambossGenRef.current;
    ambossSaveTimerRef.current = setTimeout(() => {
      ambossSaveTimerRef.current = undefined;
      if (
        gen !== ambossGenRef.current ||
        targetProfileId !== profileRef.current?.meta?.profileId ||
        previewModeRef.current ||
        dryRunModeRef.current
      ) {
        return;
      }
      const snapshot = exportAmbossDefinitionCache(targetProfileId);
      void db.saveAmbossDefinitionCache(targetProfileId, snapshot).catch(() => {});
    }, 900);
  }, [db]);

  const updateAmbossSettings = useCallback(async (changes: Partial<AnkiAmbossSettings>) => {
    if (previewModeRef.current) {
      notifyPreviewDisabled();
      return;
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return;
    }
    if (!db || !realProfileId) throw new Error(unavailable);
    const gen = ++ambossGenRef.current;
    const saved = await db.saveAmbossSettings(realProfileId, changes);
    if (gen !== ambossGenRef.current || previewModeRef.current || dryRunModeRef.current) return;
    setAmbossSettings(saved);
    if (!saved.enabled) {
      cancelAmbossCachePersist();
      setAmbossCredential(undefined);
      setAmbossStatus('disabled');
      return;
    }
    const [manualCred, models] = await Promise.all([
      db.getAmbossCredential(realProfileId),
      db.readModels(realProfileId),
    ]);
    if (gen !== ambossGenRef.current || previewModeRef.current || dryRunModeRef.current) return;
    const templateCred = extractAmbossCredentialFromModels(models);
    setAmbossHasManualSnippet(Boolean(manualCred));
    setAmbossHasTemplateSnippet(Boolean(templateCred));
    const activeCred = manualCred ?? templateCred;
    setAmbossCredential(activeCred);
    setAmbossStatus(activeCred ? 'ready' : 'no_credential');
  }, [db, realProfileId, notifyPreviewDisabled, notifyDryRunBlocked, cancelAmbossCachePersist]);

  const saveManualAmbossSnippet = useCallback(async (raw: string): Promise<{ ok: boolean; reason?: string }> => {
    if (previewModeRef.current) {
      notifyPreviewDisabled();
      return { ok: false, reason: PREVIEW_WRITE_DISABLED_NOTICE };
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return { ok: false, reason: DRY_RUN_WRITE_BLOCKED_NOTICE };
    }
    if (!db || !realProfileId) return { ok: false, reason: unavailable };
    const parsed = parseAmbossSnippet(raw, 'manual');
    if (!parsed.ok) return { ok: false, reason: parsed.reason };
    const gen = ++ambossGenRef.current;
    cancelAmbossCachePersist();
    clearAmbossCache(realProfileId);
    setAmbossCacheCount(0);
    await db.saveAmbossCredential(realProfileId, parsed.credential);
    await db.clearAmbossDefinitionCache(realProfileId);
    cancelAmbossCachePersist();
    clearAmbossCache(realProfileId);
    setAmbossCacheCount(0);
    if (gen !== ambossGenRef.current || previewModeRef.current || dryRunModeRef.current) {
      return { ok: true };
    }
    setAmbossHasManualSnippet(true);
    if (ambossSettings.enabled) {
      setAmbossCredential(parsed.credential);
      setAmbossStatus('ready');
    }
    return { ok: true };
  }, [db, realProfileId, ambossSettings.enabled, notifyPreviewDisabled, notifyDryRunBlocked, cancelAmbossCachePersist]);

  const clearManualAmbossCredential = useCallback(async () => {
    if (previewModeRef.current) {
      notifyPreviewDisabled();
      return;
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return;
    }
    if (!db || !realProfileId) throw new Error(unavailable);
    const gen = ++ambossGenRef.current;
    cancelAmbossCachePersist();
    clearAmbossCache(realProfileId);
    setAmbossCacheCount(0);
    await db.clearAmbossCredential(realProfileId);
    cancelAmbossCachePersist();
    clearAmbossCache(realProfileId);
    setAmbossCacheCount(0);
    if (gen !== ambossGenRef.current || previewModeRef.current || dryRunModeRef.current) return;
    setAmbossHasManualSnippet(false);
    if (!ambossSettings.enabled) {
      setAmbossCredential(undefined);
      setAmbossStatus('disabled');
      return;
    }
    const models = await db.readModels(realProfileId);
    if (gen !== ambossGenRef.current || previewModeRef.current || dryRunModeRef.current) return;
    const templateCred = extractAmbossCredentialFromModels(models);
    setAmbossHasTemplateSnippet(Boolean(templateCred));
    setAmbossCredential(templateCred);
    setAmbossStatus(templateCred ? 'ready' : 'no_credential');
  }, [db, realProfileId, ambossSettings.enabled, notifyPreviewDisabled, notifyDryRunBlocked, cancelAmbossCachePersist]);

  const clearAmbossDefinitionCache = useCallback(async () => {
    if (previewModeRef.current) {
      notifyPreviewDisabled();
      return;
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return;
    }
    if (!db || !realProfileId) throw new Error(unavailable);
    ambossGenRef.current++;
    cancelAmbossCachePersist();
    clearAmbossCache(realProfileId);
    setAmbossCacheCount(0);
    await db.clearAmbossDefinitionCache(realProfileId);
    cancelAmbossCachePersist();
    clearAmbossCache(realProfileId);
    setAmbossCacheCount(0);
  }, [db, realProfileId, notifyPreviewDisabled, notifyDryRunBlocked, cancelAmbossCachePersist]);

  const retryAmbossConnection = useCallback(async () => {
    if (previewModeRef.current) {
      notifyPreviewDisabled();
      return;
    }
    if (!db || !realProfileId) return;
    const [manualCred, models] = await Promise.all([
      db.getAmbossCredential(realProfileId),
      db.readModels(realProfileId),
    ]);
    if (previewModeRef.current) return;
    const templateCred = extractAmbossCredentialFromModels(models);
    setAmbossHasManualSnippet(Boolean(manualCred));
    setAmbossHasTemplateSnippet(Boolean(templateCred));
    const activeCred = manualCred ?? templateCred;
    setAmbossCredential(activeCred);
    if (!ambossSettings.enabled) {
      setAmbossStatus('disabled');
      return;
    }
    if (!navigator.onLine) {
      setAmbossStatus('offline');
      return;
    }
    setAmbossStatus(activeCred ? 'ready' : 'no_credential');
  }, [db, realProfileId, ambossSettings.enabled, notifyPreviewDisabled]);

  const reportAmbossStatus = useCallback((nextStatus: AmbossConnectionStatus) => {
    if (previewModeRef.current) return;
    setAmbossStatus(current => current === nextStatus ? current : nextStatus);
  }, []);

  const ambossMeta: AmbossMeta = useMemo(() => {
    if (previewMode) {
      return {
        hasTemplateSnippet: false,
        hasManualSnippet: false,
        activeSource: null,
        status: 'disabled',
        cachedDefinitionsCount: 0,
      };
    }
    const activeSource = ambossHasManualSnippet
      ? 'manual'
      : ambossHasTemplateSnippet
        ? 'template'
        : null;
    return {
      hasTemplateSnippet: ambossHasTemplateSnippet,
      hasManualSnippet: ambossHasManualSnippet,
      activeSource,
      status: !ambossSettings.enabled ? 'disabled' : (!online && ambossStatus !== 'auth_expired' ? 'offline' : ambossStatus),
      cachedDefinitionsCount: ambossCacheCount,
    };
  }, [previewMode, ambossHasManualSnippet, ambossHasTemplateSnippet, ambossSettings.enabled, ambossStatus, online, ambossCacheCount]);

  const bridgeObservation = (signal: AbortSignal) => ({
    signal,
    onHealth: (health: AnkiBridgeLifecycle) => { if (!signal.aborted) setBridgeHealth(health); },
  });

  async function prepareDesktop(session: NonNullable<typeof bridge.current>, signal: AbortSignal) {
    const readiness = createBridgeReadiness(session.url, session.token, {
      ...bridgeObservation(signal), launch: true, onStarting: setBridgeStarting,
    });
    const health = await readiness.check();
    if (health.profileId !== session.listing.profileId || health.collectionId !== session.listing.collectionId) {
      throw new BridgeError(WRONG_ANKI_PROFILE, 409, 'wrong_profile');
    }
    return { health, request: readiness.request };
  }

  async function download(
    selection: ProfileSettings, session: NonNullable<typeof bridge.current>, includeMedia: boolean, signal: AbortSignal,
    checkReady = true,
  ) {
    if (!session || !db) throw new Error('اربط جسر الحاسوب لتنزيل البطاقات.');
    setStatus('syncing');
    setMediaMessage(undefined);
    void navigator.storage?.persist?.().catch(() => {});
    const request = checkReady ? (await prepareDesktop(session, signal)).request : createBridgeReadiness(session.url, session.token, {
      ...bridgeObservation(signal), launch: true, onStarting: setBridgeStarting,
    }).request;
    const data = await downloadAnkiSnapshot(session.url, session.token, selection, session.listing.profileId, (loaded, total) => {
      setProgress({ loaded, total });
    }, signal, request);
    signal.throwIfAborted();
    if (data.collectionId !== session.listing.collectionId) throw new Error('تغيّر ملف أنكي النشط.');
    await update(async local => {
      await local.installSnapshot(data, {
        flags: legacyRecord<Record<string, boolean>>(legacyKeys.flags) as Record<string, boolean>,
        links: legacyRecord<Record<string, string>>(legacyKeys.links) as Record<string, string>,
        specialties: legacyRecord<Record<string, string>>(legacyKeys.specialties) as Record<string, string>,
      });
    });
    if (includeMedia) {
      try {
        const missing = await cacheSnapshotMedia(db, { ...session, profileId: data.profileId, signal, request }, data, (loaded, total) => {
          setProgress({ loaded, total, media: true });
        });
        if (missing) setMediaMessage('وسائط غير متاحة على الحاسوب أو تجاوزت حد الحجم: ' + missing);
      } finally {
        setMediaRevision(value => value + 1);
        if (!signal.aborted) await update(async () => {});
      }
    }
    signal.throwIfAborted();
    removeLegacy(legacyKeys.flags, legacyKeys.links, legacyKeys.specialties);
    setStatus('connected');
  }

  async function withBridge(action: (signal: AbortSignal) => Promise<void>): Promise<boolean> {
    if (busy.current || previewEntering.current || previewModeRef.current || dryRunModeRef.current || document.hidden) return false;
    busy.current = true;
    passiveBridgeProbe.current?.abort();
    const controller = new AbortController();
    bridgeWork.current = controller;
    const { signal } = controller;
    setError(null);
    setAnkiWebNotice(undefined);
    setStatus('syncing');
    try {
      await action(signal);
      return !signal.aborted;
    } catch (failure) {
      if (!signal.aborted) {
        if (failure instanceof BridgeError && (failure.code === 'anki_sync_active' || failure.code === 'bridge_busy')) {
          setAnkiWebNotice(failure.message);
          setStatus(bridge.current ? 'connected' : 'idle');
        } else {
          setError(message(failure));
          setStatus('error');
        }
      }
      return false;
    } finally {
      if (signal.aborted) setStatus(bridge.current ? 'connected' : 'idle');
      setBridgeStarting(false);
      setProgress(undefined);
      bridgeWork.current = undefined;
      busy.current = false;
    }
  }

  const connectBridge = (rawUrl: string, token: string, remember = config.rememberBridgeToken): Promise<boolean> => {
    if (previewMode) {
      notifyPreviewDisabled();
      return Promise.resolve(false);
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return Promise.resolve(false);
    }
    if (!db) return Promise.reject(new Error(unavailable));
    return withBridge(async signal => {
      clearBridgeSession();
      try {
        const result = await connectBridgeSession(db, rawUrl, token, remember, (url, key) => readBridgeDecks(url, key, {
          ...bridgeObservation(signal), launch: true, onStarting: setBridgeStarting,
        }), signal);
        signal.throwIfAborted();
        setHasSavedToken(result.hasSavedToken);
        setBridgeNotice(undefined);
        broadcastChanged();
        await refresh(db);
        signal.throwIfAborted();
        const session = { url: result.url, token: result.token, listing: result.listing };
        bridge.current = session;
        setListing(result.listing);
        setStatus('connected');
        if (config.autoSyncOnOpen) {
          const saved = profiles.find(item => item.profileId === result.listing.profileId);
          if (saved) await download(saved.selection, session, true, signal, false);
        }
      } catch (failure) {
        const remaining = await db.savedBridgeToken().catch(() => '');
        setHasSavedToken(Boolean(remaining.trim()));
        throw failure;
      }
    });
  };

  const forgetBridgeToken = async () => {
    if (previewMode) {
      notifyPreviewDisabled();
      return;
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return;
    }
    if (!db) throw new Error(unavailable);
    cancelBridgeWork();
    await db.clearBridgeToken();
    setHasSavedToken(false);
    clearBridgeSession();
    broadcastChanged();
  };

  const reconnectBridge = (): Promise<boolean> => connectBridge(config.url, '', config.rememberBridgeToken);

  const syncWithAnkiDesktop = (selection?: ProfileSettings, includeMedia = true) => {
    if (previewMode) {
      notifyPreviewDisabled();
      return Promise.resolve();
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return Promise.resolve();
    }
    if (!bridge.current) {
      setError('اربط جسر الحاسوب لتنزيل البطاقات.');
      return Promise.resolve();
    }
    const session = bridge.current;
    const previous = profiles.find(item => item.profileId === session.listing.profileId)?.selection;
    return withBridge(signal => download(selection ?? previous ?? DEFAULT_PROFILE_SETTINGS, session, includeMedia, signal));
  };

  async function monitorAnkiWeb(
    session: NonNullable<typeof bridge.current>, signal: AbortSignal, initial?: AnkiBridgeLifecycle,
  ) {
    if (signal.aborted) return;
    setAnkiWebBusy(true);
    setAnkiWebNotice(undefined);
    try {
      await watchAnkiWebSync(session.url, session.token, initial, bridgeObservation(signal));
    } catch (failure) {
      if (!signal.aborted) setAnkiWebNotice(message(failure));
    } finally {
      setAnkiWebBusy(false);
    }
  }

  const syncWithAnkiWeb = () => {
    const session = bridge.current;
    if (!session || ankiWebUnsupported) return Promise.resolve(false);
    return withBridge(async signal => {
      setAnkiWebNotice(undefined);
      try {
        const status = await requestAnkiWebSync(session.url, session.token, signal, bridgeObservation(signal).onHealth);
        signal.throwIfAborted();
        if (!status) {
          setAnkiWebUnsupported(true);
          setAnkiWebNotice('هذا الإصدار من الجسر لا يدعم المزامنة مع أنكي ويب من التطبيق. استخدم زر المزامنة في أنكي على الحاسوب.');
          return;
        }
        setBridgeHealth(current => ({ ...current, ankiweb_sync: status }));
        await monitorAnkiWeb(session, signal, { ankiweb_sync: status });
      } catch (failure) {
        if (!signal.aborted) setAnkiWebNotice(message(failure));
      } finally {
        if (!signal.aborted) setStatus('connected');
      }
    });
  };

  const syncChanges = () => {
    if (previewMode) {
      notifyPreviewDisabled();
      return Promise.resolve();
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return Promise.resolve();
    }
    return withBridge(async signal => {
      const session = bridge.current;
      if (!session || !db || !collectionId || !session.listing.syncWriteEnabled ||
          profileId !== session.listing.profileId || collectionId !== session.listing.collectionId) {
        throw new Error('اربط نفس مجموعة أنكي ونزّلها قبل المزامنة.');
      }
      const { health, request } = await prepareDesktop(session, signal);
      let committed = false;
      try {
        const result = await synchronize(db, { ...session, profileId, collectionId, signal, request,
          conflictResolutions: health.capabilities?.conflict_resolutions === true,
          paginatedConflictResolutions: health.capabilities?.paginated_conflict_resolutions === true,
        }, (loaded, total) => {
          setProgress({ loaded, total, media: true });
        }, () => {
          if (signal.aborted) return;
          committed = true;
          setDesktopCommit({ collectionId });
          // The previous health sample predates this Desktop write.
          setBridgeHealth(current => current && { ...current, ankiweb_sync: undefined });
        });
        signal.throwIfAborted();
        setBridgeNotice(result.resolutionError);
        setStatus('connected');
        if (result.resolutionError) return;
        setMediaRevision(value => value + 1);
        await update(async () => {});
        setMediaMessage('تغييرات أكّدها الحاسوب: ' + result.applied +
          (result.conflicts ? ' · تعارضات: ' + result.conflicts : '') +
          (result.tagConflicts ? ' (منها تعارض وسوم: ' + result.tagConflicts + ')' : '') +
          (result.legacy ? ' · تغييرات من نسخة سابقة محفوظة للتصدير: ' + result.legacy : '') +
          (result.missingMedia ? ' · وسائط غير متاحة: ' + result.missingMedia : ''));
      } finally {
        if (committed) await monitorAnkiWeb(session, signal);
      }
    });
  };

  const triggerDriveIngest = () => {
    if (previewMode) {
      notifyPreviewDisabled();
      return Promise.resolve();
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return Promise.resolve();
    }
    return withBridge(async signal => {
      const session = bridge.current;
      if (!session || !db || !session.listing.collectionId || !session.listing.syncWriteEnabled) {
        throw new Error('دمج نسخ Drive غير مفعّل على هذا الجسر.');
      }
      const { health, request } = await prepareDesktop(session, signal);
      const resolutionError = await acknowledgePendingResolutions(db, { ...session,
        profileId: session.listing.profileId, collectionId: session.listing.collectionId,
        signal, request, conflictResolutions: health.capabilities?.conflict_resolutions === true,
        paginatedConflictResolutions: health.capabilities?.paginated_conflict_resolutions === true,
      });
      signal.throwIfAborted();
      setBridgeNotice(resolutionError);
      if (resolutionError) {
        setStatus('connected');
        return;
      }
      const result = await triggerBridgeDriveIngest(session.url, session.token, signal);
      signal.throwIfAborted();
      if (result.drivePoller) {
        const updated = { ...session.listing, drivePoller: result.drivePoller };
        bridge.current = { ...session, listing: updated };
        setListing(updated);
      }
      setMediaMessage('اكتمل فحص ودمج نسخ Drive.');
      setStatus('connected');
    });
  };

  const backup = useCallback(async () => {
    if (previewEntering.current || previewModeRef.current) {
      notifyPreviewDisabled();
      return;
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return;
    }
    if (!db || backupWork.current) return;
    const token = getActiveDriveToken();
    if (!token) return;
    const controller = new AbortController();
    backupWork.current = controller;
    const authSignal = getGoogleDriveAbortSignal();
    const signal = authSignal ? AbortSignal.any([controller.signal, authSignal]) : controller.signal;
    const epoch = backupEpoch.current;
    const canWrite = () => epoch === backupEpoch.current && !previewEntering.current &&
      !previewModeRef.current && !dryRunModeRef.current;
    const drive = new AnkiDrive(token, signal, () => {
      if (!canWrite()) throw new DOMException('Drive backup cancelled', 'AbortError');
    });
    setDriveBusy(true);
    setDriveLocalError(undefined);
    setGoogleDriveAuthError(null);
    try {
      for (const id of pendingProfiles) await backupPending(db, drive, id);
      drive.assertActive();
      broadcastChanged();
      await refresh(db);
    } catch (failure) {
      if (!signal.aborted && canWrite()) {
        setDriveLocalError(message(failure));
        if (failure instanceof DriveError && failure.status === 401) await markDriveTokenExpired(controller.signal);
        // Earlier items in a batch pass may already have been committed.
        if (canWrite()) await refresh(db).catch(() => {});
      }
    } finally {
      backupWork.current = undefined;
      setDriveBusy(false);
    }
  }, [notifyPreviewDisabled, notifyDryRunBlocked, db, pendingProfiles, broadcastChanged, refresh]);

  useEffect(() => {
    if (!driveConnected || previewMode || dryRunMode) return;
    const foreground = () => {
      if (!dryRunModeRef.current && queue.pending && document.visibilityState === 'visible' && navigator.onLine) void backup();
    };
    foreground();
    const retry = setInterval(foreground, 30_000);
    window.addEventListener('online', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      clearInterval(retry);
      window.removeEventListener('online', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [backup, driveConnected, queue.pending, previewMode, dryRunMode]);

  function disconnectDrive() {
    if (previewMode) {
      notifyPreviewDisabled();
      return;
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return;
    }
    setDriveLocalError(undefined);
    void disconnectGoogleDrive();
  }

  const prepareDrive = useCallback(async (): Promise<boolean> => {
    if (previewMode || dryRunModeRef.current || !navigator.onLine) return false;
    setDriveLocalError(undefined);
    return prepareGoogleIdentity();
  }, [previewMode]);

  useEffect(() => {
    if (!previewMode && !dryRunMode && online && !driveConnected && !driveReady) void prepareDrive();
  }, [previewMode, dryRunMode, online, driveConnected, driveReady, prepareDrive]);

  async function connectDrive() {
    if (previewMode) {
      notifyPreviewDisabled();
      return;
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return;
    }
    if (driveConnecting || driveLoading) return;
    setDriveLocalError(undefined);
    await connectGoogleDriveInteractive();
  }

  const { reviewCards, dueCards, decks } = useMemo(
    () => activeProfile ? buildReviewCards(activeProfile, now.toISOString(), contentCache.current) :
      { reviewCards: [], dueCards: [], decks: [] },
    [activeProfile, now],
  );
  const today = toLocalDateKey(now);
  const countProfile = activeDryRunState && profile ? profile : activeProfile;
  const countQueue = activeDryRunState ? profileQueue : activeProfileQueue;
  const localToday = collectionId ? countQueue.filter(({ event, status }) => event.kind === 'review' &&
    event.collectionId === collectionId && status !== 'resolved' && status !== 'conflict' &&
    toLocalDateKey(new Date(event.createdAt)) === today).length : countProfile?.daily.get(today) ?? 0;
  let streakDays = 0;
  if (countProfile) {
    const day = new Date(now);
    if (!countProfile.daily.has(today)) day.setDate(day.getDate() - 1);
    while (countProfile.daily.has(toLocalDateKey(day))) {
      streakDays++;
      day.setDate(day.getDate() - 1);
    }
  }
  const snapshot: AnkiSyncSnapshot = {
    status: activeStatus, lastError: activeError, lastSyncedAt: activeProfile?.meta?.lastSyncTimestamp ?? null,
    reviewedToday: ((activeProfile?.meta && toLocalDateKey(new Date(activeProfile.meta.capturedAt)) === today) ?
      activeProfile.meta.reviewedToday : 0) + localToday,
    streakDays, dueCards, decks, isLiveConnected: activeStatus === 'connected',
    bridgeHealth: previewMode ? undefined : bridgeHealth,
  };

  function selected() {
    if (!profileId) throw new Error('اختر ملف أنكي المحفوظ.');
    return profileId;
  }

  const answerCard = (card: AnkiReviewCard, rating: AnkiEase, durationMs: number) => {
    if (card.kind === 'unsupported' || card.kind === 'image-occlusion' && !card.rich) {
      return Promise.reject(new Error('قالب البطاقة غير متاح للمراجعة.'));
    }
    const at = new Date();
    const saved = activeProfile?.cards.find(item => item.cardId === card.cardId);
    const preset = activeProfile?.decks.find(item => item.name === card.deckName)?.config;
    const clock = activeProfile?.meta?.scheduler;
    const provisional = collectionId && saved && clock && (saved.type === 0 || typeof saved.stability === 'number')
      ? provisionalReview(saved, activeProfile?.progress.get(card.cardId), preset, clock, at, rating) : undefined;
    const event = {
      id: operationId(), kind: 'review' as const, profileId: selected(), createdAt: at.toISOString(), media_refs: [],
      cardId: card.cardId, noteId: card.noteId, baseRevision: card.baseRevision, rating,
      durationMs: Math.min(durationMs, maxDuration(preset)),
      ...(collectionId ? { collectionId, previousReviewId: card.previousReviewId, provisional } : {}),
    };
    const dateKey = toLocalDateKey(at);
    if (previewMode) {
      return updatePreviewProfile(state => {
        const progress = new Map(state.profile.progress);
        progress.set(card.cardId, { id: event.id, rating, createdAt: event.createdAt, ...(provisional ? { provisional } : {}) });
        const daily = new Map(state.profile.daily);
        daily.set(dateKey, (daily.get(dateKey) ?? 0) + 1);
        return {
          ...state,
          profile: { ...state.profile, progress, daily },
          queue: [...state.queue, { event, status: 'pending' }],
        };
      });
    }
    if (dryRunModeRef.current) {
      setDryRunState(current => current ? applyDryRunAnswer(current, event, dateKey, provisional) : current);
      return Promise.resolve();
    }
    return update(local => local.recordReview(event, card.previousReviewId, dateKey));
  };

  const suspendCard = (card: AnkiReviewCard) => {
    const saved = activeProfile?.cards.find(item => item.cardId === card.cardId);
    const previousQueue = saved?.queue ?? 0;
    const event: CardSuspendEvent = {
      id: operationId(),
      kind: 'card-suspend',
      profileId: selected(),
      createdAt: new Date().toISOString(),
      media_refs: [],
      cardId: card.cardId,
      noteId: card.noteId,
      suspended: true,
      previousQueue,
      baseRevision: card.baseRevision,
      ...(collectionId ? { collectionId } : {}),
    };
    if (previewModeRef.current) {
      return updatePreviewProfile(state => ({
        ...state,
        profile: {
          ...state.profile,
          cards: state.profile.cards.map(item => item.cardId === card.cardId
            ? { ...item, queue: -1, suspended: true, previousQueue: item.queue }
            : item),
        },
        queue: [...state.queue, { event, status: 'pending' }],
      }));
    }
    if (dryRunModeRef.current) {
      setDryRunState(current => current ? applyDryRunSuspend(current, event) : current);
      return Promise.resolve();
    }
    return update(local => local.recordSuspend(event));
  };

  const undoSuspend = () => {
    if (previewModeRef.current) {
      return updatePreviewProfile(state => {
        const latest = [...state.queue].reverse().find(item => item.event.kind === 'card-suspend' && item.status === 'pending');
        if (!latest || latest.event.kind !== 'card-suspend') return state;
        const event = latest.event;
        const restoredQueue = typeof event.previousQueue === 'number' ? event.previousQueue : 0;
        return {
          ...state,
          profile: {
            ...state.profile,
            cards: state.profile.cards.map(item => item.cardId === event.cardId
              ? { ...item, queue: restoredQueue, suspended: false, previousQueue: undefined }
              : item),
          },
          queue: state.queue.filter(item => item.event.id !== event.id),
        };
      });
    }
    if (dryRunModeRef.current) {
      setDryRunState(current => current ? applyDryRunUndo(current, iso => toLocalDateKey(new Date(iso))) : current);
      return Promise.resolve();
    }
    return update(local => local.undoSuspend(selected()));
  };

  const editCard = (card: AnkiReviewCard, values: Record<string, string>, added: Record<string, LocalMedia[]> = {},
    removed: Record<string, string[]> = {}, tags?: string[]) => {
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return Promise.reject(new Error(DRY_RUN_WRITE_BLOCKED_NOTICE));
    }
    const note = activeProfile?.notes.get(card.noteId);
    if (!card.editFields || !note || !activeProfile) return Promise.reject(new Error('هذا النص غير قابل للتعديل الآمن.'));
    const old = activeProfile.edits.get(card.noteId);
    const activeOld = old?.baseRevision.note === note.mod ? old : undefined;
    const changedFields: Record<string, string> = Object.create(null);
    const newFilesById = new Map<string, LocalMedia>();
    const allRefsById = new Map<string, ReturnType<typeof mediaRef>>();
    for (const ref of activeOld?.media_refs ?? []) allRefsById.set(ref.id, ref);

    for (const field of card.editFields) {
      const currentRaw = activeOld?.fields[field.name] ?? note.fields[field.name]?.value ?? field.value;
      const parts = splitFieldHtml(currentRaw);
      const initialEditorText = fieldTextToEditorValue(parts);
      const nextEditorText = values[field.name] !== undefined ? values[field.name] : initialEditorText;

      if (nextEditorText !== initialEditorText) {
        const nextFieldText = editorValueToFieldText(nextEditorText, parts);
        if (!isSafeComposedFieldEdit(parts.text, nextFieldText)) {
          return Promise.reject(new Error('أدخل نصاً صالحاً ودون وسوم أو روابط غير آمنة.'));
        }
      }

      const removedTokens = new Set(removed[field.name] ?? []);
      const removedIds = new Set<string>();
      for (const img of parts.images) {
        const stagedHash = ownMediaName(img.src);
        if (removedTokens.has(img.id) || removedTokens.has(img.src) || (stagedHash && removedTokens.has(stagedHash))) {
          removedIds.add(img.id);
        }
      }

      const addedFiles = added[field.name] ?? [];
      const addedImageNames: string[] = [];
      for (const file of addedFiles) {
        newFilesById.set(file.id, file);
        allRefsById.set(file.id, mediaRef(file));
        if (file.mime.startsWith('image/')) addedImageNames.push(file.name);
      }

      const nextHtml = composeFieldHtml(parts, nextEditorText, removedIds, addedImageNames);
      if (BLOB_SRC_RE.test(nextHtml)) {
        return Promise.reject(new Error('لا يمكن حفظ روابط مؤقتة للصور داخل البطاقة.'));
      }
      if (nextHtml !== currentRaw) {
        changedFields[field.name] = nextHtml;
      }
    }

    const { tagsChanged, finalTags, finalBaseTags } = resolveChainedEditTags(note.tags, activeOld, tags);

    if (Object.keys(changedFields).length === 0 && !tagsChanged) {
      return Promise.resolve();
    }

    const fields: Record<string, string> = Object.create(null);
    if (activeOld) {
      for (const [name, value] of Object.entries(activeOld.fields)) {
        if (Object.hasOwn(note.fields, name) && value !== note.fields[name].value) {
          fields[name] = value;
        }
      }
    }
    for (const [name, value] of Object.entries(changedFields)) {
      fields[name] = value;
    }

    const referencedRefs = [...allRefsById.values()].filter(ref =>
      Object.values(fields).some(content => content.includes(ref.name)),
    );
    const referencedIds = new Set(referencedRefs.map(ref => ref.id));
    const attachments = [...newFilesById.values()].filter(file => referencedIds.has(file.id));
    const fieldKeys = Object.keys(fields);

    const event: NoteEditEvent = {
      id: operationId(), kind: 'note-edit', profileId: selected(), createdAt: new Date().toISOString(),
      noteId: card.noteId, baseRevision: { note: card.baseRevision.note }, fields, media_refs: referencedRefs,
      ...(collectionId ? {
        collectionId,
        baseFields: fieldKeys.length > 0
          ? Object.fromEntries(fieldKeys.map(name => [name, activeOld?.fields[name] ?? note.fields[name]?.value ?? '']))
          : {},
      } : {}),
      ...(finalTags !== undefined ? { tags: finalTags, baseTags: finalBaseTags } : {}),
    };
    if (previewMode) {
      return updatePreviewProfile(state => {
        const edits = new Map(state.profile.edits);
        edits.set(card.noteId, event);
        const media = new Map(state.media);
        for (const file of attachments) media.set(file.name, file.blob);
        return {
          ...state,
          profile: { ...state.profile, edits },
          queue: [...state.queue, { event, status: 'pending' }],
          media,
        };
      });
    }
    void navigator.storage?.persist?.().catch(() => {});
    return update(local => local.recordEdit(event, old?.id ?? null, attachments));
  };

  const allTags = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    if (activeProfile?.notes) {
      for (const note of activeProfile.notes.values()) {
        const edit = activeProfile.edits?.get(note.noteId);
        const activeTags = edit && edit.baseRevision.note === note.mod && edit.tags !== undefined
          ? edit.tags
          : (note.tags ?? []);
        for (const raw of activeTags) {
          if (typeof raw !== 'string') continue;
          const tag = raw.trim();
          if (!tag) continue;
          const key = tag.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            out.push(tag);
          }
        }
      }
    }
    return out.sort((a, b) => a.localeCompare(b));
  }, [activeProfile?.notes, activeProfile?.edits]);

  const newNoteModels = [...(activeProfile?.models.values() ?? [])].filter(model =>
    (model.name === 'Basic' && model.fields.join('\0') === 'Front\0Back') ||
    (model.name === 'Cloze' && model.fields.join('\0') === 'Text\0Back Extra') ||
    (model.name === 'Image Occlusion' && model.fields.includes('Occlusion') && model.fields.includes('Image')));

  const createNote = (
    modelId: number,
    deckId: number,
    values: Record<string, string>,
    tags?: string[],
    extraAttachments: LocalMedia[] = [],
  ) => {
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return Promise.reject(new Error(DRY_RUN_WRITE_BLOCKED_NOTICE));
    }
    const model = newNoteModels.find(item => item.id === modelId);
    const firstRaw = model ? (values[model.fields[0]] ?? '') : '';
    const firstHasContent = Boolean(firstRaw.replace(/<br\s*\/?>/gi, '').trim());
    if (!model || !activeProfile?.decks.some(item => item.id === deckId) || !collectionId || !firstHasContent) {
      return Promise.reject(new Error('اختر قالباً ومجموعة وأدخل نص البطاقة.'));
    }
    const ordinals = model.name === 'Cloze' ? [...new Set([...(values.Text ?? '').matchAll(/\{\{c([1-9]\d{0,3})::[^}]+\}\}/gi)]
      .map(match => Number(match[1]) - 1))] : [0];
    if (!ordinals.length) return Promise.reject(new Error('أضف حذفاً واحداً على الأقل مثل {{c1::نص}}.'));

    const fields: Record<string, string> = {};
    for (const name of model.fields) {
      const sanitized = sanitizeAnkiFieldHtml(values[name] ?? '');
      if (!isSafeComposedFieldEdit('', sanitized)) {
        return Promise.reject(new Error('يحتوي أحد الحقول على وسوم أو روابط غير آمنة.'));
      }
      fields[name] = sanitized;
    }

    const usedAttachments = extraAttachments.filter(file =>
      Object.values(fields).some(content => content.includes(file.name)),
    );
    const uniqueAttachments = [...new Map(usedAttachments.map(f => [f.id, f])).values()];
    const normalizedTags = tags !== undefined ? normalizeAnkiTags(tags) : undefined;
    const event = {
      id: operationId(), kind: 'note-create' as const, noteId: operationId(), profileId: selected(),
      collectionId, createdAt: new Date().toISOString(), modelId, deckId, fields,
      media_refs: uniqueAttachments.map(mediaRef),
      temporaryCards: Object.fromEntries(ordinals.map(ordinal => [ordinal, operationId()])),
      ...(normalizedTags && normalizedTags.length > 0 ? { tags: normalizedTags } : {}),
    };
    if (previewMode) {
      return updatePreviewProfile(state => {
        const media = new Map(state.media);
        for (const file of uniqueAttachments) media.set(file.name, file.blob);
        return { ...state, media, queue: [...state.queue, { event, status: 'pending' }] };
      });
    }
    return update(local => local.recordNewNote(event, uniqueAttachments));
  };

  const createIoNote = (
    modelId: number, deckId: number, image: LocalMedia, occlusion: string,
    textFields: Record<string, string>, ordinals: string[],
    tags?: string[], extraMedia: LocalMedia[] = [],
  ) => {
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return Promise.reject(new Error(DRY_RUN_WRITE_BLOCKED_NOTICE));
    }
    const model = newNoteModels.find(item => item.id === modelId && item.name === 'Image Occlusion');
    if (!model || !activeProfile?.decks.some(item => item.id === deckId) || !collectionId || !occlusion.trim() || !ordinals.length) {
      return Promise.reject(new Error('أرفق صورة وأضف قناعاً واحداً على الأقل.'));
    }
    const ref = mediaRef(image);
    const fields: Record<string, string> = {};
    for (const name of model.fields) {
      if (name === 'Occlusion') fields[name] = occlusion;
      else if (name === 'Image') fields[name] = '<img src="' + ref.name + '">';
      else {
        const sanitized = sanitizeAnkiFieldHtml(textFields[name] ?? '');
        if (!isSafeComposedFieldEdit('', sanitized)) {
          return Promise.reject(new Error('يحتوي أحد الحقول على وسوم أو روابط غير آمنة.'));
        }
        fields[name] = sanitized;
      }
    }
    const usedExtras = extraMedia.filter(file =>
      Object.values(fields).some(content => content.includes(file.name)),
    );
    const allAttachments = [...new Map([image, ...usedExtras].map(f => [f.id, f])).values()];
    const normalizedTags = tags !== undefined ? normalizeAnkiTags(tags) : undefined;
    const event = {
      id: operationId(), kind: 'note-create' as const, noteId: operationId(), profileId: selected(),
      collectionId, createdAt: new Date().toISOString(), modelId, deckId, fields,
      media_refs: allAttachments.map(mediaRef),
      temporaryCards: Object.fromEntries(ordinals.map(ordinal => [ordinal, operationId()])),
      ...(normalizedTags && normalizedTags.length > 0 ? { tags: normalizedTags } : {}),
    };
    if (previewMode) {
      return updatePreviewProfile(state => {
        const media = new Map(state.media);
        for (const file of allAttachments) media.set(file.name, file.blob);
        return { ...state, media, queue: [...state.queue, { event, status: 'pending' }] };
      });
    }
    void navigator.storage?.persist?.().catch(() => {});
    return update(local => local.recordNewNote(event, allAttachments));
  };

  const editIoNote = async (
    card: AnkiReviewCard,
    occlusion: string,
    changedTextFields: Record<string, string>,
    options: {
      tags?: string[];
      maskMedia?: LocalMedia;
      extraMedia?: LocalMedia[];
      maskSvg?: string;
      maskFieldName?: string;
    } = {},
  ) => {
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      throw new Error(DRY_RUN_WRITE_BLOCKED_NOTICE);
    }
    const note = activeProfile?.notes.get(card.noteId);
    if (!card.ioEdit || !note || !activeProfile) {
      throw new Error('تعذّر حفظ تعديل بطاقة إخفاء الصور.');
    }
    const old = activeProfile.edits.get(card.noteId);
    const activeOld = old?.baseRevision.note === note.mod ? old : undefined;
    const ioKind = card.ioEdit.kind ?? (card.rich?.mode === 'io-one-by-one' ? 'io-one-by-one' : 'native');
    const maskField = options.maskFieldName ?? card.ioEdit.maskFieldName ??
      (ioKind === 'io-one-by-one' ? 'I0' : ioKind === 'legacy-io-enhanced' ? 'Question Mask' : 'Occlusion');

    const fields: Record<string, string> = Object.create(null);
    const newFilesById = new Map<string, LocalMedia>();
    const allRefsById = new Map<string, ReturnType<typeof mediaRef>>();
    for (const ref of activeOld?.media_refs ?? []) allRefsById.set(ref.id, ref);
    for (const extra of options.extraMedia ?? []) {
      newFilesById.set(extra.id, extra);
      allRefsById.set(extra.id, mediaRef(extra));
    }

    if (ioKind === 'legacy-io-enhanced') {
      const svgText = options.maskSvg ?? (occlusion.trimStart().startsWith('<svg') ? occlusion : undefined);
      let maskFile = options.maskMedia;
      if (!maskFile && svgText) {
        maskFile = await prepareSvgAttachment(svgText);
      }
      if (maskFile) {
        newFilesById.set(maskFile.id, maskFile);
        allRefsById.set(maskFile.id, mediaRef(maskFile));
        if (Object.hasOwn(note.fields, maskField)) {
          fields[maskField] = `<img src="${maskFile.name}">`;
        }
      }
    } else if (occlusion.trim() && Object.hasOwn(note.fields, maskField)) {
      const prevMaskVal = activeOld?.fields[maskField] ?? note.fields[maskField]?.value ?? '';
      if (occlusion !== prevMaskVal) {
        fields[maskField] = occlusion;
      }
    }

    const protectedIoNames = new Set(['Occlusion', 'Image', 'I0', 'Question Mask', 'Answer Mask', 'Original Mask', 'ID (hidden)']);
    for (const [name, value] of Object.entries(changedTextFields)) {
      if (!protectedIoNames.has(name) && Object.hasOwn(note.fields, name)) {
        const sanitized = sanitizeAnkiFieldHtml(value);
        if (!isSafeComposedFieldEdit('', sanitized)) {
          throw new Error('يحتوي أحد الحقول على وسوم أو روابط غير آمنة.');
        }
        const prevVal = activeOld?.fields[name] ?? note.fields[name]?.value ?? '';
        if (sanitized !== prevVal) {
          fields[name] = sanitized;
        }
      }
    }

    const { tagsChanged, finalTags, finalBaseTags } = resolveChainedEditTags(note.tags, activeOld, options.tags);

    if (Object.keys(fields).length === 0 && !tagsChanged) {
      return;
    }

    const mergedFields: Record<string, string> = Object.create(null);
    if (activeOld) {
      for (const [name, value] of Object.entries(activeOld.fields)) {
        if (Object.hasOwn(note.fields, name) && value !== note.fields[name].value) {
          mergedFields[name] = value;
        }
      }
    }
    for (const [name, value] of Object.entries(fields)) {
      mergedFields[name] = value;
    }

    const fieldKeys = Object.keys(mergedFields);
    const baseFields = fieldKeys.length > 0
      ? Object.fromEntries(fieldKeys.map(name => [name, activeOld?.fields[name] ?? note.fields[name].value]))
      : {};
    const preservedRefs = [...allRefsById.values()].filter(ref =>
      Object.values(mergedFields).some(val => val.includes(ref.name)),
    );
    const referencedIds = new Set(preservedRefs.map(ref => ref.id));
    const attachments = [...newFilesById.values()].filter(file => referencedIds.has(file.id));

    const event: NoteEditEvent = {
      id: operationId(), kind: 'note-edit', profileId: selected(), createdAt: new Date().toISOString(),
      noteId: card.noteId, baseRevision: { note: card.baseRevision.note }, fields: mergedFields, media_refs: preservedRefs,
      ...(collectionId ? { collectionId, baseFields } : {}),
      ...(finalTags !== undefined ? { tags: finalTags, baseTags: finalBaseTags } : {}),
    };
    if (previewMode) {
      return updatePreviewProfile(state => {
        const edits = new Map(state.profile.edits);
        edits.set(card.noteId, event);
        const media = new Map(state.media);
        for (const file of attachments) media.set(file.name, file.blob);
        return {
          ...state,
          profile: { ...state.profile, edits },
          queue: [...state.queue, { event, status: 'pending' }],
          media,
        };
      });
    }
    void navigator.storage?.persist?.().catch(() => {});
    return update(local => local.recordEdit(event, old?.id ?? null, attachments));
  };

  const resolveConflict = (rows: QueuedEvent[], choice: ConflictResolutionChoice) => {
    if (previewModeRef.current) {
      notifyPreviewDisabled();
      return Promise.resolve();
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return Promise.resolve();
    }
    if (busy.current) return Promise.reject(new Error('انتظر اكتمال المزامنة.'));
    return update(local => local.resolveConflicts(rows, choice, operationId,
      () => !previewModeRef.current && !dryRunModeRef.current));
  };

  const saveAmbossDefinitionToCard = useCallback(async (
    noteId: number,
    definition: AmbossDefinition,
  ): Promise<{ ok: boolean; fieldName?: string; alreadySaved?: boolean; reason?: string }> => {
    if (previewModeRef.current) {
      notifyPreviewDisabled();
      return { ok: false, reason: PREVIEW_WRITE_DISABLED_NOTICE };
    }
    if (dryRunModeRef.current) {
      notifyDryRunBlocked();
      return { ok: false, reason: DRY_RUN_WRITE_BLOCKED_NOTICE };
    }
    const currentProfile = profileRef.current;
    if (!db || !currentProfile?.meta?.profileId) {
      return { ok: false, reason: unavailable };
    }
    const note = currentProfile.notes.get(noteId);
    if (!note) {
      return { ok: false, reason: 'الملاحظة غير متاحة.' };
    }
    const old = currentProfile.edits.get(noteId);
    const activeOld = old?.baseRevision.note === note.mod ? old : undefined;
    if (isAmbossTermSavedInNote(note, definition.eid, activeOld)) {
      return { ok: true, alreadySaved: true };
    }
    const sampleCard = currentProfile.cards.find(item => item.note === noteId);
    const model = currentProfile.models.get(note.modelName);
    const parsed = sampleCard ? cardContent(sampleCard, note, model, activeOld) : undefined;
    const editableNames = (parsed?.editFields ?? []).map(field => field.name);
    const targetField = selectAmbossSaveTargetField(note, editableNames, parsed?.rich?.mode);
    if (!targetField) {
      return { ok: false, reason: 'لا يوجد حقل قابل للتعديل' };
    }

    const currentRaw = activeOld?.fields[targetField] ?? note.fields[targetField]?.value ?? '';
    const nextHtml = appendAmbossDefinitionToFieldHtml(currentRaw, definition);
    if (nextHtml === currentRaw) {
      return { ok: true, alreadySaved: true, fieldName: targetField };
    }
    if (!isSafeComposedFieldEdit(currentRaw, nextHtml)) {
      return { ok: false, reason: 'تعذّر حفظ الشرح بأمان في هذا الحقل.' };
    }

    const fields: Record<string, string> = Object.create(null);
    if (activeOld) {
      for (const [name, value] of Object.entries(activeOld.fields)) {
        if (Object.hasOwn(note.fields, name) && value !== note.fields[name].value) {
          fields[name] = value;
        }
      }
    }
    fields[targetField] = nextHtml;

    const preservedRefs = (activeOld ? activeOld.media_refs : []).filter(ref =>
      Object.values(fields).some(content => content.includes(ref.name)),
    );
    const activeCollectionId = currentProfile.meta.collectionId;
    const event: NoteEditEvent = {
      id: operationId(),
      kind: 'note-edit',
      profileId: currentProfile.meta.profileId,
      createdAt: new Date().toISOString(),
      noteId,
      baseRevision: { note: note.mod },
      fields,
      media_refs: preservedRefs,
      ...(activeCollectionId ? {
        collectionId: activeCollectionId,
        baseFields: Object.fromEntries(Object.keys(fields).map(name => [
          name,
          activeOld?.fields[name] ?? note.fields[name]?.value ?? '',
        ])),
      } : {}),
    };
    void navigator.storage?.persist?.().catch(() => {});
    await update(local => local.recordEdit(event, activeOld?.id ?? null, []));
    return { ok: true, fieldName: targetField };
  }, [db, notifyPreviewDisabled, notifyDryRunBlocked, update]);

  const readCardMedia = useCallback((name: string) => {
    if (previewState) return Promise.resolve(previewState.media.get(name));
    return profileId && db ? db.cardMedia(profileId, name) : Promise.resolve(undefined);
  }, [previewState, db, profileId, mediaRevision]);

  const updateCardPreferenceOptimistic = useCallback(
    async (id: number, rawChanges: { flag?: AnkiFlag; flagged?: boolean; lectureId?: string | null }) => {
      const changes: { flag?: AnkiFlag; flagged?: boolean; lectureId?: string | null } = { ...rawChanges };
      if (changes.flag !== undefined) {
        const normalizedFlag = normalizeAnkiFlag(changes.flag);
        changes.flag = normalizedFlag;
        changes.flagged = normalizedFlag > 0;
      } else if (changes.flagged !== undefined) {
        const normalizedFlag = normalizeAnkiFlag(undefined, changes.flagged);
        changes.flag = normalizedFlag;
        changes.flagged = normalizedFlag > 0;
      }
      if (previewModeRef.current) {
        return updatePreviewProfile(state => {
          const preferences = new Map(state.profile.preferences);
          preferences.set(id, { ...preferences.get(id), ...changes });
          return { ...state, profile: { ...state.profile, preferences } };
        });
      }
      if (dryRunModeRef.current) {
        setDryRunState(current => current ? applyDryRunPreference(current, id, changes) : current);
        return;
      }
      if (!db || !profileRef.current?.meta?.profileId) throw new Error(unavailable);
      const targetProfileId = profileRef.current.meta.profileId;
      const previous = profileRef.current.preferences.get(id);
      const fields = Object.keys(changes) as ('flag' | 'flagged' | 'lectureId')[];
      const tokens = fields.map(field => {
        const key = `${id}:${field}`;
        const seq = (prefSeqRef.current.get(key) ?? 0) + 1;
        prefSeqRef.current.set(key, seq);
        return { field, key, seq };
      });
      setProfile(current => {
        if (!current || current.meta?.profileId !== targetProfileId) return current;
        const preferences = new Map(current.preferences);
        preferences.set(id, { ...preferences.get(id), ...changes });
        return { ...current, preferences };
      });
      try {
        await db.updateCardPreference(targetProfileId, id, changes);
        broadcastChanged();
      } catch (failure) {
        setProfile(current => {
          if (!current || current.meta?.profileId !== targetProfileId) return current;
          const activeTokens = tokens.filter(token => prefSeqRef.current.get(token.key) === token.seq);
          if (!activeTokens.length) return current;
          const preferences = new Map(current.preferences);
          const nextEntry = { ...preferences.get(id) };
          for (const { field } of activeTokens) {
            if (previous && field in previous) {
              if (field === 'flag') nextEntry.flag = previous.flag;
              else if (field === 'flagged') nextEntry.flagged = previous.flagged;
              else nextEntry.lectureId = previous.lectureId;
            } else {
              delete nextEntry[field];
            }
          }
          if (Object.keys(nextEntry).length === 0) preferences.delete(id);
          else preferences.set(id, nextEntry);
          return { ...current, preferences };
        });
        throw failure;
      }
    },
    [db, updatePreviewProfile, broadcastChanged],
  );

  const getRatingIntervals = useCallback((card: AnkiReviewCard): Record<AnkiEase, string> | undefined => {
    if (!activeConfig.showRatingIntervals || !activeProfile) return undefined;
    const saved = activeProfile.cards.find(item => item.cardId === card.cardId);
    if (!saved) return undefined;
    const preset = activeProfile.decks.find(item => item.name === card.deckName)?.config;
    return previewRatingIntervals(saved, activeProfile.progress.get(card.cardId), preset, activeProfile.meta?.scheduler, now);
  }, [activeConfig.showRatingIntervals, activeProfile, now]);

  return {
    config: activeConfig, snapshot, profiles: activeProfiles, profileId, settings, reviewCards, listing: activeListing, progress, queue: activeQueue,
    connectBridge, disconnectBridge, forgetBridgeToken, reconnectBridge, hasSavedToken, bridgeNotice,
    syncWithAnkiDesktop, syncChanges, collectionId,
    bridgeStarting, ankiWebBusy, ankiWebNotice, syncWithAnkiWeb, ankiWebUnsupported,
    cancelBridgeOperation: cancelBridgeWork,
    desktopApplied: Boolean(collectionId && desktopCommit?.collectionId === collectionId),
    previewMode, previewNotice, enterPreviewMode, exitPreviewMode, triggerPreviewConflict,
    dryRunMode: dryRunMatchesProfile, dryRunNotice: dryRunMatchesProfile ? dryRunNotice : undefined, enterDryRunMode, exitDryRunMode, clearDryRunNotice,
    ambossSettings: previewMode ? { ...DEFAULT_ANKI_AMBOSS_SETTINGS, enabled: false } : ambossSettings,
    ambossCredential: previewMode ? undefined : ambossCredential,
    ambossMeta,
    updateAmbossSettings,
    saveManualAmbossSnippet,
    clearManualAmbossCredential,
    clearAmbossDefinitionCache,
    retryAmbossConnection,
    scheduleAmbossDefinitionCachePersist,
    saveAmbossDefinitionToCard,
    reportAmbossStatus,
    getRatingIntervals,
    updateConfig: (changes: Partial<AnkiBridgeConfig>) => previewMode
      ? updatePreviewProfile(state => ({ ...state, config: { ...state.config, ...changes } }))
      : dryRunModeRef.current
        ? (setDryRunState(current => current ? { ...current, config: { ...current.config, ...changes } } : current), Promise.resolve())
        : update(local => local.updateConnection(changes)),
    selectProfile: (id: string) => previewMode
      ? Promise.resolve()
      : dryRunModeRef.current ? (notifyDryRunBlocked(), Promise.resolve()) : update(local => local.selectProfile(id)),
    updateSettings: (changes: Partial<ProfileSettings>) => previewMode
      ? updatePreviewProfile(state => ({ ...state, profile: { ...state.profile, settings: { ...state.profile.settings, ...changes } } }))
      : dryRunModeRef.current
        ? (setDryRunState(current => current ? { ...current, settings: { ...current.settings, ...changes } } : current), Promise.resolve())
        : update(local => local.updateProfileSettings(selected(), changes)),
    updateDeckSpecialty: (deck: string, specialty: string) => previewMode
      ? updatePreviewProfile(state => {
          const specialties = new Map(state.profile.specialties);
          specialties.set(deck, specialty);
          return { ...state, profile: { ...state.profile, specialties } };
        })
      : dryRunModeRef.current
        ? (notifyDryRunBlocked(), Promise.resolve())
        : update(local => local.setSpecialty(selected(), deck, specialty)),
    linkCardToLecture: (id: number, lectureId: string | null) => updateCardPreferenceOptimistic(id, { lectureId }),
    setCardFlag: (id: number, flag: AnkiFlag) => updateCardPreferenceOptimistic(id, { flag }),
    toggleFlagCard: (id: number, flagged: boolean) => updateCardPreferenceOptimistic(id, { flag: flagged ? 1 : 0, flagged }),
    answerCard, suspendCard, undoSuspend, editCard, readCardMedia, online, mediaUsage: activeMediaUsage, mediaMessage: activeMediaMessage,
    createNote, createIoNote, editIoNote, newNoteModels, allTags, noteDecks: activeProfile?.decks ?? [],
    profileQueue: activeDryRunState ? profileQueue : activeProfileQueue, resolveConflict,
    triggerDriveIngest,
    undoReview: () => {
      if (previewMode) {
        return updatePreviewProfile(state => {
          const latest = [...state.queue].reverse().find(item => item.event.kind === 'review' && item.status === 'pending');
          if (!latest || latest.event.kind !== 'review') return state;
          const event = latest.event;
          const progress = new Map(state.profile.progress);
          const previous = event.previousReviewId
            ? state.queue.find(item => item.event.id === event.previousReviewId && item.event.kind === 'review' && item.status !== 'resolved' && item.status !== 'conflict')
            : undefined;
          if (previous && previous.event.kind === 'review') {
            progress.set(event.cardId, { id: previous.event.id, rating: previous.event.rating, createdAt: previous.event.createdAt, provisional: previous.event.provisional });
          } else {
            progress.delete(event.cardId);
          }
          const daily = new Map(state.profile.daily);
          const dayKey = toLocalDateKey(new Date(event.createdAt));
          const count = daily.get(dayKey) ?? 0;
          if (count <= 1) daily.delete(dayKey);
          else daily.set(dayKey, count - 1);
          return {
            ...state,
            profile: { ...state.profile, progress, daily },
            queue: state.queue.filter(item => item.event.id !== event.id),
          };
        });
      }
      if (dryRunModeRef.current) {
        setDryRunState(current => current ? applyDryRunUndo(current, iso => toLocalDateKey(new Date(iso))) : current);
        return Promise.resolve();
      }
      return update(local => local.undoReview(selected()));
    },
    clearLibraryMedia: async () => {
      if (previewMode) {
        await updatePreviewProfile(state => {
          const media = new Map(state.media);
          for (const key of [...media.keys()]) {
            if (!key.startsWith('preview_')) media.delete(key);
          }
          return { ...state, media };
        });
        setPreviewNotice('وضع المعاينة: تم تفريغ الوسائط المؤقتة مع إبقاء رسوم المعاينة.');
        return;
      }
      if (dryRunModeRef.current) {
        notifyDryRunBlocked();
        return;
      }
      await update(local => local.clearLibraryMedia());
      setMediaRevision(value => value + 1);
    },
    driveConnected, driveReady, driveLoading, driveConnecting, driveBusy, driveError, prepareDrive, connectDrive, backup,
    disconnectDrive,
    exportPending: async (zip: boolean) => {
      if (previewMode) {
        notifyPreviewDisabled();
        return;
      }
      if (dryRunModeRef.current) {
        notifyDryRunBlocked();
        return;
      }
      if (!db) throw new Error(unavailable);
      const file = await emergencyExport(db, selected(), zip);
      downloadExport(file, zip ? 'anki-pending.zip' : 'anki-pending.json');
    },
  };
}
