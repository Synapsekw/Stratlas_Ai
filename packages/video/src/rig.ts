import {
  isEngineStage,
  registerAdapter,
  type AdapterContext,
  type LayerHandle,
  type SceneHandle,
} from '@aio/engine';
import { clipCamera, clipKeys, clipPoseAt } from '@aio/geo';
import {
  layerFrame,
  shiftedDirectionKeys,
  shiftLocal,
  type CameraOrientation,
  type DateShift,
  type Layer,
  type LensModel,
  type ProjectManifest,
  type Quat,
  type Vec3,
} from '@aio/schema';
import { clockOf, nowOf, shiftKey } from '@aio/workspace';
import {
  Box3,
  BufferAttribute,
  DoubleSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  Euler,
  Group,
  Line,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector3,
  VideoTexture,
  WebGLRenderTarget,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRONE_GLB_BASE64 } from './drone-glb';
import type { Flight } from './flight';
import { grayFromRgba, type GrayImage } from './autoalign';
import { imageToRay } from './lens';
import { acquirePlayer, releasePlayer, type ClipPlayer } from './player';
import { Projector, type ProjectorOptions } from './projector';
import { loadFlight, videoStore, type VideoLayer } from './runtime';
import { DroneTrace, type TraceLabels } from './trace';

export type CameraMode = 'free' | 'follow' | 'drone';

/** Which flight paths the rig draws: every flight, only the active clip's flight, or none. */
export type FlightPathMode = 'all' | 'active' | 'off';

export interface FlightPathOptions {
  mode: FlightPathMode;
  /** Clips whose flight path the user hid (a path hides when every clip of it is listed). */
  hiddenClips?: ReadonlySet<string>;
}

/** Optional orbit-controls seam on the scene handle (target and enable flag). */
interface ControlsLike {
  target: Vector3;
  enabled: boolean;
}

function controlsOf(h: SceneHandle): ControlsLike | null {
  const c = (h as SceneHandle & { controls?: unknown }).controls;
  if (c && typeof c === 'object' && 'target' in c && (c as ControlsLike).target instanceof Vector3)
    return c as ControlsLike;
  return null;
}

/** The path choice per scene, kept when the rig is rebuilt (another project in the same scene). */
const pathChoice = new WeakMap<SceneHandle, FlightPathOptions>();

/** Drone telemetry choice per scene (on, labels), kept when the rig is rebuilt. */
export interface DroneTelemetryOptions {
  on?: boolean;
  labels?: TraceLabels;
  /** The HUD plate beside the drone (absent: on); off, the trace draws without it. */
  hud?: boolean;
}
const telemetryChoice = new WeakMap<SceneHandle, DroneTelemetryOptions>();

/** The view footprint switch per scene (the drone's frustum drawn), kept across rigs. */
const frustumChoice = new WeakMap<SceneHandle, boolean>();

const modeListeners = new WeakMap<SceneHandle, Set<() => void>>();

/** Observe the scene without creating a video rig. The subscription survives a rig rebuild. */
export function onCameraModeChange(handle: SceneHandle, listener: () => void): () => void {
  const listeners = modeListeners.get(handle) ?? new Set<() => void>();
  listeners.add(listener);
  modeListeners.set(handle, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) modeListeners.delete(handle);
  };
}

const PATH_START = new Color('#5ab0ff');
const PATH_END = new Color('#ff5a5a');

interface ClipEntry {
  layer: VideoLayer;
  flight: Flight | null;
  /** Key of the drawn path this clip shares (its flight and the shift of its date). */
  pathKey: string | null;
  visible: boolean;
  /** The shift of its date: the engine hands the layer shifted, its look-at targets move here. */
  shift: DateShift | null;
}

/** One drawn path per flight log; long flights are delivered as many clips sharing it. */
interface FlightPath {
  line: Line;
  clips: Set<string>;
}

function decodeBase64(b64: string): ArrayBuffer {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
}

/**
 * A screen-constant ring around the drone, drawn over everything, so the drone reads from outside
 * the asset; it pulses while the clip plays. Null without a 2D canvas (tests).
 */
function beaconSprite(): Sprite | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) return null;
  g.strokeStyle = 'rgba(84, 212, 181, 1)';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(32, 32, 22, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(84, 212, 181, 0.16)';
  g.fill();
  g.fillStyle = 'rgba(84, 212, 181, 1)';
  g.beginPath();
  g.arc(32, 32, 3.5, 0, Math.PI * 2);
  g.fill();
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  const s = new Sprite(
    new SpriteMaterial({
      map: tex,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      sizeAttenuation: false,
    }),
  );
  s.name = 'DroneBeacon';
  s.renderOrder = 30;
  s.visible = false;
  return s;
}

const BEACON_SIZE = 0.06;

/** Border of the image (and the four corner spokes) as camera-frame unit rays. */
function frustumRays(lens: LensModel): Vector3[] {
  const border: [number, number][] = [];
  const n = 16;
  for (let i = 0; i < n; i++) border.push([i / n, 0]);
  for (let i = 0; i < n; i++) border.push([1, i / n]);
  for (let i = 0; i < n; i++) border.push([1 - i / n, 1]);
  for (let i = 0; i < n; i++) border.push([0, 1 - i / n]);
  return border.map(([x, y]) => new Vector3(...imageToRay(lens, x, y)));
}

