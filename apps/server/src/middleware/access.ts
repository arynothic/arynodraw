import { auth, webOrigin, authOrigin } from '@aryno/auth';
import { db, type Prisma } from '@aryno/database';
import type { Role } from '@aryno/types';

export class APIError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503, message: string) {
    super(message);
  }
}

export function originAllowed(origin: string | null) {
  return origin === webOrigin || origin === authOrigin;
}

export async function session(headers: Headers) {
  return auth.api.getSession({ headers, query: { disableCookieCache: true } });
}

export async function user(headers: Headers) {
  const current = await session(headers);
  if (!current) throw new APIError(401, 'Sign in to continue.');
  return current.user;
}

export type Database = typeof db | Prisma.TransactionClient;
export const writable = (role: Role | null) => role === 'OWNER' || role === 'EDITOR';

export async function boardRole(database: Database, id: string, userId: string, includeDeleted = false): Promise<Role | null> {
  const board = await database.whiteboard.findUnique({
    where: { id },
    select: { ownerId: true, deletedAt: true, members: { where: { userId }, select: { role: true } } },
  });
  if (!board || (board.deletedAt && !includeDeleted)) return null;
  if (board.ownerId === userId) return 'OWNER';
  return board.deletedAt ? null : board.members[0]?.role ?? null;
}

export async function requireRole(database: Database, id: string, userId: string, level: 'read' | 'edit' | 'own', includeDeleted = false) {
  const role = await boardRole(database, id, userId, includeDeleted);
  if (!role) throw new APIError(404, 'Whiteboard not found.');
  if ((level === 'own' && role !== 'OWNER') || (level === 'edit' && !writable(role))) {
    throw new APIError(403, 'You do not have permission for this action.');
  }
  return role;
}

export async function withBoard<T>(id: string, operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  return db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Whiteboard" WHERE id = ${id} FOR UPDATE`;
    if (!row) throw new APIError(404, 'Whiteboard not found.');
    return operation(tx);
  }, { timeout: 15000, maxWait: 5000 });
}
