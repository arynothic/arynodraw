import * as Y from 'yjs';
import * as awareness from 'y-protocols/awareness';
import { IndexeddbPersistence } from 'y-indexeddb';
import { AWARENESS, LOCAL, NETWORK, SYNC, awarenessFrame, createUndo, decodeFrame,
  compareOrder, deletionsOf, elementsOf, newDocument, readElement, submission, submissionPart, syncStep1 } from '@aryno/collaboration';
import type { BoardElement, Presence, Role, ServerEvent } from '@aryno/types';
import { MAX_DOCUMENT, MAX_UPDATE } from '@aryno/validation';
import { apiOrigin, fetchBoard, RequestError } from '@/lib/api';
import { documentKey, forgetBoard } from '@/lib/offline';

type SaveState = 'loading' | 'connecting' | 'offline' | 'saving' | 'received' | 'saved' | 'readonly' | 'failed' | 'forbidden';
export interface BoardSnapshot {
  elements: BoardElement[];
  presence: Presence[];
  status: SaveState;
  role: Role;
  message: string;
  socketOpen: boolean;
}
export class BoardProvider {
  doc = newDocument();
  undo = createUndo(this.doc);
  private presence = new awareness.Awareness(this.doc);
  private cache: IndexeddbPersistence | null = null;
  private socket: WebSocket | null = null;
  private snapshot: BoardSnapshot;
  private listeners = new Set<() => void>();
  private stopped = false;
  private retry = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private timeout?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private knownGeneration = -1;
  private requested = false;
  private serverVector: Uint8Array | undefined;
  private syncing = false;
  private inflight: { seq: number; generation: number; vector: Uint8Array } | undefined;
  private seq = 0;
  private cursorAt = 0;
  private readonly projection = new Map<string, BoardElement>();
  private readonly changedIds = new Set<string>();
  private visibilityChanged = false;

