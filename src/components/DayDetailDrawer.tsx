import { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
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
  computeDaySnapshot,
  formatArabicShortDate,
  getWeekdayIndex,
  makeLogKey,
  parseDateKeyUTC,
} from '../utils/habitEngine';
import { resolveHabitIcon } from '../utils/habitIcons';
import { acquireBodyScrollLock } from '../utils/scrollLock';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { QuitShieldIcon } from './QuitShieldIcon';

export interface DayDetailDrawerProps {
  dateKey: string | null;
  todayKey: string;
  habits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  logNotes: HabitLogNotesMap;
  dayNotes: DayNotesMap;
  onClose: () => void;
  onToggleDay: (habitId: string, dateKey: string) => void;
  onToggleExcused: (habitId: string, dateKey: string) => void;
  onSaveHabitLogNote: (habitId: string, dateKey: string, note: string) => Promise<void>;
  onSaveDayNote: (dateKey: string, content: string) => Promise<void>;
  onEditHabit?: (habit: Habit) => void;
}

function DayDetailDrawerContent({
  dateKey,
  todayKey,
  habits,
  logs,
  excuses,
  logNotes,
  dayNotes,
  onClose,
  onToggleDay,
  onToggleExcused,
  onSaveHabitLogNote,
  onSaveDayNote,
  onEditHabit,
}: Omit<DayDetailDrawerProps, 'dateKey'> & { dateKey: string }) {
  const existingNote = dayNotes[dateKey] || '';
  const [dayDraft, setDayDraft] = useState(existingNote);
  const [journalDirty, setJournalDirty] = useState(false);
  const [journalOpen, setJournalOpen] = useState(() => Boolean(existingNote.trim()));
  const [dayNoteSaved, setDayNoteSaved] = useState(false);
  const [openUpdateId, setOpenUpdateId] = useState<string | null>(null);
  const [updateDraft, setUpdateDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const savedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!journalDirty) {
      setDayDraft(existingNote);
    }
  }, [existingNote, journalDirty]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => acquireBodyScrollLock(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const snap = useMemo(
    () => computeDaySnapshot(habits, logs, dateKey, excuses),
    [habits, logs, dateKey, excuses]
  );

  const isFuture = dateKey > todayKey;
  const isToday = dateKey === todayKey;
  const weekday = ARABIC_WEEKDAYS[getWeekdayIndex(dateKey)];
  const year = parseDateKeyUTC(dateKey).getUTCFullYear();
  const effectiveTotal = snap.completedHabits.length + snap.uncompletedHabits.length;
  const doneCnt = snap.completedHabits.length;
  const pct = snap.percentage ?? 0;

  const pendingHabits = snap.uncompletedHabits;
  const doneOrFrozenHabits = useMemo(
    () => [...snap.completedHabits, ...snap.excusedHabits],
    [snap.completedHabits, snap.excusedHabits]
  );

  const handleSaveDayJournal = async () => {
    setSavingNote(true);
    try {
      await onSaveDayNote(dateKey, dayDraft.trim());
      setJournalDirty(false);
      setDayNoteSaved(true);
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      savedTimerRef.current = window.setTimeout(() => {
        setDayNoteSaved(false);
        savedTimerRef.current = null;
      }, 2000);
    } finally {
      setSavingNote(false);
    }
  };

  const handleToggleUpdateEditor = (habitId: string) => {
    if (openUpdateId === habitId) {
      setOpenUpdateId(null);
      setUpdateDraft('');
    } else {
      setOpenUpdateId(habitId);
      setUpdateDraft(logNotes[makeLogKey(habitId, dateKey)] || '');
    }
  };

  const handleSaveHabitUpdate = async (habitId: string) => {
    setSavingNote(true);
    try {
      await onSaveHabitLogNote(habitId, dateKey, updateDraft.trim());
      setOpenUpdateId(null);
      setUpdateDraft('');
    } finally {
      setSavingNote(false);
    }
  };

  const renderRow = (habit: Habit) => {
    const logKey = makeLogKey(habit.id, dateKey);
    const isDone = Boolean(logs[logKey]);
    const isFrozen = !isDone && Boolean(excuses[logKey]);
    const isQuit = habit.habitType === 'quit';
    const note = logNotes[logKey] || '';
    const dotClass = isDone ? 'done' : isFrozen ? 'frozen' : 'todo';

    return (
      <div
        key={habit.id}
        data-testid={`day-drawer-item-${habit.id}`}
        className={`ht-dh-item ${isDone ? 'done' : ''}`}
        style={{ ['--c' as string]: habit.color }}
      >
        <div className="ht-dh-top">
          <div className="ht-dh-main">
            <button
              type="button"
              disabled={isFuture}
              className={`ht-dot-btn ${dotClass}`}
              style={{ width: 32, height: 32, borderRadius: 10, flexShrink: 0 }}
              data-testid={`day-drawer-toggle-${habit.id}`}
              aria-label={`${isDone ? 'إلغاء' : 'تسجيل'} ${habit.title}`}
              aria-pressed={isDone}
              onClick={() => onToggleDay(habit.id, dateKey)}
            >
              {isDone ? (isQuit ? <QuitShieldIcon className="w-4 h-4" filled /> : '✓') : isFrozen ? '❄️' : '+'}
            </button>
            <div className="min-w-0">
              <div className="ht-dh-title">{habit.title}</div>
              <div className="ht-dh-sub">
                {isFrozen
                  ? 'مجمدة اليوم (لا تكسر السلسلة)'
                  : note || habit.note || (isQuit ? 'قطع عادة' : 'عادة مجدولة')}
              </div>
            </div>
          </div>

          <div className="ht-dh-actions">
            {!isFuture && !isDone && (
              <button
                type="button"
                className={`ht-mini-act ${isFrozen ? 'frozen-on' : ''}`}
                data-testid={`day-drawer-freeze-${habit.id}`}
                aria-label={isFrozen ? `إلغاء تجميد ${habit.title}` : `تجميد ${habit.title}`}
                aria-pressed={isFrozen}
                title="تجميد اليوم"
                onClick={() => onToggleExcused(habit.id, dateKey)}
              >
                ❄️
              </button>
            )}
            <button
              type="button"
              className="ht-mini-act"
              data-testid={`day-drawer-note-toggle-${habit.id}`}
              aria-label={`تحديث عادة ${habit.title}`}
              title="تحديث"
              onClick={() => handleToggleUpdateEditor(habit.id)}
            >
              💬
            </button>
            {onEditHabit && (
              <button
                type="button"
                className="ht-mini-act"
                data-testid={`day-drawer-edit-${habit.id}`}
                aria-label={`تعديل عادة ${habit.title}`}
                title="تعديل"
                onClick={() => onEditHabit(habit)}
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {openUpdateId === habit.id && (
          <div className="ht-inline-update">
            <AutoGrowTextarea
              singleLine
              minHeight={34}
              maxHeight={160}
              data-testid={`day-drawer-note-input-${habit.id}`}
              maxLength={HABIT_CONSTRAINTS.logNoteMaxLength}
              value={updateDraft}
              onChange={(e) => setUpdateDraft(e.target.value)}
              onEnterSubmit={() => {
                if (!savingNote) void handleSaveHabitUpdate(habit.id);
              }}
              placeholder="أضف تحديثاً قصيراً لهذا اليوم..."
            />
            <button
              type="button"
              disabled={savingNote}
              data-testid={`day-drawer-note-save-${habit.id}`}
              className="ht-mini-act"
              style={{
                backgroundColor: 'var(--ht-primary)',
                color: 'var(--ht-primary-text)',
                borderColor: 'var(--ht-primary)',
              }}
              onClick={() => void handleSaveHabitUpdate(habit.id)}
            >
              حفظ
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="ht-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="day-detail-title"
      data-testid="day-detail-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="ht-drawer">
        <div className="ht-drawer-head">
          <div className="min-w-0">
            <h2 id="day-detail-title">
              {weekday.full}، {formatArabicShortDate(dateKey)} {year}
            </h2>
            <div
              data-testid="day-detail-subtitle"
              style={{ fontSize: 12.5, color: 'var(--ht-text-muted)', marginTop: 2 }}
            >
              {isFuture
                ? 'يوم قادم — لا توجد سجلات بعد'
                : effectiveTotal === 0
                  ? `${isToday ? 'اليوم · ' : ''}لا توجد عادات مجدولة للتقييم`
                  : `${isToday ? 'اليوم · ' : ''}أنجزت ${doneCnt} من ${effectiveTotal} عادات (${pct}%)`}
            </div>
          </div>
          <button
            type="button"
            className="ht-btn-sec !h-[34px] !px-[11px]"
            aria-label="إغلاق تفاصيل اليوم"
            data-testid="day-detail-close"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="ht-drawer-body">
          {/* Top Segmented Progress Bar */}
          {!isFuture && snap.dueHabits.length > 0 && (
            <div className="ht-day-progress-bar" aria-hidden="true">
              {snap.dueHabits.map((h) => {
                const lk = makeLogKey(h.id, dateKey);
                const bg = logs[lk]
                  ? h.color
                  : excuses[lk]
                    ? 'var(--ht-ice-border)'
                    : 'var(--ht-border)';
                return <span key={h.id} style={{ backgroundColor: bg }} />;
              })}
            </div>
          )}

          {/* Pending Habits Group */}
          {pendingHabits.length > 0 && (
            <div data-testid="day-drawer-pending-group">
              <div className="ht-sec-mini-label">
                <span>المتبقية ({pendingHabits.length})</span>
                <span>ابدأ هنا</span>
              </div>
              {pendingHabits.map(renderRow)}
            </div>
          )}

          {/* Completed & Frozen Habits Group */}
          {doneOrFrozenHabits.length > 0 && (
            <div data-testid="day-drawer-done-group">
              <div className="ht-sec-mini-label">
                <span>المنجزة والمجمدة ({doneOrFrozenHabits.length})</span>
              </div>
              {doneOrFrozenHabits.map(renderRow)}
            </div>
          )}

          {snap.dueHabits.length === 0 && (
            <div
              className="text-center py-6 text-xs text-[var(--ht-text-muted)]"
              style={{
                borderRadius: 13,
                border: '1px solid var(--ht-border)',
                backgroundColor: 'var(--ht-surface-subtle)',
              }}
            >
              يوم هادئ بلا مهام مجدولة
            </div>
          )}

          {/* Collapsible Day Journal Accordion (auto-expanded when note exists) */}
          <details
            className="ht-journal-acc"
            data-testid="day-journal-accordion"
            open={journalOpen}
            onToggle={(e) => setJournalOpen(e.currentTarget.open)}
          >
            <summary>
              <span>📝 مذكرة يوم {weekday.full}</span>
              <span
                style={{
                  fontSize: 11.5,
                  color: dayNoteSaved ? 'var(--ht-green)' : 'var(--ht-text-muted)',
                  fontWeight: 500,
                }}
              >
                {dayNoteSaved
                  ? 'تم الحفظ ✓'
                  : existingNote.trim()
                    ? 'تحتوي ملاحظة ▾'
                    : 'اضغط للكتابة ▾'}
              </span>
            </summary>
            <div className="ht-journal-acc-body">
              <AutoGrowTextarea
                id="drawer-day-note"
                data-testid="day-journal-textarea"
                minHeight={84}
                maxHeight={320}
                maxLength={HABIT_CONSTRAINTS.dayNoteMaxLength}
                value={dayDraft}
                onChange={(e) => {
                  setDayDraft(e.target.value);
                  setJournalDirty(true);
                }}
                placeholder="اكتب إيش صار في هذا اليوم، مستوى طاقتك، أو أي تحديث مهم..."
              />
              <div className="flex items-center justify-between gap-2">
                <span
                  data-testid="day-journal-counter"
                  className="tabular-nums"
                  style={{ fontSize: 11.5, color: 'var(--ht-text-faint)' }}
                >
                  {dayDraft.length}/{HABIT_CONSTRAINTS.dayNoteMaxLength}
                </span>
                <button
                  type="button"
                  disabled={savingNote}
                  data-testid="day-journal-save-btn"
                  className="ht-btn-primary !h-[34px] !px-3.5 !text-[12.5px]"
                  onClick={() => void handleSaveDayJournal()}
                >
                  حفظ المذكرة
                </button>
              </div>
            </div>
          </details>

          {/* Rest Habits Summary List */}
          {snap.restHabits.length > 0 && (
            <div style={{ paddingTop: 4 }} data-testid="day-drawer-rest-group">
              <div className="ht-sec-mini-label">
                <span>في يوم راحة مجدول ({snap.restHabits.length})</span>
                <span>لا تؤثر على النسبة</span>
              </div>
              <div className="space-y-1.5">
                {snap.restHabits.map((habit) => {
                  const Icon = resolveHabitIcon(habit.icon, habit.habitType);
                  return (
                    <div
                      key={habit.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 12px',
                        borderRadius: 10,
                        backgroundColor: 'var(--ht-surface-subtle)',
                        fontSize: 13,
                        color: 'var(--ht-text-muted)',
                      }}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: habit.color }} aria-hidden="true" />
                        <span className="truncate">{habit.title}</span>
                      </span>
                      <span style={{ fontSize: 11.5, color: 'var(--ht-bronze)', fontWeight: 600 }}>
                        راحة
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

export function DayDetailDrawer(props: DayDetailDrawerProps) {
  if (!props.dateKey) return null;
  return <DayDetailDrawerContent key={props.dateKey} {...props} dateKey={props.dateKey} />;
}
