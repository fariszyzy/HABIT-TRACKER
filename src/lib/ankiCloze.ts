import { AnkiReviewCard, LectureAnkiSummary } from '../types/anki';
import { LectureTopic } from '../types/smle';

export type ClozeSegment =
  | { type: 'text'; text: string }
  | {
      type: 'cloze';
      ordinal: number;
      answer: string;
      hint: string | null;
      isTarget: boolean;
    };

const HTML_ENTITY_MAP: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&ndash;': '–',
  '&mdash;': '—',
  '&le;': '≤',
  '&ge;': '≥',
  '&rarr;': '→',
  '&larr;': '←',
};

/**
 * Safely converts untrusted Anki HTML strings into clean plain text
 * without ever using innerHTML / dangerouslySetInnerHTML.
 */
export function stripAnkiHtml(raw: string): string {
  if (!raw) return '';
  let text = raw
    // Drop <style> and <script> blocks entirely
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(style|script|noscript|template|title)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    // Preserve logical line breaks
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    // Strip all remaining HTML tags safely
    .replace(/<[^>]+>/g, '');

  // Decode named and numeric HTML entities safely
  text = text.replace(/&[a-zA-Z]+;/g, (match) => HTML_ENTITY_MAP[match.toLowerCase()] ?? match);
  text = text.replace(/&#(\d+);/g, (_, dec: string) => {
    const code = Number.parseInt(dec, 10);
    return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : '';
  });
  text = text.replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
    const code = Number.parseInt(hex, 16);
    return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : '';
  });

  // Normalize excessive blank lines and trailing whitespace
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parses Anki cloze deletions (`{{c1::answer::optional hint}}`) into safe,
 * structured React-renderable segments.
 */
export function parseAnkiCloze(rawText: string, activeOrdinal = 1): ClozeSegment[] {
  const clean = stripAnkiHtml(rawText);
  if (!clean) return [];

  const segments: ClozeSegment[] = [];
  const regex = /\{\{c(\d+)::([\s\S]*?)\}\}/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(clean)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', text: clean.slice(lastIndex, match.index) });
    }
    const ordinal = Math.max(1, Number.parseInt(match[1], 10) || 1);
    const body = match[2];
    const separatorIdx = body.indexOf('::');
    const answer = (separatorIdx >= 0 ? body.slice(0, separatorIdx) : body).trim();
    const hint =
      separatorIdx >= 0 ? body.slice(separatorIdx + 2).trim() || null : null;

    segments.push({
      type: 'cloze',
      ordinal,
      answer,
      hint,
      isTarget: ordinal === activeOrdinal,
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < clean.length) {
    segments.push({ type: 'text', text: clean.slice(lastIndex) });
  }

  return segments;
}

/**
 * Infers an SMLE specialty name from an Anki deck name or tag list.
 */
export function inferSpecialtyFromDeck(deckName: string, tags: string[] = []): string {
  const haystack = `${deckName} ${tags.join(' ')}`.toLowerCase();
  if (/(internal|medicine|cardio|pulm|nephro|endo|gastro|heme|rheum|neuro|::im\b)/i.test(haystack)) {
    return 'Internal Medicine';
  }
  if (/(surg|trauma|ortho|urology|::surg\b)/i.test(haystack)) {
    return 'Surgery';
  }
  if (/(peds|pediatric|neonat|::peds\b)/i.test(haystack)) {
    return 'Pediatrics';
  }
  if (/(ob\/?gyn|ob-gyn|obstet|gynec|::obgyn\b)/i.test(haystack)) {
    return 'OB/GYN';
  }
  if (/(psych|mental|mdd|ssri|::psych\b)/i.test(haystack)) {
    return 'Psychiatry';
  }
  if (/(family|primary|prevent|::fm\b)/i.test(haystack)) {
    return 'Family Medicine';
  }
  if (/(ent|ophth|ear|eye|::ent\b)/i.test(haystack)) {
    return 'ENT & Ophtho';
  }
  return 'Other';
}

/**
 * Formats an elapsed session timer in MM:SS format.
 */
export function formatAnkiTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes per-lecture Anki due & lapse counts so SMLE lecture cards can display
 * real linked Anki metrics ("أنكي: 12 مستحقة · 4 تعثرات").
 */
export function computeLectureAnkiMap(
  lectures: LectureTopic[],
  cards: AnkiReviewCard[]
): Record<string, LectureAnkiSummary> {
  const map: Record<string, LectureAnkiSummary> = {};
  const lectureIds = new Set(lectures.map((l) => l.id));

  for (const card of cards) {
    if (!card.linkedLectureId || !lectureIds.has(card.linkedLectureId)) continue;
    const current = map[card.linkedLectureId] ?? {
      dueCount: 0,
      lapseCount: 0,
      linkedCardCount: 0,
    };
    current.dueCount += 1;
    current.linkedCardCount += 1;
    current.lapseCount += Math.max(0, card.lapses);
    map[card.linkedLectureId] = current;
  }

  return map;
}

/**
 * Validates that a user-entered AnkiConnect bridge URL uses strictly http: or https:.
 */
export function validateAnkiBridgeUrl(rawUrl: string): {
  valid: boolean;
  normalized: string;
  error?: string;
  mixedContentWarning?: boolean;
} {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'أدخل رابط خادم AnkiConnect أولاً.' };
  }
  try {
    const parsed = new URL(trimmed);
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
    if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash ||
        (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback))) {
      return {
        valid: false,
        normalized: '',
        error: 'يجب أن يبدأ الرابط بـ http:// أو https:// فقط.',
      };
    }
    const isPageHttps =
      typeof window !== 'undefined' && window.location?.protocol === 'https:';
    const isLocalHost =
      parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    const mixedContentWarning = isPageHttps && parsed.protocol === 'http:' && !isLocalHost;

    return {
      valid: true,
      normalized: parsed.toString().replace(/\/+$/, ''),
      mixedContentWarning,
    };
  } catch {
    return {
      valid: false,
      normalized: '',
      error: 'صيغة الرابط غير صحيحة (مثال: http://127.0.0.1:8765 أو https://anki.yourdomain.com).',
    };
  }
}

/**
 * Formats relative Arabic "last synced" text (e.g., "الآن", "قبل 4 دقائق").
 */
export function formatLastSyncedArabic(isoTimestamp: string | null, nowMs = Date.now()): string {
  if (!isoTimestamp) return 'لم تتم المزامنة بعد';
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return 'لم تتم المزامنة بعد';
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (diffMin < 1) return 'تمت المزامنة الآن';
  if (diffMin === 1) return 'تمت المزامنة قبل دقيقة';
  if (diffMin === 2) return 'تمت المزامنة قبل دقيقتين';
  if (diffMin <= 10) return `تمت المزامنة قبل ${diffMin} دقائق`;
  if (diffMin < 60) return `تمت المزامنة قبل ${diffMin} دقيقة`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr === 1) return 'تمت المزامنة قبل ساعة';
  if (diffHr === 2) return 'تمت المزامنة قبل ساعتين';
  if (diffHr <= 10) return `تمت المزامنة قبل ${diffHr} ساعات`;
  return `تمت المزامنة قبل ${diffHr} ساعة`;
}
