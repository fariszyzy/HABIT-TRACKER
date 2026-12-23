import { ArchiveRestore, CheckCircle2, Pencil, Trash2 } from 'lucide-react';
import { Habit, HabitExcusesMap, HabitLogsMap } from '../types/habit';
import {
  formatHabitsCount,
  formatLoggedAchievements,
  formatRemainingDays,
  formatStartsInDays,
} from '../utils/arabicGrammar';
import {
  computeHabitDurationProgress,
  describeHabitCadence,
  formatArabicShortDate,
} from '../utils/habitEngine';
import { resolveHabitIcon } from '../utils/habitIcons';
import { MonthlyInsightsSection } from './MonthlyInsightsSection';

interface TimelineViewProps {
  habits: Habit[];
  archivedHabits: Habit[];
  logs: HabitLogsMap;
  excuses: HabitExcusesMap;
  todayKey: string;
  onEdit: (habit: Habit) => void;
  onRestoreArchived: (habitId: string) => void;
  onDeleteArchived: (habitId: string) => void;
  onInspectDay: (dateKey: string) => void;
  onOpenNewHabit: () => void;
}

export function TimelineView({
  habits,
  archivedHabits,
  logs,
  excuses,
  todayKey,
  onEdit,
  onRestoreArchived,
  onDeleteArchived,
  onInspectDay,
  onOpenNewHabit,
}: TimelineViewProps) {
  const visible = habits.filter((h) => !h.archived);

  const enriched = visible.map((habit) => ({
    habit,
    progress: computeHabitDurationProgress(habit, logs, todayKey, excuses),
  }));

  const activeTimed = enriched.filter(
    ({ habit, progress }) => progress.state === 'active' && Boolean(habit.endDate)
  );
  const upcomingProjects = enriched.filter(({ progress }) => progress.state === 'upcoming');
  const ongoingInfinite = enriched.filter(
    ({ habit, progress }) => progress.state === 'active' && !habit.endDate
  );
  const completedTimed = enriched.filter(({ progress }) => progress.state === 'completed');

  return (
    <div className="py-8 sm:py-10 space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="font-display text-3xl sm:text-[40px] font-bold leading-tight text-[#1C1917] [text-wrap:balance]">
            <span className="text-[#A68460] tabular-nums">{formatHabitsCount(visible.length)}</span>{' '}
            <span>على الخط الزمني</span>
          </h1>
          <p className="text-sm text-[#78716C]">
            نظرة شهرية على التزامك، تحديات مؤقتة، مشاريع مستقبلية، وأرشيف عاداتك السابقة.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenNewHabit}
          className="h-10 px-5 rounded-full bg-[#1C1917] text-white text-sm font-medium hover:bg-[#292524] transition-colors self-start sm:self-end cursor-pointer whitespace-nowrap shrink-0"
        >
          جدولة عادة أو مشروع
        </button>
      </div>

      {/* Monthly Heatmap & Streak Analytics */}
      <MonthlyInsightsSection
        habits={visible}
        logs={logs}
        excuses={excuses}
        todayKey={todayKey}
        onInspectDay={onInspectDay}
      />

      {/* Section 1: Active Time-Bounded Habits */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between border-b border-[#1C1917]/[0.08] pb-2.5">
          <h2 className="font-display text-base font-bold text-[#1C1917]">
            عادات مؤقتة نشطة الآن ({activeTimed.length})
          </h2>
          <span className="text-xs text-[#78716C]">تحديات الأسبوع والشهر والمشاريع الجارية</span>
        </div>

        {activeTimed.length === 0 ? (
          <p className="text-sm text-[#78716C] py-3">
            لا توجد عادات بمدة محددة نشطة حالياً. يمكنك إنشاء تحدٍ لأسبوع أو شهر من زر «عادة جديدة».
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {activeTimed.map(({ habit, progress }) => {
              const Icon = resolveHabitIcon(habit.icon, habit.habitType);
              const durationElapsedPct =
                progress.totalDurationDays && progress.totalDurationDays > 0
                  ? Math.min(
                      100,
                      Math.round((progress.elapsedDurationDays / progress.totalDurationDays) * 100)
                    )
                  : 0;

              return (
                <article
                  key={habit.id}
                  className="card-editorial rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${habit.color}18`, color: habit.color }}
                        aria-hidden="true"
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-display text-[15px] font-bold text-[#1C1917] truncate">
                          {habit.title}
                        </h3>
                        <p className="text-xs text-[#78716C] mt-0.5 truncate">
                          {habit.habitType === 'quit' ? 'قطع عادة · ' : ''}
                          {describeHabitCadence(habit)}
                        </p>
                      </div>
                    </div>

                    <span className="font-mono text-sm font-semibold tabular-nums text-[#1C1917] shrink-0">
                      {progress.overallPercentage !== null ? `${progress.overallPercentage}%` : '—'}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <div className="h-[3.5px] w-full bg-[#EFEAE2] rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${progress.overallPercentage ?? durationElapsedPct}%`,
                          backgroundColor: habit.color,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#78716C] tabular-nums">
                      <span>
                        {formatArabicShortDate(habit.startDate)} – {formatArabicShortDate(habit.endDate)}
                      </span>
                      <span className="text-[#1C1917] font-medium">
                        {formatRemainingDays(progress.daysRemaining ?? 0)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-[#78716C] pt-1 border-t border-[#1C1917]/[0.05]">
                    <span className="tabular-nums">
                      منجز {progress.completedSoFar} من {progress.scheduledSoFar} حتى اليوم
                    </span>
                    <button
                      type="button"
                      onClick={() => onEdit(habit)}
                      className="inline-flex items-center gap-1 hover:text-[#1C1917] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>تعديل</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Upcoming Scheduled Projects */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between border-b border-[#1C1917]/[0.08] pb-2.5">
          <h2 className="font-display text-base font-bold text-[#1C1917]">
            مشاريع وعادات قادمة ({upcomingProjects.length})
          </h2>
          <span className="text-xs text-[#78716C]">
            تظهر تلقائياً في الأسبوع عند حلول موعد بدايتها
          </span>
        </div>

        {upcomingProjects.length === 0 ? (
          <p className="text-sm text-[#78716C] py-3">
            لا توجد مشاريع قادمة مجدولة. يمكنك جدولة عادة لمشروع يبدأ بعد شهر أو في أي تاريخ مستقبلي.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {upcomingProjects.map(({ habit, progress }) => {
              const Icon = resolveHabitIcon(habit.icon, habit.habitType);
              return (
                <article
                  key={habit.id}
                  className="card-editorial rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${habit.color}18`, color: habit.color }}
                        aria-hidden="true"
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-display text-[15px] font-bold text-[#1C1917] truncate">
                          {habit.title}
                        </h3>
                        <p className="text-xs text-[#78716C] mt-0.5 truncate">
                          {habit.note || describeHabitCadence(habit)}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-2 border-t border-[#1C1917]/[0.06]">
                    <span className="font-medium text-[#A68460] tabular-nums">
                      {formatStartsInDays(progress.daysUntilStart)} ·{' '}
                      {formatArabicShortDate(habit.startDate)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onEdit(habit)}
                      className="inline-flex items-center gap-1 text-[#78716C] hover:text-[#1C1917] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>تعديل</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Ongoing Infinite Habits */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between border-b border-[#1C1917]/[0.08] pb-2.5">
          <h2 className="font-display text-base font-bold text-[#1C1917]">
            عادات مستمرة بلا نهاية ({ongoingInfinite.length})
          </h2>
          <span className="text-xs text-[#78716C]">تتكرر معك تلقائياً في كل الأسابيع</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {ongoingInfinite.map(({ habit, progress }) => {
            const Icon = resolveHabitIcon(habit.icon, habit.habitType);
            return (
              <article
                key={habit.id}
                className="card-editorial rounded-2xl p-5 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${habit.color}18`, color: habit.color }}
                      aria-hidden="true"
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-[15px] font-bold text-[#1C1917] truncate">
                        {habit.title}
                      </h3>
                      <p className="text-xs text-[#78716C] mt-0.5 truncate">
                        {habit.habitType === 'quit' ? 'قطع عادة · ' : ''}
                        {describeHabitCadence(habit)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEdit(habit)}
                    aria-label={`تعديل عادة ${habit.title}`}
                    className="text-[#78716C] hover:text-[#1C1917] p-1.5 rounded-lg cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center justify-between text-xs text-[#78716C] pt-1">
                  <span>منذ {formatArabicShortDate(habit.startDate)}</span>
                  <span className="tabular-nums font-medium text-[#57534E]">
                    {formatLoggedAchievements(progress.completedSoFar)}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Section 4: Completed Past Sprints */}
      {completedTimed.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between border-b border-[#1C1917]/[0.08] pb-2.5">
            <h2 className="font-display text-base font-bold text-[#1C1917]">
              عادات ومشاريع منتهية ({completedTimed.length})
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {completedTimed.map(({ habit, progress }) => (
              <article
                key={habit.id}
                className="bg-white/80 rounded-2xl border border-[#1C1917]/[0.06] p-5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CheckCircle2 className="w-5 h-5 text-[#0F8A5F] shrink-0" />
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-bold text-[#1C1917] truncate">
                      {habit.title}
                    </h3>
                    <p className="text-xs text-[#78716C] mt-0.5">
                      انتهت في {formatArabicShortDate(habit.endDate)}
                    </p>
                  </div>
                </div>
                <span className="font-mono text-sm font-semibold text-[#0F8A5F] tabular-nums shrink-0">
                  {progress.overallPercentage !== null ? `${progress.overallPercentage}%` : '—'}
                </span>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Section 5: Archived Habits (Preserves history without cluttering main view) */}
      {archivedHabits.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between border-b border-[#1C1917]/[0.08] pb-2.5">
            <h2 className="font-display text-base font-bold text-[#78716C]">
              الأرشيف ({archivedHabits.length})
            </h2>
            <span className="text-xs text-[#A8A29E]">
              سجلات محفوظة لا تظهر في أسبوعك الحالي
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {archivedHabits.map((habit) => {
              const Icon = resolveHabitIcon(habit.icon, habit.habitType);
              return (
                <article
                  key={habit.id}
                  className="bg-white/75 rounded-2xl border border-[#1C1917]/[0.06] p-4 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 opacity-75"
                      style={{ backgroundColor: `${habit.color}18`, color: habit.color }}
                      aria-hidden="true"
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-display text-sm font-bold text-[#57534E] truncate">
                        {habit.title}
                      </h3>
                      <p className="text-[11px] text-[#A8A29E] truncate">
                        {describeHabitCadence(habit)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onRestoreArchived(habit.id)}
                      aria-label={`استعادة عادة ${habit.title} من الأرشيف`}
                      title="استعادة للنشطة"
                      className="h-8 px-2.5 rounded-lg bg-[#F6F3EE] text-[#1C1917] text-xs font-medium inline-flex items-center gap-1 hover:bg-[#EAE3D8] transition-colors cursor-pointer"
                    >
                      <ArchiveRestore className="w-3.5 h-3.5" />
                      <span>استعادة</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteArchived(habit.id)}
                      aria-label={`حذف عادة ${habit.title} نهائياً`}
                      title="حذف نهائي"
                      className="w-8 h-8 rounded-lg text-[#A8A29E] hover:text-[#C53520] hover:bg-[#FDF0EE] inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
