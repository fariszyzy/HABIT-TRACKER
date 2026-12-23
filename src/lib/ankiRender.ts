import type { PcCard, PcModel, PcNote } from '../types/anki';
import { parseAnkiCloze, stripAnkiHtml } from './ankiCloze';

const media = /<(?:img|svg|canvas|picture|audio|video|object|embed|iframe|source|math)\b|\[sound:|\bon(?:error|load)\s*=|(?:background(?:-image)?\s*:[^;}]*|src\s*=\s*)url\s*\(/i;
const occlusion = /image[\s_-]*occlusion|(?:anki|ank)\W*io\b|io[\s_-]*(?:enhanced|one[\s_-]*by[\s_-]*one)|\{\{(?:c\d+::)?(?:image-occlusion|occlusion):|id\s*=\s*['"](?:io-|image-occlusion)|\bio-(?:mask|overlay|wrapper|original)/i;
const geometryField = /mask|occlusion|geometry|coordinates?|svg|image[ _-]*(?:id|file)|^(?:id|io id|one by one|image)$/i;
const rich = /[<>]|\[sound:|\[anki:|javascript:|data:/i;

export function cardContent(card: PcCard, note: PcNote, model?: PcModel, edits?: Record<string, string>) {
  type Kind = 'basic' | 'cloze' | 'image-occlusion' | 'unsupported';
  const unavailable = (kind: Kind) => ({ kind, prompt: '', answer: '', editFields: undefined });
  const templates = Object.values(model?.templates ?? {});
  const fields = Object.entries(note.fields).sort((a, b) => a[1].order - b[1].order);
  const fieldValues = fields.map(([, field]) => field.value);
  const metadata = [note.modelName, ...fields.map(([name]) => name), ...fieldValues,
    ...templates.flatMap(t => [t.Front, t.Back]), card.question, card.answer];
  if (metadata.some(text => occlusion.test(text)) ||
      (fields.some(([name]) => /^occlusion$/i.test(name)) && fields.some(([name]) => /^image$/i.test(name))) ||
      (fields.some(([name]) => geometryField.test(name)) && metadata.some(text => media.test(text)))) {
    return unavailable('image-occlusion');
  }
  // Ignore stylesheet rules (Anki includes CSS with rendered cards). Inspect actual markup and inline styles.
  const withoutCss = (a: string) => a.replace(/<style\b[^>]*>[^]*?(?:<\/style\s*>|$)/gi, '');
  if ([card.question, card.answer].some(value => media.test(withoutCss(value)))) return unavailable('unsupported');

  const protectedFields = fields.some(([name, field]) => geometryField.test(name) || media.test(field.value));
  const editable = (names: string[]) => !protectedFields && names.every(name => !rich.test(note.fields[name].value))
    ? names.map(name => ({ name, value: edits?.[name] ?? note.fields[name].value }))
    : undefined;
  const clozeFields = fields.filter(([, field]) => /\{\{c\d+::/i.test(field.value));
  if (clozeFields.length) {
    if (clozeFields.length !== 1) return unavailable('unsupported');
    const [name, field] = clozeFields[0];
    const value = edits?.[name] ?? field.value;
    const segments = parseAnkiCloze(value, card.ord + 1);
    // Refuse unresolved or nested cloze syntax before any question text reaches the DOM.
    if (!segments.some(segment => segment.type === 'cloze' && segment.isTarget) ||
        segments.some(segment => /\{\{|\}\}/.test(segment.type === 'text' ? segment.text : segment.answer + (segment.hint ?? '')))) {
      return unavailable('unsupported');
    }
    const prompt = segments.map(s => s.type === 'text' ? s.text : s.isTarget ? '[' + (s.hint ?? '…') + ']' : s.answer).join('');
    const text = segments.map(s => s.type === 'text' ? s.text : s.answer).join('');
    const extras = fields.find(([key]) => key !== name && /^(back extra|extra|back)$/i.test(key))?.[0];
    const editFields = editable(extras ? [name, extras] : [name]);
    const answer = edits ? [text, extras ? stripAnkiHtml(edits[extras] ?? note.fields[extras].value) : ''].filter(Boolean).join('\n\n')
      : stripAnkiHtml(card.answer) || text;
    return { kind: 'cloze' as const, prompt, answer, editFields };
  }

  const prompt = stripAnkiHtml(card.question);
  const answer = stripAnkiHtml(card.answer.replace(/<hr\b[^>]*id=['"]?answer['"]?[^>]*>/i, '<br>'));
  if (!prompt || !answer || /<(?:script|template|noscript)\b|\bhidden(?:\s|=|>)|display\s*:\s*none|visibility\s*:\s*hidden/i.test(withoutCss(card.question))) {
    return unavailable('unsupported');
  }
  const matchingFront = fields.find(([, field]) => stripAnkiHtml(field.value) === prompt)?.[0];
  const matchingBack = fields.find(([name, field]) => {
    const text = stripAnkiHtml(field.value);
    return name !== matchingFront && text && (answer === text || answer === prompt + '\n' + text);
  })?.[0];
  const editFields = matchingFront && matchingBack ? editable([matchingFront, matchingBack]) : undefined;
  return {
    kind: 'basic' as const,
    prompt: edits && matchingFront && editFields ? edits[matchingFront] ?? prompt : prompt,
    answer: edits && matchingBack && editFields ? edits[matchingBack] ?? answer : answer,
    editFields,
  };
}

export function isSafeTextEdit(original: string, replacement: string) {
  if (!replacement.trim() || replacement.length > 100_000 || rich.test(replacement) || occlusion.test(replacement)) return false;
  const ordinals = (text: string) => [...text.matchAll(/\{\{c(\d+)::([^{}]+)\}\}/gi)].map(match => match[1]).sort().join(',');
  return ordinals(original) === ordinals(replacement) &&
    !/[{}]{2}/.test(replacement.replace(/\{\{c\d+::[^{}]+\}\}/gi, ''));
}
