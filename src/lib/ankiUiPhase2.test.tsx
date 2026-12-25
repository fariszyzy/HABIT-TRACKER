import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnkiImageLightbox } from '../components/AnkiImageLightbox.tsx';
import {
  AnkiRichCard,
  applySpeechVoice,
  createWordAudioController,
  markupFor,
  pickSpeechVoice,
  type WordAudioElementLike,
} from '../components/AnkiRichCard.tsx';
import { AnkiView, nextBridgeDraftAfterConnect, resetBridgeDraft } from '../components/AnkiView.tsx';
import { DEFAULT_ANKI_CONFIG, type AnkiReviewCard, type RichAnkiCard } from '../types/anki.ts';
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
        { deckName: 'AnKing Step Deck', specialty: 'Medicine', totalDue: 1, totalCards: 10 },
        { deckName: 'Game English', specialty: 'Language', totalDue: 1, totalCards: 4 },
      ],
      dueCards: [],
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

  it('renders compact 1-row review bar with filter button and content-hugging stage', () => {
    const html = renderToStaticMarkup(
      <AnkiView
        initialSubTab="review"
        store={makeMockStore()}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(html, /data-testid="anki-review-bar"/);
    assert.match(html, /data-testid="anki-deck-select"/);
    assert.match(html, /data-testid="anki-remaining-count"[^>]*>المتبقي 1</);
    assert.match(html, /data-testid="anki-dry-run-toggle-btn"/);
    assert.match(html, /data-testid="anki-filter-btn"[^>]*aria-expanded="false"/);
    // Filter popover starts closed
    assert.doesNotMatch(html, /data-testid="anki-filter-popover"/);
    // Undo hidden when no pending undoable review
    assert.doesNotMatch(html, /data-testid="anki-undo-review"/);
    // Content-hugging stage (no fixed viewport height stretching)
    assert.match(html, /min-h-\[260px\]/);
    assert.doesNotMatch(html, /lg:h-\[calc\(100dvh-76px\)\]/);
  });

  it('renders balanced 2-column Settings layout with compact saved-token pill and conflict row', () => {
    const html = renderToStaticMarkup(
      <AnkiView
        initialSubTab="settings"
        store={makeMockStore({ hasSavedToken: true })}
        lectures={[]}
        theme="light"
        onToggleTheme={() => {}}
        onJumpToSmle={() => {}}
      />,
    );
    assert.match(html, /data-testid="anki-settings-grid"/);
    assert.match(html, /data-testid="anki-settings-col-1"/);
    assert.match(html, /data-testid="anki-settings-col-2"/);
    assert.match(html, /data-testid="anki-saved-token-indicator"/);
    assert.match(html, /data-testid="anki-change-token-btn"/);
    assert.match(html, /data-testid="anki-forget-token-btn"/);
    // Password field collapsed until user chooses "تغيير الرمز"
    assert.doesNotMatch(html, /data-testid="anki-bridge-key-input"/);
    // Compact zero-conflict card
    assert.match(html, /تعارضات المزامنة \(0\)/);
    assert.match(html, /لا توجد تعارضات/);
    // Preview mode card sits inside Column 2 after the other cards
    assert.ok(html.indexOf('data-testid="anki-settings-col-2"') < html.indexOf('data-testid="anki-preview-settings-card"'));
    assert.ok(html.indexOf('تفضيلات المراجعة') < html.indexOf('data-testid="anki-preview-settings-card"'));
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
});
