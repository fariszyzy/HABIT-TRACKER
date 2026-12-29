import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, BookOpen, ChevronDown, ExternalLink, FileText, HelpCircle, X } from 'lucide-react';
import { type FsrsRating, type LectureTopic, type RetrievalMode, type SmleSettings, SMLE_CONSTRAINTS } from '../types/smle';
import {
  formatArabicInterval, formatCompactInterval, getLectureRetrievabilityPct, isSafeResourceLink,
  previewFsrsRatings, type FsrsRatingPreviewMap,
} from '../lib/fsrs';
import { formatArabicShortDate } from '../utils/habitEngine';
import { acquireBodyScrollLock } from '../utils/scrollLock';
import { getRetentionTheme } from '../utils/smlePresentation';
import type { SubmitReviewPayload } from '../hooks/useSmleStore';
import { dismissOnEscape } from './ui/overlayDismiss';

interface SmleRetrievalModalProps {
  lecture: LectureTopic | null;
  settings: SmleSettings;
  todayKey: string;
  onClose: () => void;
  onSubmitReview: (payload: SubmitReviewPayload) => Promise<void>;
}

const RATINGS = [
  { rating: 1, name: 'Again', label: 'إعادة', tone: 'danger' },
  { rating: 2, name: 'Hard', label: 'صعب', tone: 'warning' },
  { rating: 3, name: 'Good', label: 'جيد', tone: 'success' },
  { rating: 4, name: 'Easy', label: 'سهل', tone: 'info' },
] as const;

export function SmleRatingChoices({ previews, submitting, onRate }: {
  previews: FsrsRatingPreviewMap; submitting: boolean; onRate: (rating: FsrsRating) => void;
}) {
  return <div className="eq-smle-ratings">
    {RATINGS.map(({ rating, name, label, tone }) => {
      const { intervalDays } = previews[rating];
      return <button type="button" key={rating} data-testid={`fsrs-rate-${name.toLowerCase()}`}
        data-tone={tone} disabled={submitting} onClick={() => onRate(rating)}>
        <strong>{label}</strong><bdi>{name}</bdi>
        <span><bdi dir="ltr">{formatCompactInterval(intervalDays)}</bdi>{formatArabicInterval(intervalDays)}</span>
      </button>;
    })}
  </div>;
}

function BlurtFields({ lecture, text, onTextChange, revealed, onToggleReveal }: {
  lecture: LectureTopic; text: string; onTextChange: (value: string) => void;
  revealed: boolean; onToggleReveal: () => void;
}) {
  const previousBlurt = [...lecture.reviewHistory].reverse().find(item => item.blurtText?.trim());
  return (
    <div className="eq-smle-retrieval-fields">
      <label htmlFor="smle-blurt-input">اكتب 3–5 نقاط أساسية من ذاكرتك قبل مراجعة الملاحظات</label>
      <textarea id="smle-blurt-input" rows={5} dir="auto" maxLength={SMLE_CONSTRAINTS.blurtMaxLength}
        value={text} onChange={event => onTextChange(event.target.value)} />
      <small className="eq-smle-recall-count"><bdi>{text.length}/{SMLE_CONSTRAINTS.blurtMaxLength}</bdi></small>
      <div className="eq-smle-reference">
        <button type="button" aria-expanded={revealed} aria-controls="smle-reference" onClick={onToggleReveal}>
          <BookOpen size={16} aria-hidden="true" />
          {revealed ? 'إخفاء الملاحظات المرجعية' : 'إظهار الملاحظات المرجعية للتحقق'}
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        {revealed && <div id="smle-reference">
          <p dir="auto">{lecture.highYieldNotes.trim() || 'لا توجد ملاحظات مرجعية محفوظة لهذه المحاضرة.'}</p>
          {isSafeResourceLink(lecture.resourceLink) && <a href={lecture.resourceLink} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} aria-hidden="true" /> فتح المصدر / ملف الملاحظات المرجعي
          </a>}
          {previousBlurt && <div className="eq-smle-previous-recall">
            <small>آخر تسميع سابق ({formatArabicShortDate(previousBlurt.date)})</small>
            <p dir="auto">{previousBlurt.blurtText}</p>
          </div>}
        </div>}
      </div>
    </div>
  );
}

