import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { useAnkiStore } from '../hooks/useAnkiStore';
import type { LocalMedia } from '../types/anki';
import { AnkiRichTextEditor } from './AnkiRichTextEditor';
import { AnkiTagInput } from './AnkiTagInput';

const AnkiIoEditor = lazy(() => import('./AnkiIoEditor').then(m => ({ default: m.AnkiIoEditor })));

type Store = ReturnType<typeof useAnkiStore>;
type Action = (task: () => Promise<unknown>) => void;

export interface AnkiAddNoteModalProps {
  open: boolean;
  onClose: () => void;
  store: Store;
  run: Action;
  onSaved?: (message: string) => void;
}

function ModalField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5 text-xs sm:text-sm font-semibold text-[var(--anki-text)]">
      <span>{label}</span>
      {children}
    </div>
  );
}

export function AnkiAddNoteModal({
  open,
  onClose,
  store,
  onSaved,
}: AnkiAddNoteModalProps) {
  const [modelId, setModelId] = useState<number | undefined>(() => store.newNoteModels[0]?.id);
  const [deckId, setDeckId] = useState<number | undefined>(() => store.noteDecks[0]?.id);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [fieldMedia, setFieldMedia] = useState<LocalMedia[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [ioEditorKey, setIoEditorKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Sync defaults when profile decks/models change.
  useEffect(() => {
    if (!store.newNoteModels.some(m => m.id === modelId)) {
      setModelId(store.newNoteModels[0]?.id);
    }
  }, [store.newNoteModels, modelId]);

  useEffect(() => {
    if (!store.noteDecks.some(d => d.id === deckId)) {
      setDeckId(store.noteDecks[0]?.id);
    }
  }, [store.noteDecks, deckId]);

  // Reset field values & media cleanly when switching note type.
  useEffect(() => {
    setFieldValues({});
    setFieldMedia([]);
    setFormError('');
  }, [modelId]);

  // Capture opener, move initial focus into the dialog, and restore focus on close/unmount.
  useEffect(() => {
    if (!open) return;
    setFormError('');
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openerRef.current = previous;
    dialogRef.current?.focus();

    return () => {
      const opener = openerRef.current;
      openerRef.current = null;
      if (!opener) return;
      requestAnimationFrame(() => {
        if (opener.isConnected) opener.focus();
      });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const model = store.newNoteModels.find(available => available.id === modelId) ?? store.newNoteModels[0];
  const resolvedDeckId = deckId ?? store.noteDecks[0]?.id;
  const isIoModel = model?.name === 'Image Occlusion';

  return (
    <div
      className="anki-modal-backdrop fixed z-50 flex items-center justify-center p-3 sm:p-5 bg-black/50 backdrop-blur-xs"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
      dir="rtl"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="anki-add-note-title"
        data-testid="anki-add-note-modal"
        className="eq-anki-overlay anki-modal-surface flex w-full max-w-2xl flex-col overflow-hidden rounded-3xl outline-none"
      >
        <header className="anki-modal-header flex shrink-0 items-center justify-between gap-3 border-b border-[var(--anki-border)] px-4 sm:px-5 py-3.5">
          <h2 id="anki-add-note-title" className="font-display text-base sm:text-lg font-bold text-[var(--anki-text)]">
            إضافة ملاحظة جديدة
          </h2>
          <button
            type="button"
            aria-label="إغلاق"
            data-testid="anki-add-note-close-btn"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[var(--anki-text-muted)] hover:bg-[var(--anki-surface-inset)] hover:text-[var(--anki-text)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="eq-form-scroll flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 pt-4 pb-6 space-y-4">
          {store.dryRunMode && (
            <p
              role="status"
              data-testid="anki-add-note-dry-run-notice"
              className="rounded-xl border border-[var(--anki-amber-border)] bg-[var(--anki-amber-bg)] px-3 py-2 text-xs sm:text-sm text-[var(--anki-amber)]"
            >
              وضع التجربة نشط — إضافة الملاحظات معطّلة مؤقتاً حتى تخرج من وضع التجربة.
            </p>
          )}
          {formError && (
            <p
              role="alert"
              data-testid="anki-add-note-error"
              className="rounded-xl border border-[var(--anki-again-border)] bg-[var(--anki-again-bg)] px-3 py-2 text-xs sm:text-sm text-[var(--anki-again)]"
            >
              {formError}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <ModalField label="المجموعة">
              <select
                className="anki-v3-input"
                dir="auto"
                data-testid="anki-new-note-deck"
                value={resolvedDeckId ?? ''}
                onChange={event => {
                  setFormError('');
                  setDeckId(Number(event.target.value));
                }}
              >
                {store.noteDecks.map(deck => (
                  <option key={deck.id} value={deck.id}>{deck.name}</option>
                ))}
              </select>
            </ModalField>

            <ModalField label="القالب">
              <select
                className="anki-v3-input"
                data-testid="anki-new-note-model"
                value={model?.id ?? ''}
                onChange={event => {
                  setFormError('');
                  setModelId(Number(event.target.value));
                }}
              >
                {store.newNoteModels.map(type => (
                  <option key={type.id} value={type.id}>{type.name}</option>
                ))}
              </select>
            </ModalField>
          </div>

          {isIoModel && model ? (
            <div className="space-y-3" data-testid="anki-new-io-note">
              <Suspense fallback={<p className="text-sm text-[var(--anki-text-muted)]">جارٍ تحميل محرّر إخفاء الصور…</p>}>
                <AnkiIoEditor
                  key={`${model.id}-${ioEditorKey}`}
                  mode="create"
                  ioKind="native"
                  media={store.readCardMedia}
                  defaultDeckId={resolvedDeckId}
                  modelFields={model.fields}
                  availableTags={store.allTags}
                  onCancel={onClose}
                  onSave={async payload => {
                    if (store.dryRunMode) {
                      throw new Error('وضع التجربة نشط — لا يمكن حفظ بطاقة جديدة الآن.');
                    }
                    const targetDeckId = resolvedDeckId ?? payload.deckId;
                    if (!targetDeckId || !payload.image) throw new Error('اختر مجموعة وأرفق صورة.');
                    await store.createIoNote(
                      model.id,
                      targetDeckId,
                      payload.image,
                      payload.occlusion,
                      payload.fields,
                      payload.ordinals,
                      payload.tags,
                      payload.extraMedia,
                    );
                    setIoEditorKey(k => k + 1);
                    onSaved?.('تم حفظ بطاقة إخفاء الصور محلياً.');
                    onClose();
                  }}
                />
              </Suspense>
            </div>
          ) : (
            <form
              id="anki-add-note-form"
              className="grid gap-3"
              data-testid="anki-new-note"
              onSubmit={async event => {
                event.preventDefault();
                if (!model || !resolvedDeckId || submitting || store.dryRunMode) return;
                const payloadFields = Object.fromEntries(
                  model.fields.map(name => [name, fieldValues[name] ?? '']),
                );
                setFormError('');
                setSubmitting(true);
                try {
                  await store.createNote(
                    model.id,
                    resolvedDeckId,
                    payloadFields,
                    tags,
                    fieldMedia,
                  );
                  setFieldValues({});
                  setFieldMedia([]);
                  setTags([]);
                  onSaved?.('تم حفظ الملاحظة محلياً.');
                  onClose();
                } catch (failure) {
                  setFormError(failure instanceof Error ? failure.message : 'تعذّر حفظ الملاحظة.');
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              {model?.fields.map((name, index) => (
                <ModalField label={name} key={`${model.id}-${name}`}>
                  <AnkiRichTextEditor
                    name={name}
                    value={fieldValues[name] ?? ''}
                    required={index === 0}
                    disabled={submitting || store.dryRunMode}
                    rows={3}
                    minHeight={84}
                    readCardMedia={store.readCardMedia}
                    showClozeTools={model.name === 'Cloze' || index === 0}
                    onAddMedia={media => {
                      setFieldMedia(curr => curr.some(m => m.id === media.id) ? curr : [...curr, media]);
                    }}
                    onError={setFormError}
                    onChange={nextHtml => setFieldValues(curr => ({ ...curr, [name]: nextHtml }))}
                  />
                </ModalField>
              ))}
              {model?.name === 'Cloze' && (
                <p className="text-xs text-[var(--anki-text-muted)]">
                  استخدم <bdi dir="ltr">{'{{c1::النص المخفي}}'}</bdi> أو أزرار <bdi dir="ltr">[...]</bdi> و<bdi dir="ltr">[c=]</bdi> لإخفاء أجزاء من النص.
                </p>
              )}
              <AnkiTagInput
                tags={tags}
                onChange={setTags}
                availableTags={store.allTags}
                disabled={submitting || store.dryRunMode}
                testIdPrefix="anki-add-note-tags"
              />
            </form>
          )}
        </div>

        {!isIoModel && (
          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--anki-border)] bg-[var(--anki-surface-subtle)] px-4 sm:px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="anki-v3-btn"
              data-testid="anki-add-note-cancel-btn"
            >
              إلغاء
            </button>
            <button
              type="submit"
              form="anki-add-note-form"
              disabled={submitting || store.dryRunMode || !model || !resolvedDeckId}
              className="anki-v3-btn anki-v3-btn-primary"
              data-testid="anki-add-note-submit-btn"
            >
              إضافة إلى قائمة المزامنة
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
