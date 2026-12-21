import * as Y from 'yjs';
import type { BoardElement, ElementBase, ElementPatch, Point, Shape } from '@aryno/types';
import { baseElement, elementSchema, idSchema, MAX_DOCUMENT, MAX_ELEMENTS } from '@aryno/validation';

export const LOCAL = Symbol('local-board-edit');
export const NETWORK = Symbol('remote-board-edit');
const elementKeys = new Set([...Object.keys(baseElement.shape), 'type', 'text', 'fontSize', 'fontFamily', 'align',
  'points', 'startId', 'endId', 'arrowhead', 'assetId']);
export const elementsOf = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('elements');
export const deletionsOf = (doc: Y.Doc) => doc.getMap<string>('deletions');
export const newDocument = () => {
  const doc = new Y.Doc();
  elementsOf(doc);
  deletionsOf(doc);
  return doc;
};

export function newElement(type: Shape, point: Point, z = 0): BoardElement {
  const base: ElementBase = {
    id: crypto.randomUUID(), ...point, width: 0, height: 0, rotation: 0,
    stroke: '#232631', fill: 'transparent', strokeWidth: 2, strokeStyle: 'solid',
    fillStyle: 'solid', opacity: 1, cornerRadius: 8, roughness: 0, z,
    groupId: null, locked: false, seed: 1 + Math.floor(Math.random() * 2_147_483_646),
    createdAt: Date.now(),
  };
  if (type === 'text' || type === 'sticky') {
    return { ...base, type, width: type === 'sticky' ? 164 : 180, height: type === 'sticky' ? 114 : 36,
      fill: type === 'sticky' ? '#fff1b8' : 'transparent', text: '', fontSize: 18, fontFamily: 'sans-serif', align: 'left' };
  }
  if (type === 'arrow') return { ...base, type, points: [0, 0, 0, 0], startId: null, endId: null, arrowhead: 'end' };
  if (type === 'line' || type === 'freehand') return { ...base, type, points: [0, 0, 0, 0] };
  if (type === 'image') throw new Error('Create image elements with a board asset.');
  return { ...base, type };
}

export function insert(doc: Y.Doc, entries: BoardElement[]) {
  const elements = elementsOf(doc);
  doc.transact(() => {
    for (const element of entries) {
      if (elements.has(element.id)) continue;
      const map = new Y.Map<unknown>();
      for (const [key, value] of Object.entries(element)) map.set(key, key === 'text' ? new Y.Text(String(value)) : value);
      elements.set(element.id, map);
    }
  }, LOCAL);
}

export function patch(doc: Y.Doc, ids: string[], values: ElementPatch) {
  doc.transact(() => {
    for (const id of ids) {
      const map = elementsOf(doc).get(id);
      if (!map) continue;
      for (const [key, value] of Object.entries(values)) {
        if (key !== 'text' && value !== undefined && map.has(key) && !Object.is(value, map.get(key))) map.set(key, value);
      }
      if (values.text !== undefined) {
        const content = map.get('text');
        if (content instanceof Y.Text) updateText(content, values.text);
      }
    }
  }, LOCAL);
}

export function updateText(content: Y.Text, next: string) {
  const previous = content.toString();
  let start = 0;
  let suffix = 0;
  while (start < previous.length && start < next.length && previous[start] === next[start]) start++;
  while (suffix < previous.length - start && suffix < next.length - start &&
    previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  const removed = previous.length - start - suffix;
  const added = next.slice(start, next.length - suffix);
  if (removed) content.delete(start, removed);
  if (added) content.insert(start, added);
}

export function remove(doc: Y.Doc, ids: string[]) {
  doc.transact(() => {
    for (const id of ids) deletionsOf(doc).set(crypto.randomUUID(), id);
  }, LOCAL);
}

export function readElement(map: Y.Map<unknown>): BoardElement {
  const values = map.toJSON();
  const content = map.get('text');
  if (content instanceof Y.Text) values.text = content.toString();
  return values as BoardElement;
}

export function compareOrder(a: BoardElement, b: BoardElement) {
  return a.z - b.z || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
}

export function readElements(doc: Y.Doc): BoardElement[] {
  const deleted = new Set(deletionsOf(doc).values());
  return Array.from(elementsOf(doc)).filter(([id]) => !deleted.has(id))
    .map(([, map]) => readElement(map)).sort(compareOrder);
}

export function createUndo(doc: Y.Doc) {
  return new Y.UndoManager([elementsOf(doc), deletionsOf(doc)], { trackedOrigins: new Set([LOCAL]), captureTimeout: 500 });
}

export function validateDocument(doc: Y.Doc) {
  const elements = elementsOf(doc);
  const deletions = deletionsOf(doc);
  if (doc.share.size !== 2 || doc.store.pendingStructs || doc.store.pendingDs ||
    elements.size > MAX_ELEMENTS || deletions.size > MAX_ELEMENTS * 4 ||
    Y.encodeStateAsUpdate(doc).byteLength > MAX_DOCUMENT) return false;

  for (const [key, map] of elements) {
    if (!(map instanceof Y.Map) || key !== map.get('id')) return false;
    const content = map.get('text');
    if (content !== undefined && (!(content instanceof Y.Text) ||
      content.toDelta().some((part: { insert?: unknown; attributes?: unknown }) => typeof part.insert !== 'string' || part.attributes))) return false;
    for (const [property, value] of map) {
      if (!elementKeys.has(property)) return false;
      if (value instanceof Y.AbstractType && (property !== 'text' || value !== content)) return false;
    }
    if (!elementSchema.safeParse(readElement(map)).success) return false;
  }
  for (const [operation, element] of deletions) {
    if (!idSchema.safeParse(operation).success || !idSchema.safeParse(element).success) return false;
  }
  return true;
}

export function copyElements(entries: BoardElement[], dx = 24, dy = 24, z = 0) {
  const ids = new Map(entries.map((item) => [item.id, crypto.randomUUID()]));
  const groups = new Map<string, string>();
  return entries.map((item, index): BoardElement => {
    if (item.groupId && !groups.has(item.groupId)) groups.set(item.groupId, crypto.randomUUID());
    const next = { ...item, id: ids.get(item.id)!, x: item.x + dx, y: item.y + dy,
      z: z + index, createdAt: Date.now(), groupId: item.groupId ? groups.get(item.groupId)! : null };
    if (next.type === 'arrow') {
      next.startId = next.startId ? ids.get(next.startId) ?? null : null;
      next.endId = next.endId ? ids.get(next.endId) ?? null : null;
    }
    return next;
  });
}
