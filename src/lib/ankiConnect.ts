import {
  AnkiBridgeConfig,
  AnkiDeckMapping,
  AnkiEase,
  AnkiReviewCard,
} from '../types/anki';
import { inferSpecialtyFromDeck, validateAnkiBridgeUrl } from './ankiCloze';

interface AnkiConnectResponse<T> {
  result: T;
  error: string | null;
}

interface RawAnkiDeckStat {
  deck_id: number;
  name: string;
  new_count: number;
  learn_count: number;
  review_count: number;
  total_in_deck: number;
}

interface RawAnkiCardInfo {
  cardId: number;
  note: number;
  deckName: string;
  question?: string;
  answer?: string;
  ord?: number;
  lapses?: number;
  interval?: number;
  fields?: Record<string, { value?: string; order?: number }>;
}

interface RawAnkiNoteInfo {
  noteId: number;
  tags: string[];
  fields: Record<string, { value?: string; order?: number }>;
}

const REQUEST_TIMEOUT_MS = 6500;

export async function invokeAnkiConnect<T>(
  config: Pick<AnkiBridgeConfig, 'url' | 'apiKey'>,
  action: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  const check = validateAnkiBridgeUrl(config.url);
  if (!check.valid) {
    throw new Error(check.error || 'رابط AnkiConnect غير صالح.');
  }

  const body: Record<string, unknown> = {
    action,
    version: 6,
    params,
  };
  if (config.apiKey.trim()) {
    body.key = config.apiKey.trim();
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(check.normalized, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`استجاب الخادم برمز خطأ (${res.status}). تأكد من إعدادات جسر AnkiConnect.`);
    }

    const data = (await res.json()) as AnkiConnectResponse<T>;
    if (data.error) {
      throw new Error(`خطأ من AnkiConnect: ${data.error}`);
    }
    return data.result;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        'انتهت مهلة الاتصال بأنكي. تأكد أن برنامج Anki مفتوح على الحاسوب وأن إضافة AnkiConnect تعمل.'
      );
    }
    if (err instanceof TypeError) {
      const httpsHint =
        typeof window !== 'undefined' &&
        window.location.protocol === 'https:' &&
        check.normalized.startsWith('http://')
          ? ' لأن الموقع يعمل عبر HTTPS، استخدم رابط HTTPS (مثل Cloudflare Tunnel أو Tailscale Serve) للربط من الآيباد.'
          : ' تأكد من تشغيل Anki وإضافة رابط هذا الموقع داخل webCorsOriginList في إعدادات AnkiConnect.';
      throw new Error(`تعذّر الوصول إلى خادم AnkiConnect.${httpsHint}`);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface LiveAnkiSyncResult {
  version: number;
  reviewedToday: number;
  decks: AnkiDeckMapping[];
  dueCards: AnkiReviewCard[];
}

function extractCardText(
  card: RawAnkiCardInfo,
  note?: RawAnkiNoteInfo
): { frontRaw: string; extraRaw: string } {
  const fields = note?.fields ?? card.fields ?? {};
  const entries = Object.entries(fields).sort(
    (a, b) => (a[1]?.order ?? 99) - (b[1]?.order ?? 99)
  );

  const byKey = (patterns: RegExp[]): string => {
    for (const pattern of patterns) {
      const found = entries.find(([k]) => pattern.test(k));
      if (found && found[1]?.value?.trim()) return found[1].value;
    }
    return '';
  };

  const frontFromField =
    byKey([/^text$/i, /^front$/i, /^question$/i, /^cloze/i]) ||
    entries[0]?.[1]?.value ||
    '';

  const extraFromField =
    byKey([/^extra$/i, /^back$/i, /^notes?$/i, /^lecture/i, /^explanation/i]) ||
    (entries[1]?.[1]?.value && entries[1]?.[1]?.value !== frontFromField
      ? entries[1][1].value
      : '');

  return {
    frontRaw: frontFromField || card.question || '',
    extraRaw: extraFromField || '',
  };
}

/**
 * Tests the AnkiConnect bridge and pulls live decks, daily reviewed count, and due cards.
 */
export async function syncLiveAnkiBridge(
  config: Pick<AnkiBridgeConfig, 'url' | 'apiKey'>,
  existingDeckSpecialtyMap: Record<string, string>,
  existingCardLectureLinks: Record<number, string>
): Promise<LiveAnkiSyncResult> {
  const version = await invokeAnkiConnect<number>(config, 'version');
  const [deckNames, reviewedToday, dueCardIds] = await Promise.all([
    invokeAnkiConnect<string[]>(config, 'deckNames'),
    invokeAnkiConnect<number>(config, 'getNumCardsReviewedToday').catch(() => 0),
    invokeAnkiConnect<number[]>(config, 'findCards', { query: 'is:due -is:suspended' }).catch(
      () => [] as number[]
    ),
  ]);

  const filteredDecks = deckNames.filter((d) => d !== 'Default' || deckNames.length === 1);
  let statsMap: Record<string, RawAnkiDeckStat> = {};
  if (filteredDecks.length > 0) {
    try {
      statsMap = await invokeAnkiConnect<Record<string, RawAnkiDeckStat>>(
        config,
        'getDeckStats',
        { decks: filteredDecks }
      );
    } catch {
      statsMap = {};
    }
  }

  const statValues = Object.values(statsMap);
  const decks: AnkiDeckMapping[] = filteredDecks.slice(0, 40).map((deckName) => {
    const stat = statValues.find((s) => s.name === deckName);
    const specialty = existingDeckSpecialtyMap[deckName] || inferSpecialtyFromDeck(deckName);
    const shortTag = deckName.replace(/\s+/g, '');
    return {
      deckName,
      specialty,
      tagPrefix: `#${shortTag}`,
      totalCards: stat?.total_in_deck ?? 0,
      dueCards: (stat?.review_count ?? 0) + (stat?.learn_count ?? 0) + (stat?.new_count ?? 0),
    };
  });

  // Pull details for up to 50 due cards so the in-app review session stays fast and responsive
  const limitedIds = dueCardIds.slice(0, 50);
  let dueCards: AnkiReviewCard[] = [];

  if (limitedIds.length > 0) {
    const rawCards = await invokeAnkiConnect<RawAnkiCardInfo[]>(config, 'cardsInfo', {
      cards: limitedIds,
    }).catch(() => [] as RawAnkiCardInfo[]);

    const noteIds = Array.from(new Set(rawCards.map((c) => c.note).filter(Boolean)));
    const rawNotes =
      noteIds.length > 0
        ? await invokeAnkiConnect<RawAnkiNoteInfo[]>(config, 'notesInfo', {
            notes: noteIds,
          }).catch(() => [] as RawAnkiNoteInfo[])
        : [];
    const notesById = new Map(rawNotes.map((n) => [n.noteId, n]));

    dueCards = rawCards.map((c) => {
      const note = notesById.get(c.note);
      const tags = note?.tags ?? [];
      const { frontRaw, extraRaw } = extractCardText(c, note);
      const specialty =
        existingDeckSpecialtyMap[c.deckName] || inferSpecialtyFromDeck(c.deckName, tags);
      return {
        cardId: c.cardId,
        noteId: c.note,
        deckName: c.deckName,
        specialty,
        tags,
        frontRaw,
        extraRaw,
        clozeOrdinal: (c.ord ?? 0) + 1,
        flagged: false,
        lapses: c.lapses ?? 0,
        intervalDays: c.interval ?? 0,
        linkedLectureId: existingCardLectureLinks[c.cardId] ?? null,
        source: 'anki',
      };
    });
  }

  return {
    version,
    reviewedToday: typeof reviewedToday === 'number' ? reviewedToday : 0,
    decks,
    dueCards,
  };
}

/**
 * Sends a card review rating (1=Again, 2=Hard, 3=Good, 4=Easy) back to PC AnkiConnect.
 */
export async function submitAnkiCardAnswer(
  config: Pick<AnkiBridgeConfig, 'url' | 'apiKey'>,
  cardId: number,
  ease: AnkiEase
): Promise<boolean> {
  try {
    const results = await invokeAnkiConnect<boolean[]>(config, 'answerCards', {
      answers: [{ cardId, ease }],
    });
    return Boolean(results?.[0]);
  } catch {
    return false;
  }
}

/**
 * Updates a note's text/extra fields directly in PC AnkiConnect when connected.
 */
export async function updateLiveAnkiNote(
  config: Pick<AnkiBridgeConfig, 'url' | 'apiKey'>,
  noteId: number,
  frontRaw: string,
  extraRaw: string
): Promise<boolean> {
  try {
    const notes = await invokeAnkiConnect<RawAnkiNoteInfo[]>(config, 'notesInfo', {
      notes: [noteId],
    });
    const note = notes[0];
    if (!note) return false;
    const fieldKeys = Object.keys(note.fields);
    const frontKey =
      fieldKeys.find((k) => /^(text|front|question)$/i.test(k)) ?? fieldKeys[0];
    const extraKey = fieldKeys.find((k) => /^(extra|back|notes?)$/i.test(k)) ?? fieldKeys[1];
    const fields: Record<string, string> = {};
    if (frontKey) fields[frontKey] = frontRaw;
    if (extraKey && extraKey !== frontKey) fields[extraKey] = extraRaw;
    await invokeAnkiConnect<null>(config, 'updateNoteFields', {
      note: { id: noteId, fields },
    });
    return true;
  } catch {
    return false;
  }
}
