import type { Vec3 } from '@aio/schema';
import { Box3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import {
  detailCamera,
  inspectionPin,
  roomCamera,
  ROOM_FRACTION,
  savedViewFits,
} from './locatorPose';

const p: Vec3 = [4, 2, 0];
const eye: Vec3 = [0, 2, 0];
const box = new Box3(new Vector3(-4, 0, -3), new Vector3(4, 5, 3));
const view = { eye, target: p, position: p, layer: 'cloud', fov: 38 };
const source = { pos: [1, 2, 0] as Vec3, q: [0, -Math.SQRT1_2, 0, Math.SQRT1_2] as const };
const aspect = 4 / 3;

describe('printed location cameras', () => {
  it('shares the first local point with the editor, rejecting mismatched geometry or room', () => {
    const m = spacesManifest();
    const [issue] = spacesIssues();
    if (!issue) throw new Error('fixture');
    expect(inspectionPin(m, issue)).toEqual({ layer: 'cloud-a', position: [1.5, 4, -2.25] });
    expect(inspectionPin(m, issue, null)).toBeNull();
    issue.sightings.unshift({
      on: 'pointcloud',
      layer: 'cloud-a',
      geom: { type: 'box3', min: [0, 0, 0], max: [1, 1, 1] },
    });
    expect(inspectionPin(m, issue)).toBeNull();
    issue.sightings.shift();
    issue.sightings.unshift({
      on: 'image',
      layer: 'cloud-b',
      photo: 'other',
      geom: { type: 'point', x: 0, y: 0 },
    });
    expect(inspectionPin(m, issue)).toBeNull();
  });
  it('rejects a pin behind, on top of, or beyond the edge of the saved camera', () => {
    expect(savedViewFits(view)).toBe(true);
    expect(savedViewFits({ ...view, target: eye })).toBe(false);
    expect(savedViewFits({ ...view, position: [-1, 2, 0] })).toBe(false);
    expect(savedViewFits({ ...view, position: [4, 4, 0] })).toBe(false);
    expect(savedViewFits({ ...view, position: [4, 2, Number.NaN] })).toBe(false);
    expect(savedViewFits({ ...view, fov: 180 })).toBe(false);
    expect(savedViewFits({ ...view, target: [0, 4, 0], position: [0, 4, 0] })).toBe(true);
  });

  it('retains the saved framing and field of view only while the pin and layer match', () => {
    const saved = { ...view, target: [4, 2.5, 0] as Vec3 };
    const original = detailCamera(box, aspect, p, 'cloud', saved, source);
    expect(original.mode).toBe('saved');
    expect(original.camera.position.toArray()).toEqual(eye);
    expect(original.camera.fov).toBe(38);
    expect(new Vector3(...p).project(original.camera).y).toBeLessThan(-0.1);
    expect(detailCamera(box, aspect, p, 'new', saved, source).mode).toBe('inspection');
    expect(detailCamera(box, aspect, [3.99, 2, 0], 'cloud', saved, source).mode).toBe('inspection');
    expect(
      detailCamera(box, aspect, p, 'cloud', { ...saved, target: [-1, 2, 0] }, source).mode,
    ).toBe('inspection');
  });

  it('places the close-up at the inspection camera and centres the pin with the recorded roll', () => {
    const { mode, camera } = detailCamera(box, aspect, p, 'cloud', undefined, source);
    expect(mode).toBe('inspection');
    expect(camera.position.toArray()).toEqual([1, 2, 0]);
    expect(new Vector3(...p).project(camera).x).toBeCloseTo(0);
    expect(camera.near).toBeLessThan(3);
    expect(camera.far).toBeGreaterThan(3);
    const rolled = detailCamera(box, aspect, [1, 2, -3], 'cloud', undefined, {
      pos: source.pos,
      q: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
    });
    expect(rolled.camera.up.x).toBeCloseTo(-1);
  });

  it('shows wall context along a close inspection ray without admitting objects behind the drone', () => {
    const near = { ...source, pos: [3.72, 2, 0] as Vec3 };
    const { mode, camera } = detailCamera(box, aspect, p, 'cloud', undefined, near);
    const point = new Vector3(...p);
    const depth = point.distanceTo(camera.position);
    expect(mode).toBe('inspection');
    expect(point.clone().project(camera).x).toBeCloseTo(0);
    expect(camera.getWorldDirection(new Vector3()).x).toBeCloseTo(1);
    expect(2 * depth * Math.tan((camera.fov * Math.PI) / 360)).toBeGreaterThan(1.4);
    expect(camera.near).toBeGreaterThanOrEqual(depth - 0.28);
    expect(camera.near).toBeLessThan(depth);
  });

  it('keeps a tight saved pose exact and includes scan returns behind the pin', () => {
    const tight = { ...view, eye: [3.8, 2, 0] as Vec3 };
    const { mode, camera } = detailCamera(box, aspect, p, 'cloud', tight, source);
    expect(mode).toBe('saved');
    expect(camera.position.toArray()).toEqual(tight.eye);
    expect(camera.fov).toBe(tight.fov);
    expect(new Vector3(4.5, 2, 0).project(camera).z).toBeLessThan(1);
  });

  it('cuts toward the pin when the source is absent, coincident, or facing away', () => {
    for (const candidate of [
      null,
      { pos: p },
      { pos: eye, q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] as const },
    ]) {
      const { mode, camera } = detailCamera(box, aspect, p, 'cloud', undefined, candidate);
      expect(mode).toBe('cutaway');
      const pin = new Vector3(...p).project(camera);
      expect(pin.x).toBeCloseTo(0);
      expect(pin.y).toBeCloseTo(0);
      expect(Math.abs(pin.z)).toBeLessThan(1);
      expect(camera.near).toBeGreaterThan(0);
    }
  });

  it('frames every corner of long and tall spaces with a margin and handles degenerate bounds', () => {
    for (const bounds of [
      box,
      new Box3(new Vector3(-2, -40, -2), new Vector3(2, 40, 2)),
      new Box3(new Vector3(0, 0, -80), new Vector3(1, 1, 80)),
    ]) {
      const camera = roomCamera(bounds, aspect);
      if (!camera) throw new Error('fixture');
      for (const x of [bounds.min.x, bounds.max.x])
        for (const y of [bounds.min.y, bounds.max.y])
          for (const z of [bounds.min.z, bounds.max.z]) {
            const point = new Vector3(x, y, z).project(camera);
            expect(Math.max(Math.abs(point.x), Math.abs(point.y))).toBeLessThanOrEqual(0.89);
            // The target ring must also clear the height scale under the scan.
            expect((1 - point.y) * 300 + 25).toBeLessThan(ROOM_FRACTION * 600);
          }
    }
    expect(roomCamera(new Box3(), aspect)).toBeNull();
    expect(roomCamera(new Box3(new Vector3(), new Vector3()), aspect)).toBeNull();
  });
});
