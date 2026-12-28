import { cssUnescape, cssUrlPattern, libraryMediaName, mediaNames, soundPattern } from './ankiMedia';

const tags = new Set(('div span p br hr b strong i em u s strike del ins mark small big sub sup ' +
  'ruby rb rt rp bdi bdo blockquote pre code kbd samp h1 h2 h3 h4 h5 h6 ul ol li dl dt dd ' +
  'table caption thead tbody tfoot tr td th col colgroup figure figcaption center a font details summary ' +
  'img picture source audio video svg g path rect circle ellipse line polyline polygon text tspan defs ' +
  'lineargradient radialgradient stop clippath mask use image').split(' '));
const dropSubtree = new Set('script style template noscript iframe object embed canvas form input select textarea button link meta base'.split(' '));
const attributes = new Set(('id class style dir lang title alt width height rowspan colspan scope valign align ' +
  'color face size open controls loop muted preload viewbox preserveaspectratio d points x y x1 y1 x2 y2 ' +
  'cx cy r rx ry fill stroke opacity fill-opacity stroke-opacity stroke-width stroke-dasharray ' +
  'stroke-linecap stroke-linejoin fill-rule clip-rule clip-path mask transform gradientunits ' +
  'gradienttransform offset stop-color stop-opacity vector-effect data-ht-cloze').split(' '));

function cssWithCachedMedia(css: string, urls: Map<string, string>) {
  return cssUnescape(css).replace(cssUrlPattern, (_whole, quoted, single, bare) => {
    const match = libraryMediaName(quoted ?? single ?? bare);
    const url = match && urls.get(match.name);
    return url ? 'url("' + url + '")' : 'none';
  });
}

export const escapeAnkiMarkup = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function ankiTemplate(markup: string) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  return template;
}

export const ANKI_FRAME_CSP =
  'default-src \'none\'; img-src blob:; media-src blob:; font-src blob:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'';

const SAFE_SURFACE_BG = /^(?:transparent|#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}(?:\.\d+)?(?:\s*,\s*|\s+)\d{1,3}(?:\.\d+)?(?:\s*,\s*|\s+)\d{1,3}(?:\.\d+)?(?:\s*[,/]\s*(?:0|1|0?\.\d+|\d+%))?\s*\))$/i;

export function sanitizeAnkiSurfaceBg(value: string | undefined, dark: boolean): string {
  const trimmed = value?.trim();
  if (trimmed && SAFE_SURFACE_BG.test(trimmed)) return trimmed;
  return dark ? '#2b2c2b' : 'transparent';
}

export function parseCssRgba(value: string): { r: number; g: number; b: number; a: number } | null {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(trimmed);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a: h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1,
      };
    }
    if (h.length === 6 || h.length === 8) {
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      };
    }
    return null;
  }
  const rgb = /^rgba?\(\s*(\d{1,3}(?:\.\d+)?)(?:\s*,\s*|\s+)(\d{1,3}(?:\.\d+)?)(?:\s*,\s*|\s+)(\d{1,3}(?:\.\d+)?)(?:\s*[,/]\s*(\d*\.?\d+%?))?\s*\)$/.exec(trimmed);
  if (!rgb) return null;
  const r = Number(rgb[1]);
  const g = Number(rgb[2]);
  const b = Number(rgb[3]);
  const rawA = rgb[4];
  const a = rawA === undefined ? 1 : rawA.endsWith('%') ? Number(rawA.slice(0, -1)) / 100 : Number(rawA);
  if (![r, g, b, a].every(Number.isFinite)) return null;
  return { r, g, b, a };
}

export function isNearBlackBackground(value: string): boolean {
  const parsed = parseCssRgba(value);
  return Boolean(parsed && parsed.a > 0.2 && parsed.r < 34 && parsed.g < 34 && parsed.b < 34);
}

