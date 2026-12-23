import { useEffect, useMemo, useRef, useState } from 'react';
import type { RichAnkiCard } from '../types/anki';
import { parseAnkiCloze, stripAnkiHtml } from '../lib/ankiCloze';
import { ankiTemplate, createAnkiFrame, escapeAnkiMarkup } from '../lib/ankiFrame';
import { AnkiIoViewer } from './AnkiIoViewer';

type ReadMedia = (name: string) => Promise<Blob | undefined>;
const control = 'min-h-10 rounded-xl border border-[#78716C]/30 px-3 py-2 text-start text-sm';
const resultStyle = (correct: boolean) => correct ? ' border-green-700 bg-green-50 text-green-950' :
  ' border-red-700 bg-red-50 text-red-950';

function CardFrame({ markup, css, dark, media, covered, hideMasks, requireImage, onReady }: {
  markup: string; css: string; dark: boolean; media: ReadMedia;
  covered: number; hideMasks: boolean; requireImage: boolean; onReady: (ready: boolean) => void;
}) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const syncSize = useRef<ResizeObserver>(undefined);
  const [src, setSrc] = useState('');
  const [missing, setMissing] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let canceled = false;
    let dispose: (() => void) | undefined;
    setFailed(false);
    void createAnkiFrame(markup, css, dark, media).then(result => {
      if (canceled) { result.dispose(); return; }
      dispose = result.dispose;
      setSrc(result.html);
      setMissing(result.missing);
      if (!requireImage) onReady(true);
    }).catch(() => {
      if (!canceled) {
        setFailed(true);
        onReady(false);
      }
    });
    return () => {
      canceled = true;
      dispose?.();
      syncSize.current?.disconnect();
    };
  }, [markup, css, dark, media, requireImage, onReady]);

  function updateControls() {
    const doc = iframe.current?.contentDocument;
    if (!doc) return;
    doc.body.classList.toggle('ht-io-hide', hideMasks);
    for (const node of doc.querySelectorAll('[data-ht-cloze]')) {
      const hidden = Number(node.getAttribute('data-ht-cloze')) >= covered;
      if (node.classList.contains('ht-io-mask')) {
        node.classList.toggle('ht-io-outline', !hidden);
        continue;
      }
      node.classList.toggle('ht-covered', hidden);
      if (node.classList.contains('ht-covered')) node.setAttribute('aria-hidden', 'true');
      else node.removeAttribute('aria-hidden');
    }
  }
  useEffect(updateControls, [covered, hideMasks]);

  return (
    <div>
      {failed ? <p role="alert">تعذّر تجهيز محتوى البطاقة.</p> : src ?
        <iframe ref={iframe} title="محتوى بطاقة أنكي" sandbox="allow-same-origin" srcDoc={src}
          className="block w-full min-w-0 rounded-lg" style={{ height: 96 }}
          onLoad={() => {
            const doc = iframe.current?.contentDocument;
            if (!doc?.body) return;
            updateControls();
            syncSize.current?.disconnect();
            const size = () => {
              if (!iframe.current) return;
              const height = Math.ceil(Math.max(doc.body.scrollHeight, doc.body.getBoundingClientRect().height));
              iframe.current.style.height = Math.min(1800, Math.max(48, height + 2)) + 'px';
            };
            syncSize.current = new ResizeObserver(size);
            syncSize.current.observe(doc.body);
            size();
            if (requireImage) {
              const image = doc.querySelector<HTMLImageElement>('.ht-io img');
              onReady(Boolean(image?.complete && image.naturalWidth > 0));
            }
          }}
        /> : <p role="status">جارٍ عرض البطاقة…</p>}
      {missing > 0 && <p className="px-3 text-sm" role="status">وسائط غير محفوظة لهذه البطاقة ({missing})</p>}
    </div>
  );
}

function normalized(value: string | null) {
  if (!value || !/^\d*\.?\d+(?:e-\d+)?$/i.test(value)) return NaN;
  const number = Number(value);
  return number >= 0 && number <= 1 ? number : NaN;
}

