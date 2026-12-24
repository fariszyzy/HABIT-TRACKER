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

export async function createAnkiFrame(
  markup: string, css: string, dark: boolean, readMedia: (name: string) => Promise<Blob | undefined>,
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
    const postModelOverrideCss = [
      'html{overflow-wrap:anywhere;background:transparent!important;background-color:transparent!important}',
      'html:has(body.nightMode),html:has(body.night_mode){color-scheme:dark;background:transparent!important;background-color:transparent!important}',
      'body,body.card,body.nightMode,body.night_mode{min-height:0!important;height:auto!important;overflow:auto;margin:0!important;padding:0!important;max-width:100%!important;width:100%!important;background:transparent!important;background-color:transparent!important;box-shadow:none!important;border:none!important;color:#1C1917!important}',
      'body.nightMode,body.night_mode{color:#F5EFE7!important}',
      'main.ht-card{display:flow-root;box-sizing:border-box;background:transparent!important;background-color:transparent!important;box-shadow:none!important;border:none!important;padding:2px 0!important;color:#1C1917}',
      'body.nightMode main.ht-card,body.night_mode main.ht-card{color:#F5EFE7}',
      'body.card main.ht-card:has(> #extra),body.card main.ht-card:has(> .extra),body.card main.ht-card:has(> .ai-explanation),body.card main.ht-card:has(> .ai-extra){padding:0!important}',
      'body.card main.ht-card:has(.ht-resource-panel-content){padding:14px 16px!important}',
      'body.card main.ht-card #text,body.card main.ht-card #extra,body.card main.ht-card .extra,body.card main.ht-card .ai-extra,body.card main.ht-card .ai-explanation,body.card main.ht-card .ht-resource-panel-content,body.card main.ht-card #notes,body.card main.ht-card #lecture,body.card main.ht-card #missed,body.card main.ht-card #pathoma,body.card main.ht-card #bnb,body.card main.ht-card #aihelp,body.card main.ht-card #firstaid,body.card main.ht-card #sketchy,body.card main.ht-card #sketchy2,body.card main.ht-card #sketchyextra,body.card main.ht-card #picmonic,body.card main.ht-card #pixorize,body.card main.ht-card #physeo,body.card main.ht-card #bootcamp,body.card main.ht-card #ome,body.card main.ht-card #additional,body.card main.ht-card .hints,body.card main.ht-card .box,body.card main.ht-card #front,body.card main.ht-card #back,body.card main.ht-card .text-container,body.card main.ht-card #text :is(.box,#front,#back,.text-container,div:not(.ht-io)),body.card main.ht-card #extra :is(.box,#front,#back,.text-container,div:not(.ht-io)),body.card main.ht-card .extra :is(.box,#front,#back,.text-container,div:not(.ht-io)),body.card main.ht-card .ht-resource-panel-content :is(.box,#front,#back,.text-container,.hints,div:not(.ht-io)){background:transparent!important;background-color:transparent!important;box-shadow:none!important;border:none!important}',
      'body.card main.ht-card #text,body.card main.ht-card #extra,body.card main.ht-card .extra,body.card main.ht-card .ai-extra,body.card main.ht-card .ai-explanation,body.card main.ht-card .box,body.card main.ht-card #front,body.card main.ht-card #back,body.card main.ht-card .text-container{padding:0!important;margin:0!important;border-radius:0!important;max-width:100%!important;width:auto!important}',
      'body.card main.ht-card #text,body.card main.ht-card #extra,body.card main.ht-card .extra,body.card main.ht-card .ai-extra,body.card main.ht-card .ai-explanation{color:#1C1917!important}',
      'body.nightMode main.ht-card #text,body.night_mode main.ht-card #text,body.nightMode main.ht-card #extra,body.night_mode main.ht-card #extra,body.nightMode main.ht-card .extra,body.night_mode main.ht-card .extra,body.nightMode main.ht-card .ai-extra,body.night_mode main.ht-card .ai-extra,body.nightMode main.ht-card .ai-explanation,body.night_mode main.ht-card .ai-explanation{color:#F5EFE7!important}',
      'body.card main.ht-card #extra,body.card main.ht-card .extra,body.card main.ht-card .ai-extra,body.card main.ht-card .ai-explanation,body.card main.ht-card #extra :is(div,p),body.card main.ht-card .extra :is(div,p){text-align:start!important}',
      'body.card main.ht-card #extra > :first-child,body.card main.ht-card .extra > :first-child{margin-top:0!important}',
      'body.card main.ht-card #extra > :last-child,body.card main.ht-card .extra > :last-child{margin-bottom:0!important}',
      'body.card main.ht-card #text .cloze:not(.ht-covered),body.card main.ht-card .cloze:not(.ht-covered){color:#1D4ED8!important;background:rgba(37,99,235,0.10)!important;background-color:rgba(37,99,235,0.10)!important;padding:2px 8px!important;border-radius:6px!important;font-weight:600;box-decoration-break:clone;-webkit-box-decoration-break:clone}',
      'body.nightMode main.ht-card #text .cloze:not(.ht-covered),body.night_mode main.ht-card #text .cloze:not(.ht-covered),body.nightMode main.ht-card .cloze:not(.ht-covered),body.night_mode main.ht-card .cloze:not(.ht-covered){color:#93C5FD!important;background:rgba(96,165,250,0.16)!important;background-color:rgba(96,165,250,0.16)!important}',
      'body.card main.ht-card .ht-resource-panel-content,body.card main.ht-card .ht-resource-panel-content > div,body.card main.ht-card .ht-resource-panel-content div:not(.ht-io),body.card main.ht-card .ht-resource-panel-content p,body.card main.ht-card .ht-resource-panel-content figure,body.card main.ht-card .ht-resource-panel-content center,body.card main.ht-card .ht-resource-panel-content :is(section,article,h1,h2,h3,h4,h5,h6),body.card main.ht-card #notes,body.card main.ht-card #lecture,body.card main.ht-card #missed,body.card main.ht-card #pathoma,body.card main.ht-card #bnb,body.card main.ht-card #aihelp,body.card main.ht-card #firstaid,body.card main.ht-card #sketchy,body.card main.ht-card #sketchy2,body.card main.ht-card #sketchyextra,body.card main.ht-card #picmonic,body.card main.ht-card #pixorize,body.card main.ht-card #physeo,body.card main.ht-card #bootcamp,body.card main.ht-card #ome,body.card main.ht-card #additional,body.card main.ht-card .hints{width:100%!important;max-width:100%!important;margin-inline:0!important;margin-left:0!important;margin-right:0!important;padding-inline:0!important;padding-left:0!important;padding-right:0!important;text-indent:0!important;text-align:start!important;float:none!important;box-sizing:border-box!important}',
      'body.card main.ht-card .ht-resource-panel-content{font-size:15px!important;line-height:1.68!important;color:#1C1917!important;text-align:start!important}',
      'body.nightMode main.ht-card .ht-resource-panel-content,body.night_mode main.ht-card .ht-resource-panel-content{color:#F5EFE7!important}',
      'body.card main.ht-card .ht-resource-panel-content > :first-child{margin-top:0!important}',
      'body.card main.ht-card .ht-resource-panel-content > :last-child{margin-bottom:0!important}',
      'body.card main.ht-card .ht-resource-panel-content :is(ul,ol){margin:0.45em 0!important;padding-inline-start:1.25rem!important;padding-inline-end:0!important;text-indent:0!important;text-align:start!important;max-width:100%!important}',
      'body.card main.ht-card .ht-resource-panel-content li{margin:0.25em 0!important;text-indent:0!important;text-align:start!important}',
      'body.card main.ht-card .ht-resource-panel-content table{max-width:100%!important;margin:0.6em auto!important;border-collapse:collapse}',
      'body.card main.ht-card .ht-resource-panel-content :is(th,td){padding:6px 8px;text-align:start}',
      'img,svg,audio,video{max-width:100%!important}',
      '.ht-resource-panel-content img,.ht-card img{display:block!important;margin:10px auto!important;max-width:100%!important;width:auto!important;height:auto!important;float:none!important;border-radius:10px}',
      'pre{white-space:pre-wrap}a{cursor:inherit}details{margin:.6em 0;text-align:start}summary{cursor:pointer;min-height:24px}',
      '.ht-io{position:relative;display:inline-block;max-width:100%;line-height:0}',
      '.ht-card .ht-io img,.ht-io img{display:block!important;margin:0!important;border-radius:0!important;max-width:100%!important;width:auto!important;height:auto!important}',
      '.ht-io-mask{position:absolute;box-sizing:border-box;border:2px solid #30291e;background:#fffeba}',
      '.ht-io-target{background:#ff8b80}.ht-io-outline{background:transparent;border-color:#b03626}',
      '.ht-io-hide .ht-io-mask{visibility:hidden}',
      '.ht-covered{filter:blur(0);color:transparent!important;background:#EFE7DA!important}',
      'body.nightMode .ht-covered,body.night_mode .ht-covered{background:rgba(201,164,123,0.16)!important}',
      '.ht-covered *{visibility:hidden}.ht-missing-image{font:14px system-ui}',
    ].join('');
    const html = '<!doctype html><html><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' +
      'img-src blob:; media-src blob:; font-src blob:; style-src \'unsafe-inline\'; ' +
      'base-uri \'none\'; form-action \'none\'">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>body{margin:0;color:#1C1917;background:transparent;font:17px system-ui,-apple-system,sans-serif}.nightMode,.night_mode{color:#F5EFE7;background:transparent}</style>' +
      '<style>' + modelStyle + '</style>' +
      '<style>' + postModelOverrideCss + '</style>' +
      '</head><body class="card' + (dark ? ' nightMode night_mode' : '') + '" dir="auto">' +
      '<main class="ht-card" dir="auto">' + output.innerHTML + '</main></body></html>';
    return { html, missing: missing.size, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
