// 3D views of issues for the report, in a small offscreen three.js scene: the project's meshes,
// or the point clouds of a space with its own frame that holds no model (a confined space).
import { createWorkerPool, type Decoder } from '@aio/pointcloud';
import {
  cloudFrameOrigin,
  drawnTransform,
  isLocalSpace,
  layerFrame,
  layersOfSpace,
  type Issue,
  type Layer,
  type Mat4,
  type ProjectManifest,
  type Vec3,
} from '@aio/schema';
import { assetUrl, dateShiftOf } from '@aio/workspace';
import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Fog,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  RingGeometry,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
  type Material,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  CLOUD_BUDGET,
  chunkColours,
  cloudLayers,
  cloudPose,
  detailCache,
  inspectionCloudSets,
  returnShading,
  loadCloud,
  locatorPointSize,
  pointSize,
  robustBounds,
  viewLayers,
  type CloudChunk,
  type CloudLayer,
  type DetailNode,
} from './cloudView';
import { exteriorPose, snapshotPose } from './layout';
import { createLocator } from './locatorViews';

/** Another issue of the same space, drawn small in a view so the reader sees where the rest lie. */
export interface ViewMark {
  position: Vec3;
  color: string;
}

export interface LocatorImages {
  overview: Blob | null;
  detail: Blob | null;
  mode: 'saved' | 'inspection' | 'cutaway' | 'none';
  path: boolean;
}

export interface Snapshotter {
  /** Room coverage, with all its flight lines and the supplied marks. */
  room?(): Promise<Blob | null>;
  /** Two printed views of an imported finding in its own local frame. */
  locate?(issue: Issue, position: Vec3 | null, color: string): Promise<LocatorImages>;
  /** What the views show: the project's models, or a point cloud cut open at each finding. */
  kind: 'model' | 'cloud';
  /** JPEG blob of the view at an issue, marked with its severity colour. */
  shoot(position: Vec3, normal: Vec3 | null, color: string): Promise<Blob | null>;
  /** JPEG blob of the whole model from a compass bearing (0 north, 90 east) and an elevation. */
  overview(azimuthDeg: number, elevationDeg: number): Promise<Blob | null>;
  /**
   * The other issues to show at their places in every view. A view from a point cloud draws them;
   * a view of a model is as it always was and has no such marks.
   */
  marks?(others: readonly ViewMark[]): void;
  dispose(): void;
}

export const VIEW_W = 800;
export const VIEW_H = 600;

/**
 * Where a mesh layer is drawn: its transform with its date's line-up, as in the 3D view, so the
 * views of two lined-up dates line up and an issue's (lined-up) position falls on its model.
 */
export function snapshotTransform(
  manifest: Pick<ProjectManifest, 'captures' | 'layers' | 'origin'>,
  layer: Extract<Layer, { kind: 'mesh' }>,
): Mat4 {
  return drawnTransform(layer.transform, dateShiftOf(manifest, layer.id));
}

export interface SnapshotOptions {
  width?: number;
  height?: number;
  quality?: number;
  /** The decoder of point clouds; the app's pool of workers when left out. */
  decoder?: () => Decoder;
}

/**
 * Load what the views are drawn from once (`viewLayers`): the shown mesh layers, or with no mesh
 * the point clouds of a space with its own frame (a confined space). `manifest` is the project cut
 * down to `space` (`spaceManifest`); `space` is null for a report that names no spaces. A survey
 * with map coordinates is drawn from its models alone, as it always was: its clouds give no
 * cutaway. Null when there is nothing to draw, or none of it could be read.
 */
