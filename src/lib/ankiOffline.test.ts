import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardSuspendEvent, CollectionSnapshot, LocalMedia, NoteEditEvent, PcCard, PcNote, ReviewEvent } from '../types/anki';
import { downloadAnkiSnapshot, BridgeError, type BridgeDecks } from './ankiConnect';
import { AnkiDrive, backupPending, eventManifest, requestDriveToken, sha256 } from './ankiDrive';
import { BLOB_SRC_RE, formatEditedClozeFragment } from './ankiFieldHtml';
import { emergencyExport } from './ankiExport';
import { inSelection, openAnkiDb } from './ankiDb';
import { cardContent, isSafeTextEdit } from './ankiRender';
import { detectRasterMimeFromMagic, mediaRef, requiredMedia, stagePcMedia } from './ankiMedia';
import { provisionalReview, schedulerOffset } from './ankiSchedule';
import {
  applyDryRunAnswer,
  applyDryRunPreference,
  applyDryRunSuspend,
  applyDryRunUndo,
  autoReconnectBridge,
  buildReviewCards,
  CardContentCache,
  connectBridgeSession,
  createDryRunState,
  dryRunProfileView,
  shouldApplyAutoReconnect,
} from './ankiStoreHelpers';
import { synchronize } from './ankiSync';

const createdAt = '2026-01-01T08:00:00.000Z';
const selection = { deck: 'Sample', subdecks: true, horizon: 'whole' } as const;
const note: PcNote = {
  noteId: 10, modelName: 'Basic', tags: [], mod: 13,
  fields: { Front: { value: 'Synthetic prompt', order: 0 }, Back: { value: 'Synthetic answer', order: 1 } },
};
const card: PcCard = {
  cardId: 100, note: 10, modelName: 'Basic', deckName: 'Sample::Child', mod: 7, ord: 0,
  question: note.fields.Front.value, answer: note.fields.Back.value, queue: 2,
  due: 1, dueOffset: 0, lapses: 0, interval: 2,
};

const collection = (profileId = 'profile-a'): CollectionSnapshot => ({
  selection, profileId, profileName: profileId, snapshotId: 'sample-snapshot', capturedAt: createdAt,
  reviewedToday: 0, decks: [{ id: 1, name: card.deckName, config: {}, stats: {} }], models: [],
  cards: [card], notes: [note],
});

const review = (rating: ReviewEvent['rating'] = 3): ReviewEvent => ({
  id: crypto.randomUUID(), kind: 'review', profileId: 'profile-a', createdAt, rating,
  noteId: note.noteId, cardId: card.cardId, durationMs: 3981, baseRevision: { card: card.mod, note: note.mod },
  media_refs: [],
});

const connect = () => new AnkiDrive({ value: 'synthetic-token', expiresAt: Date.now() + 60_000 });

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

test('uses the PC rollover for provisional learning and keeps undo local to an unsent answer', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  const collectionId = crypto.randomUUID();
  const scheduler = { today: 300, nextRollover: '2026-01-02T01:00:00.000Z' };
  const fresh = { ...card, queue: 0, type: 0, interval: 0, lastReview: null };
  const preset = { new: { delays: [1, 10] }, lapse: { delays: [10] } };
  const justBefore = new Date('2026-01-02T00:59:30.000Z');
  const again = provisionalReview(fresh, undefined, preset, scheduler, justBefore, 1);
  assert.equal(again.dueAt, scheduler.nextRollover);
  assert.equal(schedulerOffset(scheduler, Date.parse(scheduler.nextRollover)), 1);
  await db.installSnapshot({ ...collection(), collectionId, scheduler, cards: [fresh] });
  const event = { ...review(1), collectionId, provisional: again, createdAt: justBefore.toISOString() };
  await db.recordReview(event, null, '2026-01-02');
  await assert.rejects(db.recordReview({ ...review(3), collectionId, createdAt: '2026-01-02T00:59:59.999Z' }, event.id, '2026-01-02'));
  await db.undoReview('profile-a');
  assert.equal((await db.readProfile('profile-a')).progress.size, 0);
  assert.equal((await db.queue('profile-a')).length, 0);
  await db.recordReview(event, null, '2026-01-02');
  assert.equal(await db.submit(event), true);
  await assert.rejects(db.undoReview('profile-a'), /قبل إرساله/);
  db.close();
});

test('an ACK and authoritative delta settle together and a replacement collection keeps old edits sealed', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  const collectionId = crypto.randomUUID();
  const scheduler = { today: 300, nextRollover: '2026-01-02T01:00:00Z' };
  await db.installSnapshot({ ...collection(), collectionId, scheduler });
  const event = { ...review(), collectionId };
  await db.recordReview(event, null, '2026-01-01');
  const delta = { profileId: 'profile-a', collectionId, scheduler, reviewedToday: 1, cursor: 1, hasMore: false,
    changes: [{ kind: 'cards' as const, id: card.cardId, record: { ...card, due: 8 } }] };
  await assert.rejects(db.applySync('profile-a', collectionId, 1, [delta], []));
  await db.applySync('profile-a', collectionId, 0, [delta], [{ eventId: event.id, status: 'applied', result: null }]);
  assert.equal((await db.queue('profile-a')).length, 0);
  assert.equal((await db.readProfile('profile-a')).cards[0]?.due, 8);
  const old = { ...review(), collectionId };
  await db.recordReview(old, null, '2026-01-01');
  await db.installSnapshot({ ...collection(), collectionId: crypto.randomUUID(), capturedAt: '2099-01-01T00:00:00Z',
    cards: [], notes: [] });
  assert.equal((await db.readProfile('profile-a')).cards.length, 0);
  assert.equal((await db.readProfile('profile-a')).progress.size, 0);
  assert.equal((await db.queue('profile-a'))[0].event.id, old.id);
  assert.equal(await db.submit(old), false);
  db.close();
});

test('reviews and progress survive reopen, deduplicate retries, and isolate profiles', async () => {
  const name = crypto.randomUUID();
  let db = await openAnkiDb(name);
  await db.installSnapshot(collection());
  const again = review(1);
  const good = review();
  await db.recordReview(again, null, '2026-01-01');
  await db.recordReview(again, null, '2026-01-01');
  await assert.rejects(db.recordReview(good, null, '2026-01-01'), /تغيّرت البطاقة/);
  await db.recordReview(good, again.id, '2026-01-01');
  await db.recordEdit({
    id: crypto.randomUUID(), profileId: 'profile-a', createdAt, media_refs: [], kind: 'note-edit',
    noteId: 10, fields: { Front: 'Edited synthetic prompt' }, baseRevision: { note: 13 },
  }, null);
  await db.updateCardPreference('profile-a', 100, { flagged: true, lectureId: 'sample-link' });
  db.close();

  db = await openAnkiDb(name);
  assert.deepEqual((await db.queue('profile-a')).map(row => row.event.kind).sort(), ['note-edit', 'review', 'review']);
  assert.equal((await db.readProfile('profile-a')).daily.get('2026-01-01'), 2);
  assert.equal((await db.readProfile('profile-a')).progress.get(100)?.id, good.id);
  await db.installSnapshot(collection('profile-b'));
  assert.equal((await db.queue('profile-b')).length, 0);
  assert.equal((await db.readProfile('profile-b')).preferences.size, 0);
  await db.installSnapshot(collection());
  assert.equal((await db.queue('profile-a')).length, 3);
  assert.equal((await db.readProfile('profile-a')).edits.get(10)?.fields.Front, 'Edited synthetic prompt');
  assert.equal((await db.readProfile('profile-a')).preferences.get(100)?.lectureId, 'sample-link');
  db.close();
});

