import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Link2, Upload, X } from 'lucide-react';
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

export function SmleSettingsDrawer({
  open,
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
  const [desiredRetention, setDesiredRetention] = useState(settings.desiredRetention);
  const [maxInterval, setMaxInterval] = useState(settings.maxInterval);
  const [saving, setSaving] = useState(false);
  const [linkingHabit, setLinkingHabit] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setDailyGoal(settings.dailyLectureGoal);
    setExamDate(settings.examDate);
    setDesiredRetention(settings.desiredRetention);
    setMaxInterval(settings.maxInterval);
    setBackupNotice(null);
    setBackupError(null);
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await onSaveSettings({
        dailyLectureGoal: dailyGoal,
        examDate,
        desiredRetention,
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
      className="fixed inset-0 z-50 bg-[#1C1917]/35 backdrop-blur-[2px] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smle-settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="bg-[#FAF8F4] w-full max-w-md h-full flex flex-col shadow-2xl border-r border-[#1C1917]/10">
        {/* Header */}
        <div className="px-6 py-4 bg-white border-b border-[#1C1917]/[0.07] flex items-center justify-between gap-3">
          <h2 id="smle-settings-title" className="font-display text-lg font-bold text-[#1C1917]">
            إعدادات FSRS والاختبار
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق الإعدادات"
            className="w-9 h-9 rounded-full text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
            {/* Daily Lecture Goal */}
            <div className="rounded-2xl bg-white border border-[#1C1917]/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#1C1917]">الهدف اليومي للمحاضرات</div>
                  <p className="text-[11px] text-[#78716C] mt-0.5">
                    عند بلوغه تُسجّل عادة SMLE كمُنجزة تلقائياً في متتبع العادات.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setDailyGoal((g) => Math.max(SMLE_CONSTRAINTS.minDailyGoal, g - 1))
                    }
                    aria-label="تقليل الهدف اليومي"
                    className="w-8 h-8 rounded-lg bg-[#F6F3EE] hover:bg-[#EFEAE2] font-mono text-sm font-bold text-[#1C1917] cursor-pointer"
                  >
                    −
                  </button>
                  <span className="w-8 text-center font-mono text-sm font-bold tabular-nums text-[#1C1917]">
                    {dailyGoal}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDailyGoal((g) => Math.min(SMLE_CONSTRAINTS.maxDailyGoal, g + 1))
                    }
                    aria-label="زيادة الهدف اليومي"
                    className="w-8 h-8 rounded-lg bg-[#F6F3EE] hover:bg-[#EFEAE2] font-mono text-sm font-bold text-[#1C1917] cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            {/* SMLE Exam Date */}
            <div className="rounded-2xl bg-white border border-[#1C1917]/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="smle-exam-date" className="text-xs font-semibold text-[#1C1917]">
                  تاريخ اختبار SMLE المستهدف
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setExamDate(addDays(todayKey, 365))}
                    className="h-7 px-2.5 rounded-lg bg-[#F6F3EE] text-[11px] font-medium text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                  >
                    بعد سنة
                  </button>
                  <button
                    type="button"
                    onClick={() => setExamDate(addDays(todayKey, 730))}
                    className="h-7 px-2.5 rounded-lg bg-[#F6F3EE] text-[11px] font-medium text-[#57534E] hover:text-[#1C1917] cursor-pointer"
                  >
                    بعد سنتين
                  </button>
                </div>
              </div>
              <DatePickerField
                id="smle-exam-date"
                value={examDate}
                min={todayKey}
                ariaLabel="تاريخ اختبار SMLE"
                onChange={setExamDate}
                className="h-11 px-3.5"
              />
            </div>

            {/* FSRS Desired Retention (0.80 - 0.92) */}
            <div className="rounded-2xl bg-white border border-[#1C1917]/[0.08] p-4 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor="smle-retention-range" className="text-xs font-semibold text-[#1C1917]">
                  نسبة الاحتفاظ المستهدفة (Desired Retention)
                </label>
                <span className="font-mono text-sm font-bold text-[#0F8A5F] tabular-nums">
                  {Math.round(desiredRetention * 100)}%
                </span>
              </div>
              <input
                id="smle-retention-range"
                type="range"
                min={0.8}
                max={0.92}
                step={0.01}
                value={desiredRetention}
                onChange={(e) => setDesiredRetention(Number(e.target.value))}
                className="w-full accent-[#1C1917] cursor-pointer"
              />
              <div className="flex items-center justify-between font-mono text-[11px] text-[#A8A29E] tabular-nums">
                <span>80% (أخف)</span>
                <span className="text-[#0F8A5F] font-semibold">85% (موصى به لسنتين)</span>
                <span>92% (مكثف)</span>
              </div>
            </div>

            {/* FSRS Maximum Interval */}
            <div className="rounded-2xl bg-white border border-[#1C1917]/[0.08] p-4 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor="smle-max-interval" className="text-xs font-semibold text-[#1C1917]">
                  أقصى فاصل بين مراجعتين (Maximum Interval)
                </label>
                <span className="font-mono text-sm font-bold text-[#1C1917] tabular-nums">
                  {maxInterval}d
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[90, 120, 180, 270, 365].map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setMaxInterval(days)}
                    className={`h-8 px-3 rounded-lg font-mono text-xs tabular-nums transition-colors cursor-pointer ${
                      maxInterval === days
                        ? 'bg-[#1C1917] text-white font-semibold'
                        : 'bg-[#F6F3EE] text-[#57534E] hover:bg-[#EFEAE2]'
                    }`}
                  >
                    {days}d
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[#78716C] leading-relaxed">
                القيمة الافتراضية <span className="font-mono">180d</span> تضمن مرورك على كل محاضرة
                مرتين على الأقل سنوياً قبل الاختبار.
              </p>
            </div>

            {/* Habit Tracker Link Status */}
            <div className="rounded-2xl bg-white border border-[#1C1917]/[0.08] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1C1917]">
                  <Link2 className="w-4 h-4 text-[#A68460]" aria-hidden="true" />
                  <span>الربط مع متتبع العادات</span>
                </div>
                {hasLinkedHabit && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F8A5F]">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>مرتبط</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#78716C] leading-relaxed">
                عند استرجاع {dailyGoal} محاضرة اليوم تُعلّم عادة{' '}
                <strong className="text-[#1C1917]">SMLE Spaced Retrieval</strong> تلقائياً ليُحتسب
                سجلك الأسبوعي وسلسلة أيامك دون جهد إضافي.
              </p>
              {!hasLinkedHabit && (
                <button
                  type="button"
                  disabled={linkingHabit}
                  onClick={() => void handleActivateHabit()}
                  className="h-9 px-3.5 rounded-xl bg-[#1C1917] text-white text-xs font-semibold hover:bg-[#292524] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {linkingHabit ? 'جاري التفعيل...' : 'إضافة عادة SMLE إلى العادات الآن'}
                </button>
              )}
            </div>

            {/* JSON Backup Export / Import */}
            <div className="rounded-2xl bg-white border border-[#1C1917]/[0.08] p-4 space-y-3">
              <div className="text-xs font-semibold text-[#1C1917]">نسخ احتياطي لبيانات SMLE (JSON)</div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleExport}
                  className="h-10 px-3 rounded-xl border border-[#1C1917]/12 bg-[#FAF8F4] hover:bg-[#F2EDE4] text-xs font-medium text-[#1C1917] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>تصدير JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-10 px-3 rounded-xl border border-[#1C1917]/12 bg-[#FAF8F4] hover:bg-[#F2EDE4] text-xs font-medium text-[#1C1917] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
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
                <p className="text-xs text-[#0F8A5F] font-medium">{backupNotice}</p>
              )}
              {backupError && (
                <p className="text-xs text-[#C83E2B] font-medium">{backupError}</p>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="px-6 py-4 bg-white border-t border-[#1C1917]/[0.07] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-full text-xs sm:text-sm font-medium text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="smle-save-settings-btn"
              className="h-10 px-5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-xs sm:text-sm font-semibold hover:bg-[#292524] transition-colors cursor-pointer disabled:opacity-50"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
