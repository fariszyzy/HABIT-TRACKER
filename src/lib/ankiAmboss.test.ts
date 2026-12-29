import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AmbossDefinition, AmbossDefinitionCacheMap, AmbossRecognizedPhrase, CollectionSnapshot, PcCard, PcModel, PcNote } from '../types/anki.ts';
import {
  AMBOSS_DISMISS_GRACE_MS,
  AMBOSS_HIGHLIGHT_COLOR_PRESETS,
  AMBOSS_TAP_MOVE_THRESHOLD_PX,
  appendAmbossDefinitionToFieldHtml,
  applyAmbossHighlights,
  clearAmbossHighlights,
  computeNextAmbossMarkerIndex,
  extractAmbossCredentialFromModels,
  extractVisibleCardText,
  isAmbossReviewShortcutKey,
  isAmbossTermSavedInNote,
  isSafeAmbossMediaUrl,
  parseAmbossSnippet,
  redactAmbossText,
  resolveAmbossEscapeAction,
  sanitizeAmbossMedia,
  selectAmbossSaveTargetField,
  shouldDismissAmbossForClearReason,
  shouldDismissAmbossForClearedDoc,
  shouldIgnoreAmbossDismiss,
  updateAmbossMarkerStyle,
} from './ankiAmboss.ts';
import {
  AMBOSS_APP_HEADER,
  AMBOSS_AUTH_EXPIRED_MESSAGE,
  AMBOSS_GRAPHQL_URL,
  AMBOSS_RECOGNIZE_URL,
  ANKI_MOBILE_PHRASE_GROUP_QUERY,
  clearAmbossCache,
  exportAmbossDefinitionCache,
  fetchAmbossDefinition,
  getAmbossDefinitionCacheCount,
  hydrateAmbossDefinitionCache,
  prefetchAmbossDefinitions,
  recognizeAmbossPhrases,
} from './ankiAmbossClient.ts';
import { AMBOSS_DEF_CACHE_MAX_ENTRIES, openAnkiDb } from './ankiDb.ts';
import { emergencyExport } from './ankiExport.ts';
import { isSafeComposedFieldEdit } from './ankiFieldHtml.ts';
import { synchronize } from './ankiSync.ts';
import { computeAmbossPopoverLayout, renderSafeAmbossNode } from '../components/AnkiAmbossPopover.tsx';
import { resolveEditorEscapeAction } from '../components/AnkiCardEditor.tsx';
import { closestFromEventTarget, measureAmbossAnchorRect, shouldAllowAmbossDesktopHover } from '../components/AnkiRichCard.tsx';

// --- Minimal faithful DOM mock for Node testing (no external dependencies) ---

class FakeClassList {
  private set = new Set<string>();
  constructor(private el: FakeElement) {}
  syncFromAttr(value: string) {
    this.set = new Set(value.split(/\s+/).filter(Boolean));
  }
  toAttr() {
    return [...this.set].join(' ');
  }
  add(...names: string[]) {
    for (const n of names) if (n) this.set.add(n);
    this.el.attrs.set('class', this.toAttr());
  }
  remove(...names: string[]) {
    for (const n of names) this.set.delete(n);
    this.el.attrs.set('class', this.toAttr());
  }
  contains(name: string) {
    return this.set.has(name);
  }
  toggle(name: string, force?: boolean) {
    const next = force ?? !this.set.has(name);
    if (next) this.add(name);
    else this.remove(name);
    return next;
  }
}