test('concurrent attempts commit exactly one event and one progress update', async () => {
  const name = crypto.randomUUID();
  const [first, second] = await Promise.all([openAnkiDb(name), openAnkiDb(name)]);
  await first.installSnapshot(collection());
  const race = await Promise.allSettled([
    first.recordReview(review(), null, '2026-01-01'), second.recordReview(review(), null, '2026-01-01'),
  ]);
  assert.equal(race.filter(outcome => outcome.status === 'fulfilled').length, 1);
  assert.equal((await second.queue()).length, 1);
  assert.equal((await second.readProfile('profile-a')).daily.get('2026-01-01'), 1);
  first.close();
  second.close();
});

test('snapshot pagination passes selected scope and an interrupted transfer retains prior cards and queue', async t => {
  const db = await openAnkiDb(crypto.randomUUID());
  await db.installSnapshot(collection());
  await db.recordReview(review(), null, '2026-01-01');
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.origin, 'https://bridge.test');
    assert.equal(options.redirect, 'error');
    if (++calls === 1) {
      assert.equal(url.searchParams.get('deck'), 'Sample');
      assert.equal(url.searchParams.get('subdecks'), 'true');
      assert.equal(url.searchParams.get('horizon'), 'whole');
      return response({ ...collection(), totalCards: 2, offset: 0, cursor: 'next' });
    }
    assert.equal(url.searchParams.get('cursor'), 'next');
    return response({}, 503);
  });
  await assert.rejects(downloadAnkiSnapshot('https://bridge.test', 'test-device', selection, 'profile-a', () => {}));
  assert.equal((await db.queue()).length, 1);
  assert.equal((await db.readProfile('profile-a')).cards[0].cardId, 100);
  assert.equal(calls, 2);
  await assert.rejects(downloadAnkiSnapshot('http://elsewhere.test', 'test-device', selection, 'profile-a', () => {}));
  assert.equal(calls, 2);
  db.close();
});

test('partial replacement retains cached cards outside its requested scope', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  const unrelated = { ...card, cardId: 999, deckName: 'Other' };
  const later = { ...card, cardId: 998, dueOffset: 4 };
  await db.installSnapshot({
    ...collection(), selection: { ...selection, deck: '' }, cards: [card, unrelated, later],
  });
  await db.installSnapshot({
    ...collection(), cards: [], selection: { ...selection, horizon: 'today' },
    capturedAt: '2026-01-01T09:00:00.000Z',
  });
  assert.deepEqual((await db.readProfile('profile-a')).cards.map(item => item.cardId), [998, 999]);
  db.close();
});

test('renders basic and cloze without executable markup and protects image geometry and IDs', () => {
  assert.equal(cardContent(card, note).prompt, 'Synthetic prompt');
  assert.equal(cardContent({ ...card, question: '<script>exposeAnswer()</script>' + card.question }, note).kind, 'unsupported');
  assert.equal(cardContent({ ...card, question: '<img src="missing.png">' }, note).kind, 'unsupported');
  const clozeNote = { ...note, fields: { Text: { value: 'A {{c1::hidden::hint}}', order: 0 } } };
  assert.equal(cardContent(card, clozeNote).prompt, 'A [hint]');
  const nested = { ...note, fields: { Text: { value: '{{c1::x {{c2::secret}}}}', order: 0 } } };
  assert.equal(cardContent(card, nested).kind, 'unsupported');
  for (const modelName of ['Image Occlusion', 'AnKing IO one-by-one', 'Image Occlusion Enhanced']) {
    const content = cardContent(card, { ...note, modelName });
    assert.equal(content.kind, 'image-occlusion');
    assert.equal(content.editFields, undefined);
    assert.equal(content.prompt, '');
  }
  assert.ok(isSafeTextEdit('{{c1::test}}', '{{c1::edited}}'));
  assert.equal(isSafeTextEdit('{{c1::test}}', '{{c3::edited}}'), false);
  assert.equal(isSafeTextEdit('before', '<img src="changed">'), false);
});

const folder = 'application/vnd.google-apps.folder';
const marker = { htAnkiSyncRoot: 'htanki-v1-48ba17df' };
const root = { id: 'marked-root', mimeType: folder, appProperties: marker };

test('rejects ambiguous roots, a wrong cached marker and incomplete search', async t => {
  let scenario = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    const query = url.searchParams.get('q');
    if (query) {
      assert.match(query, /htAnkiSyncRoot/);
      assert.doesNotMatch(query, /Homelab Backups|in parents/);
      if (scenario === 0) return response({ files: [root, { ...root, id: 'duplicate' }] });
      if (scenario === 1) return response({ files: [] });
      return response({ files: [root], incompleteSearch: true });
    }
    return response({ ...root, appProperties: {} });
  });
  for (scenario = 0; scenario < 3; scenario++) await assert.rejects(connect().resolveRoot(root.id));
});

async function mediaReview() {
  const blob = new Blob(['binary bytes: \u0000 sample'], { type: 'image/png' });
  const ref = { id: 'demo-file', name: 'مثال.png', mime: blob.type, size: blob.size, sha256: await sha256(blob) };
  const media: LocalMedia = { ...ref, status: 'local', blob };
  const event = { ...review(), media_refs: [ref] };
  const db = await openAnkiDb(crypto.randomUUID());
  await db.installSnapshot(collection());
  await db.recordReview(event, null, '2026-01-01');
  return { db, media, event };
}

test('Drive waits for binary verification, retries fixed IDs, and retains backed-up rows', async t => {
  const { db, media, event } = await mediaReview();
  const uploads: string[] = [];
  const saved = new Map<string, Record<string, unknown>>();
  let ids = 0;
  let firstBlobLost = true;
  t.mock.method(globalThis, 'fetch', async (url: URL, init?: RequestInit) => {
    const query = url.searchParams.get('q');
    if (query?.includes('appProperties')) return response({ files: [root] });
    if (query) {
      const name = query.includes("'pending_media'") ? 'pending_media' : 'pending';
      return response({ files: [{ id: name, name, mimeType: folder, parents: [root.id] }] });
    }
    if (url.pathname.endsWith('generateIds')) return response({ ids: ['stable-' + ++ids] });
    if (init?.method === 'POST' && init.body instanceof Blob) {
      const bytes = await init.body.text();
      const metadata = JSON.parse(bytes.split('\r\n')[3]);
      uploads.push(metadata.id);
      if (saved.has(metadata.id)) return response({}, 409);
      const content = bytes.split('\r\n')[7];
      const blob = metadata.mimeType === 'application/json'
        ? new Blob([content], { type: metadata.mimeType }) : media.blob;
      if (metadata.mimeType === 'application/json') {
        const manifest = JSON.parse(content);
        assert.equal(manifest.review_events[0].event_id, event.id);
        assert.equal(manifest.review_events[0].reviewed_at, event.createdAt);
        assert.equal(manifest.media_refs[0].drive_file_id, 'stable-1');
        assert.equal(manifest.media_refs[0].sha256, media.sha256);
        assert.equal(manifest.media_refs[0].filename, media.name);
        assert.match(metadata.name, /^batch_.*\.json$/);
      }
      saved.set(metadata.id, { ...metadata, size: String(blob.size), sha256Checksum: await sha256(blob) });
      if (firstBlobLost) {
        firstBlobLost = false;
        throw new TypeError('simulated disconnect after Drive persisted binary');
      }
      return response(saved.get(metadata.id));
    }
    return response(saved.get(url.pathname.split('/').at(-1)!));
  });

  await assert.rejects(backupPending(db, connect(), 'profile-a'), /وسائط/);
  assert.equal(uploads.length, 0);
  await db.addMedia('profile-a', media);
  await assert.rejects(backupPending(db, connect(), 'profile-a'), /تعذّر الاتصال/);
  assert.deepEqual(uploads, ['stable-1']);
  assert.equal((await db.queue())[0].status, 'pending');
  await backupPending(db, connect(), 'profile-a');
  await backupPending(db, connect(), 'profile-a');
  assert.deepEqual(uploads, ['stable-1', 'stable-1', 'stable-2']);
  assert.equal(ids, 2);
  assert.equal((await db.queue())[0].status, 'backed-up-awaiting-merge');
  db.close();
});

