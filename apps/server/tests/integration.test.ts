import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import { decodeFrame, insert, newDocument, newElement, readElements, submission, syncStep1, SYNC } from '@aryno/collaboration';
import type { ServerEvent } from '@aryno/types';

const BunSocket = WebSocket as unknown as new (url: string | URL, options: Bun.WebSocketOptions) => WebSocket;
const origin = 'http://localhost:3000';
const first = 'http://localhost:4401';
const second = 'http://localhost:4402';
const children: ReturnType<typeof Bun.spawn>[] = [];
const integration = process.env.RUN_INTEGRATION === '1' ? describe : describe.skip;

function boot(port: number) {
  const child = Bun.spawn(['bun', 'apps/server/src/index.ts'], {
    env: { ...process.env, NODE_ENV: 'test', WEB_ORIGIN: origin, PORT: String(port),
      BETTER_AUTH_URL: first, REQUIRE_EMAIL_VERIFICATION: 'false', DEV_LOG_MAIL: 'true' },
    stdout: 'ignore', stderr: 'inherit',
  });
  children.push(child);
  return child;
}
async function until<T>(condition: () => T | undefined | Promise<T | undefined>, limit = 10000): Promise<T> {
  const deadline = performance.now() + limit;
  while (performance.now() < deadline) {
    const result = await condition();
    if (result !== undefined) return result;
    await Bun.sleep(25);
  }
  throw new Error('Timed out waiting for test condition.');
}
const health = (url: string) => until(async () => (await fetch(url + '/api/health').catch(() => undefined))?.ok ? true : undefined);
async function invoke(base: string, path: string, method = 'GET', body?: object, cookie?: string) {
  return fetch(base + '/api' + path, { method,
    headers: { origin, ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
}
async function signUp(label: string) {
  const response = await invoke(first, '/auth/sign-up/email', 'POST', {
    name: label, email: `${label.toLowerCase()}-${crypto.randomUUID()}@example.test`, password: 'test-passphrase-2026',
  });
  expect(response.ok).toBeTrue();
  const body = await response.json() as { user: { id: string; email: string } };
  const cookie = response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  expect(cookie).toContain('session_token=');
  return { cookie, id: body.user.id, email: body.user.email };
}

class Client {
  readonly doc = newDocument();
  readonly socket: WebSocket;
  readonly events: ServerEvent[] = [];
  remoteVector?: Uint8Array;
  synced = false;
  closed = false;

  constructor(base: string, boardId: string, cookie: string) {
    this.socket = new BunSocket(base.replace('http:', 'ws:') + '/ws/boards/' + boardId, { headers: { cookie, origin } });
    this.socket.binaryType = 'arraybuffer';
    this.socket.onmessage = (event) => {
      if (typeof event.data === 'string') {
        const message = JSON.parse(event.data) as ServerEvent;
        this.events.push(message);
        if (message.type === 'ready') this.socket.send(syncStep1(this.doc));
        if (message.type === 'ping') this.socket.send(JSON.stringify({ type: 'pong' }));
        return;
      }
      const { tag, flags, payload } = decodeFrame(new Uint8Array(event.data as ArrayBuffer));
      if (tag === SYNC && flags === 0) this.remoteVector = payload;
      if (tag === SYNC && (flags === 1 || flags === 2)) Y.applyUpdate(this.doc, payload);
      if (tag === SYNC && flags === 1) this.synced = true;
    };
    this.socket.onclose = () => { this.closed = true; };
    this.socket.onerror = () => undefined;
  }

  ready() { return until(() => this.synced && this.remoteVector ? true : undefined); }
  submit(sequence: number) { this.socket.send(submission(sequence, Y.encodeStateAsUpdate(this.doc, this.remoteVector))); }
  saved(sequence: number) { return until(() => this.events.find((event) => event.type === 'saved' && event.seq === sequence)); }
  close() { this.socket.close(); this.doc.destroy(); }
}

integration('real PostgreSQL and Redis replicas', () => {
  beforeAll(async () => { boot(4401); boot(4402); await Promise.all([health(first), health(second)]); }, 15000);
  afterAll(async () => {
    for (const child of children) child.kill();
    const codes = await Promise.all(children.map((child) => child.exited));
    expect(codes).toEqual(children.map(() => 0));
  }, 20000);

  test('sessions, concurrent replica updates, viewer restrictions, live revocation, offline replay, and restart hydration', async () => {
    const owner = await signUp('Owner'), editor = await signUp('Editor');
    expect((await invoke(first, '/users/me', 'GET', undefined, owner.cookie)).ok).toBeTrue();
    const login = await invoke(first, '/auth/sign-in/email', 'POST', { email: owner.email, password: 'test-passphrase-2026' });
    expect(login.ok).toBeTrue();

    const board = await invoke(first, '/boards', 'POST', { title: 'Replica convergence' }, owner.cookie)
      .then((response) => response.json()) as { id: string };
    const outsider = new Client(first, board.id, '');
    await until(() => outsider.closed ? true : undefined);
    expect(outsider.synced).toBeFalse();
    outsider.close();
    expect((await invoke(first, `/boards/${board.id}`, 'GET', undefined, editor.cookie)).status).toBe(404);
    const endpoint = `/boards/${board.id}`;
    expect((await invoke(first, endpoint, 'PATCH', { linkSharing: true }, owner.cookie)).ok).toBeTrue();
    const invite = await invoke(first, endpoint + '/invitations', 'POST', { role: 'EDITOR' }, owner.cookie)
      .then((response) => response.json()) as { url: string };
    const token = new URL(invite.url).hash.slice(1);
    expect((await invoke(first, '/invitations/accept', 'POST', { token }, editor.cookie)).ok).toBeTrue();

    const a = new Client(first, board.id, owner.cookie);
    const b = new Client(second, board.id, editor.cookie);
    const clients = [a, b];
    try {
      await Promise.all([a.ready(), b.ready()]);
      insert(a.doc, [newElement('rectangle', { x: 10, y: 10 })]);
      insert(b.doc, [newElement('ellipse', { x: 200, y: 120 })]);
      a.submit(1); b.submit(1);
      await Promise.all([a.saved(1), b.saved(1)]);
      await until(() => readElements(a.doc).length === 2 && readElements(b.doc).length === 2 ? true : undefined);
      expect(readElements(a.doc)).toEqual(readElements(b.doc));
      b.socket.close();
      await until(() => b.closed ? true : undefined);
      const offline = newElement('diamond', { x: 340, y: 200 });
      insert(b.doc, [offline]);
      const rejoined = new Client(second, board.id, editor.cookie);
      clients.push(rejoined);
      Y.applyUpdate(rejoined.doc, Y.encodeStateAsUpdate(b.doc));
      await rejoined.ready(); rejoined.submit(1); await rejoined.saved(1);
      await until(() => readElements(a.doc).length === 3 ? true : undefined);
      expect(readElements(a.doc)).toEqual(readElements(rejoined.doc));

      expect((await invoke(first, endpoint + '/members/' + editor.id, 'PATCH', { role: 'VIEWER' }, owner.cookie)).ok).toBeTrue();
      await until(() => rejoined.events.find((event) => event.type === 'permission' && event.role === 'VIEWER'));
      insert(rejoined.doc, [newElement('rectangle', { x: 400, y: 10 })]);
      rejoined.submit(2);
      await until(() => rejoined.closed ? true : undefined);
      expect(rejoined.events.some((event) => event.type === 'saved' && event.seq === 2)).toBeFalse();

      const saved = readElements(a.doc);
      a.socket.close();
      children[0].kill();
      expect(await children[0].exited).toBe(0);
      boot(4401);
      await health(first);
      const restored = new Client(first, board.id, owner.cookie);
      clients.push(restored);
      await restored.ready();
      expect(readElements(restored.doc)).toEqual(saved);
      expect((await invoke(first, '/auth/sign-out', 'POST', {}, owner.cookie)).ok).toBeTrue();
      expect((await invoke(first, '/users/me', 'GET', undefined, owner.cookie)).status).toBe(401);
    } finally { for (const client of clients) client.close(); }
  }, 60000);
});
