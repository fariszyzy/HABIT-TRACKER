import type { CSSProperties } from 'react';
import { HABIT_CONSTRAINTS } from '../../types/habit';

export function habitColorStyle(color: string): CSSProperties {
  // Keep the original color visible even when its luminance is close to the page background.
  const hex = HABIT_CONSTRAINTS.colorPattern.test(color) ? color : '#0F8A5F';
  const channels = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255);
  const [r, g, b] = channels.map(channel =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return {
    '--eq-tl-habit-color': hex,
    '--eq-tl-habit-backdrop': luminance > 0.179 ? '#000' : '#fff',
  } as CSSProperties;
}
