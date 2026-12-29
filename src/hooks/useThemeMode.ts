import { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
/** @deprecated Use ResolvedTheme for resolved mode or ThemePreference for stored choice. */
export type ThemeMode = ResolvedTheme;

export const THEME_STORAGE_KEY = 'iqa_theme_mode_v1';
export const LIGHT_THEME_COLOR = '#F6F4EE';
export const DARK_THEME_COLOR = '#202120';

export function parseStoredThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  return 'system';
}

export function resolveThemePreference(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyResolvedTheme(resolved: ResolvedTheme, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): void {
  if (!doc) return;
  const root = doc.documentElement;
  root.setAttribute('data-theme', resolved);
  root.classList?.toggle?.('dark', resolved === 'dark');
  const color = resolved === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', color);
  }
}

export function loadInitialThemePreference(): ThemePreference {
  try {
    return parseStoredThemePreference(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function useThemeMode() {
  const [preference, setPreference] = useState<ThemePreference>(() => loadInitialThemePreference());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => getSystemPrefersDark());

  useEffect(() => {
    if (preference !== 'system') return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemPrefersDark(mq.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [preference]);

  const resolvedTheme = resolveThemePreference(preference, systemPrefersDark);

  useEffect(() => {
    applyResolvedTheme(resolvedTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // ignore storage errors
    }
  }, [preference, resolvedTheme]);

  const toggleTheme = useCallback(() => {
    setPreference((prev) => {
      const current = resolveThemePreference(prev, getSystemPrefersDark());
      return current === 'dark' ? 'light' : 'dark';
    });
  }, []);

  return {
    theme: resolvedTheme,
    resolvedTheme,
    preference,
    setPreference,
    setTheme: setPreference,
    toggleTheme,
  };
}
