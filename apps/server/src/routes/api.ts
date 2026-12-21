import { Elysia, t } from 'elysia';
import { db } from '@aryno/database';
import { demoAccount, googleEnabled } from '@aryno/auth';
import { templates } from '@aryno/collaboration';
import { MAX_IMAGE } from '@aryno/validation';
import { changeBoard, createBoard, duplicateBoard, getBoard, listBoards } from '../services/boards';
import { acceptInvitation, changeMember, createInvitation, listInvitations, members, revokeInvitation } from '../services/sharing';
import { createVersion, listVersions, previewVersion, restoreVersion } from '../services/versions';
import { getAsset, uploadAsset } from '../services/assets';
import { requireRole, user } from '../middleware/access';
import { roomChanged } from '../rooms/manager';
import { redisHealth } from '../rooms/bus';
import { getProfile, updateProfile } from '../controllers/profile';

const uuid = t.String({ format: 'uuid' });
const params = t.Object({ id: uuid });
const title = t.String({ minLength: 1, maxLength: 120, pattern: '\\S' });
const role = t.Union([t.Literal('EDITOR'), t.Literal('VIEWER')]);
const theme = t.Union([t.Literal('light'), t.Literal('dark'), t.Literal('system')]);
const person = t.Object({ id: t.String(), name: t.String(), image: t.Nullable(t.String()) });
const board = t.Object({
  id: uuid, title: t.String(), role: t.Union([t.Literal('OWNER'), role]), revision: t.Integer(), owner: person,
  members: t.Array(t.Object({ user: person, role })), starred: t.Boolean(), updatedAt: t.String(),
  archivedAt: t.Nullable(t.String()), deletedAt: t.Nullable(t.String()), linkSharing: t.Boolean(),
  preview: t.Array(t.Object({ type: t.String(), x: t.Number(), y: t.Number(), width: t.Number(), height: t.Number(), fill: t.String() })),
});

