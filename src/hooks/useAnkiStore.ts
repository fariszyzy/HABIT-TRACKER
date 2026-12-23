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

  const disconnectBridge = () => {
    bridge.current = undefined;
    setListing(undefined);
    setStatus('idle');
  };

  const profileId = profile?.meta?.profileId;
  const collectionId = profile?.meta?.collectionId;
  const settings = profile?.settings ?? DEFAULT_PROFILE_SETTINGS;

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

  const syncWithAnkiDesktop = (selection?: ProfileSettings, includeMedia = true) => {
    if (!bridge.current) {
      setError('اربط جسر الحاسوب لتنزيل البطاقات.');
      return Promise.resolve();
    }
    const session = bridge.current;
    const previous = profiles.find(item => item.profileId === session.listing.profileId)?.selection;
    return withBridge(() => download(selection ?? previous ?? DEFAULT_PROFILE_SETTINGS, session, includeMedia));
  };

  const syncChanges = () => withBridge(async () => {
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

  const triggerDriveIngest = () => withBridge(async () => {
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

  const backup = useCallback(async () => {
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
  }, [db, pendingProfiles, driveToken, update, refresh]);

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

  const prepareDrive = useCallback(async () => {
    if (!navigator.onLine || driveReady) return;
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
  }, [driveReady]);

  useEffect(() => {
    if (queue.pending && online && !driveToken) void prepareDrive();
  }, [queue.pending, online, driveToken, prepareDrive]);

  async function connectDrive() {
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

  const { reviewCards, dueCards, decks } = useMemo(() => profile ? buildReviewCards(profile, now.toISOString()) :
    { reviewCards: [], dueCards: [], decks: [] }, [profile, now]);
  const today = toLocalDateKey(now);
  const localToday = collectionId ? profileQueue.filter(({ event, status }) => event.kind === 'review' &&
    event.collectionId === collectionId && status !== 'resolved' && status !== 'conflict' &&
    toLocalDateKey(new Date(event.createdAt)) === today).length : profile?.daily.get(today) ?? 0;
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
      profile.meta.reviewedToday : 0) + localToday,
    streakDays, dueCards, decks, isLiveConnected: status === 'connected',
  };

  function selected() {
    if (!profileId) throw new Error('اختر ملف أنكي المحفوظ.');
    return profileId;
  }

  const answerCard = (card: AnkiReviewCard, rating: AnkiEase, durationMs: number) => update(local => {
    if (card.kind === 'unsupported' || card.kind === 'image-occlusion' && !card.rich) {
      throw new Error('قالب البطاقة غير متاح للمراجعة.');
    }
    const at = new Date();
    const saved = profile?.cards.find(item => item.cardId === card.cardId);
    const preset = profile?.decks.find(item => item.name === card.deckName)?.config;
    const clock = profile?.meta?.scheduler;
    const provisional = collectionId && saved && clock && (saved.type === 0 || typeof saved.stability === 'number')
      ? provisionalReview(saved, profile?.progress.get(card.cardId), preset, clock, at, rating) : undefined;
    return local.recordReview({
      id: operationId(), kind: 'review', profileId: selected(), createdAt: at.toISOString(), media_refs: [],
      cardId: card.cardId, noteId: card.noteId, baseRevision: card.baseRevision, rating,
      durationMs: Math.min(durationMs, maxDuration(preset)),
      ...(collectionId ? { collectionId, previousReviewId: card.previousReviewId, provisional } : {}),
    }, card.previousReviewId, toLocalDateKey(at));
  });

  const editCard = (card: AnkiReviewCard, values: Record<string, string>, added: Record<string, LocalMedia[]> = {},
    removed: Record<string, string[]> = {}) => update(local => {
    const fields: Record<string, string> = Object.create(null);
    const note = profile?.notes.get(card.noteId);
    if (!card.editFields || !note || !profile) throw new Error('هذا النص غير قابل للتعديل الآمن.');
    const refs = new Map<string, ReturnType<typeof mediaRef>>();
    const attachments: LocalMedia[] = [];
    for (const field of card.editFields) {
      const value = field.attachmentOnly ? field.value : values[field.name];
      if (value === undefined || !field.attachmentOnly && value !== field.value && !isSafeTextEdit(note.fields[field.name].value, value)) {
        throw new Error('أدخل نصاً صالحاً مع إبقاء أرقام الحذف كما هي.');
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
    const old = profile.edits.get(card.noteId);
    if (card.editFields.every(field => (old?.fields[field.name] ?? note.fields[field.name].value) === fields[field.name])) {
      return Promise.resolve();
    }
    void navigator.storage?.persist?.().catch(() => {});
    return local.recordEdit({
      id: operationId(), kind: 'note-edit', profileId: selected(), createdAt: new Date().toISOString(),
      noteId: card.noteId, baseRevision: { note: card.baseRevision.note }, fields, media_refs: [...refs.values()],
      ...(collectionId ? { collectionId, baseFields: Object.fromEntries(Object.keys(fields)
        .map(name => [name, old?.fields[name] ?? note.fields[name].value])) } : {}),
    }, old?.id ?? null, attachments);
  });

  const newNoteModels = [...(profile?.models.values() ?? [])].filter(model =>
    (model.name === 'Basic' && model.fields.join('\0') === 'Front\0Back') ||
    (model.name === 'Cloze' && model.fields.join('\0') === 'Text\0Back Extra') ||
    (model.name === 'Image Occlusion' && model.fields.includes('Occlusion') && model.fields.includes('Image')));

  const createNote = (modelId: number, deckId: number, values: Record<string, string>) => update(local => {
    const model = newNoteModels.find(item => item.id === modelId);
    if (!model || !profile?.decks.some(item => item.id === deckId) || !collectionId || !values[model.fields[0]]?.trim()) {
      throw new Error('اختر قالباً ومجموعة وأدخل نص البطاقة.');
    }
    const ordinals = model.name === 'Cloze' ? [...new Set([...values.Text.matchAll(/\{\{c([1-9]\d{0,3})::[^}]+\}\}/gi)]
      .map(match => Number(match[1]) - 1))] : [0];
    if (!ordinals.length) throw new Error('أضف حذفاً واحداً على الأقل مثل {{c1::نص}}.');
    const fields = Object.fromEntries(model.fields.map(name => [name, (values[name] ?? '').replace(/[&<>\n]/g, character =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\n': '<br>' }[character] ?? character))]));
    return local.recordNewNote({ id: operationId(), kind: 'note-create', noteId: operationId(), profileId: selected(),
      collectionId, createdAt: new Date().toISOString(), modelId, deckId, fields, media_refs: [],
      temporaryCards: Object.fromEntries(ordinals.map(ordinal => [ordinal, operationId()])),
    });
  });

  const escapeNoteText = (text: string) => text.replace(/[&<>\n]/g, character =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\n': '<br>' }[character] ?? character));

  const createIoNote = (
    modelId: number, deckId: number, image: LocalMedia, occlusion: string,
    textFields: Record<string, string>, ordinals: string[],
  ) => update(local => {
    const model = newNoteModels.find(item => item.id === modelId && item.name === 'Image Occlusion');
    if (!model || !profile?.decks.some(item => item.id === deckId) || !collectionId || !occlusion.trim() || !ordinals.length) {
      throw new Error('أرفق صورة وأضف قناعاً واحداً على الأقل.');
    }
    const ref = mediaRef(image);
    const fields = Object.fromEntries(model.fields.map(name => {
      if (name === 'Occlusion') return [name, occlusion];
      if (name === 'Image') return [name, '<img src="' + ref.name + '">'];
      return [name, escapeNoteText(textFields[name] ?? '')];
    }));
    void navigator.storage?.persist?.().catch(() => {});
    return local.recordNewNote({
      id: operationId(), kind: 'note-create', noteId: operationId(), profileId: selected(),
      collectionId, createdAt: new Date().toISOString(), modelId, deckId, fields, media_refs: [ref],
      temporaryCards: Object.fromEntries(ordinals.map(ordinal => [ordinal, operationId()])),
    }, [image]);
  });

  const editIoNote = (card: AnkiReviewCard, occlusion: string, changedTextFields: Record<string, string>) => update(local => {
    const note = profile?.notes.get(card.noteId);
    if (!card.ioEdit || !note || !profile || !occlusion.trim()) {
      throw new Error('تعذّر حفظ تعديل بطاقة إخفاء الصور.');
    }
    const old = profile.edits.get(card.noteId);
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
    return local.recordEdit({
      id: operationId(), kind: 'note-edit', profileId: selected(), createdAt: new Date().toISOString(),
      noteId: card.noteId, baseRevision: { note: card.baseRevision.note }, fields, media_refs: preservedRefs,
      ...(collectionId ? { collectionId, baseFields } : {}),
    }, old?.id ?? null, []);
  });

  const resolveConflict = (row: QueuedEvent, useOffline?: string[]) => update(async local => {
    const event = row.event;
    let replacement: NoteEditEvent | undefined;
    if (event.kind === 'note-edit' && useOffline) {
      const note = row.conflict?.details?.note;
      if (!note || !collectionId || event.collectionId !== collectionId) throw new Error('حدّث الملاحظة من الحاسوب أولاً.');
      const fields = Object.fromEntries(useOffline.filter(name => note.fields[name] && name in event.fields)
        .map(name => [name, event.fields[name]]));
      if (Object.keys(fields).length) {
        replacement = { ...event, id: operationId(), createdAt: new Date().toISOString(), fields,
          baseRevision: { note: note.mod }, baseFields: Object.fromEntries(Object.keys(fields).map(name => [name, note.fields[name].value])),
          media_refs: event.media_refs.filter(ref => Object.values(fields).some(value => value.includes(ref.name))) };
      }
    }
    await local.resolveConflict(row, replacement);
  });

  const readCardMedia = useCallback((name: string) => profileId && db
    ? db.cardMedia(profileId, name) : Promise.resolve(undefined), [db, profileId, mediaRevision]);

  return {
    config, snapshot, profiles, profileId, settings, reviewCards, listing, progress, queue,
    connectBridge, disconnectBridge, syncWithAnkiDesktop, syncChanges, collectionId,
    updateConfig: (changes: Partial<AnkiBridgeConfig>) => update(local => local.updateConnection(changes)),
    selectProfile: (id: string) => update(local => local.selectProfile(id)),
    updateSettings: (changes: Partial<ProfileSettings>) => update(local => local.updateProfileSettings(selected(), changes)),
    updateDeckSpecialty: (deck: string, specialty: string) => update(local => local.setSpecialty(selected(), deck, specialty)),
    linkCardToLecture: (id: number, lectureId: string | null) => update(local => local.updateCardPreference(selected(), id, { lectureId })),
    toggleFlagCard: (id: number, flagged: boolean) => update(local => local.updateCardPreference(selected(), id, { flagged })),
    answerCard, editCard, readCardMedia, online, mediaUsage, mediaMessage,
    createNote, createIoNote, editIoNote, newNoteModels, noteDecks: profile?.decks ?? [], profileQueue, resolveConflict,
    triggerDriveIngest,
    undoReview: () => update(local => local.undoReview(selected())),
    clearLibraryMedia: async () => {
      await update(local => local.clearLibraryMedia());
      setMediaRevision(value => value + 1);
    },
    driveConnected: Boolean(driveToken), driveReady, driveLoading, driveConnecting, driveBusy, driveError, prepareDrive, connectDrive, backup,
    disconnectDrive,
    exportPending: async (zip: boolean) => {
      if (!db) throw new Error(unavailable);
      const file = await emergencyExport(db, selected(), zip);
      downloadExport(file, zip ? 'anki-pending.zip' : 'anki-pending.json');
    },
  };
}