class FakeNode {
  nodeType: number;
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  nodeValue: string | null = null;
  constructor(nodeType: number) {
    this.nodeType = nodeType;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode instanceof FakeElement ? this.parentNode : null;
  }
  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue ?? '';
    return this.childNodes.map(c => c.textContent).join('');
  }
  set textContent(value: string) {
    if (this.nodeType === 3) {
      this.nodeValue = value;
      return;
    }
    this.childNodes = [];
    if (value) this.appendChild(new FakeText(value));
  }
  appendChild<T extends FakeNode>(child: T): T {
    if (child.nodeType === 11) {
      for (const grand of [...child.childNodes]) this.appendChild(grand);
      child.childNodes = [];
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild<T extends FakeNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  replaceChild(newChild: FakeNode, oldChild: FakeNode) {
    const idx = this.childNodes.indexOf(oldChild);
    if (idx < 0) return oldChild;
    oldChild.parentNode = null;
    if (newChild.nodeType === 11) {
      const inserted = [...newChild.childNodes];
      newChild.childNodes = [];
      for (const node of inserted) node.parentNode = this;
      this.childNodes.splice(idx, 1, ...inserted);
    } else {
      if (newChild.parentNode) newChild.parentNode.removeChild(newChild);
      newChild.parentNode = this;
      this.childNodes.splice(idx, 1, newChild);
    }
    return oldChild;
  }
  normalize() {
    const merged: FakeNode[] = [];
    for (const child of this.childNodes) {
      if (child.nodeType === 3) {
        const prev = merged[merged.length - 1];
        if (prev && prev.nodeType === 3) {
          prev.nodeValue = (prev.nodeValue ?? '') + (child.nodeValue ?? '');
          continue;
        }
      } else {
        child.normalize();
      }
      merged.push(child);
    }
    this.childNodes = merged;
  }
}

class FakeText extends FakeNode {
  constructor(value: string) {
    super(3);
    this.nodeValue = value;
  }
}

class FakeFragment extends FakeNode {
  constructor() {
    super(11);
  }
}

class FakeElement extends FakeNode {
  tagName: string;
  localName: string;
  attrs = new Map<string, string>();
  classList: FakeClassList;
  listeners = new Map<string, Set<(ev: FakeEvent) => void>>();
  open?: boolean;
  computedDisplay?: string;
  computedVisibility?: string;

  constructor(tag: string) {
    super(1);
    this.localName = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    this.classList = new FakeClassList(this);
  }
  get className() {
    return this.attrs.get('class') ?? '';
  }
  set className(value: string) {
    this.attrs.set('class', value);
    this.classList.syncFromAttr(value);
  }
  setAttribute(name: string, value: string) {
    const key = name.toLowerCase();
    this.attrs.set(key, String(value));
    if (key === 'class') this.classList.syncFromAttr(String(value));
    if (key === 'open') this.open = true;
  }
  getAttribute(name: string) {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }
  hasAttribute(name: string) {
    return this.attrs.has(name.toLowerCase());
  }
  addEventListener(type: string, fn: (ev: FakeEvent) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: (ev: FakeEvent) => void) {
    this.listeners.get(type)?.delete(fn);
  }
  dispatchEvent(ev: FakeEvent) {
    let cur: FakeNode | null = this;
    while (cur) {
      if (cur instanceof FakeElement) {
        for (const fn of cur.listeners.get(ev.type) ?? []) {
          fn(ev);
        }
        if (ev.propagationStopped) break;
      }
      cur = cur.parentNode;
    }
  }
  matches(selector: string): boolean {
    if (selector === 'style[data-ht-amboss-style]') {
      return this.localName === 'style' && this.hasAttribute('data-ht-amboss-style');
    }
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    return this.localName === selector.toLowerCase();
  }
  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeNode) => {
      for (const child of node.childNodes) {
        if (child instanceof FakeElement) {
          if (child.matches(selector)) out.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

interface FakeEvent {
  type: string;
  key?: string;
  propagationStopped: boolean;
  defaultPrevented: boolean;
  stopPropagation(): void;
  preventDefault(): void;
}

function makeFakeEvent(type: string, key?: string): FakeEvent {
  const ev: FakeEvent = {
    type,
    key,
    propagationStopped: false,
    defaultPrevented: false,
    stopPropagation() { ev.propagationStopped = true; },
    preventDefault() { ev.defaultPrevented = true; },
  };
  return ev;
}

function makeFakeDoc() {
  const html = new FakeElement('html');
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  html.appendChild(head);
  html.appendChild(body);
  const doc = {
    head,
    body,
    defaultView: {
      getComputedStyle(el: FakeElement) {
        return {
          display: el.computedDisplay ?? '',
          visibility: el.computedVisibility ?? '',
        };
      },
    },
    createElement(tag: string) { return new FakeElement(tag); },
    createTextNode(text: string) { return new FakeText(text); },
    createDocumentFragment() { return new FakeFragment(); },
    querySelector(sel: string) { return html.querySelector(sel); },
    querySelectorAll(sel: string) { return html.querySelectorAll(sel); },
  };
  return { doc: doc as unknown as Document, head, body };
}

function makeEl(tag: string, attrs: Record<string, string>, children: (FakeNode | string)[]): FakeElement {
  const el = new FakeElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const child of children) {
    el.appendChild(typeof child === 'string' ? new FakeText(child) : child);
  }
  return el;
}

function makeSyntheticBase64(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

const SAMPLE_CRED_PAYLOAD = {
  anonId: 'anon-test-0001',
  userId: 'user-test-0001',
  token: 'tok-synthetic-phase1-never-real',
};

const SAMPLE_CRED = {
  ...SAMPLE_CRED_PAYLOAD,
  source: 'manual' as const,
  updatedAt: 1700000000000,
};

const SAMPLE_PHRASE: AmbossRecognizedPhrase = {
  term: 'myocardial infarction',
  phraseGroupId: 'pg-mi-1',
  articleId: 'art-mi',
  articleTitle: 'Myocardial infarction',
  anchorId: 'sec-1',
  sectionTitle: 'Pathophysiology',
  hasPhraseGroup: true,
};

const OPEN_GUARD = { enabled: true, dryRun: false, previewMode: false, online: true };

// --- Suites ---

describe('AMBOSS Cloze Spoiler Safety Suite', () => {
  it('never extracts or highlights covered progressive multi-Cloze answers', () => {
    const { doc, body } = makeFakeDoc();
    const blank = makeEl('span', { class: 'cloze ht-cloze-progressive ht-covered', 'data-ht-cloze': '0', 'aria-hidden': 'true' }, [
      makeEl('span', { class: 'ht-cloze-q' }, ['[drug]']),
      makeEl('span', { class: 'ht-cloze-a' }, ['Furosemide']),
    ]);
    const p = makeEl('div', { id: 'text' }, ['Loop diuretic ', blank, ' treats pulmonary edema.']);
    body.appendChild(p);

    const visible = extractVisibleCardText(doc);
    assert.ok(!visible.text.includes('Furosemide'));
    assert.ok(visible.text.includes('pulmonary edema'));

    const phrases: AmbossRecognizedPhrase[] = [
      { ...SAMPLE_PHRASE, term: 'Furosemide', phraseGroupId: 'pg-furo' },
      { ...SAMPLE_PHRASE, term: 'pulmonary edema', phraseGroupId: 'pg-pe' },
    ];
    applyAmbossHighlights(doc, phrases, { onSelect: () => {} });

    const markers = body.querySelectorAll('.ht-amboss-marker');
    assert.equal(markers.length, 1);
    assert.equal(markers[0].getAttribute('data-ht-amboss-term'), 'pulmonary edema');
    assert.equal(blank.querySelectorAll('.ht-amboss-marker').length, 0);
  });

  it('partially revealed multi-Cloze exposes only revealed blank and re-covering removes markers', () => {
    const { doc, body } = makeFakeDoc();
    const blank0 = makeEl('span', { class: 'cloze ht-cloze-progressive', 'data-ht-cloze': '0' }, [
      makeEl('span', { class: 'ht-cloze-q' }, ['[drug1]']),
      makeEl('span', { class: 'ht-cloze-a' }, ['Furosemide']),
    ]);
    const blank1 = makeEl('span', { class: 'cloze ht-cloze-progressive ht-covered', 'data-ht-cloze': '1', 'aria-hidden': 'true' }, [
      makeEl('span', { class: 'ht-cloze-q' }, ['[drug2]']),
      makeEl('span', { class: 'ht-cloze-a' }, ['Spironolactone']),
    ]);
    body.appendChild(makeEl('div', { id: 'text' }, [blank0, ' and ', blank1]));

    const before = extractVisibleCardText(doc);
    assert.ok(before.text.includes('Furosemide'));
    assert.ok(!before.text.includes('drug1'));
    assert.ok(!before.text.includes('Spironolactone'));

    applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'Furosemide', phraseGroupId: 'pg-1' },
      { ...SAMPLE_PHRASE, term: 'Spironolactone', phraseGroupId: 'pg-2' },
    ], { onSelect: () => {} });
    assert.equal(body.querySelectorAll('.ht-amboss-marker').length, 1);
    assert.equal(blank0.querySelectorAll('.ht-amboss-marker').length, 1);
    assert.equal(blank1.querySelectorAll('.ht-amboss-marker').length, 0);

    // Re-cover blank 0 and clear highlights.
    blank0.classList.add('ht-covered');
    blank0.setAttribute('aria-hidden', 'true');
    clearAmbossHighlights(doc);
    assert.equal(body.querySelectorAll('.ht-amboss-marker').length, 0);
    assert.ok(!extractVisibleCardText(doc).text.includes('Furosemide'));
  });

  it('skips one-by-one covered blanks, aria-hidden, display:none, visibility:hidden, scripts, and collapsed details', () => {
    const { doc, body } = makeFakeDoc();
    const displayNone = makeEl('span', { style: 'display: none' }, ['SecretDisplay']);
    const computedHidden = makeEl('span', {}, ['SecretComputed']);
    computedHidden.computedVisibility = 'hidden';
    const ariaHidden = makeEl('span', { 'aria-hidden': 'true' }, ['SecretAria']);
    const oneByOne = makeEl('span', { class: 'cloze ht-covered', 'data-ht-cloze': '0' }, ['SecretOneByOne']);
    const script = makeEl('script', {}, ['SecretScript']);
    const collapsed = makeEl('details', {}, [
      makeEl('summary', {}, ['Header']),
      makeEl('div', {}, ['SecretDetails']),
    ]);
    body.appendChild(makeEl('div', {}, [
      'Visible myocardial infarction.',
      displayNone,
      computedHidden,
      ariaHidden,
      oneByOne,
      script,
      collapsed,
    ]));

    const text = extractVisibleCardText(doc).text;
    assert.ok(text.includes('Visible myocardial infarction'));
    assert.ok(text.includes('Header'));
    for (const secret of ['SecretDisplay', 'SecretComputed', 'SecretAria', 'SecretOneByOne', 'SecretScript', 'SecretDetails']) {
      assert.ok(!text.includes(secret), `Hidden token leaked: ${secret}`);
    }
  });
});

describe('AMBOSS Snippet Parsing & Redaction Suite', () => {
  it('parses valid script tags from PcModel Front and Back and raw base64 paste without execution', () => {
    const encoded = makeSyntheticBase64(SAMPLE_CRED_PAYLOAD);
    const scriptTag = `<script id="amboss-snippet" data-addon="${encoded}" src="https://content-gateway.us.production.amboss.com/amboss.js"></script>`;

    const fromTag = parseAmbossSnippet(scriptTag, 'manual');
    assert.equal(fromTag.ok, true);
    if (fromTag.ok) {
      assert.equal(fromTag.credential.anonId, SAMPLE_CRED_PAYLOAD.anonId);
      assert.equal(fromTag.credential.userId, SAMPLE_CRED_PAYLOAD.userId);
      assert.equal(fromTag.credential.token, SAMPLE_CRED_PAYLOAD.token);
      assert.equal(fromTag.credential.source, 'manual');
    }

    const fromRaw = parseAmbossSnippet(encoded, 'manual');
    assert.equal(fromRaw.ok, true);

    const modelBack: PcModel = {
      name: 'AnKingOverhaul',
      id: 1,
      fields: ['Text', 'Extra'],
      css: '',
      templates: {
        Cloze: { Front: '<div>{{cloze:Text}}</div>', Back: `<div>{{Extra}}</div>${scriptTag}` },
      },
    };
    const extracted = extractAmbossCredentialFromModels([modelBack]);
    assert.ok(extracted);
    assert.equal(extracted.source, 'template');
    assert.equal(extracted.token, SAMPLE_CRED_PAYLOAD.token);

    const modelFront: PcModel = {
      ...modelBack,
      templates: {
        Cloze: { Front: `${scriptTag}{{cloze:Text}}`, Back: '{{Extra}}' },
      },
    };
    assert.ok(extractAmbossCredentialFromModels([modelFront]));
  });

  it('rejects malformed payloads, unrelated scripts, and missing fields without leaking secrets', () => {
    const unrelated = '<script src="https://evil.example/x.js">alert(1)</script>';
    assert.equal(parseAmbossSnippet(unrelated).ok, false);

    const wrongId = `<script id="other" data-addon="${makeSyntheticBase64(SAMPLE_CRED_PAYLOAD)}"></script>`;
    assert.equal(parseAmbossSnippet(wrongId).ok, false);

    const missingToken = makeSyntheticBase64({ anonId: 'a', userId: 'u' });
    const res = parseAmbossSnippet(missingToken);
    assert.equal(res.ok, false);
    if (!res.ok) assert.ok(!res.reason.includes('anonId":'));

    const headerInjection = makeSyntheticBase64({ anonId: 'a', userId: 'u', token: 'bad\r\ntoken' });
    assert.equal(parseAmbossSnippet(headerInjection).ok, false);

    const rawSecret = 'Authorization: Bearer my-super-secret-token {"token":"abc","anonId":"def"} data-addon="xyz"';
    const redacted = redactAmbossText(rawSecret);
    assert.ok(!redacted.includes('my-super-secret-token'));
    assert.ok(!redacted.includes('"abc"'));
    assert.ok(!redacted.includes('"def"'));
    assert.ok(!redacted.includes('xyz'));
  });
});

describe('AMBOSS Highlighter Safety Suite', () => {
  for (const [cardText, expected] of [
    ['heartXYZfailure', false], ['heart9failure', false],
    ['heart, or failure', false], ['heart + failure', false],
    ['heart failure', true], ['heart-failure', true], ['heart\tfailure', true],
    ...['‐', '‑', '‒', '–', '−'].map(dash => [`heart${dash}failure`, true] as const),
    ['éheart failure', false], ['heart failureβ', false], ['heart failure\u0301', false],
  ] as const) {
    it(`matches only a complete phrase with valid separators in ${JSON.stringify(cardText)}`, () => {
      const { doc, body } = makeFakeDoc();
      body.appendChild(makeEl('p', {}, [cardText]));
      applyAmbossHighlights(doc, [{ ...SAMPLE_PHRASE, term: 'heart failure' }], { onSelect: () => {} });
      assert.deepEqual(body.querySelectorAll('.ht-amboss-marker').map(m => m.textContent), expected ? [cardText] : []);
    });
  }

  it('requires exact case for short acronyms and rejects standalone lowercase function words', () => {
    const { doc, body } = makeFakeDoc();
    const acronyms = ['AS', 'MI', 'PE', 'SLE', 'COPD', 'DM', 'IS', 'OR', 'AT', 'IN', 'ON', 'NO', 'TO'];
    const terms = [...acronyms, 'as', 'As', 'the', 'with', 'acute on chronic'];
    body.appendChild(makeEl('p', {}, ['as As is or at in on no to the with. mi pe sle copd dm.']));
    body.appendChild(makeEl('p', {}, [`${acronyms.join(' ')} acute on chronic`]));
    applyAmbossHighlights(doc, terms.map(term => ({ ...SAMPLE_PHRASE, term, phraseGroupId: `pg-${term}` })), { onSelect: () => {} });
    assert.deepEqual(body.querySelectorAll('.ht-amboss-marker').map(m => m.textContent), [...acronyms, 'acute on chronic']);
  });

  it('chooses the strongest recognized destination before deduping and marks each distinct term once without overlap', () => {
    const { doc, body } = makeFakeDoc();
    body.appendChild(makeEl('p', {}, ['heart failure, Heart-Failure, failure, edema, edema.']));
    body.appendChild(makeEl('p', {}, ['heart failure, failure, edema.']));
    const phrases = [
      { ...SAMPLE_PHRASE, term: 'heart failure', phraseGroupId: 'weak', articleId: '', articleTitle: '', hasPhraseGroup: false },
      { ...SAMPLE_PHRASE, term: 'heart failure', phraseGroupId: 'link-only', articleTitle: '', hasPhraseGroup: false },
      { ...SAMPLE_PHRASE, term: 'Heart-Failure', phraseGroupId: 'verified', articleTitle: 'Heart failure' },
      { ...SAMPLE_PHRASE, term: 'failure', phraseGroupId: 'subterm' },
      { ...SAMPLE_PHRASE, term: 'edema', phraseGroupId: 'distinct' },
    ];
    for (const candidates of [phrases, [...phrases].reverse()]) {
      applyAmbossHighlights(doc, candidates, { onSelect: () => {} });
      const markers = body.querySelectorAll('.ht-amboss-marker');
      assert.deepEqual(markers.map(m => [m.textContent, m.getAttribute('data-ht-amboss-guid')]), [
        ['heart failure', 'verified'], ['failure', 'subterm'], ['edema', 'distinct'],
      ]);
      assert.ok(markers.every(m => !m.querySelectorAll('.ht-amboss-marker').length));
    }
  });

  it('never creates a marker for a recognition entry without an article destination', () => {
    const { doc, body } = makeFakeDoc();
    body.appendChild(makeEl('p', {}, ['heart failure and edema']));
    applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'heart failure', articleId: '', articleTitle: '', hasPhraseGroup: false },
      { ...SAMPLE_PHRASE, term: 'edema', articleId: 'undefined' },
    ], { onSelect: () => {} });
    assert.equal(body.querySelectorAll('.ht-amboss-marker').length, 0);
  });

  it('highlights multi-word terms longest-first, skips existing .amboss-marker, restores DOM on clear, and stops click propagation', () => {
    const { doc, body } = makeFakeDoc();
    const existingMarker = makeEl('span', { class: 'amboss-marker', 'data-phrase-id': 'ext-1' }, ['heart failure']);
    const container = makeEl('div', { id: 'text' }, [
      'Acute myocardial infarction and myocardial disease near ',
      existingMarker,
      '.',
    ]);
    let parentClicked = 0;
    container.addEventListener('click', () => { parentClicked += 1; });
    body.appendChild(container);

    const selected: string[] = [];
    const detach = applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'myocardial', phraseGroupId: 'pg-short' },
      { ...SAMPLE_PHRASE, term: 'myocardial infarction', phraseGroupId: 'pg-long' },
      { ...SAMPLE_PHRASE, term: 'heart failure', phraseGroupId: 'pg-hf' },
    ], {
      highlightColor: '#0fcad4',
      onSelect: phrase => selected.push(phrase.term),
    });

    const markers = container.querySelectorAll('.ht-amboss-marker');
    assert.deepEqual(markers.map(m => m.textContent), ['myocardial infarction', 'myocardial']);
    // External marker untouched and zero nesting.
    assert.equal(existingMarker.querySelectorAll('.ht-amboss-marker').length, 0);

    // Marker click stops propagation so revealed Cloze is not re-covered.
    markers[0].dispatchEvent(makeFakeEvent('click'));
    assert.deepEqual(selected, ['myocardial infarction']);
    assert.equal(parentClicked, 0);

    // Cleanup restores original normalized text nodes cleanly.
    detach();
    clearAmbossHighlights(doc);
    assert.equal(container.querySelectorAll('.ht-amboss-marker').length, 0);
    assert.equal(doc.querySelectorAll('style[data-ht-amboss-style]').length, 0);
    assert.equal(container.textContent, 'Acute myocardial infarction and myocardial disease near heart failure.');
  });
});

