// The report's 3D view of a space that holds point clouds and no model (a confined space): which
// layers it is drawn from, how much of a cloud is read, where the camera stands and how the points
// are coloured. No WebGL here: `snapshots.ts` draws what this file works out.
import { elevationColour, nodeBounds, type Decoder } from '@aio/pointcloud';
import { spaceOfLayer, type Layer, type ProjectManifest, type Vec3 } from '@aio/schema';
import { Box3, Color, Frustum, SRGBColorSpace, Vector3, type Camera } from 'three';

export type MeshLayer = Extract<Layer, { kind: 'mesh' }>;
export type CloudLayer = Extract<Layer, { kind: 'pointcloud' }>;

/** Points read for the views of one space, over all its clouds: enough for an 800 px picture. */
export const CLOUD_BUDGET = 1_500_000;

/**
 * What the 3D views of a space are drawn from: its shown models, as always; with no model its
 * point clouds. These are the defaults for a generic space. Inspector has its own ordered
 * sources below, independent of which flight the user happens to have on screen.
 */
export function viewLayers(manifest: Pick<ProjectManifest, 'layers'>): {
  meshes: MeshLayer[];
  clouds: CloudLayer[];
} {
  const meshes = manifest.layers.filter((l): l is MeshLayer => l.kind === 'mesh' && l.visible);
  return { meshes, clouds: meshes.length > 0 ? [] : cloudLayers(manifest) };
}

/** A room's scan remains available to the inspection plates beside a visible model. */
export function cloudLayers(manifest: Pick<ProjectManifest, 'layers'>): CloudLayer[] {
  const all = manifest.layers.filter(
    (l): l is CloudLayer => l.kind === 'pointcloud' && l.format === 'copc',
  );
  const shown = all.filter((l) => l.visible);
  if (shown.length > 0) return shown;
  const largest = [...all].sort((a, b) => (b.pointCount ?? 0) - (a.pointCount ?? 0))[0];
  return largest ? [largest] : [];
}

/**
 * The Inspector importer registers each flight into the same local frame. Prefer its
 * combined scan alone. If missing or unreadable, draw the registered flights together.
 * Use the importer's stable IDs (pipeline.py, clouds), never editable labels or point counts.
 */
export function inspectionCloudSets(
  manifest: ProjectManifest,
  space: string,
): (readonly CloudLayer[])[] {
  const source = manifest.spaces?.find((s) => s.id === space)?.source;
  if (source?.kind !== 'flyability') return [];
  const scans = manifest.layers.filter(
    (l): l is CloudLayer =>
      l.kind === 'pointcloud' && l.format === 'copc' && spaceOfLayer(l, manifest) === space,
  );
  const prefix = space + '-';
  const merged = scans.find((l) => l.id === prefix + 'merged');
  const flights = scans.filter((l) => l.id.startsWith(prefix) && l.id.endsWith('-cloud'));
  const groups: (readonly CloudLayer[])[] = [];
  if (merged) groups.push([merged]);
  if (flights.length) groups.push(flights);
  return groups;
}

const depthOf = (key: string) => Number(key.split('-')[0]);

/**
 * The octree nodes to read within a budget of points: whole levels from the coarsest down, so the
 * picture is evenly dense. The coarsest level is always read, whatever it holds.
 */
export function pickNodes(
  nodes: Readonly<Record<string, { pointCount: number } | undefined>>,
  budget: number,
): string[] {
  const levels = new Map<number, string[]>();
  for (const [key, node] of Object.entries(nodes)) {
    if (!node || node.pointCount <= 0) continue;
    const d = depthOf(key);
    if (!Number.isFinite(d)) continue;
    levels.set(d, [...(levels.get(d) ?? []), key]);
  }
  const out: string[] = [];
  let used = 0;
  for (const d of [...levels.keys()].sort((a, b) => a - b)) {
    const keys = (levels.get(d) ?? []).sort();
    const points = keys.reduce((s, k) => s + (nodes[k]?.pointCount ?? 0), 0);
    if (out.length > 0 && used + points > budget) break;
    out.push(...keys);
    used += points;
  }
  return out;
}

/** One decoded node of a cloud, in the frame the report's positions are in (x east, y up). */
export interface CloudChunk {
  count: number;
  /** Stored integers; a point is `offset + stored * scale`. */
  position: Uint16Array;
  quant: { offset: Vec3; scale: Vec3 };
  intensity?: Uint8Array;
}

/** An unopened node in the same hierarchy, available for a closer crop. */
export interface DetailNode {
  box: Box3;
  count: number;
  read: (decoder: Decoder) => Promise<CloudChunk | null>;
}

/** Keep only nearby, in-frame nodes for detail. A small LRU lets adjacent findings
 * share decoded scans without retaining the entire project in the report window. */
