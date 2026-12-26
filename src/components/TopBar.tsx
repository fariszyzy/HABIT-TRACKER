import { Focus, Monitor, Moon, Plus, Sun } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import { ResolvedTheme, ThemePreference } from '../hooks/useThemeMode';

export type AppView = 'habits' | 'smle' | 'anki' | 'timeline' | 'settings';

interface TopBarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onOpenNewHabit: () => void;
  ankiDueCount?: number;
  theme: ResolvedTheme;
  themePreference?: ThemePreference;
  onSelectTheme?: (preference: ThemePreference) => void;
  onToggleTheme?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'habits', label: 'العادات' },
  { id: 'smle', label: 'مراجعة SMLE' },
  { id: 'anki', label: 'أنكي' },
  { id: 'timeline', label: 'الخط الزمني' },
  { id: 'settings', label: 'الإعدادات' },
];

const THEME_OPTIONS: { id: ThemePreference; label: string; ariaLabel: string; Icon: typeof Sun }[] = [
  { id: 'light', label: 'فاتح', ariaLabel: 'المظهر الفاتح', Icon: Sun },
  { id: 'dark', label: 'داكن', ariaLabel: 'المظهر الداكن', Icon: Moon },
  { id: 'system', label: 'النظام', ariaLabel: 'اتّباع مظهر النظام', Icon: Monitor },
];

export function TopBar({
  activeView,
  onSelectView,
  onOpenNewHabit,
  ankiDueCount = 0,
  theme,
  themePreference,
  onSelectTheme,
  onToggleTheme,
  focusMode = false,
  onToggleFocusMode,
}: TopBarProps) {
  if (focusMode) return null;

  const activePreference: ThemePreference = themePreference ?? theme;

  const handleSelectPreference = (next: ThemePreference) => {
    if (onSelectTheme) {
      onSelectTheme(next);
      return;
    }
    if (onToggleTheme && next !== theme && next !== 'system') {
      onToggleTheme();
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-[#F6F3EE]/90 backdrop-blur-md border-b border-[#1C1917]/[0.06]">
      <div className="max-w-[1160px] mx-auto px-3 sm:px-4 lg:px-8 h-16 flex items-center justify-between gap-2 lg:gap-4 min-w-0">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectView('habits')}
          className="flex items-center gap-2 lg:gap-2.5 text-[#1C1917] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C1917] rounded-lg cursor-pointer"
        >
          <span
            className="w-8 h-8 rounded-[10px] bg-[#1C1917] text-[#F6F3EE] flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M3 8.5L6.3 11.7L13 4.5"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="font-display text-base lg:text-lg font-bold tracking-tight">إيقاع</span>
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          aria-label="التنقل الرئيسي"
          className="hidden md:flex items-center gap-3 lg:gap-6 text-[13px] lg:text-sm font-medium min-w-0"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-2 whitespace-nowrap shrink-0 inline-flex items-center gap-1 lg:gap-1.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C1917] ${
                  isActive
                    ? 'text-[#1C1917] font-semibold'
                    : 'text-[#78716C] hover:text-[#1C1917]'
                }`}
              >
                <span>{item.label}</span>
                {item.id === 'anki' && ankiDueCount > 0 && (
                  <span
                    data-testid="topbar-anki-due-badge"
                    className="rounded-full bg-[var(--anki-surface,#FFFFFF)] border border-[var(--anki-border,#E7E1D6)] px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold text-[var(--anki-text-muted,#6E6A61)] tabular-nums"
                  >
                    {ankiDueCount}
                  </span>
                )}
                {isActive && (
                  <span
                    className="absolute bottom-0 inset-x-0 h-[2px] bg-[#1C1917]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Focus Mode Toggle + 3-Way Theme Switch + Install Prompt + Primary Action */}
        <div className="flex items-center gap-1.5 lg:gap-2 shrink-0 min-w-0">
          {onToggleFocusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              data-testid="topbar-focus-toggle"
              aria-pressed={focusMode}
              aria-label="وضع التركيز"
              title="وضع التركيز"
              className="h-9 w-9 xl:w-auto xl:px-3 rounded-full border text-[11px] lg:text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors shrink-0 cursor-pointer bg-[var(--anki-surface,#FFFFFF)] border-[var(--anki-border,#E7E1D6)] text-[var(--anki-text-muted,#6E6A61)] hover:text-[var(--anki-text,#1C1B18)]"
            >
              <Focus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">وضع التركيز</span>
            </button>
          )}

          <div
            role="group"
            aria-label="المظهر"
            data-testid="topbar-theme-switch"
            className="theme-seg inline-flex items-center shrink-0"
          >
            {THEME_OPTIONS.map(({ id, label, ariaLabel, Icon }) => {
              const pressed = activePreference === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`topbar-theme-${id}`}
                  aria-pressed={pressed}
                  aria-label={ariaLabel}
                  title={label}
                  onClick={() => handleSelectPreference(id)}
                  className="theme-seg-btn inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden lg:inline">{label}</span>
                </button>
              );
            })}
          </div>

          <PWAInstallButton variant="compact" />
          <button
            type="button"
            onClick={onOpenNewHabit}
            aria-label="إضافة عادة جديدة"
            className="h-9 lg:h-10 w-9 lg:w-auto px-0 lg:px-4 rounded-full bg-[#1C1917] text-[#F6F3EE] text-[13px] lg:text-sm font-medium inline-flex items-center justify-center gap-1.5 lg:gap-2 hover:bg-[#292524] active:scale-[0.97] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C1917]"
          >
            <Plus className="w-4 h-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
            <span className="hidden lg:inline">عادة جديدة</span>
          </button>
        </div>
      </div>

      {/* Mobile Navigation Row (compact, within 15% mobile sticky cap) */}
      <nav
        aria-label="التنقل للجوال"
        className="md:hidden border-t border-[#1C1917]/[0.05] px-2 flex items-center justify-around h-11 overflow-x-auto no-scrollbar"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-full px-2 text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors ${
                isActive ? 'text-[#1C1917] font-semibold' : 'text-[#78716C]'
              }`}
            >
              <span>{item.label}</span>
              {item.id === 'anki' && ankiDueCount > 0 && (
                <span className="rounded-full bg-[var(--anki-surface,#FFFFFF)] border border-[var(--anki-border,#E7E1D6)] px-1.5 py-0.5 font-mono text-[9px] leading-none font-semibold text-[var(--anki-text-muted,#6E6A61)] tabular-nums">
                  {ankiDueCount}
                </span>
              )}
              {isActive && (
                <span
                  className="absolute bottom-0 inset-x-1 h-[2px] bg-[#1C1917]"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
