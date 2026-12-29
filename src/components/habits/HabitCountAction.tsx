import type { CSSProperties } from 'react';
import { Check, Minus, Plus, Snowflake } from 'lucide-react';
import type { CellStatus, Habit, HabitDayProgress } from '../../types/habit';
import { runCelebrationBatch, setCelebrationOrigin } from '../../utils/celebration';
import { progressRatio } from '../../utils/habitProgress';
import { HABIT_STATUS_LABEL, HabitDoneGlyph } from './HabitHaloStrip';

export const MAX_SEGMENTED_TARGET = 5;

const arabicDigits = new Intl.NumberFormat('ar-u-nu-arab', { useGrouping: false });

export function formatHabitCount({ count, target }: HabitDayProgress) {
  return `${arabicDigits.format(count)} / ${arabicDigits.format(target)}`;
}

export function formatCompactHabitCount({ count, target }: HabitDayProgress) {
  return `${arabicDigits.format(count)}/${arabicDigits.format(target)}`;
}

export function shouldUseContinuousProgressBar(target: number): boolean {
  return target > MAX_SEGMENTED_TARGET;
}

export function getSegmentTapTargetCount(currentCount: number, segmentNumber: number, target: number): number {
  const clampedTarget = Math.max(1, target);
  const clampedCurrent = Math.max(0, Math.min(currentCount, clampedTarget));
  const step = Math.max(1, Math.min(segmentNumber, clampedTarget));
  return step === clampedCurrent ? step - 1 : step;
}

export function getCountAdjustmentSteps(currentCount: number, nextCount: number): Array<1 | -1> {
  const diff = nextCount - currentCount;
  if (diff === 0) return [];
  const step: 1 | -1 = diff > 0 ? 1 : -1;
  return Array.from({ length: Math.abs(diff) }, () => step);
}

function getProgressState(count: number, ratio: number): 'empty' | 'partial' | 'qualified' | 'full' {
  if (ratio === 1) return 'full';
  if (ratio >= 0.5) return 'qualified';
  return count > 0 ? 'partial' : 'empty';
}

export function HabitCountToggle({ habit, progress, status, disabled, onIncrement }: {
  habit: Habit;
  progress: HabitDayProgress;
  status: CellStatus;
  disabled: boolean;
  onIncrement: () => void;
}) {
  const { count, target } = progress;
  const full = count >= target;
  const partial = count > 0 && !full;
  const frozen = status === 'excused';
  const inactive = disabled && !full && !frozen;
  const label = full
    ? `اكتمل هدف ${habit.title}`
    : frozen || inactive
      ? `${HABIT_STATUS_LABEL[status]}، ${habit.title}`
      : `زيادة عداد ${habit.title} (${formatCompactHabitCount(progress)})`;

  return (
    <button
      type="button"
      className="eq-h-toggle eq-h-count-tile"
      data-status={full ? 'completed' : frozen ? 'excused' : status}
      data-progress-state={full ? 'full' : partial ? 'partial' : 'empty'}
      data-testid={'habit-increment-' + habit.id}
      style={{ '--eq-h-color': habit.color } as CSSProperties}
      disabled={disabled || full}
      aria-pressed={full ? true : !disabled ? false : undefined}
      aria-label={label}
      title={label}
      onClick={(event) => {
        setCelebrationOrigin(habit.id, event.currentTarget);
        onIncrement();
      }}
    >
      {full
        ? <HabitDoneGlyph quit={habit.habitType === 'quit'} />
        : frozen
          ? <Snowflake size={15} aria-hidden="true" />
          : inactive
            ? <Minus size={14} aria-hidden="true" />
            : <Plus size={17} aria-hidden="true" />}
    </button>
  );
}