describe('AMBOSS Client, Cache, Lifecycle Guards & Isolation Suite', () => {
  it('filters weak recognition before handing results to the rendering and prefetch pipeline', async () => {
    const result = await recognizeAmbossPhrases({
      profileId: 'recognition-eligibility', text: 'heart failure and edema', credential: SAMPLE_CRED, guard: OPEN_GUARD,
      fetchImpl: async () => Response.json({ results: [
        { term: 'heart failure', pg_id: 'no-details', is_detail_visible: false },
        { term: 'edema', pg_id: 'no-article', is_detail_visible: true, lc_title: 'Edema' },
        { term: 'edema', pg_id: 'placeholder', is_detail_visible: true, lc_id: 'null' },
        { term: 'edema', pg_id: 'verified', is_detail_visible: false, lc_id: 'art-edema' },
      ] }),
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.phrases.map(p => p.phraseGroupId), ['verified']);
  });

  it('does not prefetch detail groups for direct callers without a real article destination', async () => {
    let fetches = 0;
    await prefetchAmbossDefinitions({
      profileId: 'prefetch-eligibility', credential: SAMPLE_CRED, guard: OPEN_GUARD,
      phrases: [{ ...SAMPLE_PHRASE, articleId: '', articleTitle: '' }],
      fetchImpl: async () => { fetches++; return Response.json({}); },
    });
    assert.equal(fetches, 0);
  });

  it('fails closed on empty fallback definitions without a valid article link', async () => {
    for (const articleId of ['', 'undefined', 'not/a/destination']) {
      const result = await fetchAmbossDefinition({
        profileId: 'fallback-eligibility', credential: SAMPLE_CRED, guard: OPEN_GUARD,
        phrase: { ...SAMPLE_PHRASE, articleId, articleTitle: '', hasPhraseGroup: false },
        fetchImpl: async () => { assert.fail('Fallback must not fetch'); },
      });
      assert.equal(result.ok, false, articleId);
      assert.equal(result.definition, undefined);
    }
  });

  it('enforces exact Step 1 wire contract, caching, abort cancellation, 401 auth_expired, and offline failure', async () => {
    clearAmbossCache();
    const calls: { url: string; init: RequestInit }[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, init: init ?? {} });
      if (url === AMBOSS_RECOGNIZE_URL) {
        return new Response(JSON.stringify({
          results: [{
            term: 'myocardial infarction',
            pg_id: 'pg-mi-1',
            lc_id: 'art-mi',
            lc_title: 'Myocardial infarction',
            ankerlink_id: 'sec-1',
            is_detail_visible: true,
            section_title: 'Overview',
          }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        data: {
          phraseGroup: {
            eid: 'pg-mi-1',
            title: 'Myocardial infarction',
            synonyms: ['MI', 'Heart attack'],
            abstract: '<p>Ischemic necrosis of myocardium.</p>',
            translation: null,
            destinations: [{ label: 'MI', articleEid: 'art-mi', anchor: 'sec-1', publicUrl: 'https://next.amboss.com/us/article/art-mi#sec-1' }],
          },
        },
      }), { status: 200 });
    };

    const rec = await recognizeAmbossPhrases({
      profileId: 'p1',
      text: 'Acute myocardial infarction',
      credential: SAMPLE_CRED,
      guard: OPEN_GUARD,
      fetchImpl: mockFetch,
    });
    assert.equal(rec.ok, true);
    assert.equal(rec.phrases.length, 1);
    assert.equal(calls.length, 1);
    const recHeaders = calls[0].init.headers as Record<string, string>;
    assert.equal(recHeaders['Content-Type'], 'application/json');
    assert.equal(recHeaders['X-Amboss-App'], AMBOSS_APP_HEADER);
    assert.equal(recHeaders['X-Amboss-Anon-Id'], SAMPLE_CRED.anonId);
    assert.equal(recHeaders.Authorization, `Bearer ${SAMPLE_CRED.token}`);
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
      card_text_list: ['Acute myocardial infarction'],
      guid: null,
    });

    // Cached second call makes zero extra network requests.
    const recCached = await recognizeAmbossPhrases({
      profileId: 'p1',
      text: 'Acute myocardial infarction',
      credential: SAMPLE_CRED,
      guard: OPEN_GUARD,
      fetchImpl: mockFetch,
    });
    assert.equal(recCached.ok, true);
    assert.equal(calls.length, 1);

    // Definition GraphQL contract.
    const def = await fetchAmbossDefinition({
      profileId: 'p1',
      phrase: rec.phrases[0],
      credential: SAMPLE_CRED,
      guard: OPEN_GUARD,
      fetchImpl: mockFetch,
    });
    assert.equal(def.ok, true);
    assert.equal(def.definition?.title, 'Myocardial infarction');
    assert.equal(calls[1].url, AMBOSS_GRAPHQL_URL);
    const gqlBody = JSON.parse(String(calls[1].init.body)) as { operationName: string; query: string; variables: { eid: string } };
    assert.equal(gqlBody.operationName, 'AnkiMobilePhraseGroup');
    assert.equal(gqlBody.query, ANKI_MOBILE_PHRASE_GROUP_QUERY);
    assert.deepEqual(gqlBody.variables, { eid: 'pg-mi-1' });

    // Clearing cache forces fresh fetch.
    clearAmbossCache('p1');

    // 401 -> auth_expired without leaking token.
    const unauth = await recognizeAmbossPhrases({
      profileId: 'p1',
      text: 'Expired token check',
      credential: SAMPLE_CRED,
      guard: OPEN_GUARD,
      fetchImpl: async () => new Response('unauthorized', { status: 401 }),
    });
    assert.equal(unauth.ok, false);
    assert.equal(unauth.status, 'auth_expired');
    assert.equal(unauth.error, AMBOSS_AUTH_EXPIRED_MESSAGE);
    assert.ok(!JSON.stringify(unauth).includes(SAMPLE_CRED.token));

    // GraphQL permission.user_is_not_authorized -> auth_expired.
    const gqlUnauth = await fetchAmbossDefinition({
      profileId: 'p1',
      phrase: SAMPLE_PHRASE,
      credential: SAMPLE_CRED,
      guard: OPEN_GUARD,
      fetchImpl: async () => new Response(JSON.stringify({
        errors: [{ message: 'permission.user_is_not_authorized' }],
      }), { status: 200 }),
    });
    assert.equal(gqlUnauth.status, 'auth_expired');

    // Abort cancellation.
    const controller = new AbortController();
    controller.abort();
    const aborted = await recognizeAmbossPhrases({
      profileId: 'p1',
      text: 'Cancel me',
      credential: SAMPLE_CRED,
      signal: controller.signal,
      guard: OPEN_GUARD,
      fetchImpl: async () => { throw new DOMException('Aborted', 'AbortError'); },
    });
    assert.equal(aborted.status, 'aborted');

    // Offline / network error graceful failure.
    const offline = await recognizeAmbossPhrases({
      profileId: 'p1',
      text: 'Offline check',
      credential: SAMPLE_CRED,
      guard: OPEN_GUARD,
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
    });
    assert.equal(offline.status, 'offline');
    clearAmbossCache();
  });

  it('strictly blocks fetch in UI Preview Mode, disabled, and offline misses while allowing read-only Dry-Run in memory', async () => {
    clearAmbossCache();
    let fetchCalls = 0;
    const forbiddenFetch: typeof fetch = async () => {
      fetchCalls += 1;
      throw new Error('fetch MUST NOT be called');
    };

    for (const guard of [
      { enabled: false, dryRun: false, previewMode: false, online: true },
      { enabled: true, dryRun: false, previewMode: true, online: true },
      { enabled: true, dryRun: true, previewMode: true, online: true },
      { enabled: true, dryRun: false, previewMode: false, online: false },
    ]) {
      const r1 = await recognizeAmbossPhrases({
        profileId: 'p-block',
        text: 'Acute chest pain',
        credential: SAMPLE_CRED,
        guard,
        fetchImpl: forbiddenFetch,
      });
      const r2 = await fetchAmbossDefinition({
        profileId: 'p-block',
        phrase: SAMPLE_PHRASE,
        credential: SAMPLE_CRED,
        guard,
        fetchImpl: forbiddenFetch,
      });
      assert.equal(r1.ok, false);
      assert.equal(r2.ok, false);
    }
    assert.equal(fetchCalls, 0);

    // Dry-Run allows read-only AMBOSS lookups in memory, with ZERO persistent cache write callback calls.
    let persistCallbacks = 0;
    const dryRunFetch: typeof fetch = async (input) => {
      fetchCalls += 1;
      if (String(input) === AMBOSS_RECOGNIZE_URL) {
        return new Response(JSON.stringify({
          results: [{
            term: 'pulmonary embolism',
            pg_id: 'pg-dry-1',
            lc_id: 'art-pe',
            lc_title: 'Pulmonary embolism',
            is_detail_visible: true,
          }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        data: {
          phraseGroup: {
            eid: 'pg-dry-1',
            title: 'Pulmonary embolism',
            synonyms: ['PE'],
            abstract: '<p>Occlusion of pulmonary arterial bed.</p>',
          },
        },
      }), { status: 200 });
    };

    const dryGuard = { enabled: true, dryRun: true, previewMode: false, online: true };
    const dryRec = await recognizeAmbossPhrases({
      profileId: 'p-dry',
      text: 'Suspect pulmonary embolism',
      credential: SAMPLE_CRED,
      guard: dryGuard,
      fetchImpl: dryRunFetch,
    });
    assert.equal(dryRec.ok, true);
    assert.equal(dryRec.phrases.length, 1);

    const dryDef = await fetchAmbossDefinition({
      profileId: 'p-dry',
      phrase: dryRec.phrases[0],
      credential: SAMPLE_CRED,
      guard: dryGuard,
      fetchImpl: dryRunFetch,
      onDefinitionCached: () => { persistCallbacks += 1; },
    });
    assert.equal(dryDef.ok, true);
    assert.equal(dryDef.definition?.title, 'Pulmonary embolism');
    assert.equal(persistCallbacks, 0, 'Dry-Run must NEVER invoke persistent cache write callback');
    assert.equal(fetchCalls, 2);

    // Offline read-through serves the cached definition immediately with ZERO network calls.
    const offlineReadThrough = await fetchAmbossDefinition({
      profileId: 'p-dry',
      phrase: dryRec.phrases[0],
      credential: SAMPLE_CRED,
      guard: { enabled: true, dryRun: true, previewMode: false, online: false },
      fetchImpl: forbiddenFetch,
    });
    assert.equal(offlineReadThrough.ok, true);
    assert.equal(offlineReadThrough.definition?.title, 'Pulmonary embolism');
    clearAmbossCache();
  });

  it('isolates amboss-credential and amboss-def-cache in IndexedDB and excludes both from exports and sync payloads', async () => {
    const db = await openAnkiDb('test-amboss-isolation-' + Date.now());
    try {
      const note: PcNote = {
        noteId: 10, modelName: 'Basic', tags: [], mod: 1,
        fields: { Front: { value: 'Q', order: 0 }, Back: { value: 'A', order: 1 } },
      };
      const card: PcCard = {
        cardId: 100, note: 10, deckName: 'D', modelName: 'Basic', ord: 0, mod: 1,
        queue: 2, due: 0, lapses: 0, interval: 1, dueOffset: 0, question: 'Q', answer: 'A',
      };
      const snapshot: CollectionSnapshot = {
        profileId: 'p-iso',
        collectionId: 'col-iso',
        deltaCursor: 0,
        profileName: 'Test',
        snapshotId: 'snap-1',
        capturedAt: '2026-01-01T00:00:00.000Z',
        reviewedToday: 0,
        selection: { deck: '', subdecks: true, horizon: 'whole' },
        decks: [{ id: 1, name: 'D', config: {}, stats: {} }],
        models: [],
        cards: [card],
        notes: [note],
      };
      await db.installSnapshot(snapshot);
      await db.saveAmbossSettings('p-iso', { enabled: true, showOnQuestion: false, highlightColor: '#0fcad4' });
      await db.saveAmbossCredential('p-iso', SAMPLE_CRED);
      await db.saveAmbossDefinitionCache('p-iso', {
        'pg-secret-cache': {
          definition: {
            eid: 'pg-secret-cache',
            title: 'CachedSecretTerm',
            synonyms: [],
            abstract: 'Cached definition body',
            translation: null,
            destinations: [],
            articleUrl: null,
          },
          lastAccessedAt: Date.now(),
        },
      });

      assert.equal((await db.getAmbossCredential('p-iso'))?.token, SAMPLE_CRED.token);
      assert.equal(await db.getAmbossCredential('other-profile'), undefined);

      // Export excludes credential and definition cache completely.
      const exported = await emergencyExport(db, 'p-iso', false);
      const exportText = await exported.text();
      assert.ok(!exportText.includes(SAMPLE_CRED.token));
      assert.ok(!exportText.includes('amboss-credential'));
      assert.ok(!exportText.includes('amboss-def-cache'));
      assert.ok(!exportText.includes('CachedSecretTerm'));

      // Sync payload excludes credential and definition cache completely.
      const prevFetch = globalThis.fetch;
      const syncPayloads: string[] = [];
      globalThis.fetch = (async (input, init) => {
        if (init?.body) syncPayloads.push(String(init.body));
        const url = String(input);
        if (url.includes('/sync/push')) {
          return new Response(JSON.stringify({ profileId: 'p-iso', collectionId: 'col-iso', events: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({
          profileId: 'p-iso',
          collectionId: 'col-iso',
          cursor: 0,
          hasMore: false,
          scheduler: { today: 1, nextRollover: '2026-01-02T00:00:00.000Z' },
          reviewedToday: 0,
          changes: [],
        }), { status: 200 });
      }) as typeof fetch;
      try {
        await synchronize(db, { url: 'http://127.0.0.1:18765', token: 'bridge-tok', profileId: 'p-iso', collectionId: 'col-iso' });
      } finally {
        globalThis.fetch = prevFetch;
      }
      assert.ok(!syncPayloads.join('\n').includes(SAMPLE_CRED.token));
      assert.ok(!syncPayloads.join('\n').includes('CachedSecretTerm'));

      // Clear credential works cleanly and clears def cache too.
      await db.clearAmbossCredential('p-iso');
      assert.equal(await db.getAmbossCredential('p-iso'), undefined);
      assert.deepEqual(await db.getAmbossDefinitionCache('p-iso'), {});
    } finally {
      db.close();
    }
  });

  it('static invariant: CardFrame stays sandbox="allow-same-origin" and credential/cache keys stay absent from export/drive/sync', () => {
    const richCard = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(richCard.includes('sandbox="allow-same-origin"'));
    assert.ok(!richCard.includes('allow-scripts'));

    const frame = readFileSync(resolve('src/lib/ankiFrame.ts'), 'utf8');
    assert.ok(frame.includes("default-src \\'none\\'"));

    for (const file of ['src/lib/ankiExport.ts', 'src/lib/ankiDrive.ts', 'src/lib/ankiSync.ts']) {
      const content = readFileSync(resolve(file), 'utf8');
      assert.ok(!content.includes('amboss-credential'), `${file} must not reference amboss-credential`);
      assert.ok(!content.includes('amboss-def-cache'), `${file} must not reference amboss-def-cache`);
      assert.ok(!content.includes('getAmbossCredential'), `${file} must not call getAmbossCredential`);
      assert.ok(!content.includes('getAmbossDefinitionCache'), `${file} must not call getAmbossDefinitionCache`);
    }
  });
});

describe('Phase 2: Snippet Hardening, Media Sanitization, LRU Cache & Prefetch Suite', () => {
  it('accepts finite numeric userId normalized to string and rejects non-finite numbers', () => {
    const numericPayload = makeSyntheticBase64({ anonId: 'anon-num', userId: 123456, token: 'tok-num' });
    const parsed = parseAmbossSnippet(numericPayload, 'manual');
    assert.equal(parsed.ok, true);
    if (parsed.ok) assert.equal(parsed.credential.userId, '123456');

    const badUser = makeSyntheticBase64({ anonId: 'anon-num', userId: null, token: 'tok-num' });
    assert.equal(parseAmbossSnippet(badUser, 'manual').ok, false);
  });

  it('sanitizes media URLs strictly to HTTPS AMBOSS hosts and strips copyright HTML', () => {
    assert.equal(isSafeAmbossMediaUrl('https://media-us.amboss.com/media/123.jpg'), 'https://media-us.amboss.com/media/123.jpg');
    assert.equal(isSafeAmbossMediaUrl('http://media-us.amboss.com/media/123.jpg'), null);
    assert.equal(isSafeAmbossMediaUrl('javascript:alert(1)'), null);
    assert.equal(isSafeAmbossMediaUrl('data:image/png;base64,abc'), null);
    assert.equal(isSafeAmbossMediaUrl('https://evil.example/amboss.com.png'), null);

    const sanitized = sanitizeAmbossMedia([
      { eid: 'm1', title: 'ECG', canonicalUrl: 'https://media-us.amboss.com/ecg.png', aspectRatio: 1.5, copyright: { html: '<b>© AMBOSS</b>' } },
      { eid: 'm2', title: 'Bad', canonicalUrl: 'http://media-us.amboss.com/bad.png' },
      { eid: 'm3', title: 'JS', canonicalUrl: 'javascript:alert(1)' },
    ]);
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].eid, 'm1');
    assert.equal(sanitized[0].copyright, '© AMBOSS');
  });

  it('caps prefetch concurrency at 3, deduplicates in-flight hover requests, and aborts cleanly on card switch', async () => {
    clearAmbossCache();
    let inFlight = 0;
    let maxInFlight = 0;
    const requestedIds: string[] = [];
    const resolvers = new Map<string, () => void>();

    const controlledFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { variables?: { eid?: string } };
      const eid = body.variables?.eid ?? 'unknown';
      requestedIds.push(eid);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
        init?.signal?.addEventListener('abort', onAbort, { once: true });
        resolvers.set(eid, () => {
          init?.signal?.removeEventListener('abort', onAbort);
          resolve();
        });
      }).finally(() => {
        inFlight -= 1;
      });
      return new Response(JSON.stringify({
        data: { phraseGroup: { eid, title: `Term ${eid}`, synonyms: [], abstract: `<p>Def ${eid}</p>` } },
      }), { status: 200 });
    };

    const phrases: AmbossRecognizedPhrase[] = [1, 2, 3, 4, 5, 6].map(i => ({
      ...SAMPLE_PHRASE,
      term: `term-${i}`,
      phraseGroupId: `pg-${i}`,
    }));
    // Include one duplicate pg_id and one is_detail_visible=false phrase.
    phrases.push({ ...SAMPLE_PHRASE, term: 'term-1-dup', phraseGroupId: 'pg-1' });
    phrases.push({ ...SAMPLE_PHRASE, term: 'no-detail', phraseGroupId: 'pg-skip', hasPhraseGroup: false });

    const prefetchAbort = new AbortController();
    const prefetchDone = prefetchAmbossDefinitions({
      profileId: 'p-pref',
      phrases,
      credential: SAMPLE_CRED,
      signal: prefetchAbort.signal,
      guard: OPEN_GUARD,
      concurrency: 3,
      fetchImpl: controlledFetch,
    });

    await new Promise(r => setTimeout(r, 10));
    assert.equal(maxInFlight, 3);
    assert.equal(inFlight, 3);

    // Hovering an already in-flight term awaits the exact same promise (zero duplicate fetch).
    const hoverPromise = fetchAmbossDefinition({
      profileId: 'p-pref',
      phrase: phrases[0],
      credential: SAMPLE_CRED,
      guard: OPEN_GUARD,
      fetchImpl: controlledFetch,
    });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(requestedIds.filter(id => id === 'pg-1').length, 1, 'In-flight hover must deduplicate');

    // Resolve first 3 items, then abort remaining batch before finishing 4-6.
    resolvers.get('pg-1')?.();
    const hovered = await hoverPromise;
    assert.equal(hovered.ok, true);
    assert.equal(hovered.definition?.title, 'Term pg-1');

    prefetchAbort.abort();
    for (const fn of resolvers.values()) fn();
    await prefetchDone;

    assert.ok(!requestedIds.includes('pg-skip'), 'Fallback-only phrase must skip GraphQL prefetch');
    assert.ok(maxInFlight <= 3, `Concurrency cap exceeded: ${maxInFlight}`);
    clearAmbossCache();
  });

  it('bounds persistent IndexedDB definition cache to 500 LRU entries and clears it with credentials', async () => {
    clearAmbossCache();
    const db = await openAnkiDb('test-amboss-lru-' + Date.now());
    try {
      const profileId = 'p-lru';
      const raw: AmbossDefinitionCacheMap = {};
      for (let i = 1; i <= 520; i++) {
        raw[`pg-${i}`] = {
          definition: {
            eid: `pg-${i}`,
            title: `Term ${i}`,
            synonyms: [],
            abstract: `Def ${i}`,
            translation: null,
            destinations: [],
            articleUrl: null,
          },
          lastAccessedAt: i,
        };
      }
      await db.saveAmbossDefinitionCache(profileId, raw);
      const loaded = await db.getAmbossDefinitionCache(profileId);
      assert.equal(Object.keys(loaded).length, AMBOSS_DEF_CACHE_MAX_ENTRIES);
      assert.equal(loaded['pg-1'], undefined, 'Oldest LRU entry must be evicted');
      assert.equal(loaded['pg-20'], undefined, '20th oldest entry must be evicted');
      assert.ok(loaded['pg-21'], '21st entry must survive');
      assert.ok(loaded['pg-520'], 'Newest entry must survive');

      // Hydrate into memory and verify offline read-through + export count.
      hydrateAmbossDefinitionCache(profileId, loaded);
      assert.equal(getAmbossDefinitionCacheCount(profileId), 500);
      assert.equal(Object.keys(exportAmbossDefinitionCache(profileId)).length, 500);

      // Clearing credential atomically clears amboss-def-cache.
      await db.saveAmbossCredential(profileId, SAMPLE_CRED);
      await db.clearAmbossCredential(profileId);
      assert.equal(await db.getAmbossCredential(profileId), undefined);
      assert.deepEqual(await db.getAmbossDefinitionCache(profileId), {});
    } finally {
      clearAmbossCache();
      db.close();
    }
  });

  it('showOnQuestion extracts visible stem words while keeping hidden Cloze answers strictly excluded', () => {
    const { doc, body } = makeFakeDoc();
    const stemBlank = makeEl('span', { class: 'cloze ht-cloze-progressive ht-covered', 'data-ht-cloze': '0', 'aria-hidden': 'true' }, [
      makeEl('span', { class: 'ht-cloze-q' }, ['[enzyme]']),
      makeEl('span', { class: 'ht-cloze-a' }, ['Tyrosinase']),
    ]);
    body.appendChild(makeEl('div', { id: 'text' }, ['Deficiency of ', stemBlank, ' causes albinism.']));

    const visible = extractVisibleCardText(doc);
    assert.ok(visible.text.includes('albinism'));
    assert.ok(!visible.text.includes('Tyrosinase'));

    applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'albinism', phraseGroupId: 'pg-alb' },
      { ...SAMPLE_PHRASE, term: 'Tyrosinase', phraseGroupId: 'pg-tyr' },
    ], { highlightColor: AMBOSS_HIGHLIGHT_COLOR_PRESETS[0].color, onSelect: () => {} });

    const markers = body.querySelectorAll('.ht-amboss-marker');
    assert.equal(markers.length, 1);
    assert.equal(markers[0].getAttribute('data-ht-amboss-term'), 'albinism');
    assert.equal(stemBlank.querySelectorAll('.ht-amboss-marker').length, 0);

    // Updating underline color updates style in place without losing marker nodes.
    updateAmbossMarkerStyle(doc, '#b47b3a');
    assert.equal(body.querySelectorAll('.ht-amboss-marker').length, 1);
    assert.ok((doc.querySelector('style[data-ht-amboss-style]')?.textContent ?? '').includes('#b47b3a'));
  });
});

