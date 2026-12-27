import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDeckTree,
  filterDeckTree,
  findDeckNode,
  getDeckDisplayName,
} from './ankiDeckTree.ts';

describe('ankiDeckTree', () => {
  it('handles empty and single-level decks sorted deterministically', () => {
    assert.deepEqual(buildDeckTree([]), []);

    const tree = buildDeckTree([
      { deckName: 'Surgery', dueCount: 2 },
      { deckName: 'Cardiology', dueCount: 5 },
      { deckName: 'Anatomy' },
    ]);

    assert.deepEqual(
      tree.map(node => ({ name: node.name, path: node.path, directDue: node.directDue, totalDue: node.totalDue })),
      [
        { name: 'Anatomy', path: 'Anatomy', directDue: 0, totalDue: 0 },
        { name: 'Cardiology', path: 'Cardiology', directDue: 5, totalDue: 5 },
        { name: 'Surgery', path: 'Surgery', directDue: 2, totalDue: 2 },
      ],
    );
  });

  it('builds nested "::" hierarchies and synthesizes missing intermediate parents', () => {
    const tree = buildDeckTree([
      { deckName: 'AnKing Step Deck::Step 2::Internal Medicine::Cardiology', dueCount: 4 },
      { deckName: 'AnKing Step Deck::Step 2::Surgery', dueCount: 3 },
      { deckName: 'AnKing Step Deck::Step 1::Pathology', dueCount: 1 },
    ]);

    assert.equal(tree.length, 1);
    const root = tree[0];
    assert.equal(root.name, 'AnKing Step Deck');
    assert.equal(root.path, 'AnKing Step Deck');
    assert.equal(root.directDue, 0);
    assert.equal(root.totalDue, 8);
    assert.deepEqual(root.children.map(c => c.name), ['Step 1', 'Step 2']);

    const step2 = root.children[1];
    assert.equal(step2.directDue, 0);
    assert.equal(step2.totalDue, 7);
    assert.deepEqual(step2.children.map(c => c.name), ['Internal Medicine', 'Surgery']);

    const im = step2.children[0];
    assert.equal(im.directDue, 0);
    assert.equal(im.totalDue, 4);
    assert.equal(im.children[0].path, 'AnKing Step Deck::Step 2::Internal Medicine::Cardiology');
    assert.equal(im.children[0].totalDue, 4);
  });

  it('derives directDue from dueCards when provided without double-counting rolled-up parent dueCount', () => {
    const decks = [
      // Simulate a deck list where parent already carries a rolled-up count
      { deckName: 'Medicine', dueCount: 99 },
      { deckName: 'Medicine::Cardio', dueCount: 50 },
      { deckName: 'Medicine::Pulm', dueCount: 49 },
      { deckName: 'EmptyDeck', dueCount: 12 },
    ];
    const dueCards = [
      { deckName: 'Medicine' },
      { deckName: 'Medicine::Cardio' },
      { deckName: 'Medicine::Cardio' },
      { deckName: 'Medicine::Pulm' },
      // Extra card whose deck wasn't listed in `decks`
      { deckName: 'Medicine::Nephro::AKI' },
    ];

    const tree = buildDeckTree(decks, dueCards);
    const medicine = findDeckNode(tree, 'Medicine');
    assert.ok(medicine);
    assert.equal(medicine.directDue, 1);
    assert.equal(medicine.totalDue, 5);

    const cardio = findDeckNode(tree, 'Medicine::Cardio');
    assert.equal(cardio?.directDue, 2);
    assert.equal(cardio?.totalDue, 2);

    const pulm = findDeckNode(tree, 'Medicine::Pulm');
    assert.equal(pulm?.directDue, 1);
    assert.equal(pulm?.totalDue, 1);

    const nephro = findDeckNode(tree, 'Medicine::Nephro');
    assert.equal(nephro?.directDue, 0);
    assert.equal(nephro?.totalDue, 1);

    const empty = findDeckNode(tree, 'EmptyDeck');
    assert.equal(empty?.directDue, 0);
    assert.equal(empty?.totalDue, 0);
  });

  it('filters case-insensitively while preserving matching ancestors and descendants', () => {
    const tree = buildDeckTree([
      { deckName: 'Medicine::Cardiology::Arrhythmia', dueCount: 3 },
      { deckName: 'Medicine::Cardiology::Valvular', dueCount: 0 },
      { deckName: 'Medicine::Pulmonology', dueCount: 0 },
      { deckName: 'Languages::Game English', dueCount: 2 },
    ]);

    // Matching a deep leaf preserves its ancestors
    const byLeaf = filterDeckTree(tree, 'ARRHYTH', false);
    assert.deepEqual(byLeaf.map(n => n.name), ['Medicine']);
    assert.deepEqual(byLeaf[0].children.map(n => n.name), ['Cardiology']);
    assert.deepEqual(byLeaf[0].children[0].children.map(n => n.name), ['Arrhythmia']);

    // Matching parent path keeps matching subtree entries
    const byPath = filterDeckTree(tree, 'medicine::cardio', false);
    assert.equal(byPath.length, 1);
    assert.equal(byPath[0].children[0].children.length, 2);

    // Query + dueOnly keeps only due matches (and ancestors leading to them)
    const dueAndQuery = filterDeckTree(tree, 'cardio', true);
    assert.equal(dueAndQuery.length, 1);
    assert.deepEqual(dueAndQuery[0].children[0].children.map(n => n.name), ['Arrhythmia']);

    // dueOnly alone prunes zero-due branches cleanly
    const dueOnly = filterDeckTree(tree, '', true);
    assert.deepEqual(dueOnly.map(n => n.name), ['Languages', 'Medicine']);
    assert.deepEqual(dueOnly[1].children.map(n => n.name), ['Cardiology']);
    assert.deepEqual(dueOnly[1].children[0].children.map(n => n.name), ['Arrhythmia']);

    // Unmatched query returns empty array
    assert.deepEqual(filterDeckTree(tree, 'zzzz-none', false), []);
  });

  it('returns zero due counts for every node when dueCards is explicitly empty even if decks have stale non-zero counts', () => {
    const tree = buildDeckTree(
      [
        { deckName: 'Medicine', dueCount: 15 },
        { deckName: 'Medicine::Cardiology', dueCount: 9 },
        { deckName: 'Surgery', dueCount: 4 },
      ],
      [],
    );

    assert.equal(findDeckNode(tree, 'Medicine')?.directDue, 0);
    assert.equal(findDeckNode(tree, 'Medicine')?.totalDue, 0);
    assert.equal(findDeckNode(tree, 'Medicine::Cardiology')?.directDue, 0);
    assert.equal(findDeckNode(tree, 'Medicine::Cardiology')?.totalDue, 0);
    assert.equal(findDeckNode(tree, 'Surgery')?.directDue, 0);
    assert.equal(findDeckNode(tree, 'Surgery')?.totalDue, 0);
  });

  it('formats display names cleanly with getDeckDisplayName', () => {
    assert.equal(getDeckDisplayName(''), 'كل المجموعات');
    assert.equal(getDeckDisplayName('   '), 'كل المجموعات');
    assert.equal(getDeckDisplayName('Game English'), 'Game English');
    assert.equal(getDeckDisplayName('AnKing Step Deck::Internal Medicine::Cardiology'), 'Cardiology');
  });

  it('normalizes whitespace around "::" in findDeckNode', () => {
    const tree = buildDeckTree([
      { deckName: 'A::B', dueCount: 3 },
      { deckName: 'AnKing Step Deck::Medicine::Cardiology', dueCount: 2 },
    ]);

    assert.equal(findDeckNode(tree, ' A :: B ')?.path, 'A::B');
    assert.equal(findDeckNode(tree, ' A :: B ')?.totalDue, 3);
    assert.equal(
      findDeckNode(tree, '  AnKing Step Deck  ::  Medicine :: Cardiology  ')?.path,
      'AnKing Step Deck::Medicine::Cardiology',
    );
    assert.equal(findDeckNode(tree, '   '), undefined);
  });

  it('uses preAggregated counts verbatim without double-counting rolled-up Bridge activeCount values', () => {
    const rolledUp = [
      { deckName: 'AnKing', dueCount: 120 },
      { deckName: 'AnKing::Step 2', dueCount: 100 },
      { deckName: 'AnKing::Step 2::IM', dueCount: 60 },
      { deckName: 'AnKing::Step 2::Surgery', dueCount: 40 },
      { deckName: 'AnKing::Step 1', dueCount: 20 },
      // Missing intermediate parent "MissingRoot::MissingMid" with two children
      { deckName: 'MissingRoot::MissingMid::A', dueCount: 12 },
      { deckName: 'MissingRoot::MissingMid::B', dueCount: 8 },
    ];

    const tree = (buildDeckTree as unknown as (
      d: typeof rolledUp,
      c: undefined,
      opts: { preAggregated: boolean },
    ) => ReturnType<typeof buildDeckTree>)(rolledUp, undefined, { preAggregated: true });

    const anking = findDeckNode(tree, 'AnKing');
    assert.equal(anking?.totalDue, 120, 'parent must NOT double-count children');
    assert.equal(anking?.directDue, 0);

    const step2 = findDeckNode(tree, 'AnKing::Step 2');
    assert.equal(step2?.totalDue, 100);
    assert.equal(step2?.directDue, 0);

    const im = findDeckNode(tree, 'AnKing::Step 2::IM');
    assert.equal(im?.totalDue, 60);
    assert.equal(im?.directDue, 60);

    const missingMid = findDeckNode(tree, 'MissingRoot::MissingMid');
    assert.equal(missingMid?.totalDue, 20, 'synthesized intermediate parent sums direct child totals once');
    const missingRoot = findDeckNode(tree, 'MissingRoot');
    assert.equal(missingRoot?.totalDue, 20);
  });

  it('preserves direct cards on a listed parent when preAggregated parent total exceeds child sum', () => {
    const rolledUp = [
      { deckName: 'Medicine', dueCount: 55 },
      { deckName: 'Medicine::Cardio', dueCount: 30 },
      { deckName: 'Medicine::Pulm', dueCount: 20 },
    ];
    const tree = (buildDeckTree as unknown as (
      d: typeof rolledUp,
      c: undefined,
      opts: { preAggregated: boolean },
    ) => ReturnType<typeof buildDeckTree>)(rolledUp, undefined, { preAggregated: true });

    const med = findDeckNode(tree, 'Medicine');
    assert.equal(med?.totalDue, 55);
    assert.equal(med?.directDue, 5);
  });
});
