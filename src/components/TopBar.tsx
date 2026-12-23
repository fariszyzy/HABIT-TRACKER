import { Moon, Plus, Sun } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import { ThemeMode } from '../hooks/useThemeMode';

export type AppView = 'habits' | 'smle' | 'anki' | 'timeline' | 'sync';

interface TopBarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onOpenNewHabit: () => void;
  ankiDueCount?: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'habits', label: 'العادات' },
  { id: 'smle', label: 'مراجعة SMLE' },
  { id: 'anki', label: 'أنكي' },
  { id: 'timeline', label: 'الخط الزمني' },
  { id: 'sync', label: 'المزامنة' },
];

export function TopBar({
  activeView,
  onSelectView,
  onOpenNewHabit,
  ankiDueCount = 0,
  theme,
  onToggleTheme,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-[#F6F3EE]/90 backdrop-blur-md border-b border-[#1C1917]/[0.06]">
      <div className="max-w-[1160px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4 sm:gap-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectView('habits')}
          className="flex items-center gap-2.5 text-[#1C1917] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C1917] rounded-lg cursor-pointer"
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
          <span className="font-display text-lg font-bold tracking-tight">إيقاع</span>
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          aria-label="التنقل الرئيسي"
          className="hidden md:flex items-center gap-6 lg:gap-7 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-2 whitespace-nowrap shrink-0 inline-flex items-baseline gap-1.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C1917] ${
                  isActive
                    ? 'text-[#1C1917] font-semibold'
                    : 'text-[#78716C] hover:text-[#1C1917]'
                }`}
              >
                <span>{item.label}</span>
                {item.id === 'anki' && ankiDueCount > 0 && (
                  <span className="font-mono text-[11px] text-[#A68460] tabular-nums">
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

        {/* Zone 3: Theme Toggle + Install Prompt + Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            data-testid="topbar-theme-toggle"
            aria-label={theme === 'dark' ? 'التبديل للوضع النهاري' : 'التبديل للوضع الليلي الهادئ'}
            className="w-9 h-9 rounded-full bg-white border border-[#1C1917]/12 text-[#57534E] hover:text-[#1C1917] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#A68460]" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          <PWAInstallButton variant="compact" />
          <button
            type="button"
            onClick={onOpenNewHabit}
            aria-label="إضافة عادة جديدة"
            className="h-10 px-4 sm:px-4.5 rounded-full bg-[#1C1917] text-[#F6F3EE] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#292524] active:scale-[0.97] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C1917]"
          >
            <Plus className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
            <span className="hidden sm:inline">عادة جديدة</span>
          </button>
        </div>
      </div>

      {/* Mobile Navigation Row (compact, within 15% mobile sticky cap) */}
      <nav
        aria-label="التنقل للجوال"
        className="md:hidden border-t border-[#1C1917]/[0.05] px-3 flex items-center justify-around h-11 overflow-x-auto no-scrollbar"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative h-full px-2.5 text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors ${
                isActive ? 'text-[#1C1917] font-semibold' : 'text-[#78716C]'
              }`}
            >
              <span>{item.label}</span>
              {item.id === 'anki' && ankiDueCount > 0 && (
                <span className="font-mono text-[10px] text-[#A68460] tabular-nums">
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
