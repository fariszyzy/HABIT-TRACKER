import { ClipboardEvent, FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import {
  isAllowedLectureResourceUrl,
  LectureFormInput,
  LectureTopic,
  normalizeLectureResourceUrls,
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
import { DrawerShell } from './ui/DrawerShell';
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
export const SMLE_RESOURCE_LINKS_CAP = SMLE_CONSTRAINTS.resourceUrlsMaxCount;

export interface BulkLectureAnalysis {
  titles: string[];
  parsedCount: number;
  duplicateCount: number;
  uniqueNewCount: number;
  isOverCap: boolean;
}

export function normalizeProgressiveRows(rows: readonly string[], cap: number): string[] {
  const next = rows.length > 0 ? [...rows] : [''];
  while (next.length > 1 && !next[next.length - 1].trim() && !next[next.length - 2].trim()) {
    next.pop();
  }
  const lastRow = next[next.length - 1] ?? '';
  if (lastRow.trim().length > 0 && next.length < cap) {
    next.push('');
  }
  return next.length > 0 ? next : [''];
}

export function updateProgressiveRowAt(
  rows: readonly string[],
  index: number,
  value: string,
  cap: number
): string[] {
  const next = rows.length > 0 ? [...rows] : [''];
  if (index < 0 || index >= next.length) return normalizeProgressiveRows(next, cap);
  next[index] = value;
  return normalizeProgressiveRows(next, cap);
}

export function removeProgressiveRowAt(
  rows: readonly string[],
  index: number,
  cap: number
): string[] {
  const next = rows.length > 0 ? [...rows] : [''];
  if (index < 0 || index >= next.length) return normalizeProgressiveRows(next, cap);
  next.splice(index, 1);
  return normalizeProgressiveRows(next, cap);
}

export function createInitialResourceLinkRows(lecture: LectureTopic | null): string[] {
  if (!lecture) return [''];
  const urls = normalizeLectureResourceUrls(lecture);
  if (urls.length === 0) return [''];
  return normalizeProgressiveRows(urls, SMLE_RESOURCE_LINKS_CAP);
}

/**
 * Splits multi-line pasted text into consecutive progressive title boxes.
 * Returns null for single-line pastes so native input editing proceeds untouched.
 */
export function applyPasteToProgressiveRows(
  rows: readonly string[],
  index: number,
  pastedText: string,
  cap: number
): { rows: string[]; focusIndex: number } | null {
  if (!/[\r\n]/.test(pastedText)) return null;
  const parsedLines = parseBulkLectureLines(pastedText);
  if (parsedLines.length === 0) return null;

  const base = rows.length > 0 ? [...rows] : [''];
  const before = base.slice(0, index);
  const after = base.slice(index + 1).filter((line, i, arr) => i < arr.length - 1 || line.trim().length > 0);
  const merged = [...before, ...parsedLines, ...after];
  const normalized = normalizeProgressiveRows(merged, cap);
  const lastInsertedIndex = before.length + parsedLines.length - 1;
  const focusIndex = Math.min(normalized.length - 1, lastInsertedIndex + 1);
  return { rows: normalized, focusIndex };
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
  const [resourceRows, setResourceRows] = useState<string[]>(() =>
    createInitialResourceLinkRows(editingLecture)
  );
  const [bulkRows, setBulkRows] = useState<string[]>(['']);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const linkInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const bulkInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const pendingBulkFocusRef = useRef<number | null>(null);
  const pendingLinkFocusRef = useRef<number | null>(null);

  useEffect(() => {
    if (pendingBulkFocusRef.current !== null) {
      const idx = pendingBulkFocusRef.current;
      pendingBulkFocusRef.current = null;
      bulkInputRefs.current[idx]?.focus();
    }
  }, [bulkRows]);

  useEffect(() => {
    if (pendingLinkFocusRef.current !== null) {
      const idx = pendingLinkFocusRef.current;
      pendingLinkFocusRef.current = null;
      linkInputRefs.current[idx]?.focus();
    }
  }, [resourceRows]);

  const bulkText = useMemo(() => bulkRows.join('\n'), [bulkRows]);
  const bulkAnalysis = useMemo(
    () => analyzeBulkLectureLines(bulkText, existingTitles, SMLE_BULK_CAP),
    [bulkText, existingTitles]
  );
  const bulkLineCount = bulkAnalysis.titles.length;
  const filledResourceCount = useMemo(
    () => resourceRows.filter((url) => url.trim().length > 0).length,
    [resourceRows]
  );

  const resolvedSpecialty = (useCustomSpecialty ? customSpecialty : specialty).trim() || 'Other';

  const handleBulkRowChange = (idx: number, value: string) => {
    setBulkRows((prev) => updateProgressiveRowAt(prev, idx, value, SMLE_BULK_CAP));
  };

  const handleBulkRowRemove = (idx: number) => {
    setBulkRows((prev) => removeProgressiveRowAt(prev, idx, SMLE_BULK_CAP));
  };

  const handleBulkKeyDown = (e: KeyboardEvent<HTMLInputElement>, idx: number) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const nextIdx = idx + 1;
    if (nextIdx < bulkRows.length) {
      bulkInputRefs.current[nextIdx]?.focus();
      return;
    }
    if (bulkRows[idx]?.trim() && bulkRows.length < SMLE_BULK_CAP) {
      pendingBulkFocusRef.current = bulkRows.length;
      setBulkRows((prev) => normalizeProgressiveRows(prev, SMLE_BULK_CAP));
    }
  };

  const handleBulkPaste = (e: ClipboardEvent<HTMLInputElement>, idx: number) => {
    const text = e.clipboardData.getData('text/plain');
    const result = applyPasteToProgressiveRows(bulkRows, idx, text, SMLE_BULK_CAP);
    if (!result) return;
    e.preventDefault();
    pendingBulkFocusRef.current = result.focusIndex;
    setBulkRows(result.rows);
  };

  const handleResourceRowChange = (idx: number, value: string) => {
    setResourceRows((prev) => updateProgressiveRowAt(prev, idx, value, SMLE_RESOURCE_LINKS_CAP));
  };

  const handleResourceRowRemove = (idx: number) => {
    setResourceRows((prev) => removeProgressiveRowAt(prev, idx, SMLE_RESOURCE_LINKS_CAP));
  };

  const handleResourceKeyDown = (e: KeyboardEvent<HTMLInputElement>, idx: number) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const nextIdx = idx + 1;
    if (nextIdx < resourceRows.length) {
      linkInputRefs.current[nextIdx]?.focus();
      return;
    }
    if (resourceRows[idx]?.trim() && resourceRows.length < SMLE_RESOURCE_LINKS_CAP) {
      pendingLinkFocusRef.current = resourceRows.length;
      setResourceRows((prev) => normalizeProgressiveRows(prev, SMLE_RESOURCE_LINKS_CAP));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);

    if (tab === 'bulk' && !editingLecture) {
      if (bulkAnalysis.parsedCount === 0) {
        setErrorMsg('أدخل عنوان محاضرة واحدة على الأقل.');
        return;
      }
      if (bulkLineCount === 0) {
        setErrorMsg('جميع العناوين المدخلة مكررة وموجودة مسبقاً.');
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

    const trimmedLinks = resourceRows.map((row) => row.trim()).filter(Boolean);
    const invalidLink = trimmedLinks.find((link) => !isAllowedLectureResourceUrl(link));
    if (invalidLink) {
      setErrorMsg('كل رابط يجب أن يبدأ بـ https:// أو http:// أو obsidian:// أو notion:// (أو رابط تطبيق آمن).');
      return;
    }

    const normalizedLinks = normalizeLectureResourceUrls({ resourceUrls: trimmedLinks });

    setSaving(true);
    try {
      await onSaveSingle(
        {
          title: title.trim(),
          specialty: resolvedSpecialty,
          highYieldNotes: highYieldNotes.trim(),
          resourceLink: normalizedLinks[0] ?? '',
          ...(normalizedLinks.length > 0
            ? { resourceUrl: normalizedLinks[0], resourceUrls: normalizedLinks }
            : {}),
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

  const drawerTitle = editingLecture ? 'تعديل المحاضرة'
    : tab === 'bulk' ? 'إضافة محاضرات مجمّعة' : 'إضافة محاضرة SMLE';

  return (
    <DrawerShell open title={drawerTitle} dir="rtl" edge="left" className="eq-smle-drawer"
      testId="smle-lecture-drawer" onDismiss={() => { if (!saving) onClose(); }}>
      <form onSubmit={handleSubmit} className="eq-smle-drawer-form">
          <div className="eq-smle-form-fields">
            {errorMsg && (
              <div role="alert" className="eq-smle-alert">
                {errorMsg}
              </div>
            )}

            {/* Single vs Bulk Segmented Toggle (Add mode only) */}
            {!editingLecture && (
              <div className="eq-smle-segment" role="tablist" aria-label="وضع الإضافة">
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
            <div className="eq-smle-field">
              <div className="eq-smle-field-label">
                <span>التخصص الطبي</span>
                <button
                  type="button"
                  onClick={() => setUseCustomSpecialty((v) => !v)}
                  className="text-[11.5px] font-semibold cursor-pointer"
                  style={{ color: 'var(--eq-ink-secondary)' }}
                >
                  {useCustomSpecialty ? 'اختيار من القائمة' : '+ وسم تخصص مخصص'}
                </button>
              </div>

              {useCustomSpecialty ? (
                <AutoGrowTextarea
                  singleLine
                  aria-label="التخصص المخصص"
                  dir="auto"
                  maxLength={SMLE_CONSTRAINTS.specialtyMaxLength}
                  value={customSpecialty}
                  onChange={(e) => setCustomSpecialty(e.target.value)}
                  placeholder="مثال: Dermatology, Orthopedics, Emergency..."
                />
              ) : (
                <div className="eq-smle-pill-choices" data-testid="smle-drawer-specialties">
                  {allSpecialtyChoices.map((spec) => {
                    const active = specialty === spec;
                    return (
                      <button
                        key={spec}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSpecialty(spec)}
                        className={`eq-smle-choice${active ? ' active' : ''}`}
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
                <div className="eq-smle-field">
                  <label htmlFor="smle-bulk-input">
                    <span>عناوين المحاضرات</span>
                    <span
                      data-testid="smle-bulk-count"
                      className="tabular-nums"
                      style={{ color: 'var(--eq-success)', fontWeight: 700 }}
                    >
                      {bulkLineCount} محاضرة
                    </span>
                  </label>
                  <div className="eq-smle-prog-list" data-testid="smle-bulk-list">
                    {bulkRows.map((rowValue, idx) => {
                      const hasText = rowValue.trim().length > 0;
                      const showRemove = hasText || bulkRows.length > 1;
                      return (
                        <div key={idx} className="eq-smle-prog-row">
                          <span className="eq-smle-prog-index tabular-nums" aria-hidden="true">
                            {idx + 1}
                          </span>
                          <input
                            ref={(el) => {
                              bulkInputRefs.current[idx] = el;
                            }}
                            id={idx === 0 ? 'smle-bulk-input' : undefined}
                            data-testid={idx === 0 ? 'smle-bulk-input' : `smle-bulk-input-${idx}`}
                            type="text"
                            dir="ltr"
                            maxLength={SMLE_CONSTRAINTS.titleMaxLength}
                            value={rowValue}
                            onChange={(e) => handleBulkRowChange(idx, e.target.value)}
                            onKeyDown={(e) => handleBulkKeyDown(e, idx)}
                            onPaste={(e) => handleBulkPaste(e, idx)}
                            placeholder={
                              idx === 0
                                ? 'Acute Coronary Syndrome (STEMI/NSTEMI)'
                                : `عنوان المحاضرة ${idx + 1}`
                            }
                            aria-label={`عنوان المحاضرة ${idx + 1}`}
                            className="eq-smle-prog-input"
                          />
                          {showRemove && hasText && (
                            <button
                              type="button"
                              data-testid={`smle-bulk-remove-${idx}`}
                              aria-label={`إزالة المحاضرة ${idx + 1}`}
                              onClick={() => handleBulkRowRemove(idx)}
                              className="eq-smle-prog-remove"
                            >
                              <X size={14} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                {bulkAnalysis.duplicateCount > 0 && (
                  <p
                    data-testid="smle-bulk-duplicate-notice"
                    className="eq-smle-field-hint"
                    style={{ marginBottom: 0, color: 'var(--eq-warning)' }}
                  >
                    سيتم تخطي {bulkAnalysis.duplicateCount} {bulkAnalysis.duplicateCount === 1 ? 'عنوان مكرر' : 'عناوين مكررة'} (موجودة مسبقاً أو مكررة داخل القائمة).
                  </p>
                )}
                {(bulkAnalysis.isOverCap || bulkLineCount >= SMLE_BULK_CAP) && (
                  <p
                    role="status"
                    data-testid="smle-bulk-cap-notice"
                    className="eq-smle-field-hint"
                    style={{ marginBottom: 0, color: 'var(--eq-danger)', fontWeight: 700 }}
                  >
                    {bulkAnalysis.isOverCap
                      ? 'الحد الأقصى 100 محاضرة في الدفعة الواحدة — ستُضاف أول 100 محاضرة'
                      : 'وصلت إلى الحد الأقصى (100 محاضرة) في الدفعة الواحدة.'}
                  </p>
                )}
                <p className="eq-smle-field-hint" style={{ marginBottom: 0 }}>
                  اكتب عنواناً ليظهر مربع جديد تلقائياً، أو اضغط Enter للانتقال، أو الصق قائمة أسطر متعددة دفعة واحدة تحت تخصص{' '}
                  <strong style={{ color: 'var(--eq-ink)' }} dir="auto">
                    {resolvedSpecialty}
                  </strong>
                  .
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3.5" data-testid="smle-single-fields">
                {/* Title */}
                <div className="eq-smle-field">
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
                <div className="eq-smle-field">
                  <label htmlFor="smle-notes-input">
                    <span>ملاحظات مرجعية عالية الأهمية (اختياري)</span>
                    <span
                      style={{
                        fontWeight: 500,
                        fontSize: '0.7rem',
                        color: 'var(--eq-ink-muted)',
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

                {/* Progressive Resource Links */}
                <div className="eq-smle-field">
                  <label htmlFor="smle-link-input">
                    <span>روابط الشرائح أو الملاحظات — Obsidian / Notion / Drive</span>
                    {filledResourceCount > 0 && (
                      <span
                        data-testid="smle-link-count"
                        className="tabular-nums"
                        style={{ color: 'var(--eq-ink-secondary)', fontWeight: 600, fontSize: '0.72rem' }}
                      >
                        {filledResourceCount} / {SMLE_RESOURCE_LINKS_CAP}
                      </span>
                    )}
                  </label>
                  <div className="eq-smle-prog-list" data-testid="smle-link-list">
                    {resourceRows.map((linkValue, idx) => {
                      const hasText = linkValue.trim().length > 0;
                      return (
                        <div key={idx} className="eq-smle-prog-row">
                          <input
                            ref={(el) => {
                              linkInputRefs.current[idx] = el;
                            }}
                            id={idx === 0 ? 'smle-link-input' : undefined}
                            data-testid={idx === 0 ? 'smle-link-input' : `smle-link-input-${idx}`}
                            type="text"
                            inputMode="url"
                            dir="ltr"
                            maxLength={SMLE_CONSTRAINTS.resourceLinkMaxLength}
                            value={linkValue}
                            onChange={(e) => handleResourceRowChange(idx, e.target.value)}
                            onKeyDown={(e) => handleResourceKeyDown(e, idx)}
                            placeholder={
                              idx === 0
                                ? 'https://... or obsidian://open?vault=SMLE&file=...'
                                : 'رابط إضافي (https:// / obsidian:// / notion://)'
                            }
                            aria-label={`رابط المصدر ${idx + 1}`}
                            className="eq-smle-prog-input"
                          />
                          {hasText && (
                            <button
                              type="button"
                              data-testid={`smle-link-remove-${idx}`}
                              aria-label={`إزالة الرابط ${idx + 1}`}
                              onClick={() => handleResourceRowRemove(idx)}
                              className="eq-smle-prog-remove"
                            >
                              <X size={14} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {filledResourceCount >= SMLE_RESOURCE_LINKS_CAP && (
                    <p
                      role="status"
                      data-testid="smle-link-cap-notice"
                      className="eq-smle-field-hint"
                      style={{ marginBottom: 0, color: 'var(--eq-warning)', fontWeight: 600 }}
                    >
                      الحد الأقصى {SMLE_RESOURCE_LINKS_CAP} رابطاً لكل محاضرة.
                    </p>
                  )}
                </div>

                {/* Edit-Only: FSRS Memory Summary, Review History & Reset/Delete Controls */}
                {editingLecture && (
                  <div
                    className="flex flex-col gap-4 pt-3"
                    style={{ borderTop: '1px solid var(--eq-border)' }}
                  >
                    <details className="eq-smle-field-card" data-testid="smle-memory-summary">
                      <summary className="eq-smle-field-label">ملخص حالة الذاكرة (FSRS)</summary>
                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div
                          className="rounded-xl px-3 py-2"
                          style={{
                            backgroundColor: 'var(--eq-surface)',
                            border: '1px solid var(--eq-border)',
                          }}
                        >
                          <div style={{ color: 'var(--eq-ink-secondary)', fontSize: '0.7rem' }}>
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
                            backgroundColor: 'var(--eq-surface)',
                            border: '1px solid var(--eq-border)',
                          }}
                        >
                          <div style={{ color: 'var(--eq-ink-secondary)', fontSize: '0.7rem' }}>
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
                            backgroundColor: 'var(--eq-surface)',
                            border: '1px solid var(--eq-border)',
                          }}
                        >
                          <div style={{ color: 'var(--eq-ink-secondary)', fontSize: '0.7rem' }}>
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
                            backgroundColor: 'var(--eq-surface)',
                            border: '1px solid var(--eq-border)',
                          }}
                        >
                          <div style={{ color: 'var(--eq-ink-secondary)', fontSize: '0.7rem' }}>
                            إجمالي المراجعات
                          </div>
                          <div className="text-xs font-semibold tabular-nums mt-0.5">
                            {formatReviewCount(editingLecture.fsrs.reps)}
                          </div>
                        </div>
                      </div>
                    </details>

                    {recentReviews.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <h3 className="text-xs font-bold" style={{ color: 'var(--eq-ink)' }}>
                          آخر جلسات الاسترجاع ({editingLecture.reviewHistory.length})
                        </h3>
                        <div className="flex flex-col gap-2">
                          {recentReviews.map((rev, idx) => (
                            <div
                              key={`${rev.date}-${idx}`}
                              data-testid="smle-review-history-entry"
                              className="rounded-xl p-3 text-xs flex flex-col gap-1"
                              style={{
                                backgroundColor: 'var(--eq-surface-warm)',
                                border: '1px solid var(--eq-border)',
                              }}
                            >
                              <div
                                className="flex items-center justify-between gap-2"
                                style={{ color: 'var(--eq-ink-secondary)' }}
                              >
                                <span>{formatArabicShortDate(rev.date)}</span>
                                <span
                                  className="font-mono font-semibold"
                                  style={{ color: 'var(--eq-ink)' }}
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
                                  style={{ color: 'var(--eq-ink-secondary)' }}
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
                        data-testid="smle-reset-schedule-btn"
                        onClick={() => void handleReset()}
                        className="eq-smle-chip"
                        style={
                          confirmReset
                            ? {
                                height: 36,
                                fontSize: '0.75rem',
                                backgroundColor: 'var(--eq-warning-bg)',
                                borderColor: 'var(--eq-warning)',
                                color: 'var(--eq-warning)',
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
                        className="eq-smle-chip"
                        style={
                          confirmDelete
                            ? {
                                height: 36,
                                fontSize: '0.75rem',
                                backgroundColor: 'var(--eq-danger-bg)',
                                borderColor: 'var(--eq-danger)',
                                color: 'var(--eq-danger)',
                                fontWeight: 700,
                              }
                            : {
                                height: 36,
                                fontSize: '0.75rem',
                                borderColor: 'var(--eq-danger-bd)',
                                color: 'var(--eq-danger)',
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
          <div className="eq-smle-drawer-actions">
            <button
              type="submit"
              disabled={saving}
              data-testid="smle-save-lecture-btn"
              className="eq-smle-primary"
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
              className="eq-smle-chip"
            >
              إلغاء
            </button>
          </div>
      </form>
    </DrawerShell>
  );
}
