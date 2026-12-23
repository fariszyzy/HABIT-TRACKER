import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpLeft,
  Bell,
  Flame,
  Pencil,
  ShieldCheck,
  Snowflake,
} from 'lucide-react';
import {
  ARABIC_WEEKDAYS,
  CellStatus,
  Habit,
  HabitExcusesMap,
  HabitLogNotesMap,
  HabitLogsMap,
  HabitWeekBreakdown,
} from '../types/habit';
import { formatConsecutiveDays } from '../utils/arabicGrammar';
import {
  computeHabitStreak,
  describeHabitCadence,
  describeHabitDuration,
  formatArabicShortDate,
  getHabitLifecycleState,
  isHabitScheduledOnDate,
  makeLogKey,
} from '../utils/habitEngine';
import { resolveHabitIcon } from '../utils/habitIcons';

interface HabitCardProps {
  habit: Habit;
  weekDates: string[];
  breakdown: HabitWeekBreakdown;
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  logNotes: HabitLogNotesMap;
  todayKey: string;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveOrder?: (habitId: string, direction: 'up' | 'down') => void;
  onToggleDay: (habitId: string, dateKey: string) => void;
  onEdit: (habit: Habit) => void;
  smleProgress?: { done: number; goal: number };
  onOpenSmle?: () => void;
}