function maskStyle(node: Element) {
  const shape = node.getAttribute('data-shape');
  const left = normalized(node.getAttribute('data-left') ?? '0');
  const top = normalized(node.getAttribute('data-top') ?? '0');
  if (!Number.isFinite(left) || !Number.isFinite(top) || Number(node.getAttribute('data-angle') ?? 0) !== 0) return undefined;
  if (shape === 'polygon') {
    const pairs = (node.getAttribute('data-points') ?? '').trim().split(/\s+/).map(pair => pair.split(',').map(normalized));
    if (pairs.length < 3 || pairs.length > 100 || pairs.some(pair => pair.length !== 2 || pair.some(n => !Number.isFinite(n)))) return undefined;
    const minX = Math.min(...pairs.map(([x]) => x));
    const minY = Math.min(...pairs.map(([, y]) => y));
    const points = pairs.map(([x, y]) => [x - minX + left, y - minY + top]);
    const area = points.reduce((sum, [x, y], index) => {
      const [nextX, nextY] = points[(index + 1) % points.length];
      return sum + x * nextY - y * nextX;
    }, 0);
    if (Math.abs(area) < 1e-8 || points.some(([x, y]) => x > 1.0001 || y > 1.0001)) return undefined;
    return 'inset:0;clip-path:polygon(' + points.map(([x, y]) => x * 100 + '% ' + y * 100 + '%').join(',') + ')';
  }
  if (shape !== 'rect' && shape !== 'ellipse') return undefined;
  const width = shape === 'ellipse' ? 2 * normalized(node.getAttribute('data-rx')) : normalized(node.getAttribute('data-width'));
  const height = shape === 'ellipse' ? 2 * normalized(node.getAttribute('data-ry')) : normalized(node.getAttribute('data-height'));
  if (!width || !height || left + width > 1.0001 || top + height > 1.0001) return undefined;
  return 'left:' + left * 100 + '%;top:' + top * 100 + '%;width:' + width * 100 + '%;height:' + height * 100 + '%' +
    (shape === 'ellipse' ? ';border-radius:50%' : '');
}

function imageOcclusion(card: RichAnkiCard, revealed: boolean) {
  const source = ankiTemplate(card.question).content;
  const elements = source.querySelectorAll('[data-shape][data-ordinal]');
  const img = ankiTemplate(card.fields.Image).content.querySelector('img');
  if (!elements.length || elements.length > 400 || !img?.getAttribute('src')) return undefined;
  let targets = 0;
  const stepwise = revealed && card.oneByOne;
  const masks: string[] = [];
  for (const node of elements) {
    const ordinal = Number(node.getAttribute('data-ordinal'));
    const active = ordinal === card.ordinal;
    if (active) targets++;
    if (!active && !/^(?:1|true)$/i.test(node.getAttribute('data-occludeInactive') ?? '')) continue;
    const style = maskStyle(node);
    if (style === undefined) return undefined;
    const marker = active ? revealed && !stepwise ? 'ht-io-outline' : 'ht-io-target' : '';
    const step = active && stepwise ? ' data-ht-cloze="' + (targets - 1) + '"' : '';
    masks.push('<span class="ht-io-mask ' + marker + '" style="' + style + '"' + step + '></span>');
  }
  if (!targets) return undefined;
  return { html: '<div>' + (card.fields.Header ?? '') + '</div><div class="ht-io">' + img.outerHTML + masks.join('') +
    '</div>' + (revealed ? '<div>' + (card.fields['Back Extra'] ?? '') + '</div>' : ''),
  count: stepwise ? targets : 0 };
}

const resourceIds: Record<string, string> = {
  'Lecture Notes': 'notes', 'Missed Questions': 'missed', Pathoma: 'pathoma', 'Boards and Beyond': 'bnb',
  'AI HELP': 'aihelp', 'First Aid': 'firstaid', Sketchy: 'sketchy', 'Sketchy 2': 'sketchy2',
  'Sketchy Extra': 'sketchyextra', Picmonic: 'picmonic', Pixorize: 'pixorize', Physeo: 'physeo',
  Bootcamp: 'bootcamp', OME: 'ome', 'Additional Resources': 'additional',
};

