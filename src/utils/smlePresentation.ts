import { formatLastReviewedArabic, getDecayBand, sortLecturesByPriority } from '../lib/fsrs';
import type { PrioritizedLecture } from '../lib/fsrs';
import { SMLE_SPECIALTIES, type LectureTopic } from '../types/smle';
import { formatDaysCount } from './arabicGrammar';
import { diffDays, formatArabicShortDate } from './habitEngine';

const RETENTION_THEMES = {
  new: { tone: 'info', stateLabel: 'محاضرة جديدة' },
  critical: { tone: 'danger', stateLabel: 'تلاشي عالٍ' },
  fading: { tone: 'warning', stateLabel: 'مستحقة اليوم' },
  fresh: { tone: 'success', stateLabel: 'راسخة' },
} as const;

export function getRetentionTheme(percent: number | null) {
  const band = getDecayBand(percent);
  return { band, ...RETENTION_THEMES[band], label: percent === null ? 'NEW' : `${percent}%` };
}

export function averageRetention(items: readonly PrioritizedLecture[]): number | null {
  const reviewed = items.flatMap(({ retrievabilityPct }) => retrievabilityPct === null ? [] : [retrievabilityPct]);
  return reviewed.length ? Math.round(reviewed.reduce((sum, pct) => sum + pct, 0) / reviewed.length) : null;
}

export function aggregateSmleSpecialties(items: readonly PrioritizedLecture[]) {
  const groups = new Map<string, PrioritizedLecture[]>(SMLE_SPECIALTIES.map(name => [name, []]));
  for (const item of items) {
    const name = item.lecture.specialty;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(item);
  }
  return Array.from(groups, ([name, lectures]) => ({
    name, count: lectures.length, average: averageRetention(lectures),
  }));
}

export function getReviewPips(reps: number): boolean[] {
  const filled = Math.min(5, Math.max(0, Math.trunc(reps)));
  return Array.from({ length: Math.max(3, filled) }, (_, index) => index < filled);
}

export function smleDayDifference(todayKey: string, dateKey: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const date = new Date(`${dateKey}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dateKey) return null;
  const days = diffDays(todayKey, dateKey);
  return Number.isFinite(days) ? days : null;
}

export function formatSmleDue(due: string, todayKey: string): string {
  const days = smleDayDifference(todayKey, due);
  if (days === null) return 'موعد غير محدد';
  if (days < 0) return `متأخرة منذ ${formatDaysCount(-days)}`;
  if (days === 0) return 'موعدها اليوم';
  if (days === 1) return 'موعدها غداً';
  return `بعد ${days === 2 ? 'يومين' : formatDaysCount(days)}`;
}

export function formatSmleLastReviewed(lastReview: string, todayKey: string): string {
  const days = smleDayDifference(todayKey, lastReview);
  if (days !== null && days > 0) return 'آخر مراجعة بتاريخ مستقبلي';
  return formatLastReviewedArabic(days === null ? null : -days);
}

type DueStatus = 'overdue' | 'due' | 'new';
const DUE_ORDER: Record<DueStatus, number> = { overdue: 0, due: 1, new: 2 };

export function selectSmleQueue(lectures: LectureTopic[], todayKey: string) {
  const prioritized = sortLecturesByPriority(lectures, todayKey);
  const due: (PrioritizedLecture & { status: DueStatus })[] = [];
  for (const item of prioritized) {
    const { fsrs, reviewHistory } = item.lecture;
    if (fsrs.last_review === todayKey || reviewHistory.some(review => review.date === todayKey)) continue;
    if (item.decayBand === 'new') {
      due.push({ ...item, status: 'new' });
    } else {
      const days = smleDayDifference(todayKey, fsrs.due);
      if (days !== null && days <= 0) due.push({ ...item, status: days < 0 ? 'overdue' : 'due' });
    }
  }
  due.sort((a, b) => DUE_ORDER[a.status] - DUE_ORDER[b.status]);
  return { prioritized, due };
}

export type SmleStatusFilter = 'all' | 'ready' | 'new' | 'solid';

const GROUPS = [
  { key: 'ready', title: 'جاهزة للاسترجاع اليوم', subtitle: 'مرتّبة من الأكثر تلاشياً' },
  { key: 'new', title: 'محاضرات جديدة', subtitle: 'جاهزة للاسترجاع الأول' },
  { key: 'solid', title: 'محاضرات راسخة', subtitle: 'موعد المراجعة ظاهر في كل صف' },
] as const;

function groupKey({ decayBand }: PrioritizedLecture): Exclude<SmleStatusFilter, 'all'> {
  if (decayBand === 'new') return 'new';
  if (decayBand === 'fresh') return 'solid';
  return 'ready';
}

export function getSmleStatusCounts(items: readonly PrioritizedLecture[]) {
  const counts = { all: items.length, ready: 0, new: 0, solid: 0 };
  for (const item of items) counts[groupKey(item)] += 1;
  return counts;
}

export function filterSmleQueue(
  items: readonly PrioritizedLecture[], status: SmleStatusFilter, specialty: string | null, search: string,
) {
  const query = search.trim().toLowerCase();
  return items.filter(item => {
    const { title, specialty: name, highYieldNotes } = item.lecture;
    return (status === 'all' || status === groupKey(item)) &&
      (specialty === null || specialty === name) &&
      `${title} ${name} ${highYieldNotes}`.toLowerCase().includes(query);
  });
}

export function groupSmleQueue(items: readonly PrioritizedLecture[]) {
  return GROUPS.map(group => ({
    ...group, items: items.filter(item => groupKey(item) === group.key),
  })).filter(group => group.items.length > 0);
}

export function formatExamCountdownParts(todayKey: string, examDate: string) {
  const days = smleDayDifference(todayKey, examDate);
  if (days === null) return { lead: 'موعد اختبار SMLE', dateText: 'غير محدد', days };
  const dateText = `${formatArabicShortDate(examDate)} ${examDate.slice(0, 4)}`;
  if (days === 0) return { lead: 'موعد اختبار SMLE اليوم', dateText, days };
  return {
    lead: days > 0 ? 'متبقي' : 'مضى على موعد الاختبار',
    strongText: formatDaysCount(Math.abs(days)), dateText, days,
  };
}