test('attachments share one binary across edits, and library eviction preserves the pending image', async t => {
  const profileId = 'a'.repeat(64);
  const db = await openAnkiDb(crypto.randomUUID());
  const second = { ...note, noteId: note.noteId + 1 };
  await db.installSnapshot({ ...collection(profileId), notes: [note, second] });
  const blob = new Blob(['synthetic PNG payload'], { type: 'image/png' });
  const hash = await sha256(blob);
  const file: LocalMedia = { id: hash, name: 'ht_' + hash + '.png', mime: blob.type, size: blob.size,
    sha256: hash, status: 'local', blob };
  const event: NoteEditEvent = {
    id: crypto.randomUUID(), kind: 'note-edit', profileId, createdAt, noteId: note.noteId,
    media_refs: [mediaRef(file)], fields: { Back: '<img src="' + file.name + '">' }, baseRevision: { note: note.mod },
  };
  await assert.rejects(db.recordEdit(event, null), /وسائط/);
  assert.equal((await db.queue(profileId)).length, 0);
  await db.recordEdit(event, null, [file]);
  await db.recordEdit({ ...event, noteId: second.noteId, id: crypto.randomUUID() }, null);
  await db.linkLibraryMedia(profileId, 'desktop.png', hash, blob.type, blob.size, blob);
  await db.linkLibraryMedia(profileId, 'alias.png', hash, blob.type, blob.size);
  assert.deepEqual(await db.libraryUsage(), { bytes: blob.size, files: 1 });
  await db.clearLibraryMedia();
  assert.equal(await db.cardMedia(profileId, 'desktop.png'), undefined);
  assert.equal(await (await db.cardMedia(profileId, file.name))?.text(), await blob.text());
  await assert.rejects(requiredMedia(db, { ...event, media_refs: [] }), /وسائط/);

  const session = { profileId, url: 'http://localhost:3057', token: 'fake-bridge-token' };
  const methods: string[] = [];
  let present = false;
  let failAck = true;
  t.mock.method(globalThis, 'fetch', async (url: URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    methods.push(method + ':' + url.pathname);
    assert.equal(url.searchParams.get('profile'), profileId);
    if (method === 'POST') {
      assert.equal(url.pathname, '/media');
      assert.equal(new Headers(init?.headers).get('X-Media-Filename'), file.name);
      assert.equal(new Headers(init?.headers).get('X-Media-SHA256'), hash);
      assert.equal(await sha256(init?.body as Blob), hash);
      present = true;
      return response({ ...mediaRef(file), sha256: failAck ? 'wrong-hash' : hash });
    }
    assert.equal(url.pathname, '/media/' + file.name);
    return new Response(null, {
      status: present ? 200 : 404,
      headers: present ? { 'X-Media-SHA256': hash, 'Content-Length': String(blob.size), 'Content-Type': blob.type } : {},
    });
  });
  await assert.rejects(stagePcMedia(db, session), /الجسر/);
  failAck = false;
  assert.equal(await stagePcMedia(db, session), 1);
  assert.deepEqual(methods, ['HEAD:/media/' + file.name, 'POST:/media', 'HEAD:/media/' + file.name]);
  assert.ok((await db.queue()).every(row => row.status === 'pending'));
  db.close();
});

test('Drive reuses one verified ht_ file across separate notes and keeps mismatches pending', async t => {
  const db = await openAnkiDb(crypto.randomUUID());
  await db.installSnapshot({ ...collection(), notes: [note, { ...note, noteId: 11 }] });
  const blob = new Blob(['synthetic PNG bytes'], { type: 'image/png' });
  const hash = await sha256(blob);
  const file: LocalMedia = { id: hash, name: 'ht_' + hash + '.png', mime: blob.type, size: blob.size,
    sha256: hash, status: 'local', blob };
  for (const noteId of [10, 11]) {
    await db.recordEdit({
      id: crypto.randomUUID(), kind: 'note-edit', noteId, profileId: 'profile-a', createdAt,
      media_refs: [mediaRef(file)], fields: { Back: '<img src="' + file.name + '">' }, baseRevision: { note: note.mod },
    }, null, [file]);
  }
  let generated = 0;
  let good = false;
  let media: Record<string, unknown> | undefined;
  const writes: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init?: RequestInit) => {
    const q = url.searchParams.get('q');
    if (q?.includes('appProperties')) return response({ files: [root] });
    if (q?.includes('mimeType')) {
      const name = q.includes("'pending_media'") ? 'pending_media' : 'pending';
      return response({ files: [{ id: name, name, mimeType: folder, parents: [root.id] }] });
    }
    if (q) {
      assert.ok(q.includes(file.name));
      return response({ files: media ? [{ ...media, sha256Checksum: good ? hash : 'wrong' }] : [] });
    }
    if (url.pathname.endsWith('generateIds')) return response({ ids: ['id-' + ++generated] });
    const parts = (await (init?.body as Blob).text()).split('\r\n');
    const metadata = JSON.parse(parts[3]);
    const parent = metadata.parents[0];
    writes.push(parent);
    if (parent === 'pending_media') {
      assert.equal(metadata.name, file.name);
      media = { ...metadata, sha256Checksum: good ? hash : 'wrong', size: String(blob.size) };
      return response(media);
    }
    const manifest = JSON.parse(parts[7]);
    assert.equal(manifest.media_refs[0].drive_file_id, media?.id);
    const batch = new Blob([parts[7]]);
    return response({ ...metadata, sha256Checksum: await sha256(batch), size: String(batch.size) });
  });
  await assert.rejects(backupPending(db, connect(), 'profile-a'), /التحقق/);
  assert.deepEqual(writes, ['pending_media']);
  assert.ok((await db.queue()).every(row => row.status === 'pending'));
  good = true;
  await backupPending(db, connect(), 'profile-a');
  assert.deepEqual(writes, ['pending_media', 'pending', 'pending']);
  assert.ok((await db.queue()).every(row => row.status === 'backed-up-awaiting-merge'));
  db.close();
});