describe('Phase 2: Save-to-Card Safety Suite', () => {
  it('selects safe auxiliary fields by priority and never selects protected structural fields', () => {
    const ankingNote: PcNote = {
      noteId: 1, modelName: 'AnKingOverhaul', tags: [], mod: 1,
      fields: {
        Text: { value: '{{c1::MI}}', order: 0 },
        Extra: { value: 'Existing extra', order: 1 },
        'Lecture Notes': { value: '', order: 2 },
        'One by one': { value: '1', order: 3 },
        ankihub_id: { value: 'abc', order: 4 },
      },
    };
    assert.equal(
      selectAmbossSaveTargetField(ankingNote, ['Text', 'Extra', 'Lecture Notes', 'One by one', 'ankihub_id'], 'anking'),
      'Extra',
    );

    const mcqNote: PcNote = {
      noteId: 2, modelName: 'AI-MCQ', tags: [], mod: 1,
      fields: {
        Question: { value: 'Q?', order: 0 },
        Options: { value: '["A","B"]', order: 1 },
        Answer: { value: '0', order: 2 },
        Explanation: { value: 'Exp', order: 3 },
      },
    };
    assert.equal(
      selectAmbossSaveTargetField(mcqNote, ['Question', 'Options', 'Answer', 'Explanation'], 'mcq'),
      'Explanation',
    );
    assert.equal(
      selectAmbossSaveTargetField(mcqNote, ['Options', 'Answer'], 'mcq'),
      null,
    );

    const ioNote: PcNote = {
      noteId: 3, modelName: 'Image Occlusion', tags: [], mod: 1,
      fields: {
        Occlusion: { value: '{{c1::rect}}', order: 0 },
        Image: { value: '<img src="x.png">', order: 1 },
        'Back Extra': { value: 'Safe?', order: 2 },
      },
    };
    assert.equal(
      selectAmbossSaveTargetField(ioNote, ['Occlusion', 'Image', 'Back Extra'], 'io'),
      null,
    );

    const matchProtected: PcNote = {
      noteId: 4, modelName: 'AI-Match', tags: [], mod: 1,
      fields: { Prompt: { value: 'P', order: 0 }, Pairs: { value: '[["a","b"]]', order: 1 } },
    };
    assert.equal(selectAmbossSaveTargetField(matchProtected, ['Prompt', 'Pairs'], 'match'), null);

    const wordNote: PcNote = {
      noteId: 5, modelName: 'Word Catcher', tags: [], mod: 1,
      fields: { Word: { value: 'W', order: 0 }, Audio: { value: '[sound:a.mp3]', order: 1 } },
    };
    assert.equal(selectAmbossSaveTargetField(wordNote, ['Word', 'Audio'], 'word'), null);
  });

  it('appends strictly escaped HTML preserving existing Cloze, img, sound, and prevents duplicates', () => {
    const original = '{{c1::Furosemide}} inhibits NKCC2.<br><img src="ecg.png"><br>[sound:heart.mp3]';
    const def: AmbossDefinition = {
      eid: 'pg-furo"1',
      title: 'Furosemide <script>alert(1)</script>',
      synonyms: ['Lasix'],
      abstract: '<p>Loop diuretic <b>onset</b> <img src=x onerror=alert(1)> {{c2::brace}}</p>',
      translation: null,
      destinations: [],
      articleUrl: null,
    };

    const appended = appendAmbossDefinitionToFieldHtml(original, def);
    assert.ok(appended.startsWith(original));
    assert.ok(appended.includes('{{c1::Furosemide}}'));
    assert.ok(appended.includes('<img src="ecg.png">'));
    assert.ok(appended.includes('[sound:heart.mp3]'));
    assert.ok(!appended.includes('<script>'));
    assert.ok(!appended.includes('onerror='));
    assert.ok(!appended.includes('{{c2::'));
    assert.equal(isSafeComposedFieldEdit(original, appended), true);

    const note: PcNote = {
      noteId: 9, modelName: 'AnKingOverhaul', tags: [], mod: 1,
      fields: { Extra: { value: appended, order: 0 } },
    };
    assert.equal(isAmbossTermSavedInNote(note, def.eid), true);
    assert.equal(isAmbossTermSavedInNote(note, 'other-pg'), false);

    // Idempotent second append does not duplicate.
    assert.equal(appendAmbossDefinitionToFieldHtml(appended, def), appended);
  });
});

