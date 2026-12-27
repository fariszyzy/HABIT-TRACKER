import { libraryMediaName, validateSvgMarkup } from './ankiMedia.ts';

export type IoShapeType = 'rect' | 'ellipse' | 'polygon';

export interface IoMask {
  id: string;
  ordinal: number; // 1-based (c1 = 1, c2 = 2, ...)
  shape: IoShapeType;
  left: number;   // 0..1 (for ellipse: top-left of bounding box)
  top: number;    // 0..1 (for ellipse: top-left of bounding box)
  width: number;  // 0..1 (for ellipse: 2 * rx)
  height: number; // 0..1 (for ellipse: 2 * ry)
  points?: [number, number][]; // absolute 0..1 coordinates for polygons
  angle?: number;
}

export interface ParsedNativeIo {
  masks: IoMask[];
  occludeInactive: boolean;
  source: 'field' | 'html';
}

export interface ClosetRect {
  id: string;
  ordinal: number; // 0-based from [[rect0::...]]
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LegacyIoMaskNames {
  questionMaskName?: string;
  answerMaskName?: string;
  originalMaskName?: string;
}

export interface ParsedLegacyIoSvg {
  masks: IoMask[];
  width: number;
  height: number;
}

const MAX_IO_MASKS = 400;

export const clamp01 = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

const parseUnit = (raw: string | undefined | null): number => {
  if (raw === undefined || raw === null) return NaN;
  const trimmed = raw.trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?$/i.test(trimmed)) return NaN;
  const num = Number(trimmed);
  return num >= 0 && num <= 1.0001 ? clamp01(num) : NaN;
};

const formatCoord = (value: number): string => clamp01(value).toFixed(4);

const formatClosetCoord = (value: number): string => {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  const rounded = Math.round(safe * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
};

function decodeAttrEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function parsePolygonPoints(raw: string | undefined | null, offsetLeft = 0, offsetTop = 0, rebase = false):
  { points: [number, number][]; left: number; top: number; width: number; height: number } | undefined {
  if (!raw) return undefined;
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 3 || tokens.length > 200) return undefined;
  const pairs: [number, number][] = [];
  for (const token of tokens) {
    const parts = token.split(',');
    if (parts.length !== 2) return undefined;
    const x = parseUnit(parts[0]);
    const y = parseUnit(parts[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    pairs.push([x, y]);
  }
  const minX = Math.min(...pairs.map(([x]) => x));
  const minY = Math.min(...pairs.map(([, y]) => y));
  const points: [number, number][] = rebase
    ? pairs.map(([x, y]) => [x - minX + offsetLeft, y - minY + offsetTop])
    : pairs;
  if (points.some(([x, y]) => x > 1.001 || y > 1.001)) return undefined;
  const area = points.reduce((sum, [x, y], index) => {
    const [nx, ny] = points[(index + 1) % points.length];
    return sum + x * ny - y * nx;
  }, 0);
  if (Math.abs(area) < 1e-8) return undefined;
  const clamped: [number, number][] = points.map(([x, y]) => [clamp01(x), clamp01(y)]);
  const left = Math.min(...clamped.map(([x]) => x));
  const top = Math.min(...clamped.map(([, y]) => y));
  const right = Math.max(...clamped.map(([x]) => x));
  const bottom = Math.max(...clamped.map(([, y]) => y));
  return { points: clamped, left, top, width: right - left, height: bottom - top };
}

function parseOcclusionDirectives(raw: string): ParsedNativeIo | undefined {
  const pattern = /\{\{c([1-9]\d{0,3})::image-occlusion:([a-z]+):([^}]+)\}\}/gi;
  const masks: IoMask[] = [];
  let occludeInactive = false;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(raw)) !== null) {
    if (masks.length >= MAX_IO_MASKS) return undefined;
    const ordinal = Number(match[1]);
    const shapeRaw = match[2].toLowerCase();
    const params: Record<string, string> = {};
    for (const part of match[3].split(':')) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      params[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
    }
    if (params.oi !== undefined && /^(?:1|true)$/i.test(params.oi)) {
      occludeInactive = true;
    }
    const angle = params.angle !== undefined ? Number(params.angle) : 0;
    if (!Number.isFinite(angle)) return undefined;

    const id = `io-${ordinal}-${index++}`;
    if (shapeRaw === 'rect') {
      const left = parseUnit(params.left);
      const top = parseUnit(params.top);
      const width = parseUnit(params.width);
      const height = parseUnit(params.height);
      if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(width) || !Number.isFinite(height)) {
        return undefined;
      }
      if (width <= 0 || height <= 0 || left + width > 1.001 || top + height > 1.001) return undefined;
      masks.push({ id, ordinal, shape: 'rect', left, top, width: Math.min(width, 1 - left), height: Math.min(height, 1 - top), ...(angle ? { angle } : {}) });
    } else if (shapeRaw === 'ellipse') {
      const left = parseUnit(params.left);
      const top = parseUnit(params.top);
      const rx = parseUnit(params.rx);
      const ry = parseUnit(params.ry);
      if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(rx) || !Number.isFinite(ry)) {
        return undefined;
      }
      const width = rx * 2;
      const height = ry * 2;
      if (width <= 0 || height <= 0 || left + width > 1.001 || top + height > 1.001) return undefined;
      masks.push({ id, ordinal, shape: 'ellipse', left, top, width: Math.min(width, 1 - left), height: Math.min(height, 1 - top), ...(angle ? { angle } : {}) });
    } else if (shapeRaw === 'poly' || shapeRaw === 'polygon') {
      const offsetLeft = params.left !== undefined ? parseUnit(params.left) : 0;
      const offsetTop = params.top !== undefined ? parseUnit(params.top) : 0;
      if (!Number.isFinite(offsetLeft) || !Number.isFinite(offsetTop)) return undefined;
      const poly = parsePolygonPoints(params.points, offsetLeft, offsetTop, params.left !== undefined || params.top !== undefined);
      if (!poly) return undefined;
      masks.push({ id, ordinal, shape: 'polygon', left: poly.left, top: poly.top, width: poly.width, height: poly.height, points: poly.points, ...(angle ? { angle } : {}) });
    } else {
      return undefined;
    }
  }

  return masks.length > 0 ? { masks, occludeInactive, source: 'field' } : undefined;
}

