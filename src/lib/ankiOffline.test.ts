import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CollectionSnapshot, LocalMedia, NoteEditEvent, PcCard, PcNote, ReviewEvent } from '../types/anki';
import { downloadAnkiSnapshot } from './ankiConnect';
import { AnkiDrive, backupPending, sha256 } from './ankiDrive';
import { emergencyExport } from './ankiExport';
import { openAnkiDb } from './ankiDb';
import { cardContent, isSafeTextEdit } from './ankiRender';
import { mediaRef, requiredMedia, stagePcMedia } from './ankiMedia';
import { provisionalReview, schedulerOffset } from './ankiSchedule';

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
