import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ExternalLink,
  Layers,
  LayoutGrid,
  List,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { DecayBand, LectureFormInput, LectureTopic, SmleSettings } from '../types/smle';
import { LectureAnkiSummary } from '../types/anki';
import {
  formatLastReviewedArabic,
  formatNextReviewRelativeArabic,
  isSafeResourceLink,
  PrioritizedLecture,
  sortLecturesByPriority,
} from '../lib/fsrs';
import { diffDays, formatArabicShortDate } from '../utils/habitEngine';
import { formatDaysCount, formatReviewCount } from '../utils/arabicGrammar';
import { SubmitReviewPayload } from '../hooks/useSmleStore';
import { SmleRetrievalModal } from './SmleRetrievalModal';
import { SmleLectureDrawer } from './SmleLectureDrawer';
import { SmleSettingsDrawer } from './SmleSettingsDrawer';

export type SmleStatusFilter = 'all' | 'ready' | 'new' | 'solid';
export type SmleViewMode = 'list' | 'grid';

export const SMLE_VIEW_MODE_KEY = 'iqa_smle_view_mode_v1';

export interface SmlePriorityGroup {
  key: 'ready' | 'new' | 'solid';
  title: string;
  subtitle: string;
  items: PrioritizedLecture[];
}

export interface SmleStatusCounts {
  all: number;
  ready: number;
  new: number;
  solid: number;
}