export async function createSnapshotter(
  projectId: string,
  manifest: ProjectManifest,
  space: string | null,
  opts: SnapshotOptions = {},
): Promise<Snapshotter | null> {
  const width = opts.width ?? VIEW_W;
  const height = opts.height ?? VIEW_H;
  const quality = opts.quality ?? 0.8;
  const scoped =
    space === null ? manifest : { ...manifest, layers: layersOfSpace(manifest, space) };
  const { meshes, clouds } = viewLayers(scoped);
  const local = space !== null && isLocalSpace(scoped, space);
  const scans = meshes.length > 0 && local ? cloudLayers(scoped) : clouds;
  let cloud: Promise<Snapshotter | null> | undefined;
  let marks: readonly ViewMark[] = [];
  const scan = async () => {
    if (scans.length === 0 || !local) return null;
    cloud ??= cloudSnapshotter(projectId, scoped, space, scans, {
      width,
      height,
      quality,
      decoder: opts.decoder ?? (() => createWorkerPool(2)),
    });
    return cloud;
  };
  if (meshes.length === 0) return scan();
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const scene = new Scene();
  scene.background = new Color('#dfe5ec');
  const content = new Group();
  scene.add(content);
  const materials = new Set<Material>();
  for (const layer of meshes) {
    try {
      const gltf = await loader.loadAsync(assetUrl(projectId, layer.src));
      const g = new Group();
      g.matrixAutoUpdate = false;
      g.matrix.copy(new Matrix4().fromArray(snapshotTransform(manifest, layer)));
      g.add(gltf.scene);
      gltf.scene.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        for (const m of (Array.isArray(o.material) ? o.material : [o.material]) as Material[]) {
          m.side = DoubleSide;
          materials.add(m);
        }
      });
      content.add(g);
    } catch (e) {
      console.warn(`Report: mesh layer "${layer.name}" could not be loaded`, e);
    }
  }
  content.updateMatrixWorld(true);
  const box = new Box3().setFromObject(content);
  if (box.isEmpty()) return scan();
  const center = box.getCenter(new Vector3());
  const radius = box.getSize(new Vector3()).length() / 2;

  scene.add(new HemisphereLight('#ffffff', '#6b7480', 2.2));
  scene.add(new AmbientLight('#ffffff', 0.6));
  const sun = new DirectionalLight('#ffffff', 1.6);
  sun.position
    .set(0.4, 1, 0.3)
    .multiplyScalar(radius * 2)
    .add(center);
  scene.add(sun);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height, false);
  const camera = new PerspectiveCamera(50, width / height, 0.05, radius * 20);

  const pin = new Group();
  const dotMat = new MeshBasicMaterial({ depthTest: false, transparent: true });
  const ringMat = new MeshBasicMaterial({ depthTest: false, transparent: true, side: DoubleSide });
  const dot = new Mesh(new SphereGeometry(1, 20, 14), dotMat);
  const ring = new Mesh(new RingGeometry(1.6, 2.1, 40), ringMat);
  dot.renderOrder = 10;
  ring.renderOrder = 10;
  pin.add(dot, ring);
  scene.add(pin);

  const c = [center.x, center.y, center.z] as Vec3;
  return {
    kind: 'model',
    ...(local && scans.length
      ? {
          marks(list: readonly ViewMark[]) {
            marks = list;
          },
          async room() {
            const snap = await scan();
            snap?.marks?.(marks);
            return snap?.room?.() ?? null;
          },
          async locate(issue: Issue, position: Vec3 | null, color: string) {
            const snap = await scan();
            return (
              snap?.locate?.(issue, position, color) ?? {
                overview: null,
                detail: null,
                mode: 'none' as const,
                path: false,
              }
            );
          },
        }
      : {}),
    async shoot(position, normal, color) {
      // A finding inside a hollow asset (a tank) is seen from outside, through the walls.
      let pose = snapshotPose(position, normal, c, radius);
      const inside = box.containsPoint(new Vector3(...pose.eye));
      if (inside) pose = exteriorPose(position, c, radius);
      for (const m of materials) {
        m.transparent = inside;
        m.opacity = inside ? 0.28 : 1;
        m.depthWrite = !inside;
      }
      const eye = new Vector3(...pose.eye);
      const target = new Vector3(...pose.target);
      const dist = eye.distanceTo(target);
      const dir = eye.clone().sub(target).normalize();
      camera.up.set(0, 1, 0);
      if (Math.abs(dir.y) > 0.95) camera.up.set(0, 0, -1);
      camera.position.copy(eye);
      camera.near = Math.max(0.01, dist / 200);
      camera.far = dist + radius * 4;
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      dotMat.color.set(color);
      ringMat.color.set(color);
      pin.position.copy(target);
      pin.scale.setScalar(dist * 0.012);
      // the ring lies in the pin's XY plane: face it to the camera
      pin.quaternion.copy(camera.quaternion);
      renderer.render(scene, camera);
      return new Promise<Blob | null>((r) => {
        canvas.toBlob(r, 'image/jpeg', quality);
      });
    },
    async overview(azimuthDeg, elevationDeg) {
      for (const m of materials) {
        m.transparent = false;
        m.opacity = 1;
        m.depthWrite = true;
      }
      pin.visible = false;
      const az = (azimuthDeg * Math.PI) / 180;
      const el = (elevationDeg * Math.PI) / 180;
      // north is -z, east is +x
      const dir = new Vector3(
        Math.sin(az) * Math.cos(el),
        Math.sin(el),
        -Math.cos(az) * Math.cos(el),
      );
      const fov = (camera.fov * Math.PI) / 180;
      const dist = (radius / Math.sin(fov / 2)) * 0.64;
      camera.up.set(0, 1, 0);
      camera.position.copy(center).addScaledVector(dir, dist);
      camera.near = Math.max(0.01, dist / 500);
      camera.far = dist + radius * 4;
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      pin.visible = true;
      return new Promise<Blob | null>((r) => {
        canvas.toBlob(r, 'image/jpeg', 0.82);
      });
    },
    dispose() {
      if (cloud)
        void cloud.then(
          (snap) => snap?.dispose(),
          () => undefined,
        );
      renderer.dispose();
    },
  };
}

