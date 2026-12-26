import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { Calendar, Check, Download, FileJson, SlidersHorizontal, Upload, X } from 'lucide-react';
import { SmleSettings, SMLE_CONSTRAINTS } from '../types/smle';
import { addDays, diffDays, formatArabicShortDate } from '../utils/habitEngine';
import { formatDaysCount } from '../utils/arabicGrammar';
import { acquireBodyScrollLock } from '../utils/scrollLock';
import { DatePickerField } from './DatePickerField';

export interface SmleSettingsBaseProps {
  settings: SmleSettings;
  todayKey: string;
  hasLinkedHabit: boolean;
  onSaveSettings: (partial: Partial<SmleSettings>) => Promise<void>;
  onEnsureLinkedHabit: () => Promise<void>;
  onExportBackup: () => string;
  onImportBackup: (rawJson: string) => Promise<string>;
}

interface SmleSettingsDrawerProps extends SmleSettingsBaseProps {
  open: boolean;
  onClose: () => void;
}

export interface SmleSettingsContentProps extends SmleSettingsBaseProps {
  variant?: 'drawer' | 'inline';
  onClose?: () => void;
}

const MAX_INTERVAL_PRESETS: { days: number; label: string }[] = [
  { days: 90, label: '90 يوماً' },
  { days: 120, label: '120 يوماً' },
  { days: 180, label: '180 يوماً' },
  { days: 270, label: '270 يوماً' },
  { days: 365, label: 'سنة' },
];

export function formatMaxIntervalLabel(days: number): string {
  if (days === 365) return 'سنة';
  if (days === 1) return 'يوم واحد';
  if (days === 2) return 'يومان';
  if (days >= 3 && days <= 10) return `${days} أيام`;
  return `${days} يوماً`;
}

function formatArabicLecturesGoal(count: number): string {
  if (count <= 1) return 'محاضرة واحدة';
  if (count === 2) return 'محاضرتين';
  const mod100 = count % 100;
  if (mod100 >= 3 && mod100 <= 10) return `${count} محاضرات`;
  return `${count} محاضرة`;
}

export function clampRetentionSliderPct(retention: number): number {
  const pct = Math.round(retention * 100);
  return Math.min(92, Math.max(80, pct));
}

function formatInlineCountdown(todayKey: string, examDate: string): string {
  if (!examDate || !/^\d{4}-\d{2}-\d{2}$/.test(examDate)) return 'اختر تاريخاً للاختبار';
  const delta = diffDays(todayKey, examDate);
  const dateText = `${formatArabicShortDate(examDate)} ${examDate.slice(0, 4)}`;
  if (delta > 0) return `متبقّي ${formatDaysCount(delta)} للاختبار · ${dateText}`;
  if (delta === 0) return `موعد اختبار SMLE اليوم · ${dateText}`;
  return `مضى على موعد الاختبار ${formatDaysCount(Math.abs(delta))} · ${dateText}`;
}

export function SmleSettingsDrawer(props: SmleSettingsDrawerProps) {
  if (!props.open) return null;
  return <SmleSettingsDrawerInner {...props} />;
}