export interface SmleViewProps {
  lectures: LectureTopic[];
  settings: SmleSettings;
  todayKey: string;
  retrievedToday: number;
  hasLinkedHabit: boolean;
  smleNotice: string | null;
  lectureAnkiMap: Record<string, LectureAnkiSummary>;
  onOpenAnkiReview: () => void;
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

const BAND_META: Record<
  DecayBand,
  {
    statusClass: 'urgent' | 'fading' | 'new' | 'solid';
    colorVar: string;
    fullLabel: (pct: number | null) => string;
    shortBadge: (pct: number | null) => string;
    ctaLabel: string;
    ctaClass: 'urgent' | 'new' | 'solid';
    showPlayIcon: boolean;
  }
> = {
  critical: {
    statusClass: 'urgent',
    colorVar: 'var(--smle-red)',
    fullLabel: (pct) => `${pct ?? 0}% · تحتاج استرجاعاً`,
    shortBadge: (pct) => `${pct ?? 0}%`,
    ctaLabel: 'استرجاع الآن',
    ctaClass: 'urgent',
    showPlayIcon: true,
  },
  fading: {
    statusClass: 'fading',
    colorVar: 'var(--smle-amber)',
    fullLabel: (pct) => `${pct ?? 0}% · تقترب من التلاشي`,
    shortBadge: (pct) => `${pct ?? 0}%`,
    ctaLabel: 'استرجاع الآن',
    ctaClass: 'urgent',
    showPlayIcon: true,
  },
  new: {
    statusClass: 'new',
    colorVar: 'var(--smle-blue)',
    fullLabel: () => 'NEW · جديدة',
    shortBadge: () => 'NEW',
    ctaLabel: 'ابدأ الاسترجاع',
    ctaClass: 'new',
    showPlayIcon: true,
  },
  fresh: {
    statusClass: 'solid',
    colorVar: 'var(--smle-green)',
    fullLabel: (pct) => `${pct ?? 0}% · راسخة`,
    shortBadge: (pct) => `${pct ?? 0}%`,
    ctaLabel: 'مراجعة مبكرة',
    ctaClass: 'solid',
    showPlayIcon: false,
  },
};

export function resolveInitialViewMode(): SmleViewMode {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(SMLE_VIEW_MODE_KEY);
      if (saved === 'grid' || saved === 'list') return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'list';
}

export function getSmleStatusCounts(items: PrioritizedLecture[]): SmleStatusCounts {
  let ready = 0;
  let newCount = 0;
  let solid = 0;
  for (const item of items) {
    if (item.decayBand === 'critical' || item.decayBand === 'fading') ready += 1;
    else if (item.decayBand === 'new') newCount += 1;
    else solid += 1;
  }
  return { all: items.length, ready, new: newCount, solid };
}

export function filterSmleQueue(
  items: PrioritizedLecture[],
  statusFilter: SmleStatusFilter,
  specialtyFilter: string,
  searchQuery: string
): PrioritizedLecture[] {
  const q = searchQuery.trim().toLowerCase();
  return items.filter(({ lecture, decayBand }) => {
    if (statusFilter === 'ready' && decayBand !== 'critical' && decayBand !== 'fading') {
      return false;
    }
    if (statusFilter === 'new' && decayBand !== 'new') {
      return false;
    }
    if (statusFilter === 'solid' && decayBand !== 'fresh') {
      return false;
    }
    if (specialtyFilter !== 'ALL' && lecture.specialty !== specialtyFilter) {
      return false;
    }
    if (q) {
      const haystack = `${lecture.title} ${lecture.specialty} ${lecture.highYieldNotes}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export function groupSmleQueue(items: PrioritizedLecture[]): SmlePriorityGroup[] {
  const readyItems = items
    .filter((i) => i.decayBand === 'critical' || i.decayBand === 'fading')
    .sort((a, b) => {
      const aPct = a.retrievabilityPct ?? 100;
      const bPct = b.retrievabilityPct ?? 100;
      if (aPct !== bPct) return aPct - bPct;
      const aDays = a.daysSinceLastReview ?? 0;
      const bDays = b.daysSinceLastReview ?? 0;
      if (aDays !== bDays) return bDays - aDays;
      return a.lecture.title.localeCompare(b.lecture.title);
    });

  const newItems = items.filter((i) => i.decayBand === 'new');
  const solidItems = items.filter((i) => i.decayBand === 'fresh');

  const groups: SmlePriorityGroup[] = [
    {
      key: 'ready',
      title: 'جاهزة للاسترجاع اليوم',
      subtitle: 'مرتّبة من الأكثر تلاشياً',
      items: readyItems,
    },
    {
      key: 'new',
      title: 'محاضرات جديدة',
      subtitle: 'جاهزة للاسترجاع الأول',
      items: newItems,
    },
    {
      key: 'solid',
      title: 'راسخة — لا تحتاج مراجعة اليوم',
      subtitle: 'مجدولة لاحقاً',
      items: solidItems,
    },
  ];

  return groups.filter((g) => g.items.length > 0);
}

export function formatExamCountdownParts(
  todayKey: string,
  examDate: string
): { lead: string; strongText?: string; dateText: string } {
  const hasValidDate = /^\d{4}-\d{2}-\d{2}$/.test(examDate);
  const dateText = hasValidDate
    ? `${formatArabicShortDate(examDate)} ${examDate.slice(0, 4)}`
    : examDate || 'غير محدد';

  if (!hasValidDate) {
    return { lead: 'موعد اختبار SMLE', dateText };
  }

  const delta = diffDays(todayKey, examDate);
  if (delta > 0) {
    return {
      lead: 'متبقي',
      strongText: formatDaysCount(delta),
      dateText,
    };
  }
  if (delta === 0) {
    return {
      lead: 'موعد اختبار SMLE اليوم',
      dateText,
    };
  }
  return {
    lead: 'مضى على موعد الاختبار',
    strongText: formatDaysCount(Math.abs(delta)),
    dateText,
  };
}

function buildArabicReviewMeta(item: PrioritizedLecture, todayKey: string): string {
  const parts: string[] = [formatLastReviewedArabic(item.daysSinceLastReview)];
  if (item.decayBand === 'new') {
    parts.push('جاهزة للاسترجاع الأول');
  } else {
    if (item.decayBand === 'fresh' && item.lecture.fsrs.stability > 0) {
      parts.push(formatNextReviewRelativeArabic(item.lecture.fsrs.due, todayKey));
    }
    if (item.lecture.fsrs.reps > 0) {
      parts.push(formatReviewCount(item.lecture.fsrs.reps));
    }
  }
  return parts.join(' · ');
}

export function SmleView({
  lectures,
  settings,
  todayKey,
  retrievedToday,
  hasLinkedHabit,
  smleNotice,
  lectureAnkiMap,
  onOpenAnkiReview,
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
  const [statusFilter, setStatusFilter] = useState<SmleStatusFilter>('all');
  const [selectedSpecialty, setSelectedSpecialty] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<SmleViewMode>(() => resolveInitialViewMode());
  const [retrievingLecture, setRetrievingLecture] = useState<LectureTopic | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerInitialTab, setDrawerInitialTab] = useState<'single' | 'bulk'>('single');
  const [editingLecture, setEditingLecture] = useState<LectureTopic | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(SMLE_VIEW_MODE_KEY, viewMode);
    } catch {
      // ignore storage errors
    }
  }, [viewMode]);

  const prioritizedAll = useMemo(
    () => sortLecturesByPriority(lectures, todayKey),
    [lectures, todayKey]
  );

  const statusCounts = useMemo(
    () => getSmleStatusCounts(prioritizedAll),
    [prioritizedAll]
  );

  const specialtyPills = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of prioritizedAll) {
      counts.set(item.lecture.specialty, (counts.get(item.lecture.specialty) ?? 0) + 1);
    }
    const entries = Array.from(counts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    });
    return entries.map(([name, count]) => ({ name, count }));
  }, [prioritizedAll]);

  const existingSpecialties = useMemo(
    () => Array.from(new Set(lectures.map((l) => l.specialty))),
    [lectures]
  );

  const filteredQueue = useMemo(
    () => filterSmleQueue(prioritizedAll, statusFilter, selectedSpecialty, searchQuery),
    [prioritizedAll, statusFilter, selectedSpecialty, searchQuery]
  );

  const priorityGroups = useMemo(
    () => groupSmleQueue(filteredQueue),
    [filteredQueue]
  );

  const goalPct = Math.min(
    100,
    Math.round((retrievedToday / Math.max(1, settings.dailyLectureGoal)) * 100)
  );
  const goalReached = retrievedToday >= settings.dailyLectureGoal;
  const countdown = formatExamCountdownParts(todayKey, settings.examDate);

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

  const resetFilters = () => {
    setStatusFilter('all');
    setSelectedSpecialty('ALL');
    setSearchQuery('');
  };

  const renderLinkAndAnkiMeta = (lecture: LectureTopic) => {
    const safeLink = isSafeResourceLink(lecture.resourceLink);
    const ankiMeta = lectureAnkiMap[lecture.id];
    const hasAnkiDue = Boolean(ankiMeta && ankiMeta.dueCount > 0);
    if (!safeLink && !hasAnkiDue) return null;

    return (
      <>
        {safeLink && (
          <a
            href={lecture.resourceLink}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`فتح مصدر ${lecture.title}`}
            title="فتح المصدر المرجعي"
            className="smle-meta-link"
          >
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
            <span>مصدر</span>
          </a>
        )}
        {hasAnkiDue && ankiMeta && (
          <button
            type="button"
            onClick={onOpenAnkiReview}
            className="smle-meta-anki tabular-nums"
          >
            أنكي: {ankiMeta.dueCount} مستحقة
            {ankiMeta.lapseCount > 0 ? ` · ${ankiMeta.lapseCount} تعثرات` : ''}
          </button>
        )}
      </>
    );
  };

  const renderListRow = (item: PrioritizedLecture) => {
    const { lecture, retrievabilityPct, decayBand } = item;
    const meta = BAND_META[decayBand];
    const arabicMeta = buildArabicReviewMeta(item, todayKey);
    const barWidth = retrievabilityPct === null ? 100 : Math.max(4, retrievabilityPct);

    return (
      <article
        key={lecture.id}
        data-testid={`smle-card-${lecture.id}`}
        data-decay-band={decayBand}
        className={`smle-l-row s-${meta.statusClass}`}
      >
        {/* Col 1 (RTL right): Retrievability pill + LTR mini bar */}
        <div className="smle-l-status">
          <span className={`smle-ret-badge ${meta.statusClass}`}>
            {meta.shortBadge(retrievabilityPct)}
          </span>
          <div className="smle-mini-bar" aria-hidden="true">
            <span
              style={{
                width: `${barWidth}%`,
                backgroundColor: meta.colorVar,
                opacity: retrievabilityPct === null ? 0.35 : 1,
              }}
            />
          </div>
        </div>

        {/* Col 2 (Center): Straight LTR English lecture title + metadata row */}
        <div className="smle-l-main" dir="ltr">
          <h3 className="smle-l-title">{lecture.title}</h3>
          <div className="smle-l-meta">
            <span className="smle-spec-tag">{lecture.specialty}</span>
            <span className="smle-ar-meta" dir="rtl">
              {arabicMeta}
            </span>
            {renderLinkAndAnkiMeta(lecture)}
          </div>
        </div>

        {/* Col 3 (RTL left): Priority-matched CTA + edit icon */}
        <div className="smle-l-actions">
          <button
            type="button"
            onClick={() => setRetrievingLecture(lecture)}
            data-testid={`smle-retrieve-${lecture.id}`}
            className={`smle-cta-start ${meta.ctaClass}`}
          >
            {meta.showPlayIcon && (
              <Play className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
            )}
            <span>{meta.ctaLabel}</span>
          </button>
          <button
            type="button"
            onClick={() => openEdit(lecture)}
            aria-label={`تعديل محاضرة ${lecture.title}`}
            title="تعديل"
            className="smle-edit-icon"
          >
            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </article>
    );
  };

  const renderGridCard = (item: PrioritizedLecture) => {
    const { lecture, retrievabilityPct, decayBand } = item;
    const meta = BAND_META[decayBand];
    const arabicMeta = buildArabicReviewMeta(item, todayKey);
    const barWidth = retrievabilityPct === null ? 100 : Math.max(4, retrievabilityPct);

    return (
      <article
        key={lecture.id}
        data-testid={`smle-card-${lecture.id}`}
        data-decay-band={decayBand}
        className={`smle-g-card s-${meta.statusClass}`}
      >
        <div>
          <div className="smle-g-top" dir="ltr">
            <span className="smle-spec-tag">{lecture.specialty}</span>
            <span className={`smle-ret-badge ${meta.statusClass}`}>
              {meta.fullLabel(retrievabilityPct)}
            </span>
          </div>
          <h3 className="smle-g-title" dir="ltr">
            {lecture.title}
          </h3>
        </div>

        <div>
          <div className="smle-g-bar" aria-hidden="true">
            <span
              style={{
                width: `${barWidth}%`,
                backgroundColor: meta.colorVar,
                opacity: retrievabilityPct === null ? 0.35 : 1,
              }}
            />
          </div>
          <div className="smle-g-meta">
            <span className="smle-ar-meta" dir="rtl">
              {arabicMeta}
            </span>
            {renderLinkAndAnkiMeta(lecture)}
          </div>
          <div className="smle-g-foot">
            <button
              type="button"
              onClick={() => setRetrievingLecture(lecture)}
              data-testid={`smle-retrieve-${lecture.id}`}
              className={`smle-cta-start ${meta.ctaClass}`}
            >
              {meta.showPlayIcon && (
                <Play className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
              )}
              <span>{meta.ctaLabel}</span>
            </button>
            <button
              type="button"
              onClick={() => openEdit(lecture)}
              aria-label={`تعديل محاضرة ${lecture.title}`}
              title="تعديل"
              className="smle-edit-icon"
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="smle-page" data-testid="smle-view">
      {/* Auto-Synced Daily Habit Celebration Notice */}
      {smleNotice && (
        <div role="status" className="smle-notice">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{smleNotice}</span>
          </div>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="إغلاق الإشعار"
            className="smle-notice-close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. Compact Horizontal Hero Header (No bulky hero box, No Anki widget) */}
      <section className="smle-header">
        <div className="smle-title-block">
          <h1 className="smle-page-title">مراجعة SMLE</h1>
          <div className="smle-meta-pills">
            <span
              className={`smle-meta-pill smle-goal-pill${goalReached ? ' smle-goal-pill-done' : ''}`}
              data-testid="smle-daily-progress"
            >
              <span
                className="smle-goal-ring"
                style={{ '--pct': `${goalPct}%` } as React.CSSProperties}
                aria-hidden="true"
              />
              <span>
                استرجاع اليوم{' '}
                <strong className="tabular-nums" dir="ltr">
                  {retrievedToday} / {settings.dailyLectureGoal}
                </strong>
              </span>
            </span>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              data-testid="smle-exam-countdown"
              className="smle-meta-pill"
              title="تعديل تاريخ اختبار SMLE"
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {countdown.lead}
                {countdown.strongText ? (
                  <>
                    {' '}
                    <strong className="tabular-nums">{countdown.strongText}</strong>
                  </>
                ) : null}
                {' · '}
                {countdown.dateText}
              </span>
            </button>
          </div>
        </div>

        <div className="smle-header-actions">
          <button
            type="button"
            onClick={openSingleAdd}
            data-testid="smle-add-lecture-btn"
            className="smle-btn-primary"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>إضافة محاضرة</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            data-testid="smle-settings-btn"
            aria-label="إعدادات SMLE و FSRS"
            className="smle-btn-sec"
          >
            <Settings className="w-4 h-4" aria-hidden="true" />
            <span>الإعدادات</span>
          </button>
        </div>
      </section>

      {/* 2. Unified Two-Tier Actionable Filter & View Bar */}
      <section className="smle-controls-box" aria-label="تصفية وعرض المحاضرات">
        <div className="smle-controls-top">
          <div role="tablist" aria-label="حالة المحاضرات" className="smle-status-tabs">
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'all'}
              data-testid="smle-status-all"
              onClick={() => setStatusFilter('all')}
              className={`smle-stab${statusFilter === 'all' ? ' active' : ''}`}
            >
              <span>الكل</span>
              <span className="smle-stab-cnt">{statusCounts.all}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'ready'}
              data-testid="smle-status-ready"
              onClick={() => setStatusFilter('ready')}
              className={`smle-stab${statusFilter === 'ready' ? ' active' : ''}`}
            >
              <span
                className="smle-stab-dot"
                style={{ backgroundColor: 'var(--smle-red)' }}
                aria-hidden="true"
              />
              <span>جاهزة اليوم</span>
              <span className="smle-stab-cnt">{statusCounts.ready}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'new'}
              data-testid="smle-status-new"
              onClick={() => setStatusFilter('new')}
              className={`smle-stab${statusFilter === 'new' ? ' active' : ''}`}
            >
              <span
                className="smle-stab-dot"
                style={{ backgroundColor: 'var(--smle-blue)' }}
                aria-hidden="true"
              />
              <span>جديدة</span>
              <span className="smle-stab-cnt">{statusCounts.new}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'solid'}
              data-testid="smle-status-solid"
              onClick={() => setStatusFilter('solid')}
              className={`smle-stab${statusFilter === 'solid' ? ' active' : ''}`}
            >
              <span
                className="smle-stab-dot"
                style={{ backgroundColor: 'var(--smle-green)' }}
                aria-hidden="true"
              />
              <span>راسخة</span>
              <span className="smle-stab-cnt">{statusCounts.solid}</span>
            </button>
          </div>

          <div className="smle-search-view-wrap">
            <div className="smle-search-field">
              <Search
                className="w-3.5 h-3.5 absolute right-2.5 pointer-events-none"
                style={{ color: 'var(--smle-text-faint)' }}
                aria-hidden="true"
              />
              <input
                type="text"
                inputMode="search"
                data-testid="smle-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن محاضرة أو تخصص..."
                aria-label="ابحث عن محاضرة أو تخصص"
                className="smle-search-input"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  className="absolute left-2 inline-flex items-center justify-center cursor-pointer"
                  style={{ color: 'var(--smle-text-faint)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="smle-view-seg" role="group" aria-label="طريقة عرض المحاضرات">
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                data-testid="smle-view-list"
                onClick={() => setViewMode('list')}
                className={viewMode === 'list' ? 'active' : ''}
              >
                <List className="w-3.5 h-3.5" aria-hidden="true" />
                <span>قائمة</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'grid'}
                data-testid="smle-view-grid"
                onClick={() => setViewMode('grid')}
                className={viewMode === 'grid' ? 'active' : ''}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                <span>شبكة</span>
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: Specialty Pills */}
        <div className="smle-spec-row" role="group" aria-label="تصفية حسب التخصص">
          <button
            type="button"
            aria-pressed={selectedSpecialty === 'ALL'}
            data-testid="smle-spec-all"
            onClick={() => setSelectedSpecialty('ALL')}
            className={`smle-spec-pill${selectedSpecialty === 'ALL' ? ' active' : ''}`}
          >
            <span>كل التخصصات</span>
            <span className="smle-pill-n">({prioritizedAll.length})</span>
          </button>
          {specialtyPills.map((spec) => {
            const active = selectedSpecialty === spec.name;
            return (
              <button
                key={spec.name}
                type="button"
                aria-pressed={active}
                data-testid={`smle-spec-${spec.name}`}
                onClick={() => setSelectedSpecialty(spec.name)}
                className={`smle-spec-pill${active ? ' active' : ''}`}
              >
                <span dir="auto">{spec.name}</span>
                <span className="smle-pill-n">({spec.count})</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Priority-Grouped Lecture Queue */}
      {priorityGroups.length === 0 ? (
        <div className="smle-empty-box" data-testid="smle-empty-state">
          <h2 className="smle-empty-title">
            {lectures.length === 0
              ? 'أضف أول محاضرة طبية لبدء خطة الـ SMLE'
              : 'لا توجد محاضرات مطابقة للبحث أو التصفية الحالية.'}
          </h2>
          <p className="smle-empty-sub">
            {lectures.length === 0
              ? 'أضف محاضراتك واحدة تلو الأخرى أو ألصق قائمة كاملة دفعة واحدة، وسيرتبها نظام FSRS تلقائياً حسب أولوية الاسترجاع.'
              : 'جرّب تغيير حالة المراجعة أو التخصص أو مسح نص البحث لعرض بقية المحاضرات.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            {lectures.length > 0 ? (
              <button
                type="button"
                data-testid="smle-reset-filters-btn"
                onClick={resetFilters}
                className="smle-btn-sec"
              >
                إعادة ضبط التصفية
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={openSingleAdd}
                  className="smle-btn-primary"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>إضافة محاضرة</span>
                </button>
                <button
                  type="button"
                  onClick={openBulkAdd}
                  className="smle-btn-sec"
                >
                  <Layers className="w-4 h-4" aria-hidden="true" />
                  <span>إضافة مجمّعة</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div data-testid="smle-priority-queue" data-view-mode={viewMode}>
          {priorityGroups.map((group) => (
            <section
              key={group.key}
              data-testid={`smle-group-${group.key}`}
              className="smle-group-block"
            >
              <div className="smle-group-head">
                <h2 className="smle-group-title">
                  <span>{group.title}</span>
                  <span className="smle-group-count">({group.items.length})</span>
                </h2>
                <span className="smle-group-sub">{group.subtitle}</span>
              </div>

              <div className={viewMode === 'list' ? 'smle-lecture-list' : 'smle-lecture-grid'}>
                {group.items.map((item) =>
                  viewMode === 'list' ? renderListRow(item) : renderGridCard(item)
                )}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Two-Step Active Retrieval Modal (Real FSRS flow preserved) */}
      <SmleRetrievalModal
        lecture={retrievingLecture}
        settings={settings}
        todayKey={todayKey}
        onClose={() => setRetrievingLecture(null)}
        onSubmitReview={onSubmitReview}
      />

      {/* Unified Add / Bulk Add / Edit Lecture Drawer */}
      <SmleLectureDrawer
        open={drawerOpen}
        initialTab={drawerInitialTab}
        editingLecture={editingLecture}
        todayKey={todayKey}
        existingSpecialties={existingSpecialties}
        existingTitles={lectures.map((l) => l.title)}
        onClose={() => setDrawerOpen(false)}
        onSaveSingle={handleSaveSingle}
        onBulkAdd={onBulkAddLectures}
        onResetSchedule={onResetLectureSchedule}
        onDelete={onDeleteLecture}
      />

      {/* Improved FSRS Settings & Backup Drawer */}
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
