import * as Y from 'yjs';
import * as aware from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { AWARENESS, SUBMIT, SUBMIT_PART, SYNC, awarenessFrame, decodeFrame, syncStep1, syncStep2, updateFrame } from '@aryno/collaboration';
import { db } from '@aryno/database';
import { shapes, type Presence, type PublicUser, type Role, type ServerEvent } from '@aryno/types';
import { coordinate, idSchema, MAX_DOCUMENT, MAX_UPDATE } from '@aryno/validation';
import { commitUpdate, loadDocument, readHead } from '../collaboration/persistence';
import { APIError, boardRole, writable } from '../middleware/access';
import { publish, subscribe, warn, type RoomEvent } from './bus';

export interface Socket {
  id: string;
  sendText(value: string): number;
  sendBinary(value: Uint8Array): number;
  close(code?: number, reason?: string): unknown;
}
export interface Admission { boardId: string; user: PublicUser; sessionId: string; role: Role }
interface Peer extends Admission {
  socket: Socket;
  presenceId: number;
  clock: number;
  lastSeen: number;
  budget: number;
  budgetAt: number;
  pending: boolean;
  joined: boolean;
  parts?: { seq: number; chunks: Uint8Array[]; size: number; started: number };
}
const PALETTE = ['#8165ed', '#158678', '#d66036', '#ca4780', '#287bd0', '#957114'];
const TOOLS = new Set<string>(['select', 'hand', 'eraser', ...shapes]);
const peers = new Map<string, Peer>();
const rooms = new Map<string, Promise<Room>>();
let assemblingBytes = 0;

function send(peer: Peer, value: ServerEvent | Uint8Array) {
  const result = value instanceof Uint8Array ? peer.socket.sendBinary(value) : peer.socket.sendText(JSON.stringify(value));
  if (result === 0) peer.socket.close(1013, 'Slow connection. Reconnect to catch up.');
}

class Room {
  readonly clients = new Set<Peer>();
  readonly awareness: aware.Awareness;
  readonly subscription;
  readonly timer: ReturnType<typeof setInterval>;
  private refreshed: Promise<void> | null = null;
  private subscriptionReady = false;
  private stopped = false;
  private needsRefresh = false;

