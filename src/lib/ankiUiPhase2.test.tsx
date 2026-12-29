import { AnkiResourceTabs } from '../components/anki/AnkiResourceTabs.tsx';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnkiAddNoteModal } from '../components/AnkiAddNoteModal.tsx';
import { AnkiCardEditor, formatAttachmentMeta, partitionEditFields } from '../components/AnkiCardEditor.tsx';
import { readActiveFormats } from '../components/AnkiRichTextEditor.tsx';
import { AnkiDeckPicker } from '../components/AnkiDeckPicker.tsx';
import { AnkiImageLightbox } from '../components/AnkiImageLightbox.tsx';
import { AnkiIoEditor } from '../components/AnkiIoEditor.tsx';
import { isEditableTarget as isIoEditableTarget } from '../components/AnkiIoViewer.tsx';
import {
  AnkiRichCard,
  applyProgressiveClozeToggle,
  applySpeechVoice,
  createWordAudioController,
  markupFor,
  pickSpeechVoice,
  resolveSafeAmbossLightboxImage,
  type WordAudioElementLike,
} from '../components/AnkiRichCard.tsx';
import { maskBridgeUrl } from '../components/AnkiSettingsView.tsx';
import {
  AnkiRatingButtons,
  AnkiView,
  formatDryRunRatingToast,
  nextBridgeDraftAfterConnect,
  resetBridgeDraft,
  resolveUndoAction,
} from '../components/AnkiView.tsx';
import { TopBar } from '../components/TopBar.tsx';
import {
  DARK_THEME_COLOR,
  LIGHT_THEME_COLOR,
  applyResolvedTheme,
  parseStoredThemePreference,
  resolveThemePreference,
} from '../hooks/useThemeMode.ts';
import {
  ANKI_FRAME_CSP,
  ANKI_FRAME_POST_MODEL_OVERRIDE_CSS,
  buildPostBodySurfaceOverrideCss,
  createAnkiFrame,
  isNearBlackBackground,
  neutralizeNearBlackWrappers,
  sanitizeAnkiSurfaceBg,
} from './ankiFrame.ts';
import { isSafeAmbossMediaUrl } from './ankiAmboss.ts';
import { resolveEditorEscapeAction } from '../components/AnkiCardEditor.tsx';
import { ANKI_FLAGS, DEFAULT_ANKI_CONFIG, getAnkiFlagMeta, normalizeAnkiFlag, type AnkiReviewCard, type NoteEditEvent, type PcCard, type PcModel, type PcNote, type QueuedEvent, type RichAnkiCard } from '../types/anki.ts';
import type { useAnkiStore } from '../hooks/useAnkiStore.ts';
import {
  composeFieldHtml,
  editorValueToFieldText,
  fieldTextToEditorValue,
  isSafeComposedFieldEdit,
  splitFieldHtml,
} from './ankiFieldHtml.ts';
import { prepareAttachment, sha256 } from './ankiMedia.ts';
import { createPreviewState } from './ankiPreview.ts';
import { cardContent } from './ankiRender.ts';

// Small DOM fixture for exercising the editor's range handling in the Node suite.
interface FormatNode {
  nodeType: 1 | 3;
  tagName?: string;
  data?: string;
  childNodes: FormatNode[];
  parentNode: FormatNode | null;
  style: Partial<CSSStyleDeclaration>;
  isConnected: boolean;
  contains(other: FormatNode): boolean;
}

function makeFormatNode(tagOrText: string, children?: FormatNode[], style: Partial<CSSStyleDeclaration> = {}): FormatNode {
  const node: FormatNode = {
    nodeType: children ? 1 : 3,
    tagName: children ? tagOrText.toUpperCase() : undefined,
    data: children ? undefined : tagOrText,
    childNodes: children ?? [],
    parentNode: null,
    style,
    isConnected: true,
    contains(other: FormatNode): boolean {
      return other === node || node.childNodes.some(child => child.contains(other));
    },
  };
  for (const child of node.childNodes) child.parentNode = node;
  return node;
}

function readSelectionFormats(start: FormatNode, startOffset: number, end = start, endOffset = startOffset, root = start) {
  const texts = (node: FormatNode): FormatNode[] => node.nodeType === 3 ? [node] : node.childNodes.flatMap(texts);
  const textNodes = texts(root);
  const nodeLength = (node: FormatNode) => texts(node).reduce((length, text) => length + (text.data?.length ?? 0), 0);
  const position = (node: FormatNode): number => {
    const parent = node.parentNode;
    return parent ? position(parent) + parent.childNodes.slice(0, parent.childNodes.indexOf(node))
      .reduce((length, child) => length + nodeLength(child), 0) : 0;
  };
  const point = (node: FormatNode, offset: number) => position(node) + (node.nodeType === 3 ? offset
    : node.childNodes.slice(0, offset).reduce((length, child) => length + nodeLength(child), 0));
  const editor = Object.assign(root, { ownerDocument: {
    defaultView: { getComputedStyle: (node: FormatNode) => ({ textDecorationLine: '', ...node.style }) },
    createTreeWalker: (ancestor: FormatNode) => {
      const descendants = textNodes.filter(node => node !== ancestor && ancestor.contains(node));
      let index = 0;
      return { root: ancestor, nextNode: () => descendants[index++] ?? null };
    },
  } });
  const range = {
    startContainer: start, startOffset, endContainer: end, endOffset,
    commonAncestorContainer: start.contains(end) ? start : root,
    collapsed: start === end && startOffset === endOffset,
    intersectsNode: (node: FormatNode) => point(start, startOffset) < position(node) + nodeLength(node)
      && point(end, endOffset) > position(node),
  };
  const { bold, italic, underline } = readActiveFormats(editor as unknown as HTMLElement, range as unknown as Range);
  return { bold, italic, underline };
}

describe('Anki rich-text formatting selection state', () => {
  const all = { bold: true, italic: true, underline: true };
  const none = { bold: false, italic: false, underline: false };
  const orders = ['biu', 'bui', 'ibu', 'iub', 'ubi', 'uib'].map(order => [...order]);
  for (const tags of [...orders, ['strong', 'em', 'u'], ['span', 'span', 'span']]) {
    it(`reads every nested format at the outer ${tags.join('/')} boundary`, () => {
      const styles = tags[0] === 'span' ? [{ fontWeight: '700' }, { fontStyle: 'italic' }, { textDecoration: 'underline' }] : [];
      const text = makeFormatNode('sample');
      const outer = tags.reduceRight((node, tag, index) => makeFormatNode(tag, [node], styles[index]), text);
      const root = makeFormatNode('div', [outer]);
      assert.deepEqual(readSelectionFormats(outer, 0, outer, 1, root), all);
    });
  }

  it('uses nested insertion formatting at a text caret, element boundary, and end of the editor', () => {
    const text = makeFormatNode('sample');
    const underline = makeFormatNode('u', [text]);
    const bold = makeFormatNode('b', [makeFormatNode('i', [underline])]);
    const root = makeFormatNode('div', [bold]);
    assert.deepEqual(readSelectionFormats(text, 0, text, 0, root), all);
    assert.deepEqual(readSelectionFormats(bold, 0, bold, 0, root), all);
    assert.deepEqual(readSelectionFormats(root, 1, root, 1, root), all);
  });

  it('reports only formats shared by the entire selected text despite partial browser state', t => {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { queryCommandState: () => true } });
    t.after(() => { Reflect.deleteProperty(globalThis, 'document'); });
    const one = makeFormatNode('one');
    const two = makeFormatNode(' two');
    const bold = makeFormatNode('b', [makeFormatNode('i', [one]), two]);
    const root = makeFormatNode('div', [bold]);
    assert.deepEqual(readSelectionFormats(one, 0, two, 4, root), { ...none, bold: true });
    assert.deepEqual(readSelectionFormats(one, 0, two, 1, root), { ...none, bold: true, italic: true });
  });

  it('ignores empty and whitespace-only text between fully formatted segments', () => {
    const segment = (text: string) => makeFormatNode('u', [makeFormatNode('i', [makeFormatNode('b', [makeFormatNode(text)])])]);
    const root = makeFormatNode('div', [segment('one'), makeFormatNode(''), makeFormatNode(' \n '), segment('two')]);
    assert.deepEqual(readSelectionFormats(root, 0, root, 4), all);
  });

  it('reports no formats for plain text even when browser command state is stale', t => {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { queryCommandState: () => true } });
    t.after(() => { Reflect.deleteProperty(globalThis, 'document'); });
    const text = makeFormatNode('plain');
    const root = makeFormatNode('div', [text]);
    assert.deepEqual(readSelectionFormats(root, 0, root, 1), none);
    assert.deepEqual(readSelectionFormats(text, 1, text, 1, root), none);
  });
});

function makeWordCard(overrides: Partial<RichAnkiCard> = {}): RichAnkiCard {
  return {
    mode: 'word',
    css: '.sentence { text-transform: uppercase; }',
    question: '',
    answer: '',
    ordinal: 1,
    oneByOne: false,
    fields: {
      Word: 'lavatory',
      Sentence: 'LAVATORY',
      Game: 'Oxygen Not Included',
      Phonetic: '/ˈlæv.ə.tɔːr.i/',
      Audio: '',
      Meaning: 'مرحاض / دورة مياه',
      Picture: '',
      ...overrides.fields,
    },
    ...overrides,
  };
}

function makeMockStore(overrides: Partial<ReturnType<typeof useAnkiStore>> = {}): ReturnType<typeof useAnkiStore> {
  const preview = createPreviewState();
  const sampleCard: AnkiReviewCard = {
    cardId: 900001,
    noteId: 800001,
    deckName: 'AnKing Step Deck',
    specialty: 'Medicine',
    tags: [],
    lapses: 0,
    kind: 'cloze',
    prompt: 'Sample prompt',
    answer: 'Sample answer',
    flag: 0,
    flagged: false,
    linkedLectureId: null,
    baseRevision: { card: 1, note: 1 },
    previousReviewId: null,
    rich: makeWordCard(),
  };

  return {
    config: { ...DEFAULT_ANKI_CONFIG, rememberBridgeToken: true, showRatingIntervals: true },
    snapshot: {
      status: 'idle',
      isLiveConnected: false,
      lastSyncedAt: null,
      lastError: null,
      reviewedToday: 5,
      streakDays: 3,
      decks: [
        { deckName: 'AnKing Step Deck', specialty: 'Medicine', dueCards: 1, totalCards: 10 },
        { deckName: 'Game English', specialty: 'Language', dueCards: 1, totalCards: 4 },
      ],
      dueCards: [sampleCard],
    },
    profiles: preview.profiles,
    profileId: preview.profiles[0].profileId,
    collectionId: preview.profiles[0].collectionId,
    settings: { deck: '', subdecks: true, horizon: 'whole' },
    reviewCards: [sampleCard],
    newNoteModels: [],
    noteDecks: [],
    listing: undefined,
    hasSavedToken: false,
    bridgeNotice: '',
    progress: undefined,
    mediaUsage: { files: 0, bytes: 0 },
    mediaMessage: '',
    queue: { pending: 0, backedUp: 0 },
    profileQueue: [],
    online: true,
    driveConnected: false,
    driveReady: false,
    driveLoading: false,
    driveConnecting: false,
    driveBusy: false,
    driveError: '',
    previewMode: false,
    previewNotice: '',
    dryRunMode: false,
    dryRunNotice: '',
    readCardMedia: async () => undefined,
    getRatingIntervals: () => ({ 1: '<10 د', 2: '<15 د', 3: '1 ي', 4: '4 ي' }),
    updateConfig: async () => {},
    updateSettings: async () => {},
    updateDeckSpecialty: async () => {},
    selectProfile: async () => {},
    connectBridge: async () => true,
    reconnectBridge: async () => true,
    forgetBridgeToken: async () => {},
    disconnectBridge: () => {},
    syncWithAnkiDesktop: async () => true,
    syncChanges: async () => true,
    triggerDriveIngest: async () => true,
    clearLibraryMedia: async () => {},
    prepareDrive: async () => {},
    connectDrive: async () => {},
    disconnectDrive: () => {},
    backup: async () => {},
    exportPending: async () => {},
    resolveConflict: async () => {},
    answerCard: async () => {},
    undoReview: async () => {},
    setCardFlag: async () => {},
    toggleFlagCard: async () => {},
    linkCardToLecture: async () => {},
    editCard: async () => {},
    editIoNote: async () => {},
    createNote: async () => {},
    createIoNote: async () => {},
    enterPreviewMode: async () => {},
    exitPreviewMode: () => {},
    triggerPreviewConflict: () => undefined,
    enterDryRunMode: () => {},
    exitDryRunMode: () => {},
    clearDryRunNotice: () => {},
    ...overrides,
  } as unknown as ReturnType<typeof useAnkiStore>;
}

