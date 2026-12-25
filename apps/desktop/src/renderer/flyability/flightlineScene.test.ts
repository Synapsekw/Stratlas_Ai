// @vitest-environment jsdom
import type { EngineStage } from '@aio/engine';
import { PerspectiveCamera, Plane, Raycaster, Scene, Vector2, Vector3 } from 'three';
import type { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { describe, expect, it, vi } from 'vitest';
import { attachFlightlines, FLIGHTLINE_GROUP } from './flightlineScene';

const stage = () => {
  const listeners = new Set<() => void>();
  const s = {
    scene: new Scene(),
    clippingPlanes: [] as Plane[],
    inspection: null as { flight?: string } | null,
    requestRender: vi.fn(),
    onStateChange: (cb: () => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  const inspect = (inspection: typeof s.inspection) => {
    s.inspection = inspection;
    for (const cb of listeners) cb();
  };
  return { s, stage: s as unknown as EngineStage, inspect };
};
const pts = (...v: number[]) => Float32Array.from(v);

describe('flightline scene', () => {
  it('set draws one line per visible flight line and tags its layer', () => {
    const { s, stage: st } = stage();
    const view = attachFlightlines(st);
    view.set([
      { id: 'a', points: pts(0, 0, 0, 1, 0, 0), colour: '#ff0000', visible: true },
      { id: 'b', points: pts(0, 0, 0, 0, 1, 0), colour: '#00ff00', visible: false },
    ]);
    const group = s.scene.getObjectByName(FLIGHTLINE_GROUP);
    expect(group?.children).toHaveLength(1);
    expect(group?.children[0]?.userData).toEqual({ layerId: 'a' });
  });

  it('clips a crossing path and its line hits on either side, including after reset', () => {
    const { s, stage: st } = stage();
    const view = attachFlightlines(st);
    view.set([{ id: 'a', points: pts(-5, 0, 0, 5, 0, 0), colour: '#ff0000', visible: true }]);
    const line = s.scene.getObjectByName('aio-flightline-a') as Line2;
    const cam = new PerspectiveCamera(90, 1, 0.1, 100);
    cam.position.set(0, 0, 10);
    cam.updateMatrixWorld();
    line.material.resolution.set(800, 800);
    const hit = (x: number) => {
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2(x, 0), cam);
      return ray.intersectObject(line).length > 0;
    };
    expect(hit(-0.25)).toBe(true);
    const plane = new Plane(new Vector3(1, 0, 0), 0);
    s.clippingPlanes.push(plane);
    expect(hit(-0.25)).toBe(false);
    expect(hit(0.25)).toBe(true);
    expect(line.material.clippingPlanes).toBe(s.clippingPlanes);
    plane.negate();
    expect(hit(-0.25)).toBe(true);
    expect(hit(0.25)).toBe(false);
    s.clippingPlanes.length = 0;
    expect(hit(0.25)).toBe(true);
    view.dispose();
  });

  it('dims only other flights during inspection and restores them on exit', () => {
    const { s, stage: st, inspect } = stage();
    const view = attachFlightlines(st);
    const draw = (id: string, flight: string) => ({
      id,
      flight,
      points: pts(0, 0, 0, 5, 0, 0),
      colour: '#ffffff',
      visible: true,
    });
    const opacity = (id: string) =>
      (s.scene.getObjectByName('aio-flightline-' + id) as Line2).material.opacity;
    inspect({ flight: 'first' });
    view.set([draw('a', 'first'), draw('b', 'second')]);
    const normal = opacity('a');
    expect(opacity('b')).toBeLessThan(normal);
    inspect({ flight: 'second' });
    expect(opacity('a')).toBeLessThan(normal);
    expect(opacity('b')).toBe(normal);
    inspect(null);
    expect(opacity('a')).toBe(normal);
    expect(opacity('b')).toBe(normal);
    view.dispose();
  });

  it('dispose removes the group', () => {
    const { s, stage: st } = stage();
    const view = attachFlightlines(st);
    view.set([{ id: 'a', points: pts(0, 0, 0, 1, 0, 0), colour: '#ff0000', visible: true }]);
    view.dispose();
    expect(s.scene.getObjectByName(FLIGHTLINE_GROUP)).toBeUndefined();
  });
});
