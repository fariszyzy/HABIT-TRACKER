import { getDailyTarget, isBinaryHabit, isDailyTarget } from '../utils/habitProgress';
import React, { useState } from 'react';
import { Archive, Bell, CalendarDays, ChevronDown, StickyNote, Target, Trash2 } from 'lucide-react';
import {
  ARABIC_WEEKDAYS,
  CadenceType,
  DurationType,
  Habit,
  HabitFormInput,
  HabitType,
  HABIT_CONSTRAINTS,
  HABIT_PALETTE,
} from '../types/habit';
import {
  addDays,
  computeEndDateForDuration,
  formatArabicShortDate,
  getHabitLifecycleState,
  getWeekDateKeys,
  getWeekStartKey,
  isHabitScheduledOnDate,
  validateHabitFormInput,
} from '../utils/habitEngine';
import {
  HABIT_ICON_CATEGORIES,
  HABIT_ICON_OPTIONS,
  IconCategory,
  resolveHabitIcon,
} from '../utils/habitIcons';
import {
  getNotificationPlatformInfo,
  readNotificationPermissionState,
  requestReminderPermission,
  type NotificationPermissionState,
} from '../lib/reminderNotifications';
import { DrawerShell } from './ui/DrawerShell';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { DatePickerField } from './DatePickerField';
import { QuitShieldIcon } from './QuitShieldIcon';

export interface HabitDrawerProps {
  open: boolean;
  editingHabit: Habit | null;
  linkedSmleId?: string;
  habits?: readonly Habit[];
  todayKey: string;
  onClose: () => void;
  onSave: (input: HabitFormInput, editingId?: string) => Promise<void>;
  onArchive?: (habitId: string) => Promise<void>;
  onDelete?: (habitId: string) => Promise<void>;
}

const DEFAULT_QUIT_COLOR = '#0F8A5F';

