// The report's 3D view of a space that holds point clouds and no model (a confined space): which
// layers it is drawn from, how much of a cloud is read, where the camera stands and how the points
// are coloured. No WebGL here: `snapshots.ts` draws what this file works out.
import { nodeBounds, type Decoder } from '@aio/pointcloud';
import type { Layer, ProjectManifest, Vec3 } from '@aio/schema';

export type MeshLayer = Extract<Layer, { kind: 'mesh' }>;
export type CloudLayer = Extract<Layer, { kind: 'pointcloud' }>;

/** Points read for the views of one space, over all its clouds: enough for an 800 px picture. */
export const CLOUD_BUDGET = 1_500_000;

/**
 * What the 3D views of a space are drawn from: its shown models, as always; with no model its
 * point clouds. Of the clouds the shown ones are taken (after an import that is the merged cloud
 * of the space); when a person has hidden every one, the largest stands in, so a report is never
 * without its views because of what happens to be shown on screen.
 */
export function viewLayers(manifest: Pick<ProjectManifest, 'layers'>): {
  meshes: MeshLayer[];
  clouds: CloudLayer[];
} {
  const meshes = manifest.layers.filter((l): l is MeshLayer => l.kind === 'mesh' && l.visible);
  if (meshes.length > 0) return { meshes, clouds: [] };
  const all = manifest.layers.filter(
    (l): l is CloudLayer => l.kind === 'pointcloud' && l.format === 'copc',
  );
  const shown = all.filter((l) => l.visible);
  if (shown.length > 0) return { meshes, clouds: shown };
  const largest = [...all].sort((a, b) => (b.pointCount ?? 0) - (a.pointCount ?? 0))[0];
  return { meshes, clouds: largest ? [largest] : [] };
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
  rgb?: Uint8Array;
  intensity?: Uint8Array;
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
): Promise<CloudChunk[]> {
  if (!decoder.copcSource || !decoder.copcPage)
    throw new Error('This decoder reads no COPC point cloud.');
  const src = await decoder.copcSource(url);
  const hier = await decoder.copcPage(url, src.rootPage);
  const chunks = await Promise.all(
    pickNodes(hier.nodes, budget).map(async (key): Promise<CloudChunk | null> => {
      const node = hier.nodes[key];
      if (!node) return null;
      const d = await decoder.decode({
        kind: 'copc',
        url,
        node,
        layout: src.layout,
        origin,
        box: nodeBounds(key, src.cube, origin),
      });
      if (d.count === 0 || !(d.position instanceof Uint16Array) || !d.quant) return null;
      const chunk: CloudChunk = { count: d.count, position: d.position, quant: d.quant };
      if (d.rgb) chunk.rgb = d.rgb;
      if (d.intensity) chunk.intensity = d.intensity;
      return chunk;
    }),
  );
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

/** Ink on the report's pale ground: a weak return is dark, a strong one light. */
const INK_DARK: Vec3 = [34, 44, 56];
const INK_LIGHT: Vec3 = [158, 170, 184];

/**
 * The colour of every point, three bytes each, per chunk. A cloud with photo colour keeps it. A
 * lidar cloud is drawn in ink by its intensity, stretched between the 2nd and 98th percentile of
 * the whole cloud so a scan whose returns sit in a narrow band still shows its surfaces.
 */
export function chunkColours(chunks: readonly CloudChunk[]): Uint8Array[] {
  const coloured = chunks.length > 0 && chunks.every((c) => c.rgb?.some((v) => v > 0) === true);
  if (coloured) return chunks.map((c) => c.rgb ?? new Uint8Array(c.count * 3));
  const hist = new Uint32Array(256);
  let total = 0;
  for (const c of chunks) {
    if (!c.intensity) continue;
    for (let k = 0; k < c.count; k++)
      hist[c.intensity[k] ?? 0] = (hist[c.intensity[k] ?? 0] ?? 0) + 1;
    total += c.count;
  }
  const percentile = (p: number) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) {
      seen += hist[v] ?? 0;
      if (seen >= p * total) return v;
    }
    return 255;
  };
  const lo = total > 0 ? percentile(0.02) : 0;
  const hi = total > 0 ? percentile(0.98) : 0;
  return chunks.map((c) => {
    const out = new Uint8Array(c.count * 3);
    for (let k = 0; k < c.count; k++) {
      const raw = c.intensity?.[k];
      const t =
        raw === undefined || hi <= lo ? 0.45 : Math.min(1, Math.max(0, (raw - lo) / (hi - lo)));
      for (let a = 0; a < 3; a++)
        out[3 * k + a] = Math.round(
          (INK_DARK[a] ?? 0) + ((INK_LIGHT[a] ?? 0) - (INK_DARK[a] ?? 0)) * t,
        );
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