test('emergency manifest preserves pending references and ZIP includes raw media bytes', async () => {
  const { db, media } = await mediaReview();
  const json = JSON.parse(await (await emergencyExport(db, 'profile-a', false)).text());
  assert.equal(json.batches[0].batch.media_refs[0].filename, media.name);
  await assert.rejects(emergencyExport(db, 'profile-a', true), /وسائط/);
  await db.addMedia('profile-a', media);
  const zip = await emergencyExport(db, 'profile-a', true);
  const view = new DataView(await zip.arrayBuffer());
  const extracted = new Map<string, Uint8Array>();
  for (let offset = 0; view.getUint32(offset, true) === 0x04034b50;) {
    const len = view.getUint16(offset + 26, true);
    const size = view.getUint32(offset + 18, true);
    const filename = new TextDecoder().decode(new Uint8Array(view.buffer, offset + 30, len));
    const start = offset + 30 + len;
    extracted.set(filename, new Uint8Array(view.buffer, start, size));
    offset = start + size;
  }
  assert.ok(extracted.has('pending-manifest.json'));
  assert.ok(extracted.has(json.batches[0].filename));
  assert.deepEqual(extracted.get('media/' + media.id + '/' + media.name), new Uint8Array(await media.blob.arrayBuffer()));
  db.close();
});

test('excludes suspended cards even on whole horizon and retains buried cards outside today due queue', () => {
  const suspended: PcCard = { ...card, cardId: 101, queue: -1, dueOffset: 0 };
  const siblingBuried: PcCard = { ...card, cardId: 102, queue: -2, dueOffset: 1 };
  const manualBuried: PcCard = { ...card, cardId: 103, queue: -3, dueOffset: 1 };
  const dueToday: PcCard = { ...card, cardId: 104, queue: 2, dueOffset: 0 };
  assert.equal(inSelection(suspended, { deck: '', subdecks: true, horizon: 'whole' }, createdAt), false);
  assert.equal(inSelection(suspended, { deck: '', subdecks: true, horizon: 'next7' }, createdAt), false);
  assert.equal(inSelection(suspended, { deck: '', subdecks: true, horizon: 'today' }, createdAt), false);
  assert.equal(inSelection(siblingBuried, { deck: '', subdecks: true, horizon: 'whole' }, createdAt), true);
  assert.equal(inSelection(siblingBuried, { deck: '', subdecks: true, horizon: 'today' }, createdAt), false);
  assert.equal(inSelection(manualBuried, { deck: '', subdecks: true, horizon: 'whole' }, createdAt), true);
  assert.equal(inSelection(manualBuried, { deck: '', subdecks: true, horizon: 'today' }, createdAt), false);
  assert.equal(inSelection(dueToday, { deck: '', subdecks: true, horizon: 'today' }, createdAt), true);
});

test('handles partial cloze sync, dynamic unsuspend delta with media, suspend pruning, and orphan media GC', async t => {
  const profileId = 'b'.repeat(64);
  const collectionId = crypto.randomUUID();
  const scheduler = { today: 300, nextRollover: '2026-01-02T01:00:00.000Z' };
  const db = await openAnkiDb(crypto.randomUUID());

  const clozeNote: PcNote = {
    noteId: 50, modelName: 'Cloze', tags: [], mod: 1,
    fields: {
      Text: { value: '{{c1::First}} {{c2::Second}} <img src="shared_cloze.png">', order: 0 },
      'Back Extra': { value: '', order: 1 },
    },
  };
  const c1: PcCard = {
    cardId: 501, note: 50, modelName: 'Cloze', deckName: 'Sample', mod: 1, ord: 0,
    question: 'c1 q <img src="shared_cloze.png">', answer: 'c1 a', queue: 2, due: 300, dueOffset: 0, lapses: 0, interval: 1,
  };
  const c2: PcCard = {
    cardId: 502, note: 50, modelName: 'Cloze', deckName: 'Sample', mod: 1, ord: 1,
    question: 'c2 q <img src="shared_cloze.png">', answer: 'c2 a', queue: 2, due: 301, dueOffset: 1, lapses: 0, interval: 1,
  };
  const suspendedCard: PcCard = {
    cardId: 599, note: 59, modelName: 'Basic', deckName: 'Sample', mod: 1, ord: 0,
    question: 'susp', answer: 'susp', queue: -1, due: 0, dueOffset: null, lapses: 0, interval: 0,
  };

  // Seed initial snapshot containing ONLY c1 (c2 suspended on PC) + accidental suspendedCard (filtered out locally).
  await db.installSnapshot({
    ...collection(profileId), collectionId, scheduler, deltaCursor: 10,
    cards: [c1, suspendedCard], notes: [clozeNote],
    models: [{ name: 'Cloze', id: 2, fields: ['Text', 'Back Extra'], templates: { Cloze: { Front: '{{cloze:Text}}', Back: '{{cloze:Text}}' } }, css: '' }],
  });
  let state = await db.readProfile(profileId);
  assert.deepEqual(state.cards.map(c => c.cardId), [501]);

  // Cache shared_cloze.png and a pending user upload image that MUST survive orphan GC.
  const clozeBlob = new Blob(['cloze-bytes'], { type: 'image/png' });
  const clozeHash = await sha256(clozeBlob);
  await db.linkLibraryMedia(profileId, 'shared_cloze.png', clozeHash, 'image/png', clozeBlob.size, clozeBlob);
  const uploadBlob = new Blob(['user-upload-bytes'], { type: 'image/png' });
  const uploadHash = await sha256(uploadBlob);
  const uploadFile: LocalMedia = {
    id: uploadHash, name: 'ht_' + uploadHash + '.png', mime: 'image/png',
    size: uploadBlob.size, sha256: uploadHash, status: 'local', blob: uploadBlob,
  };
  await db.addMedia(profileId, uploadFile);
  await db.recordEdit({
    id: crypto.randomUUID(), kind: 'note-edit', profileId, collectionId, createdAt,
    noteId: 50, fields: { 'Back Extra': '<img src="' + uploadFile.name + '">' },
    baseFields: { 'Back Extra': '' }, baseRevision: { note: 1 }, media_refs: [mediaRef(uploadFile)],
  }, null, [uploadFile]);

  // Prepare newly unsuspended note + card + model + media arriving on delta.
  const newImgBlob = new Blob(['unsuspended-media'], { type: 'image/png' });
  const newImgHash = await sha256(newImgBlob);
  const unsuspendedNote: PcNote = {
    noteId: 60, modelName: 'Special', tags: [], mod: 2,
    fields: { Front: { value: 'New <img src="fresh_unsusp.png">', order: 0 }, Back: { value: 'Back', order: 1 } },
  };
  const unsuspendedCard: PcCard = {
    cardId: 601, note: 60, modelName: 'Special', deckName: 'Sample', mod: 2, ord: 0,
    question: 'New <img src="fresh_unsusp.png">', answer: 'Back', queue: 0, due: 1, dueOffset: 0, lapses: 0, interval: 0,
  };
  const specialModel = {
    name: 'Special', id: 9, fields: ['Front', 'Back'],
    templates: { 'Card 1': { Front: '{{Front}}', Back: '{{Back}}' } }, css: '.special{}',
  };

  let fetchedMedia = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL, init?: RequestInit) => {
    const pathname = url.pathname;
    if (pathname === '/sync/status') {
      const body = JSON.parse(String(init?.body));
      return response({ profileId, collectionId, events: body.event_ids.map((id: string) => ({ eventId: id, status: 'pending', result: null })) });
    }
    if (pathname === '/sync/push') {
      const body = JSON.parse(String(init?.body));
      const ids = body.batches.map((b: { batch_id: string }) => b.batch_id);
      return response({ profileId, collectionId, events: ids.map((id: string) => ({ eventId: id, status: 'pending', result: null })) });
    }
    if (pathname === '/media') {
      return response({ name: uploadFile.name, sha256: uploadHash, size: uploadBlob.size, mime: 'image/png' });
    }
    if (pathname === '/media/' + uploadFile.name) {
      return new Response(null, { status: 200, headers: { 'X-Media-SHA256': uploadHash, 'Content-Length': String(uploadBlob.size), 'Content-Type': 'image/png' } });
    }
    if (pathname === '/sync/delta') {
      return response({
        profileId, collectionId, cursor: 14, hasMore: false, scheduler, reviewedToday: 0,
        models: [specialModel],
        changes: [
          { kind: 'cards', id: 502, record: c2 },
          { kind: 'notes', id: 60, record: unsuspendedNote },
          { kind: 'cards', id: 601, record: unsuspendedCard },
        ],
      });
    }
    if (pathname === '/media/fresh_unsusp.png') {
      const headers = { 'X-Media-SHA256': newImgHash, 'Content-Length': String(newImgBlob.size), 'Content-Type': 'image/png' };
      if (init?.method === 'HEAD') return new Response(null, { status: 200, headers });
      fetchedMedia++;
      return new Response(newImgBlob, { status: 200, headers });
    }
    if (pathname === '/media/shared_cloze.png') {
      const headers = { 'X-Media-SHA256': clozeHash, 'Content-Length': String(clozeBlob.size), 'Content-Type': 'image/png' };
      if (init?.method === 'HEAD') return new Response(null, { status: 200, headers });
      return new Response(clozeBlob, { status: 200, headers });
    }
    throw new Error('Unexpected fetch: ' + pathname);
  });

  await synchronize(db, { url: 'https://bridge.test', token: 'tok', profileId, collectionId });
  state = await db.readProfile(profileId);
  assert.deepEqual(state.cards.map(c => c.cardId).sort((a, b) => a - b), [501, 502, 601]);
  assert.ok(state.models.has('Special'));
  assert.equal(fetchedMedia, 1);
  assert.ok(await db.cardMedia(profileId, 'fresh_unsusp.png'));

  // Suspend c1 (record: null): c1 pruned, clozeNote (50) and shared_cloze.png KEPT because c2 is still active.
  await db.applySync(profileId, collectionId, 14, [{
    profileId, collectionId, cursor: 15, hasMore: false, scheduler, reviewedToday: 0,
    changes: [{ kind: 'cards', id: 501, record: null }],
  }], []);
  state = await db.readProfile(profileId);
  assert.deepEqual(state.cards.map(c => c.cardId).sort((a, b) => a - b), [502, 601]);
  assert.ok(state.notes.has(50));
  assert.ok(await db.cardMedia(profileId, 'shared_cloze.png'));

  // Suspend c2 via queue === -1 AND resolve pending edit referencing uploadFile? No, keep pending upload queued!
  // c2 pruned, note 50 pruned (0 active cards remain), shared_cloze.png garbage-collected,
  // fresh_unsusp.png kept (note 60 still active), pending uploadFile in 'media' store PRESERVED.
  await db.applySync(profileId, collectionId, 15, [{
    profileId, collectionId, cursor: 16, hasMore: false, scheduler, reviewedToday: 0,
    changes: [{ kind: 'cards', id: 502, record: { ...c2, queue: -1 } }],
  }], []);
  state = await db.readProfile(profileId);
  assert.deepEqual(state.cards.map(c => c.cardId), [601]);
  assert.equal(state.notes.has(50), false);
  assert.equal(await db.cardMedia(profileId, 'shared_cloze.png'), undefined);
  assert.ok(await db.cardMedia(profileId, 'fresh_unsusp.png'));
  assert.ok(await db.cardMedia(profileId, uploadFile.name));
  assert.equal((await db.libraryUsage()).files, 1);
  db.close();
});

