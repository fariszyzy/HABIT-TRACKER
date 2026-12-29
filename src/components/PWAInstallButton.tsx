import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from './ui/IconButton';
import { Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { acquireBodyScrollLock } from '../utils/scrollLock';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
}

export function PWAInstallGuideModal({
  open,
  isIOS,
  onClose,
}: {
  open: boolean;
  isIOS: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const unlock = acquireBodyScrollLock();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      unlock();
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="eq-pwa-overlay fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/40 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-guide-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="eq-pwa-surface eq-pwa-guide w-full max-w-sm rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 id="pwa-guide-title" className="font-display text-base font-bold text-[var(--eq-ink)]">
            تثبيت تطبيق إيقاع
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق الدليل"
            className="w-8 h-8 rounded-lg text-[var(--eq-ink-secondary)] hover:text-[var(--eq-ink)] hover:bg-[var(--eq-surface-warm)] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isIOS ? (
          <ol className="space-y-3 text-sm text-[var(--eq-ink-secondary)] leading-relaxed">
            <li className="flex items-start gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[var(--eq-surface-warm)] text-[var(--eq-ink)] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <span>
                اضغط على زر <strong>المشاركة</strong>{' '}
                <Share className="inline w-3.5 h-3.5 text-[var(--eq-accent)] mx-0.5" /> في شريط متصفح
                Safari.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[var(--eq-surface-warm)] text-[var(--eq-ink)] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <span>
                مرّر للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[var(--eq-surface-warm)] text-[var(--eq-ink)] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <span>
                اضغط <strong>إضافة</strong> وسيظهر «إيقاع» كأيقونة تطبيق مستقل على جهازك.
              </span>
            </li>
          </ol>
        ) : (
          <p className="text-sm text-[var(--eq-ink-secondary)] leading-relaxed">
            افتح قائمة المتصفح واختر <strong>تثبيت التطبيق (Install App)</strong> أو{' '}
            <strong>إضافة إلى الشاشة الرئيسية</strong> لتشغيل «إيقاع» بملء الشاشة.
          </p>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full h-10 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-sm font-semibold hover:bg-[var(--eq-ink-secondary)] transition-colors cursor-pointer"
        >
          حسناً
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function PWAInstallButton({ variant = 'compact' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const canTriggerNative = isInstallable;
  const showButton = canTriggerNative || isIOS || variant === 'card';
  if (!showButton) return null;

  const handleClick = () => {
    if (canTriggerNative) {
      void install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      {variant === 'compact' ? (
        <IconButton label="تثبيت تطبيق إيقاع على جهازك" onClick={handleClick}>
          <Download size={16} aria-hidden="true" />
        </IconButton>
      ) : (
        <div className="eq-pwa-surface rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-[var(--eq-accent-soft)] text-[var(--eq-accent)] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--eq-ink)]">
                تثبيت «إيقاع» على الشاشة الرئيسية
              </h2>
              <p className="text-xs text-[var(--eq-ink-secondary)] mt-1 leading-relaxed">
                افتحه بملء الشاشة كتطبيق مستقل على iPhone أو iPad أو الكمبيوتر مع عمل سريع دون
                اتصال.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClick}
            className="h-10 px-4 rounded-full bg-[var(--eq-ink)] text-[var(--eq-surface)] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[var(--eq-ink-secondary)] transition-colors self-start sm:self-center shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{canTriggerNative ? 'تثبيت الآن' : 'طريقة التثبيت'}</span>
          </button>
        </div>
      )}

      <PWAInstallGuideModal open={showGuide} isIOS={isIOS} onClose={() => setShowGuide(false)} />
    </>
  );
}

export function OfflineIndicator({ inline = false }: { inline?: boolean }) {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className={`eq-offline ${inline ? 'eq-offline-inline' : 'eq-offline-floating'}`}
    >
      <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
      <span className="eq-offline-label">{inline ? <abbr title="التعديلات تُحفظ محلياً">غير متصل</abbr> : 'وضع عدم الاتصال — التعديلات تُحفظ محلياً'}</span>
    </div>
  );
}
