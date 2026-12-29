/**
 * Controlled Parent-Side AMBOSS Mobile API Client (Path C).
 *
 * Wire contract verified read-only in memory from
 * `https://content-gateway.us.production.amboss.com/amboss.js` (Segment analytics omitted):
 *
 * 1) Phrase Recognition:
 *    POST https://anki.us.production.amboss.com/v1/anki/mobile
 *    Headers:
 *      Content-Type: application/json
 *      X-Amboss-App: amboss-anki-deck-template-script
 *      X-Amboss-Anon-Id: <credential.anonId>
 *      Authorization: Bearer <credential.token>
 *    Body: { card_text_list: string[], guid: null }
 *    Response (200 OK):
 *      {
 *        results: Array<{
 *          term: string;
 *          pg_id: string | number;
 *          lc_id: string;
 *          lc_title: string;
 *          ankerlink_id?: string | null;
 *          is_detail_visible: boolean;
 *          section_title?: string | null;
 *        }>
 *      }
 *
 * 2) Phrase Group Definition (GraphQL):
 *    POST https://content-gateway.us.production.amboss.com/
 *    Headers:
 *      Content-Type: application/json
 *      X-Amboss-App: amboss-anki-deck-template-script
 *      X-Amboss-Anon-Id: <credential.anonId>
 *      Authorization: Bearer <credential.token>
 *    Body: {
 *      operationName: 'AnkiMobilePhraseGroup',
 *      query: ANKI_MOBILE_PHRASE_GROUP_QUERY,
 *      variables: { eid: string }
 *    }
 *    Response:
 *      {
 *        data?: {
 *          phraseGroup?: {
 *            eid: string;
 *            title: string;
 *            synonyms?: string[] | string | null;
 *            abstract?: string | null;
 *            translation?: string | null;
 *            destinations?: Array<{
 *              label: string;
 *              articleEid: string;
 *              anchor?: string | null;
 *              publicUrl?: string | null;
 *            }>;
 *          };
 *        };
 *        errors?: Array<{ message: string }>;
 *      }
 *    Auth failure: HTTP 401/403 OR GraphQL error message `"permission.user_is_not_authorized"`.
 */

import type {
  AmbossConnectionStatus,
  AmbossDefinition,
  AmbossDefinitionCacheMap,
  AmbossDestination,
  AmbossRecognizedPhrase,
  AnkiAmbossCredential,
} from '../types/anki';
import {
  ambossHtmlToPlainText,
  buildAmbossArticleUrl,
  getEligibleAmbossArticleUrl,
  hashAmbossText,
  isSafeAmbossUrl,
  redactAmbossText,
  sanitizeAmbossMedia,
} from './ankiAmboss';

export const AMBOSS_RECOGNIZE_URL = 'https://anki.us.production.amboss.com/v1/anki/mobile';
export const AMBOSS_GRAPHQL_URL = 'https://content-gateway.us.production.amboss.com/';
export const AMBOSS_APP_HEADER = 'amboss-anki-deck-template-script';
export const AMBOSS_AUTH_EXPIRED_MESSAGE = 'انتهت صلاحية ربط AMBOSS — قم بالمزامنة من أنكي الحاسوب';
export const AMBOSS_OFFLINE_MESSAGE = 'تعذّر الاتصال بـ AMBOSS حالياً. تحقّق من الاتصال بالإنترنت.';
export const AMBOSS_ERROR_MESSAGE = 'تعذّر جلب بيانات AMBOSS حالياً.';

export const ANKI_MOBILE_PHRASE_GROUP_QUERY = `
query AnkiMobilePhraseGroup($eid: String!) {
  phraseGroup(eid: $eid) {
    eid
    title
    synonyms
    abstract
    translation
    destinations {
      label
      articleEid
      anchor
      publicUrl
    }
    media {
      eid
      title
      canonicalUrl
      aspectRatio
      copyright {
        html
      }
    }
  }
}
`.trim();

