import { issuePosition } from '@aio/project/export';
import {
  shiftLocal,
  spaceOfIssue,
  spaceOfLayer,
  type Issue,
  type ProjectManifest,
  type Vec3,
} from '@aio/schema';
import { dateShiftOf } from '@aio/workspace';
import { OrthographicCamera, PerspectiveCamera, Quaternion, Vector3, type Box3 } from 'three';

interface View {
  eye: Vec3;
  target: Vec3;
  position: Vec3;
  fov?: number | undefined;
}

export interface InspectionEye {
  pos: Vec3;
  q?: readonly [number, number, number, number] | undefined;
}

const valid = (v: Vector3) => v.toArray().every(Number.isFinite);

/** A locator is only meaningful for the same point and layer as the printed row. */
export function inspectionPin(
  manifest: ProjectManifest,
  issue: Issue,
  position: Vec3 | null = issuePosition(issue, (id) => dateShiftOf(manifest, id)),
) {
  const point = issue.sightings.find((s) => s.on === 'pointcloud' && s.geom.type === 'point3');
  if (!position || point?.on !== 'pointcloud' || point.geom.type !== 'point3') return null;
  const layer = manifest.layers.find((l) => l.id === point.layer);
  if (
    layer?.kind !== 'pointcloud' ||
    spaceOfLayer(layer, manifest) !== spaceOfIssue(manifest, issue)
  )
    return null;
  const expected = shiftLocal(point.geom.p, dateShiftOf(manifest, layer.id));
  if (!(new Vector3(...expected).distanceTo(new Vector3(...position)) < 1e-5)) return null;
  return { layer: layer.id, position };
}