const POST_BODY_EXEMPT = ':not(table):not(thead):not(tbody):not(tfoot):not(tr):not(th):not(td):not(mark):not(code):not(pre):not(img):not(svg):not(canvas):not(video):not(.cloze):not(.ht-covered):not(.ht-cloze-progressive):not(.ht-cloze-q):not(.ht-cloze-a):not(.ht-io):not(.ht-io-mask):not(.ht-amboss-marker):not(.anki-choice-correct):not(.anki-choice-wrong)';

export function buildPostBodySurfaceOverrideCss(surfaceBg: string): string {
  const safeBg = sanitizeAnkiSurfaceBg(surfaceBg, true);
  return [
    `html,body,#qa,main.ht-card`,
    `:is(.card,.nightMode,.night_mode,#extra,.extra,.prettify-flashcard,.prettify-card,.box)${POST_BODY_EXEMPT}`,
  ].join(',') + `{background-color:${safeBg}!important;background-image:none!important}`;
}

const NEUTRALIZE_EXEMPT_TAGS = new Set([
  'img', 'svg', 'canvas', 'video', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'mark', 'code', 'pre',
]);

const NEUTRALIZE_EXEMPT_CLOSEST =
  'svg,mark,code,pre,.cloze,.ht-covered,.ht-io,.ht-io-mask,.ht-amboss-marker,[class*="ht-cloze-"],[class*="anki-choice-"]';

export function neutralizeNearBlackWrappers(doc: Document): number {
  const main = doc.querySelector('main.ht-card');
  if (!main) return 0;
  const view = doc.defaultView;
  if (!view || typeof view.getComputedStyle !== 'function') return 0;
  let cleared = 0;
  for (const node of main.querySelectorAll('*')) {
    const el = node as HTMLElement;
    const tag = (el.localName ?? el.tagName ?? '').toLowerCase();
    if (NEUTRALIZE_EXEMPT_TAGS.has(tag)) continue;
    if (typeof el.closest === 'function' && el.closest(NEUTRALIZE_EXEMPT_CLOSEST)) continue;
    if (!el.style || typeof el.style.setProperty !== 'function') continue;
    const bg = view.getComputedStyle(el).backgroundColor;
    if (isNearBlackBackground(bg)) {
      el.style.setProperty('background-color', 'transparent', 'important');
      el.style.setProperty('background-image', 'none', 'important');
      cleared += 1;
    }
  }
  return cleared;
}

