import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLectureAnkiMap,
  formatAnkiTimer,
  formatLastSyncedArabic,
  inferSpecialtyFromDeck,
  parseAnkiCloze,
  stripAnkiHtml,
  validateAnkiBridgeUrl,
} from './ankiCloze.ts';
import type { AnkiReviewCard } from '../types/anki.ts';
import type { LectureTopic } from '../types/smle.ts';

describe('Anki Cloze Parser & XSS Sanitizer', () => {
  it('strips dangerous script/style tags and HTML safely without executing markup', () => {
    const raw =
      '<style>.x{color:red}</style><div>Heart <b>Failure</b><script>alert(1)</script><br>ACEi &amp; ARNI &le; 40%</div>';
    const clean = stripAnkiHtml(raw);
    assert.equal(clean, 'Heart Failure\nACEi & ARNI ≤ 40%');
    assert.ok(!clean.includes('<script>'));
    assert.ok(!clean.includes('alert(1)'));
  });

  it('parses Cloze deletions with hints and marks target ordinal accurately', () => {
    const raw =
      'In chronic HFrEF (LVEF <= 40%), the four foundational drug classes are {{c1::ARNI/ACEi, Beta-blocker, MRA, SGLT2i::4 mortality-reducing classes}}, whereas {{c1::loop diuretics::symptom-relief class}} improve volume overload.';
    const segments = parseAnkiCloze(raw, 1);
    const clozes = segments.filter((s) => s.type === 'cloze');
    assert.equal(clozes.length, 2);
    assert.equal(clozes[0].type === 'cloze' && clozes[0].hint, '4 mortality-reducing classes');
    assert.equal(
      clozes[0].type === 'cloze' && clozes[0].answer,
      'ARNI/ACEi, Beta-blocker, MRA, SGLT2i'
    );
    assert.equal(clozes[0].type === 'cloze' && clozes[0].isTarget, true);
    assert.equal(clozes[1].type === 'cloze' && clozes[1].hint, 'symptom-relief class');
  });

  it('keeps non-target cloze ordinals visible while hiding only active ordinal', () => {
    const raw = '{{c1::First}} and {{c2::Second::hint2}}';
    const segments = parseAnkiCloze(raw, 2);
    const clozes = segments.filter((s) => s.type === 'cloze');
    assert.equal(clozes[0].type === 'cloze' && clozes[0].isTarget, false);
    assert.equal(clozes[1].type === 'cloze' && clozes[1].isTarget, true);
  });

  it('infers SMLE specialties accurately from Anki deck names and tags', () => {
    assert.equal(inferSpecialtyFromDeck('SMLE::Internal Medicine'), 'Internal Medicine');
    assert.equal(inferSpecialtyFromDeck('SMLE::General Surgery'), 'Surgery');
    assert.equal(inferSpecialtyFromDeck('SMLE::Pediatrics'), 'Pediatrics');
    assert.equal(inferSpecialtyFromDeck('SMLE::OB-GYN'), 'OB/GYN');
    assert.equal(inferSpecialtyFromDeck('SMLE::Psychiatry'), 'Psychiatry');
    assert.equal(inferSpecialtyFromDeck('Misc Deck', ['#SMLE::ENT']), 'ENT & Ophtho');
  });

  it('validates AnkiConnect bridge URLs strictly to http/https only', () => {
    assert.equal(validateAnkiBridgeUrl('http://127.0.0.1:8765/').valid, true);
    assert.equal(validateAnkiBridgeUrl('https://anki-bridge.local:8765').valid, true);
    assert.equal(validateAnkiBridgeUrl('javascript:alert(1)').valid, false);
    assert.equal(validateAnkiBridgeUrl('file:///etc/passwd').valid, false);
    assert.equal(validateAnkiBridgeUrl('not-a-url').valid, false);
  });

  it('computes per-lecture Anki due and lapse totals accurately', () => {
    const lectures = [{ id: 'lec_hf' }, { id: 'lec_dka' }] as LectureTopic[];
    const cards: AnkiReviewCard[] = [
      {
        cardId: 1,
        noteId: 10,
        deckName: 'SMLE::Internal Medicine',
        specialty: 'Internal Medicine',
        tags: [],
        kind: 'basic',
        prompt: 'Q1',
        answer: '',
        flag: 0,
        flagged: false,
        lapses: 3,
        linkedLectureId: 'lec_hf',
        baseRevision: { card: 1, note: 1 },
        previousReviewId: null,
      },
      {
        cardId: 2,
        noteId: 11,
        deckName: 'SMLE::Internal Medicine',
        specialty: 'Internal Medicine',
        tags: [],
        kind: 'basic',
        prompt: 'Q2',
        answer: '',
        flag: 0,
        flagged: false,
        lapses: 1,
        linkedLectureId: 'lec_hf',
        baseRevision: { card: 1, note: 1 },
        previousReviewId: null,
      },
    ];
    const map = computeLectureAnkiMap(lectures, cards);
    assert.deepEqual(map.lec_hf, { dueCount: 2, lapseCount: 4, linkedCardCount: 2 });
    assert.equal(map.lec_dka, undefined);
  });

  it('formats card session timer and relative Arabic sync timestamp', () => {
    assert.equal(formatAnkiTimer(0), '00:00');
    assert.equal(formatAnkiTimer(15), '00:15');
    assert.equal(formatAnkiTimer(125), '02:05');

    const now = Date.parse('2026-12-22T12:10:00Z');
    assert.equal(formatLastSyncedArabic('2026-12-22T12:06:00Z', now), 'تمت المزامنة قبل 4 دقائق');
    assert.equal(formatLastSyncedArabic(null, now), 'لم تتم المزامنة بعد');
  });
});
