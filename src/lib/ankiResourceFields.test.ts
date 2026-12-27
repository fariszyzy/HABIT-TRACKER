import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PcNote, RichAnkiCard } from '../types/anki';
import { discoverAnkiResourceFields } from './ankiResourceFields';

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