function relativeLuminance(r: number, g: number, b: number): number {
  const ch = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function rgbaContrastRatio(
  fg: { r: number; g: number; b: number; a: number },
  bg: { r: number; g: number; b: number; a: number },
): number {
  const a = fg.a;
  const fr = fg.r * a + bg.r * (1 - a);
  const fg_ = fg.g * a + bg.g * (1 - a);
  const fb = fg.b * a + bg.b * (1 - a);
  const l1 = relativeLuminance(fr, fg_, fb);
  const l2 = relativeLuminance(bg.r, bg.g, bg.b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case rn:
        h = ((gn - bn) / d) % 6;
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hp >= 0 && hp < 1) { r1 = c; g1 = x; }
  else if (hp >= 1 && hp < 2) { r1 = x; g1 = c; }
  else if (hp >= 2 && hp < 3) { g1 = c; b1 = x; }
  else if (hp >= 3 && hp < 4) { g1 = x; b1 = c; }
  else if (hp >= 4 && hp < 5) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  const m = l - c / 2;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function adjustChromaticLightness(
  fg: { r: number; g: number; b: number; a: number },
  bg: { r: number; g: number; b: number; a: number },
  dark: boolean,
  targetRatio = 4.5,
): string {
  const { h, s, l } = rgbToHsl(fg.r, fg.g, fg.b);
  const step = dark ? 0.02 : -0.02;
  const minL = 0.14;
  const maxL = 0.86;
  let best = { r: fg.r, g: fg.g, b: fg.b };
  let curL = l;
  for (let i = 0; i < 40; i += 1) {
    curL = Math.max(minL, Math.min(maxL, curL + step));
    const candidate = hslToRgb(h, s, curL);
    best = candidate;
    if (rgbaContrastRatio({ ...candidate, a: 1 }, bg) >= targetRatio) {
      break;
    }
    if ((dark && curL >= maxL) || (!dark && curL <= minL)) {
      break;
    }
  }
  return `rgb(${best.r}, ${best.g}, ${best.b})`;
}

const CONTRAST_EXEMPT_CLOSEST =
  'svg,mark,code,pre,.cloze,.ht-covered,.ht-io,.ht-io-mask,.ht-amboss-marker,[class*="ht-cloze-"],[class*="anki-choice-"],summary';

/**
 * Prevents faint/washed-out gray text or lingering opacity animations inside EXTRA
 * and resource note frames (both on initial load and after returning to the Anki tab).
 * Achromatic low-contrast grays (< 4.5:1) are normalized to crisp ink.
 * Intentional chromatic colors (chroma >= 28) are preserved verbatim when legible
 * (>= 2.6:1 light, >= 3.2:1 dark) or lightness-adjusted while keeping their hue/saturation.
 */
export function normalizeLowContrastText(doc: Document, dark: boolean, fallbackBg?: string): number {
  const main = doc.querySelector('main.ht-card');
  if (!main) return 0;
  const view = doc.defaultView;
  if (!view || typeof view.getComputedStyle !== 'function') return 0;

  const targetInk = dark ? '#f4f2eb' : '#1C1917';
  const defaultBgParsed = parseCssRgba(
    fallbackBg ?? view.getComputedStyle(doc.body).backgroundColor ?? (dark ? '#2D2E2A' : '#FCFBF8'),
  ) ?? (dark ? { r: 45, g: 46, b: 42, a: 1 } : { r: 252, g: 251, b: 248, a: 1 });

  const resolveEffectiveBg = (el: HTMLElement) => {
    let cur: HTMLElement | null = el;
    while (cur && cur.nodeType === 1) {
      const parsed = parseCssRgba(view.getComputedStyle(cur).backgroundColor || '');
      if (parsed && parsed.a >= 0.85) return parsed;
      cur = cur.parentElement;
    }
    return defaultBgParsed;
  };

  let fixed = 0;
  const all = [main as HTMLElement, ...Array.from(main.querySelectorAll<HTMLElement>('*'))];
  for (const el of all) {
    const tag = (el.localName ?? el.tagName ?? '').toLowerCase();
    if (NEUTRALIZE_EXEMPT_TAGS.has(tag)) continue;
    if (typeof el.closest === 'function' && el.closest(CONTRAST_EXEMPT_CLOSEST)) continue;
    if (!el.style || typeof el.style.setProperty !== 'function') continue;

    const cs = view.getComputedStyle(el);
    const op = Number.parseFloat(cs.opacity || '1');
    if (Number.isFinite(op) && op < 0.99) {
      el.style.setProperty('opacity', '1', 'important');
      fixed += 1;
    }

    let hasDirectText = false;
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && (child.textContent ?? '').trim().length > 0) {
        hasDirectText = true;
        break;
      }
    }
    if (!hasDirectText) continue;

    const fg = parseCssRgba(cs.color || '');
    if (!fg) continue;
    const bg = resolveEffectiveBg(el);
    const ratio = rgbaContrastRatio(fg, bg);
    const chroma = Math.max(fg.r, fg.g, fg.b) - Math.min(fg.r, fg.g, fg.b);
    if (chroma < 28) {
      if (ratio < 4.5) {
        el.style.setProperty('color', targetInk, 'important');
        fixed += 1;
      }
    } else {
      const minChromaticRatio = dark ? 3.2 : 2.6;
      if (ratio < minChromaticRatio) {
        el.style.setProperty('color', adjustChromaticLightness(fg, bg, dark, 4.5), 'important');
        fixed += 1;
      }
    }
  }
  return fixed;
}

