import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PcModel, PcNote, RichAnkiCard } from '../types/anki';
import { AnkiIoViewer } from '../components/AnkiIoViewer.tsx';
import { AnkiResourceTabs } from '../components/anki/AnkiResourceTabs.tsx';
import {
  collectCardKnownFieldNames,
  discoverAnkiResourceFields,
  discoverProfileResourceFieldNames,
  isResourceFieldHidden,
  normalizeResourceFieldName,
  toggleHiddenResourceField,
} from './ankiResourceFields';

const names = [
  'Lecture Notes', 'Missed Questions', 'Pathoma', 'Boards and Beyond', 'AI HELP', 'First Aid',
  'Sketchy', 'Sketchy 2', 'Sketchy Extra', 'Picmonic', 'Pixorize', 'Physeo', 'Bootcamp', 'OME',
  'Additional Resources',
];
const card = (fields: Record<string, string>): RichAnkiCard => ({
  mode: 'anking', fields, question: '', answer: '', css: '', ordinal: 1, oneByOne: false,
});

describe('Anki resource fields', () => {
  it('keeps every named AnKing source in its stable order', () => {
    const fields = Object.fromEntries([...names].reverse().map(name => [name, '<p>' + name + '</p>']));
    const resources = discoverAnkiResourceFields(card(fields));
    assert.deepEqual(resources.map(item => item.name), names);
    assert.equal(new Set(resources.map(item => item.id)).size, 15);
  });

  it('preserves custom model order and resource HTML for edit-safe rendering', () => {
    const note: PcNote = {
      noteId: 1, modelName: 'AnKing', tags: [], mod: 0, fields: {
        'Ward handbook': { value: '<strong>Read chapter 7</strong>', order: 12 },
        'ملاحظات العيادة': { value: 'مراجعة', order: 9 },
        'First Aid': { value: 'Page 17', order: 3 },
      },
    };
    const resources = discoverAnkiResourceFields(note);
    assert.deepEqual(resources.map(item => item.name), ['First Aid', 'ملاحظات العيادة', 'Ward handbook']);
    assert.equal(resources[2].value, '<strong>Read chapter 7</strong>');
    assert.deepEqual(discoverAnkiResourceFields(card({ 'Lecture Notes': 'Notes', 'Lab manual': 'A', 'ward guide': 'B' }))
      .map(item => item.name), ['Lecture Notes', 'Lab manual', 'ward guide']);
  });

  it('excludes question, answer, editor metadata, geometry and JSON fields', () => {
    const protectedNames = [
      'Text', 'Front', 'Back', 'Question', 'Question HTML', 'Main Answer', 'Prompt', 'FrontSide', 'Extra', 'Back Extra',
      'Image', 'I0', 'ID', 'Image ID', 'ankiHub_id', 'Card UUID', 'Internal Settings', 'RawJson', 'Choices', 'Pairs',
      'Native Occlusion', 'SVG', 'Polygon Coordinates', 'IO Mask Data', 'One by one', 'Correct Index', 'Explanation',
    ];
    const fields = Object.fromEntries(protectedNames.map(name => [name, 'Do not show']));
    Object.assign(fields, {
      'Unknown Payload': '<pre>[{"a":"b"}]</pre>',
      'Unknown Geometry': '[[rect1::10,10,20,20]]',
      'New Cloze': '{{c1::answer}}',
      'Frontier Review': 'Keep when not a front field.',
    });
    assert.deepEqual(discoverAnkiResourceFields(card(fields)).map(item => item.name), ['Frontier Review']);
  });

  it('marks image or audio contents and ignores empty HTML or whitespace', () => {
    const fields = {
      'First Aid': ' \n <div><br>&nbsp;&#160;</div>',
      Pathoma: '<img src="diagram.png">',
      Sketchy: 'Plain explanation',
      Bootcamp: '[sound:lesson.mp3]',
      'Just spacing': '  ',
      'Comment only': '<!-- empty -->',
    };
    assert.deepEqual(discoverAnkiResourceFields(card(fields)).map(({ name, hasMedia }) => [name, hasMedia]),
      [['Pathoma', true], ['Sketchy', false], ['Bootcamp', true]]);
  });
});

