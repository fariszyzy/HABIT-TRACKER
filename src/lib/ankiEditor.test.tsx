import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AnkiRichTextEditor,
  applyClozeWrapAction,
  htmlToWysiwygDisplay,
  wysiwygToCanonicalHtml,
} from '../components/AnkiRichTextEditor.tsx';
import { AnkiTagInput, addAnkiTagTokens } from '../components/AnkiTagInput.tsx';
import { AnkiCardEditor } from '../components/AnkiCardEditor.tsx';
import { AnkiIoEditor } from '../components/AnkiIoEditor.tsx';
import { openAnkiDb } from './ankiDb.ts';
import { eventManifest } from './ankiDrive.ts';
import {
  areTagSetsEqual,
  composeFieldHtml,
  getRemovedClozeOrdinals,
  isSafeComposedFieldEdit,
  isSafeUrlForAnkiLink,
  MAX_ANKI_TAGS,
  normalizeAnkiTags,
  sanitizeAnkiFieldHtml,
  splitFieldHtml,
} from './ankiFieldHtml.ts';
import {
  closetRectsToIoMasks,
  ioMasksToClosetRects,
  parseClosetIoOneByOne,
  parseLegacyIoSvgMasks,
  parseNativeIo,
  serializeIoOneByOne,
  serializeLegacyIoSvgMasks,
  serializeNativeIo,
  type IoMask,
} from './ankiIo.ts';
import {
  detectAudioMimeFromMagic,
  mediaRef,
  ownMediaName,
  prepareAudioAttachment,
  prepareSvgAttachment,
  requiredMedia,
  sha256,
  validateSvgMarkup,
} from './ankiMedia.ts';
import { cardContent } from './ankiRender.ts';
import { synchronize } from './ankiSync.ts';
import type { AnkiReviewCard, CollectionSnapshot, LocalMedia, NoteCreateEvent, NoteEditEvent, PcCard, PcModel, PcNote } from '../types/anki.ts';

const minimalMp3Id3 = () => new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00, ...new Array(32).fill(0)]);
const minimalMp3Frame = () => new Uint8Array([0xff, 0xfb, 0x90, 0x00, ...new Array(32).fill(0)]);
const minimalOgg = () => {
  const bytes = new Uint8Array(48);
  bytes.set(new TextEncoder().encode('OggS'), 0);
  bytes[4] = 0;
  bytes.set(new TextEncoder().encode('OpusHead'), 28);
  return bytes;
};
const minimalWav = () => {
  const bytes = new Uint8Array(28);
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  bytes.set(new TextEncoder().encode('WAVEfmt '), 8);
  return bytes;
};
const minimalM4a = () => {
  const bytes = new Uint8Array(24);
  bytes.set(new TextEncoder().encode('ftypM4A '), 4);
  return bytes;
};

