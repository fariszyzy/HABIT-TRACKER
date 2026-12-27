import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Tag, X } from 'lucide-react';
import {
  MAX_ANKI_TAG_LENGTH,
  MAX_ANKI_TAGS,
  normalizeAnkiTags,
  validateAnkiTag,
} from '../lib/ankiFieldHtml';
import { openAnkiDb } from '../lib/ankiDb';

export interface AnkiTagInputProps {
  tags: string[];
  onChange: (nextTags: string[]) => void;
  availableTags?: readonly string[];
  disabled?: boolean;
  label?: string;
  testIdPrefix?: string;
}

export function addAnkiTagTokens(
  currentTags: readonly string[],
  rawInput: string,
): { nextTags: string[]; error?: string } {
  const tokens = rawInput.split(/[\s,،]+/).map(part => part.trim()).filter(Boolean);
  if (tokens.length === 0) return { nextTags: [...currentTags] };

  const next = normalizeAnkiTags(currentTags);
  const seen = new Set(next.map(t => t.toLowerCase()));
  let error: string | undefined;

  for (const token of tokens) {
    const check = validateAnkiTag(token);
    if (!check.ok) {
      error = check.reason;
      continue;
    }
    const key = check.tag.toLowerCase();
    if (seen.has(key)) continue;
    if (next.length >= MAX_ANKI_TAGS) {
      error = `الحد الأقصى لعدد الوسوم هو ${MAX_ANKI_TAGS} وسماً.`;
      break;
    }
    seen.add(key);
    next.push(check.tag);
  }
  return { nextTags: next, error };
}

