import * as Y from 'yjs';
import { newDocument, readElements, validateDocument } from '@aryno/collaboration';
import { db, Prisma } from '@aryno/database';
import { APIError, requireRole, withBoard, type Database } from '../middleware/access';

const SNAPSHOT_INTERVAL = 50;
export async function loadDocument(database: Database, id: string) {
  const board = await database.whiteboard.findUnique({
    where: { id },
    select: { revision: true, snapshot: { select: { revision: true, data: true } } },
  });
  if (!board) throw new APIError(404, 'Whiteboard not found.');
  const doc = newDocument();
  try {
    if (board.snapshot) Y.applyUpdate(doc, board.snapshot.data);
    const updates = await database.whiteboardUpdate.findMany({
      where: { boardId: id, revision: { gt: board.snapshot?.revision ?? 0, lte: board.revision } },
      orderBy: { revision: 'asc' }, select: { data: true },
    });
    for (const row of updates) Y.applyUpdate(doc, row.data);
    return { doc, revision: board.revision };
  } catch (error) {
    doc.destroy();
    throw error;
  }
}

export function readHead(id: string) {
  return db.$transaction((tx) => loadDocument(tx, id), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export function previewFor(doc: Y.Doc) {
  return readElements(doc).slice(0, 24).map(({ type, x, y, width, height, fill }) => ({ type, x, y, width, height, fill }));
}

export async function verifyAssets(tx: Prisma.TransactionClient, boardId: string, doc: Y.Doc) {
  const assets = [...new Set(readElements(doc).flatMap((item) => item.type === 'image' ? [item.assetId] : []))];
  if (assets.length && await tx.whiteboardAsset.count({ where: { boardId, id: { in: assets } } }) !== assets.length) {
    throw new APIError(400, 'One or more images do not belong to this board.');
  }
}

export async function writeRevision(tx: Prisma.TransactionClient, boardId: string, doc: Y.Doc, revision: number, update: Uint8Array) {
  await tx.whiteboardUpdate.create({ data: { boardId, revision, data: new Uint8Array(update) } });
  await tx.whiteboard.update({ where: { id: boardId }, data: { revision, preview: previewFor(doc) } });
  if (revision % SNAPSHOT_INTERVAL === 0) {
    const snapshot = { revision, data: new Uint8Array(Y.encodeStateAsUpdate(doc)) };
    await tx.whiteboardSnapshot.upsert({ where: { boardId }, create: { boardId, ...snapshot }, update: snapshot });
    await tx.whiteboardUpdate.deleteMany({ where: { boardId, revision: { lte: revision } } });
    await tx.whiteboardVersion.create({
      data: { boardId, ...snapshot, name: `Automatic checkpoint · r${revision}`, automatic: true },
    });
    const expired = await tx.whiteboardVersion.findMany({
      where: { boardId, automatic: true, restorations: { none: {} } },
      orderBy: [{ revision: 'desc' }, { id: 'desc' }], skip: 20, select: { id: true },
    });
    if (expired.length) await tx.whiteboardVersion.deleteMany({ where: { id: { in: expired.map(({ id }) => id) } } });
  }
}

export async function commitUpdate(boardId: string, userId: string, sessionId: string, update: Uint8Array) {
  return withBoard(boardId, async (tx) => {
    const active = await tx.session.findFirst({ where: { id: sessionId, userId, expiresAt: { gt: new Date() } }, select: { id: true } });
    if (!active) throw new APIError(401, 'Your session has expired.');
    await requireRole(tx, boardId, userId, 'edit');
    const { doc, revision } = await loadDocument(tx, boardId);
    try {
      let delta: Uint8Array | undefined;
      doc.once('update', (bytes: Uint8Array) => { delta = bytes; });
      try {
        Y.applyUpdate(doc, update);
        if (!validateDocument(doc)) throw new Error('Document validation failed.');
      } catch {
        throw new APIError(400, 'The update is invalid or exceeds the board limits.');
      }
      if (!delta) return { revision, changed: false };
      await verifyAssets(tx, boardId, doc);
      await writeRevision(tx, boardId, doc, revision + 1, delta);
      return { revision: revision + 1, changed: true };
    } finally {
      doc.destroy();
    }
  });
}
