import React, { useCallback, useLayoutEffect, useRef } from 'react';
import { ensureElementVisibleInScrollParent } from '../utils/keyboardViewport';

export interface AutoGrowHeightResult {
  height: number;
  scrollable: boolean;
}

export function computeAutoGrowHeight(
  scrollHeight: number,
  minHeight: number,
  maxHeight: number
): AutoGrowHeightResult {
  const safeMin = Math.max(0, Math.round(minHeight));
  const safeMax = Math.max(safeMin, Math.round(maxHeight));
  const raw = Math.max(safeMin, Math.ceil(scrollHeight));
  if (raw > safeMax) {
    return { height: safeMax, scrollable: true };
  }
  return { height: raw, scrollable: false };
}

export function flattenSingleLineText(text: string): string {
  return text.replace(/\r?\n+/g, ' ');
}

export interface AutoGrowTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /**
   * When true, starts as a sleek 1-line field, wraps long text across lines so the
   * entire value remains readable, blocks raw newlines, and submits the enclosing form on Enter.
   */
  singleLine?: boolean;
  /** Minimum pixel height before expanding (optional; falls back to CSS min-height). */
  minHeight?: number;
  /** Maximum pixel height before internal scrolling engages. */
  maxHeight?: number;
  /** Optional callback triggered when Enter (without Shift) is pressed in singleLine mode. */
  onEnterSubmit?: () => void;
}

export const AutoGrowTextarea = React.forwardRef<HTMLTextAreaElement, AutoGrowTextareaProps>(
  function AutoGrowTextarea(
    {
      singleLine = false,
      minHeight,
      maxHeight,
      onEnterSubmit,
      className = '',
      rows,
      style,
      value,
      defaultValue,
      onChange,
      onInput,
      onKeyDown,
      onFocus,
      ...rest
    },
    forwardedRef
  ) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const resolvedMaxHeight = maxHeight ?? (singleLine ? 220 : 360);
    const resolvedRows = rows ?? (singleLine ? 1 : 3);

    const assignRef = useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef]
    );

    const resizeNow = useCallback(
      (keepVisible = false) => {
        const el = innerRef.current;
        if (!el || typeof window === 'undefined') return;
        const computed = window.getComputedStyle(el);
        const cssMin = Number.parseFloat(computed.minHeight) || 0;
        const borderY =
          (Number.parseFloat(computed.borderTopWidth) || 0) +
          (Number.parseFloat(computed.borderBottomWidth) || 0);
        const effectiveMin = Math.max(minHeight ?? 0, cssMin);

        el.style.height = 'auto';
        const contentHeight = el.scrollHeight + (computed.boxSizing === 'border-box' ? borderY : 0);
        const { height, scrollable } = computeAutoGrowHeight(
          contentHeight,
          effectiveMin,
          resolvedMaxHeight
        );
        el.style.height = `${height}px`;
        el.style.overflowY = scrollable ? 'auto' : 'hidden';

        if (keepVisible && document.activeElement === el) {
          ensureElementVisibleInScrollParent(el, 'auto');
        }
      },
      [minHeight, resolvedMaxHeight]
    );

    useLayoutEffect(() => {
      resizeNow(false);
    }, [value, defaultValue, resizeNow]);

    useLayoutEffect(() => {
      const el = innerRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;
      let prevWidth = el.clientWidth;
      let resizeFrame = 0;
      const observer = new ResizeObserver(() => {
        if (!innerRef.current) return;
        const w = innerRef.current.clientWidth;
        if (w !== prevWidth) {
          prevWidth = w;
          // Apply the height outside ResizeObserver delivery so WebKit can finish its layout pass.
          cancelAnimationFrame(resizeFrame);
          resizeFrame = requestAnimationFrame(() => resizeNow(false));
        }
      });
      observer.observe(el);
      return () => {
        observer.disconnect();
        cancelAnimationFrame(resizeFrame);
      };
    }, [resizeNow]);

    const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      if (singleLine && /[\r\n]/.test(e.target.value)) {
        const cleaned = flattenSingleLineText(e.target.value);
        e.target.value = cleaned;
      }
      onChange?.(e);
      resizeNow(true);
    };

    const handleInput: React.InputEventHandler<HTMLTextAreaElement> = (e) => {
      onInput?.(e);
      resizeNow(true);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      onKeyDown?.(e);
      if (e.defaultPrevented) return;
      if (singleLine && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (onEnterSubmit) {
          onEnterSubmit();
        } else {
          e.currentTarget.form?.requestSubmit();
        }
      }
    };

    const handleFocus = (e: React.FocusEvent<HTMLTextAreaElement>) => {
      onFocus?.(e);
      resizeNow(false);
    };

    const mergedClassName = [
      'ht-autogrow',
      singleLine ? 'ht-autogrow-single' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <textarea
        ref={assignRef}
        rows={resolvedRows}
        value={value}
        defaultValue={defaultValue}
        onChange={handleChange}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onFocus={handleFocus}
        className={mergedClassName}
        style={minHeight !== undefined ? { minHeight, ...style } : style}
        {...rest}
      />
    );
  }
);
