import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Flag,
  HelpCircle,
  Layers,
  Link2,
  Moon,
  Pencil,
  RefreshCw,
  RotateCcw,
  Settings,
  Sun,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  AnkiBridgeConfig,
  AnkiEase,
  AnkiReviewCard,
  AnkiSyncSnapshot,
  ANKI_CONSTRAINTS,
} from '../types/anki';
import { LectureTopic, SMLE_SPECIALTIES } from '../types/smle';
import {
  formatAnkiTimer,
  parseAnkiCloze,
  stripAnkiHtml,
  validateAnkiBridgeUrl,
} from '../lib/ankiCloze';
import { ThemeMode } from '../hooks/useThemeMode';
import { AnkiDailyCard } from './AnkiDailyCard';

export type AnkiSubTab = 'review' | 'settings';

interface AnkiViewProps {
  initialSubTab?: AnkiSubTab;
  config: AnkiBridgeConfig;
  snapshot: AnkiSyncSnapshot;
  lectures: LectureTopic[];
  theme: ThemeMode;
  onToggleTheme: () => void;
  onUpdateConfig: (partial: Partial<AnkiBridgeConfig>) => void;
  onSyncNow: (override?: Pick<AnkiBridgeConfig, 'url' | 'apiKey'>) => Promise<boolean>;
  onUpdateDeckSpecialty: (deckName: string, specialty: string) => void;
  onLinkCardToLecture: (cardId: number, lectureId: string | null) => void;
  onToggleFlagCard: (cardId: number) => void;
  onEditCard: (cardId: number, noteId: number, frontRaw: string, extraRaw: string) => Promise<boolean>;
  onAnswerCard: (cardId: number, ease: AnkiEase) => Promise<void>;
  onResetPreviewDeck: () => void;
  onJumpToSmle: () => void;
}

const EASE_OPTIONS: { ease: AnkiEase; labelAr: string; hint: string; key: string; accent: string }[] = [
  { ease: 1, labelAr: 'أعد', hint: 'مراجعة فورية', key: '1', accent: '#C83E2B' },
  { ease: 2, labelAr: 'صعب', hint: 'فاصل أقصر', key: '2', accent: '#B46910' },
  { ease: 3, labelAr: 'جيد', hint: 'الموعد الطبيعي', key: '3', accent: '#0F8A5F' },
  { ease: 4, labelAr: 'سهل', hint: 'فاصل أطول', key: '4', accent: '#3B729E' },
];