export const ANKI_FRAME_POST_MODEL_OVERRIDE_CSS = [
  'html,html.nightMode,html.night_mode{overflow-wrap:anywhere;background:transparent!important;background-color:transparent!important;background-image:none!important}',
  'main.ht-card,main.ht-card :is(#extra,.extra,.ai-extra,.ai-explanation,.ht-resource-panel-content,#extra *,.extra *,.ai-extra *,.ai-explanation *,.ht-resource-panel-content *){animation:none!important;transition:none!important}',
  'html:has(body.card:not(.nightMode):not(.night_mode)){color-scheme:light!important;background:transparent!important;background-color:transparent!important;background-image:none!important}',
  'html:has(body.nightMode),html:has(body.night_mode),html.nightMode,html.night_mode{color-scheme:dark!important;background:transparent!important;background-color:transparent!important;background-image:none!important}',
  'body,body.card,body.nightMode,body.night_mode{min-height:0!important;height:auto!important;overflow:auto;touch-action:manipulation;margin:0!important;padding:0!important;max-width:100%!important;width:100%!important;background:transparent!important;background-color:transparent!important;background-image:none!important;box-shadow:none!important;border:none!important;color:#1C1917!important}',
  'a,button,summary,[data-ht-cloze],.ht-amboss-marker{touch-action:manipulation}',
  'body.nightMode,body.night_mode{color:#f4f2eb!important}',
  'main.ht-card{display:flow-root;box-sizing:border-box;background:transparent!important;background-color:transparent!important;background-image:none!important;box-shadow:none!important;border:none!important;padding:2px 0!important;color:#1C1917}',
  'body.nightMode main.ht-card,body.night_mode main.ht-card{color:#f4f2eb}',
  'body.card main.ht-card:has(> #extra),body.card main.ht-card:has(> .extra),body.card main.ht-card:has(> .ai-explanation),body.card main.ht-card:has(> .ai-extra){padding:0!important}',
  'body.card main.ht-card:has(.ht-resource-panel-content){padding:14px 16px!important}',
  'body.card main.ht-card #qa,body.card main.ht-card .card,body.card main.ht-card .prettify-flashcard,body.card main.ht-card .prettify-card,body.card main.ht-card #text,body.card main.ht-card #extra,body.card main.ht-card .extra,body.card main.ht-card .ai-extra,body.card main.ht-card .ai-explanation,body.card main.ht-card .ht-resource-panel-content,body.card main.ht-card #notes,body.card main.ht-card #lecture,body.card main.ht-card #missed,body.card main.ht-card #pathoma,body.card main.ht-card #bnb,body.card main.ht-card #aihelp,body.card main.ht-card #firstaid,body.card main.ht-card #sketchy,body.card main.ht-card #sketchy2,body.card main.ht-card #sketchyextra,body.card main.ht-card #picmonic,body.card main.ht-card #pixorize,body.card main.ht-card #physeo,body.card main.ht-card #bootcamp,body.card main.ht-card #ome,body.card main.ht-card #additional,body.card main.ht-card .hints,body.card main.ht-card .box,body.card main.ht-card #front,body.card main.ht-card #back,body.card main.ht-card .text-container,body.card main.ht-card #text :is(.box,#front,#back,.text-container,div:not(.ht-io)),body.card main.ht-card #extra :is(.box,#front,#back,.text-container,div:not(.ht-io)),body.card main.ht-card .extra :is(.box,#front,#back,.text-container,div:not(.ht-io)),body.card main.ht-card .ht-resource-panel-content :is(.box,#front,#back,.text-container,.hints,div:not(.ht-io)){background:transparent!important;background-color:transparent!important;background-image:none!important;box-shadow:none!important;border:none!important}',
  'body.nightMode main.ht-card :is(div,section,article,header,footer,aside,p,blockquote,figure,figcaption,center,ul,ol,li,dl,dt,dd,span,font,b,strong,i,em,u):not(.cloze):not(.ht-covered):not(.ht-io):not(.ht-io-mask):not(.ht-amboss-marker):not(.ht-missing-image):not(.ht-cloze-q):not(.ht-cloze-a),body.night_mode main.ht-card :is(div,section,article,header,footer,aside,p,blockquote,figure,figcaption,center,ul,ol,li,dl,dt,dd,span,font,b,strong,i,em,u):not(.cloze):not(.ht-covered):not(.ht-io):not(.ht-io-mask):not(.ht-amboss-marker):not(.ht-missing-image):not(.ht-cloze-q):not(.ht-cloze-a){background:transparent!important;background-color:transparent!important;background-image:none!important;box-shadow:none!important}',
  'body.nightMode main.ht-card :is(#qa,.card,.nightMode,.night_mode,.prettify-flashcard,.prettify-card,.box,#front,#back,#text,#extra,.extra,.ai-extra,.ai-explanation,.ht-resource-panel-content,#notes,#lecture,#missed,#pathoma,#bnb,#aihelp,#firstaid,#sketchy,#sketchy2,#sketchyextra,#picmonic,#pixorize,#physeo,#bootcamp,#ome,#additional,.hints,.text-container),body.night_mode main.ht-card :is(#qa,.card,.nightMode,.night_mode,.prettify-flashcard,.prettify-card,.box,#front,#back,#text,#extra,.extra,.ai-extra,.ai-explanation,.ht-resource-panel-content,#notes,#lecture,#missed,#pathoma,#bnb,#aihelp,#firstaid,#sketchy,#sketchy2,#sketchyextra,#picmonic,#pixorize,#physeo,#bootcamp,#ome,#additional,.hints,.text-container){background:transparent!important;background-color:transparent!important;background-image:none!important;border-color:#40413e!important;box-shadow:none!important}',
  'body.card main.ht-card #text,body.card main.ht-card #extra,body.card main.ht-card .extra,body.card main.ht-card .ai-extra,body.card main.ht-card .ai-explanation,body.card main.ht-card .box,body.card main.ht-card #front,body.card main.ht-card #back,body.card main.ht-card .text-container{padding:0!important;margin:0!important;border-radius:0!important;max-width:100%!important;width:auto!important}',
  'body.card main.ht-card #text,body.card main.ht-card #extra,body.card main.ht-card .extra,body.card main.ht-card .ai-extra,body.card main.ht-card .ai-explanation{color:#1C1917!important}',
  'body.nightMode main.ht-card #text,body.night_mode main.ht-card #text,body.nightMode main.ht-card #extra,body.night_mode main.ht-card #extra,body.nightMode main.ht-card .extra,body.night_mode main.ht-card .extra,body.nightMode main.ht-card .ai-extra,body.night_mode main.ht-card .ai-extra,body.nightMode main.ht-card .ai-explanation,body.night_mode main.ht-card .ai-explanation{color:#f4f2eb!important}',
  'body.nightMode main.ht-card :is(p,li,dt,dd,h1,h2,h3,h4,h5,h6,blockquote):not(.cloze):not(.cloze *):not([style*="color"]),body.night_mode main.ht-card :is(p,li,dt,dd,h1,h2,h3,h4,h5,h6,blockquote):not(.cloze):not(.cloze *):not([style*="color"]){color:#f4f2eb!important}',
  'body.nightMode main.ht-card a,body.nightMode main.ht-card a:link,body.nightMode main.ht-card a:visited,body.night_mode main.ht-card a,body.night_mode main.ht-card a:link,body.night_mode main.ht-card a:visited{color:#5ebabb!important}',
  'body.nightMode main.ht-card a:hover,body.night_mode main.ht-card a:hover{color:#80d4d3!important}',
  'body.nightMode main.ht-card :is(pre,code,kbd,samp),body.night_mode main.ht-card :is(pre,code,kbd,samp){background:#353633!important;background-color:#353633!important;color:#f4f2eb!important;border:1px solid #40413e!important;border-radius:6px}',
  'body.card main.ht-card #extra,body.card main.ht-card .extra,body.card main.ht-card .ai-extra,body.card main.ht-card .ai-explanation,body.card main.ht-card #extra :is(div,p),body.card main.ht-card .extra :is(div,p){text-align:start!important}',
  'body.card main.ht-card #extra > :first-child,body.card main.ht-card .extra > :first-child{margin-top:0!important}',
  'body.card main.ht-card #extra > :last-child,body.card main.ht-card .extra > :last-child{margin-bottom:0!important}',
  'body.card main.ht-card #text .cloze:not(.ht-covered),body.card main.ht-card .cloze:not(.ht-covered){color:#1D4ED8!important;background:rgba(37,99,235,0.10)!important;background-color:rgba(37,99,235,0.10)!important;padding:2px 8px!important;border-radius:6px!important;font-weight:600;box-decoration-break:clone;-webkit-box-decoration-break:clone}',
  'body.nightMode main.ht-card #text .cloze:not(.ht-covered),body.night_mode main.ht-card #text .cloze:not(.ht-covered),body.nightMode main.ht-card .cloze:not(.ht-covered),body.night_mode main.ht-card .cloze:not(.ht-covered){color:#95d6b3!important;background:#293e34!important;background-color:#293e34!important}',
  'body.card main.ht-card .ht-resource-panel-content,body.card main.ht-card .ht-resource-panel-content > div,body.card main.ht-card .ht-resource-panel-content div:not(.ht-io),body.card main.ht-card .ht-resource-panel-content p,body.card main.ht-card .ht-resource-panel-content figure,body.card main.ht-card .ht-resource-panel-content center,body.card main.ht-card .ht-resource-panel-content :is(section,article,h1,h2,h3,h4,h5,h6),body.card main.ht-card #notes,body.card main.ht-card #lecture,body.card main.ht-card #missed,body.card main.ht-card #pathoma,body.card main.ht-card #bnb,body.card main.ht-card #aihelp,body.card main.ht-card #firstaid,body.card main.ht-card #sketchy,body.card main.ht-card #sketchy2,body.card main.ht-card #sketchyextra,body.card main.ht-card #picmonic,body.card main.ht-card #pixorize,body.card main.ht-card #physeo,body.card main.ht-card #bootcamp,body.card main.ht-card #ome,body.card main.ht-card #additional,body.card main.ht-card .hints{width:100%!important;max-width:100%!important;margin-inline:0!important;margin-left:0!important;margin-right:0!important;padding-inline:0!important;padding-left:0!important;padding-right:0!important;text-indent:0!important;text-align:start!important;float:none!important;box-sizing:border-box!important}',
  'body.card main.ht-card .ht-resource-panel-content{font-size:15px!important;line-height:1.68!important;color:#1C1917!important;text-align:start!important}',
  'body.nightMode main.ht-card .ht-resource-panel-content,body.night_mode main.ht-card .ht-resource-panel-content{color:#f4f2eb!important}',
  'body.card main.ht-card .ht-resource-panel-content > :first-child{margin-top:0!important}',
  'body.card main.ht-card .ht-resource-panel-content > :last-child{margin-bottom:0!important}',
  'body.card main.ht-card .ht-resource-panel-content :is(ul,ol){margin:0.45em 0!important;padding-inline-start:1.25rem!important;padding-inline-end:0!important;text-indent:0!important;text-align:start!important;max-width:100%!important}',
  'body.card main.ht-card .ht-resource-panel-content li{margin:0.25em 0!important;text-indent:0!important;text-align:start!important}',
  'body.card main.ht-card .ht-resource-panel-content table{max-width:100%!important;margin:0.6em auto!important;border-collapse:collapse}',
  'body.card main.ht-card .ht-resource-panel-content :is(th,td){padding:6px 8px;text-align:start}',
  'body.nightMode main.ht-card table,body.night_mode main.ht-card table{border-collapse:separate!important;border-spacing:0!important;width:100%!important;max-width:100%!important;margin:0.75em 0!important;border-radius:12px!important;overflow:hidden!important;border:1px solid #40413e!important;background:#2b2c2b!important;background-color:#2b2c2b!important}',
  'body.nightMode main.ht-card :is(thead,tbody,tfoot,tr),body.night_mode main.ht-card :is(thead,tbody,tfoot,tr){background:transparent!important;background-color:transparent!important}',
  'body.nightMode main.ht-card :is(th,thead td),body.night_mode main.ht-card :is(th,thead td){background:#353633!important;background-color:#353633!important;color:#f4f2eb!important;font-weight:600!important;border-color:#40413e!important;padding:9px 12px!important;text-align:start}',
  'body.nightMode main.ht-card td,body.night_mode main.ht-card td{background:#2b2c2b!important;background-color:#2b2c2b!important;color:#f4f2eb!important;border-top:1px solid #40413e!important;border-color:#40413e!important;padding:9px 12px!important;text-align:start}',
  'body.nightMode main.ht-card tbody tr:nth-child(even) td,body.night_mode main.ht-card tbody tr:nth-child(even) td{background:#262726!important;background-color:#262726!important}',
  'img,svg,audio,video{max-width:100%!important}',
  '.ht-resource-panel-content img,.ht-card img{display:block!important;margin:10px auto!important;max-width:100%!important;width:auto!important;height:auto!important;float:none!important;border-radius:12px}',
  'body.nightMode main.ht-card img:not(.ht-io img),body.night_mode main.ht-card img:not(.ht-io img){background:#eef0f3!important;background-color:#eef0f3!important;border:1px solid #585953!important;border-radius:12px!important;filter:brightness(0.93) contrast(1.03)!important}',
  'pre{white-space:pre-wrap}a{cursor:inherit}details{margin:.6em 0;text-align:start}summary{cursor:pointer;min-height:24px}',
  '.ht-io{position:relative;display:inline-block;max-width:100%;line-height:0}',
  '.ht-card .ht-io img,.ht-io img{display:block!important;margin:0!important;border-radius:0!important;max-width:100%!important;width:auto!important;height:auto!important}',
  '.ht-io-mask{position:absolute;box-sizing:border-box;border:2px solid #30291e;background:#fffeba}',
  '.ht-io-target{background:#ff8b80}.ht-io-outline{background:transparent;border-color:#b03626}',
  '.ht-io-hide .ht-io-mask{visibility:hidden}',
  '.ht-covered{filter:blur(0);color:transparent!important;background:#EFE7DA!important}',
  'body.nightMode .ht-covered,body.night_mode .ht-covered{background:rgba(215,192,144,0.11)!important}',
  '.ht-covered *{visibility:hidden}.ht-missing-image{font:14px system-ui}',
].join('');

