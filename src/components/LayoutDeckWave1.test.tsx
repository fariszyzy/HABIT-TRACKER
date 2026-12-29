import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnkiSettingsView } from './AnkiSettingsView.tsx';
import { DEFAULT_ANKI_AMBOSS_SETTINGS, DEFAULT_ANKI_CONFIG } from '../types/anki.ts';
import { DEFAULT_PROFILE_SETTINGS } from '../lib/ankiDb.ts';
import type { useAnkiStore } from '../hooks/useAnkiStore.ts';

function read(path: string): string {
  return readFileSync(resolve(path), 'utf8');
}

function makeAnkiStoreWithListing(): ReturnType<typeof useAnkiStore> {
  return {
    config: DEFAULT_ANKI_CONFIG,
    snapshot: {
      status: 'idle',
      isLiveConnected: true,
      lastSyncedAt: null,
      lastError: null,
      decks: [],
      dueCards: [],
      reviewedToday: 0,
      reviewedDateKey: '2026-12-27',
    },
    profiles: [
      {
        profileId: 'p1',
        profileName: 'Faris',
        collectionId: 'c1',
        lastSyncedAt: null,
        cardCount: 0,
        selection: DEFAULT_PROFILE_SETTINGS,
      },
    ],
    profileId: 'p1',
    collectionId: 'c1',
    settings: DEFAULT_PROFILE_SETTINGS,
    reviewCards: [],
    listing: {
      profileId: 'p1',
      profileName: 'Faris',
      collectionId: 'c1',
      syncWriteEnabled: true,
      summary: { activeCards: 120, suspendedCards: 0, totalCards: 120 },
      decks: [
        { id: 1, name: 'AnKing', activeCount: 120, suspendedCount: 0, totalCount: 120 },
        { id: 2, name: 'AnKing::Step 2', activeCount: 100, suspendedCount: 0, totalCount: 100 },
        { id: 3, name: 'AnKing::Step 2::IM', activeCount: 60, suspendedCount: 0, totalCount: 60 },
        { id: 4, name: 'AnKing::Step 2::Surgery', activeCount: 40, suspendedCount: 0, totalCount: 40 },
        { id: 5, name: 'AnKing::Step 1', activeCount: 20, suspendedCount: 0, totalCount: 20 },
      ],
    },
    progress: undefined,
    queue: { pending: 0, backedUp: 0 },
    profileQueue: [],
    hasSavedToken: true,
    bridgeNotice: undefined,
    previewMode: false,
    previewNotice: undefined,
    dryRunMode: false,
    dryRunNotice: undefined,
    online: true,
    mediaUsage: { files: 0, bytes: 0 },
    mediaMessage: undefined,
    driveConnected: false,
    driveReady: false,
    driveLoading: false,
    driveConnecting: false,
    driveBusy: false,
    driveError: undefined,
    ambossSettings: DEFAULT_ANKI_AMBOSS_SETTINGS,
    ambossMeta: {
      hasTemplateSnippet: false,
      hasManualSnippet: false,
      activeSource: null,
      status: 'disabled',
      cachedDefinitionsCount: 0,
    },
    connectBridge: async () => false,
    disconnectBridge: () => {},
    forgetBridgeToken: async () => {},
    reconnectBridge: async () => false,
    syncWithAnkiDesktop: async () => {},
    syncChanges: async () => {},
    updateConfig: async () => {},
    selectProfile: async () => {},
    updateSettings: async () => {},
    updateDeckSpecialty: async () => {},
    linkCardToLecture: async () => {},
    setCardFlag: async () => {},
    toggleFlagCard: async () => {},
    answerCard: async () => {},
    editCard: async () => {},
    readCardMedia: async () => undefined,
    createNote: async () => {},
    createIoNote: async () => {},
    editIoNote: async () => {},
    newNoteModels: [],
    noteDecks: [],
    resolveConflict: async () => {},
    triggerDriveIngest: async () => {},
    undoReview: async () => {},
    clearLibraryMedia: async () => {},
    prepareDrive: async () => {},
    connectDrive: async () => {},
    backup: async () => {},
    disconnectDrive: () => {},
    exportPending: async () => {},
    enterPreviewMode: async () => {},
    exitPreviewMode: () => {},
    triggerPreviewConflict: () => undefined,
    enterDryRunMode: () => {},
    exitDryRunMode: () => {},
    clearDryRunNotice: () => {},
    updateAmbossSettings: async () => {},
    saveManualAmbossSnippet: async () => ({ ok: true }),
    clearManualAmbossCredential: async () => {},
    clearAmbossDefinitionCache: async () => {},
    retryAmbossConnection: async () => {},
    scheduleAmbossDefinitionCachePersist: () => {},
    saveAmbossDefinitionToCard: async () => {},
    reportAmbossStatus: () => {},
    getRatingIntervals: () => undefined,
  } as unknown as ReturnType<typeof useAnkiStore>;
}

