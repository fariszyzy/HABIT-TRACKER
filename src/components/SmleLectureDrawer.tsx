import { FormEvent, useEffect, useMemo, useState } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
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
  isSafeResourceLink,
} from '../lib/fsrs';
import { formatReviewCount } from '../utils/arabicGrammar';
import { formatArabicShortDate } from '../utils/habitEngine';
import { acquireBodyScrollLock } from '../utils/scrollLock';
import { AutoGrowTextarea } from './AutoGrowTextarea';

interface SmleLectureDrawerProps {
  open: boolean;
  initialTab?: 'single' | 'bulk';
  editingLecture: LectureTopic | null;
  todayKey: string;
  existingSpecialties: string[];
  existingTitles?: string[];
  onClose: () => void;
  onSaveSingle: (input: LectureFormInput, editingId?: string) => Promise<void>;
  onBulkAdd: (rawLines: string, specialty: string) => Promise<number>;
  onResetSchedule: (lectureId: string) => Promise<void>;
  onDelete: (lectureId: string) => Promise<void>;
}

export const SMLE_BULK_CAP = 100;

export interface BulkLectureAnalysis {
  titles: string[];
  parsedCount: number;
  duplicateCount: number;
  uniqueNewCount: number;
  isOverCap: boolean;
}

export function parseBulkLectureLines(rawText: string): string[] {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trimStart().replace(/^(?:[-•*]\s+|\d+[.)]\s+)/, '').trim())
    .filter((line) => line.length > 0);
}

export function analyzeBulkLectureLines(
  rawText: string,
  existingTitles: readonly string[] = [],
  cap = SMLE_BULK_CAP
): BulkLectureAnalysis {
  const parsed = parseBulkLectureLines(rawText).map((line) =>
    line.slice(0, SMLE_CONSTRAINTS.titleMaxLength)
  );
  const seen = new Set(existingTitles.map((t) => t.trim().toLowerCase()).filter(Boolean));
  const unique: string[] = [];
  let duplicateCount = 0;

  for (const line of parsed) {
    const key = line.toLowerCase();
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    unique.push(line);
  }

  return {
    titles: unique.slice(0, cap),
    parsedCount: parsed.length,
    duplicateCount,
    uniqueNewCount: unique.length,
    isOverCap: unique.length > cap,
  };
}