function parseAttributes(tagOpen: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(tagOpen)) !== null) {
    attrs[match[1].toLowerCase()] = decodeAttrEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function parseRenderedQuestionHtml(html: string): ParsedNativeIo | undefined {
  const masks: IoMask[] = [];
  let occludeInactive = false;
  const tagPattern = /<[a-zA-Z][^>]*\bdata-shape\s*=[^>]*>/gi;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = tagPattern.exec(html)) !== null) {
    if (masks.length >= MAX_IO_MASKS) return undefined;
    const attrs = parseAttributes(match[0]);
    const ordinalRaw = attrs['data-ordinal'];
    const shapeRaw = attrs['data-shape']?.toLowerCase();
    if (!ordinalRaw || !shapeRaw) continue;
    const ordinal = Number(ordinalRaw);
    if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 9999) return undefined;
    if (/^(?:1|true)$/i.test(attrs['data-occludeinactive'] ?? '')) occludeInactive = true;
    const angle = attrs['data-angle'] !== undefined ? Number(attrs['data-angle']) : 0;
    if (!Number.isFinite(angle)) return undefined;

    const left = parseUnit(attrs['data-left'] ?? '0');
    const top = parseUnit(attrs['data-top'] ?? '0');
    if (!Number.isFinite(left) || !Number.isFinite(top)) return undefined;

    const id = `io-html-${ordinal}-${index++}`;
    if (shapeRaw === 'rect') {
      const width = parseUnit(attrs['data-width']);
      const height = parseUnit(attrs['data-height']);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 ||
          left + width > 1.001 || top + height > 1.001) return undefined;
      masks.push({ id, ordinal, shape: 'rect', left, top, width: Math.min(width, 1 - left), height: Math.min(height, 1 - top), ...(angle ? { angle } : {}) });
    } else if (shapeRaw === 'ellipse') {
      const rx = parseUnit(attrs['data-rx']);
      const ry = parseUnit(attrs['data-ry']);
      if (!Number.isFinite(rx) || !Number.isFinite(ry)) return undefined;
      const width = rx * 2;
      const height = ry * 2;
      if (width <= 0 || height <= 0 || left + width > 1.001 || top + height > 1.001) return undefined;
      masks.push({ id, ordinal, shape: 'ellipse', left, top, width: Math.min(width, 1 - left), height: Math.min(height, 1 - top), ...(angle ? { angle } : {}) });
    } else if (shapeRaw === 'polygon' || shapeRaw === 'poly') {
      const poly = parsePolygonPoints(attrs['data-points'], left, top, true);
      if (!poly) return undefined;
      masks.push({ id, ordinal, shape: 'polygon', left: poly.left, top: poly.top, width: poly.width, height: poly.height, points: poly.points, ...(angle ? { angle } : {}) });
    } else {
      return undefined;
    }
  }

  return masks.length > 0 ? { masks, occludeInactive, source: 'html' } : undefined;
}

