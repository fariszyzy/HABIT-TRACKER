import type { PcModel, PcNote, RichAnkiCard } from '../types/anki';

const ANKING_FIELDS = [
  ['Lecture Notes', 'notes'], ['Missed Questions', 'missed'], ['Pathoma', 'pathoma'],
  ['Boards and Beyond', 'bnb'], ['AI HELP', 'aihelp'], ['First Aid', 'firstaid'],
  ['Sketchy', 'sketchy'], ['Sketchy 2', 'sketchy2'], ['Sketchy Extra', 'sketchyextra'],
  ['Picmonic', 'picmonic'], ['Pixorize', 'pixorize'], ['Physeo', 'physeo'],
  ['Bootcamp', 'bootcamp'], ['OME', 'ome'], ['Additional Resources', 'additional'],
] as const;

export const IO_RESOURCE_FIELD_NAMES = [
  'Extra', 'Personal Notes', 'Missed Questions', 'Comments',
] as const;

export interface AnkiResourceField {
  id: string;
  name: string;
  value: string;
  hasMedia: boolean;
}

export function normalizeResourceFieldName(name: string): string {
  return name.trim().toLowerCase();
}

const normalize = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9\p{L}]+/gu, '');
const primaryFields = new Set([
  'text', 'front', 'back', 'q', 'a', 'stem', 'response', 'frontside', 'backside', 'question', 'answer', 'prompt',
  'extra', 'backextra', 'header', 'footer', 'explanation', 'hint', 'typeanswer',
  'onebyone', 'options', 'choices', 'pairs', 'correctindex', 'correctoption',
  'word', 'sentence', 'game', 'phonetic', 'meaning', 'picture', 'image', 'audio',
  'tags', 'deck', 'model', 'notetype', 'ordinal', 'ord', 'guid', 'uuid', 'i0', 'io',
]);
const internalField = /(?:^(?:_|\$)|(?:^|\b)(?:internal|metadata|geometry|coordinates?|occlusion|masks?|svg|json|template|css|javascript)(?:\b|$)|(?:^|[\s_-])id$)/i;
const internalName = /(?:^anki(?:hub|id)|^(?:id|noteid|cardid|deckid|modelid|imageid|imagefile|noteguid|carduuid|sourceid)$|^(?:raw|internal|meta(?:data)?|io(?:mask|data|shape|field)|(?:polygon|rect|ellipse)(?:data|coordinates)?$)|^(?:main)?(?:question|answer|front|back)(?:text|html|side|field|content|[0-9]+)?$|(?:json|geometry|coordinates|occlusion|maskdata|svgdata|template)$)/;
const mediaPattern = /<(?:img|picture|audio|video|source|svg|object|embed)\b|\[sound:[^\]]+\]/i;
const ioResourceKeySet = new Set(IO_RESOURCE_FIELD_NAMES.map(normalizeResourceFieldName));

export function ankiResourceHasMedia(value: string): boolean {
  return mediaPattern.test(value);
}

function buildHiddenFieldSet(hiddenFields?: Iterable<string>): Set<string> | null {
  if (!hiddenFields) return null;
  const out = new Set<string>();
  for (const name of hiddenFields) {
    const key = normalizeResourceFieldName(name);
    if (key) out.add(key);
  }
  return out.size > 0 ? out : null;
}

export function isResourceFieldHidden(name: string, hiddenFields?: Iterable<string>): boolean {
  const hiddenSet = buildHiddenFieldSet(hiddenFields);
  return Boolean(hiddenSet && hiddenSet.has(normalizeResourceFieldName(name)));
}

export function toggleHiddenResourceField(
  current: readonly string[] | undefined,
  fieldName: string,
  visible: boolean,
): string[] {
  const list = current ?? [];
  const trimmed = fieldName.trim();
  const targetKey = normalizeResourceFieldName(trimmed);
  if (!targetKey) return [...list];
  if (!visible) {
    if (list.some(item => normalizeResourceFieldName(item) === targetKey)) {
      return [...list];
    }
    return [...list, trimmed];
  }
  return list.filter(item => normalizeResourceFieldName(item) !== targetKey);
}

