import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardSuspendEvent, CollectionSnapshot, NoteCreateEvent, NoteEditEvent, PcCard, PcNote, ReviewEvent, SyncConflict, SyncDelta, SyncReceipt } from '../types/anki';
import { openAnkiDb } from './ankiDb';
import { mediaRef, requiredMedia, sha256 } from './ankiMedia';
import { acknowledgePendingResolutions, synchronize } from './ankiSync';

const profileId = 'c'.repeat(64);
const collectionId = 'conflict-collection';
const createdAt = '2026-12-29T12:00:00.000Z';
const scheduler = { today: 22, nextRollover: '2026-12-30T04:00:00.000Z' };
const identity = { profileId, collectionId };
const fields = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([name, value], order) => [name, { value, order }]));
const base: PcNote = { noteId: 1, modelName: 'AI-MCQ', mod: 10, tags: ['Common', 'Old'], fields: fields({
  Question: 'Original question', Explanation: 'Original explanation', Options: '["PC option"]',
  Occlusion: 'geometry', I0: 'mask', 'One by one': '1', ankihub_id: 'stable', Answer: '0',
}) };
const desktop: PcNote = { ...base, mod: 11, tags: ['Common', 'Desktop'], fields: { ...base.fields,
  Question: { value: 'Desktop question', order: 0 },
} };
const card: PcCard = { cardId: 2, note: 1, deckName: 'Conflict deck', modelName: base.modelName, ord: 0, mod: 10,
  queue: 2, due: 22, lapses: 1, interval: 10, question: 'Desktop card preview', answer: 'Answer', dueOffset: 0,
};
const snapshot: CollectionSnapshot = { ...identity, profileName: profileId, snapshotId: 'snapshot',
  capturedAt: createdAt, reviewedToday: 0, selection: { deck: card.deckName, subdecks: false, horizon: 'whole' },
  decks: [{ id: 1, name: card.deckName, config: {}, stats: {} }],
  models: [{ id: 1, name: 'AI-MCQ', fields: Object.keys(base.fields), css: '', templates: {} }],
  notes: [base], cards: [card], scheduler,
};
const edit = (fields: Record<string, string>, tags?: string[]): NoteEditEvent => ({
  ...identity, kind: 'note-edit', id: crypto.randomUUID(), noteId: 1, createdAt, fields,
  baseRevision: { note: 10 }, baseFields: Object.fromEntries(Object.keys(fields).map(name => [name, base.fields[name].value])),
  media_refs: [], ...(tags ? { baseTags: base.tags, tags } : {}),
});
const delta = (cursor: number, changes: SyncDelta['changes'] = []): SyncDelta =>
  ({ ...identity, cursor, scheduler, reviewedToday: 0, hasMore: false, changes });
const conflict = (eventId: string, reason: string, details?: SyncConflict['details']): SyncReceipt =>
  ({ eventId, status: 'conflict', result: { reason, details } });
const id = () => crypto.randomUUID();
const yes = () => true;

test('Phase 7B preserves authoritative suspended evidence through deletion tombstones', async () => {
  const db = await openAnkiDb(id());
  await db.installSnapshot(snapshot);
  const event: CardSuspendEvent = { ...identity, id: id(), createdAt, media_refs: [], kind: 'card-suspend',
    cardId: 2, noteId: 1, suspended: true, previousQueue: 2, baseRevision: { card: 10, note: 10 } };
  await db.recordSuspend(event);
  const pc = { card: { ...card, mod: 12, queue: -1, suspended: true }, note: desktop };
  const tombstones = { deletedCardIds: [2], deletedNoteIds: [1] };
  await db.applySync(profileId, collectionId, 0, [{ ...delta(1), ...tombstones }], [
    { eventId: event.id, status: 'conflict', result: { reason: 'intervening_note_edit', pc } },
  ]);
  await db.applySync(profileId, collectionId, 1, [{ ...delta(2), ...tombstones }], []);
  const local = await db.readProfile(profileId);
  assert.equal(local.cards.length, 0);
  assert.equal(local.notes.size, 0);
  assert.deepEqual((await db.queue(profileId))[0].conflictSnapshot?.pc, pc);
  db.close();
});