export function parseNativeIo(occlusionField?: string, renderedQuestionHtml?: string): ParsedNativeIo | undefined {
  if (occlusionField) {
    const fromField = parseOcclusionDirectives(occlusionField);
    if (fromField) return fromField;
  }
  if (renderedQuestionHtml) {
    return parseRenderedQuestionHtml(renderedQuestionHtml);
  }
  return undefined;
}

export function serializeNativeIo(masks: IoMask[], hideAllGuessOne: boolean): string {
  const oi = hideAllGuessOne ? 1 : 0;
  return masks.flatMap(mask => {
    const ordinal = Math.max(1, Math.floor(mask.ordinal));
    const anglePart = mask.angle && Number.isFinite(mask.angle) ? `:angle=${mask.angle}` : '';
    if (mask.shape === 'rect') {
      const left = clamp01(mask.left);
      const top = clamp01(mask.top);
      const width = clamp01(Math.min(mask.width, 1 - left));
      const height = clamp01(Math.min(mask.height, 1 - top));
      if (width <= 0 || height <= 0) return [];
      const roundedLeft = Number(formatCoord(left));
      const roundedTop = Number(formatCoord(top));
      const safeWidth = Math.min(width, Math.max(0, 1 - roundedLeft));
      const safeHeight = Math.min(height, Math.max(0, 1 - roundedTop));
      if (safeWidth <= 0 || safeHeight <= 0) return [];
      return [`{{c${ordinal}::image-occlusion:rect:left=${formatCoord(roundedLeft)}:top=${formatCoord(roundedTop)}:width=${formatCoord(safeWidth)}:height=${formatCoord(safeHeight)}${anglePart}:oi=${oi}}}`];
    }
    if (mask.shape === 'ellipse') {
      const left = clamp01(mask.left);
      const top = clamp01(mask.top);
      const width = clamp01(Math.min(mask.width, 1 - left));
      const height = clamp01(Math.min(mask.height, 1 - top));
      if (width <= 0 || height <= 0) return [];
      const roundedLeft = Number(formatCoord(left));
      const roundedTop = Number(formatCoord(top));
      const rx = Math.floor(Math.min(width / 2, (1 - roundedLeft) / 2) * 10000) / 10000;
      const ry = Math.floor(Math.min(height / 2, (1 - roundedTop) / 2) * 10000) / 10000;
      if (rx <= 0 || ry <= 0) return [];
      return [`{{c${ordinal}::image-occlusion:ellipse:left=${formatCoord(roundedLeft)}:top=${formatCoord(roundedTop)}:rx=${formatCoord(rx)}:ry=${formatCoord(ry)}${anglePart}:oi=${oi}}}`];
    }
    if (mask.shape === 'polygon' && mask.points && mask.points.length >= 3 && mask.points.length <= 200) {
      const clampedPts: [number, number][] = mask.points
        .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
        .map(([x, y]) => [clamp01(x), clamp01(y)]);
      if (clampedPts.length < 3) return [];
      const area = clampedPts.reduce((sum, [x, y], index) => {
        const [nx, ny] = clampedPts[(index + 1) % clampedPts.length];
        return sum + x * ny - y * nx;
      }, 0);
      if (Math.abs(area) < 1e-8) return [];
      const pts = clampedPts.map(([x, y]) => `${formatCoord(x)},${formatCoord(y)}`).join(' ');
      return [`{{c${ordinal}::image-occlusion:poly:points=${pts}${anglePart}:oi=${oi}}}`];
    }
    return [];
  }).join('<br>');
}

