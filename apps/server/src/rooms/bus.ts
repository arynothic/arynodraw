import { RedisClient } from 'bun';

export type RoomEvent = { type: 'revision' | 'access' } | { type: 'presence'; frame: string };
const instance = crypto.randomUUID();
const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
const pub = new RedisClient(url, { enableOfflineQueue: false, maxRetries: 10000, connectionTimeout: 1500 });
// Subscription cleanup can wait for reconnection. Publications are ephemeral.
const sub = new RedisClient(url, { enableOfflineQueue: true, maxRetries: 10000, connectionTimeout: 1500 });
const channel = (id: string) => `aryno:board:${id}`;
let connecting: Promise<void> | undefined;

export function warn(event: string, error: unknown) {
  console.warn(JSON.stringify({ event, message: error instanceof Error ? error.message : String(error) }));
}
export function publish(id: string, event: RoomEvent) {
  void pub.publish(channel(id), JSON.stringify({ instance, event })).catch((error) => warn('redis_publish', error));
}
export function subscribe(id: string, receive: (event: RoomEvent) => void) {
  const topic = channel(id);
  let starting: Promise<void> | undefined;
  let subscribed = false;
  let stopped = false;
  const listener = (message: string) => {
    if (stopped) return;
    try {
      const envelope = JSON.parse(message) as { instance: string; event: RoomEvent };
      if (envelope.instance !== instance) receive(envelope.event);
    } catch (error) { warn('redis_event', error); }
  };

  async function startSubscription() {
    if (!sub.connected) {
      connecting ??= sub.connect().finally(() => { connecting = undefined; });
      await connecting;
    }
    if (stopped) return;
    await sub.subscribe(topic, listener);
    subscribed = true;
  }

  return {
    async start() {
      if (stopped || subscribed) return;
      starting ??= startSubscription().finally(() => { starting = undefined; });
      await starting;
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      await starting?.catch(() => undefined);
      if (subscribed) await sub.unsubscribe(topic, listener);
    },
  };
}
export const redisHealth = () => pub.ping();
export function stopRedis() { pub.close(); sub.close(); }
