import { useEffect, useMemo, useRef, useState } from 'react';
import { FloatingPopover } from './ui/FloatingPopover';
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
  isActive?: boolean;
  onOpenChange?: (open: boolean) => void;
  preAggregated?: boolean;
  countLabel?: string;
  filterToggleLabel?: string;
  showCounts?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  testIdPrefix?: string;
  allLabel?: string;
  showAll?: boolean;
  canSelectDeck?: (path: string) => boolean;
  autoFocusSearch?: boolean;
}

export function AnkiDeckPicker({
  value,
  onChange,
  decks,
  dueCards,
  totalDueCount,
  onOpenChange,
  isActive = true,
  preAggregated = false,
  countLabel = 'مستحقة',
  filterToggleLabel = 'المستحقة فقط',
  showCounts = true,
  disabled = false,
  fullWidth = false,
  testIdPrefix = 'anki-deck',
  allLabel = 'كل المجموعات',
  showAll = true,
  canSelectDeck,
  autoFocusSearch = true,
}: AnkiDeckPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [searchCollapsed, setSearchCollapsed] = useState<Set<string>>(() => new Set());
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => () => {
    onOpenChangeRef.current?.(false);
  }, []);

  const tree = useMemo(
    () => buildDeckTree(decks, dueCards, preAggregated ? { preAggregated: true } : undefined),
    [decks, dueCards, preAggregated],
  );
  const filteredTree = useMemo(
    () => filterDeckTree(tree, query, showCounts ? dueOnly : false),
    [tree, query, dueOnly, showCounts],
  );
  const selectedNode = useMemo(
    () => (value ? findDeckNode(tree, value) : undefined),
    [tree, value],
  );
  const selectedLabel = value ? getDeckDisplayName(value) : showAll ? allLabel : 'اختر مجموعة';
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
    if (next && disabled) return;
    setOpen(next);
    onOpenChangeRef.current?.(next);
  };

  useEffect(() => {
    if ((!isActive || disabled) && open) setOpenState(false);
  }, [isActive, disabled, open]);

  useEffect(() => {
    if (open && isActive && !disabled && autoFocusSearch && !window.matchMedia('(pointer: coarse)').matches) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
  }, [open, isActive, disabled, autoFocusSearch]);

  const selectDeck = (path: string) => {
    if (path ? canSelectDeck && !canSelectDeck(path) : !showAll) return;
    onChange(path);
    setOpenState(false);
    triggerRef.current?.focus();
  };

  const toggleExpand = (path: string) => {
    const setCollapsedPaths = isSearching ? setSearchCollapsed : setCollapsed;
    setCollapsedPaths(current => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const renderNodes = (nodes: DeckTreeNode[], depth: number) =>
    nodes.map(node => {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && !(isSearching ? searchCollapsed : collapsed).has(node.path);
      const isSelected = value === node.path;
      const hasDue = node.totalDue > 0;
      const selectable = canSelectDeck?.(node.path) ?? true;

      return (
        <li key={node.id} className="min-w-0">
          <div
            className={`eq-anki-deck-row flex items-center gap-1 rounded-xl pe-2 transition-colors ${
              isSelected ? 'eq-anki-deck-row-selected' : ''
            }`}
            style={{ paddingInlineStart: `${8 + depth * 16}px` }}
          >
            {!selectable ? (
              <button
                type="button"
                aria-expanded={isExpanded}
                data-testid={`${testIdPrefix}-toggle-${encodeURIComponent(node.path)}`}
                onClick={() => toggleExpand(node.path)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 text-start text-xs font-semibold text-[var(--eq-ink)]"
                title={node.path}
              >
                {isExpanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                <span className="truncate" dir="auto">{node.name}</span>
              </button>
            ) : hasChildren ? (
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
                data-testid={`${testIdPrefix}-toggle-${encodeURIComponent(node.path)}`}
                onClick={event => {
                  event.stopPropagation();
                  toggleExpand(node.path);
                }}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--eq-ink-secondary)] hover:bg-[var(--eq-tab)] hover:text-[var(--eq-ink)] cursor-pointer"
              >
                {isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            ) : (
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center" aria-hidden="true">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--eq-border)]" />
              </span>
            )}

            {selectable && <button
              type="button"
              role="option"
              aria-selected={isSelected}
              data-testid={`${testIdPrefix}-option-${encodeURIComponent(node.path)}`}
              onClick={() => selectDeck(node.path)}
              className={`flex min-w-0 flex-1 items-center justify-between gap-2 py-1.5 text-left text-xs sm:text-[13px] cursor-pointer ${
                hasChildren ? 'font-semibold' : 'font-normal'
              } ${
                !showCounts || hasDue ? 'text-[var(--eq-ink)]' : 'text-[var(--eq-ink-muted)]'
              }`}
              title={node.path}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{node.name}</span>
                {isSelected && (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[var(--eq-success)]" aria-hidden="true" />
                )}
              </span>
              {showCounts && (
                <span
                  className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    hasDue ? 'eq-anki-due-pill-active' : 'eq-anki-due-pill-muted'
                  }`}
                >
                  {node.totalDue}
                </span>
              )}
            </button>}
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
    <div className={`eq-anki-deck${fullWidth ? ' w-full' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-testid={`${testIdPrefix}-picker-trigger`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpenState(!open)}
        className={`eq-anki-deck-btn${fullWidth ? ' w-full justify-between !min-h-[42px]' : ''}${disabled ? ' opacity-55 cursor-default' : ''}`}
        title={value || selectedLabel}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="text-[11px] text-[var(--eq-ink-secondary)] shrink-0" aria-hidden="true">▾</span>
          <span className="truncate" dir="auto">{selectedLabel}</span>
        </span>
        {showCounts && (
          <span
            data-testid={`${testIdPrefix}-picker-due-pill`}
            className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap ${
              selectedDue > 0 ? 'eq-anki-due-pill-active' : 'eq-anki-due-pill-muted'
            }`}
          >
            {selectedDue} {countLabel}
          </span>
        )}
      </button>

      <FloatingPopover open={open && isActive && !disabled} anchor={triggerRef} onDismiss={() => setOpenState(false)}
        label="اختيار مجموعة أنكي" className="eq-anki-popover eq-anki-deck-popover" testId={`${testIdPrefix}-picker-popover`}>
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="h-3.5 w-3.5 text-[var(--eq-ink-muted)] absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={event => {
                  setQuery(event.target.value);
                  setSearchCollapsed(new Set());
                }}
                placeholder="ابحث عن مجموعة..."
                aria-label="ابحث عن مجموعة"
                data-testid={`${testIdPrefix}-search-input`}
                className="eq-anki-input eq-anki-deck-search"
              />
            </div>
            {showCounts && (
              <button
                type="button"
                aria-pressed={dueOnly}
                data-testid={`${testIdPrefix}-due-only-btn`}
                onClick={() => setDueOnly(current => !current)}
                className={`inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold cursor-pointer whitespace-nowrap border transition-colors ${
                  dueOnly
                    ? 'border-[var(--eq-success-bd)] bg-[var(--eq-success-bg)] text-[var(--eq-success)]'
                    : 'border-[var(--eq-border)] bg-[var(--eq-surface-warm)] text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)]'
                }`}
              >
                {filterToggleLabel}
              </button>
            )}
          </div>

          {showAll && <button
            type="button"
            role="option"
            aria-selected={value === ''}
            data-testid={`${testIdPrefix}-option-all`}
            onClick={() => selectDeck('')}
            className={`eq-anki-deck-row w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs sm:text-[13px] font-semibold cursor-pointer ${
              value === '' ? 'eq-anki-deck-row-selected' : ''
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <span className="truncate">{allLabel}</span>
              <span className="text-[11px] font-normal text-[var(--eq-ink-secondary)]" dir="ltr">All Decks</span>
              {value === '' && (
                <Check className="h-3.5 w-3.5 shrink-0 text-[var(--eq-success)]" aria-hidden="true" />
              )}
            </span>
            {showCounts && (
              <span
                className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                  totalDueCount > 0 ? 'eq-anki-due-pill-active' : 'eq-anki-due-pill-muted'
                }`}
              >
                {totalDueCount}
              </span>
            )}
          </button>}

          <div className="border-t border-[var(--eq-border)] pt-1.5">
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
                data-testid={`${testIdPrefix}-empty`}
                className="py-6 text-center text-xs font-medium text-[var(--eq-ink-secondary)]"
              >
                لا توجد مجموعات مطابقة
              </p>
            )}
          </div>
      </FloatingPopover>
    </div>
  );
}