export async function createAnkiFrame(
  markup: string, css: string, dark: boolean, readMedia: (name: string) => Promise<Blob | undefined>,
  surfaceBg?: string,
) {
  const urls = new Map<string, string>();
  const missing = new Set<string>();
  const dispose = () => { for (const url of urls.values()) URL.revokeObjectURL(url); };
  try {
    const entries = new Set([...mediaNames(markup), ...mediaNames(css)]);
    for (const name of entries) {
      const blob = await readMedia(name);
      if (blob) urls.set(name, URL.createObjectURL(blob));
      else missing.add(name);
    }
    const link = (value: string) => {
      const local = libraryMediaName(value);
      return local ? urls.get(local.name) : undefined;
    };
    const input = ankiTemplate(markup);
    const output = ankiTemplate('');
    const doc = output.content.ownerDocument;
    function copy(node: Node, parent: Element | DocumentFragment) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? '';
        let start = 0;
        for (const match of text.matchAll(soundPattern)) {
          parent.append(text.slice(start, match.index));
          const url = link(match[1]);
          if (url) {
            const audio = doc.createElement('audio');
            audio.controls = true;
            audio.preload = 'metadata';
            audio.src = url;
            parent.append(audio);
          } else if (libraryMediaName(match[1])) {
            parent.append(' [الصوت غير محفوظ] ');
          }
          start = match.index + match[0].length;
        }
        parent.append(text.slice(start));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const old = node as Element;
      const tag = old.localName.toLowerCase();
      if (dropSubtree.has(tag)) return;
      if (!tags.has(tag)) {
        for (const child of old.childNodes) copy(child, parent);
        return;
      }
      const isSvg = old.namespaceURI === 'http://www.w3.org/2000/svg';
      const next = isSvg ? doc.createElementNS(old.namespaceURI, old.localName) : doc.createElement(tag);
      for (const attr of old.attributes) {
        const key = attr.name.toLowerCase();
        if (key === 'src' || key === 'poster' || (isSvg && ['href', 'xlink:href'].includes(key))) {
          if (!['img', 'source', 'audio', 'video', 'image', 'use'].includes(tag)) continue;
          const url = isSvg && /^#[\w.:-]+$/.test(attr.value) ? attr.value : tag === 'use' ? undefined : link(attr.value);
          if (url) next.setAttribute(key === 'xlink:href' ? 'href' : key, url);
        } else if (key === 'srcset' && (tag === 'img' || tag === 'source')) {
          const sources = attr.value.split(',').flatMap(part => {
            const [name, size] = part.trim().split(/\s+/);
            const url = link(name);
            return url ? [url + (size && /^\d+(?:\.\d+)?[wx]$/.test(size) ? ' ' + size : '')] : [];
          });
          if (sources.length) next.setAttribute('srcset', sources.join(', '));
        } else if (attributes.has(key)) {
          next.setAttribute(attr.name, key === 'style' || /url\s*\(/i.test(attr.value)
            ? cssWithCachedMedia(attr.value, urls) : attr.value);
        }
      }
      if (tag === 'img' && !next.hasAttribute('src') && !next.hasAttribute('srcset')) {
        const name = old.getAttribute('src') ?? '';
        if (libraryMediaName(name)) {
          const placeholder = doc.createElement('span');
          placeholder.className = 'ht-missing-image';
          placeholder.textContent = '[الصورة غير محفوظة]';
          parent.append(placeholder);
        }
        return;
      }
      if (tag === 'audio' || tag === 'video') next.setAttribute('controls', '');
      for (const child of old.childNodes) copy(child, next);
      parent.append(next);
    }
    for (const node of input.content.childNodes) copy(node, output.content);
    const modelStyle = cssWithCachedMedia(css, urls)
      .replace(/@import\s+(?:url\([^;]*?\)|"[^"]*"|'[^']*'|none)[^;]*;?/gi, '')
      .replace(/<\/style/gi, '<\\/style');
    const scheme = dark ? 'dark' : 'light';
    const resolvedSurfaceBg = sanitizeAnkiSurfaceBg(surfaceBg, dark);
    const postBodyCss = buildPostBodySurfaceOverrideCss(resolvedSurfaceBg);
    const html = '<!doctype html><html style="color-scheme:' + scheme + ';background-color:' + resolvedSurfaceBg + '"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="' + ANKI_FRAME_CSP + '">' +
      '<meta name="color-scheme" content="' + scheme + '">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>:root,html{color-scheme:' + scheme + ';background-color:' + resolvedSurfaceBg + '!important;background-image:none!important}body{margin:0;color:#1C1917;background-color:' + resolvedSurfaceBg + ';font:17px system-ui,-apple-system,sans-serif}.nightMode,.night_mode{color:#f4f2eb;background-color:' + resolvedSurfaceBg + '}</style>' +
      '<style>' + modelStyle + '</style>' +
      '<style>' + ANKI_FRAME_POST_MODEL_OVERRIDE_CSS + '</style>' +
      '</head><body class="card' + (dark ? ' nightMode night_mode' : '') + '" dir="auto">' +
      '<main class="ht-card" dir="auto">' + output.innerHTML + '</main>' +
      '<style id="ht-post-body-override">' + postBodyCss + '</style>' +
      '</body></html>';
    return { html, missing: missing.size, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