export function nativeIoOrdinals(masks: IoMask[]): string[] {
  const unique = [...new Set(masks.map(mask => Math.max(1, Math.floor(mask.ordinal)) - 1))];
  unique.sort((a, b) => a - b);
  return unique.map(String);
}

export function parseClosetIoOneByOne(i0Field?: string): ClosetRect[] {
  if (!i0Field) return [];
  const pattern = /\[\[rect(\d+)::([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+)\]\]/g;
  const rects: ClosetRect[] = [];
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(i0Field)) !== null) {
    const ordinal = Number(match[1]);
    const x = Number(match[2]);
    const y = Number(match[3]);
    const width = Number(match[4]);
    const height = Number(match[5]);
    if (!Number.isInteger(ordinal) || !Number.isFinite(x) || !Number.isFinite(y) ||
        !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      continue;
    }
    rects.push({ id: `closet-${ordinal}-${index++}`, ordinal, x, y, width, height });
  }
  return rects.sort((a, b) => a.ordinal - b.ordinal);
}

/**
 * Serializes Closet `IO-one by one` rectangles back into Anki's `I0` field format.
 */
export function serializeIoOneByOne(rects: readonly ClosetRect[]): string {
  return [...rects]
    .filter(r =>
      Number.isInteger(r.ordinal) && r.ordinal >= 0 &&
      Number.isFinite(r.x) && Number.isFinite(r.y) &&
      Number.isFinite(r.width) && Number.isFinite(r.height) &&
      r.width > 0 && r.height > 0,
    )
    .sort((a, b) => a.ordinal - b.ordinal)
    .map(r => `[[rect${r.ordinal}::${formatClosetCoord(r.x)},${formatClosetCoord(r.y)},${formatClosetCoord(r.width)},${formatClosetCoord(r.height)}]]`)
    .join(' ');
}

export function closetRectsToIoMasks(rects: readonly ClosetRect[], imgWidth: number, imgHeight: number): IoMask[] {
  const safeW = imgWidth > 0 ? imgWidth : 1;
  const safeH = imgHeight > 0 ? imgHeight : 1;
  return rects.map((r, idx) => {
    const left = clamp01(r.x / safeW);
    const top = clamp01(r.y / safeH);
    const width = clamp01(Math.min(r.width / safeW, 1 - left));
    const height = clamp01(Math.min(r.height / safeH, 1 - top));
    return {
      id: r.id || `closet-${r.ordinal}-${idx}`,
      ordinal: Math.max(1, r.ordinal + 1),
      shape: 'rect' as const,
      left,
      top,
      width,
      height,
    };
  });
}

export function ioMasksToClosetRects(masks: readonly IoMask[], imgWidth: number, imgHeight: number): ClosetRect[] {
  const safeW = imgWidth > 0 ? imgWidth : 1;
  const safeH = imgHeight > 0 ? imgHeight : 1;
  return masks.flatMap((mask, idx) => {
    const left = clamp01(mask.left);
    const top = clamp01(mask.top);
    const width = clamp01(Math.min(mask.width, 1 - left));
    const height = clamp01(Math.min(mask.height, 1 - top));
    if (width <= 0 || height <= 0) return [];
    return [{
      id: mask.id || `closet-mask-${idx}`,
      ordinal: Math.max(0, Math.floor(mask.ordinal) - 1),
      x: left * safeW,
      y: top * safeH,
      width: width * safeW,
      height: height * safeH,
    }];
  });
}

export function extractIoImageName(imageField?: string): string | undefined {
  if (!imageField) return undefined;
  const imgMatch = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(imageField);
  const raw = imgMatch?.[1] ?? imgMatch?.[2] ?? imgMatch?.[3];
  if (!raw) return undefined;
  return libraryMediaName(decodeAttrEntities(raw))?.name;
}

