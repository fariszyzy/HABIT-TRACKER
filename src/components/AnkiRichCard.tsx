import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Volume2, X } from 'lucide-react';
import type {
  AmbossConnectionStatus,
  AmbossDefinition,
  AmbossRecognizedPhrase,
  AnkiAmbossCredential,
  AnkiAmbossSettings,
  RichAnkiCard,
} from '../types/anki';
import {
  type AmbossClearReason,
  applyAmbossHighlights,
  clearAmbossHighlights,
  computeNextAmbossMarkerIndex,
  extractVisibleCardText,
  isAmbossReviewShortcutKey,
  isSafeAmbossMediaUrl,
  shouldDismissAmbossForClearReason,
  updateAmbossMarkerStyle,
} from '../lib/ankiAmboss';
import {
  fetchAmbossDefinition,
  getCachedAmbossDefinition,
  prefetchAmbossDefinitions,
  recognizeAmbossPhrases,
} from '../lib/ankiAmbossClient';
import { parseAnkiCloze, stripAnkiHtml } from '../lib/ankiCloze';
import { formatEditedClozeFragment } from '../lib/ankiFieldHtml';
import {
  ankiTemplate,
  buildPostBodySurfaceOverrideCss,
  createAnkiFrame,
  escapeAnkiMarkup,
  neutralizeNearBlackWrappers,
  parseCssRgba,
  sanitizeAnkiSurfaceBg,
} from '../lib/ankiFrame';
import { mediaNames } from '../lib/ankiMedia';
import { AnkiAmbossPopover, type AmbossAnchorRect } from './AnkiAmbossPopover';
import { AnkiIoViewer } from './AnkiIoViewer';
import { AnkiImageLightbox, type LightboxImage } from './AnkiImageLightbox';

export interface AnkiAmbossFrameConfig {
  profileId: string;
  cardId: number;
  noteId?: number;
  saveTargetField?: string | null;
  isTermSaved?: (pgId: string) => boolean;
  onSaveToCard?: (definition: AmbossDefinition) => Promise<{ ok: boolean; fieldName?: string; alreadySaved?: boolean; reason?: string }>;
  onDefinitionCached?: (profileId: string, definition: AmbossDefinition) => void;
  settings: AnkiAmbossSettings;
  credential: AnkiAmbossCredential | undefined;
  dryRun: boolean;
  previewMode: boolean;
  online: boolean;
  overlayBlocked?: boolean;
  onStatusChange?: (status: AmbossConnectionStatus) => void;
}

interface AmbossSelectionPayload {
  phrase: AmbossRecognizedPhrase;
  anchorRect: AmbossAnchorRect;
  markerEl?: HTMLElement;
  mode: 'hover' | 'click' | 'keyboard';
  restoreFocus: () => void;
}

const AMBOSS_HOVER_OPEN_DELAY_MS = 150;
const AMBOSS_HOVER_CLOSE_GRACE_MS = 220;

function isEditableFrameTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).tagName !== 'string') return false;
  const el = target as HTMLElement;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

