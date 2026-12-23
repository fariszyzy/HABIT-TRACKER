import React, { useEffect, useState } from 'react';
import { Archive, Bell, Check, ChevronDown, ShieldCheck, Target, Trash2, X } from 'lucide-react';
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
import { DatePickerField } from './DatePickerField';

interface HabitDrawerProps {
  open: boolean;
  editingHabit: Habit | null;
  todayKey: string;
  onClose: () => void;
  onSave: (input: HabitFormInput, editingId?: string) => Promise<void>;
  onArchive?: (habitId: string) => Promise<void>;
  onDelete?: (habitId: string) => Promise<void>;
}

function makeDefaultForm(todayKey: string): HabitFormInput {
  return {
    title: '',
    note: '',
    habitType: 'build',
    icon: 'target',
    color: HABIT_PALETTE[0].hex,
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

export function HabitDrawer({
  open,
  editingHabit,
  todayKey,
  onClose,
  onSave,
  onArchive,
  onDelete,
}: HabitDrawerProps) {
  const [form, setForm] = useState<HabitFormInput>(() => makeDefaultForm(todayKey));
  const [iconCategory, setIconCategory] = useState<IconCategory>('all');
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const notifSupported = typeof window !== 'undefined' && typeof Notification !== 'undefined';
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    notifSupported ? Notification.permission : 'denied'
  );

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setConfirmDelete(false);
    setIconCategory('all');
    setIconPickerOpen(false);
    if (editingHabit) {
      setForm({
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
      });
    } else {
      setForm(makeDefaultForm(todayKey));
    }
  }, [open, editingHabit, todayKey]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const previewHabit: Habit = {
    id: 'preview',
    ...form,
    endDate: computeEndDateForDuration(form.startDate, form.durationType, form.endDate),
    archived: false,
    order: 0,
  };
  const previewWeek = getWeekDateKeys(getWeekStartKey(form.startDate || todayKey));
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
      color:
        habitType === 'quit' && prev.color === HABIT_PALETTE[0].hex
          ? '#0F8A5F'
          : prev.color,
    }));
    if (habitType === 'quit') {
      setIconCategory('quit');
    }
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
      const exists = prev.weekdays.includes(dayIdx);
      const nextDays = exists
        ? prev.weekdays.filter((d) => d !== dayIdx)
        : [...prev.weekdays, dayIdx].sort((a, b) => a - b);
      return { ...prev, weekdays: nextDays };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErrors = validateHabitFormInput(form);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }
    setSaving(true);
    try {
      await onSave(form, editingHabit?.id);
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
    if (!notifSupported) return;
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
    } catch {
      // ignore unsupported permission requests
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#1C1917]/35 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="habit-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-[#FAF8F4] h-full flex flex-col shadow-2xl border-r border-[#1C1917]/10 animate-drawer-in">
        {/* Drawer Header */}
        <div className="px-6 py-4 border-b border-[#1C1917]/[0.07] bg-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors"
              style={{ backgroundColor: `${form.color}1C`, color: form.color }}
              aria-hidden="true"
            >
              <SelectedIcon className="w-5 h-5" />
            </span>
            <h2 id="habit-drawer-title" className="font-display text-lg font-bold text-[#1C1917] truncate">
              {editingHabit ? 'تعديل العادة' : 'إضافة عادة جديدة'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="w-10 h-10 rounded-xl text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Drawer Scrollable Form */}
        <form id="habit-editor-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Habit Goal Mode: Build vs Quit */}
          <div className="space-y-2">
            <span className="block text-sm font-semibold text-[#1C1917]">نوع العادة</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleHabitTypeChange('build')}
                aria-pressed={form.habitType === 'build'}
                className={`p-3 rounded-xl border text-right flex items-start gap-2.5 transition-all cursor-pointer ${
                  form.habitType === 'build'
                    ? 'bg-[#1C1917] text-white border-[#1C1917]'
                    : 'bg-white text-[#1C1917] border-[#1C1917]/10 hover:border-[#1C1917]/25'
                }`}
              >
                <Target className="w-4 h-4 mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold">بناء عادة</div>
                  <div
                    className={`text-[11px] mt-0.5 ${
                      form.habitType === 'build' ? 'text-white/75' : 'text-[#78716C]'
                    }`}
                  >
                    فعل تريد الاستمرار عليه
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleHabitTypeChange('quit')}
                aria-pressed={form.habitType === 'quit'}
                className={`p-3 rounded-xl border text-right flex items-start gap-2.5 transition-all cursor-pointer ${
                  form.habitType === 'quit'
                    ? 'bg-[#1C1917] text-white border-[#1C1917]'
                    : 'bg-white text-[#1C1917] border-[#1C1917]/10 hover:border-[#1C1917]/25'
                }`}
              >
                <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold">قطع عادة</div>
                  <div
                    className={`text-[11px] mt-0.5 ${
                      form.habitType === 'quit' ? 'text-white/75' : 'text-[#78716C]'
                    }`}
                  >
                    عادة تريد تركها والامتناع عنها
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Title & Note */}
          <div className="space-y-3.5">
            <div>
              <label
                htmlFor="habit-title-input"
                className="block text-sm font-semibold text-[#1C1917] mb-1.5"
              >
                {form.habitType === 'quit' ? 'العادة التي تريد قطعها' : 'اسم العادة'}
              </label>
              <input
                id="habit-title-input"
                type="text"
                value={form.title}
                maxLength={HABIT_CONSTRAINTS.titleMaxLength}
                placeholder={
                  form.habitType === 'quit'
                    ? 'مثال: قطع السكر، ترك التدخين، تقليل السوشيال ميديا...'
                    : 'مثال: الذهاب للنادي، قراءة 20 صفحة، مشروع التخرج...'
                }
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, title: e.target.value }));
                  if (errors.title) setErrors((prev) => ({ ...prev, title: '' }));
                }}
                className="w-full h-11 px-3.5 rounded-xl bg-white border border-[#1C1917]/12 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1C1917] transition-colors"
              />
              {errors.title && (
                <p role="alert" className="mt-1.5 text-xs text-[#C53520] font-medium">
                  {errors.title}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="habit-note-input"
                className="block text-xs font-medium text-[#57534E] mb-1.5"
              >
                ملاحظة عامة عن العادة (اختياري)
              </label>
              <input
                id="habit-note-input"
                type="text"
                value={form.note}
                maxLength={HABIT_CONSTRAINTS.noteMaxLength}
                placeholder="تفاصيل سريعة تساعدك على الالتزام..."
                onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
                className="w-full h-10 px-3.5 rounded-xl bg-white border border-[#1C1917]/10 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1C1917] transition-colors"
              />
            </div>
          </div>

          {/* Vector Icon Library Picker (Collapsed by default) */}
          <div className="bg-white rounded-2xl border border-[#1C1917]/[0.08] overflow-hidden">
            <button
              type="button"
              onClick={() => setIconPickerOpen((prev) => !prev)}
              aria-expanded={iconPickerOpen}
              aria-controls="habit-icon-picker-panel"
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-right hover:bg-[#FAF8F4] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-colors"
                  style={{ backgroundColor: `${form.color}1C`, color: form.color }}
                  aria-hidden="true"
                >
                  <SelectedIcon className="w-4 h-4" strokeWidth={1.9} />
                </span>
                <div className="min-w-0">
                  <span className="block text-sm font-semibold text-[#1C1917]">أيقونة العادة</span>
                  <span className="block text-[11px] text-[#78716C] truncate">
                    {HABIT_ICON_OPTIONS.find((o) => o.id === form.icon)?.labelAr || 'مخصص'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#57534E] shrink-0">
                <span>{iconPickerOpen ? 'إخفاء' : 'تغيير'}</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${
                    iconPickerOpen ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </button>

            {iconPickerOpen && (
              <div
                id="habit-icon-picker-panel"
                className="px-4 pb-4 pt-2.5 border-t border-[#1C1917]/[0.06] space-y-2.5"
              >
                {/* Icon Category Filter */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {HABIT_ICON_CATEGORIES.map((cat) => {
                    const active = iconCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setIconCategory(cat.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1C1917] text-white'
                            : 'bg-[#F6F3EE] text-[#57534E] hover:text-[#1C1917]'
                        }`}
                      >
                        {cat.labelAr}
                      </button>
                    );
                  })}
                </div>

                {/* Vector Icon Grid */}
                <div
                  className="grid grid-cols-6 sm:grid-cols-8 gap-1.5 max-h-40 overflow-y-auto pt-1"
                  role="radiogroup"
                  aria-label="اختيار أيقونة العادة"
                >
                  {visibleIcons.map(({ id, labelAr, Icon }) => {
                    const selected = form.icon === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        data-icon-id={id}
                        aria-checked={selected}
                        aria-label={`أيقونة ${labelAr}`}
                        title={labelAr}
                        onClick={() => setForm((prev) => ({ ...prev, icon: id }))}
                        className={`h-10 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
                          selected
                            ? 'scale-105 shadow-xs'
                            : 'bg-[#FAF8F4] text-[#57534E] hover:bg-[#EFEAE2] hover:text-[#1C1917]'
                        }`}
                        style={
                          selected
                            ? { backgroundColor: form.color, color: '#FFFFFF' }
                            : undefined
                        }
                      >
                        <Icon className="w-4.5 h-4.5" strokeWidth={1.9} />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Chromatic Color Picker */}
          <div className="space-y-2.5">
            <span className="block text-sm font-semibold text-[#1C1917]">لون العادة</span>
            <div className="grid grid-cols-8 gap-2">
              {HABIT_PALETTE.map((swatch) => {
                const selected = form.color.toLowerCase() === swatch.hex.toLowerCase();
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, color: swatch.hex }))}
                    aria-label={`اختيار اللون ${swatch.nameAr}`}
                    aria-pressed={selected}
                    title={swatch.nameAr}
                    className={`h-10 rounded-xl flex items-center justify-center transition-transform cursor-pointer ${
                      selected ? 'scale-105 ring-2 ring-offset-2 ring-[#1C1917]' : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {selected && <Check className="w-4 h-4 text-white" strokeWidth={2.5} />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cadence / Frequency Selector */}
          <div className="space-y-3">
            <span className="block text-sm font-semibold text-[#1C1917]">تكرار العادة</span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'daily', label: 'يومي', sub: '7 أيام بالأسبوع' },
                  { id: 'every_other_day', label: 'يوم عن يوم', sub: 'يوم التزام ويوم راحة' },
                  { id: 'specific_days', label: 'أيام محددة', sub: 'اختر أيامك بدقة' },
                  { id: 'every_n_days', label: 'كل X أيام', sub: 'فاصل مرن بين الأيام' },
                ] as const
              ).map((opt) => {
                const active = form.cadenceType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleCadenceChange(opt.id)}
                    aria-pressed={active}
                    className={`p-3 rounded-xl border text-right transition-all cursor-pointer ${
                      active
                        ? 'bg-[#1C1917] text-white border-[#1C1917]'
                        : 'bg-white text-[#1C1917] border-[#1C1917]/10 hover:border-[#1C1917]/25'
                    }`}
                  >
                    <div className="text-sm font-semibold">{opt.label}</div>
                    <div className={`text-[11px] mt-0.5 ${active ? 'text-white/75' : 'text-[#78716C]'}`}>
                      {opt.sub}
                    </div>
                  </button>
                );
              })}
            </div>

            {form.cadenceType === 'every_other_day' && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, everyOtherOffset: 0 }))}
                  aria-pressed={form.everyOtherOffset === 0}
                  className={`py-2.5 px-3 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                    form.everyOtherOffset === 0
                      ? 'bg-white border-[#1C1917] text-[#1C1917] font-semibold'
                      : 'bg-[#F3EFE8] border-transparent text-[#57534E]'
                  }`}
                >
                  4 أيام (أحد · ثلاثاء · خميس · سبت)
                </button>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, everyOtherOffset: 1 }))}
                  aria-pressed={form.everyOtherOffset === 1}
                  className={`py-2.5 px-3 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                    form.everyOtherOffset === 1
                      ? 'bg-white border-[#1C1917] text-[#1C1917] font-semibold'
                      : 'bg-[#F3EFE8] border-transparent text-[#57534E]'
                  }`}
                >
                  3 أيام (إثنين · أربعاء · جمعة)
                </button>
              </div>
            )}

            {form.cadenceType === 'specific_days' && (
              <div className="space-y-1.5 pt-1">
                <div className="grid grid-cols-7 gap-1.5">
                  {ARABIC_WEEKDAYS.map((day) => {
                    const selected = form.weekdays.includes(day.index);
                    return (
                      <button
                        key={day.index}
                        type="button"
                        onClick={() => toggleWeekday(day.index)}
                        aria-pressed={selected}
                        className={`h-10 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                          selected
                            ? 'text-white font-semibold'
                            : 'bg-white border border-[#1C1917]/10 text-[#57534E] hover:border-[#1C1917]/30'
                        }`}
                        style={selected ? { backgroundColor: form.color } : undefined}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
                {errors.weekdays && (
                  <p role="alert" className="text-xs text-[#C53520] font-medium">
                    {errors.weekdays}
                  </p>
                )}
              </div>
            )}

            {form.cadenceType === 'every_n_days' && (
              <div className="flex items-center justify-between bg-white border border-[#1C1917]/10 rounded-xl px-4 py-3">
                <label htmlFor="interval-days-input" className="text-sm text-[#1C1917] font-medium">
                  تتكرر كل كم يوم؟
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="interval-days-input"
                    type="number"
                    min={2}
                    max={30}
                    value={form.intervalDays}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        intervalDays: Number(e.target.value) || 2,
                      }))
                    }
                    className="w-20 h-9 px-2 text-center font-mono text-sm rounded-lg border border-[#1C1917]/15 bg-[#FAF8F4]"
                  />
                  <span className="text-xs text-[#78716C]">أيام</span>
                </div>
              </div>
            )}
          </div>

          {/* Duration & Future Project Scheduling (Safari-safe stacked date inputs) */}
          <div className="space-y-3">
            <span className="block text-sm font-semibold text-[#1C1917]">مدة العادة والجدول الزمني</span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'infinite', label: 'لا نهائية', sub: 'تستمر في كل الأسابيع' },
                  { id: 'week', label: 'تنتهي خلال أسبوع', sub: 'تحدي 7 أيام' },
                  { id: 'month', label: 'تنتهي خلال شهر', sub: 'التزام 30 يوماً' },
                  { id: 'custom', label: 'مشروع / فترة مخصصة', sub: 'تاريخ بداية ونهاية محدد' },
                ] as const
              ).map((opt) => {
                const active = form.durationType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleDurationChange(opt.id)}
                    aria-pressed={active}
                    className={`p-3 rounded-xl border text-right transition-all cursor-pointer ${
                      active
                        ? 'bg-[#1C1917] text-white border-[#1C1917]'
                        : 'bg-white text-[#1C1917] border-[#1C1917]/10 hover:border-[#1C1917]/25'
                    }`}
                  >
                    <div className="text-sm font-semibold">{opt.label}</div>
                    <div className={`text-[11px] mt-0.5 ${active ? 'text-white/75' : 'text-[#78716C]'}`}>
                      {opt.sub}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Safari/iOS Overlap-Proof Stacked Date Container */}
            <div className="bg-white rounded-xl border border-[#1C1917]/10 p-4 space-y-3 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="habit-start-date" className="text-xs font-semibold text-[#1C1917]">
                  تاريخ البداية
                </label>
                <div className="flex items-center gap-1.5">
                  {[
                    { label: 'اليوم', offset: 0 },
                    { label: 'بعد أسبوع', offset: 7 },
                    { label: 'بعد شهر', offset: 30 },
                  ].map((preset) => {
                    const target = addDays(todayKey, preset.offset);
                    const isMatch = form.startDate === target;
                    return (
                      <button
                        key={preset.label}
                        type="button"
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
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                          isMatch
                            ? 'bg-[#1C1917] text-white'
                            : 'bg-[#F6F3EE] text-[#57534E] hover:text-[#1C1917]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col gap-3">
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
                  className="w-full h-11 px-3.5"
                />

                {form.durationType === 'custom' ? (
                  <div className="min-w-0 w-full space-y-1.5">
                    <label htmlFor="habit-end-date" className="block text-xs font-semibold text-[#1C1917]">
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
                      className="w-full h-11 px-3.5"
                    />
                  </div>
                ) : (
                  <div className="px-3.5 py-2.5 rounded-xl bg-[#F6F3EE] text-xs text-[#57534E] flex items-center justify-between">
                    <span>حالة النهاية</span>
                    <span className="font-medium text-[#1C1917]">
                      {form.durationType === 'infinite'
                        ? 'بلا تاريخ نهاية (مستمرة)'
                        : `تنتهي في ${formatArabicShortDate(
                            computeEndDateForDuration(form.startDate, form.durationType, '')
                          )}`}
                    </span>
                  </div>
                )}
              </div>

              {errors.endDate && (
                <p role="alert" className="text-xs text-[#C53520] font-medium">
                  {errors.endDate}
                </p>
              )}
            </div>
          </div>

          {/* Optional Daily Reminder Time */}
          <div className="bg-white rounded-xl border border-[#1C1917]/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="habit-reminder-time"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1C1917]"
              >
                <Bell className="w-4 h-4 text-[#A68460]" aria-hidden="true" />
                <span>تذكير يومي (اختياري)</span>
              </label>
              {form.reminderTime && (
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, reminderTime: '' }))}
                  className="text-[11px] font-medium text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                >
                  إزالة الوقت
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                id="habit-reminder-time"
                type="time"
                value={form.reminderTime}
                onChange={(e) => setForm((prev) => ({ ...prev, reminderTime: e.target.value }))}
                className="h-10 px-3 rounded-xl border border-[#1C1917]/12 bg-[#FAF8F4] font-mono text-xs text-[#1C1917] focus:outline-none focus:border-[#1C1917]"
              />
              {[
                { label: 'صباحاً', value: '08:00' },
                { label: 'مساءً', value: '18:00' },
                { label: 'قبل النوم', value: '22:00' },
              ].map((preset) => {
                const active = form.reminderTime === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, reminderTime: preset.value }))}
                    className={`h-9 px-2.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1C1917] text-white'
                        : 'bg-[#F6F3EE] text-[#57534E] hover:text-[#1C1917]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {form.reminderTime && notifSupported && notifPerm === 'default' && (
              <button
                type="button"
                onClick={() => void requestNotifPermission()}
                className="text-xs font-medium text-[#A68460] hover:text-[#1C1917] underline underline-offset-4 cursor-pointer"
              >
                السماح بإشعارات المتصفح ليصلك التذكير تلقائياً
              </button>
            )}
            {form.reminderTime && notifSupported && notifPerm === 'granted' && (
              <p className="text-[11px] text-[#0F8A5F]">إشعارات المتصفح مفعّلة لهذا التذكير.</p>
            )}
          </div>

          {/* Live Weekly Rhythm Preview */}
          <div className="bg-white rounded-xl border border-[#1C1917]/8 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#1C1917]">معاينة الإيقاع الأسبوعي</span>
              <span className="text-[#78716C] tabular-nums">
                {previewWeek.filter((d) => isHabitScheduledOnDate(previewHabit, d)).length} أيام في
                الأسبوع
              </span>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {previewWeek.map((dk, idx) => {
                const scheduled = isHabitScheduledOnDate(previewHabit, dk);
                return (
                  <div
                    key={dk}
                    title={ARABIC_WEEKDAYS[idx].full}
                    className="h-9 rounded-lg flex flex-col items-center justify-center text-xs font-medium transition-colors duration-200"
                    style={
                      scheduled
                        ? { backgroundColor: form.color, color: '#FFFFFF' }
                        : { backgroundColor: '#F4F1EA', color: '#A8A29E' }
                    }
                  >
                    {ARABIC_WEEKDAYS[idx].letter}
                  </div>
                );
              })}
            </div>
          </div>

          {errors.submit && (
            <p role="alert" className="text-xs text-[#C53520] font-medium">
              {errors.submit}
            </p>
          )}
        </form>

        {/* Drawer Footer */}
        <div className="px-6 py-4 bg-white border-t border-[#1C1917]/[0.07] flex items-center justify-between gap-3">
          {editingHabit && (onDelete || onArchive) ? (
            confirmDelete ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDelete}
                  className="h-10 px-3.5 rounded-xl bg-[#C53520] text-white text-xs font-semibold hover:bg-[#A82A18] transition-colors cursor-pointer"
                >
                  تأكيد الحذف
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="h-10 px-3 rounded-xl text-xs font-medium text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                >
                  تراجع
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                {onArchive && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleArchive()}
                    aria-label="أرشفة هذه العادة مع حفظ سجلها"
                    title="أرشفة العادة مع حفظ سجلها"
                    className="h-10 px-3 rounded-xl text-xs font-medium text-[#57534E] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Archive className="w-4 h-4" />
                    <span>أرشفة</span>
                  </button>
                )}
                {onDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    aria-label="حذف هذه العادة"
                    className="h-10 px-3 rounded-xl text-xs font-medium text-[#C53520] hover:bg-[#FDF0EE] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>حذف</span>
                  </button>
                )}
              </div>
            )
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl text-sm font-medium text-[#57534E] hover:text-[#1C1917] cursor-pointer"
            >
              إلغاء
            </button>
          )}

          <button
            type="submit"
            form="habit-editor-form"
            disabled={saving}
            className="h-11 px-6 rounded-full bg-[#1C1917] text-white text-sm font-semibold hover:bg-[#292524] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
          >
            {saving ? 'جاري الحفظ...' : editingHabit ? 'حفظ التعديلات' : 'إضافة العادة'}
          </button>
        </div>
      </div>
    </div>
  );
}
