import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Flame,
  MessageSquarePlus,
  Pencil,
  ShieldCheck,
  Snowflake,
  X,
} from 'lucide-react';
import {
  ARABIC_WEEKDAYS,
  DayNotesMap,
  Habit,
  HabitExcusesMap,
  HabitLogNotesMap,
  HabitLogsMap,
  HABIT_CONSTRAINTS,
} from '../types/habit';
import {
  formatConsecutiveDays,
  formatScheduledRatioPhrase,
} from '../utils/arabicGrammar';
import {
  addDays,
  computeDaySnapshot,
  computeHabitStreak,
  describeHabitCadence,
  formatArabicShortDate,
  getWeekdayIndex,
  makeLogKey,
} from '../utils/habitEngine';
import { resolveHabitIcon } from '../utils/habitIcons';
import { DatePickerField } from './DatePickerField';

interface DayDetailDrawerProps {
  dateKey: string | null;
  todayKey: string;
  habits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  logNotes: HabitLogNotesMap;
  dayNotes: DayNotesMap;
  onClose: () => void;
  onSelectDate: (nextDateKey: string) => void;
  onToggleDay: (habitId: string, dateKey: string) => void;
  onToggleExcused: (habitId: string, dateKey: string) => void;
  onSaveHabitLogNote: (habitId: string, dateKey: string, note: string) => Promise<void>;
  onSaveDayNote: (dateKey: string, content: string) => Promise<void>;
  onEditHabit?: (habit: Habit) => void;
}

type DrawerHabitFilter = 'all' | 'pending' | 'done' | 'excused';

