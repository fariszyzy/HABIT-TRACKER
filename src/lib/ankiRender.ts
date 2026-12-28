import type { AnkiEditField, AnkiReviewCard, NoteEditEvent, PcCard, PcModel, PcNote, RichAnkiCard } from '../types/anki';
import { parseAnkiCloze, stripAnkiHtml } from './ankiCloze';
import { isImageFieldName, isFieldVisuallyEmpty, splitFieldHtml } from './ankiFieldHtml';
import { extractIoImageName, extractLegacyIoMaskNames, parseClosetIoOneByOne, parseNativeIo } from './ankiIo';

const media = /<(?:img|svg|canvas|picture|audio|video|object|embed|iframe|source|math)\b|\[sound:|\bon(?:error|load)\s*=|(?:background(?:-image)?\s*:[^;}]*|src\s*=\s*)url\s*\(/i;
const occlusion = /image[\s_-]*occlusion|(?:anki|ank)\W*io\b|io[\s_-]*(?:enhanced|one[\s_-]*by[\s_-]*one)|\{\{(?:c\d+::)?(?:image-occlusion|occlusion):|id\s*=\s*['"](?:io-|image-occlusion)|\bio-(?:mask|overlay|wrapper|original)/i;
const geometryField = /mask|occlusion|geometry|coordinates?|svg|image[ _-]*(?:id|file)|^(?:id|id\s*\(hidden\)|io id|one by one|image)$/i;
const internalField = /^(?:ankihub_id|one by one|i0|occlusion|id\s*\(hidden\)|question mask|answer mask|original mask)$/i;
const rich = /[<>]|\[sound:|\[anki:|javascript:|data:/i;

function coreFieldNames(mode: RichAnkiCard['mode'], textField?: string): Set<string> {
  const names = new Set<string>();
  const add = (...list: (string | undefined)[]) => {
    for (const item of list) if (item) names.add(item);
  };
  switch (mode) {
    case 'anking':
    case 'cloze':
      add(textField, 'Text', 'Extra', 'Back Extra', 'Lecture Notes', 'Personal Notes', 'Missed Questions');
      break;
    case 'basic':
    case 'typed':
      add('Front', 'Back', 'Extra', 'Back Extra', 'Lecture Notes', 'Personal Notes');
      break;
    case 'word':
      add('Word', 'Meaning', 'Sentence', 'Phonetic', 'Picture', 'Image', 'Game', 'Extra', 'Back Extra');
      break;
    case 'mcq':
      add('Question', 'Explanation', 'Extra', 'Back Extra', 'Lecture Notes', 'Missed Questions');
      break;
    case 'match':
      add('Prompt', 'Explanation', 'Extra', 'Back Extra', 'Lecture Notes', 'Missed Questions');
      break;
    case 'io':
    case 'io-one-by-one':
      add('Header', 'Extra', 'Back Extra', 'Comments', 'Remarks', 'Footer', 'Sources', 'Personal Notes', 'Missed Questions');
      break;
    default:
      break;
  }
  return names;
}

export function isProtectedNoteField(mode: RichAnkiCard['mode'] | undefined, name: string): boolean {
  const trimmed = name.trim();
  if (internalField.test(trimmed)) return true;
  if (geometryField.test(trimmed) && !isImageFieldName(trimmed)) return true;
  if ((mode === 'io' || mode === 'io-one-by-one') && isImageFieldName(trimmed)) return true;
  if (mode === 'mcq' && /^(?:options|answer)$/i.test(trimmed)) return true;
  if (mode === 'match' && /^pairs$/i.test(trimmed)) return true;
  if (mode === 'word' && /^audio$/i.test(trimmed)) return true;
  if (mode === undefined && /^(?:options|answer|pairs|audio)$/i.test(trimmed)) return true;
  return false;
}

function isProtectedField(mode: RichAnkiCard['mode'], name: string): boolean {
  return isProtectedNoteField(mode, name);
}

function collectOrderedFieldNames(note: PcNote, model?: PcModel): string[] {
  const sorted = Object.entries(note.fields)
    .sort((a, b) => a[1].order - b[1].order)
    .map(([name]) => name);
  const seen = new Set(sorted);
  for (const name of model?.fields ?? []) {
    if (!seen.has(name)) {
      seen.add(name);
      sorted.push(name);
    }
  }
  return sorted;
}

function buildEditFields(
  mode: RichAnkiCard['mode'],
  note: PcNote,
  model: PcModel | undefined,
  fields: Record<string, string>,
  edit: NoteEditEvent | undefined,
  textField?: string,
): AnkiEditField[] {
  const ordered = collectOrderedFieldNames(note, model);
  const core = coreFieldNames(mode, textField);
  const out: AnkiEditField[] = [];

  for (const name of ordered) {
    if (isProtectedField(mode, name)) continue;
    const rawValue = fields[name] ?? '';
    const parts = splitFieldHtml(rawValue);
    const pendingAttachments = edit?.media_refs.filter(ref => rawValue.includes(ref.name));
    const isEmpty = isFieldVisuallyEmpty(rawValue, pendingAttachments?.length ?? 0);
    const isDedicatedImage = isImageFieldName(name);
    const primary = core.has(name) || isDedicatedImage || !isEmpty;

    out.push({
      name,
      value: rawValue,
      isImageField: isDedicatedImage,
      primary,
      hasRichHtml: parts.hasRichHtml,
      attachments: pendingAttachments?.length ? pendingAttachments : undefined,
    });
  }
  return out;
}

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
  const mergedValues = Object.fromEntries(fields.map(([name, field]) => [name, edits?.[name] ?? field.value]));
  const editable = (mode: 'basic' | 'cloze', primaryNames: string[]) => {
    if (protectedFields || !primaryNames.every(name => !rich.test(note.fields[name]?.value ?? ''))) return undefined;
    const core = coreFieldNames(mode, primaryNames[0]);
    for (const name of primaryNames) core.add(name);
    return collectOrderedFieldNames(note, model)
      .filter(name => !isProtectedField(mode, name))
      .map(name => {
        const rawValue = mergedValues[name] ?? '';
        return {
          name,
          value: rawValue,
          isImageField: isImageFieldName(name),
          primary: core.has(name) || isImageFieldName(name) || !isFieldVisuallyEmpty(rawValue),
          hasRichHtml: splitFieldHtml(rawValue).hasRichHtml,
        } satisfies AnkiEditField;
      });
  };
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
    const editFields = editable('cloze', extras ? [name, extras] : [name]);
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
  const editFields = matchingFront && matchingBack ? editable('basic', [matchingFront, matchingBack]) : undefined;
  return {
    kind: 'basic' as const,
    prompt: edits && matchingFront && editFields ? edits[matchingFront] ?? prompt : prompt,
    answer: edits && matchingBack && editFields ? edits[matchingBack] ?? answer : answer,
    editFields,
  };
}

export const attachmentTag = (name: string) => '<br><img src="' + name + '">';
const attachmentSuffix = /(?:<br><img src="ht_[0-9a-f]{64}\.(?:jpg|jpeg|png|webp|gif|svg)">)+$/;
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
  const activeTags = edit?.tags !== undefined ? edit.tags : note.tags;
  const owns = (...fieldNames: string[]) => fieldNames.every(field => Object.hasOwn(values, field));
  const unavailable = (kind: 'image-occlusion' | 'unsupported' = 'unsupported') => ({ kind, prompt: '', answer: '' });
  const text = textCardContent(card, note, model, edit?.fields);
  let mode: RichAnkiCard['mode'];
  let choices: string[] | undefined;
  let correctIndex: number | undefined;
  let pairs: [string, string][] | undefined;
  let ioEdit: AnkiReviewCard['ioEdit'];
  let legacyIo: RichAnkiCard['legacyIo'];
  const textField = /\{\{(?:edit:)?cloze:([^}]+)\}\}/i.exec(template)?.[1];

  const legacyMasks = extractLegacyIoMaskNames(fields);
  const isLegacyIoModel =
    (/^Image Occlusion(?:\s+Enhanced|\+)/i.test(modelName) ||
      (owns('Image') && (owns('Question Mask') || owns('Original Mask')))) &&
    Boolean(extractIoImageName(fields.Image)) &&
    Boolean(legacyMasks.questionMaskName || legacyMasks.originalMaskName);

  if (isLegacyIoModel) {
    mode = 'io';
    legacyIo = legacyMasks;
    const maskFieldName = owns('Question Mask') ? 'Question Mask' : 'Original Mask';
    ioEdit = {
      kind: 'legacy-io-enhanced',
      imageName: extractIoImageName(fields.Image)!,
      occlusion: fields[maskFieldName] ?? '',
      fields,
      modelFields: model.fields,
      maskFieldName,
      questionMaskName: legacyMasks.questionMaskName,
      answerMaskName: legacyMasks.answerMaskName,
      originalMaskName: legacyMasks.originalMaskName,
      tags: activeTags,
    };
  } else if (/^Image Occlusion(?:\s+Enhanced|\+)/i.test(modelName)) {
    return unavailable('image-occlusion');
  } else if (/^IO-one by one/i.test(modelName) && owns('Image', 'I0') &&
      parseClosetIoOneByOne(fields.I0).length > 0 && extractIoImageName(fields.Image)) {
    mode = 'io-one-by-one';
    const imageName = extractIoImageName(fields.Image)!;
    ioEdit = {
      kind: 'io-one-by-one',
      imageName,
      occlusion: fields.I0,
      fields,
      modelFields: model.fields,
      maskFieldName: 'I0',
      tags: activeTags,
    };
  } else if (owns('Occlusion', 'Image') && /\{\{cloze:Occlusion\}\}/i.test(template) &&
      parseNativeIo(fields.Occlusion, card.question) && extractIoImageName(fields.Image)) {
    mode = 'io';
    const imageName = extractIoImageName(fields.Image)!;
    ioEdit = {
      kind: 'native',
      imageName,
      occlusion: fields.Occlusion,
      fields,
      modelFields: model.fields,
      maskFieldName: 'Occlusion',
      tags: activeTags,
    };
  } else if (textField && owns(textField) && /^(?:Cloze(?:\s|\+|$)|AnKingOverhaul(?:\s|\+|$)|Getting Started Cloze\b)/i.test(modelName)) {
    mode = /^AnKingOverhaul/i.test(modelName) ? 'anking' : 'cloze';
  } else if (/^Basic(?:\s*\(type in the answer\))?$/i.test(modelName) && owns('Front', 'Back') &&
      /\{\{Front\}\}/.test(template)) {
    mode = /\{\{type:Back\}\}/.test(template) ? 'typed' : 'basic';
  } else if (modelName === 'Word Catcher' && owns('Word', 'Meaning', 'Sentence', 'Picture', 'Audio', 'Phonetic')) {
    mode = 'word';
  } else if (modelName === 'AI-MCQ' && owns('Question', 'Options', 'Answer')) {
    mode = 'mcq';
    const parsed = options(values.Options);
    correctIndex = Number(values.Answer.trim());
    if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 30 ||
        !parsed.every(value => typeof value === 'string' && value.trim()) ||
        !/^\d+$/.test(values.Answer.trim()) || correctIndex < 0 || correctIndex >= parsed.length) return unavailable();
    choices = parsed;
  } else if (modelName === 'AI-Match' && owns('Prompt', 'Pairs')) {
    mode = 'match';
    const parsed = options(values.Pairs);
    if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 30 ||
        !parsed.every(pair => Array.isArray(pair) && pair.length === 2 &&
          pair.every(value => typeof value === 'string' && value.trim()))) return unavailable();
    pairs = parsed;
  } else {
    return unavailable(text.kind === 'image-occlusion' ? 'image-occlusion' : 'unsupported');
  }

  const editFields = mode === 'io' && !legacyIo
    ? []
    : buildEditFields(mode, note, model, fields, edit, textField);
  const kind = mode === 'io' || mode === 'io-one-by-one' ? 'image-occlusion' : mode === 'cloze' || mode === 'anking' ? 'cloze' : 'basic';
  const clozeChange = textField ? edit?.fields[textField] : undefined;
  const originalCloze = textField ? values[textField] : undefined;
  let editedCloze: string | undefined;
  let clozeAttachments: string | undefined;
  if (clozeChange !== undefined && originalCloze !== undefined && clozeChange !== originalCloze) {
    const parts = splitFieldHtml(clozeChange);
    const origParts = splitFieldHtml(originalCloze);
    const textChanged = parts.text !== origParts.text;
    const imgs = parts.images.map(img => (img.leadingBreak || '<br>') + img.rawTag).join('');
    const origImgs = origParts.images.map(img => (img.leadingBreak || '<br>') + img.rawTag).join('');
    if (textChanged) {
      editedCloze = parts.text;
      clozeAttachments = imgs || undefined;
    } else if (imgs !== origImgs) {
      const origTags = new Set(origParts.images.map(img => img.rawTag));
      const addedImgs = parts.images
        .filter(img => !origTags.has(img.rawTag))
        .map(img => (img.leadingBreak || '<br>') + img.rawTag)
        .join('');
      clozeAttachments = addedImgs || undefined;
    }
  }
  const editedExtra = edit?.fields['Back Extra'] ?? edit?.fields.Extra;
  return {
    kind, prompt: text.prompt, answer: text.answer, editFields: editFields.length ? editFields : undefined, ioEdit,
    rich: { mode, css: model.css, question: card.question, answer: card.answer, fields, ordinal: card.ord + 1,
      oneByOne: mode === 'io-one-by-one' || /\S/.test(stripAnkiHtml(fields['One by one'] ?? '')) ||
        mode === 'io' && /(?:one[ _-]+by[ _-]+one|1[ _-]*by[ _-]*1)/i.test(modelName),
      editedCloze, clozeAttachments, editedExtra, choices, correctIndex, pairs,
      ...(legacyIo ? { legacyIo } : {}) },
  };
}

export function isSafeTextEdit(original: string, replacement: string) {
  if ((!replacement.trim() && original.trim()) || replacement.length > 100_000 || rich.test(replacement) || occlusion.test(replacement)) return false;
  const ordinals = (text: string) => [...text.matchAll(/\{\{c(\d+)::([^{}]+)\}\}/gi)].map(match => match[1]).sort().join(',');
  return ordinals(original) === ordinals(replacement) &&
    !/[{}]{2}/.test(replacement.replace(/\{\{c\d+::[^{}]+\}\}/gi, ''));
}
