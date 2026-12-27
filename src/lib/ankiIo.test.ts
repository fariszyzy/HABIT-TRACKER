import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import {
  extractIoImageName,
  nativeIoOrdinals,
  parseClosetIoOneByOne,
  parseNativeIo,
  parseSvgViewBox,
  serializeNativeIo,
  type IoMask,
} from './ankiIo.ts';
import { cardContent } from './ankiRender.ts';
import { openAnkiDb } from './ankiDb.ts';
import { mediaRef, sha256 } from './ankiMedia.ts';
import type { PcCard, PcModel, PcNote } from '../types/anki.ts';

describe('Anki Image Occlusion helpers', () => {
  it('parses and serializes Native IO rect and ellipse directives with Anki 26.11 bounding-box geometry', () => {
    const raw =
      '{{c1::image-occlusion:rect:left=.10:top=.12:width=.24:height=.22:oi=1}}<br>' +
      '{{c3::image-occlusion:ellipse:left=.18:top=.52:rx=.13:ry=.17:oi=1}}';
    const parsed = parseNativeIo(raw);
    assert.ok(parsed);
    assert.equal(parsed.source, 'field');
    assert.equal(parsed.occludeInactive, true);
    assert.equal(parsed.masks.length, 2);

    assert.equal(parsed.masks[0].ordinal, 1);
    assert.equal(parsed.masks[0].shape, 'rect');
    assert.equal(parsed.masks[0].left, 0.1);
    assert.equal(parsed.masks[0].width, 0.24);

    assert.equal(parsed.masks[1].ordinal, 3);
    assert.equal(parsed.masks[1].shape, 'ellipse');
    assert.equal(parsed.masks[1].left, 0.18);
    assert.equal(parsed.masks[1].top, 0.52);
    assert.ok(Math.abs(parsed.masks[1].width - 0.26) < 1e-6);
    assert.ok(Math.abs(parsed.masks[1].height - 0.34) < 1e-6);

    assert.deepEqual(nativeIoOrdinals(parsed.masks), ['0', '2']);

    const serialized = serializeNativeIo(parsed.masks, false);
    assert.equal(
      serialized,
      '{{c1::image-occlusion:rect:left=0.1000:top=0.1200:width=0.2400:height=0.2200:oi=0}}<br>' +
      '{{c3::image-occlusion:ellipse:left=0.1800:top=0.5200:rx=0.1300:ry=0.1700:oi=0}}',
    );
    const roundtrip = parseNativeIo(serialized);
    assert.ok(roundtrip);
    assert.equal(roundtrip.occludeInactive, false);
    assert.equal(roundtrip.masks.length, 2);
  });

  it('prefers raw Occlusion field over rendered HTML and falls back to HTML data-shape nodes', () => {
    const htmlFallback = `
      <span data-shape="rect" data-ordinal="1" data-left=".2" data-top=".3" data-width=".4" data-height=".5" data-occludeInactive="1"></span>
      <span data-shape="ellipse" data-ordinal="1" data-left=".05" data-top=".1" data-rx=".05" data-ry=".09" data-occludeInactive="1"></span>
      <span data-shape="polygon" data-ordinal="2" data-left=".6" data-top=".1" data-points="0,0 .3,0 .2,.2" data-occludeInactive="1"></span>`;
    const fromHtml = parseNativeIo('', htmlFallback);
    assert.ok(fromHtml);
    assert.equal(fromHtml.source, 'html');
    assert.equal(fromHtml.occludeInactive, true);
    assert.deepEqual(fromHtml.masks.map(m => m.shape), ['rect', 'ellipse', 'polygon']);
    assert.deepEqual(nativeIoOrdinals(fromHtml.masks), ['0', '1']);

    const editedField = '{{c1::image-occlusion:rect:left=0.0500:top=0.0500:width=0.3000:height=0.2000:oi=0}}';
    const fromField = parseNativeIo(editedField, htmlFallback);
    assert.ok(fromField);
    assert.equal(fromField.source, 'field');
    assert.equal(fromField.occludeInactive, false);
    assert.equal(fromField.masks.length, 1);
  });

  it('clamps serialized coordinates so left+width and top+height never exceed 1.0', () => {
    const masks: IoMask[] = [
      { id: '1', ordinal: 1, shape: 'rect', left: 0.9, top: 0.9, width: 0.5, height: 0.5 },
      { id: '2', ordinal: 2, shape: 'ellipse', left: 0.75, top: 0.8, width: 0.6, height: 0.4 },
    ];
    const serialized = serializeNativeIo(masks, true);
    const parsed = parseNativeIo(serialized);
    assert.ok(parsed);
    for (const m of parsed.masks) {
      assert.ok(m.left + m.width <= 1.0001);
      assert.ok(m.top + m.height <= 1.0001);
    }
  });

  it('rejects malformed or out-of-range directives cleanly', () => {
    assert.equal(parseNativeIo('{{c1::image-occlusion:rect:left=1.5:top=0:width=0.2:height=0.2}}'), undefined);
    assert.equal(parseNativeIo('{{c1::image-occlusion:rect:left=0.1:top=0.1:width=0:height=0.2}}'), undefined);
    assert.equal(parseNativeIo('{{c1::image-occlusion:unknown:left=0.1:top=0.1}}'), undefined);
    assert.equal(parseNativeIo('plain text'), undefined);
  });

  it('parses Closet IO-one by one rectangles in natural pixel coordinates', () => {
    const i0 = '[[rect2::300,100,80.5,40.25]] [[rect0::10,20,100,50]] [[rect1::150,20,90,45]]';
    const rects = parseClosetIoOneByOne(i0);
    assert.equal(rects.length, 3);
    assert.deepEqual(rects.map(r => r.ordinal), [0, 1, 2]);
    assert.deepEqual([rects[0].x, rects[0].y, rects[0].width, rects[0].height], [10, 20, 100, 50]);
    assert.deepEqual([rects[2].x, rects[2].y, rects[2].width, rects[2].height], [300, 100, 80.5, 40.25]);
  });

  it('extracts safe library image filenames and SVG viewBox fallback dimensions', () => {
    assert.equal(extractIoImageName('<img src="ht_abcdef.png">'), 'ht_abcdef.png');
    assert.equal(extractIoImageName("<img alt='x' src='diagram%201.svg'>"), 'diagram 1.svg');
    assert.equal(extractIoImageName('<img src="../secret.png">'), undefined);
    assert.equal(extractIoImageName('no image here'), undefined);

    assert.deepEqual(parseSvgViewBox('<svg width="800" height="549" viewBox="0 0 400 200">'), { width: 800, height: 549 });
    assert.deepEqual(parseSvgViewBox('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 790 522">'), { width: 790, height: 522 });
    assert.deepEqual(parseSvgViewBox('<svg width="100%" height="100%" viewBox="0 0 800 540">'), { width: 800, height: 540 });
    assert.equal(parseSvgViewBox('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), undefined);
  });

  it('routes Native IO, IO-one by one, and deferred IO Enhanced/+ models accurately', () => {
    const nativeModel: PcModel = {
      name: 'Image Occlusion', id: 100,
      fields: ['Occlusion', 'Image', 'Header', 'Back Extra', 'Comments'],
      templates: { 'Image Occlusion': { Front: '{{cloze:Occlusion}}', Back: '{{Back Extra}}' } },
      css: '',
    };
    const nativeNote: PcNote = {
      noteId: 1, modelName: 'Image Occlusion', tags: [], mod: 1,
      fields: {
        Occlusion: { value: '{{c1::image-occlusion:rect:left=0.1000:top=0.1000:width=0.3000:height=0.2000:oi=1}}', order: 0 },
        Image: { value: '<img src="ht_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.png">', order: 1 },
        Header: { value: 'Heart', order: 2 },
        'Back Extra': { value: 'Extra', order: 3 },
        Comments: { value: '', order: 4 },
      },
    };
    const baseCard: PcCard = {
      cardId: 10, note: 1, deckName: 'Anatomy', modelName: 'Image Occlusion', ord: 0, mod: 1,
      queue: 0, due: 0, lapses: 0, interval: 0, question: '', answer: '', dueOffset: 0,
    };
    const nativeRendered = cardContent(baseCard, nativeNote, nativeModel);
    assert.equal(nativeRendered.kind, 'image-occlusion');
    assert.equal(nativeRendered.rich?.mode, 'io');
    assert.ok(nativeRendered.ioEdit);

    // Local edit to Occlusion takes effect immediately without requiring Anki HTML re-render
    const edited = cardContent(baseCard, nativeNote, nativeModel, {
      id: 'edit-1', kind: 'note-edit', profileId: 'p', createdAt: '2026-12-23T00:00:00.000Z',
      noteId: 1, baseRevision: { note: 1 }, media_refs: [],
      fields: { Occlusion: '{{c1::image-occlusion:ellipse:left=0.2000:top=0.2000:rx=0.1000:ry=0.1500:oi=0}}' },
    });
    assert.equal(edited.rich?.mode, 'io');
    assert.equal(edited.ioEdit?.occlusion.includes('ellipse'), true);

    // IO-one by one (digit zero field I0) is editable with both ioEdit and non-protected editFields
    const closetModel: PcModel = {
      name: 'IO-one by one (AnKing Step Deck / AnKingMed)', id: 101,
      fields: ['Image', 'Header', 'Extra', 'Personal Notes', 'Missed Questions', 'I0', 'ankihub_id'],
      templates: { Card: { Front: '{{Image}}', Back: '{{Extra}}' } },
      css: '',
    };
    const closetNote: PcNote = {
      noteId: 2, modelName: closetModel.name, tags: [], mod: 2,
      fields: {
        Image: { value: '<img src="diagram.svg">', order: 0 },
        Header: { value: 'Title', order: 1 },
        Extra: { value: 'Details', order: 2 },
        'Personal Notes': { value: '', order: 3 },
        'Missed Questions': { value: '', order: 4 },
        I0: { value: '[[rect0::10,20,100,50]] [[rect1::150,20,90,45]]', order: 5 },
        ankihub_id: { value: '', order: 6 },
      },
    };
    const closetRendered = cardContent({ ...baseCard, note: 2, modelName: closetModel.name }, closetNote, closetModel);
    assert.equal(closetRendered.kind, 'image-occlusion');
    assert.equal(closetRendered.rich?.mode, 'io-one-by-one');
    assert.equal(closetRendered.ioEdit?.kind, 'io-one-by-one');
    assert.ok(closetRendered.editFields?.some(f => f.name === 'Extra'));
    assert.ok(closetRendered.editFields?.some(f => f.name === 'Personal Notes'));
    assert.equal(closetRendered.editFields?.some(f => f.name === 'I0'), false);
    assert.equal(closetRendered.editFields?.some(f => f.name === 'ankihub_id'), false);

    // Legacy IO Enhanced / IO+ with SVG mask fields map cleanly into the existing IO model
    for (const legacyName of ['Image Occlusion Enhanced', 'Image Occlusion+']) {
      const legacyModel: PcModel = {
        name: legacyName, id: 102,
        fields: ['ID (hidden)', 'Header', 'Image', 'Footer', 'Remarks', 'Question Mask', 'Answer Mask', 'Original Mask'],
        templates: { Card: { Front: '{{Question Mask}}{{Image}}', Back: '{{Answer Mask}}{{Image}}' } },
        css: '',
      };
      const legacyNote: PcNote = {
        noteId: 3, modelName: legacyName, tags: [], mod: 3,
        fields: {
          'ID (hidden)': { value: 'ioe-1', order: 0 },
          Header: { value: 'Heart', order: 1 },
          Image: { value: '<img src="heart.png">', order: 2 },
          Footer: { value: '', order: 3 },
          Remarks: { value: 'Note', order: 4 },
          'Question Mask': { value: '<img src="ioe-1-Q.svg">', order: 5 },
          'Answer Mask': { value: '<img src="ioe-1-A.svg">', order: 6 },
          'Original Mask': { value: '<img src="ioe-1-O.svg">', order: 7 },
        },
      };
      const result = cardContent({ ...baseCard, note: 3, modelName: legacyName }, legacyNote, legacyModel);
      assert.equal(result.kind, 'image-occlusion');
      assert.equal(result.rich?.mode, 'io');
      assert.equal(result.rich?.legacyIo?.questionMaskName, 'ioe-1-Q.svg');
      assert.equal(result.ioEdit?.kind, 'legacy-io-enhanced');
      assert.ok(result.editFields?.some(f => f.name === 'Remarks'));
    }

    // Legacy IO Enhanced without mask images still safely falls back to image-occlusion unavailable
    const emptyLegacyModel: PcModel = { ...nativeModel, name: 'Image Occlusion Enhanced' };
    const emptyLegacyNote: PcNote = { ...nativeNote, modelName: 'Image Occlusion Enhanced' };
    const unavailableLegacy = cardContent({ ...baseCard, modelName: 'Image Occlusion Enhanced' }, emptyLegacyNote, emptyLegacyModel);
    assert.equal(unavailableLegacy.kind, 'image-occlusion');
    assert.equal(unavailableLegacy.rich, undefined);
    assert.equal(unavailableLegacy.ioEdit, undefined);
  });

  it('stores new Native IO note and image blob atomically in IndexedDB', async () => {
    const db = await openAnkiDb(crypto.randomUUID());
    const collectionId = crypto.randomUUID();
    await db.installSnapshot({
      profileId: 'p1', profileName: 'Test', collectionId, snapshotId: 's1',
      capturedAt: '2026-12-23T00:00:00.000Z', reviewedToday: 0,
      selection: { deck: '', subdecks: true, horizon: 'whole' },
      decks: [{ id: 1, name: 'Default', config: {}, stats: {} }], models: [], cards: [], notes: [],
    });
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const blob = new Blob([bytes], { type: 'image/png' });
    const hash = await sha256(blob);
    const file = { id: hash, sha256: hash, name: `ht_${hash}.png`, mime: 'image/png', size: blob.size, blob, status: 'local' as const };
    const ref = mediaRef(file);
    await db.recordNewNote({
      id: crypto.randomUUID(), kind: 'note-create', noteId: crypto.randomUUID(),
      profileId: 'p1', collectionId, createdAt: '2026-12-23T00:01:00.000Z',
      modelId: 100, deckId: 1,
      fields: {
        Occlusion: '{{c1::image-occlusion:rect:left=0.1000:top=0.1000:width=0.2000:height=0.2000:oi=1}}',
        Image: `<img src="${ref.name}">`,
      },
      media_refs: [ref],
      temporaryCards: { '0': crypto.randomUUID() },
    }, [file]);
    const stored = await db.getMedia('p1', hash);
    assert.ok(stored);
    assert.equal(stored.size, blob.size);
    const served = await db.cardMedia('p1', ref.name);
    assert.ok(served);
    assert.equal(served.size, blob.size);
    const queued = await db.queue('p1');
    assert.equal(queued.length, 1);
    assert.equal(queued[0].event.media_refs[0].name, ref.name);
    db.close();
  });
});
