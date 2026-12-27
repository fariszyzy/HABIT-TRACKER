export function AnkiEmptyState({ profile, skipped, previewOpening, onSetup, onRestore, onPreview }: {
  profile: boolean;
  skipped: boolean;
  previewOpening: boolean;
  onSetup: () => void;
  onRestore: () => void;
  onPreview?: () => void;
}) {
  return (
    <div className="eq-anki-empty">
      <p>{profile ? 'لا توجد بطاقات متبقية ضمن النطاق المحدد.' : 'نزّل بطاقاتك من الحاسوب لبدء المراجعة دون اتصال.'}</p>
      <div className="eq-anki-actions">
        <button type="button" className="eq-anki-button" onClick={onSetup}>إعداد التنزيل</button>
        {skipped && <button type="button" className="eq-anki-button" onClick={onRestore}>عرض البطاقات المتخطّاة</button>}
        {onPreview && <button type="button" className="eq-anki-button" disabled={previewOpening}
          data-testid="anki-preview-quick-btn" onClick={onPreview}>
          تفعيل وضع معاينة البطاقات <bdi dir="ltr">(UI Preview Mode)</bdi>
        </button>}
      </div>
    </div>
  );
}