export interface AmbossGuard {
  enabled: boolean;
  dryRun: boolean;
  previewMode: boolean;
  online: boolean;
}

export interface AmbossRecognitionRawItem {
  term?: unknown;
  pg_id?: unknown;
  lc_id?: unknown;
  lc_title?: unknown;
  ankerlink_id?: unknown;
  is_detail_visible?: unknown;
  section_title?: unknown;
}

export interface AmbossRecognizeResult {
  ok: boolean;
  status: AmbossConnectionStatus | 'aborted';
  phrases: AmbossRecognizedPhrase[];
  error?: string;
}

export interface AmbossDefinitionResult {
  ok: boolean;
  status: AmbossConnectionStatus | 'aborted';
  definition?: AmbossDefinition;
  error?: string;
}

const MAX_PHRASE_CACHE_ENTRIES = 200;
const MAX_DEFINITION_CACHE_ENTRIES = 500;
const phraseCache = new Map<string, Map<string, AmbossRecognizedPhrase[]>>();
const definitionCache = new Map<string, Map<string, { definition: AmbossDefinition; lastAccessedAt: number }>>();

interface InflightDefinitionEntry {
  controller: AbortController;
  waiters: number;
  settled: boolean;
  promise: Promise<AmbossDefinitionResult>;
}
const inflightDefinitions = new Map<string, InflightDefinitionEntry>();

interface PrefetchQueueTask {
  phrase: AmbossRecognizedPhrase;
  profileId: string;
  credential: AnkiAmbossCredential;
  guard: AmbossGuard;
  fetchImpl: typeof fetch;
  onDefinitionCached?: (profileId: string, definition: AmbossDefinition) => void;
  signal?: AbortSignal;
  resolve: () => void;
}
const prefetchQueues = new Map<string, PrefetchQueueTask[]>();

function setBoundedPhraseCache(profileId: string, key: string, value: AmbossRecognizedPhrase[]): void {
  let bucket = phraseCache.get(profileId);
  if (!bucket) {
    bucket = new Map();
    phraseCache.set(profileId, bucket);
  }
  if (bucket.has(key)) bucket.delete(key);
  bucket.set(key, value);
  while (bucket.size > MAX_PHRASE_CACHE_ENTRIES) {
    const oldest = bucket.keys().next().value;
    if (oldest === undefined) break;
    bucket.delete(oldest);
  }
}

function setBoundedDefinitionCache(
  profileId: string,
  key: string,
  definition: AmbossDefinition,
  lastAccessedAt = Date.now(),
): void {
  let bucket = definitionCache.get(profileId);
  if (!bucket) {
    bucket = new Map();
    definitionCache.set(profileId, bucket);
  }
  if (bucket.has(key)) bucket.delete(key);
  bucket.set(key, { definition, lastAccessedAt });
  while (bucket.size > MAX_DEFINITION_CACHE_ENTRIES) {
    const oldest = bucket.keys().next().value;
    if (oldest === undefined) break;
    bucket.delete(oldest);
  }
}

export function getCachedAmbossDefinition(profileId: string, pgId: string): AmbossDefinition | undefined {
  const bucket = definitionCache.get(profileId);
  const entry = bucket?.get(pgId);
  if (!bucket || !entry) return undefined;
  // Refresh LRU recency.
  entry.lastAccessedAt = Date.now();
  bucket.delete(pgId);
  bucket.set(pgId, entry);
  return entry.definition;
}

function hasUsableAmbossDefinition(definition: AmbossDefinition): boolean {
  return Boolean(isSafeAmbossUrl(definition.articleUrl) || definition.destinations?.some(d => isSafeAmbossUrl(d.publicUrl))
    || ambossHtmlToPlainText(definition.abstract) || definition.translation?.trim() || definition.media?.length);
}

