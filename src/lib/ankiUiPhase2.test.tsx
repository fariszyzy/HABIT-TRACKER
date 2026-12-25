import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnkiAddNoteModal } from '../components/AnkiAddNoteModal.tsx';
import { AnkiCardEditor, formatAttachmentMeta, partitionEditFields } from '../components/AnkiCardEditor.tsx';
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

  it('renders Phase 2 progress strip, deck picker trigger, below-card bar, skip in header, and content-hugging stage', () => {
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
    assert.match(html, /data-testid="anki-remaining-count"[^>]*>المتبقي 1</);
    assert.match(html, /لم تتم المزامنة بعد/);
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
    // Below-card action bar with Add Note (kbd A), Undo (kbd Z, disabled), and AnkiMobile link
    assert.match(html, /data-testid="anki-below-card-bar"/);
    assert.match(html, /data-testid="anki-open-add-note-btn"/);
    assert.match(html, /<kbd[^>]*>A<\/kbd>/);
    assert.match(html, /data-testid="anki-undo-review"[^>]*disabled/);
    assert.match(html, /<kbd[^>]*>Z<\/kbd>/);
    assert.match(html, /href="anki:\/\/"[^>]*data-testid="anki-open-mobile-link"/);
    // Skip button moved to card header (appears once total)
    assert.equal((html.match(/data-testid="anki-skip-card"/g) ?? []).length, 1);
    assert.match(html, /data-testid="anki-skip-card"[^>]*title="S"/);
    // Show Answer has Space kbd hint
    assert.match(html, /data-testid="anki-show-answer-btn"/);
    assert.match(html, /Space/);
    // Content-hugging stage (no fixed viewport height stretching)
    assert.match(html, /min-h-\[260px\]/);
    assert.doesNotMatch(html, /lg:h-\[calc\(100dvh-76px\)\]/);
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
    assert.match(dueHtml, /anki-deck-due-pill-active[^>]*>4 مستحقة</);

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
    assert.match(emptyHtml, /anki-deck-due-pill-muted[^>]*>0 مستحقة</);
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
    assert.match(basicHtml, /role="dialog"[^>]*aria-modal="true"[^>]*data-testid="anki-add-note-modal"/);
    assert.match(basicHtml, /إضافة ملاحظة جديدة/);
    assert.match(basicHtml, /data-testid="anki-new-note-deck"/);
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
    assert.match(html, /grid-cols-2 sm:grid-cols-4/);
    for (const ease of [1, 2, 3, 4] as const) {
      assert.match(html, new RegExp(`data-testid="anki-rate-${ease}"`));
      assert.match(html, new RegExp(`anki-rate-btn-${ease}`));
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
    assert.match(pcHtml, /data-testid="anki-connection-pill"[^>]*anki-status-pill-ok/);
    assert.match(pcHtml, /متصل بالحاسوب/);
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

  it('TopBar Focus Mode hides nav links and new-habit button while keeping controls visible', () => {
    const normalHtml = renderToStaticMarkup(
      <TopBar
        activeView="anki"
        onSelectView={() => {}}
        onOpenNewHabit={() => {}}
        ankiDueCount={12}
        theme="light"
        onToggleTheme={() => {}}
        focusMode={false}
        onToggleFocusMode={() => {}}
      />,
    );
    assert.match(normalHtml, /aria-label="التنقل الرئيسي"/);
    assert.match(normalHtml, /aria-label="التنقل للجوال"/);
    assert.match(normalHtml, /aria-label="إضافة عادة جديدة"/);
    assert.match(normalHtml, /data-testid="topbar-anki-due-badge"[^>]*>12</);
    assert.match(normalHtml, /data-testid="topbar-focus-toggle"[^>]*aria-pressed="false"/);
    assert.match(normalHtml, /data-testid="topbar-theme-toggle"/);

    const focusedHtml = renderToStaticMarkup(
      <TopBar
        activeView="anki"
        onSelectView={() => {}}
        onOpenNewHabit={() => {}}
        ankiDueCount={12}
        theme="dark"
        onToggleTheme={() => {}}
        focusMode
        onToggleFocusMode={() => {}}
      />,
    );
    assert.doesNotMatch(focusedHtml, /aria-label="التنقل الرئيسي"/);
    assert.doesNotMatch(focusedHtml, /aria-label="التنقل للجوال"/);
    assert.doesNotMatch(focusedHtml, /aria-label="إضافة عادة جديدة"/);
    assert.match(focusedHtml, /إيقاع/);
    assert.match(focusedHtml, /data-testid="topbar-focus-toggle"[^>]*aria-pressed="true"/);
    assert.match(focusedHtml, /data-testid="topbar-theme-toggle"/);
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

  it('B2: AnkiAddNoteModal sets tabIndex=-1, dir="auto" on deck select, and disables submit in dry-run mode', () => {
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
    assert.match(html, /tabindex="-1"[^>]*role="dialog"/);
    assert.match(html, /dir="auto"[^>]*data-testid="anki-new-note-deck"/);
    assert.match(html, /data-testid="anki-add-note-dry-run-notice"/);
    assert.match(html, /disabled=""[^>]*data-testid="anki-add-note-submit-btn"/);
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
    assert.match(html, /data-testid="anki-deck-picker-due-pill"[^>]*anki-deck-due-pill-muted[^>]*>0 مستحقة</);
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
    assert.equal(isSafeComposedFieldEdit(parts.text, 'Inhibit {{c2::NKCC2}}'), false);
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
