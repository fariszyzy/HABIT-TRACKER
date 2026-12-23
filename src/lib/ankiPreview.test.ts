import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { describe, it } from 'node:test';
import { parseClosetIoOneByOne, parseNativeIo, parseSvgViewBox } from './ankiIo.ts';
import { openAnkiDb } from './ankiDb.ts';
import { cardContent } from './ankiRender.ts';
import {
  PREVIEW_CLOSET_IMAGE,
  PREVIEW_COLLECTION_ID,
  PREVIEW_NATIVE_IO_IMAGE,
  PREVIEW_PROFILE_ID,
  createPreviewConflict,
  createPreviewState,
} from './ankiPreview.ts';

describe('Anki UI Preview Mode dataset', () => {
  it('parses all 6 synthetic card models cleanly through cardContent()', () => {
    const state = createPreviewState();
    const { cards, notes, models } = state.profile;
    assert.equal(cards.length, 6);

    const parsed = cards.map(card => {
      const note = notes.get(card.note);
      assert.ok(note, `Missing note for card ${card.cardId}`);
      return {
        cardId: card.cardId,
        content: cardContent(card, note, models.get(card.modelName)),
      };
    });

    const byId = new Map(parsed.map(item => [item.cardId, item.content]));

    const anking = byId.get(900001)!;
    assert.equal(anking.kind, 'cloze');
    assert.equal(anking.rich?.mode, 'anking');
    assert.equal(anking.rich?.oneByOne, true);
    assert.ok(anking.rich?.fields['First Aid']);
    assert.ok(anking.rich?.fields['Boards and Beyond']);
    assert.ok(anking.rich?.fields['Pathoma']);
    assert.ok(anking.rich?.fields['Sketchy']);
    assert.ok(anking.rich?.fields['Lecture Notes']);
    assert.ok(anking.rich?.fields['Missed Questions']);
    assert.ok(anking.rich?.fields['Extra']);

    const closet = byId.get(900002)!;
    assert.equal(closet.kind, 'image-occlusion');
    assert.equal(closet.rich?.mode, 'io-one-by-one');
    assert.equal(closet.rich?.oneByOne, true);
    assert.equal(parseClosetIoOneByOne(closet.rich?.fields.I0).length, 5);
    assert.ok(closet.rich?.fields.Header);
    assert.ok(closet.rich?.fields.Extra);
    assert.ok(closet.rich?.fields['Personal Notes']);
    assert.ok(closet.rich?.fields['Missed Questions']);

    const nativeIo = byId.get(900003)!;
    assert.equal(nativeIo.kind, 'image-occlusion');
    assert.equal(nativeIo.rich?.mode, 'io');
    assert.ok(nativeIo.ioEdit);
    const parsedIo = parseNativeIo(nativeIo.ioEdit.occlusion);
    assert.ok(parsedIo);
    assert.equal(parsedIo.occludeInactive, true);
    assert.equal(parsedIo.masks.filter(m => m.ordinal === 1 && m.shape === 'rect').length, 2);
    assert.equal(parsedIo.masks.filter(m => m.ordinal === 2 && m.shape === 'ellipse').length, 1);

    const mcq = byId.get(900004)!;
    assert.equal(mcq.kind, 'basic');
    assert.equal(mcq.rich?.mode, 'mcq');
    assert.equal(mcq.rich?.choices?.length, 4);
    assert.equal(mcq.rich?.correctIndex, 1);

    const match = byId.get(900005)!;
    assert.equal(match.kind, 'basic');
    assert.equal(match.rich?.mode, 'match');
    assert.equal(match.rich?.pairs?.length, 4);

    const typed = byId.get(900006)!;
    assert.equal(typed.kind, 'basic');
    assert.equal(typed.rich?.mode, 'typed');
  });

  it('resolves both inline SVG diagrams with valid 800x520 dimensions', async () => {
    const state = createPreviewState();
    for (const name of [PREVIEW_CLOSET_IMAGE, PREVIEW_NATIVE_IO_IMAGE]) {
      const blob = state.media.get(name);
      assert.ok(blob, `Missing preview blob ${name}`);
      assert.equal(blob.type, 'image/svg+xml');
      const dims = parseSvgViewBox(await blob.text());
      assert.deepEqual(dims, { width: 800, height: 520 });
    }
  });

  it('provides valid mock listing, drive poller status, and overlapping_fields conflict', () => {
    const state = createPreviewState();
    assert.equal(state.listing.profileId, PREVIEW_PROFILE_ID);
    assert.equal(state.listing.collectionId, PREVIEW_COLLECTION_ID);
    assert.equal(state.listing.drivePoller?.enabled, true);
    assert.equal(state.listing.drivePoller?.running, true);
    assert.equal(state.listing.drivePoller?.intervalSeconds, 120);
    assert.equal(state.listing.drivePoller?.lastError, null);
    assert.equal(state.listing.drivePoller?.archivedBatches, 2);
    assert.equal(state.listing.drivePoller?.heldBatches, 0);

    const stepDeck = state.listing.decks.find(d => d.name === 'AnKing Step Deck');
    assert.equal(stepDeck?.activeCount, 102);
    assert.equal(stepDeck?.suspendedCount, 35057);
    assert.equal(stepDeck?.totalCount, 35159);
    assert.equal(state.listing.decks.find(d => d.name === 'AnKing BLS/ACLS Deck')?.activeCount, 392);
    assert.equal(state.listing.decks.find(d => d.name === 'Game English')?.activeCount, 8);

    const conflict = createPreviewConflict(state.profile.notes);
    assert.equal(conflict.status, 'conflict');
    assert.equal(conflict.conflict?.reason, 'overlapping_fields');
    assert.ok(conflict.conflict?.details?.fields?.Extra?.base);
    assert.ok(conflict.conflict?.details?.fields?.Extra?.pc);
    assert.ok(conflict.conflict?.details?.fields?.Extra?.offline);
    assert.ok(conflict.conflict?.details?.note);
  });

  it('never writes to or mutates a real AnkiDb instance', async () => {
    const db = await openAnkiDb(`preview-isolation-${crypto.randomUUID()}`);
    createPreviewState();
    const profiles = await db.profiles();
    const queue = await db.queue();
    const usage = await db.libraryUsage();
    assert.equal(profiles.profiles.length, 0);
    assert.equal(profiles.selected, undefined);
    assert.equal(queue.length, 0);
    assert.equal(usage.files, 0);
    db.close();
  });
});