test('saved bridge token stays isolated in IndexedDB settings, auto-reconnects fail-soft, and never enters exports', async () => {
  const secretToken = 'synthetic-secret-device-token-12345';
  const dbName = crypto.randomUUID();
  const db = await openAnkiDb(dbName);
  await db.installSnapshot(collection());
  await db.recordReview(review(), null, '2026-01-01');

  // Backward-compatible defaults on legacy connection object without new flags.
  await db.updateConnection({ url: 'https://bridge.test' });
  const cfg = await db.connection();
  assert.equal(cfg.rememberBridgeToken, true);
  assert.equal(cfg.showRatingIntervals, true);
  assert.equal('token' in cfg, false);

  const sampleListing: BridgeDecks = {
    profileId: 'profile-a',
    profileName: 'User 1',
    collectionId: 'col-1',
    decks: [{ id: 1, name: 'Sample::Child' }],
  };

  // Connect with remember=true persists trimmed token separately from connection.
  const first = await connectBridgeSession(db, 'https://bridge.test', `  ${secretToken}  `, true, async (u, tok) => {
    assert.equal(u, 'https://bridge.test');
    assert.equal(tok, secretToken);
    return sampleListing;
  });
  assert.equal(first.hasSavedToken, true);
  assert.equal(await db.savedBridgeToken(), secretToken);
  assert.equal(JSON.stringify(await db.connection()).includes(secretToken), false);

  // Reconnect with empty token reuses saved token.
  const reused = await connectBridgeSession(db, 'https://bridge.test', '', true, async (_u, tok) => {
    assert.equal(tok, secretToken);
    return sampleListing;
  });
  assert.equal(reused.token, secretToken);

  // Silent auto-reconnect succeeds.
  const autoOk = await autoReconnectBridge(db, await db.connection(), async () => sampleListing);
  assert.equal(autoOk.status, 'connected');
  if (autoOk.status === 'connected') assert.equal(autoOk.listing.profileName, 'User 1');

  // Network/offline error preserves saved token.
  const autoOffline = await autoReconnectBridge(db, await db.connection(), async () => {
    throw new BridgeError('تعذّر الوصول إلى جسر أنكي. يمكنك استخدام البطاقات المحفوظة.');
  });
  assert.equal(autoOffline.status, 'offline');
  assert.equal(autoOffline.hasSavedToken, true);
  assert.equal(await db.savedBridgeToken(), secretToken);

  // Emergency JSON and ZIP exports must never contain the saved bridge token.
  const jsonText = await (await emergencyExport(db, 'profile-a', false)).text();
  assert.equal(jsonText.includes(secretToken), false);
  assert.equal(jsonText.includes('bridge-token'), false);
  const zipBlob = await emergencyExport(db, 'profile-a', true);
  const zipBytes = new TextDecoder().decode(new Uint8Array(await zipBlob.arrayBuffer()));
  assert.equal(zipBytes.includes(secretToken), false);
  assert.equal(zipBytes.includes('bridge-token'), false);

  // Wrong user-typed token returning 401 does NOT wipe the valid saved token.
  await assert.rejects(
    connectBridgeSession(db, 'https://bridge.test', 'different-wrong-token', true, async () => {
      throw new BridgeError('رمز الجهاز غير صالح.', 401);
    }),
    /رمز الجهاز غير صالح/,
  );
  assert.equal(await db.savedBridgeToken(), secretToken);

  // Explicit 401 during silent auto-reconnect clears the saved token.
  const auto401 = await autoReconnectBridge(db, await db.connection(), async () => {
    throw new BridgeError('رمز الجهاز غير صالح.', 401);
  });
  assert.equal(auto401.status, 'unauthorized');
  assert.equal(auto401.hasSavedToken, false);
  assert.equal(await db.savedBridgeToken(), '');

  // Saving then connecting with remember=false clears stored token.
  await db.saveBridgeToken(secretToken);
  await connectBridgeSession(db, 'https://bridge.test', '', false, async () => sampleListing);
  assert.equal(await db.savedBridgeToken(), '');
  db.close();
});

