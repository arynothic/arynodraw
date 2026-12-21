import { describe, expect, test } from 'bun:test';
import { boxBetween, overlaps, rotate, screenToWorld, worldToScreen, zoomAt } from './geometry';

describe('world coordinates', () => {
  test('pan and scale preserve positions through round trips', () => {
    const camera = { x: -380, y: 510, zoom: 2.5 };
    const point = { x: -90, y: 200 };
    expect(screenToWorld(worldToScreen(point, camera), camera)).toEqual(point);
  });
  test('zoom pins the world point under the cursor', () => {
    const camera = { x: 110, y: -30, zoom: 0.5 };
    const point = { x: 250, y: 180 };
    expect(screenToWorld(point, zoomAt(camera, point, 2))).toEqual(screenToWorld(point, camera));
  });
  test('reverse marquee drag normalizes and selects intersecting elements', () => {
    expect(overlaps(boxBetween({ x: 30, y: 70 }, { x: -10, y: -20 }), { x: 15, y: 60, width: 20, height: 20 })).toBeTrue();
    expect(rotate({ x: 10, y: 0 }, 90).y).toBeCloseTo(10);
  });
});
