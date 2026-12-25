import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnkiAddNoteModal } from '../components/AnkiAddNoteModal.tsx';
import { AnkiDeckPicker } from '../components/AnkiDeckPicker.tsx';
import { AnkiImageLightbox } from '../components/AnkiImageLightbox.tsx';
import { isEditableTarget as isIoEditableTarget } from '../components/AnkiIoViewer.tsx';
import {
  AnkiRichCard,
  applySpeechVoice,
  createWordAudioController,
  markupFor,
  pickSpeechVoice,
  type WordAudioElementLike,
} from '../components/AnkiRichCard.tsx';
import { maskBridgeUrl } from '../components/AnkiSettingsView.tsx';
import { AnkiRatingButtons, AnkiView, nextBridgeDraftAfterConnect, resetBridgeDraft } from '../components/AnkiView.tsx';
import { TopBar } from '../components/TopBar.tsx';
import { DEFAULT_ANKI_CONFIG, type AnkiReviewCard, type QueuedEvent, type RichAnkiCard } from '../types/anki.ts';
import type { useAnkiStore } from '../hooks/useAnkiStore.ts';
import { createPreviewState } from './ankiPreview.ts';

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
    // Content-hugging layout: no forced full-height stretching on revealed grid
    assert.doesNotMatch(htmlRevealed, /lg:h-full/);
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
    assert.match(html, /data-testid="anki-dry-run-toggle-btn"/);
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
    assert.match(driveHtml, /data-testid="anki-drive-poller-status"/);
    assert.match(driveHtml, /الدمج التلقائي: نشط/);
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

  it('N2 & N3: dry-run dismiss button uses dark-mode class and dryRunNotice shows on Settings tab', () => {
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
    assert.match(reviewHtml, /data-testid="anki-dry-run-dismiss-btn"[^>]*anki-dry-run-dismiss-btn/);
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
});