export function AnkiView({
  initialSubTab = 'review',
  config,
  snapshot,
  lectures,
  theme,
  onToggleTheme,
  onUpdateConfig,
  onSyncNow,
  onUpdateDeckSpecialty,
  onLinkCardToLecture,
  onToggleFlagCard,
  onEditCard,
  onAnswerCard,
  onResetPreviewDeck,
  onJumpToSmle,
}: AnkiViewProps) {
  const [subTab, setSubTab] = useState<AnkiSubTab>(initialSubTab);
  const [selectedDeck, setSelectedDeck] = useState<string>('ALL');
  const [revealed, setRevealed] = useState(false);
  const [sessionDoneCount, setSessionDoneCount] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Modals inside review session
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editFront, setEditFront] = useState('');
  const [editExtra, setEditExtra] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Bridge settings local inputs
  const [urlInput, setUrlInput] = useState(config.url);
  const [apiKeyInput, setApiKeyInput] = useState(config.apiKey);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [copiedCors, setCopiedCors] = useState(false);
  const [testNotice, setTestNotice] = useState<string | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    setUrlInput(config.url);
    setApiKeyInput(config.apiKey);
  }, [config.url, config.apiKey]);

  const filteredCards = useMemo(() => {
    if (selectedDeck === 'ALL') return snapshot.dueCards;
    return snapshot.dueCards.filter((c) => c.deckName === selectedDeck);
  }, [snapshot.dueCards, selectedDeck]);

  const currentCard: AnkiReviewCard | null = filteredCards[0] ?? null;
  const totalInSession = sessionDoneCount + filteredCards.length;
  const sessionProgressPct =
    totalInSession > 0 ? Math.min(100, Math.round((sessionDoneCount / totalInSession) * 100)) : 100;

  const linkedLecture = useMemo(
    () =>
      currentCard?.linkedLectureId
        ? lectures.find((l) => l.id === currentCard.linkedLectureId) ?? null
        : null,
    [currentCard, lectures]
  );

  // Card timer — resets whenever active card changes
  useEffect(() => {
    setElapsedSeconds(0);
    setRevealed(false);
  }, [currentCard?.cardId]);

  useEffect(() => {
    if (subTab !== 'review' || !currentCard || linkModalOpen || editModalOpen) return;
    const id = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [subTab, currentCard, linkModalOpen, editModalOpen]);

  const handleRate = async (ease: AnkiEase) => {
    if (!currentCard) return;
    await onAnswerCard(currentCard.cardId, ease);
    if (ease !== 1) {
      setSessionDoneCount((n) => n + 1);
    }
    setRevealed(false);
    setElapsedSeconds(0);
  };

  // Keyboard shortcuts (Space to reveal, 1-4 to rate) when no modal/input is focused
  useEffect(() => {
    if (subTab !== 'review' || !currentCard || linkModalOpen || editModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space' && !revealed) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
        e.preventDefault();
        void handleRate(Number(e.key) as AnkiEase);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [subTab, currentCard, revealed, linkModalOpen, editModalOpen]);

  const clozeSegments = useMemo(
    () => (currentCard ? parseAnkiCloze(currentCard.frontRaw, currentCard.clozeOrdinal) : []),
    [currentCard]
  );
  const cleanExtra = useMemo(
    () => (currentCard ? stripAnkiHtml(currentCard.extraRaw) : ''),
    [currentCard]
  );

  const urlCheck = useMemo(() => validateAnkiBridgeUrl(urlInput), [urlInput]);

  const handleTestAndSync = async () => {
    setTestNotice(null);
    const trimmedUrl = urlInput.trim();
    const trimmedKey = apiKeyInput.trim();
    onUpdateConfig({ url: trimmedUrl, apiKey: trimmedKey });
    const ok = await onSyncNow({ url: trimmedUrl, apiKey: trimmedKey });
    if (ok) {
      setTestNotice('تم الاتصال بجسر AnkiConnect بنجاح وتحديث المجموعات والبطاقات المستحقة.');
    }
  };

  const openEditModal = () => {
    if (!currentCard) return;
    setEditFront(currentCard.frontRaw);
    setEditExtra(currentCard.extraRaw);
    setEditModalOpen(true);
  };

  const handleSaveEdit = async () => {
    if (!currentCard || savingEdit) return;
    setSavingEdit(true);
    try {
      await onEditCard(currentCard.cardId, currentCard.noteId, editFront, editExtra);
      setEditModalOpen(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const corsConfigSnippet = JSON.stringify(
    {
      apiKey: apiKeyInput.trim() || null,
      webBindAddress: '127.0.0.1',
      webBindPort: 8765,
      webCorsOriginList: ['http://localhost', currentOrigin],
    },
    null,
    2
  );

  const handleCopyCors = () => {
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(corsConfigSnippet);
      setCopiedCors(true);
      window.setTimeout(() => setCopiedCors(false), 2000);
    }
  };

  const availableSpecialties = useMemo(() => {
    const set = new Set<string>(SMLE_SPECIALTIES);
    for (const l of lectures) set.add(l.specialty);
    return Array.from(set);
  }, [lectures]);

  return (
    <div className="pt-7 space-y-6">
      {/* Sub-navigation Underline Bar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#1C1917]/[0.09]">
        <div className="space-y-1 pb-2 sm:pb-3">
          <p className="text-[11px] font-semibold text-[#A68460]">جسر أنكي الحاسوب · AnkiConnect</p>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#1C1917]">
            {subTab === 'review' ? 'جلسة مراجعة أنكي' : 'الإعدادات ومزامنة أنكي'}
          </h1>
        </div>

        <div role="tablist" aria-label="أقسام أنكي" className="flex items-center gap-6 -mb-px">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'review'}
            data-testid="anki-subtab-review"
            onClick={() => setSubTab('review')}
            className={`relative py-3 text-sm whitespace-nowrap inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              subTab === 'review'
                ? 'text-[#1C1917] font-semibold'
                : 'text-[#78716C] hover:text-[#1C1917]'
            }`}
          >
            <Layers className="w-4 h-4" aria-hidden="true" />
            <span>جلسة المراجعة</span>
            <span className="font-mono text-xs text-[#A8A29E] tabular-nums">
              {snapshot.dueCards.length}
            </span>
            {subTab === 'review' && (
              <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#1C1917]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'settings'}
            data-testid="anki-subtab-settings"
            onClick={() => setSubTab('settings')}
            className={`relative py-3 text-sm whitespace-nowrap inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              subTab === 'settings'
                ? 'text-[#1C1917] font-semibold'
                : 'text-[#78716C] hover:text-[#1C1917]'
            }`}
          >
            <Settings className="w-4 h-4" aria-hidden="true" />
            <span>إعدادات الاتصال والمجموعات</span>
            {subTab === 'settings' && (
              <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#1C1917]" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Preview Mode Gentle Notice when PC is not yet connected */}
      {!snapshot.isLiveConnected && subTab === 'review' && (
        <div className="rounded-2xl bg-white border border-[#A68460]/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#57534E]">
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-[#A68460] shrink-0" aria-hidden="true" />
            <span>
              تتصفح حالياً بطاقات معاينة SMLE التجريبية — اربط <strong className="text-[#1C1917]">AnkiConnect</strong> من حاسوبك لمزامنة بطاقاتك الفعلية مباشرة.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('settings')}
            className="h-8 px-3.5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-xs font-semibold hover:bg-[#292524] transition-colors self-start sm:self-auto shrink-0 cursor-pointer"
          >
            ربط أنكي الحاسوب
          </button>
        </div>
      )}

      {/* SUB-TAB 1: IN-APP ANKI REVIEW SESSION */}
      {subTab === 'review' && (
        <div className="max-w-3xl mx-auto space-y-5">
          {/* Top Session Controls Card */}
          <section className="card-editorial rounded-3xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Right: Deck Selector + Card Timer */}
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="اختيار مجموعة أنكي"
                  data-testid="anki-deck-select"
                  value={selectedDeck}
                  onChange={(e) => {
                    setSelectedDeck(e.target.value);
                    setSessionDoneCount(0);
                  }}
                  className="h-10 px-3.5 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 text-xs sm:text-sm font-medium text-[#1C1917] focus:outline-none focus:border-[#1C1917]/30 cursor-pointer"
                >
                  <option value="ALL">جميع المجموعات المستحقة ({snapshot.dueCards.length})</option>
                  {snapshot.decks.map((d) => (
                    <option key={d.deckName} value={d.deckName}>
                      {d.deckName} ({snapshot.dueCards.filter((c) => c.deckName === d.deckName).length})
                    </option>
                  ))}
                </select>

                <span
                  className="inline-flex items-center gap-1.5 text-xs text-[#78716C] font-mono tabular-nums px-2.5 py-1.5 rounded-lg bg-[#FAF8F4]"
                  dir="ltr"
                  aria-label="مؤقت البطاقة"
                >
                  <Clock className="w-3.5 h-3.5 text-[#A68460]" aria-hidden="true" />
                  <span>{formatAnkiTimer(elapsedSeconds)}</span>
                </span>
              </div>

              {/* Left: Flag + Edit + Link to SMLE Lecture */}
              {currentCard && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleFlagCard(currentCard.cardId)}
                    aria-label={currentCard.flagged ? 'إزالة العلامة عن البطاقة' : 'تمييز البطاقة بعلامة'}
                    aria-pressed={currentCard.flagged}
                    data-testid="anki-flag-btn"
                    className={`w-9 h-9 rounded-full border inline-flex items-center justify-center transition-colors cursor-pointer ${
                      currentCard.flagged
                        ? 'bg-[#FDF0EE] border-[#C83E2B]/30 text-[#C83E2B]'
                        : 'bg-white border-[#1C1917]/12 text-[#78716C] hover:text-[#1C1917]'
                    }`}
                  >
                    <Flag className="w-4 h-4" fill={currentCard.flagged ? 'currentColor' : 'none'} />
                  </button>

                  <button
                    type="button"
                    onClick={openEditModal}
                    aria-label="تعديل البطاقة"
                    data-testid="anki-edit-card-btn"
                    className="w-9 h-9 rounded-full bg-white border border-[#1C1917]/12 text-[#78716C] hover:text-[#1C1917] inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setLinkModalOpen(true)}
                    data-testid="anki-link-lecture-btn"
                    className="h-9 px-3.5 rounded-full bg-white border border-[#1C1917]/12 text-xs font-medium text-[#1C1917] hover:bg-[#FAF8F4] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Link2 className="w-3.5 h-3.5 text-[#A68460]" aria-hidden="true" />
                    <span>ربط بمحاضرة SMLE</span>
                  </button>
                </div>
              )}
            </div>

            {/* Session Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#78716C]">تقدّم جلسة المراجعة</span>
                <span className="font-mono font-semibold text-[#1C1917] tabular-nums" dir="ltr">
                  {sessionDoneCount} / {totalInSession}
                </span>
              </div>
              <div className="h-1.5 w-full bg-[#EFEAE2] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0F8A5F] rounded-full transition-all duration-300 ease-out"
                  style={{ width: `${sessionProgressPct}%` }}
                />
              </div>
            </div>
          </section>

          {/* Main Flashcard Stage */}
          {currentCard ? (
            <>
              <article
                data-testid="anki-flashcard-stage"
                className="card-editorial rounded-3xl p-6 sm:p-8 space-y-6 min-h-[260px] flex flex-col justify-between"
              >
                {/* Card Top Meta: Specialty & Tag (Right) + Linked Lecture (Left) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1C1917]/[0.06] text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-semibold text-[#A68460]">{currentCard.specialty}</span>
                    {currentCard.tags[0] && (
                      <>
                        <span className="text-[#D4CBC0]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] text-[#78716C] truncate" dir="ltr">
                          {currentCard.tags[0]}
                        </span>
                      </>
                    )}
                  </div>

                  {linkedLecture ? (
                    <button
                      type="button"
                      onClick={onJumpToSmle}
                      className="inline-flex items-center gap-1.5 text-xs text-[#57534E] hover:text-[#1C1917] transition-colors cursor-pointer max-w-[280px]"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#A68460] shrink-0" aria-hidden="true" />
                      <span dir="auto" className="truncate">
                        {linkedLecture.title}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setLinkModalOpen(true)}
                      className="text-[11px] text-[#A8A29E] hover:text-[#1C1917] transition-colors cursor-pointer"
                    >
                      غير مرتبطة بمحاضرة
                    </button>
                  )}
                </div>

                {/* Safe Cloze / Card Content */}
                <div className="space-y-5 py-2">
                  <div
                    dir="auto"
                    className="text-start text-lg sm:text-[21px] font-medium text-[#1C1917] leading-relaxed whitespace-pre-line"
                  >
                    {clozeSegments.map((seg, idx) => {
                      if (seg.type === 'text') {
                        return <span key={idx}>{seg.text}</span>;
                      }
                      if (!seg.isTarget) {
                        return <span key={idx}>{seg.answer}</span>;
                      }
                      if (!revealed) {
                        return (
                          <span
                            key={idx}
                            data-testid="anki-cloze-blank"
                            className="inline-block mx-1 px-2.5 py-0.5 rounded-lg bg-[#EDF4FA] border border-[#3B729E]/25 text-[#3B729E] font-semibold text-base align-baseline"
                          >
                            [ {seg.hint || '...'} ]
                          </span>
                        );
                      }
                      return (
                        <span
                          key={idx}
                          data-testid="anki-cloze-revealed"
                          className="inline-block mx-1 px-2.5 py-0.5 rounded-lg bg-[#EBF7F2] border border-[#0F8A5F]/25 text-[#0F8A5F] font-bold align-baseline"
                        >
                          {seg.answer}
                        </span>
                      );
                    })}
                  </div>

                  {/* Revealed Extra Clinical Pearl */}
                  {revealed && cleanExtra && (
                    <div
                      dir="auto"
                      data-testid="anki-card-extra"
                      className="text-start rounded-2xl bg-[#FAF8F4] border border-[#1C1917]/[0.07] p-4 text-sm text-[#57534E] leading-relaxed whitespace-pre-line"
                    >
                      {cleanExtra}
                    </div>
                  )}
                </div>

                {/* Subtle Card Footnote */}
                <div className="flex items-center justify-between text-[11px] text-[#A8A29E] pt-2">
                  <span dir="ltr" className="font-mono">
                    {currentCard.deckName}
                  </span>
                  {currentCard.lapses > 0 && (
                    <span className="tabular-nums">تعثرات سابقة: {currentCard.lapses}</span>
                  )}
                </div>
              </article>

              {/* Bottom Action / FSRS Rating Bar */}
              <section className="card-editorial rounded-3xl p-4 sm:p-5">
                {!revealed ? (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="hidden sm:flex items-center gap-2 text-xs text-[#78716C]">
                      <span>اضغط</span>
                      <kbd className="px-2 py-0.5 rounded-md bg-[#FAF8F4] border border-[#1C1917]/12 font-mono text-[11px] text-[#1C1917]">
                        Space
                      </kbd>
                      <span>لكشف الإجابة</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setRevealed(true)}
                      data-testid="anki-show-answer-btn"
                      className="w-full sm:w-auto min-w-[200px] h-11 px-7 rounded-full bg-[#1C1917] text-[#F6F3EE] text-sm font-semibold hover:bg-[#292524] active:scale-[0.98] transition-all cursor-pointer"
                    >
                      إظهار الإجابة
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {EASE_OPTIONS.map((opt) => (
                        <button
                          key={opt.ease}
                          type="button"
                          onClick={() => void handleRate(opt.ease)}
                          data-testid={`anki-rate-${opt.ease}`}
                          className="min-h-[54px] px-3 py-2.5 rounded-2xl bg-[#FAF8F4] border border-[#1C1917]/10 hover:border-[#1C1917]/25 active:scale-[0.97] transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                        >
                          <span
                            className="text-sm font-bold flex items-center gap-1.5"
                            style={{ color: opt.accent }}
                          >
                            <span>{opt.labelAr}</span>
                            <span className="hidden sm:inline font-mono text-[10px] opacity-60">
                              ({opt.key})
                            </span>
                          </span>
                          <span className="text-[11px] text-[#78716C]">{opt.hint}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </>
          ) : (
            /* Empty / Session Complete Card */
            <div className="card-editorial rounded-3xl p-10 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#EBF7F2] text-[#0F8A5F] mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h2 className="font-display text-xl font-bold text-[#1C1917]">
                أحسنت! لا توجد بطاقات مستحقة في هذه المجموعة الآن
              </h2>
              <p className="text-sm text-[#78716C] max-w-md mx-auto">
                أنجزت جميع البطاقات المستحقة لهذه الجلسة. يمكنك إعادة المزامنة مع أنكي الحاسوب أو العودة إلى طابور محاضرات SMLE.
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                {snapshot.isLiveConnected ? (
                  <button
                    type="button"
                    onClick={() => void onSyncNow()}
                    className="h-10 px-5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-[#292524] transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>تحديث من أنكي الحاسوب</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onResetPreviewDeck();
                      setSessionDoneCount(0);
                    }}
                    className="h-10 px-5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-[#292524] transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>إعادة بطاقات المعاينة</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onJumpToSmle}
                  className="h-10 px-4 rounded-full bg-white border border-[#1C1917]/12 text-sm font-medium text-[#1C1917] hover:bg-[#FAF8F4] transition-colors cursor-pointer"
                >
                  العودة لمحاضرات SMLE
                </button>
              </div>
            </div>
          )}

          {/* Compact Daily Progress Card below review stage */}
          <AnkiDailyCard
            config={config}
            snapshot={snapshot}
            hideReviewCta
            onStartReview={() => setSubTab('review')}
            onOpenBridgeSettings={() => setSubTab('settings')}
            onSyncNow={() => void onSyncNow()}
          />
        </div>
      )}

      {/* SUB-TAB 2: ANKICONNECT BRIDGE & DECK MAPPING SETTINGS */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Right/Main Column (7 cols): AnkiConnect Bridge + Deck Mapping */}
          <section className="lg:col-span-7 card-editorial rounded-3xl p-5 sm:p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold text-[#A68460]">جسر أنكي المحلي</p>
                <h2 className="font-display text-lg sm:text-xl font-bold text-[#1C1917] mt-0.5">
                  إعدادات الاتصال والمجموعات
                </h2>
              </div>

              <span
                data-testid="anki-settings-status-badge"
                className={`min-h-[30px] px-3 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
                  snapshot.isLiveConnected
                    ? 'bg-[#EBF7F2] border-[#0F8A5F]/20 text-[#0F8A5F]'
                    : snapshot.status === 'error'
                      ? 'bg-[#FDF0EE] border-[#C83E2B]/20 text-[#C83E2B]'
                      : 'bg-[#FAF8F4] border-[#1C1917]/10 text-[#57534E]'
                }`}
              >
                {snapshot.isLiveConnected ? (
                  <>
                    <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>متصل (v{snapshot.ankiVersion ?? 6})</span>
                  </>
                ) : snapshot.status === 'syncing' ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>جاري الاتصال...</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>غير متصل بالحاسوب</span>
                  </>
                )}
              </span>
            </div>

            {/* Bridge URL */}
            <div className="space-y-2">
              <label htmlFor="anki-bridge-url" className="block text-xs font-semibold text-[#1C1917]">
                رابط AnkiConnect HTTPS أو المحلي
              </label>
              <input
                id="anki-bridge-url"
                data-testid="anki-bridge-url-input"
                type="url"
                dir="ltr"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onBlur={() => onUpdateConfig({ url: urlInput.trim() })}
                placeholder="https://anki-bridge.local:8765"
                className="w-full h-11 px-4 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 font-mono text-xs sm:text-sm text-[#1C1917] focus:outline-none focus:bg-white focus:border-[#1C1917]/30 transition-colors"
              />
              {urlCheck.mixedContentWarning && (
                <p className="text-[11px] text-[#B46910] leading-relaxed">
                  ملاحظة للآيباد: عند فتح الموقع عبر HTTPS ستحتاج لرابط HTTPS (عبر Tailscale Serve أو Cloudflare Tunnel) للوصول لأنكي حاسوبك من الشبكة.
                </p>
              )}
              {!urlCheck.valid && urlInput.trim().length > 0 && (
                <p className="text-[11px] text-[#C83E2B]">{urlCheck.error}</p>
              )}
            </div>

            {/* Optional API Key (Stored strictly locally on this device) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="anki-bridge-key" className="text-xs font-semibold text-[#1C1917]">
                  مفتاح الجسر (API Key — اختياري)
                </label>
                <span className="text-[11px] text-[#78716C]">يُحفظ محلياً على هذا الجهاز فقط</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="anki-bridge-key"
                  data-testid="anki-bridge-key-input"
                  type={showApiKey ? 'text' : 'password'}
                  dir={apiKeyInput.length > 0 ? 'ltr' : 'rtl'}
                  autoComplete="off"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  onBlur={() => onUpdateConfig({ apiKey: apiKeyInput.trim() })}
                  placeholder="اتركه فارغاً إن لم تضبط مفتاحاً في AnkiConnect"
                  className={`flex-1 h-11 px-4 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 text-xs sm:text-sm text-[#1C1917] placeholder:font-sans placeholder:text-[#A8A29E] focus:outline-none focus:bg-white focus:border-[#1C1917]/30 transition-colors ${
                    apiKeyInput.length > 0 ? 'font-mono' : 'font-sans'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((v) => !v)}
                  aria-label={showApiKey ? 'إخفاء المفتاح' : 'إظهار المفتاح'}
                  className="w-11 h-11 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 text-[#57534E] hover:text-[#1C1917] inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Auto-sync Toggle + Test Connection Button */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
              <label className="inline-flex items-center gap-2.5 text-xs sm:text-sm text-[#1C1917] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={config.autoSyncOnOpen}
                  onChange={(e) => onUpdateConfig({ autoSyncOnOpen: e.target.checked })}
                  className="w-4 h-4 rounded accent-[#1C1917] cursor-pointer"
                />
                <span>مزامنة تلقائية عند فتح التطبيق</span>
              </label>

              <button
                type="button"
                disabled={snapshot.status === 'syncing' || !urlCheck.valid}
                onClick={() => void handleTestAndSync()}
                data-testid="anki-test-connection-btn"
                className="h-10 px-5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#292524] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-4 h-4 ${snapshot.status === 'syncing' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>اختبار الاتصال والمزامنة</span>
              </button>
            </div>

            {/* Connection Error or Success Notice */}
            {snapshot.lastError && (
              <div
                role="alert"
                className="rounded-2xl bg-[#FDF0EE] border border-[#C83E2B]/20 px-4 py-3 text-xs text-[#A82A18] flex items-start gap-2 leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{snapshot.lastError}</span>
              </div>
            )}
            {testNotice && !snapshot.lastError && (
              <div
                role="status"
                className="rounded-2xl bg-[#EBF7F2] border border-[#0F8A5F]/20 px-4 py-3 text-xs text-[#0B6B49] flex items-start gap-2 leading-relaxed"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{testNotice}</span>
              </div>
            )}

            {/* Collapsible PC / iPad Setup Guide */}
            <div className="rounded-2xl bg-[#FAF8F4] border border-[#1C1917]/[0.08] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowSetupGuide((v) => !v)}
                aria-expanded={showSetupGuide}
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-xs font-semibold text-[#1C1917] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-[#A68460]" aria-hidden="true" />
                  <span>خطوات تفعيل AnkiConnect على حاسوبك (للربط المباشر أو عبر الآيباد)</span>
                </span>
                {showSetupGuide ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {showSetupGuide && (
                <div className="px-4 pb-4 pt-1 border-t border-[#1C1917]/[0.06] space-y-3 text-xs text-[#57534E] leading-relaxed">
                  <ol className="list-decimal list-inside space-y-1.5">
                    <li>
                      افتح برنامج Anki على الحاسوب، واذهب إلى <strong className="text-[#1C1917]">Tools → Add-ons → Get Add-ons</strong> وأدخل الرمز{' '}
                      <span className="font-mono font-bold text-[#1C1917]" dir="ltr">
                        2055492159
                      </span>
                      .
                    </li>
                    <li>
                      من قائمة الإضافات اختر <strong className="text-[#1C1917]">AnkiConnect → Config</strong> وضع الإعداد التالي ثم أعد تشغيل Anki:
                    </li>
                  </ol>
                  <div className="relative">
                    <pre
                      dir="ltr"
                      className="rounded-xl bg-white border border-[#1C1917]/10 p-3 font-mono text-[11px] text-[#1C1917] overflow-x-auto"
                    >
                      {corsConfigSnippet}
                    </pre>
                    <button
                      type="button"
                      onClick={handleCopyCors}
                      className="absolute top-2 right-2 h-7 px-2.5 rounded-lg bg-[#FAF8F4] border border-[#1C1917]/10 text-[11px] font-medium text-[#1C1917] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedCors ? <Check className="w-3 h-3 text-[#0F8A5F]" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedCors ? 'تم النسخ' : 'نسخ'}</span>
                    </button>
                  </div>
                  <p>
                    للاتصال من <strong className="text-[#1C1917]">الآيباد</strong>: شغّل نفق HTTPS محلي مثل <span className="font-mono" dir="ltr">tailscale funnel 8765</span> أو <span className="font-mono" dir="ltr">cloudflared tunnel --url http://127.0.0.1:8765</span> والصق رابط HTTPS الناتج في الحقل أعلاه.
                  </p>
                </div>
              )}
            </div>

            {/* Deck-to-SMLE Specialty Mapping Table (Matches Screenshot 1 & 2) */}
            <div className="pt-2 border-t border-[#1C1917]/[0.07] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-semibold text-[#1C1917]">
                  معاينة ربط مجموعات أنكي بتخصصات SMLE
                </h3>
                <span className="text-[11px] text-[#78716C] tabular-nums">
                  {snapshot.decks.length} مجموعات
                </span>
              </div>

              <div
                data-testid="anki-deck-mapping-list"
                className="rounded-2xl bg-[#FAF8F4] border border-[#1C1917]/[0.07] divide-y divide-[#1C1917]/[0.06] overflow-hidden"
              >
                {snapshot.decks.map((deck) => (
                  <div
                    key={deck.deckName}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 flex-1 text-right">
                      <div
                        dir="ltr"
                        className="font-mono text-xs sm:text-sm font-semibold text-[#1C1917] text-right truncate"
                      >
                        {deck.deckName}
                      </div>
                      <div className="text-[11px] text-[#78716C] mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>{deck.specialty}</span>
                        <span className="text-[#D4CBC0]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono" dir="ltr">
                          {deck.tagPrefix}
                        </span>
                        {deck.dueCards > 0 && (
                          <>
                            <span className="text-[#D4CBC0]" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-[#0F8A5F] font-medium tabular-nums">
                              {deck.dueCards} مستحقة
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <select
                        aria-label={`تخصص مجموعة ${deck.deckName}`}
                        value={deck.specialty}
                        onChange={(e) => onUpdateDeckSpecialty(deck.deckName, e.target.value)}
                        className="h-8 px-2.5 rounded-lg bg-white border border-[#1C1917]/10 text-xs text-[#1C1917] focus:outline-none cursor-pointer"
                      >
                        {availableSpecialties.map((spec) => (
                          <option key={spec} value={spec}>
                            {spec}
                          </option>
                        ))}
                      </select>

                      <span className="font-mono text-xs font-semibold text-[#57534E] tabular-nums min-w-[44px] text-left">
                        {deck.totalCards.toLocaleString('en-US')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Left/Side Column (5 cols): Daily Anki Card Goal + Calm Charcoal Dark Mode */}
          <div className="lg:col-span-5 space-y-5">
            {/* Daily Anki Card Goal */}
            <section className="card-editorial rounded-3xl p-5 sm:p-6 space-y-4">
              <div>
                <p className="text-[11px] font-semibold text-[#A68460]">تفضيلات بطاقات أنكي</p>
                <h2 className="font-display text-lg font-bold text-[#1C1917] mt-0.5">
                  الهدف اليومي للبطاقات
                </h2>
              </div>

              <div className="rounded-2xl bg-[#FAF8F4] border border-[#1C1917]/[0.07] p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#1C1917]">بطاقات أنكي يومياً</div>
                  <p className="text-[11px] text-[#78716C] mt-0.5">
                    يُعرض في حلقة إنجاز «بطاقات اليوم»
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-label="تقليل هدف بطاقات أنكي"
                    onClick={() =>
                      onUpdateConfig({
                        dailyCardGoal: Math.max(
                          ANKI_CONSTRAINTS.minDailyCardGoal,
                          config.dailyCardGoal - 10
                        ),
                      })
                    }
                    className="w-9 h-9 rounded-full bg-white border border-[#1C1917]/12 font-mono text-sm font-bold text-[#1C1917] hover:bg-[#EFEAE2] cursor-pointer"
                  >
                    −
                  </button>
                  <span className="min-w-[42px] text-center font-mono text-base font-bold text-[#1C1917] tabular-nums">
                    {config.dailyCardGoal}
                  </span>
                  <button
                    type="button"
                    aria-label="زيادة هدف بطاقات أنكي"
                    onClick={() =>
                      onUpdateConfig({
                        dailyCardGoal: Math.min(
                          ANKI_CONSTRAINTS.maxDailyCardGoal,
                          config.dailyCardGoal + 10
                        ),
                      })
                    }
                    className="w-9 h-9 rounded-full bg-white border border-[#1C1917]/12 font-mono text-sm font-bold text-[#1C1917] hover:bg-[#EFEAE2] cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>
            </section>

            {/* Calm Charcoal Dark Mode Card (Matches Screenshot 1) */}
            <section className="card-editorial rounded-3xl p-5 sm:p-6 space-y-4">
              <div>
                <p className="text-[11px] font-semibold text-[#A68460]">راحة العين أثناء المذاكرة الليلية</p>
                <h2 className="font-display text-lg font-bold text-[#1C1917] mt-0.5">
                  المظهر وتجربة الآيباد
                </h2>
              </div>

              <button
                type="button"
                onClick={onToggleTheme}
                data-testid="anki-dark-mode-toggle"
                className="w-full h-11 px-4 rounded-full bg-[#FAF8F4] border border-[#1C1917]/12 hover:border-[#1C1917]/25 text-xs sm:text-sm font-medium text-[#1C1917] inline-flex items-center justify-between gap-2 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  {theme === 'dark' ? (
                    <Sun className="w-4 h-4 text-[#A68460]" aria-hidden="true" />
                  ) : (
                    <Moon className="w-4 h-4 text-[#A68460]" aria-hidden="true" />
                  )}
                  <span>
                    {theme === 'dark' ? 'الوضع النهاري (ورق دافئ)' : 'الوضع الليلي (فحمي هادئ)'}
                  </span>
                </span>
                <span className="text-[11px] text-[#78716C]">
                  {theme === 'dark' ? 'مُفعّل الآن' : 'تفعيل'}
                </span>
              </button>
            </section>
          </div>
        </div>
      )}

      {/* Modal: Link Current Anki Card to an SMLE Lecture */}
      {linkModalOpen && currentCard && (
        <div
          className="fixed inset-0 z-50 bg-[#1C1917]/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="anki-link-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLinkModalOpen(false);
          }}
        >
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-[#1C1917]/10 overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1C1917]/[0.07] flex items-center justify-between gap-2">
              <h3 id="anki-link-modal-title" className="font-display text-base font-bold text-[#1C1917]">
                ربط البطاقة بمحاضرة SMLE
              </h3>
              <button
                type="button"
                onClick={() => setLinkModalOpen(false)}
                aria-label="إغلاق"
                className="w-8 h-8 rounded-full text-[#78716C] hover:text-[#1C1917] hover:bg-[#FAF8F4] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 max-h-[60vh] overflow-y-auto space-y-2">
              <button
                type="button"
                onClick={() => {
                  onLinkCardToLecture(currentCard.cardId, null);
                  setLinkModalOpen(false);
                }}
                className={`w-full px-3.5 py-2.5 rounded-xl border text-right text-xs font-medium transition-colors cursor-pointer ${
                  currentCard.linkedLectureId === null
                    ? 'bg-[#FAF8F4] border-[#1C1917]/30 text-[#1C1917]'
                    : 'bg-white border-[#1C1917]/10 text-[#78716C] hover:bg-[#FAF8F4]'
                }`}
              >
                بدون ربط بمحاضرة
              </button>

              {lectures.map((lec) => {
                const selected = currentCard.linkedLectureId === lec.id;
                return (
                  <button
                    key={lec.id}
                    type="button"
                    onClick={() => {
                      onLinkCardToLecture(currentCard.cardId, lec.id);
                      setLinkModalOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-right transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      selected
                        ? 'bg-[#EBF7F2] border-[#0F8A5F]/30 text-[#0B6B49]'
                        : 'bg-white border-[#1C1917]/10 text-[#1C1917] hover:bg-[#FAF8F4]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#A68460]">{lec.specialty}</div>
                      <div dir="auto" className="text-xs font-semibold truncate text-start">
                        {lec.title}
                      </div>
                    </div>
                    {selected && <Check className="w-4 h-4 shrink-0 text-[#0F8A5F]" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Inline Edit Anki Card */}
      {editModalOpen && currentCard && (
        <div
          className="fixed inset-0 z-50 bg-[#1C1917]/40 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="anki-edit-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingEdit) setEditModalOpen(false);
          }}
        >
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl border border-[#1C1917]/10 overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1C1917]/[0.07] flex items-center justify-between gap-2">
              <h3 id="anki-edit-modal-title" className="font-display text-base font-bold text-[#1C1917]">
                تعديل نص البطاقة
              </h3>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                aria-label="إغلاق"
                className="w-8 h-8 rounded-full text-[#78716C] hover:text-[#1C1917] hover:bg-[#FAF8F4] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="anki-edit-front" className="text-xs font-semibold text-[#1C1917]">
                  نص البطاقة (يدعم صيغة Cloze مثل {'{{c1::الإجابة::تلميح}}'})
                </label>
                <textarea
                  id="anki-edit-front"
                  rows={4}
                  dir="auto"
                  value={editFront}
                  onChange={(e) => setEditFront(e.target.value)}
                  className="w-full p-3.5 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 text-sm text-[#1C1917] focus:outline-none focus:bg-white focus:border-[#1C1917]/30"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="anki-edit-extra" className="text-xs font-semibold text-[#1C1917]">
                  ملاحظات إضافية (Extra)
                </label>
                <textarea
                  id="anki-edit-extra"
                  rows={3}
                  dir="auto"
                  value={editExtra}
                  onChange={(e) => setEditExtra(e.target.value)}
                  className="w-full p-3.5 rounded-xl bg-[#FAF8F4] border border-[#1C1917]/10 text-sm text-[#1C1917] focus:outline-none focus:bg-white focus:border-[#1C1917]/30"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="h-9 px-4 rounded-full text-xs font-medium text-[#78716C] hover:bg-[#FAF8F4] cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={savingEdit || !editFront.trim()}
                  onClick={() => void handleSaveEdit()}
                  className="h-9 px-5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-xs font-semibold hover:bg-[#292524] cursor-pointer disabled:opacity-50"
                >
                  {savingEdit ? 'جاري الحفظ...' : 'حفظ التعديل'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