test('Phase 7B falls back to local pre-prune records for receipts without result.pc', async () => {
  const db = await openAnkiDb(id());
  await db.installSnapshot(snapshot);
  const event: CardSuspendEvent = { ...identity, id: id(), createdAt, media_refs: [], kind: 'card-suspend',
    cardId: 2, noteId: 1, suspended: true, previousQueue: 2, baseRevision: { card: 10, note: 10 } };
  await db.recordSuspend(event);
  await db.applySync(profileId, collectionId, 0, [{ ...delta(1), deletedCardIds: [2], deletedNoteIds: [1] }],
    [conflict(event.id, 'intervening_note_edit')]);
  const evidence = (await db.queue(profileId))[0].conflictSnapshot?.pc;
  assert.equal(evidence?.card?.queue, 2);
  assert.equal(evidence?.card?.deckName, card.deckName);
  assert.deepEqual(evidence?.note, base);
  assert.equal((await db.readProfile(profileId)).cards.length, 0);
  db.close();
});

test('Phase 7B confirms Keep PC before a push can flush an unseen Drive original', async t => {
  const db = await openAnkiDb(id());
  await db.installSnapshot(snapshot);
  const event = edit({ Question: 'Web' });
  await db.recordEdit(event, null);
  await db.applySync(profileId, collectionId, 0, [delta(1)], [conflict(event.id, 'overlapping_fields')]);
  await db.resolveConflicts(await db.queue(profileId), { disposition: 'keep-pc' }, id, yes);
  let accepted = false;
  let flushedOriginal = false;
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname === '/v1/health') return Response.json({ ready: true, ...identity,
      capabilities: { conflict_resolutions: true } });
    if (url.pathname === '/sync/conflict-resolutions') {
      accepted = true;
      return Response.json({ ...identity, acknowledgedEventIds: [event.id] });
    }
    flushedOriginal ||= !accepted;
    return Response.json(url.pathname === '/sync/delta' ? delta(1) : { ...identity, events: [] });
  });
  await synchronize(db, { ...identity, url: 'https://bridge.invalid', token: 'test' });
  assert.equal(flushedOriginal, false, 'Bridge flushed an unseen Drive original before Keep PC arrived');
  assert.equal((await db.queue(profileId))[0].resolutionAcknowledged, true);
  db.close();
});

test('captures immutable desktop suspension evidence before pruning the active card and note', async () => {
  const name = id();
  let db = await openAnkiDb(name);
  await db.installSnapshot(snapshot);
  const suspend: CardSuspendEvent = { ...identity, id: id(), createdAt, media_refs: [], kind: 'card-suspend',
    cardId: 2, noteId: 1, suspended: true, previousQueue: 2, baseRevision: { card: 10, note: 10 } };
  await db.recordSuspend(suspend);
  const suspended = { ...card, queue: -1, suspended: true, mod: 12, lastReview: 4756789 };
  const first = conflict(suspend.id, 'intervening_note_edit');
  await db.applySync(profileId, collectionId, 0, [delta(1, [
    { kind: 'cards', id: 2, record: suspended }, { kind: 'notes', id: 1, record: desktop },
  ])], [first]);
  assert.equal((await db.readProfile(profileId)).cards.length, 0);
  assert.equal((await db.readProfile(profileId)).notes.size, 0);
  const captured = (await db.queue(profileId))[0].conflictSnapshot;
  assert.deepEqual(captured?.pc.card, suspended);
  assert.deepEqual(captured?.pc.note, desktop);
  assert.deepEqual(captured?.web, suspend);
  assert.equal(captured?.title, card.question);
  await db.applySync(profileId, collectionId, 1, [delta(2, [{ kind: 'cards', id: 2, record: null }])], [first]);
  db.close();
  db = await openAnkiDb(name);
  const [row] = await db.queue(profileId);
  assert.deepEqual(row.conflictSnapshot, captured);
  assert.equal(row.latestConflictPc?.card, null);
  await assert.rejects(db.resolveConflicts([row], { disposition: 'keep-web' }, id, yes));
  db.close();
});

