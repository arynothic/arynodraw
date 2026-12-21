import { db } from '@aryno/database';
import { app } from './app';
import { stopRedis } from './rooms/bus';
import { stopRooms } from './rooms/manager';

app.listen({ port: Number(process.env.PORT ?? 4000), hostname: '0.0.0.0' });
console.info(JSON.stringify({ event: 'listening', port: app.server?.port }));
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => process.exit(1), 15000);
  deadline.unref();
  await stopRooms();
  await app.stop();
  stopRedis();
  await db.$disconnect();
  clearTimeout(deadline);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