describe('Wave 1 Track 3 layout & deck picker regression suite', () => {
  it('Item 4: the bounded shell delegates vertical scroll to the main workspace', () => {
    const app = read('src/App.tsx');
    const shell = read('src/styles/eqaa-shell.css');
    const anki = read('src/styles/eqaa-anki.css');

    assert.match(shell, /\.eq-app\s*\{[^}]*height:\s*var\(--app-vv-height, 100dvh\);[^}]*overflow:\s*clip/s);
    assert.match(shell, /\.eq-main\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain/s);
    assert.doesNotMatch(shell, /--app-kb-page-inset/);
    assert.match(anki, /\.eq-main\.eq-anki-main\s*\{[^}]*overflow:\s*hidden/s);
    assert.match(anki, /\.eq-anki-scroll\s*\{[^}]*overflow-y:\s*auto/s);
    assert.match(app, /mainRef\.current\.scrollTop = 0/);
  });

  it('Item 5: TopBar stays in shell layout and workspace navigation sticks within main', () => {
    const app = read('src/App.tsx');
    const smle = read('src/styles/eqaa-smle.css');
    const tl = read('src/styles/eqaa-timeline.css');
    const indexCss = read('src/index.css');
    const shell = read('src/styles/eqaa-shell.css');

    assert.match(app, /\{!focusMode && \(\s*<TopBar/);
    assert.match(shell, /\.eq-topbar\s*\{[^}]*flex:\s*0 0 auto;[^}]*z-index:\s*30/s);
    assert.doesNotMatch(shell, /\.eq-topbar\s*\{[^}]*position:\s*fixed/s);
    assert.match(smle, /\.eq-smle-subbar\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;[^}]*z-index:\s*20/s);
    assert.match(smle, /\.eq-smle-book\[data-many='true'\]\s*\{[^}]*100cqh/s);
    assert.match(tl, /\.eq-tl-subbar\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;[^}]*z-index:\s*20/s);
    assert.match(indexCss, /\.us-nav\s*\{[^}]*position:\s*sticky;[^}]*top:\s*16px/s);
  });

  it('Item 6: AnkiSettingsView replaces flat select with preAggregated hierarchical AnkiDeckPicker', () => {
    const html = renderToStaticMarkup(
      <AnkiSettingsView
        store={makeAnkiStoreWithListing()}
        run={() => {}}
        section="pc"
        onSectionChange={() => {}}
        previewOpening={false}
        onOpenPreview={() => {}}
        onClosePreview={() => {}}
        onJumpToSmle={() => {}}
        embedded
      />,
    );
    assert.doesNotMatch(html, /data-testid="anki-download-deck-select"/);
    assert.match(html, /data-testid="anki-download-deck-picker-trigger"/);
    assert.match(html, /120 نشطة/);
  });

  it('Item 7: scopes window controls to touch app windows', () => {
    const app = read('src/App.tsx');
    const shell = read('src/styles/eqaa-shell.css');
    const ankiCss = read('src/styles/eqaa-anki.css');

    assert.match(app, /className="eq-cta-label">إضافة محاضرة<\/span>/);
    assert.match(shell, /--eq-window-controls-top:\s*0px/);
    assert.match(shell, /\(pointer: coarse\) and \(display-mode: standalone\)/);
    assert.match(shell, /\.eq-topbar\s*\{[^}]*padding-top:\s*env\(safe-area-inset-top\)/s);
    assert.match(shell, /@media \(width < 980px\)\s*\{\s*\.eq-topbar \.eq-cta-label/);
    assert.match(ankiCss, /\.eq-anki-rim[\s\S]*flex-wrap:\s*wrap/);
  });

  it('Item 8: Focus Mode removes pt-14, moves .eq-focus-exit away from top-left, and calls eqaaNative?.setFocusMode', () => {
    const app = read('src/App.tsx');
    const shell = read('src/styles/eqaa-shell.css');

    assert.doesNotMatch(app, /pt-14/);
    assert.match(app, /window\.eqaaNative\?\.setFocusMode\?\.\(focusMode\)/);
    assert.doesNotMatch(shell, /\.eq-focus-exit\s*\{[^}]*\btop:/s);
    assert.match(shell, /\.eq-focus-exit\s*\{[^}]*bottom:/s);
  });
});