/**
 * Height of the local y = 0 of a clip's flight, for the elevation the telemetry reads: the origin
 * of the frame the flight is written in (`layerFrame`). That is the project's origin for a drone
 * video on the map, and the origin of its space for a flight of a space with its own frame (a
 * confined-space flight), whose metres the project origin says nothing about. 0 without a
 * project, or for a manifest that carries no frame.
 */
export function traceOriginHeight(
  manifest: ProjectManifest | undefined,
  layer: Pick<Layer, 'space'>,
): number {
  const framed = manifest as Partial<Pick<ProjectManifest, 'crs' | 'origin'>> | undefined;
  if (!manifest || framed?.origin === undefined) return 0;
  return layerFrame(manifest, layer).origin[2];
}

/** Steepest view counted as looking at the ground (about 14 degrees below the horizon). */
const MIN_GROUND_SLOPE = 0.25;

/**
 * The orbit target for drone-eye: where the view axis meets the ground (y = 0), at most four
 * heights away when the camera looks near or above the horizon. The stage takes its near / far
 * planes, shadow frustum and ortho tile LOD from the camera-to-target distance, so the target must
 * sit at the real viewing distance: a point a metre ahead of the lens collapses the near plane to
 * a centimetre and the depth buffer can no longer tell the sea from the ground below.
 */
function droneEyeTarget(pos: Vector3, q: Quaternion): Vector3 {
  const dir = new Vector3(0, 0, -1).applyQuaternion(q);
  const height = Math.max(1, pos.y);
  return pos.clone().addScaledVector(dir, height / Math.max(-dir.y, MIN_GROUND_SLOPE));
}

/**
 * Everything the video layers draw in one scene: flight paths, the drone marker and frustum at
 * the active clip's pose, the projector, and the follow / drone-eye camera modes.
 */
export class VideoRig {
  readonly projector: Projector;
  readonly group = new Group();
  private readonly clips = new Map<string, ClipEntry>();
  private readonly paths = new Map<string, FlightPath>();
  private readonly flightIds = new WeakMap<Flight, number>();
  private flightCount = 0;
  private readonly flightBoxes = new WeakMap<Flight, Box3>();
  private readonly drone = new Group();
  private gimbal: Object3D | null = null;
  private props: Object3D[] = [];
  private readonly frustum: LineSegments;
  /** The video frame as an image plane at the end of the frustum (Set camera direction). */
  private readonly framePlane: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private framePlaneOpacity: number | null = null;
  private readonly beacon = beaconSprite();
  /** The tactical trace of the active clip: trail, shadow, drop lines, ticks and HUD. */
  readonly trace: DroneTrace;
  private frustumRays: Vector3[] = [];
  private activeId: string | null = null;
  private player: ClipPlayer | null = null;
  private texture: VideoTexture | null = null;
  private lens: LensModel | null = null;
  /** Lens under calibration (Align): replaces the active clip's lens until cleared. */
  private lensOverride: LensModel | null = null;
  /** Orientation bias under calibration: replaces the active clip's bias until cleared. */
  private orientationOverride: CameraOrientation | null = null;
  /** Position offset under calibration: replaces the active clip's offset until cleared. */
  private positionOverride: Vec3 | null = null;
  /** The logged (unbiased) pose of the active clip at the current time. */
  private readonly logPose = { pos: new Vector3(), q: new Quaternion(), flightMs: 0 };
  private mode: CameraMode = 'free';
  private saved: {
    pos: Vector3;
    quat: Quaternion;
    up: Vector3;
    fov: number;
    near: number;
    target: Vector3 | undefined;
    enabled: boolean | undefined;
  } | null = null;
  private lastPos: Vector3 | null = null;
  private readonly followStep = new Vector3();
  private playerOff: (() => void) | null = null;
  private readonly offs: (() => void)[] = [];
  private readonly pose = { pos: new Vector3(), q: new Quaternion(), valid: false };
  projectionOn = true;
  pathsOn = true;
  /** The view frustum of the drone is drawn (the "view footprint" switch). */
  frustumOn = true;
  /** Flight path display; independent of the clips, so hiding paths keeps the drone and video. */
  private pathMode: FlightPathMode = 'all';
  private hiddenPathClips: ReadonlySet<string> = new Set();
  /** When true the projection range follows the active flight's height (set false by the UI). */
  autoRange = true;

