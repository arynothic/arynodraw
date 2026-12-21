import * as Y from 'yjs';
import { copyElements, insert, newDocument, readElements, templateElements } from '@aryno/collaboration';
import { db, type Prisma } from '@aryno/database';
import type { BoardIdentity } from '@aryno/types';
import { loadDocument, previewFor } from '../collaboration/persistence';
import { APIError, requireRole, withBoard } from '../middleware/access';

const person = { id: true, name: true, image: true } as const;
const details = {
  owner: { select: person },
  members: { orderBy: { createdAt: 'asc' as const }, include: { user: { select: person } } },
  stars: { select: { userId: true } },
} satisfies Prisma.WhiteboardInclude;
type BoardRow = Prisma.WhiteboardGetPayload<{ include: typeof details }>;

function present(board: BoardRow, id: string): BoardIdentity {
  return {
    id: board.id, title: board.title, revision: board.revision, owner: board.owner,
    role: board.ownerId === id ? 'OWNER' : board.members.find((member) => member.userId === id)?.role ?? 'VIEWER',
    members: board.members.slice(0, 24).map(({ user, role }) => ({ user, role })),
    starred: board.stars.some(({ userId }) => userId === id), linkSharing: board.linkSharing,
    updatedAt: board.updatedAt.toISOString(), archivedAt: board.archivedAt?.toISOString() ?? null,
    deletedAt: board.deletedAt?.toISOString() ?? null, preview: (board.preview ?? []) as BoardIdentity['preview'],
  };
}

export async function listBoards(userId: string, query: {
  scope?: string; q?: string; sort?: string; page?: string; limit?: string;
}) {
  const page = Math.min(1000, Math.max(1, Number.parseInt(query.page ?? '', 10) || 1));
  const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit ?? '', 10) || 24));
  const { scope } = query;
  const where: Prisma.WhiteboardWhereInput = {
    deletedAt: scope === 'trash' ? { not: null } : null,
    archivedAt: scope === 'trash' ? undefined : scope === 'archive' ? { not: null } : null,
    title: query.q ? { contains: query.q, mode: 'insensitive' } : undefined,
    AND: [
      scope === 'mine' || scope === 'trash' || scope === 'archive' ? { ownerId: userId } : scope === 'shared'
        ? { ownerId: { not: userId }, members: { some: { userId } } }
        : { OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
      scope === 'starred' ? { stars: { some: { userId } } } : {},
    ],
  };
  const items = await db.whiteboard.findMany({
    where, include: { ...details, stars: { ...details.stars, where: { userId } } },
    orderBy: [query.sort === 'title' ? { title: 'asc' } : query.sort === 'oldest' ? { updatedAt: 'asc' } : { updatedAt: 'desc' }, { id: 'asc' }],
    skip: (page - 1) * limit, take: limit + 1,
  });
  return { items: items.slice(0, limit).map((item) => present(item, userId)), nextPage: items.length > limit ? page + 1 : null };
}

export async function getBoard(userId: string, id: string) {
  return db.$transaction(async (tx) => {
    await requireRole(tx, id, userId, 'read');
    const row = await tx.whiteboard.findUniqueOrThrow({ where: { id }, include: details });
    return present(row, userId);
  }, { isolationLevel: 'RepeatableRead' });
}

export async function createBoard(userId: string, title: string, template?: string) {
  const doc = newDocument();
  try {
    const elements = template ? templateElements(template) : [];
    if (template && !elements.length) throw new APIError(400, 'Unknown template.');
    insert(doc, elements);
    const row = await db.whiteboard.create({
      data: { ownerId: userId, title, preview: previewFor(doc), snapshot: {
        create: { data: new Uint8Array(Y.encodeStateAsUpdate(doc)), revision: 0 },
      } }, include: details,
    });
    return present(row, userId);
  } finally { doc.destroy(); }
}

export async function duplicateBoard(userId: string, id: string) {
  return withBoard(id, async (tx) => {
    await requireRole(tx, id, userId, 'edit');
    const source = await tx.whiteboard.findUniqueOrThrow({ where: { id }, select: { title: true } });
    const { doc } = await loadDocument(tx, id);
    const clone = newDocument();
    try {
      const board = await tx.whiteboard.create({ data: { ownerId: userId, title: `${source.title.slice(0, 110)} (copy)` } });
      const elements = copyElements(readElements(doc), 0, 0);
      const assetMap = new Map<string, string>();
      for (const entry of elements) {
        if (entry.type !== 'image') continue;
        let replacement = assetMap.get(entry.assetId);
        if (!replacement) {
          const asset = await tx.whiteboardAsset.findFirstOrThrow({ where: { id: entry.assetId, boardId: id }, select: { data: true, mime: true, byteSize: true } });
          const copied = await tx.whiteboardAsset.create({ data: { boardId: board.id, ...asset } });
          assetMap.set(entry.assetId, copied.id);
          replacement = copied.id;
        }
        entry.assetId = replacement;
      }
      insert(clone, elements);
      const row = await tx.whiteboard.update({
        where: { id: board.id }, data: { preview: previewFor(clone), snapshot: {
          create: { revision: 0, data: new Uint8Array(Y.encodeStateAsUpdate(clone)) },
        } }, include: details,
      });
      return present(row, userId);
    } finally { doc.destroy(); clone.destroy(); }
  });
}

export async function changeBoard(userId: string, id: string, change: {
  title?: string; archived?: boolean; trashed?: boolean; linkSharing?: boolean;
}) {
  return withBoard(id, async (tx) => {
    const metadata = change.archived !== undefined || change.trashed !== undefined || change.linkSharing !== undefined;
    await requireRole(tx, id, userId, metadata ? 'own' : 'edit', change.trashed === false);
    const row = await tx.whiteboard.update({
      where: { id }, include: details,
      data: { title: change.title, linkSharing: change.linkSharing,
        archivedAt: change.archived === undefined ? undefined : change.archived ? new Date() : null,
        deletedAt: change.trashed === undefined ? undefined : change.trashed ? new Date() : null },
    });
    return present(row, userId);
  });
}