describe('Wave 2 Track 2C Reproduce-First & Regression Suite', () => {
  it('1. isSafeComposedFieldEdit allows adding, editing, renumbering, and removing Cloze ordinals', () => {
    const orig = 'Furosemide inhibits {{c1::NKCC2}} in the TAL.';
    assert.equal(
      isSafeComposedFieldEdit(orig, 'Furosemide inhibits {{c1::NKCC2}} in the {{c2::thick ascending limb}}.'),
      true,
    );
    assert.equal(
      isSafeComposedFieldEdit(orig, 'Furosemide inhibits {{c2::NKCC2}} in the TAL.'),
      true,
    );
    assert.equal(
      isSafeComposedFieldEdit('{{c1::A}} and {{c2::B}}', '{{c1::A}} and B'),
      true,
    );
    assert.equal(
      isSafeComposedFieldEdit(orig, 'Furosemide inhibits {{c1::NKCC2::ion channel}} in the TAL.'),
      true,
    );
    assert.deepEqual(getRemovedClozeOrdinals('{{c1::A}} {{c2::B}} {{c3::C}}', '{{c1::A}} B'), [2, 3]);
    assert.deepEqual(getRemovedClozeOrdinals('{{c1::A}}', '{{c1::A}} {{c2::B}}'), []);

    // Cloze toolbar wrap helpers
    const added = applyClozeWrapAction('Loop blocks NKCC2', 12, 17, 'new');
    assert.equal(added.text, 'Loop blocks {{c1::NKCC2}}');
    const addedNext = applyClozeWrapAction('{{c1::Loop}} blocks NKCC2', 20, 25, 'new');
    assert.equal(addedNext.text, '{{c1::Loop}} blocks {{c2::NKCC2}}');
    const wrappedSame = applyClozeWrapAction('{{c1::Loop}} blocks NKCC2', 20, 25, 'same');
    assert.equal(wrappedSame.text, '{{c1::Loop}} blocks {{c1::NKCC2}}');
    const withHint = applyClozeWrapAction('{{c1::Loop}} blocks NKCC2', 20, 25, 'new', 'channel');
    assert.equal(withHint.text, '{{c1::Loop}} blocks {{c2::NKCC2::channel}}');

    // Unsafe markup & invalid Cloze must still be rejected
    assert.equal(isSafeComposedFieldEdit(orig, '<script>alert(1)</script>'), false);
    assert.equal(isSafeComposedFieldEdit(orig, '<b onclick="bad()">x</b>'), false);
    assert.equal(isSafeComposedFieldEdit(orig, '<a href="javascript:alert(1)">x</a>'), false);
    assert.equal(isSafeComposedFieldEdit(orig, '<img src="blob:https://local/1">'), false);
    assert.equal(isSafeComposedFieldEdit(orig, '{{c0::bad}}'), false);
    assert.equal(isSafeComposedFieldEdit(orig, '{{c2::unclosed'), false);
  });

  it('2. eventManifest preserves tags, baseTags, and allows tags-only note-edit plus note-create tags', () => {
    const editEvent: NoteEditEvent = {
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'note-edit',
      profileId: 'a'.repeat(64),
      collectionId: '22222222-2222-4222-8222-222222222222',
      createdAt: '2026-12-28T00:00:00.000Z',
      noteId: 42,
      baseRevision: { note: 7 },
      fields: {},
      baseFields: {},
      tags: ['Cardio', 'SMLE::IM'],
      baseTags: ['Cardio'],
      media_refs: [],
    };
    const editManifest = eventManifest(editEvent, '33333333-3333-4333-8333-333333333333', []);
    const editOp = editManifest.note_operations[0];
    assert.ok(!('kind' in editOp));
    assert.deepEqual(editOp.fields, {});
    assert.deepEqual(editOp.base_fields, {});
    assert.deepEqual(editOp.tags, ['Cardio', 'SMLE::IM']);
    assert.deepEqual(editOp.baseTags, ['Cardio']);

    const createEvent: NoteCreateEvent = {
      id: '44444444-4444-4444-8444-444444444444',
      kind: 'note-create',
      profileId: 'a'.repeat(64),
      collectionId: '22222222-2222-4222-8222-222222222222',
      createdAt: '2026-12-28T00:00:00.000Z',
      noteId: '55555555-5555-4555-8555-555555555555',
      deckId: 1,
      modelId: 2,
      fields: { Front: 'Q', Back: 'A' },
      temporaryCards: { '0': '66666666-6666-4666-8666-666666666666' },
      tags: ['Neuro', 'HighYield'],
      media_refs: [],
    };
    const createManifest = eventManifest(createEvent, '33333333-3333-4333-8333-333333333333', []);
    assert.deepEqual(createManifest.note_operations[0].tags, ['Neuro', 'HighYield']);

    // Tag normalization & token chip rules
    assert.deepEqual(normalizeAnkiTags(['  SMLE::Cardio ', 'smle::cardio', 'has space', '', 'OK']), ['SMLE::Cardio', 'OK']);
    assert.equal(areTagSetsEqual(['A', 'B'], ['b', 'a']), true);
    assert.equal(areTagSetsEqual(['A'], ['A', 'B']), false);
    const addedChips = addAnkiTagTokens(['SMLE::IM'], 'smle::im, Cardio, Pharm::Renal');
    assert.deepEqual(addedChips.nextTags, ['SMLE::IM', 'Cardio', 'Pharm::Renal']);
    assert.equal(addedChips.error, undefined);
    const full = Array.from({ length: MAX_ANKI_TAGS }, (_, i) => `t${i}`);
    assert.ok(addAnkiTagTokens(full, 'extra').error);
  });

  it('3. ownMediaName, audio validation, SVG sanitization, and requiredMedia enforce bridge limits strictly', async () => {
    const hash = 'a'.repeat(64);
    for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp3', 'ogg', 'opus', 'wav', 'm4a', 'svg']) {
      assert.equal(ownMediaName(`ht_${hash}.${ext}`), hash, `Expected ownMediaName to accept .${ext}`);
    }
    assert.equal(ownMediaName(`ht_${hash}.exe`), undefined);
    assert.equal(ownMediaName('plain.mp3'), undefined);

    // Audio magic bytes
    assert.deepEqual(detectAudioMimeFromMagic(minimalMp3Id3(), 'a.mp3'), { mime: 'audio/mpeg', ext: 'mp3' });
    assert.deepEqual(detectAudioMimeFromMagic(minimalMp3Frame(), 'a.mp3'), { mime: 'audio/mpeg', ext: 'mp3' });
    assert.deepEqual(detectAudioMimeFromMagic(minimalOgg(), 'a.ogg'), { mime: 'audio/ogg', ext: 'ogg' });
    assert.deepEqual(detectAudioMimeFromMagic(minimalOgg(), 'a.opus'), { mime: 'audio/ogg', ext: 'opus' });
    assert.deepEqual(detectAudioMimeFromMagic(minimalWav(), 'a.wav'), { mime: 'audio/wav', ext: 'wav' });
    assert.deepEqual(detectAudioMimeFromMagic(minimalM4a(), 'a.m4a'), { mime: 'audio/mp4', ext: 'm4a' });
    assert.equal(detectAudioMimeFromMagic(new TextEncoder().encode('not audio'), 'fake.mp3'), undefined);

    const mp3File = new File([minimalMp3Id3()], 'clip.mp3', { type: 'audio/mpeg' });
    const preparedAudio = await prepareAudioAttachment(mp3File);
    assert.match(preparedAudio.name, /^ht_[0-9a-f]{64}\.mp3$/);
    assert.equal(preparedAudio.mime, 'audio/mpeg');

    await assert.rejects(() => prepareAudioAttachment(new File([new Uint8Array([1, 2, 3, 4])], 'bad.mp3', { type: 'audio/mpeg' })));

    // Safe SVG accepted
    const validSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="10" y="10" width="40" height="20" fill="#ffeba2"/></svg>';
    assert.equal(validateSvgMarkup(validSvg).ok, true);
    const preparedSvg = await prepareSvgAttachment(validSvg);
    assert.match(preparedSvg.name, /^ht_[0-9a-f]{64}\.svg$/);
    assert.equal(preparedSvg.mime, 'image/svg+xml');

    // Malicious SVGs rejected fail-closed
    const badSvgs = [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div/></foreignObject></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect/></a></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:text/html,<script>1</script>"/></svg>',
      '<!DOCTYPE svg [<!ENTITY x "1">]><svg xmlns="http://www.w3.org/2000/svg"/>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>rect{fill:url(https://evil.test/x)}</style></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="red"></svg>',
    ];
    for (const bad of badSvgs) {
      assert.equal(validateSvgMarkup(bad).ok, false, `Must reject malicious SVG: ${bad}`);
      await assert.rejects(() => prepareSvgAttachment(bad));
    }

    // requiredMedia verifies [sound:ht_...] and ht_*.svg refs
    const db = await openAnkiDb(crypto.randomUUID());
    const profileId = 'b'.repeat(64);
    const collectionId = crypto.randomUUID();
    await db.installSnapshot({
      profileId, collectionId, profileName: 'Test', snapshotId: 's1',
      capturedAt: '2026-12-28T00:00:00.000Z', reviewedToday: 0,
      selection: { deck: '', subdecks: true, horizon: 'whole' },
      decks: [{ id: 1, name: 'D', config: {}, stats: {} }],
      models: [],
      cards: [{ cardId: 1, note: 1, deckName: 'D', modelName: 'Basic', ord: 0, mod: 1, queue: 0, due: 0, lapses: 0, interval: 0, question: 'Q', answer: 'A', dueOffset: 0 }],
      notes: [{ noteId: 1, modelName: 'Basic', tags: [], mod: 1, fields: { Front: { value: 'Q', order: 0 }, Back: { value: 'A', order: 1 } } }],
    });
    const ev: NoteEditEvent = {
      id: crypto.randomUUID(), kind: 'note-edit', profileId, collectionId,
      createdAt: '2026-12-28T00:01:00.000Z', noteId: 1, baseRevision: { note: 1 },
      fields: { Back: `Audio [sound:${preparedAudio.name}] <img src="${preparedSvg.name}">` },
      baseFields: { Back: 'A' },
      media_refs: [mediaRef(preparedAudio), mediaRef(preparedSvg)],
    };
    await db.recordEdit(ev, null, [preparedAudio, preparedSvg]);
    const verified = await requiredMedia(db, ev);
    assert.equal(verified.length, 2);
    await assert.rejects(() => requiredMedia(db, { ...ev, media_refs: [] }));
    db.close();
  });

  it('4. serializeNativeIo preserves polygon shapes and all vertices verbatim', () => {
    const poly: IoMask = {
      id: 'poly-1',
      ordinal: 2,
      shape: 'polygon',
      left: 0.1,
      top: 0.2,
      width: 0.3,
      height: 0.2,
      points: [
        [0.1, 0.2],
        [0.4, 0.2],
        [0.35, 0.4],
        [0.15, 0.38],
      ],
    };
    const serialized = serializeNativeIo([poly], true);
    assert.ok(serialized.length > 0, 'Polygon must not be dropped during serialization');
    assert.match(serialized, /image-occlusion:poly/);
    const reparsed = parseNativeIo(serialized);
    assert.ok(reparsed);
    assert.equal(reparsed.masks.length, 1);
    assert.equal(reparsed.masks[0].shape, 'polygon');
    assert.equal(reparsed.masks[0].ordinal, 2);
    assert.equal(reparsed.masks[0].points?.length, 4);
    assert.deepEqual(reparsed.masks[0].points, poly.points);
  });

  it('5. cardContent unlocks editing for cloned Native IO, IO-one by one, and Legacy IO Enhanced', () => {
    const baseCard: PcCard = {
      cardId: 10, note: 1, deckName: 'Anatomy', modelName: 'Image Occlusion', ord: 0, mod: 1,
      queue: 0, due: 0, lapses: 0, interval: 0, question: '', answer: '', dueOffset: 0,
    };

    const clonedIoModel: PcModel = {
      name: 'Image Occlusion (Custom Copy)',
      id: 100,
      fields: ['Occlusion', 'Image', 'Header', 'Back Extra', 'Comments'],
      templates: { Card: { Front: '{{cloze:Occlusion}}', Back: '{{Back Extra}}' } },
      css: '',
    };
    const clonedIoNote: PcNote = {
      noteId: 1, modelName: clonedIoModel.name, tags: ['anat'], mod: 1,
      fields: {
        Occlusion: { value: '{{c1::image-occlusion:rect:left=0.1000:top=0.1000:width=0.3000:height=0.2000:oi=1}}', order: 0 },
        Image: { value: '<img src="heart.png">', order: 1 },
        Header: { value: 'Heart', order: 2 },
        'Back Extra': { value: 'Extra', order: 3 },
        Comments: { value: '', order: 4 },
      },
    };
    const clonedOut = cardContent({ ...baseCard, modelName: clonedIoModel.name }, clonedIoNote, clonedIoModel);
    assert.ok(clonedOut.ioEdit, 'Cloned Native IO model should be editable');

    const closetModel: PcModel = {
      name: 'IO-one by one (AnKing Step Deck / AnKingMed)',
      id: 101,
      fields: ['Image', 'Header', 'Extra', 'Personal Notes', 'Missed Questions', 'I0', 'ankihub_id'],
      templates: { Card: { Front: '{{Image}}', Back: '{{Extra}}' } },
      css: '',
    };
    const closetNote: PcNote = {
      noteId: 2, modelName: closetModel.name, tags: ['anking'], mod: 2,
      fields: {
        Image: { value: '<img src="diagram.svg">', order: 0 },
        Header: { value: 'Title', order: 1 },
        Extra: { value: 'Details', order: 2 },
        'Personal Notes': { value: '', order: 3 },
        'Missed Questions': { value: '', order: 4 },
        I0: { value: '[[rect0::10,20,100,50]] [[rect1::150,20,90,45]]', order: 5 },
        ankihub_id: { value: 'abc', order: 6 },
      },
    };
    const closetOut = cardContent({ ...baseCard, note: 2, modelName: closetModel.name }, closetNote, closetModel);
    assert.ok(closetOut.ioEdit, 'IO-one by one must expose ioEdit');
    assert.ok(closetOut.editFields && closetOut.editFields.length > 0, 'IO-one by one must expose editFields');
    assert.ok(closetOut.editFields.some(f => f.name === 'Extra'));
    assert.ok(closetOut.editFields.some(f => f.name === 'Personal Notes'));
    assert.equal(closetOut.editFields.some(f => f.name === 'ankihub_id'), false);
    assert.equal(closetOut.editFields.some(f => f.name === 'I0'), false);

    // IO-one by one parse <-> serialize round-trip
    const parsedRects = parseClosetIoOneByOne(closetNote.fields.I0.value);
    const masks = closetRectsToIoMasks(parsedRects, 800, 600);
    const backToRects = ioMasksToClosetRects(masks, 800, 600);
    const reserialized = serializeIoOneByOne(backToRects);
    assert.equal(reserialized, closetNote.fields.I0.value);

    const legacyModel: PcModel = {
      name: 'Image Occlusion Enhanced',
      id: 102,
      fields: ['ID (hidden)', 'Header', 'Image', 'Footer', 'Remarks', 'Sources', 'Extra 1', 'Extra 2', 'Question Mask', 'Answer Mask', 'Original Mask'],
      templates: { Card: { Front: '{{Question Mask}}{{Image}}', Back: '{{Answer Mask}}{{Image}}' } },
      css: '',
    };
    const legacyNote: PcNote = {
      noteId: 3, modelName: legacyModel.name, tags: ['ioe'], mod: 3,
      fields: {
        'ID (hidden)': { value: 'abc-aoe-1', order: 0 },
        Header: { value: 'Brachial plexus', order: 1 },
        Image: { value: '<img src="plexus.png">', order: 2 },
        Footer: { value: '', order: 3 },
        Remarks: { value: 'Note', order: 4 },
        Sources: { value: '', order: 5 },
        'Extra 1': { value: '', order: 6 },
        'Extra 2': { value: '', order: 7 },
        'Question Mask': { value: '<img src="abc-aoe-1-Q.svg">', order: 8 },
        'Answer Mask': { value: '<img src="abc-aoe-1-A.svg">', order: 9 },
        'Original Mask': { value: '<img src="abc-aoe-1-O.svg">', order: 10 },
      },
    };
    const legacyOut = cardContent({ ...baseCard, note: 3, modelName: legacyModel.name }, legacyNote, legacyModel);
    assert.equal(legacyOut.kind, 'image-occlusion');
    assert.ok(legacyOut.rich, 'Legacy IO Enhanced must map into existing IO model instead of unavailable');
    assert.ok(legacyOut.ioEdit, 'Legacy IO Enhanced must expose ioEdit');
    assert.ok(legacyOut.editFields?.some(f => f.name === 'Remarks'));

    // Legacy IO Enhanced SVG parse <-> serialize round-trip
    const legacySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="400" viewBox="0 0 500 400">' +
      '<rect class="qshape" x="50" y="40" width="100" height="80" fill="#ff7e7e"/>' +
      '<ellipse class="shape" data-ordinal="2" cx="300" cy="200" rx="50" ry="40" fill="#ffeba2"/>' +
      '<path class="shape" data-ordinal="3" d="M 100 300 L 200 300 L 180 360 Z" fill="#ffeba2"/>' +
      '</svg>';
    const parsedSvg = parseLegacyIoSvgMasks(legacySvg);
    assert.ok(parsedSvg);
    assert.equal(parsedSvg.masks.length, 3);
    assert.deepEqual(parsedSvg.masks.map(m => m.shape), ['rect', 'ellipse', 'polygon']);
    const roundtripSvg = serializeLegacyIoSvgMasks(parsedSvg.masks, parsedSvg.width, parsedSvg.height, { activeOrdinal: 1 });
    assert.equal(validateSvgMarkup(roundtripSvg).ok, true);
    const reparsedSvg = parseLegacyIoSvgMasks(roundtripSvg);
    assert.ok(reparsedSvg);
    assert.equal(reparsedSvg.masks.length, 3);
    assert.equal(parseLegacyIoSvgMasks('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>'), undefined);
  });

  it('6. Rich text sanitization, WYSIWYG <-> HTML round-trip, and inline media deduplication', () => {
    const raw = '<b>Hi</b> <mark>key</mark> \\(x^2\\) {{c1::ans}} [sound:clip.mp3] <img src="diag.png">';
    const map = new Map([['diag.png', 'blob:preview-123']]);
    const display = htmlToWysiwygDisplay(raw, map);
    assert.match(display, /blob:preview-123/);
    assert.match(display, /data-anki-src="diag\.png"/);
    assert.match(display, /data-anki-sound="clip\.mp3"/);

    const canonical = wysiwygToCanonicalHtml(display);
    assert.doesNotMatch(canonical, /blob:/);
    assert.doesNotMatch(canonical, /data-anki-/);
    assert.match(canonical, /<img src="diag\.png"/);
    assert.match(canonical, /\[sound:clip\.mp3\]/);
    assert.match(canonical, /<b>Hi<\/b>/);
    assert.match(canonical, /\{\{c1::ans\}\}/);

    // Sanitizes unsafe content without breaking allowed formatting
    const dirty = '<div>Safe <i>text</i><script>evil()</script><a href="javascript:alert(1)" onclick="bad()">link</a></div>';
    const clean = sanitizeAnkiFieldHtml(dirty);
    assert.doesNotMatch(clean, /<script|javascript:|onclick=/i);
    assert.match(clean, /<i>text<\/i>/);
    assert.equal(isSafeUrlForAnkiLink('https://example.com'), true);
    assert.equal(isSafeUrlForAnkiLink('javascript:alert(1)'), false);

    // composeFieldHtml does not duplicate inline staged <img>
    const stagedName = `ht_${'c'.repeat(64)}.png`;
    const parts = splitFieldHtml('Original');
    const composed = composeFieldHtml(parts, `Original <img src="${stagedName}">`, new Set(), [stagedName]);
    assert.equal(composed.split(stagedName).length - 1, 1);
  });

  it('7. Optimistic tag persistence, rollback on conflict, readAllTags, and overlapping_tags sync reporting', async t => {
    const profileId = 'c'.repeat(64);
    const collectionId = crypto.randomUUID();
    const scheduler = { today: 100, nextRollover: '2026-12-29T01:00:00.000Z' };
    const db = await openAnkiDb(crypto.randomUUID());
    const snap: CollectionSnapshot = {
      profileId, collectionId, profileName: 'Tags Test', snapshotId: 's1', deltaCursor: 0,
      capturedAt: '2026-12-28T00:00:00.000Z', reviewedToday: 0, scheduler,
      selection: { deck: '', subdecks: true, horizon: 'whole' },
      decks: [{ id: 1, name: 'Deck', config: {}, stats: {} }],
      models: [],
      cards: [{ cardId: 10, note: 1, deckName: 'Deck', modelName: 'Basic', ord: 0, mod: 5, queue: 0, due: 0, lapses: 0, interval: 0, question: 'Q', answer: 'A', dueOffset: 0 }],
      notes: [{ noteId: 1, modelName: 'Basic', tags: ['Alpha', 'Beta'], mod: 5, fields: { Front: { value: 'Q', order: 0 }, Back: { value: 'A', order: 1 } } }],
    };
    await db.installSnapshot(snap);
    assert.deepEqual(await db.readAllTags(profileId), ['Alpha', 'Beta']);

    const tagEdit: NoteEditEvent = {
      id: crypto.randomUUID(), kind: 'note-edit', profileId, collectionId,
      createdAt: '2026-12-28T00:01:00.000Z', noteId: 1, baseRevision: { note: 5 },
      fields: {}, baseFields: {}, tags: ['Alpha', 'Gamma'], baseTags: ['Alpha', 'Beta'], media_refs: [],
    };
    await db.recordEdit(tagEdit, null, []);
    assert.deepEqual((await db.readProfile(profileId)).notes.get(1)?.tags, ['Alpha', 'Gamma']);
    assert.deepEqual(await db.readAllTags(profileId), ['Alpha', 'Gamma']);

    t.mock.method(globalThis, 'fetch', async (url: URL, init?: RequestInit) => {
      if (url.pathname === '/sync/status') {
        return new Response(JSON.stringify({ profileId, collectionId, events: [{ eventId: tagEdit.id, status: 'pending', result: null }] }));
      }
      if (url.pathname === '/sync/push') {
        const payload = JSON.parse(String(init?.body));
        assert.deepEqual(payload.batches[0].note_operations[0].fields, {});
        assert.deepEqual(payload.batches[0].note_operations[0].tags, ['Alpha', 'Gamma']);
        assert.deepEqual(payload.batches[0].note_operations[0].baseTags, ['Alpha', 'Beta']);
        return new Response(JSON.stringify({
          profileId, collectionId,
          events: [{
            eventId: tagEdit.id, status: 'conflict',
            result: { reason: 'overlapping_tags', details: { tags: { base: ['Alpha', 'Beta'], pc: ['Alpha', 'Desktop'], offline: ['Alpha', 'Gamma'] } } },
          }],
        }));
      }
      if (url.pathname === '/sync/delta') {
        return new Response(JSON.stringify({ profileId, collectionId, cursor: 1, hasMore: false, scheduler, reviewedToday: 0, changes: [] }));
      }
      throw new Error('Unexpected fetch: ' + url.pathname);
    });

    const summary = await synchronize(db, { url: 'https://bridge.test', token: 'tok', profileId, collectionId });
    assert.equal(summary.conflicts, 1);
    assert.equal(summary.tagConflicts, 1);
    // Conflict rolls back optimistic note tags to baseTags when no newer PC delta overwrote them
    assert.deepEqual((await db.readProfile(profileId)).notes.get(1)?.tags, ['Alpha', 'Beta']);
    db.close();
  });

  it('8. SSR renders AnkiRichTextEditor, AnkiTagInput, AnkiCardEditor, and AnkiIoEditor with Cloze/HTML/media/tag controls', () => {
    const richHtml = renderToStaticMarkup(
      <AnkiRichTextEditor
        value="<b>Test</b> {{c1::item}}"
        onChange={() => {}}
        testId="rich-test"
      />,
    );
    assert.match(richHtml, /data-testid="rich-test-cloze-new"/);
    assert.match(richHtml, /data-testid="rich-test-cloze-same"/);
    assert.match(richHtml, /data-testid="rich-test-cloze-hint"/);
    assert.match(richHtml, /data-testid="rich-test-insert-img"/);
    assert.match(richHtml, /data-testid="rich-test-insert-audio"/);
    assert.match(richHtml, /data-testid="rich-test-source-toggle"/);

    const tagHtml = renderToStaticMarkup(
      <AnkiTagInput tags={['SMLE::Cardio', 'HighYield']} onChange={() => {}} availableTags={['SMLE::Neuro']} />,
    );
    assert.match(tagHtml, /SMLE::Cardio/);
    assert.match(tagHtml, /HighYield/);
    assert.match(tagHtml, /2\/200/);

    const sampleCard: AnkiReviewCard = {
      cardId: 1, noteId: 1, deckName: 'Deck', specialty: 'Med', tags: ['Cardio'],
      flag: 0, flagged: false, lapses: 0, linkedLectureId: null, kind: 'cloze',
      prompt: 'P', answer: 'A', baseRevision: { card: 1, note: 1 }, previousReviewId: null,
      editFields: [{ name: 'Text', value: '{{c1::Loop}} diuretic', primary: true }],
    };
    const editorHtml = renderToStaticMarkup(
      <AnkiCardEditor card={sampleCard} readCardMedia={async () => undefined} onSave={async () => {}} onCancel={() => {}} availableTags={['Cardio', 'Renal']} />,
    );
    assert.match(editorHtml, /data-testid="anki-edit-tags-container"/);
    assert.match(editorHtml, /data-testid="anki-edit-textarea-Text-source-toggle"/);

    const ioHtml = renderToStaticMarkup(
      <AnkiIoEditor
        mode="edit"
        ioKind="io-one-by-one"
        modelFields={['Image', 'I0', 'Extra', 'Personal Notes', 'ankihub_id']}
        initialOcclusion="[[rect0::10,20,100,50]]"
        initialFields={{ Extra: 'Details', 'Personal Notes': 'Notes' }}
        initialTags={['Anatomy']}
        availableTags={['Anatomy', 'Neuro']}
        media={async () => undefined}
        onSave={async () => {}}
      />,
    );
    assert.match(ioHtml, /data-io-kind="io-one-by-one"/);
    assert.match(ioHtml, /data-testid="anki-io-field-Extra"/);
    assert.match(ioHtml, /data-testid="anki-io-tags-container"/);
    assert.doesNotMatch(ioHtml, /data-testid="anki-io-field-ankihub_id"/);
    assert.doesNotMatch(ioHtml, /data-testid="anki-io-field-I0"/);
  });
});