/**
 * Where a cloud layer's file coordinates are taken from, so that its points land where the 3D
 * view draws them: the origin of its space, its height offset and the line-up of its date.
 */
export function cloudOriginOf(manifest: ProjectManifest, layer: CloudLayer): Vec3 {
  return cloudFrameOrigin(
    layerFrame(manifest, layer).origin,
    layer,
    dateShiftOf(manifest, layer.id),
  );
}

const GROUND = '#dfe5ec';

/**
 * Views of a space from its point clouds. Each view is a cutaway (`cloudPose`): the part of the
 * cloud between the camera and the finding is cut off by the near plane, and the far part fades
 * into the ground colour, so the finding reads on its own surface. Null when no cloud could be
 * read.
 */
async function cloudSnapshotter(
  projectId: string,
  manifest: ProjectManifest,
  space: string,
  clouds: readonly CloudLayer[],
  opts: Required<SnapshotOptions>,
): Promise<Snapshotter | null> {
  const decoder = opts.decoder();
  const chunks: CloudChunk[] = [];
  const reserve: DetailNode[] = [];
  try {
    const groups = inspectionCloudSets(manifest, space);
    if (!groups.length) groups.push(clouds);
    for (const layers of groups) {
      const share = Math.floor(CLOUD_BUDGET / layers.length);
      for (const layer of layers) {
        try {
          const url = assetUrl(projectId, layer.src);
          const nodes: DetailNode[] = [];
          const loaded = await loadCloud(
            decoder,
            url,
            cloudOriginOf(manifest, layer),
            share,
            nodes,
          );
          if (loaded.length) {
            chunks.push(...loaded);
            reserve.push(...nodes);
          }
        } catch (e) {
          console.warn(`Report: point cloud "${layer.name}" could not be read`, e);
        }
      }
      // Never overlay duplicate returns from the component flights on the merged scan.
      if (chunks.length) break;
    }
  } finally {
    decoder.dispose();
  }
  const bounds = robustBounds(chunks);
  if (!bounds) return null;
  const box = new Box3(new Vector3(...bounds.min), new Vector3(...bounds.max));
  const center = box.getCenter(new Vector3());
  const radius = Math.max(box.getSize(new Vector3()).length() / 2, 0.5);

  const scene = new Scene();
  scene.background = new Color(GROUND);
  const fog = new Fog(GROUND, 1, 100);
  scene.fog = fog;
  const material = new PointsMaterial({
    size: pointSize(
      chunks.reduce((n, chunk) => n + chunk.count, 0),
      opts.width,
      opts.height,
    ),
    sizeAttenuation: false,
    vertexColors: true,
    fog: true,
  });
  const shade = returnShading(chunks);
  function addPoints(data: readonly CloudChunk[]) {
    const colours = chunkColours(data, box.min.y, box.max.y, shade);
    return data.map((chunk, i) => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(chunk.position, 3));
      g.setAttribute('color', new BufferAttribute(colours[i] ?? new Uint8Array(), 3, true));
      const pts = new Points(g, material);
      pts.position.set(...chunk.quant.offset);
      pts.scale.set(...chunk.quant.scale);
      scene.add(pts);
      return pts;
    });
  }
  const base = addPoints(chunks);
  const detail = detailCache(reserve, opts.decoder);

  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(opts.width, opts.height, false);
  const camera = new PerspectiveCamera(50, opts.width / opts.height, 0.05, radius * 20);

  // pins are drawn over the cloud and never faded: they are what the picture is for
  const flat = { depthTest: false, transparent: true, fog: false };
  const dotMat = new MeshBasicMaterial(flat);
  const ringMat = new MeshBasicMaterial({ ...flat, side: DoubleSide });
  const haloMat = new MeshBasicMaterial({ ...flat, color: '#ffffff', opacity: 0.9 });
  const ball = new SphereGeometry(1, 20, 14);
  const pin = new Group();
  const halo = new Mesh(new SphereGeometry(1.35, 20, 14), haloMat);
  const dot = new Mesh(ball, dotMat);
  const ring = new Mesh(new RingGeometry(1.9, 2.4, 40), ringMat);
  halo.renderOrder = 9;
  dot.renderOrder = 10;
  ring.renderOrder = 10;
  pin.add(halo, dot, ring);
  scene.add(pin);
  const others = new Group();
  scene.add(others);
  const otherMats: MeshBasicMaterial[] = [];

  // Render the scan once for the room overview and once per close-up. Labels and
  // routes are drawn on the print canvas, never occluded by the surrounding shell.
  const normalSize = material.size;
  let marks: readonly ViewMark[] = [];
  const locator = createLocator(projectId, manifest, space, box, opts, async (view, point) => {
    if (!(view instanceof OrthographicCamera || view instanceof PerspectiveCamera)) return null;
    const refined = point ? await detail.read(view, point) : [];
    const size = locatorPointSize([...chunks, ...refined], view, opts.width, opts.height);
    if (!size) return null;
    const extra = addPoints(refined);
    material.size = size;
    pin.visible = others.visible = false;
    if (point && view instanceof PerspectiveCamera) {
      const depth = -new Vector3(...point).applyMatrix4(view.matrixWorldInverse).z;
      // Use the same depth allowance as the locator frustum, including saved close-ups.
      const reach = view.far - depth;
      fog.near = depth - reach * 0.15;
      fog.far = depth + reach * 0.95;
    } else {
      fog.near = view.near;
      fog.far = view.far + (view.far - view.near);
    }
    try {
      renderer.render(scene, view);
      return canvas;
    } finally {
      for (const pts of extra) {
        scene.remove(pts);
        pts.geometry.dispose();
      }
      material.size = normalSize;
      pin.visible = others.visible = true;
    }
  });
  const c = [center.x, center.y, center.z] as Vec3;
  return {
    kind: 'cloud',
    locate: locator.locate,
    room: () => locator.room(marks),
    marks(list) {
      marks = list;
      others.clear();
      for (const m of otherMats.splice(0)) m.dispose();
      for (const o of list) {
        const mat = new MeshBasicMaterial({ ...flat, color: o.color, opacity: 0.75 });
        otherMats.push(mat);
        const mesh = new Mesh(ball, mat);
        mesh.position.set(...o.position);
        mesh.renderOrder = 8;
        others.add(mesh);
      }
    },
    async shoot(position, normal, color) {
      const pose = cloudPose(position, normal, c, radius);
      const eye = new Vector3(...pose.eye);
      const at = new Vector3(...position);
      camera.up.set(0, 1, 0);
      camera.position.copy(eye);
      camera.near = pose.cut;
      camera.far = pose.far + radius * 4;
      camera.lookAt(new Vector3(...pose.target));
      camera.updateProjectionMatrix();
      fog.near = pose.cut;
      fog.far = pose.far + radius;
      dotMat.color.set(color);
      ringMat.color.set(color);
      const size = eye.distanceTo(at) * 0.011;
      pin.position.copy(at);
      pin.scale.setScalar(size);
      // the ring lies in the pin's XY plane: face it to the camera
      pin.quaternion.copy(camera.quaternion);
      for (const o of others.children) {
        // the finding of this view is drawn by its pin alone
        o.visible = o.position.distanceTo(at) > 1e-6;
        o.scale.setScalar(size * 0.55);
      }
      renderer.render(scene, camera);
      return new Promise<Blob | null>((r) => {
        canvas.toBlob(r, 'image/jpeg', opts.quality);
      });
    },
    // the site overview is a picture of the model; a point cloud alone gives none
    overview: () => Promise.resolve(null),
    dispose() {
      detail.dispose();
      for (const pts of base) pts.geometry.dispose();
      for (const m of [material, dotMat, ringMat, haloMat, ...otherMats]) m.dispose();
      renderer.dispose();
    },
  };
}
