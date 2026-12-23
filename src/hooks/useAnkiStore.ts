import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_ANKI_CONFIG, type AnkiBridgeConfig, type AnkiEase, type AnkiReviewCard, type AnkiSyncSnapshot } from '../types/anki';
import { toLocalDateKey } from '../utils/habitEngine';
import { inferSpecialtyFromDeck, validateAnkiBridgeUrl } from '../lib/ankiCloze';
import { downloadAnkiSnapshot, readBridgeDecks, type BridgeDecks } from '../lib/ankiConnect';
import { DEFAULT_PROFILE_SETTINGS, inSelection, openAnkiDb, type AnkiDb, type CollectionMeta, type LocalAnkiProfile, type ProfileSettings } from '../lib/ankiDb';
import { cardContent, isSafeTextEdit } from '../lib/ankiRender';
import { AnkiDrive, backupPending, DriveError, loadGoogleIdentity, requestDriveToken, type DriveToken } from '../lib/ankiDrive';
import { downloadExport, emergencyExport } from '../lib/ankiExport';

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
const operationId = () => crypto.randomUUID();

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
    const edits = pending?.baseRevision.note === note.mod ? pending.fields : undefined;
    const specialty = profile.specialties.get(card.deckName) ?? inferSpecialtyFromDeck(card.deckName, note.tags);
    const record: AnkiReviewCard = {
      ...cardContent(card, note, profile.models.get(card.modelName), edits),
      cardId: card.cardId, noteId: card.note, deckName: card.deckName, specialty,
      tags: note.tags, flagged: prefs?.flagged ?? Boolean(card.flags), lapses: card.lapses,
      linkedLectureId: prefs?.lectureId ?? null, baseRevision: { card: card.mod, note: note.mod },
      previousReviewId: progress?.id ?? null,
    };
    const count = counts.get(card.deckName) ?? { total: 0, due: 0 };
    count.total++;
    if (!progress || progress.rating === 1) {
      if (inSelection(card, { deck: '', subdecks: true, horizon: 'today' }, now)) {
        count.due++;
        dueCards.push(record);
      }
      if (inSelection(card, settings, now)) cards.push(record);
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
  const [status, setStatus] = useState<AnkiSyncSnapshot['status']>('idle');
  const [error, setError] = useState<string | null>(null);
  const [listing, setListing] = useState<BridgeDecks>();
  const [progress, setProgress] = useState<{ loaded: number; total: number }>();
  const [driveToken, setDriveToken] = useState<DriveToken>();
  const [driveReady, setDriveReady] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string>();
  const [now, setNow] = useState(() => new Date());
  const bridge = useRef<{ url: string; token: string; listing: BridgeDecks } | undefined>(undefined);
  const busy = useRef(false);
  const backupBusy = useRef(false);
  const driveSession = useRef<AbortController | undefined>(undefined);
  const refreshVersion = useRef(0);

  const refresh = useCallback(async (local: AnkiDb) => {
    const version = ++refreshVersion.current;
    const [connection, all] = await Promise.all([local.connection(), local.profiles()]);
    const selected = all.selected;
    const [next, rows] = selected ? await Promise.all([local.readProfile(selected), local.queue(selected)]) : [undefined, []];
    if (version !== refreshVersion.current) return;
    setConfig(connection);
    setProfiles(all.profiles);
    setProfile(next);
    setQueue({
      pending: rows.filter(row => row.status === 'pending').length,
      backedUp: rows.filter(row => row.status === 'backed-up-awaiting-merge').length,
    });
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

  const disconnectBridge = () => {
    bridge.current = undefined;
    setListing(undefined);
    setStatus('idle');
  };

  const profileId = profile?.meta?.profileId;
  const settings = profile?.settings ?? DEFAULT_PROFILE_SETTINGS;

  async function download(selection: ProfileSettings = settings, session = bridge.current) {
    if (!session || !db) throw new Error('اربط جسر الحاسوب لتنزيل البطاقات.');
    setStatus('syncing');
    void navigator.storage?.persist?.().catch(() => {});
    const data = await downloadAnkiSnapshot(session.url, session.token, selection, session.listing.profileId, (loaded, total) => {
      setProgress({ loaded, total });
    });
    await update(async local => {
      await local.installSnapshot(data, {
        flags: legacyRecord<Record<string, boolean>>(legacyKeys.flags) as Record<string, boolean>,
        links: legacyRecord<Record<string, string>>(legacyKeys.links) as Record<string, string>,
        specialties: legacyRecord<Record<string, string>>(legacyKeys.specialties) as Record<string, string>,
      });
    });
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

  const connectBridge = (rawUrl: string, token: string) => withBridge(async () => {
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

  const syncWithAnkiDesktop = (selection?: ProfileSettings) => {
    if (!bridge.current) {
      setError('اربط جسر الحاسوب لتنزيل البطاقات.');
      return Promise.resolve();
    }
    const session = bridge.current;
    const previous = profiles.find(item => item.profileId === session.listing.profileId)?.selection;
    return withBridge(() => download(selection ?? previous ?? DEFAULT_PROFILE_SETTINGS, session));
  };

  const backup = useCallback(async () => {
    const session = driveSession.current;
    if (!db || !profileId || !driveToken || !session || backupBusy.current) return;
    backupBusy.current = true;
    setDriveBusy(true);
    setDriveError(undefined);
    try {
      await update(local => backupPending(local, new AnkiDrive(driveToken, session.signal), profileId));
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
  }, [db, profileId, driveToken, update, refresh]);

  useEffect(() => {
    if (!driveToken) return;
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
  }, [backup, driveToken, queue.pending]);

  function disconnectDrive() {
    driveSession.current?.abort();
    driveSession.current = undefined;
    setDriveToken(undefined);
  }

  async function connectDrive() {
    setDriveError(undefined);
    try {
      if (!driveReady) {
        await loadGoogleIdentity();
        setDriveReady(true);
        return;
      }
      const token = await requestDriveToken();
      const session = new AbortController();
      const drive = new AnkiDrive(token, session.signal);
      const root = await drive.resolveRoot(await db?.rootHint());
      await db?.saveRootHint(root);
      driveSession.current?.abort();
      driveSession.current = session;
      setDriveToken(token);
    } catch (failure) { setDriveError(message(failure)); }
  }

  const { reviewCards, dueCards, decks } = useMemo(() => profile ? buildReviewCards(profile, now.toISOString()) :
    { reviewCards: [], dueCards: [], decks: [] }, [profile, now]);
  const today = toLocalDateKey(now);
  let streakDays = 0;
  if (profile) {
    const day = new Date(now);
    if (!profile.daily.has(today)) day.setDate(day.getDate() - 1);
    while (profile.daily.has(toLocalDateKey(day))) {
      streakDays++;
      day.setDate(day.getDate() - 1);
    }
  }
  const snapshot: AnkiSyncSnapshot = {
    status, lastError: error, lastSyncedAt: profile?.meta?.lastSyncTimestamp ?? null,
    reviewedToday: ((profile?.meta && toLocalDateKey(new Date(profile.meta.capturedAt)) === today) ?
      profile.meta.reviewedToday : 0) + (profile?.daily.get(today) ?? 0),
    streakDays, dueCards, decks, isLiveConnected: status === 'connected',
  };

  function selected() {
    if (!profileId) throw new Error('اختر ملف أنكي المحفوظ.');
    return profileId;
  }

  const answerCard = (card: AnkiReviewCard, rating: AnkiEase, durationMs: number) => update(local => {
    const at = new Date();
    return local.recordReview({
      id: operationId(), kind: 'review', profileId: selected(), createdAt: at.toISOString(), media_refs: [],
      cardId: card.cardId, noteId: card.noteId, baseRevision: card.baseRevision, rating, durationMs,
    }, card.previousReviewId, toLocalDateKey(at));
  });

  const editCard = (card: AnkiReviewCard, values: Record<string, string>) => update(local => {
    const fields: Record<string, string> = Object.create(null);
    const note = profile?.notes.get(card.noteId);
    if (!card.editFields || !note || !profile) throw new Error('هذا النص غير قابل للتعديل الآمن.');
    for (const field of card.editFields) {
      const value = values[field.name]?.trim();
      if (value === undefined || !isSafeTextEdit(note.fields[field.name].value, value)) {
        throw new Error('أدخل نصاً صالحاً مع إبقاء أرقام الحذف كما هي.');
      }
      fields[field.name] = value;
    }
    const old = profile.edits.get(card.noteId);
    if (card.editFields.every(field => field.value === fields[field.name])) return Promise.resolve();
    return local.recordEdit({
      id: operationId(), kind: 'note-edit', profileId: selected(), createdAt: new Date().toISOString(),
      noteId: card.noteId, baseRevision: { note: card.baseRevision.note }, fields, media_refs: [],
    }, old?.id ?? null);
  });

  return {
    config, snapshot, profiles, profileId, settings, reviewCards, listing, progress, queue,
    connectBridge, disconnectBridge, syncWithAnkiDesktop,
    updateConfig: (changes: Partial<AnkiBridgeConfig>) => update(local => local.updateConnection(changes)),
    selectProfile: (id: string) => update(local => local.selectProfile(id)),
    updateSettings: (changes: Partial<ProfileSettings>) => update(local => local.updateProfileSettings(selected(), changes)),
    updateDeckSpecialty: (deck: string, specialty: string) => update(local => local.setSpecialty(selected(), deck, specialty)),
    linkCardToLecture: (id: number, lectureId: string | null) => update(local => local.updateCardPreference(selected(), id, { lectureId })),
    toggleFlagCard: (id: number, flagged: boolean) => update(local => local.updateCardPreference(selected(), id, { flagged })),
    answerCard, editCard,
    driveConnected: Boolean(driveToken), driveReady, driveBusy, driveError, connectDrive, backup,
    disconnectDrive,
    exportPending: async (zip: boolean) => {
      if (!db) throw new Error(unavailable);
      const file = await emergencyExport(db, selected(), zip);
      downloadExport(file, zip ? 'anki-pending.zip' : 'anki-pending.json');
    },
  };
}