for (const disposition of ['merge', 'keep-pc', 'keep-web'] as const) {
  test(disposition + ' preserves the chosen fields and tags and records the original disposition', async () => {
    const db = await openAnkiDb(id());
    await db.installSnapshot(snapshot);
    const source = edit({ Question: 'Web question', Explanation: 'Web explanation', Options: '["unsafe"]',
      Occlusion: 'unsafe', I0: 'unsafe', 'One by one': 'unsafe', ankihub_id: 'unsafe', Answer: '2',
    }, ['Common', 'Web']);
    await db.recordEdit(source, null);
    await db.applySync(profileId, collectionId, 0, [delta(1, [{ kind: 'notes', id: 1, record: desktop }])],
      [conflict(source.id, 'overlapping_fields', { tags: { base: base.tags, pc: desktop.tags, offline: source.tags! } })]);
    const [row] = await db.queue(profileId);
    await db.resolveConflicts([row], disposition === 'merge'
      ? { disposition, webFields: [], webTags: false } : { disposition }, id, yes);
    const rows = await db.queue(profileId);
    const original = rows.find(item => item.event.id === source.id);
    assert.equal(original?.status, 'resolved');
    assert.equal(original.resolution, disposition);
    assert.equal(original.resolutionAck?.resolvedEventId, source.id);
    assert.ok(original.resolutionAck?.resolvedAt);
    const replacement = rows.find(item => item.status === 'pending')?.event;
    if (disposition === 'keep-pc') {
      assert.equal(replacement, undefined);
      assert.equal((await db.readProfile(profileId)).edits.size, 0);
      assert.deepEqual((await db.readProfile(profileId)).notes.get(1), desktop);
    } else {
      assert.equal(replacement?.kind, 'note-edit');
      assert.notEqual(replacement.id, source.id);
      assert.equal(replacement.supersedesEventId, source.id);
      assert.equal(original.resolutionAck?.replacementEventId, replacement.id);
      assert.deepEqual(replacement.fields, disposition === 'merge'
        ? { Explanation: 'Web explanation' } : { Question: 'Web question', Explanation: 'Web explanation' });
      assert.equal(replacement.baseRevision.note, desktop.mod);
      assert.equal(replacement.baseFields?.Explanation, 'Original explanation');
      assert.deepEqual(replacement.tags, disposition === 'merge' ? undefined : ['Common', 'Web']);
      assert.deepEqual(replacement.baseTags, disposition === 'merge' ? undefined : desktop.tags);
    }
    await db.resolveConflicts([row], { disposition: 'keep-pc' }, id, yes);
    assert.deepEqual(await db.queue(profileId), rows);
    db.close();
  });
}