function perspective(eye: Vector3, target: Vector3, aspect: number, fov: number, up?: Vector3) {
  const camera = new PerspectiveCamera(fov, aspect);
  camera.position.copy(eye);
  if (up) camera.up.copy(up);
  // Match OrbitControls' world up, including when looking almost vertically.
  if (camera.up.clone().cross(target.clone().sub(eye).normalize()).lengthSq() < 1e-12)
    camera.up.set(0, 0, -1);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

/** Same printable frame for the inspector's Save view action and the report. */
export function savedViewFits(view: View, aspect = 4 / 3): boolean {
  const eye = new Vector3(...view.eye);
  const target = new Vector3(...view.target);
  const point = new Vector3(...view.position);
  const fov = view.fov ?? 40;
  if (
    ![eye, target, point].every(valid) ||
    !(fov > 0 && fov < 180) ||
    eye.distanceTo(target) < 1e-5
  )
    return false;
  const camera = perspective(eye, target, aspect, fov);
  if (point.clone().applyMatrix4(camera.matrixWorldInverse).z >= -0.001) return false;
  const screen = point.project(camera);
  return Math.max(Math.abs(screen.x), Math.abs(screen.y)) <= 0.88;
}

/** Reserve the bottom of the overview for the elevation key, outside the scan. */
export const ROOM_FRACTION = 0.9;

/**
 * An oblique section with the long side across the page. Fit projected corners, not the
 * bounding sphere, so a narrow room fills the same frame on every finding page.
 */
export function roomCamera(box: Box3, aspect: number): OrthographicCamera | null {
  const size = box.getSize(new Vector3());
  const span = size.length();
  if (box.isEmpty() || !Number.isFinite(span) || span < 0.001 || !(aspect > 0)) return null;
  const centre = box.getCenter(new Vector3());
  const from = size.x >= size.z ? new Vector3(0.34, 0.63, 1) : new Vector3(1, 0.63, -0.34);
  const camera = new OrthographicCamera();
  camera.position.copy(centre).addScaledVector(from.normalize(), span * 2);
  camera.lookAt(centre);
  camera.updateMatrixWorld();
  const projected = box.clone().applyMatrix4(camera.matrixWorldInverse).getSize(new Vector3());
  const half = Math.max(projected.x / aspect, projected.y / ROOM_FRACTION) / (2 * 0.86);
  camera.left = -half * aspect;
  camera.right = half * aspect;
  camera.top = half * ROOM_FRACTION;
  camera.bottom = camera.top - 2 * half;
  // Open the near wall. The path and pin are projected separately, including the cut side.
  camera.near = 2 * span - projected.z * 0.13;
  camera.far = 2 * span + projected.z * 0.55;
  camera.updateProjectionMatrix();
  return camera;
}

export function matchingSavedView<T extends View & { layer: string }>(
  view: T | undefined,
  layer: string,
  position: Vec3,
  aspect = 4 / 3,
): view is T {
  return (
    view?.layer === layer &&
    new Vector3(...view.position).distanceTo(new Vector3(...position)) < 1e-5 &&
    savedViewFits(view, aspect)
  );
}

export function detailCamera(
  box: Box3,
  aspect: number,
  position: Vec3,
  layer: string,
  saved: (View & { layer: string }) | undefined,
  source: InspectionEye | null,
): { mode: 'saved' | 'inspection' | 'cutaway'; camera: PerspectiveCamera } {
  const point = new Vector3(...position);
  const span = Math.max(0.1, box.getSize(new Vector3()).length());
  const frame = (
    mode: 'saved' | 'inspection' | 'cutaway',
    camera: PerspectiveCamera,
    standoff?: number,
  ) => {
    const depth = -point.clone().applyMatrix4(camera.matrixWorldInverse).z;
    // Slice the shell away at an outside viewpoint, keeping the wall around the finding.
    const cut = mode === 'cutaway' || !box.containsPoint(camera.position);
    camera.near = Math.max(depth * 0.25, cut ? depth - Math.min(span * 0.12, depth * 0.45) : 0);
    // Pulling back along a short inspection ray must not introduce a nearer wall
    // that was behind the recorded camera.
    if (standoff !== undefined) camera.near = Math.max(camera.near, depth - 0.75 * standoff);
    // Even a tight saved view needs some depth behind the pin. Keep the same
    // viewing rectangle but allow for gaps between the marker and the scan.
    const height = 2 * depth * Math.tan((camera.fov * Math.PI) / 360);
    camera.far = depth + Math.max(height, Math.min(0.75, 0.06 * span));
    camera.updateProjectionMatrix();
    return { mode, camera };
  };
  if (matchingSavedView(saved, layer, position, aspect)) {
    return frame(
      'saved',
      perspective(new Vector3(...saved.eye), new Vector3(...saved.target), aspect, saved.fov ?? 40),
    );
  }
  if (source) {
    const eye = new Vector3(...source.pos);
    const distance = eye.distanceTo(point);
    const q = source.q && new Quaternion(...source.q);
    const usable =
      !q ||
      (q.lengthSq() > 1e-9 &&
        new Vector3(0, 0, -1)
          .applyQuaternion(q.normalize())
          .dot(point.clone().sub(eye).normalize()) > 0.5);
    if (valid(eye) && distance > 0.01 && usable) {
      // A drone only centimetres from the wall can frame just a few returns.
      // Widen first, then back up along the recorded ray, preserving angle and roll.
      const up = q && new Vector3(0, 1, 0).applyQuaternion(q);
      const minHeight = Math.min(3, span * 0.14);
      const height = Math.min(
        span * 0.27,
        Math.max(minHeight, 2 * distance * Math.tan((26 * Math.PI) / 180)),
      );
      const depth = Math.max(distance, height / (2 * Math.tan((37.5 * Math.PI) / 180)));
      if (depth > distance) eye.sub(point).setLength(depth).add(point);
      const fov = (360 / Math.PI) * Math.atan(height / (2 * depth));
      return frame('inspection', perspective(eye, point, aspect, fov, up), distance);
    }
  }
  const direction = box.getCenter(new Vector3()).sub(point);
  // A vertical cut through the roof or floor needs a stable up axis too.
  if (direction.length() < span * 0.05) direction.set(0.35, 0.4, 1);
  const eye = point.clone().addScaledVector(direction.normalize(), span * 0.45);
  return frame('cutaway', perspective(eye, point, aspect, 36));
}
