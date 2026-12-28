import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import type {
  AmbossConnectionStatus,
  AmbossDefinition,
  AmbossRecognizedPhrase,
  AnkiAmbossCredential,
  AnkiAmbossSettings,
  RichAnkiCard,
} from '../types/anki';
import {
  AMBOSS_DISMISS_GRACE_MS,
  AMBOSS_TOUCH_HOVER_SUPPRESS_MS,
  type AmbossClearReason,
  applyAmbossHighlights,
  clearAmbossHighlights,
  computeNextAmbossMarkerIndex,
  extractVisibleCardText,
  getAmbossMonotonicNow,
  isAmbossReviewShortcutKey,
  isSafeAmbossMediaUrl,
  shouldDismissAmbossForClearReason,
  shouldIgnoreAmbossDismiss,
  updateAmbossMarkerStyle,
} from '../lib/ankiAmboss';
import {
  AMBOSS_AUTH_EXPIRED_MESSAGE,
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
  normalizeLowContrastText,
  parseCssRgba,
  sanitizeAnkiSurfaceBg,
} from '../lib/ankiFrame';
import { mediaNames } from '../lib/ankiMedia';
import { AnkiAmbossPopover, type AmbossAnchorRect } from './AnkiAmbossPopover';
import { AnkiIoViewer } from './AnkiIoViewer';
import { discoverAnkiResourceFields } from '../lib/ankiResourceFields';
import { AnkiResourceTabs, type CardResourceItem } from './anki/AnkiResourceTabs';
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

export interface AmbossSelectionPayload {
  phrase: AmbossRecognizedPhrase;
  anchorRect: AmbossAnchorRect;
  markerEl?: HTMLElement;
  triggerEl?: HTMLElement;
  mode: 'hover' | 'click' | 'keyboard';
  restoreFocus: () => void;
}

const AMBOSS_HOVER_OPEN_DELAY_MS = 150;
const AMBOSS_HOVER_CLOSE_GRACE_MS = 220;

export function closestFromEventTarget(target: EventTarget | null, selector: string): Element | null {
  if (!target) return null;
  const asNode = target as { nodeType?: number; parentElement?: Element | null; closest?: (sel: string) => Element | null };
  // WebKit/iPadOS touch events can set event.target to a Text node, which lacks .closest().
  const candidate = asNode.nodeType === 3 ? asNode.parentElement : asNode;
  if (!candidate || typeof candidate.closest !== 'function') return null;
  return candidate.closest(selector);
}

export function measureAmbossAnchorRect(
  frame: Pick<HTMLIFrameElement, 'getBoundingClientRect' | 'clientLeft' | 'clientTop'>,
  el: Pick<HTMLElement, 'getBoundingClientRect' | 'getClientRects'>,
): AmbossAnchorRect {
  const frameRect = frame.getBoundingClientRect();
  let markerRect = el.getBoundingClientRect();
  if ((!markerRect || (markerRect.width === 0 && markerRect.height === 0)) && typeof el.getClientRects === 'function') {
    const rects = el.getClientRects();
    if (rects && rects.length > 0) markerRect = rects[0];
  }
  const leftOffset = frameRect.left + (frame.clientLeft || 0);
  const topOffset = frameRect.top + (frame.clientTop || 0);
  const left = leftOffset + markerRect.left;
  const top = topOffset + markerRect.top;
  const width = markerRect.width;
  const height = markerRect.height;
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  };
}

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

interface AmbossHitbox {
  key: string;
  phrase: AmbossRecognizedPhrase;
  markerEl: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
}

function areAmbossHitboxesEqual(a: readonly AmbossHitbox[], b: readonly AmbossHitbox[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.key !== y.key ||
      x.markerEl !== y.markerEl ||
      x.phrase.phraseGroupId !== y.phrase.phraseGroupId ||
      Math.abs(x.left - y.left) >= 0.5 ||
      Math.abs(x.top - y.top) >= 0.5 ||
      Math.abs(x.width - y.width) >= 0.5 ||
      Math.abs(x.height - y.height) >= 0.5
    ) {
      return false;
    }
  }
  return true;
}