function getOrderedAmbossFrameIds(map: Map<string, HTMLIFrameElement>): string[] {
  return [...map.keys()].sort((a, b) => {
    const rank = (id: string) => (id === 'main' ? 0 : id === 'side' ? 1 : 2);
    const diff = rank(a) - rank(b);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
}

const ImageLightboxContext = createContext<((image: LightboxImage) => void) | null>(null);

type ReadMedia = (name: string) => Promise<Blob | undefined>;
export interface CardResourceItem {
  id: string;
  name: string;
  html: string;
}

const control = 'anki-card-btn inline-flex items-center justify-center px-3.5 py-2 text-start text-sm';
const choiceControl = 'anki-card-btn flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-start text-sm';
const resultStyle = (correct: boolean) => correct ? ' anki-choice-correct' : ' anki-choice-wrong';

const CARD_RESOURCE_CSS = `
html:has(body.nightMode),
html:has(body.night_mode) {
  color-scheme: dark;
}
.ht-card {
  line-height: 1.72;
  font-size: 17px;
  padding: 2px 0;
}
.ht-card hr {
  border: none;
  border-top: 1px solid rgba(28, 25, 23, 0.10);
  margin: 14px 0;
}
body.nightMode .ht-card hr,
body.night_mode .ht-card hr {
  border-top-color: #40413e;
}
.ht-card .ht-io-header,
.ht-card .ai-prompt {
  font-size: 17.5px;
  font-weight: 600;
  line-height: 1.65;
  color: #1C1917;
}
body.nightMode .ht-card .ht-io-header,
body.nightMode .ht-card .ai-prompt,
body.night_mode .ht-card .ht-io-header,
body.night_mode .ht-card .ai-prompt {
  color: #f4f2eb;
}
.ht-card .extra,
.ht-card #extra,
.ht-card .ai-explanation,
.ht-card .ai-extra {
  margin-top: 0;
  font-size: 15px;
  line-height: 1.68;
  color: #1C1917;
  text-align: start;
}
.ht-card .ai-explanation + .ai-extra {
  margin-top: 10px;
}
body.nightMode .ht-card .extra,
body.nightMode .ht-card #extra,
body.nightMode .ht-card .ai-explanation,
body.nightMode .ht-card .ai-extra,
body.night_mode .ht-card .extra,
body.night_mode .ht-card #extra,
body.night_mode .ht-card .ai-explanation,
body.night_mode .ht-card .ai-extra {
  color: #f4f2eb;
}
.ht-card .word {
  font-size: 22px;
  font-weight: 700;
  color: #1C1917;
  margin-bottom: 4px;
}
.ht-word-body,
.ht-word-body .sentence,
.ht-word-body .game {
  text-align: center !important;
  margin-inline: auto;
}
.ht-word-body .sentence {
  color: #57534E;
  margin-bottom: 4px;
}
.ht-word-body .game {
  font-size: 13.5px;
  color: #78716C;
}
body.nightMode .ht-word-body .sentence,
body.night_mode .ht-word-body .sentence {
  color: #D2CBC2;
}
body.nightMode .ht-word-body .game,
body.night_mode .ht-word-body .game {
  color: #A8A095;
}
.ht-card img:not(.ht-io img) {
  cursor: zoom-in;
}
.ht-card img:not(.ht-io img):focus-visible {
  outline: 2px solid #A68460;
  outline-offset: 2px;
}
.ht-card .phonetic {
  font-size: 14.5px;
  color: #8C5A2B;
  margin-bottom: 6px;
}
.ht-card .sentence,
.ht-card .meaning {
  font-size: 16px;
  line-height: 1.68;
}
body.nightMode .ht-card .word,
body.night_mode .ht-card .word {
  color: #FAF6F0;
}
body.nightMode .ht-card .phonetic,
body.night_mode .ht-card .phonetic {
  color: #E5C299;
}
.ht-card #text {
  line-height: 1.85;
}
.ht-card #text .cloze:not(.ht-covered),
.ht-card .cloze:not(.ht-covered) {
  color: #1D4ED8 !important;
  background: rgba(37, 99, 235, 0.10) !important;
  border-radius: 6px !important;
  padding: 2px 8px !important;
  font-weight: 600;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
body.nightMode .ht-card #text .cloze:not(.ht-covered),
body.nightMode .ht-card .cloze:not(.ht-covered),
body.night_mode .ht-card #text .cloze:not(.ht-covered),
body.night_mode .ht-card .cloze:not(.ht-covered) {
  color: #95d6b3 !important;
  background: #293e34 !important;
}
body .ht-card .cloze.ht-covered,
body .ht-card .ht-covered {
  color: transparent !important;
  background: #EFE7DA !important;
  border: 1px solid rgba(166, 132, 96, 0.34);
  border-bottom: 2px solid #A68460;
  border-radius: 7px;
  padding: 0.05em 0.44em;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
  transition: background-color 160ms ease, color 160ms ease, border-color 160ms ease;
}
body.nightMode .ht-card .cloze.ht-covered,
body.nightMode .ht-card .ht-covered,
body.night_mode .ht-card .cloze.ht-covered,
body.night_mode .ht-card .ht-covered {
  color: transparent !important;
  background: rgba(215, 192, 144, 0.11) !important;
  border: 1px solid #40413e;
  border-bottom: 2px solid #c6ad7c;
}
body .ht-card [data-ht-cloze] {
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  user-select: none;
}
body .ht-card [data-ht-cloze].ht-covered:hover {
  background: #E6DAC7 !important;
  border-color: rgba(166, 132, 96, 0.55);
}
body.nightMode .ht-card [data-ht-cloze].ht-covered:hover,
body.night_mode .ht-card [data-ht-cloze].ht-covered:hover {
  background: rgba(215, 192, 144, 0.19) !important;
  border-color: #585953;
}
body .ht-card [data-ht-cloze]:focus-visible {
  outline: 2px solid #A68460;
  outline-offset: 2px;
}
body .ht-card .cloze.ht-cloze-progressive.ht-covered,
body .ht-card .ht-cloze-progressive.ht-covered {
  color: #8C5A2B !important;
  background: #EFE7DA !important;
  border: 1px solid rgba(166, 132, 96, 0.34);
  border-bottom: 2px solid #A68460;
  font-weight: 600;
}
body.nightMode .ht-card .cloze.ht-cloze-progressive.ht-covered,
body.night_mode .ht-card .cloze.ht-cloze-progressive.ht-covered,
body.nightMode .ht-card .ht-cloze-progressive.ht-covered,
body.night_mode .ht-card .ht-cloze-progressive.ht-covered {
  color: #d9c395 !important;
  background: rgba(215, 192, 144, 0.11) !important;
  border: 1px solid #40413e;
  border-bottom: 2px solid #c6ad7c;
}
body .ht-card .cloze.ht-cloze-progressive.ht-covered .ht-cloze-q,
body .ht-card .cloze.ht-cloze-progressive.ht-covered .ht-cloze-q * {
  display: inline;
  visibility: visible !important;
}
body .ht-card .cloze.ht-cloze-progressive.ht-covered .ht-cloze-a {
  display: none !important;
}
body .ht-card .cloze.ht-cloze-progressive:not(.ht-covered) .ht-cloze-q {
  display: none !important;
}
body .ht-card .cloze.ht-cloze-progressive:not(.ht-covered) .ht-cloze-a {
  display: inline;
}
.ht-card:has(.ht-resource-panel-content) {
  padding: 14px 16px;
}
.ht-resource-panel-content {
  font-size: 15px;
  line-height: 1.68;
  color: #1C1917;
  text-align: start;
}
.ht-resource-panel-content > :first-child { margin-top: 0; }
.ht-resource-panel-content > :last-child { margin-bottom: 0; }
.ht-resource-panel-content ul,
.ht-resource-panel-content ol { margin: 0.45em 0; padding-inline-start: 1.25rem; }
.ht-resource-panel-content li { margin: 0.25em 0; }
.ht-resource-panel-content img { border-radius: 10px; margin: 10px auto; display: block; }
.ht-resource-panel-content b,
.ht-resource-panel-content strong { color: #1C1917; }
.nightMode .ht-resource-panel-content,
.night_mode .ht-resource-panel-content {
  color: #f4f2eb;
}
.nightMode .ht-resource-panel-content b,
.nightMode .ht-resource-panel-content strong,
.night_mode .ht-resource-panel-content b,
.night_mode .ht-resource-panel-content strong {
  color: #f4f2eb;
}
.ht-resources {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid rgba(28, 25, 23, 0.08);
  display: grid;
  gap: 8px;
}
.ht-resources.ht-resources-io {
  margin-top: 0;
  padding-top: 0;
  border-top: none;
}
.ht-card details.ht-resource,
.ht-card details {
  margin: 0;
  border-radius: 14px;
  border: 1px solid rgba(28, 25, 23, 0.09);
  background: #FFFFFF;
  box-shadow: 0 1px 2px rgba(41, 33, 24, 0.025);
  overflow: hidden;
  text-align: start;
  transition: border-color 160ms ease, box-shadow 160ms ease, background-color 160ms ease;
}
.ht-card details + details {
  margin-top: 8px;
}
.ht-resources details + details {
  margin-top: 0;
}
.ht-card details.ht-resource[open],
.ht-card details[open] {
  border-color: rgba(166, 132, 96, 0.42);
  box-shadow: 0 3px 12px rgba(41, 33, 24, 0.06);
}
.ht-card summary.ht-resource-summary,
.ht-card details > summary {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  padding: 10px 15px;
  box-sizing: border-box;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -0.005em;
  color: #44403C;
  background: transparent;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease;
}
.ht-card summary.ht-resource-summary::-webkit-details-marker,
.ht-card details > summary::-webkit-details-marker {
  display: none;
}
.ht-card summary.ht-resource-summary::marker,
.ht-card details > summary::marker {
  display: none;
  content: "";
}
.ht-card summary.ht-resource-summary:hover,
.ht-card details > summary:hover {
  background: #F6F3EE;
  color: #1C1917;
}
.ht-card summary.ht-resource-summary:focus-visible,
.ht-card details > summary:focus-visible {
  outline: 2px solid #A68460;
  outline-offset: -2px;
  border-radius: 13px;
}
.ht-card details[open] > summary.ht-resource-summary,
.ht-card details[open] > summary {
  background: #F4EFE7;
  color: #1C1917;
  border-bottom: 1px solid rgba(28, 25, 23, 0.08);
}
.ht-card summary.ht-resource-summary::after,
.ht-card details > summary::after {
  content: "";
  flex: none;
  width: 7px;
  height: 7px;
  margin-inline-end: 2px;
  border-right: 1.8px solid currentColor;
  border-bottom: 1.8px solid currentColor;
  opacity: 0.52;
  transform: rotate(45deg) translateY(-2px);
  transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 160ms ease, border-color 160ms ease;
}
.ht-card details[open] > summary.ht-resource-summary::after,
.ht-card details[open] > summary::after {
  transform: rotate(225deg) translateY(-1px);
  opacity: 0.95;
  border-color: #9A6B42;
}
.ht-resource-title {
  min-width: 0;
  flex: 1 1 auto;
}
.ht-resource-body,
.ht-card details > :not(summary) {
  padding: 13px 16px 15px;
  font-size: 15px;
  line-height: 1.65;
  color: #292524;
  text-align: start;
  background: #FFFFFF;
}
.ht-resource-body > :first-child {
  margin-top: 0;
}
.ht-resource-body > :last-child {
  margin-bottom: 0;
}
.ht-resource-body ul,
.ht-resource-body ol {
  margin: 0.45em 0;
  padding-inline-start: 1.35em;
}
.ht-resource-body li {
  margin: 0.25em 0;
}
.ht-resource-body img {
  border-radius: 10px;
  margin-top: 8px;
}
.ht-resource-body b,
.ht-resource-body strong {
  color: #1C1917;
}
.nightMode .ht-resources,
.night_mode .ht-resources {
  border-top-color: #40413e;
}
.nightMode .ht-card details.ht-resource,
.nightMode .ht-card details,
.night_mode .ht-card details.ht-resource,
.night_mode .ht-card details {
  background: #2b2c2b;
  border-color: #40413e;
  box-shadow: 0 2px 5px rgba(16, 17, 16, 0.07), 0 5px 16px rgba(16, 17, 16, 0.05);
}
.nightMode .ht-card details.ht-resource[open],
.nightMode .ht-card details[open],
.night_mode .ht-card details.ht-resource[open],
.night_mode .ht-card details[open] {
  border-color: #585953;
  box-shadow: 0 2px 8px rgba(16, 17, 16, 0.14);
}
.nightMode .ht-card summary.ht-resource-summary,
.nightMode .ht-card details > summary,
.night_mode .ht-card summary.ht-resource-summary,
.night_mode .ht-card details > summary {
  color: #bab9b1;
}
.nightMode .ht-card summary.ht-resource-summary:hover,
.nightMode .ht-card details > summary:hover,
.night_mode .ht-card summary.ht-resource-summary:hover,
.night_mode .ht-card details > summary:hover {
  background: #353633;
  color: #f4f2eb;
}
.nightMode .ht-card details[open] > summary.ht-resource-summary,
.nightMode .ht-card details[open] > summary,
.night_mode .ht-card details[open] > summary.ht-resource-summary,
.night_mode .ht-card details[open] > summary {
  background: #353633;
  color: #f4f2eb;
  border-bottom-color: #40413e;
}
.nightMode .ht-card details[open] > summary.ht-resource-summary::after,
.nightMode .ht-card details[open] > summary::after,
.night_mode .ht-card details[open] > summary.ht-resource-summary::after,
.night_mode .ht-card details[open] > summary::after {
  border-color: #d9c395;
}
.nightMode .ht-resource-body,
.nightMode .ht-card details > :not(summary),
.night_mode .ht-resource-body,
.night_mode .ht-card details > :not(summary) {
  background: #262726;
  color: #f4f2eb;
}
.nightMode .ht-resource-body b,
.nightMode .ht-resource-body strong,
.night_mode .ht-resource-body b,
.night_mode .ht-resource-body strong {
  color: #f4f2eb;
}
@media (prefers-reduced-motion: reduce) {
  .ht-card details,
  .ht-card details > summary,
  .ht-card details > summary::after {
    transition: none !important;
  }
}
`;

interface ClozeHitbox {
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
  hidden: boolean;
}

export function resolveSafeAmbossLightboxImage(image: LightboxImage): LightboxImage | null {
  const safeSrc = isSafeAmbossMediaUrl(image.src);
  if (!safeSrc) return null;
  return { ...image, src: safeSrc };
}

function resolveOpaqueParentBg(host: HTMLElement | null, fallback: string, dark: boolean): string {
  const safeFallback = sanitizeAnkiSurfaceBg(fallback, dark);
  if (!host || typeof window === 'undefined') return safeFallback;
  const rootTheme = host.ownerDocument.documentElement.getAttribute('data-theme');
  if ((dark && rootTheme !== 'dark') || (!dark && rootTheme === 'dark')) {
    return safeFallback;
  }
  let el: HTMLElement | null = host.parentElement;
  while (el) {
    const bg = window.getComputedStyle(el).backgroundColor;
    const parsed = parseCssRgba(bg);
    if (parsed && parsed.a >= 0.99) {
      const lum = (parsed.r + parsed.g + parsed.b) / 3;
      if ((dark && lum < 140) || (!dark && lum > 140)) {
        return bg;
      }
      return safeFallback;
    }
    el = el.parentElement;
  }
  return safeFallback;
}

function CardFrame({
  markup, css, dark, media, covered, revealedIndices, hideMasks, requireImage, onReady, onMeasured, onToggleCloze,
  frameId = 'main', isQuestionSide = false, isActive = true, surfaceBg, amboss, onAmbossSelect, onAmbossHoverLeave, onAmbossDismiss,
  onAmbossOutsideClick, onAmbossEscape, onAmbossCycle, registerFrame,
}: {
  markup: string; css: string; dark: boolean; media: ReadMedia;
  covered: number; revealedIndices?: ReadonlySet<number>; hideMasks: boolean; requireImage: boolean;
  onReady: (ready: boolean) => void;
  onMeasured?: () => void;
  onToggleCloze?: (index: number) => void;
  frameId?: string;
  isQuestionSide?: boolean;
  isActive?: boolean;
  surfaceBg?: string;
  amboss?: AnkiAmbossFrameConfig;
  onAmbossSelect?: (payload: AmbossSelectionPayload) => void;
  onAmbossHoverLeave?: () => void;
  onAmbossDismiss?: (doc?: Document | null) => void;
  onAmbossOutsideClick?: () => void;
  onAmbossEscape?: () => boolean;
  onAmbossCycle?: (direction: 'next' | 'prev') => boolean;
  registerFrame?: (frameId: string, iframe: HTMLIFrameElement | null, phraseLookup?: Map<string, AmbossRecognizedPhrase>) => void;
}) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const resolvedFallbackBg = sanitizeAnkiSurfaceBg(surfaceBg ?? (dark ? '#2b2c2b' : '#FAF8F4'), dark);
  const syncSize = useRef<ResizeObserver>(undefined);
  const sizeFrameRef = useRef<(() => void) | undefined>(undefined);
  const prevIsActiveRef = useRef(isActive);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const cleanupDocListeners = useRef<(() => void) | undefined>(undefined);
  const ambossAbortRef = useRef<AbortController | undefined>(undefined);
  const ambossPrefetchAbortRef = useRef<AbortController | undefined>(undefined);
  const ambossDetachRef = useRef<(() => void) | undefined>(undefined);
  const ambossPhrasesByIdRef = useRef<Map<string, AmbossRecognizedPhrase>>(new Map());
  const ambossScanSeqRef = useRef(0);
  const ambossRevealVerRef = useRef(0);
  const ambossGenKeyRef = useRef('');
  const ambossDocLoadedRef = useRef(false);
  const ambossRef = useRef(amboss);
  ambossRef.current = amboss;
  const onAmbossSelectRef = useRef(onAmbossSelect);
  onAmbossSelectRef.current = onAmbossSelect;
  const onAmbossHoverLeaveRef = useRef(onAmbossHoverLeave);
  onAmbossHoverLeaveRef.current = onAmbossHoverLeave;
  const onAmbossDismissRef = useRef(onAmbossDismiss);
  onAmbossDismissRef.current = onAmbossDismiss;
  const onAmbossOutsideClickRef = useRef(onAmbossOutsideClick);
  onAmbossOutsideClickRef.current = onAmbossOutsideClick;
  const onAmbossEscapeRef = useRef(onAmbossEscape);
  onAmbossEscapeRef.current = onAmbossEscape;
  const onAmbossCycleRef = useRef(onAmbossCycle);
  onAmbossCycleRef.current = onAmbossCycle;
  const onToggleClozeRef = useRef(onToggleCloze);
  onToggleClozeRef.current = onToggleCloze;
  const registerFrameRef = useRef(registerFrame);
  registerFrameRef.current = registerFrame;
  const openLightbox = useContext(ImageLightboxContext);
  const [src, setSrc] = useState('');
  const [missing, setMissing] = useState(0);
  const [failed, setFailed] = useState(false);
  const [hitboxes, setHitboxes] = useState<ClozeHitbox[]>([]);

  const isFrameVisible = useCallback(() => {
    if (!isActiveRef.current) return false;
    const el = iframe.current;
    if (!el || el.closest('.hidden')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }, []);

  const measureHitboxes = useCallback(() => {
    const toggle = onToggleClozeRef.current;
    if (!toggle) {
      setHitboxes(prev => (prev.length ? [] : prev));
      return;
    }
    if (!isFrameVisible()) return;
    const doc = iframe.current?.contentDocument;
    if (!doc) return;
    const next: ClozeHitbox[] = [];
    for (const node of doc.querySelectorAll('[data-ht-cloze]')) {
      if (node.classList.contains('ht-io-mask')) continue;
      const index = Number(node.getAttribute('data-ht-cloze'));
      if (!Number.isFinite(index)) continue;
      const hidden = node.classList.contains('ht-covered');
      // If a revealed Cloze contains AMBOSS markers, keep the parent overlay clear so
      // hover & click reach `.ht-amboss-marker` natively without re-covering the Cloze.
      const hasAmbossMarkers = !hidden && Boolean(node.querySelector('.ht-amboss-marker'));
      if (hasAmbossMarkers) {
        node.setAttribute('data-ht-direct-cloze', '1');
        continue;
      }
      node.removeAttribute('data-ht-direct-cloze');
      const rects = node.getClientRects();
      for (const rect of rects) {
        if (rect.width < 2 || rect.height < 2) continue;
        next.push({
          index,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          hidden,
        });
      }
    }
    setHitboxes(next);
  }, []);

  const clearFrameAmboss = useCallback((doc?: Document | null, reason: AmbossClearReason = 'rescan') => {
    ambossScanSeqRef.current += 1;
    ambossAbortRef.current?.abort();
    ambossAbortRef.current = undefined;
    ambossPrefetchAbortRef.current?.abort();
    ambossPrefetchAbortRef.current = undefined;
    ambossDetachRef.current?.();
    ambossDetachRef.current = undefined;
    ambossPhrasesByIdRef.current.clear();
    const targetDoc = doc ?? iframe.current?.contentDocument;
    clearAmbossHighlights(targetDoc);
    if (reason === 'recover' && targetDoc) {
      onAmbossDismissRef.current?.(targetDoc);
    }
  }, []);

  const runAmbossScan = useCallback((doc: Document) => {
    clearFrameAmboss(doc, 'rescan');
    if (!isActiveRef.current) {
      return;
    }
    const cfg = ambossRef.current;
    // Dry-Run allows read-only AMBOSS lookups in memory; UI Preview strictly blocks everything.
    if (!cfg || !cfg.settings.enabled || cfg.previewMode || !cfg.credential) {
      return;
    }
    if (isQuestionSide && !cfg.settings.showOnQuestion) {
      return;
    }
    const visible = extractVisibleCardText(doc);
    if (!visible.text) {
      return;
    }
    const seq = ++ambossScanSeqRef.current;
    const genKey = [
      cfg.profileId,
      cfg.cardId,
      isQuestionSide ? 'q' : 'a',
      frameId,
      ++ambossRevealVerRef.current,
    ].join('|');
    ambossGenKeyRef.current = genKey;
    const controller = new AbortController();
    ambossAbortRef.current = controller;
    if (cfg.online) cfg.onStatusChange?.('loading');

    void recognizeAmbossPhrases({
      profileId: cfg.profileId,
      text: visible.text,
      credential: cfg.credential,
      signal: controller.signal,
      guard: {
        enabled: cfg.settings.enabled,
        dryRun: cfg.dryRun,
        previewMode: cfg.previewMode,
        online: cfg.online,
      },
    }).then(result => {
      if (
        seq !== ambossScanSeqRef.current ||
        controller.signal.aborted ||
        ambossGenKeyRef.current !== genKey ||
        iframe.current?.contentDocument !== doc
      ) {
        return;
      }
      if (result.status === 'aborted') return;
      if (!result.ok) {
        ambossRef.current?.onStatusChange?.(result.status);
        return;
      }
      ambossRef.current?.onStatusChange?.('ready');
      if (!result.phrases.length) return;

      const phraseMap = ambossPhrasesByIdRef.current;
      phraseMap.clear();
      for (const p of result.phrases) phraseMap.set(p.phraseGroupId, p);

      ambossDetachRef.current = applyAmbossHighlights(doc, result.phrases, {
        highlightColor: ambossRef.current?.settings.highlightColor ?? '#0fcad4',
        onSelect: (phrase, el, mode) => {
          const frameRect = iframe.current?.getBoundingClientRect();
          if (!frameRect) return;
          const markerRect = el.getBoundingClientRect();
          onAmbossSelectRef.current?.({
            phrase,
            mode,
            markerEl: el,
            anchorRect: {
              left: frameRect.left + markerRect.left,
              top: frameRect.top + markerRect.top,
              right: frameRect.left + markerRect.right,
              bottom: frameRect.top + markerRect.bottom,
              width: markerRect.width,
              height: markerRect.height,
            },
            restoreFocus: () => {
              if (el?.isConnected) el.focus();
            },
          });
        },
        onHoverLeave: () => {
          onAmbossHoverLeaveRef.current?.();
        },
      });
      registerFrameRef.current?.(frameId, iframe.current, phraseMap);
      requestAnimationFrame(measureHitboxes);

      // Silently prefetch unique phrase definitions for the active visible card/side.
      const liveCfg = ambossRef.current;
      if (liveCfg && liveCfg.settings.enabled && !liveCfg.previewMode && liveCfg.credential && liveCfg.online) {
        const prefetchController = new AbortController();
        ambossPrefetchAbortRef.current = prefetchController;
        void prefetchAmbossDefinitions({
          profileId: liveCfg.profileId,
          phrases: result.phrases,
          credential: liveCfg.credential,
          signal: prefetchController.signal,
          concurrency: 3,
          guard: {
            enabled: liveCfg.settings.enabled,
            dryRun: liveCfg.dryRun,
            previewMode: liveCfg.previewMode,
            online: liveCfg.online,
          },
          onDefinitionCached: (pId, def) => {
            ambossRef.current?.onDefinitionCached?.(pId, def);
          },
        });
      }
    }).catch(() => {
      if (seq === ambossScanSeqRef.current && !controller.signal.aborted) {
        ambossRef.current?.onStatusChange?.('error');
      }
    });
  }, [clearFrameAmboss, frameId, isQuestionSide, measureHitboxes]);

  useEffect(() => {
    let canceled = false;
    let dispose: (() => void) | undefined;
    ambossDocLoadedRef.current = false;
    clearFrameAmboss(undefined, 'unmount');
    registerFrameRef.current?.(frameId, null);
    setFailed(false);
    setHitboxes([]);
    const framedCss = css ? css + '\n' + CARD_RESOURCE_CSS : CARD_RESOURCE_CSS;
    void createAnkiFrame(markup, framedCss, dark, media, resolvedFallbackBg).then(result => {
      if (canceled) { result.dispose(); return; }
      dispose = result.dispose;
      setSrc(result.html);
      setMissing(result.missing);
      if (!requireImage) onReady(true);
    }).catch(() => {
      if (!canceled) {
        setFailed(true);
        onReady(false);
      }
    });
    return () => {
      canceled = true;
      ambossDocLoadedRef.current = false;
      clearFrameAmboss(undefined, 'unmount');
      registerFrameRef.current?.(frameId, null);
      dispose?.();
      cleanupDocListeners.current?.();
      cleanupDocListeners.current = undefined;
      syncSize.current?.disconnect();
    };
  }, [markup, css, dark, media, requireImage, onReady, clearFrameAmboss, frameId, resolvedFallbackBg]);

  const updateControls = useCallback(() => {
    const doc = iframe.current?.contentDocument;
    if (!doc) return;
    doc.body.classList.toggle('ht-io-hide', hideMasks);
    let recoveredCloze = false;
    for (const node of doc.querySelectorAll('[data-ht-cloze]')) {
      const index = Number(node.getAttribute('data-ht-cloze'));
      const hidden = revealedIndices ? !revealedIndices.has(index) : index >= covered;
      if (node.classList.contains('ht-io-mask')) {
        node.classList.toggle('ht-io-outline', !hidden);
        continue;
      }
      if (node.classList.contains('ht-cloze-front') && !node.classList.contains('ht-cloze-progressive')) continue;
      const wasHidden = node.classList.contains('ht-covered');
      if (hidden && !wasHidden) recoveredCloze = true;
      node.classList.toggle('ht-covered', hidden);
      if (hidden) node.setAttribute('aria-hidden', 'true');
      else node.removeAttribute('aria-hidden');
    }
    if (ambossDocLoadedRef.current) {
      if (recoveredCloze) {
        clearFrameAmboss(doc, 'recover');
      }
      if (isActiveRef.current && prevIsActiveRef.current) {
        runAmbossScan(doc);
      } else if (!isActiveRef.current) {
        clearFrameAmboss(doc, 'rescan');
      }
    }
    if (isFrameVisible()) {
      requestAnimationFrame(measureHitboxes);
    }
  }, [covered, revealedIndices, hideMasks, measureHitboxes, clearFrameAmboss, runAmbossScan, isFrameVisible]);

  useEffect(() => {
    updateControls();
  }, [
    updateControls,
    isActive,
    amboss?.profileId,
    amboss?.cardId,
    amboss?.settings.enabled,
    amboss?.settings.showOnQuestion,
    amboss?.credential,
    amboss?.previewMode,
    amboss?.online,
  ]);

  useEffect(() => {
    const wasActive = prevIsActiveRef.current;
    prevIsActiveRef.current = isActive;
    if (!wasActive && isActive && ambossDocLoadedRef.current) {
      const rafId = requestAnimationFrame(() => {
        const doc = iframe.current?.contentDocument;
        if (!doc?.body) return;
        sizeFrameRef.current?.();
        measureHitboxes();
        if (ambossRef.current?.settings.highlightColor) {
          updateAmbossMarkerStyle(doc, ambossRef.current.settings.highlightColor);
        }
        const cfg = ambossRef.current;
        if (cfg && cfg.settings.enabled && !cfg.previewMode && cfg.credential) {
          runAmbossScan(doc);
        }
      });
      return () => cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [isActive, measureHitboxes, runAmbossScan]);

  // Update active iframe marker underline color immediately without re-fetching.
  useEffect(() => {
    if (amboss?.settings.highlightColor) {
      updateAmbossMarkerStyle(iframe.current?.contentDocument, amboss.settings.highlightColor);
    }
  }, [amboss?.settings.highlightColor]);

  return (
    <div>
      {failed ? <p role="alert">تعذّر تجهيز محتوى البطاقة.</p> : src ? (
        <div className="relative">
          <iframe ref={iframe} title="محتوى بطاقة أنكي" sandbox="allow-same-origin" srcDoc={src}
            className="block w-full min-w-0 rounded-lg" style={{ height: 96, colorScheme: dark ? 'dark' : 'light', backgroundColor: resolvedFallbackBg }}
            onLoad={() => {
              const doc = iframe.current?.contentDocument;
              if (!doc?.body) return;
              const effectiveBg = resolveOpaqueParentBg(iframe.current, resolvedFallbackBg, dark);
              if (iframe.current) {
                iframe.current.style.backgroundColor = effectiveBg;
              }
              doc.documentElement.style.setProperty('background-color', effectiveBg, 'important');
              doc.documentElement.style.setProperty('background-image', 'none', 'important');
              doc.body.style.setProperty('background-color', effectiveBg, 'important');
              doc.body.style.setProperty('background-image', 'none', 'important');
              const mainCard = doc.querySelector<HTMLElement>('main.ht-card');
              if (mainCard) {
                mainCard.style.setProperty('background-color', effectiveBg, 'important');
                mainCard.style.setProperty('background-image', 'none', 'important');
              }
              const postBodyStyle = doc.getElementById('ht-post-body-override');
              if (postBodyStyle) {
                postBodyStyle.textContent = buildPostBodySurfaceOverrideCss(effectiveBg);
              }
              if (dark) {
                neutralizeNearBlackWrappers(doc);
              }
              ambossDocLoadedRef.current = true;
              registerFrameRef.current?.(frameId, iframe.current, ambossPhrasesByIdRef.current);
              cleanupDocListeners.current?.();
              cleanupDocListeners.current = undefined;
              updateControls();
              const zoomableImages = doc.querySelectorAll<HTMLImageElement>('img');
              for (const img of zoomableImages) {
                if (img.closest('.ht-io')) continue;
                img.setAttribute('tabindex', '0');
                img.setAttribute('role', 'button');
                img.dataset.htZoomable = '1';
                if (!img.getAttribute('aria-label') && !img.alt) {
                  img.setAttribute('aria-label', 'تكبير الصورة');
                }
              }

              const onDocPointerDown = (event: PointerEvent) => {
                const rawTarget = event.target as { closest?: (selector: string) => Element | null } | null;
                if (typeof rawTarget?.closest === 'function' && rawTarget.closest('.ht-amboss-marker')) return;
                onAmbossOutsideClickRef.current?.();
              };

              const onDocClickDirect = (event: MouseEvent) => {
                const rawTarget = event.target as { closest?: (selector: string) => Element | null } | null;
                if (typeof rawTarget?.closest === 'function' && rawTarget.closest('.ht-amboss-marker')) return;
                if (openLightbox) {
                  const img = typeof rawTarget?.closest === 'function' ? rawTarget.closest('img') as HTMLImageElement | null : null;
                  if (img && !img.closest('.ht-io')) {
                    const imgSrc = img.currentSrc || img.getAttribute('src') || '';
                    if (imgSrc) {
                      event.preventDefault();
                      event.stopPropagation();
                      openLightbox({
                        src: imgSrc,
                        alt: img.alt || '',
                        restoreFocus: () => {
                          if (img.isConnected) img.focus();
                        },
                      });
                      return;
                    }
                  }
                }
                const directCloze = typeof rawTarget?.closest === 'function' ? rawTarget.closest('[data-ht-direct-cloze="1"]') : null;
                if (directCloze && onToggleClozeRef.current) {
                  const idx = Number(directCloze.getAttribute('data-ht-cloze'));
                  if (Number.isFinite(idx)) {
                    event.stopPropagation();
                    onToggleClozeRef.current(idx);
                  }
                }
              };

              const onDocKeyDownCapture = (event: KeyboardEvent) => {
                if (event.key === 'Escape') {
                  if (onAmbossEscapeRef.current?.()) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (typeof event.stopImmediatePropagation === 'function') {
                      event.stopImmediatePropagation();
                    }
                  }
                  return;
                }
                if (event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && !isEditableFrameTarget(event.target)) {
                  const key = event.key.toLowerCase();
                  if (key === 'f' || key === 'd') {
                    if (onAmbossCycleRef.current?.(key === 'f' ? 'next' : 'prev')) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                    return;
                  }
                }
                if (openLightbox && (event.key === 'Enter' || event.key === ' ')) {
                  const rawTarget = event.target as { closest?: (selector: string) => Element | null } | null;
                  if (typeof rawTarget?.closest === 'function' && rawTarget.closest('.ht-amboss-marker')) return;
                  const img = typeof rawTarget?.closest === 'function' ? rawTarget.closest('img') as HTMLImageElement | null : null;
                  if (!img || img.closest('.ht-io')) return;
                  const imgSrc = img.currentSrc || img.getAttribute('src') || '';
                  if (!imgSrc) return;
                  event.preventDefault();
                  event.stopPropagation();
                  openLightbox({
                    src: imgSrc,
                    alt: img.alt || '',
                    restoreFocus: () => {
                      if (img.isConnected) img.focus();
                    },
                  });
                }
              };

              doc.addEventListener('pointerdown', onDocPointerDown);
              doc.addEventListener('click', onDocClickDirect);
              doc.addEventListener('keydown', onDocKeyDownCapture, true);
              cleanupDocListeners.current = () => {
                doc.removeEventListener('pointerdown', onDocPointerDown);
                doc.removeEventListener('click', onDocClickDirect);
                doc.removeEventListener('keydown', onDocKeyDownCapture, true);
              };
              syncSize.current?.disconnect();
              const size = () => {
                if (!iframe.current || !isFrameVisible()) return;
                const height = Math.ceil(Math.max(doc.body.scrollHeight, doc.body.getBoundingClientRect().height));
                iframe.current.style.height = Math.min(1800, Math.max(48, height + 2)) + 'px';
                requestAnimationFrame(measureHitboxes);
              };
              sizeFrameRef.current = size;
              syncSize.current = new ResizeObserver(size);
              syncSize.current.observe(doc.body);
              size();
              onMeasured?.();
              if (requireImage) {
                const image = doc.querySelector<HTMLImageElement>('.ht-io img');
                onReady(Boolean(image?.complete && image.naturalWidth > 0));
              }
            }}
          />
          {onToggleCloze && hitboxes.length > 0 && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg">
              {hitboxes.map((hit, rectIdx) => (
                <button
                  key={`${hit.index}-${rectIdx}`}
                  type="button"
                  data-testid={`anki-cloze-hit-${hit.index}`}
                  aria-label={hit.hidden ? 'إظهار الإجابة المخفية' : 'إخفاء الإجابة'}
                  aria-expanded={!hit.hidden}
                  onClick={() => onToggleCloze(hit.index)}
                  className="pointer-events-auto absolute rounded-[7px] bg-transparent cursor-pointer touch-manipulation transition-colors hover:bg-[#A68460]/12 active:bg-[#A68460]/20 focus-visible:outline-2 focus-visible:outline-[#A68460]"
                  style={{
                    left: Math.max(0, hit.left - 2),
                    top: Math.max(0, hit.top - 2),
                    width: Math.max(24, hit.width + 4),
                    height: Math.max(24, hit.height + 4),
                  }}
                />
              ))}
            </div>
          )}
        </div>
      ) : <p role="status">جارٍ عرض البطاقة…</p>}
      {missing > 0 && <p className="px-3 text-sm" role="status">وسائط غير محفوظة لهذه البطاقة ({missing})</p>}
    </div>
  );
}

function normalized(value: string | null) {
  if (!value || !/^\d*\.?\d+(?:e-\d+)?$/i.test(value)) return NaN;
  const number = Number(value);
  return number >= 0 && number <= 1 ? number : NaN;
}

function maskStyle(node: Element) {
  const shape = node.getAttribute('data-shape');
  const left = normalized(node.getAttribute('data-left') ?? '0');
  const top = normalized(node.getAttribute('data-top') ?? '0');
  if (!Number.isFinite(left) || !Number.isFinite(top) || Number(node.getAttribute('data-angle') ?? 0) !== 0) return undefined;
  if (shape === 'polygon') {
    const pairs = (node.getAttribute('data-points') ?? '').trim().split(/\s+/).map(pair => pair.split(',').map(normalized));
    if (pairs.length < 3 || pairs.length > 100 || pairs.some(pair => pair.length !== 2 || pair.some(n => !Number.isFinite(n)))) return undefined;
    const minX = Math.min(...pairs.map(([x]) => x));
    const minY = Math.min(...pairs.map(([, y]) => y));
    const points = pairs.map(([x, y]) => [x - minX + left, y - minY + top]);
    const area = points.reduce((sum, [x, y], index) => {
      const [nextX, nextY] = points[(index + 1) % points.length];
      return sum + x * nextY - y * nextX;
    }, 0);
    if (Math.abs(area) < 1e-8 || points.some(([x, y]) => x > 1.0001 || y > 1.0001)) return undefined;
    return 'inset:0;clip-path:polygon(' + points.map(([x, y]) => x * 100 + '% ' + y * 100 + '%').join(',') + ')';
  }
  if (shape !== 'rect' && shape !== 'ellipse') return undefined;
  const width = shape === 'ellipse' ? 2 * normalized(node.getAttribute('data-rx')) : normalized(node.getAttribute('data-width'));
  const height = shape === 'ellipse' ? 2 * normalized(node.getAttribute('data-ry')) : normalized(node.getAttribute('data-height'));
  if (!width || !height || left + width > 1.0001 || top + height > 1.0001) return undefined;
  return 'left:' + left * 100 + '%;top:' + top * 100 + '%;width:' + width * 100 + '%;height:' + height * 100 + '%' +
    (shape === 'ellipse' ? ';border-radius:50%' : '');
}

function imageOcclusion(card: RichAnkiCard, revealed: boolean) {
  const source = ankiTemplate(card.question).content;
  const elements = source.querySelectorAll('[data-shape][data-ordinal]');
  const img = ankiTemplate(card.fields.Image).content.querySelector('img');
  if (!elements.length || elements.length > 400 || !img?.getAttribute('src')) return undefined;
  let targets = 0;
  const stepwise = revealed && card.oneByOne;
  const masks: string[] = [];
  for (const node of elements) {
    const ordinal = Number(node.getAttribute('data-ordinal'));
    const active = ordinal === card.ordinal;
    if (active) targets++;
    if (!active && !/^(?:1|true)$/i.test(node.getAttribute('data-occludeInactive') ?? '')) continue;
    const style = maskStyle(node);
    if (style === undefined) return undefined;
    const marker = active ? revealed && !stepwise ? 'ht-io-outline' : 'ht-io-target' : '';
    const step = active && stepwise ? ' data-ht-cloze="' + (targets - 1) + '"' : '';
    masks.push('<span class="ht-io-mask ' + marker + '" style="' + style + '"' + step + '></span>');
  }
  if (!targets) return undefined;
  return { html: '<div>' + (card.fields.Header ?? '') + '</div><div class="ht-io">' + img.outerHTML + masks.join('') +
    '</div>' + (revealed ? '<div>' + (card.fields['Back Extra'] ?? '') + '</div>' : ''),
  count: stepwise ? targets : 0 };
}

const resourceIds: Record<string, string> = {
  'Lecture Notes': 'notes', 'Missed Questions': 'missed', Pathoma: 'pathoma', 'Boards and Beyond': 'bnb',
  'AI HELP': 'aihelp', 'First Aid': 'firstaid', Sketchy: 'sketchy', 'Sketchy 2': 'sketchy2',
  'Sketchy Extra': 'sketchyextra', Picmonic: 'picmonic', Pixorize: 'pixorize', Physeo: 'physeo',
  Bootcamp: 'bootcamp', OME: 'ome', 'Additional Resources': 'additional',
};

export function applyProgressiveClozeToggle(
  prev: ReadonlySet<number>,
  index: number,
  total: number,
): { next: Set<number>; shouldRevealAll: boolean } {
  const next = new Set(prev);
  if (next.has(index)) next.delete(index);
  else next.add(index);
  return {
    next,
    shouldRevealAll: total > 0 && next.size >= total,
  };
}

function stripBeforeAnswerHr(html: string) {
  const hrMatch = /<hr\b[^>]*id=["']?answer\b[^>]*>/i.exec(html);
  return hrMatch ? { front: html.slice(0, hrMatch.index), extra: html.slice(hrMatch.index + hrMatch[0].length).trim() } : { front: html, extra: '' };
}

function extractClozeRegion(html: string) {
  const source = ankiTemplate(html).content;
  const targets = source.querySelectorAll('#text');
  const region = targets[0] ?? source;
  const clozes = [...region.querySelectorAll('.cloze')];
  return { source, hasTextTarget: targets.length > 0, region, clozes };
}

export function markupFor(card: RichAnkiCard, revealed: boolean) {
  const fields = card.fields;
  const div = (value?: string, name = '') => value?.trim() ? '<div class="' + name + '" dir="auto">' + value + '</div>' : '';
  if (card.mode === 'io' || card.mode === 'io-one-by-one') return undefined;
  if (card.mode === 'cloze' || card.mode === 'anking') {
    let original = revealed ? card.answer : card.question;
    let frontCount = 0;
    let progressiveEditedHtml: string | undefined;
    if (card.editedCloze !== undefined) {
      const text = (value: string) => formatEditedClozeFragment(value);
      const segments = parseAnkiCloze(card.editedCloze, card.ordinal);
      const targetTotal = segments.filter(segment => segment.type === 'cloze' && segment.isTarget).length;
      if (!revealed && targetTotal > 1) {
        let idx = 0;
        frontCount = targetTotal;
        progressiveEditedHtml = segments.map(segment => {
          if (segment.type === 'text') return text(segment.text);
          if (!segment.isTarget) return text(segment.answer);
          const currentIdx = idx++;
          return '<span class="cloze ht-cloze-progressive ht-covered" data-ht-cloze="' + currentIdx + '">' +
            '<span class="ht-cloze-q">' + text('[' + (segment.hint ?? '…') + ']') + '</span>' +
            '<span class="ht-cloze-a">' + text(segment.answer) + '</span></span>';
        }).join('');
      } else {
        original = '<div id="text">' + segments.map(segment => {
          if (segment.type === 'text') return text(segment.text);
          if (!segment.isTarget) return text(segment.answer);
          return '<span class="cloze">' + text(revealed ? segment.answer : '[' + (segment.hint ?? '…') + ']') + '</span>';
        }).join('') + '</div>';
      }
    }
    let html = '';
    let splitExtra = '';
    let hasTextTarget = false;
    let count = 0;
    if (progressiveEditedHtml !== undefined) {
      html = '<div id="text" dir="auto">' + progressiveEditedHtml + (card.clozeAttachments ?? '') + '</div>';
      hasTextTarget = true;
    } else {
      const extracted = extractClozeRegion(original);
      const { source, clozes } = extracted;
      hasTextTarget = extracted.hasTextTarget;
      if (!clozes.length) return undefined;
      if (revealed && card.oneByOne) {
        clozes.forEach((cloze, index) => {
          cloze.setAttribute('data-ht-cloze', String(index));
        });
        count = clozes.length;
      } else if (!revealed) {
        frontCount = clozes.length;
        if (clozes.length > 1) {
          const answerExtracted = extractClozeRegion(card.answer);
          const answerClozes = answerExtracted.clozes;
          if (answerClozes.length === clozes.length) {
            clozes.forEach((cloze, index) => {
              const qHtml = cloze.innerHTML;
              const aHtml = answerClozes[index].innerHTML;
              cloze.className = 'cloze ht-cloze-progressive ht-covered';
              cloze.setAttribute('data-ht-cloze', String(index));
              cloze.innerHTML = '<span class="ht-cloze-q">' + qHtml + '</span><span class="ht-cloze-a">' + aHtml + '</span>';
            });
          } else {
            frontCount = 1;
            clozes.forEach((cloze, index) => {
              cloze.setAttribute('data-ht-cloze', String(index));
              cloze.classList.add('ht-cloze-front');
            });
          }
        } else {
          clozes.forEach((cloze, index) => {
            cloze.setAttribute('data-ht-cloze', String(index));
            cloze.classList.add('ht-cloze-front');
          });
        }
      }
      // Prefer Anki's rendered cloze spans. They handle the collection's cloze
      // syntax, including nesting and the difference between active ordinals.
      const targets = source.querySelectorAll('#text');
      let front = targets[0]?.innerHTML ?? [...source.childNodes].map(node =>
        node.nodeType === Node.ELEMENT_NODE ? (node as Element).outerHTML :
          node.nodeType === Node.TEXT_NODE ? escapeAnkiMarkup(node.textContent ?? '') : '').join('');
      if (!hasTextTarget) {
        const split = stripBeforeAnswerHr(front);
        front = split.front;
        if (revealed) splitExtra = split.extra;
      }
      html = '<div id="text" dir="auto">' + front + (card.clozeAttachments ?? '') + '</div>';
    }
    const extra = fields.Extra ?? fields['Back Extra'];
    let sideHtml = '';
    if (revealed && hasTextTarget && extra?.trim()) {
      sideHtml = '<div class="extra" id="extra" dir="auto">' + extra + '</div>';
    } else if (revealed && card.editedExtra !== undefined && card.editedExtra.trim()) {
      sideHtml = div(card.editedExtra, 'extra');
    } else if (revealed && splitExtra) {
      sideHtml = '<div class="extra" id="extra" dir="auto">' + splitExtra + '</div>';
    }
    const resources: { name: string; id: string; html: string }[] = [];
    if (revealed && card.mode === 'anking') {
      for (const [name, id] of Object.entries(resourceIds)) {
        if (fields[name]?.trim()) {
          resources.push({
            name,
            id,
            html: '<div class="ht-resource-panel-content" id="' + id + '" dir="auto">' + fields[name] + '</div>',
          });
        }
      }
    }
    return {
      html,
      sideHtml,
      sideLabel: 'EXTRA',
      sideTone: 'neutral' as const,
      count,
      frontCount,
      resources,
    };
  }
  const sideExtras = revealed ? div(fields.Explanation, 'ai-explanation') + div(fields.Extra, 'ai-extra') : '';
  const modeContent = {
    basic: () => ({
      html: div(fields.Front),
      sideHtml: revealed ? div(fields.Back) : '',
      sideLabel: 'ANSWER',
      sideTone: 'answer' as const,
    }),
    typed: () => ({
      html: div(fields.Front),
      sideHtml: revealed ? div(fields.Back) : '',
      sideLabel: 'ANSWER',
      sideTone: 'answer' as const,
    }),
    word: () => {
      const body = div(fields.Sentence, 'sentence') + div(fields.Game, 'game');
      return {
        html: body ? '<div class="ht-word-body">' + body + '</div>' : '',
        sideHtml: revealed
          ? div(fields.Phonetic, 'phonetic') + div(fields.Meaning, 'meaning') + div(fields.Picture, 'picture')
          : '',
        sideLabel: 'ANSWER',
        sideTone: 'answer' as const,
      };
    },
    mcq: () => ({
      html: div(fields.Question, 'ai-prompt'),
      sideHtml: sideExtras,
      sideLabel: 'EXPLANATION',
      sideTone: 'neutral' as const,
    }),
    match: () => ({
      html: div(fields.Prompt, 'ai-prompt'),
      sideHtml: sideExtras,
      sideLabel: 'EXPLANATION',
      sideTone: 'neutral' as const,
    }),
  }[card.mode]();
  return {
    ...modeContent,
    count: 0,
    frontCount: 0,
    resources: [] as { name: string; id: string; html: string }[],
  };
}

function Mcq({ card, revealed }: { card: RichAnkiCard; revealed: boolean }) {
  const [choice, setChoice] = useState<number>();
  const isCorrect = choice !== undefined && choice === card.correctIndex;
  return <div className="grid gap-2.5">
    {card.choices?.map((text, index) => (
      <button type="button" key={index} dir="auto" aria-pressed={choice === index} disabled={revealed}
        className={choiceControl + (choice === index || revealed && index === card.correctIndex
          ? resultStyle(index === card.correctIndex) : '')}
        onClick={() => setChoice(index)}>
        <span className="min-w-0 flex-1">{stripAnkiHtml(text)}</span>
      </button>
    ))}
    {choice !== undefined && (
      <p role="status" className={`anki-status-banner ${isCorrect ? 'anki-status-success' : 'anki-status-error'}`}>
        {isCorrect ? 'اختيار صحيح' : 'اختيار غير صحيح'}
      </p>
    )}
  </div>;
}

function Match({ pairs, revealed }: { pairs: [string, string][]; revealed: boolean }) {
  const [left, setLeft] = useState<number>();
  const [links, setLinks] = useState<Record<number, number>>({});
  const [checked, setChecked] = useState(false);
  const right = useMemo(() => {
    const order = pairs.map((_, index) => index);
    for (let index = order.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [order[index], order[other]] = [order[other], order[index]];
    }
    return order;
  }, [pairs]);
  if (revealed) {
    return (
      <dl className="grid gap-2">
        {pairs.map(([key, value], index) => (
          <div key={index} className="anki-match-row grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-4 px-3.5 py-2.5 text-sm" dir="auto">
            <dt className="font-semibold text-[#1C1917]">{stripAnkiHtml(key)}</dt>
            <dd className="text-[#57534E] sm:border-s sm:border-[#1C1917]/10 sm:ps-3.5">{stripAnkiHtml(value)}</dd>
          </div>
        ))}
      </dl>
    );
  }
  const correctCount = pairs.filter((_, index) => links[index] === index).length;
  return <div className="grid gap-3">
    <div className="grid grid-cols-2 gap-2.5" dir="ltr">
      <div className="grid content-start gap-2">{pairs.map(([key], index) => {
        const isSelected = index === left;
        const isLinked = links[index] !== undefined;
        return (
          <button
            type="button"
            className={choiceControl + (isSelected ? ' anki-choice-selected' : isLinked ? ' anki-choice-linked' : '')}
            key={index}
            dir="auto"
            aria-pressed={isSelected}
            onClick={() => setLeft(isSelected ? undefined : index)}
          >
            <span className="min-w-0 flex-1">{stripAnkiHtml(key)}</span>
            {isLinked && <span className="font-mono text-xs font-bold text-[#A68460] tabular-nums shrink-0">{index + 1}</span>}
          </button>
        );
      })}</div>
      <div className="grid content-start gap-2">{right.map(index => {
        const match = Object.entries(links).find(([, value]) => value === index)?.[0];
        return (
          <button
            type="button"
            className={choiceControl + (match !== undefined ? ' anki-choice-linked' : '')}
            key={index}
            disabled={left === undefined}
            dir="auto"
            onClick={() => {
              if (left === undefined) return;
              setLinks(previous => ({ ...Object.fromEntries(Object.entries(previous).filter(([, value]) => value !== index)), [left]: index }));
              setLeft(undefined);
              setChecked(false);
            }}
          >
            <span className="min-w-0 flex-1">{stripAnkiHtml(pairs[index][1])}</span>
            {match !== undefined && <span className="font-mono text-xs font-bold text-[#A68460] tabular-nums shrink-0">{Number(match) + 1}</span>}
          </button>
        );
      })}</div>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={control} disabled={Object.keys(links).length !== pairs.length}
        onClick={() => setChecked(true)}>تحقّق من المطابقة</button>
      <button type="button" className={control} onClick={() => { setLinks({}); setLeft(undefined); setChecked(false); }}>مسح الاختيارات</button>
    </div>
    {checked && (
      <p role="status" className={`anki-status-banner tabular-nums ${
        correctCount === pairs.length ? 'anki-status-success' : correctCount === 0 ? 'anki-status-error' : 'anki-status-neutral'
      }`}>
        المطابقات الصحيحة {correctCount} / {pairs.length}
      </p>
    )}
  </div>;
}

export interface SpeechVoiceLike {
  lang: string;
  localService: boolean;
}

export function pickSpeechVoice<T extends SpeechVoiceLike>(voices: readonly T[], isArabic: boolean): T | undefined {
  if (isArabic) {
    const localArabic = voices.filter(candidate => candidate.localService && /^ar(?:-|$)/i.test(candidate.lang));
    const anyArabic = voices.filter(candidate => /^ar(?:-|$)/i.test(candidate.lang));
    return localArabic[0] ?? anyArabic[0];
  }
  const localEnglish = voices.filter(candidate => candidate.localService && /^en(?:-|$)/i.test(candidate.lang));
  const anyEnglish = voices.filter(candidate => /^en(?:-|$)/i.test(candidate.lang));
  return localEnglish.find(candidate => candidate.lang === 'en-US') ??
    localEnglish[0] ??
    anyEnglish.find(candidate => candidate.lang === 'en-US') ??
    anyEnglish[0];
}

export function applySpeechVoice<T extends SpeechVoiceLike>(
  utterance: { voice: T | null; lang: string },
  voices: readonly T[],
  isArabic: boolean,
) {
  const chosen = pickSpeechVoice(voices, isArabic);
  if (chosen) {
    utterance.voice = chosen;
    utterance.lang = chosen.lang;
  } else {
    utterance.lang = isArabic ? 'ar' : 'en-US';
  }
}

export interface WordAudioElementLike {
  play: () => Promise<void>;
  pause: () => void;
  setEnded: (handler: (() => void) | null) => void;
  setError: (handler: (() => void) | null) => void;
}

export interface WordAudioControllerDeps {
  media: ReadMedia;
  createObjectUrl: (blob: Blob) => string;
  revokeObjectUrl: (url: string) => void;
  createAudio: (url: string) => WordAudioElementLike;
  speak: (onDone: () => void) => boolean;
  cancelSpeech: () => void;
  onPlayingChange: (playing: boolean) => void;
}

export function createWordAudioController(deps: WordAudioControllerDeps) {
  let playSeq = 0;
  let active = false;
  let disposed = false;
  let audio: WordAudioElementLike | null = null;
  let objectUrl: string | null = null;

  const cleanupAudio = (player?: WordAudioElementLike, url?: string) => {
    if (!player || audio === player) {
      if (audio) {
        audio.setEnded(null);
        audio.setError(null);
        audio.pause();
        audio = null;
      }
    } else {
      player.setEnded(null);
      player.setError(null);
      player.pause();
    }
    if (!url || objectUrl === url) {
      if (objectUrl) {
        const previous = objectUrl;
        objectUrl = null;
        deps.revokeObjectUrl(previous);
      }
    } else {
      deps.revokeObjectUrl(url);
    }
  };

  const stop = () => {
    playSeq += 1;
    active = false;
    cleanupAudio();
    deps.cancelSpeech();
    if (!disposed) deps.onPlayingChange(false);
  };

  const speakIfCurrent = (seq: number) => {
    if (disposed || seq !== playSeq) return;
    const started = deps.speak(() => {
      if (seq !== playSeq) return;
      active = false;
      if (!disposed) deps.onPlayingChange(false);
    });
    if (!started) {
      active = false;
      if (!disposed) deps.onPlayingChange(false);
    }
  };

  const play = async (attachedAudioName?: string) => {
    if (active) {
      stop();
      return;
    }
    const seq = ++playSeq;
    active = true;
    cleanupAudio();
    deps.cancelSpeech();
    if (!disposed) deps.onPlayingChange(true);

    if (attachedAudioName) {
      let blob: Blob | undefined;
      try {
        blob = await deps.media(attachedAudioName);
      } catch {
        blob = undefined;
      }
      if (disposed || seq !== playSeq) return;
      if (blob) {
        if (objectUrl) {
          const previous = objectUrl;
          objectUrl = null;
          deps.revokeObjectUrl(previous);
        }
        const url = deps.createObjectUrl(blob);
        objectUrl = url;
        const player = deps.createAudio(url);
        audio = player;
        let fallbackTriggered = false;
        const fallbackOnce = () => {
          if (fallbackTriggered) return;
          fallbackTriggered = true;
          cleanupAudio(player, url);
          speakIfCurrent(seq);
        };
        player.setEnded(() => {
          cleanupAudio(player, url);
          if (seq === playSeq) {
            active = false;
            if (!disposed) deps.onPlayingChange(false);
          }
        });
        player.setError(() => {
          fallbackOnce();
        });
        try {
          await player.play();
          if (disposed || seq !== playSeq) {
            cleanupAudio(player, url);
          }
          return;
        } catch {
          fallbackOnce();
          return;
        }
      }
    }

    speakIfCurrent(seq);
  };

  const dispose = () => {
    disposed = true;
    stop();
  };

  return { play, stop, dispose };
}

function WordCardHeader({
  word,
  audioMarkup,
  media,
}: {
  word: string;
  audioMarkup?: string;
  media: ReadMedia;
}) {
  const [playing, setPlaying] = useState(false);
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const plainWord = stripAnkiHtml(word ?? '').trim();
  const isArabic = /[\u0600-\u06FF]/.test(plainWord) && !/[A-Za-z]/.test(plainWord);
  const wordRef = useRef(plainWord);
  wordRef.current = plainWord;
  const isArabicRef = useRef(isArabic);
  isArabicRef.current = isArabic;
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const controllerRef = useRef<ReturnType<typeof createWordAudioController> | null>(null);

  const attachedAudioName = useMemo(() => {
    if (!audioMarkup?.trim()) return undefined;
    for (const name of mediaNames(audioMarkup)) {
      if (/\.(?:mp3|wav|ogg|oga|opus|m4a|aac|flac|webm)$/i.test(name)) return name;
    }
    return undefined;
  }, [audioMarkup]);

  useEffect(() => {
    const speech = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    const syncVoices = () => {
      if (speech) voicesRef.current = speech.getVoices();
    };
    syncVoices();
    speech?.addEventListener('voiceschanged', syncVoices);

    const controller = createWordAudioController({
      media: name => mediaRef.current(name),
      createObjectUrl: blob => URL.createObjectURL(blob),
      revokeObjectUrl: url => URL.revokeObjectURL(url),
      createAudio: url => {
        const el = new Audio(url);
        return {
          play: () => el.play(),
          pause: () => el.pause(),
          setEnded: handler => { el.onended = handler; },
          setError: handler => { el.onerror = handler; },
        };
      },
      speak: onDone => {
        const text = wordRef.current;
        if (!text || !speech || typeof SpeechSynthesisUtterance === 'undefined') return false;
        const utterance = new SpeechSynthesisUtterance(text);
        const voices = voicesRef.current.length ? voicesRef.current : speech.getVoices();
        applySpeechVoice(utterance, voices, isArabicRef.current);
        utterance.onend = onDone;
        utterance.onerror = onDone;
        speech.speak(utterance);
        return true;
      },
      cancelSpeech: () => {
        speech?.cancel();
      },
      onPlayingChange: setPlaying,
    });
    controllerRef.current = controller;

    return () => {
      speech?.removeEventListener('voiceschanged', syncVoices);
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.stop();
  }, [plainWord, attachedAudioName]);

  if (!plainWord) return null;

  return (
    <div className="anki-word-header" dir={isArabic ? 'rtl' : 'ltr'} data-testid="anki-word-header">
      <button
        type="button"
        data-testid="anki-word-audio-btn"
        aria-label="نطق الكلمة"
        aria-pressed={playing}
        onClick={() => { void controllerRef.current?.play(attachedAudioName); }}
        className={`anki-word-audio-btn ${playing ? 'anki-word-audio-btn-playing' : ''}`}
      >
        <Volume2 className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
      <h3
        data-testid="anki-word-title"
        className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-tight text-[#1C1917] text-center break-words"
        dir="auto"
      >
        {plainWord}
      </h3>
      <span className="h-10 w-10 shrink-0" aria-hidden="true" />
    </div>
  );
}

function AnkiResourceTabs({
  resources, resetKey, css, dark, media, inSidePanel, isActive = true, surfaceBg, amboss, onAmbossSelect, onAmbossHoverLeave, onAmbossDismiss,
  onAmbossOutsideClick, onAmbossEscape, onAmbossCycle, registerFrame,
}: {
  resources: CardResourceItem[];
  resetKey: string;
  css: string;
  dark: boolean;
  media: ReadMedia;
  inSidePanel?: boolean;
  isActive?: boolean;
  surfaceBg?: string;
  amboss?: AnkiAmbossFrameConfig;
  onAmbossSelect?: (payload: AmbossSelectionPayload) => void;
  onAmbossHoverLeave?: () => void;
  onAmbossDismiss?: (doc?: Document | null) => void;
  onAmbossOutsideClick?: () => void;
  onAmbossEscape?: () => boolean;
  onAmbossCycle?: (direction: 'next' | 'prev') => boolean;
  registerFrame?: (frameId: string, iframe: HTMLIFrameElement | null, phraseLookup?: Map<string, AmbossRecognizedPhrase>) => void;
}) {
  const [activeResourceId, setActiveResourceId] = useState<string>();
  const [openSeq, setOpenSeq] = useState(0);
  const readingPanelRef = useRef<HTMLDivElement>(null);
  const pendingScrollRef = useRef(false);
  const noopReady = useRef(() => {});

  useEffect(() => {
    setActiveResourceId(undefined);
    pendingScrollRef.current = false;
  }, [resetKey]);

  const scrollReadingPanelIntoView = useCallback(() => {
    if (!pendingScrollRef.current) return;
    const panelEl = readingPanelRef.current;
    if (!panelEl) return;
    pendingScrollRef.current = false;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = readingPanelRef.current;
        if (!el) return;
        const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const sideScroller = el.closest('[data-anki-side-scroll]');
        if (sideScroller) {
          el.scrollIntoView({
            block: 'nearest',
            behavior: prefersReduced ? 'auto' : 'smooth',
          });
          return;
        }
        const topHeader = document.querySelector('header.sticky');
        const topOffset = (topHeader?.getBoundingClientRect().height ?? 64) + 12;
        const dock = document.querySelector('[data-anki-review-dock]');
        const dockClearance = dock ? dock.getBoundingClientRect().height + 18 : 84;
        const viewportHeight = window.innerHeight;
        const availableHeight = viewportHeight - topOffset - dockClearance;
        const rect = el.getBoundingClientRect();
        const panelTopDoc = rect.top + window.scrollY;
        const panelHeight = rect.height;

        let targetY: number | null = null;
        if (panelHeight <= availableHeight) {
          const visibleBottom = viewportHeight - dockClearance;
          if (rect.top < topOffset) {
            targetY = panelTopDoc - topOffset;
          } else if (rect.bottom > visibleBottom) {
            targetY = panelTopDoc + panelHeight - visibleBottom;
          }
        } else {
          targetY = panelTopDoc - topOffset;
        }

        if (targetY !== null) {
          window.scrollTo({
            top: Math.max(0, Math.round(targetY)),
            behavior: prefersReduced ? 'auto' : 'smooth',
          });
        }
      });
    });
  }, []);

  useEffect(() => {
    if (!activeResourceId || !pendingScrollRef.current) return;
    const timer = window.setTimeout(() => {
      scrollReadingPanelIntoView();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeResourceId, openSeq, scrollReadingPanelIntoView]);

  if (!resources.length) return null;
  const activeResource = resources.find(item => item.id === activeResourceId);
  const gridCols = resources.length === 1
    ? 'grid-cols-1'
    : inSidePanel
      ? 'grid-cols-2'
      : resources.length === 2
        ? 'grid-cols-2'
        : 'grid-cols-2 sm:grid-cols-3';

  return (
    <div
      className={inSidePanel ? 'space-y-2.5' : 'space-y-3 border-t border-[#1C1917]/8 pt-3'}
      data-testid="anki-resource-tabs"
    >
      <div className={`grid ${gridCols} gap-2`} role="region" aria-label="مصادر وملاحظات البطاقة">
        {resources.map((item, index) => {
          const isOpen = activeResourceId === item.id;
          const isLast = index === resources.length - 1;
          const soloSpan = inSidePanel
            ? resources.length > 2 && isLast && resources.length % 2 === 1
              ? 'col-span-2'
              : ''
            : resources.length > 2 && isLast
              ? `${resources.length % 2 === 1 ? 'col-span-2' : ''} ${resources.length % 3 === 1 ? 'sm:col-span-3' : 'sm:col-span-1'}`.trim()
              : '';
          return (
            <button
              key={item.id}
              type="button"
              dir="auto"
              aria-expanded={isOpen}
              aria-controls={`anki-resource-panel-${item.id}`}
              data-testid={`anki-resource-tab-${item.id}`}
              className={`anki-resource-tab flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-semibold cursor-pointer text-start ${soloSpan} ${
                isOpen ? 'anki-resource-tab-active' : ''
              }`}
              onClick={() => {
                if (isOpen) {
                  setActiveResourceId(undefined);
                  pendingScrollRef.current = false;
                } else {
                  pendingScrollRef.current = true;
                  setActiveResourceId(item.id);
                  setOpenSeq(seq => seq + 1);
                }
              }}
            >
              <span className="truncate">{item.name}</span>
              <ChevronDown
                className={`w-4 h-4 shrink-0 opacity-60 transition-transform duration-150 ${isOpen ? 'rotate-180 opacity-100 text-[#A68460]' : ''}`}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>
      {activeResource && (
        <div
          key={`${activeResource.id}-${openSeq}`}
          ref={readingPanelRef}
          id={`anki-resource-panel-${activeResource.id}`}
          data-testid="anki-resource-reading-panel"
          className="anki-resource-panel"
        >
          <div className="anki-resource-panel-header flex items-center justify-between gap-2 px-3.5 py-2">
            <span className="text-xs sm:text-sm font-semibold truncate" dir="auto">{activeResource.name}</span>
            <button
              type="button"
              aria-label="إغلاق الملاحظة"
              data-testid="anki-resource-panel-close"
              onClick={() => {
                setActiveResourceId(undefined);
                pendingScrollRef.current = false;
              }}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#78716C] hover:text-[#1C1917] hover:bg-[#1C1917]/6 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <CardFrame
            markup={activeResource.html}
            css={css}
            dark={dark}
            media={media}
            covered={0}
            hideMasks={false}
            requireImage={false}
            onReady={noopReady.current}
            onMeasured={scrollReadingPanelIntoView}
            frameId={`resource-${activeResource.id}`}
            isQuestionSide={false}
            isActive={isActive}
            surfaceBg={surfaceBg ?? (dark ? '#262726' : '#FFFFFF')}
            amboss={amboss}
            onAmbossSelect={onAmbossSelect}
            onAmbossHoverLeave={onAmbossHoverLeave}
            onAmbossDismiss={onAmbossDismiss}
            onAmbossOutsideClick={onAmbossOutsideClick}
            onAmbossEscape={onAmbossEscape}
            onAmbossCycle={onAmbossCycle}
            registerFrame={registerFrame}
          />
        </div>
      )}
    </div>
  );
}

interface ActiveAmbossPopover {
  phrase: AmbossRecognizedPhrase;
  anchorRect: AmbossAnchorRect;
  markerEl?: HTMLElement;
  pinned: boolean;
  status: AmbossConnectionStatus;
  definition?: AmbossDefinition;
  error?: string;
  restoreFocus?: () => void;
}

export function AnkiRichCard({
  card, revealed, media, dark, isActive = true, onReady, onReveal, headerShownInTopBar,
  revealedClozeIndices, onRevealedClozeIndicesChange,
  amboss, onAmbossPopoverOpenChange,
}: {
  card: RichAnkiCard; revealed: boolean; media: ReadMedia; dark: boolean;
  isActive?: boolean;
  onReady: (ready: boolean) => void;
  onReveal?: () => void;
  headerShownInTopBar?: boolean;
  revealedClozeIndices?: ReadonlySet<number>;
  onRevealedClozeIndicesChange?: (next: Set<number>) => void;
  amboss?: AnkiAmbossFrameConfig;
  onAmbossPopoverOpenChange?: (open: boolean) => void;
}) {
  const [internalRevealedClozes, setInternalRevealedClozes] = useState<Set<number>>(() => new Set());
  const [hideMasks] = useState(false);
  const [typed, setTyped] = useState('');
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [ambossPopover, setAmbossPopover] = useState<ActiveAmbossPopover | null>(null);
  const ambossPopoverRef = useRef<ActiveAmbossPopover | null>(null);
  ambossPopoverRef.current = ambossPopover;
  const defAbortRef = useRef<AbortController | undefined>(undefined);
  const defSeqRef = useRef(0);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frameElementsRef = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const framePhrasesRef = useRef<Map<string, Map<string, AmbossRecognizedPhrase>>>(new Map());
  const ambossConfigRef = useRef(amboss);
  ambossConfigRef.current = amboss;
  const lightboxOpenRef = useRef(false);
  lightboxOpenRef.current = lightboxImage !== null;
  const pendingRevealIndexRef = useRef<number | undefined>(undefined);
  const progressiveCompleteRef = useRef(false);
  const noopSideReady = useRef(() => {});
  const isControlledClozes = !revealed && revealedClozeIndices !== undefined && onRevealedClozeIndicesChange !== undefined;
  const revealedClozes = isControlledClozes ? revealedClozeIndices : internalRevealedClozes;

  const clearAmbossTimers = useCallback(() => {
    if (hoverOpenTimerRef.current !== undefined) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = undefined;
    }
    if (hoverCloseTimerRef.current !== undefined) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = undefined;
    }
  }, []);

  const dismissAmbossPopover = useCallback(() => {
    clearAmbossTimers();
    defSeqRef.current += 1;
    defAbortRef.current?.abort();
    defAbortRef.current = undefined;
    setAmbossPopover(null);
  }, [clearAmbossTimers]);

  const handleFrameAmbossDismiss = useCallback((doc?: Document | null) => {
    const current = ambossPopoverRef.current;
    if (!current) return;
    if (shouldDismissAmbossForClearReason('recover', current.markerEl, doc)) {
      dismissAmbossPopover();
    }
  }, [dismissAmbossPopover]);

  const restoreFocusToMarker = useCallback((markerEl: HTMLElement | undefined, phraseGroupId: string) => {
    try {
      if (markerEl?.isConnected) {
        markerEl.focus();
        return;
      }
      if (!phraseGroupId) return;
      for (const id of getOrderedAmbossFrameIds(frameElementsRef.current)) {
        const doc = frameElementsRef.current.get(id)?.contentDocument;
        if (!doc) continue;
        const candidates = doc.querySelectorAll<HTMLElement>('[data-ht-amboss-guid]');
        for (const el of candidates) {
          if (
            el.isConnected &&
            el.getAttribute('data-ht-amboss-guid') === phraseGroupId &&
            !el.closest('[aria-hidden="true"], .ht-covered')
          ) {
            el.focus();
            return;
          }
        }
      }
    } catch {
      // Skip focus cleanly if the marker is detached or unfocusable.
    }
  }, []);

  const registerAmbossFrame = useCallback((
    id: string,
    el: HTMLIFrameElement | null,
    phraseLookup?: Map<string, AmbossRecognizedPhrase>,
  ) => {
    if (!el) {
      frameElementsRef.current.delete(id);
      framePhrasesRef.current.delete(id);
      return;
    }
    frameElementsRef.current.set(id, el);
    if (phraseLookup) framePhrasesRef.current.set(id, phraseLookup);
  }, []);

  const loadAmbossDefinition = useCallback((
    phrase: AmbossRecognizedPhrase,
    anchorRect: AmbossAnchorRect,
    pinned: boolean,
    restoreFocus?: () => void,
    markerEl?: HTMLElement,
  ) => {
    const cfg = ambossConfigRef.current;
    // Dry-Run allows read-only AMBOSS lookups in memory; UI Preview strictly blocks everything.
    if (!cfg || !cfg.settings.enabled || cfg.previewMode || !cfg.credential) return;
    defSeqRef.current += 1;
    const seq = defSeqRef.current;
    defAbortRef.current?.abort();
    const controller = new AbortController();
    defAbortRef.current = controller;

    // Serve immediately from warm memory/LRU cache with zero loading spinner flicker.
    const cachedDef = phrase.hasPhraseGroup ? getCachedAmbossDefinition(cfg.profileId, phrase.phraseGroupId) : undefined;
    if (cachedDef) {
      setAmbossPopover({
        phrase,
        anchorRect,
        markerEl,
        pinned,
        status: 'ready',
        definition: cachedDef,
        restoreFocus,
      });
      return;
    }

    setAmbossPopover({
      phrase,
      anchorRect,
      markerEl,
      pinned,
      status: 'loading',
      restoreFocus,
    });

    void fetchAmbossDefinition({
      profileId: cfg.profileId,
      phrase,
      credential: cfg.credential,
      signal: controller.signal,
      priority: true,
      guard: {
        enabled: cfg.settings.enabled,
        dryRun: cfg.dryRun,
        previewMode: cfg.previewMode,
        online: cfg.online,
      },
      onDefinitionCached: (pId, def) => {
        ambossConfigRef.current?.onDefinitionCached?.(pId, def);
      },
    }).then(result => {
      if (seq !== defSeqRef.current || controller.signal.aborted) return;
      if (result.status === 'aborted') return;
      if (result.ok && result.definition) {
        setAmbossPopover(current => current && current.phrase.phraseGroupId === phrase.phraseGroupId
          ? { ...current, status: 'ready', definition: result.definition, error: undefined }
          : current);
      } else {
        if (result.status === 'auth_expired') {
          ambossConfigRef.current?.onStatusChange?.('auth_expired');
        }
        setAmbossPopover(current => current && current.phrase.phraseGroupId === phrase.phraseGroupId
          ? { ...current, status: result.status === 'auth_expired' || result.status === 'offline' ? result.status : 'error', error: result.error }
          : current);
      }
    }).catch(() => {
      if (seq !== defSeqRef.current || controller.signal.aborted) return;
      setAmbossPopover(current => current && current.phrase.phraseGroupId === phrase.phraseGroupId
        ? { ...current, status: 'error' }
        : current);
    });
  }, []);

  const scheduleHoverClose = useCallback(() => {
    if (hoverOpenTimerRef.current !== undefined) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = undefined;
    }
    const current = ambossPopoverRef.current;
    if (!current || current.pinned) return;
    if (hoverCloseTimerRef.current !== undefined) clearTimeout(hoverCloseTimerRef.current);
    hoverCloseTimerRef.current = setTimeout(() => {
      hoverCloseTimerRef.current = undefined;
      if (ambossPopoverRef.current && !ambossPopoverRef.current.pinned) {
        dismissAmbossPopover();
      }
    }, AMBOSS_HOVER_CLOSE_GRACE_MS);
  }, [dismissAmbossPopover]);

  const cancelHoverClose = useCallback(() => {
    if (hoverCloseTimerRef.current !== undefined) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = undefined;
    }
  }, []);

  const handleAmbossSelect = useCallback((payload: AmbossSelectionPayload) => {
    const pinned = payload.mode === 'click' || payload.mode === 'keyboard';
    const restoreFocus = () => restoreFocusToMarker(payload.markerEl, payload.phrase.phraseGroupId);
    if (pinned) {
      clearAmbossTimers();
      loadAmbossDefinition(payload.phrase, payload.anchorRect, true, restoreFocus, payload.markerEl);
      return;
    }
    // Hover mode: cancel pending close grace timer.
    cancelHoverClose();
    const current = ambossPopoverRef.current;
    // Never downgrade a pinned popover or re-fetch the exact open term on hover.
    if (current && (current.pinned || current.phrase.phraseGroupId === payload.phrase.phraseGroupId)) {
      return;
    }
    if (hoverOpenTimerRef.current !== undefined) {
      clearTimeout(hoverOpenTimerRef.current);
    }
    hoverOpenTimerRef.current = setTimeout(() => {
      hoverOpenTimerRef.current = undefined;
      if (ambossPopoverRef.current?.pinned) return;
      loadAmbossDefinition(payload.phrase, payload.anchorRect, false, restoreFocus, payload.markerEl);
    }, AMBOSS_HOVER_OPEN_DELAY_MS);
  }, [clearAmbossTimers, cancelHoverClose, loadAmbossDefinition, restoreFocusToMarker]);

  const handleAmbossOutsideClick = useCallback(() => {
    if (ambossPopoverRef.current) {
      dismissAmbossPopover();
    }
  }, [dismissAmbossPopover]);

  const handleAmbossEscapeFromFrame = useCallback((): boolean => {
    if (lightboxOpenRef.current || document.querySelector('dialog[open]')) return false;
    const current = ambossPopoverRef.current;
    if (!current) return false;
    dismissAmbossPopover();
    current.restoreFocus?.();
    return true;
  }, [dismissAmbossPopover]);

  const cycleAmbossMarker = useCallback((direction: 'next' | 'prev'): boolean => {
    const cfg = ambossConfigRef.current;
    if (!cfg || !cfg.settings.enabled || cfg.previewMode || !cfg.credential || cfg.overlayBlocked || lightboxOpenRef.current) {
      return false;
    }
    const orderedIds = getOrderedAmbossFrameIds(frameElementsRef.current);
    const items: Array<{ el: HTMLElement; frame: HTMLIFrameElement; phrase: AmbossRecognizedPhrase }> = [];
    for (const id of orderedIds) {
      const frame = frameElementsRef.current.get(id);
      const doc = frame?.contentDocument;
      if (!frame || !doc) continue;
      const lookup = framePhrasesRef.current.get(id);
      for (const node of doc.querySelectorAll<HTMLElement>('.ht-amboss-marker')) {
        if (!node.isConnected || node.closest('[aria-hidden="true"], .ht-covered')) continue;
        const pgId = node.getAttribute('data-ht-amboss-guid') ?? '';
        const term = node.getAttribute('data-ht-amboss-term') ?? node.textContent ?? '';
        const phrase = lookup?.get(pgId) ?? {
          term,
          phraseGroupId: pgId,
          articleId: '',
          articleTitle: term,
          anchorId: null,
          sectionTitle: null,
          hasPhraseGroup: Boolean(pgId),
        };
        items.push({ el: node, frame, phrase });
      }
    }
    if (!items.length) return false;
    const currentEl = ambossPopoverRef.current?.markerEl;
    const currentIndex = currentEl ? items.findIndex(item => item.el === currentEl) : -1;
    const nextIndex = computeNextAmbossMarkerIndex(currentIndex, items.length, direction);
    const target = items[nextIndex];
    if (!target) return false;
    target.el.scrollIntoView?.({ block: 'nearest' });
    target.el.focus?.();
    const frameRect = target.frame.getBoundingClientRect();
    const markerRect = target.el.getBoundingClientRect();
    clearAmbossTimers();
    loadAmbossDefinition(
      target.phrase,
      {
        left: frameRect.left + markerRect.left,
        top: frameRect.top + markerRect.top,
        right: frameRect.left + markerRect.right,
        bottom: frameRect.top + markerRect.bottom,
        width: markerRect.width,
        height: markerRect.height,
      },
      true,
      () => restoreFocusToMarker(target.el, target.phrase.phraseGroupId),
      target.el,
    );
    return true;
  }, [clearAmbossTimers, loadAmbossDefinition, restoreFocusToMarker]);

  useEffect(() => {
    if (!isActive) return;
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (isEditableFrameTarget(event.target)) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      const current = ambossPopoverRef.current;
      if (current && !current.pinned && isAmbossReviewShortcutKey(event)) {
        // Dismiss unpinned hover popover without swallowing the review shortcut.
        dismissAmbossPopover();
        return;
      }
      if (!event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'f' && key !== 'd') return;
      if (cycleAmbossMarker(key === 'f' ? 'next' : 'prev')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onWindowKeyDown, true);
    return () => window.removeEventListener('keydown', onWindowKeyDown, true);
  }, [isActive, cycleAmbossMarker, dismissAmbossPopover]);

  useEffect(() => {
    onAmbossPopoverOpenChange?.(ambossPopover !== null && ambossPopover.pinned);
  }, [ambossPopover, onAmbossPopoverOpenChange]);

  useEffect(() => {
    return () => {
      clearAmbossTimers();
      onAmbossPopoverOpenChange?.(false);
      defSeqRef.current += 1;
      defAbortRef.current?.abort();
    };
  }, [clearAmbossTimers, onAmbossPopoverOpenChange]);

  const setRevealedClozes = useCallback((updater: Set<number> | ((prev: ReadonlySet<number>) => Set<number>)) => {
    if (isControlledClozes) {
      const next = typeof updater === 'function' ? updater(revealedClozeIndices) : updater;
      onRevealedClozeIndicesChange(next);
    } else {
      setInternalRevealedClozes(prev => (typeof updater === 'function' ? updater(prev) : updater));
    }
  }, [isControlledClozes, revealedClozeIndices, onRevealedClozeIndicesChange]);

  const openLightbox = useCallback((image: LightboxImage) => {
    dismissAmbossPopover();
    setLightboxImage(image);
  }, [dismissAmbossPopover]);

  const openAmbossImageLightbox = useCallback((image: LightboxImage) => {
    const safeImage = resolveSafeAmbossLightboxImage(image);
    if (!safeImage) return;
    // Keep the AMBOSS popover alive behind the lightbox so the first Escape
    // closes only AnkiImageLightbox and the second Escape closes AnkiAmbossPopover.
    setLightboxImage(safeImage);
  }, []);

  useEffect(() => {
    if (!isActive) {
      setLightboxImage(null);
      dismissAmbossPopover();
    }
  }, [isActive, dismissAmbossPopover]);

  const closeLightbox = useCallback(() => {
    setLightboxImage(null);
  }, []);

  const content = useMemo(
    () => (card.mode === 'io' || card.mode === 'io-one-by-one' ? undefined : markupFor(card, revealed)),
    [card, revealed],
  );

  useEffect(() => {
    setLightboxImage(null);
    dismissAmbossPopover();
  }, [amboss?.profileId, amboss?.cardId, card.mode, card.ordinal, revealed, dismissAmbossPopover]);

  useEffect(() => {
    if (!amboss?.settings.enabled || amboss.previewMode || !amboss.credential || amboss.overlayBlocked) {
      dismissAmbossPopover();
    }
  }, [amboss?.settings.enabled, amboss?.previewMode, amboss?.credential, amboss?.overlayBlocked, dismissAmbossPopover]);

  useEffect(() => {
    if (card.mode === 'word' && content && !content.html) {
      onReady(true);
    }
  }, [card.mode, content, onReady]);

  const clozeCount = content?.count ?? 0;
  useEffect(() => {
    if (revealed) {
      progressiveCompleteRef.current = false;
      pendingRevealIndexRef.current = undefined;
      setInternalRevealedClozes(
        clozeCount > 0 ? new Set(Array.from({ length: clozeCount }, (_, i) => i)) : new Set(),
      );
    } else {
      progressiveCompleteRef.current = false;
      pendingRevealIndexRef.current = undefined;
      setInternalRevealedClozes(new Set());
    }
  }, [amboss?.cardId, card.mode, card.ordinal, revealed, clozeCount]);

  const prevRevealedClozeSizeRef = useRef(revealedClozes.size);
  useEffect(() => {
    if (revealedClozes.size < prevRevealedClozeSizeRef.current) {
      dismissAmbossPopover();
    }
    prevRevealedClozeSizeRef.current = revealedClozes.size;
  }, [revealedClozes.size, dismissAmbossPopover]);

  const handleClozeTap = useCallback((index: number) => {
    if (!revealed) {
      if ((card.mode === 'cloze' || card.mode === 'anking') && content && content.frontCount > 1) {
        const { next, shouldRevealAll } = applyProgressiveClozeToggle(revealedClozes, index, content.frontCount);
        if (shouldRevealAll) {
          progressiveCompleteRef.current = true;
          onRevealedClozeIndicesChange?.(new Set());
          onReveal?.();
        } else {
          if (next.size < revealedClozes.size) dismissAmbossPopover();
          setRevealedClozes(next);
        }
        return;
      }
      if (card.oneByOne) pendingRevealIndexRef.current = index;
      onReveal?.();
      return;
    }
    if (!card.oneByOne) return;
    if (revealedClozes.has(index)) dismissAmbossPopover();
    setInternalRevealedClozes(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, [revealed, card.mode, card.oneByOne, content, revealedClozes, setRevealedClozes, onRevealedClozeIndicesChange, onReveal, dismissAmbossPopover]);

  useEffect(() => {
    if (card.mode !== 'io' && card.mode !== 'io-one-by-one' && !content) onReady(false);
  }, [card.mode, content, onReady]);

  if (card.mode === 'io' || card.mode === 'io-one-by-one') {
    return (
      <ImageLightboxContext.Provider value={openLightbox}>
        <AnkiIoViewer
          card={card}
          revealed={revealed}
          media={media}
          dark={dark}
          isActive={isActive}
          onReady={onReady}
          onReveal={onReveal}
          TextFrame={CardFrame}
          ResourceTabs={AnkiResourceTabs}
          headerShownInTopBar={headerShownInTopBar}
        />
        <AnkiImageLightbox image={lightboxImage} onClose={closeLightbox} />
      </ImageLightboxContext.Provider>
    );
  }
  if (!content) return <p role="status">يحتاج قالب البطاقة إلى تطبيق أنكي لعرضه.</p>;
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  const typedMatches = typed.trim().length > 0 && normalize(typed) === normalize(stripAnkiHtml(card.fields.Back));
  const resourceResetKey = `${card.mode}-${card.ordinal}-${revealed ? '1' : '0'}-${card.question.length}`;
  const clozeInteractive = (card.mode === 'cloze' || card.mode === 'anking') && (!revealed || card.oneByOne);
  const hasSidePanel = revealed && (Boolean(content.sideHtml) || content.resources.length > 0);

  return (
    <ImageLightboxContext.Provider value={openLightbox}>
      <div
        className="flex flex-col gap-3.5 sm:gap-4 flex-1 min-h-0 w-full max-w-4xl mx-auto lg:overflow-y-auto"
        data-testid="anki-rich-card"
        data-anki-mode={card.mode}
        data-anki-layout="vertical"
      >
        {/* Primary Card Canvas (full width vertical stack) */}
        <div className="anki-primary-canvas rounded-2xl p-5 sm:p-7 min-w-0 w-full flex flex-col">
          <div className="my-auto space-y-3 w-full">
            {card.mode === 'word' && (
              <WordCardHeader
                word={card.fields.Word}
                audioMarkup={card.fields.Audio}
                media={media}
              />
            )}
            {content.html && (
              <CardFrame
                markup={content.html}
                css={card.css}
                dark={dark}
                media={media}
                onReady={onReady}
                covered={revealedClozes.size}
                revealedIndices={revealedClozes}
                onToggleCloze={clozeInteractive ? handleClozeTap : undefined}
                hideMasks={hideMasks}
                requireImage={false}
                frameId="main"
                isQuestionSide={!revealed}
                isActive={isActive}
                surfaceBg={dark ? '#2b2c2b' : '#FAF8F4'}
                amboss={amboss}
                onAmbossSelect={handleAmbossSelect}
                onAmbossHoverLeave={scheduleHoverClose}
                onAmbossDismiss={handleFrameAmbossDismiss}
                onAmbossOutsideClick={handleAmbossOutsideClick}
                onAmbossEscape={handleAmbossEscapeFromFrame}
                onAmbossCycle={cycleAmbossMarker}
                registerFrame={registerAmbossFrame}
              />
            )}
            {content.count > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  className={control}
                  disabled={revealedClozes.size >= content.count}
                  onClick={() => setRevealedClozes(prev => {
                    for (let i = 0; i < content.count; i++) {
                      if (!prev.has(i)) {
                        const next = new Set(prev);
                        next.add(i);
                        return next;
                      }
                    }
                    return new Set(prev);
                  })}
                >
                  إظهار الحذف التالي
                </button>
                <button
                  type="button"
                  className={control}
                  onClick={() => {
                    if (revealedClozes.size >= content.count) {
                      dismissAmbossPopover();
                    }
                    setRevealedClozes(prev =>
                      prev.size < content.count
                        ? new Set(Array.from({ length: content.count }, (_, i) => i))
                        : new Set(),
                    );
                  }}
                >
                  {revealedClozes.size < content.count ? 'إظهار الكل' : 'إخفاء الكل'}
                </button>
              </div>
            )}
            {card.mode === 'typed' && (!revealed ? (
              <label className="grid gap-1.5 text-sm font-medium text-[#57534E]">
                <span>اكتب الإجابة</span>
                <input
                  dir="auto"
                  className="anki-typed-input block w-full px-3.5 py-2.5 text-base"
                  value={typed}
                  onChange={event => setTyped(event.target.value)}
                />
              </label>
            ) : typed.trim() && (
              <p
                dir="auto"
                role="status"
                className={`anki-status-banner ${typedMatches ? 'anki-status-success' : 'anki-status-neutral'}`}
              >
                {typedMatches ? 'الإجابة مطابقة' : 'إجابتك: ' + typed}
              </p>
            ))}
            {card.mode === 'mcq' && <Mcq card={card} revealed={revealed} />}
            {card.pairs && <Match pairs={card.pairs} revealed={revealed} />}
          </div>
        </div>

        {/* Answer / Extra / Source Panel (full-width underneath card) */}
        {hasSidePanel && (
          <aside
            data-anki-side-scroll
            aria-label="الإجابة والشرح والمصادر الإضافية"
            className="anki-side-panel rounded-2xl p-4 sm:p-5 space-y-4 min-w-0 w-full"
          >
            {content.sideHtml && (
              <div
                dir="auto"
                data-testid="anki-extra-card"
                className={`${content.sideTone === 'answer' ? 'anki-side-answer-card' : 'anki-side-card'} rounded-xl p-4 sm:p-5 space-y-2 text-start`}
              >
                <div
                  className={`text-[11px] font-bold tracking-wider text-start ${content.sideTone === 'answer' ? 'text-[#24684B]' : 'text-[#78716C]'}`}
                  dir="ltr"
                >
                  {content.sideLabel}
                </div>
                <CardFrame
                  markup={content.sideHtml}
                  css={card.css}
                  dark={dark}
                  media={media}
                  covered={0}
                  hideMasks={false}
                  requireImage={false}
                  onReady={noopSideReady.current}
                  frameId="side"
                  isQuestionSide={false}
                  isActive={isActive}
                  surfaceBg={content.sideTone === 'answer' ? (dark ? '#293e34' : '#F2FAF6') : (dark ? '#262726' : '#FAF7F2')}
                  amboss={amboss}
                  onAmbossSelect={handleAmbossSelect}
                  onAmbossHoverLeave={scheduleHoverClose}
                  onAmbossDismiss={handleFrameAmbossDismiss}
                  onAmbossOutsideClick={handleAmbossOutsideClick}
                  onAmbossEscape={handleAmbossEscapeFromFrame}
                  onAmbossCycle={cycleAmbossMarker}
                  registerFrame={registerAmbossFrame}
                />
              </div>
            )}
            <AnkiResourceTabs
              resources={content.resources}
              resetKey={resourceResetKey}
              css={card.css}
              dark={dark}
              media={media}
              inSidePanel={false}
              isActive={isActive}
              surfaceBg={dark ? '#262726' : '#FFFFFF'}
              amboss={amboss}
              onAmbossSelect={handleAmbossSelect}
              onAmbossHoverLeave={scheduleHoverClose}
              onAmbossDismiss={handleFrameAmbossDismiss}
              onAmbossOutsideClick={handleAmbossOutsideClick}
              onAmbossEscape={handleAmbossEscapeFromFrame}
              onAmbossCycle={cycleAmbossMarker}
              registerFrame={registerAmbossFrame}
            />
          </aside>
        )}
      </div>
      {ambossPopover && (
        <AnkiAmbossPopover
          phrase={ambossPopover.phrase}
          anchorRect={ambossPopover.anchorRect}
          status={ambossPopover.status}
          definition={ambossPopover.definition}
          error={ambossPopover.error}
          pinned={ambossPopover.pinned}
          dryRun={amboss?.dryRun}
          previewMode={amboss?.previewMode}
          saveTargetField={amboss?.saveTargetField}
          alreadySaved={Boolean(
            ambossPopover.definition && amboss?.isTermSaved?.(ambossPopover.definition.eid),
          )}
          onSaveToCard={amboss?.onSaveToCard}
          onOpenImage={openAmbossImageLightbox}
          onHoverEnter={cancelHoverClose}
          onHoverLeave={scheduleHoverClose}
          onRetry={() => loadAmbossDefinition(ambossPopover.phrase, ambossPopover.anchorRect, true, ambossPopover.restoreFocus, ambossPopover.markerEl)}
          onClose={dismissAmbossPopover}
          restoreFocus={ambossPopover.restoreFocus}
        />
      )}
      <AnkiImageLightbox image={lightboxImage} onClose={closeLightbox} />
    </ImageLightboxContext.Provider>
  );
}
