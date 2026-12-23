import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'حدث خطأ غير متوقع في التطبيق.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Application ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen bg-[#F6F3EE] text-[#1C1917] flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full bg-white rounded-2xl p-6 border border-[#1C1917]/10 shadow-sm space-y-4">
            <h1 className="text-xl font-bold font-display">تعذّر إتمام العملية</h1>
            <p className="text-sm text-[#57534E] leading-relaxed">
              واجه التطبيق خطأً أثناء تحديث البيانات. يمكنك إعادة تحميل الصفحة للمتابعة بأمان.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2.5 text-sm font-medium bg-[#1C1917] text-white rounded-xl hover:bg-[#292524] transition-colors"
            >
              إعادة التحميل
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
