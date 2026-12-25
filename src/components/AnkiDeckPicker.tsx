import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react';
import {
  buildDeckTree,
  filterDeckTree,
  findDeckNode,
  getDeckDisplayName,
  type DeckTreeInput,
  type DeckTreeNode,
  type DueCardDeckRef,
} from '../lib/ankiDeckTree';

export interface AnkiDeckPickerProps {
  value: string;
  onChange: (deck: string) => void;
  decks: DeckTreeInput[];
  dueCards?: DueCardDeckRef[];
  totalDueCount: number;
  onOpenChange?: (open: boolean) => void;
}

function collectParentPaths(nodes: DeckTreeNode[], target = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (node.children.length > 0) {
      target.add(node.path);
      collectParentPaths(node.children, target);
    }
  }
  return target;
}

export function AnkiDeckPicker({
  value,
  onChange,
  decks,
  dueCards,
  totalDueCount,
  onOpenChange,
}: AnkiDeckPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => () => {
    onOpenChangeRef.current?.(false);
  }, []);

  const tree = useMemo(() => buildDeckTree(decks, dueCards), [decks, dueCards]);
  const filteredTree = useMemo(
    () => filterDeckTree(tree, query, dueOnly),
    [tree, query, dueOnly],
  );
  const selectedNode = useMemo(
    () => (value ? findDeckNode(tree, value) : undefined),
    [tree, value],
  );
  const selectedLabel = getDeckDisplayName(value);
  const selectedDue = value ? (selectedNode?.totalDue ?? 0) : totalDueCount;
  const isSearching = query.trim().length > 0;

  // Keep deep levels collapsed by default while top-level parents are expanded.
  const [initializedDefaults, setInitializedDefaults] = useState(false);
  useEffect(() => {
    if (initializedDefaults || tree.length === 0) return;
    const initialCollapsed = new Set<string>();
    const walk = (nodes: DeckTreeNode[], depth: number) => {
      for (const node of nodes) {
        if (node.children.length > 0) {
          if (depth >= 1) initialCollapsed.add(node.path);
          walk(node.children, depth + 1);
        }
      }
    };
    walk(tree, 0);
    setCollapsed(initialCollapsed);
    setInitializedDefaults(true);
  }, [tree, initializedDefaults]);

  const setOpenState = (next: boolean) => {
    setOpen(next);
    onOpenChangeRef.current?.(next);
  };

  useEffect(() => {
    if (!open) return;
    searchInputRef.current?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpenState(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpenState(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const expandedWhileSearching = useMemo(
    () => (isSearching ? collectParentPaths(filteredTree) : undefined),
    [isSearching, filteredTree],
  );

  const selectDeck = (path: string) => {
    onChange(path);
    setOpenState(false);
    triggerRef.current?.focus();
  };

  const toggleExpand = (path: string) => {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const renderNodes = (nodes: DeckTreeNode[], depth: number) =>
    nodes.map(node => {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && (isSearching ? Boolean(expandedWhileSearching?.has(node.path)) : !collapsed.has(node.path));
      const isSelected = value === node.path;
      const hasDue = node.totalDue > 0;

      return (
        <li key={node.id} className="min-w-0">
          <div
            className={`anki-deck-row flex items-center gap-1 rounded-xl pe-2 transition-colors ${
              isSelected ? 'anki-deck-row-selected' : ''
            }`}
            style={{ paddingInlineStart: `${8 + depth * 16}px` }}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
                data-testid={`anki-deck-toggle-${encodeURIComponent(node.path)}`}
                onClick={event => {
                  event.stopPropagation();
                  toggleExpand(node.path);
                }}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-inset)] hover:text-[var(--anki-text)] cursor-pointer"
              >
                {isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            ) : (
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center" aria-hidden="true">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--anki-border-strong)]" />
              </span>
            )}

            <button
              type="button"
              role="option"
              aria-selected={isSelected}
              data-testid={`anki-deck-option-${encodeURIComponent(node.path)}`}
              onClick={() => selectDeck(node.path)}
              className={`flex min-w-0 flex-1 items-center justify-between gap-2 py-1.5 text-left text-xs sm:text-[13px] cursor-pointer ${
                hasChildren ? 'font-semibold' : 'font-normal'
              } ${
                hasDue ? 'text-[var(--anki-text)]' : 'text-[var(--anki-text-faint)]'
              }`}
              title={node.path}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{node.name}</span>
                {isSelected && (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[var(--anki-good)]" aria-hidden="true" />
                )}
              </span>
              <span
                className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                  hasDue ? 'anki-deck-due-pill-active' : 'anki-deck-due-pill-muted'
                }`}
              >
                {node.totalDue}
              </span>
            </button>
          </div>

          {hasChildren && isExpanded && (
            <ul className="space-y-0.5 mt-0.5">
              {renderNodes(node.children, depth + 1)}
            </ul>
          )}
        </li>
      );
    });

  return (
    <div className="relative min-w-0" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        data-testid="anki-deck-picker-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpenState(!open)}
        className="anki-deck-trigger inline-flex h-9 max-w-full min-w-[160px] items-center justify-between gap-2 rounded-xl px-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
        title={value || 'كل المجموعات'}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="text-[11px] text-[var(--anki-text-muted)] shrink-0" aria-hidden="true">▾</span>
          <span className="truncate" dir="auto">{selectedLabel}</span>
        </span>
        <span
          data-testid="anki-deck-picker-due-pill"
          className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap ${
            selectedDue > 0 ? 'anki-deck-due-pill-active' : 'anki-deck-due-pill-muted'
          }`}
        >
          {selectedDue} مستحقة
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="اختيار المجموعة"
          data-testid="anki-deck-picker-popover"
          className="anki-deck-popover absolute right-0 top-full mt-1.5 z-40 w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl p-2.5 space-y-2"
          dir="rtl"
        >
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="h-3.5 w-3.5 text-[var(--anki-text-faint)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="ابحث عن مجموعة..."
                aria-label="ابحث عن مجموعة"
                data-testid="anki-deck-search-input"
                className="anki-v3-input !min-h-8 !h-8 !pr-8 !pl-2.5 !text-xs"
              />
            </div>
            <button
              type="button"
              aria-pressed={dueOnly}
              data-testid="anki-deck-due-only-btn"
              onClick={() => setDueOnly(current => !current)}
              className={`inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold cursor-pointer whitespace-nowrap border transition-colors ${
                dueOnly
                  ? 'border-[var(--anki-good-border)] bg-[var(--anki-good-bg)] text-[var(--anki-good)]'
                  : 'border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] text-[var(--anki-text-muted)] hover:text-[var(--anki-text)]'
              }`}
            >
              المستحقة فقط
            </button>
          </div>

          <button
            type="button"
            role="option"
            aria-selected={value === ''}
            data-testid="anki-deck-option-all"
            onClick={() => selectDeck('')}
            className={`anki-deck-row w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs sm:text-[13px] font-semibold cursor-pointer ${
              value === '' ? 'anki-deck-row-selected' : ''
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <span className="truncate">كل المجموعات</span>
              <span className="text-[11px] font-normal text-[var(--anki-text-muted)]" dir="ltr">All Decks</span>
              {value === '' && (
                <Check className="h-3.5 w-3.5 shrink-0 text-[var(--anki-good)]" aria-hidden="true" />
              )}
            </span>
            <span
              className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                totalDueCount > 0 ? 'anki-deck-due-pill-active' : 'anki-deck-due-pill-muted'
              }`}
            >
              {totalDueCount}
            </span>
          </button>

          <div className="border-t border-[var(--anki-border)] pt-1.5">
            {filteredTree.length > 0 ? (
              <ul
                dir="ltr"
                role="listbox"
                aria-label="قائمة المجموعات"
                className="max-h-80 overflow-y-auto space-y-0.5 pe-0.5"
              >
                {renderNodes(filteredTree, 0)}
              </ul>
            ) : (
              <p
                data-testid="anki-deck-empty"
                className="py-6 text-center text-xs font-medium text-[var(--anki-text-muted)]"
              >
                لا توجد مجموعات مطابقة
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
