import { useMemo, useState } from 'react';
import {
  Brain,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { DecayBand, LectureFormInput, LectureTopic, SmleSettings } from '../types/smle';
import { AnkiBridgeConfig, AnkiSyncSnapshot, LectureAnkiSummary } from '../types/anki';
import {
  formatArabicStability,
  formatLastReviewedArabic,
  formatNextReviewRelativeArabic,
  isSafeResourceLink,
  sortLecturesByPriority,
} from '../lib/fsrs';
import { diffDays, formatArabicShortDate } from '../utils/habitEngine';
import { formatReviewCount } from '../utils/arabicGrammar';
import { SubmitReviewPayload } from '../hooks/useSmleStore';
import { SmleRetrievalModal } from './SmleRetrievalModal';
import { SmleLectureDrawer } from './SmleLectureDrawer';
import { SmleSettingsDrawer } from './SmleSettingsDrawer';
import { AnkiDailyCard } from './AnkiDailyCard';

interface SmleViewProps {
  lectures: LectureTopic[];
  settings: SmleSettings;
  todayKey: string;
  retrievedToday: number;
  hasLinkedHabit: boolean;
  smleNotice: string | null;
  ankiConfig: AnkiBridgeConfig;
  ankiSnapshot: AnkiSyncSnapshot;
  lectureAnkiMap: Record<string, LectureAnkiSummary>;
  onOpenAnkiReview: () => void;
  onOpenAnkiSettings: () => void;
  onSyncAnkiNow: () => void;
  onDismissNotice: () => void;
  onAddLecture: (input: LectureFormInput) => Promise<LectureTopic>;
  onBulkAddLectures: (rawLines: string, specialty: string) => Promise<number>;
  onUpdateLecture: (lectureId: string, input: LectureFormInput) => Promise<void>;
  onDeleteLecture: (lectureId: string) => Promise<void>;
  onResetLectureSchedule: (lectureId: string) => Promise<void>;
  onSubmitReview: (payload: SubmitReviewPayload) => Promise<void>;
  onUpdateSettings: (partial: Partial<SmleSettings>) => Promise<void>;
  onEnsureLinkedHabit: () => Promise<void>;
  onExportBackup: () => string;
  onImportBackup: (rawJson: string) => Promise<string>;
}

const DECAY_VISUAL: Record<
  DecayBand,
  { color: string; barColor: string; chipBg: string; chipBorder: string; labelAr: string }
> = {
  critical: {
    color: '#C83E2B',
    barColor: '#C83E2B',
    chipBg: '#FDF0EE',
    chipBorder: 'rgba(200, 62, 43, 0.18)',
    labelAr: 'تحتاج استرجاعاً',
  },
  fading: {
    color: '#B46910',
    barColor: '#C67A1E',
    chipBg: '#FEF6EA',
    chipBorder: 'rgba(198, 122, 30, 0.22)',
    labelAr: 'تقترب من التلاشي',
  },
  fresh: {
    color: '#0F8A5F',
    barColor: '#0F8A5F',
    chipBg: '#EBF7F2',
    chipBorder: 'rgba(15, 138, 95, 0.2)',
    labelAr: 'راسخة',
  },
  new: {
    color: '#3B729E',
    barColor: '#D4CBC0',
    chipBg: '#EDF4FA',
    chipBorder: 'rgba(59, 114, 158, 0.2)',
    labelAr: 'جديدة',
  },
};

export function SmleView({
  lectures,
  settings,
  todayKey,
  retrievedToday,
  hasLinkedHabit,
  smleNotice,
  ankiConfig,
  ankiSnapshot,
  lectureAnkiMap,
  onOpenAnkiReview,
  onOpenAnkiSettings,
  onSyncAnkiNow,
  onDismissNotice,
  onAddLecture,
  onBulkAddLectures,
  onUpdateLecture,
  onDeleteLecture,
  onResetLectureSchedule,
  onSubmitReview,
  onUpdateSettings,
  onEnsureLinkedHabit,
  onExportBackup,
  onImportBackup,
}: SmleViewProps) {
  const [selectedSpecialty, setSelectedSpecialty] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [retrievingLecture, setRetrievingLecture] = useState<LectureTopic | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerInitialTab, setDrawerInitialTab] = useState<'single' | 'bulk'>('single');
  const [editingLecture, setEditingLecture] = useState<LectureTopic | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expandedInfoId, setExpandedInfoId] = useState<string | null>(null);

  const prioritizedAll = useMemo(
    () => sortLecturesByPriority(lectures, todayKey),
    [lectures, todayKey]
  );

  // Specialty tabs derived dynamically from current lectures
  const specialtyTabs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of prioritizedAll) {
      counts.set(item.lecture.specialty, (counts.get(item.lecture.specialty) ?? 0) + 1);
    }
    const entries = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    return [{ name: 'ALL', label: 'الكل', count: prioritizedAll.length }, ...entries.map(([name, count]) => ({ name, label: name, count }))];
  }, [prioritizedAll]);

  const existingSpecialties = useMemo(
    () => Array.from(new Set(lectures.map((l) => l.specialty))),
    [lectures]
  );

  // Calm band summary (zero "Overdue!" guilt language)
  const bandCounts = useMemo(() => {
    let critical = 0;
    let fading = 0;
    let fresh = 0;
    let freshNew = 0;
    for (const item of prioritizedAll) {
      if (item.decayBand === 'critical') critical += 1;
      else if (item.decayBand === 'fading') fading += 1;
      else if (item.decayBand === 'fresh') fresh += 1;
      else freshNew += 1;
    }
    return { critical, fading, fresh, new: freshNew };
  }, [prioritizedAll]);

  const filteredQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return prioritizedAll.filter(({ lecture }) => {
      if (selectedSpecialty !== 'ALL' && lecture.specialty !== selectedSpecialty) {
        return false;
      }
      if (q) {
        const hay = `${lecture.title} ${lecture.specialty} ${lecture.highYieldNotes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [prioritizedAll, selectedSpecialty, searchQuery]);

  const daysUntilExam = Math.max(0, diffDays(todayKey, settings.examDate));
  const goalPct = Math.min(
    100,
    Math.round((retrievedToday / Math.max(1, settings.dailyLectureGoal)) * 100)
  );
  const goalReached = retrievedToday >= settings.dailyLectureGoal;

  // Progress ring geometry
  const ringRadius = 22;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - goalPct / 100);

  const openSingleAdd = () => {
    setEditingLecture(null);
    setDrawerInitialTab('single');
    setDrawerOpen(true);
  };

  const openBulkAdd = () => {
    setEditingLecture(null);
    setDrawerInitialTab('bulk');
    setDrawerOpen(true);
  };

  const openEdit = (lecture: LectureTopic) => {
    setEditingLecture(lecture);
    setDrawerInitialTab('single');
    setDrawerOpen(true);
  };

  const handleSaveSingle = async (input: LectureFormInput, editingId?: string) => {
    if (editingId) {
      await onUpdateLecture(editingId, input);
    } else {
      await onAddLecture(input);
    }
  };

  return (
    <div className="pt-7 space-y-6">
      {/* Auto-Synced Daily Habit Celebration Notice */}
      {smleNotice && (
        <div
          role="status"
          className="rounded-2xl bg-[#EBF7F2] border border-[#0F8A5F]/25 px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-[#0B6B49]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-medium">{smleNotice}</span>
          </div>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="إغلاق الإشعار"
            className="w-7 h-7 rounded-lg hover:bg-[#0F8A5F]/10 inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Balanced Editorial Header Card (Optimized for iPad, Mobile & Desktop) */}
      <section className="card-editorial rounded-3xl p-5 sm:p-6 space-y-5">
        {/* Top Row: Identity on Right + Today's Retrieval Progress Ring on Left */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#1C1917] text-[#F6F3EE] flex items-center justify-center shrink-0">
              <Brain className="w-5 h-5" strokeWidth={1.9} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-[#1C1917] leading-tight">
                الاسترجاع المتباعد · SMLE
              </h1>
              <p className="text-xs text-[#78716C] mt-1">
                مرتّب حسب تلاشي الذاكرة · احتفاظ{' '}
                <span className="font-mono tabular-nums" dir="ltr">
                  {Math.round(settings.desiredRetention * 100)}%
                </span>{' '}
                · سقف{' '}
                <span className="tabular-nums">{settings.maxInterval} يوماً</span>
              </p>
            </div>
          </div>

          {/* Today's Retrieval Progress Ring (Fills Top-Left Space Cleanly on iPad & Desktop) */}
          <div
            className="flex items-center gap-3.5 rounded-2xl bg-[#FAF8F4] border border-[#1C1917]/[0.07] px-4 py-2.5 self-start sm:self-auto shrink-0"
            data-testid="smle-daily-progress"
          >
            <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
              <svg className="w-12 h-12 -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
                <circle
                  cx="28"
                  cy="28"
                  r={ringRadius}
                  fill="none"
                  stroke="#EFEAE2"
                  strokeWidth="4.5"
                />
                <circle
                  cx="28"
                  cy="28"
                  r={ringRadius}
                  fill="none"
                  stroke={goalReached ? '#0F8A5F' : '#1C1917'}
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringOffset}
                  className="transition-all duration-500 ease-out"
                />
              </svg>
              <span className="absolute font-mono text-xs font-bold tabular-nums text-[#1C1917]">
                {retrievedToday}/{settings.dailyLectureGoal}
              </span>
            </div>

            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-semibold text-[#1C1917] flex items-center gap-1">
                {goalReached && (
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-[#0F8A5F] shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>استرجاع اليوم</span>
              </div>
              <p className="text-[11px] text-[#78716C] whitespace-nowrap">
                {goalReached
                  ? 'اكتمل هدف اليوم وسُجّلت العادة'
                  : `تبقّى ${Math.max(0, settings.dailyLectureGoal - retrievedToday)} لبلوغ هدفك اليومي`}
              </p>
            </div>
          </div>
        </div>

        {/* Bottom Row: Countdown & Calm Queue Summary on Right + Action Buttons on Left */}
        <div className="pt-4 border-t border-[#1C1917]/[0.06] flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#1C1917] font-semibold hover:text-[#A68460] transition-colors cursor-pointer"
            >
              <CalendarClock className="w-4 h-4 text-[#A68460] shrink-0" aria-hidden="true" />
              <span>
                {daysUntilExam > 0 ? (
                  <>
                    متبقي <span className="font-mono tabular-nums">{daysUntilExam}</span> يوماً
                    على اختبار SMLE
                  </>
                ) : (
                  'موعد اختبار SMLE اليوم'
                )}
              </span>
              <span className="text-[#78716C] font-normal">
                · {formatArabicShortDate(settings.examDate)} {settings.examDate.slice(0, 4)}
              </span>
            </button>

            {lectures.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs tabular-nums">
                {bandCounts.critical > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[#C83E2B] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#C83E2B]" aria-hidden="true" />
                    <span>تحتاج استرجاعاً: {bandCounts.critical}</span>
                  </span>
                )}
                {bandCounts.fading > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[#B46910] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#C67A1E]" aria-hidden="true" />
                    <span>تقترب من التلاشي: {bandCounts.fading}</span>
                  </span>
                )}
                {bandCounts.fresh > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[#0F8A5F] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0F8A5F]" aria-hidden="true" />
                    <span>راسخة: {bandCounts.fresh}</span>
                  </span>
                )}
                {bandCounts.new > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[#3B729E] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#3B729E]" aria-hidden="true" />
                    <span>جديدة: {bandCounts.new}</span>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openSingleAdd}
              data-testid="smle-add-lecture-btn"
              className="h-10 px-4 rounded-full bg-[#1C1917] text-[#F6F3EE] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-[#292524] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>إضافة محاضرة</span>
            </button>

            <button
              type="button"
              onClick={openBulkAdd}
              data-testid="smle-bulk-add-btn"
              className="h-10 px-3.5 rounded-full bg-white border border-[#1C1917]/12 text-[#1C1917] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#FAF8F4] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-[#A68460]" aria-hidden="true" />
              <span>إضافة مجمّعة</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              data-testid="smle-settings-btn"
              aria-label="إعدادات SMLE و FSRS"
              className="h-10 w-10 rounded-full bg-white border border-[#1C1917]/12 text-[#57534E] hover:text-[#1C1917] hover:bg-[#FAF8F4] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* Companion Anki Desktop Bridge & Daily Cards Summary */}
      <AnkiDailyCard
        config={ankiConfig}
        snapshot={ankiSnapshot}
        onStartReview={onOpenAnkiReview}
        onOpenBridgeSettings={onOpenAnkiSettings}
        onSyncNow={onSyncAnkiNow}
      />

      {/* Specialty Filter Underline Bar + Search */}
      <section>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 lg:gap-4 lg:border-b lg:border-[#1C1917]/[0.09]">
          <div
            role="tablist"
            aria-label="تصفية حسب التخصص"
            className="flex items-center gap-5 overflow-x-auto no-scrollbar border-b border-[#1C1917]/[0.09] lg:border-b-0 lg:-mb-px"
          >
            {specialtyTabs.map((tab) => {
              const active = selectedSpecialty === tab.name;
              return (
                <button
                  key={tab.name}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedSpecialty(tab.name)}
                  className={`relative py-3 text-xs sm:text-sm whitespace-nowrap shrink-0 inline-flex items-baseline gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'text-[#1C1917] font-semibold'
                      : 'text-[#78716C] hover:text-[#1C1917]'
                  }`}
                >
                  <span dir="auto">{tab.label}</span>
                  <span className="font-mono text-xs text-[#A8A29E] tabular-nums">{tab.count}</span>
                  {active && (
                    <span
                      className="absolute bottom-0 inset-x-0 h-[2px] bg-[#1C1917]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="pb-1 lg:pb-2 shrink-0">
            <div className="relative w-full lg:w-60 flex items-center">
              <Search
                className="w-3.5 h-3.5 text-[#A8A29E] absolute right-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                inputMode="search"
                data-testid="smle-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن محاضرة أو تخصص..."
                aria-label="ابحث عن محاضرة"
                className="w-full h-9 pr-8 pl-7 rounded-xl appearance-none bg-white/85 border border-[#1C1917]/[0.08] text-xs leading-normal text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:bg-white focus:border-[#1C1917]/25 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  className="absolute left-2 text-[#A8A29E] hover:text-[#1C1917] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Anti-Backlog Priority Queue Cards */}
      {filteredQueue.length === 0 ? (
        <div className="card-editorial rounded-2xl p-10 text-center space-y-3">
          <h2 className="font-display text-lg font-bold text-[#1C1917]">
            {lectures.length === 0
              ? 'أضف أول محاضرة طبية لبدء خطة الـ SMLE'
              : 'لا توجد محاضرات مطابقة للبحث أو التخصص'}
          </h2>
          <p className="text-sm text-[#78716C] max-w-md mx-auto">
            {lectures.length === 0
              ? 'أضف محاضراتك واحدة تلو الأخرى أو ألصق قائمة كاملة دفعة واحدة، وسيرتبها نظام FSRS تلقائياً حسب أولوية الاسترجاع دون أي تراكم مقلق.'
              : 'جرّب تغيير التخصص المختار أو مسح البحث لعرض كامل طابور الاسترجاع.'}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            {lectures.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedSpecialty('ALL');
                  setSearchQuery('');
                }}
                className="h-10 px-4 rounded-full border border-[#1C1917]/15 text-sm font-medium text-[#1C1917] hover:bg-white transition-colors cursor-pointer"
              >
                عرض كل المحاضرات
              </button>
            )}
            <button
              type="button"
              onClick={openSingleAdd}
              className="h-10 px-5 rounded-full bg-[#1C1917] text-white text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-[#292524] transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>إضافة محاضرة</span>
            </button>
            <button
              type="button"
              onClick={openBulkAdd}
              className="h-10 px-4 rounded-full bg-white border border-[#1C1917]/12 text-sm font-medium text-[#1C1917] inline-flex items-center gap-1.5 hover:bg-[#FAF8F4] transition-colors cursor-pointer"
            >
              <Layers className="w-4 h-4 text-[#A68460]" aria-hidden="true" />
              <span>إضافة مجمّعة</span>
            </button>
          </div>
        </div>
      ) : (
        <div
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
          data-testid="smle-priority-queue"
        >
          {filteredQueue.map(({ lecture, retrievabilityPct, decayBand, daysSinceLastReview }) => {
            const visual = DECAY_VISUAL[decayBand];
            const reviewedToday =
              lecture.fsrs.last_review === todayKey ||
              lecture.reviewHistory.some((r) => r.date === todayKey);
            const safeLink = isSafeResourceLink(lecture.resourceLink);

            return (
              <article
                key={lecture.id}
                data-testid={`smle-card-${lecture.id}`}
                data-decay-band={decayBand}
                className="card-editorial rounded-2xl p-5 flex flex-col justify-between gap-4 animate-card-reveal"
              >
                {/* Card Top: Paired Meta Row (Specialty + Compact Retrievability Chip) over Full-Width Title */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5 text-xs font-semibold text-[#A68460]">
                      <span dir="auto" className="truncate">
                        {lecture.specialty}
                      </span>
                      {safeLink && (
                        <a
                          href={lecture.resourceLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`فتح مصدر ${lecture.title}`}
                          title="فتح المصدر المرجعي"
                          className="text-[#3B729E] hover:text-[#1C1917] transition-colors shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>

                    {/* Compact Single-Line Tactile Retrievability Chip (Touch/iPad-first) */}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedInfoId((prev) => (prev === lecture.id ? null : lecture.id))
                      }
                      aria-expanded={expandedInfoId === lecture.id}
                      aria-label={
                        retrievabilityPct === null
                          ? 'عرض تفاصيل حالة المحاضرة الجديدة'
                          : `عرض تفاصيل تذكّر المحاضرة (${retrievabilityPct}%)`
                      }
                      style={{
                        backgroundColor: visual.chipBg,
                        borderColor: visual.chipBorder,
                        color: visual.color,
                      }}
                      className="shrink-0 min-h-[30px] px-2.5 py-1 rounded-lg border inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap"
                    >
                      {retrievabilityPct === null ? (
                        <>
                          <span className="font-mono text-[11px] font-bold uppercase tracking-wide leading-none">
                            New
                          </span>
                          <span className="opacity-45 leading-none" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] font-semibold leading-none">
                            {visual.labelAr}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="font-mono text-xs font-bold tabular-nums leading-none">
                            {retrievabilityPct}%
                          </span>
                          <span className="opacity-45 leading-none" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] font-medium leading-none">
                            {visual.labelAr}
                          </span>
                        </>
                      )}
                      {expandedInfoId === lecture.id ? (
                        <ChevronUp className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <h2
                    dir="auto"
                    className="font-display text-[16px] font-bold text-[#1C1917] leading-snug break-words text-start"
                  >
                    {lecture.title}
                  </h2>
                </div>

                {/* Slim Color-Coded Decay Bar + Clean Human-Readable Metadata Line */}
                <div className="space-y-2.5">
                  <div
                    className="h-1.5 w-full bg-[#EFEAE2] rounded-full overflow-hidden"
                    aria-hidden="true"
                  >
                    <div
                      className="h-full rounded-full transition-all duration-500 ease-out"
                      style={{
                        width: retrievabilityPct === null ? '14%' : `${Math.max(4, retrievabilityPct)}%`,
                        backgroundColor: visual.barColor,
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#78716C] tabular-nums">
                    <span>{formatLastReviewedArabic(daysSinceLastReview)}</span>
                    <span className="text-[#D4CBC0]" aria-hidden="true">
                      ·
                    </span>
                    {lecture.fsrs.stability > 0 ? (
                      <span>{formatNextReviewRelativeArabic(lecture.fsrs.due, todayKey)}</span>
                    ) : (
                      <span>جاهزة للاسترجاع الأول</span>
                    )}
                    {lecture.fsrs.reps > 0 && (
                      <>
                        <span className="text-[#D4CBC0]" aria-hidden="true">
                          ·
                        </span>
                        <span>{formatReviewCount(lecture.fsrs.reps)}</span>
                      </>
                    )}
                    {lectureAnkiMap[lecture.id] && lectureAnkiMap[lecture.id].dueCount > 0 && (
                      <>
                        <span className="text-[#D4CBC0]" aria-hidden="true">
                          ·
                        </span>
                        <button
                          type="button"
                          onClick={onOpenAnkiReview}
                          className="text-[#A68460] hover:text-[#1C1917] font-medium transition-colors cursor-pointer"
                        >
                          أنكي: {lectureAnkiMap[lecture.id].dueCount} مستحقة
                          {lectureAnkiMap[lecture.id].lapseCount > 0
                            ? ` · ${lectureAnkiMap[lecture.id].lapseCount} تعثرات`
                            : ''}
                        </button>
                      </>
                    )}
                  </div>

                  {/* Tap-to-Expand Memory Details Panel (Built for iPad / Touch) */}
                  {expandedInfoId === lecture.id && (
                    <div className="rounded-xl bg-[#FAF8F4] border border-[#1C1917]/[0.07] px-3.5 py-2.5 text-[11px] text-[#57534E] space-y-1.5 leading-relaxed">
                      {retrievabilityPct === null ? (
                        <p>
                          هذه المحاضرة جديدة ولم تبدأ جدولتها بعد — بعد أول جلسة استرجاع سيحسب
                          النظام تلقائياً موعد مراجعتها القادم.
                        </p>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#78716C]">تقدير تذكّرك للمحاضرة الآن</span>
                            <span
                              className="font-mono font-bold tabular-nums"
                              style={{ color: visual.color }}
                            >
                              {retrievabilityPct}%
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#78716C]">قوة ثبات الذاكرة</span>
                            <span className="font-semibold text-[#1C1917] tabular-nums">
                              {formatArabicStability(lecture.fsrs.stability)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#78716C]">التاريخ المجدول للمراجعة</span>
                            <span className="font-semibold text-[#1C1917] tabular-nums">
                              {formatArabicShortDate(lecture.fsrs.due)}{' '}
                              {lecture.fsrs.due.slice(0, 4)}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-[#78716C] pt-1 border-t border-[#1C1917]/[0.06]">
                            ثبات الذاكرة يعني عدد الأيام قبل أن ينخفض تذكّرك للمحاضرة من 100% إلى
                            90%.
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Footer: Primary "Retrieve Now" CTA + Quiet Edit */}
                <div className="pt-2 border-t border-[#1C1917]/[0.06] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setRetrievingLecture(lecture)}
                    data-testid={`smle-retrieve-${lecture.id}`}
                    className={`h-9 px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] whitespace-nowrap cursor-pointer ${
                      reviewedToday
                        ? 'bg-[#EBF7F2] text-[#0B6B49] hover:bg-[#DCF1E8]'
                        : 'bg-[#1C1917] text-[#F6F3EE] hover:bg-[#292524]'
                    }`}
                  >
                    {reviewedToday ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>أُنجزت اليوم · مراجعة</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                        <span>استرجاع الآن</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => openEdit(lecture)}
                    aria-label={`تعديل محاضرة ${lecture.title}`}
                    className="inline-flex items-center gap-1 text-xs text-[#78716C] hover:text-[#1C1917] transition-colors py-1.5 px-2 rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>تعديل</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Two-Step Active Retrieval Modal */}
      <SmleRetrievalModal
        lecture={retrievingLecture}
        settings={settings}
        todayKey={todayKey}
        onClose={() => setRetrievingLecture(null)}
        onSubmitReview={onSubmitReview}
      />

      {/* Add / Bulk Add / Edit Lecture Drawer */}
      <SmleLectureDrawer
        open={drawerOpen}
        initialTab={drawerInitialTab}
        editingLecture={editingLecture}
        todayKey={todayKey}
        existingSpecialties={existingSpecialties}
        onClose={() => setDrawerOpen(false)}
        onSaveSingle={handleSaveSingle}
        onBulkAdd={onBulkAddLectures}
        onResetSchedule={onResetLectureSchedule}
        onDelete={onDeleteLecture}
      />

      {/* Settings & Backup Drawer */}
      <SmleSettingsDrawer
        open={settingsOpen}
        settings={settings}
        todayKey={todayKey}
        hasLinkedHabit={hasLinkedHabit}
        onClose={() => setSettingsOpen(false)}
        onSaveSettings={onUpdateSettings}
        onEnsureLinkedHabit={onEnsureLinkedHabit}
        onExportBackup={onExportBackup}
        onImportBackup={onImportBackup}
      />
    </div>
  );
}
