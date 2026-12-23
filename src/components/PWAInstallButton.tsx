import { useState } from 'react';
import { Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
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
        <button
          type="button"
          onClick={handleClick}
          aria-label="تثبيت تطبيق إيقاع على جهازك"
          className="h-9 px-3 rounded-full border border-[#1C1917]/12 bg-white/80 text-[#1C1917] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-white hover:border-[#1C1917]/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#A68460]" aria-hidden="true" />
          <span className="hidden sm:inline">تثبيت التطبيق</span>
        </button>
      ) : (
        <div className="card-editorial rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#EFE9DF] text-[#8A6D4F] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-sm font-bold text-[#1C1917]">
                تثبيت «إيقاع» على الشاشة الرئيسية
              </h2>
              <p className="text-xs text-[#78716C] mt-1 leading-relaxed">
                افتحه بملء الشاشة كتطبيق مستقل على iPhone أو iPad أو الكمبيوتر مع عمل سريع دون
                اتصال.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClick}
            className="h-10 px-4 rounded-full bg-[#1C1917] text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-[#292524] transition-colors self-start sm:self-center shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{canTriggerNative ? 'تثبيت الآن' : 'طريقة التثبيت'}</span>
          </button>
        </div>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/40 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl bg-white border border-[#1C1917]/10 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 id="pwa-guide-title" className="font-display text-base font-bold text-[#1C1917]">
                تثبيت تطبيق إيقاع
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="إغلاق الدليل"
                className="w-8 h-8 rounded-lg text-[#78716C] hover:text-[#1C1917] hover:bg-[#F6F3EE] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-3 text-sm text-[#57534E] leading-relaxed">
                <li className="flex items-start gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-[#F6F3EE] text-[#1C1917] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    اضغط على زر <strong>المشاركة</strong>{' '}
                    <Share className="inline w-3.5 h-3.5 text-[#A68460] mx-0.5" /> في شريط متصفح
                    Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-[#F6F3EE] text-[#1C1917] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    مرّر للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-[#F6F3EE] text-[#1C1917] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span>
                    اضغط <strong>إضافة</strong> وسيظهر «إيقاع» كأيقونة تطبيق مستقل على جهازك.
                  </span>
                </li>
              </ol>
            ) : (
              <p className="text-sm text-[#57534E] leading-relaxed">
                افتح قائمة المتصفح واختر <strong>تثبيت التطبيق (Install App)</strong> أو{' '}
                <strong>إضافة إلى الشاشة الرئيسية</strong> لتشغيل «إيقاع» بملء الشاشة.
              </p>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full h-10 rounded-full bg-[#1C1917] text-white text-sm font-semibold hover:bg-[#292524] transition-colors cursor-pointer"
            >
              حسناً
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-full bg-[#1C1917] px-3.5 py-2 text-xs font-medium text-[#F6F3EE] shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#D9820B]" aria-hidden="true" />
      <span>وضع عدم الاتصال — التعديلات تُحفظ محلياً</span>
    </div>
  );
}