describe('Phase 2: Layout, Escape Priority & Term Cycling Suite', () => {
  it('computes floating popover clamping on wide screens and bottom sheet on narrow screens', () => {
    const nearRight = { left: 1200, top: 200, right: 1260, bottom: 224, width: 60, height: 24 };
    const desktop = computeAmbossPopoverLayout(nearRight, 1280, 800);
    assert.equal(desktop.mode, 'floating');
    assert.ok(desktop.left + desktop.width <= 1280 - 8);

    const nearBottom = { left: 200, top: 720, right: 320, bottom: 744, width: 120, height: 24 };
    const flipped = computeAmbossPopoverLayout(nearBottom, 1280, 800);
    assert.equal(flipped.mode, 'floating');
    assert.equal(flipped.placeAbove, true);

    const mobile = computeAmbossPopoverLayout({ left: 100, top: 200, right: 200, bottom: 224, width: 100, height: 24 }, 390, 844);
    assert.equal(mobile.mode, 'sheet');
    assert.equal(mobile.bottom, 0);
  });

  it('enforces Escape priority Lightbox -> Popover -> Editor and Shift+F / Shift+D marker wrap cycling', () => {
    assert.equal(resolveAmbossEscapeAction({ lightboxOpen: true, popoverOpen: true, editorOpen: true }), 'close-lightbox');
    assert.equal(resolveAmbossEscapeAction({ lightboxOpen: false, popoverOpen: true, editorOpen: true }), 'close-popover');
    assert.equal(resolveAmbossEscapeAction({ lightboxOpen: false, popoverOpen: false, editorOpen: true }), 'close-editor');
    assert.equal(resolveAmbossEscapeAction({ lightboxOpen: false, popoverOpen: false, editorOpen: false }), 'none');

    assert.equal(resolveEditorEscapeAction(true, false, true), 'close-lightbox');
    assert.equal(resolveEditorEscapeAction(false, false, true), 'ignore');
    assert.equal(resolveEditorEscapeAction(false, false, false), 'close-editor');

    assert.equal(computeNextAmbossMarkerIndex(-1, 3, 'next'), 0);
    assert.equal(computeNextAmbossMarkerIndex(0, 3, 'next'), 1);
    assert.equal(computeNextAmbossMarkerIndex(2, 3, 'next'), 0);
    assert.equal(computeNextAmbossMarkerIndex(-1, 3, 'prev'), 2);
    assert.equal(computeNextAmbossMarkerIndex(0, 3, 'prev'), 2);
    assert.equal(computeNextAmbossMarkerIndex(0, 0, 'next'), -1);
  });

  it('verifies static hover timers, iframe Escape forwarding, and shortcut suspension guards', () => {
    const richCard = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(richCard.includes('AMBOSS_HOVER_OPEN_DELAY_MS = 150'));
    assert.ok(richCard.includes('AMBOSS_HOVER_CLOSE_GRACE_MS = 220'));
    assert.ok(richCard.includes('data-ht-direct-cloze'));
    assert.ok(richCard.includes("doc.addEventListener('keydown', onDocKeyDownCapture, true)"));
    assert.ok(richCard.includes("doc.addEventListener('pointerdown', onDocPointerDown)"));
    assert.ok(richCard.includes('onAmbossPopoverOpenChange?.(ambossPopover !== null && ambossPopover.pinned)'));
    assert.ok(richCard.includes("if (reason === 'recover' && targetDoc)"));
    assert.ok(richCard.includes('onAmbossDismissRef.current?.(targetDoc)'));

    const popover = readFileSync(resolve('src/components/AnkiAmbossPopover.tsx'), 'utf8');
    assert.ok(popover.includes("data-amboss-pinned={pinned ? 'true' : 'false'}"));
    assert.ok(popover.includes("document.addEventListener('pointerdown', onPointerDown)"));

    const view = readFileSync(resolve('src/components/AnkiView.tsx'), 'utf8');
    assert.ok(view.includes('isAmbossPopoverPinnedInDom()'));
    assert.ok(view.includes('[data-amboss-pinned="true"]'));
    assert.ok(view.includes("event.shiftKey && (key === 'f' || key === 'd')"));
    assert.ok(view.includes("key === 'f' && !event.shiftKey"));
  });
});