export function hydrateAmbossDefinitionCache(profileId: string, entries: AmbossDefinitionCacheMap): void {
  if (!profileId || !entries || typeof entries !== 'object') return;
  const sorted = Object.entries(entries)
    .filter(([, entry]) => entry?.definition?.eid && hasUsableAmbossDefinition(entry.definition)
      && Number.isFinite(entry.lastAccessedAt))
    .sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
  for (const [pgId, entry] of sorted) {
    const existing = definitionCache.get(profileId)?.get(pgId);
    if (existing && existing.lastAccessedAt >= entry.lastAccessedAt) continue;
    setBoundedDefinitionCache(profileId, pgId, entry.definition, entry.lastAccessedAt);
  }
}

export function exportAmbossDefinitionCache(profileId: string): AmbossDefinitionCacheMap {
  const bucket = definitionCache.get(profileId);
  if (!bucket) return {};
  const entries = [...bucket.entries()]
    .sort((a, b) => b[1].lastAccessedAt - a[1].lastAccessedAt)
    .slice(0, MAX_DEFINITION_CACHE_ENTRIES);
  return Object.fromEntries(entries);
}

export function getAmbossDefinitionCacheCount(profileId: string): number {
  return definitionCache.get(profileId)?.size ?? 0;
}

export function prioritizeAmbossPrefetch(profileId: string, pgId: string): void {
  const queue = prefetchQueues.get(profileId);
  if (!queue?.length) return;
  const idx = queue.findIndex(task => task.phrase.phraseGroupId === pgId);
  if (idx > 0) {
    const [item] = queue.splice(idx, 1);
    queue.unshift(item);
  }
}

export function clearAmbossCache(profileId?: string): void {
  if (profileId !== undefined) {
    phraseCache.delete(profileId);
    definitionCache.delete(profileId);
    prefetchQueues.delete(profileId);
    for (const [key, entry] of [...inflightDefinitions.entries()]) {
      if (key.startsWith(`${profileId}::`)) {
        entry.controller.abort();
        inflightDefinitions.delete(key);
      }
    }
    return;
  }
  phraseCache.clear();
  definitionCache.clear();
  prefetchQueues.clear();
  for (const entry of inflightDefinitions.values()) entry.controller.abort();
  inflightDefinitions.clear();
}

function buildAmbossHeaders(credential: AnkiAmbossCredential): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Amboss-App': AMBOSS_APP_HEADER,
    'X-Amboss-Anon-Id': credential.anonId,
    Authorization: `Bearer ${credential.token}`,
  };
}

function checkGuard(
  guard: AmbossGuard,
  credential: AnkiAmbossCredential | undefined,
  options?: { allowOffline?: boolean },
): { allowed: true; credential: AnkiAmbossCredential } | { allowed: false; status: AmbossConnectionStatus; error?: string } {
  // Dry-Run allows read-only AMBOSS lookups in memory; UI Preview Mode strictly blocks everything.
  if (!guard.enabled || guard.previewMode) {
    return { allowed: false, status: 'disabled' };
  }
  if (!credential || !credential.anonId.trim() || !credential.token.trim()) {
    return { allowed: false, status: 'no_credential' };
  }
  if (!options?.allowOffline && !guard.online) {
    return { allowed: false, status: 'offline', error: AMBOSS_OFFLINE_MESSAGE };
  }
  return { allowed: true, credential };
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  if (error instanceof Error && error.name === 'AbortError') return true;
  return false;
}

