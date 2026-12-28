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
  it('Item 4: .eq-app uses min-h-[100dvh] and .eq-main drops unconditional 4rem bottom padding', () => {
    const app = read('src/App.tsx');
    const shell = read('src/styles/eqaa-shell.css');
    assert.match(app, /eq-app min-h-\[100dvh\]/);
    assert.doesNotMatch(app, /eq-app min-h-screen/);
    assert.doesNotMatch(shell, /padding-bottom:\s*calc\(4rem/);
    assert.match(shell, /padding-bottom:\s*calc\(max\(16px,\s*env\(safe-area-inset-bottom\)\)/);
  });

  it('Item 5: TopBar rounds height, sets --eq-topbar-height: 0px in Focus Mode, and subbars/us-nav stay sticky', () => {
    const topbar = read('src/components/TopBar.tsx');
    const app = read('src/App.tsx');
    const smle = read('src/styles/eqaa-smle.css');
    const tl = read('src/styles/eqaa-timeline.css');
    const indexCss = read('src/index.css');
    const shell = read('src/styles/eqaa-shell.css');

    assert.match(topbar, /Math\.round\(header\.getBoundingClientRect\(\)\.height\)/);
    assert.match(app, /setProperty\('--eq-topbar-height',\s*'0px'\)/);
    assert.match(smle, /\.eq-smle-subbar\s*\{[^}]*position:\s*sticky/s);
    assert.match(smle, /top:\s*var\(--eq-topbar-height,/);
    assert.match(smle, /z-index:\s*20/);
    assert.match(smle, /\.eq-smle-book\[data-many='true'\][^{]*\{[^}]*var\(--eq-topbar-height/s);
    assert.doesNotMatch(smle, /100dvh\s*-\s*180px/);
    assert.match(tl, /\.eq-tl-subbar\s*\{[^}]*position:\s*sticky/s);
    assert.match(tl, /top:\s*var\(--eq-topbar-height,/);
    assert.match(tl, /z-index:\s*20/);
    assert.match(indexCss, /\.us-nav\s*\{[^}]*top:\s*calc\(var\(--eq-topbar-height,\s*53px\)\s*\+\s*16px\)/s);
    assert.doesNotMatch(indexCss, /\.us-nav\s*\{[^}]*top:\s*84px/s);
    assert.match(shell, /\.eq-topbar\s*\{[^}]*position:\s*fixed/s);
    assert.match(shell, /\.eq-topbar\s*\{[^}]*z-index:\s*30/s);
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

  it('Item 7: detects iPadOS desktop UA, reserves physical top-left 88px clearance, and collapses SMLE CTA label', () => {
    const app = read('src/App.tsx');
    const shell = read('src/styles/eqaa-shell.css');
    const ankiCss = read('src/styles/eqaa-anki.css');

    assert.match(app, /data-ipados=/);
    assert.match(app, /MacIntel/);
    assert.match(app, /maxTouchPoints\s*>\s*1/);
    assert.match(app, /className="eq-cta-label">إضافة محاضرة<\/span>/);
    assert.match(shell, /padding-left:\s*max\(88px,\s*env\(safe-area-inset-left\)\)/);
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