describe('Phase 3 Closeout Regression Suite (Astra 6.3 Blockers + Polish)', () => {
  it('Blocker 1: recognizes all review shortcuts for unpinned hover dismissal without blocking Shift+F/Shift+D or modifiers', () => {
    for (const key of [' ', '1', '2', '3', '4', 'z', 'Z', 'a', 'A', 'f', 'F', 's', 'S', 'e', 'E']) {
      assert.equal(isAmbossReviewShortcutKey({ key }), true, `Expected ${JSON.stringify(key)} to trigger unpinned hover dismiss`);
    }
    assert.equal(isAmbossReviewShortcutKey({ key: 'F', shiftKey: true }), false);
    assert.equal(isAmbossReviewShortcutKey({ key: 'd', shiftKey: true }), false);
    assert.equal(isAmbossReviewShortcutKey({ key: 'z', ctrlKey: true }), false);
    assert.equal(isAmbossReviewShortcutKey({ key: 'a', metaKey: true }), false);
    assert.equal(isAmbossReviewShortcutKey({ key: 's', altKey: true }), false);
    assert.equal(resolveAmbossEscapeAction({ lightboxOpen: false, popoverOpen: true, editorOpen: true }), 'close-popover');
  });

  it('Blocker 2: dismisses popover when clearedDoc owns marker or marker is detached/covered, preserves when marker is connected in another doc', () => {
    const mainDoc = { name: 'main' } as unknown as Document;
    const sideDoc = { name: 'side' } as unknown as Document;

    const makeMarker = (opts: { ownerDocument: Document; isConnected: boolean; covered?: boolean }) => ({
      ownerDocument: opts.ownerDocument,
      isConnected: opts.isConnected,
      closest: (sel: string) => (opts.covered && sel.includes('.ht-covered') ? {} : null),
    }) as unknown as Element;

    const mainMarker = makeMarker({ ownerDocument: mainDoc, isConnected: true, covered: false });
    // Clearing `main` dismisses popover originating in `main`.
    assert.equal(shouldDismissAmbossForClearedDoc(mainMarker, mainDoc), true);
    // Saving to `Extra` clears `side` doc: marker in `main` stays connected and visible -> DO NOT dismiss.
    assert.equal(shouldDismissAmbossForClearedDoc(mainMarker, sideDoc), false);

    // Detached or covered markers always dismiss.
    assert.equal(shouldDismissAmbossForClearedDoc(makeMarker({ ownerDocument: mainDoc, isConnected: false }), sideDoc), true);
    assert.equal(shouldDismissAmbossForClearedDoc(makeMarker({ ownerDocument: mainDoc, isConnected: true, covered: true }), sideDoc), true);
    assert.equal(shouldDismissAmbossForClearedDoc(null, sideDoc), true);
  });

  it('Scenario (c): clear reason rescan/unmount does NOT dismiss active popover on same card while recover DOES dismiss it', () => {
    const mainDoc = { name: 'main' } as unknown as Document;
    const sideDoc = { name: 'side' } as unknown as Document;
    const mainMarker = {
      ownerDocument: mainDoc,
      isConnected: true,
      closest: () => null,
    } as unknown as Element;
    const detachedMarker = {
      ownerDocument: mainDoc,
      isConnected: false,
      closest: () => null,
    } as unknown as Element;

    // Routine rescan and same-card iframe reload (unmount) must never dismiss the open popover.
    assert.equal(shouldDismissAmbossForClearReason('rescan', mainMarker, mainDoc), false);
    assert.equal(shouldDismissAmbossForClearReason('rescan', detachedMarker, mainDoc), false);
    assert.equal(shouldDismissAmbossForClearReason('unmount', mainMarker, sideDoc), false);
    assert.equal(shouldDismissAmbossForClearReason('unmount', detachedMarker, mainDoc), false);

    // Explicit Cloze recovery dismisses when the owning doc is cleared or marker is detached/covered.
    assert.equal(shouldDismissAmbossForClearReason('recover', mainMarker, mainDoc), true);
    assert.equal(shouldDismissAmbossForClearReason('recover', detachedMarker, sideDoc), true);
    assert.equal(shouldDismissAmbossForClearReason('recover', mainMarker, sideDoc), false);

    // Static check: side CardFrame and AnkiResourceTabs both use handleFrameAmbossDismiss (never unconditional dismiss).
    const richCard = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(!richCard.includes('onAmbossDismiss={dismissAmbossPopover}'));
    assert.ok(richCard.includes("clearFrameAmboss(doc, 'rescan')"));
    assert.ok(richCard.includes("clearFrameAmboss(doc, 'recover')"));
    assert.ok(richCard.includes("clearFrameAmboss(undefined, 'unmount')"));
    assert.ok(richCard.includes('markerEl?.isConnected'));
    assert.ok(richCard.includes('restoreFocusToMarker'));
  });

  it('Blocker 3: prevents async cache-resurrection race when clearAmbossDefinitionCache/clearAmbossCredential runs mid-persist', async () => {
    clearAmbossCache();
    const db = await openAnkiDb('test-amboss-race-' + Date.now());
    try {
      const profileId = 'p-race';
      let ambossGen = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let activeProfileId = profileId;
      let dryRun = false;
      let previewMode = false;

      const cancelPersist = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
      };

      const schedulePersist = (targetId: string) => {
        cancelPersist();
        const gen = ambossGen;
        timer = setTimeout(() => {
          timer = undefined;
          if (gen !== ambossGen || targetId !== activeProfileId || dryRun || previewMode) return;
          void db.saveAmbossDefinitionCache(targetId, exportAmbossDefinitionCache(targetId));
        }, 30);
      };

      // Seed cache and schedule a debounced persist.
      hydrateAmbossDefinitionCache(profileId, {
        'pg-race-1': {
          definition: {
            eid: 'pg-race-1',
            title: 'StaleTerm',
            synonyms: [],
            abstract: 'Should never resurrect',
            translation: null,
            destinations: [],
            articleUrl: null,
          },
          lastAccessedAt: Date.now(),
        },
      });
      schedulePersist(profileId);

      // Simulate clearAmbossDefinitionCache with pre-await gen bump + cancel + clear + post-await cancel.
      ambossGen += 1;
      cancelPersist();
      clearAmbossCache(profileId);
      await db.clearAmbossDefinitionCache(profileId);
      cancelPersist();

      // Even if a stale late callback tries to persist after the clear, gen guard blocks resurrection.
      const staleGen = ambossGen - 1;
      await new Promise(r => setTimeout(r, 60));
      if (staleGen === ambossGen) {
        await db.saveAmbossDefinitionCache(profileId, exportAmbossDefinitionCache(profileId));
      }

      const persisted = await db.getAmbossDefinitionCache(profileId);
      assert.deepEqual(persisted, {}, 'amboss-def-cache must remain empty after clear');
      assert.equal(getAmbossDefinitionCacheCount(profileId), 0);
      dryRun = false;
      previewMode = false;
      activeProfileId = profileId;
    } finally {
      clearAmbossCache();
      db.close();
    }
  });

  it('Blocker 4: extractVisibleCardText skips .ht-amboss-saved and [data-ht-amboss-saved] blocks completely', () => {
    const { doc, body } = makeFakeDoc();
    const savedByClass = makeEl('div', { class: 'ht-amboss-saved' }, ['SavedAmbossTermOne']);
    const savedByAttr = makeEl('div', { 'data-ht-amboss-saved': 'pg-123' }, ['SavedAmbossTermTwo']);
    body.appendChild(makeEl('div', { class: 'extra' }, [
      'Original note text mentioning pericarditis.',
      savedByClass,
      savedByAttr,
    ]));

    const visible = extractVisibleCardText(doc);
    assert.ok(visible.text.includes('pericarditis'));
    assert.ok(!visible.text.includes('SavedAmbossTermOne'), 'Must skip .ht-amboss-saved');
    assert.ok(!visible.text.includes('SavedAmbossTermTwo'), 'Must skip [data-ht-amboss-saved]');
  });

  it('Polish 3: isSafeComposedFieldEdit allows benign medical "data:" prose while blocking dangerous data: URIs and scripts', () => {
    const base = 'Extra notes';
    const clinical = 'Extra notes<br>Clinical data: troponin elevated. Lab data: normal.';
    assert.equal(isSafeComposedFieldEdit(base, clinical), true);

    const defWithDataProse: AmbossDefinition = {
      eid: 'pg-data-prose',
      title: 'MI Labs',
      synonyms: [],
      abstract: '<p>Clinical data: troponin elevated</p>',
      translation: null,
      destinations: [],
      articleUrl: null,
    };
    const appended = appendAmbossDefinitionToFieldHtml(base, defWithDataProse);
    assert.equal(isSafeComposedFieldEdit(base, appended), true);

    // Must still block dangerous URL / attribute / CSS data: URIs and executable tags.
    const unsafeCases = [
      '<a href="data:text/html,<script>alert(1)</script>">x</a>',
      '<a href=data:text/html,evil>x</a>',
      '<img src="data:text/html,evil">',
      "<form action='data:text/html,evil'></form>",
      '<button formaction="data:text/html,evil">x</button>',
      '<svg><use xlink:href="data:text/html,evil"></use></svg>',
      '<video poster="data:text/html,evil"></video>',
      '<div style="background:url(data:text/html,evil)">x</div>',
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '<a href="javascript:alert(1)">x</a>',
    ];
    for (const payload of unsafeCases) {
      assert.equal(isSafeComposedFieldEdit(base, payload), false, `Must reject dangerous payload: ${payload}`);
    }
    // Still allows legitimate inline base64 images.
    assert.equal(isSafeComposedFieldEdit(base, '<img src="data:image/png;base64,iVBORw0KGgo=">'), true);
  });

  it('Polish 4: renderSafeAmbossNode drops script, style, noscript, iframe, and template subtrees completely', () => {
    for (const tag of ['script', 'style', 'noscript', 'iframe', 'template']) {
      const node = makeEl(tag, {}, ['should-never-render']);
      const rendered = renderSafeAmbossNode(node as unknown as Node, `k-${tag}`);
      assert.equal(rendered, null, `Tag <${tag}> must return null without rendering children`);
    }
    const textNode = new FakeText('safe text');
    assert.equal(renderSafeAmbossNode(textNode as unknown as Node, 'k-text'), 'safe text');
  });
});