const QUESTION_COUNTS = [5, 10, 15, 20, 30];

function QuestionBankFields({ correct, total, accuracy, onCorrect, onTotal }: {
  correct: string; total: string; accuracy: number | null;
  onCorrect: (value: string) => void; onTotal: (value: string) => void;
}) {
  return (
    <div className="eq-smle-qbank">
      <div className="eq-smle-qbank-inputs">
        <label>الإجابات الصحيحة<input id="smle-qbank-correct" type="number" min={0} max={Math.max(1, Number(total))}
          value={correct} onChange={event => onCorrect(event.target.value)} /></label>
        <label>إجمالي الأسئلة<input id="smle-qbank-total" type="number" min={1} max={500}
          value={total} onChange={event => onTotal(event.target.value)} /></label>
      </div>
      <div className="eq-smle-pill-choices" aria-label="عدد سريع">
        {QUESTION_COUNTS.map(count => <button type="button" key={count} className="eq-smle-choice"
          aria-pressed={Number(total) === count} onClick={() => {
            onTotal(String(count));
            if (Number(correct) > count) onCorrect(String(count));
          }}>{count}</button>)}
      </div>
      <div className="eq-smle-qbank-score" data-tone={accuracy === null ? undefined
        : accuracy >= 80 ? 'success' : accuracy >= 65 ? 'warning' : 'danger'}>
        <span>نسبة الدقة في الجلسة</span><bdi>{accuracy === null ? '—' : `${accuracy}%`}</bdi>
        <progress aria-label="نسبة الدقة في الجلسة" value={accuracy ?? 0} max={100} />
      </div>
    </div>
  );
}

export function SmleRetrievalModal(props: SmleRetrievalModalProps) {
  return props.lecture ? <RetrievalSession key={props.lecture.id} {...props} lecture={props.lecture} /> : null;
}