export function detailCache(
  nodes: readonly DetailNode[],
  make: () => Decoder,
  budget = CLOUD_BUDGET,
) {
  const cache = new Map<DetailNode, Promise<CloudChunk | null>>();
  let decoder: Decoder | undefined;
  let retained = 0;
  return {
    async read(camera: Camera, pin: Vec3) {
      const frustum = new Frustum().setFromProjectionMatrix(
        camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse),
      );
      const point = new Vector3(...pin);
      const candidates = nodes
        .filter((n) => frustum.intersectsBox(n.box))
        .sort((a, b) => a.box.distanceToPoint(point) - b.box.distanceToPoint(point));
      const pending: Promise<CloudChunk | null>[] = [];
      let used = 0;
      for (const node of candidates) {
        if (used + node.count > budget) continue;
        used += node.count;
        const cached = cache.get(node);
        const read = cached ?? node.read((decoder ??= make())).catch(() => null);
        if (!cached) retained += node.count;
        cache.delete(node);
        cache.set(node, read);
        pending.push(read);
      }
      for (const old of cache.keys()) {
        if (retained <= 3 * budget) break;
        retained -= old.count;
        cache.delete(old);
      }
      return (await Promise.all(pending)).filter((c): c is CloudChunk => c !== null);
    },
    dispose() {
      decoder?.dispose();
      cache.clear();
    },
  };
}

/**
 * Read the coarse levels of one COPC cloud. `origin` is where its file coordinates are taken from
 * ([E, N, H]: `cloudFrameOrigin` of its space's origin).
 */
export async function loadCloud(
  decoder: Decoder,
  url: string,
  origin: Vec3,
  budget: number,
  reserve?: DetailNode[],
): Promise<CloudChunk[]> {
  if (!decoder.copcSource || !decoder.copcPage)
    throw new Error('This decoder reads no COPC point cloud.');
  const src = await decoder.copcSource(url);
  const hier = await decoder.copcPage(url, src.rootPage);
  const read = async (worker: Decoder, key: string): Promise<CloudChunk | null> => {
    const node = hier.nodes[key];
    if (!node) return null;
    const d = await worker.decode({
      kind: 'copc',
      url,
      node,
      layout: src.layout,
      origin,
      box: nodeBounds(key, src.cube, origin),
    });
    if (d.count === 0 || !(d.position instanceof Uint16Array) || !d.quant) return null;
    const chunk: CloudChunk = { count: d.count, position: d.position, quant: d.quant };
    if (d.intensity) chunk.intensity = d.intensity;
    return chunk;
  };
  const selected = new Set(pickNodes(hier.nodes, budget));
  const chunks = await Promise.all([...selected].map((key) => read(decoder, key)));
  if (reserve)
    for (const [key, node] of Object.entries(hier.nodes)) {
      if (!node || node.pointCount <= 0 || selected.has(key)) continue;
      const b = nodeBounds(key, src.cube, origin);
      reserve.push({
        box: new Box3(new Vector3(...b.min), new Vector3(...b.max)),
        count: node.pointCount,
        read: (worker) => read(worker, key),
      });
    }
  return chunks.filter((c): c is CloudChunk => c !== null);
}

/**
 * The box most of the points lie in: per axis from the 0.5th to the 99.5th percentile of a spread
 * sample. A scan through an open hatch leaves stray points far outside the space; framed on those
 * the room would be a speck.
 */
export function robustBounds(
  chunks: readonly CloudChunk[],
  sample = 200_000,
): { min: Vec3; max: Vec3 } | null {
  const total = chunks.reduce((s, c) => s + c.count, 0);
  if (total === 0) return null;
  const step = Math.max(1, Math.floor(total / sample));
  const axes = [0, 1, 2].map(() => new Float32Array(Math.ceil(total / step) + chunks.length));
  let n = 0;
  for (const c of chunks) {
    for (let k = 0; k < c.count; k += step) {
      for (let a = 0; a < 3; a++) {
        const axis = axes[a];
        if (axis)
          axis[n] =
            (c.quant.offset[a] ?? 0) + (c.position[3 * k + a] ?? 0) * (c.quant.scale[a] ?? 1);
      }
      n++;
    }
  }
  const at = (a: number, p: number) => {
    const sorted = (axes[a] ?? new Float32Array(0)).subarray(0, n).slice().sort();
    return sorted[Math.min(n - 1, Math.max(0, Math.round(p * (n - 1))))] ?? 0;
  };
  return {
    min: [at(0, 0.005), at(1, 0.005), at(2, 0.005)],
    max: [at(0, 0.995), at(1, 0.995), at(2, 0.995)],
  };
}

// The stage ramp is in display RGB. Three's normalised vertex colours are linear.
// Tabulate once so a close-up needs only one lookup per point, including finer nodes.
const ramp = new Uint8Array(257 * 3);
for (let i = 0; i <= 256; i++) {
  const c = new Color().setRGB(...elevationColour(i / 256), SRGBColorSpace);
  ramp[3 * i] = Math.round(255 * c.r);
  ramp[3 * i + 1] = Math.round(255 * c.g);
  ramp[3 * i + 2] = Math.round(255 * c.b);
}

/** Use the middle 96% of the room's laser returns to shade, never to change the hue.
 * Use the same table in every crop, including detailed nodes decoded later. */
