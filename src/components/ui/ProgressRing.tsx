import type { CSSProperties } from 'react';

export type ProgressTone = 'accent' | 'success' | 'danger' | 'warning' | 'info' | 'upcoming';

interface ProgressRingProps {
  value: number;
  max?: number;
  size?: number;
  strokeWidth?: number;
  tone?: ProgressTone;
  label: string;
  centerLabel?: string;
}

export function ProgressRing({
  value, max = 100, size = 48, strokeWidth = 4, tone = 'accent', label, centerLabel,
}: ProgressRingProps) {
  const limit = Number.isFinite(max) && max > 0 ? max : 100;
  const current = Number.isFinite(value) ? Math.min(limit, Math.max(0, value)) : 0;
  const percent = current / limit * 100;
  const diameter = Math.max(2, size);
  const stroke = Math.min(Math.max(1, strokeWidth), diameter / 2);
  const center = diameter / 2;
  const circle = { cx: center, cy: center, r: center - stroke / 2, strokeWidth: stroke, fill: 'none' };

  return (
    <span className="eq-progress" role="progressbar" aria-label={label} aria-valuemin={0}
      aria-valuemax={limit} aria-valuenow={current} aria-valuetext={centerLabel}
      style={{ '--eq-ring-color': `var(--eq-${tone})`, width: diameter, height: diameter } as CSSProperties}>
      <svg viewBox={`0 0 ${diameter} ${diameter}`} aria-hidden="true">
        <circle {...circle} stroke="var(--eq-border)" />
        {percent > 0 && <circle {...circle} stroke="var(--eq-ring-color)" pathLength={100}
          strokeDasharray={`${percent} 100`} strokeLinecap="round"
          transform={`rotate(-90 ${center} ${center})`} />}
      </svg>
      <bdi dir="ltr" className="eq-progress-label eq-tabular" aria-hidden="true">
        {centerLabel ?? `${Math.round(percent)}%`}
      </bdi>
    </span>
  );
}