export function DayDetailDrawer({
  dateKey,
  todayKey,
  habits,
  logs,
  excuses,
  logNotes,
  dayNotes,
  onClose,
  onSelectDate,
  onToggleDay,
  onToggleExcused,
  onSaveHabitLogNote,
  onSaveDayNote,
  onEditHabit,
}: DayDetailDrawerProps) {
  const [statusFilter, setStatusFilter] = useState<DrawerHabitFilter>('all');
  const [animatingId, setAnimatingId] = useState<string | null>(null);
  const [dayDraft, setDayDraft] = useState('');
  const [dayNoteSaved, setDayNoteSaved] = useState(false);
  const [editingHabitNoteId, setEditingHabitNoteId] = useState<string | null>(null);
  const [habitNoteDraft, setHabitNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    if (!dateKey) return;
    setDayDraft(dayNotes[dateKey] || '');
    setDayNoteSaved(false);
    setEditingHabitNoteId(null);
    setHabitNoteDraft('');
  }, [dateKey, dayNotes]);

  useEffect(() => {
    if (!dateKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dateKey, onClose]);

  const snap = useMemo(
    () => (dateKey ? computeDaySnapshot(habits, logs, dateKey, excuses) : null),
    [dateKey, habits, logs, excuses]
  );

  const excusedCount = snap?.excusedHabits.length ?? 0;

  useEffect(() => {
    if (statusFilter === 'excused' && excusedCount === 0) {
      setStatusFilter('all');
    }
  }, [statusFilter, excusedCount]);

  const displayedHabits = useMemo(() => {
    if (!snap || !dateKey) return [];
    if (statusFilter === 'all') return snap.dueHabits;
    return snap.dueHabits.filter((habit) => {
      const logKey = makeLogKey(habit.id, dateKey);
      const isDone = Boolean(logs[logKey]);
      const isExcused = !isDone && Boolean(excuses[logKey]);
      if (statusFilter === 'done') return isDone;
      if (statusFilter === 'excused') return isExcused;
      return !isDone && !isExcused;
    });
  }, [snap, dateKey, statusFilter, logs, excuses]);

  if (!dateKey || !snap) return null;

  const isFuture = dateKey > todayKey;
  const isToday = dateKey === todayKey;
  const weekday = ARABIC_WEEKDAYS[getWeekdayIndex(dateKey)];
  const effectiveTotal = snap.completedHabits.length + snap.uncompletedHabits.length;
  const completedCount = snap.completedHabits.length;
  const pendingCount = snap.uncompletedHabits.length;
  const streakReferenceDate = dateKey <= todayKey ? dateKey : todayKey;
  const dayNoteDirty = dayDraft.trim() !== (dayNotes[dateKey] || '').trim();

  const pctColor =
    snap.percentage === null
      ? '#A68460'
      : snap.percentage === 100
        ? '#0F8A5F'
        : snap.percentage >= 70
          ? '#A68460'
          : '#C5532A';

  const handleToggle = (habitId: string, currentlyDone: boolean) => {
    if (isFuture) return;
    if (!currentlyDone) {
      setAnimatingId(habitId);
      window.setTimeout(() => setAnimatingId((prev) => (prev === habitId ? null : prev)), 350);
    }
    onToggleDay(habitId, dateKey);
  };

  const handleSaveDayJournal = async () => {
    setSavingNote(true);
    try {
      await onSaveDayNote(dateKey, dayDraft);
      setDayNoteSaved(true);
      window.setTimeout(() => setDayNoteSaved(false), 2000);
    } finally {
      setSavingNote(false);
    }
  };

  const openHabitNoteEditor = (habitId: string) => {
    const existing = logNotes[makeLogKey(habitId, dateKey)] || '';
    setEditingHabitNoteId(habitId);
    setHabitNoteDraft(existing);
  };

  const handleSaveHabitNote = async (habitId: string) => {
    setSavingNote(true);
    try {
      await onSaveHabitLogNote(habitId, dateKey, habitNoteDraft);
      setEditingHabitNoteId(null);
    } finally {
      setSavingNote(false);
    }
  };

  const filterTabs: { id: DrawerHabitFilter; label: string; count: number }[] = [
    { id: 'all', label: 'الكل', count: snap.dueHabits.length },
    { id: 'pending', label: 'المتبقية', count: pendingCount },
    { id: 'done', label: 'المنجزة', count: completedCount },
    ...(excusedCount > 0 ? [{ id: 'excused' as const, label: 'مجمّدة', count: excusedCount }] : []),
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#1C1917]/35 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="day-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-[#FAF8F4] h-full flex flex-col shadow-2xl border-r border-[#1C1917]/10 animate-drawer-in">
        {/* Header: Day Summary + Date Picker Navigation + Chromatic Progress Bar */}
        <div className="px-5 pt-4 pb-3.5 bg-white border-b border-[#1C1917]/[0.07] space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h2
                id="day-detail-title"
                className="font-display text-lg sm:text-xl font-bold text-[#1C1917] leading-snug flex flex-wrap items-baseline gap-x-2"
              >
                <span className="tabular-nums" style={{ color: pctColor }}>
                  {snap.percentage !== null ? `${snap.percentage}%` : '—'}
                </span>
                <span>
                  {weekday.full}، {formatArabicShortDate(dateKey)}
                </span>
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#78716C] tabular-nums">
                <span>{isToday ? 'اليوم' : isFuture ? 'يوم قادم' : 'سجل يوم سابق'}</span>
                <span className="text-[#C8BEB0]" aria-hidden="true">
                  ·
                </span>
                <span>{formatScheduledRatioPhrase(completedCount, effectiveTotal)}</span>
                {excusedCount > 0 && (
                  <>
                    <span className="text-[#C8BEB0]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#3B729E] font-medium">
                      {excusedCount === 1
                        ? 'عذر واحد'
                        : excusedCount === 2
                          ? 'عذران'
                          : `${excusedCount} أعذار`}
                    </span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق تفاصيل اليوم"
              className="w-9 h-9 rounded-xl text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Date Switcher with Full DatePickerField & Jump-to-Today */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSelectDate(addDays(dateKey, -1))}
              aria-label="اليوم السابق"
              className="w-9 h-9 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/[0.08] text-[#57534E] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <DatePickerField
              value={dateKey}
              ariaLabel="اختيار تاريخ يوم للاستعراض"
              onChange={(nextDate) => onSelectDate(nextDate)}
              className="h-9 px-3 bg-[#FAF8F4] border-[#1C1917]/[0.09] min-w-[144px]"
            />

            <button
              type="button"
              onClick={() => onSelectDate(addDays(dateKey, 1))}
              aria-label="اليوم التالي"
              className="w-9 h-9 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/[0.08] text-[#57534E] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {!isToday && (
              <button
                type="button"
                onClick={() => onSelectDate(todayKey)}
                className="h-9 px-3.5 rounded-xl bg-[#1C1917] text-[#F6F3EE] text-xs font-medium hover:bg-[#292524] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                العودة لليوم
              </button>
            )}
          </div>

          {/* Slim Chromatic Daily Progress Bar */}
          <div
            className="h-2 w-full bg-[#EFEAE2] rounded-full overflow-hidden flex gap-[2px]"
            aria-hidden="true"
          >
            {effectiveTotal > 0 &&
              snap.completedHabits.map((h) => (
                <span
                  key={h.id}
                  className="h-full transition-all duration-300"
                  style={{
                    width: `${100 / effectiveTotal}%`,
                    backgroundColor: h.color,
                  }}
                />
              ))}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* General Daily Journal Note Card */}
          <section className="bg-white rounded-2xl border border-[#1C1917]/[0.07] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="drawer-day-note"
                className="inline-flex items-center gap-1.5 font-display text-sm font-bold text-[#1C1917]"
              >
                <FileText className="w-4 h-4 text-[#A68460] shrink-0" aria-hidden="true" />
                <span>مذكّرة يوم {weekday.full}</span>
              </label>
              {dayNoteSaved && (
                <span className="text-xs font-medium text-[#0F8A5F] whitespace-nowrap shrink-0">
                  تم الحفظ
                </span>
              )}
            </div>

            <textarea
              id="drawer-day-note"
              rows={2}
              value={dayDraft}
              maxLength={HABIT_CONSTRAINTS.dayNoteMaxLength}
              onChange={(e) => setDayDraft(e.target.value)}
              placeholder="اكتب إيش صار في هذا اليوم، مستوى طاقتك، أو أي تحديث مهم..."
              className="w-full p-3 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1C1917] resize-none leading-relaxed"
            />

            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-[11px] text-[#A8A29E] tabular-nums">
                {dayDraft.length}/{HABIT_CONSTRAINTS.dayNoteMaxLength}
              </span>
              <button
                type="button"
                disabled={savingNote || !dayNoteDirty}
                onClick={() => void handleSaveDayJournal()}
                className="h-9 px-4 rounded-full bg-[#1C1917] text-white text-xs font-semibold hover:bg-[#292524] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                حفظ ملاحظة اليوم
              </button>
            </div>
          </section>

          {/* Daily Scheduled Habits (Stable Order + Zero Truncation) */}
          <section className="space-y-3.5">
            {snap.dueHabits.length > 0 && (
              <div className="flex items-center justify-between gap-2 border-b border-[#1C1917]/[0.09]">
                <div
                  role="tablist"
                  aria-label="تصفية عادات هذا اليوم"
                  className="flex items-center gap-4 overflow-x-auto no-scrollbar -mb-px"
                >
                  {filterTabs.map((tab) => {
                    const active = statusFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setStatusFilter(tab.id)}
                        className={`relative py-2 text-xs sm:text-sm whitespace-nowrap shrink-0 inline-flex items-baseline gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'text-[#1C1917] font-semibold'
                            : 'text-[#78716C] hover:text-[#1C1917]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="font-mono text-[11px] text-[#A8A29E] tabular-nums">
                          {tab.count}
                        </span>
                        {active && (
                          <span
                            className="absolute bottom-0 inset-x-0 h-[2px] bg-[#1C1917]"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {snap.dueHabits.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#1C1917]/[0.06] p-6 text-center space-y-1.5">
                <p className="font-display text-sm font-bold text-[#1C1917]">
                  يوم هادئ بلا مهام مجدولة
                </p>
                <p className="text-xs text-[#78716C] leading-relaxed">
                  جميع عاداتك النشطة في يوم راحة في هذا التاريخ أو لم تبدأ بعد.
                </p>
              </div>
            ) : displayedHabits.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#1C1917]/[0.06] p-5 text-center space-y-2">
                <p className="text-xs text-[#57534E]">
                  {statusFilter === 'pending'
                    ? 'أنجزت جميع العادات المتبقية في هذا اليوم!'
                    : 'لا توجد عادات في هذا التصنيف.'}
                </p>
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className="h-8 px-3.5 rounded-full border border-[#1C1917]/15 text-xs font-medium text-[#1C1917] hover:bg-[#F6F3EE] transition-colors cursor-pointer whitespace-nowrap"
                >
                  عرض الكل
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {displayedHabits.map((habit) => {
                  const Icon = resolveHabitIcon(habit.icon, habit.habitType);
                  const logKey = makeLogKey(habit.id, dateKey);
                  const isCompleted = Boolean(logs[logKey]);
                  const isExcused = !isCompleted && Boolean(excuses[logKey]);
                  const savedNote = logNotes[logKey] || '';
                  const isEditingThisNote = editingHabitNoteId === habit.id;
                  const isPop = animatingId === habit.id;
                  const isQuit = habit.habitType === 'quit';
                  const streak = computeHabitStreak(habit, logs, streakReferenceDate, excuses);
                  const cadenceText = describeHabitCadence(habit);

                  const statusLabel = isCompleted
                    ? isQuit
                      ? 'امتنعت بنجاح'
                      : 'منجز'
                    : isExcused
                      ? 'يوم عذر / تجميد'
                      : isFuture
                        ? 'مجدول لاحقاً'
                        : isQuit
                          ? 'لم يُسجّل الامتناع'
                          : 'بانتظار الإنجاز';

                  return (
                    <article
                      key={habit.id}
                      className="rounded-2xl bg-white border border-[#1C1917]/[0.07] p-4 space-y-3 transition-colors"
                      style={
                        isCompleted
                          ? {
                              backgroundColor: `${habit.color}0B`,
                              borderColor: `${habit.color}36`,
                            }
                          : isExcused
                            ? {
                                backgroundColor: '#F3F8FC',
                                borderColor: '#93B8D860',
                              }
                            : undefined
                      }
                    >
                      {/* Top Content Row: Full Untruncated Title & Details */}
                      <div className="flex items-start gap-3.5">
                        <button
                          type="button"
                          disabled={isFuture}
                          onClick={() => handleToggle(habit.id, isCompleted)}
                          aria-label={`${isCompleted ? 'إلغاء' : 'تسجيل'} ${habit.title} ليوم ${weekday.full}`}
                          aria-pressed={isCompleted}
                          className={`relative w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-default active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C1917] ${
                            isPop ? 'animate-habit-pop' : ''
                          }`}
                          style={
                            isCompleted
                              ? { backgroundColor: habit.color, color: '#FFFFFF' }
                              : isExcused
                                ? {
                                    backgroundColor: '#EDF4FA',
                                    border: '1.5px solid #93B8D8',
                                    color: '#3B729E',
                                  }
                                : {
                                    backgroundColor: '#FFFFFF',
                                    border: `1.5px solid ${habit.color}`,
                                    color: habit.color,
                                  }
                          }
                        >
                          {isPop && (
                            <span
                              className="pointer-events-none absolute inset-0 rounded-xl border-2 animate-ring-burst"
                              style={{ borderColor: habit.color }}
                              aria-hidden="true"
                            />
                          )}
                          {isCompleted ? (
                            isQuit ? (
                              <ShieldCheck className="w-5 h-5" strokeWidth={2.2} />
                            ) : (
                              <Check className="w-5 h-5" strokeWidth={2.4} />
                            )
                          ) : isExcused ? (
                            <Snowflake className="w-4.5 h-4.5" strokeWidth={2} />
                          ) : (
                            <Icon className="w-4.5 h-4.5" strokeWidth={2} />
                          )}
                        </button>

                        <div className="flex-1 min-w-0 pt-0.5">
                          <h3
                            className={`font-display text-[15px] font-bold leading-snug break-words transition-colors ${
                              isCompleted
                                ? 'text-[#57534E] line-through decoration-[#1C1917]/30'
                                : 'text-[#1C1917]'
                            }`}
                          >
                            {habit.title}
                          </h3>

                          <p className="text-xs text-[#57534E] leading-relaxed mt-1 break-words">
                            {isExcused
                              ? 'يوم عذر / تجميد — لا يؤثر على النسبة الأسبوعية أو السلسلة'
                              : habit.note || cadenceText}
                          </p>

                          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#8C847B]">
                            {isQuit && (
                              <>
                                <span className="text-[#A68460] font-medium">قطع عادة</span>
                                {((habit.note && !isExcused) || streak >= 2 || habit.reminderTime) && (
                                  <span className="text-[#D4CBC0]" aria-hidden="true">
                                    ·
                                  </span>
                                )}
                              </>
                            )}
                            {habit.note && !isExcused && (
                              <>
                                <span>{cadenceText}</span>
                                {(streak >= 2 || habit.reminderTime) && (
                                  <span className="text-[#D4CBC0]" aria-hidden="true">
                                    ·
                                  </span>
                                )}
                              </>
                            )}
                            {streak >= 2 && (
                              <span className="inline-flex items-center gap-1 text-[#A68460] font-medium tabular-nums">
                                <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>سلسلة {formatConsecutiveDays(streak)}</span>
                              </span>
                            )}
                            {habit.reminderTime && (
                              <>
                                {streak >= 2 && (
                                  <span className="text-[#D4CBC0]" aria-hidden="true">
                                    ·
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                                  <Bell className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span>{habit.reminderTime}</span>
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {savedNote && !isEditingThisNote && (
                        <div className="text-xs text-[#44403C] bg-white/85 rounded-xl px-3 py-2 leading-relaxed border border-[#1C1917]/[0.06] break-words">
                          <span className="text-[11px] font-medium text-[#A68460] ml-1.5">
                            تحديث اليوم:
                          </span>
                          <span>{savedNote}</span>
                        </div>
                      )}

                      {isEditingThisNote && (
                        <div className="space-y-2 pt-1 border-t border-[#1C1917]/[0.06]">
                          <input
                            type="text"
                            value={habitNoteDraft}
                            maxLength={HABIT_CONSTRAINTS.logNoteMaxLength}
                            placeholder={
                              isQuit
                                ? 'مثال: تجنبت الحلويات في الجلسة المسائية...'
                                : 'مثال: تمرين 45 دقيقة وزيادة الوزن...'
                            }
                            onChange={(e) => setHabitNoteDraft(e.target.value)}
                            className="w-full h-9 px-3 rounded-lg bg-[#FAF8F4] border border-[#1C1917]/15 text-xs text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1C1917]"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingHabitNoteId(null)}
                              className="h-8 px-3 rounded-lg text-xs text-[#78716C] hover:text-[#1C1917] cursor-pointer whitespace-nowrap shrink-0"
                            >
                              إلغاء
                            </button>
                            <button
                              type="button"
                              disabled={savingNote}
                              onClick={() => void handleSaveHabitNote(habit.id)}
                              className="h-8 px-3.5 rounded-lg bg-[#1C1917] text-white text-xs font-medium hover:bg-[#292524] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              حفظ التحديث
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Clean Action Footer */}
                      <div className="pt-2.5 border-t border-[#1C1917]/[0.06] flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`text-xs font-medium ${
                            isCompleted
                              ? 'text-[#0F8A5F]'
                              : isExcused
                                ? 'text-[#3B729E]'
                                : isFuture
                                  ? 'text-[#A8A29E]'
                                  : 'text-[#78716C]'
                          }`}
                        >
                          {statusLabel}
                        </span>

                        <div className="flex items-center gap-1 flex-wrap">
                          {!isFuture && !isCompleted && (
                            <button
                              type="button"
                              onClick={() => onToggleExcused(habit.id, dateKey)}
                              aria-label={
                                isExcused
                                  ? `إلغاء عذر ${habit.title}`
                                  : `تسجيل عذر لعادة ${habit.title}`
                              }
                              aria-pressed={isExcused}
                              title={
                                isExcused
                                  ? 'إلغاء يوم العذر'
                                  : 'تسجيل عذر / تجميد لهذا اليوم (سفر أو مرض)'
                              }
                              className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                isExcused
                                  ? 'bg-[#E4F0FA] text-[#2C5F88] hover:bg-[#D6E8F7]'
                                  : 'text-[#57534E] hover:text-[#2C5F88] hover:bg-[#EDF4FA]'
                              }`}
                            >
                              <Snowflake className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{isExcused ? 'إلغاء التجميد' : 'تجميد'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              isEditingThisNote
                                ? setEditingHabitNoteId(null)
                                : openHabitNoteEditor(habit.id)
                            }
                            aria-label={`ملاحظة عادة ${habit.title} لهذا اليوم`}
                            className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                              isEditingThisNote || savedNote
                                ? 'text-[#A68460] bg-[#FAF6F0] hover:bg-[#F3ECE0]'
                                : 'text-[#57534E] hover:text-[#1C1917] hover:bg-[#F6F3EE]'
                            }`}
                          >
                            <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{savedNote ? 'تعديل التحديث' : 'تحديث'}</span>
                          </button>

                          {onEditHabit && (
                            <button
                              type="button"
                              onClick={() => onEditHabit(habit)}
                              aria-label={`تعديل عادة ${habit.title}`}
                              className="h-8 px-2.5 rounded-lg text-xs font-medium text-[#57534E] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>تعديل</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Rest Habits Section (Clean Untruncated List) */}
          {snap.restHabits.length > 0 && (
            <section className="bg-white/80 rounded-2xl border border-[#1C1917]/[0.06] p-4 space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-xs font-bold text-[#1C1917]">
                  في يوم راحة مجدول ({snap.restHabits.length})
                </h3>
                <span className="text-[11px] text-[#8C847B]">لا تؤثر على النسبة</span>
              </div>

              <div className="divide-y divide-[#1C1917]/[0.06]">
                {snap.restHabits.map((habit) => {
                  const Icon = resolveHabitIcon(habit.icon, habit.habitType);
                  return (
                    <div
                      key={habit.id}
                      className="py-2.5 first:pt-1 last:pb-0 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                          style={{ backgroundColor: `${habit.color}16`, color: habit.color }}
                          aria-hidden="true"
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="font-display text-xs font-semibold text-[#44403C] leading-snug break-words">
                            {habit.title}
                          </div>
                          <div className="text-[11px] text-[#8C847B] leading-relaxed mt-0.5 break-words">
                            {describeHabitCadence(habit)}
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] text-[#A68460] font-medium shrink-0 pt-0.5">
                        راحة
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
