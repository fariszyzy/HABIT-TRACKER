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
    const html = '<!doctype html><html><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' +
      'img-src blob:; media-src blob:; font-src blob:; style-src \'unsafe-inline\'; ' +
      'base-uri \'none\'; form-action \'none\'">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>body{margin:0;color:#292524;background:#faf8f4;font:18px system-ui}.nightMode{color:#f5ede5;background:#292524}</style>' +
      '<style>' + modelStyle + '</style>' +
      '<style>html{overflow-wrap:anywhere}body{min-height:0!important;height:auto!important;overflow:auto}' +
      '.ht-card{display:flow-root;padding:12px;box-sizing:border-box}img,svg,audio,video{max-width:100%!important}' +
      'img{height:auto}pre{white-space:pre-wrap}a{cursor:inherit}details{margin:.6em 0;text-align:start}' +
      'summary{cursor:pointer;min-height:24px}.ht-io{position:relative;display:inline-block;max-width:100%;line-height:0}' +
      '.ht-io img{display:block;margin:0!important}.ht-io-mask{position:absolute;box-sizing:border-box;border:2px solid #30291e;background:#fffeba}' +
      '.ht-io-target{background:#ff8b80}.ht-io-outline{background:transparent;border-color:#b03626}' +
      '.ht-io-hide .ht-io-mask{visibility:hidden}.ht-covered{filter:blur(0);color:transparent!important;background:#cda871!important}' +
      '.ht-covered *{visibility:hidden}.ht-missing-image{font:14px system-ui}</style>' +
      '</head><body class="card' + (dark ? ' nightMode night_mode' : '') + '" dir="auto">' +
      '<main class="ht-card" dir="auto">' + output.innerHTML + '</main></body></html>';
    return { html, missing: missing.size, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