export function HabitSegmentedProgress({ habit, progress, disabled, onAdjust }: {
  habit: Habit;
  progress: HabitDayProgress;
  disabled: boolean;
  onAdjust: (delta: 1 | -1) => void;
}) {
  const { count, target } = progress;
  const ratio = progressRatio(progress);
  const state = getProgressState(count, ratio);
  const continuous = shouldUseContinuousProgressBar(target);
  const compactLabel = formatCompactHabitCount(progress);
  const fullLabel = formatHabitCount(progress);

  const isPenultimate = target >= 2 && count === target - 1 && !disabled;

  const handleSegmentTap = (segmentNumber: number, targetEl: HTMLElement) => {
    if (disabled) return;
    const nextCount = getSegmentTapTargetCount(count, segmentNumber, target);
    const steps = getCountAdjustmentSteps(count, nextCount);
    if (steps.length === 0) return;
    setCelebrationOrigin(habit.id, targetEl);
    runCelebrationBatch(() => {
      for (const delta of steps) {
        onAdjust(delta);
      }
    });
  };

  return (
    <div
      className="eq-h-seg-control"
      data-testid={'habit-count-' + habit.id}
      data-state={state}
      data-mode={continuous ? 'continuous' : 'segmented'}
      style={{ '--eq-h-color': habit.color, '--eq-h-progress': `${ratio * 100}%` } as CSSProperties}
    >
      {continuous ? (
        <div
          className="eq-h-seg-continuous"
          data-testid={'habit-progress-bar-' + habit.id}
          aria-hidden="true"
        >
          <span className="eq-h-seg-continuous-fill" />
        </div>
      ) : (
        <div
          className="eq-h-seg-bar"
          role="group"
          data-count={target}
          aria-label={`تقدّم ${habit.title}`}
        >
          {Array.from({ length: target }, (_, index) => {
            const segmentNumber = index + 1;
            const filled = index < count;
            const isCurrentEdge = segmentNumber === count;
            const isPenultimateTarget = isPenultimate && index === count;
            const nextCount = getSegmentTapTargetCount(count, segmentNumber, target);
            const segLabel = isCurrentEdge
              ? `إنقاص ${habit.title} إلى ${arabicDigits.format(nextCount)} من ${arabicDigits.format(target)}`
              : `تعيين ${habit.title} إلى ${arabicDigits.format(nextCount)} من ${arabicDigits.format(target)}`;

            return (
              <button
                key={segmentNumber}
                type="button"
                className="eq-h-seg-btn"
                disabled={disabled}
                data-filled={filled}
                data-active-edge={isCurrentEdge || undefined}
                data-penultimate={isPenultimateTarget || undefined}
                data-testid={`habit-segment-${habit.id}-${segmentNumber}`}
                aria-pressed={filled}
                aria-label={segLabel}
                title={segLabel}
                onClick={(event) => handleSegmentTap(segmentNumber, event.currentTarget)}
              >
                <span className="eq-h-seg-pill" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}

      <bdi
        dir="ltr"
        className="eq-h-seg-count eq-ltr-iso eq-tabular"
        role="progressbar"
        aria-label={habit.title}
        aria-valuemin={0}
        aria-valuemax={target}
        aria-valuenow={count}
        aria-valuetext={fullLabel}
      >
        {compactLabel}
      </bdi>

      {count > 0 && !disabled && (
        <button
          type="button"
          className="eq-h-seg-dec"
          data-testid={'habit-decrement-' + habit.id}
          aria-label={`إنقاص عداد ${habit.title}`}
          title={`إنقاص عداد ${habit.title}`}
          onClick={() => onAdjust(-1)}
        >
          <span className="eq-h-seg-dec-glyph" aria-hidden="true">
            <Minus size={11} strokeWidth={2.5} />
          </span>
        </button>
      )}

      {isPenultimate && (
        <span
          className="eq-h-penultimate-cue"
          data-testid={'habit-penultimate-cue-' + habit.id}
          role="status"
          aria-live="polite"
        >
          باقي خطوة واحدة! 🔥
        </span>
      )}
    </div>
  );
}

export function HabitCountAction({ habit, progress, disabled, frozen, onAdjust }: {
  habit: Habit; progress: HabitDayProgress; disabled: boolean; frozen?: boolean;
  onAdjust: (delta: 1 | -1) => void;
}) {
  const { count, target } = progress;
  const ratio = progressRatio(progress);
  const full = ratio === 1;
  const label = formatHabitCount(progress);
  return <div className="eq-h-count" data-testid={'habit-count-' + habit.id}
    data-state={getProgressState(count, ratio)}
    style={{ '--eq-h-color': habit.color, '--eq-h-progress': ratio * 100 + '%' } as CSSProperties}>
    <button type="button" className="eq-h-toggle eq-h-count-plus" disabled={disabled || full}
      data-status={full ? 'completed' : frozen ? 'excused' : undefined} data-testid={'habit-increment-' + habit.id}
      aria-label={full ? `اكتمل هدف ${habit.title}` : `زيادة عداد ${habit.title}`} onClick={() => onAdjust(1)}>
      {full ? <Check size={18} aria-hidden="true" /> : frozen ? <Snowflake size={15} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
    </button>
    <bdi dir="ltr" className="eq-h-count-badge" role="progressbar" aria-label={habit.title}
      aria-valuemin={0} aria-valuemax={target} aria-valuenow={count} aria-valuetext={label}>{label}</bdi>
    <button type="button" className="eq-h-toggle eq-h-count-minus" disabled={disabled || count === 0}
      data-testid={'habit-decrement-' + habit.id} aria-label={`إنقاص عداد ${habit.title}`} onClick={() => onAdjust(-1)}>
      <Minus size={16} aria-hidden="true" />
    </button>
  </div>;
}