test('rebase verifies full original PNG bytes, preserves stable refs and excludes object URLs', async () => {
  const db = await openAnkiDb(id());
  await db.installSnapshot(snapshot);
  const blob = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+hfxsAAAAASUVORK5CYII=', 'base64')], { type: 'image/png' });
  const hash = await sha256(blob);
  const name = 'ht_' + hash + '.png';
  const file = { id: hash, sha256: hash, name, size: blob.size, mime: blob.type, blob, status: 'local' as const };
  const source = { ...edit({ Question: '<img src="blob:https://preview.invalid/test">', Explanation: '<img src="' + name + '">' }),
    media_refs: [mediaRef(file)] };
  await db.recordEdit(source, null, [file]);
  await db.applySync(profileId, collectionId, 0, [delta(1, [{ kind: 'notes', id: 1, record: desktop }])],
    [conflict(source.id, 'overlapping_fields')]);
  const [row] = await db.queue(profileId);
  await assert.rejects(db.resolveConflicts([row], { disposition: 'keep-web' }, id, yes));
  await db.resolveConflicts([row], { disposition: 'merge', webFields: [], webTags: false }, id, yes);
  const rows = await db.queue(profileId);
  assert.doesNotMatch(JSON.stringify(rows), /blob:/i);
  const replacement = rows.find(item => item.status === 'pending')?.event;
  assert.equal(replacement?.kind, 'note-edit');
  assert.deepEqual(replacement.media_refs, [mediaRef(file)]);
  assert.deepEqual(await (await requiredMedia(db, replacement))[0].file.blob.arrayBuffer(), await blob.arrayBuffer());
  db.close();
});

test('retiring a stale review also retires its dependent chain and releases provisional progress', async () => {
  const db = await openAnkiDb(id());
  await db.installSnapshot(snapshot);
  const root: ReviewEvent = { ...identity, kind: 'review', id: id(), createdAt, cardId: 2, noteId: 1,
    rating: 1, durationMs: 850, baseRevision: { card: 10, note: 10, last_review: null }, media_refs: [] };
  const dependent = { ...root, id: id(), previousReviewId: root.id, createdAt: '2026-12-29T12:10:00.000Z' };
  const grandchild = { ...dependent, id: id(), previousReviewId: dependent.id, createdAt: '2026-12-29T12:20:00.000Z' };
  await db.recordReview(root, null, '2026-12-29');
  await db.recordReview(dependent, root.id, '2026-12-29');
  await db.recordReview(grandchild, dependent.id, '2026-12-29');
  const scheduled = { ...card, due: 35, lastReview: 1234567, interval: 13 };
  await db.applySync(profileId, collectionId, 0, [delta(1, [{ kind: 'cards', id: 2, record: scheduled }])],
    [conflict(root.id, 'intervening_review_or_schedule')]);
  const [row] = await db.queue(profileId);
  await assert.rejects(db.resolveConflicts([row], { disposition: 'keep-web' }, id, yes));
  await db.resolveConflicts([row], { disposition: 'keep-pc' }, id, yes);
  assert.deepEqual((await db.queue(profileId)).map(item => [item.status, item.resolutionAck?.resolvedEventId]),
    [root, dependent, grandchild].map(event => ['resolved', event.id]));
  const profile = await db.readProfile(profileId);
  assert.equal(profile.progress.size, 0);
  assert.equal(profile.daily.size, 0);
  assert.equal(profile.cards[0].lastReview, 1234567);
  assert.equal(profile.cards[0].due, 35);
  db.close();
});

