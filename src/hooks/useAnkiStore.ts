import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AnkiBridgeConfig,
  AnkiDeckMapping,
  AnkiEase,
  AnkiReviewCard,
  AnkiSyncSnapshot,
  ANKI_CONSTRAINTS,
} from '../types/anki';
import {
  submitAnkiCardAnswer,
  syncLiveAnkiBridge,
  updateLiveAnkiNote,
} from '../lib/ankiConnect';
import { DEFAULT_ANKI_DECKS, DEFAULT_PREVIEW_ANKI_CARDS } from '../utils/ankiSeedData';

const ANKI_CONFIG_KEY = 'iqa_anki_bridge_config_v1';
const ANKI_DECK_MAP_KEY = 'iqa_anki_deck_specialty_map_v1';
const ANKI_CARD_LINKS_KEY = 'iqa_anki_card_lecture_links_v1';
const ANKI_DAILY_LOG_KEY = 'iqa_anki_daily_progress_v1';
const ANKI_FLAGS_KEY = 'iqa_anki_flagged_cards_v1';

interface StoredDailyProgress {
  dateKey: string;
  reviewedToday: number;
  streakDays: number;
}

function loadBridgeConfig(): AnkiBridgeConfig {
  try {
    const raw = localStorage.getItem(ANKI_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AnkiBridgeConfig>;
      return {
        url:
          typeof parsed.url === 'string' && parsed.url.trim()
            ? parsed.url.trim().slice(0, ANKI_CONSTRAINTS.maxBridgeUrlLength)
            : ANKI_CONSTRAINTS.defaultBridgeUrl,
        apiKey:
          typeof parsed.apiKey === 'string'
            ? parsed.apiKey.slice(0, ANKI_CONSTRAINTS.maxApiKeyLength)
            : '',
        autoSyncOnOpen: Boolean(parsed.autoSyncOnOpen),
        dailyCardGoal:
          typeof parsed.dailyCardGoal === 'number' && Number.isFinite(parsed.dailyCardGoal)
            ? Math.max(
                ANKI_CONSTRAINTS.minDailyCardGoal,
                Math.min(ANKI_CONSTRAINTS.maxDailyCardGoal, Math.round(parsed.dailyCardGoal))
              )
            : ANKI_CONSTRAINTS.defaultDailyCardGoal,
      };
    }
  } catch {
    // ignore corrupted local storage
  }
  return {
    url: ANKI_CONSTRAINTS.defaultBridgeUrl,
    apiKey: '',
    autoSyncOnOpen: false,
    dailyCardGoal: ANKI_CONSTRAINTS.defaultDailyCardGoal,
  };
}

function loadRecord<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    // ignore
  }
  return fallback;
}

function loadDailyProgress(todayKey: string): StoredDailyProgress {
  const stored = loadRecord<StoredDailyProgress | null>(ANKI_DAILY_LOG_KEY, null);
  if (stored && stored.dateKey === todayKey) {
    return stored;
  }
  // Keep previous streak if user reviewed yesterday or start fresh for new day
  const previousStreak = stored && stored.reviewedToday > 0 ? stored.streakDays : 0;
  return {
    dateKey: todayKey,
    reviewedToday: 0,
    streakDays: previousStreak,
  };
}

