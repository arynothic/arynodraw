import * as Y from 'yjs';
import { insert, newDocument, patch, readElements, remove, validateDocument } from '@aryno/collaboration';
import { db } from '@aryno/database';
import type { BoardElement } from '@aryno/types';
import { loadDocument, verifyAssets, writeRevision } from '../collaboration/persistence';
import { APIError, requireRole, withBoard } from '../middleware/access';
import { roomChanged } from '../rooms/manager';

const summary = { id: true, name: true, revision: true, restoredFromId: true, createdAt: true, author: { select: { name: true } } } as const;
export async function listVersions(id: string, actor: string) {
  await requireRole(db, id, actor, 'read');
  return db.whiteboardVersion.findMany({ where: { boardId: id }, select: summary, orderBy: { createdAt: 'desc' }, take: 120 });
}

export async function createVersion(id: string, actor: string, name: string) {
  return withBoard(id, async (tx) => {
    await requireRole(tx, id, actor, 'edit');
    if (await tx.whiteboardVersion.count({ where: { boardId: id, automatic: false } }) >= 100) throw new APIError(409, 'This board has reached its checkpoint limit.');
    const { doc, revision } = await loadDocument(tx, id);
    try {
      return await tx.whiteboardVersion.create({
        data: { boardId: id, revision, authorId: actor, name, data: new Uint8Array(Y.encodeStateAsUpdate(doc)) },
        select: summary,
      });
    } finally { doc.destroy(); }
  });
}

export async function previewVersion(id: string, versionId: string, actor: string) {
  return db.$transaction(async (tx) => {
    await requireRole(tx, id, actor, 'read');
    const record = await tx.whiteboardVersion.findFirst({ where: { id: versionId, boardId: id }, select: { data: true, name: true } });
    if (!record) throw new APIError(404, 'Version not found.');
    const current = await tx.whiteboard.findUniqueOrThrow({ where: { id }, select: { revision: true } });
    const doc = newDocument();
    try {
      Y.applyUpdate(doc, record.data);
      return { name: record.name, revision: current.revision, elements: readElements(doc) };
    } finally { doc.destroy(); }
  }, { isolationLevel: 'RepeatableRead' });
}

export async function restoreVersion(id: string, versionId: string, actor: string, expectedRevision: number) {
  const result = await withBoard(id, async (tx) => {
    await requireRole(tx, id, actor, 'edit');
    const version = await tx.whiteboardVersion.findFirst({ where: { id: versionId, boardId: id }, select: { data: true, name: true } });
    if (!version) throw new APIError(404, 'Version not found.');
    const { doc, revision } = await loadDocument(tx, id);
    const previous = newDocument();
    try {
      if (expectedRevision !== revision) throw new APIError(409, 'The board changed. Open the preview again before restoring.');
      if (await tx.whiteboardVersion.count({ where: { boardId: id, automatic: false } }) >= 100) throw new APIError(409, 'This board has reached its checkpoint limit.');
      Y.applyUpdate(previous, version.data);
      const active = new Map(readElements(doc).map((item) => [item.id, item]));
      const target = readElements(previous);
      const sourceIds = new Set(target.map((item) => item.id));
      const ids = new Map(target.map((item) => [item.id, active.get(item.id)?.type === item.type ? item.id : crypto.randomUUID()]));
      let change: Uint8Array | undefined;
      doc.once('update', (bytes: Uint8Array) => { change = bytes; });
      doc.transact(() => {
        remove(doc, [...active.keys()].filter((key) => !sourceIds.has(key) || ids.get(key) !== key));
        for (const element of target) {
          const entry: BoardElement = { ...element, id: ids.get(element.id)! };
          if (entry.type === 'arrow') {
            entry.startId = entry.startId ? ids.get(entry.startId) ?? null : null;
            entry.endId = entry.endId ? ids.get(entry.endId) ?? null : null;
          }
          if (entry.id === element.id) patch(doc, [entry.id], entry);
          else insert(doc, [entry]);
        }
      });
      if (!validateDocument(doc)) throw new APIError(400, 'Restoring this checkpoint would exceed the board limits.');
      await verifyAssets(tx, id, doc);
      if (change) await writeRevision(tx, id, doc, revision + 1, change);
      return await tx.whiteboardVersion.create({ data: {
        boardId: id, revision: revision + Number(Boolean(change)), authorId: actor,
        name: `Restored: ${version.name.slice(0, 100)}`, restoredFromId: versionId, data: new Uint8Array(Y.encodeStateAsUpdate(doc)),
      }, select: summary });
    } finally { doc.destroy(); previous.destroy(); }
  });
  roomChanged(id, 'revision');
  return result;
}
