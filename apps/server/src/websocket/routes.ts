import { Elysia, t } from 'elysia';
import { db } from '@aryno/database';
import { APIError, boardRole, originAllowed, session } from '../middleware/access';
import { joined, left, onMessage, type Admission } from '../rooms/manager';

const admissions = new WeakMap<Request, Admission>();
export const socketRoutes = new Elysia({ name: 'board-sockets' }).ws('/ws/boards/:boardId', {
  params: t.Object({ boardId: t.String({ format: 'uuid' }) }),
  async beforeHandle({ request, params }) {
    if (!originAllowed(request.headers.get('origin'))) throw new APIError(403, 'Origin is not allowed.');
    const current = await session(request.headers);
    if (!current) throw new APIError(401, 'Sign in to continue.');
    const role = await boardRole(db, params.boardId, current.user.id);
    if (!role) throw new APIError(404, 'Whiteboard not found.');
    admissions.set(request, {
      boardId: params.boardId, role, sessionId: current.session.id,
      user: { id: current.user.id, name: current.user.name, image: current.user.image ?? null },
    });
  },
  open(ws) {
    const admission = admissions.get(ws.data.request);
    if (!admission) return ws.close(4401, 'Session required.');
    void joined(ws, admission);
  },
  message(ws, message) { void onMessage(ws, message); },
  close(ws) { void left(ws); },
});
