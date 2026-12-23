import type { AnkiReviewCard, NoteEditEvent, PcCard, PcModel, PcNote, RichAnkiCard } from '../types/anki';
import { parseAnkiCloze, stripAnkiHtml } from './ankiCloze';
import { extractIoImageName, parseClosetIoOneByOne, parseNativeIo } from './ankiIo';

const media = /<(?:img|svg|canvas|picture|audio|video|object|embed|iframe|source|math)\b|\[sound:|\bon(?:error|load)\s*=|(?:background(?:-image)?\s*:[^;}]*|src\s*=\s*)url\s*\(/i;
const occlusion = /image[\s_-]*occlusion|(?:anki|ank)\W*io\b|io[\s_-]*(?:enhanced|one[\s_-]*by[\s_-]*one)|\{\{(?:c\d+::)?(?:image-occlusion|occlusion):|id\s*=\s*['"](?:io-|image-occlusion)|\bio-(?:mask|overlay|wrapper|original)/i;
const geometryField = /mask|occlusion|geometry|coordinates?|svg|image[ _-]*(?:id|file)|^(?:id|io id|one by one|image)$/i;
const rich = /[<>]|\[sound:|\[anki:|javascript:|data:/i;

function textCardContent(card: PcCard, note: PcNote, model?: PcModel, edits?: Record<string, string>) {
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

export const attachmentTag = (name: string) => '<br><img src="' + name + '">';
const attachmentSuffix = /(?:<br><img src="ht_[0-9a-f]{64}\.(?:jpg|png|webp|gif)">)+$/;
export const withoutAttachments = (value: string) => value.replace(attachmentSuffix, '');

function options(raw: string) {
  try { return JSON.parse(stripAnkiHtml(raw)) as unknown; }
  catch { return undefined; }
}

export function cardContent(
  card: PcCard, note: PcNote, model?: PcModel, edit?: NoteEditEvent,
): Pick<AnkiReviewCard, 'kind' | 'prompt' | 'answer' | 'rich' | 'editFields' | 'ioEdit'> {
  if (!model) {
    if (occlusion.test(note.modelName)) return { kind: 'image-occlusion', prompt: '', answer: '' };
    if (/^(?:Basic|Cloze)$/i.test(note.modelName)) return textCardContent(card, note, model, edit?.fields);
    return { kind: 'unsupported', prompt: '', answer: '' };
  }
  const modelName = model.name;
  const template = Object.values(model.templates).map(side => side.Front).join('\n');
  const values = Object.fromEntries(Object.entries(note.fields).map(([name, field]) => [name, field.value]));
  const fields = { ...values, ...edit?.fields };
  const owns = (...fieldNames: string[]) => fieldNames.every(field => Object.hasOwn(values, field));
  const unavailable = (kind: 'image-occlusion' | 'unsupported' = 'unsupported') => ({ kind, prompt: '', answer: '' });
  const text = textCardContent(card, note, model, edit?.fields);
  let mode: RichAnkiCard['mode'];
  let editNames: string[] = [];
  let choices: string[] | undefined;
  let correctIndex: number | undefined;
  let pairs: [string, string][] | undefined;
  let ioEdit: AnkiReviewCard['ioEdit'];
  const textField = /\{\{(?:edit:)?cloze:([^}]+)\}\}/i.exec(template)?.[1];
  if (/^Image Occlusion(?:\s+Enhanced|\+)/i.test(modelName)) return unavailable('image-occlusion');
  if (/^IO-one by one/i.test(modelName) && owns('Image', 'I0') &&
      parseClosetIoOneByOne(values.I0).length > 0 && extractIoImageName(values.Image)) {
    mode = 'io-one-by-one';
  } else if (owns('Occlusion', 'Image') && /\{\{cloze:Occlusion\}\}/.test(template) &&
      parseNativeIo(fields.Occlusion, card.question) && extractIoImageName(fields.Image)) {
    mode = 'io';
    const imageName = extractIoImageName(fields.Image)!;
    if (/^Image Occlusion$/i.test(modelName)) {
      ioEdit = {
        imageName,
        occlusion: fields.Occlusion,
        fields,
        modelFields: model.fields,
      };
    }
  } else if (textField && owns(textField) && /^(?:Cloze(?:\s|\+|$)|AnKingOverhaul(?:\s|\+|$)|Getting Started Cloze\b)/i.test(modelName)) {
    mode = /^AnKingOverhaul/i.test(modelName) ? 'anking' : 'cloze';
    editNames = [textField, ...['Back Extra', 'Extra'].filter(field => owns(field)).slice(0, 1)];
  } else if (/^Basic(?:\s*\(type in the answer\))?$/i.test(modelName) && owns('Front', 'Back') &&
      /\{\{Front\}\}/.test(template)) {
    mode = /\{\{type:Back\}\}/.test(template) ? 'typed' : 'basic';
    editNames = ['Front', 'Back'];
  } else if (modelName === 'Word Catcher' && owns('Word', 'Meaning', 'Sentence', 'Picture', 'Audio', 'Phonetic')) {
    mode = 'word';
    editNames = ['Meaning', 'Picture'];
  } else if (modelName === 'AI-MCQ' && owns('Question', 'Options', 'Answer')) {
    mode = 'mcq';
    const parsed = options(values.Options);
    correctIndex = Number(values.Answer.trim());
    if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 30 ||
        !parsed.every(value => typeof value === 'string' && value.trim()) ||
        !/^\d+$/.test(values.Answer.trim()) || correctIndex < 0 || correctIndex >= parsed.length) return unavailable();
    choices = parsed;
    editNames = ['Explanation', 'Extra'].filter(field => owns(field));
  } else if (modelName === 'AI-Match' && owns('Prompt', 'Pairs')) {
    mode = 'match';
    const parsed = options(values.Pairs);
    if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 30 ||
        !parsed.every(pair => Array.isArray(pair) && pair.length === 2 &&
          pair.every(value => typeof value === 'string' && value.trim()))) return unavailable();
    pairs = parsed;
    editNames = ['Explanation', 'Extra'].filter(field => owns(field));
  } else {
    return unavailable(text.kind === 'image-occlusion' ? 'image-occlusion' : 'unsupported');
  }

  const editFields = editNames.map(name => {
    const content = fields[name];
    const attachments = edit?.media_refs.filter(ref => content.includes(attachmentTag(ref.name)));
    return { name, value: attachments?.length ? withoutAttachments(content) : content,
      attachmentOnly: rich.test(values[name]) || geometryField.test(name) ||
        ((mode === 'cloze' || mode === 'anking') && name === textField && text.kind !== 'cloze'),
      attachments };
  });
  const kind = mode === 'io' || mode === 'io-one-by-one' ? 'image-occlusion' : mode === 'cloze' || mode === 'anking' ? 'cloze' : 'basic';
  const clozeChange = textField ? edit?.fields[textField] : undefined;
  const originalCloze = textField ? values[textField] : undefined;
  const editedCloze = clozeChange !== undefined && originalCloze !== undefined && !rich.test(originalCloze) &&
    withoutAttachments(clozeChange) !== originalCloze ? withoutAttachments(clozeChange) : undefined;
  const clozeAttachments = clozeChange?.match(attachmentSuffix)?.[0];
  const editedExtra = edit?.fields['Back Extra'] ?? edit?.fields.Extra;
  return {
    kind, prompt: text.prompt, answer: text.answer, editFields: editFields.length ? editFields : undefined, ioEdit,
    rich: { mode, css: model.css, question: card.question, answer: card.answer, fields, ordinal: card.ord + 1,
      oneByOne: mode === 'io-one-by-one' || /\S/.test(stripAnkiHtml(fields['One by one'] ?? '')) ||
        mode === 'io' && /(?:one[ _-]+by[ _-]+one|1[ _-]*by[ _-]*1)/i.test(modelName),
      editedCloze, clozeAttachments, editedExtra, choices, correctIndex, pairs },
  };
}

export function isSafeTextEdit(original: string, replacement: string) {
  if ((!replacement.trim() && original.trim()) || replacement.length > 100_000 || rich.test(replacement) || occlusion.test(replacement)) return false;
  const ordinals = (text: string) => [...text.matchAll(/\{\{c(\d+)::([^{}]+)\}\}/gi)].map(match => match[1]).sort().join(',');
  return ordinals(original) === ordinals(replacement) &&
    !/[{}]{2}/.test(replacement.replace(/\{\{c\d+::[^{}]+\}\}/gi, ''));
}