function RetrievalSession({ lecture, settings, todayKey, onClose, onSubmitReview }:
  Omit<SmleRetrievalModalProps, 'lecture'> & { lecture: LectureTopic }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [mode, setMode] = useState<RetrievalMode>('blurt');
  const [blurtText, setBlurtText] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [correct, setCorrect] = useState('8');
  const [total, setTotal] = useState('10');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    const unlock = acquireBodyScrollLock();
    return () => { element.close(); unlock(); };
  }, []);

  const dismiss = () => { if (!submitting) onClose(); };
  const previews = useMemo(() => previewFsrsRatings(lecture.fsrs, todayKey, {
    request_retention: settings.desiredRetention, maximum_interval: settings.maxInterval,
  }), [lecture.fsrs, todayKey, settings.desiredRetention, settings.maxInterval]);
  const theme = getRetentionTheme(getLectureRetrievabilityPct(lecture, todayKey));
  const parsedTotal = Math.max(0, Math.min(500, Math.round(Number(total) || 0)));
  const parsedCorrect = Math.max(0, Math.min(parsedTotal, Math.round(Number(correct) || 0)));
  const accuracy = parsedTotal > 0 ? Math.round(parsedCorrect / parsedTotal * 100) : null;

  useLayoutEffect(() => { if (step === 2) stepHeading.current?.focus(); }, [step]);

  const proceed = () => {
    setError(null);
    if (mode === 'qbank' && parsedTotal <= 0) {
      setError('أدخل عدد الأسئلة المحلولة قبل الانتقال للتقييم.');
      return;
    }
    setStep(2);
  };
  const rate = async (rating: FsrsRating) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmitReview({
        lectureId: lecture.id, rating, mode,
        ...(mode === 'blurt' ? { blurtText: blurtText.trim() } : { qbankCorrect: parsedCorrect, qbankTotal: parsedTotal }),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ جلسة الاسترجاع.');
      setSubmitting(false);
    }
  };

  const content = (
    <dialog dir="rtl" ref={dialog} className="eq-native-modal eq-smle-retrieval" aria-labelledby="smle-retrieval-title"
      onCancel={event => { event.preventDefault(); dismiss(); }}
      onKeyDown={event => dismissOnEscape(event.nativeEvent, dismiss)}
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
      <div className="eq-smle-retrieval-panel">
        <header className="eq-smle-retrieval-head">
          <div>
            <div className="eq-smle-subgroup">
              <bdi className="eq-smle-tag">{lecture.specialty}</bdi>
              <bdi className="eq-smle-ret-pill" data-tone={theme.tone} title={theme.stateLabel}>{theme.label}</bdi>
            </div>
            <h2 id="smle-retrieval-title" className="eq-med-title" dir="ltr">{lecture.title}</h2>
          </div>
          <button className="eq-smle-icon" type="button" onClick={dismiss} disabled={submitting}
            aria-label="إغلاق نافذة الاسترجاع"><X size={18} /></button>
        </header>
        <div className="eq-smle-retrieval-steps">
          <span aria-current={step === 1 ? 'step' : undefined}>١ · الاسترجاع النشط</span>
          <span aria-current={step === 2 ? 'step' : undefined}>٢ · تقييم FSRS</span>
        </div>
        <div className="eq-smle-retrieval-body eq-form-scroll">
          {error && <p role="alert" className="eq-smle-alert">{error}</p>}
          {step === 1 ? <>
            <div className="eq-smle-segment" role="tablist" aria-label="نمط الاسترجاع النشط">
              <button type="button" role="tab" aria-selected={mode === 'blurt'} onClick={() => setMode('blurt')}>
                <FileText size={15} aria-hidden="true" />التسميع الحر · Blurt
              </button>
              <button type="button" role="tab" aria-selected={mode === 'qbank'} onClick={() => setMode('qbank')}>
                <HelpCircle size={15} aria-hidden="true" />بنك الأسئلة · QBank
              </button>
            </div>
            {mode === 'blurt' ? <BlurtFields lecture={lecture} text={blurtText} onTextChange={setBlurtText}
              revealed={revealed} onToggleReveal={() => setRevealed(value => !value)} />
              : <QuestionBankFields correct={correct} total={total} onCorrect={setCorrect} onTotal={setTotal}
                  accuracy={accuracy} />}
          </> : <>
            <p className="eq-smle-recap">
              {mode === 'blurt' ? 'اكتمل الاسترجاع النشط (التسميع الحر)' : `اكتمل تمرين QBank · ${parsedCorrect}/${parsedTotal} (${accuracy}%)`}
              {mode === 'blurt' && blurtText.trim() && <span dir="auto">{blurtText.trim()}</span>}
            </p>
            <h3 tabIndex={-1} ref={stepHeading}>كيف كان تذكّرك للمحاضرة اليوم؟</h3>
            <SmleRatingChoices previews={previews} submitting={submitting} onRate={rating => void rate(rating)} />
          </>}
        </div>
        <footer className="eq-smle-retrieval-footer">
          {step === 1 ? <>
            <button type="button" className="eq-smle-chip" onClick={dismiss}>إلغاء</button>
            <button type="button" className="eq-smle-primary" data-testid="smle-finish-recall-btn" onClick={proceed}>
              إنهاء الاسترجاع والتقييم<ArrowLeft size={15} aria-hidden="true" />
            </button>
          </> : <>
            <button type="button" className="eq-smle-chip" disabled={submitting} onClick={() => { setStep(1); setError(null); }}>
              <ArrowRight size={15} aria-hidden="true" />الرجوع للاسترجاع
            </button>
            {submitting && <small role="status">جارٍ حفظ المراجعة…</small>}
          </>}
        </footer>
      </div>
    </dialog>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