test('CardContentCache avoids re-parsing all cards on flag/lecture preference changes', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  const note2: PcNote = {
    noteId: 11, modelName: 'Basic', tags: [], mod: 21,
    fields: { Front: { value: 'Second prompt', order: 0 }, Back: { value: 'Second answer', order: 1 } },
  };
  const card2: PcCard = { ...card, cardId: 101, note: 11, mod: 8, question: 'Second prompt', answer: 'Second answer' };
  await db.installSnapshot({ ...collection(), cards: [card, card2], notes: [note, note2] });

  const profile = await db.readProfile('profile-a');
  const cache = new CardContentCache();
  let calls = 0;
  const spyParser = (c: PcCard, n: PcNote, m?: Parameters<typeof cardContent>[2], e?: Parameters<typeof cardContent>[3]) => {
    calls++;
    return cardContent(c, n, m, e);
  };

  buildReviewCards(profile, createdAt, cache, spyParser);
  assert.equal(calls, 2);

  // Toggle flag and link lecture on card 100 -> 0 re-parses.
  const withPref = {
    ...profile,
    preferences: new Map([[100, { flagged: true, lectureId: 'lec-1' }]]),
  };
  const built = buildReviewCards(withPref, createdAt, cache, spyParser);
  assert.equal(calls, 2);
  assert.equal(built.reviewCards.find(c => c.cardId === 100)?.flag, 1);
  assert.equal(built.reviewCards.find(c => c.cardId === 100)?.flagged, true);
  assert.equal(built.reviewCards.find(c => c.cardId === 100)?.linkedLectureId, 'lec-1');

  // Upgrade to 7-color flag 5 (Pink) -> persists both flag and derived flagged.
  await db.updateCardPreference('profile-a', 100, { flag: 5 });
  const reloaded = await db.readProfile('profile-a');
  assert.equal(reloaded.preferences.get(100)?.flag, 5);
  assert.equal(reloaded.preferences.get(100)?.flagged, true);
  const builtPink = buildReviewCards(reloaded, createdAt, cache, spyParser);
  assert.equal(builtPink.reviewCards.find(c => c.cardId === 100)?.flag, 5);
  assert.equal(builtPink.reviewCards.find(c => c.cardId === 100)?.flagged, true);

  // Clear flag -> sets flag 0 and flagged false.
  await db.updateCardPreference('profile-a', 100, { flag: 0 });
  const cleared = await db.readProfile('profile-a');
  assert.equal(cleared.preferences.get(100)?.flag, 0);
  assert.equal(cleared.preferences.get(100)?.flagged, false);

  // Bump mod on card 101 only -> exactly 1 re-parse.
  const withCardMod = {
    ...withPref,
    cards: [card, { ...card2, mod: 9 }],
  };
  buildReviewCards(withCardMod, createdAt, cache, spyParser);
  assert.equal(calls, 3);
  db.close();
});

test('updateCardPreference uses default durability while critical sync writes remain strict', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  await db.installSnapshot(collection());
  const rawDb = (db as unknown as { db: IDBDatabase }).db;
  const recorded: { stores: string[]; durability: string | undefined }[] = [];
  const originalTx = rawDb.transaction.bind(rawDb);
  rawDb.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode, options?: IDBTransactionOptions) => {
    if (mode === 'readwrite') {
      recorded.push({
        stores: Array.isArray(storeNames) ? [...storeNames] : [...(typeof storeNames === 'string' ? [storeNames] : storeNames)],
        durability: options?.durability,
      });
    }
    return originalTx(storeNames, mode, options);
  }) as typeof rawDb.transaction;

  await db.updateCardPreference('profile-a', 100, { flagged: true });
  await db.recordReview(review(), null, '2026-01-01');
  await db.recordEdit({
    id: crypto.randomUUID(), kind: 'note-edit', profileId: 'profile-a', createdAt,
    noteId: 10, fields: { Front: 'Strict edit' }, baseRevision: { note: 13 }, media_refs: [],
  }, null);
  await db.saveBridgeToken('tok');

  assert.equal(recorded[0].stores[0], 'cardPreferences');
  assert.equal(recorded[0].durability, 'default');
  assert.equal(recorded[1].durability, 'strict');
  assert.equal(recorded[2].durability, 'strict');
  assert.equal(recorded[3].durability, 'strict');
  db.close();
});

test('dry-run state mutates only in memory and leaves IndexedDB untouched on exit', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  const collectionId = crypto.randomUUID();
  const scheduler = { today: 300, nextRollover: '2026-01-02T01:00:00.000Z' };
  await db.installSnapshot({ ...collection(), collectionId, scheduler });
  const prior = { ...review(1), collectionId };
  await db.recordReview(prior, null, '2026-01-01');
  await db.updateCardPreference('profile-a', 100, { flagged: false, lectureId: 'orig-lec' });

  const beforeProfile = await db.readProfile('profile-a');
  const beforeQueue = await db.queue('profile-a');
  const cfg = await db.connection();

  let dry = createDryRunState(beforeProfile, cfg);
  dry = applyDryRunPreference(dry, 100, { flagged: true, lectureId: 'dry-lec' });
  const dryAnswer = { ...review(3), collectionId, previousReviewId: prior.id };
  dry = applyDryRunAnswer(dry, dryAnswer, '2026-01-01');

  const dryView = dryRunProfileView(beforeProfile, dry);
  assert.equal(dryView.preferences.get(100)?.flag, 1);
  assert.equal(dryView.preferences.get(100)?.flagged, true);
  assert.equal(dryView.preferences.get(100)?.lectureId, 'dry-lec');
  assert.equal(dryView.daily.get('2026-01-01'), 2);
  assert.equal(buildReviewCards(dryView, createdAt).reviewCards.length, 0);

  // Undo restores the pre-existing real progress from before dry-run.
  dry = applyDryRunUndo(dry, () => '2026-01-01');
  assert.equal(dry.progress.get(100)?.id, prior.id);
  assert.equal(dry.daily.get('2026-01-01'), 1);

  // Real IndexedDB stores are bit-for-bit identical.
  const afterProfile = await db.readProfile('profile-a');
  const afterQueue = await db.queue('profile-a');
  assert.deepEqual(afterQueue, beforeQueue);
  assert.deepEqual([...afterProfile.progress.entries()], [...beforeProfile.progress.entries()]);
  assert.deepEqual([...afterProfile.daily.entries()], [...beforeProfile.daily.entries()]);
  assert.deepEqual([...afterProfile.preferences.entries()], [...beforeProfile.preferences.entries()]);
  db.close();
});