test('Dry-Run guard opens no write transaction and optional Bridge acknowledgments retry until confirmed', async t => {
  const name = id();
  let db = await openAnkiDb(name);
  await db.installSnapshot(snapshot);
  const source = edit({ Question: 'Web' });
  await db.recordEdit(source, null);
  await db.applySync(profileId, collectionId, 0, [delta(1)], [conflict(source.id, 'overlapping_fields', { note: desktop })]);
  const rows = await db.queue(profileId);
  const seen: { path: string; body: Record<string, unknown> }[] = [];
  let modern = false;
  const mock = t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    const body = options.body ? JSON.parse(String(options.body)) : {};
    seen.push({ path: url.pathname, body });
    if (url.pathname === '/v1/health') return Response.json({ ready: true, ...identity,
      ...(modern ? { capabilities: { conflict_resolutions: true } } : {}) });
    if (url.pathname === '/sync/conflict-resolutions') {
      return Response.json({ ...identity, acknowledgedEventIds: [source.id, 'unknown'] });
    }
    if (url.pathname === '/sync/delta') return Response.json(delta(1));
    return Response.json({ ...identity, events: [] });
  });
  const tx = t.mock.method(IDBDatabase.prototype, 'transaction');
  const previousTransactions = tx.mock.callCount();
  await db.resolveConflicts(rows, { disposition: 'keep-pc' }, id, () => false);
  assert.equal(tx.mock.callCount(), previousTransactions);
  assert.equal(mock.mock.callCount(), 0);
  assert.deepEqual(await db.queue(profileId), rows);
  await db.resolveConflicts(rows, { disposition: 'keep-pc' }, id, yes);
  db.close();
  db = await openAnkiDb(name);
  const session = { ...identity, url: 'https://bridge.invalid', token: 'test' };
  assert.match((await synchronize(db, session)).resolutionError ?? '', /حدّث جسر أنكي/);
  assert.deepEqual(seen.map(item => item.path), ['/v1/health']);
  const [resolved] = await db.queue(profileId);
  assert.equal(resolved.resolutionAcknowledged, undefined);
  modern = true;
  await synchronize(db, session);
  assert.deepEqual(seen.find(item => item.path === '/sync/conflict-resolutions')?.body,
    { profile_id: profileId, collection_id: collectionId, has_more: false, resolutions: [resolved.resolutionAck] });
  assert.equal((await db.queue(profileId))[0].resolutionAcknowledged, true);
  await synchronize(db, session);
  assert.equal(seen.filter(item => item.path === '/sync/conflict-resolutions').length, 1);
  db.close();
});

test('Phase 7B acknowledgment failures block flushing and leave Keep PC durable for retry', async t => {
  const db = await openAnkiDb(id());
  await db.installSnapshot(snapshot);
  const source = edit({ Question: 'Web' });
  await db.recordEdit(source, null);
  await db.applySync(profileId, collectionId, 0, [delta(1)], [conflict(source.id, 'overlapping_fields', { note: desktop })]);
  await db.resolveConflicts(await db.queue(profileId), { disposition: 'keep-pc' }, id, yes);
  const sentBodies: unknown[] = [];
  let failure: string | undefined;
  const diagnostics = new Map([
    ['collection_mismatch', { status: 409, message: /اختلاف المجموعة/ }],
    ['event_id_reused', { status: 409, message: /معرّف الحدث أو الدفعة/ }],
    ['resolution_id_reused', { status: 409, message: /معرّف تأكيد الحل سابقاً لقرار مختلف/ }],
    ['ambiguous_batch_acknowledgment', { status: 400, message: /تضمّ الدفعة عدة عمليات/ }],
  ]);
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    if (url.pathname === '/sync/conflict-resolutions') {
      sentBodies.push(JSON.parse(String(options.body)));
      if (failure === 'network') throw new TypeError('fetch failed');
      if (failure) {
        const status = diagnostics.get(failure)?.status ?? 503;
        return Response.json({ error: failure }, { status });
      }
      return Response.json({ ...identity, acknowledgedEventIds: [source.id] });
    }
    assert.equal(failure, undefined, 'A failed acknowledgment must abort the pass before contacting another route');
    return Response.json(url.pathname === '/sync/delta' ? delta(2) : { ...identity, events: [] });
  });
  const session = { ...identity, url: 'https://bridge.invalid', token: 'test', conflictResolutions: true };
  for (failure of ['network', 'unavailable', 'bridge_busy', 'anki_sync_active', ...diagnostics.keys()]) {
    const attemptCount = sentBodies.length;
    const diagnostic = diagnostics.get(failure);
    if (diagnostic) {
      const message = (await synchronize(db, session)).resolutionError ?? '';
      assert.match(message, diagnostic.message);
      assert.match(message, /بقي الحل محفوظاً محلياً/);
    } else {
      await assert.rejects(synchronize(db, session), {
        name: 'BridgeError', ...(failure === 'network' ? {} : { code: failure }),
      });
    }
    const [row] = await db.queue(profileId);
    assert.equal(row.status, 'resolved');
    assert.equal(row.resolutionAcknowledged, undefined);
    assert.deepEqual(sentBodies.slice(attemptCount), [
      { profile_id: profileId, collection_id: collectionId, has_more: false, resolutions: [row.resolutionAck] },
    ]);
    assert.equal((await db.readProfile(profileId)).meta?.deltaCursor, 1);
  }
  failure = undefined;
  await synchronize(db, session);
  assert.equal((await db.queue(profileId))[0].resolutionAcknowledged, true);
  db.close();
});

