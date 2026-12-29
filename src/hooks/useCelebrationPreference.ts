import { useEffect, useState } from 'react';

export const CELEBRATION_STORAGE_KEY = 'iqa_celebrations_v1';

export function loadCelebrationPreference(storage = typeof localStorage === 'undefined' ? undefined : localStorage): boolean {
  try {
    return storage?.getItem(CELEBRATION_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function useCelebrationPreference() {
  const [enabled, setEnabled] = useState(loadCelebrationPreference);
  useEffect(() => {
    try {
      localStorage.setItem(CELEBRATION_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch {
      // The current tab can still use the selected preference.
    }
  }, [enabled]);
  return { enabled, setEnabled };
}
