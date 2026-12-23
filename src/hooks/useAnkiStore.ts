import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_ANKI_CONFIG, type AnkiBridgeConfig, type AnkiEase, type AnkiReviewCard, type AnkiSyncSnapshot, type LocalMedia,
  type NoteEditEvent, type QueuedEvent } from '../types/anki';
import { toLocalDateKey } from '../utils/habitEngine';
import { inferSpecialtyFromDeck, validateAnkiBridgeUrl } from '../lib/ankiCloze';
import { downloadAnkiSnapshot, readBridgeDecks, triggerBridgeDriveIngest, type BridgeDecks } from '../lib/ankiConnect';
import { DEFAULT_PROFILE_SETTINGS, inSelection, openAnkiDb, type AnkiDb, type CollectionMeta, type LocalAnkiProfile, type ProfileSettings } from '../lib/ankiDb';
import { attachmentTag, cardContent, isSafeTextEdit } from '../lib/ankiRender';
import { AnkiDrive, backupPending, DriveError, loadGoogleIdentity, requestDriveToken, type DriveToken } from '../lib/ankiDrive';
import { downloadExport, emergencyExport } from '../lib/ankiExport';
import { cacheSnapshotMedia, mediaRef } from '../lib/ankiMedia';
import { synchronize } from '../lib/ankiSync';
import { maxDuration, provisionalReview, schedulerOffset } from '../lib/ankiSchedule';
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

function buildReviewCards(profile: LocalAnkiProfile, now: string) {
  const settings = profile.settings;
  const cards: AnkiReviewCard[] = [];
  const dueCards: AnkiReviewCard[] = [];
  const counts = new Map<string, { total: number; due: number }>();
  for (const card of profile.cards) {
    const note = profile.notes.get(card.note);
    if (!note) continue;
    const progress = profile.progress.get(card.cardId);
    const pending = profile.edits.get(card.note);
    const prefs = profile.preferences.get(card.cardId);
    const edit = pending?.baseRevision.note === note.mod ? pending : undefined;
    const specialty = profile.specialties.get(card.deckName) ?? inferSpecialtyFromDeck(card.deckName, note.tags);
    const record: AnkiReviewCard = {
      ...cardContent(card, note, profile.models.get(card.modelName), edit),
      cardId: card.cardId, noteId: card.note, deckName: card.deckName, specialty,
      tags: note.tags, flagged: prefs?.flagged ?? Boolean(card.flags), lapses: card.lapses,
      linkedLectureId: prefs?.lectureId ?? null, baseRevision: { card: card.mod, note: note.mod,
        ...(profile.meta?.collectionId ? { last_review: typeof card.lastReview === 'number' ? card.lastReview : null } : {}) },
      previousReviewId: progress?.id ?? null,
    };
    const count = counts.get(card.deckName) ?? { total: 0, due: 0 };
    count.total++;
    const clock = profile.meta?.scheduler;
    const observed = clock && (card.queue === 2 || card.queue === 3)
      ? { ...card, dueOffset: card.due - clock.today - schedulerOffset(clock, Date.parse(now)), observedAt: now } : card;
    const provisionalDue = progress?.provisional && Date.parse(progress.provisional.dueAt) <= Date.parse(now);
    if (!progress || (progress.provisional ? provisionalDue : progress.rating === 1)) {
      if (provisionalDue || inSelection(observed, { deck: '', subdecks: true, horizon: 'today' }, now)) {
        count.due++;
        dueCards.push(record);
      }
      if (inSelection(observed, provisionalDue ? { ...settings, horizon: 'whole' } : settings, now)) cards.push(record);
    }
    counts.set(card.deckName, count);
  }
  cards.sort((a, b) => {
    const first = profile.progress.get(a.cardId)?.createdAt ?? '';
    const second = profile.progress.get(b.cardId)?.createdAt ?? '';
    return first.localeCompare(second);
  });
  const decks = profile.decks.map(deck => ({
    deckName: deck.name,
    specialty: profile.specialties.get(deck.name) ?? inferSpecialtyFromDeck(deck.name),
    totalCards: counts.get(deck.name)?.total ?? 0,
    dueCards: counts.get(deck.name)?.due ?? 0,
  })).sort((a, b) => a.deckName.localeCompare(b.deckName));
  return { reviewCards: cards, dueCards, decks };
}