for (const { count, pagination, failPage, expectedPages } of [
  { count: 50, pagination: undefined, failPage: 0, expectedPages: [[50, false]] },
  { count: 51, pagination: true, failPage: 0, expectedPages: [[50, true], [1, false]] },
  { count: 101, pagination: true, failPage: 0, expectedPages: [[50, true], [50, true], [1, false]] },
  { count: 51, pagination: undefined, failPage: 0, expectedPages: [] },
  { count: 101, pagination: true, failPage: 2, expectedPages: [[50, true], [50, true]] },
]) {
  test(`conflict acknowledgments: ${count} dispositions, pagination=${pagination}, failed page=${failPage}`, async t => {
    const db = await openAnkiDb(id());
    t.after(() => db.close());
    const events = Array.from({ length: count }, (_, index) => ({
      ...edit({ Question: 'Web' }), noteId: index + 1,
    }));
    await db.installSnapshot({ ...snapshot, notes: events.map(({ noteId }) => ({ ...base, noteId })) });
    for (const event of events) await db.recordEdit(event, null);
    await db.applySync(profileId, collectionId, 0, [delta(1)],
      events.map(({ id, noteId }) => conflict(id, 'overlapping_fields', { note: { ...desktop, noteId } })));
    await db.resolveConflicts(await db.queue(profileId), { disposition: 'keep-pc' }, id, yes);
    const before = await db.queue(profileId);
    assert.equal(before.filter(row => row.resolutionAck).length, count);

    const paths: string[] = [];
    const pages: [number, boolean][] = [];
    t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
      paths.push(url.pathname);
      if (url.pathname === '/v1/health') return Response.json({ ready: true, ...identity, capabilities: {
        conflict_resolutions: true, paginated_conflict_resolutions: pagination,
      } });
      if (url.pathname === '/sync/conflict-resolutions') {
        assert.equal(options.method, 'POST');
        const { profile_id, collection_id, has_more, resolutions } = JSON.parse(String(options.body));
        assert.equal(profile_id, profileId);
        assert.equal(collection_id, collectionId);
        pages.push([resolutions.length, has_more]);
        if (pages.length === failPage) return Response.json({ error: 'resolution_id_reused' }, { status: 409 });
        return Response.json({ ...identity, acknowledgedEventIds: resolutions.map(
          (item: { resolvedEventId: string }) => item.resolvedEventId,
        ) });
      }
      return Response.json(url.pathname === '/sync/delta' ? delta(2) : { ...identity, events: [] });
    });

    const session = { ...identity, url: 'https://bridge.invalid', token: 'test' };
    const result = await synchronize(db, session);
    assert.deepEqual(pages, expectedPages);
    const blocked = expectedPages.length === 0 || failPage > 0;
    assert.deepEqual(paths, ['/v1/health', ...expectedPages.map(() => '/sync/conflict-resolutions'),
      ...(blocked ? [] : ['/sync/push', '/sync/delta'])]);
    const after = await db.queue(profileId);
    if (expectedPages.length === 0) {
      assert.match(result.resolutionError ?? '', /حدّث جسر أنكي.*عدة صفحات/);
      assert.equal(await acknowledgePendingResolutions(db, { ...session,
        conflictResolutions: true, paginatedConflictResolutions: false }), result.resolutionError);
      assert.deepEqual(paths, ['/v1/health']);
      assert.deepEqual(after, before);
    } else if (failPage) {
      assert.match(result.resolutionError ?? '', /معرّف تأكيد الحل/);
      assert.deepEqual(after.map(row => row.resolutionAck), before.map(row => row.resolutionAck));
      assert.equal(after.filter(row => row.resolutionAcknowledged).length, 50);
    } else {
      assert.equal(result.resolutionError, undefined);
      assert.equal(after.filter(row => row.resolutionAcknowledged).length, count);
    }
  });
}

