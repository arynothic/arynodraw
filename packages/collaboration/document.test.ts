import { describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import { copyElements, createUndo, elementsOf, insert, newDocument, newElement, patch, readElements, remove, validateDocument } from './document';
import { decodeFrame, submission, syncStep1 } from './protocol';

function cloneOf(source: Y.Doc) {
  const doc = newDocument();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(source));
  return doc;
}
describe('board CRDT', () => {
  test('concurrent creations and disjoint edits converge with duplicates', () => {
    const a = newDocument();
    const first = newElement('rectangle', { x: 0, y: 0 });
    insert(a, [first]);
    const b = cloneOf(a);
    const original = Y.encodeStateVector(a);
    insert(a, [newElement('ellipse', { x: 30, y: 25 })]);
    patch(a, [first.id], { x: 50 });
    patch(b, [first.id], { fill: '#cadbee' });
    insert(b, [newElement('diamond', { x: -20, y: 37 })]);
    const aUpdate = Y.encodeStateAsUpdate(a, original), bUpdate = Y.encodeStateAsUpdate(b, original);
    Y.applyUpdate(a, bUpdate); Y.applyUpdate(a, bUpdate); Y.applyUpdate(b, aUpdate);
    expect(readElements(a)).toEqual(readElements(b));
    expect(readElements(a)).toHaveLength(3);
    expect(readElements(a).find((item) => item.id === first.id)).toMatchObject({ x: 50, fill: '#cadbee' });
    expect(validateDocument(a)).toBeTrue();
    a.destroy(); b.destroy();
  });

  test('out of order updates integrate when dependencies arrive', () => {
    const a = newDocument(), b = newDocument();
    const first = newElement('diamond', { x: 10, y: 20 });
    insert(a, [first]);
    const initial = Y.encodeStateAsUpdate(a);
    const vector = Y.encodeStateVector(a);
    patch(a, [first.id], { y: 32 });
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, vector));
    expect(readElements(b)).toHaveLength(0);
    Y.applyUpdate(b, initial);
    expect(readElements(b)).toEqual(readElements(a));
    a.destroy(); b.destroy();
  });

  test('delete wins over concurrent movement and another user’s delete survives undo', () => {
    const a = newDocument();
    const first = newElement('rectangle', { x: 0, y: 0 });
    insert(a, [first]);
    const b = cloneOf(a);
    const undo = createUndo(a);
    remove(a, [first.id]);
    patch(b, [first.id], { x: 20 });
    remove(b, [first.id]);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b)); Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(readElements(a)).toEqual([]);
    undo.undo();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(readElements(a)).toEqual([]);
    expect(readElements(a)).toEqual(readElements(b));
    undo.destroy(); a.destroy(); b.destroy();
  });

  test('concurrent text edits retain independent insertions', () => {
    const a = newDocument();
    const note = newElement('text', { x: 0, y: 0 });
    insert(a, [note]);
    patch(a, [note.id], { text: 'word' });
    const b = cloneOf(a);
    patch(a, [note.id], { text: 'hello word' });
    patch(b, [note.id], { text: 'word world' });
    const update = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    Y.applyUpdate(a, update);
    expect(readElements(a)).toEqual(readElements(b));
    expect(readElements(a)[0]).toMatchObject({ text: 'hello word world' });
    expect(validateDocument(a)).toBeTrue();
    a.destroy(); b.destroy();
  });

  test('undo and redo track local edits and preserve a remote field', () => {
    const a = newDocument();
    const first = newElement('rectangle', { x: 0, y: 0 });
    insert(a, [first]);
    const undo = createUndo(a);
    const b = cloneOf(a);
    patch(a, [first.id], { x: 75 });
    patch(b, [first.id], { fill: '#123456' });
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b), 'remote');
    undo.undo();
    expect(readElements(a)[0]).toMatchObject({ x: 0, fill: '#123456' });
    undo.redo();
    expect(readElements(a)[0]).toMatchObject({ x: 75, fill: '#123456' });
    undo.destroy(); a.destroy(); b.destroy();
  });

  test('validation rejects unsupported root types and unknown element fields', () => {
    const doc = newDocument();
    const first = newElement('rectangle', { x: 0, y: 0 });
    insert(doc, [first]);
    expect(validateDocument(doc)).toBeTrue();
    elementsOf(doc).get(first.id)!.set('unknown', '<svg>');
    expect(validateDocument(doc)).toBeFalse();
    elementsOf(doc).get(first.id)!.delete('unknown');
    doc.getArray('unexpected').insert(0, ['value']);
    expect(validateDocument(doc)).toBeFalse();
    doc.destroy();
  });

  test('copies have independent IDs and preserve selected arrow bindings', () => {
    const shape = newElement('rectangle', { x: 0, y: 0 });
    const arrow = newElement('arrow', { x: 80, y: 0 });
    if (arrow.type !== 'arrow') throw new Error('Arrow expected.');
    arrow.startId = shape.id;
    const [first, second] = copyElements([shape, arrow]);
    expect(first.id).not.toBe(shape.id);
    expect(second).toMatchObject({ startId: first.id });
  });

  test('binary envelopes preserve the state vector and sequence', () => {
    const doc = newDocument();
    expect(decodeFrame(syncStep1(doc))).toMatchObject({ tag: 0, flags: 0 });
    const update = new Uint8Array([1, 42, 3]);
    expect(decodeFrame(submission(413, update))).toEqual({ tag: 2, flags: 413, payload: update });
    doc.destroy();
  });
});