  constructor(
    readonly handle: SceneHandle,
    projectorOptions: Partial<ProjectorOptions> = {},
  ) {
    this.projector = new Projector(projectorOptions);
    const paths = pathChoice.get(handle);
    if (paths) this.setFlightPaths(paths);
    this.frustumOn = frustumChoice.get(handle) ?? true;
    this.group.name = 'VideoRig';
    this.drone.name = 'Drone';
    this.drone.visible = false;
    new GLTFLoader().parse(
      decodeBase64(DRONE_GLB_BASE64),
      '',
      (g) => {
        this.drone.add(g.scene);
        g.scene.traverse((o) => {
          const material = (o as Partial<Mesh>).material;
          if (material) {
            for (const mat of Array.isArray(material) ? material : [material])
              mat.clippingPlanes = handle.clippingPlanes;
          }
          if (o.name.startsWith('Prop_')) this.props.push(o);
          if (o.name === 'Gimbal') this.gimbal = o;
        });
        handle.requestRender();
      },
      (e) => {
        console.warn('Drone model failed to load', e);
      },
    );
    const fg = new BufferGeometry();
    fg.setAttribute('position', new BufferAttribute(new Float32Array(72 * 3 * 2), 3));
    this.frustum = new LineSegments(
      fg,
      new LineBasicMaterial({
        color: 0xffd166,
        clippingPlanes: handle.clippingPlanes,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      }),
    );
    this.frustum.name = 'DroneFrustum';
    this.frustum.renderOrder = 20;
    this.frustum.frustumCulled = false;
    this.frustum.visible = false;
    this.framePlane = new Mesh(
      new PlaneGeometry(1, 1),
      new MeshBasicMaterial({
        transparent: true,
        opacity: 0.85,
        clippingPlanes: handle.clippingPlanes,
        side: DoubleSide,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.framePlane.name = 'DirectionFrame';
    this.framePlane.renderOrder = 19;
    this.framePlane.frustumCulled = false;
    this.framePlane.visible = false;
    this.trace = new DroneTrace(handle);
    const tele = telemetryChoice.get(handle);
    if (tele) this.setDroneTelemetry(tele);
    this.group.add(this.drone, this.frustum, this.framePlane, this.trace.group);
    if (this.beacon) {
      this.beacon.material.clippingPlanes = handle.clippingPlanes;
      this.group.add(this.beacon);
    }
    handle.scene.add(this.group);
    this.offs.push(handle.onFrame(this.frame));
    // the flights frame the view while there is no model or cloud (a video-first project)
    this.offs.push(handle.addContentBounds(() => this.flightBounds()));
    // the clock moves every playback frame (and every scrub step): draw once per move
    this.offs.push(
      clockOf(videoStore()).subscribe(() => {
        handle.requestRender();
      }),
    );
    this.offs.push(
      videoStore().subscribe((s, p) => {
        // A new camera request owns the view, including a room change or photo inspection.
        if (s.lastCamera !== p.lastCamera || s.openSeq !== p.openSeq || !s.project)
          this.changeCameraMode('free', false);
        if (s.activeClip !== p.activeClip) this.syncActive();
        if (
          s.activeClip !== p.activeClip ||
          s.hidden !== p.hidden ||
          s.directionDraft !== p.directionDraft ||
          s.orientation !== p.orientation
        )
          handle.requestRender();
      }),
    );
  }

  get size(): number {
    return this.clips.size;
  }

  /** What the visible clips' flight paths cover (with their position offsets), or null. */
  flightBounds(): Box3 | null {
    const box = new Box3();
    for (const { flight, layer, visible } of this.clips.values()) {
      if (!flight || !visible) continue;
      let b = this.flightBoxes.get(flight);
      if (!b) {
        b = new Box3();
        for (const s of flight.samples) b.expandByPoint(new Vector3(...s.pos));
        this.flightBoxes.set(flight, b);
      }
      const off = layer.positionOffsetM;
      box.union(off ? b.clone().translate(new Vector3(...off)) : b);
    }
    return box.isEmpty() ? null : box;
  }

  async addLayer(layer: VideoLayer, ctx: AdapterContext): Promise<LayerHandle> {
    const shift = ctx.shiftOf?.(layer.id) ?? null;
    const entry: ClipEntry = { layer, flight: null, pathKey: null, visible: true, shift };
    this.removeLayer(layer.id);
    this.clips.set(layer.id, entry);
    // LayerSync can dispose a late handle after the same id has already been reloaded.
    const handle: LayerHandle = {
      setVisible: (visible) => {
        if (this.clips.get(layer.id) === entry) this.setLayerVisible(layer.id, visible);
      },
      dispose: () => {
        if (this.clips.get(layer.id) !== entry) return;
        this.removeLayer(layer.id);
        if (!this.size) this.dispose();
      },
    };
    try {
      await this.loadLayer(entry, ctx);
      return handle;
    } catch (error) {
      handle.dispose();
      throw error;
    }
  }

  private async loadLayer(entry: ClipEntry, ctx: AdapterContext) {
    const { layer, shift } = entry;
    const flight = await loadFlight(ctx.url(layer.flight.src));
    if (this.clips.get(layer.id) !== entry) return;
    entry.flight = flight;
    // one path per flight log and date shift: clips of one log on dates that moved differently
    // each draw their own
    let flightId = this.flightIds.get(flight);
    if (flightId === undefined) {
      flightId = ++this.flightCount;
      this.flightIds.set(flight, flightId);
    }
    const key = `${String(flightId)}|${shiftKey(shift)}`;
    entry.pathKey = key;
    let path = this.paths.get(key);
    if (!path) {
      path = { line: this.buildPath(flight, shift), clips: new Set() };
      path.line.userData.videoLayer = layer.id;
      this.paths.set(key, path);
      this.group.add(path.line);
    }
    path.clips.add(layer.id);
    this.syncActive();
    this.handle.requestRender();
  }

  removeLayer(id: string) {
    const e = this.clips.get(id);
    if (!e) return;
    this.clips.delete(id);
    const path = e.pathKey ? this.paths.get(e.pathKey) : undefined;
    if (path && e.pathKey) {
      path.clips.delete(id);
      if (path.clips.size === 0) {
        this.paths.delete(e.pathKey);
        this.group.remove(path.line);
        path.line.geometry.dispose();
        (path.line.material as LineBasicMaterial).dispose();
      }
    }
    if (this.activeId === id) this.syncActive();
    this.handle.requestRender();
  }

  setLayerVisible(id: string, v: boolean) {
    const e = this.clips.get(id);
    if (!e) return;
    e.visible = v;
    this.handle.requestRender();
  }

  /** Show every flight path, only the active clip's, or none; and hide single flights. */
  setFlightPaths(o: FlightPathOptions) {
    this.pathMode = o.mode;
    if (o.hiddenClips) this.hiddenPathClips = o.hiddenClips;
    this.handle.requestRender();
  }

  /** Drone telemetry (the trace, and its HUD plate unless `hud: false`) on or off, and the words. */
  setDroneTelemetry(o: DroneTelemetryOptions) {
    if (o.labels) this.trace.setLabels(o.labels);
    if (o.hud !== undefined) this.trace.setHud(o.hud);
    if (o.on !== undefined) {
      this.trace.setEnabled(o.on);
      this.stylePaths();
    }
    this.handle.requestRender();
  }

  get droneTelemetry(): boolean {
    return this.trace.isEnabled;
  }

  /**
   * The active clip's flight path draws over everything, unless the telemetry trace is on: then
   * the trace leads and the path falls back with the others.
   */
  private stylePaths() {
    const lead = !this.trace.isEnabled;
    for (const path of this.paths.values()) {
      const m = path.line.material as LineBasicMaterial;
      const on = this.activeId !== null && path.clips.has(this.activeId);
      m.opacity = on ? (lead ? 1 : 0.45) : 0.3;
      m.depthTest = !(on && lead);
      path.line.renderOrder = on ? 6 : 5;
    }
  }

  get flightPaths(): { mode: FlightPathMode; hiddenClips: ReadonlySet<string> } {
    return { mode: this.pathMode, hiddenClips: this.hiddenPathClips };
  }

  setCameraMode(mode: CameraMode) {
    this.changeCameraMode(mode, true);
  }

  private changeCameraMode(mode: CameraMode, restoreView: boolean) {
    if (mode === this.mode) return;
    const cam = this.handle.camera;
    const controls = controlsOf(this.handle);
    if (this.saved) {
      if (restoreView) {
        cam.position.copy(this.saved.pos);
        cam.quaternion.copy(this.saved.quat);
        if (this.saved.target) controls?.target.copy(this.saved.target);
      }
      if (this.mode === 'drone') {
        cam.up.copy(this.saved.up);
        cam.fov = this.saved.fov;
        cam.near = this.saved.near;
        cam.updateProjectionMatrix();
        if (controls && this.saved.enabled !== undefined) controls.enabled = this.saved.enabled;
      }
      this.saved = null;
    }
    if (mode !== 'free') {
      if (isEngineStage(this.handle)) {
        // An explicit camera choice takes over from a photo and any in-progress fly-to.
        if (this.handle.inspection) this.handle.setInspection(null, null);
        this.handle.restoreView(this.handle.saveView());
      }
      this.saved = {
        pos: cam.position.clone(),
        quat: cam.quaternion.clone(),
        up: cam.up.clone(),
        fov: cam.fov,
        near: cam.near,
        target: controls?.target.clone(),
        enabled: controls?.enabled,
      };
      if (controls && mode === 'drone') controls.enabled = false;
    }
    this.mode = mode;
    this.lastPos = null;
    this.handle.requestRender();
    for (const listener of modeListeners.get(this.handle) ?? []) listener();
  }

  get cameraMode(): CameraMode {
    return this.mode;
  }

  /**
   * Try a lens on the active clip without saving it (lens calibration): the drone-eye camera,
   * frustum and projector use it until `null` restores the layer's own lens.
   */
  setLensOverride(lens: LensModel | null) {
    this.lensOverride = lens;
    const entry = this.activeId ? this.clips.get(this.activeId) : undefined;
    const use = lens ?? entry?.layer.lens;
    if (use) this.applyLens(use);
    this.handle.requestRender();
  }

  /**
   * Try an orientation bias on the active clip without saving it (calibration): projection,
   * frustum and drone-eye camera use it until `null` restores the layer's own bias.
   */
  setOrientationOverride(o: CameraOrientation | null) {
    this.orientationOverride = o;
    this.handle.requestRender();
  }

  /**
   * Try a camera position offset (local frame, metres) on the active clip without saving it;
   * `null` restores the layer's own offset. The offset is the clip's own, as saved: on a lined-up
   * date the rig adds the date shift to it, as it does to the saved one.
   */
  setPositionOverride(offset: Vec3 | null) {
    this.positionOverride = offset;
    this.handle.requestRender();
  }

  /**
   * Show the active clip's video frame as an image plane at the end of the frustum with this
   * opacity (Set camera direction), or `null` to hide it.
   */
  setFramePlane(opacity: number | null) {
    this.framePlaneOpacity = opacity;
    this.handle.requestRender();
  }

  /** The bias in use for the active clip (the calibration trial, else the layer's). */
  activeOrientation(): CameraOrientation | null {
    const entry = this.activeId ? this.clips.get(this.activeId) : undefined;
    return this.orientationOverride ?? entry?.layer.orientation ?? null;
  }

  /**
   * The logged camera pose of the active clip now, before any orientation bias, and its flight
   * time (milliseconds since the flight start): what calibration pairs are measured against.
   */
  loggedPose(): { pos: Vec3; q: Quat; flightMs: number } | null {
    if (!this.pose.valid) return null;
    const { pos, q, flightMs } = this.logPose;
    return { pos: [pos.x, pos.y, pos.z], q: [q.x, q.y, q.z, q.w], flightMs };
  }

  /** The flight of a clip, once loaded. */
  flightOf(layerId: string): Flight | null {
    return this.clips.get(layerId)?.flight ?? null;
  }

  /**
   * Render the scene (without the rig's own drawings) from the active clip's camera with its
   * current lens and orientation, as a grey image `width` pixels wide: the model view that
   * automatic orientation refine compares with the video frame. Pinhole lenses only.
   */
  renderModelView(width: number): GrayImage | null {
    const v = this.renderModelRgba(width);
    return v ? grayFromRgba(v.rgba, v.width, v.height) : null;
  }

  /** As `renderModelView`, in colour: RGBA rows from the top. */
  renderModelRgba(width: number): { width: number; height: number; rgba: Uint8Array } | null {
    const lens = this.lens;
    if (!this.pose.valid || lens?.model !== 'pinhole') return null;
    const height = Math.max(1, Math.round(width / lens.aspect));
    const vfov = 2 * Math.atan(Math.tan((lens.hfovDeg * Math.PI) / 360) / lens.aspect);
    const cam = new PerspectiveCamera((vfov * 180) / Math.PI, lens.aspect, 0.5, 20000);
    cam.position.copy(this.pose.pos);
    cam.quaternion.copy(this.pose.q);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const target = new WebGLRenderTarget(width, height, { samples: 4 });
    const r = this.handle.renderer;
    const was = { group: this.group.visible, target: r.getRenderTarget() };
    this.group.visible = false;
    const projector = this.projector.enabled;
    this.projector.setEnabled(false);
    try {
      r.setRenderTarget(target);
      r.render(this.handle.scene, cam);
      const px = new Uint8Array(width * height * 4);
      r.readRenderTargetPixels(target, 0, 0, width, height, px);
      // rows come bottom-up from WebGL
      const rgba = new Uint8Array(px.length);
      const row = width * 4;
      for (let y = 0; y < height; y++)
        rgba.set(px.subarray((height - 1 - y) * row, (height - y) * row), y * row);
      return { width, height, rgba };
    } finally {
      r.setRenderTarget(was.target);
      this.group.visible = was.group;
      this.projector.setEnabled(projector);
      target.dispose();
      this.handle.requestRender();
    }
  }

  private applyLens(lens: LensModel) {
    this.lens = lens;
    this.projector.setLens(lens);
    this.frustumRays = frustumRays(lens);
  }

  /** Current projector pose, if a clip is active and has a flight. */
  currentPose(): { pos: Vector3; q: Quaternion } | null {
    return this.pose.valid ? { pos: this.pose.pos.clone(), q: this.pose.q.clone() } : null;
  }

  private buildPath(f: Flight, shift: DateShift | null): Line {
    const n = f.samples.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const c = new Color();
    const dur = Math.max(1, f.durationMs);
    f.samples.forEach((s, i) => {
      pos.set(shiftLocal(s.pos, shift), i * 3);
      c.copy(PATH_START).lerp(PATH_END, s.t / dur);
      col.set([c.r, c.g, c.b], i * 3);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('color', new BufferAttribute(col, 3));
    const line = new Line(
      g,
      new LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.35,
        clippingPlanes: this.handle.clippingPlanes,
      }),
    );
    line.renderOrder = 5;
    return line;
  }

  /** Follow the workspace's active clip: player, texture, lens. */
  private syncActive() {
    const id = videoStore().getState().activeClip;
    const want = id && this.clips.get(id)?.flight ? id : null;
    if (want === this.activeId) return;
    if (this.activeId) {
      if (!want || this.clips.get(this.activeId)?.layer.space !== this.clips.get(want)?.layer.space)
        this.changeCameraMode('free', false);
      this.texture?.dispose();
      this.texture = null;
      this.projector.setTexture(null);
      this.framePlane.material.map = null;
      this.playerOff?.();
      this.playerOff = null;
      releasePlayer(this.activeId);
      this.player = null;
    }
    this.activeId = want;
    this.pose.valid = false;
    this.stylePaths();
    this.trace.invalidateGround();
    const entry = want ? this.clips.get(want) : undefined;
    if (!want || !entry?.flight) {
      this.projector.setEnabled(false);
      this.projector.detachAll();
      this.drone.visible = this.frustum.visible = this.framePlane.visible = false;
      if (this.beacon) this.beacon.visible = false;
      this.pose.valid = false;
      return;
    }
    const player = acquirePlayer(want);
    this.player = player;
    const tex = new VideoTexture(player.video);
    tex.colorSpace = SRGBColorSpace;
    this.texture = tex;
    this.projector.setTexture(tex);
    this.framePlane.material.map = tex;
    this.framePlane.material.needsUpdate = true;
    if (this.autoRange) {
      // paint out to about 8x the flight height: covers the footprint, cuts the horizon smear
      const top = Math.max(...entry.flight.samples.map((s) => s.pos[1]));
      this.projector.setOptions({ maxDistance: Math.min(5000, Math.max(30, top * 8)) });
    }
    this.applyLens(this.lensOverride ?? entry.layer.lens);
    // one draw per presented video frame (not one per display refresh): a 30 fps clip on a
    // 144 Hz screen draws 30 times a second, and the camera still draws on demand
    const redraw = () => {
      this.handle.requestRender();
    };
    const offFrame = player.onVideoFrame(redraw);
    const v = player.video;
    v.addEventListener('pause', redraw);
    v.addEventListener('seeked', redraw);
    v.addEventListener('loadeddata', redraw);
    this.playerOff = () => {
      offFrame();
      v.removeEventListener('pause', redraw);
      v.removeEventListener('seeked', redraw);
      v.removeEventListener('loadeddata', redraw);
    };
  }

  private readonly frame = () => {
    const s = videoStore().getState();
    // Indoor photo inspection leaves the flightline overlay in charge of the paths.
    const inspecting = isEngineStage(this.handle) && !!this.handle.inspection;
    const entry = this.activeId ? this.clips.get(this.activeId) : undefined;
    const flight = entry?.flight;
    for (const path of this.paths.values()) {
      let shown = false;
      let userHidden = true;
      for (const id of path.clips) {
        if (this.clips.get(id)?.visible === true && !s.hidden[id]) shown = true;
        if (!this.hiddenPathClips.has(id)) userHidden = false;
      }
      const wanted =
        this.pathMode === 'all' ||
        (this.pathMode === 'active' && s.activeClip !== null && path.clips.has(s.activeClip));
      path.line.visible = !inspecting && this.pathsOn && shown && wanted && !userHidden;
    }
    if (!entry || !flight || !this.player) {
      this.pose.valid = false;
      this.trace.update(null);
      return;
    }
    const layerVisible = !inspecting && entry.visible && !s.hidden[entry.layer.id];
    const nowMs = nowOf(videoStore());
    const flightMs = nowMs - flight.startUtcMs;
    // a trial offset is the clip's own (stored) one: it moves with the date like the saved one
    const off = this.positionOverride
      ? shiftLocal(this.positionOverride, entry.shift)
      : entry.layer.positionOffsetM;
    // one rule for every reader: keyframes (an unsaved draft first, else orientation.json) when
    // the clip has any, else the log with its bias
    const keys = shiftedDirectionKeys(
      s.directionDraft?.layerId === entry.layer.id
        ? s.directionDraft.keys
        : clipKeys(s.orientation, entry.layer.id),
      entry.shift,
    );
    const p = clipPoseAt(flight.samples, flightMs, {
      ...clipCamera(entry.layer, keys, flight.startUtcMs),
      orientation: this.orientationOverride ?? entry.layer.orientation,
      positionOffsetM: off,
    });
    this.logPose.pos.fromArray(p.log.pos);
    this.logPose.q.fromArray(p.log.q);
    this.logPose.flightMs = flightMs;
    this.pose.pos.fromArray(p.pos);
    this.pose.q.fromArray(p.q);
    this.pose.valid = true;
    const win = this.player.window;
    const covered =
      this.player.status !== 'error' &&
      nowMs >= win.startMs &&
      (Number.isFinite(this.player.video.duration) ? nowMs <= win.endMs : true) &&
      this.player.video.readyState >= 2;

    const cam = this.handle.camera;
    const camDist = cam.position.distanceTo(this.pose.pos);
    const drone = this.mode === 'drone';
    const markerVisible =
      layerVisible &&
      !drone &&
      this.handle.clippingPlanes.every((plane) => plane.distanceToPoint(this.pose.pos) >= 0);

    // drone marker: heading from the camera, level body; gimbal carries the pitch
    const e = new Euler().setFromQuaternion(this.pose.q, 'YXZ');
    this.drone.position.copy(this.pose.pos);
    this.drone.quaternion.setFromEuler(new Euler(0, e.y, 0, 'YXZ'));
    if (this.gimbal) this.gimbal.rotation.x = e.x;
    if (this.player.playing) for (const pr of this.props) pr.rotation.y += 0.9;
    this.drone.scale.setScalar(Math.min(120, Math.max(1, (camDist * 0.03) / 0.35)));
    this.drone.visible = markerVisible;
    if (this.beacon) {
      this.beacon.visible = markerVisible;
      this.beacon.position.copy(this.pose.pos);
      const playing = this.player.playing;
      const k = playing ? 0.5 + 0.5 * Math.sin(performance.now() / 160) : 0;
      this.beacon.scale.setScalar(BEACON_SIZE * (1 + 0.35 * k));
      this.beacon.material.opacity = playing ? 0.95 - 0.45 * k : 0.8;
    }

    // telemetry trace: the clip's stretch of the flight, flown part up to the playhead
    if (layerVisible) {
      const w = this.player.window;
      const start = w.startMs - flight.startUtcMs;
      const end = w.endMs > w.startMs ? w.endMs - flight.startUtcMs : flight.durationMs;
      this.trace.update({
        clipId: entry.layer.id,
        samples: flight.samples,
        clipStartMs: Math.max(0, start),
        clipEndMs: Math.min(flight.durationMs, Math.max(start, end)),
        flightMs,
        offset: off ?? null,
        orientation: this.orientationOverride ?? entry.layer.orientation ?? null,
        q: p.q,
        pos: this.pose.pos,
        originH: traceOriginHeight(s.project?.manifest, entry.layer),
        droneEye: drone,
      });
    } else this.trace.update(null);

    // frustum: border rays to a length that reads at this zoom, clipped at the ground plane
    const len = Math.min(400, Math.max(0.6, camDist * 0.12));
    this.updateFrustum(len);
    this.frustum.visible = this.frustumOn && markerVisible;
    this.updateFramePlane(len, markerVisible && covered);

    // projector
    this.projector.setEnabled(this.projectionOn && layerVisible && covered);
    if (this.projector.enabled) {
      this.projector.setPose(this.pose.pos, this.pose.q);
      this.projector.attach(this.handle.projectionReceivers());
      this.projector.updateDepth(this.handle.renderer, this.handle.scene);
    }

    // camera modes
    if (inspecting) {
      this.changeCameraMode('free', false);
      this.lastPos = null;
      return;
    }
    const controls = controlsOf(this.handle);
    if (this.mode === 'follow') {
      // Start centred, then preserve any pan or orbit the operator makes while following.
      const from = this.lastPos ?? controls?.target;
      if (from) {
        const d = this.followStep.copy(this.pose.pos).sub(from);
        cam.position.add(d);
        controls?.target.add(d);
      }
      this.lastPos = (this.lastPos ?? new Vector3()).copy(this.pose.pos);
    } else if (drone && this.lens) {
      cam.position.copy(this.pose.pos);
      cam.quaternion.copy(this.pose.q);
      cam.up.set(0, 1, 0).applyQuaternion(this.pose.q);
      const vfov = (this.lens.hfovDeg / this.lens.aspect) * (Math.PI / 180);
      const pinV =
        this.lens.model === 'pinhole'
          ? 2 * Math.atan(Math.tan((this.lens.hfovDeg * Math.PI) / 360) / this.lens.aspect)
          : Math.min(vfov, (100 * Math.PI) / 180);
      const want = (pinV * 180) / Math.PI;
      if (Math.abs(cam.fov - want) > 1e-3 || cam.near > 0.05) {
        cam.fov = want;
        cam.near = 0.05;
        cam.updateProjectionMatrix();
      }
      cam.updateMatrixWorld();
      if (controls) controls.target.copy(droneEyeTarget(this.pose.pos, this.pose.q));
    }
  };

  /**
   * The frame plane across the frustum at `len` metres along the view axis, pulled in so no
   * corner goes below the ground plane (y = 0), as the frustum lines are clipped.
   */
  private updateFramePlane(len: number, show: boolean) {
    const plane = this.framePlane;
    const lens = this.lens;
    plane.visible = show && this.framePlaneOpacity !== null && !!lens && !!plane.material.map;
    if (!plane.visible || !lens) return;
    const o = this.pose.pos;
    const fwd = new Vector3(0, 0, -1).applyQuaternion(this.pose.q);
    // corner rays of a pinhole of this field of view (f-theta capped at 150 degrees)
    const hf = Math.min(150, lens.hfovDeg) / 2;
    const tx = Math.tan((hf * Math.PI) / 180);
    const ty = tx / lens.aspect;
    let L = len;
    for (const [sx, sy] of [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ] as const) {
      const d = new Vector3(sx * tx, sy * ty, -1).applyQuaternion(this.pose.q);
      // the corner at axis depth L is o + d * L; it stays above y = 0
      if (!this.handle.indoorNavigation && d.y < -1e-6) L = Math.min(L, (0.98 * o.y) / -d.y);
    }
    L = Math.max(0.3, L);
    plane.position.copy(o).addScaledVector(fwd, L);
    plane.quaternion.copy(this.pose.q);
    plane.scale.set(2 * L * tx, 2 * L * ty, 1);
    plane.material.opacity = this.framePlaneOpacity ?? 1;
  }

  private updateFrustum(len: number) {
    const attr = this.frustum.geometry.getAttribute('position') as BufferAttribute;
    const arr = attr.array as Float32Array;
    const o = this.pose.pos;
    const pts = this.frustumRays.map((r) => {
      const d = r.clone().applyQuaternion(this.pose.q);
      let L = len;
      // Inside a room y = 0 is the take-off reference. The flight may be entirely below it.
      if (!this.handle.indoorNavigation && d.y < -1e-3) L = Math.min(L, o.y / -d.y);
      return o.clone().addScaledVector(d, Math.max(0, L));
    });
    let k = 0;
    const put = (v: Vector3) => {
      arr[k++] = v.x;
      arr[k++] = v.y;
      arr[k++] = v.z;
    };
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      put(pts[i] ?? o);
      put(pts[(i + 1) % n] ?? o);
    }
    for (let i = 0; i < n; i += n / 4) {
      put(o);
      put(pts[i] ?? o);
    }
    this.frustum.geometry.setDrawRange(0, k / 3);
    attr.needsUpdate = true;
  }

  dispose() {
    this.setCameraMode('free');
    if (rigs.get(this.handle) === this) rigs.delete(this.handle);
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.playerOff?.();
    if (this.activeId) releasePlayer(this.activeId);
    this.clips.clear();
    this.texture?.dispose();
    this.beacon?.material.map?.dispose();
    this.beacon?.material.dispose();
    this.projector.dispose();
    this.trace.dispose();
    this.handle.scene.remove(this.group);
    this.group.traverse((o) => {
      const m = o as Partial<Line>;
      m.geometry?.dispose();
    });
    this.handle.requestRender();
  }
}

const rigs = new WeakMap<SceneHandle, VideoRig>();

/** The video rig of a scene, created on first use. */
export function videoRig(handle: SceneHandle): VideoRig {
  let rig = rigs.get(handle);
  if (!rig) {
    rig = new VideoRig(handle);
    rigs.set(handle, rig);
  }
  return rig;
}

/**
 * The scene's camera mode, read without building a rig: a scene with no video is in free view.
 * Reading through `videoRig` would build one, and a rig that no video layer owns is never disposed.
 */
export function cameraModeOf(handle: SceneHandle): CameraMode {
  return rigs.get(handle)?.cameraMode ?? 'free';
}

/** Try an orientation bias on the active clip (calibration); `null` restores the clip's own. */
export function setCalibrationOrientation(
  handle: SceneHandle,
  orientation: CameraOrientation | null,
): void {
  videoRig(handle).setOrientationOverride(orientation);
}

/** Try a camera position offset on the active clip (calibration); `null` restores the clip's. */
export function setCalibrationPosition(handle: SceneHandle, offset: Vec3 | null): void {
  videoRig(handle).setPositionOverride(offset);
}

/** The active clip's frame as an image plane at the end of the frustum; `null` hides it. */
export function setFramePlane(handle: SceneHandle, opacity: number | null): void {
  videoRig(handle).setFramePlane(opacity);
}

/** Try a lens on the active clip (calibration); `null` restores the clip's own lens. */
export function setCalibrationLens(handle: SceneHandle, lens: LensModel | null): void {
  videoRig(handle).setLensOverride(lens);
}

/** Follow-cam and drone-eye views for the UI. */
export function setCameraMode(handle: SceneHandle, mode: CameraMode): void {
  videoRig(handle).setCameraMode(mode);
}

/**
 * Flight paths for the UI: all, the active clip's flight only, or none, plus clips whose path is
 * hidden. Remembered for the scene, so a rig built later (next project) starts with it.
 */
export function setFlightPaths(handle: SceneHandle, o: FlightPathOptions): void {
  pathChoice.set(handle, { ...pathChoice.get(handle), ...o });
  rigs.get(handle)?.setFlightPaths(o);
}

/**
 * The view footprint switch for the UI: the drone's frustum drawn or not. Remembered for the
 * scene, so a rig built later starts with it; it never builds a rig itself, since a rig listens to
 * the workspace store until its last video layer disposes it, and a scene with no video has none
 * (a rig built there kept every closed 3D view alive).
 */
export function setFrustumOn(handle: SceneHandle, on: boolean): void {
  frustumChoice.set(handle, on);
  const rig = rigs.get(handle);
  if (!rig) return;
  rig.frustumOn = on;
  handle.requestRender();
}

/**
 * Drone telemetry for the UI: the tactical trace of the active clip on or off, its HUD plate
 * (`hud`, off where the app reads the telemetry elsewhere) and the words. Remembered for the
 * scene, so a rig built later starts with it.
 */
export function setDroneTelemetry(handle: SceneHandle, o: DroneTelemetryOptions): void {
  telemetryChoice.set(handle, { ...telemetryChoice.get(handle), ...o });
  rigs.get(handle)?.setDroneTelemetry(o);
}

/** Projection opacity, vignette and on/off for the UI. */
export function setProjection(
  handle: SceneHandle,
  o: Partial<ProjectorOptions> & { enabled?: boolean; paths?: boolean },
): void {
  const rig = videoRig(handle);
  const { enabled, paths, ...rest } = o;
  if (enabled !== undefined) rig.projectionOn = enabled;
  if (paths !== undefined) rig.pathsOn = paths;
  if (rest.maxDistance !== undefined) rig.autoRange = false;
  rig.projector.setOptions(rest);
  handle.requestRender();
}

let registered = false;

/**
 * Registers the `video` layer adapter with @aio/engine: flight path, drone marker and frustum,
 * and the projector that drapes the active clip's frame on `projectionReceivers()`.
 */
export function registerVideoAdapters(): void {
  if (registered) return;
  registered = true;
  registerAdapter({
    kind: 'video',
    create(layer, ctx): Promise<LayerHandle> {
      return videoRig(ctx.scene).addLayer(layer, ctx);
    },
  });
}
