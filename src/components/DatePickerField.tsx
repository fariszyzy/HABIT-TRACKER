import { Calendar } from 'lucide-react';
import { formatArabicShortDate } from '../utils/habitEngine';

interface DatePickerFieldProps {
  id?: string;
  value: string;
  min?: string;
  max?: string;
  ariaLabel?: string;
  onChange: (value: string) => void;
  className?: string;
}

function formatArabicDateWithYear(dateKey: string): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return 'اختر التاريخ';
  return `${formatArabicShortDate(dateKey)} ${dateKey.slice(0, 4)}`;
}

export function DatePickerField({
  id,
  value,
  min,
  max,
  ariaLabel,
  onChange,
  className = '',
}: DatePickerFieldProps) {
  return (
    <div
      className={`relative flex items-center justify-center gap-2 rounded-xl border border-[#1C1917]/12 bg-[#FAF8F4] text-[#1C1917] transition-colors focus-within:border-[#1C1917] focus-within:ring-2 focus-within:ring-[#1C1917]/10 hover:border-[#1C1917]/25 overflow-hidden ${className}`}
    >
      <Calendar className="w-4 h-4 text-[#78716C] shrink-0 pointer-events-none" aria-hidden="true" />
      <span className="text-xs sm:text-sm font-medium tabular-nums pointer-events-none select-none leading-none">
        {formatArabicDateWithYear(value)}
      </span>
      <input
        id={id}
        type="date"
        value={value}
        min={min}
        max={max}
        aria-label={ariaLabel}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
        }}
        onClick={(e) => {
          try {
            (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
          } catch {
            // Safari / iOS opens the native date picker automatically on tap
          }
        }}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      />
    </div>
  );
}