function populatedResource(value: string): boolean {
  const content = value.replace(/<!--[\s\S]*?-->|<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
  const text = content.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#0*160;|&#x0*a0;|\u200b/gi, '').trim();
  if (/^(?:\[\s*(?:\{|\[|"|-?\d|true\b|false\b|null\b|\])|\{\s*(?:"|\}))/i.test(text)) return false;
  if (/\{\{c\d+::|\[\[(?:rect|ellipse|polygon)\d*::/i.test(text)) return false;
  return Boolean(text || ankiResourceHasMedia(content));
}

export function discoverAnkiResourceFields(
  card: RichAnkiCard | PcNote,
  hiddenFields?: Iterable<string>,
): AnkiResourceField[] {
  const hiddenSet = buildHiddenFieldSet(hiddenFields);
  const entries: [string, string][] = 'noteId' in card
    ? Object.entries(card.fields).sort(([, a], [, b]) => a.order - b.order).map(([name, field]) => [name, field.value])
    : Object.entries(card.fields);
  const fields = new Map(entries.filter(([, value]) => populatedResource(value))
    .map(([name, value]) => [normalize(name), { name, value, hasMedia: ankiResourceHasMedia(value) }]));
  const result: AnkiResourceField[] = [];
  for (const [name, id] of ANKING_FIELDS) {
    const key = normalize(name);
    const field = fields.get(key);
    if (field && !hiddenSet?.has(normalizeResourceFieldName(field.name))) {
      result.push({ ...field, id });
    }
    fields.delete(key);
  }
  for (const [key, field] of fields) {
    if (!key || primaryFields.has(key) || internalField.test(field.name) || internalName.test(key)) continue;
    if (hiddenSet?.has(normalizeResourceFieldName(field.name))) continue;
    result.push({ ...field, id: 'custom-' + encodeURIComponent(key) });
  }
  return result;
}

/**
 * Dynamically collects all non-primary, non-internal extra/hint field names across the active
 * profile's models, notes, and any supplemental card/config field names.
 * Order: ANKING_FIELDS canonical order first, then IO back fields, then custom fields alphabetically.
 */
export function discoverProfileResourceFieldNames(
  models: readonly Pick<PcModel, 'fields'>[] = [],
  notes: readonly Pick<PcNote, 'fields'>[] = [],
  extraKnownFields?: Iterable<string>,
): string[] {
  const seenByNorm = new Map<string, string>();
  const register = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = normalizeResourceFieldName(trimmed);
    if (!key || seenByNorm.has(key)) return;
    seenByNorm.set(key, trimmed);
  };

  for (const model of models) {
    for (const name of model.fields ?? []) register(name);
  }
  for (const note of notes) {
    for (const name of Object.keys(note.fields ?? {})) register(name);
  }
  if (extraKnownFields) {
    for (const name of extraKnownFields) register(name);
  }

  const ordered: string[] = [];
  const emitted = new Set<string>();

  for (const [canonicalName] of ANKING_FIELDS) {
    const key = normalizeResourceFieldName(canonicalName);
    if (seenByNorm.has(key)) {
      ordered.push(canonicalName);
      emitted.add(key);
      seenByNorm.delete(key);
    }
  }

  for (const ioName of IO_RESOURCE_FIELD_NAMES) {
    const key = normalizeResourceFieldName(ioName);
    if (!emitted.has(key) && seenByNorm.has(key)) {
      ordered.push(ioName);
      emitted.add(key);
      seenByNorm.delete(key);
    }
  }

  const custom: string[] = [];
  for (const [normKey, displayName] of seenByNorm) {
    const collapsed = normalize(displayName);
    if (!collapsed) continue;
    if (ioResourceKeySet.has(normKey)) continue;
    if (primaryFields.has(collapsed) || internalField.test(displayName) || internalName.test(collapsed)) continue;
    custom.push(displayName);
  }
  custom.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  return [...ordered, ...custom];
}

export function collectCardKnownFieldNames(
  cards: readonly { rich?: Pick<RichAnkiCard, 'fields'>; editFields?: readonly { name: string }[] }[],
  hiddenFields?: readonly string[],
): string[] {
  const out: string[] = [];
  for (const card of cards) {
    if (card.rich?.fields) {
      for (const name of Object.keys(card.rich.fields)) out.push(name);
    }
    if (card.editFields) {
      for (const field of card.editFields) out.push(field.name);
    }
  }
  if (hiddenFields) {
    for (const name of hiddenFields) out.push(name);
  }
  return out;
}
