import { X } from 'lucide-react';

const previewCards = [
  [900001, 'AnKing Cloze'], [900002, 'IO-one by one'], [900003, 'Native IO'],
  [900004, 'AI-MCQ'], [900005, 'AI-Match'], [900006, 'كتابة الإجابة'],
] as const;

export function AnkiModeBanner({ preview, dryRun, review, cardId, previewNotice, dryRunNotice,
  onExitPreview, onExitDryRun, onConflict, onJump, onDismissNotice }: {
  preview: boolean;
  dryRun: boolean;
  review: boolean;
  cardId?: number;
  previewNotice?: string | null;
  dryRunNotice?: string | null;
  onExitPreview: () => void;
  onExitDryRun: () => void;
  onConflict: () => void;
  onJump: (cardId: number) => void;
  onDismissNotice?: () => void;
}) {
  if (preview) return (
    <aside className="eq-anki-mode eq-anki-preview" data-testid="anki-preview-banner" aria-label="وضع معاينة البطاقات">
      <div className="eq-anki-mode-row">
        <strong>وضع المعاينة — لن تتم مزامنة أي بيانات</strong>
        <div className="eq-anki-actions">
          <button type="button" className="eq-anki-tool" data-testid="anki-preview-conflict-btn" onClick={onConflict}>معاينة نافذة التعارض</button>
          <button type="button" className="eq-anki-mode-exit" data-testid="anki-preview-exit-btn" onClick={onExitPreview}>الخروج من وضع المعاينة</button>
        </div>
      </div>
      {previewNotice && <p role="status" data-testid="anki-preview-notice">{previewNotice}</p>}
      {review && (
        <nav className="eq-anki-preview-switch" dir="ltr" data-testid="anki-preview-jump-bar" aria-label="التنقل السريع بين أنواع البطاقات">
          {previewCards.map(([id, label]) => (
            <button key={id} type="button" className="eq-anki-resource-pill" aria-pressed={cardId === id}
              data-testid={'anki-preview-jump-' + id} onClick={() => onJump(id)}>{label}</button>
          ))}
        </nav>
      )}
    </aside>
  );
  if (!dryRun) return null;
  return (
    <aside className="eq-anki-mode eq-anki-dry" data-testid="anki-dry-run-banner" aria-label="وضع التجربة">
      <div className="eq-anki-mode-row">
        <strong>وضع التجربة نشط — التقييمات لا تُحفظ في جدولة أنكي أو هدفك اليومي.</strong>
        <button type="button" className="eq-anki-mode-exit" data-testid="anki-dry-run-exit-btn" onClick={onExitDryRun}>خروج</button>
      </div>
      {dryRunNotice && (
        <div className="eq-anki-mode-row" role="status" data-testid="anki-dry-run-notice">
          <span>{dryRunNotice}</span>
          {onDismissNotice && <button type="button" className="eq-anki-tool" aria-label="إخفاء التنبيه"
            data-testid="anki-dry-run-notice-dismiss-btn" onClick={onDismissNotice}><X size={16} /></button>}
        </div>
      )}
    </aside>
  );
}
