import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AnkiIoViewer,
  computeIoTargetIndices,
  resolveLegacyIoResources,
} from '../components/AnkiIoViewer.tsx';
import { ConflictResolver } from '../components/AnkiSettingsView.tsx';
import { buildNoteConflictReplacement, type useAnkiStore } from '../hooks/useAnkiStore.ts';
import { parseLegacyIoSvgMasks } from './ankiIo.ts';
import type { QueuedEvent, RichAnkiCard } from '../types/anki.ts';

const noopFrame = () => null;
const readMediaEmpty = async () => undefined;

function makeConflictStoreStub(): ReturnType<typeof useAnkiStore> {
  return {
    resolveConflict: async () => {},
  } as unknown as ReturnType<typeof useAnkiStore>;
}

describe('Wave 2 cross-track integration hookups (2B <-> 2C)', () => {
  it('1. AnkiView wires tags and extended IO payload saving to editors', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../components/AnkiView.tsx'), 'utf8');

    const cardEditorMatch = src.match(/<AnkiCardEditor[\s\S]*?\/>/);
    assert.ok(cardEditorMatch, 'Expected <AnkiCardEditor ... /> in AnkiView.tsx');
    assert.match(cardEditorMatch[0], /availableTags=\{store\.allTags\}/);
    assert.match(cardEditorMatch[0], /store\.editCard\(\s*card,\s*values,\s*added,\s*removedIds,\s*tags\s*\)/);

    const ioEditorMatch = src.match(/<AnkiIoEditor[\s\S]*?\/>/);
    assert.ok(ioEditorMatch, 'Expected <AnkiIoEditor ... /> in AnkiView.tsx');
    assert.match(ioEditorMatch[0], /ioKind=\{card\.ioEdit\.kind\}/);
    assert.match(ioEditorMatch[0], /maskFieldName=\{card\.ioEdit\.maskFieldName\}/);
    assert.match(ioEditorMatch[0], /questionMaskName=\{card\.ioEdit\.questionMaskName\}/);
    assert.match(ioEditorMatch[0], /originalMaskName=\{card\.ioEdit\.originalMaskName\}/);
    assert.match(ioEditorMatch[0], /initialTags=\{card\.tags\}/);
    assert.match(ioEditorMatch[0], /availableTags=\{store\.allTags\}/);
    assert.match(ioEditorMatch[0], /store\.editIoNote\(\s*card,\s*payload\.occlusion,\s*payload\.changedFields,\s*\{[\s\S]*tags:\s*payload\.tags[\s\S]*maskMedia:\s*payload\.maskMedia[\s\S]*maskSvg:\s*payload\.maskSvg[\s\S]*maskFieldName:\s*payload\.maskFieldName[\s\S]*extraMedia:\s*payload\.extraMedia[\s\S]*\}\s*\)/);

    const addNoteSrc = readFileSync(resolve(import.meta.dirname, '../components/AnkiAddNoteModal.tsx'), 'utf8');
    assert.match(addNoteSrc, /availableTags=\{store\.allTags\}/);
  });

  it('2. AnkiIoViewer enters Legacy IO Enhanced loading/display branch instead of needs-Anki fallback', () => {
    const legacyCard: RichAnkiCard = {
      mode: 'io',
      css: '',
      question: '<img src="plexus.png">',
      answer: '<img src="plexus.png">',
      ordinal: 1,
      oneByOne: false,
      fields: {
        Image: '<img src="plexus.png">',
        Header: 'Brachial plexus',
        Remarks: 'Median nerve C5-T1',
        Sources: 'First Aid p.450',
        'Question Mask': '<img src="plexus-Q.svg">',
        'Original Mask': '<img src="plexus-O.svg">',
      },
      legacyIo: {
        questionMaskName: 'plexus-Q.svg',
        originalMaskName: 'plexus-O.svg',
      },
    };

    const html = renderToStaticMarkup(
      <AnkiIoViewer
        card={legacyCard}
        revealed={false}
        media={readMediaEmpty}
        dark={false}
        onReady={() => {}}
        TextFrame={noopFrame}
        hiddenResourceFields={['Sources']}
      />,
    );

    assert.doesNotMatch(html, /يحتاج قالب البطاقة إلى تطبيق أنكي لعرضه/);
    assert.match(html, /data-testid="anki-rich-card"/);
    assert.match(html, /data-io-source="legacy-io-enhanced"/);
  });

  it('3. ConflictResolver renders overlapping_tags label, local vs PC tag diff, and apply control', () => {
    const row: QueuedEvent = {
      event: {
        id: 'evt-tag-conflict-1',
        kind: 'note-edit',
        profileId: 'p'.repeat(64),
        collectionId: 'c1',
        createdAt: '2026-12-28T00:00:00.000Z',
        noteId: 101,
        baseRevision: { note: 5 },
        fields: {},
        baseFields: {},
        tags: ['Alpha', 'LocalTag'],
        baseTags: ['Alpha', 'Shared'],
        media_refs: [],
      },
      status: 'conflict',
      conflict: {
        reason: 'overlapping_tags',
        details: {
          tags: {
            base: ['Alpha', 'Shared'],
            pc: ['Alpha', 'PcTag'],
            offline: ['Alpha', 'LocalTag'],
          },
        },
      },
    };

    const html = renderToStaticMarkup(
      <ConflictResolver row={row} store={makeConflictStoreStub()} close={() => {}} />,
    );

    assert.doesNotMatch(html, /تغيير يحتاج إلى مراجعة/);
    assert.match(html, /الوسوم/);
    assert.match(html, /data-testid="anki-conflict-tags-fieldset"/);
    assert.match(html, /PcTag/);
    assert.match(html, /LocalTag/);
    assert.match(html, /data-testid="anki-conflict-use-local-tags"/);
    assert.match(html, /data-testid="anki-conflict-apply"/);

    // Combined field + tag conflict renders both diff fieldsets
    const combinedRow: QueuedEvent = {
      ...row,
      conflict: {
        reason: 'overlapping_fields',
        details: {
          fields: {
            Extra: { base: 'Base', pc: 'PC text', offline: 'Local text' },
          },
          tags: {
            base: ['Alpha'],
            pc: ['Alpha', 'PcTag'],
            offline: ['Alpha', 'LocalTag'],
          },
        },
      },
    };
    const combinedHtml = renderToStaticMarkup(
      <ConflictResolver row={combinedRow} store={makeConflictStoreStub()} close={() => {}} />,
    );
    assert.match(combinedHtml, /<mark>PC<\/mark> text/);
    assert.match(combinedHtml, /<mark>Local<\/mark> text/);
    assert.match(combinedHtml, /data-testid="anki-conflict-tags-fieldset"/);

    // overlapping_tags without details.tags falls back cleanly without crashing
    const minimalTagRow: QueuedEvent = {
      ...row,
      conflict: { reason: 'overlapping_tags' },
    };
    const minimalHtml = renderToStaticMarkup(
      <ConflictResolver row={minimalTagRow} store={makeConflictStoreStub()} close={() => {}} />,
    );
    assert.match(minimalHtml, /تعارض في الوسوم/);
  });

  it('4. Legacy IO helpers handle qshape ordering, target fallback, and hiddenResourceFields', () => {
    // Inactive <rect class="shape"> appearing BEFORE <rect class="qshape"> without data-ordinal
    const qSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">' +
      '<rect class="shape" x="10" y="10" width="80" height="50" fill="#ffeba2"/>' +
      '<rect class="qshape" x="150" y="100" width="100" height="60" fill="#ff7e7e"/>' +
      '</svg>';
    const parsed = parseLegacyIoSvgMasks(qSvg);
    assert.ok(parsed);
    assert.equal(parsed.masks.length, 2);
    assert.equal(parsed.masks[0].ordinal, 2);
    assert.equal(parsed.masks[1].ordinal, 1);

    const legacyParsed = { masks: parsed.masks, occludeInactive: true, source: 'field' as const };
    // Even for card ordinal 2 (second card of a multi-card IO note), qshape fallback hits index 1 if exact matches none
    assert.deepEqual(computeIoTargetIndices(legacyParsed, 5, true), [1]);
    assert.deepEqual(computeIoTargetIndices(legacyParsed, 1, true), [1]);
    assert.deepEqual(computeIoTargetIndices(legacyParsed, 5, false), []);

    const resources = resolveLegacyIoResources(
      {
        Remarks: 'Median nerve',
        Sources: 'First Aid',
        'Extra 1': 'C5-T1',
        Footer: 'Card footer',
        Comments: '   ',
      },
      ['sources', 'FOOTER'],
    );
    assert.deepEqual(resources.map(r => r.name), ['Remarks', 'Extra 1']);
  });

  it('5. buildNoteConflictReplacement resolves tags-only, combined, and legacy field conflicts accurately', () => {
    const note = {
      noteId: 101,
      modelName: 'Cloze',
      mod: 9,
      tags: ['Alpha', 'PcTag'],
      fields: {
        Text: { value: 'Q', order: 0 },
        Extra: { value: 'PC Extra', order: 1 },
      },
    };
    const baseRow: QueuedEvent = {
      event: {
        id: 'orig-1',
        kind: 'note-edit',
        profileId: 'p'.repeat(64),
        collectionId: 'col-1',
        createdAt: '2026-12-28T00:00:00.000Z',
        noteId: 101,
        baseRevision: { note: 5 },
        fields: { Extra: 'Local Extra' },
        baseFields: { Extra: 'Base Extra' },
        tags: ['Alpha', 'LocalTag'],
        baseTags: ['Alpha', 'Shared'],
        media_refs: [],
      },
      status: 'conflict',
      conflict: {
        reason: 'overlapping_tags',
        details: {
          note,
          tags: { base: ['Alpha', 'Shared'], pc: ['Alpha', 'PcTag'], offline: ['Alpha', 'LocalTag'] },
        },
      },
    };

    // Tags-only conflict: local tags chosen
    const tagsOnlyRow: QueuedEvent = {
      ...baseRow,
      event: { ...baseRow.event, fields: {}, baseFields: {} } as QueuedEvent['event'],
    };
    const tagsOnlyKeepLocal = buildNoteConflictReplacement(
      tagsOnlyRow, 'col-1', [], true, () => 'rep-1', '2026-12-28T01:00:00.000Z',
    );
    assert.ok(tagsOnlyKeepLocal);
    assert.deepEqual(tagsOnlyKeepLocal.fields, {});
    assert.deepEqual(tagsOnlyKeepLocal.baseFields, {});
    assert.deepEqual(tagsOnlyKeepLocal.tags, ['Alpha', 'LocalTag']);
    assert.deepEqual(tagsOnlyKeepLocal.baseTags, ['Alpha', 'PcTag']);
    assert.equal(tagsOnlyKeepLocal.baseRevision.note, 9);

    // Tags-only conflict: PC tags kept
    assert.equal(
      buildNoteConflictReplacement(tagsOnlyRow, 'col-1', [], false, () => 'rep-2', '2026-12-28T01:00:00.000Z'),
      undefined,
    );

    // Combined conflict: field chosen, PC tags kept
    const fieldOnly = buildNoteConflictReplacement(
      baseRow, 'col-1', ['Extra'], false, () => 'rep-3', '2026-12-28T01:00:00.000Z',
    );
    assert.ok(fieldOnly);
    assert.deepEqual(fieldOnly.fields, { Extra: 'Local Extra' });
    assert.equal('tags' in fieldOnly, false);

    // Combined conflict: both field and local tags chosen
    const bothLocal = buildNoteConflictReplacement(
      baseRow, 'col-1', ['Extra'], true, () => 'rep-4', '2026-12-28T01:00:00.000Z',
    );
    assert.ok(bothLocal);
    assert.deepEqual(bothLocal.fields, { Extra: 'Local Extra' });
    assert.deepEqual(bothLocal.tags, ['Alpha', 'LocalTag']);
    assert.deepEqual(bothLocal.baseTags, ['Alpha', 'PcTag']);

    // Field-only conflict (useOfflineTags = undefined): preserves non-overlapping local tags
    const preserveTags = buildNoteConflictReplacement(
      baseRow, 'col-1', ['Extra'], undefined, () => 'rep-5', '2026-12-28T01:00:00.000Z',
    );
    assert.ok(preserveTags);
    assert.deepEqual(preserveTags.tags, ['Alpha', 'LocalTag']);
    assert.deepEqual(preserveTags.baseTags, ['Alpha', 'PcTag']);
  });
});