test('new-note retry requires evidence of a pre-apply failure and retains temporary identifiers', async () => {
  const db = await openAnkiDb(id());
  await db.installSnapshot(snapshot);
  const source: NoteCreateEvent = { ...identity, kind: 'note-create', id: id(), createdAt, noteId: 'temp-note',
    temporaryCards: { '0': 'temp-card' }, modelId: 1, deckId: 1, media_refs: [], fields: { Question: 'New note' } };
  const ambiguous = { ...source, id: id(), noteId: 'partial' };
  await db.recordNewNote(source);
  await db.recordNewNote(ambiguous);
  await db.applySync(profileId, collectionId, 0, [delta(1)], [
    conflict(source.id, 'missing_media', { applied: false }),
    conflict(ambiguous.id, 'partial_creation', { noteId: 42 }),
  ]);
  const rows = await db.queue(profileId);
  await assert.rejects(db.resolveConflicts(rows.filter(row => row.event.id === ambiguous.id), { disposition: 'keep-web' }, id, yes));
  await db.resolveConflicts(rows.filter(row => row.event.id === source.id), { disposition: 'keep-web' }, id, yes);
  const replacement = (await db.queue(profileId)).find(item => item.status === 'pending')?.event;
  assert.equal(replacement?.kind, 'note-create');
  assert.equal(replacement.supersedesEventId, source.id);
  assert.equal(replacement.noteId, source.noteId);
  assert.deepEqual(replacement.temporaryCards, source.temporaryCards);
  db.close();
});

test('an explicit desktop media hash mismatch becomes a conflict without blocking unrelated sync', async t => {
  const db = await openAnkiDb(id());
  await db.installSnapshot(snapshot);
  const blob = new Blob(['GIF89a', new Uint8Array([3, 0, 3, 0])], { type: 'image/gif' });
  const hash = await sha256(blob);
  const file = { id: hash, sha256: hash, name: 'ht_' + hash + '.gif', size: blob.size,
    mime: blob.type, blob, status: 'local' as const };
  const source = { ...edit({ Explanation: '<img src="' + file.name + '">' }), media_refs: [mediaRef(file)] };
  await db.recordEdit(source, null, [file]);
  const different = '0'.repeat(64);
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    if (url.pathname === '/sync/status') return Response.json({ ...identity,
      events: [{ eventId: source.id, status: 'unknown', result: null }] });
    if (url.pathname === '/sync/delta') return Response.json(delta(1));
    assert.equal(url.pathname, '/media/' + file.name);
    assert.equal(options.method, 'HEAD');
    return new Response(null, { headers: { 'X-Media-SHA256': different,
      'Content-Length': String(file.size), 'Content-Type': file.mime } });
  });
  const result = await synchronize(db, { ...identity, url: 'http://localhost:3057', token: 'test' });
  assert.equal(result.conflicts, 1);
  const [row] = await db.queue(profileId);
  assert.equal(row.status, 'conflict');
  assert.deepEqual(row.conflict?.details?.media, [{
    name: file.name, sha256: hash, pcSha256: different, status: 'changed-pc',
  }]);
  assert.deepEqual(row.conflictSnapshot?.web.media_refs, [mediaRef(file)]);
  assert.deepEqual(row.conflictSnapshot?.pc.note, base);
  assert.equal(row.submitted, undefined);
  db.close();
});