export function SmleLectureDrawer(props: SmleLectureDrawerProps) {
  if (!props.open) return null;
  const drawerKey = props.editingLecture ? `edit-${props.editingLecture.id}` : `add-${props.initialTab ?? 'single'}`;
  return <SmleLectureDrawerInner key={drawerKey} {...props} />;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

function SmleLectureDrawerInner({
  initialTab = 'single',
  editingLecture,
  todayKey,
  existingSpecialties,
  existingTitles = [],
  onClose,
  onSaveSingle,
  onBulkAdd,
  onResetSchedule,
  onDelete,
}: SmleLectureDrawerProps) {
  const allSpecialtyChoices = useMemo(() => {
    const set = new Set<string>(SMLE_SPECIALTIES);
    for (const s of existingSpecialties) {
      if (s.trim()) set.add(s.trim());
    }
    return Array.from(set);
  }, [existingSpecialties]);

  const initialInList = editingLecture ? allSpecialtyChoices.includes(editingLecture.specialty) : true;

  const [tab, setTab] = useState<'single' | 'bulk'>(editingLecture ? 'single' : initialTab);
  const [title, setTitle] = useState(editingLecture?.title ?? '');
  const [specialty, setSpecialty] = useState<string>(
    editingLecture && initialInList ? editingLecture.specialty : SMLE_SPECIALTIES[0]
  );
  const [useCustomSpecialty, setUseCustomSpecialty] = useState(Boolean(editingLecture && !initialInList));
  const [customSpecialty, setCustomSpecialty] = useState(
    editingLecture && !initialInList ? editingLecture.specialty : ''
  );
  const [highYieldNotes, setHighYieldNotes] = useState(editingLecture?.highYieldNotes ?? '');
  const [resourceLink, setResourceLink] = useState(editingLecture?.resourceLink ?? '');
  const [bulkText, setBulkText] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => acquireBodyScrollLock(), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saving, onClose]);

  const bulkAnalysis = useMemo(
    () => analyzeBulkLectureLines(bulkText, existingTitles, SMLE_BULK_CAP),
    [bulkText, existingTitles]
  );
  const bulkLineCount = bulkAnalysis.titles.length;

  const resolvedSpecialty = (useCustomSpecialty ? customSpecialty : specialty).trim() || 'Other';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);

    if (tab === 'bulk' && !editingLecture) {
      if (bulkAnalysis.parsedCount === 0) {
        setErrorMsg('ألصق عنوان محاضرة واحدة على الأقل (كل محاضرة في سطر منفصل).');
        return;
      }
      if (bulkLineCount === 0) {
        setErrorMsg('جميع العناوين الملصقة مكررة وموجودة مسبقاً.');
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

    const trimmedLink = resourceLink.trim();
    if (trimmedLink && !isSafeResourceLink(trimmedLink)) {
      setErrorMsg('الرابط يجب أن يبدأ بـ https:// أو http:// أو obsidian:// أو notion://');
      return;
    }

    setSaving(true);
    try {
      await onSaveSingle(
        {
          title: title.trim(),
          specialty: resolvedSpecialty,
          highYieldNotes: highYieldNotes.trim(),
          resourceLink: trimmedLink,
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
      className="smle-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smle-lecture-drawer-title"
      data-testid="smle-lecture-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <aside className="smle-drawer">
        {/* Fixed Header */}
        <div className="smle-drawer-head">
          <h2 id="smle-lecture-drawer-title">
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
            className="smle-btn-sec"
            style={{ height: 32, padding: '0 10px' }}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          {/* Scrollable Body */}
          <div className="smle-drawer-body">
            {errorMsg && (
              <div role="alert" className="smle-d-alert">
                {errorMsg}
              </div>
            )}

            {/* Single vs Bulk Segmented Toggle (Add mode only) */}
            {!editingLecture && (
              <div className="smle-seg-mode" role="tablist" aria-label="وضع الإضافة">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'single'}
                  data-testid="smle-drawer-mode-single"
                  onClick={() => setTab('single')}
                  className={tab === 'single' ? 'active' : ''}
                >
                  + محاضرة واحدة
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'bulk'}
                  data-testid="smle-drawer-mode-bulk"
                  onClick={() => setTab('bulk')}
                  className={tab === 'bulk' ? 'active' : ''}
                >
                  إضافة مجمّعة (قائمة)
                </button>
              </div>
            )}

            {/* Specialty Selector (Shared by Single and Bulk) */}
            <div className="smle-d-field">
              <label>
                <span>التخصص الطبي</span>
                <button
                  type="button"
                  onClick={() => setUseCustomSpecialty((v) => !v)}
                  className="text-[11.5px] font-semibold cursor-pointer"
                  style={{ color: 'var(--smle-text-muted)' }}
                >
                  {useCustomSpecialty ? 'اختيار من القائمة' : '+ وسم تخصص مخصص'}
                </button>
              </label>

              {useCustomSpecialty ? (
                <AutoGrowTextarea
                  singleLine
                  dir="auto"
                  maxLength={SMLE_CONSTRAINTS.specialtyMaxLength}
                  value={customSpecialty}
                  onChange={(e) => setCustomSpecialty(e.target.value)}
                  placeholder="مثال: Dermatology, Orthopedics, Emergency..."
                />
              ) : (
                <div className="smle-pill-choices" data-testid="smle-drawer-specialties">
                  {allSpecialtyChoices.map((spec) => {
                    const active = specialty === spec;
                    return (
                      <button
                        key={spec}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSpecialty(spec)}
                        className={`smle-p-choice${active ? ' active' : ''}`}
                      >
                        {spec}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {tab === 'bulk' && !editingLecture ? (
              <div className="flex flex-col gap-2.5" data-testid="smle-bulk-fields">
                <div className="smle-d-field">
                  <label htmlFor="smle-bulk-input">
                    <span>عناوين المحاضرات (عنوان واحد في كل سطر)</span>
                    <span
                      data-testid="smle-bulk-count"
                      className="tabular-nums"
                      style={{ color: 'var(--smle-green)', fontWeight: 700 }}
                    >
                      {bulkLineCount} محاضرة
                    </span>
                  </label>
                  <AutoGrowTextarea
                    id="smle-bulk-input"
                    data-testid="smle-bulk-input"
                    dir="ltr"
                    minHeight={160}
                    maxHeight={360}
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                    placeholder={`Acute Coronary Syndrome (STEMI/NSTEMI)\nAtrial Fibrillation & Anticoagulation\nCommunity-Acquired Pneumonia\nChronic Kidney Disease & Electrolytes`}
                  />
                </div>
                {bulkAnalysis.duplicateCount > 0 && (
                  <p
                    data-testid="smle-bulk-duplicate-notice"
                    className="smle-d-hint"
                    style={{ marginBottom: 0, color: 'var(--smle-amber)' }}
                  >
                    سيتم تخطي {bulkAnalysis.duplicateCount} {bulkAnalysis.duplicateCount === 1 ? 'عنوان مكرر' : 'عناوين مكررة'} (موجودة مسبقاً أو مكررة داخل القائمة).
                  </p>
                )}
                {bulkAnalysis.isOverCap && (
                  <p
                    role="status"
                    data-testid="smle-bulk-cap-notice"
                    className="smle-d-hint"
                    style={{ marginBottom: 0, color: 'var(--smle-red)', fontWeight: 700 }}
                  >
                    الحد الأقصى 100 محاضرة في الدفعة الواحدة — ستُضاف أول 100 محاضرة
                  </p>
                )}
                <p className="smle-d-hint" style={{ marginBottom: 0 }}>
                  تُضاف جميع العناوين بحالة «جديدة · New» تحت تخصص{' '}
                  <strong style={{ color: 'var(--smle-text)' }} dir="auto">
                    {resolvedSpecialty}
                  </strong>{' '}
                  لتدخل مباشرة في طابور الاسترجاع الأول.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3.5" data-testid="smle-single-fields">
                {/* Title */}
                <div className="smle-d-field">
                  <label htmlFor="smle-title-input">
                    <span>عنوان المحاضرة / الموضوع الطبي</span>
                  </label>
                  <AutoGrowTextarea
                    id="smle-title-input"
                    data-testid="smle-title-input"
                    singleLine
                    dir="auto"
                    required
                    maxLength={SMLE_CONSTRAINTS.titleMaxLength}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Heart Failure Management (HFrEF & HFpEF)"
                  />
                </div>

                {/* High-Yield Notes */}
                <div className="smle-d-field">
                  <label htmlFor="smle-notes-input">
                    <span>ملاحظات مرجعية عالية الأهمية (اختياري)</span>
                    <span
                      style={{
                        fontWeight: 500,
                        fontSize: '0.7rem',
                        color: 'var(--smle-text-faint)',
                      }}
                    >
                      تُخفى تلقائياً أثناء التسميع
                    </span>
                  </label>
                  <AutoGrowTextarea
                    id="smle-notes-input"
                    dir="auto"
                    rows={4}
                    minHeight={108}
                    maxHeight={360}
                    maxLength={SMLE_CONSTRAINTS.highYieldNotesMaxLength}
                    value={highYieldNotes}
                    onChange={(e) => setHighYieldNotes(e.target.value)}
                    placeholder="• First-line management&#10;• Diagnostic criteria & gold standard&#10;• Classic SMLE exam pearls..."
                  />
                </div>

                {/* Resource Link */}
                <div className="smle-d-field">
                  <label htmlFor="smle-link-input">
                    <span>رابط الشرائح أو الملاحظات — Obsidian / Notion / Drive</span>
                  </label>
                  <AutoGrowTextarea
                    id="smle-link-input"
                    singleLine
                    dir="ltr"
                    maxLength={SMLE_CONSTRAINTS.resourceLinkMaxLength}
                    value={resourceLink}
                    onChange={(e) => setResourceLink(e.target.value)}
                    placeholder="https://... or obsidian://open?vault=SMLE&file=..."
                    className="break-all"
                  />
                </div>

                {/* Edit-Only: FSRS Memory Summary, Review History & Reset/Delete Controls */}
                {editingLecture && (
                  <div
                    className="flex flex-col gap-4 pt-3"
                    style={{ borderTop: '1px solid var(--smle-border)' }}
                  >
                    <div className="smle-d-card">
                      <div className="smle-d-label" style={{ marginBottom: 10 }}>
                        <span>ملخص حالة الذاكرة (FSRS)</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div
                          className="rounded-xl px-3 py-2"
                          style={{
                            backgroundColor: 'var(--smle-surface)',
                            border: '1px solid var(--smle-border)',
                          }}
                        >
                          <div style={{ color: 'var(--smle-text-muted)', fontSize: '0.7rem' }}>
                            تقدير التذكّر الآن
                          </div>
                          <div className="font-mono text-sm font-bold tabular-nums mt-0.5">
                            {(() => {
                              const p = getLectureRetrievabilityPct(editingLecture, todayKey);
                              return p === null ? 'جديدة (New)' : `${p}%`;
                            })()}
                          </div>
                        </div>
                        <div
                          className="rounded-xl px-3 py-2"
                          style={{
                            backgroundColor: 'var(--smle-surface)',
                            border: '1px solid var(--smle-border)',
                          }}
                        >
                          <div style={{ color: 'var(--smle-text-muted)', fontSize: '0.7rem' }}>
                            قوة ثبات الذاكرة
                          </div>
                          <div className="text-sm font-semibold tabular-nums mt-0.5">
                            {editingLecture.fsrs.stability > 0
                              ? formatArabicStability(editingLecture.fsrs.stability)
                              : '—'}
                          </div>
                        </div>
                        <div
                          className="rounded-xl px-3 py-2"
                          style={{
                            backgroundColor: 'var(--smle-surface)',
                            border: '1px solid var(--smle-border)',
                          }}
                        >
                          <div style={{ color: 'var(--smle-text-muted)', fontSize: '0.7rem' }}>
                            المراجعة القادمة
                          </div>
                          <div className="text-xs font-semibold mt-0.5">
                            {editingLecture.fsrs.stability > 0
                              ? formatNextReviewRelativeArabic(editingLecture.fsrs.due, todayKey)
                              : 'جاهزة للاسترجاع الأول'}
                          </div>
                        </div>
                        <div
                          className="rounded-xl px-3 py-2"
                          style={{
                            backgroundColor: 'var(--smle-surface)',
                            border: '1px solid var(--smle-border)',
                          }}
                        >
                          <div style={{ color: 'var(--smle-text-muted)', fontSize: '0.7rem' }}>
                            إجمالي المراجعات
                          </div>
                          <div className="text-xs font-semibold tabular-nums mt-0.5">
                            {formatReviewCount(editingLecture.fsrs.reps)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {recentReviews.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <h3 className="text-xs font-bold" style={{ color: 'var(--smle-text)' }}>
                          آخر جلسات الاسترجاع ({editingLecture.reviewHistory.length})
                        </h3>
                        <div className="flex flex-col gap-2">
                          {recentReviews.map((rev, idx) => (
                            <div
                              key={`${rev.date}-${idx}`}
                              className="rounded-xl p-3 text-xs flex flex-col gap-1"
                              style={{
                                backgroundColor: 'var(--smle-surface-subtle)',
                                border: '1px solid var(--smle-border)',
                              }}
                            >
                              <div
                                className="flex items-center justify-between gap-2"
                                style={{ color: 'var(--smle-text-muted)' }}
                              >
                                <span>{formatArabicShortDate(rev.date)}</span>
                                <span
                                  className="font-mono font-semibold"
                                  style={{ color: 'var(--smle-text)' }}
                                >
                                  {RATING_LABELS[rev.rating] ?? 'Good'} ·{' '}
                                  {rev.mode === 'qbank'
                                    ? `QBank ${rev.qbankScore ?? 0}%`
                                    : 'Blurt'}
                                </span>
                              </div>
                              {rev.blurtText && (
                                <p
                                  dir="auto"
                                  className="line-clamp-2 leading-relaxed"
                                  style={{ color: 'var(--smle-text-muted)' }}
                                >
                                  {rev.blurtText}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleReset()}
                        className="smle-btn-sec"
                        style={
                          confirmReset
                            ? {
                                height: 36,
                                fontSize: '0.75rem',
                                backgroundColor: 'var(--smle-amber-bg)',
                                borderColor: 'var(--smle-amber)',
                                color: 'var(--smle-amber)',
                              }
                            : { height: 36, fontSize: '0.75rem' }
                        }
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {confirmReset ? 'اضغط مجدداً لتأكيد إعادة الضبط' : 'إعادة ضبط جدول FSRS'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={saving}
                        data-testid="smle-delete-lecture-btn"
                        onClick={() => void handleDelete()}
                        className="smle-btn-sec"
                        style={
                          confirmDelete
                            ? {
                                height: 36,
                                fontSize: '0.75rem',
                                backgroundColor: 'var(--smle-red-bg)',
                                borderColor: 'var(--smle-red)',
                                color: 'var(--smle-red)',
                                fontWeight: 700,
                              }
                            : {
                                height: 36,
                                fontSize: '0.75rem',
                                borderColor: 'var(--smle-red-border)',
                                color: 'var(--smle-red)',
                              }
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {confirmDelete ? 'اضغط للتأكيد النهائي للحذف' : 'حذف المحاضرة'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="smle-drawer-foot">
            <button
              type="submit"
              disabled={saving}
              data-testid="smle-save-lecture-btn"
              className="smle-btn-primary"
            >
              {saving
                ? 'جاري الحفظ...'
                : editingLecture
                  ? 'حفظ التعديلات'
                  : tab === 'bulk'
                    ? bulkLineCount > 0
                      ? `إضافة ${bulkLineCount} محاضرات`
                      : 'إضافة المحاضرات'
                    : 'إضافة المحاضرة'}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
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