function pickBuildColor(habits: readonly Habit[], todayKey: string): string {
  const counts = new Map<string, number>();
  for (const habit of habits) {
    if (getHabitLifecycleState(habit, todayKey) !== 'active') continue;
    const color = habit.color.toLowerCase();
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  const usage = HABIT_PALETTE.map(({ hex }) => counts.get(hex.toLowerCase()) ?? 0);
  const min = Math.min(...usage);
  const choices = HABIT_PALETTE.filter((_, index) => usage[index] === min);
  return choices[Math.floor(Math.random() * choices.length)].hex;
}

function makeInitialForm(editingHabit: Habit | null, todayKey: string, buildColor: string): HabitFormInput {
  if (editingHabit) {
    return {
      title: editingHabit.title,
      note: editingHabit.note,
      habitType: editingHabit.habitType || 'build',
      icon: editingHabit.icon || (editingHabit.habitType === 'quit' ? 'shield-check' : 'target'),
      color: editingHabit.color,
      cadenceType: editingHabit.cadenceType,
      everyOtherOffset: editingHabit.everyOtherOffset,
      weekdays: editingHabit.weekdays.length > 0 ? editingHabit.weekdays : [0, 2, 4, 6],
      intervalDays: editingHabit.intervalDays || 2,
      durationType: editingHabit.durationType,
      startDate: editingHabit.startDate || todayKey,
      endDate: editingHabit.endDate || '',
      reminderTime: editingHabit.reminderTime || '',
    };
  }
  return {
    title: '',
    note: '',
    habitType: 'build',
    icon: 'target',
    color: buildColor,
    cadenceType: 'daily',
    everyOtherOffset: 0,
    weekdays: [0, 2, 4, 6],
    intervalDays: 2,
    durationType: 'infinite',
    startDate: todayKey,
    endDate: '',
    reminderTime: '',
  };
}

function HabitDrawerInner({
  editingHabit,
  linkedSmleId,
  habits = [],
  todayKey,
  onClose,
  onSave,
  onArchive,
  onDelete,
}: Omit<HabitDrawerProps, 'open'>) {
  const [buildColor] = useState(() => editingHabit?.color ?? pickBuildColor(habits, todayKey));
  const [hasUserChosenColor, setHasUserChosenColor] = useState(Boolean(editingHabit));
  const [form, setForm] = useState<HabitFormInput>(() => makeInitialForm(editingHabit, todayKey, buildColor));
  const [dailyTargetInput, setDailyTargetInput] = useState(() => String(editingHabit ? getDailyTarget(editingHabit, linkedSmleId) : 1));
  const [intervalDaysInput, setIntervalDaysInput] = useState<string>(() =>
    String(editingHabit?.intervalDays || 2)
  );
  const [iconCategory, setIconCategory] = useState<IconCategory>('all');
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const platformInfo = getNotificationPlatformInfo();
  const notifSupported = platformInfo.supportsNotificationApi;
  const [notifPerm, setNotifPerm] = useState<NotificationPermissionState>(() =>
    readNotificationPermissionState()
  );
  const [notifMessage, setNotifMessage] = useState<string | null>(null);

  const countable = !isBinaryHabit({ habitType: form.habitType, id: editingHabit?.id }, linkedSmleId);
  const enteredTarget = Number(dailyTargetInput);
  const previewTarget = countable && isDailyTarget(enteredTarget) ? enteredTarget : 1;
  const setTargetInput = (value: string) => {
    setDailyTargetInput(value);
    setErrors(({ dailyTarget: _error, ...rest }) => rest);
  };
  const stepTarget = (delta: number) => setTargetInput(String(
    Math.min(HABIT_CONSTRAINTS.maxDailyTarget, Math.max(1, previewTarget + delta)),
  ));

  const previewHabit: Habit = {
    id: 'preview',
    ...form,
    endDate: computeEndDateForDuration(form.startDate, form.durationType, form.endDate),
    archived: false,
    order: 0,
  };
  const previewWeek = getWeekDateKeys(getWeekStartKey(form.startDate || todayKey));
  const scheduledMask = previewWeek.map((dk) => isHabitScheduledOnDate(previewHabit, dk));
  const scheduledDaysCount = scheduledMask.filter(Boolean).length;
  const SelectedIcon = resolveHabitIcon(form.icon, form.habitType);

  const visibleIcons =
    iconCategory === 'all'
      ? HABIT_ICON_OPTIONS
      : HABIT_ICON_OPTIONS.filter((opt) => opt.category === iconCategory);

  const handleHabitTypeChange = (habitType: HabitType) => {
    setForm((prev) => ({
      ...prev,
      habitType,
      icon:
        habitType === 'quit' && prev.icon === 'target'
          ? 'shield-check'
          : habitType === 'build' && prev.icon === 'shield-check'
            ? 'target'
            : prev.icon,
      color: hasUserChosenColor ? prev.color : habitType === 'quit' ? DEFAULT_QUIT_COLOR : buildColor,
    }));
    if (habitType === 'quit') setIconCategory('quit');
  };

  const handleCadenceChange = (cadenceType: CadenceType) => {
    setForm((prev) => ({ ...prev, cadenceType }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.weekdays;
      delete next.intervalDays;
      return next;
    });
  };

  const handleDurationChange = (durationType: DurationType) => {
    setForm((prev) => ({
      ...prev,
      durationType,
      endDate:
        durationType === 'custom'
          ? prev.endDate || addDays(prev.startDate || todayKey, 29)
          : computeEndDateForDuration(prev.startDate || todayKey, durationType, prev.endDate),
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.endDate;
      return next;
    });
  };

  const toggleWeekday = (dayIdx: number) => {
    setForm((prev) => {
      const baseDays =
        prev.cadenceType === 'specific_days'
          ? prev.weekdays
          : scheduledMask.map((on, i) => (on ? i : -1)).filter((i) => i >= 0);
      const exists = baseDays.includes(dayIdx);
      const nextDays = exists
        ? baseDays.filter((d) => d !== dayIdx)
        : [...baseDays, dayIdx].sort((a, b) => a - b);
      return { ...prev, cadenceType: 'specific_days', weekdays: nextDays };
    });
    setErrors((prev) => {
      const next = { ...prev };
      delete next.weekdays;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let candidateForm = { ...form, dailyTarget: countable ? enteredTarget : 1 };
    const validationErrors = validateHabitFormInput(candidateForm);

    if (form.cadenceType === 'every_n_days') {
      const trimmedInterval = intervalDaysInput.trim();
      const parsedInterval = Number(trimmedInterval);
      if (
        !trimmedInterval ||
        !Number.isInteger(parsedInterval) ||
        parsedInterval < HABIT_CONSTRAINTS.minIntervalDays ||
        parsedInterval > HABIT_CONSTRAINTS.maxIntervalDays
      ) {
        validationErrors.intervalDays = `الفترة بين الأيام يجب أن تكون بين ${HABIT_CONSTRAINTS.minIntervalDays} و ${HABIT_CONSTRAINTS.maxIntervalDays} يوماً.`;
      } else {
        candidateForm = { ...candidateForm, intervalDays: parsedInterval };
        delete validationErrors.intervalDays;
      }
    }

    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }
    setSaving(true);
    try {
      await onSave(candidateForm, editingHabit?.id);
      onClose();
    } catch (err) {
      setErrors({
        submit: err instanceof Error ? err.message : 'تعذّر حفظ العادة. حاول مرة أخرى.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    if (!editingHabit || !onArchive) return;
    setSaving(true);
    try {
      await onArchive(editingHabit.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingHabit || !onDelete) return;
    setSaving(true);
    try {
      await onDelete(editingHabit.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const requestNotifPermission = async () => {
    setNotifMessage(null);
    if (platformInfo.requiresHomeScreenInstall) {
      setNotifMessage('افتح التطبيق من الشاشة الرئيسية للآيباد لتفعيل الإشعارات.');
      return;
    }
    const res = await requestReminderPermission();
    setNotifPerm(res.permission);
    if (res.permission === 'granted') {
      setNotifMessage('تم تفعيل الإشعارات بنجاح.');
    } else if (res.permission === 'denied') {
      setNotifMessage('تم رفض الإشعارات. يمكنك السماح بها لاحقاً من إعدادات المتصفح.');
    } else if (res.error) {
      setNotifMessage(res.error);
    }
  };

  const durationSummaryLabel =
    form.durationType === 'infinite'
      ? `${form.startDate === todayKey ? 'اليوم' : formatArabicShortDate(form.startDate)} · مستمرة`
      : form.durationType === 'week'
        ? 'تحدي 7 أيام'
        : form.durationType === 'month'
          ? 'التزام 30 يوماً'
          : form.endDate
            ? `${formatArabicShortDate(form.startDate)} – ${formatArabicShortDate(form.endDate)}`
            : 'فترة مخصصة';

  const footer = (
    <div className="eq-h-drawer-foot">
      <div className="flex items-center gap-2">
        <button
          type="submit"
          form="habit-editor-form"
          disabled={saving}
          data-testid="habit-save-btn"
          className="eq-h-btn-primary"
        >
          {saving ? 'جاري الحفظ...' : editingHabit ? 'حفظ التعديلات' : 'إضافة العادة'}
        </button>
        <button
          type="button"
          className="eq-h-btn-sec"
          onClick={onClose}
        >
          إلغاء
        </button>
      </div>

      {editingHabit && (onArchive || onDelete) && (
        confirmDelete ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={saving}
              data-testid="habit-delete-confirm-btn"
              className="eq-h-btn-sec !h-[34px] !text-xs"
              style={{
                backgroundColor: 'var(--eq-danger-bg)',
                borderColor: 'var(--eq-danger-bd)',
                color: 'var(--eq-danger)',
              }}
              onClick={() => void handleDelete()}
            >
              تأكيد الحذف
            </button>
            <button
              type="button"
              className="eq-h-btn-sec !h-[34px] !text-xs"
              onClick={() => setConfirmDelete(false)}
            >
              تراجع
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            {onArchive && (
              <button
                type="button"
                disabled={saving}
                data-testid="habit-archive-btn"
                className="eq-h-btn-sec !h-[34px] !text-xs"
                onClick={() => void handleArchive()}
              >
                <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                <span>أرشفة</span>
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                disabled={saving}
                data-testid="habit-delete-btn"
                className="eq-h-btn-sec eq-h-btn-danger !h-[34px] !text-xs"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>حذف</span>
              </button>
            )}
          </div>
        )
      )}
    </div>
  );

  return (
    <DrawerShell open dir="rtl" onDismiss={onClose} title={editingHabit ? 'تعديل العادة' : 'إضافة عادة جديدة'} footer={footer}>
      <form
        id="habit-editor-form"
        onSubmit={handleSubmit}
        noValidate
        className="eq-h-form"
        data-testid="habit-drawer"
      >
        {/* 1. Live Rhythm Preview pinned at TOP */}
        <div
          className="eq-h-live-preview"
          data-testid="habit-live-preview"
          style={{ ['--eq-h-color' as string]: form.color }}
        >
          <div className="eq-h-lp-top">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="eq-h-icon"
                aria-hidden="true"
              >
                <SelectedIcon className="w-4.5 h-4.5" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <div
                  data-testid="habit-preview-title"
                  className="truncate"
                  style={{ fontSize: 14.5, fontWeight: 800 }}
                >
                  {form.title.trim() || 'اسم العادة الجديدة'}
                </div>
                <div
                  data-testid="habit-preview-meta"
                  style={{ fontSize: 11.5, color: 'var(--eq-ink-secondary)' }}
                >
                  {form.habitType === 'quit' ? 'قطع عادة · ' : ''}
                  {scheduledDaysCount} أيام بالأسبوع
                  {previewTarget > 1 && ` · ${previewTarget.toLocaleString('ar-u-nu-arab')} مرات في اليوم`}
                  {form.reminderTime ? ` · 🔔 ${form.reminderTime}` : ''}
                </div>
              </div>
            </div>
            <span
              className="shrink-0"
              style={{ fontSize: 11, color: 'var(--eq-ink-muted)', fontWeight: 700 }}
            >
              معاينة حية
            </span>
          </div>

          <div className="eq-h-lp-dots" aria-hidden="true">
            {ARABIC_WEEKDAYS.map((day, idx) => (
              <div
                key={day.index}
                className={`eq-h-lp-dot ${scheduledMask[idx] ? 'on' : ''}`}
              >
                {day.letter}
              </div>
            ))}
          </div>
        </div>

        {/* 2. Two-way Habit Type Toggle */}
        <div className="eq-h-seg-2" role="group" aria-label="نوع العادة">
          <button
            type="button"
            data-testid="habit-type-build"
            aria-pressed={form.habitType === 'build'}
            className={form.habitType === 'build' ? 'active' : ''}
            onClick={() => handleHabitTypeChange('build')}
          >
            <Target className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>بناء عادة</span>
          </button>
          <button
            type="button"
            data-testid="habit-type-quit"
            aria-pressed={form.habitType === 'quit'}
            className={form.habitType === 'quit' ? 'active' : ''}
            onClick={() => handleHabitTypeChange('quit')}
          >
            <QuitShieldIcon className="w-4 h-4 shrink-0" />
            <span>قطع عادة</span>
          </button>
        </div>

        {countable && <div className="eq-h-target-field">
          <label htmlFor="habit-daily-target">عدد المرات في اليوم</label>
          <div className="eq-h-target-stepper">
            <button type="button" className="eq-h-mini-act" disabled={previewTarget <= 1}
              aria-label="تقليل الهدف اليومي" onClick={() => stepTarget(-1)}>−</button>
            <input id="habit-daily-target" type="number" min={1} max={HABIT_CONSTRAINTS.maxDailyTarget}
              inputMode="numeric" step={1} value={dailyTargetInput} aria-invalid={Boolean(errors.dailyTarget)}
              aria-describedby={errors.dailyTarget ? 'habit-target-error' : undefined}
              onChange={event => setTargetInput(event.target.value)} />
            <button type="button" className="eq-h-mini-act" disabled={previewTarget >= HABIT_CONSTRAINTS.maxDailyTarget}
              aria-label="زيادة الهدف اليومي" onClick={() => stepTarget(1)}>+</button>
          </div>
          {errors.dailyTarget && <p id="habit-target-error" role="alert">{errors.dailyTarget}</p>}
        </div>}

        {/* 3. Compact Icon Picker + Name Input Row */}
        <div className="space-y-2">
          <div className="eq-h-id-row">
            <button
              type="button"
              className="eq-h-icon-pick"
              data-testid="habit-icon-pick-btn"
              aria-expanded={iconPickerOpen}
              aria-label="اختيار أيقونة العادة"
              title="تغيير الأيقونة"
              style={{ color: form.color }}
              onClick={() => setIconPickerOpen((v) => !v)}
            >
              <SelectedIcon className="w-5 h-5" strokeWidth={2} />
            </button>
            <AutoGrowTextarea
              id="habit-title-input"
              singleLine
              className="eq-h-name-in"
              data-testid="habit-title-input"
              maxLength={HABIT_CONSTRAINTS.titleMaxLength}
              value={form.title}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, title: e.target.value }));
                if (errors.title) setErrors((prev) => ({ ...prev, title: '' }));
              }}
              placeholder={
                form.habitType === 'quit'
                  ? 'مثال: قطع السكر المضاف...'
                  : 'مثال: الذهاب للنادي، قراءة 20 صفحة...'
              }
              aria-label="اسم العادة"
            />
          </div>

          {errors.title && (
            <p role="alert" style={{ fontSize: 12, color: 'var(--eq-danger)', fontWeight: 600 }}>
              {errors.title}
            </p>
          )}

          {iconPickerOpen && (
            <div
              data-testid="habit-icon-picker-panel"
              style={{
                border: '1px solid var(--eq-border)',
                borderRadius: 12,
                backgroundColor: 'var(--eq-surface-warm)',
                padding: 10,
              }}
              className="space-y-2"
            >
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {HABIT_ICON_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className="eq-h-mini-act"
                    style={
                      iconCategory === cat.id
                        ? {
                            backgroundColor: 'var(--eq-accent-soft)',
                            color: 'var(--eq-accent)',
                            borderColor: 'var(--eq-accent-soft)',
                          }
                        : undefined
                    }
                    onClick={() => setIconCategory(cat.id)}
                  >
                    {cat.labelAr}
                  </button>
                ))}
              </div>
              <div
                className="grid grid-cols-7 gap-1.5 max-h-36 overflow-y-auto"
                role="radiogroup"
                aria-label="الأيقونات"
              >
                {visibleIcons.map(({ id, labelAr, Icon }) => {
                  const selected = form.icon === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`أيقونة ${labelAr}`}
                      title={labelAr}
                      onClick={() => {
                        setForm((prev) => ({ ...prev, icon: id }));
                        setIconPickerOpen(false);
                      }}
                      className="h-9 rounded-lg flex items-center justify-center cursor-pointer transition-colors"
                      style={
                        selected
                          ? { backgroundColor: form.color, color: 'var(--eq-surface)' }
                          : {
                              backgroundColor: 'var(--eq-surface)',
                              border: '1px solid var(--eq-border)',
                              color: 'var(--eq-ink-secondary)',
                            }
                      }
                    >
                      <Icon className="w-4 h-4" strokeWidth={2} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 4. Circular Color Swatches */}
        <div className="eq-h-color-row" role="group" aria-label="لون العادة">
          {HABIT_PALETTE.map((swatch) => {
            const active = form.color.toLowerCase() === swatch.hex.toLowerCase();
            return (
              <button
                key={swatch.id}
                type="button"
                data-testid={`habit-color-${swatch.id}`}
                aria-label={`اختيار اللون ${swatch.nameAr}`}
                aria-pressed={active}
                title={swatch.nameAr}
                className={`eq-h-c-swatch ${active ? 'active' : ''}`}
                style={{ backgroundColor: swatch.hex }}
                onClick={() => {
                  setHasUserChosenColor(true);
                  setForm((prev) => ({ ...prev, color: swatch.hex }));
                  if (errors.color) setErrors((prev) => ({ ...prev, color: '' }));
                }}
              >
                {active ? '✓' : ''}
              </button>
            );
          })}
        </div>
        {errors.color && (
          <p role="alert" data-testid="habit-color-error" style={{ fontSize: 12, color: 'var(--eq-danger)', fontWeight: 600 }}>
            {errors.color}
          </p>
        )}

        {/* 5. Clean Frequency Selector */}
        <div className="eq-h-freq-block">
          <div className="eq-h-freq-head">
            <span className="eq-h-freq-title">تكرار العادة</span>
            <span className="eq-h-freq-meta" data-testid="habit-freq-meta">
              {form.cadenceType === 'daily'
                ? 'جميع الأيام (7/7)'
                : form.cadenceType === 'every_other_day'
                  ? 'يوم بعد يوم'
                  : form.cadenceType === 'every_n_days'
                    ? `كل ${intervalDaysInput.trim() || form.intervalDays} أيام`
                    : `${scheduledDaysCount} أيام بالأسبوع`}
            </span>
          </div>
          <div className="eq-h-freq-pills" role="group" aria-label="نوع التكرار">
            {(
              [
                { id: 'daily', label: 'يومي' },
                { id: 'every_other_day', label: 'يوم عن يوم' },
                { id: 'specific_days', label: 'أيام محددة' },
                { id: 'every_n_days', label: 'كل X أيام' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`habit-freq-${opt.id}`}
                aria-pressed={form.cadenceType === opt.id}
                className={`eq-h-freq-pill ${form.cadenceType === opt.id ? 'active' : ''}`}
                onClick={() => handleCadenceChange(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {form.cadenceType === 'every_other_day' && (
            <div className="grid grid-cols-2 gap-2 mt-2.5">
              <button
                type="button"
                className="eq-h-mini-act eq-h-alt-choice"
                aria-pressed={form.everyOtherOffset === 0}
                onClick={() => setForm((prev) => ({ ...prev, everyOtherOffset: 0 }))}
              >
                أحد · ثلاثاء · خميس · سبت
              </button>
              <button
                type="button"
                className="eq-h-mini-act eq-h-alt-choice"
                aria-pressed={form.everyOtherOffset === 1}
                onClick={() => setForm((prev) => ({ ...prev, everyOtherOffset: 1 }))}
              >
                إثنين · أربعاء · جمعة
              </button>
            </div>
          )}

          {form.cadenceType === 'every_n_days' && (
            <div className="mt-2.5 space-y-1.5">
              <div
                className="eq-h-interval-box"
                data-invalid={errors.intervalDays ? 'true' : undefined}
              >
                <label htmlFor="interval-days-input" style={{ fontSize: 12.5, fontWeight: 700 }}>
                  تتكرر كل كم يوم؟
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="interval-days-input"
                    data-testid="habit-interval-days-input"
                    type="number"
                    min={HABIT_CONSTRAINTS.minIntervalDays}
                    max={HABIT_CONSTRAINTS.maxIntervalDays}
                    value={intervalDaysInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setIntervalDaysInput(raw);
                      if (errors.intervalDays) {
                        setErrors((prev) => {
                          const next = { ...prev };
                          delete next.intervalDays;
                          return next;
                        });
                      }
                      const parsed = Number(raw.trim());
                      if (
                        raw.trim() !== '' &&
                        Number.isInteger(parsed) &&
                        parsed >= HABIT_CONSTRAINTS.minIntervalDays &&
                        parsed <= HABIT_CONSTRAINTS.maxIntervalDays
                      ) {
                        setForm((prev) => ({
                          ...prev,
                          intervalDays: parsed,
                        }));
                      }
                    }}
                    className="eq-h-name-in !h-9 !w-20 text-center tabular-nums"
                  />
                  <span style={{ fontSize: 12, color: 'var(--eq-ink-secondary)' }}>أيام</span>
                </div>
              </div>
              {errors.intervalDays && (
                <p role="alert" data-testid="habit-interval-days-error" style={{ fontSize: 12, color: 'var(--eq-danger)', fontWeight: 600 }}>
                  {errors.intervalDays}
                </p>
              )}
            </div>
          )}

          <div
            className="eq-h-day-pickers"
            data-locked={form.cadenceType === 'daily' ? 'true' : 'false'}
            style={{ ['--eq-h-color' as string]: form.color }}
            role="group"
            aria-label="أيام الأسبوع"
          >
            {ARABIC_WEEKDAYS.map((day, idx) => (
              <button
                key={day.index}
                type="button"
                data-testid={`habit-day-btn-${day.index}`}
                aria-pressed={scheduledMask[idx]}
                aria-label={day.full}
                title={day.full}
                className={`eq-h-dp-btn ${scheduledMask[idx] ? 'on' : ''}`}
                onClick={() => toggleWeekday(day.index)}
              >
                {day.letter}
              </button>
            ))}
          </div>

          {form.cadenceType === 'daily' && (
            <p className="eq-h-freq-hint">
              مفعّلة يومياً — اضغط على أي يوم لتخصيص أيام محددة
            </p>
          )}

          {errors.weekdays && (
            <p role="alert" style={{ fontSize: 12, color: 'var(--eq-danger)', fontWeight: 600, marginTop: 6 }}>
              {errors.weekdays}
            </p>
          )}
        </div>

        {/* 6. Three Progressive Optional Accordions (collapsed by default) */}
        <details className="eq-h-opt-acc" data-testid="habit-acc-duration">
          <summary className="eq-h-opt-acc-summary">
            <span className="eq-h-opt-acc-title">
              <CalendarDays className="eq-h-opt-acc-icon" size={16} strokeWidth={2} aria-hidden="true" />
              <span>المدة وتاريخ البداية</span>
            </span>
            <span className="eq-h-opt-acc-end">
              <span
                className="eq-h-opt-acc-value"
                data-has-value={form.durationType !== 'infinite' || form.startDate !== todayKey ? 'true' : undefined}
              >
                {durationSummaryLabel}
              </span>
              <ChevronDown className="eq-h-opt-acc-chevron" size={16} strokeWidth={2} aria-hidden="true" />
            </span>
          </summary>
          <div className="eq-h-opt-acc-body">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'infinite', label: 'لا نهائية' },
                  { id: 'week', label: 'تحدي 7 أيام' },
                  { id: 'month', label: 'التزام 30 يوماً' },
                  { id: 'custom', label: 'فترة مخصصة' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={form.durationType === opt.id}
                  className="eq-h-mini-act"
                  onClick={() => handleDurationChange(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'اليوم', offset: 0 },
                { label: 'بعد أسبوع', offset: 7 },
                { label: 'بعد شهر', offset: 30 },
              ].map((preset) => {
                const target = addDays(todayKey, preset.offset);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={form.startDate === target}
                    className="eq-h-mini-act"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        startDate: target,
                        endDate:
                          prev.durationType === 'custom'
                            ? addDays(target, 29)
                            : computeEndDateForDuration(target, prev.durationType, prev.endDate),
                      }))
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2">
              <label htmlFor="habit-start-date" style={{ fontSize: 12, fontWeight: 700, display: 'block' }}>
                تاريخ البداية
              </label>
              <DatePickerField
                id="habit-start-date"
                value={form.startDate}
                ariaLabel="تاريخ البداية"
                onChange={(nextStart) => {
                  setForm((prev) => ({
                    ...prev,
                    startDate: nextStart,
                    endDate:
                      prev.durationType === 'custom'
                        ? prev.endDate
                        : computeEndDateForDuration(nextStart, prev.durationType, prev.endDate),
                  }));
                }}
                className="w-full h-10 px-3"
              />

              {form.durationType === 'custom' && (
                <div className="space-y-1.5 pt-1">
                  <label htmlFor="habit-end-date" style={{ fontSize: 12, fontWeight: 700, display: 'block' }}>
                    تاريخ النهاية
                  </label>
                  <DatePickerField
                    id="habit-end-date"
                    value={form.endDate}
                    min={form.startDate}
                    ariaLabel="تاريخ النهاية"
                    onChange={(nextEnd) => {
                      setForm((prev) => ({ ...prev, endDate: nextEnd }));
                      if (errors.endDate) setErrors((prev) => ({ ...prev, endDate: '' }));
                    }}
                    className="w-full h-10 px-3"
                  />
                </div>
              )}
            </div>

            {errors.endDate && (
              <p role="alert" style={{ fontSize: 12, color: 'var(--eq-danger)', fontWeight: 600 }}>
                {errors.endDate}
              </p>
            )}
          </div>
        </details>

        <details className="eq-h-opt-acc" data-testid="habit-acc-reminder">
          <summary className="eq-h-opt-acc-summary">
            <span className="eq-h-opt-acc-title">
              <Bell className="eq-h-opt-acc-icon" size={16} strokeWidth={2} aria-hidden="true" />
              <span>التذكير اليومي</span>
            </span>
            <span className="eq-h-opt-acc-end">
              <span
                className="eq-h-opt-acc-value"
                data-testid="habit-reminder-summary"
                data-has-value={form.reminderTime ? 'true' : undefined}
              >
                {form.reminderTime ? (
                  <bdi dir="ltr" className="eq-ltr-iso eq-tabular">{form.reminderTime}</bdi>
                ) : (
                  'اختياري'
                )}
              </span>
              <ChevronDown className="eq-h-opt-acc-chevron" size={16} strokeWidth={2} aria-hidden="true" />
            </span>
          </summary>
          <div className="eq-h-opt-acc-body">
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'صباحاً 08:00', value: '08:00' },
                { label: 'مساءً 17:30', value: '17:30' },
                { label: 'قبل النوم 22:00', value: '22:00' },
                { label: 'إزالة', value: '' },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={preset.value !== '' ? form.reminderTime === preset.value : undefined}
                  className="eq-h-mini-act"
                  onClick={() => setForm((prev) => ({ ...prev, reminderTime: preset.value }))}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <input
              id="habit-reminder-time"
              data-testid="habit-reminder-input"
              type="time"
              dir="ltr"
              value={form.reminderTime}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, reminderTime: e.target.value }));
                if (errors.reminderTime) {
                  setErrors((prev) => {
                    const next = { ...prev };
                    delete next.reminderTime;
                    return next;
                  });
                }
              }}
              className="eq-h-name-in !h-[38px] !text-[13px] tabular-nums"
            />
            {errors.reminderTime && (
              <p role="alert" style={{ fontSize: 12, color: 'var(--eq-danger)', fontWeight: 600 }}>
                {errors.reminderTime}
              </p>
            )}
            {form.reminderTime && platformInfo.requiresHomeScreenInstall && (
              <p role="status" style={{ fontSize: 12, color: 'var(--anki-amber, #B66B07)', fontWeight: 600 }}>
                افتح التطبيق من الشاشة الرئيسية للآيباد لتفعيل الإشعارات.
              </p>
            )}
            {form.reminderTime && !platformInfo.requiresHomeScreenInstall && notifSupported && notifPerm === 'default' && (
              <button
                type="button"
                onClick={() => void requestNotifPermission()}
                style={{
                  fontSize: 12,
                  color: 'var(--eq-accent)',
                  background: 'transparent',
                  border: 0,
                  textAlign: 'right',
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                السماح بإشعارات التطبيق ليصلك التذكير تلقائياً
              </button>
            )}
            {notifMessage && (
              <p role="status" style={{ fontSize: 12, color: 'var(--eq-ink-secondary)', fontWeight: 600 }}>
                {notifMessage}
              </p>
            )}
          </div>
        </details>

        <details className="eq-h-opt-acc" data-testid="habit-acc-note">
          <summary className="eq-h-opt-acc-summary">
            <span className="eq-h-opt-acc-title">
              <StickyNote className="eq-h-opt-acc-icon" size={16} strokeWidth={2} aria-hidden="true" />
              <span>ملاحظة عامة عن العادة</span>
            </span>
            <span className="eq-h-opt-acc-end">
              <span
                className="eq-h-opt-acc-value"
                data-has-value={form.note.trim() ? 'true' : undefined}
              >
                {form.note.trim() ? 'مضافة' : 'اختياري'}
              </span>
              <ChevronDown className="eq-h-opt-acc-chevron" size={16} strokeWidth={2} aria-hidden="true" />
            </span>
          </summary>
          <div className="eq-h-opt-acc-body">
            <AutoGrowTextarea
              id="habit-note-input"
              data-testid="habit-note-input"
              singleLine
              minHeight={38}
              maxLength={HABIT_CONSTRAINTS.noteMaxLength}
              value={form.note}
              onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
              placeholder="تفاصيل سريعة تساعدك على الالتزام..."
              className="eq-h-name-in !text-[13px]"
            />
          </div>
        </details>

        {errors.submit && (
          <p role="alert" style={{ fontSize: 12, color: 'var(--eq-danger)', fontWeight: 600 }}>
            {errors.submit}
          </p>
        )}
      </form>

    </DrawerShell>
  );
}

export function HabitDrawer({ open, editingHabit, todayKey, ...rest }: HabitDrawerProps) {
  if (!open) return null;
  const formKey = editingHabit ? `edit_${editingHabit.id}` : `new_${todayKey}`;
  return (
    <HabitDrawerInner
      key={formKey}
      editingHabit={editingHabit}
      todayKey={todayKey}
      {...rest}
    />
  );
}