function normalizeRecognizedItems(raw: unknown): AmbossRecognizedPhrase[] {
  if (!Array.isArray(raw)) return [];
  const out: AmbossRecognizedPhrase[] = [];
  for (const item of raw as AmbossRecognitionRawItem[]) {
    if (!item || typeof item !== 'object') continue;
    const term = typeof item.term === 'string' ? item.term.trim() : '';
    const pgId = typeof item.pg_id === 'string' || Number.isFinite(item.pg_id) ? String(item.pg_id).trim() : '';
    const articleId = typeof item.lc_id === 'string' ? item.lc_id.trim() : '';
    const articleTitle = typeof item.lc_title === 'string' ? item.lc_title.trim() : '';
    const anchorId = typeof item.ankerlink_id === 'string' && item.ankerlink_id !== 'undefined' && item.ankerlink_id.trim()
      ? item.ankerlink_id.trim()
      : null;
    const sectionTitle = typeof item.section_title === 'string' && item.section_title !== 'undefined' && item.section_title.trim()
      ? item.section_title.trim()
      : null;
    const phrase: AmbossRecognizedPhrase = {
      term,
      phraseGroupId: pgId,
      articleId,
      articleTitle,
      anchorId,
      sectionTitle,
      hasPhraseGroup: item.is_detail_visible === true,
    };
    if (getEligibleAmbossArticleUrl(phrase)) out.push(phrase);
  }
  return out;
}

function buildFallbackDefinition(phrase: AmbossRecognizedPhrase, articleUrl: string): AmbossDefinition {
  const label = phrase.sectionTitle
    ? `${phrase.articleTitle || phrase.term} → ${phrase.sectionTitle}`
    : (phrase.articleTitle || phrase.term);
  return {
    eid: phrase.phraseGroupId,
    title: phrase.term,
    synonyms: [],
    abstract: '',
    translation: null,
    destinations: [{ label, articleEid: phrase.articleId, anchor: phrase.anchorId, publicUrl: articleUrl }],
    articleUrl,
  };
}

function normalizeSynonyms(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim());
  }
  if (typeof raw === 'string' && raw.trim()) return [raw.trim()];
  return [];
}

function normalizeDestinations(raw: unknown): AmbossDestination[] {
  if (!Array.isArray(raw)) return [];
  const out: AmbossDestination[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const articleEid = typeof rec.articleEid === 'string' ? rec.articleEid.trim() : '';
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const anchor = typeof rec.anchor === 'string' && rec.anchor !== 'undefined' && rec.anchor.trim()
      ? rec.anchor.trim()
      : null;
    const safePublic = isSafeAmbossUrl(typeof rec.publicUrl === 'string' ? rec.publicUrl : null);
    const derived = articleEid ? buildAmbossArticleUrl(articleEid, anchor) : null;
    const publicUrl = safePublic ?? derived;
    if (!publicUrl) continue;
    out.push({
      label: label || articleEid || 'AMBOSS Library',
      articleEid,
      anchor,
      publicUrl,
    });
  }
  return out;
}

export async function recognizeAmbossPhrases(params: {
  profileId: string;
  text: string;
  credential: AnkiAmbossCredential | undefined;
  signal?: AbortSignal;
  guard: AmbossGuard;
  fetchImpl?: typeof fetch;
}): Promise<AmbossRecognizeResult> {
  const { profileId, text, signal, guard, fetchImpl = globalThis.fetch } = params;
  const gate = checkGuard(guard, params.credential, { allowOffline: true });
  if (!gate.allowed) {
    return { ok: false, status: gate.status, phrases: [], error: gate.error };
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: true, status: 'ready', phrases: [] };
  }
  const cacheKey = hashAmbossText(trimmed);
  const cached = phraseCache.get(profileId)?.get(cacheKey);
  if (cached) {
    return { ok: true, status: 'ready', phrases: cached };
  }
  if (!guard.online) {
    return { ok: false, status: 'offline', phrases: [], error: AMBOSS_OFFLINE_MESSAGE };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: 'offline', phrases: [], error: AMBOSS_OFFLINE_MESSAGE };
  }

  try {
    const response = await fetchImpl(AMBOSS_RECOGNIZE_URL, {
      method: 'POST',
      headers: buildAmbossHeaders(gate.credential),
      body: JSON.stringify({ card_text_list: [trimmed], guid: null }),
      credentials: 'omit',
      cache: 'no-store',
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, status: 'auth_expired', phrases: [], error: AMBOSS_AUTH_EXPIRED_MESSAGE };
    }
    if (!response.ok) {
      return { ok: false, status: 'error', phrases: [], error: AMBOSS_ERROR_MESSAGE };
    }
    const payload = await response.json() as { results?: unknown } | null;
    if (!payload || typeof payload !== 'object') {
      return { ok: false, status: 'error', phrases: [], error: AMBOSS_ERROR_MESSAGE };
    }
    const phrases = normalizeRecognizedItems(payload.results);
    setBoundedPhraseCache(profileId, cacheKey, phrases);
    return { ok: true, status: 'ready', phrases };
  } catch (error) {
    if (isAbortError(error, signal)) {
      return { ok: false, status: 'aborted', phrases: [] };
    }
    const safeMsg = error instanceof Error ? redactAmbossText(error.message) : '';
    if (/network|fetch|offline|failed to fetch|load failed/i.test(safeMsg) || error instanceof TypeError) {
      return { ok: false, status: 'offline', phrases: [], error: AMBOSS_OFFLINE_MESSAGE };
    }
    return { ok: false, status: 'error', phrases: [], error: AMBOSS_ERROR_MESSAGE };
  }
}