  constructor(readonly id: string, public doc: Y.Doc, public revision: number) {
    this.awareness = new aware.Awareness(doc);
    this.awareness.setLocalState(null);
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      const bytes = aware.encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed]);
      for (const peer of this.clients) if (peer.joined) send(peer, awarenessFrame(bytes));
      if (origin === 'local-presence') publish(this.id, { type: 'presence', frame: Buffer.from(bytes).toString('base64') });
    });
    this.subscription = subscribe(id, (event) => this.event(event));
    this.subscribe();
    this.timer = setInterval(() => {
      if (!this.subscriptionReady) this.subscribe();
      this.refresh().catch((error) => warn('room_refresh', error));
    }, 5000);
  }

  private subscribe() {
    this.subscription.start().then(() => {
      if (this.stopped) return this.subscription.stop();
      this.subscriptionReady = true;
    }).catch((error) => warn('redis_subscribe', error));
  }

  event(event: RoomEvent) {
    if (event.type === 'presence') {
      aware.applyAwarenessUpdate(this.awareness, Buffer.from(event.frame, 'base64'), 'redis');
    } else {
      this.refresh().catch((error) => warn('room_event', error));
    }
  }

  refresh(): Promise<void> {
    if (this.refreshed) { this.needsRefresh = true; return this.refreshed; }
    this.refreshed = this.refreshNow().finally(() => {
      this.refreshed = null;
      if (!this.stopped && this.needsRefresh) {
        this.needsRefresh = false;
        void this.refresh().catch((error) => warn('room_refresh', error));
      }
    });
    return this.refreshed;
  }

  private async refreshNow() {
    if (this.stopped || !this.clients.size) return;
    const clients = [...this.clients];
    const { head, active, loaded } = await db.$transaction(async (tx) => {
      const head = await tx.whiteboard.findUnique({
        where: { id: this.id }, select: { revision: true, deletedAt: true, ownerId: true,
          members: { where: { userId: { in: clients.map((peer) => peer.user.id) } }, select: { userId: true, role: true } },
        },
      });
      const sessions = await tx.session.findMany({
        where: { id: { in: clients.map((peer) => peer.sessionId) }, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      const loaded = head && !head.deletedAt && head.revision > this.revision ? await loadDocument(tx, this.id) : null;
      return { head, active: new Set(sessions.map(({ id }) => id)), loaded };
    }, { isolationLevel: 'RepeatableRead' });
    const members = new Map<string, Role>(head?.members.map(({ userId, role }) => [userId, role]) ?? []);
    if (this.stopped) { loaded?.doc.destroy(); return; }
    for (const peer of clients) {
      if (!this.clients.has(peer)) continue;
      const role: Role | null = !head || head.deletedAt || !active.has(peer.sessionId) ? null
        : head.ownerId === peer.user.id ? 'OWNER' : members.get(peer.user.id) ?? null;
      if (role !== peer.role) {
        send(peer, { type: 'permission', role });
        if (!role) {
          peer.joined = false;
          peer.socket.close(4403, 'Access revoked.');
        } else peer.role = role;
      }
    }
    if (!loaded) return;
    try {
      if (this.stopped) return;
      const update = Y.encodeStateAsUpdate(loaded.doc, Y.encodeStateVector(this.doc));
      Y.applyUpdate(this.doc, update);
      this.revision = loaded.revision;
      for (const peer of clients) {
        if (peer.joined && this.clients.has(peer)) send(peer, updateFrame(update));
      }
    } finally { loaded.doc.destroy(); }
  }

  presence(peer: Peer, value: Omit<Presence, 'user'> | null) {
    const frame = encoding.createEncoder();
    encoding.writeVarUint(frame, 1);
    encoding.writeVarUint(frame, peer.presenceId);
    const previous = this.awareness.meta.get(peer.presenceId)?.clock ?? 0;
    peer.clock = Math.max(peer.clock, previous) + 1;
    encoding.writeVarUint(frame, peer.clock);
    const color = PALETTE[Array.from(peer.user.id).reduce((hash, letter) => (hash * 31 + letter.charCodeAt(0)) >>> 0, 0) % PALETTE.length];
    encoding.writeVarString(frame, JSON.stringify(value && { ...value, user: { ...peer.user, color } }));
    aware.applyAwarenessUpdate(this.awareness, encoding.toUint8Array(frame), 'local-presence');
  }

  destroy() {
    this.stopped = true;
    clearInterval(this.timer);
    void this.subscription.stop().catch(() => undefined);
    this.doc.destroy();
  }
}

function getRoom(id: string): Promise<Room> {
  const existing = rooms.get(id);
  if (existing) return existing;
  const pending: Promise<Room> = readHead(id).then(({ doc, revision }) => new Room(id, doc, revision))
    .catch((error: unknown) => { rooms.delete(id); throw error; });
  rooms.set(id, pending);
  return pending;
}

export function roomChanged(id: string, type: 'revision' | 'access') {
  publish(id, { type });
  const local = rooms.get(id);
  if (local) void local.then((room) => room.event({ type })).catch((error) => warn('room_notify', error));
}

export async function joined(socket: Socket, admitted: Admission) {
  if (peers.size >= 2000) return socket.close(1013, 'Server is busy.');
  const peer: Peer = { ...admitted, socket, presenceId: crypto.getRandomValues(new Uint32Array(1))[0],
    clock: 0, lastSeen: Date.now(), budget: 80, budgetAt: Date.now(), pending: false, joined: false };
  peers.set(socket.id, peer);
  try {
    const room = await getRoom(admitted.boardId);
    if (peers.get(socket.id) !== peer) return;
    if (room.clients.size >= 100) return socket.close(1013, 'Room is busy.');
    room.clients.add(peer);
    await room.refresh();
    const authorized = await boardRole(db, admitted.boardId, peer.user.id);
    if (peers.get(socket.id) !== peer || !authorized) {
      socket.close(4403, 'Access revoked.');
      return;
    }
    peer.joined = true;
    peer.role = authorized;
    send(peer, { type: 'ready', role: peer.role, user: peer.user });
    // Both sides request missing changes. Editors submit their delta via the durable envelope.
    send(peer, syncStep1(room.doc));
    send(peer, awarenessFrame(aware.encodeAwarenessUpdate(room.awareness, [...room.awareness.getStates().keys()])));
  } catch (error) {
    warn('room_join', error);
    socket.close(1013, 'Could not load board.');
  }
}

export async function left(socket: Socket) {
  const peer = peers.get(socket.id);
  if (!peer) return;
  peers.delete(socket.id);
  discardParts(peer);
  const pending = rooms.get(peer.boardId);
  if (!pending) return;
  try {
    const room = await pending;
    if (room.clients.delete(peer)) room.presence(peer, null);
    if (!room.clients.size) {
      setTimeout(() => {
        if (room.clients.size || rooms.get(peer.boardId) !== pending) return;
        rooms.delete(peer.boardId);
        room.destroy();
      }, 30000).unref();
    }
  } catch (error) { warn('room_leave', error); }
}

function parsePresence(bytes: Uint8Array): Omit<Presence, 'user'> | null {
  if (bytes.byteLength > 4096) throw new Error('Awareness is too large.');
  const input = decoding.createDecoder(bytes);
  if (decoding.readVarUint(input) !== 1) throw new Error('Expected one awareness state.');
  decoding.readVarUint(input);
  decoding.readVarUint(input);
  const raw = JSON.parse(decoding.readVarString(input)) as Partial<Presence> | null;
  if (decoding.hasContent(input)) throw new Error('Invalid awareness frame.');
  if (!raw) return null;
  const cursor = raw.cursor && Number.isFinite(raw.cursor.x) && Number.isFinite(raw.cursor.y) &&
    Math.abs(raw.cursor.x) <= 1e7 && Math.abs(raw.cursor.y) <= 1e7 ? { x: raw.cursor.x, y: raw.cursor.y } : null;
  return {
    cursor, selected: Array.isArray(raw.selected) ? raw.selected.slice(0, 36).filter((id) => idSchema.safeParse(id).success) : [],
    preview: Array.isArray(raw.preview) ? raw.preview.slice(0, 12).flatMap((item) => {
      if (!item || !idSchema.safeParse(item.id).success ||
          ![item.x, item.y, item.width, item.height, item.rotation].every((value) => coordinate.safeParse(value).success) ||
          item.width < 0 || item.height < 0 || item.width > 1e6 || item.height > 1e6 || Math.abs(item.rotation) > 36000) return [];
      return [{ id: item.id, x: item.x, y: item.y, width: item.width, height: item.height, rotation: item.rotation }];
    }) : [],
    tool: raw.tool && TOOLS.has(raw.tool) ? raw.tool : 'select',
  };
}

function discardParts(peer: Peer) {
  if (peer.parts) assemblingBytes -= peer.parts.size;
  peer.parts = undefined;
}
function assemble(peer: Peer, seq: number, payload: Uint8Array, index: number, last: boolean) {
  if (index === 0 && !peer.parts) peer.parts = { seq, chunks: [], size: 0, started: Date.now() };
  const task = peer.parts;
  if (!task || seq !== task.seq || index !== task.chunks.length || payload.byteLength < 1 ||
      task.size + payload.byteLength > MAX_DOCUMENT) throw new APIError(400, 'Invalid update fragments.');
  if (assemblingBytes + payload.byteLength > 24 * 1024 * 1024) throw new APIError(503, 'The server is busy. Retrying the save.');
  task.chunks.push(payload);
  task.size += payload.byteLength;
  assemblingBytes += payload.byteLength;
  if (!last) return null;
  const combined = new Uint8Array(task.size);
  let offset = 0;
  for (const chunk of task.chunks) { combined.set(chunk, offset); offset += chunk.byteLength; }
  discardParts(peer);
  return combined;
}

export async function onMessage(socket: Socket, message: unknown) {
  const peer = peers.get(socket.id);
  if (!peer?.joined) return;
  const now = Date.now();
  peer.budget = Math.min(80, peer.budget + (now - peer.budgetAt) * 0.045);
  peer.budgetAt = now;
  if (--peer.budget < 0) return socket.close(4429, 'Too many messages.');
  if (message === 'pong' || (typeof message === 'object' && message !== null && 'type' in message && message.type === 'pong')) {
    peer.lastSeen = now;
    return;
  }
  const bytes = message instanceof Uint8Array ? message : message instanceof ArrayBuffer ? new Uint8Array(message) : null;
  if (!bytes || bytes.byteLength > MAX_UPDATE + 24) return socket.close(4400, 'Invalid message size.');
  const room = await rooms.get(peer.boardId);
  if (!room || !peer.joined || !peers.has(socket.id)) return;

  try {
    const { tag, flags, payload, part } = decodeFrame(bytes);
    if (tag === SYNC && flags === 0) {
      const [role, active] = await Promise.all([
        boardRole(db, room.id, peer.user.id),
        db.session.findFirst({ where: { id: peer.sessionId, expiresAt: { gt: new Date() } }, select: { id: true } }),
      ]);
      if (!active) throw new APIError(401, 'Your session has expired.');
      if (!role) throw new APIError(403, 'Access revoked.');
      send(peer, syncStep2(room.doc, payload));
      return;
    }
    if (tag === AWARENESS) {
      const presence = parsePresence(payload);
      if (presence && !writable(peer.role)) presence.preview = [];
      room.presence(peer, presence);
      return;
    }
    if (((tag !== SUBMIT && tag !== SUBMIT_PART) || flags < 1 || flags > Number.MAX_SAFE_INTEGER || payload.byteLength > MAX_UPDATE) || !writable(peer.role)) {
      throw new APIError(403, 'Only board editors can submit changes.');
    }
    if (peer.pending) return socket.close(4429, 'Wait for the pending save.');
    if (peer.parts && !part) throw new APIError(400, 'Finish the pending update first.');
    const update = part ? assemble(peer, flags, payload, part.index, part.last === 1) : payload;
    if (!update) return;
    peer.pending = true;
    send(peer, { type: 'received', seq: flags });
    try {
      const result = await commitUpdate(room.id, peer.user.id, peer.sessionId, update);
      if (result.changed) roomChanged(room.id, 'revision');
      send(peer, { type: 'saved', seq: flags, revision: result.revision });
    } finally { peer.pending = false; }
  } catch (error) {
    discardParts(peer);
    const api = error instanceof APIError ? error : null;
    if (!api) warn('socket_message', error);
    const fatal = api?.status === 400 || api?.status === 403 || api?.status === 404 || api?.status === 401;
    send(peer, { type: 'error', message: api?.message ?? 'Save failed. Reconnecting to retry.', fatal, status: api?.status ?? 503 });
    socket.close(fatal ? 4403 : 1013, fatal ? 'Update rejected.' : 'Retry required.');
  }
}

const heartbeat = setInterval(() => {
  for (const peer of peers.values()) {
    if (peer.parts && Date.now() - peer.parts.started > 20000) peer.socket.close(4408, 'Update timed out.');
    else if (Date.now() - peer.lastSeen > 45000) peer.socket.close(4408, 'Heartbeat timed out.');
    else if (peer.joined) send(peer, { type: 'ping' });
  }
}, 15000);
heartbeat.unref();
export async function stopRooms() {
  clearInterval(heartbeat);
  for (const peer of peers.values()) peer.socket.close(1001, 'Server shutting down.');
  const active = await Promise.allSettled(rooms.values());
  for (const result of active) if (result.status === 'fulfilled') result.value.destroy();
  rooms.clear();
}
