import { ExternalLink, Flame, Layers, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { AnkiBridgeConfig, AnkiSyncSnapshot } from '../types/anki';
import { formatLastSyncedArabic } from '../lib/ankiCloze';

interface AnkiDailyCardProps {
  config: AnkiBridgeConfig;
  snapshot: AnkiSyncSnapshot;
  onStartReview: () => void;
  onOpenBridgeSettings: () => void;
  onSyncNow: () => void;
  hideReviewCta?: boolean;
}

export function AnkiDailyCard({
  config,
  snapshot,
  onStartReview,
  onOpenBridgeSettings,
  onSyncNow,
  hideReviewCta = false,
}: AnkiDailyCardProps) {
  const goal = Math.max(1, config.dailyCardGoal);
  const pct = Math.min(100, Math.round((snapshot.reviewedToday / goal) * 100));
  const ringRadius = 24;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - pct / 100);
  const dueTotal = snapshot.dueCards.length;

  return (
    <section
      data-testid="anki-daily-card"
      className="card-editorial rounded-3xl p-5 sm:p-6 space-y-4"
    >
      {/* Top Row: Title on Right + Connection Status Pill on Left */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold text-[#A68460]">مزامنة أنكي التلقائية</p>
          <h2 className="font-display text-lg sm:text-xl font-bold text-[#1C1917] mt-0.5">
            بطاقات اليوم
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenBridgeSettings}
            data-testid="anki-connection-pill"
            className={`min-h-[30px] px-3 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              snapshot.isLiveConnected
                ? 'bg-[#EBF7F2] border-[#0F8A5F]/20 text-[#0F8A5F]'
                : 'bg-[#FAF8F4] border-[#1C1917]/10 text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            {snapshot.isLiveConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
                <span>متصل بالحاسوب</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-[#A68460]" aria-hidden="true" />
                <span>غير متصل · ربط الحاسوب</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onSyncNow}
            disabled={snapshot.status === 'syncing'}
            aria-label="مزامنة أنكي الآن"
            className="w-8 h-8 rounded-lg bg-[#FAF8F4] border border-[#1C1917]/10 text-[#57534E] hover:text-[#1C1917] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${snapshot.status === 'syncing' ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Middle Row: Progress Ring + Numeric Stats + Streak */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {/* Circular Ring */}
          <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
            <svg className="w-16 h-16 -rotate-90" viewBox="0 0 60 60" aria-hidden="true">
              <circle
                cx="30"
                cy="30"
                r={ringRadius}
                fill="none"
                stroke="#EFEAE2"
                strokeWidth="4.5"
              />
              <circle
                cx="30"
                cy="30"
                r={ringRadius}
                fill="none"
                stroke="#0F8A5F"
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray={ringCirc}
                strokeDashoffset={ringOffset}
                className="transition-all duration-500 ease-out"
              />
            </svg>
            <span className="absolute font-mono text-xs font-bold text-[#1C1917] tabular-nums">
              {pct}%
            </span>
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="inline-flex items-baseline gap-1 font-mono tabular-nums" dir="ltr">
                <span className="text-2xl font-bold text-[#1C1917]">{snapshot.reviewedToday}</span>
                <span className="text-sm font-medium text-[#78716C]">/ {goal}</span>
              </span>
              <span className="text-xs text-[#78716C]">بطاقة اليوم</span>
              {dueTotal > 0 && (
                <span className="text-xs text-[#A68460] font-medium tabular-nums">
                  · {dueTotal} مستحقة الآن
                </span>
              )}
            </div>

            {/* Slim Progress Bar */}
            <div className="h-1.5 w-full max-w-xs bg-[#EFEAE2] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0F8A5F] rounded-full transition-all duration-500"
                style={{ width: `${Math.max(pct > 0 ? 4 : 0, pct)}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#78716C]">
              {snapshot.streakDays > 0 && (
                <span className="inline-flex items-center gap-1 text-[#B46910] font-medium tabular-nums">
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>سلسلة {snapshot.streakDays} يوماً</span>
                </span>
              )}
              {snapshot.streakDays > 0 && (
                <span className="text-[#D4CBC0]" aria-hidden="true">
                  ·
                </span>
              )}
              <span>{formatLastSyncedArabic(snapshot.lastSyncedAt)}</span>
            </div>
          </div>
        </div>

        {/* Action Buttons: Review Here + Open AnkiMobile */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!hideReviewCta && (
            <button
              type="button"
              onClick={onStartReview}
              data-testid="anki-review-here-btn"
              className="h-10 px-5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 hover:bg-[#292524] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-4 h-4" aria-hidden="true" />
              <span>راجع هنا</span>
            </button>
          )}

          <a
            href="anki://"
            className="h-10 px-4 rounded-full bg-white border border-[#1C1917]/12 text-[#1C1917] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#FAF8F4] active:scale-[0.98] transition-all whitespace-nowrap"
          >
            <span>فتح AnkiMobile</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#78716C]" aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
