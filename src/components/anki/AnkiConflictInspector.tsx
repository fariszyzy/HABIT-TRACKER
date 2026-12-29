import { useId, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { useAnkiStore } from '../../hooks/useAnkiStore';
import { stripAnkiHtml } from '../../lib/ankiCloze';
import { bulkWebConflicts, canRebaseConflict, conflictEvidence, conflictPc, noteConflictFields, noteConflictTags, reviewDependents } from '../../lib/ankiConflicts';
import { mediaNames } from '../../lib/ankiMedia';
import type { ConflictPcCard, ConflictResolutionChoice, QueuedEvent } from '../../types/anki';
import { NativeModal } from '../ui/NativeModal';

type Store = ReturnType<typeof useAnkiStore>;
const reasons: Record<string, string> = {
  overlapping_fields: 'تعديلان على الحقل نفسه',
  overlapping_tags: 'تعارض في الوسوم بين الحاسوب والموقع',
  intervening_review_or_schedule: 'تغيّر موعد البطاقة أو تمت مراجعتها على جهاز آخر',
  intervening_note_edit: 'تغيّر نص البطاقة على جهاز آخر',
  note_deleted: 'حُذفت الملاحظة على الحاسوب',
  card_deleted_or_moved: 'حُذفت البطاقة أو نُقلت',
  card_suspension_failed: 'تعذّر تعليق البطاقة في أنكي',
  card_operation_unavailable: 'تعذّر تنفيذ إجراء البطاقة حالياً',
  previous_review_unresolved: 'تعتمد هذه المراجعة على مراجعة سابقة متعارضة',
  media_verification_failed: 'تعذّر التحقق من المرفقات',
  missing_media: 'ملف وسائط مفقود',
  media_missing: 'ملف وسائط مفقود',
};
const kinds = {
  'note-edit': 'تعديل بطاقة', 'note-create': 'ملاحظة جديدة', 'card-suspend': 'تعليق بطاقة', review: 'مراجعة',
};
const mediaStatus = {
  'missing-local': 'الملف مفقود في الموقع', 'changed-local': 'ملف الموقع مختلف أو تالف',
  'missing-pc': 'الملف مفقود على الحاسوب', 'changed-pc': 'بصمة ملف الحاسوب مختلفة',
  'unverified-pc': 'تعذّر التحقق من ملف الحاسوب',
};
const unknown = 'الدليل غير متاح';
const keepPc = 'اعتماد نسخة الحاسوب';
const keepWeb = 'اعتماد نسخة الموقع';

export function conflictReason(row: QueuedEvent) {
  const reason = row.conflict?.reason;
  return reason ? reasons[reason] ?? reason : 'تغيير يحتاج إلى مراجعة';
}

function titleFor(row: QueuedEvent) {
  return row.conflictSnapshot?.title || kinds[row.event.kind] + ' · ' + ('cardId' in row.event ? row.event.cardId : row.event.noteId);
}

function Sides({ pc, web }: { pc: ReactNode; web: ReactNode }) {
  return <div className="anki-conflict-sides">
    <section><strong>نسخة الحاسوب</strong>{pc}</section>
    <section><strong>نسخة الموقع</strong>{web}</section>
  </div>;
}

function TextDiff({ value, other }: { value?: string; other?: string }) {
  if (value === undefined) return <p>{unknown}</p>;
  const raw = conflictEvidence(value);
  const text = stripAnkiHtml(raw);
  const against = stripAnkiHtml(conflictEvidence(other ?? ''));
  let start = 0;
  while (start < text.length && text[start] === against[start]) start++;
  let end = 0;
  while (end < Math.min(text.length, against.length) - start &&
    text[text.length - 1 - end] === against[against.length - 1 - end]) end++;
  const difference = text.slice(start, text.length - end);
  return <>
    <p dir="auto">{text ? <>{text.slice(0, start)}{difference && <mark>{difference}</mark>}{end > 0 && text.slice(-end)}</> : 'فارغ'}</p>
    {[...mediaNames(raw)].map(name => <span className="anki-conflict-badge" dir="ltr" key={name}>📎 {name}</span>)}
    {text !== raw && <details><summary>النص الأصلي للحقل</summary><pre dir="auto">{raw}</pre></details>}
  </>;
}

function Tags({ values, other, base }: { values?: string[]; other?: string[]; base?: string[] }) {
  if (!values) return <p>{unknown}</p>;
  const includes = (list: string[], tag: string) => list.some(value => value.toLowerCase() === tag.toLowerCase());
  const added = base ? values.filter(tag => !includes(base, tag)) : [];
  const removed = base ? base.filter(tag => !includes(values, tag)) : [];
  const common = other ? values.filter(tag => includes(other, tag)) : [];
  return <dl className="anki-conflict-facts">
    <dt>الوسوم</dt><dd dir="auto">{values.join(' · ') || '—'}</dd>
    <dt>أضيفت</dt><dd dir="auto">{base ? added.join(' · ') || '—' : unknown}</dd>
    <dt>أزيلت</dt><dd dir="auto">{base ? removed.join(' · ') || '—' : unknown}</dd>
    <dt>مشتركة بين النسختين</dt><dd dir="auto">{other ? common.join(' · ') || '—' : unknown}</dd>
  </dl>;
}

function Evidence({ data }: { data: Record<string, unknown> }) {
  return <dl className="anki-conflict-facts">{Object.entries(data).map(([name, value]) => <div key={name}>
    <dt>{name}</dt><dd dir="auto">{value == null ? unknown : typeof value === 'object'
      ? <pre>{JSON.stringify(conflictEvidence(value), null, 2)}</pre> : String(value)}</dd>
  </div>)}</dl>;
}

function cardEvidence(card?: ConflictPcCard | null) {
  return { 'حالة البطاقة': card === null ? 'غير موجودة في التحديث' : card
    ? card.suspended || card.queue === -1 ? 'معلّقة' : 'غير معلّقة' : unknown,
  'المجموعة': card?.deckName,
  'قائمة الجدولة': card?.queue, 'آخر مراجعة': card?.lastReview ?? card?.last_review,
  'الاستحقاق': card?.due, 'الفاصل بالأيام': card?.interval, 'عدد مرات النسيان': card?.lapses,
  'تعديل البطاقة على الحاسوب': card?.mod };
}

function ConflictDetails({ row, store, disabled, resolve }: {
  row: QueuedEvent; store: Store; disabled: boolean; resolve: (choice: ConflictResolutionChoice) => void;
}) {
  const [webFields, setWebFields] = useState<string[]>([]);
  const [webTags, setWebTags] = useState(false);
  const event = row.conflictSnapshot?.web ?? row.event;
  const pc = conflictPc(row);
  const fields = noteConflictFields(row);
  const tags = noteConflictTags(row);
  const rebase = canRebaseConflict(row);
  const details = row.conflict?.details;
  const chain = event.kind === 'review' ? reviewDependents(store.profileQueue ?? [], new Map([[event.id, event]])) : [];
  const media = event.media_refs ?? [];
  const names = new Set([...media.map(item => item.name), ...(details?.media ?? []).map(item => item.name)]);
  return <article className="anki-conflict-detail" data-testid="anki-conflict-detail">
    <h3 dir="auto">{titleFor(row)}</h3>
    <p>{conflictReason(row)}</p>
    {row.conflict?.reason && reasons[row.conflict.reason] && <code dir="ltr">{row.conflict.reason}</code>}
    <p className="anki-conflict-meta">
      <bdi>{event.noteId}</bdi>{'cardId' in event && <> · <bdi>{event.cardId}</bdi></>}
      {' · '}<time dateTime={event.createdAt} dir="ltr">{event.createdAt}</time>
      {pc.note && <> · تعديل الملاحظة على الحاسوب <bdi>{pc.note.mod}</bdi></>}
    </p>
    {!row.conflictSnapshot && <p>تعارض محفوظ من إصدار سابق. قد تكون بعض تفاصيل الحاسوب غير متاحة.</p>}
    {row.latestConflictPc && row.conflictSnapshot && <details>
      <summary>نسخة الحاسوب الأصلية عند تسجيل التعارض</summary>
      <Evidence data={{ 'وقت التسجيل': row.conflictSnapshot.capturedAt,
        'حقول الملاحظة': row.conflictSnapshot.pc.note?.fields, 'الوسوم': row.conflictSnapshot.pc.note?.tags,
        ...cardEvidence(row.conflictSnapshot.pc.card) }} />
    </details>}
    {event.kind === 'note-edit' && <>
      {fields.map(field => <section className="anki-conflict-field" key={field.name}>
        <h4 dir="auto">{field.name}</h4>
        <p>{field.protected ? 'حقل بنيوي محمي'
          : field.overlapping ? 'حقل متعارض' : field.desktop === field.web ? 'القيمة نفسها في النسختين' : 'تعديل موقع غير متعارض · يُحفظ عند الدمج'}</p>
        <Sides pc={<TextDiff value={field.desktop} other={field.web} />}
          web={<TextDiff value={field.web} other={field.desktop} />} />
        {field.base !== undefined && <details><summary>القيمة قبل التعديل</summary><TextDiff value={field.base} other={field.base} /></details>}
        {field.overlapping && !field.protected && <label className="anki-conflict-choice">
          <input type="checkbox" disabled={disabled || !rebase} checked={webFields.includes(field.name)}
            onChange={change => setWebFields(current => change.target.checked ? [...current, field.name] : current.filter(name => name !== field.name))} />
          استخدام نسخة الموقع في الدمج
        </label>}
      </section>)}
      {tags && <section data-testid="anki-conflict-tags-fieldset" className="anki-conflict-field">
        <h4>الوسوم</h4>
        <Sides pc={<Tags values={tags.desktop} other={tags.web} base={tags.base} />}
          web={<Tags values={tags.web} other={tags.desktop} base={tags.base} />} />
        {tags.overlapping ? <label className="anki-conflict-choice">
          <input type="checkbox" data-testid="anki-conflict-use-local-tags" disabled={disabled || !rebase}
            checked={webTags} onChange={change => setWebTags(change.target.checked)} /> استخدام وسوم الموقع في الدمج
        </label> : <p>تعديل وسوم غير متعارض · يُحفظ عند الدمج</p>}
      </section>}
    </>}
    {event.kind === 'card-suspend' && <Sides pc={<Evidence data={{ ...cardEvidence(pc.card),
      'حقول الملاحظة': pc.note?.fields, 'الوسوم': pc.note?.tags }} />}
      web={<Evidence data={{ 'الحالة المطلوبة': event.suspended ? 'تعليق البطاقة' : 'إلغاء التعليق',
        'قائمة الجدولة السابقة': event.previousQueue, 'الإصدار قبل التعديل': event.baseRevision }} />} />}
    {event.kind === 'review' && <>
      <Sides pc={<Evidence data={{ ...cardEvidence(pc.card), 'دليل سجل المراجعة': details?.revlog ?? details?.latestReview ?? pc.card?.revlog }} />}
        web={<Evidence data={{ 'التقييم': ['مجدداً', 'صعب', 'جيد', 'سهل'][event.rating - 1],
          'وقت المراجعة': event.createdAt, 'المدة بالمللي ثانية': event.durationMs,
          'الجدولة المؤقتة': event.provisional, 'الإصدار قبل المراجعة': event.baseRevision,
          ...(event.previousReviewId ? { 'المراجعة السابقة': event.previousReviewId } : {}) }} />} />
      <p>اعتماد جدولة الحاسوب يستبعد مراجعة الموقع القديمة ويحافظ على سجل مراجعات أنكي.
        {chain.length > 0 && <> ستُستبعد أيضاً المراجعات التابعة لهذه الجدولة ({chain.length}).</>}</p>
    </>}
    {event.kind === 'note-create' && <Sides
      pc={<><p>{conflictReason(row)}</p><Evidence data={{
        'رقم الملاحظة المستردّة': details?.noteId ?? pc.note?.noteId, 'البطاقات المستردّة': details?.cards,
        'الوسوم': pc.note?.tags,
      }} />{Object.entries(pc.note?.fields ?? {}).map(([name, field]) => <div key={name}><h4>{name}</h4><TextDiff value={field.value} other={event.fields[name]} /></div>)}</>}
      web={<><Evidence data={{ 'المجموعة': row.conflictSnapshot?.deckName ?? event.deckId,
        'القالب': row.conflictSnapshot?.modelName ?? event.modelId, 'الوسوم': event.tags?.join(' · ') ?? '—' }} />
        {Object.entries(event.fields).map(([name, value]) => <div key={name}><h4>{name}</h4><TextDiff value={value} other={pc.note?.fields[name]?.value} /></div>)}</>} />}
    {names.size > 0 && <section className="anki-conflict-field"><h4>وسائط</h4>
      {typeof details?.mediaError === 'string' && <p>{details.mediaError}</p>}
      {[...names].map(name => {
        const ref = media.find(item => item.name === name);
        const issue = details?.media?.find(item => item.name === name);
        return <div key={name}><p dir="ltr">📎 {name}</p><Sides
          pc={<p>{issue ? mediaStatus[issue.status] ?? issue.status : unknown}{issue?.pcSha256 && <bdi> · {issue.pcSha256}</bdi>}</p>}
          web={<p>{ref || issue?.sha256 ? <bdi>{ref?.sha256 ?? issue?.sha256}</bdi> : unknown}</p>} /></div>;
      })}
    </section>}
    {!rebase && event.kind !== 'review' && <p>إعادة إرسال تعديل الموقع تتطلب التحقق من حالة البطاقة والمرفقات وتجنّب إنشاء نسخة مكرّرة.</p>}
    <div className="anki-conflict-actions">
      <button type="button" data-testid="anki-conflict-keep-pc" className="anki-v3-btn" disabled={disabled}
        onClick={() => resolve({ disposition: 'keep-pc' })}>{event.kind === 'review' ? 'اعتماد جدولة الحاسوب' : keepPc}</button>
      {event.kind !== 'review' && <button type="button" data-testid="anki-conflict-keep-web" className="anki-v3-btn"
        disabled={disabled || !rebase} onClick={() => resolve({ disposition: 'keep-web' })}>{keepWeb}</button>}
      {event.kind === 'note-edit' && <button type="button" data-testid="anki-conflict-apply" className="anki-v3-btn anki-v3-btn-primary"
        disabled={disabled || !rebase} onClick={() => resolve({ disposition: 'merge', webFields, webTags })}>دمج مخصص</button>}
    </div>
    {event.kind === 'note-edit' && <p>اعتماد نسخة الحاسوب يستبعد تعديل الموقع كاملاً، بما فيه الحقول والوسوم غير المتعارضة.</p>}
  </article>;
}

export function ConflictResolver({ row, store, close }: { row?: QueuedEvent; store: Store; close: () => void }) {
  const titleId = useId();
  const confirmId = useId();
  const [selected, setSelected] = useState(row?.event.id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<'keep-pc' | 'keep-web'>();
  const pending = (store.profileQueue ?? (row ? [row] : [])).filter(item => item.status === 'conflict');
  const active = pending.find(item => item.event.id === selected) ?? pending[0];
  const safe = bulkWebConflicts(store.profileQueue ?? pending);
  const readOnly = store.previewMode || store.dryRunMode;
  const disabled = readOnly || saving || store.snapshot?.status === 'syncing';
  const resolve = async (items: QueuedEvent[], choice: ConflictResolutionChoice) => {
    if (disabled) return;
    setSaving(true);
    setError('');
    try { await store.resolveConflict(items, choice); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'تعذّر حفظ القرار.'); }
    finally { setSaving(false); setConfirm(undefined); }
  };
  return <NativeModal onDismiss={() => { if (!saving) close(); }} labelledBy={titleId}
    className="anki-conflict-modal" testId="anki-conflict-resolver" dir="rtl">
    <div className="anki-conflict-panel">
      <header>
        <h2 id={titleId}>تعارضات المزامنة ({pending.length})</h2>
        <button type="button" autoFocus className="anki-v3-btn" data-testid="anki-conflict-close" aria-label="إغلاق"
          onClick={close} disabled={saving}><X size={20} /></button>
      </header>
      <div className="anki-conflict-scroll">
        {readOnly && <p role="status">وضع القراءة فقط نشط. أوقف المعاينة أو وضع التجربة لحفظ قرارات التعارض.</p>}
        {error && <p role="alert" className="eq-anki-error">{error}</p>}
        {pending.length === 0 ? <p>لا توجد تعارضات متبقية.</p> : <>
          <nav aria-label="كل التعارضات" className="anki-conflict-list">
            {pending.map(item => <button type="button" key={item.event.id} aria-current={active === item ? 'true' : undefined}
              className="anki-v3-btn" data-testid="anki-conflict-item" disabled={saving}
              onClick={() => { setSelected(item.event.id); setError(''); }}>
              <bdi>{titleFor(item)}</bdi>
              <span className="anki-conflict-badge">{kinds[item.event.kind]}</span>
              {noteConflictTags(item)?.overlapping && <span className="anki-conflict-badge">وسوم</span>}
              {Boolean(item.conflict?.details?.media?.length || /media/i.test(item.conflict?.reason ?? '')) && <span className="anki-conflict-badge">وسائط</span>}
            </button>)}
          </nav>
          {active && <ConflictDetails key={active.event.id + ':' + (active.latestConflictPc?.note?.mod ?? '') +
            ':' + (active.latestConflictPc?.card?.mod ?? '')}
            row={active} store={store} disabled={Boolean(disabled)} resolve={choice => void resolve([active], choice)} />}
          <div className="anki-conflict-actions">
            <button type="button" className="anki-v3-btn" disabled={disabled} onClick={() => setConfirm('keep-pc')}>{keepPc} للكل</button>
            <button type="button" className="anki-v3-btn" disabled={disabled || !safe.length}
              onClick={() => setConfirm('keep-web')}>{keepWeb} للتعارضات الآمنة ({safe.length})</button>
          </div>
        </>}
      </div>
    </div>
    {confirm && <NativeModal onDismiss={() => { if (!saving) setConfirm(undefined); }} labelledBy={confirmId}
      className="anki-conflict-modal" testId="anki-conflict-confirm" dir="rtl">
      <div className="anki-conflict-panel anki-conflict-confirm">
        <h3 id={confirmId}>{confirm === 'keep-pc' ? keepPc : keepWeb}</h3>
        <p>{confirm === 'keep-pc' ? `سيُستبعد تعديل الموقع في كل التعارضات المتبقية (${pending.length}) مع المراجعات التابعة لها.`
          : `ستُعاد إضافة التعديلات الآمنة (${safe.length}) إلى قائمة المزامنة. ستبقى المراجعات والتعارضات الأخرى للمراجعة اليدوية.`}</p>
        <div className="anki-conflict-actions">
          <button type="button" autoFocus className="anki-v3-btn" disabled={saving} onClick={() => setConfirm(undefined)}>إلغاء</button>
          <button type="button" className="anki-v3-btn anki-v3-btn-primary" disabled={disabled}
            onClick={() => void resolve(confirm === 'keep-pc' ? pending : safe, { disposition: confirm })}>تأكيد القرار</button>
        </div>
      </div>
    </NativeModal>}
  </NativeModal>;
}
