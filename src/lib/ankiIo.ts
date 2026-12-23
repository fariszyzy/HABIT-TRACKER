import { libraryMediaName } from './ankiMedia.ts';

export type IoShapeType = 'rect' | 'ellipse' | 'polygon';

export interface IoMask {
  id: string;
  ordinal: number; // 1-based (c1 = 1, c2 = 2, ...)
  shape: IoShapeType;
  left: number;   // 0..1 (for ellipse: top-left of bounding box)
  top: number;    // 0..1 (for ellipse: top-left of bounding box)
  width: number;  // 0..1 (for ellipse: 2 * rx)
  height: number; // 0..1 (for ellipse: 2 * ry)
  points?: [number, number][]; // absolute 0..1 coordinates for read-only polygons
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

function decodeAttrEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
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
      return [`{{c${ordinal}::image-occlusion:rect:left=${formatCoord(roundedLeft)}:top=${formatCoord(roundedTop)}:width=${formatCoord(safeWidth)}:height=${formatCoord(safeHeight)}:oi=${oi}}}`];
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
      return [`{{c${ordinal}::image-occlusion:ellipse:left=${formatCoord(roundedLeft)}:top=${formatCoord(roundedTop)}:rx=${formatCoord(rx)}:ry=${formatCoord(ry)}:oi=${oi}}}`];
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

export function extractIoImageName(imageField?: string): string | undefined {
  if (!imageField) return undefined;
  const imgMatch = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(imageField);
  const raw = imgMatch?.[1] ?? imgMatch?.[2] ?? imgMatch?.[3];
  if (!raw) return undefined;
  return libraryMediaName(decodeAttrEntities(raw))?.name;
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
