import { expect, test } from 'bun:test';
import { imageMime } from '../src/services/image-format';

const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNId9n/HwAE6gJq1u6IUwAAAABJRU5ErkJggg==', 'base64'));

test('PNG uploads require complete, checksummed image chunks', () => {
  expect(imageMime(png)).toBe('image/png');
  expect(imageMime(png.subarray(0, 33))).toBeNull();
  const scrambled = png.slice();
  scrambled[44] ^= 16;
  expect(imageMime(scrambled)).toBeNull();
});

test('rejects inline vector and mismatched photo data', () => {
  expect(imageMime(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
  expect(imageMime(Uint8Array.from([255,216,255,229,0,5,1,2,3,4,255,217]))).toBeNull();
});