export function AnkiTagInput({
  tags,
  onChange,
  availableTags,
  disabled = false,
  label = 'الوسوم (Tags)',
  testIdPrefix = 'anki-tags',
}: AnkiTagInputProps) {
  const inputId = useId();
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [loadedProfileTags, setLoadedProfileTags] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState('');

  // Load profile tags lazily from IndexedDB only when caller did not provide availableTags.
  useEffect(() => {
    if (availableTags !== undefined || typeof indexedDB === 'undefined') return;
    let canceled = false;
    void (async () => {
      try {
        const db = await openAnkiDb();
        try {
          const { selected } = await db.profiles();
          if (!selected || canceled) return;
          const all = await db.readAllTags(selected);
          if (!canceled) setLoadedProfileTags(all);
        } finally {
          db.close();
        }
      } catch {
        // Autocomplete gracefully stays empty if IndexedDB is unavailable.
      }
    })();
    return () => {
      canceled = true;
    };
  }, [availableTags]);

  const pool = availableTags ?? loadedProfileTags;
  const normalizedTags = useMemo(() => normalizeAnkiTags(tags), [tags]);
  const selectedLower = useMemo(
    () => new Set(normalizedTags.map(t => t.toLowerCase())),
    [normalizedTags],
  );

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pool
      .filter(candidate => {
        const trimmed = candidate.trim();
        if (!trimmed || selectedLower.has(trimmed.toLowerCase())) return false;
        return !q || trimmed.toLowerCase().includes(q);
      })
      .slice(0, 12);
  }, [pool, query, selectedLower]);

  useEffect(() => {
    setActiveIndex(0);
  }, [suggestions.length, query]);

  const commit = (raw: string) => {
    if (disabled) return;
    const { nextTags, error: nextError } = addAnkiTagTokens(normalizedTags, raw);
    if (nextError) setError(nextError);
    else setError('');
    if (nextTags.length !== normalizedTags.length || nextTags.some((t, i) => t !== normalizedTags[i])) {
      onChange(nextTags);
    }
    setQuery('');
    setOpen(false);
  };

  const removeTag = (target: string) => {
    if (disabled) return;
    setError('');
    onChange(normalizedTags.filter(t => t.toLowerCase() !== target.toLowerCase()));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && open && suggestions.length > 0) {
      event.preventDefault();
      setActiveIndex(idx => (idx + 1) % suggestions.length);
      return;
    }
    if (event.key === 'ArrowUp' && open && suggestions.length > 0) {
      event.preventDefault();
      setActiveIndex(idx => (idx - 1 + suggestions.length) % suggestions.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (open && suggestions[activeIndex] && query.trim().length > 0) {
        commit(suggestions[activeIndex]);
      } else if (query.trim().length > 0) {
        commit(query);
      }
      return;
    }
    if (event.key === ' ' || event.key === ',' || event.key === '،') {
      if (query.trim().length > 0) {
        event.preventDefault();
        commit(query);
      } else {
        event.preventDefault();
      }
      return;
    }
    if (event.key === 'Backspace' && !query && normalizedTags.length > 0) {
      event.preventDefault();
      removeTag(normalizedTags[normalizedTags.length - 1]);
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return;
    if (/[\s,،]/.test(text)) {
      event.preventDefault();
      commit(query ? `${query} ${text}` : text);
    }
  };

  return (
    <section
      dir="rtl"
      data-testid={`${testIdPrefix}-container`}
      className="rounded-2xl border border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] p-3 space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[var(--anki-text)]"
        >
          <Tag className="h-3.5 w-3.5 shrink-0 text-[var(--anki-amber)]" aria-hidden="true" />
          <span>{label}</span>
        </label>
        <span className="text-[11px] text-[var(--anki-text-muted)] tabular-nums" dir="ltr">
          {normalizedTags.length}/{MAX_ANKI_TAGS}
        </span>
      </div>

      <div
        className="relative flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface)] px-2.5 py-2 focus-within:border-[var(--anki-amber)]"
        onClick={() => inputRef.current?.focus()}
      >
        {normalizedTags.map(tag => (
          <span
            key={tag.toLowerCase()}
            data-testid={`${testIdPrefix}-chip`}
            className="inline-flex max-w-full items-center gap-1 rounded-full border border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--anki-text)]"
          >
            <bdi dir="ltr" className="truncate">{tag}</bdi>
            <button
              type="button"
              disabled={disabled}
              aria-label={`إزالة الوسم ${tag}`}
              data-testid={`${testIdPrefix}-remove-${tag}`}
              onClick={e => {
                e.stopPropagation();
                removeTag(tag);
              }}
              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--anki-text-muted)] hover:bg-black/10 hover:text-[var(--anki-again)] cursor-pointer disabled:opacity-40"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </span>
        ))}

        <input
          ref={inputRef}
          id={inputId}
          type="text"
          dir="auto"
          role="combobox"
          aria-expanded={open && suggestions.length > 0}
          aria-controls={listboxId}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled || normalizedTags.length >= MAX_ANKI_TAGS}
          maxLength={MAX_ANKI_TAG_LENGTH}
          data-testid={`${testIdPrefix}-input`}
          value={query}
          placeholder={normalizedTags.length === 0 ? 'أضف وسماً واضغط Enter أو مسافة (مثل SMLE::Cardio)' : 'إضافة وسم…'}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setTimeout(() => setOpen(false), 120);
          }}
          onChange={e => {
            const val = e.target.value;
            if (/[ ,،]/.test(val)) {
              commit(val);
            } else {
              setError('');
              setQuery(val);
              setOpen(true);
            }
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          className="min-w-[140px] flex-1 bg-transparent py-1 text-xs sm:text-sm text-[var(--anki-text)] outline-none placeholder:text-[var(--anki-text-muted)] disabled:opacity-50"
        />

        {open && suggestions.length > 0 && (
          <ul
            id={listboxId}
            role="listbox"
            data-testid={`${testIdPrefix}-suggestions`}
            className="absolute inset-x-0 top-full z-30 mt-1 max-h-48 overflow-y-auto rounded-xl border border-[var(--anki-border)] bg-[var(--anki-surface)] p-1 shadow-lg"
          >
            {suggestions.map((candidate, index) => (
              <li
                key={candidate.toLowerCase()}
                role="option"
                aria-selected={index === activeIndex}
                onMouseDown={e => {
                  e.preventDefault();
                  commit(candidate);
                }}
                className={`flex min-h-9 cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-xs sm:text-sm ${
                  index === activeIndex
                    ? 'bg-[var(--anki-amber-bg)] font-semibold text-[var(--anki-text)]'
                    : 'text-[var(--anki-text)] hover:bg-[var(--anki-surface-subtle)]'
                }`}
              >
                <bdi dir="ltr" className="truncate">{candidate}</bdi>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && (
        <p role="alert" data-testid={`${testIdPrefix}-error`} className="text-[11px] font-medium text-[var(--anki-again)]">
          {error}
        </p>
      )}
    </section>
  );
}