export function extractLegacyIoMaskNames(fields: Record<string, string>): LegacyIoMaskNames {
  return {
    questionMaskName: extractIoImageName(fields['Question Mask']),
    answerMaskName: extractIoImageName(fields['Answer Mask']),
    originalMaskName: extractIoImageName(fields['Original Mask']),
  };
}

export function parseSvgViewBox(svgText: string): { width: number; height: number } | undefined {
  const openTag = /<svg\b[^>]*>/i.exec(svgText)?.[0];
  if (!openTag) return undefined;
  const attrs = parseAttributes(openTag);
  const parsePx = (value: string | undefined) => {
    if (!value) return NaN;
    const m = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(value);
    return m ? Number(m[1]) : NaN;
  };
  const explicitW = parsePx(attrs.width);
  const explicitH = parsePx(attrs.height);
  if (Number.isFinite(explicitW) && explicitW > 0 && Number.isFinite(explicitH) && explicitH > 0) {
    return { width: explicitW, height: explicitH };
  }
  if (attrs.viewbox) {
    const parts = attrs.viewbox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
      return { width: parts[2], height: parts[3] };
    }
  }
  return undefined;
}

function parseSvgNumberList(raw: string): number[] {
  const nums = raw.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  return nums.map(Number).filter(Number.isFinite);
}

function parseSvgPathToPoints(d: string): [number, number][] | undefined {
  const cmdRe = /([a-zA-Z])([^a-zA-Z]*)/g;
  const pts: [number, number][] = [];
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let match: RegExpExecArray | null;

  while ((match = cmdRe.exec(d)) !== null) {
    const cmd = match[1];
    const nums = parseSvgNumberList(match[2]);
    switch (cmd) {
      case 'M':
        for (let i = 0; i + 1 < nums.length; i += 2) {
          cx = nums[i];
          cy = nums[i + 1];
          if (i === 0) { startX = cx; startY = cy; }
          pts.push([cx, cy]);
        }
        break;
      case 'm':
        for (let i = 0; i + 1 < nums.length; i += 2) {
          cx += nums[i];
          cy += nums[i + 1];
          if (i === 0) { startX = cx; startY = cy; }
          pts.push([cx, cy]);
        }
        break;
      case 'L':
        for (let i = 0; i + 1 < nums.length; i += 2) {
          cx = nums[i];
          cy = nums[i + 1];
          pts.push([cx, cy]);
        }
        break;
      case 'l':
        for (let i = 0; i + 1 < nums.length; i += 2) {
          cx += nums[i];
          cy += nums[i + 1];
          pts.push([cx, cy]);
        }
        break;
      case 'H':
        for (const x of nums) { cx = x; pts.push([cx, cy]); }
        break;
      case 'h':
        for (const dx of nums) { cx += dx; pts.push([cx, cy]); }
        break;
      case 'V':
        for (const y of nums) { cy = y; pts.push([cx, cy]); }
        break;
      case 'v':
        for (const dy of nums) { cy += dy; pts.push([cx, cy]); }
        break;
      case 'Z':
      case 'z':
        cx = startX;
        cy = startY;
        break;
      default:
        // For curved commands (C, Q, S, T, A), extract coordinate pairs as bounding fallback
        if (nums.length >= 2) {
          for (let i = 0; i + 1 < nums.length; i += 2) {
            if (cmd === cmd.toLowerCase()) {
              cx += nums[i];
              cy += nums[i + 1];
            } else {
              cx = nums[i];
              cy = nums[i + 1];
            }
            pts.push([cx, cy]);
          }
        }
        break;
    }
  }
  return pts.length >= 3 ? pts : undefined;
}

/**
 * Safely parses Legacy Image Occlusion Enhanced SVG masks into normalized `IoMask` shapes.
 * Fails closed via `validateSvgMarkup` so malicious SVGs never enter the editor or model.
 */
