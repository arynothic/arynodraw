import { expect, test } from 'bun:test';
import { subscribe } from '../src/rooms/bus';

test('room cleanup is safe before Redis subscribes', async () => {
  const subscription = subscribe('unstarted-room', () => {});

  await expect(subscription.stop()).resolves.toBeUndefined();
  await expect(subscription.stop()).resolves.toBeUndefined();
  await expect(subscription.start()).resolves.toBeUndefined();
});