export function HabitCard({
  habit,
  weekDates,
  breakdown,
  logs,
  excuses,
  logNotes,
  todayKey,
  canMoveUp = false,
  canMoveDown = false,
  onMoveOrder,
  onToggleDay,
  onEdit,
  smleProgress,
  onOpenSmle,
}: HabitCardProps) {
  const [burstCell, setBurstCell] = useState<string | null>(null);
  const Icon = resolveHabitIcon(habit.icon, habit.habitType);
  const lifecycle = getHabitLifecycleState(habit, todayKey);
  const isQuit = habit.habitType === 'quit';
  const pct = breakdown.elapsedPercentage;
  const barWidth = pct !== null ? pct : 0;
  const streak = computeHabitStreak(habit, logs, todayKey, excuses);

  const handleDayClick = (dateKey: string, status: CellStatus) => {
    if (status === 'rest' || status === 'outside' || status === 'upcoming') return;
    if (status !== 'completed') {
      setBurstCell(dateKey);
      window.setTimeout(() => {
        setBurstCell((prev) => (prev === dateKey ? null : prev));
      }, 380);
    }
    onToggleDay(habit.id, dateKey);
  };

  return (
    <article
      className="card-editorial rounded-2xl p-5 flex flex-col justify-between gap-4 animate-card-reveal"
      data-testid={`habit-card-${habit.id}`}
    >
      {/* Top Row: User-Chosen Vector Icon + Title & Cadence + Elapsed Percentage */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-300"
            style={{
              backgroundColor: pct === 100 ? habit.color : `${habit.color}18`,
              color: pct === 100 ? '#FFFFFF' : habit.color,
            }}
            aria-hidden="true"
          >
            <Icon className="w-5 h-5" strokeWidth={1.9} />
          </div>

          <div className="min-w-0">
            <h2 className="font-display text-[15px] font-bold text-[#1C1917] leading-snug break-words">
              {habit.title}
            </h2>
            <p className="text-xs text-[#78716C] mt-0.5 truncate">
              {isQuit ? 'قطع عادة · ' : ''}
              {describeHabitCadence(habit)}
            </p>
          </div>
        </div>

        {/* Clean Unboxed Tabular Percentage or Arabic Status */}
        <div className="text-left shrink-0 pt-0.5">
          <div
            className={`${
              lifecycle === 'upcoming'
                ? 'font-sans text-xs font-semibold'
                : 'font-mono text-sm font-semibold tabular-nums'
            } transition-colors duration-300`}
            style={{
              color:
                lifecycle === 'upcoming'
                  ? '#A68460'
                  : pct === 100
                    ? '#0F8A5F'
                    : pct !== null
                      ? '#1C1917'
                      : '#A8A29E',
            }}
          >
            {lifecycle === 'upcoming' ? 'قادمة' : pct !== null ? `${pct}%` : '—'}
          </div>
          {breakdown.elapsedScheduled > 0 && (
            <div className="font-mono text-[11px] text-[#A8A29E] tabular-nums">
              {breakdown.elapsedCompleted}/{breakdown.elapsedScheduled}
            </div>
          )}
        </div>
      </div>

      {/* Interactive 7-Day Chromatic Rhythm Strip (or Upcoming Project Schedule Preview) */}
      {lifecycle === 'upcoming' ? (
        <div
          className="rounded-xl bg-[#FAF8F4] border border-[#1C1917]/[0.06] px-3.5 py-3 flex items-center justify-between gap-3"
          aria-label={`موعد بداية المشروع ${formatArabicShortDate(habit.startDate)}`}
        >
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-semibold text-[#1C1917]">
              تبدأ في {formatArabicShortDate(habit.startDate)}
            </div>
            <div className="text-[11px] text-[#78716C] truncate">
              {habit.endDate
                ? `حتى ${formatArabicShortDate(habit.endDate)}`
                : 'مجدولة للتكرار المستمر'}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
            {weekDates.map((dk, idx) => {
              const scheduled = isHabitScheduledOnDate(habit, dk);
              return (
                <span
                  key={dk}
                  title={ARABIC_WEEKDAYS[idx].full}
                  className="w-5 h-5 rounded-md text-[10px] font-medium flex items-center justify-center"
                  style={
                    scheduled
                      ? { backgroundColor: `${habit.color}20`, color: habit.color }
                      : { backgroundColor: '#EFEAE2', color: '#A8A29E' }
                  }
                >
                  {ARABIC_WEEKDAYS[idx].letter}
                </span>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          className="grid grid-cols-7 gap-1.5"
          role="group"
          aria-label={`أيام الأسبوع لعادة ${habit.title}`}
        >
          {weekDates.map((dateKey, idx) => {
            const status = breakdown.cells[dateKey] ?? 'outside';
            const isToday = dateKey === todayKey;
            const isInteractive =
              status === 'completed' ||
              status === 'excused' ||
              status === 'due_today' ||
              status === 'missed';
            const isBursting = burstCell === dateKey;
            const dayInfo = ARABIC_WEEKDAYS[idx];
            const shortDate = formatArabicShortDate(dateKey);
            const hasCellNote = Boolean(logNotes[makeLogKey(habit.id, dateKey)]?.trim());

            const statusLabel =
              status === 'completed'
                ? isQuit
                  ? 'امتنعت بنجاح — اضغط للتراجع'
                  : 'منجز — اضغط للتراجع'
                : status === 'excused'
                  ? 'يوم عذر (تجميد) — لا يُحتسب في النسبة — اضغط لتسجيل الإنجاز'
                  : status === 'due_today'
                    ? isQuit
                      ? 'مجدول اليوم — اضغط لتسجيل الامتناع'
                      : 'مجدول اليوم — اضغط للإنجاز'
                    : status === 'missed'
                      ? 'غير منجز — اضغط لتسجيل الإنجاز'
                      : status === 'rest'
                        ? 'يوم راحة'
                        : status === 'upcoming'
                          ? 'يوم قادم في الأسبوع'
                          : 'خارج مدة العادة';

            return (
              <div key={dateKey} className="flex flex-col items-center gap-1">
                <span
                  className={`text-[11px] leading-none ${
                    isToday ? 'text-[#1C1917] font-bold' : 'text-[#A8A29E]'
                  }`}
                  title={dayInfo.full}
                >
                  {dayInfo.letter}
                </span>

                <button
                  type="button"
                  disabled={!isInteractive}
                  onClick={() => handleDayClick(dateKey, status)}
                  aria-label={`${habit.title} — ${dayInfo.full} ${shortDate}: ${statusLabel}`}
                  aria-pressed={status === 'completed'}
                  title={`${dayInfo.full} ${shortDate} · ${statusLabel}`}
                  className={`relative w-full h-10 rounded-[10px] flex items-center justify-center transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C1917] ${
                    isInteractive ? 'cursor-pointer active:scale-95' : 'cursor-default'
                  } ${isBursting ? 'animate-habit-pop' : ''}`}
                  style={
                    status === 'completed'
                      ? {
                          backgroundColor: habit.color,
                          color: '#FFFFFF',
                        }
                      : status === 'excused'
                        ? {
                            backgroundColor: '#EDF4FA',
                            border: '1px solid #93B8D8',
                            color: '#3B729E',
                          }
                        : status === 'due_today'
                          ? {
                              backgroundColor: `${habit.color}14`,
                              border: `1.5px solid ${habit.color}`,
                              color: habit.color,
                            }
                          : status === 'missed'
                            ? {
                                backgroundColor: '#F6F3EE',
                                border: '1px dashed rgba(28,25,23,0.22)',
                                color: '#78716C',
                              }
                            : status === 'rest'
                              ? {
                                  backgroundColor: '#F7F5F1',
                                  color: '#C8BEB0',
                                }
                              : status === 'upcoming'
                                ? {
                                    backgroundColor: '#FAF9F7',
                                    border: '1px solid rgba(28,25,23,0.06)',
                                    color: '#D6D0C6',
                                  }
                                : {
                                    backgroundColor: 'transparent',
                                    border: '1px solid rgba(28,25,23,0.04)',
                                    color: '#E7E1D7',
                                  }
                  }
                >
                  {isBursting && (
                    <span
                      className="pointer-events-none absolute inset-0 rounded-[10px] border-2 animate-ring-burst"
                      style={{ borderColor: habit.color }}
                      aria-hidden="true"
                    />
                  )}

                  {hasCellNote && (
                    <span
                      className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
                      style={{
                        backgroundColor:
                          status === 'completed' ? 'rgba(255,255,255,0.85)' : '#A68460',
                      }}
                      aria-hidden="true"
                    />
                  )}

                  {status === 'completed' &&
                    (isQuit ? (
                      <ShieldCheck className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M3.2 8.4L6.4 11.6L12.8 4.8"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="animate-check-draw"
                        />
                      </svg>
                    ))}

                  {status === 'excused' && (
                    <Snowflake className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                  )}

                  {status === 'due_today' && (
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: habit.color }}
                      aria-hidden="true"
                    />
                  )}

                  {status === 'missed' && (
                    <span className="text-xs font-mono leading-none" aria-hidden="true">
                      ·
                    </span>
                  )}

                  {status === 'rest' && (
                    <span className="w-2.5 h-[1.5px] bg-[#CFC6B8] rounded-full" aria-hidden="true" />
                  )}

                  {status === 'upcoming' && (
                    <span className="w-1 h-1 rounded-full bg-[#D8D1C6]" aria-hidden="true" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Linked SMLE Spaced Retrieval Quick Jump Strip */}
      {onOpenSmle && smleProgress && (
        <div className="rounded-xl bg-[#FAF8F4] border border-[#1C1917]/[0.07] px-3 py-2 flex items-center justify-between gap-2">
          <div className="text-xs text-[#57534E] min-w-0 truncate">
            <span>محاضرات اليوم: </span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                smleProgress.done >= smleProgress.goal ? 'text-[#0F8A5F]' : 'text-[#1C1917]'
              }`}
            >
              {smleProgress.done}/{smleProgress.goal}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSmle}
            data-testid="habit-jump-to-smle"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1C1917] hover:text-[#0F8A5F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>فتح طابور SMLE</span>
            <ArrowUpLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Signature Slim Progress Bar + Quiet Metadata Footer */}
      <div className="space-y-2.5 pt-0.5">
        <div
          className="h-[3.5px] w-full bg-[#EFEAE2] rounded-full overflow-hidden"
          aria-hidden="true"
        >
          <div
            className="h-full rounded-full transition-all duration-300 ease-out"
            style={{
              width: `${barWidth}%`,
              backgroundColor: habit.color,
            }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-xs text-[#78716C]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
            {streak >= 2 && (
              <>
                <span className="inline-flex items-center gap-1 text-[#A68460] font-medium tabular-nums shrink-0">
                  <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>
                    {isQuit
                      ? `امتناع ${formatConsecutiveDays(streak)}`
                      : formatConsecutiveDays(streak)}
                  </span>
                </span>
                <span className="text-[#D4CBC0]" aria-hidden="true">
                  ·
                </span>
              </>
            )}
            <span className="truncate">{describeHabitDuration(habit, todayKey)}</span>
            {habit.reminderTime && (
              <span
                className="inline-flex items-center gap-0.5 font-mono text-[11px] text-[#A8A29E] shrink-0"
                title={`تذكير يومي الساعة ${habit.reminderTime}`}
              >
                <Bell className="w-3 h-3" aria-hidden="true" />
                <span>{habit.reminderTime}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onMoveOrder && (canMoveUp || canMoveDown) && (
              <div className="flex items-center gap-0.5 ml-0.5">
                <button
                  type="button"
                  disabled={!canMoveUp}
                  onClick={() => onMoveOrder(habit.id, 'up')}
                  aria-label={`تقديم عادة ${habit.title} للأعلى`}
                  title="تقديم للأعلى"
                  className="w-6 h-6 rounded-md text-[#A8A29E] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-25 disabled:cursor-default"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canMoveDown}
                  onClick={() => onMoveOrder(habit.id, 'down')}
                  aria-label={`تأخير عادة ${habit.title} للأسفل`}
                  title="تأخير للأسفل"
                  className="w-6 h-6 rounded-md text-[#A8A29E] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-25 disabled:cursor-default"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => onEdit(habit)}
              aria-label={`تعديل عادة ${habit.title}`}
              className="inline-flex items-center gap-1 text-[#78716C] hover:text-[#1C1917] transition-colors shrink-0 py-1 px-1.5 -ml-1.5 rounded-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-[#1C1917]"
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              <span>تعديل</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