export function useAnkiStore(todayKey: string) {
  const [config, setConfig] = useState<AnkiBridgeConfig>(() => loadBridgeConfig());
  const [deckSpecialtyMap, setDeckSpecialtyMap] = useState<Record<string, string>>(() =>
    loadRecord<Record<string, string>>(ANKI_DECK_MAP_KEY, {})
  );
  const [cardLectureLinks, setCardLectureLinks] = useState<Record<number, string>>(() =>
    loadRecord<Record<number, string>>(ANKI_CARD_LINKS_KEY, {})
  );
  const [flaggedIds, setFlaggedIds] = useState<Record<number, boolean>>(() =>
    loadRecord<Record<number, boolean>>(ANKI_FLAGS_KEY, {})
  );
  const [dailyProgress, setDailyProgress] = useState<StoredDailyProgress>(() =>
    loadDailyProgress(todayKey)
  );

  const [snapshot, setSnapshot] = useState<AnkiSyncSnapshot>(() => {
    const savedMap = loadRecord<Record<string, string>>(ANKI_DECK_MAP_KEY, {});
    const savedLinks = loadRecord<Record<number, string>>(ANKI_CARD_LINKS_KEY, {});
    const savedFlags = loadRecord<Record<number, boolean>>(ANKI_FLAGS_KEY, {});
    const prog = loadDailyProgress(todayKey);

    const decks: AnkiDeckMapping[] = DEFAULT_ANKI_DECKS.map((d) => ({
      ...d,
      specialty: savedMap[d.deckName] || d.specialty,
    }));

    const dueCards: AnkiReviewCard[] = DEFAULT_PREVIEW_ANKI_CARDS.map((c) => ({
      ...c,
      specialty: savedMap[c.deckName] || c.specialty,
      flagged: Boolean(savedFlags[c.cardId] ?? c.flagged),
      linkedLectureId:
        savedLinks[c.cardId] !== undefined ? savedLinks[c.cardId] || null : c.linkedLectureId,
    }));

    return {
      status: 'idle',
      lastSyncedAt: null,
      lastError: null,
      ankiVersion: null,
      reviewedToday: prog.reviewedToday,
      streakDays: prog.streakDays,
      decks,
      dueCards,
      isLiveConnected: false,
    };
  });

  const autoSyncAttemptedRef = useRef(false);

  // Persist local Anki preferences (strictly on-device; never uploaded to Firestore)
  useEffect(() => {
    try {
      localStorage.setItem(ANKI_CONFIG_KEY, JSON.stringify(config));
    } catch {
      // ignore quota errors
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(ANKI_DECK_MAP_KEY, JSON.stringify(deckSpecialtyMap));
    } catch {
      // ignore
    }
  }, [deckSpecialtyMap]);

  useEffect(() => {
    try {
      localStorage.setItem(ANKI_CARD_LINKS_KEY, JSON.stringify(cardLectureLinks));
    } catch {
      // ignore
    }
  }, [cardLectureLinks]);

  useEffect(() => {
    try {
      localStorage.setItem(ANKI_FLAGS_KEY, JSON.stringify(flaggedIds));
    } catch {
      // ignore
    }
  }, [flaggedIds]);

  useEffect(() => {
    try {
      localStorage.setItem(ANKI_DAILY_LOG_KEY, JSON.stringify(dailyProgress));
    } catch {
      // ignore
    }
  }, [dailyProgress]);

  const updateConfig = useCallback((partial: Partial<AnkiBridgeConfig>) => {
    setConfig((prev) => ({
      ...prev,
      ...partial,
      url:
        partial.url !== undefined
          ? partial.url.slice(0, ANKI_CONSTRAINTS.maxBridgeUrlLength)
          : prev.url,
      apiKey:
        partial.apiKey !== undefined
          ? partial.apiKey.slice(0, ANKI_CONSTRAINTS.maxApiKeyLength)
          : prev.apiKey,
      dailyCardGoal:
        partial.dailyCardGoal !== undefined
          ? Math.max(
              ANKI_CONSTRAINTS.minDailyCardGoal,
              Math.min(ANKI_CONSTRAINTS.maxDailyCardGoal, Math.round(partial.dailyCardGoal))
            )
          : prev.dailyCardGoal,
    }));
  }, []);

  const syncWithAnkiDesktop = useCallback(
    async (overrideConfig?: Pick<AnkiBridgeConfig, 'url' | 'apiKey'>): Promise<boolean> => {
      const targetConfig = overrideConfig ?? config;
      setSnapshot((prev) => ({ ...prev, status: 'syncing', lastError: null }));

      try {
        const result = await syncLiveAnkiBridge(
          targetConfig,
          deckSpecialtyMap,
          cardLectureLinks
        );
        const enrichedCards = result.dueCards.map((c) => ({
          ...c,
          flagged: Boolean(flaggedIds[c.cardId]),
        }));

        const nextReviewed = Math.max(dailyProgress.reviewedToday, result.reviewedToday);
        const nextStreak =
          nextReviewed > 0 ? Math.max(1, dailyProgress.streakDays) : dailyProgress.streakDays;

        setDailyProgress({
          dateKey: todayKey,
          reviewedToday: nextReviewed,
          streakDays: nextStreak,
        });

        setSnapshot({
          status: 'connected',
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
          ankiVersion: result.version,
          reviewedToday: nextReviewed,
          streakDays: nextStreak,
          decks: result.decks.length > 0 ? result.decks : DEFAULT_ANKI_DECKS,
          dueCards: enrichedCards,
          isLiveConnected: true,
        });
        return true;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'تعذّر الاتصال بجسر AnkiConnect على الحاسوب.';
        setSnapshot((prev) => ({
          ...prev,
          status: 'error',
          lastError: msg,
          isLiveConnected: false,
        }));
        return false;
      }
    },
    [config, deckSpecialtyMap, cardLectureLinks, flaggedIds, dailyProgress, todayKey]
  );

  // Optional auto-sync on app launch when explicitly enabled by user
  useEffect(() => {
    if (autoSyncAttemptedRef.current || !config.autoSyncOnOpen || !config.url.trim()) return;
    autoSyncAttemptedRef.current = true;
    void syncWithAnkiDesktop();
  }, [config.autoSyncOnOpen, config.url, syncWithAnkiDesktop]);

  const updateDeckSpecialty = useCallback((deckName: string, specialty: string) => {
    const clean = specialty.trim() || 'Other';
    setDeckSpecialtyMap((prev) => ({ ...prev, [deckName]: clean }));
    setSnapshot((prev) => ({
      ...prev,
      decks: prev.decks.map((d) => (d.deckName === deckName ? { ...d, specialty: clean } : d)),
      dueCards: prev.dueCards.map((c) => (c.deckName === deckName ? { ...c, specialty: clean } : c)),
    }));
  }, []);

  const linkCardToLecture = useCallback((cardId: number, lectureId: string | null) => {
    setCardLectureLinks((prev) => ({ ...prev, [cardId]: lectureId ?? '' }));
    setSnapshot((prev) => ({
      ...prev,
      dueCards: prev.dueCards.map((c) =>
        c.cardId === cardId ? { ...c, linkedLectureId: lectureId } : c
      ),
    }));
  }, []);

  const toggleFlagCard = useCallback((cardId: number) => {
    setFlaggedIds((prev) => {
      const next = !prev[cardId];
      return { ...prev, [cardId]: next };
    });
    setSnapshot((prev) => ({
      ...prev,
      dueCards: prev.dueCards.map((c) =>
        c.cardId === cardId ? { ...c, flagged: !c.flagged } : c
      ),
    }));
  }, []);

  const editCardContent = useCallback(
    async (cardId: number, noteId: number, frontRaw: string, extraRaw: string): Promise<boolean> => {
      const cleanFront = frontRaw.trim();
      const cleanExtra = extraRaw.trim();
      if (!cleanFront) return false;

      setSnapshot((prev) => ({
        ...prev,
        dueCards: prev.dueCards.map((c) =>
          c.cardId === cardId ? { ...c, frontRaw: cleanFront, extraRaw: cleanExtra } : c
        ),
      }));

      if (snapshot.isLiveConnected) {
        return updateLiveAnkiNote(config, noteId, cleanFront, cleanExtra);
      }
      return true;
    },
    [config, snapshot.isLiveConnected]
  );

  const answerCard = useCallback(
    async (cardId: number, ease: AnkiEase): Promise<void> => {
      const card = snapshot.dueCards.find((c) => c.cardId === cardId);
      if (!card) return;

      // Push rating to PC AnkiConnect if live connected
      if (snapshot.isLiveConnected && card.source === 'anki') {
        void submitAnkiCardAnswer(config, cardId, ease);
      }

      const nextReviewed = snapshot.reviewedToday + 1;
      const nextStreak = Math.max(1, snapshot.streakDays);

      setDailyProgress({
        dateKey: todayKey,
        reviewedToday: nextReviewed,
        streakDays: nextStreak,
      });

      setSnapshot((prev) => {
        // If user rated "Again" (1), re-queue card near the end of the session; otherwise remove from due queue
        const remaining = prev.dueCards.filter((c) => c.cardId !== cardId);
        const nextDueCards =
          ease === 1
            ? [...remaining, { ...card, lapses: card.lapses + 1 }]
            : remaining;

        return {
          ...prev,
          reviewedToday: nextReviewed,
          streakDays: nextStreak,
          dueCards: nextDueCards,
          decks: prev.decks.map((d) =>
            d.deckName === card.deckName && ease !== 1
              ? { ...d, dueCards: Math.max(0, d.dueCards - 1) }
              : d
          ),
        };
      });
    },
    [config, snapshot.dueCards, snapshot.isLiveConnected, snapshot.reviewedToday, snapshot.streakDays, todayKey]
  );

  const resetPreviewDeck = useCallback(() => {
    const dueCards: AnkiReviewCard[] = DEFAULT_PREVIEW_ANKI_CARDS.map((c) => ({
      ...c,
      specialty: deckSpecialtyMap[c.deckName] || c.specialty,
      flagged: Boolean(flaggedIds[c.cardId] ?? c.flagged),
      linkedLectureId:
        cardLectureLinks[c.cardId] !== undefined
          ? cardLectureLinks[c.cardId] || null
          : c.linkedLectureId,
    }));
    setSnapshot((prev) => ({
      ...prev,
      dueCards,
      decks: DEFAULT_ANKI_DECKS.map((d) => ({
        ...d,
        specialty: deckSpecialtyMap[d.deckName] || d.specialty,
      })),
    }));
  }, [deckSpecialtyMap, flaggedIds, cardLectureLinks]);

  return {
    config,
    snapshot,
    updateConfig,
    syncWithAnkiDesktop,
    updateDeckSpecialty,
    linkCardToLecture,
    toggleFlagCard,
    editCardContent,
    answerCard,
    resetPreviewDeck,
  };
}