export function parseLegacyIoSvgMasks(svgText: string, defaultOrdinal = 1): ParsedLegacyIoSvg | undefined {
  if (!validateSvgMarkup(svgText).ok) return undefined;
  const dims = parseSvgViewBox(svgText) ?? { width: 1000, height: 1000 };
  const { width: viewW, height: viewH } = dims;
  const masks: IoMask[] = [];

  // Strip non-rendered definition subtrees so shapes inside <defs>/<clipPath>/<mask>/<pattern> aren't treated as masks.
  const stripped = svgText
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(defs|clipPath|mask|pattern)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');

  const shapeRe = /<(rect|ellipse|circle|polygon|path)\b([^>]*)>/gi;
  const hasQShape = /\bclass\s*=\s*["'][^"']*\bqshape\b[^"']*["']/i.test(stripped);
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = shapeRe.exec(stripped)) !== null) {
    if (masks.length >= MAX_IO_MASKS) break;
    const tag = match[1].toLowerCase();
    const attrs = parseAttributes(match[0]);
    const isTransparentBg =
      tag === 'rect' &&
      (attrs.fill?.toLowerCase() === 'none' || attrs.fill?.toLowerCase() === 'transparent') &&
      (!attrs.stroke || attrs.stroke.toLowerCase() === 'none');
    if (isTransparentBg) continue;

    const rawOrd = attrs['data-ordinal'];
    const isQShape = /\bqshape\b/i.test(attrs.class ?? '');
    const parsedOrd = rawOrd && /^\d+$/.test(rawOrd) ? Math.max(1, Number(rawOrd)) : undefined;
    const ordinal = parsedOrd ?? (isQShape ? 1 : defaultOrdinal + (hasQShape ? 1 : 0) + index);
    const id = attrs.id || `legacy-svg-${ordinal}-${index}`;

    if (tag === 'rect') {
      const x = Number(attrs.x ?? 0);
      const y = Number(attrs.y ?? 0);
      const w = Number(attrs.width ?? 0);
      const h = Number(attrs.height ?? 0);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
        continue;
      }
      const left = clamp01(x / viewW);
      const top = clamp01(y / viewH);
      const width = clamp01(Math.min(w / viewW, 1 - left));
      const height = clamp01(Math.min(h / viewH, 1 - top));
      if (width <= 0 || height <= 0) continue;
      // Ignore invisible full-canvas backing rects
      if (left <= 0.001 && top <= 0.001 && width >= 0.999 && height >= 0.999 && attrs.opacity === '0') continue;
      masks.push({ id, ordinal, shape: 'rect', left, top, width, height });
      index++;
    } else if (tag === 'ellipse') {
      const cx = Number(attrs.cx ?? 0);
      const cy = Number(attrs.cy ?? 0);
      const rx = Number(attrs.rx ?? 0);
      const ry = Number(attrs.ry ?? 0);
      if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(rx) || !Number.isFinite(ry) || rx <= 0 || ry <= 0) {
        continue;
      }
      const left = clamp01((cx - rx) / viewW);
      const top = clamp01((cy - ry) / viewH);
      const width = clamp01(Math.min((rx * 2) / viewW, 1 - left));
      const height = clamp01(Math.min((ry * 2) / viewH, 1 - top));
      if (width <= 0 || height <= 0) continue;
      masks.push({ id, ordinal, shape: 'ellipse', left, top, width, height });
      index++;
    } else if (tag === 'circle') {
      const cx = Number(attrs.cx ?? 0);
      const cy = Number(attrs.cy ?? 0);
      const r = Number(attrs.r ?? 0);
      if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) continue;
      const left = clamp01((cx - r) / viewW);
      const top = clamp01((cy - r) / viewH);
      const width = clamp01(Math.min((r * 2) / viewW, 1 - left));
      const height = clamp01(Math.min((r * 2) / viewH, 1 - top));
      if (width <= 0 || height <= 0) continue;
      masks.push({ id, ordinal, shape: 'ellipse', left, top, width, height });
      index++;
    } else if (tag === 'polygon') {
      const nums = parseSvgNumberList(attrs.points ?? '');
      if (nums.length < 6 || nums.length > 400) continue;
      const pts: [number, number][] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        pts.push([clamp01(nums[i] / viewW), clamp01(nums[i + 1] / viewH)]);
      }
      const left = Math.min(...pts.map(([x]) => x));
      const top = Math.min(...pts.map(([, y]) => y));
      const right = Math.max(...pts.map(([x]) => x));
      const bottom = Math.max(...pts.map(([, y]) => y));
      if (right - left <= 0 || bottom - top <= 0) continue;
      masks.push({ id, ordinal, shape: 'polygon', left, top, width: right - left, height: bottom - top, points: pts });
      index++;
    } else if (tag === 'path' && attrs.d) {
      const rawPts = parseSvgPathToPoints(attrs.d);
      if (!rawPts || rawPts.length < 3) continue;
      const pts: [number, number][] = rawPts
        .slice(0, 200)
        .map(([x, y]) => [clamp01(x / viewW), clamp01(y / viewH)]);
      const left = Math.min(...pts.map(([x]) => x));
      const top = Math.min(...pts.map(([, y]) => y));
      const right = Math.max(...pts.map(([x]) => x));
      const bottom = Math.max(...pts.map(([, y]) => y));
      if (right - left <= 0 || bottom - top <= 0) continue;
      masks.push({ id, ordinal, shape: 'polygon', left, top, width: right - left, height: bottom - top, points: pts });
      index++;
    }
  }

  return masks.length > 0 ? { masks, width: viewW, height: viewH } : undefined;
}