function awaitWithSignal(
  entry: InflightDefinitionEntry,
  inflightKey: string,
  signal?: AbortSignal,
): Promise<AmbossDefinitionResult> {
  if (signal?.aborted) {
    return Promise.resolve({ ok: false, status: 'aborted' });
  }
  entry.waiters += 1;
  return new Promise<AmbossDefinitionResult>(resolve => {
    let finished = false;
    const detachAbort = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (finished) return;
      finished = true;
      detachAbort();
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (entry.waiters === 0 && !entry.settled) {
        entry.controller.abort();
        if (inflightDefinitions.get(inflightKey) === entry) {
          inflightDefinitions.delete(inflightKey);
        }
      }
      resolve({ ok: false, status: 'aborted' });
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    void entry.promise.then(result => {
      if (finished) return;
      finished = true;
      detachAbort();
      entry.waiters = Math.max(0, entry.waiters - 1);
      resolve(result);
    });
  });
}

export async function fetchAmbossDefinition(params: {
  profileId: string;
  phrase: AmbossRecognizedPhrase;
  credential: AnkiAmbossCredential | undefined;
  signal?: AbortSignal;
  guard: AmbossGuard;
  fetchImpl?: typeof fetch;
  onDefinitionCached?: (profileId: string, definition: AmbossDefinition) => void;
  priority?: boolean;
}): Promise<AmbossDefinitionResult> {
  const {
    profileId,
    phrase,
    signal,
    guard,
    fetchImpl = globalThis.fetch,
    onDefinitionCached,
    priority = true,
  } = params;
  const gate = checkGuard(guard, params.credential, { allowOffline: true });
  if (!gate.allowed) {
    return { ok: false, status: gate.status, error: gate.error };
  }

  const fallbackUrl = getEligibleAmbossArticleUrl(phrase);
  if (!fallbackUrl) return { ok: false, status: 'error', error: AMBOSS_ERROR_MESSAGE };

  // Phrases without visible detail skip GraphQL and link directly to the article.
  if (!phrase.hasPhraseGroup) {
    return { ok: true, status: 'ready', definition: buildFallbackDefinition(phrase, fallbackUrl) };
  }

  const cacheKey = phrase.phraseGroupId;
  // Offline read-through: serve immediately if already in memory or hydrated local LRU cache.
  const cached = getCachedAmbossDefinition(profileId, cacheKey);
  if (cached) {
    return { ok: true, status: 'ready', definition: cached };
  }
  if (!guard.online) {
    return { ok: false, status: 'offline', error: AMBOSS_OFFLINE_MESSAGE };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: 'offline', error: AMBOSS_OFFLINE_MESSAGE };
  }
  if (signal?.aborted) {
    return { ok: false, status: 'aborted' };
  }

  if (priority) {
    prioritizeAmbossPrefetch(profileId, cacheKey);
  }

  const allowPersistentWrite = guard.enabled && !guard.dryRun && !guard.previewMode;
  const inflightKey = `${profileId}::${cacheKey}`;
  const existing = inflightDefinitions.get(inflightKey);
  if (existing && !existing.settled) {
    return awaitWithSignal(existing, inflightKey, signal);
  }

  const sharedController = new AbortController();
  const entry: InflightDefinitionEntry = {
    controller: sharedController,
    waiters: 0,
    settled: false,
    promise: Promise.resolve({ ok: false, status: 'error', error: AMBOSS_ERROR_MESSAGE }),
  };

  entry.promise = (async (): Promise<AmbossDefinitionResult> => {
    try {
      const response = await fetchImpl(AMBOSS_GRAPHQL_URL, {
        method: 'POST',
        headers: buildAmbossHeaders(gate.credential),
        body: JSON.stringify({
          operationName: 'AnkiMobilePhraseGroup',
          query: ANKI_MOBILE_PHRASE_GROUP_QUERY,
          variables: { eid: phrase.phraseGroupId },
        }),
        credentials: 'omit',
        cache: 'no-store',
        signal: sharedController.signal,
      });
      if (response.status === 401 || response.status === 403) {
        return { ok: false, status: 'auth_expired', error: AMBOSS_AUTH_EXPIRED_MESSAGE };
      }
      if (!response.ok) {
        return { ok: false, status: 'error', error: AMBOSS_ERROR_MESSAGE };
      }
      const payload = await response.json() as {
        data?: { phraseGroup?: Record<string, unknown> | null };
        errors?: Array<{ message?: unknown }>;
      } | null;

      const gqlMessages = Array.isArray(payload?.errors)
        ? payload.errors.map(item => (typeof item?.message === 'string' ? item.message : ''))
        : [];
      if (gqlMessages.some(msg => msg.includes('permission.user_is_not_authorized'))) {
        return { ok: false, status: 'auth_expired', error: AMBOSS_AUTH_EXPIRED_MESSAGE };
      }

      const pg = payload?.data?.phraseGroup;
      if (!pg || typeof pg !== 'object') {
        return { ok: false, status: 'error', error: AMBOSS_ERROR_MESSAGE };
      }

      const destinations = normalizeDestinations(pg.destinations);
      const articleUrl = destinations[0]?.publicUrl ?? fallbackUrl;
      const media = sanitizeAmbossMedia(pg.media);

      const definition: AmbossDefinition = {
        eid: typeof pg.eid === 'string' && pg.eid.trim() ? pg.eid.trim() : phrase.phraseGroupId,
        title: typeof pg.title === 'string' && pg.title.trim() ? pg.title.trim() : phrase.term,
        synonyms: normalizeSynonyms(pg.synonyms),
        abstract: typeof pg.abstract === 'string' ? pg.abstract : '',
        translation: typeof pg.translation === 'string' && pg.translation.trim() ? pg.translation.trim() : null,
        destinations,
        articleUrl,
        ...(media.length > 0 ? { media } : {}),
      };

      setBoundedDefinitionCache(profileId, cacheKey, definition);
      if (allowPersistentWrite) {
        onDefinitionCached?.(profileId, definition);
      }
      return { ok: true, status: 'ready', definition };
    } catch (error) {
      if (isAbortError(error, sharedController.signal)) {
        return { ok: false, status: 'aborted', error: undefined };
      }
      const safeMsg = error instanceof Error ? redactAmbossText(error.message) : '';
      if (/network|fetch|offline|failed to fetch|load failed/i.test(safeMsg) || error instanceof TypeError) {
        return { ok: false, status: 'offline', error: AMBOSS_OFFLINE_MESSAGE };
      }
      return { ok: false, status: 'error', error: AMBOSS_ERROR_MESSAGE };
    } finally {
      entry.settled = true;
      if (inflightDefinitions.get(inflightKey) === entry) {
        inflightDefinitions.delete(inflightKey);
      }
    }
  })();

  inflightDefinitions.set(inflightKey, entry);
  return awaitWithSignal(entry, inflightKey, signal);
}

