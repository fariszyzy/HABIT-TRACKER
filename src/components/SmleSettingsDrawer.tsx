import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { Check, Download, Upload, X } from 'lucide-react';
import { SmleSettings, SMLE_CONSTRAINTS } from '../types/smle';
import { addDays } from '../utils/habitEngine';
import { DatePickerField } from './DatePickerField';

interface SmleSettingsDrawerProps {
  open: boolean;
  settings: SmleSettings;
  todayKey: string;
  hasLinkedHabit: boolean;
  onClose: () => void;
  onSaveSettings: (partial: Partial<SmleSettings>) => Promise<void>;
  onEnsureLinkedHabit: () => Promise<void>;
  onExportBackup: () => string;
  onImportBackup: (rawJson: string) => Promise<string>;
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

export function SmleSettingsDrawer(props: SmleSettingsDrawerProps) {
  if (!props.open) return null;
  return <SmleSettingsDrawerInner {...props} />;
}

function SmleSettingsDrawerInner({
  settings,
  todayKey,
  hasLinkedHabit,
  onClose,
  onSaveSettings,
  onEnsureLinkedHabit,
  onExportBackup,
  onImportBackup,
}: SmleSettingsDrawerProps) {
  const [dailyGoal, setDailyGoal] = useState(settings.dailyLectureGoal);
  const [examDate, setExamDate] = useState(settings.examDate);
  const [retentionPct, setRetentionPct] = useState(() =>
    clampRetentionSliderPct(settings.desiredRetention)
  );
  const [maxInterval, setMaxInterval] = useState(settings.maxInterval);
  const [saving, setSaving] = useState(false);
  const [linkingHabit, setLinkingHabit] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDailyGoal(settings.dailyLectureGoal);
    setExamDate(settings.examDate);
    setRetentionPct(clampRetentionSliderPct(settings.desiredRetention));
    setMaxInterval(settings.maxInterval);
  }, [settings]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saving, onClose]);

  const oneYearDate = addDays(todayKey, 365);
  const twoYearDate = addDays(todayKey, 730);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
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
      onClose();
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

  return (
    <div
      className="smle-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smle-settings-title"
      data-testid="smle-settings-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <aside className="smle-drawer">
        {/* Header */}
        <div className="smle-drawer-head">
          <h2 id="smle-settings-title">إعدادات FSRS والاختبار</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="إغلاق الإعدادات"
            className="smle-btn-sec"
            style={{ height: 32, padding: '0 10px' }}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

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
      </aside>
    </div>
  );
}