describe('Wave 2 Track 2B: Global resource button visibility filter', () => {
  it('normalizes field names with trim + lowercase and hides buttons case-insensitively', () => {
    assert.equal(normalizeResourceFieldName('  Lecture Notes  '), 'lecture notes');
    assert.equal(normalizeResourceFieldName('SKETCHY 2'), 'sketchy 2');
    assert.equal(isResourceFieldHidden('Lecture Notes', ['  lecture notes ']), true);
    assert.equal(isResourceFieldHidden('First Aid', ['lecture notes']), false);

    const fields = {
      'Lecture Notes': 'LN content',
      'Sketchy 2': 'Sk2 content',
      Bootcamp: 'BC content',
      'First Aid': 'FA content',
      'Custom Deck Note': 'Custom content',
    };
    const filtered = discoverAnkiResourceFields(card(fields), ['lecture notes', ' Sketchy 2 ', 'BOOTCAMP']);
    assert.deepEqual(filtered.map(item => item.name), ['First Aid', 'Custom Deck Note']);

    const hiddenAll = discoverAnkiResourceFields(card(fields), Object.keys(fields));
    assert.deepEqual(hiddenAll, []);
  });

  it('discovers profile resource fields in ANKING order, then IO fields, then custom alphabetically', () => {
    const models: Pick<PcModel, 'fields'>[] = [
      { fields: ['Text', 'Extra', 'Bootcamp', 'Lecture Notes', 'Zebra Note', 'Alpha Note', 'ankihub_id', 'I0'] },
      { fields: ['Image', 'Header', 'Extra', 'Personal Notes', 'Missed Questions', 'Comments', 'Occlusion'] },
    ];
    const notes: Pick<PcNote, 'fields'>[] = [
      {
        fields: {
          'Sketchy 2': { value: 'Sk2', order: 0 },
          'Beta Guide': { value: 'Beta', order: 1 },
          Front: { value: 'Q', order: 2 },
        },
      },
    ];
    const discovered = discoverProfileResourceFieldNames(models, notes, ['First Aid', 'gamma tip', 'lecture notes']);
    assert.deepEqual(discovered, [
      'Lecture Notes',
      'Missed Questions',
      'First Aid',
      'Sketchy 2',
      'Bootcamp',
      'Extra',
      'Personal Notes',
      'Comments',
      'Alpha Note',
      'Beta Guide',
      'gamma tip',
      'Zebra Note',
    ]);
  });

  it('toggles hidden resource fields cleanly without case-insensitive duplicates', () => {
    let hidden: string[] = [];
    hidden = toggleHiddenResourceField(hidden, 'Lecture Notes', false);
    hidden = toggleHiddenResourceField(hidden, '  lecture notes ', false);
    assert.deepEqual(hidden, ['Lecture Notes']);
    hidden = toggleHiddenResourceField(hidden, 'Sketchy 2', false);
    assert.deepEqual(hidden, ['Lecture Notes', 'Sketchy 2']);
    hidden = toggleHiddenResourceField(hidden, 'LECTURE NOTES', true);
    assert.deepEqual(hidden, ['Sketchy 2']);
    assert.deepEqual(
      collectCardKnownFieldNames([{ rich: card({ Bootcamp: 'x' }), editFields: [{ name: 'Custom Tip' }] }], ['Old Field']),
      ['Bootcamp', 'Custom Tip', 'Old Field'],
    );
  });

  it('hides AnkiResourceTabs strip completely when empty and filters AnkiIoViewer backResources', () => {
    const emptyTabs = renderToStaticMarkup(createElement(AnkiResourceTabs, {
      resources: [],
      renderFrame: () => null,
    }));
    assert.equal(emptyTabs, '');

    const ioCard: RichAnkiCard = {
      mode: 'io-one-by-one',
      css: '',
      question: '',
      answer: '',
      ordinal: 1,
      oneByOne: true,
      fields: {
        Image: '<img src="diagram.svg">',
        I0: '[[rect0::10,10,50,50]]',
        Extra: 'IO Extra text',
        'Personal Notes': 'IO Personal text',
        'Missed Questions': 'IO Missed text',
      },
    };
    const dummyFrame = () => null;
    const dummyTabs = ({ resources }: { resources: { id: string; name: string }[] }) =>
      createElement('div', { 'data-testid': 'io-tabs-count' }, resources.map(r => r.name).join(','));

    const ioVisible = renderToStaticMarkup(createElement(AnkiIoViewer, {
      card: ioCard,
      revealed: true,
      media: async () => undefined,
      dark: false,
      onReady: () => {},
      TextFrame: dummyFrame,
      ResourceTabs: dummyTabs,
      hiddenResourceFields: ['personal notes'],
    }));
    assert.match(ioVisible, /Extra,Missed Questions/);
    assert.doesNotMatch(ioVisible, /Personal Notes/);

    const ioAllHidden = renderToStaticMarkup(createElement(AnkiIoViewer, {
      card: ioCard,
      revealed: true,
      media: async () => undefined,
      dark: false,
      onReady: () => {},
      TextFrame: dummyFrame,
      ResourceTabs: dummyTabs,
      hiddenResourceFields: ['Extra', 'personal notes', 'MISSED QUESTIONS'],
    }));
    assert.doesNotMatch(ioAllHidden, /io-tabs-count/);
  });

  it('exposes Arabic extra-field filter controls in AnkiFilterPopover and AnkiSettingsView', () => {
    const filterSrc = readFileSync(resolve('src/components/anki/AnkiFilterPopover.tsx'), 'utf8');
    assert.ok(filterSrc.includes('أزرار الحقول الإضافية'));
    assert.ok(filterSrc.includes('مخفي {hiddenCount}'));
    assert.ok(filterSrc.includes('إظهار الكل'));
    assert.ok(filterSrc.includes('يُطبّق على جميع البطاقات'));
    assert.ok(filterSrc.includes('max-h-56 overflow-y-auto'));

    const settingsSrc = readFileSync(resolve('src/components/AnkiSettingsView.tsx'), 'utf8');
    const prefsSlice = settingsSrc.slice(
      settingsSrc.indexOf('data-testid="anki-settings-section-prefs"'),
      settingsSrc.indexOf('data-testid="anki-settings-section-dev"'),
    );
    assert.ok(prefsSlice.includes('أزرار الحقول الإضافية'));
    assert.ok(prefsSlice.includes('مخفي {hiddenResourceCount}'));
    assert.ok(prefsSlice.includes('إظهار الكل'));
    assert.ok(prefsSlice.includes('يُطبّق على جميع البطاقات'));
    assert.ok(prefsSlice.includes('max-h-56 overflow-y-auto'));
  });
});