export const apiRoutes = new Elysia({ prefix: '/api' })
  .get('/health', async ({ status }) => {
    try {
      await db.$queryRaw`SELECT 1 FROM "Whiteboard" LIMIT 1`;
      await redisHealth();
      return { status: 'ok' as const };
    } catch {
      return status(503, { status: 'unavailable' as const });
    }
  }, { response: { 200: t.Object({ status: t.Literal('ok') }), 503: t.Object({ status: t.Literal('unavailable') }) } })
  .get('/auth-options', () => ({ google: googleEnabled, demo: demoAccount }), {
    response: t.Object({ google: t.Boolean(), demo: t.Nullable(t.Object({ email: t.String(), password: t.String() })) }),
  })
  .get('/templates', () => [...templates])
  .get('/users/me', ({ request }) => getProfile(request.headers))
  .patch('/users/me', ({ body, request }) => updateProfile(request.headers, body),
    { body: t.Object({ name: t.Optional(title), image: t.Optional(t.Nullable(t.String({ maxLength: 1024, format: 'uri' }))),
      theme: t.Optional(theme), snap: t.Optional(t.Boolean()) }) })
  .get('/boards', async ({ request, query }) => listBoards((await user(request.headers)).id, query), {
    query: t.Object({ scope: t.Optional(t.String({ maxLength: 20 })), q: t.Optional(t.String({ maxLength: 120 })),
      sort: t.Optional(t.String({ maxLength: 20 })), page: t.Optional(t.String({ maxLength: 6 })), limit: t.Optional(t.String({ maxLength: 3 })) }),
    response: t.Object({ items: t.Array(board), nextPage: t.Nullable(t.Number()) }),
  })
  .post('/boards', async ({ request, body }) => createBoard((await user(request.headers)).id, body.title.trim(), body.template),
    { body: t.Object({ title, template: t.Optional(t.String({ maxLength: 40 })) }), response: board })
  .get('/boards/:id', async ({ request, params: { id } }) => getBoard((await user(request.headers)).id, id), { params, response: board })
  .patch('/boards/:id', async ({ request, params: { id }, body }) => {
    const result = await changeBoard((await user(request.headers)).id, id, { ...body, title: body.title?.trim() });
    if (body.trashed !== undefined) roomChanged(id, 'access');
    return result;
  }, { params, body: t.Object({ title: t.Optional(title), archived: t.Optional(t.Boolean()),
    trashed: t.Optional(t.Boolean()), linkSharing: t.Optional(t.Boolean()) }), response: board })
  .delete('/boards/:id', async ({ request, params: { id } }) => {
    const result = await changeBoard((await user(request.headers)).id, id, { trashed: true });
    roomChanged(id, 'access');
    return result;
  }, { params, response: board })
  .post('/boards/:id/duplicate', async ({ request, params: { id } }) => duplicateBoard((await user(request.headers)).id, id), { params, response: board })
  .post('/boards/:id/star', async ({ request, params: { id }, body }) => {
    const actor = await user(request.headers);
    await requireRole(db, id, actor.id, 'read');
    if (body.starred) await db.starredWhiteboard.upsert({
      where: { userId_boardId: { userId: actor.id, boardId: id } },
      create: { userId: actor.id, boardId: id }, update: {},
    });
    else await db.starredWhiteboard.deleteMany({ where: { userId: actor.id, boardId: id } });
    return { starred: body.starred };
  }, { params, body: t.Object({ starred: t.Boolean() }), response: t.Object({ starred: t.Boolean() }) })
  .get('/boards/:id/members', async ({ params: { id }, request }) => members(id, (await user(request.headers)).id), { params })
  .patch('/boards/:id/members/:memberId', async ({ params: { id, memberId }, request, body }) =>
    changeMember(id, (await user(request.headers)).id, memberId, body.role),
    { params: t.Object({ id: uuid, memberId: t.String({ maxLength: 100 }) }), body: t.Object({ role }) })
  .delete('/boards/:id/members/:memberId', async ({ params: { id, memberId }, request }) =>
    changeMember(id, (await user(request.headers)).id, memberId, null), { params: t.Object({ id: uuid, memberId: t.String({ maxLength: 100 }) }) })
  .get('/boards/:id/invitations', async ({ params: { id }, request }) => listInvitations(id, (await user(request.headers)).id), { params })
  .post('/boards/:id/invitations', async ({ params: { id }, request, body }) =>
    createInvitation(id, (await user(request.headers)).id, body.role, body.email),
    { params, body: t.Object({ email: t.Optional(t.String({ format: 'email', maxLength: 254 })), role }) })
  .delete('/boards/:id/invitations/:invitationId', async ({ params: { id, invitationId }, request }) =>
    revokeInvitation(id, (await user(request.headers)).id, invitationId), { params: t.Object({ id: uuid, invitationId: uuid }) })
  .post('/invitations/accept', async ({ request, body }) => acceptInvitation(body.token, await user(request.headers)),
    { body: t.Object({ token: t.String({ pattern: '^[a-zA-Z0-9_-]{43}$' }) }) })
  .get('/boards/:id/versions', async ({ params: { id }, request }) => listVersions(id, (await user(request.headers)).id), { params })
  .post('/boards/:id/versions', async ({ params: { id }, request, body }) => createVersion(id, (await user(request.headers)).id, body.name.trim()),
    { params, body: t.Object({ name: title }) })
  .get('/boards/:id/versions/:versionId', async ({ params: { id, versionId }, request }) => previewVersion(id, versionId, (await user(request.headers)).id),
    { params: t.Object({ id: uuid, versionId: uuid }) })
  .post('/boards/:id/versions/:versionId/restore', async ({ params: { id, versionId }, request, body }) =>
    restoreVersion(id, versionId, (await user(request.headers)).id, body.revision),
    { params: t.Object({ id: uuid, versionId: uuid }), body: t.Object({ revision: t.Integer({ minimum: 0 }) }) })
  .post('/boards/:id/assets', async ({ params: { id }, request, body }) => uploadAsset(id, (await user(request.headers)).id, body.file),
    { params, body: t.Object({ file: t.File({ maxSize: MAX_IMAGE, type: ['image/png', 'image/jpeg'] }) }) })
  .get('/boards/:id/assets/:assetId', async ({ params: { id, assetId }, request }) => getAsset(id, (await user(request.headers)).id, assetId),
    { params: t.Object({ id: uuid, assetId: uuid }) });
