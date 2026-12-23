import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  HelpCircle,
  X,
} from 'lucide-react';
import {
  FsrsRating,
  LectureTopic,
  RetrievalMode,
  SmleSettings,
  SMLE_CONSTRAINTS,
} from '../types/smle';
import {
  formatArabicInterval,
  formatCompactInterval,
  getDecayBand,
  getLectureRetrievabilityPct,
  isSafeResourceLink,
  previewFsrsRatings,
} from '../lib/fsrs';
import { formatArabicShortDate } from '../utils/habitEngine';
import { SubmitReviewPayload } from '../hooks/useSmleStore';

interface SmleRetrievalModalProps {
  lecture: LectureTopic | null;
  settings: SmleSettings;
  todayKey: string;
  onClose: () => void;
  onSubmitReview: (payload: SubmitReviewPayload) => Promise<void>;
}

const RATING_META: {
  rating: FsrsRating;
  labelEn: string;
  labelAr: string;
  hint: string;
  borderClass: string;
  bgClass: string;
  textClass: string;
}[] = [
  {
    rating: 1,
    labelEn: 'Again',
    labelAr: 'إعادة',
    hint: 'نسيت أغلب النقاط',
    borderClass: 'border-[#C83E2B]/30 hover:border-[#C83E2B]',
    bgClass: 'bg-[#FDF0EE] hover:bg-[#FCE6E2]',
    textClass: 'text-[#A82A18]',
  },
  {
    rating: 2,
    labelEn: 'Hard',
    labelAr: 'صعب',
    hint: 'تذكّرت بصعوبة',
    borderClass: 'border-[#C67A1E]/30 hover:border-[#C67A1E]',
    bgClass: 'bg-[#FEF6EA] hover:bg-[#FDECD3]',
    textClass: 'text-[#9A5B0E]',
  },
  {
    rating: 3,
    labelEn: 'Good',
    labelAr: 'جيد',
    hint: 'استرجاع متماسك',
    borderClass: 'border-[#0F8A5F]/35 hover:border-[#0F8A5F]',
    bgClass: 'bg-[#EBF7F2] hover:bg-[#DCF1E8]',
    textClass: 'text-[#0B6B49]',
  },
  {
    rating: 4,
    labelEn: 'Easy',
    labelAr: 'سهل',
    hint: 'ثابت وسريع جداً',
    borderClass: 'border-[#3B729E]/30 hover:border-[#3B729E]',
    bgClass: 'bg-[#EDF4FA] hover:bg-[#DFECF7]',
    textClass: 'text-[#28567A]',
  },
];

