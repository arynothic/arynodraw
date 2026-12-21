import { RedisClient } from 'bun';

export type RoomEvent = { type: 'revision' | 'access' } | { type: 'presence'; frame: string };
const instance = crypto.randomUUID();
const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
const pub = new RedisClient(url, { enableOfflineQueue: false, maxRetries: 10000, connectionTimeout: 1500 });
const sub = new RedisClient(url, { enableOfflineQueue: false, maxRetries: 10000, connectionTimeout: 1500 });
const channel = (id: string) => `aryno:board:${id}`;

export function warn(event: string, error: unknown) {
  console.warn(JSON.stringify({ event, message: error instanceof Error ? error.message : String(error) }));
}
export function publish(id: string, event: RoomEvent) {
  void pub.publish(channel(id), JSON.stringify({ instance, event })).catch((error) => warn('redis_publish', error));
}
export function subscribe(id: string, receive: (event: RoomEvent) => void) {
  const listener = (message: string) => {
    try {
      const envelope = JSON.parse(message) as { instance: string; event: RoomEvent };
      if (envelope.instance !== instance) receive(envelope.event);
    } catch (error) { warn('redis_event', error); }
  };
  return {
    start: () => sub.subscribe(channel(id), listener),
    stop: () => sub.unsubscribe(channel(id), listener),
  };
}
export const redisHealth = () => pub.ping();
export function stopRedis() { pub.close(); sub.close(); }
