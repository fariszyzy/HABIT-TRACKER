import type { PcNote, RichAnkiCard } from '../types/anki';

const ANKING_FIELDS = [
  ['Lecture Notes', 'notes'], ['Missed Questions', 'missed'], ['Pathoma', 'pathoma'],
  ['Boards and Beyond', 'bnb'], ['AI HELP', 'aihelp'], ['First Aid', 'firstaid'],
  ['Sketchy', 'sketchy'], ['Sketchy 2', 'sketchy2'], ['Sketchy Extra', 'sketchyextra'],
  ['Picmonic', 'picmonic'], ['Pixorize', 'pixorize'], ['Physeo', 'physeo'],
  ['Bootcamp', 'bootcamp'], ['OME', 'ome'], ['Additional Resources', 'additional'],
] as const;

export interface AnkiResourceField {
  id: string;
  name: string;
  value: string;
  hasMedia: boolean;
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

export function ankiResourceHasMedia(value: string): boolean {
  return mediaPattern.test(value);
}

function populatedResource(value: string): boolean {
  const content = value.replace(/<!--[\s\S]*?-->|<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
  const text = content.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#0*160;|&#x0*a0;|\u200b/gi, '').trim();
  if (/^(?:\[\s*(?:\{|\[|"|-?\d|true\b|false\b|null\b|\])|\{\s*(?:"|\}))/i.test(text)) return false;
  if (/\{\{c\d+::|\[\[(?:rect|ellipse|polygon)\d*::/i.test(text)) return false;
  return Boolean(text || ankiResourceHasMedia(content));
}

export function discoverAnkiResourceFields(card: RichAnkiCard | PcNote): AnkiResourceField[] {
  const entries: [string, string][] = 'noteId' in card
    ? Object.entries(card.fields).sort(([, a], [, b]) => a.order - b.order).map(([name, field]) => [name, field.value])
    : Object.entries(card.fields);
  const fields = new Map(entries.filter(([, value]) => populatedResource(value))
    .map(([name, value]) => [normalize(name), { name, value, hasMedia: ankiResourceHasMedia(value) }]));
  const result: AnkiResourceField[] = [];
  for (const [name, id] of ANKING_FIELDS) {
    const key = normalize(name);
    const field = fields.get(key);
    if (field) result.push({ ...field, id });
    fields.delete(key);
  }
  for (const [key, field] of fields) {
    if (!key || primaryFields.has(key) || internalField.test(field.name) || internalName.test(key)) continue;
    result.push({ ...field, id: 'custom-' + encodeURIComponent(key) });
  }
  return result;
}
