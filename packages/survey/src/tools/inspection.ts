import type { MeasurementTool, SitePoint } from '@aio/schema';
import { crossesItself, normalRing } from '../engine/geometry';
import { areaVector, slopeDistance } from './geometry';
import { telecomProblem } from './telecom';

const sub = (a: SitePoint, b: SitePoint): SitePoint => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: SitePoint, b: SitePoint) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: SitePoint, k: number): SitePoint => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: SitePoint, b: SitePoint): SitePoint => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const EPS_M = 1e-6;

// A tiny altitude compared with the triangle's longest side gives an unstable plane.
// This is a shape check, independent of display units or distance from the origin.
function referenceNormal(points: readonly SitePoint[]): SitePoint | null {
  const [a, b, c] = points;
  if (!a || !b || !c) return null;
  const span = Math.max(slopeDistance(a, b), slopeDistance(b, c), slopeDistance(c, a));
  const n = cross(sub(b, a), sub(c, a));
  const twiceArea = Math.hypot(...n);
  if (!Number.isFinite(twiceArea) || span <= EPS_M || twiceArea <= 0.01 * span * span) return null;
  return scale(n, 1 / twiceArea);
}

const REFERENCE_ERROR =
  'Spread three reference points across the surface, away from a straight line.';

export function referencePlaneProblem(points: readonly SitePoint[]): string | null {
  return referenceNormal(points) ? null : REFERENCE_ERROR;
}

/** Unsigned perpendicular distance from pick four to the infinite plane through picks 1-3. */
export function surfaceOffset(
  points: readonly SitePoint[],
): { ok: true; foot: SitePoint; distanceM: number } | { ok: false; message: string } {
  const a = points[0],
    p = points[3];
  if (points.length !== 4 || !a || !p)
    return { ok: false, message: 'Pick three reference points, then the point to check.' };
  const n = referenceNormal(points);
  if (!n) return { ok: false, message: REFERENCE_ERROR };
  if (points.slice(0, 3).some((q) => slopeDistance(p, q) <= EPS_M))
    return { ok: false, message: 'Pick a sample separate from the three reference points.' };
  const d = dot(sub(p, a), n);
  if (!Number.isFinite(d)) return { ok: false, message: 'Pick a valid point on the scan.' };
  if (Math.abs(d) <= 1e-12) return { ok: true, foot: [...p], distanceM: 0 };
  return { ok: true, foot: sub(p, scale(n, d)), distanceM: Math.abs(d) };
}

/** Orthonormal coordinates on the outline's plane, including vertical walls.
 * Vertex indices stay aligned with the scene's original 3D points for triangulation. */
export function inspectionProjection(points: readonly SitePoint[]): [number, number][] | null {
  const a = points[0];
  if (!a) return null;
  const v = areaVector(points),
    area = Math.hypot(...v);
  if (!(area > EPS_M * EPS_M) || !Number.isFinite(area)) return null;
  const n = scale(v, 1 / area);
  const u = cross(n, Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]);
  const x = scale(u, 1 / Math.hypot(...u)),
    y = cross(n, x);
  const projected = points.map((p): [number, number] => {
    const q = sub(p, a);
    return [dot(q, x), dot(q, y)];
  });
  const ring = normalRing(projected);
  if (
    ring.length < 3 ||
    new Set(ring.map(([a, b]) => String(a) + ',' + String(b))).size !== ring.length ||
    crossesItself(ring)
  )
    return null;
  return projected;
}

/** Shared by the drawing, edit and readout paths in a local scan. */
export function inspectionMeasurementProblem(
  tool: MeasurementTool,
  points: readonly SitePoint[],
): string | null {
  switch (tool) {
    case 'surface-offset': {
      const result = surfaceOffset(points);
      return result.ok ? null : result.message;
    }
    case 'clearance':
      return telecomProblem(tool, points);
    case 'distance': {
      const a = points[0];
      return a &&
        points.every((p) => p.every(Number.isFinite)) &&
        points.some((p) => slopeDistance(a, p) > EPS_M)
        ? null
        : 'Pick two distinct points on the scan.';
    }
    case 'area':
      return inspectionProjection(points)
        ? null
        : 'Pick a patch with at least three points and an outline that does not cross itself.';
    default:
      return null;
  }
}
