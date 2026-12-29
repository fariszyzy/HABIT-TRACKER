import { useEffect, useState } from 'react';
import { crystalDewAudio } from '../utils/crystalDewAudio';

export const SOUND_STORAGE_KEY = 'iqa_sound_effects_v1';

export function loadSoundPreference(
  storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage,
): boolean {
  try {
    const raw = storage?.getItem(SOUND_STORAGE_KEY);
    return raw !== 'off' && raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

export function useSoundPreference() {
  const [enabled, setEnabled] = useState(loadSoundPreference);

  useEffect(() => {
    crystalDewAudio.setEnabled(enabled);
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch {
      // Keep the current tab's selection if storage is unavailable.
    }
  }, [enabled]);

  return { enabled, setEnabled };
}