export function SmleRetrievalModal({
  lecture,
  settings,
  todayKey,
  onClose,
  onSubmitReview,
}: SmleRetrievalModalProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [mode, setMode] = useState<RetrievalMode>('blurt');
  const [blurtText, setBlurtText] = useState('');
  const [notesRevealed, setNotesRevealed] = useState(false);
  const [qbankCorrect, setQbankCorrect] = useState<string>('8');
  const [qbankTotal, setQbankTotal] = useState<string>('10');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Reset modal state whenever a different lecture is opened
  useEffect(() => {
    if (!lecture) return;
    setStep(1);
    setMode('blurt');
    setBlurtText('');
    setNotesRevealed(false);
    setQbankCorrect('8');
    setQbankTotal('10');
    setSubmitting(false);
    setErrorMsg(null);
  }, [lecture]);

  // Close on Escape
  useEffect(() => {
    if (!lecture) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lecture, submitting, onClose]);

  const previews = useMemo(() => {
    if (!lecture) return null;
    return previewFsrsRatings(lecture.fsrs, todayKey, {
      request_retention: settings.desiredRetention,
      maximum_interval: settings.maxInterval,
    });
  }, [lecture, todayKey, settings.desiredRetention, settings.maxInterval]);

  const previousBlurt = useMemo(() => {
    if (!lecture) return null;
    for (let i = lecture.reviewHistory.length - 1; i >= 0; i--) {
      const item = lecture.reviewHistory[i];
      if (item.blurtText && item.blurtText.trim().length > 0) {
        return item;
      }
    }
    return null;
  }, [lecture]);

  if (!lecture || !previews) return null;

  const currentPct = getLectureRetrievabilityPct(lecture, todayKey);
  const decayBand = getDecayBand(currentPct);

  const parsedTotal = Math.max(0, Math.min(500, Math.round(Number(qbankTotal) || 0)));
  const parsedCorrect = Math.max(
    0,
    Math.min(parsedTotal, Math.round(Number(qbankCorrect) || 0))
  );
  const qbankAccuracy = parsedTotal > 0 ? Math.round((parsedCorrect / parsedTotal) * 100) : null;

  const handleProceedToRating = () => {
    setErrorMsg(null);
    if (mode === 'qbank' && parsedTotal <= 0) {
      setErrorMsg('أدخل عدد الأسئلة المحلولة (سؤال واحد على الأقل) قبل الانتقال للتقييم.');
      return;
    }
    setStep(2);
  };

  const handleSelectRating = async (rating: FsrsRating) => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await onSubmitReview({
        lectureId: lecture.id,
        rating,
        mode,
        blurtText: mode === 'blurt' ? blurtText.trim() : undefined,
        qbankCorrect: mode === 'qbank' ? parsedCorrect : undefined,
        qbankTotal: mode === 'qbank' ? parsedTotal : undefined,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر حفظ جلسة الاسترجاع.');
      setSubmitting(false);
    }
  };

  const hasSafeLink = isSafeResourceLink(lecture.resourceLink);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1C1917]/40 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smle-retrieval-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="bg-[#FAF8F4] border border-[#1C1917]/10 rounded-3xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden animate-card-reveal">
        {/* Modal Header */}
        <div className="px-5 sm:px-7 pt-5 pb-4 bg-white border-b border-[#1C1917]/[0.07] flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#78716C]">
              <span className="font-medium text-[#A68460]" dir="auto">
                {lecture.specialty}
              </span>
              <span className="text-[#D4CBC0]" aria-hidden="true">
                ·
              </span>
              <span>
                {currentPct === null ? (
                  <>
                    <span className="font-mono font-semibold" dir="ltr">
                      New
                    </span>{' '}
                    · جلسة أولى
                  </>
                ) : (
                  <>
                    الاسترجاع الحالي{' '}
                    <span className="font-mono font-semibold tabular-nums" dir="ltr">
                      {currentPct}%
                    </span>
                  </>
                )}
              </span>
              {decayBand === 'critical' && (
                <>
                  <span className="text-[#D4CBC0]" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[#C83E2B] font-medium">تحتاج استرجاعاً</span>
                </>
              )}
            </div>
            <h2
              id="smle-retrieval-title"
              dir="auto"
              className="font-display text-lg sm:text-xl font-bold text-[#1C1917] leading-snug break-words text-right"
            >
              {lecture.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="إغلاق نافذة الاسترجاع"
            className="w-9 h-9 rounded-full text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clean 2-Step Indicator Strip */}
        <div className="px-5 sm:px-7 py-2.5 bg-white/70 border-b border-[#1C1917]/[0.05] flex items-center gap-4 text-xs">
          <button
            type="button"
            onClick={() => setStep(1)}
            className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap cursor-pointer transition-colors ${
              step === 1 ? 'text-[#1C1917] font-semibold' : 'text-[#0F8A5F]'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full font-mono text-[11px] inline-flex items-center justify-center ${
                step === 1
                  ? 'bg-[#1C1917] text-white'
                  : 'bg-[#EBF7F2] text-[#0F8A5F]'
              }`}
            >
              {step === 2 ? '✓' : '1'}
            </span>
            <span>الاسترجاع النشط</span>
          </button>

          <span className="h-px flex-1 bg-[#1C1917]/10" aria-hidden="true" />

          <span
            className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${
              step === 2 ? 'text-[#1C1917] font-semibold' : 'text-[#A8A29E]'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full font-mono text-[11px] inline-flex items-center justify-center ${
                step === 2
                  ? 'bg-[#1C1917] text-white'
                  : 'bg-[#EFEAE2] text-[#78716C]'
              }`}
            >
              2
            </span>
            <span>تقييم FSRS</span>
          </span>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-5 space-y-5">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-[#FDF0EE] border border-[#C83E2B]/25 px-3.5 py-2.5 text-xs text-[#A82A18]"
            >
              {errorMsg}
            </div>
          )}

          {step === 1 ? (
            <>
              {/* Step 1 Mode Toggle: Blurting vs QBank */}
              <div
                role="tablist"
                aria-label="نمط الاسترجاع النشط"
                className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#EFEAE2]/80"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'blurt'}
                  onClick={() => setMode('blurt')}
                  className={`h-10 rounded-xl text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
                    mode === 'blurt'
                      ? 'bg-white text-[#1C1917] font-semibold shadow-xs'
                      : 'text-[#78716C] hover:text-[#1C1917]'
                  }`}
                >
                  <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>التسميع الحر · Blurt</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'qbank'}
                  onClick={() => setMode('qbank')}
                  className={`h-10 rounded-xl text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
                    mode === 'qbank'
                      ? 'bg-white text-[#1C1917] font-semibold shadow-xs'
                      : 'text-[#78716C] hover:text-[#1C1917]'
                  }`}
                >
                  <HelpCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>بنك الأسئلة · QBank</span>
                </button>
              </div>

              {mode === 'blurt' ? (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <label
                      htmlFor="smle-blurt-input"
                      className="block text-sm font-semibold text-[#1C1917]"
                    >
                      اكتب 3–5 نقاط أساسية (High-Yield) من ذاكرتك قبل مراجعة الملاحظات
                    </label>
                    <textarea
                      id="smle-blurt-input"
                      dir="auto"
                      rows={5}
                      maxLength={SMLE_CONSTRAINTS.blurtMaxLength}
                      value={blurtText}
                      onChange={(e) => setBlurtText(e.target.value)}
                      placeholder="مثال: التشخيص التفريقي، الخط العلاجي الأول (First-line)، العلامات التحذيرية (Red flags)، أو الآلية الفسيولوجية..."
                      className="w-full rounded-2xl bg-white border border-[#1C1917]/12 px-4 py-3 text-sm text-[#1C1917] placeholder:text-[#A8A29E] leading-relaxed focus:outline-none focus:border-[#1C1917] focus:ring-2 focus:ring-[#1C1917]/10 resize-y"
                    />
                    <div className="flex items-center justify-between text-[11px] text-[#A8A29E]">
                      <span>الاسترجاع النشط يضاعف ثبات المعلومة مقارنة بالقراءة السلبية.</span>
                      <span className="font-mono tabular-nums">
                        {blurtText.length}/{SMLE_CONSTRAINTS.blurtMaxLength}
                      </span>
                    </div>
                  </div>

                  {/* Collapsible Reference Notes Verification Panel */}
                  <div className="rounded-2xl border border-[#1C1917]/10 bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setNotesRevealed((v) => !v)}
                      aria-expanded={notesRevealed}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold text-[#1C1917] hover:bg-[#FAF8F4] transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <BookOpen className="w-4 h-4 text-[#A68460]" aria-hidden="true" />
                        <span>
                          {notesRevealed
                            ? 'إخفاء الملاحظات المرجعية'
                            : 'إظهار الملاحظات المرجعية للتحقق'}
                        </span>
                      </span>
                      {notesRevealed ? (
                        <ChevronUp className="w-4 h-4 text-[#78716C]" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#78716C]" aria-hidden="true" />
                      )}
                    </button>

                    {notesRevealed && (
                      <div className="px-4 pb-4 pt-2 border-t border-[#1C1917]/[0.06] space-y-3.5 text-sm">
                        {lecture.highYieldNotes.trim() ? (
                          <div className="space-y-1">
                            <div className="text-[11px] font-semibold text-[#78716C]">
                              ملخص النقاط عالية الأهمية (High-Yield Notes)
                            </div>
                            <div
                              dir="auto"
                              className="rounded-xl bg-[#FAF8F4] p-3.5 text-xs sm:text-sm text-[#1C1917] leading-relaxed whitespace-pre-line break-words"
                            >
                              {lecture.highYieldNotes}
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-[#78716C]">
                            لا توجد ملاحظات مرجعية محفوظة لهذه المحاضرة بعد — يمكنك إضافتها من زر التعديل.
                          </p>
                        )}

                        {hasSafeLink && (
                          <a
                            href={lecture.resourceLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3B729E] hover:underline break-all"
                          >
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>فتح المصدر / ملف الملاحظات المرجعي</span>
                          </a>
                        )}

                        {previousBlurt && (
                          <div className="space-y-1 pt-1 border-t border-[#1C1917]/[0.06]">
                            <div className="text-[11px] font-semibold text-[#78716C]">
                              آخر تسميع سابق ({formatArabicShortDate(previousBlurt.date)})
                            </div>
                            <p
                              dir="auto"
                              className="text-xs text-[#57534E] leading-relaxed whitespace-pre-line break-words"
                            >
                              {previousBlurt.blurtText}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                /* QBank Mode */
                <div className="rounded-2xl bg-white border border-[#1C1917]/10 p-5 space-y-5">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-[#1C1917]">
                      سجّل نتيجة أسئلة بنك الأسئلة (QBank) لهذا الموضوع
                    </h3>
                    <p className="text-xs text-[#78716C]">
                      أدخل عدد الإجابات الصحيحة من إجمالي الأسئلة لحساب الدقة وتوثيقها في سجل المحاضرة.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="smle-qbank-correct"
                        className="block text-xs font-medium text-[#57534E]"
                      >
                        الإجابات الصحيحة
                      </label>
                      <input
                        id="smle-qbank-correct"
                        type="number"
                        min={0}
                        max={Math.max(1, parsedTotal)}
                        value={qbankCorrect}
                        onChange={(e) => setQbankCorrect(e.target.value)}
                        className="w-full h-11 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/12 px-3.5 font-mono text-base font-semibold text-[#1C1917] tabular-nums focus:outline-none focus:border-[#1C1917]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label
                        htmlFor="smle-qbank-total"
                        className="block text-xs font-medium text-[#57534E]"
                      >
                        إجمالي الأسئلة
                      </label>
                      <input
                        id="smle-qbank-total"
                        type="number"
                        min={1}
                        max={500}
                        value={qbankTotal}
                        onChange={(e) => setQbankTotal(e.target.value)}
                        className="w-full h-11 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/12 px-3.5 font-mono text-base font-semibold text-[#1C1917] tabular-nums focus:outline-none focus:border-[#1C1917]"
                      />
                    </div>
                  </div>

                  {/* Quick Question Count Presets */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-[#78716C]">عدد سريع:</span>
                    {[5, 10, 15, 20, 30].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => {
                          setQbankTotal(String(n));
                          if (parsedCorrect > n) setQbankCorrect(String(n));
                        }}
                        className={`h-8 px-3 rounded-lg font-mono text-xs tabular-nums transition-colors cursor-pointer ${
                          parsedTotal === n
                            ? 'bg-[#1C1917] text-white font-semibold'
                            : 'bg-[#F6F3EE] text-[#57534E] hover:bg-[#EFEAE2]'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>

                  {/* Live Accuracy Readout */}
                  <div className="rounded-xl bg-[#FAF8F4] border border-[#1C1917]/[0.06] p-4 space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-[#57534E]">نسبة الدقة في الجلسة</span>
                      <span
                        className={`font-mono text-xl font-bold tabular-nums ${
                          qbankAccuracy === null
                            ? 'text-[#A8A29E]'
                            : qbankAccuracy >= 80
                              ? 'text-[#0F8A5F]'
                              : qbankAccuracy >= 65
                                ? 'text-[#C67A1E]'
                                : 'text-[#C83E2B]'
                        }`}
                      >
                        {qbankAccuracy !== null ? `${qbankAccuracy}%` : '—'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#EFEAE2] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${qbankAccuracy ?? 0}%`,
                          backgroundColor:
                            qbankAccuracy === null
                              ? '#D4CBC0'
                              : qbankAccuracy >= 80
                                ? '#0F8A5F'
                                : qbankAccuracy >= 65
                                  ? '#C67A1E'
                                  : '#C83E2B',
                        }}
                      />
                    </div>
                    <div className="text-[11px] text-[#78716C] font-mono tabular-nums">
                      {parsedCorrect} / {parsedTotal} سؤال صحيح
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Step 2 — FSRS Self-Rating with Dynamic Next-Interval Previews */
            <div className="space-y-5">
              {/* Compact Recap of Step 1 */}
              <div className="rounded-2xl bg-white border border-[#1C1917]/[0.08] p-4 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F8A5F]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {mode === 'blurt'
                        ? 'اكتمل الاسترجاع النشط (التسميع الحر)'
                        : `اكتمل تمرين QBank · ${parsedCorrect}/${parsedTotal} (${qbankAccuracy ?? 0}%)`}
                    </span>
                  </div>
                  {mode === 'blurt' && blurtText.trim() && (
                    <p
                      dir="auto"
                      className="text-xs text-[#57534E] line-clamp-2 leading-relaxed"
                    >
                      {blurtText.trim()}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setStep(1)}
                  disabled={submitting}
                  className="text-xs font-medium text-[#78716C] hover:text-[#1C1917] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>تعديل</span>
                </button>
              </div>

              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-[#1C1917]">
                  كيف كان تذكّرك للمحاضرة اليوم؟
                </h3>
                <p className="text-xs text-[#78716C]">
                  يُحسب موعد المراجعة القادمة تلقائياً عبر FSRS (الاحتفاظ المستهدف{' '}
                  <span className="font-mono tabular-nums">
                    {Math.round(settings.desiredRetention * 100)}%
                  </span>{' '}
                  · الحد الأقصى{' '}
                  <span className="font-mono tabular-nums">{settings.maxInterval}d</span>).
                </p>
              </div>

              {/* 4 FSRS Rating Buttons with Live Interval Previews */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {RATING_META.map((item) => {
                  const outcome = previews[item.rating];
                  const compact = formatCompactInterval(outcome.intervalDays);
                  const arabic = formatArabicInterval(outcome.intervalDays);
                  return (
                    <button
                      key={item.rating}
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSelectRating(item.rating)}
                      data-testid={`fsrs-rate-${item.labelEn.toLowerCase()}`}
                      className={`rounded-2xl border p-4 text-right flex flex-col justify-between gap-3 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 ${item.borderClass} ${item.bgClass}`}
                    >
                      <div className="space-y-0.5">
                        <div className={`font-display text-sm font-bold ${item.textClass}`}>
                          {item.labelAr}
                        </div>
                        <div className="font-mono text-[11px] text-[#78716C]">{item.labelEn}</div>
                      </div>

                      <div className="space-y-0.5 pt-2 border-t border-[#1C1917]/[0.07]">
                        <div
                          className={`font-mono text-base font-bold tabular-nums ${item.textClass}`}
                        >
                          {compact}
                        </div>
                        <div className="text-[11px] text-[#57534E]">{arabic}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-7 py-4 bg-white border-t border-[#1C1917]/[0.07] flex items-center justify-between gap-3">
          {step === 1 ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-full text-xs sm:text-sm font-medium text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] transition-colors whitespace-nowrap cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleProceedToRating}
                data-testid="smle-finish-recall-btn"
                className="h-11 px-5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 hover:bg-[#292524] active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer"
              >
                <span>إنهاء الاسترجاع والتقييم</span>
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep(1)}
                className="h-10 px-4 rounded-full text-xs sm:text-sm font-medium text-[#57534E] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
                <span>الرجوع للاسترجاع</span>
              </button>
              <span className="text-xs text-[#78716C]">
                {submitting ? 'جاري حفظ المراجعة...' : 'اختر أحد التقييمات الأربعة أعلاه للحفظ'}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
