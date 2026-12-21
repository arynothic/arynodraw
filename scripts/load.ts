import * as Y from 'yjs';
import { decodeFrame, insert, newDocument, newElement, submission, SYNC, syncStep1 } from '@aryno/collaboration';
import type { ServerEvent } from '@aryno/types';

const BunSocket = WebSocket as unknown as new (url: string | URL, options: Bun.WebSocketOptions) => WebSocket;
const id = process.env.LOAD_BOARD_ID;
const cookie = process.env.LOAD_SESSION_COOKIE;
if (!id || !cookie) throw new Error('Set LOAD_BOARD_ID and LOAD_SESSION_COOKIE for a disposable board you own.');
const base = new URL(process.env.LOAD_API_URL ?? 'http://localhost:4000');
const origin = process.env.LOAD_WEB_ORIGIN ?? 'http://localhost:3000';
const size = Math.max(1, Math.min(1000, Number(process.env.LOAD_CONNECTIONS) || 20));
const rounds = Math.max(1, Math.min(100, Number(process.env.LOAD_ROUNDS) || 5));
const write = process.env.LOAD_WRITE === '1';
if (write && size * rounds > 2000) throw new Error('Use at most 2,000 writes in one load run.');
const concurrency = Math.max(1, Math.min(10, Number(process.env.LOAD_CONNECT_BATCH) || 5));
const samples: Record<'handshake' | 'sync' | 'save', number[]> = { handshake: [], sync: [], save: [] };
const opened = new Set<Client>();
let failures = 0;
let peakRSS = process.memoryUsage.rss();
const watcher = setInterval(() => { peakRSS = Math.max(peakRSS, process.memoryUsage.rss()); }, 250);
class Client {
  readonly socket: WebSocket;
  readonly doc = newDocument();
  readonly ready: Promise<void>;
  private waits = new Map<string, { start: number; resolve: () => void }>();
  private vector?: Uint8Array;
  private sequence = 0;

  constructor() {
    const url = new URL(`/ws/boards/${id}`, base);
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    this.socket = new BunSocket(url, { headers: { origin, cookie: cookie! } });
    this.socket.binaryType = 'arraybuffer';
    this.ready = this.wait('handshake');
    this.socket.onmessage = (event) => {
      if (typeof event.data === 'string') {
        const message = JSON.parse(event.data) as ServerEvent;
        if (message.type === 'ready') this.complete('handshake', 'handshake');
        if (message.type === 'ping') this.socket.send(JSON.stringify({ type: 'pong' }));
        if (message.type === 'saved') this.complete(`save-${message.seq}`, 'save');
      } else {
        const { tag, flags, payload } = decodeFrame(new Uint8Array(event.data as ArrayBuffer));
        if (tag === SYNC && flags === 0) this.vector = payload;
        if (tag === SYNC && (flags === 1 || flags === 2)) Y.applyUpdate(this.doc, payload);
        if (tag === SYNC && flags === 1) this.complete('sync', 'sync');
      }
    };
    this.socket.onerror = () => undefined;
  }

  private wait(key: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waits.delete(key); reject(new Error(`Timeout: ${key}`)); }, 12000);
      this.waits.set(key, { start: performance.now(), resolve: () => { clearTimeout(timer); resolve(); } });
    });
  }

  private complete(key: string, metric: keyof typeof samples) {
    const pending = this.waits.get(key);
    if (!pending) return;
    this.waits.delete(key);
    samples[metric].push(performance.now() - pending.start);
    pending.resolve();
  }

  async round() {
    const syncReady = this.wait('sync');
    this.socket.send(syncStep1(this.doc));
    await syncReady;
    if (write) {
      const element = newElement('rectangle', { x: Math.random() * 1500, y: Math.random() * 1500 });
      const basis = this.vector ?? Y.encodeStateVector(this.doc);
      insert(this.doc, [element]);
      this.sequence++;
      const saved = this.wait(`save-${this.sequence}`);
      this.socket.send(submission(this.sequence, Y.encodeStateAsUpdate(this.doc, basis)));
      await saved;
      this.vector = Y.encodeStateVector(this.doc);
    }
  }

  close() { this.socket.close(); this.doc.destroy(); }
}

try {
  for (let i = 0; i < size; i += concurrency) {
    const batch = Array.from({ length: Math.min(concurrency, size - i) }, () => new Client());
    await Promise.all(batch.map(async (client) => {
      try { await client.ready; opened.add(client); }
      catch { failures++; client.close(); }
    }));
    await Bun.sleep(250);
  }
  for (let i = 0; i < rounds; i++) {
    await Promise.all([...opened].map(async (client) => {
      try { await client.round(); } catch { failures++; opened.delete(client); client.close(); }
    }));
  }
  const percentiles = (values: number[]) => {
    const sorted = values.toSorted((a, b) => a - b);
    const percentile = (p: number) => sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)].toFixed(2)) : null;
    return { count: values.length, medianMs: percentile(0.50), p95Ms: percentile(0.95), p99Ms: percentile(0.99) };
  };
  console.log(JSON.stringify({ requestedConnections: size, healthyConnections: opened.size, failures,
    handshake: percentiles(samples.handshake), stateVectorRoundTrip: percentiles(samples.sync),
    durableSave: percentiles(samples.save), loadClientPeakRssBytes: peakRSS, loadClientCpuMicros: process.cpuUsage() }, null, 2));
  if (failures) process.exitCode = 1;
} finally {
  clearInterval(watcher);
  for (const client of opened) client.close();
}
