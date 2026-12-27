import { useEffect, useRef, type ReactNode } from 'react';
import { Check, Focus, Plus, Settings } from 'lucide-react';
import type { ResolvedTheme, ThemePreference } from '../hooks/useThemeMode';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';
import { IconButton } from './ui/IconButton';

export type AppView = 'habits' | 'smle' | 'anki' | 'timeline' | 'settings';

interface TopBarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onOpenNewHabit: () => void;
  ankiDueCount?: number;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  primaryAction?: ReactNode;
  theme?: ResolvedTheme;
  themePreference?: ThemePreference;
  onSelectTheme?: (preference: ThemePreference) => void;
  onToggleTheme?: () => void;
}

const NAV_ITEMS = [
  { id: 'habits', label: 'العادات' },
  { id: 'smle', label: <>مراجعة <bdi dir="ltr">SMLE</bdi></> },
  { id: 'anki', label: 'أنكي' },
  { id: 'timeline', label: 'الخط الزمني' },
] as const;

export function TopBar({
  activeView, onSelectView, onOpenNewHabit, ankiDueCount = 0, focusMode = false,
  onToggleFocusMode, primaryAction,
}: TopBarProps) {
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (focusMode) {
      root.style.setProperty('--eq-topbar-height', '0px');
      return () => {
        root.style.removeProperty('--eq-topbar-height');
      };
    }

    const header = headerRef.current;
    if (!header) return;

    const syncHeight = () => {
      const height = Math.floor(header.getBoundingClientRect().height);
      if (height > 0) {
        root.style.setProperty('--eq-topbar-height', `${height}px`);
      }
    };

    syncHeight();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncHeight) : null;
    observer?.observe(header);
    window.addEventListener('resize', syncHeight);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', syncHeight);
      root.style.removeProperty('--eq-topbar-height');
    };
  }, [focusMode]);

  if (focusMode) return null;
  const habitLabel = activeView === 'timeline' ? 'جدولة عادة أو مشروع' : 'عادة جديدة';
  const habitActionLabel = activeView === 'timeline' ? habitLabel : 'إضافة عادة جديدة';
  const showFullHabitAction = !primaryAction && (activeView === 'habits' || activeView === 'timeline');

  return (
    <header ref={headerRef} className="eq-topbar">
      <div className="eq-topbar-inner">
        <button type="button" onClick={() => onSelectView('habits')} className="eq-brand">
          <span className="eq-brand-mark"><Check size={16} strokeWidth={2.7} aria-hidden="true" /></span>
          <span>إيقاع</span>
        </button>
        <nav className="eq-nav eq-mobile-nav" aria-label="التنقل الرئيسي">
          {NAV_ITEMS.map(({ id, label }) => (
            <button type="button" key={id} onClick={() => onSelectView(id)} className="eq-nav-btn"
              aria-current={activeView === id ? 'page' : undefined}>
              <span>{label}</span>
              {id === 'anki' && ankiDueCount > 0 && (
                <bdi dir="ltr" className="eq-nav-badge" data-testid="topbar-anki-due-badge">{ankiDueCount}</bdi>
              )}
            </button>
          ))}
        </nav>
        <div className="eq-topbar-tools">
          <OfflineIndicator inline />
          <PWAInstallButton variant="compact" />
          {onToggleFocusMode && (
            <IconButton label="وضع التركيز" onClick={onToggleFocusMode} data-testid="topbar-focus-toggle"
              aria-pressed={focusMode}>
              <Focus size={16} aria-hidden="true" />
            </IconButton>
          )}
          <IconButton label="الإعدادات" onClick={() => onSelectView('settings')}
            aria-current={activeView === 'settings' ? 'page' : undefined}>
            <Settings size={16} aria-hidden="true" />
            <span className="eq-icon-label">الإعدادات</span>
          </IconButton>
          {showFullHabitAction ? (
            <button type="button" className="eq-cta" onClick={onOpenNewHabit} aria-label={habitActionLabel} title={habitActionLabel}>
              <Plus size={16} aria-hidden="true" />
              <span className="eq-cta-label">{habitLabel}</span>
            </button>
          ) : (
            <IconButton label={habitActionLabel} onClick={onOpenNewHabit}>
              <Plus size={16} aria-hidden="true" />
            </IconButton>
          )}
          {primaryAction}
        </div>
      </div>
    </header>
  );
}