export function shouldAllowAmbossDesktopHover(
  hoverCapable: boolean,
  lastTouchAt: number,
  now = getAmbossMonotonicNow(),
  suppressMs = AMBOSS_TOUCH_HOVER_SUPPRESS_MS,
): boolean {
  if (!hoverCapable) return false;
  return !Number.isFinite(lastTouchAt) || now - lastTouchAt >= suppressMs;
}

function canAmbossDesktopHover(lastTouchAt: number): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  let hoverCapable = false;
  try {
    hoverCapable = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch {
    hoverCapable = false;
  }
  return shouldAllowAmbossDesktopHover(hoverCapable, lastTouchAt);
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
  onAmbossOutsideClick, onAmbossEscape, onAmbossCycle, registerFrame, lastTouchAtRef,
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
  lastTouchAtRef?: React.MutableRefObject<number>;
}) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const resolvedFallbackBg = sanitizeAnkiSurfaceBg(surfaceBg ?? (dark ? '#252623' : '#FAF8F3'), dark);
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
  const [ambossHitboxes, setAmbossHitboxes] = useState<AmbossHitbox[]>([]);
  const ambossMeasureRafRef = useRef<number | undefined>(undefined);
  const lastTouchAtRefFallback = useRef(-Infinity);
  const effectiveLastTouchAtRef = lastTouchAtRef ?? lastTouchAtRefFallback;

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
      // Never put parent overlay hitboxes on revealed Clozes: let taps reach
      // `.ht-amboss-marker` spans natively inside or adjacent to revealed Clozes,
      // while `onDocClickDirect` still handles toggling revealed Clozes via `data-ht-direct-cloze`.
      if (!hidden) {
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

  const measureAmbossHitboxes = useCallback(() => {
    const cfg = ambossRef.current;
    if (!cfg || !cfg.settings.enabled || cfg.previewMode || !isFrameVisible()) {
      setAmbossHitboxes(prev => (prev.length ? [] : prev));
      return;
    }
    const frameEl = iframe.current;
    const doc = frameEl?.contentDocument;
    if (!frameEl || !doc?.body) {
      setAmbossHitboxes(prev => (prev.length ? [] : prev));
      return;
    }
    const frameRect = frameEl.getBoundingClientRect();
    const frameWidth = frameEl.clientWidth || frameRect.width;
    const frameHeight = frameEl.clientHeight || frameRect.height;
    if (frameWidth <= 0 || frameHeight <= 0) {
      setAmbossHitboxes(prev => (prev.length ? [] : prev));
      return;
    }
    const phraseMap = ambossPhrasesByIdRef.current;
    const next: AmbossHitbox[] = [];
    let markerIdx = 0;
    for (const marker of doc.querySelectorAll<HTMLElement>('.ht-amboss-marker')) {
      if (!marker.isConnected || marker.closest('.ht-covered, [aria-hidden="true"]')) continue;
      const collapsedDetails = marker.closest('details:not([open])');
      if (collapsedDetails && !marker.closest('summary')) continue;
      const pgId = marker.getAttribute('data-ht-amboss-guid') ?? '';
      const term = marker.getAttribute('data-ht-amboss-term') ?? marker.textContent ?? '';
      const phrase = phraseMap.get(pgId) ?? {
        term,
        phraseGroupId: pgId,
        articleId: '',
        articleTitle: term,
        anchorId: null,
        sectionTitle: null,
        hasPhraseGroup: Boolean(pgId),
      };
      const rects = marker.getClientRects();
      let rectIdx = 0;
      for (const rect of rects) {
        if (rect.width < 2 || rect.height < 2) continue;
        // Clip to the visible iframe viewport (tall cards capped at 1800px scroll internally).
        const left = Math.max(0, rect.left);
        const top = Math.max(0, rect.top);
        const right = Math.min(frameWidth, rect.right);
        const bottom = Math.min(frameHeight, rect.bottom);
        const width = right - left;
        const height = bottom - top;
        if (width < 2 || height < 2) continue;
        next.push({
          key: `${frameId}-${markerIdx}-${pgId}-${rectIdx}`,
          phrase,
          markerEl: marker,
          left,
          top,
          width,
          height,
        });
        rectIdx += 1;
      }
      markerIdx += 1;
    }
    setAmbossHitboxes(prev => (areAmbossHitboxesEqual(prev, next) ? prev : next));
  }, [frameId, isFrameVisible]);

  const scheduleAmbossHitboxMeasure = useCallback(() => {
    if (ambossMeasureRafRef.current !== undefined) return;
    ambossMeasureRafRef.current = requestAnimationFrame(() => {
      ambossMeasureRafRef.current = undefined;
      measureAmbossHitboxes();
    });
  }, [measureAmbossHitboxes]);

  const clearFrameAmboss = useCallback((doc?: Document | null, reason: AmbossClearReason = 'rescan') => {
    ambossScanSeqRef.current += 1;
    ambossAbortRef.current?.abort();
    ambossAbortRef.current = undefined;
    ambossPrefetchAbortRef.current?.abort();
    ambossPrefetchAbortRef.current = undefined;
    ambossDetachRef.current?.();
    ambossDetachRef.current = undefined;
    ambossPhrasesByIdRef.current.clear();
    if (ambossMeasureRafRef.current !== undefined) {
      cancelAnimationFrame(ambossMeasureRafRef.current);
      ambossMeasureRafRef.current = undefined;
    }
    setAmbossHitboxes(prev => (prev.length ? [] : prev));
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
        // Real iPadOS Safari suppresses JS event listeners inside sandbox="allow-same-origin"
        // iframes without script execution. Parent-DOM overlay <button> hitboxes handle all taps,
        // clicks, keyboard focus, and desktop hover so events never rely on iframe JS or double-fire.
        attachListeners: false,
        onSelect: () => {},
        onHoverLeave: () => {
          onAmbossHoverLeaveRef.current?.();
        },
      });
      registerFrameRef.current?.(frameId, iframe.current, phraseMap);
      measureAmbossHitboxes();
      requestAnimationFrame(() => {
        measureHitboxes();
        measureAmbossHitboxes();
      });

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
  }, [clearFrameAmboss, frameId, isQuestionSide, measureHitboxes, measureAmbossHitboxes]);

  useEffect(() => {
    let canceled = false;
    let dispose: (() => void) | undefined;
    ambossDocLoadedRef.current = false;
    clearFrameAmboss(undefined, 'unmount');
    registerFrameRef.current?.(frameId, null);
    setFailed(false);
    setHitboxes([]);
    setAmbossHitboxes([]);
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
    if (!doc?.body) return;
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
      requestAnimationFrame(() => {
        measureHitboxes();
        measureAmbossHitboxes();
      });
    }
  }, [covered, revealedIndices, hideMasks, measureHitboxes, measureAmbossHitboxes, clearFrameAmboss, runAmbossScan, isFrameVisible]);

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

  const syncCardSurfaceAndContrast = useCallback((doc: Document) => {
    const frameEl = iframe.current;
    const effectiveBg = resolveOpaqueParentBg(frameEl, resolvedFallbackBg, dark);
    if (frameEl) {
      frameEl.style.backgroundColor = effectiveBg;
      frameEl.style.colorScheme = dark ? 'dark' : 'light';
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
    normalizeLowContrastText(doc, dark, effectiveBg);
  }, [dark, resolvedFallbackBg]);

  useEffect(() => {
    const wasActive = prevIsActiveRef.current;
    prevIsActiveRef.current = isActive;
    if (!wasActive && isActive && ambossDocLoadedRef.current) {
      const rafId = requestAnimationFrame(() => {
        const doc = iframe.current?.contentDocument;
        if (!doc?.body) return;
        syncCardSurfaceAndContrast(doc);
        sizeFrameRef.current?.();
        measureHitboxes();
        measureAmbossHitboxes();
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
  }, [isActive, measureHitboxes, measureAmbossHitboxes, runAmbossScan, syncCardSurfaceAndContrast]);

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
              syncCardSurfaceAndContrast(doc);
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
                if (closestFromEventTarget(event.target, '.ht-amboss-marker')) return;
                onAmbossOutsideClickRef.current?.();
              };

              const onDocClickDirect = (event: MouseEvent) => {
                if (closestFromEventTarget(event.target, '.ht-amboss-marker')) return;
                if (openLightbox) {
                  const img = closestFromEventTarget(event.target, 'img') as HTMLImageElement | null;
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
                const directCloze = closestFromEventTarget(event.target, '[data-ht-direct-cloze="1"]');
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
                  if (closestFromEventTarget(event.target, '.ht-amboss-marker')) return;
                  const img = closestFromEventTarget(event.target, 'img') as HTMLImageElement | null;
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
              const frameWin = iframe.current?.contentWindow;
              const onFrameScroll = () => {
                scheduleAmbossHitboxMeasure();
              };
              frameWin?.addEventListener('scroll', onFrameScroll, { passive: true });
              cleanupDocListeners.current = () => {
                doc.removeEventListener('pointerdown', onDocPointerDown);
                doc.removeEventListener('click', onDocClickDirect);
                doc.removeEventListener('keydown', onDocKeyDownCapture, true);
                frameWin?.removeEventListener('scroll', onFrameScroll);
              };
              syncSize.current?.disconnect();
              const size = () => {
                if (!iframe.current || !isFrameVisible()) return;
                const height = Math.ceil(Math.max(doc.body.scrollHeight, doc.body.getBoundingClientRect().height));
                iframe.current.style.height = Math.min(1800, Math.max(48, height + 2)) + 'px';
                requestAnimationFrame(() => {
                  measureHitboxes();
                  measureAmbossHitboxes();
                });
              };
              sizeFrameRef.current = size;
              syncSize.current = new ResizeObserver(size);
              syncSize.current.observe(doc.body);
              if (iframe.current) syncSize.current.observe(iframe.current);
              size();
              onMeasured?.();
              if (requireImage) {
                const image = doc.querySelector<HTMLImageElement>('.ht-io img');
                onReady(Boolean(image?.complete && image.naturalWidth > 0));
              }
            }}
          />
          {ambossHitboxes.length > 0 && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg">
              {ambossHitboxes.map(hit => (
                <button
                  key={hit.key}
                  type="button"
                  data-testid="anki-amboss-hit"
                  data-ht-amboss-guid={hit.phrase.phraseGroupId}
                  data-ht-amboss-term={hit.phrase.term}
                  aria-label={`AMBOSS: ${hit.phrase.term}`}
                  onClick={event => {
                    event.stopPropagation();
                    const btn = event.currentTarget;
                    const rect = btn.getBoundingClientRect();
                    onAmbossSelectRef.current?.({
                      phrase: hit.phrase,
                      mode: 'click',
                      markerEl: hit.markerEl,
                      triggerEl: btn,
                      anchorRect: {
                        left: rect.left,
                        top: rect.top,
                        right: rect.right,
                        bottom: rect.bottom,
                        width: rect.width,
                        height: rect.height,
                      },
                      restoreFocus: () => {
                        if (btn.isConnected) btn.focus();
                      },
                    });
                  }}
                  onMouseEnter={event => {
                    if (!canAmbossDesktopHover(effectiveLastTouchAtRef.current)) return;
                    const btn = event.currentTarget;
                    const rect = btn.getBoundingClientRect();
                    onAmbossSelectRef.current?.({
                      phrase: hit.phrase,
                      mode: 'hover',
                      markerEl: hit.markerEl,
                      triggerEl: btn,
                      anchorRect: {
                        left: rect.left,
                        top: rect.top,
                        right: rect.right,
                        bottom: rect.bottom,
                        width: rect.width,
                        height: rect.height,
                      },
                      restoreFocus: () => {
                        if (btn.isConnected) btn.focus();
                      },
                    });
                  }}
                  onMouseLeave={() => {
                    if (!canAmbossDesktopHover(effectiveLastTouchAtRef.current)) return;
                    onAmbossHoverLeaveRef.current?.();
                  }}
                  className="pointer-events-auto absolute bg-transparent cursor-pointer select-none touch-manipulation rounded-[3px] transition-colors active:bg-[#0fcad4]/20 focus-visible:outline-2 focus-visible:outline-[#0fcad4]"
                  style={{
                    left: hit.left,
                    top: hit.top,
                    width: hit.width,
                    height: hit.height,
                    WebkitUserSelect: 'none',
                    WebkitTouchCallout: 'none',
                    WebkitTapHighlightColor: 'transparent',
                  }}
                />
              ))}
            </div>
          )}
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
                    left: Math.max(0, hit.left),
                    top: Math.max(0, hit.top),
                    width: Math.max(16, hit.width),
                    height: Math.max(20, hit.height),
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

function resourceItems(
  card: RichAnkiCard,
  revealed: boolean,
  hiddenResourceFields?: readonly string[],
): CardResourceItem[] {
  if (!revealed) return [];
  return discoverAnkiResourceFields(card, hiddenResourceFields).map(({ name, id, value, hasMedia }) => ({
    name, id, hasMedia,
    html: '<div class="ht-resource-panel-content" dir="auto">' + value + '</div>',
  }));
}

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

export function markupFor(
  card: RichAnkiCard,
  revealed: boolean,
  hiddenResourceFields?: readonly string[],
) {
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
    return {
      html,
      sideHtml,
      sideLabel: 'EXTRA',
      sideTone: 'neutral' as const,
      count,
      frontCount,
      resources: resourceItems(card, revealed, hiddenResourceFields),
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
    resources: resourceItems(card, revealed, hiddenResourceFields),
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

function CardResourceTabs({ resources, resetKey, ...frameProps }: {
  resources: CardResourceItem[];
  resetKey: string;
} & Omit<React.ComponentProps<typeof CardFrame>,
  'markup' | 'covered' | 'hideMasks' | 'requireImage' | 'onReady' | 'onMeasured' | 'frameId' | 'isQuestionSide'>) {
  const noopReady = useRef(() => {});
  return (
    <AnkiResourceTabs key={resetKey} resources={resources} renderFrame={(resource, onMeasured) => (
      <CardFrame {...frameProps} markup={resource.html} covered={0} hideMasks={false} requireImage={false}
        onReady={noopReady.current} onMeasured={onMeasured} frameId={'resource-' + resource.id} isQuestionSide={false} />
    )} />
  );
}

interface ActiveAmbossPopover {
  phrase: AmbossRecognizedPhrase;
  anchorRect: AmbossAnchorRect;
  markerEl?: HTMLElement;
  triggerEl?: HTMLElement;
  pinned: boolean;
  status: AmbossConnectionStatus;
  definition?: AmbossDefinition;
  error?: string;
  restoreFocus?: () => void;
}

export function AnkiRichCard({
  card, revealed, media, dark, isActive = true, onReady, onReveal, headerShownInTopBar,
  revealedClozeIndices, onRevealedClozeIndicesChange,
  amboss, onAmbossPopoverOpenChange, hiddenResourceFields,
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
  hiddenResourceFields?: readonly string[];
}) {
  const [internalRevealedClozes, setInternalRevealedClozes] = useState<Set<number>>(() => new Set());
  const [hideMasks] = useState(false);
  const [typed, setTyped] = useState('');
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [ambossPopover, setAmbossPopover] = useState<ActiveAmbossPopover | null>(null);
  const ambossPopoverRef = useRef<ActiveAmbossPopover | null>(null);
  ambossPopoverRef.current = ambossPopover;
  const ambossOpenedAtRef = useRef<number>(-Infinity);
  const defAbortRef = useRef<AbortController | undefined>(undefined);
  const defSeqRef = useRef(0);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frameElementsRef = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const framePhrasesRef = useRef<Map<string, Map<string, AmbossRecognizedPhrase>>>(new Map());
  const lastTouchAtRef = useRef<number>(-Infinity);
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

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onTouchStart = () => {
      lastTouchAtRef.current = getAmbossMonotonicNow();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.pointerType === 'pen') {
        lastTouchAtRef.current = getAmbossMonotonicNow();
      }
    };
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);

  const restoreFocusToMarker = useCallback((
    markerEl: HTMLElement | undefined,
    phraseGroupId: string,
    triggerEl?: HTMLElement,
  ) => {
    try {
      if (triggerEl?.isConnected) {
        triggerEl.focus();
        return;
      }
      if (phraseGroupId) {
        for (const id of getOrderedAmbossFrameIds(frameElementsRef.current)) {
          const container = frameElementsRef.current.get(id)?.parentElement;
          if (!container) continue;
          for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-testid="anki-amboss-hit"]')) {
            if (btn.isConnected && btn.getAttribute('data-ht-amboss-guid') === phraseGroupId) {
              btn.focus();
              return;
            }
          }
        }
      }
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
    triggerEl?: HTMLElement,
  ) => {
    const cfg = ambossConfigRef.current;
    // Dry-Run allows read-only AMBOSS lookups in memory; UI Preview strictly blocks everything.
    if (!cfg || !cfg.settings.enabled || cfg.previewMode) return;
    ambossOpenedAtRef.current = getAmbossMonotonicNow();
    defSeqRef.current += 1;
    const seq = defSeqRef.current;
    defAbortRef.current?.abort();

    // Never silently no-op when a user taps a visible AMBOSS marker without a valid credential.
    if (!cfg.credential) {
      defAbortRef.current = undefined;
      setAmbossPopover({
        phrase,
        anchorRect,
        markerEl,
        triggerEl,
        pinned,
        status: 'auth_expired',
        error: AMBOSS_AUTH_EXPIRED_MESSAGE,
        restoreFocus,
      });
      return;
    }

    const controller = new AbortController();
    defAbortRef.current = controller;

    // Serve immediately from warm memory/LRU cache with zero loading spinner flicker.
    const cachedDef = phrase.hasPhraseGroup ? getCachedAmbossDefinition(cfg.profileId, phrase.phraseGroupId) : undefined;
    if (cachedDef) {
      setAmbossPopover({
        phrase,
        anchorRect,
        markerEl,
        triggerEl,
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
      triggerEl,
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
    const restoreFocus = () => restoreFocusToMarker(payload.markerEl, payload.phrase.phraseGroupId, payload.triggerEl);
    if (pinned) {
      const current = ambossPopoverRef.current;
      const isSameMarker = Boolean(
        current &&
        current.pinned &&
        (current.markerEl === payload.markerEl ||
          (!current.markerEl && current.phrase.phraseGroupId === payload.phrase.phraseGroupId)),
      );
      if (isSameMarker) {
        // Ignore ghost/double tap within the grace window; toggle closed on deliberate re-tap.
        if (shouldIgnoreAmbossDismiss(ambossOpenedAtRef.current, getAmbossMonotonicNow(), AMBOSS_DISMISS_GRACE_MS)) {
          return;
        }
        dismissAmbossPopover();
        return;
      }
      clearAmbossTimers();
      loadAmbossDefinition(payload.phrase, payload.anchorRect, true, restoreFocus, payload.markerEl, payload.triggerEl);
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
      loadAmbossDefinition(payload.phrase, payload.anchorRect, false, restoreFocus, payload.markerEl, payload.triggerEl);
    }, AMBOSS_HOVER_OPEN_DELAY_MS);
  }, [clearAmbossTimers, cancelHoverClose, loadAmbossDefinition, restoreFocusToMarker, dismissAmbossPopover]);

  const handleAmbossOutsideClick = useCallback(() => {
    if (!ambossPopoverRef.current) return;
    // Share the monotonic grace guard with parent pointerdown and sheet backdrop handlers.
    if (shouldIgnoreAmbossDismiss(ambossOpenedAtRef.current, getAmbossMonotonicNow(), AMBOSS_DISMISS_GRACE_MS)) {
      return;
    }
    dismissAmbossPopover();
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
    let triggerEl: HTMLButtonElement | undefined;
    const container = target.frame.parentElement;
    if (container && target.phrase.phraseGroupId) {
      for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-testid="anki-amboss-hit"]')) {
        if (btn.isConnected && btn.getAttribute('data-ht-amboss-guid') === target.phrase.phraseGroupId) {
          triggerEl = btn;
          break;
        }
      }
    }
    if (triggerEl) {
      triggerEl.focus?.();
    } else {
      target.el.focus?.();
    }
    const anchorRect = triggerEl
      ? (() => {
        const r = triggerEl.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      })()
      : measureAmbossAnchorRect(target.frame, target.el);
    clearAmbossTimers();
    loadAmbossDefinition(
      target.phrase,
      anchorRect,
      true,
      () => restoreFocusToMarker(target.el, target.phrase.phraseGroupId, triggerEl),
      target.el,
      triggerEl,
    );
    return true;
  }, [clearAmbossTimers, loadAmbossDefinition, restoreFocusToMarker]);

  useEffect(() => {
    if (!ambossPopover?.markerEl) return;
    const marker = ambossPopover.markerEl;
    const ownerDoc = marker.ownerDocument;
    let ownerFrame: HTMLIFrameElement | undefined;
    for (const frame of frameElementsRef.current.values()) {
      if (frame.contentDocument === ownerDoc) {
        ownerFrame = frame;
        break;
      }
    }
    if (!ownerFrame) return;
    const activeFrame = ownerFrame;
    const frameWin = activeFrame.contentWindow;
    let rafId: number | undefined;
    const scheduleReposition = () => {
      if (rafId !== undefined) return;
      rafId = requestAnimationFrame(() => {
        rafId = undefined;
        if (!marker.isConnected || !activeFrame.isConnected) return;
        const localRect = marker.getBoundingClientRect();
        if (activeFrame.clientHeight > 0 && (localRect.bottom < 0 || localRect.top > activeFrame.clientHeight)) {
          dismissAmbossPopover();
          return;
        }
        const nextRect = measureAmbossAnchorRect(activeFrame, marker);
        setAmbossPopover(current => {
          if (!current || current.markerEl !== marker) return current;
          const prev = current.anchorRect;
          if (
            Math.abs(prev.left - nextRect.left) < 1 &&
            Math.abs(prev.top - nextRect.top) < 1 &&
            Math.abs(prev.width - nextRect.width) < 1 &&
            Math.abs(prev.height - nextRect.height) < 1
          ) {
            return current;
          }
          return { ...current, anchorRect: nextRect };
        });
      });
    };
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    window.addEventListener('scroll', scheduleReposition, true);
    window.addEventListener('resize', scheduleReposition);
    window.addEventListener('orientationchange', scheduleReposition);
    frameWin?.addEventListener('scroll', scheduleReposition, { passive: true });
    vv?.addEventListener('resize', scheduleReposition);
    vv?.addEventListener('scroll', scheduleReposition);
    return () => {
      if (rafId !== undefined) cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleReposition, true);
      window.removeEventListener('resize', scheduleReposition);
      window.removeEventListener('orientationchange', scheduleReposition);
      frameWin?.removeEventListener('scroll', scheduleReposition);
      vv?.removeEventListener('resize', scheduleReposition);
      vv?.removeEventListener('scroll', scheduleReposition);
    };
  }, [ambossPopover?.markerEl, dismissAmbossPopover]);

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
    () => (card.mode === 'io' || card.mode === 'io-one-by-one' ? undefined : markupFor(card, revealed, hiddenResourceFields)),
    [card, revealed, hiddenResourceFields],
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

  const ambossFrameProps = useMemo(() => ({
    amboss,
    onAmbossSelect: handleAmbossSelect,
    onAmbossHoverLeave: scheduleHoverClose,
    onAmbossDismiss: handleFrameAmbossDismiss,
    onAmbossOutsideClick: handleAmbossOutsideClick,
    onAmbossEscape: handleAmbossEscapeFromFrame,
    onAmbossCycle: cycleAmbossMarker,
    registerFrame: registerAmbossFrame,
    lastTouchAtRef,
  }), [
    amboss,
    handleAmbossSelect,
    scheduleHoverClose,
    handleFrameAmbossDismiss,
    handleAmbossOutsideClick,
    handleAmbossEscapeFromFrame,
    cycleAmbossMarker,
    registerAmbossFrame,
  ]);

  const ambossPopoverElement = ambossPopover ? (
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
      onRetry={() => loadAmbossDefinition(ambossPopover.phrase, ambossPopover.anchorRect, true, ambossPopover.restoreFocus, ambossPopover.markerEl, ambossPopover.triggerEl)}
      onClose={dismissAmbossPopover}
      restoreFocus={ambossPopover.restoreFocus}
      openedAtRef={ambossOpenedAtRef}
    />
  ) : null;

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
          ResourceTabs={CardResourceTabs}
          headerShownInTopBar={headerShownInTopBar}
          hiddenResourceFields={hiddenResourceFields}
          ambossFrameProps={ambossFrameProps}
        />
        {ambossPopoverElement}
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
        className="eq-anki-card-stack"
        data-testid="anki-rich-card"
        data-anki-mode={card.mode}
        data-anki-layout="vertical"
      >
        {/* Primary Card Canvas (full width vertical stack) */}
        <div className="eq-anki-prompt">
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
                surfaceBg={dark ? '#252623' : '#FAF8F3'}
                amboss={amboss}
                onAmbossSelect={handleAmbossSelect}
                onAmbossHoverLeave={scheduleHoverClose}
                onAmbossDismiss={handleFrameAmbossDismiss}
                onAmbossOutsideClick={handleAmbossOutsideClick}
                onAmbossEscape={handleAmbossEscapeFromFrame}
                onAmbossCycle={cycleAmbossMarker}
                registerFrame={registerAmbossFrame}
                lastTouchAtRef={lastTouchAtRef}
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
              <label className="grid gap-1.5 text-sm font-medium text-[var(--eq-ink-secondary)]">
                <span>اكتب الإجابة</span>
                <input
                  dir="auto"
                  className="eq-anki-input eq-anki-typed"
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
            className="eq-anki-extras"
          >
            {content.sideHtml && (
              <div
                dir="auto"
                data-testid="anki-extra-card"
                className="eq-anki-extra"
              >
                <div
                  className="eq-anki-eyebrow"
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
                  surfaceBg={dark ? '#2D2E2A' : '#FCFBF8'}
                  {...ambossFrameProps}
                />
              </div>
            )}
            <CardResourceTabs
              resources={content.resources}
              resetKey={resourceResetKey}
              css={card.css}
              dark={dark}
              media={media}
              isActive={isActive}
              surfaceBg={dark ? '#252623' : '#FAF8F3'}
              {...ambossFrameProps}
            />
          </aside>
        )}
      </div>
      {ambossPopoverElement}
      <AnkiImageLightbox image={lightboxImage} onClose={closeLightbox} />
    </ImageLightboxContext.Provider>
  );
}
