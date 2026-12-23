import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Layers, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  LectureFormInput,
  LectureTopic,
  SMLE_CONSTRAINTS,
  SMLE_SPECIALTIES,
} from '../types/smle';
import {
  formatArabicStability,
  formatNextReviewRelativeArabic,
  getLectureRetrievabilityPct,
} from '../lib/fsrs';
import { formatReviewCount } from '../utils/arabicGrammar';
import { formatArabicShortDate } from '../utils/habitEngine';

interface SmleLectureDrawerProps {
  open: boolean;
  initialTab?: 'single' | 'bulk';
  editingLecture: LectureTopic | null;
  todayKey: string;
  existingSpecialties: string[];
  onClose: () => void;
  onSaveSingle: (input: LectureFormInput, editingId?: string) => Promise<void>;
  onBulkAdd: (rawLines: string, specialty: string) => Promise<number>;
  onResetSchedule: (lectureId: string) => Promise<void>;
  onDelete: (lectureId: string) => Promise<void>;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

export function SmleLectureDrawer({
  open,
  initialTab = 'single',
  editingLecture,
  todayKey,
  existingSpecialties,
  onClose,
  onSaveSingle,
  onBulkAdd,
  onResetSchedule,
  onDelete,
}: SmleLectureDrawerProps) {
  const [tab, setTab] = useState<'single' | 'bulk'>('single');
  const [title, setTitle] = useState('');
  const [specialty, setSpecialty] = useState<string>(SMLE_SPECIALTIES[0]);
  const [useCustomSpecialty, setUseCustomSpecialty] = useState(false);
  const [customSpecialty, setCustomSpecialty] = useState('');
  const [highYieldNotes, setHighYieldNotes] = useState('');
  const [resourceLink, setResourceLink] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const allSpecialtyChoices = useMemo(() => {
    const set = new Set<string>(SMLE_SPECIALTIES);
    for (const s of existingSpecialties) {
      if (s.trim()) set.add(s.trim());
    }
    return Array.from(set);
  }, [existingSpecialties]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setConfirmDelete(false);
    setConfirmReset(false);
    setSaving(false);

    if (editingLecture) {
      setTab('single');
      setTitle(editingLecture.title);
      if (allSpecialtyChoices.includes(editingLecture.specialty)) {
        setSpecialty(editingLecture.specialty);
        setUseCustomSpecialty(false);
        setCustomSpecialty('');
      } else {
        setUseCustomSpecialty(true);
        setCustomSpecialty(editingLecture.specialty);
      }
      setHighYieldNotes(editingLecture.highYieldNotes);
      setResourceLink(editingLecture.resourceLink);
      setBulkText('');
    } else {
      setTab(initialTab);
      setTitle('');
      setSpecialty(SMLE_SPECIALTIES[0]);
      setUseCustomSpecialty(false);
      setCustomSpecialty('');
      setHighYieldNotes('');
      setResourceLink('');
      setBulkText('');
    }
  }, [open, editingLecture, initialTab, allSpecialtyChoices]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  const bulkLineCount = useMemo(() => {
    return bulkText
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-•*\d.)\s]+/, '').trim())
      .filter((l) => l.length > 0).length;
  }, [bulkText]);

  if (!open) return null;

  const resolvedSpecialty = (useCustomSpecialty ? customSpecialty : specialty).trim() || 'Other';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);

    if (tab === 'bulk' && !editingLecture) {
      if (bulkLineCount === 0) {
        setErrorMsg('ألصق عنوان محاضرة واحدة على الأقل (كل محاضرة في سطر منفصل).');
        return;
      }
      setSaving(true);
      try {
        await onBulkAdd(bulkText, resolvedSpecialty);
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'تعذّرت الإضافة المجمّعة.');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!title.trim()) {
      setErrorMsg('الرجاء إدخال عنوان المحاضرة أو الموضوع الطبي.');
      return;
    }

    setSaving(true);
    try {
      await onSaveSingle(
        {
          title: title.trim(),
          specialty: resolvedSpecialty,
          highYieldNotes: highYieldNotes.trim(),
          resourceLink: resourceLink.trim(),
        },
        editingLecture?.id
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر حفظ المحاضرة.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!editingLecture || saving) return;
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setSaving(true);
    try {
      await onResetSchedule(editingLecture.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّرت إعادة ضبط الجدول.');
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingLecture || saving) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      await onDelete(editingLecture.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر حذف المحاضرة.');
      setSaving(false);
    }
  };

  const recentReviews = editingLecture
    ? [...editingLecture.reviewHistory].reverse().slice(0, 5)
    : [];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1C1917]/35 backdrop-blur-[2px] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smle-lecture-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="bg-[#FAF8F4] w-full max-w-lg h-full flex flex-col shadow-2xl border-r border-[#1C1917]/10">
        {/* Drawer Header */}
        <div className="px-6 py-4 bg-white border-b border-[#1C1917]/[0.07] flex items-center justify-between gap-3">
          <h2
            id="smle-lecture-drawer-title"
            className="font-display text-lg font-bold text-[#1C1917]"
          >
            {editingLecture
              ? 'تعديل المحاضرة'
              : tab === 'bulk'
                ? 'إضافة محاضرات مجمّعة'
                : 'إضافة محاضرة SMLE'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-full text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl bg-[#FDF0EE] border border-[#C83E2B]/25 px-3.5 py-2.5 text-xs text-[#A82A18]"
              >
                {errorMsg}
              </div>
            )}

            {/* Single vs Bulk Toggle (Add mode only) */}
            {!editingLecture && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#EFEAE2]/80">
                <button
                  type="button"
                  onClick={() => setTab('single')}
                  className={`h-9 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    tab === 'single'
                      ? 'bg-white text-[#1C1917] font-semibold shadow-xs'
                      : 'text-[#78716C] hover:text-[#1C1917]'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>محاضرة واحدة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('bulk')}
                  className={`h-9 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    tab === 'bulk'
                      ? 'bg-white text-[#1C1917] font-semibold shadow-xs'
                      : 'text-[#78716C] hover:text-[#1C1917]'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>إضافة مجمّعة (قائمة)</span>
                </button>
              </div>
            )}

            {/* Specialty Picker (Shared by Single and Bulk) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#1C1917]">التخصص الطبي</label>
                <button
                  type="button"
                  onClick={() => setUseCustomSpecialty((v) => !v)}
                  className="text-xs font-medium text-[#A68460] hover:text-[#1C1917] transition-colors cursor-pointer"
                >
                  {useCustomSpecialty ? 'اختيار من القائمة' : '+ وسم تخصص مخصص'}
                </button>
              </div>

              {useCustomSpecialty ? (
                <input
                  type="text"
                  dir="auto"
                  maxLength={SMLE_CONSTRAINTS.specialtyMaxLength}
                  value={customSpecialty}
                  onChange={(e) => setCustomSpecialty(e.target.value)}
                  placeholder="مثال: Dermatology, Orthopedics, Emergency..."
                  className="w-full h-11 rounded-xl bg-white border border-[#1C1917]/12 px-3.5 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1C1917]"
                />
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {allSpecialtyChoices.map((spec) => {
                    const active = specialty === spec;
                    return (
                      <button
                        key={spec}
                        type="button"
                        onClick={() => setSpecialty(spec)}
                        className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[#1C1917] text-white'
                            : 'bg-white border border-[#1C1917]/10 text-[#57534E] hover:border-[#1C1917]/30'
                        }`}
                      >
                        {spec}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {tab === 'bulk' && !editingLecture ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="smle-bulk-input" className="text-xs font-semibold text-[#1C1917]">
                    عناوين المحاضرات (عنوان واحد في كل سطر)
                  </label>
                  <span className="font-mono text-xs text-[#A68460] tabular-nums">
                    {bulkLineCount} محاضرة
                  </span>
                </div>
                <textarea
                  id="smle-bulk-input"
                  dir="auto"
                  rows={10}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`Acute Coronary Syndrome (STEMI/NSTEMI)\nAtrial Fibrillation & Anticoagulation\nCommunity-Acquired Pneumonia\nChronic Kidney Disease & Electrolytes`}
                  className="w-full rounded-2xl bg-white border border-[#1C1917]/12 px-4 py-3 text-sm text-[#1C1917] placeholder:text-[#A8A29E] leading-relaxed focus:outline-none focus:border-[#1C1917] resize-y"
                />
                <p className="text-xs text-[#78716C]">
                  تُضاف جميع العناوين بحالة «جديدة · New» تحت تخصص{' '}
                  <strong className="text-[#1C1917]" dir="auto">
                    {resolvedSpecialty}
                  </strong>{' '}
                  لتدخل مباشرة في طابور الاسترجاع الأول.
                </p>
              </div>
            ) : (
              <>
                {/* Title */}
                <div className="space-y-1.5">
                  <label htmlFor="smle-title-input" className="text-xs font-semibold text-[#1C1917]">
                    عنوان المحاضرة / الموضوع الطبي
                  </label>
                  <input
                    id="smle-title-input"
                    type="text"
                    dir="auto"
                    required
                    maxLength={SMLE_CONSTRAINTS.titleMaxLength}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="مثال: Heart Failure Management (HFrEF & HFpEF)"
                    className="w-full h-11 rounded-xl bg-white border border-[#1C1917]/12 px-3.5 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1C1917]"
                  />
                </div>

                {/* High-Yield Notes */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="smle-notes-input"
                      className="text-xs font-semibold text-[#1C1917]"
                    >
                      ملاحظات مرجعية عالية الأهمية (اختياري)
                    </label>
                    <span className="text-[11px] text-[#78716C]">تُخفى تلقائياً أثناء التسميع</span>
                  </div>
                  <textarea
                    id="smle-notes-input"
                    dir="auto"
                    rows={5}
                    maxLength={SMLE_CONSTRAINTS.highYieldNotesMaxLength}
                    value={highYieldNotes}
                    onChange={(e) => setHighYieldNotes(e.target.value)}
                    placeholder="• First-line management&#10;• Diagnostic criteria & gold standard&#10;• Classic SMLE exam pearls..."
                    className="w-full rounded-xl bg-white border border-[#1C1917]/12 px-3.5 py-2.5 text-sm text-[#1C1917] placeholder:text-[#A8A29E] leading-relaxed focus:outline-none focus:border-[#1C1917] resize-y"
                  />
                </div>

                {/* Resource Link */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="smle-link-input"
                    className="text-xs font-semibold text-[#1C1917]"
                  >
                    رابط الشرائح أو الملاحظات — Obsidian / Notion / Drive (اختياري)
                  </label>
                  <input
                    id="smle-link-input"
                    type="text"
                    dir="ltr"
                    maxLength={SMLE_CONSTRAINTS.resourceLinkMaxLength}
                    value={resourceLink}
                    onChange={(e) => setResourceLink(e.target.value)}
                    placeholder="https://... أو obsidian://open?vault=SMLE&file=..."
                    className="w-full h-10 rounded-xl bg-white border border-[#1C1917]/12 px-3.5 text-xs font-mono text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1C1917]"
                  />
                </div>

                {/* Edit-Only: FSRS Memory Summary, Review History & Reset/Delete Controls */}
                {editingLecture && (
                  <div className="space-y-4 pt-3 border-t border-[#1C1917]/[0.08]">
                    <div className="rounded-2xl bg-white border border-[#1C1917]/[0.08] p-4 space-y-2.5">
                      <h3 className="text-xs font-semibold text-[#1C1917]">
                        ملخص حالة الذاكرة (FSRS)
                      </h3>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="rounded-xl bg-[#FAF8F4] px-3 py-2">
                          <div className="text-[11px] text-[#78716C]">تقدير التذكّر الآن</div>
                          <div className="font-mono text-sm font-bold text-[#1C1917] tabular-nums mt-0.5">
                            {(() => {
                              const p = getLectureRetrievabilityPct(editingLecture, todayKey);
                              return p === null ? 'جديدة (New)' : `${p}%`;
                            })()}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#FAF8F4] px-3 py-2">
                          <div className="text-[11px] text-[#78716C]">قوة ثبات الذاكرة</div>
                          <div className="text-sm font-semibold text-[#1C1917] tabular-nums mt-0.5">
                            {editingLecture.fsrs.stability > 0
                              ? formatArabicStability(editingLecture.fsrs.stability)
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#FAF8F4] px-3 py-2">
                          <div className="text-[11px] text-[#78716C]">المراجعة القادمة</div>
                          <div className="text-xs font-semibold text-[#1C1917] mt-0.5">
                            {editingLecture.fsrs.stability > 0
                              ? formatNextReviewRelativeArabic(editingLecture.fsrs.due, todayKey)
                              : 'جاهزة للاسترجاع الأول'}
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#FAF8F4] px-3 py-2">
                          <div className="text-[11px] text-[#78716C]">إجمالي المراجعات</div>
                          <div className="text-xs font-semibold text-[#1C1917] tabular-nums mt-0.5">
                            {formatReviewCount(editingLecture.fsrs.reps)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {recentReviews.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-semibold text-[#1C1917]">
                          آخر جلسات الاسترجاع ({editingLecture.reviewHistory.length})
                        </h3>
                        <div className="space-y-2">
                          {recentReviews.map((rev, idx) => (
                            <div
                              key={`${rev.date}-${idx}`}
                              className="rounded-xl bg-white border border-[#1C1917]/[0.07] p-3 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-[#78716C]">
                                <span>{formatArabicShortDate(rev.date)}</span>
                                <span className="font-mono text-[#1C1917] font-medium">
                                  {RATING_LABELS[rev.rating] ?? 'Good'} ·{' '}
                                  {rev.mode === 'qbank'
                                    ? `QBank ${rev.qbankScore ?? 0}%`
                                    : 'Blurt'}
                                </span>
                              </div>
                              {rev.blurtText && (
                                <p dir="auto" className="text-[#57534E] line-clamp-2 leading-relaxed">
                                  {rev.blurtText}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleReset()}
                        className={`h-9 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          confirmReset
                            ? 'bg-[#FEF6EA] border-[#C67A1E] text-[#9A5B0E] font-semibold'
                            : 'bg-white border-[#1C1917]/12 text-[#57534E] hover:text-[#1C1917]'
                        }`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {confirmReset ? 'اضغط مجدداً لتأكيد إعادة الضبط' : 'إعادة ضبط جدول FSRS'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleDelete()}
                        className={`h-9 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          confirmDelete
                            ? 'bg-[#FDF0EE] border-[#C83E2B] text-[#A82A18] font-semibold'
                            : 'bg-white border-[#C83E2B]/25 text-[#C83E2B] hover:bg-[#FDF0EE]'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {confirmDelete ? 'اضغط للتأكيد النهائي للحذف' : 'حذف المحاضرة'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Drawer Footer */}
          <div className="px-6 py-4 bg-white border-t border-[#1C1917]/[0.07] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="h-10 px-4 rounded-full text-xs sm:text-sm font-medium text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] transition-colors cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="smle-save-lecture-btn"
              className="h-10 px-5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-xs sm:text-sm font-semibold hover:bg-[#292524] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              {saving
                ? 'جاري الحفظ...'
                : editingLecture
                  ? 'حفظ التعديلات'
                  : tab === 'bulk'
                    ? `إضافة ${bulkLineCount || ''} محاضرات`
                    : 'إضافة المحاضرة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
