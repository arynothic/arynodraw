import type { BoardElement, Point } from '@aryno/types';

export interface Camera { x: number; y: number; zoom: number }
export interface Box { x: number; y: number; width: number; height: number }
export const GRID = 20;
export const MIN_ZOOM = 0.08;
export const MAX_ZOOM = 6;
export const screenToWorld = (point: Point, camera: Camera): Point => ({
  x: (point.x - camera.x) / camera.zoom, y: (point.y - camera.y) / camera.zoom,
});
export const worldToScreen = (point: Point, camera: Camera): Point => ({
  x: point.x * camera.zoom + camera.x, y: point.y * camera.zoom + camera.y,
});
export const snapPoint = (point: Point, snap: boolean): Point => snap
  ? { x: Math.round(point.x / GRID) * GRID, y: Math.round(point.y / GRID) * GRID } : point;
export function zoomAt(camera: Camera, center: Point, zoom: number): Camera {
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
  const point = screenToWorld(center, camera);
  return { x: center.x - point.x * next, y: center.y - point.y * next, zoom: next };
}
export const boxBetween = (a: Point, b: Point): Box => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y),
});
export const overlaps = (a: Box, b: Box) => a.x <= b.x + b.width && b.x <= a.x + a.width &&
  a.y <= b.y + b.height && b.y <= a.y + a.height;

export function rotate(point: Point, degrees: number): Point {
  const angle = degrees / 180 * Math.PI;
  return { x: point.x * Math.cos(angle) - point.y * Math.sin(angle), y: point.x * Math.sin(angle) + point.y * Math.cos(angle) };
}
function corners(width: number, height: number) { return [{x: 0, y: 0}, {x: width, y: 0}, {x: width, y: height}, {x: 0, y: height}]; }
function limits(points: Point[]): Box {
  const minX = Math.min(...points.map(({ x }) => x)), minY = Math.min(...points.map(({ y }) => y));
  return { x: minX, y: minY, width: Math.max(...points.map(({ x }) => x)) - minX, height: Math.max(...points.map(({ y }) => y)) - minY };
}
export function bounds(element: BoardElement): Box {
  const points = 'points' in element
    ? element.points.filter((_, i) => i % 2 === 0).map((x, i) => ({ x, y: element.points[i * 2 + 1] }))
    : corners(element.width, element.height);
  const box = limits(points.map((point) => rotate(point, element.rotation)));
  return { ...box, x: box.x + element.x, y: box.y + element.y };
}
export function contentBounds(elements: BoardElement[]): Box {
  if (!elements.length) return { x: 0, y: 0, width: 0, height: 0 };
  const boxes = elements.map(bounds);
  return limits(boxes.flatMap((box) => [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y + box.height }]));
}
export function fit(elements: BoardElement[], width: number, height: number): Camera {
  if (!elements.length) return { x: 0, y: 0, zoom: 1 };
  const box = contentBounds(elements);
  const zoom = Math.max(MIN_ZOOM, Math.min(2, Math.max(1, width - 140) / Math.max(1, box.width),
    Math.max(1, height - 160) / Math.max(1, box.height)));
  return { x: (width - box.width * zoom) / 2 - box.x * zoom, y: (height - box.height * zoom) / 2 - box.y * zoom, zoom };
}

function center(shape: BoardElement): Point {
  const half = rotate({ x: shape.width / 2, y: shape.height / 2 }, shape.rotation);
  return { x: shape.x + half.x, y: shape.y + half.y };
}

function boundary(shape: BoardElement, toward: Point): Point {
  const middle = center(shape);
  const local = rotate({ x: toward.x - middle.x, y: toward.y - middle.y }, -shape.rotation);
  const x = local.x / Math.max(1, shape.width / 2), y = local.y / Math.max(1, shape.height / 2);
  const unit = shape.type === 'ellipse' || shape.type === 'circle' ? Math.hypot(x, y)
    : shape.type === 'diamond' ? Math.abs(x) + Math.abs(y) : Math.max(Math.abs(x), Math.abs(y));
  if (!unit) return middle;
  const offset = rotate({ x: local.x / unit, y: local.y / unit }, shape.rotation);
  return { x: middle.x + offset.x, y: middle.y + offset.y };
}

export function resolveArrow(element: BoardElement, elements: ReadonlyMap<string, BoardElement>): BoardElement {
  if (element.type !== 'arrow' || (!element.startId && !element.endId)) return element;
  const start = element.startId ? elements.get(element.startId) : undefined;
  const end = element.endId ? elements.get(element.endId) : undefined;
  const last = element.points.length - 2;
  const world = (index: number) => {
    const point = rotate({ x: element.points[index], y: element.points[index + 1] }, element.rotation);
    return { x: element.x + point.x, y: element.y + point.y };
  };
  const a = start ? boundary(start, end ? center(end) : world(last)) : world(0);
  const b = end ? boundary(end, start ? center(start) : a) : world(last);
  return { ...element, x: a.x, y: a.y, rotation: 0, width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y), points: [0, 0, b.x - a.x, b.y - a.y] };
}

export function shapeAt(elements: BoardElement[], point: Point, except?: string) {
  for (let index = elements.length - 1; index >= 0; index--) {
    const item = elements[index];
    if (item.id === except || 'points' in item) continue;
    const local = rotate({ x: point.x - item.x, y: point.y - item.y }, -item.rotation);
    if (local.x < 0 || local.x > item.width || local.y < 0 || local.y > item.height) continue;
    const x = (2 * local.x / Math.max(1, item.width)) - 1;
    const y = (2 * local.y / Math.max(1, item.height)) - 1;
    if ((item.type === 'circle' || item.type === 'ellipse') && x * x + y * y > 1) continue;
    if (item.type === 'diamond' && Math.abs(x) + Math.abs(y) > 1) continue;
    return item.id;
  }
  return null;
}
