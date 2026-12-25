export interface DeckTreeNode {
  id: string;
  name: string;
  path: string;
  directDue: number;
  totalDue: number;
  children: DeckTreeNode[];
}

export interface DeckTreeInput {
  deckName: string;
  dueCount?: number;
}

export interface DueCardDeckRef {
  deckName: string;
}

function splitDeckPath(deckName: string): string[] {
  return deckName
    .split('::')
    .map(segment => segment.trim())
    .filter(Boolean);
}

function compareNodes(a: DeckTreeNode, b: DeckTreeNode): number {
  const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  if (byName !== 0) return byName;
  if (a.path < b.path) return -1;
  if (a.path > b.path) return 1;
  return 0;
}

function finalizeNode(node: DeckTreeNode): DeckTreeNode {
  const sortedChildren = node.children.map(finalizeNode).sort(compareNodes);
  let childDueSum = 0;
  for (const child of sortedChildren) {
    childDueSum += child.totalDue;
  }
  return {
    ...node,
    children: sortedChildren,
    totalDue: node.directDue + childDueSum,
  };
}

/**
 * Transforms flat Anki "::"-delimited deck names and optional live due cards
 * into a sorted hierarchical tree with non-double-counted totalDue aggregation.
 *
 * When `dueCards` is provided, `directDue` is derived from `dueCards` grouped
 * by exact `deckName` (preventing double-counting when parent decks already
 * report rolled-up counts). Otherwise, `deck.dueCount ?? 0` is used.
 */
export function buildDeckTree(
  decks: DeckTreeInput[],
  dueCards?: DueCardDeckRef[],
): DeckTreeNode[] {
  const directDueByPath = new Map<string, number>();
  const allPaths = new Set<string>();

  for (const deck of decks) {
    const segments = splitDeckPath(deck.deckName);
    if (segments.length === 0) continue;
    const normalizedPath = segments.join('::');
    allPaths.add(normalizedPath);
    if (dueCards === undefined) {
      directDueByPath.set(normalizedPath, Math.max(0, deck.dueCount ?? 0));
    }
  }

  if (dueCards !== undefined) {
    for (const card of dueCards) {
      const segments = splitDeckPath(card.deckName);
      if (segments.length === 0) continue;
      const normalizedPath = segments.join('::');
      allPaths.add(normalizedPath);
      directDueByPath.set(normalizedPath, (directDueByPath.get(normalizedPath) ?? 0) + 1);
    }
  }

  const nodeByPath = new Map<string, DeckTreeNode>();
  const roots: DeckTreeNode[] = [];

  for (const fullPath of allPaths) {
    const segments = splitDeckPath(fullPath);
    let currentPath = '';
    let parent: DeckTreeNode | undefined;

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      currentPath = i === 0 ? segment : `${currentPath}::${segment}`;
      let node = nodeByPath.get(currentPath);
      if (!node) {
        node = {
          id: currentPath,
          name: segment,
          path: currentPath,
          directDue: directDueByPath.get(currentPath) ?? 0,
          totalDue: 0,
          children: [],
        };
        nodeByPath.set(currentPath, node);
        if (parent) {
          parent.children.push(node);
        } else {
          roots.push(node);
        }
      }
      parent = node;
    }
  }

  return roots.map(finalizeNode).sort(compareNodes);
}

/**
 * Filters a deck tree by case-insensitive query and optional due-only toggle.
 * Keeps a node if it matches `(dueOnly ? totalDue > 0 : true) && (query empty || path/name includes query)`,
 * OR if any descendant matches.
 */
export function filterDeckTree(
  nodes: DeckTreeNode[],
  query: string,
  dueOnly: boolean,
): DeckTreeNode[] {
  const normalizedQuery = query.trim().toLowerCase();
  const result: DeckTreeNode[] = [];

  for (const node of nodes) {
    const filteredChildren = filterDeckTree(node.children, normalizedQuery, dueOnly);
    const matchesDue = !dueOnly || node.totalDue > 0;
    const matchesQuery =
      !normalizedQuery ||
      node.path.toLowerCase().includes(normalizedQuery) ||
      node.name.toLowerCase().includes(normalizedQuery);

    if ((matchesDue && matchesQuery) || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: filteredChildren,
      });
    }
  }

  return result;
}

/**
 * Returns a clean leaf label for a "::"-delimited Anki deck path,
 * or "كل المجموعات" when empty.
 */
export function getDeckDisplayName(deckPath: string): string {
  const trimmed = deckPath.trim();
  if (!trimmed) return 'كل المجموعات';
  const segments = splitDeckPath(trimmed);
  return segments.at(-1) ?? trimmed;
}

/**
 * Finds a deck tree node by path, normalizing whitespace around "::" separators.
 */
export function findDeckNode(nodes: DeckTreeNode[], path: string): DeckTreeNode | undefined {
  const normalizedPath = splitDeckPath(path).join('::');
  if (!normalizedPath) return undefined;
  for (const node of nodes) {
    if (node.path === normalizedPath) return node;
    const found = findDeckNode(node.children, normalizedPath);
    if (found) return found;
  }
  return undefined;
}