test('B1: autoReconnectBridge handles stale 401, canClearToken=false, and post-forget races safely', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  await db.updateConnection({ url: 'https://bridge.test' });
  const oldToken = 'stale-token-001';
  const newToken = 'fresh-valid-token-002';
  await db.saveBridgeToken(oldToken);

  // (a) Stale 401 resolving after a newer valid token was saved must NOT wipe the new token.
  let release401!: () => void;
  const pending401 = new Promise<void>(resolve => { release401 = resolve; });
  const stalePromise = autoReconnectBridge(db, await db.connection(), async () => {
    await pending401;
    throw new BridgeError('رمز الجهاز غير صالح.', 401);
  });
  await db.saveBridgeToken(newToken);
  release401();
  const staleResult = await stalePromise;
  assert.equal(staleResult.status, 'unauthorized');
  if (staleResult.status === 'unauthorized') {
    assert.equal(staleResult.cleared, false);
    assert.equal(staleResult.hasSavedToken, true);
  }
  assert.equal(await db.savedBridgeToken(), newToken);

  // (b) canClearToken: () => false must NOT perform any IndexedDB readwrite transaction at all.
  const rawDb = (db as unknown as { db: IDBDatabase }).db;
  let readWriteCalls = 0;
  const originalTx = rawDb.transaction.bind(rawDb);
  rawDb.transaction = ((storeNames: string | Iterable<string>, mode?: IDBTransactionMode, options?: IDBTransactionOptions) => {
    if (mode === 'readwrite') readWriteCalls++;
    return originalTx(storeNames, mode, options);
  }) as typeof rawDb.transaction;

  const guarded = await autoReconnectBridge(
    db,
    await db.connection(),
    async () => { throw new BridgeError('رمز الجهاز غير صالح.', 401); },
    { canClearToken: () => false },
  );
  assert.equal(readWriteCalls, 0);
  assert.equal(guarded.status, 'unauthorized');
  if (guarded.status === 'unauthorized') {
    assert.equal(guarded.cleared, false);
    assert.equal(guarded.hasSavedToken, true);
  }
  rawDb.transaction = originalTx;
  assert.equal(await db.savedBridgeToken(), newToken);

  // (c) Stale auto-reconnect result after forgetBridgeToken() (generation bump) must NOT apply or resurrect token.
  let releaseConnected!: () => void;
  const pendingConnected = new Promise<void>(resolve => { releaseConnected = resolve; });
  let gen = 1;
  const requestGen = gen;
  const sampleListing: BridgeDecks = {
    profileId: 'profile-a',
    profileName: 'User 1',
    collectionId: 'col-1',
    decks: [{ id: 1, name: 'Sample::Child' }],
  };
  const connectRace = autoReconnectBridge(db, await db.connection(), async () => {
    await pendingConnected;
    return sampleListing;
  });
  await db.clearBridgeToken();
  gen += 1;
  releaseConnected();
  const lateResult = await connectRace;
  assert.equal(lateResult.status, 'connected');
  assert.equal(shouldApplyAutoReconnect({
    canceled: false,
    previewMode: false,
    dryRunMode: false,
    currentGen: gen,
    requestGen,
    hasActiveBridge: false,
  }), false);
  assert.equal(shouldApplyAutoReconnect({
    canceled: false,
    previewMode: false,
    dryRunMode: true,
    currentGen: gen,
    requestGen: gen,
    hasActiveBridge: false,
  }), false);
  assert.equal(await db.savedBridgeToken(), '');

  // Also confirm conditional clear helper is a no-op when token was already cleared or differs.
  assert.equal(await db.clearBridgeTokenIfMatches(newToken), false);
  await db.saveBridgeToken('  padded-token  ');
  assert.equal(await db.clearBridgeTokenIfMatches('wrong-token'), false);
  assert.equal(await db.savedBridgeToken(), 'padded-token');
  assert.equal(await db.clearBridgeTokenIfMatches('padded-token'), true);
  assert.equal(await db.savedBridgeToken(), '');
  db.close();
});

test('B2: CardContentCache invalidates when PcModel css/fields/templates change under the same model.id', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  const basicModelV1 = {
    id: 42,
    name: 'Basic',
    fields: ['Front', 'Back'],
    templates: { 'Card 1': { Front: '{{Front}}', Back: '{{Back}}' } },
    css: '.card { color: red; }',
  };
  await db.installSnapshot({ ...collection(), models: [basicModelV1] });
  const profile = await db.readProfile('profile-a');
  const cache = new CardContentCache();
  let calls = 0;
  const spyParser = (c: PcCard, n: PcNote, m?: Parameters<typeof cardContent>[2], e?: Parameters<typeof cardContent>[3]) => {
    calls++;
    return cardContent(c, n, m, e);
  };

  const first = buildReviewCards(profile, createdAt, cache, spyParser);
  assert.equal(calls, 1);
  assert.equal(first.reviewCards[0]?.rich?.css, '.card { color: red; }');

  // Same PcModel reference on flag toggle stays O(1) cache hit.
  buildReviewCards({ ...profile, preferences: new Map([[100, { flagged: true }]]) }, createdAt, cache, spyParser);
  assert.equal(calls, 1);

  // Same model.id, updated css -> cache invalidates immediately.
  const basicModelV2 = { ...basicModelV1, css: '.card { color: blue; }' };
  const second = buildReviewCards({ ...profile, models: new Map([['Basic', basicModelV2]]) }, createdAt, cache, spyParser);
  assert.equal(calls, 2);
  assert.equal(second.reviewCards[0]?.rich?.css, '.card { color: blue; }');

  // Same model.id, updated templates -> cache invalidates immediately.
  const basicModelV3 = { ...basicModelV2, templates: { 'Card 1': { Front: '<div>{{Front}}</div>', Back: '{{Back}}' } } };
  buildReviewCards({ ...profile, models: new Map([['Basic', basicModelV3]]) }, createdAt, cache, spyParser);
  assert.equal(calls, 3);

  // Same model.id, updated fields -> cache invalidates immediately.
  const basicModelV4 = { ...basicModelV3, fields: ['Front', 'Back', 'Extra'] };
  buildReviewCards({ ...profile, models: new Map([['Basic', basicModelV4]]) }, createdAt, cache, spyParser);
  assert.equal(calls, 4);
  db.close();
});

test('N4: dryRunProfileView returns untouched profile if profileId changes', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  await db.installSnapshot(collection('profile-a'));
  await db.installSnapshot(collection('profile-b'));
  const profileA = await db.readProfile('profile-a');
  const profileB = await db.readProfile('profile-b');
  const cfg = await db.connection();

  let dry = createDryRunState(profileA, cfg);
  dry = applyDryRunPreference(dry, 100, { flagged: true, lectureId: 'a-only' });
  const result = dryRunProfileView(profileB, dry);
  assert.equal(result, profileB);
  assert.equal(result.preferences.get(100), undefined);
  db.close();
});