describe('Phase 2 Anki UI components', () => {
  it('renders Word card with symmetric 3-column audio header and removes old TTS button', () => {
    const htmlFront = renderToStaticMarkup(
      <AnkiRichCard
        card={makeWordCard()}
        revealed={false}
        media={async () => undefined}
        dark={false}
        onReady={() => {}}
      />,
    );
    assert.match(htmlFront, /data-testid="anki-word-header"/);
    assert.match(htmlFront, /anki-word-header/);
    assert.match(htmlFront, /dir="ltr"/);
    assert.match(htmlFront, /data-testid="anki-word-audio-btn"/);
    assert.match(htmlFront, /aria-label="نطق الكلمة"/);
    assert.match(htmlFront, /data-testid="anki-word-title"[^>]*>lavatory</);
    assert.match(htmlFront, /aria-hidden="true"/);
    assert.doesNotMatch(htmlFront, /نطق الكلمة على الجهاز/);

    const htmlRevealed = renderToStaticMarkup(
      <AnkiRichCard
        card={makeWordCard()}
        revealed
        media={async () => undefined}
        dark={true}
        onReady={() => {}}
      />,
    );
    assert.match(htmlRevealed, /data-testid="anki-word-header"/);
    assert.match(htmlRevealed, /data-testid="anki-word-audio-btn"/);
    assert.doesNotMatch(htmlRevealed, /نطق الكلمة على الجهاز/);
    // Content-hugging vertical stack layout: no horizontal side-column split or forced full-height stretching
    assert.doesNotMatch(htmlRevealed, /lg:h-full/);
    assert.doesNotMatch(htmlRevealed, /lg:grid-cols-\[minmax\(0,3fr\)_minmax\(0,2fr\)\]/);
    assert.match(htmlRevealed, /data-anki-layout="vertical"/);
  });

  it('renders AnkiImageLightbox dialog with zoom controls and close button', () => {
    assert.equal(renderToStaticMarkup(<AnkiImageLightbox image={null} onClose={() => {}} />), '');

    const html = renderToStaticMarkup(
      <AnkiImageLightbox image={{ src: 'blob:test-image', alt: 'Renal diagram' }} onClose={() => {}} />,
    );
    assert.match(html, /<dialog[^>]*data-testid="anki-image-lightbox"/);
    assert.match(html, /data-testid="anki-lightbox-zoom-out"/);
    assert.match(html, /data-testid="anki-lightbox-zoom-reset"/);
    assert.match(html, /data-testid="anki-lightbox-zoom-in"/);
    assert.match(html, /100%/);
    assert.match(html, /data-testid="anki-lightbox-close"/);
    assert.match(html, /src="blob:test-image"/);
    assert.match(html, /alt="Renal diagram"/);
    assert.match(html, /max-h-\[85vh\]/);
    assert.match(html, /max-w-\[95vw\]/);
  });

  it('renders the Eqaa study frame with a rim, one card scroller, and a dock', () => {
    const html = renderToStaticMarkup(
      <AnkiView
        initialSubTab="review"
        store={makeMockStore({
          newNoteModels: [{ id: 1, name: 'Basic', fields: ['Front', 'Back'], templates: {}, css: '' }],
          noteDecks: [{ id: 10, name: 'Medicine::Cardiology', config: {}, stats: {} }],
        })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(html, /data-testid="anki-progress-strip"/);
    assert.match(html, /5 من 100 اليوم/);
    assert.match(html, /class="eq-anki-frame"/);
    assert.match(html, /class="eq-anki-prog-line" role="progressbar"[^>]*aria-valuenow="5"/);
    // DailyCard is no longer rendered inside AnkiView Review tab
    assert.doesNotMatch(html, /data-testid="anki-daily-card"/);
    assert.match(html, /data-testid="anki-review-bar"/);
    assert.match(html, /data-testid="anki-deck-picker-trigger"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
    assert.match(html, /data-testid="anki-deck-picker-due-pill"[^>]*>1 مستحقة</);
    assert.match(html, /كل المجموعات/);
    assert.doesNotMatch(html, /data-testid="anki-deck-select"/);
    // Dry-run toggle moved OUT of the main review toolbar (lives inside the closed filter popover)
    assert.doesNotMatch(html, /data-testid="anki-dry-run-toggle-btn"/);
    assert.match(html, /data-testid="anki-filter-btn"[^>]*aria-expanded="false"/);
    // Filter & deck popovers start closed
    assert.doesNotMatch(html, /data-testid="anki-filter-popover"/);
    assert.doesNotMatch(html, /data-testid="anki-deck-picker-popover"/);
    // Add Note stays in the rim; Undo and Flag live together in the dock.
    const header = html.slice(html.indexOf('data-testid="anki-review-bar"'), html.indexOf('</header>'));
    const dock = html.slice(html.indexOf('data-testid="anki-review-dock"'));
    assert.match(header, /data-testid="anki-open-add-note-btn"/);
    assert.match(dock, /data-testid="anki-flag-btn"/);
    assert.match(html, /data-testid="anki-open-add-note-btn"/);
    assert.match(html, /<kbd[^>]*>A<\/kbd>/);
    assert.match(html, /data-testid="anki-undo-review"[^>]*disabled/);
    assert.match(html, /<kbd[^>]*>Z<\/kbd>/);
    const filterSource = readFileSync(resolve('src/components/anki/AnkiFilterPopover.tsx'), 'utf8');
    assert.match(filterSource, /href="anki:\/\/"[^>]*data-testid="anki-open-mobile-link"/);
    assert.match(filterSource, /formatLastSyncedArabic\(store.snapshot.lastSyncedAt\)/);
    assert.match(filterSource, /data-testid="anki-remaining-count"[^>]*>المتبقي \{remaining\}/);
    // Skip button moved to card header (appears once total)
    assert.equal((html.match(/data-testid="anki-skip-card"/g) ?? []).length, 1);
    assert.match(html, /data-testid="anki-skip-card"[^>]*title="S"/);
    // Show Answer has Space kbd hint
    assert.match(html, /data-testid="anki-show-answer-btn"/);
    assert.match(html, /Space/);
    assert.equal((html.match(/data-testid="anki-card-scroll"/g) ?? []).length, 1);
    assert.ok(html.indexOf('data-testid="anki-card-scroll"') < html.indexOf('data-testid="anki-review-dock"'));
  });

  it('renders LTR resource pills with media indicators and no open panel by default', () => {
    const html = renderToStaticMarkup(<AnkiResourceTabs resources={[
      { id: 'notes', name: 'Lecture Notes', html: '<p>Notes</p>', hasMedia: false },
      { id: 'custom-atlas', name: 'Atlas', html: '<img src="atlas.png">', hasMedia: true },
    ]} renderFrame={() => <iframe sandbox="allow-same-origin" title="Resource" />} />);
    assert.match(html, /class="eq-anki-resource-row" dir="ltr"/);
    assert.match(html, /data-testid="anki-resource-tab-notes"/);
    assert.match(html, /data-testid="anki-resource-tab-custom-atlas"[^>]*>[\s\S]*aria-label="وسائط"/);
    assert.doesNotMatch(html, /anki-resource-reading-panel|<iframe/);
  });

  it('renders AnkiDeckPicker trigger with selected deck leaf name and due pill styling', () => {
    const dueHtml = renderToStaticMarkup(
      <AnkiDeckPicker
        value="AnKing::Medicine::Cardiology"
        onChange={() => {}}
        decks={[
          { deckName: 'AnKing::Medicine::Cardiology', dueCount: 4 },
          { deckName: 'AnKing::Surgery', dueCount: 0 },
        ]}
        totalDueCount={4}
      />,
    );
    assert.match(dueHtml, /data-testid="anki-deck-picker-trigger"/);
    assert.match(dueHtml, /Cardiology/);
    assert.match(dueHtml, /eq-anki-due-pill-active[^>]*>4 مستحقة</);

    const emptyHtml = renderToStaticMarkup(
      <AnkiDeckPicker
        value="AnKing::Surgery"
        onChange={() => {}}
        decks={[
          { deckName: 'AnKing::Medicine::Cardiology', dueCount: 4 },
          { deckName: 'AnKing::Surgery', dueCount: 0 },
        ]}
        totalDueCount={4}
      />,
    );
    assert.match(emptyHtml, /Surgery/);
    assert.match(emptyHtml, /eq-anki-due-pill-muted[^>]*>0 مستحقة</);
  });

  it('renders AnkiAddNoteModal with standard fields and Image Occlusion editor branch', () => {
    assert.equal(
      renderToStaticMarkup(
        <AnkiAddNoteModal
          open={false}
          onClose={() => {}}
          store={makeMockStore()}
          run={() => {}}
        />,
      ),
      '',
    );

    const basicHtml = renderToStaticMarkup(
      <AnkiAddNoteModal
        open
        onClose={() => {}}
        store={makeMockStore({
          newNoteModels: [{ id: 1, name: 'Basic', fields: ['Front', 'Back'], templates: {}, css: '' }],
          noteDecks: [{ id: 10, name: 'Medicine::Cardiology', config: {}, stats: {} }],
        })}
        run={() => {}}
      />,
    );
    assert.match(basicHtml, /<dialog[^>]*data-testid="anki-add-note-modal"[^>]*aria-labelledby="anki-add-note-title"/);
    assert.match(basicHtml, /إضافة ملاحظة جديدة/);
    assert.match(basicHtml, /<button[^>]*data-testid="anki-new-note-deck-picker-trigger"/);
    assert.match(basicHtml, /data-testid="anki-new-note-model"/);
    assert.match(basicHtml, /data-testid="anki-new-note"/);
    assert.match(basicHtml, /name="Front"/);
    assert.match(basicHtml, /name="Back"/);
    assert.match(basicHtml, /data-testid="anki-add-note-cancel-btn"/);
    assert.match(basicHtml, /data-testid="anki-add-note-submit-btn"/);

    const ioHtml = renderToStaticMarkup(
      <AnkiAddNoteModal
        open
        onClose={() => {}}
        store={makeMockStore({
          newNoteModels: [{ id: 2, name: 'Image Occlusion', fields: ['Occlusion', 'Image', 'Header'], templates: {}, css: '' }],
          noteDecks: [{ id: 10, name: 'Anatomy', config: {}, stats: {} }],
        })}
        run={() => {}}
      />,
    );
    assert.match(ioHtml, /data-testid="anki-add-note-modal"/);
    assert.match(ioHtml, /data-testid="anki-new-io-note"/);
  });

  it('renders semantic 4-column rating buttons with intervals and <kbd> 1-4 hints', () => {
    const html = renderToStaticMarkup(
      <AnkiRatingButtons
        intervals={{ 1: '<10 د', 2: '<15 د', 3: '1 ي', 4: '4 ي' }}
        onRate={() => {}}
      />,
    );
    assert.match(html, /class="eq-anki-ratings"/);
    for (const ease of [1, 2, 3, 4] as const) {
      assert.match(html, new RegExp(`data-testid="anki-rate-${ease}"`));
      assert.match(html, new RegExp('eq-anki-notch-btn eq-anki-notch-' + ease));
      assert.match(html, new RegExp(`data-testid="anki-rate-interval-${ease}"`));
      assert.match(html, new RegExp(`<kbd[^>]*>${ease}</kbd>`));
    }
  });

  it('renders Airy Settings shell with sidebar section switching, masked endpoint, saved-token pill, and conflicts', () => {
    const mockListing = {
      profileId: 'p1',
      profileName: 'User 1',
      collectionId: 'c1',
      syncWriteEnabled: true,
      summary: { activeCards: 502, suspendedCards: 35057, totalCards: 35559 },
      drivePoller: {
        enabled: true,
        running: true,
        intervalSeconds: 120,
        lastIngestAt: null,
        lastSuccessAt: null,
        lastError: null,
        archivedBatches: 4,
        heldBatches: 1,
      },
      decks: [{ id: 1, name: 'AnKing Step Deck', activeCount: 502, suspendedCount: 35057, totalCount: 35559 }],
    };

    // Default 'pc' section
    const pcHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        store={makeMockStore({ hasSavedToken: true, listing: mockListing })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(pcHtml, /class="eq-anki-settings anki-settings-shell"/);
    assert.match(pcHtml, /data-testid="anki-saved-token-indicator"[^>]*anki-status-pill-ok/);
    assert.match(pcHtml, /data-testid="anki-settings-shell"/);
    assert.match(pcHtml, /data-testid="anki-settings-nav"/);
    assert.match(pcHtml, /data-testid="anki-settings-section-pc"/);
    assert.doesNotMatch(pcHtml, /data-testid="anki-settings-section-drive"/);
    assert.doesNotMatch(pcHtml, /data-testid="anki-settings-section-prefs"/);
    assert.doesNotMatch(pcHtml, /data-testid="anki-settings-section-dev"/);
    assert.match(pcHtml, /data-testid="anki-saved-token-indicator"/);
    assert.match(pcHtml, /متصل • الرمز محفوظ/);
    assert.match(pcHtml, /data-testid="anki-endpoint-reveal-btn"[^>]*aria-pressed="false"/);
    assert.match(pcHtml, /data-testid="anki-endpoint-copy-btn"/);
    // Endpoint is masked by default (does not expose full hostname)
    assert.doesNotMatch(pcHtml, /desktop-omrjqs4\.tail0fc5bf\.ts\.net/);
    assert.match(pcHtml, /des••••s4\.tail0fc5bf\.ts\.net:9443/);
    assert.match(pcHtml, /data-testid="anki-change-token-btn"/);
    assert.match(pcHtml, /data-testid="anki-forget-token-btn"/);
    // Password field collapsed until user chooses "تغيير الرمز"
    assert.doesNotMatch(pcHtml, /data-testid="anki-bridge-key-input"/);
    // Live active/suspended/total stat tiles
    assert.match(pcHtml, /502/);
    assert.match(pcHtml, /35,057/);
    assert.match(pcHtml, /35,559/);

    // Drive section with empty conflicts
    const driveHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        initialSettingsSection="drive"
        store={makeMockStore({ hasSavedToken: true, listing: mockListing })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(driveHtml, /data-testid="anki-settings-section-drive"/);
    assert.doesNotMatch(driveHtml, /data-testid="anki-settings-section-pc"/);
    assert.match(driveHtml, /data-testid="anki-browser-drive-status"/);
    assert.match(driveHtml, /رفع المتصفح: غير متصل/);
    assert.match(driveHtml, /data-testid="anki-drive-poller-status"/);
    assert.match(driveHtml, /دمج الحاسوب التلقائي: نشط/);
    assert.match(driveHtml, /data-testid="anki-drive-connect-btn"/);
    assert.doesNotMatch(driveHtml, /data-testid="anki-drive-connect-btn"[^>]*disabled=""/);
    assert.match(driveHtml, /تعارضات المزامنة \(0\)/);
    assert.match(driveHtml, /لا توجد تعارضات/);

    // Drive section with active conflict row
    const conflictRow: QueuedEvent = {
      event: {
        id: 'evt-conflict-1',
        profileId: 'p1',
        kind: 'note-edit',
        noteId: 123,
        baseRevision: { note: 1 },
        fields: { Front: 'local' },
        createdAt: new Date().toISOString(),
        media_refs: [],
      },
      status: 'conflict',
      conflict: {
        reason: 'overlapping_fields',
        details: { fields: { Front: { base: 'orig', pc: 'pc-val', offline: 'local' } } },
      },
    };
    const conflictHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        initialSettingsSection="drive"
        store={makeMockStore({ profileQueue: [conflictRow] })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(conflictHtml, /تعارضات المزامنة \(1\)/);
    assert.match(conflictHtml, /تعديلان على الحقل نفسه/);
    assert.match(conflictHtml, /عرض التعارض/);

    // Prefs section
    const prefsHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        initialSettingsSection="prefs"
        store={makeMockStore()}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(prefsHtml, /data-testid="anki-settings-section-prefs"/);
    assert.match(prefsHtml, /data-testid="anki-show-rating-intervals-toggle"/);
    assert.match(prefsHtml, /الانتقال إلى المحاضرات/);

    // Dev section
    const devHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        initialSettingsSection="dev"
        store={makeMockStore()}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(devHtml, /data-testid="anki-settings-section-dev"/);
    assert.match(devHtml, /data-testid="anki-preview-settings-card"/);
    assert.match(devHtml, /data-testid="anki-preview-enable-btn"/);

    // All sections stacked
    const allHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        initialSettingsSection="all"
        store={makeMockStore({ hasSavedToken: false, previewMode: true })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(allHtml, /data-testid="anki-settings-section-pc"/);
    assert.match(allHtml, /data-testid="anki-settings-section-drive"/);
    assert.match(allHtml, /data-testid="anki-settings-section-prefs"/);
    assert.match(allHtml, /data-testid="anki-settings-section-dev"/);
    assert.match(allHtml, /data-testid="anki-preview-settings-exit-btn"/);
  });

  it('TopBar omits theme switch (lives in Settings) and pure Focus Mode hides entire header bar', () => {
    const normalHtml = renderToStaticMarkup(
      <TopBar
        activeView="anki"
        onSelectView={() => {}}
        onOpenNewHabit={() => {}}
        ankiDueCount={12}
        theme="light"
        themePreference="system"
        onSelectTheme={() => {}}
        focusMode={false}
        onToggleFocusMode={() => {}}
      />,
    );
    assert.match(normalHtml, /aria-label="التنقل الرئيسي"/);
    assert.match(normalHtml, /<nav class="eq-nav eq-mobile-nav" aria-label="التنقل الرئيسي">/);
    assert.equal((normalHtml.match(/<nav /g) ?? []).length, 1);
    assert.match(normalHtml, /aria-label="إضافة عادة جديدة"/);
    assert.match(normalHtml, /data-testid="topbar-anki-due-badge"[^>]*>12</);
    assert.match(normalHtml, /data-testid="topbar-focus-toggle"[^>]*aria-pressed="false"/);
    assert.doesNotMatch(normalHtml, /data-testid="topbar-theme-switch"/);

    const focusedHtml = renderToStaticMarkup(
      <TopBar
        activeView="anki"
        onSelectView={() => {}}
        onOpenNewHabit={() => {}}
        ankiDueCount={12}
        theme="dark"
        themePreference="dark"
        onSelectTheme={() => {}}
        focusMode
        onToggleFocusMode={() => {}}
      />,
    );
    assert.equal(focusedHtml, '');
  });

  it('maskBridgeUrl masks hostnames safely across tailnet, IP, and invalid inputs', () => {
    assert.equal(
      maskBridgeUrl('https://desktop-abc.tailnet.ts.net:9443'),
      'https://des••••bc.tailnet.ts.net:9443',
    );
    assert.equal(maskBridgeUrl('http://127.0.0.1:18766'), 'http://127.•••.•••.1:18766');
    assert.equal(maskBridgeUrl(''), '');
    assert.equal(maskBridgeUrl('   '), '');
    assert.equal(maskBridgeUrl('not a url'), 'no••••rl');
    assert.equal(maskBridgeUrl('abc'), '••••');
    assert.equal(
      maskBridgeUrl('https://user:secret@desktop-abc.tailnet.ts.net:9443/v1'),
      'https://des••••bc.tailnet.ts.net:9443/v1',
    );
    const schemeless = maskBridgeUrl('user:pass@bad-host:9443');
    assert.doesNotMatch(schemeless, /pass/);
    assert.doesNotMatch(schemeless, /bad-host/);
    assert.equal(schemeless, '••••');
    const jsScheme = maskBridgeUrl('javascript:alert(1)');
    assert.doesNotMatch(jsScheme, /alert/);
    assert.equal(jsScheme, '••••');
  });

  it('B2: Add Note labels the deck picker and disables submit in dry-run mode', () => {
    const html = renderToStaticMarkup(
      <AnkiAddNoteModal
        open
        onClose={() => {}}
        store={makeMockStore({
          dryRunMode: true,
          newNoteModels: [{ id: 1, name: 'Basic', fields: ['Front', 'Back'], templates: {}, css: '' }],
          noteDecks: [{ id: 10, name: 'Medicine::Cardiology', config: {}, stats: {} }],
        })}
        run={() => {}}
      />,
    );
    assert.match(html, /data-testid="anki-new-note-deck-picker-trigger"[^>]*title="Medicine::Cardiology"/);
    assert.match(html, /dir="auto">Cardiology<\/span>/);
    assert.match(html, /data-testid="anki-add-note-dry-run-notice"/);
    assert.match(html, /disabled=""[^>]*data-testid="anki-add-note-submit-btn"/);
  });

  it('Phase 3A #9: Add Note opens a native modal and allows nested overlays to consume Escape', () => {
    const modal = readFileSync(resolve('src/components/AnkiAddNoteModal.tsx'), 'utf8');
    const native = readFileSync(resolve('src/components/ui/NativeModal.tsx'), 'utf8');
    const floating = readFileSync(resolve('src/components/ui/FloatingPopover.tsx'), 'utf8');
    assert.match(modal, /<NativeModal/);
    assert.doesNotMatch(modal, /addEventListener\('keydown'/);
    assert.match(native, /element\.showModal\(\)/);
    assert.match(native, /createPortal\(content, document\.body\)/);
    assert.match(native, /acquireBodyScrollLock\(\)/);
    assert.match(native, /onCancel=.*[\s\S]*event\.target !== event\.currentTarget \|\| event\.defaultPrevented/);
    assert.match(floating, /if \(dialog !== targetDialog\) return;\s*dismissOnEscape\(event/);
    assert.match(floating, /dialog\?\.addEventListener\('cancel', cancel, true\)/);
  });

  it('Phase 3A #7: Add Note uses real deck IDs and preserves the selection independently of the model', () => {
    const modal = readFileSync(resolve('src/components/AnkiAddNoteModal.tsx'), 'utf8');
    const picker = readFileSync(resolve('src/components/AnkiDeckPicker.tsx'), 'utf8');
    assert.match(modal, /store\.noteDecks\.map\(\(\{ id, name \}\)/);
    assert.match(modal, /normalizeDeckPath\(name\)/);
    assert.match(modal, /find\(deck => deck\.id === deckId\)/);
    assert.match(modal, /showAll=\{false\}[\s\S]*canSelectDeck=\{path => deckIdsByPath\.has\(path\)\}/);
    assert.match(modal, /const id = deckIdsByPath\.get\(path\);\s*if \(id === undefined\) return;[\s\S]*setDeckId\(id\)/);
    assert.match(modal, /setFormError\(''\);\s*\}, \[modelId\]\);/);
    assert.match(picker, /!selectable \? \([\s\S]*aria-expanded=\{isExpanded\}[\s\S]*selectable && <button\s+type="button"\s+role="option"/);
    assert.match(picker, /showAll && <button[\s\S]*testIdPrefix\}-option-all/);
    assert.match(picker, /!window\.matchMedia\('\(pointer: coarse\)'\)\.matches/);
  });

  it('B3: AnkiIoViewer keyboard guard suppresses shortcuts when any [role="dialog"] is open', () => {
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    let lastSelector = '';
    try {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: {
          querySelector: (selector: string) => {
            lastSelector = selector;
            return selector.includes('[role="dialog"]') ? ({} as Element) : null;
          },
        },
      });
      assert.equal(isIoEditableTarget(null), true);
      assert.match(lastSelector, /\[role="dialog"\]/);

      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: { querySelector: () => null },
      });
      assert.equal(isIoEditableTarget(null), false);
    } finally {
      if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument);
      else Reflect.deleteProperty(globalThis, 'document');
    }
  });

  it('B3: omits fields.Audio and [sound:...] from revealed Word card sideHtml', () => {
    const cardWithAudio = makeWordCard({
      fields: {
        Word: 'stethoscope',
        Sentence: 'Listen to breath sounds',
        Game: 'Clinic',
        Phonetic: '/ˈsteθ.ə.skoʊp/',
        Audio: '<audio controls src="word.mp3"></audio>[sound:word.mp3]',
        Meaning: 'سماعة طبية',
        Picture: '<img src="steth.png">',
      },
    });
    const revealedMarkup = markupFor(cardWithAudio, true);
    assert.ok(revealedMarkup);
    assert.doesNotMatch(revealedMarkup.sideHtml, /\[sound:/);
    assert.doesNotMatch(revealedMarkup.sideHtml, /<audio/i);
    assert.doesNotMatch(revealedMarkup.sideHtml, /class="audio"/);
    assert.match(revealedMarkup.sideHtml, /\/ˈsteθ\.ə\.skoʊp\//);
    assert.match(revealedMarkup.sideHtml, /سماعة طبية/);
    assert.match(revealedMarkup.sideHtml, /steth\.png/);
  });

  it('B4: Word audio controller prevents double-tap races, leaks, and duplicate TTS fallback', async () => {
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const events: string[] = [];
    let urlCounter = 0;
    let mediaCalls = 0;
    let playCalls = 0;
    let speakCalls = 0;
    let pendingMediaResolve!: (blob: Blob | undefined) => void;
    let shouldRejectPlay = false;
    let triggerErrorOnPlay = false;
    let pendingPlayResolve: (() => void) | undefined;

    const controller = createWordAudioController({
      media: () => {
        mediaCalls++;
        return new Promise<Blob | undefined>(resolve => {
          pendingMediaResolve = resolve;
        });
      },
      createObjectUrl: () => {
        const url = `blob:word-${++urlCounter}`;
        createdUrls.push(url);
        return url;
      },
      revokeObjectUrl: url => {
        revokedUrls.push(url);
        events.push(`revoke:${url}`);
      },
      createAudio: url => {
        let onError: (() => void) | null = null;
        const player: WordAudioElementLike = {
          setEnded: () => {},
          setError: handler => { onError = handler; },
          pause: () => events.push(`pause:${url}`),
          play: () => {
            playCalls++;
            if (triggerErrorOnPlay) {
              onError?.();
            }
            if (shouldRejectPlay) {
              return Promise.reject(new Error('Autoplay blocked'));
            }
            return new Promise<void>(resolve => {
              pendingPlayResolve = resolve;
            });
          },
        };
        return player;
      },
      speak: () => {
        speakCalls++;
        events.push('speak');
        return true;
      },
      cancelSpeech: () => events.push('cancelSpeech'),
      onPlayingChange: playing => events.push(`playing:${playing}`),
    });

    // (a) Rapid double-tap while media() is pending cancels cleanly with zero blob URLs or parallel fetches.
    const firstTap = controller.play('word.mp3');
    await controller.play('word.mp3');
    assert.equal(mediaCalls, 1);
    pendingMediaResolve(new Blob(['audio'], { type: 'audio/mpeg' }));
    await firstTap;
    assert.equal(createdUrls.length, 0);
    assert.equal(revokedUrls.length, 0);
    assert.equal(playCalls, 0);
    assert.equal(speakCalls, 0);

    // (b) player.play() rejection pauses and revokes blob URL BEFORE TTS fallback; onerror + reject speaks once.
    events.length = 0;
    shouldRejectPlay = true;
    triggerErrorOnPlay = true;
    const rejectedTap = controller.play('word.mp3');
    pendingMediaResolve(new Blob(['audio'], { type: 'audio/mpeg' }));
    await rejectedTap;
    assert.equal(createdUrls.length, 1);
    assert.deepEqual(revokedUrls, [createdUrls[0]]);
    assert.equal(speakCalls, 1);
    assert.ok(events.indexOf(`pause:${createdUrls[0]}`) < events.indexOf('speak'));
    assert.ok(events.indexOf(`revoke:${createdUrls[0]}`) < events.indexOf('speak'));

    // (c) Stopping while player.play() is pending prevents TTS fallback when play() later rejects.
    events.length = 0;
    speakCalls = 0;
    shouldRejectPlay = false;
    triggerErrorOnPlay = false;
    const stoppedTap = controller.play('word.mp3');
    pendingMediaResolve(new Blob(['audio'], { type: 'audio/mpeg' }));
    await Promise.resolve();
    controller.stop();
    pendingPlayResolve?.();
    await stoppedTap;
    assert.deepEqual(revokedUrls, createdUrls);
    assert.equal(speakCalls, 0);
    controller.dispose();
  });

  it('N1: Arabic word does not force an English TTS voice', () => {
    const englishOnly = [{ lang: 'en-US', localService: true }];
    assert.equal(pickSpeechVoice(englishOnly, true), undefined);
    const arUtterance = { voice: null as { lang: string; localService: boolean } | null, lang: '' };
    applySpeechVoice(arUtterance, englishOnly, true);
    assert.equal(arUtterance.voice, null);
    assert.equal(arUtterance.lang, 'ar');

    const mixed = [
      { lang: 'en-US', localService: true },
      { lang: 'ar-SA', localService: true },
    ];
    assert.equal(pickSpeechVoice(mixed, true)?.lang, 'ar-SA');
    assert.equal(pickSpeechVoice(mixed, false)?.lang, 'en-US');
  });

  it('B5: BridgeSettings draft helpers keep form open on failure and reset editedUrl on success or cancel', () => {
    const draft = { editedUrl: 'https://bad.bridge.test:9443', token: 'secret', editingToken: true };
    const failed = nextBridgeDraftAfterConnect(draft, false);
    assert.equal(failed.editingToken, true);
    assert.equal(failed.editedUrl, 'https://bad.bridge.test:9443');

    const succeeded = nextBridgeDraftAfterConnect(draft, true);
    assert.equal(succeeded.editingToken, false);
    assert.equal(succeeded.editedUrl, undefined);

    const canceled = resetBridgeDraft();
    assert.equal(canceled.editingToken, false);
    assert.equal(canceled.editedUrl, undefined);
    assert.equal(canceled.token, '');
  });

  it('N2 & N3: dry-run banner stays visible with exit button and dryRunNotice shows on Settings tab', () => {
    const reviewHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="review"
        store={makeMockStore({ dryRunMode: true, dryRunNotice: 'وضع التجربة نشط — لن يتم حفظ التعديلات.' })}
        lectures={[]}
        theme="dark"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(reviewHtml, /data-testid="anki-dry-run-banner"/);
    assert.match(reviewHtml, /وضع التجربة نشط — التقييمات لا تُحفظ في جدولة أنكي أو هدفك اليومي\./);
    assert.match(reviewHtml, /data-testid="anki-dry-run-exit-btn"[^>]*>خروج</);
    assert.match(reviewHtml, /data-testid="anki-dry-run-notice"/);
    assert.equal((reviewHtml.match(/data-testid="anki-dry-run-notice"/g) ?? []).length, 1);

    const settingsHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        store={makeMockStore({ dryRunMode: true, dryRunNotice: 'وضع التجربة نشط — لن يتم حفظ التعديلات.' })}
        lectures={[]}
        theme="dark"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(settingsHtml, /data-testid="anki-dry-run-notice"/);
    assert.match(settingsHtml, /data-testid="anki-dry-run-notice-dismiss-btn"/);
  });

  it('Phase 1: progressive multi-cloze toggle keeps card unrevealed until all blanks are opened', () => {
    const s0 = new Set<number>();
    const s1 = applyProgressiveClozeToggle(s0, 0, 2);
    assert.deepEqual([...s1.next], [0]);
    assert.equal(s1.shouldRevealAll, false);

    // Toggling the same blank back off closes it cleanly.
    const toggledOff = applyProgressiveClozeToggle(s1.next, 0, 2);
    assert.deepEqual([...toggledOff.next], []);
    assert.equal(toggledOff.shouldRevealAll, false);

    // Opening the second blank completes all blanks -> triggers full reveal.
    const s2 = applyProgressiveClozeToggle(s1.next, 1, 2);
    assert.deepEqual([...s2.next].sort(), [0, 1]);
    assert.equal(s2.shouldRevealAll, true);

    // Single blank immediately reveals all.
    const single = applyProgressiveClozeToggle(s0, 0, 1);
    assert.equal(single.shouldRevealAll, true);
  });

  it('Phase 1: two-stage smart undo hides revealed/partial card first, then undoes rated review', () => {
    assert.equal(resolveUndoAction(true, true), 'hide');
    assert.equal(resolveUndoAction(true, false), 'hide');
    assert.equal(resolveUndoAction(false, true), 'undo-review');
    assert.equal(resolveUndoAction(false, false), 'none');
  });

  it('Phase 1: dry-run rating toast formatting and pending review enables undo button', () => {
    assert.equal(formatDryRunRatingToast(1), 'وضع التجربة: مرة أخرى (لم يُحفظ)');
    assert.equal(formatDryRunRatingToast(2), 'وضع التجربة: صعب (لم يُحفظ)');
    assert.equal(formatDryRunRatingToast(3), 'وضع التجربة: جيد (لم يُحفظ)');
    assert.equal(formatDryRunRatingToast(4), 'وضع التجربة: سهل (لم يُحفظ)');

    const pendingReview: QueuedEvent = {
      event: {
        id: 'dry-1',
        profileId: 'p1',
        kind: 'review',
        cardId: 900001,
        noteId: 800001,
        rating: 3,
        durationMs: 1200,
        baseRevision: { card: 1, note: 1 },
        createdAt: new Date().toISOString(),
        media_refs: [],
      },
      status: 'pending',
    };
    const html = renderToStaticMarkup(
      <AnkiView
        initialSubTab="review"
        store={makeMockStore({ dryRunMode: true, profileQueue: [pendingReview] })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.doesNotMatch(html, /data-testid="anki-undo-review"[^>]*disabled=""/);
  });

  it('Phase 1: 7-color Anki flags enum, legacy boolean migration, and active flag button styling', () => {
    assert.equal(ANKI_FLAGS.length, 8);
    assert.equal(getAnkiFlagMeta(1).color, '#dc2626');
    assert.equal(getAnkiFlagMeta(7).color, '#9333ea');
    assert.equal(normalizeAnkiFlag(undefined, true), 1);
    assert.equal(normalizeAnkiFlag(undefined, false), 0);
    assert.equal(normalizeAnkiFlag(undefined, undefined), 0);
    assert.equal(normalizeAnkiFlag(4, false), 4);
    assert.equal(normalizeAnkiFlag(0, true), 0);
    // Native Anki bitfield (bottom 3 bits)
    assert.equal(normalizeAnkiFlag(11, false), 3);

    const baseStore = makeMockStore();
    const flaggedCard: AnkiReviewCard = {
      ...baseStore.reviewCards[0],
      flag: 6,
      flagged: true,
    };
    const html = renderToStaticMarkup(
      <AnkiView
        initialSubTab="review"
        store={makeMockStore({
          reviewCards: [flaggedCard],
          snapshot: { ...baseStore.snapshot, dueCards: [flaggedCard] },
        })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(html, /data-testid="anki-flag-btn"[^>]*data-anki-flag="6"/);
    assert.match(html, /فيروزي/);
    assert.match(html, /#0d9488/);
    assert.doesNotMatch(html, /data-testid="anki-flag-popover"/);
  });

  it('Phase 1: Drive Connect button stays enabled when online and !driveReady with no error', () => {
    const html = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        initialSettingsSection="drive"
        store={makeMockStore({
          online: true,
          driveConnected: false,
          driveReady: false,
          driveLoading: false,
          driveConnecting: false,
          driveError: undefined,
        })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    const btnMatch = html.match(/<button[^>]*data-testid="anki-drive-connect-btn"[^>]*>([^<]+)<\/button>/);
    assert.ok(btnMatch, 'Drive connect button should be rendered');
    assert.doesNotMatch(btnMatch[0], /disabled=""/);
    assert.equal(btnMatch[1], 'ربط Google Drive');
    assert.match(html, /رفع المتصفح: غير متصل/);
  });

  it('Phase 3: deck picker shows 0 due cards when active profile has empty dueCards despite stale deck counts', () => {
    const baseStore = makeMockStore();
    const html = renderToStaticMarkup(
      <AnkiView
        initialSubTab="review"
        store={{
          ...baseStore,
          settings: { deck: '', subdecks: true, horizon: 'whole' },
          snapshot: {
            ...baseStore.snapshot,
            decks: [
              { deckName: 'AnKing Step Deck', specialty: 'Medicine', dueCards: 7, totalCards: 10 },
              { deckName: 'Surgery', specialty: 'Surgery', dueCards: 3, totalCards: 5 },
            ],
            dueCards: [],
          },
        }}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(html, /data-testid="anki-deck-picker-due-pill"[^>]*eq-anki-due-pill-muted[^>]*>0 مستحقة</);
    assert.doesNotMatch(html, /data-testid="anki-deck-picker-due-pill"[^>]*>1 مستحقة</);
  });

  it('Phase 2 Edit: removes original-quality checkbox from AnkiCardEditor & AnkiIoEditor and defaults prepareAttachment to full-res raw bytes', async () => {
    const sampleCard: AnkiReviewCard = {
      ...makeMockStore().reviewCards[0],
      editFields: [
        { name: 'Text', value: 'Loop diuretics block {{c1::NKCC2}}', primary: true, isImageField: false },
        { name: 'Extra', value: 'Notes here', primary: true, isImageField: false },
      ],
    };

    const editorHtml = renderToStaticMarkup(
      <AnkiCardEditor
        card={sampleCard}
        readCardMedia={async () => undefined}
        onSave={async () => {}}
        onCancel={() => {}}
      />,
    );
    assert.doesNotMatch(editorHtml, /الاحتفاظ بالجودة الأصلية للصورة/);
    assert.doesNotMatch(editorHtml, /anki-original-image/);
    assert.match(editorHtml, /تُحفظ الصور بالدقة الأصلية الكاملة/);

    const ioEditorHtml = renderToStaticMarkup(
      <AnkiIoEditor
        mode="create"
        media={async () => undefined}
        modelFields={['Occlusion', 'Image', 'Header', 'Back Extra']}
        onSave={async () => {}}
      />,
    );
    assert.doesNotMatch(ioEditorHtml, /الاحتفاظ بالجودة الأصلية للصورة/);
    assert.doesNotMatch(ioEditorHtml, /anki-io-original-quality/);

    // Verify prepareAttachment preserves exact raw PNG bytes by default (no downscaling / canvas re-encode).
    const rawPngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
      0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
      0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
      0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
      0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
      0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const prevImage = (globalThis as { Image?: unknown }).Image;
    const prevCreateUrl = URL.createObjectURL;
    const prevRevokeUrl = URL.revokeObjectURL;
    let canvasTouched = false;
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    try {
      (globalThis as { Image?: unknown }).Image = class MockImage {
        src = '';
        naturalWidth = 2400;
        naturalHeight = 1600;
        decode() { return Promise.resolve(); }
      };
      URL.createObjectURL = () => 'blob:mock-png';
      URL.revokeObjectURL = () => {};
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: {
          createElement: (tag: string) => {
            if (tag === 'canvas') canvasTouched = true;
            throw new Error('Canvas should not be created for supported full-res PNG');
          },
        },
      });
      const file = new File([rawPngBytes], 'hi-res.png', { type: 'image/png' });
      const prepared = await prepareAttachment(file);
      assert.equal(canvasTouched, false);
      assert.equal(prepared.mime, 'image/png');
      assert.equal(prepared.size, rawPngBytes.byteLength);
      assert.equal(prepared.sha256, await sha256(new Blob([rawPngBytes], { type: 'image/png' })));
      assert.equal(prepared.name, `ht_${prepared.sha256}.png`);
      assert.deepEqual(new Uint8Array(await prepared.blob.arrayBuffer()), rawPngBytes);
    } finally {
      (globalThis as { Image?: unknown }).Image = prevImage;
      URL.createObjectURL = prevCreateUrl;
      URL.revokeObjectURL = prevRevokeUrl;
      if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument);
      else Reflect.deleteProperty(globalThis, 'document');
    }
    assert.equal(formatAttachmentMeta(2048, 1280, 720), '1280×720 · 2 ك.ب');
  });

  it('Phase 2 Edit: exposes ALL editable note fields, groups empty auxiliary fields cleanly, and removes attachmentOnly hiding', () => {
    const ankingModel: PcModel = {
      name: 'AnKingOverhaul',
      id: 700001,
      fields: ['Text', 'Extra', 'Lecture Notes', 'Missed Questions', 'Pathoma', 'Sketchy', 'First Aid', 'Boards and Beyond', 'One by one'],
      templates: { Cloze: { Front: '{{cloze:Text}}', Back: '{{cloze:Text}}<br>{{Extra}}' } },
      css: '',
    };
    const ankingNote: PcNote = {
      noteId: 501,
      modelName: 'AnKingOverhaul',
      tags: ['renal'],
      mod: 1,
      fields: {
        Text: { value: 'Loop diuretics inhibit {{c1::NKCC2}}.<br><img src="loop.png">', order: 0 },
        Extra: { value: 'Sulfa allergy -> ethacrynic acid', order: 1 },
        'Lecture Notes': { value: 'Check K+ in 2 weeks', order: 2 },
        'Missed Questions': { value: '', order: 3 },
        Pathoma: { value: 'Edematous states note', order: 4 },
        Sketchy: { value: '', order: 5 },
        'First Aid': { value: '', order: 6 },
        'Boards and Beyond': { value: '', order: 7 },
        'One by one': { value: '', order: 8 },
      },
    };
    const ankingCard: PcCard = {
      cardId: 601, note: 501, deckName: 'AnKing', modelName: 'AnKingOverhaul',
      ord: 0, mod: 1, queue: 0, due: 0, lapses: 0, interval: 0, dueOffset: 0,
      question: '<div id="text">Loop diuretics inhibit <span class="cloze">[…]</span>.</div>',
      answer: '<div id="text">Loop diuretics inhibit <span class="cloze">NKCC2</span>.</div>',
    };
    const built = cardContent(ankingCard, ankingNote, ankingModel);
    assert.ok(built.editFields);
    const names = built.editFields.map(f => f.name);
    for (const expected of ['Text', 'Extra', 'Lecture Notes', 'Missed Questions', 'Pathoma', 'Sketchy', 'First Aid', 'Boards and Beyond']) {
      assert.ok(names.includes(expected), `Expected field ${expected} to be exposed`);
    }
    assert.equal(names.includes('One by one'), false, 'Internal control field should be protected');

    const { primaryFields, emptyAuxiliaryFields } = partitionEditFields(built.editFields);
    assert.deepEqual(
      primaryFields.map(f => f.name),
      ['Text', 'Extra', 'Lecture Notes', 'Missed Questions', 'Pathoma'],
    );
    assert.deepEqual(
      emptyAuxiliaryFields.map(f => f.name),
      ['Sketchy', 'First Aid', 'Boards and Beyond'],
    );

    const rendered = renderToStaticMarkup(
      <AnkiCardEditor
        card={{ ...makeMockStore().reviewCards[0], editFields: built.editFields }}
        readCardMedia={async () => undefined}
        onSave={async () => {}}
        onCancel={() => {}}
      />,
    );
    assert.doesNotMatch(rendered, /إرفاق الصور متاح/);
    assert.match(rendered, /data-testid="anki-edit-empty-fields-toggle"[^>]*aria-expanded="false"/);
    assert.match(rendered, /حقول إضافية فارغة \(3\)/);
    // Empty auxiliary fields are collapsed initially (not bloating the form).
    assert.doesNotMatch(rendered, /data-testid="anki-edit-field-Sketchy"/);
    assert.match(rendered, /data-testid="anki-edit-field-Pathoma"/);
    assert.match(rendered, /data-testid="anki-edit-field-Lecture Notes"/);

    // Every visible field has scoped custom Arabic attach button and hidden sr-only file input (no duplicate raw bars).
    assert.match(rendered, /aria-label="إرفاق صورة إلى Extra"/);
    assert.match(rendered, /aria-label="إرفاق صورة إلى Lecture Notes"/);
    const fileInputs = rendered.match(/<input[^>]*type="file"[^>]*>/g) ?? [];
    assert.ok(fileInputs.length > 0);
    for (const inputTag of fileInputs) {
      assert.match(inputTag, /class="sr-only"/);
      assert.match(inputTag, /aria-hidden="true"/);
    }

    // Word Catcher exposes Meaning, Picture, Word, Sentence, Phonetic, Game (protects Audio).
    const wcModel: PcModel = {
      name: 'Word Catcher',
      id: 700099,
      fields: ['Word', 'Meaning', 'Sentence', 'Picture', 'Audio', 'Phonetic', 'Game'],
      templates: { Card: { Front: '{{Word}}', Back: '{{Meaning}}' } },
      css: '',
    };
    const wcNote: PcNote = {
      noteId: 502, modelName: 'Word Catcher', tags: [], mod: 1,
      fields: {
        Word: { value: 'lavatory', order: 0 },
        Meaning: { value: 'مرحاض', order: 1 },
        Sentence: { value: 'Find the lavatory', order: 2 },
        Picture: { value: '<img src="data:image/png;base64,iVBORw0KGgo=">', order: 3 },
        Audio: { value: '[sound:lavatory.mp3]', order: 4 },
        Phonetic: { value: '/ˈlæv.ə.tɔːr.i/', order: 5 },
        Game: { value: 'ONI', order: 6 },
      },
    };
    const wcBuilt = cardContent(
      { ...ankingCard, cardId: 602, note: 502, modelName: 'Word Catcher' },
      wcNote,
      wcModel,
    );
    assert.ok(wcBuilt.editFields);
    assert.ok(wcBuilt.editFields.some(f => f.name === 'Meaning'));
    assert.ok(wcBuilt.editFields.some(f => f.name === 'Picture' && f.isImageField));
    assert.ok(wcBuilt.editFields.some(f => f.name === 'Word'));
    assert.equal(wcBuilt.editFields.some(f => f.name === 'Audio'), false);
  });

  it('Phase 2 Edit: renders live thumbnails in Picture (no empty textarea) and mixed Extra (image outside textarea)', () => {
    const dataImg = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const html = renderToStaticMarkup(
      <AnkiCardEditor
        card={{
          ...makeMockStore().reviewCards[0],
          editFields: [
            { name: 'Picture', value: `<img src="${dataImg}">`, primary: true, isImageField: true },
            { name: 'Extra', value: `Remember <b>NKCC2</b> [sound:loop.mp3]<br><img src="${dataImg}">`, primary: true, isImageField: false, hasRichHtml: true },
          ],
        }}
        readCardMedia={async () => undefined}
        onSave={async () => {}}
        onCancel={() => {}}
      />,
    );

    // Picture is a pure image field: thumbnail strip + dropzone + optional text toggle, NO redundant empty textarea.
    assert.match(html, /data-testid="anki-edit-thumb-strip-Picture"/);
    assert.match(html, /data-testid="anki-edit-thumb-Picture-existing-0"/);
    assert.match(html, /data-testid="anki-edit-remove-img-Picture-existing-0"/);
    assert.match(html, /data-testid="anki-edit-show-text-Picture"/);
    assert.doesNotMatch(html, /data-testid="anki-edit-textarea-Picture"/);
    assert.match(html, /\+ إرفاق صورة \(أو اسحب وأفلت/);

    // Extra is mixed text + image: textarea contains clean non-image text (NO <img> tag), thumbnail strip holds image.
    assert.match(html, /data-testid="anki-edit-textarea-Extra"/);
    assert.match(html, /data-testid="anki-edit-thumb-strip-Extra"/);
    assert.match(html, /data-testid="anki-edit-thumb-Extra-existing-0"/);
    assert.match(html, /data-testid="anki-edit-remove-img-Extra-existing-0"/);
    const extraTextarea = html.match(/<textarea[^>]*data-testid="anki-edit-textarea-Extra"[^>]*>([\s\S]*?)<\/textarea>/);
    assert.ok(extraTextarea);
    assert.doesNotMatch(extraTextarea[1], /&lt;img/i);
    assert.match(extraTextarea[1], /\[sound:loop\.mp3\]/);
  });

  it('Phase 2 Edit: enforces strict HTML & media round-trip integrity (no blob: URLs, keeps clozes/audio/attrs, updates Text edits)', () => {
    const original = 'Inhibit {{c1::NKCC2}} [sound:loop.mp3]<br><img src="existing.png" class="diag" alt="Loop">';
    const parts = splitFieldHtml(original);
    assert.equal(parts.images.length, 1);
    assert.equal(parts.images[0].src, 'existing.png');
    assert.equal(parts.images[0].rawTag, '<img src="existing.png" class="diag" alt="Loop">');
    assert.equal(parts.hasNonImageContent, true);
    assert.equal(fieldTextToEditorValue(parts), 'Inhibit {{c1::NKCC2}} [sound:loop.mp3]');

    // Editing text keeps existing <img> tag verbatim with all attributes and never leaks blob: URLs.
    const editedHtml = composeFieldHtml(
      parts,
      'Strongly inhibit {{c1::NKCC2}} [sound:loop.mp3]',
      new Set(),
      ['blob:https://example.com/1234', `ht_${'a'.repeat(64)}.png`],
    );
    assert.equal(
      editedHtml,
      `Strongly inhibit {{c1::NKCC2}} [sound:loop.mp3]<br><img src="existing.png" class="diag" alt="Loop"><br><img src="ht_${'a'.repeat(64)}.png">`,
    );
    assert.doesNotMatch(editedHtml, /blob:/i);

    // Removing the existing image drops ONLY the image and its paired <br>.
    const removedHtml = composeFieldHtml(parts, fieldTextToEditorValue(parts), new Set([parts.images[0].id]), []);
    assert.equal(removedHtml, 'Inhibit {{c1::NKCC2}} [sound:loop.mp3]');

    // Pure image field round-trip (no leading <br>).
    const picParts = splitFieldHtml('<img src="photo.jpg">');
    assert.equal(picParts.hasNonImageContent, false);
    assert.equal(
      composeFieldHtml(picParts, '', new Set([picParts.images[0].id]), [`ht_${'b'.repeat(64)}.jpg`]),
      `<img src="ht_${'b'.repeat(64)}.jpg">`,
    );

    // Safe validation keeps legitimate Anki formatting/sound/cloze and rejects unsafe/broken edits.
    assert.equal(isSafeComposedFieldEdit(parts.text, editorValueToFieldText('Inhibit {{c1::NKCC2}} [sound:loop.mp3]\nLine 2', parts)), true);
    assert.equal(isSafeComposedFieldEdit(parts.text, 'Inhibit {{c2::NKCC2}}'), true);
    assert.equal(isSafeComposedFieldEdit(parts.text, 'Inhibit {{c0::NKCC2}}'), false);
    assert.equal(isSafeComposedFieldEdit(parts.text, 'Inhibit {{c1::unclosed'), false);
    assert.equal(isSafeComposedFieldEdit(parts.text, '<script>alert(1)</script>'), false);
    assert.equal(isSafeComposedFieldEdit(parts.text, '<img src="blob:http://x/y">'), false);

    // cardContent updates editedCloze/clozeAttachments immediately even when original Text contains <img>.
    const model: PcModel = {
      name: 'AnKingOverhaul', id: 700001, fields: ['Text', 'Extra'],
      templates: { Cloze: { Front: '{{cloze:Text}}', Back: '{{cloze:Text}}<br>{{Extra}}' } }, css: '',
    };
    const note: PcNote = {
      noteId: 1, modelName: 'AnKingOverhaul', tags: [], mod: 1,
      fields: { Text: { value: original, order: 0 }, Extra: { value: 'Old extra', order: 1 } },
    };
    const card: PcCard = {
      cardId: 2, note: 1, deckName: 'AnKing', modelName: 'AnKingOverhaul', ord: 0, mod: 1,
      queue: 0, due: 0, lapses: 0, interval: 0, dueOffset: 0, question: 'q', answer: 'a',
    };
    const updated = cardContent(card, note, model, {
      id: 'edit-1', kind: 'note-edit', profileId: 'p1', createdAt: new Date().toISOString(),
      noteId: 1, baseRevision: { note: 1 }, media_refs: [],
      fields: { Text: 'Inhibit {{c1::NKCC2}} updated' },
    });
    assert.equal(updated.rich?.editedCloze, 'Inhibit {{c1::NKCC2}} updated');
    assert.equal(updated.rich?.clozeAttachments, undefined);
    // Untouched field Extra stays intact.
    assert.equal(updated.rich?.fields.Extra, 'Old extra');
  });

  it('Phase 2 Edit: UI Preview Mode edits stay strictly in memory (zero IDB writes)', () => {
    const preview = createPreviewState();
    const note = preview.profile.notes.get(800001)!;
    const prevIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    let idbCalls = 0;
    try {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: { open: () => { idbCalls++; throw new Error('Must not touch indexedDB in UI Preview Mode'); } },
      });
      const editedExtra = 'Updated extra in memory';
      const event: NoteEditEvent = {
        id: 'preview-edit-1',
        kind: 'note-edit',
        profileId: preview.profiles[0].profileId,
        collectionId: preview.profiles[0].collectionId,
        createdAt: new Date().toISOString(),
        noteId: note.noteId,
        baseRevision: { note: note.mod },
        fields: { Extra: editedExtra },
        baseFields: { Extra: note.fields.Extra.value },
        media_refs: [],
      };
      const edits = new Map(preview.profile.edits);
      edits.set(note.noteId, event);
      const updatedProfile = { ...preview.profile, edits };
      const rebuilt = cardContent(
        preview.profile.cards[0],
        updatedProfile.notes.get(note.noteId)!,
        updatedProfile.models.get('AnKingOverhaul'),
        updatedProfile.edits.get(note.noteId),
      );
      assert.equal(rebuilt.rich?.fields.Extra, editedExtra);
      assert.equal(rebuilt.rich?.fields['Lecture Notes'], note.fields['Lecture Notes'].value);
      assert.equal(idbCalls, 0);
    } finally {
      if (prevIndexedDb) Object.defineProperty(globalThis, 'indexedDB', prevIndexedDb);
      else Reflect.deleteProperty(globalThis, 'indexedDB');
    }
  });

  it('pre-go-live: Cloze image-only edit preserves original <b> HTML formatting without setting editedCloze', () => {
    const model: PcModel = {
      name: 'AnKingOverhaul',
      id: 700001,
      fields: ['Text', 'Extra'],
      templates: { Cloze: { Front: '{{cloze:Text}}', Back: '{{cloze:Text}}<br>{{Extra}}' } },
      css: '',
    };
    const originalText = '<b>Furosemide</b> inhibits {{c1::NKCC2}}.<br><img src="orig.png">';
    const stagedName = `ht_${'c'.repeat(64)}.png`;
    const note: PcNote = {
      noteId: 901,
      modelName: 'AnKingOverhaul',
      tags: [],
      mod: 1,
      fields: {
        Text: { value: originalText, order: 0 },
        Extra: { value: 'Extra note', order: 1 },
      },
    };
    const card: PcCard = {
      cardId: 902,
      note: 901,
      deckName: 'AnKing',
      modelName: 'AnKingOverhaul',
      ord: 0,
      mod: 1,
      queue: 0,
      due: 0,
      lapses: 0,
      interval: 0,
      dueOffset: 0,
      question: '<div id="text"><b>Furosemide</b> inhibits <span class="cloze">[…]</span>.<br><img src="orig.png"></div>',
      answer: '<div id="text"><b>Furosemide</b> inhibits <span class="cloze">NKCC2</span>.<br><img src="orig.png"></div>',
    };

    const imageOnly = cardContent(card, note, model, {
      id: 'edit-img-only',
      kind: 'note-edit',
      profileId: 'p1',
      createdAt: new Date().toISOString(),
      noteId: 901,
      baseRevision: { note: 1 },
      media_refs: [],
      fields: { Text: `${originalText}<br><img src="${stagedName}">` },
    });
    assert.equal(imageOnly.rich?.editedCloze, undefined);
    assert.equal(imageOnly.rich?.clozeAttachments, `<br><img src="${stagedName}">`);
    assert.match(imageOnly.rich?.question ?? '', /<b>Furosemide<\/b>/);
  });
});

describe('Phase 1 Redesign: 3-Way Theme, Pure Focus, Graphite Dark Frame, Cloze Reveal & AMBOSS Media', () => {
  it('supports light/dark/system preferences with legacy backward compatibility and theme-color sync', () => {
    assert.equal(parseStoredThemePreference('light'), 'light');
    assert.equal(parseStoredThemePreference('dark'), 'dark');
    assert.equal(parseStoredThemePreference('system'), 'system');
    assert.equal(parseStoredThemePreference(null), 'system');
    assert.equal(parseStoredThemePreference('sepia'), 'system');

    assert.equal(resolveThemePreference('light', true), 'light');
    assert.equal(resolveThemePreference('dark', false), 'dark');
    assert.equal(resolveThemePreference('system', true), 'dark');
    assert.equal(resolveThemePreference('system', false), 'light');

    const attrs = new Map<string, string>();
    const metaAttrs = new Map<string, string>();
    const fakeDoc = {
      documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v) },
      querySelector: (sel: string) => (sel.includes('theme-color') ? { setAttribute: (k: string, v: string) => metaAttrs.set(k, v) } : null),
    } as unknown as Document;

    applyResolvedTheme('dark', fakeDoc);
    assert.equal(attrs.get('data-theme'), 'dark');
    assert.equal(metaAttrs.get('content'), DARK_THEME_COLOR);
    assert.equal(DARK_THEME_COLOR, '#202120');

    applyResolvedTheme('light', fakeDoc);
    assert.equal(attrs.get('data-theme'), 'light');
    assert.equal(metaAttrs.get('content'), LIGHT_THEME_COLOR);
    assert.equal(LIGHT_THEME_COLOR, '#F6F4EE');

    const indexHtml = readFileSync(resolve('index.html'), 'utf8');
    assert.ok(indexHtml.includes('iqa_theme_mode_v1'));
    assert.ok(indexHtml.includes("prefers-color-scheme: dark"));
    assert.ok(indexHtml.includes('#202120'));
    assert.ok(indexHtml.includes('#F6F4EE'));

    const hookSource = readFileSync(resolve('src/hooks/useThemeMode.ts'), 'utf8');
    assert.ok(hookSource.includes("addEventListener('change', onChange)"));
    assert.ok(hookSource.includes("removeEventListener('change', onChange)"));
  });

  it('preserves strict Anki frame CSP verbatim and applies graphite dark overrides without black boxes or white th headers', () => {
    assert.equal(
      ANKI_FRAME_CSP,
      "default-src 'none'; img-src blob:; media-src blob:; font-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    );
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /background:transparent!important/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /body\.nightMode main\.ht-card :is\(th,thead td\)[^}]*background:#353633!important/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /body\.nightMode main\.ht-card :is\(th,thead td\)[^}]*color:#f4f2eb!important/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /tbody tr:nth-child\(even\) td[^}]*background:#262726!important/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /color:#5ebabb!important/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /color:#80d4d3!important/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /background:#eef0f3!important/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /brightness\(0\.93\) contrast\(1\.03\)/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /border-radius:12px!important/);

    const richSource = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(richSource.includes('sandbox="allow-same-origin"'));
  });

  it('keeps multi-Cloze blanks uncovered by default on Answer Reveal while preserving Question-side spoiler safety and recover dismissal', () => {
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const makeClozeNode = (initialHtml: string) => {
      const attrs = new Map<string, string>();
      const classes = new Set<string>(['cloze']);
      let inner = initialHtml;
      return {
        get innerHTML() { return inner; },
        set innerHTML(val: string) { inner = val; },
        get className() { return [...classes].join(' '); },
        set className(val: string) { classes.clear(); for (const c of val.split(/\s+/).filter(Boolean)) classes.add(c); },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getAttribute: (k: string) => attrs.get(k) ?? null,
        classList: {
          add: (...cs: string[]) => cs.forEach(c => classes.add(c)),
          remove: (...cs: string[]) => cs.forEach(c => classes.delete(c)),
          contains: (c: string) => classes.has(c),
        },
        toHtml: () => {
          const attrStr = [...attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('');
          return `<span class="${[...classes].join(' ')}"${attrStr}>${inner}</span>`;
        },
      };
    };
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement: (tag: string) => {
          assert.equal(tag, 'template');
          let raw = '';
          let nodes: ReturnType<typeof makeClozeNode>[] = [];
          return {
            set innerHTML(val: string) {
              raw = val;
              nodes = [...val.matchAll(/<span class="cloze">([\s\S]*?)<\/span>/g)].map(m => makeClozeNode(m[1]));
            },
            get innerHTML() { return raw; },
            get content() {
              const target = {
                querySelectorAll: (sel: string) => (sel === '.cloze' ? nodes : []),
                get innerHTML() {
                  let i = 0;
                  return raw
                    .replace(/^<div id="text">|<\/div>$/g, '')
                    .replace(/<span class="cloze">[\s\S]*?<\/span>/g, () => nodes[i++]?.toHtml() ?? '');
                },
              };
              return {
                querySelectorAll: (sel: string) => {
                  if (sel === '#text') return [target];
                  if (sel === '.cloze') return nodes;
                  return [];
                },
                childNodes: [],
              };
            },
          };
        },
      },
    });
    try {
      const multiClozeCard: RichAnkiCard = {
        mode: 'anking',
        ordinal: 1,
        oneByOne: true,
        question: '<div id="text"><ul><li><span class="cloze">[…]</span></li><li><span class="cloze">[…]</span></li><li><span class="cloze">[…]</span></li></ul></div>',
        answer: '<div id="text"><ul><li><span class="cloze">Anhedonia</span></li><li><span class="cloze">Insomnia</span></li><li><span class="cloze">Guilt</span></li></ul></div>',
        css: '',
        fields: {
          Text: '<ul><li>{{c1::Anhedonia}}</li><li>{{c1::Insomnia}}</li><li>{{c1::Guilt}}</li></ul>',
          Extra: 'SIGECAPS',
          'One by one': 'y',
        },
      };

      const answerMarkup = markupFor(multiClozeCard, true);
      assert.ok(answerMarkup);
      assert.equal(answerMarkup.count, 3);
      assert.doesNotMatch(answerMarkup.html, /ht-covered/, 'Answer Reveal must leave all active Cloze blanks uncovered by default');
      assert.match(answerMarkup.html, /data-ht-cloze="0"/);
      assert.match(answerMarkup.html, /data-ht-cloze="1"/);
      assert.match(answerMarkup.html, /data-ht-cloze="2"/);
      assert.match(answerMarkup.html, /Anhedonia/);
      assert.match(answerMarkup.html, /Insomnia/);
      assert.match(answerMarkup.html, /Guilt/);

      const questionMarkup = markupFor(multiClozeCard, false);
      assert.ok(questionMarkup);
      assert.equal(questionMarkup.frontCount, 3);
      assert.match(questionMarkup.html, /ht-covered/);
      assert.match(questionMarkup.html, /ht-cloze-q/);
      assert.match(questionMarkup.html, /ht-cloze-a/);
    } finally {
      if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument);
      else Reflect.deleteProperty(globalThis, 'document');
    }

    // Verify AnkiRichCard initializes revealed clozes to all uncovered and keeps dismissAmbossPopover on recover/hide-all.
    const richSource = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(richSource.includes('clozeCount > 0 ? new Set(Array.from({ length: clozeCount }, (_, i) => i)) : new Set()'));
    assert.ok(richSource.includes('if (revealedClozes.size >= content.count) {'));
    assert.ok(richSource.includes('dismissAmbossPopover();'));
  });

  it('wires AnkiView pure Focus Mode and AMBOSS popover zoom + HTTPS allowlist + 2-step Escape precedence', () => {
    const ankiViewSource = readFileSync(resolve('src/components/AnkiView.tsx'), 'utf8');
    assert.ok(ankiViewSource.includes('focusMode = false'));
    assert.ok(ankiViewSource.includes('{!focusMode && ('));

    const appSource = readFileSync(resolve('src/App.tsx'), 'utf8');
    assert.ok(appSource.includes('{!focusMode && ('));
    assert.ok(appSource.includes('data-testid="focus-mode-exit"'));
    assert.ok(appSource.includes('إنهاء التركيز'));

    // AMBOSS popover keeps HTTPS allowlist strict and uses full-width diagram frames + expand trigger.
    assert.equal(isSafeAmbossMediaUrl('http://media.amboss.com/x.png'), null);
    assert.equal(isSafeAmbossMediaUrl('https://evil.example.com/x.png'), null);
    assert.ok(isSafeAmbossMediaUrl('https://media.amboss.com/media/thumbs/big_1234.jpg'));

    const popoverSource = readFileSync(resolve('src/components/AnkiAmbossPopover.tsx'), 'utf8');
    assert.ok(popoverSource.includes('anki-amboss-figure'));
    assert.ok(popoverSource.includes('anki-amboss-media-zoom-btn'));
    assert.ok(popoverSource.includes('تكبير'));
    assert.ok(popoverSource.includes("if (document.querySelector('dialog[open]')) return;"));

    const richSource = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(richSource.includes('onOpenImage={openAmbossImageLightbox}'));
    assert.equal(resolveEditorEscapeAction(true, false, true), 'close-lightbox');
    assert.equal(resolveEditorEscapeAction(false, false, true), 'ignore');
    assert.equal(resolveEditorEscapeAction(false, false, false), 'close-editor');
  });

  it('Major #4: AnkiCardEditor Escape defers to open FloatingPopover and other dialogs', () => {
    const editorSource = readFileSync(resolve('src/components/AnkiCardEditor.tsx'), 'utf8');
    assert.ok(editorSource.includes('[data-testid="anki-amboss-popover"], .eq-popover'));
    assert.ok(editorSource.includes("document.querySelectorAll('dialog[open], [role=\"dialog\"]')"));
    assert.ok(editorSource.includes('!formRef.current?.contains(el) && !el.contains(formRef.current)'));
    assert.ok(editorSource.includes("window.addEventListener('keydown', onKeyDown, true);"));
    assert.equal(resolveEditorEscapeAction(false, false, true), 'ignore');
    assert.equal(resolveEditorEscapeAction(false, false, false), 'close-editor');
  });

  it('Astra 6.3 Blocker 3: AnkiImageLightbox sets referrerPolicy=no-referrer and validates AMBOSS URLs', () => {
    const html = renderToStaticMarkup(
      <AnkiImageLightbox
        image={{ src: 'https://media-us.amboss.com/media/123.jpg', alt: 'Diagram' }}
        onClose={() => {}}
      />,
    );
    assert.match(html, /referrerPolicy="no-referrer"/i);
    assert.deepEqual(
      resolveSafeAmbossLightboxImage({ src: 'https://media-us.amboss.com/media/123.jpg', alt: 'Diagram' }),
      { src: 'https://media-us.amboss.com/media/123.jpg', alt: 'Diagram' },
    );
    assert.equal(
      resolveSafeAmbossLightboxImage({ src: 'http://media-us.amboss.com/media/123.jpg', alt: 'Insecure' }),
      null,
    );
    assert.equal(
      resolveSafeAmbossLightboxImage({ src: 'https://evil.example.com/123.jpg', alt: 'Untrusted' }),
      null,
    );
    assert.equal(
      resolveSafeAmbossLightboxImage({ src: 'javascript:alert(1)', alt: 'XSS' }),
      null,
    );
  });

  it('Astra 6.3 Medium 1: dark mode CSS preserves cloze child colors, colored mnemonics, and mark highlights', () => {
    assert.equal(
      ANKI_FRAME_CSP,
      "default-src 'none'; img-src blob:; media-src blob:; font-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    );
    const bgResetMatch = ANKI_FRAME_POST_MODEL_OVERRIDE_CSS.match(
      /body\.nightMode main\.ht-card :is\(([^)]+)\):not\(\.cloze\)/,
    );
    assert.ok(bgResetMatch, 'dark mode background reset rule must exist');
    assert.ok(!bgResetMatch[1].split(',').includes('mark'), 'mark must keep its highlight background in dark mode');

    const colorForceMatch = ANKI_FRAME_POST_MODEL_OVERRIDE_CSS.match(
      /body\.nightMode main\.ht-card :is\(([^)]+)\):not\(\.cloze\):not\(\.cloze \*\):not\(\[style\*="color"\]\)/,
    );
    assert.ok(colorForceMatch, 'dark mode text color rule must exclude .cloze, .cloze *, and inline color styles');
    for (const tag of ['strong', 'b', 'em', 'i', 'font']) {
      assert.ok(!colorForceMatch[1].split(',').includes(tag), `${tag} must not be forced to #f4f2eb!important`);
    }
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /background:#353633!important/);
    assert.match(ANKI_FRAME_POST_MODEL_OVERRIDE_CSS, /background:transparent!important/);
  });

  it('Astra 6.3 Blockers 1-2 & Medium 2-3: isActive guards, visible Focus Escape check, and Reminder input focus safety', () => {
    const ankiViewSource = readFileSync(resolve('src/components/AnkiView.tsx'), 'utf8');
    assert.ok(ankiViewSource.includes('setFlagPopoverOpen(false);'));
    assert.ok(ankiViewSource.includes('setLecturePopoverOpen(false);'));
    assert.ok(ankiViewSource.includes('isActive={isActive}'));
    const floating = readFileSync(resolve('src/components/ui/FloatingPopover.tsx'), 'utf8');
    assert.ok(floating.includes("document.addEventListener('keydown', escape);"));
    assert.ok(floating.includes('dismissOnEscape(event'));
    assert.ok(floating.includes('trigger.focus({ preventScroll: true })'));
    assert.ok(floating.includes('window.visualViewport'));
    assert.match(floating, /portalContainer \?\? anchor\.current\?\.closest\('dialog\[open\]'\) \?\? document\.body/);
    assert.match(floating, /createPortal\([\s\S]+container,/);
    for (const name of ['AnkiFilterPopover', 'AnkiFlagPopover', 'AnkiLecturePopover', 'AnkiDeckPicker']) {
      const path = name === 'AnkiDeckPicker' ? 'src/components/' : 'src/components/anki/';
      assert.match(readFileSync(resolve(path + name + '.tsx'), 'utf8'), /<FloatingPopover/);
    }

    const richSource = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(richSource.includes('if (!isActiveRef.current) {'));
    assert.ok(richSource.includes('if (!isFrameVisible()) return;'));
    assert.match(richSource, /if \(!doc\?\.body\) return;\s+doc\.body\.classList\.toggle/);
    assert.ok(richSource.includes('resolveSafeAmbossLightboxImage(image)'));
    assert.ok(richSource.includes('if (!isActive) return;'));

    const cardEditorSource = readFileSync(resolve('src/components/AnkiCardEditor.tsx'), 'utf8');
    assert.ok(cardEditorSource.includes('isActive = true'));
    assert.ok(cardEditorSource.includes('if (!isActive) return;'));

    const ioEditorSource = readFileSync(resolve('src/components/AnkiIoEditor.tsx'), 'utf8');
    assert.ok(ioEditorSource.includes('data-testid="anki-io-editor"'));
    assert.ok(ioEditorSource.includes('if (!isActive || mode !== \'create\') return;'));
    assert.ok(ioEditorSource.includes('if (!isActive) return;'));

    const ioViewerSource = readFileSync(resolve('src/components/AnkiIoViewer.tsx'), 'utf8');
    assert.ok(ioViewerSource.includes('if (!isActive || !revealed) return;'));

    const appSource = readFileSync(resolve('src/App.tsx'), 'utf8');
    assert.ok(appSource.includes('[data-testid="anki-io-editor"]'));
    assert.ok(appSource.includes("el.closest('.hidden, [aria-hidden=\"true\"]')"));
    assert.ok(appSource.includes('el.getClientRects().length === 0'));

    const settingsSource = readFileSync(resolve('src/components/UnifiedSettingsView.tsx'), 'utf8');
    const timeInputBlock = settingsSource.slice(
      settingsSource.indexOf('type="time"'),
      settingsSource.indexOf('type="time"') + 360,
    );
    assert.ok(!timeInputBlock.includes('disabled={isBusy}'), 'time input must stay enabled during async cloud saves');
    assert.ok(settingsSource.includes('latestDraftRef'));
  });

  it('Fix 1 & Fix 4: createAnkiFrame emits matching color-scheme, opaque end-of-body surface override, and preserves CSP', async () => {
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const fakeDoc = {
      createElement: () => ({
        _html: '',
        get innerHTML() { return this._html; },
        set innerHTML(val: string) { this._html = val; },
        content: {
          childNodes: [] as unknown[],
          querySelectorAll: () => [] as unknown[],
          ownerDocument: {},
        },
      }),
    };
    Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true });
    try {
      const darkMain = await createAnkiFrame(
        '',
        'body.nightMode { background:#121212!important } .card { background:#000!important } #extra { background:#111!important }',
        true,
        async () => undefined,
        '#2b2c2b',
      );
      try {
        assert.match(darkMain.html, /<html style="color-scheme:dark;background-color:#2b2c2b">/);
        assert.match(darkMain.html, /<meta name="color-scheme" content="dark">/);
        assert.match(darkMain.html, /:root,html\{color-scheme:dark;background-color:#2b2c2b!important;background-image:none!important\}/);
        assert.ok(darkMain.html.includes(ANKI_FRAME_CSP));
        assert.match(darkMain.html, /color:#95d6b3!important/);
        assert.match(darkMain.html, /background:#353633!important/);
        assert.match(darkMain.html, /<style id="ht-post-body-override">[^<]*background-color:#2b2c2b!important;background-image:none!important\}<\/style><\/body><\/html>$/);
        assert.ok(darkMain.html.indexOf('id="ht-post-body-override"') > darkMain.html.indexOf('</main>'));
        assert.equal(darkMain.html.indexOf('id="ht-post-body-override"') > darkMain.html.indexOf('</head>'), true);
      } finally {
        darkMain.dispose();
      }

      const darkInner = await createAnkiFrame('', '.card { background:#111!important }', true, async () => undefined, '#262726');
      try {
        assert.match(darkInner.html, /<html style="color-scheme:dark;background-color:#262726">/);
        assert.match(darkInner.html, /<meta name="color-scheme" content="dark">/);
        assert.match(darkInner.html, /<style id="ht-post-body-override">[^<]*background-color:#262726!important;background-image:none!important\}<\/style><\/body><\/html>$/);
        assert.ok(darkInner.html.includes(ANKI_FRAME_CSP));
      } finally {
        darkInner.dispose();
      }

      const injected = await createAnkiFrame('', '', true, async () => undefined, '#2b2c2b;background:url(evil)');
      try {
        assert.equal(sanitizeAnkiSurfaceBg('#2b2c2b;background:url(evil)', true), '#2b2c2b');
        assert.doesNotMatch(injected.html, /url\(evil\)/);
        assert.match(injected.html, /id="ht-post-body-override">[^<]*background-color:#2b2c2b!important/);
      } finally {
        injected.dispose();
      }

      const lightFrame = await createAnkiFrame('', '.card { background:#fff }', false, async () => undefined, '#FAF8F4');
      try {
        assert.match(lightFrame.html, /<html style="color-scheme:light;background-color:#FAF8F4">/);
        assert.match(lightFrame.html, /<meta name="color-scheme" content="light">/);
        assert.match(lightFrame.html, /:root,html\{color-scheme:light;background-color:#FAF8F4!important;background-image:none!important\}/);
        assert.match(lightFrame.html, /<style id="ht-post-body-override">[^<]*background-color:#FAF8F4!important;background-image:none!important\}<\/style><\/body><\/html>$/);
        assert.ok(lightFrame.html.includes(ANKI_FRAME_CSP));
      } finally {
        lightFrame.dispose();
      }

      const overrideCss = buildPostBodySurfaceOverrideCss('#2b2c2b');
      for (const token of [':not(mark)', ':not(th)', ':not(td)', ':not(img)', ':not(.cloze)', ':not(.ht-amboss-marker)', ':not(.anki-choice-correct)', ':not(.anki-choice-wrong)']) {
        assert.ok(overrideCss.includes(token), `post-body override must exempt ${token}`);
      }
    } finally {
      if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument);
      else delete (globalThis as { document?: unknown }).document;
    }

    const ankiViewSource = readFileSync(resolve('src/components/AnkiView.tsx'), 'utf8');
    assert.ok(!ankiViewSource.includes('anki-subtab-review'));
    assert.ok(!ankiViewSource.includes('anki-subtab-settings'));
    assert.ok(!ankiViewSource.includes('anki-seg-control'));
    assert.ok(ankiViewSource.includes('مراجعة أنكي'));
  });

  it('neutralizeNearBlackWrappers clears near-black inline wrappers while leaving exempt elements untouched', () => {
    assert.equal(isNearBlackBackground('rgb(18, 18, 18)'), true);
    assert.equal(isNearBlackBackground('rgba(17, 17, 17, 0.9)'), true);
    assert.equal(isNearBlackBackground('rgba(17, 17, 17, 0.15)'), false);
    assert.equal(isNearBlackBackground('rgb(38, 39, 38)'), false);
    assert.equal(isNearBlackBackground('rgb(43, 44, 43)'), false);
    assert.equal(isNearBlackBackground('rgb(41, 62, 52)'), false);
    assert.equal(isNearBlackBackground('rgb(53, 54, 51)'), false);
    assert.equal(isNearBlackBackground('transparent'), false);

    type MockEl = {
      localName: string;
      bg: string;
      closestMatch: string | null;
      applied: Array<[string, string, string]>;
      style: { setProperty: (prop: string, val: string, priority?: string) => void };
      closest: (sel: string) => object | null;
    };
    const makeEl = (tag: string, bg: string, closestMatch: string | null = null): MockEl => {
      const applied: Array<[string, string, string]> = [];
      return {
        localName: tag,
        bg,
        closestMatch,
        applied,
        style: { setProperty: (prop, val, priority = '') => { applied.push([prop, val, priority]); } },
        closest: () => (closestMatch ? {} : null),
      };
    };

    const wrapperDiv = makeEl('div', 'rgb(18, 18, 18)');
    const wrapperAlphaDiv = makeEl('div', 'rgba(17, 17, 17, 0.95)');
    const safeGraphiteDiv = makeEl('div', 'rgb(43, 44, 43)');
    const clozeSpan = makeEl('span', 'rgb(17, 17, 17)', '.cloze');
    const markEl = makeEl('mark', 'rgb(17, 17, 17)');
    const thEl = makeEl('th', 'rgb(17, 17, 17)');
    const imgEl = makeEl('img', 'rgb(17, 17, 17)');
    const codeEl = makeEl('code', 'rgb(17, 17, 17)');
    const svgChild = makeEl('path', 'rgb(0, 0, 0)', 'svg');

    const mockDoc = {
      querySelector: (sel: string) => sel === 'main.ht-card' ? {
        querySelectorAll: () => [wrapperDiv, wrapperAlphaDiv, safeGraphiteDiv, clozeSpan, markEl, thEl, imgEl, codeEl, svgChild],
      } : null,
      defaultView: {
        getComputedStyle: (el: MockEl) => ({ backgroundColor: el.bg }),
      },
    } as unknown as Document;

    const cleared = neutralizeNearBlackWrappers(mockDoc);
    assert.equal(cleared, 2);
    assert.deepEqual(wrapperDiv.applied, [
      ['background-color', 'transparent', 'important'],
      ['background-image', 'none', 'important'],
    ]);
    assert.deepEqual(wrapperAlphaDiv.applied, [
      ['background-color', 'transparent', 'important'],
      ['background-image', 'none', 'important'],
    ]);
    for (const untouched of [safeGraphiteDiv, clozeSpan, markEl, thEl, imgEl, codeEl, svgChild]) {
      assert.equal(untouched.applied.length, 0, `${untouched.localName} must stay untouched`);
    }
  });

  it('Track C: renders Suspend (تعليق) rim button next to Link/Add/Skip with shortcut ! and suppresses shortcuts behind overlays', () => {
    const html = renderToStaticMarkup(
      <AnkiView
        initialSubTab="review"
        store={makeMockStore({
          newNoteModels: [{ id: 1, name: 'Basic', fields: ['Front', 'Back'], templates: {}, css: '' }],
          noteDecks: [{ id: 10, name: 'Medicine::Cardiology', config: {}, stats: {} }],
        })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    const header = html.slice(html.indexOf('data-testid="anki-review-bar"'), html.indexOf('</header>'));
    assert.match(header, /data-testid="anki-link-lecture-btn"/);
    assert.match(header, /data-testid="anki-open-add-note-btn"/);
    assert.match(header, /data-testid="anki-skip-card"/);
    assert.match(header, /data-testid="anki-suspend-card"/);
    assert.match(header, /تعليق/);
    assert.match(header, /<kbd[^>]*>!<\/kbd>/);
    assert.ok(header.indexOf('data-testid="anki-skip-card"') < header.indexOf('data-testid="anki-suspend-card"'));

    // Hidden in Focus Mode along with the rest of the rim.
    const focusHtml = renderToStaticMarkup(
      <AnkiView
        initialSubTab="review"
        store={makeMockStore()}
        lectures={[]}
        theme="light"
        focusMode
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.doesNotMatch(focusHtml, /data-testid="anki-suspend-card"/);

    // Shortcut handler guards against overlays & inputs in AnkiView.tsx.
    const viewSource = readFileSync(resolve('src/components/AnkiView.tsx'), 'utf8');
    assert.match(viewSource, /editing \|\| shortcutsDisabled \|\| flagPopoverOpen \|\| lecturePopoverOpen \|\| ambossPopoverOpen \|\| isAmbossPopoverPinnedInDom\(\)/);
    assert.match(viewSource, /event\.key === '!'/);
  });
});
