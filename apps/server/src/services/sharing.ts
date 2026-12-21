import { sendMail, webOrigin } from '@aryno/auth';
import { db } from '@aryno/database';
import type { MemberRole } from '@aryno/types';
import { APIError, requireRole, withBoard } from '../middleware/access';
import { roomChanged } from '../rooms/manager';

const digest = (token: string) => new Bun.CryptoHasher('sha256').update(token).digest('hex');
const invitationInfo = { id: true, email: true, role: true, expiresAt: true, revokedAt: true, createdAt: true } as const;
export async function members(id: string, actor: string) {
  await requireRole(db, id, actor, 'read');
  return db.whiteboardMember.findMany({ where: { boardId: id }, select: {
    role: true, user: { select: { id: true, name: true, image: true } },
  }, orderBy: { createdAt: 'asc' }, take: 100 });
}

export async function changeMember(id: string, actor: string, memberId: string, role: MemberRole | null) {
  await withBoard(id, async (tx) => {
    await requireRole(tx, id, actor, 'own');
    if (role === null) await tx.whiteboardMember.deleteMany({ where: { boardId: id, userId: memberId } });
    else {
      const result = await tx.whiteboardMember.updateMany({ where: { boardId: id, userId: memberId }, data: { role } });
      if (!result.count) throw new APIError(404, 'Collaborator not found.');
    }
  });
  roomChanged(id, 'access');
  return { ok: true as const };
}

export async function listInvitations(id: string, actor: string) {
  await requireRole(db, id, actor, 'own');
  return db.whiteboardInvitation.findMany({ where: { boardId: id }, select: invitationInfo, orderBy: { createdAt: 'desc' }, take: 50 });
}

export async function createInvitation(id: string, actor: string, role: MemberRole, recipient?: string) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const email = recipient?.trim().toLowerCase();
  const url = new URL('/invite', webOrigin);
  url.hash = token;
  const invitation = await withBoard(id, async (tx) => {
    await requireRole(tx, id, actor, 'own');
    const board = await tx.whiteboard.findUniqueOrThrow({ where: { id }, select: { linkSharing: true } });
    if (!email && !board.linkSharing) throw new APIError(409, 'Enable link sharing first.');
    const outstanding = await tx.whiteboardInvitation.count({
      where: { boardId: id, expiresAt: { gt: new Date() }, revokedAt: null },
    });
    if (outstanding >= 100) throw new APIError(429, 'Revoke an active invitation before issuing another.');
    return tx.whiteboardInvitation.create({
      data: { boardId: id, issuedBy: actor, email, digest: digest(token), role, expiresAt: new Date(Date.now() + 7 * 86400000) },
      select: invitationInfo,
    });
  });
  let delivered = false;
  if (email) {
    try {
      await sendMail(email, 'ArynoDraw whiteboard invitation', `Open your whiteboard invitation: ${url.href}`);
      delivered = true;
    } catch { /* Owners can still copy and deliver the invitation link. */ }
  }
  return { ...invitation, url: url.href, delivered };
}

export async function revokeInvitation(id: string, actor: string, invitationId: string) {
  await withBoard(id, async (tx) => {
    await requireRole(tx, id, actor, 'own');
    const result = await tx.whiteboardInvitation.updateMany({
      where: { id: invitationId, boardId: id, revokedAt: null }, data: { revokedAt: new Date() },
    });
    if (!result.count) throw new APIError(404, 'Active invitation not found.');
  });
  return { ok: true as const };
}

export async function acceptInvitation(token: string, actor: { id: string; email: string; emailVerified: boolean }) {
  const hash = digest(token);
  const found = await db.whiteboardInvitation.findUnique({ where: { digest: hash }, select: { boardId: true } });
  if (!found) throw new APIError(404, 'Invitation is invalid or expired.');
  const { boardId } = found;
  await withBoard(boardId, async (tx) => {
    const invite = await tx.whiteboardInvitation.findUnique({
      where: { digest: hash }, include: { board: { select: { linkSharing: true, deletedAt: true, ownerId: true } } },
    });
    if (!invite || invite.revokedAt || invite.expiresAt <= new Date() || invite.board.deletedAt ||
        (!invite.email && !invite.board.linkSharing)) throw new APIError(404, 'Invitation is invalid or expired.');
    if (invite.email && (!actor.emailVerified || actor.email.toLowerCase() !== invite.email)) {
      throw new APIError(403, 'Sign in with the verified email address on the invitation.');
    }
    if (invite.board.ownerId === actor.id) return;
    const where = { boardId_userId: { boardId, userId: actor.id } };
    const existing = await tx.whiteboardMember.findUnique({ where });
    if (!existing && await tx.whiteboardMember.count({ where: { boardId } }) >= 100) throw new APIError(409, 'This board has reached its collaborator limit.');
    await tx.whiteboardMember.upsert({
      where, create: { boardId, userId: actor.id, role: invite.role },
      update: invite.role === 'EDITOR' ? { role: 'EDITOR' } : {},
    });
    if (invite.email) await tx.whiteboardInvitation.update({ where: { id: invite.id }, data: { revokedAt: new Date() } });
  });
  roomChanged(boardId, 'access');
  return { boardId };
}