function markupFor(card: RichAnkiCard, revealed: boolean) {
  const fields = card.fields;
  const div = (value?: string, name = '') => value ? '<div class="' + name + '" dir="auto">' + value + '</div>' : '';
  if (card.mode === 'io' || card.mode === 'io-one-by-one') return undefined;
  if (card.mode === 'cloze' || card.mode === 'anking') {
    let original = revealed ? card.answer : card.question;
    if (card.editedCloze !== undefined) {
      const text = (value: string) => escapeAnkiMarkup(value).replace(/\n/g, '<br>');
      original = '<div id="text">' + parseAnkiCloze(card.editedCloze, card.ordinal).map(segment => {
        if (segment.type === 'text') return text(segment.text);
        if (!segment.isTarget) return text(segment.answer);
        return '<span class="cloze">' + text(revealed ? segment.answer : '[' + (segment.hint ?? '…') + ']') + '</span>';
      }).join('') + '</div>';
    }
    const source = ankiTemplate(original).content;
    const targets = source.querySelectorAll('#text');
    const region = targets[0] ?? source;
    const clozes = [...region.querySelectorAll('.cloze')];
    if (!clozes.length) return undefined;
    if (revealed && card.oneByOne) {
      clozes.forEach((cloze, index) => {
        cloze.setAttribute('data-ht-cloze', String(index));
        cloze.classList.add('ht-covered');
      });
    }
    // Prefer Anki's rendered cloze spans. They handle the collection's cloze
    // syntax, including nesting and the difference between active ordinals.
    let front = targets[0]?.innerHTML ?? [...source.childNodes].map(node =>
      node.nodeType === Node.ELEMENT_NODE ? (node as Element).outerHTML :
        node.nodeType === Node.TEXT_NODE ? escapeAnkiMarkup(node.textContent ?? '') : '').join('');
    if (!targets.length && !revealed) {
      // Standard Cloze fronts may contain raw answer data in cloze attributes.
      // The frame keeps rendered placeholders and discards those attributes.
      front = front.replace(/<hr\b[^>]*id=["']?answer\b[^>]*>[^]*/i, '');
    }
    let html = '<div id="text" dir="auto">' + front + (card.clozeAttachments ?? '') + '</div>';
    const extra = fields.Extra ?? fields['Back Extra'];
    if (revealed && targets.length && extra) html += '<div class="extra" id="extra" dir="auto">' + extra + '</div>';
    else if (revealed && card.editedExtra !== undefined) html += div(card.editedExtra, 'extra');
    if (revealed && card.mode === 'anking') {
      for (const [name, id] of Object.entries(resourceIds)) {
        if (fields[name]?.trim()) {
          html += '<details><summary>' + escapeAnkiMarkup(name) + '</summary><div id="' + id + '" dir="auto">' +
            fields[name] + '</div></details>';
        }
      }
    }
    return { html, count: revealed && card.oneByOne ? clozes.length : 0 };
  }
  const extras = revealed ? '<hr id="answer">' + div(fields.Explanation, 'ai-explanation') + div(fields.Extra, 'ai-extra') : '';
  const html = {
    basic: () => div(fields.Front) + (revealed ? '<hr id="answer">' + div(fields.Back) : ''),
    typed: () => div(fields.Front) + (revealed ? '<hr id="answer">' + div(fields.Back) : ''),
    word: () => div(fields.Word, 'word') + div(fields.Sentence, 'sentence') + div(fields.Game, 'game') +
      (revealed ? '<hr id="answer">' + div(fields.Phonetic, 'phonetic') + div(fields.Audio, 'audio') +
        div(fields.Meaning, 'meaning') + div(fields.Picture, 'picture') : ''),
    mcq: () => div(fields.Question, 'ai-prompt') + extras,
    match: () => div(fields.Prompt, 'ai-prompt') + extras,
  }[card.mode]();
  return { html, count: 0 };
}

function Mcq({ card, revealed }: { card: RichAnkiCard; revealed: boolean }) {
  const [choice, setChoice] = useState<number>();
  return <div className="grid gap-2">
    {card.choices?.map((text, index) => (
      <button type="button" key={index} dir="auto" aria-pressed={choice === index} disabled={revealed}
        className={control + (choice === index || revealed && index === card.correctIndex
          ? resultStyle(index === card.correctIndex) : '')}
        onClick={() => setChoice(index)}>{stripAnkiHtml(text)}</button>
    ))}
    {choice !== undefined && <p role="status">{choice === card.correctIndex ? 'اختيار صحيح' : 'اختيار غير صحيح'}</p>}
  </div>;
}

function Match({ pairs, revealed }: { pairs: [string, string][]; revealed: boolean }) {
  const [left, setLeft] = useState<number>();
  const [links, setLinks] = useState<Record<number, number>>({});
  const [checked, setChecked] = useState(false);
  const right = useMemo(() => {
    const order = pairs.map((_, index) => index);
    for (let index = order.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [order[index], order[other]] = [order[other], order[index]];
    }
    return order;
  }, [pairs]);
  if (revealed) return <dl className="grid gap-2">{pairs.map(([key, value], index) =>
    <div key={index} className="grid grid-cols-2 gap-3" dir="auto">
      <dt>{stripAnkiHtml(key)}</dt><dd>{stripAnkiHtml(value)}</dd>
    </div>)}</dl>;
  return <div className="grid gap-3">
    <div className="grid grid-cols-2 gap-2" dir="ltr">
      <div className="grid content-start gap-2">{pairs.map(([key], index) =>
        <button type="button" className={control + (index === left ? ' ring-2 ring-[#a36647]' : '')}
          key={index} dir="auto" aria-pressed={left === index} onClick={() => setLeft(index)}>
          {stripAnkiHtml(key)}{links[index] !== undefined ? ' · ' + (index + 1) : ''}
        </button>)}</div>
      <div className="grid content-start gap-2">{right.map(index => {
        const match = Object.entries(links).find(([, value]) => value === index)?.[0];
        return <button type="button" className={control} key={index} disabled={left === undefined} dir="auto"
          onClick={() => {
            if (left === undefined) return;
            setLinks(previous => ({ ...Object.fromEntries(Object.entries(previous).filter(([, value]) => value !== index)), [left]: index }));
            setLeft(undefined);
            setChecked(false);
          }}>{stripAnkiHtml(pairs[index][1])}{match !== undefined ? ' · ' + (Number(match) + 1) : ''}</button>;
      })}</div>
    </div>
    <div className="flex gap-2">
      <button type="button" className={control} disabled={Object.keys(links).length !== pairs.length}
        onClick={() => setChecked(true)}>تحقّق من المطابقة</button>
      <button type="button" className={control} onClick={() => { setLinks({}); setLeft(undefined); setChecked(false); }}>مسح الاختيارات</button>
    </div>
    {checked && <p role="status">المطابقات الصحيحة {pairs.filter((_, index) => links[index] === index).length} / {pairs.length}</p>}
  </div>;
}

function WordPronunciation({ word }: { word: string }) {
  const [voice, setVoice] = useState<SpeechSynthesisVoice>();
  useEffect(() => {
    const speech = window.speechSynthesis;
    if (!speech || typeof SpeechSynthesisUtterance === 'undefined') return;
    const choose = () => {
      const localEnglish = speech.getVoices().filter(candidate => candidate.localService && /^en(?:-|$)/i.test(candidate.lang));
      setVoice(localEnglish.find(candidate => candidate.lang === 'en-US') ?? localEnglish[0]);
    };
    choose();
    speech.addEventListener('voiceschanged', choose);
    return () => speech.removeEventListener('voiceschanged', choose);
  }, []);
  if (!voice) return null;
  return <button type="button" className={control} onClick={() => {
    const speech = new SpeechSynthesisUtterance(stripAnkiHtml(word));
    speech.voice = voice;
    speech.lang = voice.lang;
    window.speechSynthesis.speak(speech);
  }}>نطق الكلمة على الجهاز</button>;
}

export function AnkiRichCard({ card, revealed, media, dark, onReady }: {
  card: RichAnkiCard; revealed: boolean; media: ReadMedia; dark: boolean; onReady: (ready: boolean) => void;
}) {
  const [visible, setVisible] = useState(0);
  const [hideMasks, setHideMasks] = useState(false);
  const [typed, setTyped] = useState('');
  const content = useMemo(
    () => (card.mode === 'io' || card.mode === 'io-one-by-one' ? undefined : markupFor(card, revealed)),
    [card, revealed],
  );
  useEffect(() => {
    if (card.mode !== 'io' && card.mode !== 'io-one-by-one' && !content) onReady(false);
  }, [card.mode, content, onReady]);
  if (card.mode === 'io' || card.mode === 'io-one-by-one') {
    return <AnkiIoViewer card={card} revealed={revealed} media={media} dark={dark} onReady={onReady} TextFrame={CardFrame} />;
  }
  if (!content) return <p role="status">يحتاج قالب البطاقة إلى تطبيق أنكي لعرضه.</p>;
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  return <div className="grid gap-3" data-testid="anki-rich-card" data-anki-mode={card.mode}>
    <CardFrame markup={content.html} css={card.css} dark={dark} media={media} onReady={onReady}
      covered={visible} hideMasks={hideMasks} requireImage={false} />
    {content.count > 0 && <div className="flex flex-wrap gap-2">
      <button type="button" className={control} disabled={visible >= content.count} onClick={() => setVisible(value => value + 1)}>إظهار الحذف التالي</button>
      <button type="button" className={control} onClick={() => setVisible(visible < content.count ? content.count : 0)}>
        {visible < content.count ? 'إظهار الكل' : 'إخفاء الكل'}
      </button>
    </div>}
    {card.mode === 'typed' && (!revealed ?
      <label className="grid gap-1 text-sm">اكتب الإجابة<input dir="auto" className={control} value={typed}
        onChange={event => setTyped(event.target.value)} /></label> : typed.trim() && <p dir="auto" role="status">
      {normalize(typed) === normalize(stripAnkiHtml(card.fields.Back)) ? 'الإجابة مطابقة' : 'إجابتك: ' + typed}
    </p>)}
    {card.mode === 'mcq' && <Mcq card={card} revealed={revealed} />}
    {card.pairs && <Match pairs={card.pairs} revealed={revealed} />}
    {revealed && card.mode === 'word' && !card.fields.Audio?.trim() && <WordPronunciation word={card.fields.Word} />}
  </div>;
}