export function SmleSettingsContent({
  settings,
  todayKey,
  hasLinkedHabit,
  variant = 'inline',
  onClose,
  onSaveSettings,
  onEnsureLinkedHabit,
  onExportBackup,
  onImportBackup,
}: SmleSettingsContentProps) {
  const [dailyGoal, setDailyGoal] = useState(settings.dailyLectureGoal);
  const [examDate, setExamDate] = useState(settings.examDate);
  const [retentionPct, setRetentionPct] = useState(() =>
    clampRetentionSliderPct(settings.desiredRetention)
  );
  const [maxInterval, setMaxInterval] = useState(settings.maxInterval);
  const [saving, setSaving] = useState(false);
  const [linkingHabit, setLinkingHabit] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDailyGoal(settings.dailyLectureGoal);
    setExamDate(settings.examDate);
    setRetentionPct(clampRetentionSliderPct(settings.desiredRetention));
    setMaxInterval(settings.maxInterval);
  }, [settings]);

  const oneYearDate = addDays(todayKey, 365);
  const twoYearDate = addDays(todayKey, 730);
  const isDirty =
    dailyGoal !== settings.dailyLectureGoal ||
    examDate !== settings.examDate ||
    retentionPct !== clampRetentionSliderPct(settings.desiredRetention) ||
    maxInterval !== settings.maxInterval;

  const handleReset = () => {
    setDailyGoal(settings.dailyLectureGoal);
    setExamDate(settings.examDate);
    setRetentionPct(clampRetentionSliderPct(settings.desiredRetention));
    setMaxInterval(settings.maxInterval);
    setSaveNotice(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveNotice(null);
    try {
      await onSaveSettings({
        dailyLectureGoal: Math.max(
          SMLE_CONSTRAINTS.minDailyGoal,
          Math.min(SMLE_CONSTRAINTS.maxDailyGoal, dailyGoal)
        ),
        examDate,
        desiredRetention: Math.round(retentionPct) / 100,
        maxInterval,
      });
      if (variant === 'drawer') {
        onClose?.();
      } else {
        setSaveNotice('تم حفظ إعدادات SMLE و FSRS بنجاح.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => {
    setBackupError(null);
    const json = onExportBackup();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `iqa-smle-backup-${todayKey}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setBackupNotice('تم تنزيل ملف النسخة الاحتياطية بنجاح.');
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupError(null);
    setBackupNotice(null);
    try {
      const text = await file.text();
      const msg = await onImportBackup(text);
      setBackupNotice(msg);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'تعذّر قراءة ملف النسخة الاحتياطية.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleActivateHabit = async () => {
    if (linkingHabit) return;
    setLinkingHabit(true);
    try {
      await onEnsureLinkedHabit();
      setBackupNotice('تم تفعيل عادة SMLE Spaced Retrieval في متتبع العادات.');
    } finally {
      setLinkingHabit(false);
    }
  };

  if (variant === 'inline') {
    return (
      <form onSubmit={handleSubmit} className="space-y-4 min-w-0" data-testid="smle-settings-inline">
        {saveNotice && (
          <div role="status" className="us-banner us-banner-ok" data-testid="smle-save-notice">
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{saveNotice}</span>
          </div>
        )}

        {/* Group 1: Exam & Daily Goal */}
        <section className="anki-s-card">
          <div className="anki-s-card-header">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="us-group-icon" aria-hidden="true">
                <Calendar className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="anki-s-card-title">الاختبار والهدف اليومي</h3>
                <p className="anki-s-card-subtitle">موعد اختبار SMLE وهدف الاسترجاع اليومي المرتبط بالعادات.</p>
              </div>
            </div>
          </div>

          <div className="anki-s-rows">
            <div className="anki-s-row">
              <div className="anki-s-row-meta">
                <label htmlFor="smle-exam-date" className="anki-s-row-label">
                  تاريخ اختبار SMLE المستهدف
                </label>
                <span className="anki-s-row-hint" data-testid="smle-inline-countdown">
                  {formatInlineCountdown(todayKey, examDate)}
                </span>
              </div>
              <div className="anki-s-row-control">
                <div className="smle-pill-choices">
                  <button
                    type="button"
                    onClick={() => { setExamDate(oneYearDate); setSaveNotice(null); }}
                    className={`smle-p-choice${examDate === oneYearDate ? ' active' : ''}`}
                  >
                    بعد سنة
                  </button>
                  <button
                    type="button"
                    onClick={() => { setExamDate(twoYearDate); setSaveNotice(null); }}
                    className={`smle-p-choice${examDate === twoYearDate ? ' active' : ''}`}
                  >
                    بعد سنتين
                  </button>
                </div>
                <DatePickerField
                  id="smle-exam-date"
                  value={examDate}
                  ariaLabel="تاريخ اختبار SMLE"
                  onChange={(value) => { setExamDate(value); setSaveNotice(null); }}
                  className="h-10 px-3 min-w-[160px]"
                />
              </div>
            </div>

            <div className="anki-s-row">
              <div className="anki-s-row-meta">
                <span className="anki-s-row-label">الهدف اليومي للمحاضرات</span>
                <span className="anki-s-row-hint">
                  عند استرجاع {formatArabicLecturesGoal(dailyGoal)} اليوم تُسجّل عادة SMLE كمنجزة تلقائياً.
                </span>
              </div>
              <div className="anki-s-row-control">
                <div className="smle-stepper">
                  <button
                    type="button"
                    data-testid="smle-goal-inc"
                    disabled={dailyGoal >= SMLE_CONSTRAINTS.maxDailyGoal}
                    onClick={() => {
                      setDailyGoal((g) => Math.min(SMLE_CONSTRAINTS.maxDailyGoal, g + 1));
                      setSaveNotice(null);
                    }}
                    aria-label="زيادة الهدف اليومي"
                    className="smle-step-btn"
                  >
                    +
                  </button>
                  <strong
                    data-testid="smle-goal-value"
                    className="tabular-nums"
                    style={{ minWidth: 24, textAlign: 'center' }}
                  >
                    {dailyGoal}
                  </strong>
                  <button
                    type="button"
                    data-testid="smle-goal-dec"
                    disabled={dailyGoal <= SMLE_CONSTRAINTS.minDailyGoal}
                    onClick={() => {
                      setDailyGoal((g) => Math.max(SMLE_CONSTRAINTS.minDailyGoal, g - 1));
                      setSaveNotice(null);
                    }}
                    aria-label="تقليل الهدف اليومي"
                    className="smle-step-btn"
                  >
                    −
                  </button>
                </div>
              </div>
            </div>

            <div className="anki-s-row">
              <div className="anki-s-row-meta">
                <span className="anki-s-row-label">الربط مع متتبع العادات</span>
                <span className="anki-s-row-hint">
                  عادة <strong className="text-[var(--anki-text)]">SMLE Spaced Retrieval</strong> تُعلّم تلقائياً عند بلوغ الهدف.
                </span>
              </div>
              <div className="anki-s-row-control">
                {hasLinkedHabit ? (
                  <span className="anki-status-pill anki-status-pill-ok">
                    <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>مرتبط</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={linkingHabit}
                    onClick={() => void handleActivateHabit()}
                    className="anki-v3-btn anki-v3-btn-primary"
                  >
                    {linkingHabit ? 'جاري التفعيل...' : 'إضافة عادة SMLE الآن'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Group 2: FSRS Settings */}
        <section className="anki-s-card">
          <div className="anki-s-card-header">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="us-group-icon" aria-hidden="true">
                <SlidersHorizontal className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="anki-s-card-title">إعدادات FSRS</h3>
                <p className="anki-s-card-subtitle">تحكم بنسبة الاحتفاظ وأقصى فاصل زمني بين المراجعات.</p>
              </div>
            </div>
          </div>

          <div className="anki-s-rows">
            <div className="anki-s-row">
              <div className="anki-s-row-meta">
                <label htmlFor="smle-retention-range" className="anki-s-row-label">
                  نسبة الاحتفاظ المستهدفة (Desired Retention)
                </label>
                <span className="anki-s-row-hint">كلما ارتفعت النسبة زادت وتيرة المراجعة وتثبيت المعلومة.</span>
              </div>
              <div
                className="smle-slider-wrap w-full sm:w-[240px] shrink-0"
                dir="ltr"
                data-testid="smle-retention-slider-wrap"
                style={{ marginTop: 0 }}
              >
                <div className="flex items-center gap-2.5">
                  <input
                    id="smle-retention-range"
                    data-testid="smle-retention-range"
                    type="range"
                    min={80}
                    max={92}
                    step={1}
                    value={retentionPct}
                    onChange={(e) => {
                      setRetentionPct(Number(e.target.value));
                      setSaveNotice(null);
                    }}
                    className="flex-1 min-w-0"
                  />
                  <strong
                    data-testid="smle-retention-value"
                    className="tabular-nums text-sm shrink-0"
                    style={{ color: 'var(--smle-green)', minWidth: 38, textAlign: 'right' }}
                  >
                    {retentionPct}%
                  </strong>
                </div>
                <div className="smle-slider-scale">
                  <span>80% (أخف)</span>
                  <span style={{ color: 'var(--smle-green)', fontWeight: 700 }}>
                    85% (موصى به)
                  </span>
                  <span>92% (مكثف)</span>
                </div>
              </div>
            </div>

            <div className="anki-s-row">
              <div className="anki-s-row-meta">
                <span className="anki-s-row-label">أقصى فاصل بين مراجعتين (Maximum Interval)</span>
                <span className="anki-s-row-hint">
                  القيمة الافتراضية 180 يوماً تضمن مرورك على كل محاضرة مرتين على الأقل سنوياً.
                </span>
              </div>
              <div className="anki-s-row-control">
                <strong
                  data-testid="smle-max-interval-value"
                  className="tabular-nums text-xs font-semibold text-[var(--anki-text-muted)]"
                >
                  {formatMaxIntervalLabel(maxInterval)}
                </strong>
              </div>
            </div>

            <div className="smle-pill-choices pt-1 pb-2">
              {MAX_INTERVAL_PRESETS.map((preset) => (
                <button
                  key={preset.days}
                  type="button"
                  aria-pressed={maxInterval === preset.days}
                  data-testid={`smle-max-interval-${preset.days}`}
                  onClick={() => {
                    setMaxInterval(preset.days);
                    setSaveNotice(null);
                  }}
                  className={`smle-p-choice${maxInterval === preset.days ? ' active' : ''}`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="anki-s-footer">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={saving}
                data-testid="smle-save-settings-btn"
                className="anki-v3-btn anki-v3-btn-primary"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
              </button>
              {isDirty && (
                <button
                  type="button"
                  disabled={saving}
                  data-testid="smle-reset-settings-btn"
                  onClick={handleReset}
                  className="anki-v3-btn"
                >
                  تراجع
                </button>
              )}
            </div>
            <span className="text-xs text-[var(--anki-text-muted)]">
              {isDirty ? 'لديك تغييرات غير محفوظة' : 'جميع الإعدادات محفوظة'}
            </span>
          </div>
        </section>

        {/* Group 3: JSON Backup & Restore */}
        <section className="anki-s-card">
          <div className="anki-s-card-header">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="us-group-icon" aria-hidden="true">
                <FileJson className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h3 className="anki-s-card-title">النسخ الاحتياطي ونقل البيانات</h3>
                <p className="anki-s-card-subtitle">تصدير أو استيراد جميع محاضرات SMLE وإعدادات FSRS بصيغة JSON.</p>
              </div>
            </div>
          </div>

          <div className="anki-s-row !border-t-0 !py-0">
            <div className="anki-s-row-meta">
              <span className="anki-s-row-label">نسخة احتياطية بصيغة JSON</span>
              <span className="anki-s-row-hint">يشمل سجل المراجعات ونسبة الاحتفاظ وتاريخ الاختبار.</span>
            </div>
            <div className="anki-s-row-control">
              <button
                type="button"
                data-testid="smle-export-json-btn"
                onClick={handleExport}
                className="anki-v3-btn"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>تصدير JSON</span>
              </button>
              <button
                type="button"
                data-testid="smle-import-json-btn"
                onClick={() => fileInputRef.current?.click()}
                className="anki-v3-btn"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>استيراد JSON</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
                aria-label="اختيار ملف نسخة احتياطية SMLE JSON"
              />
            </div>
          </div>

          {backupNotice && (
            <p role="status" className="smle-d-success" data-testid="smle-backup-notice">
              {backupNotice}
            </p>
          )}
          {backupError && (
            <p role="alert" className="smle-d-alert" data-testid="smle-backup-error">
              {backupError}
            </p>
          )}
        </section>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
      <div className="smle-drawer-body">
        {/* 1. Daily Lecture Goal */}
        <div className="smle-d-card flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="smle-d-label" style={{ marginBottom: 2 }}>
              الهدف اليومي للمحاضرات
            </div>
            <p className="smle-d-hint" style={{ marginBottom: 0 }}>
              عند بلوغه تُسجّل عادة SMLE كمنجزة تلقائياً.
            </p>
          </div>
          <div className="smle-stepper">
            <button
              type="button"
              data-testid="smle-goal-inc"
              disabled={dailyGoal >= SMLE_CONSTRAINTS.maxDailyGoal}
              onClick={() =>
                setDailyGoal((g) => Math.min(SMLE_CONSTRAINTS.maxDailyGoal, g + 1))
              }
              aria-label="زيادة الهدف اليومي"
              className="smle-step-btn"
            >
              +
            </button>
            <strong
              data-testid="smle-goal-value"
              className="tabular-nums"
              style={{ minWidth: 22, textAlign: 'center' }}
            >
              {dailyGoal}
            </strong>
            <button
              type="button"
              data-testid="smle-goal-dec"
              disabled={dailyGoal <= SMLE_CONSTRAINTS.minDailyGoal}
              onClick={() =>
                setDailyGoal((g) => Math.max(SMLE_CONSTRAINTS.minDailyGoal, g - 1))
              }
              aria-label="تقليل الهدف اليومي"
              className="smle-step-btn"
            >
              −
            </button>
          </div>
        </div>

        {/* 2. SMLE Target Exam Date */}
        <div className="smle-d-card">
          <div className="smle-d-label">
            <label htmlFor="smle-exam-date">تاريخ اختبار SMLE المستهدف</label>
          </div>
          <div className="smle-pill-choices" style={{ margin: '10px 0' }}>
            <button
              type="button"
              onClick={() => setExamDate(oneYearDate)}
              className={`smle-p-choice${examDate === oneYearDate ? ' active' : ''}`}
            >
              بعد سنة
            </button>
            <button
              type="button"
              onClick={() => setExamDate(twoYearDate)}
              className={`smle-p-choice${examDate === twoYearDate ? ' active' : ''}`}
            >
              بعد سنتين
            </button>
          </div>
          <DatePickerField
            id="smle-exam-date"
            value={examDate}
            ariaLabel="تاريخ اختبار SMLE"
            onChange={setExamDate}
            className="h-10 px-3"
          />
        </div>

        {/* 3. Desired Retention (Explicit LTR Slider Wrapper) */}
        <div className="smle-d-card">
          <div className="smle-d-label">
            <label htmlFor="smle-retention-range">
              نسبة الاحتفاظ المستهدفة (Desired Retention)
            </label>
            <strong
              data-testid="smle-retention-value"
              className="tabular-nums"
              style={{ color: 'var(--smle-green)' }}
            >
              {retentionPct}%
            </strong>
          </div>
          <div
            className="smle-slider-wrap"
            dir="ltr"
            data-testid="smle-retention-slider-wrap"
          >
            <input
              id="smle-retention-range"
              data-testid="smle-retention-range"
              type="range"
              min={80}
              max={92}
              step={1}
              value={retentionPct}
              onChange={(e) => setRetentionPct(Number(e.target.value))}
            />
            <div className="smle-slider-scale">
              <span>80% (أخف)</span>
              <span style={{ color: 'var(--smle-green)', fontWeight: 700 }}>
                85% (موصى به)
              </span>
              <span>92% (مكثف)</span>
            </div>
          </div>
        </div>

        {/* 4. Maximum Interval */}
        <div className="smle-d-card">
          <div className="smle-d-label">
            <span>أقصى فاصل بين مراجعتين (Maximum Interval)</span>
            <strong data-testid="smle-max-interval-value" className="tabular-nums">
              {formatMaxIntervalLabel(maxInterval)}
            </strong>
          </div>
          <div className="smle-pill-choices" style={{ margin: '10px 0' }}>
            {MAX_INTERVAL_PRESETS.map((preset) => (
              <button
                key={preset.days}
                type="button"
                aria-pressed={maxInterval === preset.days}
                data-testid={`smle-max-interval-${preset.days}`}
                onClick={() => setMaxInterval(preset.days)}
                className={`smle-p-choice${maxInterval === preset.days ? ' active' : ''}`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <p className="smle-d-hint" style={{ marginBottom: 0 }}>
            القيمة الافتراضية 180 يوماً تضمن مرورك على كل محاضرة مرتين على الأقل سنوياً.
          </p>
        </div>

        {/* 5. Linked Habit Status */}
        <div className="smle-d-card">
          <div className="smle-d-label">
            <span>الربط مع متتبع العادات</span>
            {hasLinkedHabit && (
              <span
                className="inline-flex items-center gap-1 text-xs font-bold"
                style={{ color: 'var(--smle-green)' }}
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>مرتبط</span>
              </span>
            )}
          </div>
          <p
            className="smle-d-hint"
            style={{ marginBottom: hasLinkedHabit ? 0 : 12 }}
          >
            عند استرجاع {formatArabicLecturesGoal(dailyGoal)} اليوم تُعلّم عادة{' '}
            <strong style={{ color: 'var(--smle-text)' }}>SMLE Spaced Retrieval</strong>{' '}
            تلقائياً.
          </p>
          {!hasLinkedHabit && (
            <button
              type="button"
              disabled={linkingHabit}
              onClick={() => void handleActivateHabit()}
              className="smle-btn-primary"
              style={{ height: 36, fontSize: '0.78125rem' }}
            >
              {linkingHabit ? 'جاري التفعيل...' : 'إضافة عادة SMLE إلى العادات الآن'}
            </button>
          )}
        </div>

        {/* 6. JSON Backup Export / Import */}
        <div className="smle-d-card">
          <div className="smle-d-label" style={{ marginBottom: 10 }}>
            <span>نسخ احتياطي لبيانات SMLE (JSON)</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="smle-export-json-btn"
              onClick={handleExport}
              className="smle-btn-sec"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>تصدير JSON</span>
            </button>
            <button
              type="button"
              data-testid="smle-import-json-btn"
              onClick={() => fileInputRef.current?.click()}
              className="smle-btn-sec"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>استيراد JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
            />
          </div>
          {backupNotice && (
            <p role="status" className="smle-d-success mt-2.5">
              {backupNotice}
            </p>
          )}
          {backupError && (
            <p role="alert" className="smle-d-alert mt-2.5">
              {backupError}
            </p>
          )}
        </div>
      </div>

      {/* Sticky Footer */}
      <div className="smle-drawer-foot">
        <button
          type="submit"
          disabled={saving}
          data-testid="smle-save-settings-btn"
          className="smle-btn-primary"
        >
          {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          data-testid="smle-cancel-settings-btn"
          className="smle-btn-sec"
        >
          إلغاء
        </button>
      </div>
    </form>
  );
}

function SmleSettingsDrawerInner(props: SmleSettingsDrawerProps) {
  useEffect(() => acquireBodyScrollLock(), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [props]);

  return (
    <div
      className="smle-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smle-settings-title"
      data-testid="smle-settings-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <aside className="smle-drawer">
        {/* Header */}
        <div className="smle-drawer-head">
          <h2 id="smle-settings-title">إعدادات FSRS والاختبار</h2>
          <button
            type="button"
            onClick={props.onClose}
            aria-label="إغلاق الإعدادات"
            className="smle-btn-sec"
            style={{ height: 32, padding: '0 10px' }}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <SmleSettingsContent {...props} variant="drawer" />
      </aside>
    </div>
  );
}