test('pre-go-live: requestDriveToken times out cleanly without hanging indefinitely', async () => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        google: {
          accounts: {
            oauth2: {
              initTokenClient: () => ({
                requestAccessToken: () => {
                  // Intentionally never invoke callback or error_callback (simulates iOS PWA stall)
                },
              }),
              hasGrantedAllScopes: () => true,
            },
          },
        },
      },
    });
    await assert.rejects(
      () => requestDriveToken(25),
      /انتهت مهلة تفويض Google Drive/,
    );
  } finally {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('pre-go-live: BLOB_SRC_RE blocks leading whitespace, formatEditedClozeFragment sanitizes, and magic-byte checks are strict', () => {
  assert.equal(BLOB_SRC_RE.test('<img src=" blob:https://example/1">'), true);
  assert.equal(BLOB_SRC_RE.test("<img src='  blob:http://localhost/2'>"), true);
  assert.equal(BLOB_SRC_RE.test('<img src="blob:https://example/3">'), true);
  assert.equal(BLOB_SRC_RE.test('<img src="https://example.com/a.png">'), false);

  const formatted = formatEditedClozeFragment('<b>Bold</b> <i>Italic</i> <script>alert(1)</script><img src="x.png" onerror="bad()">');
  assert.match(formatted, /<b>Bold<\/b>/);
  assert.match(formatted, /<i>Italic<\/i>/);
  assert.doesNotMatch(formatted, /<script/i);
  assert.doesNotMatch(formatted, /onerror=/i);

  // Full 8-byte PNG header required
  assert.equal(
    detectRasterMimeFromMagic(new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
    undefined,
  );
  assert.equal(
    detectRasterMimeFromMagic(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    'image/png',
  );
  // Full 6-byte GIF87a/GIF89a header required
  assert.equal(
    detectRasterMimeFromMagic(new Uint8Array([0x47, 0x49, 0x46])),
    undefined,
  );
  assert.equal(
    detectRasterMimeFromMagic(new TextEncoder().encode('GIF89a')),
    'image/gif',
  );
  assert.equal(
    detectRasterMimeFromMagic(new TextEncoder().encode('GIF87a')),
    'image/gif',
  );
});

test('Track C: card suspend removes card from queue, persists across reload, enqueues sync event, supports undo, and leaves Dry-Run IndexedDB untouched', async () => {
  const db = await openAnkiDb(crypto.randomUUID());
  const collectionId = crypto.randomUUID();
  const scheduler = { today: 300, nextRollover: '2026-01-02T01:00:00.000Z' };
  await db.installSnapshot({ ...collection(), collectionId, scheduler });

  const suspendEvent: CardSuspendEvent = {
    id: crypto.randomUUID(),
    kind: 'card-suspend',
    profileId: 'profile-a',
    collectionId,
    createdAt,
    media_refs: [],
    cardId: 100,
    noteId: 10,
    suspended: true,
    previousQueue: 2,
    baseRevision: { card: 11, note: 13, last_review: null },
  };

  // Dry-Run suspend updates only memory and performs ZERO IndexedDB writes.
  const baseProfile = await db.readProfile('profile-a');
  const cfg = await db.connection();
  let dry = createDryRunState(baseProfile, cfg);
  dry = applyDryRunSuspend(dry, suspendEvent);
  const dryView = dryRunProfileView(baseProfile, dry);
  assert.equal(buildReviewCards(dryView, createdAt).reviewCards.length, 0);
  assert.equal(buildReviewCards(dryView, createdAt).dueCards.length, 0);
  assert.equal(dry.queue.length, 1);
  dry = applyDryRunUndo(dry, () => '2026-01-01');
  assert.equal(dry.queue.length, 0);
  assert.equal(buildReviewCards(dryRunProfileView(baseProfile, dry), createdAt).reviewCards.length, 1);
  assert.equal((await db.queue('profile-a')).length, 0);

  // Real suspend persists queue: -1 / suspended: true and enqueues durable event.
  await db.recordSuspend(suspendEvent);
  const afterSuspend = await db.readProfile('profile-a');
  const suspendedCard = afterSuspend.cards.find(c => c.cardId === 100);
  assert.equal(suspendedCard?.queue, -1);
  assert.equal(suspendedCard?.suspended, true);
  assert.equal(suspendedCard?.previousQueue, 2);
  assert.equal(buildReviewCards(afterSuspend, createdAt).reviewCards.length, 0);
  assert.equal(buildReviewCards(afterSuspend, createdAt).dueCards.length, 0);
  assert.equal(buildReviewCards(afterSuspend, createdAt).decks[0]?.totalCards, 0);

  // Fresh snapshot install preserves unsynced local suspend.
  await db.installSnapshot({ ...collection(), collectionId, scheduler, capturedAt: '2026-01-01T09:00:00.000Z' });
  const afterResync = await db.readProfile('profile-a');
  assert.equal(afterResync.cards.find(c => c.cardId === 100)?.queue, -1);

  // requiredMedia and eventManifest support card-suspend cleanly.
  assert.deepEqual(await requiredMedia(db, suspendEvent), []);
  const manifest = eventManifest(suspendEvent, 'dev-1', []);
  assert.deepEqual(manifest.review_events, []);
  assert.deepEqual(manifest.note_operations, []);
  assert.equal(manifest.card_operations?.length, 1);
  assert.equal(manifest.card_operations?.[0]?.kind, 'card-suspend');
  assert.equal(manifest.card_operations?.[0]?.card_id, 100);
  assert.equal(manifest.card_operations?.[0]?.suspended, true);

  // emergencyExport includes queued card-suspend events.
  const exported = await emergencyExport(db, 'profile-a', false);
  const parsedExport = JSON.parse(await exported.text()) as { batches: Array<{ batch: { card_operations?: Array<{ card_id: number }> } }> };
  assert.equal(parsedExport.batches[0]?.batch.card_operations?.[0]?.card_id, 100);

  // Undo restores card before submission/backup.
  await db.undoSuspend('profile-a');
  const afterUndo = await db.readProfile('profile-a');
  assert.equal(afterUndo.cards.find(c => c.cardId === 100)?.queue, 2);
  assert.equal(afterUndo.cards.find(c => c.cardId === 100)?.suspended, undefined);
  assert.equal((await db.queue('profile-a')).length, 0);

  // Re-suspend and mark submitted: undo must reject so queue stays consistent.
  await db.recordSuspend(suspendEvent);
  await db.submit(suspendEvent);
  await assert.rejects(() => db.undoSuspend('profile-a'));

  // applySync applied removes the suspended card and clears the queued event.
  await db.applySync('profile-a', collectionId, 0, [{
    profileId: 'profile-a',
    collectionId,
    cursor: 1,
    hasMore: false,
    scheduler,
    reviewedToday: 0,
    changes: [],
  }], [{ eventId: suspendEvent.id, status: 'applied', result: null }]);
  const afterApply = await db.readProfile('profile-a');
  assert.equal(afterApply.cards.find(c => c.cardId === 100), undefined);
  assert.equal((await db.queue('profile-a')).length, 0);

  // applySync conflict restores previousQueue so the card is not stuck suspended locally.
  const futureBase = Date.now() + 60_000;
  const conflictSnapshot = {
    ...collection(),
    collectionId,
    scheduler,
    capturedAt: new Date(futureBase).toISOString(),
    deltaCursor: 1,
  };
  await db.installSnapshot(conflictSnapshot);
  const suspendConflict: CardSuspendEvent = {
    ...suspendEvent,
    id: crypto.randomUUID(),
    createdAt: new Date(futureBase + 1_000).toISOString(),
  };
  await db.recordSuspend(suspendConflict);
  await db.applySync('profile-a', collectionId, 1, [{
    profileId: 'profile-a',
    collectionId,
    cursor: 2,
    hasMore: false,
    scheduler,
    reviewedToday: 0,
    changes: [],
  }], [{ eventId: suspendConflict.id, status: 'conflict', result: { reason: 'intervening_note_edit' } }]);
  const afterConflict = await db.readProfile('profile-a');
  assert.equal(afterConflict.cards.find(c => c.cardId === 100)?.queue, 2);
  assert.equal((await db.queue('profile-a'))[0]?.status, 'conflict');

  db.close();
});
