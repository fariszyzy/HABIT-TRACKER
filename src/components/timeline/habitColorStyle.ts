import type { CSSProperties } from 'react';
import { HABIT_CONSTRAINTS } from '../../types/habit';

export function habitColorStyle(color: string): CSSProperties {
  const hex = HABIT_CONSTRAINTS.colorPattern.test(color) ? color : '#0F8A5F';
  return {
    '--eq-tl-habit-color': hex,
  } as CSSProperties;
}