const fmtSvgNum = (n: number): string => (Math.round(n * 100) / 100).toString();

/**
 * Serializes `IoMask` shapes back into a strictly safe Legacy IO Enhanced SVG mask document.
 */
export function serializeLegacyIoSvgMasks(
  masks: readonly IoMask[],
  width: number,
  height: number,
  options: { activeOrdinal?: number; mode?: 'question' | 'answer' | 'original' } = {},
): string {
  const safeW = Number.isFinite(width) && width > 0 ? Math.round(width) : 1000;
  const safeH = Number.isFinite(height) && height > 0 ? Math.round(height) : 1000;
  const mode = options.mode ?? 'question';
  const activeOrdinal = options.activeOrdinal ?? 1;

  const elements = masks.flatMap((mask, idx) => {
    const ord = Math.max(1, Math.floor(mask.ordinal));
    const isActive = mode === 'question' && ord === activeOrdinal;
    if (mode === 'answer' && ord === activeOrdinal) return [];
    const fill = isActive ? '#ff7e7e' : '#ffeba2';
    const cls = isActive ? 'qshape' : 'shape';
    const safeId = `mask-${ord}-${idx}`;
    const common = `id="${safeId}" class="${cls}" data-ordinal="${ord}" fill="${fill}" stroke="#2d2d2d" stroke-width="2"`;

    if (mask.shape === 'ellipse') {
      const cx = (clamp01(mask.left) + clamp01(mask.width) / 2) * safeW;
      const cy = (clamp01(mask.top) + clamp01(mask.height) / 2) * safeH;
      const rx = (clamp01(mask.width) / 2) * safeW;
      const ry = (clamp01(mask.height) / 2) * safeH;
      if (rx <= 0 || ry <= 0) return [];
      return [`<ellipse ${common} cx="${fmtSvgNum(cx)}" cy="${fmtSvgNum(cy)}" rx="${fmtSvgNum(rx)}" ry="${fmtSvgNum(ry)}"/>`];
    }
    if (mask.shape === 'polygon' && mask.points && mask.points.length >= 3) {
      const pts = mask.points
        .slice(0, 200)
        .map(([x, y]) => `${fmtSvgNum(clamp01(x) * safeW)},${fmtSvgNum(clamp01(y) * safeH)}`)
        .join(' ');
      return [`<polygon ${common} points="${pts}"/>`];
    }
    const x = clamp01(mask.left) * safeW;
    const y = clamp01(mask.top) * safeH;
    const w = clamp01(Math.min(mask.width, 1 - clamp01(mask.left))) * safeW;
    const h = clamp01(Math.min(mask.height, 1 - clamp01(mask.top))) * safeH;
    if (w <= 0 || h <= 0) return [];
    return [`<rect ${common} x="${fmtSvgNum(x)}" y="${fmtSvgNum(y)}" width="${fmtSvgNum(w)}" height="${fmtSvgNum(h)}"/>`];
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${safeW}" height="${safeH}" viewBox="0 0 ${safeW} ${safeH}">${elements.join('')}</svg>`;
}