export function useAnkiStore() {
  const [db, setDb] = useState<AnkiDb>();
  const [config, setConfig] = useState(DEFAULT_ANKI_CONFIG);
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
  const [driveToken, setDriveToken] = useState<DriveToken>();
  const [driveReady, setDriveReady] = useState(false);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string>();
  const [now, setNow] = useState(() => new Date());
  const [previewState, setPreviewState] = useState<PreviewState>();
  const [previewNotice, setPreviewNotice] = useState<string>();
  const previewFactory = useRef<typeof import('../lib/ankiPreview') | undefined>(undefined);
  const previewMode = Boolean(previewState);
  const bridge = useRef<{ url: string; token: string; listing: BridgeDecks } | undefined>(undefined);
  const busy = useRef(false);
  const backupBusy = useRef(false);
  const driveSession = useRef<AbortController | undefined>(undefined);
  const refreshVersion = useRef(0);

  const refresh = useCallback(async (local: AnkiDb) => {
    const version = ++refreshVersion.current;
    const [connection, all] = await Promise.all([local.connection(), local.profiles()]);
    const selected = all.selected;
    const [next, rows, usage] = await Promise.all([
      selected ? local.readProfile(selected) : undefined, local.queue(), local.libraryUsage(),
    ]);
    if (version !== refreshVersion.current) return;
    setConfig(connection);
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
  }, []);

  useEffect(() => {
    let canceled = false;
    let local: AnkiDb | undefined;
    const refreshLocal = () => {
      if (local) void refresh(local).catch(() => setError(unavailable));
      setNow(new Date());
    };
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('habit-tracker-anki');
    channel?.addEventListener('message', refreshLocal);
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
      await refresh(instance);
      if (!canceled) setDb(instance);
    }).catch(() => { if (!canceled) setError(unavailable); });
    return () => {
      canceled = true;
      local?.close();
      channel?.close();
      window.removeEventListener('focus', refreshLocal);
      clearInterval(timer);
    };
  }, [refresh]);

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
    await action(db);
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('habit-tracker-anki');
      channel.postMessage('changed');
      channel.close();
    }
    await refresh(db);
  }, [db, refresh]);

  const enterPreviewMode = useCallback(async () => {
    const mod = previewFactory.current ?? await import('../lib/ankiPreview');
    previewFactory.current = mod;
    setPreviewNotice(undefined);
    setError(null);
    setPreviewState(mod.createPreviewState());
  }, []);

  const exitPreviewMode = useCallback(() => {
    setPreviewState(undefined);
    setPreviewNotice(undefined);
    setError(null);
  }, []);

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

  const disconnectBridge = () => {
    if (previewMode) return;
    bridge.current = undefined;
    setListing(undefined);
    setStatus('idle');
  };

  const activeConfig = previewState ? previewState.config : config;
  const activeProfiles = previewState ? previewState.profiles : profiles;
  const activeProfile = previewState ? previewState.profile : profile;
  const activeListing = previewState ? previewState.listing : listing;
  const activeProfileQueue = previewState ? previewState.queue : profileQueue;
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

  async function download(selection: ProfileSettings = settings, session = bridge.current, includeMedia = true) {
    if (!session || !db) throw new Error('اربط جسر الحاسوب لتنزيل البطاقات.');
    setStatus('syncing');
    setMediaMessage(undefined);
    void navigator.storage?.persist?.().catch(() => {});
    const data = await downloadAnkiSnapshot(session.url, session.token, selection, session.listing.profileId, (loaded, total) => {
      setProgress({ loaded, total });
    });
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
        const missing = await cacheSnapshotMedia(db, { ...session, profileId: data.profileId }, data, (loaded, total) => {
          setProgress({ loaded, total, media: true });
        });
        if (missing) setMediaMessage('وسائط غير متاحة على الحاسوب أو تجاوزت حد الحجم: ' + missing);
      } finally {
        setMediaRevision(value => value + 1);
        await update(async () => {});
      }
    }
    removeLegacy(legacyKeys.flags, legacyKeys.links, legacyKeys.specialties);
    setStatus('connected');
  }

  async function withBridge(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setStatus('syncing');
    try { await action(); }
    catch (failure) {
      setError(message(failure));
      setStatus('error');
    } finally {
      setProgress(undefined);
      busy.current = false;
    }
  }

  const connectBridge = (rawUrl: string, token: string) => {
    if (previewMode) {
      notifyPreviewDisabled();
      return Promise.resolve();
    }
    return withBridge(async () => {
      disconnectBridge();
      setStatus('syncing');
      const url = validateAnkiBridgeUrl(rawUrl);
      if (!url.valid) throw new Error('أدخل عنوان HTTPS للجسر أو عنوان HTTP محلياً.');
      const decks = await readBridgeDecks(url.normalized, token);
      await update(local => local.updateConnection({ url: url.normalized }));
      const session = { url: url.normalized, token: token.trim(), listing: decks };
      bridge.current = session;
      setListing(decks);
      setStatus('connected');
      if (config.autoSyncOnOpen) {
        const saved = profiles.find(item => item.profileId === decks.profileId);
        if (saved) await download(saved.selection, session);
      }
    });
  };

  const syncWithAnkiDesktop = (selection?: ProfileSettings, includeMedia = true) => {
    if (previewMode) {
      notifyPreviewDisabled();
      return Promise.resolve();
    }
    if (!bridge.current) {
      setError('اربط جسر الحاسوب لتنزيل البطاقات.');
      return Promise.resolve();
    }
    const session = bridge.current;
    const previous = profiles.find(item => item.profileId === session.listing.profileId)?.selection;
    return withBridge(() => download(selection ?? previous ?? DEFAULT_PROFILE_SETTINGS, session, includeMedia));
  };

  const syncChanges = () => {
    if (previewMode) {
      notifyPreviewDisabled();
      return Promise.resolve();
    }
    return withBridge(async () => {
      const session = bridge.current;
      if (!session || !db || !collectionId || !session.listing.syncWriteEnabled ||
          profileId !== session.listing.profileId || collectionId !== session.listing.collectionId) {
        throw new Error('اربط نفس مجموعة أنكي ونزّلها قبل المزامنة.');
      }
      const result = await synchronize(db, { ...session, profileId, collectionId }, (loaded, total) => {
        setProgress({ loaded, total, media: true });
      });
      setMediaRevision(value => value + 1);
      await update(async () => {});
      setMediaMessage('تغييرات أكّدها الحاسوب: ' + result.applied +
        (result.legacy ? ' · تغييرات من نسخة سابقة محفوظة للتصدير: ' + result.legacy : '') +
        (result.missingMedia ? ' · وسائط غير متاحة: ' + result.missingMedia : ''));
      setStatus('connected');
    });
  };

  const triggerDriveIngest = () => {
    if (previewMode) {
      notifyPreviewDisabled();
      return Promise.resolve();
    }
    return withBridge(async () => {
      const session = bridge.current;
      if (!session || !session.listing.syncWriteEnabled) {
        throw new Error('دمج نسخ Drive غير مفعّل على هذا الجسر.');
      }
      const result = await triggerBridgeDriveIngest(session.url, session.token);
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
    if (previewMode) {
      notifyPreviewDisabled();
      return;
    }
    const session = driveSession.current;
    if (!db || !driveToken || !session || backupBusy.current) return;
    backupBusy.current = true;
    setDriveBusy(true);
    setDriveError(undefined);
    try {
      await update(async local => {
        const drive = new AnkiDrive(driveToken, session.signal);
        for (const id of pendingProfiles) await backupPending(local, drive, id);
      });
    } catch (failure) {
      if (!session.signal.aborted) {
        if (failure instanceof DriveError && failure.status === 401) setDriveToken(undefined);
        setDriveError(message(failure));
      }
      // Earlier items in a batch pass may already have been committed.
      await refresh(db).catch(() => {});
    } finally {
      backupBusy.current = false;
      setDriveBusy(false);
    }
  }, [previewMode, notifyPreviewDisabled, db, pendingProfiles, driveToken, update, refresh]);

  useEffect(() => {
    if (!driveToken || previewMode) return;
    const expiry = setTimeout(() => setDriveToken(undefined), Math.max(0, driveToken.expiresAt - Date.now()));
    const foreground = () => {
      if (queue.pending && document.visibilityState === 'visible' && navigator.onLine) void backup();
    };
    foreground();
    const retry = setInterval(foreground, 30_000);
    window.addEventListener('online', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      clearTimeout(expiry);
      clearInterval(retry);
      window.removeEventListener('online', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [backup, driveToken, queue.pending, previewMode]);

  function disconnectDrive() {
    if (previewMode) {
      notifyPreviewDisabled();
      return;
    }
    driveSession.current?.abort();
    driveSession.current = undefined;
    setDriveToken(undefined);
  }

  const prepareDrive = useCallback(async () => {
    if (previewMode || !navigator.onLine || driveReady) return;
    setDriveLoading(true);
    try {
      await loadGoogleIdentity();
      setDriveReady(true);
      setDriveError(undefined);
    } catch (failure) {
      setDriveError(message(failure));
    } finally {
      setDriveLoading(false);
    }
  }, [previewMode, driveReady]);

  useEffect(() => {
    if (!previewMode && queue.pending && online && !driveToken) void prepareDrive();
  }, [previewMode, queue.pending, online, driveToken, prepareDrive]);

  async function connectDrive() {
    if (previewMode) {
      notifyPreviewDisabled();
      return;
    }
    setDriveError(undefined);
    if (!driveReady) {
      await prepareDrive();
      return;
    }
    if (driveConnecting) return;
    setDriveConnecting(true);
    try {
      const token = await requestDriveToken();
      const session = new AbortController();
      const drive = new AnkiDrive(token, session.signal);
      const root = await drive.resolveRoot(await db?.rootHint());
      await db?.saveRootHint(root);
      driveSession.current?.abort();
      driveSession.current = session;
      setDriveToken(token);
    } catch (failure) { setDriveError(message(failure)); }
    finally { setDriveConnecting(false); }
  }

  const { reviewCards, dueCards, decks } = useMemo(() => activeProfile ? buildReviewCards(activeProfile, now.toISOString()) :
    { reviewCards: [], dueCards: [], decks: [] }, [activeProfile, now]);
  const today = toLocalDateKey(now);
  const localToday = collectionId ? activeProfileQueue.filter(({ event, status }) => event.kind === 'review' &&
    event.collectionId === collectionId && status !== 'resolved' && status !== 'conflict' &&
    toLocalDateKey(new Date(event.createdAt)) === today).length : activeProfile?.daily.get(today) ?? 0;
  let streakDays = 0;
  if (activeProfile) {
    const day = new Date(now);
    if (!activeProfile.daily.has(today)) day.setDate(day.getDate() - 1);
    while (activeProfile.daily.has(toLocalDateKey(day))) {
      streakDays++;
      day.setDate(day.getDate() - 1);
    }
  }
  const snapshot: AnkiSyncSnapshot = {
    status: activeStatus, lastError: activeError, lastSyncedAt: activeProfile?.meta?.lastSyncTimestamp ?? null,
    reviewedToday: ((activeProfile?.meta && toLocalDateKey(new Date(activeProfile.meta.capturedAt)) === today) ?
      activeProfile.meta.reviewedToday : 0) + localToday,
    streakDays, dueCards, decks, isLiveConnected: activeStatus === 'connected',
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
    return update(local => local.recordReview(event, card.previousReviewId, dateKey));
  };

  const editCard = (card: AnkiReviewCard, values: Record<string, string>, added: Record<string, LocalMedia[]> = {},
    removed: Record<string, string[]> = {}) => {
    const fields: Record<string, string> = Object.create(null);
    const note = activeProfile?.notes.get(card.noteId);
    if (!card.editFields || !note || !activeProfile) return Promise.reject(new Error('هذا النص غير قابل للتعديل الآمن.'));
    const refs = new Map<string, ReturnType<typeof mediaRef>>();
    const attachments: LocalMedia[] = [];
    for (const field of card.editFields) {
      const value = field.attachmentOnly ? field.value : values[field.name];
      if (value === undefined || !field.attachmentOnly && value !== field.value && !isSafeTextEdit(note.fields[field.name].value, value)) {
        return Promise.reject(new Error('أدخل نصاً صالحاً مع إبقاء أرقام الحذف كما هي.'));
      }
      const chosen = new Map((field.attachments ?? []).filter(ref => !removed[field.name]?.includes(ref.id))
        .map(ref => [ref.id, ref]));
      for (const file of added[field.name] ?? []) {
        attachments.push(file);
        chosen.set(file.id, mediaRef(file));
      }
      for (const ref of chosen.values()) refs.set(ref.id, ref);
      fields[field.name] = value + [...chosen.values()].map(ref => attachmentTag(ref.name)).join('');
    }
    const old = activeProfile.edits.get(card.noteId);
    if (card.editFields.every(field => (old?.fields[field.name] ?? note.fields[field.name].value) === fields[field.name])) {
      return Promise.resolve();
    }
    const event: NoteEditEvent = {
      id: operationId(), kind: 'note-edit', profileId: selected(), createdAt: new Date().toISOString(),
      noteId: card.noteId, baseRevision: { note: card.baseRevision.note }, fields, media_refs: [...refs.values()],
      ...(collectionId ? { collectionId, baseFields: Object.fromEntries(Object.keys(fields)
        .map(name => [name, old?.fields[name] ?? note.fields[name].value])) } : {}),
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

  const newNoteModels = [...(activeProfile?.models.values() ?? [])].filter(model =>
    (model.name === 'Basic' && model.fields.join('\0') === 'Front\0Back') ||
    (model.name === 'Cloze' && model.fields.join('\0') === 'Text\0Back Extra') ||
    (model.name === 'Image Occlusion' && model.fields.includes('Occlusion') && model.fields.includes('Image')));

  const createNote = (modelId: number, deckId: number, values: Record<string, string>) => {
    const model = newNoteModels.find(item => item.id === modelId);
    if (!model || !activeProfile?.decks.some(item => item.id === deckId) || !collectionId || !values[model.fields[0]]?.trim()) {
      return Promise.reject(new Error('اختر قالباً ومجموعة وأدخل نص البطاقة.'));
    }
    const ordinals = model.name === 'Cloze' ? [...new Set([...values.Text.matchAll(/\{\{c([1-9]\d{0,3})::[^}]+\}\}/gi)]
      .map(match => Number(match[1]) - 1))] : [0];
    if (!ordinals.length) return Promise.reject(new Error('أضف حذفاً واحداً على الأقل مثل {{c1::نص}}.'));
    const fields = Object.fromEntries(model.fields.map(name => [name, (values[name] ?? '').replace(/[&<>\n]/g, character =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\n': '<br>' }[character] ?? character))]));
    const event = {
      id: operationId(), kind: 'note-create' as const, noteId: operationId(), profileId: selected(),
      collectionId, createdAt: new Date().toISOString(), modelId, deckId, fields, media_refs: [],
      temporaryCards: Object.fromEntries(ordinals.map(ordinal => [ordinal, operationId()])),
    };
    if (previewMode) {
      return updatePreviewProfile(state => ({ ...state, queue: [...state.queue, { event, status: 'pending' }] }));
    }
    return update(local => local.recordNewNote(event));
  };

  const escapeNoteText = (text: string) => text.replace(/[&<>\n]/g, character =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\n': '<br>' }[character] ?? character));

  const createIoNote = (
    modelId: number, deckId: number, image: LocalMedia, occlusion: string,
    textFields: Record<string, string>, ordinals: string[],
  ) => {
    const model = newNoteModels.find(item => item.id === modelId && item.name === 'Image Occlusion');
    if (!model || !activeProfile?.decks.some(item => item.id === deckId) || !collectionId || !occlusion.trim() || !ordinals.length) {
      return Promise.reject(new Error('أرفق صورة وأضف قناعاً واحداً على الأقل.'));
    }
    const ref = mediaRef(image);
    const fields = Object.fromEntries(model.fields.map(name => {
      if (name === 'Occlusion') return [name, occlusion];
      if (name === 'Image') return [name, '<img src="' + ref.name + '">'];
      return [name, escapeNoteText(textFields[name] ?? '')];
    }));
    const event = {
      id: operationId(), kind: 'note-create' as const, noteId: operationId(), profileId: selected(),
      collectionId, createdAt: new Date().toISOString(), modelId, deckId, fields, media_refs: [ref],
      temporaryCards: Object.fromEntries(ordinals.map(ordinal => [ordinal, operationId()])),
    };
    if (previewMode) {
      return updatePreviewProfile(state => {
        const media = new Map(state.media);
        media.set(ref.name, image.blob);
        return { ...state, media, queue: [...state.queue, { event, status: 'pending' }] };
      });
    }
    void navigator.storage?.persist?.().catch(() => {});
    return update(local => local.recordNewNote(event, [image]));
  };

  const editIoNote = (card: AnkiReviewCard, occlusion: string, changedTextFields: Record<string, string>) => {
    const note = activeProfile?.notes.get(card.noteId);
    if (!card.ioEdit || !note || !activeProfile || !occlusion.trim()) {
      return Promise.reject(new Error('تعذّر حفظ تعديل بطاقة إخفاء الصور.'));
    }
    const old = activeProfile.edits.get(card.noteId);
    const fields: Record<string, string> = Object.create(null);
    fields.Occlusion = occlusion;
    for (const [name, value] of Object.entries(changedTextFields)) {
      if (name !== 'Occlusion' && name !== 'Image' && Object.hasOwn(note.fields, name)) {
        fields[name] = value;
      }
    }
    const baseFields = Object.fromEntries(Object.keys(fields)
      .map(name => [name, old?.fields[name] ?? note.fields[name].value]));
    if (Object.keys(fields).every(name => baseFields[name] === fields[name])) {
      return Promise.resolve();
    }
    const preservedRefs = (old?.media_refs ?? []).filter(ref =>
      Object.values(fields).some(val => val.includes(ref.name)));
    const event: NoteEditEvent = {
      id: operationId(), kind: 'note-edit', profileId: selected(), createdAt: new Date().toISOString(),
      noteId: card.noteId, baseRevision: { note: card.baseRevision.note }, fields, media_refs: preservedRefs,
      ...(collectionId ? { collectionId, baseFields } : {}),
    };
    if (previewMode) {
      return updatePreviewProfile(state => {
        const edits = new Map(state.profile.edits);
        edits.set(card.noteId, event);
        return {
          ...state,
          profile: { ...state.profile, edits },
          queue: [...state.queue, { event, status: 'pending' }],
        };
      });
    }
    return update(local => local.recordEdit(event, old?.id ?? null, []));
  };

  const resolveConflict = (row: QueuedEvent, useOffline?: string[]) => {
    const event = row.event;
    let replacement: NoteEditEvent | undefined;
    if (event.kind === 'note-edit' && useOffline) {
      const note = row.conflict?.details?.note;
      if (!note || !collectionId || event.collectionId !== collectionId) {
        return Promise.reject(new Error('حدّث الملاحظة من الحاسوب أولاً.'));
      }
      const fields = Object.fromEntries(useOffline.filter(name => note.fields[name] && name in event.fields)
        .map(name => [name, event.fields[name]]));
      if (Object.keys(fields).length) {
        replacement = { ...event, id: operationId(), createdAt: new Date().toISOString(), fields,
          baseRevision: { note: note.mod }, baseFields: Object.fromEntries(Object.keys(fields).map(name => [name, note.fields[name].value])),
          media_refs: event.media_refs.filter(ref => Object.values(fields).some(value => value.includes(ref.name))) };
      }
    }
    if (previewMode) {
      return updatePreviewProfile(state => {
        const queue = state.queue.map(item => item.event.id === row.event.id ? { ...item, status: 'resolved' as const } : item);
        if (!replacement) return { ...state, queue };
        const edits = new Map(state.profile.edits);
        edits.set(replacement.noteId, replacement);
        return {
          ...state,
          profile: { ...state.profile, edits },
          queue: [...queue, { event: replacement, status: 'pending' as const }],
        };
      });
    }
    return update(local => local.resolveConflict(row, replacement));
  };

  const readCardMedia = useCallback((name: string) => {
    if (previewState) return Promise.resolve(previewState.media.get(name));
    return profileId && db ? db.cardMedia(profileId, name) : Promise.resolve(undefined);
  }, [previewState, db, profileId, mediaRevision]);

  return {
    config: activeConfig, snapshot, profiles: activeProfiles, profileId, settings, reviewCards, listing: activeListing, progress, queue: activeQueue,
    connectBridge, disconnectBridge, syncWithAnkiDesktop, syncChanges, collectionId,
    previewMode, previewNotice, enterPreviewMode, exitPreviewMode, triggerPreviewConflict,
    updateConfig: (changes: Partial<AnkiBridgeConfig>) => previewMode
      ? updatePreviewProfile(state => ({ ...state, config: { ...state.config, ...changes } }))
      : update(local => local.updateConnection(changes)),
    selectProfile: (id: string) => previewMode ? Promise.resolve() : update(local => local.selectProfile(id)),
    updateSettings: (changes: Partial<ProfileSettings>) => previewMode
      ? updatePreviewProfile(state => ({ ...state, profile: { ...state.profile, settings: { ...state.profile.settings, ...changes } } }))
      : update(local => local.updateProfileSettings(selected(), changes)),
    updateDeckSpecialty: (deck: string, specialty: string) => previewMode
      ? updatePreviewProfile(state => {
          const specialties = new Map(state.profile.specialties);
          specialties.set(deck, specialty);
          return { ...state, profile: { ...state.profile, specialties } };
        })
      : update(local => local.setSpecialty(selected(), deck, specialty)),
    linkCardToLecture: (id: number, lectureId: string | null) => previewMode
      ? updatePreviewProfile(state => {
          const preferences = new Map(state.profile.preferences);
          preferences.set(id, { ...preferences.get(id), lectureId });
          return { ...state, profile: { ...state.profile, preferences } };
        })
      : update(local => local.updateCardPreference(selected(), id, { lectureId })),
    toggleFlagCard: (id: number, flagged: boolean) => previewMode
      ? updatePreviewProfile(state => {
          const preferences = new Map(state.profile.preferences);
          preferences.set(id, { ...preferences.get(id), flagged });
          return { ...state, profile: { ...state.profile, preferences } };
        })
      : update(local => local.updateCardPreference(selected(), id, { flagged })),
    answerCard, editCard, readCardMedia, online, mediaUsage: activeMediaUsage, mediaMessage: activeMediaMessage,
    createNote, createIoNote, editIoNote, newNoteModels, noteDecks: activeProfile?.decks ?? [], profileQueue: activeProfileQueue, resolveConflict,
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
      await update(local => local.clearLibraryMedia());
      setMediaRevision(value => value + 1);
    },
    driveConnected: previewMode ? false : Boolean(driveToken), driveReady, driveLoading, driveConnecting, driveBusy, driveError: previewMode ? undefined : driveError, prepareDrive, connectDrive, backup,
    disconnectDrive,
    exportPending: async (zip: boolean) => {
      if (previewMode) {
        notifyPreviewDisabled();
        return;
      }
      if (!db) throw new Error(unavailable);
      const file = await emergencyExport(db, selected(), zip);
      downloadExport(file, zip ? 'anki-pending.zip' : 'anki-pending.json');
    },
  };
}