  constructor(readonly boardId: string, readonly userId: string, role: Role, private roleChanged: (role: Role | null) => void) {
    this.snapshot = { elements: [], presence: [], role, status: 'loading', message: '', socketOpen: false };
    this.presence.setLocalState({ cursor: null, selected: [], tool: 'select' });
    this.presence.on('change', this.awarenessChanged);
    this.presence.on('update', this.sendAwareness);
    const elements = elementsOf(this.doc);
    elements.observeDeep((events) => {
      for (const event of events) {
        const id = event.path[0];
        if (typeof id === 'string') this.changedIds.add(id);
        else if (event.target === elements && event instanceof Y.YMapEvent) {
          for (const key of event.keysChanged) this.changedIds.add(key);
        }
      }
    });
    deletionsOf(this.doc).observe(() => { this.visibilityChanged = true; });
    this.doc.on('update', this.docChanged);
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(patch: Partial<BoardSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  async start() {
    if (typeof indexedDB !== 'undefined') {
      try {
        this.cache = new IndexeddbPersistence(documentKey(this.userId, this.boardId, this.snapshot.role), this.doc);
        await Promise.race([this.cache.whenSynced, new Promise((resolve) => setTimeout(resolve, 1500))]);
      } catch { this.cache = null; }
    }
    if (this.stopped) return;
    this.refreshElements();
    window.addEventListener('online', this.connect);
    window.addEventListener('offline', this.disconnected);
    this.connect();
  }

  private docChanged = (_update: Uint8Array, origin: unknown) => {
    this.refreshElements();
    if (origin !== LOCAL && origin !== this.undo && origin !== this.cache) return;
    this.generation++;
    if (origin === this.cache) { this.scheduleSave(); return; }
    this.set({ status: this.snapshot.socketOpen ? 'saving' : 'offline' });
    this.scheduleSave();
  };

  private refreshElements() {
    if (!this.changedIds.size && !this.visibilityChanged) return;
    const elements = elementsOf(this.doc);
    for (const id of this.changedIds) {
      const item = elements.get(id);
      if (item) this.projection.set(id, readElement(item));
      else this.projection.delete(id);
    }
    this.changedIds.clear();
    this.visibilityChanged = false;
    const hidden = new Set(deletionsOf(this.doc).values());
    this.set({ elements: [...this.projection.values()].filter((item) => !hidden.has(item.id)).sort(compareOrder) });
  }

  updatePresence(state: Omit<Presence, 'user'>, force = false) {
    if (!force && performance.now() - this.cursorAt < 42) return;
    this.cursorAt = performance.now();
    this.presence.setLocalState({ ...state, selected: state.selected.slice(0, 36), preview: state.preview?.slice(0, 12) });
  }
  private awarenessChanged = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
    if ([...added, ...updated, ...removed].every((id) => id === this.doc.clientID)) return;
    const states: unknown[] = Array.from(this.presence.getStates().values());
    this.set({ presence: states.filter((state): state is Presence =>
      Boolean(state && typeof state === 'object' && 'user' in state && state.user)) });
  };
  private sendAwareness = (_change: unknown, origin: unknown) => {
    if (origin !== 'local' || this.socket?.readyState !== WebSocket.OPEN || !this.snapshot.socketOpen) return;
    this.socket.send(awarenessFrame(awareness.encodeAwarenessUpdate(this.presence, [this.doc.clientID])));
  };

  private connect = () => {
    if (this.stopped || this.snapshot.status === 'forbidden' || this.socket) return;
    clearTimeout(this.retryTimer);
    if (!navigator.onLine) { this.set({ status: 'offline', socketOpen: false }); return; }
    const url = new URL(`/ws/boards/${this.boardId}`, apiOrigin());
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    this.set({ status: 'connecting', socketOpen: false });
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    this.requested = false;
    this.serverVector = undefined;
    this.syncing = false;
    this.knownGeneration = -1;
    this.inflight = undefined;
    this.timeout = setTimeout(() => socket.close(), 12000);
    socket.onmessage = (event) => {
      if (this.stopped || this.socket !== socket) return;
      try {
        if (typeof event.data === 'string') this.event(JSON.parse(event.data) as ServerEvent);
        else this.binary(new Uint8Array(event.data as ArrayBuffer));
      } catch {
        this.set({ status: 'failed', message: 'The server sent an invalid board update.' });
        socket.close();
      }
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      clearTimeout(this.timeout);
      this.socket = null;
      awareness.removeAwarenessStates(this.presence, [...this.presence.getStates().keys()].filter((id) => id !== this.doc.clientID), NETWORK);
      if (this.stopped) return;
      if ([4401, 4403].includes(event.code) || this.snapshot.status === 'forbidden') {
        if (this.snapshot.status !== 'forbidden' && this.snapshot.status !== 'failed') this.deny();
        return;
      }
      this.set({ socketOpen: false, status: navigator.onLine ? 'connecting' : 'offline' });
      if (navigator.onLine) void fetchBoard(this.boardId).catch((error) => {
        if (!this.stopped && error instanceof RequestError && [401, 403, 404].includes(error.status)) this.deny();
      });
      this.retryTimer = setTimeout(this.connect, Math.min(15000, 500 * 2 ** Math.min(this.retry++, 5)) + Math.random() * 200);
    };
  };

  retrySave = () => {
    if (this.stopped || this.snapshot.status === 'forbidden') return;
    this.set({ message: '' });
    if (this.socket?.readyState === WebSocket.OPEN) this.scheduleSave();
    else this.connect();
  };

  private disconnected = () => { this.socket?.close(); this.set({ status: 'offline', socketOpen: false }); };

  private event(event: ServerEvent) {
    switch (event.type) {
      case 'ready':
        if (event.user.id !== this.userId) { this.deny(); return; }
        if (event.role === 'VIEWER' && this.snapshot.role !== 'VIEWER') {
          this.roleChanged('VIEWER'); this.set({ role: 'VIEWER', status: 'readonly', socketOpen: false }); return;
        }
        if (this.snapshot.role !== event.role) {
          const wasViewer = this.snapshot.role === 'VIEWER';
          this.roleChanged(event.role);
          if (wasViewer) return;
        }
        this.set({ role: event.role, socketOpen: true, message: '', status: 'connecting' });
        this.socket?.send(syncStep1(this.doc));
        this.requested = true;
        this.sendAwareness(null, 'local');
        break;
      case 'permission':
        if (!event.role) this.deny();
        else if (event.role === 'VIEWER') {
          this.roleChanged('VIEWER'); this.set({ role: 'VIEWER', status: 'readonly', socketOpen: false });
        }
        else { this.set({ role: event.role }); this.roleChanged(event.role); this.socket?.close(); }
        break;
      case 'ping': this.socket?.send(JSON.stringify({ type: 'pong' })); break;
      case 'received':
        if (event.seq === this.inflight?.seq) this.set({ status: 'received' });
        break;
      case 'saved':
        if (event.seq !== this.inflight?.seq) return;
        clearTimeout(this.timeout);
        this.knownGeneration = this.inflight.generation;
        this.serverVector = this.inflight.vector;
        this.inflight = undefined;
        this.set({ status: this.knownGeneration === this.generation ? 'saved' : 'saving' });
        this.scheduleSave();
        break;
      case 'error':
        this.set({ status: 'failed', message: event.message, socketOpen: !event.fatal });
        if (event.status === 401 || event.status === 404) this.deny();
        else if (event.status === 403) void fetchBoard(this.boardId).then(({ role }) => {
          if (this.stopped) return;
          if (role === 'VIEWER' && this.snapshot.role !== 'VIEWER') this.roleChanged('VIEWER');
        }).catch((error) => {
          if (!this.stopped && error instanceof RequestError && [401, 403, 404].includes(error.status)) this.deny();
        });
        break;
    }
  }

  private binary(bytes: Uint8Array) {
    const { tag, flags, payload } = decodeFrame(bytes);
    if (tag === AWARENESS) {
      awareness.applyAwarenessUpdate(this.presence, payload, NETWORK);
      return;
    }
    if (tag !== SYNC) return;
    if (flags === 0) this.serverVector = payload;
    else if (flags === 1 || flags === 2) Y.applyUpdate(this.doc, payload, NETWORK);
    if (flags === 1 && this.requested) {
      clearTimeout(this.timeout);
      this.retry = 0;
      this.syncing = true;
      if (this.snapshot.role === 'VIEWER') this.set({ status: 'readonly' });
    }
    this.scheduleSave();
  }

  private scheduleSave() {
    if (this.saveTimer || this.stopped) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.save();
    }, 65);
  }

  private save() {
    const socket = this.socket;
    const vector = this.serverVector;
    if (!socket || socket.readyState !== WebSocket.OPEN || !vector || !this.syncing ||
        this.snapshot.role === 'VIEWER' || this.inflight || this.knownGeneration === this.generation) return;
    const update = Y.encodeStateAsUpdate(this.doc, vector);
    const decoded = Y.decodeUpdate(update);
    if (decoded.structs.length === 0 && decoded.ds.clients.size === 0) {
      this.knownGeneration = this.generation;
      this.set({ status: 'saved' });
      return;
    }
    if (update.byteLength > MAX_DOCUMENT) {
      this.set({ status: 'failed', message: 'The pending changes exceed the 8 MB document limit.' });
      return;
    }
    const seq = ++this.seq;
    this.inflight = { seq, generation: this.generation, vector: Y.encodeStateVector(this.doc) };
    this.set({ status: 'saving' });
    if (update.byteLength <= MAX_UPDATE) socket.send(submission(seq, update));
    else for (let offset = 0, index = 0; offset < update.byteLength; offset += MAX_UPDATE, index++) {
      const end = Math.min(offset + MAX_UPDATE, update.byteLength);
      socket.send(submissionPart(seq, index, end === update.byteLength, update.subarray(offset, end)));
    }
    this.timeout = setTimeout(() => socket.close(), 18000);
  }

  private deny() {
    this.set({ status: 'forbidden', message: 'Your access to this whiteboard has changed.', socketOpen: false });
    void this.cache?.clearData().catch(() => undefined);
    forgetBoard(this.userId, this.boardId);
    this.roleChanged(null);
    this.socket?.close();
  }

  async destroy(clear = false) {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timeout);
    clearTimeout(this.retryTimer);
    clearTimeout(this.saveTimer);
    window.removeEventListener('online', this.connect);
    window.removeEventListener('offline', this.disconnected);
    this.socket?.close();
    if (clear && this.cache) {
      await Promise.race([this.cache.clearData().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 500))]);
    }
    this.presence.destroy();
    this.undo.destroy();
    this.doc.destroy();
  }
}