export function returnShading(chunks: readonly CloudChunk[]): Float32Array | undefined {
  const hist = new Uint32Array(256);
  let total = 0;
  for (const { intensity } of chunks) {
    if (!intensity) continue;
    for (const v of intensity) hist[v] = (hist[v] ?? 0) + 1;
    total += intensity.length;
  }
  if (!total) return undefined;
  const percentile = (p: number) => {
    let seen = 0;
    for (let i = 0; i < 256; i++) {
      seen += hist[i] ?? 0;
      if (seen >= p * total) return i;
    }
    return 255;
  };
  const low = percentile(0.02);
  const high = percentile(0.98);
  if (high <= low) return undefined;
  return Float32Array.from(
    hist,
    (_, i) => 0.28 + 0.72 * Math.min(1, Math.max(0, (i - low) / (high - low))),
  );
}

/** Share the room's robust vertical range across all cameras and levels of detail. */
export function chunkColours(
  chunks: readonly CloudChunk[],
  low: number,
  high: number,
  shade?: Float32Array,
): Uint8Array[] {
  const scale = high > low ? 256 / (high - low) : 0;
  return chunks.map(({ position, quant, count, intensity }) => {
    const out = new Uint8Array(count * 3);
    const base = scale ? (quant.offset[1] - low) * scale : 128;
    const step = quant.scale[1] * scale;
    for (let i = 0; i < out.length; i += 3) {
      const index =
        3 * Math.min(256, Math.max(0, Math.round(base + (position[i + 1] ?? 0) * step)));
      const light = shade && intensity ? (shade[intensity[i / 3] ?? 0] ?? 1) : 1;
      out[i] = Math.round((ramp[index] ?? 0) * light);
      out[i + 1] = Math.round((ramp[index + 1] ?? 0) * light);
      out[i + 2] = Math.round((ramp[index + 2] ?? 0) * light);
    }
    return out;
  });
}

/**
 * The size of a drawn point in pixels: 2 for a dense cloud, up to 4 for a sparse one, so that a
 * thin scan still reads as surfaces in a picture of `width` by `height`.
 */
export function pointSize(points: number, width: number, height: number): number {
  if (points <= 0) return 2;
  return Math.min(4, Math.max(2, Math.round(Math.sqrt((width * height * 0.5) / points))));
}

/** Estimate the density inside the camera, not over the entire multistorey scan. */
export function locatorPointSize(
  chunks: readonly CloudChunk[],
  camera: Camera,
  width: number,
  height: number,
): number {
  const total = chunks.reduce((n, c) => n + c.count, 0);
  const step = Math.max(1, Math.floor(total / 60_000));
  const projection = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
  const point = new Vector3();
  let visible = 0;
  for (const { position, quant, count } of chunks) {
    const offset = new Vector3(...quant.offset);
    const scale = new Vector3(...quant.scale);
    for (let i = 0; i < count; i += step) {
      point
        .fromArray(position, i * 3)
        .multiply(scale)
        .add(offset)
        .applyMatrix4(projection);
      if (Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <= 1) visible += step;
    }
  }
  if (visible < 32) return 0;
  return Math.min(14, Math.max(2, Math.sqrt((width * height * 3.3) / visible)));
}

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/**
 * The camera for a finding inside a scanned space: a cutaway. It stands across the space from the
 * finding, raised, and looks back at it, and everything nearer than a slab in front of the
 * finding is cut away (`cut`, the near plane), so the wall the camera would look through is gone
 * and the finding shows on its own surface with the room around it. A finding on the vertical
 * axis of the space is seen from the side its surface faces.
 */
export function cloudPose(
  p: Vec3,
  normal: Vec3 | null,
  center: Vec3,
  radius: number,
): { eye: Vec3; target: Vec3; cut: number; far: number } {
  const across: Vec3 = [center[0] - p[0], 0, center[2] - p[2]];
  let flat: Vec3 = [0, 0, 1];
  if (Math.hypot(across[0], across[2]) > radius * 0.05) flat = norm(across);
  else if (normal && Math.hypot(normal[0], normal[2]) > 0.3) flat = norm([normal[0], 0, normal[2]]);
  const dir = norm([flat[0], 0.55, flat[2]]);
  const k = 0.35;
  const target: Vec3 = [
    p[0] + (center[0] - p[0]) * k,
    p[1] + (center[1] - p[1]) * k,
    p[2] + (center[2] - p[2]) * k,
  ];
  const dist = radius * 1.6;
  const eye: Vec3 = [
    target[0] + dir[0] * dist,
    target[1] + dir[1] * dist,
    target[2] + dir[2] * dist,
  ];
  // how far in front of the camera the finding lies
  const depth = -((p[0] - eye[0]) * dir[0] + (p[1] - eye[1]) * dir[1] + (p[2] - eye[2]) * dir[2]);
  return {
    eye,
    target,
    cut: Math.max(dist / 200, depth - radius * 0.5),
    far: depth + radius * 1.6,
  };
}
