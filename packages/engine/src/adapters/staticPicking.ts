import { Box3, Matrix4, Mesh, Ray, Vector3, type Object3D } from 'three';
import { isMesh } from './model';

// Mesh-optimized glTF tends to store nearby triangles together. Reject whole blocks by their
// bounds, then let Three compute the exact hits, including face indices, sides, UVs and normals.
// The index uses one box per 256 triangles and never reorders a shared geometry.
const BLOCK = 3 * 256;
const MIN_INDICES = 3 * 50_000;
// Preserve the native method for identity checks and invoke it with the original mesh.
// eslint-disable-next-line @typescript-eslint/unbound-method
const nativePick = Mesh.prototype.raycast;

function* prepare(mesh: Mesh, restore: (undo: () => void) => void) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  if (
    !index ||
    index.count < MIN_INDICES ||
    !geometry.hasAttribute('position') ||
    Array.isArray(mesh.material) ||
    geometry.drawRange.start !== 0 ||
    geometry.drawRange.count < index.count ||
    geometry.morphAttributes.position?.length ||
    mesh.raycast !== nativePick ||
    mesh.getVertexPosition !== Mesh.prototype.getVertexPosition
  )
    return;
  const revision = () => ('data' in position ? position.data.version : position.version);
  const oldPosition = revision(),
    oldIndex = index.version;
  const blocks: Box3[] = [];
  const point = new Vector3();
  for (let first = 0; first < index.count; first += BLOCK) {
    const box = new Box3();
    const end = Math.min(first + BLOCK, index.count);
    for (let i = first; i < end; i++)
      box.expandByPoint(point.fromBufferAttribute(position, index.getX(i)));
    // Broad phase must be conservative. At a shared vertex the ray/box and ray/triangle
    // calculations can round to opposite sides of the boundary, especially on flat planes.
    box.expandByScalar(1e-7 * Math.max(1, box.min.length(), box.max.length()));
    blocks.push(box);
    yield;
  }
  const inverse = new Matrix4(),
    ray = new Ray();
  const pick: Mesh['raycast'] = (caster, hits) => {
    if (
      mesh.geometry !== geometry ||
      geometry.index !== index ||
      geometry.getAttribute('position') !== position ||
      index.version !== oldIndex ||
      revision() !== oldPosition ||
      geometry.drawRange.start !== 0 ||
      geometry.drawRange.count < index.count ||
      Array.isArray(mesh.material)
    ) {
      nativePick.call(mesh, caster, hits);
      return;
    }
    ray.copy(caster.ray).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
    const count = geometry.drawRange.count;
    // Only the synchronous native raycast sees the narrowed range. Adjacent blocks form one call.
    try {
      let first = -1;
      for (let i = 0; i <= blocks.length; i++) {
        const block = blocks[i];
        if (block && ray.intersectsBox(block)) {
          if (first === -1) first = i;
        } else if (first !== -1) {
          geometry.setDrawRange(first * BLOCK, Math.min(i * BLOCK, index.count) - first * BLOCK);
          nativePick.call(mesh, caster, hits);
          first = -1;
        }
      }
    } finally {
      geometry.setDrawRange(0, count);
    }
  };
  if (mesh.raycast !== nativePick) return;
  mesh.raycast = pick;
  restore(() => {
    if (mesh.raycast === pick) mesh.raycast = nativePick;
  });
}

/** Build off the first frame in short idle slices. Full native picking works throughout. */
export function prepareStaticPicks(
  root: Object3D,
  schedule = globalThis.requestIdleCallback,
  cancel = globalThis.cancelIdleCallback,
): () => void {
  if (typeof schedule !== 'function') return () => undefined;
  const meshes: Mesh[] = [];
  root.traverse((o) => {
    if (isMesh(o) && (o.geometry.index?.count ?? 0) >= MIN_INDICES && o.raycast === nativePick)
      meshes.push(o);
  });
  if (!meshes.length) return () => undefined;
  const undo: (() => void)[] = [];
  function* build() {
    for (const mesh of meshes) yield* prepare(mesh, (fn) => undo.push(fn));
  }
  const work = build();
  let pending: number | undefined;
  function advance(deadline: IdleDeadline) {
    pending = undefined;
    const end = performance.now() + 4;
    do {
      if (work.next().done) return;
    } while (deadline.timeRemaining() > 1 && performance.now() < end);
    pending = schedule(advance);
  }
  pending = schedule(advance);
  return () => {
    if (pending !== undefined) cancel(pending);
    for (const fn of undo) fn();
  };
}