/**
 * Silently prefetches unique phrase definitions for the active visible card/side
 * with strictly bounded concurrency (default 3) and zero duplicate in-flight requests.
 */
export async function prefetchAmbossDefinitions(params: {
  profileId: string;
  phrases: readonly AmbossRecognizedPhrase[];
  credential: AnkiAmbossCredential | undefined;
  signal?: AbortSignal;
  guard: AmbossGuard;
  concurrency?: number;
  fetchImpl?: typeof fetch;
  onDefinitionCached?: (profileId: string, definition: AmbossDefinition) => void;
}): Promise<void> {
  const {
    profileId,
    phrases,
    credential,
    signal,
    guard,
    concurrency = 3,
    fetchImpl = globalThis.fetch,
    onDefinitionCached,
  } = params;

  const gate = checkGuard(guard, credential);
  if (!gate.allowed || signal?.aborted || !phrases.length) return;

  const uniquePhrases: AmbossRecognizedPhrase[] = [];
  const seen = new Set<string>();
  for (const phrase of phrases) {
    if (!phrase.hasPhraseGroup || !getEligibleAmbossArticleUrl(phrase)) continue;
    const id = phrase.phraseGroupId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (definitionCache.get(profileId)?.has(id)) continue;
    uniquePhrases.push(phrase);
  }
  if (!uniquePhrases.length) return;

  const workerCount = Math.max(1, Math.min(Math.floor(concurrency) || 3, uniquePhrases.length));
  let queue = prefetchQueues.get(profileId);
  if (!queue) {
    queue = [];
    prefetchQueues.set(profileId, queue);
  }

  const donePromises: Promise<void>[] = [];
  for (const phrase of uniquePhrases) {
    let resolveTask!: () => void;
    const p = new Promise<void>(resolve => { resolveTask = resolve; });
    donePromises.push(p);
    queue.push({
      phrase,
      profileId,
      credential: gate.credential,
      guard,
      fetchImpl,
      onDefinitionCached,
      signal,
      resolve: resolveTask,
    });
  }

  let authStopped = false;
  const runWorker = async () => {
    while (!authStopped && !signal?.aborted) {
      const currentQueue = prefetchQueues.get(profileId);
      if (!currentQueue || currentQueue.length === 0) return;
      const taskIdx = currentQueue.findIndex(item => item.signal === signal);
      if (taskIdx < 0) return;
      const [task] = currentQueue.splice(taskIdx, 1);
      if (task.signal?.aborted || definitionCache.get(profileId)?.has(task.phrase.phraseGroupId)) {
        task.resolve();
        continue;
      }
      try {
        const result = await fetchAmbossDefinition({
          profileId: task.profileId,
          phrase: task.phrase,
          credential: task.credential,
          signal: task.signal,
          guard: task.guard,
          fetchImpl: task.fetchImpl,
          onDefinitionCached: task.onDefinitionCached,
          priority: false,
        });
        if (result.status === 'auth_expired' || result.status === 'offline') {
          authStopped = true;
        }
      } finally {
        task.resolve();
      }
    }
  };

  const workers = Array.from({ length: workerCount }, () => runWorker());
  await Promise.all(workers);

  // Clean up any remaining tasks belonging to this aborted/stopped prefetch batch.
  const remaining = prefetchQueues.get(profileId);
  if (remaining?.length) {
    for (let i = remaining.length - 1; i >= 0; i--) {
      if (remaining[i].signal === signal) {
        remaining[i].resolve();
        remaining.splice(i, 1);
      }
    }
  }
  await Promise.all(donePromises);
}
