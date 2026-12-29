import { getHabitDayProgress, progressRatio } from '../utils/habitProgress';
import { HabitCountAction } from './habits/HabitCountAction';
import { useMemo, useState } from 'react';
import { Pencil } from 'lucide-react';
import {
  ARABIC_WEEKDAYS,
  Habit,
  HabitExcusesMap,
  HabitLogNotesMap,
  HabitLogsMap,
  HabitProgressMap,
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
import { DrawerShell } from './ui/DrawerShell';
import { DayJournalEditor, type DayJournalSource } from './DayJournalEditor';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { QuitShieldIcon } from './QuitShieldIcon';

export interface DayDetailDrawerProps {
  dateKey: string | null;
  todayKey: string;
  habits: Habit[];
  logs: HabitLogsMap;
  habitProgress?: HabitProgressMap;
  onAdjust?: (habitId: string, dateKey: string, delta: 1 | -1) => void;
  excuses: HabitExcusesMap;
  logNotes: HabitLogNotesMap;
  journal: DayJournalSource;
  onClose: () => void;
  onToggleDay: (habitId: string, dateKey: string) => void;
  onToggleExcused: (habitId: string, dateKey: string) => void;
  onSaveHabitLogNote: (habitId: string, dateKey: string, note: string) => Promise<void>;
  onEditHabit?: (habit: Habit) => void;
}

function DayDetailDrawerContent({
  dateKey,
  todayKey,
  habits,
  logs,
  habitProgress,
  onAdjust,
  excuses,
  logNotes,
  journal,
  onClose,
  onToggleDay,
  onToggleExcused,
  onSaveHabitLogNote,
  onEditHabit,
}: Omit<DayDetailDrawerProps, 'dateKey'> & { dateKey: string }) {
  const existingNote = journal.notes[dateKey] ?? '';
  const [journalOpen, setJournalOpen] = useState(() => Boolean(existingNote.trim()));
  const [openUpdateId, setOpenUpdateId] = useState<string | null>(null);
  const [updateDraft, setUpdateDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const snap = useMemo(
    () => computeDaySnapshot(habits, logs, dateKey, excuses, habitProgress),
    [habits, logs, dateKey, excuses, habitProgress]
  );

  const isFuture = dateKey > todayKey;
  const isToday = dateKey === todayKey;
  const weekday = ARABIC_WEEKDAYS[getWeekdayIndex(dateKey)];
  const year = parseDateKeyUTC(dateKey).getUTCFullYear();
  const effectiveTotal = snap.completedHabits.length + snap.uncompletedHabits.length;
  const doneCnt = snap.completedHabits.length;
  const pct = snap.percentage ?? 0;

  const orderedDueHabits = useMemo(
    () => [...snap.dueHabits].sort((a, b) => a.order - b.order),
    [snap.dueHabits]
  );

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
    const progress = isFuture ? getHabitDayProgress(habit, dateKey, {}) : snap.progressByHabit[habit.id]
      ?? getHabitDayProgress(habit, dateKey, {});
    const multi = progress.target > 1;
    const isDone = progress.count === progress.target;
    const isFrozen = !isDone && Boolean(excuses[logKey]);
    const isQuit = habit.habitType === 'quit';
    const note = logNotes[logKey] || '';
    const dotClass = isDone ? 'done' : isFrozen ? 'frozen' : 'todo';

    return (
      <div
        key={habit.id}
        data-testid={`day-drawer-item-${habit.id}`}
        data-counted={multi}
        className={`eq-h-dh-item ${isDone ? 'done' : ''}`}
        style={{ ['--eq-h-color' as string]: habit.color }}
      >
        <div className="eq-h-dh-top">
          <div className="eq-h-dh-main">
            {multi ? <HabitCountAction habit={habit} progress={progress} disabled={isFuture || isFrozen || !onAdjust}
              frozen={isFrozen} onAdjust={delta => onAdjust?.(habit.id, dateKey, delta)} /> : <button
              type="button"
              disabled={isFuture}
              className={`eq-h-dot-btn ${dotClass}`}
              data-testid={`day-drawer-toggle-${habit.id}`}
              aria-label={`${isDone ? 'إلغاء' : 'تسجيل'} ${habit.title}`}
              aria-pressed={isDone}
              onClick={() => onToggleDay(habit.id, dateKey)}
            >
              {isDone ? (isQuit ? <QuitShieldIcon className="w-4 h-4" filled /> : '✓') : isFrozen ? '❄️' : '+'}
            </button>}
            <div className="min-w-0">
              <div className="eq-h-dh-title">{habit.title}</div>
              <div className="eq-h-dh-sub">
                {isFrozen && <div>مجمدة اليوم (لا تكسر السلسلة)</div>}
                {note || (!isFrozen && (habit.note || (isQuit ? 'قطع عادة' : 'عادة مجدولة')))}
              </div>
            </div>
          </div>

          <div className="eq-h-dh-actions">
            <button
              type="button"
              className={`eq-h-mini-act ${isFrozen ? 'frozen-on' : ''}`}
              data-testid={`day-drawer-freeze-${habit.id}`}
              disabled={isFuture || (!multi && isDone)}
              data-slot-hidden={isFuture || (!multi && isDone)}
              aria-label={isFrozen ? `إلغاء تجميد ${habit.title}` : `تجميد ${habit.title}`}
              aria-pressed={isFrozen}
              title="تجميد اليوم"
              onClick={() => onToggleExcused(habit.id, dateKey)}
            >
              ❄️
            </button>
            <button
              type="button"
              className="eq-h-mini-act"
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
                className="eq-h-mini-act"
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
          <div className="eq-h-inline-update">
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
              className="eq-h-mini-act"
              style={{
                backgroundColor: 'var(--eq-accent-soft)',
                color: 'var(--eq-accent)',
                borderColor: 'var(--eq-accent-soft)',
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
    <DrawerShell open dir="rtl" onDismiss={onClose} title={`${weekday.full} / ${formatArabicShortDate(dateKey)} ${year}`}>
      <div className="eq-h-day-detail" data-testid="day-detail-drawer">
        <div
          data-testid="day-detail-subtitle"
          style={{ fontSize: 12.5, color: 'var(--eq-ink-secondary)', marginTop: 2 }}
        >
          {isFuture
            ? 'يوم قادم — لا توجد سجلات بعد'
            : effectiveTotal === 0
              ? `${isToday ? 'اليوم · ' : ''}لا توجد عادات مجدولة للتقييم`
              : `${isToday ? 'اليوم · ' : ''}أنجزت ${doneCnt} من ${effectiveTotal} عادات (${pct}%)`}
        </div>
        {/* Top Segmented Progress Bar */}
        {!isFuture && snap.dueHabits.length > 0 && (
          <div className="eq-h-day-progress-bar" aria-hidden="true">
            {snap.dueHabits.map((h) => {
              const entry = snap.progressByHabit[h.id];
              const fill = entry ? progressRatio(entry) * 100 : 0;
              const bg = excuses[makeLogKey(h.id, dateKey)] && !entry ? 'var(--eq-info-bd)'
                : `linear-gradient(to left, ${h.color} ${fill}%, var(--eq-border) ${fill}%)`;
              return <span key={h.id} style={{ background: bg }} />;
            })}
          </div>
        )}

        {/* Unified Due Habits List (keeps checked/frozen items strictly in place) */}
        {orderedDueHabits.length > 0 && (
          <div data-testid="day-drawer-due-group">
            <div className="eq-h-sec-mini-label">
              <span>{isToday ? `المجدولة اليوم (${orderedDueHabits.length})` : `المجدولة (${orderedDueHabits.length})`}</span>
            </div>
            {orderedDueHabits.map(renderRow)}
          </div>
        )}

        {snap.dueHabits.length === 0 && (
          <div
            className="text-center py-6 text-xs text-[var(--eq-ink-secondary)]"
            style={{
              borderRadius: 13,
              border: '1px solid var(--eq-border)',
              backgroundColor: 'var(--eq-surface-warm)',
            }}
          >
            يوم هادئ بلا مهام مجدولة
          </div>
        )}

        {/* Collapsible Day Journal Accordion (auto-expanded when note exists) */}
        <details
          className="eq-h-journal-acc"
          data-testid="day-journal-accordion"
          open={journalOpen}
          onToggle={(e) => setJournalOpen(e.currentTarget.open)}
        >
          <summary>{'مذكرة يوم ' + weekday.full}</summary>
          {journalOpen && <DayJournalEditor dateKey={dateKey} source={journal} autoSave={false} />}
        </details>

        {/* Rest Habits Summary List */}
        {snap.restHabits.length > 0 && (
          <div style={{ paddingTop: 4 }} data-testid="day-drawer-rest-group">
            <div className="eq-h-sec-mini-label">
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
                      backgroundColor: 'var(--eq-surface-warm)',
                      fontSize: 13,
                      color: 'var(--eq-ink-secondary)',
                    }}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: habit.color }} aria-hidden="true" />
                      <span className="truncate">{habit.title}</span>
                    </span>
                    <span style={{ fontSize: 11.5, color: 'var(--eq-accent)', fontWeight: 600 }}>
                      راحة
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </DrawerShell>
  );
}

export function DayDetailDrawer(props: DayDetailDrawerProps) {
  if (!props.dateKey) return null;
  return <DayDetailDrawerContent key={props.dateKey} {...props} dateKey={props.dateKey} />;
}