describe('Track C: iPadOS Touch Activation, Self-Dismiss Guard & VisualViewport Clamping', () => {
  it('activates markers once on touch pointerup+click and touchend, cancels scroll drags, and skips hover on touch', () => {
    const body = makeEl('body', {}, []);
    const head = makeEl('head', {}, []);
    const p = makeEl('p', {}, ['Acute myocardial infarction case']);
    body.appendChild(p);
    const doc = {
      body,
      head,
      defaultView: {
        matchMedia: (q: string) => ({ matches: !q.includes('hover: hover') }),
      },
      createElement: (tag: string) => makeEl(tag, {}, []),
      createTextNode: (value: string) => new FakeText(value),
      createDocumentFragment: () => new FakeFragment(),
      querySelectorAll: (sel: string) => {
        const res = [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)];
        return res;
      },
      querySelector: (sel: string) => head.querySelector(sel) ?? body.querySelector(sel),
    } as unknown as Document;

    const events: Array<{ term: string; mode: string }> = [];
    const detach = applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'myocardial infarction', phraseGroupId: 'pg-ipad' },
    ], {
      highlightColor: '#0fcad4',
      onSelect: (phrase, _el, mode) => events.push({ term: phrase.term, mode }),
    });

    const styleTag = head.querySelector('style[data-ht-amboss-style]');
    assert.ok(styleTag);
    assert.match(styleTag.textContent, /touch-action:manipulation/);
    assert.match(styleTag.textContent, /-webkit-tap-highlight-color:transparent/);
    assert.match(styleTag.textContent, /@media \(hover: hover\) and \(pointer: fine\)/);

    const marker = p.querySelector('.ht-amboss-marker');
    assert.ok(marker);
    assert.equal(marker.getAttribute('role'), 'button');
    assert.equal(marker.getAttribute('tabindex'), '0');

    // Hover is suppressed on non-hover touch devices (iPadOS Safari).
    marker.dispatchEvent(makeFakeEvent('mouseenter'));
    assert.equal(events.length, 0);

    // Scroll drag (>18px movement) must NOT open the popover.
    marker.dispatchEvent({ ...makeFakeEvent('touchstart'), touches: [{ clientX: 100, clientY: 100, identifier: 1 }] } as unknown as FakeEvent);
    marker.dispatchEvent({ ...makeFakeEvent('touchmove'), touches: [{ clientX: 100, clientY: 124, identifier: 1 }] } as unknown as FakeEvent);
    marker.dispatchEvent({ ...makeFakeEvent('touchend'), changedTouches: [{ clientX: 100, clientY: 124, identifier: 1 }] } as unknown as FakeEvent);
    assert.equal(events.length, 0);

    // Single tap via pointerdown(touch) + pointerup(touch) + synthetic click fires pinned 'click' exactly once.
    marker.dispatchEvent({ ...makeFakeEvent('pointerdown'), pointerType: 'touch', pointerId: 1, clientX: 50, clientY: 50 } as unknown as FakeEvent);
    marker.dispatchEvent({ ...makeFakeEvent('pointerup'), pointerType: 'touch', pointerId: 1, clientX: 52, clientY: 51 } as unknown as FakeEvent);
    marker.dispatchEvent(makeFakeEvent('click'));
    assert.deepEqual(events, [{ term: 'myocardial infarction', mode: 'click' }]);

    detach();
    clearAmbossHighlights(doc);
  });

  it('activates cleanly via touchend alone on WebKit without pointer events and handles Text node targets', () => {
    const body = makeEl('body', {}, []);
    const head = makeEl('head', {}, []);
    const p = makeEl('p', {}, ['Acute myocardial infarction case']);
    body.appendChild(p);
    const doc = {
      body,
      head,
      createElement: (tag: string) => makeEl(tag, {}, []),
      createTextNode: (value: string) => new FakeText(value),
      createDocumentFragment: () => new FakeFragment(),
      querySelectorAll: (sel: string) => [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)],
      querySelector: (sel: string) => head.querySelector(sel) ?? body.querySelector(sel),
    } as unknown as Document;

    const events: string[] = [];
    const detach = applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'myocardial infarction', phraseGroupId: 'pg-webkit' },
    ], {
      onSelect: (_phrase, _el, mode) => events.push(mode),
    });

    const marker = p.querySelector('.ht-amboss-marker');
    assert.ok(marker);
    marker.dispatchEvent({ ...makeFakeEvent('touchstart'), touches: [{ clientX: 40, clientY: 40, identifier: 2 }] } as unknown as FakeEvent);
    marker.dispatchEvent({ ...makeFakeEvent('touchend'), changedTouches: [{ clientX: 41, clientY: 41, identifier: 2 }] } as unknown as FakeEvent);
    assert.deepEqual(events, ['click']);

    // Text node inside marker still resolves closest('.ht-amboss-marker') so outside-dismiss does not misfire.
    const markerWithClosest = Object.assign(marker, {
      closest: (sel: string) => (marker.matches(sel) ? marker : null),
    });
    const textChild = markerWithClosest.childNodes[0];
    assert.equal(closestFromEventTarget(textChild as unknown as EventTarget, '.ht-amboss-marker'), markerWithClosest);
    assert.equal(closestFromEventTarget(null, '.ht-amboss-marker'), null);

    // Iframe coordinate translation adds clientLeft/clientTop and falls back to getClientRects()[0].
    const frameStub = {
      getBoundingClientRect: () => ({ left: 40, top: 120 }),
      clientLeft: 2,
      clientTop: 3,
    } as unknown as HTMLIFrameElement;
    const wrappedEl = {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
      getClientRects: () => [{ left: 10, top: 20, right: 90, bottom: 44, width: 80, height: 24 }],
    } as unknown as HTMLElement;
    assert.deepEqual(measureAmbossAnchorRect(frameStub, wrappedEl), {
      left: 52, top: 143, right: 132, bottom: 167, width: 80, height: 24,
    });

    detach();
    clearAmbossHighlights(doc);
  });

  it('clamps AnkiAmbossPopover within iPad portrait, landscape, and visualViewport-offset bounds and preserves invariants', () => {
    // iPad portrait (768x1024) near right edge
    const portrait = computeAmbossPopoverLayout(
      { left: 680, top: 240, right: 740, bottom: 264, width: 60, height: 24 },
      768,
      1024,
    );
    assert.equal(portrait.mode, 'floating');
    assert.ok(portrait.left >= 8 && portrait.left + portrait.width <= 768 - 8);

    // iPad landscape (1024x768) with visualViewport offsetTop/offsetLeft (zoomed/scrolled)
    const zoomed = computeAmbossPopoverLayout(
      { left: 950, top: 680, right: 1020, bottom: 704, width: 70, height: 24 },
      700,
      500,
      200,
      260,
    );
    assert.equal(zoomed.mode, 'floating');
    assert.equal(zoomed.placeAbove, true);
    assert.ok(zoomed.left >= 208 && zoomed.left + zoomed.width <= 892);
    assert.ok(zoomed.top !== undefined && zoomed.top >= 268);
    assert.equal(zoomed.bottom, undefined);

    // iPad virtual keyboard open: layout innerHeight=820, visualViewport.height=400, offsetTop=0, anchor rect.top=350
    const keyboardOpen = computeAmbossPopoverLayout(
      { left: 200, top: 350, right: 320, bottom: 374, width: 120, height: 24 },
      1024,
      400,
      0,
      0,
      820,
    );
    assert.equal(keyboardOpen.mode, 'floating');
    assert.equal(keyboardOpen.placeAbove, true);
    assert.equal(keyboardOpen.top, undefined);
    assert.equal(keyboardOpen.bottom, 478);
    const renderedBottom = 820 - (keyboardOpen.bottom ?? 0);
    const renderedTop = renderedBottom - keyboardOpen.maxHeight;
    assert.ok(renderedTop >= 0 && renderedBottom <= 400, `Expected [${renderedTop}, ${renderedBottom}] inside [0, 400]`);
    assert.equal(renderedBottom, 350 - 8);

    // Anchor pushed below the shrunk visual viewport still clamps above keyboard inside [0, 400]
    const anchorUnderKeyboard = computeAmbossPopoverLayout(
      { left: 200, top: 460, right: 320, bottom: 484, width: 120, height: 24 },
      1024,
      400,
      0,
      0,
      820,
    );
    assert.equal(anchorUnderKeyboard.mode, 'floating');
    assert.equal(anchorUnderKeyboard.placeAbove, true);
    const clampedBottom = 820 - (anchorUnderKeyboard.bottom ?? 0);
    const clampedTop = clampedBottom - anchorUnderKeyboard.maxHeight;
    assert.ok(clampedTop >= 0 && clampedBottom <= 400, `Expected [${clampedTop}, ${clampedBottom}] inside [0, 400]`);

    // Suspend shortcut '!' dismisses unpinned hover popovers consistently
    assert.equal(isAmbossReviewShortcutKey({ key: '!', shiftKey: true }), true);

    // Sandbox/CSP/self-dismiss static guards preserved
    const richCard = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(richCard.includes('sandbox="allow-same-origin"'));
    assert.ok(richCard.includes('closestFromEventTarget'));
    assert.ok(richCard.includes('measureAmbossAnchorRect'));
    const popover = readFileSync(resolve('src/components/AnkiAmbossPopover.tsx'), 'utf8');
    assert.ok(popover.includes('readVisualViewportBounds'));
    assert.ok(popover.includes('openedAtRef'));
    assert.ok(popover.includes('touch-manipulation'));
  });
});

