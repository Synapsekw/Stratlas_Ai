import {
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  Plane,
  PlaneGeometry,
  Raycaster,
  Vector3,
} from 'three';
import { expect, it, vi } from 'vitest';
import { visibleHits } from './model';
import { prepareStaticPicks } from './staticPicking';

const ray = new Raycaster(new Vector3(0.033, 0.61, 9), new Vector3(0, 0, -1));
const wall = () =>
  new Mesh(new PlaneGeometry(20, 20, 256, 256), new MeshBasicMaterial({ side: DoubleSide }));
function index(root: Group) {
  const tasks: IdleRequestCallback[] = [];
  const dispose = prepareStaticPicks(root, (callback) => tasks.push(callback), vi.fn());
  for (const task of tasks) task({ timeRemaining: () => 10, didTimeout: false });
  return dispose;
}
it('skips distant blocks while preserving hidden and clipped hits, original faces and UVs', () => {
  const a = wall(),
    b = wall();
  a.position.z = 3;
  b.rotation.y = 0.1;
  const root = new Group().add(a, b);
  root.updateMatrixWorld();
  const planes = [new Plane(new Vector3(0, 0, -1), 1)];
  const hits = () =>
    visibleHits(ray, [root], planes).map((h) => [
      h.object.uuid,
      h.distance,
      h.faceIndex,
      h.uv?.toArray(),
    ]);
  const before = hits();
  expect(before).toHaveLength(1);
  const dispose = index(root);
  const visited = vi.spyOn(b, 'getVertexPosition');
  expect(hits()).toEqual(before);
  expect(visited.mock.calls.length).toBeLessThan(10000);
  expect(b.geometry.drawRange).toEqual({ start: 0, count: Infinity });
  b.visible = false;
  expect(hits()).toEqual([]);
  dispose();
  expect(a.raycast === Mesh.prototype.raycast).toBe(true);
});
it('keeps exact native picking on a changed mesh and on custom, small or restricted geometry', () => {
  const a = wall(),
    b = wall(),
    small = new Mesh(new PlaneGeometry()),
    custom = wall();
  const customRaycast = vi.fn();
  custom.raycast = customRaycast;
  b.geometry.setDrawRange(3, 9);
  const root = new Group().add(a, b, small, custom);
  const dispose = index(root);
  expect([b, small].every((m) => m.raycast === Mesh.prototype.raycast)).toBe(true);
  expect(custom.raycast === customRaycast).toBe(true);
  a.geometry.getAttribute('position').needsUpdate = true;
  a.geometry.setDrawRange(0, 0);
  expect(visibleHits(ray, [a], [])).toHaveLength(0);
  dispose();
});
it('keeps all native hits in order at a shared vertex seen from an oblique angle', () => {
  const mesh = wall();
  const root = new Group().add(mesh);
  const origin = new Vector3(1, 1, 14);
  const rc = new Raycaster(origin, origin.clone().negate().normalize());
  const faces = () => visibleHits(rc, [root], []).map((h) => h.faceIndex);
  const before = faces();
  expect(before.length).toBeGreaterThan(1);
  const dispose = index(root);
  expect(faces()).toEqual(before);
  dispose();
});

it('cancels idle preparation on layer removal', () => {
  const root = new Group().add(wall());
  const cancel = vi.fn();
  const release = prepareStaticPicks(root, () => 123, cancel);
  release();
  expect(cancel).toHaveBeenCalledWith(123);
});