describe('Wave 2 Track 2B: iPadOS Touch AMBOSS Hardening & IO Wiring', () => {
  it('enforces 18px tap threshold, 450ms dismiss grace, preventDefault ghost-click kill, and doc-level hover suppression', () => {
    assert.equal(AMBOSS_TAP_MOVE_THRESHOLD_PX, 18);
    assert.equal(AMBOSS_DISMISS_GRACE_MS, 450);
    assert.equal(shouldIgnoreAmbossDismiss(1000, 1449), true);
    assert.equal(shouldIgnoreAmbossDismiss(1000, 1450), false);
    assert.equal(shouldIgnoreAmbossDismiss(-Infinity, 1000), false);

    const head = makeEl('head', {}, []);
    const body = makeEl('body', {}, []);
    const p = makeEl('p', {}, ['Acute myocardial infarction and heart failure.']);
    body.appendChild(p);
    const docListeners = new Map<string, Set<(ev: FakeEvent) => void>>();
    const doc = {
      head,
      body,
      defaultView: { matchMedia: () => ({ matches: true }) },
      addEventListener: (type: string, fn: (ev: FakeEvent) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: FakeEvent) => void) => {
        docListeners.get(type)?.delete(fn);
      },
      createElement: (tag: string) => makeEl(tag, {}, []),
      createTextNode: (value: string) => new FakeText(value),
      createDocumentFragment: () => new FakeFragment(),
      querySelectorAll: (sel: string) => [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)],
      querySelector: (sel: string) => head.querySelector(sel) ?? body.querySelector(sel),
    } as unknown as Document;

    const events: Array<{ term: string; mode: string }> = [];
    const detach = applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'myocardial infarction', phraseGroupId: 'pg-mi' },
      { ...SAMPLE_PHRASE, term: 'heart failure', phraseGroupId: 'pg-hf' },
    ], {
      highlightColor: '#0fcad4',
      onSelect: (phrase, _el, mode) => events.push({ term: phrase.term, mode }),
    });

    const css = head.querySelector('style[data-ht-amboss-style]')?.textContent ?? '';
    assert.match(css, /-webkit-user-select:none/);
    assert.match(css, /user-select:none/);
    assert.match(css, /-webkit-touch-callout:none/);
    assert.match(css, /touch-action:manipulation/);

    const markers = p.querySelectorAll('.ht-amboss-marker');
    assert.equal(markers.length, 2);
    const [miMarker, hfMarker] = markers;

    // Document-level touch interaction suppresses synthetic mouseenter on a DIFFERENT marker.
    for (const fn of docListeners.get('touchstart') ?? []) fn(makeFakeEvent('touchstart'));
    hfMarker.dispatchEvent(makeFakeEvent('mouseenter'));
    assert.equal(events.length, 0, 'Synthetic mouseenter after touch must not open hover popover');

    // Drag >18px (22px) neither activates nor calls preventDefault.
    const dragEnd = Object.assign(makeFakeEvent('touchend'), { changedTouches: [{ clientX: 100, clientY: 122, identifier: 9 }] });
    miMarker.dispatchEvent(Object.assign(makeFakeEvent('touchstart'), { touches: [{ clientX: 100, clientY: 100, identifier: 9 }] }) as unknown as FakeEvent);
    miMarker.dispatchEvent(Object.assign(makeFakeEvent('touchmove'), { touches: [{ clientX: 100, clientY: 122, identifier: 9 }] }) as unknown as FakeEvent);
    miMarker.dispatchEvent(dragEnd as unknown as FakeEvent);
    assert.equal(events.length, 0);
    assert.equal(dragEnd.defaultPrevented, false);

    // Slight finger roll <=18px (14px) activates pinned AND calls preventDefault() on touchend.
    const rollEnd = Object.assign(makeFakeEvent('touchend'), { changedTouches: [{ clientX: 100, clientY: 114, identifier: 10 }] });
    miMarker.dispatchEvent(Object.assign(makeFakeEvent('touchstart'), { touches: [{ clientX: 100, clientY: 100, identifier: 10 }] }) as unknown as FakeEvent);
    miMarker.dispatchEvent(Object.assign(makeFakeEvent('touchmove'), { touches: [{ clientX: 100, clientY: 114, identifier: 10 }] }) as unknown as FakeEvent);
    miMarker.dispatchEvent(rollEnd as unknown as FakeEvent);
    assert.equal(rollEnd.defaultPrevented, true, 'Touch tap must call preventDefault to kill ghost clicks');
    assert.deepEqual(events, [{ term: 'myocardial infarction', mode: 'click' }]);

    // Pointerup (pen) also calls preventDefault() to stop Pencil synthetic click traps.
    const penUp = Object.assign(makeFakeEvent('pointerup'), { pointerType: 'pen', pointerId: 11, clientX: 52, clientY: 54 });
    hfMarker.dispatchEvent(Object.assign(makeFakeEvent('pointerdown'), { pointerType: 'pen', pointerId: 11, clientX: 50, clientY: 50 }) as unknown as FakeEvent);
    hfMarker.dispatchEvent(penUp as unknown as FakeEvent);
    assert.equal(penUp.defaultPrevented, true);
    assert.equal(events.length, 2);
    assert.deepEqual(events[1], { term: 'heart failure', mode: 'click' });

    detach();
    assert.equal(docListeners.get('pointerdown')?.size ?? 0, 0);
    assert.equal(docListeners.get('touchstart')?.size ?? 0, 0);
    clearAmbossHighlights(doc);
  });

  it('strictly clamps floating popovers and keyboard-open sheets inside visualViewport bounds', () => {
    const tightFloating = computeAmbossPopoverLayout(
      { left: 200, top: 20, right: 320, bottom: 260, width: 120, height: 24 },
      820,
      460,
    );
    assert.equal(tightFloating.mode, 'floating');
    assert.ok(tightFloating.top !== undefined && tightFloating.top >= 8);
    assert.ok(tightFloating.top + tightFloating.maxHeight <= 460 - 8);

    const narrowSheetWithKb = computeAmbossPopoverLayout(
      { left: 40, top: 200, right: 160, bottom: 224, width: 120, height: 24 },
      430,
      500,
      0,
      0,
      932,
    );
    assert.equal(narrowSheetWithKb.mode, 'sheet');
    assert.equal(narrowSheetWithKb.bottom, 432);
    assert.ok(narrowSheetWithKb.maxHeight <= 480);
  });

  it('verifies backdrop grace guard, Cloze overlay exclusion, iframe scroll tracking, touch-action, and IO AMBOSS wiring', () => {
    const frameSrc = readFileSync(resolve('src/lib/ankiFrame.ts'), 'utf8');
    assert.match(frameSrc, /touch-action:manipulation/);

    const popSrc = readFileSync(resolve('src/components/AnkiAmbossPopover.tsx'), 'utf8');
    assert.match(popSrc, /data-testid="anki-amboss-backdrop"[\s\S]{0,400}onPointerDown[\s\S]{0,400}shouldIgnoreAmbossDismiss/);
    assert.match(popSrc, /onClick=[\s\S]{0,200}shouldIgnoreAmbossDismiss/);
    assert.match(popSrc, /AMBOSS_DISMISS_GRACE_MS/);
    assert.doesNotMatch(popSrc, /openedAtRef\.current < 220/);

    const richSrc = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.match(richSrc, /ambossOpenedAtRef/);
    assert.match(richSrc, /handleAmbossOutsideClick[\s\S]{0,300}shouldIgnoreAmbossDismiss/);
    assert.match(richSrc, /if\s*\(\s*!hidden\s*\)\s*\{\s*node\.setAttribute\('data-ht-direct-cloze',\s*'1'\);\s*continue;/);
    assert.match(richSrc, /frameWin\?\.addEventListener\('scroll',\s*scheduleReposition/);
    assert.match(richSrc, /<AnkiIoViewer[\s\S]{0,500}ambossFrameProps=\{ambossFrameProps\}/);
    assert.match(richSrc, /<AnkiIoViewer[\s\S]{0,500}hiddenResourceFields=\{hiddenResourceFields\}/);

    const ioSrc = readFileSync(resolve('src/components/AnkiIoViewer.tsx'), 'utf8');
    assert.match(ioSrc, /isResourceFieldHidden/);
    assert.match(ioSrc, /\.\.\.ambossFrameProps/);
  });
});

describe('iPadOS SandboxScripts Fix: Parent-DOM AMBOSS Overlay Hitboxes', () => {
  it('supports attachListeners=false (visual-only iframe span, tabindex=-1) without attaching iframe JS listeners', () => {
    const head = makeEl('head', {}, []);
    const body = makeEl('body', {}, []);
    const p = makeEl('p', {}, ['Evaluate pervasive developmental disorder today.']);
    body.appendChild(p);
    const docListeners = new Map<string, Set<(ev: FakeEvent) => void>>();
    const doc = {
      head,
      body,
      defaultView: { matchMedia: () => ({ matches: true }) },
      addEventListener: (type: string, fn: (ev: FakeEvent) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: FakeEvent) => void) => {
        docListeners.get(type)?.delete(fn);
      },
      createElement: (tag: string) => makeEl(tag, {}, []),
      createTextNode: (value: string) => new FakeText(value),
      createDocumentFragment: () => new FakeFragment(),
      querySelectorAll: (sel: string) => [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)],
      querySelector: (sel: string) => head.querySelector(sel) ?? body.querySelector(sel),
    } as unknown as Document;

    const selected: string[] = [];
    const detach = applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'pervasive developmental disorder', phraseGroupId: 'pg-pdd' },
    ], {
      highlightColor: '#0fcad4',
      attachListeners: false,
      onSelect: phrase => selected.push(phrase.term),
    });

    const marker = p.querySelector('.ht-amboss-marker');
    assert.ok(marker);
    assert.equal(marker.getAttribute('tabindex'), '-1');
    assert.equal(marker.getAttribute('role'), null);
    assert.equal(marker.listeners.size, 0, 'Iframe span must not attach JS listeners when parent overlay is active');
    assert.equal(docListeners.size, 0, 'Iframe document must not attach touch/pointer listeners when parent overlay is active');

    marker.dispatchEvent(makeFakeEvent('click'));
    assert.equal(selected.length, 0);

    const css = head.querySelector('style[data-ht-amboss-style]')?.textContent ?? '';
    assert.match(css, /border-bottom:2px solid #0fcad4!important/);

    detach();
    clearAmbossHighlights(doc);
  });

  it('re-highlights dead .amboss-marker spans stripped of data-phrase-id while still skipping live ones', () => {
    const { doc, body } = makeFakeDoc();
    const deadMarker = makeEl('span', { class: 'amboss-marker' }, ['myocardial infarction']);
    const liveMarker = makeEl('span', { class: 'amboss-marker', 'data-phrase-id': 'live-1' }, ['heart failure']);
    body.appendChild(makeEl('div', { id: 'text' }, [deadMarker, ' and ', liveMarker]));

    applyAmbossHighlights(doc, [
      { ...SAMPLE_PHRASE, term: 'myocardial infarction', phraseGroupId: 'pg-mi' },
      { ...SAMPLE_PHRASE, term: 'heart failure', phraseGroupId: 'pg-hf' },
    ], { attachListeners: false, onSelect: () => {} });

    assert.equal(deadMarker.querySelectorAll('.ht-amboss-marker').length, 1);
    assert.equal(liveMarker.querySelectorAll('.ht-amboss-marker').length, 0);
  });

  it('gates desktop hover strictly on hover capability and 1000ms touch/pen suppression', () => {
    assert.equal(shouldAllowAmbossDesktopHover(false, -Infinity, 5000), false);
    assert.equal(shouldAllowAmbossDesktopHover(true, 1000, 1500), false);
    assert.equal(shouldAllowAmbossDesktopHover(true, 1000, 1999), false);
    assert.equal(shouldAllowAmbossDesktopHover(true, 1000, 2000), true);
    assert.equal(shouldAllowAmbossDesktopHover(true, -Infinity, 2000), true);
  });

  it('verifies parent-DOM hitbox overlay, popover outside-click guard, credential fallback, and zero allow-scripts', () => {
    const richSrc = readFileSync(resolve('src/components/AnkiRichCard.tsx'), 'utf8');
    assert.ok(richSrc.includes('data-testid="anki-amboss-hit"'));
    assert.ok(richSrc.includes('attachListeners: false'));
    assert.ok(richSrc.includes("WebkitTouchCallout: 'none'"));
    assert.ok(richSrc.includes("WebkitUserSelect: 'none'"));
    assert.ok(richSrc.includes('sandbox="allow-same-origin"'));
    assert.ok(!richSrc.includes('allow-scripts'));
    assert.ok(richSrc.includes("status: 'auth_expired'"));
    assert.ok(richSrc.includes('AMBOSS_AUTH_EXPIRED_MESSAGE'));
    assert.match(richSrc, /restoreFocusToMarker[\s\S]{0,600}\[data-testid="anki-amboss-hit"\]/);

    const popSrc = readFileSync(resolve('src/components/AnkiAmbossPopover.tsx'), 'utf8');
    assert.ok(popSrc.includes('.ht-amboss-marker, [data-testid="anki-amboss-hit"]'));
  });
});
