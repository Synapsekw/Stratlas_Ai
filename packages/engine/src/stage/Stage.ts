import type { AssetRef, Layer, LayerKind } from '@aio/schema';
import {
  dateShiftOf,
  type CameraRequest,
  type InspectionView,
  type OpenProject,
  type Selection,
  type Workspace,
} from '@aio/workspace';
import {
  Box3,
  DoubleSide,
  Plane,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Intersection,
  type Material,
  type Mesh,
  type Object3D,
  type Side,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { StoreApi } from 'zustand/vanilla';
import {
  PICK_LAYER,
  componentOf,
  isMesh,
  nodeById,
  nodeId,
  selectableNode,
  visibleHits,
} from '../adapters/model';
import {
  frameBox,
  headingDeg,
  poseForPoint,
  poseForPreset,
  easeInOutCubic,
  type CameraPose,
  type ViewPreset,
} from '../camera/cameraMath';
import { FAR_M, engineConfig, type StageQuality } from '../config';
import { isDrawnElsewhere } from '../layers/drawnElsewhere';
import { LayerSync } from '../layers/layerSync';
import { FrameStats } from '../overlay/declutter';
import { Overlay, type CalloutSpec } from '../overlay/Overlay';
import { getAdapter as registryAdapter } from '../registry';
import { DEFAULT_SECTION, applySection, type SectionState } from '../tools/section';
import type {
  ClientRectLike,
  ComponentInfo,
  EngineStage,
  EnvironmentInfo,
  EnvironmentSettings,
  LabelMode,
  LayerAdapter,
  PickEvent,
  PickInfo,
  RaycastProvider,
  RayOptions,
  RayProvider,
  SavedView,
  StageTool,
} from '../types';
import { defaultEnvironment, siteLocation, type SiteLocation } from './envDefaults';
import { Environment } from './environment';
import type { GroundUniforms } from './groundShading';
import { skyDirection, solarPosition } from './solar';
import { estimateGpuBytes, formatPerf, type PerfStats } from './perf';
import { Highlighter } from './highlight';
import { forgetHiddenNodes, hiddenNodesOf, onHiddenNodes, setNodeHidden } from './nodeVisibility';
import { layerBox } from './layerBox';
import { drawnObjects, ProgramWarmup } from './programWarmup';
import { moduleTextures } from './sharedTextures';
import { reducedMotion } from '../motion';

export interface StageOptions {
  container: HTMLElement;
  store: StoreApi<Workspace>;
  resolveUrl: (projectId: string, ref: AssetRef) => string;
  /** Injected in tests, where WebGL is unavailable. */
  createRenderer?: (canvas: HTMLCanvasElement) => WebGLRenderer;
  getAdapter?: (kind: LayerKind) => LayerAdapter | undefined;
  devTools?: boolean;
}

export function createDefaultRenderer(canvas: HTMLCanvasElement): WebGLRenderer {
  const antialias = engineConfig().quality.antialias !== false;
  const r = new WebGLRenderer({ canvas, antialias, powerPreference: 'high-performance' });
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, engineConfig().quality.maxPixelRatio));
  return r;
}

type AssetTag = NonNullable<Extract<Layer, { kind: 'mesh' }>['tags']>[number];

const FLY_MS = 900;
/**
 * The bounding sphere of a tall or long asset is mostly empty air: the home view fits it without
 * the usual margin, so the asset fills the stage on first open.
 */
const HOME_MARGIN = 1.05;
/** Centre on project with nothing near the origin to frame: a view this far around it, metres. */
const SITE_DEFAULT_RADIUS = 200;
/** The orbit stays above the horizon (a little below, to look along the ground). */
const MAX_POLAR = Math.PI * 0.53;
const CLICK_SLOP_PX = 5;

/** A claim on the stage's clicks (`claimClicks`); with a depth, something drawn in the scene. */
interface ClickClaim {
  handler: (e: PointerEvent) => boolean;
  depth?: (e: PointerEvent) => number | null;
}
/** Orbit glide: the share of the remaining motion taken per 60 Hz frame. */
const DAMPING = 0.08;

/**
 * The damping factor for a frame of `dtMs`, so the glide lasts the same time at 60 fps and on a
 * slow GPU (OrbitControls damps per update call; at 5 fps a fixed factor glides for 30 s).
 */
export function dampingFor(dtMs: number): number {
  const frames = Math.min(Math.max(dtMs, 0), 250) / (1000 / 60);
  return 1 - Math.pow(1 - DAMPING, frames);
}

interface Flight {
  from: CameraPose;
  to: CameraPose;
  start: number;
  ms: number;
}

/** Whether a key event goes to a text field (its Escape is the field's). */
const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement &&
  (t.isContentEditable ||
    t.tagName === 'INPUT' ||
    t.tagName === 'TEXTAREA' ||
    t.tagName === 'SELECT' ||
    t.closest('[role="dialog"],[role="menu"],[role="listbox"]') !== null);

const visibleChain = (o: Object3D | null): boolean => {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
};

/** Whether two project origins are the same point (all three components). */
const sameOrigin = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Bounds of visible content, leaving out terrain (a modelled sea or mainland dwarfs the asset). */
function expandWithoutTerrain(o: Object3D, box: Box3, tmp: Box3) {
  if (!o.visible || o.userData.type === 'terrain') return;
  if (isMesh(o)) {
    const g = o.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    if (g.boundingBox) box.union(tmp.copy(g.boundingBox).applyMatrix4(o.matrixWorld));
  }
  for (const c of o.children) expandWithoutTerrain(c, box, tmp);
}

/** Display name from glTF extras; three.js copies the node name into userData.name, so skip that. */
function extrasName(node: Object3D): string | null {
  const n: unknown = node.userData.name;
  return typeof n === 'string' && n !== node.name ? n : null;
}

/** "Access_Indicative" reads "Access indicative". */
export function groupLabel(area: string): string {
  const words = area.replace(/[_-]+/g, ' ').trim().split(/\s+/);
  return words.map((w, i) => (i === 0 ? w : w.toLowerCase())).join(' ');
}

/**
 * The 3D stage behind SceneView: renderer, camera, controls, render on demand, layers from the
 * open project, picking, callouts, camera requests, section and measure tools.
 */
export class Stage implements EngineStage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(40, 1, 0.1, 20000);
  readonly renderer: WebGLRenderer;
  readonly controls: OrbitControls;
  /** Where OrbitControls hung its keydown listener: the canvas's root node when it connected. */
  private readonly controlsRoot: Node;
  readonly clippingPlanes: Plane[] = [];
  readonly canvas: HTMLCanvasElement;
  /** The canvas's parent, the stage's own (see the constructor). */
  private readonly host: HTMLDivElement;

  private readonly env: Environment;
  private readonly overlay: Overlay;
  private readonly highlight: Highlighter;
  private readonly warmup: ProgramWarmup;
  private readonly ro: ResizeObserver;
  private unsubscribe: () => void;
  /** The workspace as it was when the stage was parked (`park`); null while it shows. */
  private parkedAt: Workspace | null = null;
  /** Whether the renderer draws with antialiasing (fixed when it is made). */
  readonly antialias = engineConfig().quality.antialias !== false;
  private readonly getAdapter: (kind: LayerKind) => LayerAdapter | undefined;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly stats = new FrameStats(120);
  private readonly targets = new Map<Object3D, string>();
  private readonly receivers = new Set<Mesh>();
  private readonly providers = new Set<RaycastProvider>();
  private readonly rayProviders = new Set<RayProvider>();
  private readonly boundsProviders = new Set<() => Box3 | null>();
  /**
   * The providers of `boundsProviders` that widen the camera's reach beside a model too
   * (panorama markers): read as reach extents in `applyDistanceCap`, beside `reach`.
   */
  private readonly alwaysBounds = new Set<() => Box3 | null>();
  /** The providers of `boundsProviders` that frame like a model (point clouds), model or not. */
  private readonly solidBounds = new Set<() => Box3 | null>();
  /** The part of a `boundsProviders` entry within FAR_M of the origin, where it says. */
  private readonly nearBounds = new Map<() => Box3 | null, () => Box3 | null>();
  /** Extents the camera must be able to back off to see (`setReach`), by key. */
  private readonly reach = new Map<string, Box3>();
  /** The content's box as last framed (empty before content), for the camera's distance cap. */
  private readonly lastContent = new Box3();
  /** The distance cap is held out where the camera stood when a reach shrank. */
  private capHeld = false;
  private readonly frameCbs = new Set<(dtMs: number) => void>();
  private readonly holders = new Map<symbol, string>();
  private readonly stateCbs = new Set<() => void>();
  private readonly pickCbs = new Set<(e: PickEvent) => void>();
  private readonly hiddenCbs = new Set<(layerId: string) => void>();
  private readonly loadedCbs = new Set<(layerId: string) => void>();
  /** The hidden nodes applied to each loaded layer's handle (see `applyHidden`). */
  private readonly appliedHidden = new Map<string, Set<string>>();
  private readonly offHidden = onHiddenNodes((projectId, layerId) => {
    if (!this.disposed && projectId === this.projectId) this.applyHidden(layerId);
  });
  private readonly anchors = new WeakMap<Object3D, Vector3>();
  private readonly volumes = new WeakMap<Object3D, number>();
  private readonly nodeCache = new WeakMap<Object3D, Map<string, Object3D | null>>();
  private readonly groupNodes = new Map<string, Object3D[]>();
  private readonly warnedKinds = new Set<string>();
  private readonly t0 = performance.now();

  private sync: LayerSync | null = null;
  private project: OpenProject | null = null;
  private need = true;
  private raf = 0;
  private lastNow = 0;
  private width = 0;
  private height = 0;
  private flight: Flight | null = null;
  private autoFit = true;
  private shadowDirty = true;
  private pendingCamera: CameraRequest | null = null;
  private pendingSelection: Selection | null = null;
  private hoverRaf = 0;
  private hoverEvent: PointerEvent | null = null;
  private downAt: [number, number] | null = null;
  private readonly clickClaims = new Set<ClickClaim>();
  private perfHold: (() => void) | null = null;
  private lastRenderMs = 0;
  private gpuAt = -Infinity;
  private gpuBytes = 0;
  private lost = false;
  private _quality: StageQuality = { ...engineConfig().quality };
  private disposed = false;
  private contentCentre = new Vector3();
  private _tool: StageTool = 'select';
  private _section: SectionState = { ...DEFAULT_SECTION };
  private indoor = false;
  private inspectionView: InspectionView | null = null;
  private inspectionY: number | null = null;
  private normalMinDistance = 0.05;
  /**
   * The section as it is drawn while the programs of a newer one are made: the planes and the
   * on/off state from before the switch. Null when what is drawn is `_section`.
   */
  private sectionDrawn: { planes: Plane[]; enabled: boolean } | null = null;
  private sectionSwitch = 0;
  private _labelMode: LabelMode = 'key';
  private keepOut: (() => Iterable<ClientRectLike>) | null = null;
  private envSettings: EnvironmentSettings = {
    mode: 'studio',
    timeMs: Date.UTC(2023, 5, 21, 9),
    water: true,
    waterLevel: null,
  };
  private location: SiteLocation | null = null;
  private sunPos = {
    azimuthDeg: 135,
    elevationDeg: 45,
    direction: [0, 0, 0] as [number, number, number],
  };
  private dataWaterLevel: number | null = null;
  private maskDirty = false;
  /**
   * Warm-ups the frames wait for (`warmFirst`, `warmContent`): the programs of what the frame
   * would draw are being made, and drawing now would make them in the frame, blocking the window.
   * The first frame waits from the start, until the stage's own scene is made.
   */
  private warming = 1;
  /** Content came, went or changed visibility: what is drawn may need new programs. */
  private contentDirty = false;
  /** A frame has been drawn (the first one waits for its programs, `warmFirst`). */
  private drawnOnce = false;

  constructor(private readonly opts: StageOptions) {
    this.getAdapter = opts.getAdapter ?? registryAdapter;
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, {
      display: 'block',
      width: '100%',
      height: '100%',
      outline: 'none',
      touchAction: 'none',
    });
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', '3D scene');
    // the stage's own box: the canvas, its overlay and what layers hang on the canvas's parent
    // (photo markers) move together when a parked stage shows in another view (`resume`)
    this.host = document.createElement('div');
    this.host.className = 'aio-stage-host';
    Object.assign(this.host.style, { position: 'absolute', inset: '0' });
    this.host.appendChild(this.canvas);
    opts.container.prepend(this.host);

    const r = (opts.createRenderer ?? createDefaultRenderer)(this.canvas);
    r.outputColorSpace = SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.localClippingEnabled = true;
    this.renderer = r;
    this.warmup = new ProgramWarmup(r);

    this.camera.position.set(60, 45, 60);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controlsRoot = this.canvas.getRootNode();
    this.controls.enableDamping = true;
    this.controls.dampingFactor = DAMPING;
    this.controls.maxPolarAngle = MAX_POLAR;
    this.controls.addEventListener('change', () => {
      this.need = true;
      if (this.capHeld) this.relaxCap();
    });
    this.controls.addEventListener('start', () => {
      this.flight = null;
      this.autoFit = false;
    });

    this.env = new Environment(this.scene, r, (object, camera, scene) =>
      this.warmup.compile(object, camera, scene),
    );
    this.env.setQuality(this.envQuality());
    this.applyEnvironment();
    // perf counters cover a whole frame; renderNow resets them
    if (r.info as Partial<WebGLRenderer['info']> | undefined) r.info.autoReset = false;
    this.highlight = new Highlighter(this.clippingPlanes);
    this.scene.add(this.highlight.group);
    this.overlay = new Overlay(this.host, {
      onCalloutClick: (id) => {
        const group = this.groupNodes.get(id);
        if (group) {
          this.frameNodes(group);
          return;
        }
        const hit = this.findNode(id);
        if (hit) opts.store.getState().select({ kind: 'asset', id, layer: hit.layerId });
      },
      onCompassClick: () => {
        this.setViewPreset('top');
      },
      requestRender: () => {
        this.requestRender();
      },
    });

    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    window.addEventListener('keydown', this.onKey);

    this.ro = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect;
      if (box) this.resize(box.width, box.height);
    });
    this.ro.observe(opts.container);
    const rect = opts.container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) this.resize(rect.width, rect.height);

    const state = opts.store.getState();
    this.openProject(state.project);
    this.applySelection(state.selection);
    if (state.camera) this.handleCamera(state.camera);
    this.unsubscribe = opts.store.subscribe(this.onStore);

    this.warmFirst();
    this.raf = requestAnimationFrame(this.loop);
  }

  /**
   * The first frame waits for the programs of the stage's own scene: the light maps first (the
   * materials they light are made for them), then the backdrop, the ground and whatever has
   * loaded. Made ahead, the driver compiles them on its own threads (about 1.5 s of a frozen
   * window at the first open of a project otherwise); the view stays empty meanwhile.
   */
  private warmFirst(): void {
    const scene = () =>
      this.disposed
        ? null
        : this.warmup.compile(drawnObjects(this.scene, this.camera), this.camera, this.scene);
    const env = this.env.prepare();
    this.contentDirty = false;
    const first = env ? env.then(() => scene() ?? undefined) : scene();
    if (!first) this.warmed();
    else void first.then(this.warmed);
  }

  private readonly warmed = () => {
    this.warming--;
    this.need = true;
  };

  /** The receivers' material versions as the last frame was drawn (`receiversChanged`). */
  private readonly drawnVersions = new WeakMap<Material, number>();

  private receiverMaterials(): Material[] {
    const out: Material[] = [];
    for (const mesh of this.receivers)
      if (Array.isArray(mesh.material)) out.push(...mesh.material);
      else out.push(mesh.material);
    return out;
  }

  /** A receiver's material was changed since the last frame: it may need another program. */
  private receiversChanged(): boolean {
    for (const m of this.receiverMaterials())
      if (this.drawnVersions.get(m) !== m.version) return true;
    return false;
  }

  private noteReceivers(): void {
    for (const m of this.receiverMaterials()) this.drawnVersions.set(m, m.version);
  }

  /** Make the programs of content that came or showed before a frame draws it (`warming`). */
  private warmContent(): void {
    this.contentDirty = false;
    const ready = this.warmup.compile(
      drawnObjects(this.scene, this.camera),
      this.camera,
      this.scene,
    );
    if (!ready) return;
    this.warming++;
    void ready.then(this.warmed);
  }

  /* ----------------------------------------------------------------------- SceneHandle */

  get projectId(): string {
    return this.project?.id ?? '';
  }

  requestRender(): void {
    this.need = true;
  }

  onFrame(cb: (dtMs: number) => void): () => void {
    this.frameCbs.add(cb);
    return () => {
      this.frameCbs.delete(cb);
    };
  }

  holdContinuous(reason: string): () => void {
    const token = Symbol(reason);
    this.holders.set(token, reason);
    return () => {
      this.holders.delete(token);
      this.need = true;
    };
  }

  projectionReceivers(): readonly Mesh[] {
    const out = [...this.receivers].filter((m) => visibleChain(m));
    if (this.env.ground.visible) out.push(this.env.ground);
    return out;
  }

  addRaycastTarget(object: Object3D, layerId: string): () => void {
    this.targets.set(object, layerId);
    this.contentChanged();
    return () => {
      this.targets.delete(object);
      if (this.highlight.selected && this.isUnder(this.highlight.selected, object))
        this.setHighlight('select', null);
      if (this.highlight.hovered && this.isUnder(this.highlight.hovered, object))
        this.setHighlight('hover', null);
      this.contentChanged();
    };
  }

  addContentBounds(
    bounds: () => Box3 | null,
    opts?: { always?: boolean; solid?: boolean; near?: () => Box3 | null },
  ): () => void {
    this.boundsProviders.add(bounds);
    if (opts?.always) this.alwaysBounds.add(bounds);
    if (opts?.solid) this.solidBounds.add(bounds);
    if (opts?.near) this.nearBounds.set(bounds, opts.near);
    this.contentChanged();
    return () => {
      this.alwaysBounds.delete(bounds);
      this.solidBounds.delete(bounds);
      this.nearBounds.delete(bounds);
      if (this.boundsProviders.delete(bounds) && !this.disposed) this.contentChanged();
    };
  }

  setReach(key: string, box: Box3 | null): void {
    if (box && !box.isEmpty()) this.reach.set(key, box.clone());
    else if (!this.reach.delete(key)) return;
    if (this.disposed) return;
    this.applyDistanceCap(true);
    this.need = true;
  }

  /**
   * How far the camera may back off: 25 times the radius of the content, widened to cover what
   * `setReach` added (a long walk next to a small model) and the `always` content bounds
   * (panorama markers far from a small model), so it can all be brought into view. The one
   * place the reach is turned into the distance cap, the fog's reach and the far plane;
   * lighting, shadows, the ground, Home and auto-fit keep the plain content box.
   */
  private applyDistanceCap(hold = false): void {
    if (this.lastContent.isEmpty()) return;
    const radius = this.lastContent.getSize(new Vector3()).length() / 2;
    // the reach is measured from the content's centre, where the orbit target sits; four times
    // its farthest corner keeps all of it in a 30 degree view with room to spare
    let far = 0;
    for (const b of this.reach.values()) far = Math.max(far, farthestCorner(b, this.contentCentre));
    for (const bounds of this.alwaysBounds) {
      const b = bounds();
      if (b && !b.isEmpty()) far = Math.max(far, farthestCorner(b, this.contentCentre));
    }
    // the far plane reaches it from wherever the camera stands near the content
    this.env.setCameraReach(far);
    let cap = Math.max(radius * 25, far * 4);
    // a reach that shrinks (a walk saved or cancelled) does not pull a camera backed off to see
    // it inward at once: the cap stays where the camera is, and tightens as it comes back in
    const d = this.camera.position.distanceTo(this.controls.target);
    this.capHeld = hold && d > cap;
    if (this.capHeld) cap = d;
    this.controls.maxDistance = cap;
    // the fog stays clear of what the camera may reach: the far side of the reach from the
    // farthest the camera may stand (none: the content's own fog)
    this.env.setFogReach(cap > radius * 25 ? cap + Math.max(far, radius) : 0);
  }

  /** A held cap follows the camera in, and lets go once it is back inside the normal cap. */
  private relaxCap(): void {
    const d = this.camera.position.distanceTo(this.controls.target);
    if (d < this.controls.maxDistance) this.controls.maxDistance = d;
    this.applyDistanceCap(true);
  }

  addProjectionReceiver(mesh: Mesh): () => void {
    this.receivers.add(mesh);
    this.applySectionSide(mesh, this._section.enabled);
    return () => {
      this.receivers.delete(mesh);
    };
  }

  compileAhead(object: Object3D): Promise<void> {
    return this.warmup.compile(object, this.camera, this.scene) ?? Promise.resolve();
  }

  /** Objects and section switches waiting for their shader programs (0 when none). */
  get compiling(): number {
    return this.warmup.pending;
  }

  raycast(ndcX: number, ndcY: number): Intersection | null {
    let hit: Intersection | null = this.intersect(ndcX, ndcY)[0] ?? null;
    for (const provider of this.providers) {
      const h = provider(ndcX, ndcY);
      if (h && (!hit || h.distance < hit.distance)) hit = h;
    }
    if (hit) return hit;
    // the ground: a horizontal plane at y = 0
    this.raycaster.setFromCamera(this.ndc.set(ndcX, ndcY), this.camera);
    return this.groundHit();
  }

  raycastRay(origin: Vector3, dir: Vector3, opts: RayOptions = {}): Intersection | null {
    this.raycaster.set(origin, dir.clone().normalize());
    this.raycaster.layers.mask = 1 | (1 << PICK_LAYER);
    const hits: Intersection[] = [];
    for (const [root, layerId] of this.targets) {
      if (opts.layer !== undefined && layerId !== opts.layer) continue;
      if (!visibleChain(root)) continue;
      this.raycaster.intersectObject(root, true, hits);
    }
    let hit: Intersection | null =
      hits.filter((h) => visibleChain(h.object)).sort((a, b) => a.distance - b.distance)[0] ?? null;
    if (opts.layer === undefined) return hit ?? this.groundHit();
    const o = this.raycaster.ray.origin.clone();
    const d = this.raycaster.ray.direction.clone();
    for (const p of this.rayProviders) {
      if (!p.layers().includes(opts.layer)) continue;
      const h = p.cast(o, d, opts.layer, opts);
      if (h && (!hit || h.distance < hit.distance)) hit = h;
    }
    return hit;
  }

  addRaycastProvider(provider: RaycastProvider): () => void {
    this.providers.add(provider);
    return () => {
      this.providers.delete(provider);
    };
  }

  addRayProvider(provider: RayProvider): () => void {
    this.rayProviders.add(provider);
    return () => {
      this.rayProviders.delete(provider);
    };
  }

  rayLayers(): ReadonlySet<string> {
    const out = new Set<string>();
    for (const [root, id] of this.targets) if (visibleChain(root)) out.add(id);
    for (const p of this.rayProviders) for (const id of p.layers()) out.add(id);
    return out;
  }

  /** The current raycaster ray against the ground plane y = 0. */
  private groundHit(): Intersection | null {
    const p = this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    if (!p) return null;
    return { distance: this.raycaster.ray.origin.distanceTo(p), point: p, object: this.env.ground };
  }

  /* ----------------------------------------------------------------------- EngineStage */

  get tool(): StageTool {
    return this._tool;
  }

  claimClicks(
    handler: (e: PointerEvent) => boolean,
    opts?: { depth: (e: PointerEvent) => number | null },
  ): () => void {
    const claim: ClickClaim = { handler, ...(opts ? { depth: opts.depth } : {}) };
    this.clickClaims.add(claim);
    return () => {
      this.clickClaims.delete(claim);
    };
  }

  /** The claims without a depth in their order, then the claims hit along the ray, nearest first. */
  private claimClick(e: PointerEvent): boolean {
    const hit: { d: number; claim: ClickClaim }[] = [];
    for (const claim of this.clickClaims) {
      if (!claim.depth) {
        if (claim.handler(e)) return true;
        continue;
      }
      const d = claim.depth(e);
      if (d !== null) hit.push({ d, claim });
    }
    hit.sort((a, b) => a.d - b.d);
    return hit.some(({ claim }) => claim.handler(e));
  }

  setTool(tool: StageTool): void {
    if (tool === this._tool) return;
    this._tool = tool;
    if (tool === 'section' && !this._section.enabled) this.setSection({ enabled: true });
    this.canvas.style.cursor = tool === 'pcselect' ? 'crosshair' : '';
    this.emitState();
  }

  get section(): SectionState {
    return this._section;
  }

  setSection(patch: Partial<SectionState>): void {
    const wasEnabled = this._section.enabled;
    const switched = patch.enabled !== undefined && patch.enabled !== wasEnabled;
    const before = switched ? this.clippingPlanes.map((p) => p.clone()) : [];
    this._section = { ...this._section, ...patch };
    applySection(this.clippingPlanes, this._section, this.contentCentre);
    if (switched) {
      for (const m of this.receivers) this.applySectionSide(m, this._section.enabled);
      this.compileSection(before, wasEnabled);
    }
    this.shadowDirty = true;
    this.need = true;
    this.emitState();
  }

  /**
   * Switching the section on or off changes the number of clipping planes, and with it the
   * shader program of every material that takes them. The new programs are made ahead of the
   * frame; until they are in, the view is drawn with the section it had (`sectionDrawn`).
   */
  private compileSection(planes: Plane[], enabled: boolean): void {
    const turn = ++this.sectionSwitch;
    // still waiting for an earlier switch: what is on screen is the section from before that one
    const drawn = this.sectionDrawn ?? { planes, enabled };
    const ready = this.warmup.compile(
      drawnObjects(this.scene, this.camera),
      this.camera,
      this.scene,
    );
    this.sectionDrawn = ready ? drawn : null;
    void ready?.then(() => {
      if (turn !== this.sectionSwitch || this.disposed) return;
      this.sectionDrawn = null;
      this.shadowDirty = true;
      this.need = true;
    });
  }

  /** Put a section in the shared clipping planes and the receivers' sides; answers the planes. */
  private swapSection(planes: readonly Plane[], enabled: boolean): Plane[] {
    const was = this.clippingPlanes.splice(0, this.clippingPlanes.length, ...planes);
    for (const m of this.receivers) this.applySectionSide(m, enabled);
    return was;
  }

  sectionOrigin(): Vector3 {
    return this.contentCentre.clone();
  }

  setPerfOverlay(on: boolean): void {
    if (on === (this.perfHold !== null)) return;
    if (on) {
      this.stats.reset();
      this.gpuAt = -Infinity;
      this.perfHold = this.holdContinuous('perf overlay');
      this.overlay.setPerf(formatPerf(this.perfStats()));
    } else {
      this.perfHold?.();
      this.perfHold = null;
      this.overlay.setPerf(null);
    }
  }

  onStateChange(cb: () => void): () => void {
    this.stateCbs.add(cb);
    return () => {
      this.stateCbs.delete(cb);
    };
  }

  /* ----------------------------------------------------------------------- components */

  get hovered(): PickInfo | null {
    return this.pickInfo(this.highlight.hovered);
  }

  get selected(): PickInfo | null {
    return this.pickInfo(this.highlight.selected);
  }

  onPick(cb: (e: PickEvent) => void): () => void {
    this.pickCbs.add(cb);
    return () => {
      this.pickCbs.delete(cb);
    };
  }

  pickAt(ndcX: number, ndcY: number): PickInfo | null {
    const hit = this.pick(ndcX, ndcY);
    return hit ? this.pickInfo(hit.node) : null;
  }

  setNodeVisible(layerId: string, node: string, visible: boolean): boolean {
    const handle = this.sync?.handle(layerId);
    if (!handle?.setNodeVisible) return false;
    let found = false;
    for (const [root, lid] of this.targets)
      if (lid === layerId && nodeById(root, node)) found = true;
    if (!found) return false;
    // the shared record: every stage showing the layer applies it (applyHidden)
    setNodeHidden(this.projectId, layerId, node, !visible);
    return true;
  }

  hiddenNodes(layerId: string): string[] {
    return [...hiddenNodesOf(this.projectId, layerId)];
  }

  onHiddenNodes(cb: (layerId: string) => void): () => void {
    this.hiddenCbs.add(cb);
    return () => {
      this.hiddenCbs.delete(cb);
    };
  }

  onLayerLoaded(cb: (layerId: string) => void): () => void {
    this.loadedCbs.add(cb);
    return () => {
      this.loadedCbs.delete(cb);
    };
  }

  components(layerId: string): ComponentInfo[] {
    return this.sync?.handle(layerId)?.components?.() ?? [];
  }

  layerLoaded(layerId: string): boolean {
    return this.sync?.handle(layerId) !== undefined;
  }

  /**
   * Bring a layer's drawn nodes in line with the hidden record: hide what it lists, show again
   * what it no longer lists. A layer loaded again starts from nothing applied.
   */
  private applyHidden(layerId: string, handle = this.sync?.handle(layerId)) {
    if (!handle?.setNodeVisible) return;
    const want = hiddenNodesOf(this.projectId, layerId);
    const done = this.appliedHidden.get(layerId) ?? new Set<string>();
    let changed = false;
    for (const id of done)
      if (!want.has(id)) {
        handle.setNodeVisible(id, true);
        changed = true;
      }
    for (const id of want)
      if (!done.has(id)) {
        handle.setNodeVisible(id, false);
        changed = true;
      }
    this.appliedHidden.set(layerId, new Set(want));
    if (!changed) return;
    this.refreshHighlight();
    this.shadowDirty = true;
    for (const cb of this.hiddenCbs) cb(layerId);
  }

  /**
   * A layer showed or hid part of its content (a component): the hover and selection overlays
   * follow, so a hidden component is not drawn by its highlight either.
   */
  refreshHighlight(): void {
    if (this.disposed) return;
    this.highlight.refresh();
    this.rebuildCallouts();
    this.need = true;
  }

  /** The selection id, layer and component record of a node, or null. */
  private pickInfo(node: Object3D | null): PickInfo | null {
    if (!node) return null;
    const owner = this.rootOf(node);
    if (!owner) return null;
    const component = componentOf(node);
    return component
      ? { node: nodeId(node), layerId: owner[1], component }
      : { node: nodeId(node), layerId: owner[1] };
  }

  /** Highlight a node and tell the listeners; true when something changed. */
  private setHighlight(mode: 'hover' | 'select', node: Object3D | null): boolean {
    if (!this.highlight.set(mode, node)) return false;
    const pick = this.pickInfo(node);
    for (const cb of this.pickCbs) cb({ kind: mode, pick });
    return true;
  }

  get labelMode(): LabelMode {
    return this._labelMode;
  }

  setLabelMode(mode: LabelMode): void {
    if (mode === this._labelMode) return;
    this._labelMode = mode;
    this.rebuildCallouts();
    this.need = true;
    this.emitState();
  }

  setLabelKeepOut(provider: (() => Iterable<ClientRectLike>) | null): void {
    this.keepOut = provider;
    this.overlay.setKeepOut(provider);
    this.need = true;
  }

  uiKeepOut(): ClientRectLike[] {
    return this.keepOut ? [...this.keepOut()] : [];
  }

  addLabelObstacles(provider: () => Iterable<Vector3>): () => void {
    const off = this.overlay.addObstacles(provider);
    this.need = true;
    return () => {
      off();
      this.need = true;
    };
  }

  saveView(): SavedView {
    const p = this.camera.position;
    const t = this.controls.target;
    return { position: [p.x, p.y, p.z], target: [t.x, t.y, t.z] };
  }

  restoreView(view: SavedView, animate = false): void {
    this.flight = null;
    this.autoFit = false;
    if (animate) {
      this.fly({
        position: new Vector3().fromArray(view.position),
        target: new Vector3().fromArray(view.target),
      });
      return;
    }
    this.camera.position.fromArray(view.position);
    this.controls.target.fromArray(view.target);
    this.allowPose(this.camera.position, this.controls.target);
    this.controls.update();
    this.need = true;
  }

  get indoorNavigation(): boolean {
    return this.indoor;
  }

  get inspectionHeight(): number | null {
    return this.inspectionY;
  }

  get inspection(): InspectionView | null {
    return this.inspectionView;
  }

  setIndoorNavigation(enabled: boolean): void {
    if (this.indoor === enabled) return;
    this.indoor = enabled;
    this.overlay.setLocalCompass(enabled);
    this.controls.maxPolarAngle = enabled ? Math.PI : MAX_POLAR;
    this.need = true;
    // Clearing an inspection already notifies the comparison view.
    if (!enabled && this.inspectionView) this.setInspection(null);
    else this.emitState();
  }

  setInspection(view: InspectionView | null, height: number | null = null): void {
    if (view === this.inspectionView && height === this.inspectionY) return;
    this.inspectionView = view;
    this.inspectionY = height;
    this.controls.minDistance = view ? 0.05 : this.normalMinDistance;
    this.need = true;
    this.emitState();
  }

  /** Manual Home clears a cut so the entire room is visible in one action. */
  private roomOverview(): void {
    this.setInspection(null);
    if (!this.indoor || !this._section.enabled) return;
    if (this._tool === 'section') this.setTool('select');
    this.setSection({ enabled: false });
  }

  setViewPreset(preset: ViewPreset | 'home'): void {
    if (preset === 'home') this.roomOverview();
    else this.setInspection(null);
    const sphere = this.contentSphere();
    if (!sphere) return;
    const pose = poseForPreset(
      preset === 'home' ? 'iso' : preset,
      sphere,
      this.camera.fov,
      this.aspect,
      preset === 'home' || preset === 'iso' ? HOME_MARGIN : undefined,
    );
    this.autoFit = false;
    this.fly(pose);
  }

  /* ----------------------------------------------------------------------- loop */

  private get aspect() {
    return this.width > 0 && this.height > 0 ? this.width / this.height : 1;
  }

  private readonly loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = this.lastNow ? now - this.lastNow : 16;
    this.lastNow = now;
    if (this.flight) this.stepFlight(now);
    this.controls.dampingFactor = dampingFor(dt);
    if (this.controls.update()) this.need = true;
    // animated water and a pending sky light map draw at their own idle rate
    if (this.env.wantsFrame(now)) this.need = true;
    if (!this.need && this.holders.size === 0) return;
    // A software renderer is catching up before new shader programs are used: a frame sent now
    // would only queue in front of them (programWarmup.ts). The frame is drawn when it has.
    if (this.warmup.holdsFrames) return;
    this.need = false;
    this.renderNow(dt, now);
  };

  /** Render immediately (also used by resize so the canvas is never left blank). */
  renderNow(dtMs = 0, now = performance.now()): void {
    if (this.disposed || this.parkedAt || this.width < 1 || this.height < 1) return;
    // The programs of what would be drawn are being made: the last frame stays meanwhile. Before
    // the first frame there is none to stay in step with: the frame callbacks run, so what places
    // itself through the camera (measurement labels, markers) follows it while the content is
    // framed and is in place for that frame, as when the first frame drew at once. Else a label
    // placed before the framing stays where the camera stood until the programs are made.
    if (this.warming > 0) {
      if (!this.drawnOnce) for (const cb of this.frameCbs) cb(dtMs);
      return;
    }
    for (const cb of this.frameCbs) cb(dtMs);
    // a receiver's material asks for another program (the video projector's patch), or content
    // came: its programs are made before a frame draws it (not while a section switch waits)
    if (!this.contentDirty && !this.sectionDrawn && this.receiversChanged())
      this.contentDirty = true;
    if (this.contentDirty) {
      this.warmContent();
      if (this.warming > 0) return;
    }
    const t = performance.now();
    if (this.maskDirty) this.buildLandMask();
    if (this.env.update(this.camera, this.controls.target, (t - this.t0) / 1000, now))
      this.shadowDirty = true;
    if (this.shadowDirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
    }
    // one frame's counters across every render call (the point-cloud EDL pass renders inside)
    const info = this.renderer.info as Partial<WebGLRenderer['info']>;
    info.reset?.();
    // the section on screen, while the programs of the one asked for are made
    const drawn = this.sectionDrawn;
    const asked = drawn ? this.swapSection(drawn.planes, drawn.enabled) : null;
    try {
      this.renderer.render(this.scene, this.camera);
    } finally {
      if (asked) this.swapSection(asked, this._section.enabled);
    }
    this.drawnOnce = true;
    this.noteReceivers();
    this.lastRenderMs = performance.now() - t;
    this.overlay.update(
      this.camera,
      this.width,
      this.height,
      headingDeg(this.camera.position, this.controls.target),
    );
    if (this.perfHold) {
      this.stats.tick(now);
      if (now - this.gpuAt > 500) {
        this.gpuAt = now;
        this.gpuBytes = estimateGpuBytes([this.scene]) + this.targetBytes();
      }
      this.overlay.setPerf(formatPerf(this.perfStats()));
    }
  }

  /**
   * Estimated GPU memory now (geometry, textures, render targets), bytes. Walks the scene, so
   * callers poll it every few seconds, not every frame.
   */
  memoryEstimate(): number {
    return estimateGpuBytes([this.scene]) + this.targetBytes();
  }

  /** True while the stage is parked (`park`). */
  get parked(): boolean {
    return this.parkedAt !== null;
  }

  /**
   * Keep the stage for later while another screen shows (its view unmounted): its canvas and
   * overlay leave the page, nothing is drawn, no key or pointer reaches it and it stops following
   * the workspace. Its renderer, programs, light maps and loaded layers stay, so `resume` shows
   * it again without building any of them anew (about 300 ms of blocked window per return).
   */
  park(): void {
    if (this.disposed || this.parkedAt) return;
    this.parkedAt = this.opts.store.getState();
    this.unsubscribe();
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.hoverRaf) cancelAnimationFrame(this.hoverRaf);
    this.hoverRaf = 0;
    this.hoverEvent = null;
    this.downAt = null;
    this.ro.disconnect();
    window.removeEventListener('keydown', this.onKey);
    // the pointer left with the screen
    if (this.setHighlight('hover', null)) this.rebuildCallouts();
    this.canvas.style.cursor = '';
    this.host.remove();
  }

  /**
   * Show a parked stage in `container`: what changed in the workspace meanwhile (a selection, a
   * camera request, layers shown or hidden, an edited manifest) is applied, then it draws.
   */
  resume(container: HTMLElement): void {
    const was = this.parkedAt;
    if (this.disposed || !was) return;
    this.parkedAt = null;
    container.prepend(this.host);
    window.addEventListener('keydown', this.onKey);
    this.ro.observe(container);
    const rect = container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) this.resize(rect.width, rect.height);
    this.unsubscribe = this.opts.store.subscribe(this.onStore);
    this.onStore(this.opts.store.getState(), was);
    this.need = true;
    this.lastNow = 0;
    this.raf = requestAnimationFrame(this.loop);
  }

  /** True between a lost WebGL context and its restore (nothing draws meanwhile). */
  get contextLost(): boolean {
    return this.lost;
  }

  // three.js keeps the context restorable (it prevents the default) and re-uploads every
  // buffer and texture from its CPU copy on restore; the stage redraws its derived targets.
  private readonly onContextLost = () => {
    if (this.disposed) return;
    this.lost = true;
    this.warmup.contextLost();
    // nothing is drawn until the context is back: the last frame's counters must not stand in for
    // the first restored frame (which, on a software GPU, may take tens of seconds)
    (this.renderer.info as Partial<WebGLRenderer['info']>).reset?.();
    engineConfig().onGpuEvent?.({ type: 'context-lost' });
  };

  private readonly onContextRestored = () => {
    if (this.disposed) return;
    this.lost = false;
    this.shadowDirty = true;
    if (this.env.waterY !== null) this.maskDirty = true;
    this.need = true;
    engineConfig().onGpuEvent?.({ type: 'context-restored' });
  };

  /** Frame statistics while the perf HUD is on (Ctrl+Shift+F); zeros otherwise. */
  perfStats(): PerfStats {
    const r = (this.renderer.info as Partial<WebGLRenderer['info']>).render;
    return {
      fps: this.stats.fps(),
      p50: this.stats.percentileMs(50),
      p95: this.stats.percentileMs(95),
      frames: this.stats.count(),
      points: r?.points ?? 0,
      calls: r?.calls ?? 0,
      triangles: r?.triangles ?? 0,
      gpuBytes: this.gpuBytes,
      cpuMs: this.lastRenderMs,
    };
  }

  /** Drawing buffer (colour, depth, 4x MSAA where on) and the sun's shadow map, bytes. */
  private targetBytes(): number {
    const pr = this.renderer.getPixelRatio();
    const px = this.width * pr * this.height * pr;
    const shadow = this.env.shadowMapSize ** 2 * 4;
    const attrs = (this.renderer as Partial<WebGLRenderer>).getContext?.().getContextAttributes();
    const msaa = attrs?.antialias === false ? 1 : 5;
    return px * 8 * msaa + shadow;
  }

  get quality(): StageQuality {
    return { ...this._quality };
  }

  /** Pixel ratio cap and shadow map size (the graphics quality preset). */
  setQuality(q: Partial<StageQuality>): void {
    this._quality = { ...this._quality, ...q };
    const pr = Math.min(window.devicePixelRatio || 1, this._quality.maxPixelRatio);
    if (pr !== this.renderer.getPixelRatio() || q.maxPixelRatio !== undefined) {
      this.renderer.setPixelRatio(pr);
      if (this.width > 0 && this.height > 0) this.resize(this.width, this.height);
    }
    if (this.env.setQuality(this.envQuality())) this.shadowDirty = true;
    this.need = true;
  }

  private envQuality() {
    const q = this._quality;
    return {
      shadowMapSize: q.shadowMapSize,
      shadowSoftness: q.shadowSoftness,
      water: q.water,
      waterFps: q.waterFps,
      maskSize: q.water === 'full' ? 2048 : 1024,
    };
  }

  /* ----------------------------------------------------------------------- environment */

  get environment(): EnvironmentInfo {
    const d = this.env.lightDirection;
    return {
      ...this.envSettings,
      location: this.location,
      sun: { ...this.sunPos, direction: [...this.sunPos.direction] },
      lightDirection: [d.x, d.y, d.z],
      dataWaterLevel: this.dataWaterLevel,
      waterShown: this.env.waterY !== null,
      night: this.env.daylight?.night ?? 0,
    };
  }

  /**
   * Draw the plain ground's opaque surface, or only its grid: the app turns the surface off while
   * a space with its own frame is on screen, whose rooms lie below the take-off at y = 0.
   */
  setGroundSurface(on: boolean): void {
    this.env.setGroundSurface(on);
    this.requestRender();
  }

  setEnvironment(patch: Partial<EnvironmentSettings>): void {
    const next = { ...this.envSettings };
    if (patch.mode === 'sky' || patch.mode === 'studio') next.mode = patch.mode;
    if (patch.timeMs !== undefined && Number.isFinite(patch.timeMs)) next.timeMs = patch.timeMs;
    if (patch.water !== undefined) next.water = patch.water;
    if (patch.waterLevel !== undefined)
      next.waterLevel =
        patch.waterLevel !== null && Number.isFinite(patch.waterLevel) ? patch.waterLevel : null;
    this.envSettings = next;
    this.applyEnvironment();
    this.emitState();
  }

  /** Sun from the project's location and time; backdrop; water. */
  private applyEnvironment() {
    const s = this.envSettings;
    this.env.setMode(s.mode);
    const loc = this.location;
    const pos = loc
      ? solarPosition(s.timeMs, loc.lat, loc.lon)
      : { azimuthDeg: 135, elevationDeg: 45 };
    const dir = skyDirection(pos.azimuthDeg, pos.elevationDeg, loc?.convergenceDeg ?? 0);
    this.sunPos = { ...pos, direction: dir };
    this.env.setSun(new Vector3(...dir), pos.elevationDeg);
    this.applyWater();
    this.shadowDirty = true;
    this.need = true;
  }

  private applyWater() {
    const s = this.envSettings;
    const level = s.waterLevel ?? this.dataWaterLevel;
    const show = s.water && level !== null;
    const before = this.env.waterY;
    this.env.setWater(show ? level : null);
    if (!show) this.env.setMaskOn(false);
    else if (before !== level) this.maskDirty = true;
    this.need = true;
  }

  /**
   * Cut the photographed sea out of the ground imagery: a top-down mask of the land meshes
   * (the plant model) above the water, over the extent of the visible rasters.
   */
  private buildLandMask() {
    this.maskDirty = false;
    const level = this.env.waterY;
    if (level === null) return;
    const rasters = new Box3();
    const land = new Box3();
    const tmp = new Box3();
    for (const [root] of this.targets) {
      if (!visibleChain(root)) continue;
      if (root.userData.aioRaster === true) rasters.union(tmp.setFromObject(root));
      else if (root.userData.aioLandMask === true) land.union(tmp.setFromObject(root));
    }
    if (rasters.isEmpty()) {
      this.env.setMaskOn(false);
      return;
    }
    // The photo is flat at the raster height: it stands for ground near that height only. Slopes
    // below it (revetments, quay walls) are drawn by the model and the clouds, not the photo.
    const ok = this.env.renderLandMask(
      { minX: rasters.min.x, maxX: rasters.max.x, minZ: rasters.min.z, maxZ: rasters.max.z },
      Math.max(land.max.y, rasters.max.y, level) + 5,
      Math.max(level + 0.3, rasters.min.y - 1.5),
    );
    this.env.setMaskOn(ok);
  }

  /** Shared uniforms for ground imagery (raster adapter): daylight, shadows, land mask. */
  groundUniforms(): GroundUniforms {
    return this.env.groundUniforms;
  }

  private resize(w: number, h: number) {
    if (w < 1 || h < 1) return;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    this.highlight.setResolution(w * pr, h * pr);
    this.renderNow();
  }

  /* ----------------------------------------------------------------------- workspace */

  private readonly onStore = (s: Workspace, prev: Workspace) => {
    if (
      s.project !== prev.project &&
      s.project &&
      this.sync &&
      this.project?.id === s.project.id &&
      this.project.root === s.project.root &&
      sameOrigin(this.project.manifest.origin, s.project.manifest.origin)
    ) {
      // Same project, edited manifest (import, alignment): only changed layers reload. A moved
      // origin (a re-centre) opens it afresh: adapters read the origin when they create a layer.
      const kept = new Set(s.project.manifest.layers.map((l) => l.id));
      const gone = this.project.manifest.layers.filter((l) => !kept.has(l.id));
      const removed = gone.length > 0;
      // a layer that left the project takes its hidden components with it
      for (const l of gone) forgetHiddenNodes(s.project.id, l.id);
      this.project = s.project;
      this.sync.sync(s.project.manifest.layers, s.hidden);
      // removal is synchronous: the bounds now follow the layers that stay. The layer the camera
      // looked at may have gone (far photos deleted): frame the project again
      if (removed && this.strayed(this.contentBox())) this.flyToSite();
    } else if (s.project !== prev.project) this.openProject(s.project);
    else if (s.hidden !== prev.hidden && s.project) {
      this.sync?.sync(s.project.manifest.layers, s.hidden);
      // shown or hidden layers change the land mask and what casts shadows
      if (this.env.waterY !== null) this.maskDirty = true;
      this.shadowDirty = true;
      // a highlight on a hidden layer is not drawn either
      this.highlight.refresh();
    }
    if (s.selection !== prev.selection) this.applySelection(s.selection);
    if (s.camera && s.camera !== prev.camera) this.handleCamera(s.camera);
  };

  private openProject(project: OpenProject | null) {
    if (project === this.project && this.sync) return;
    this.sync?.dispose();
    this.sync = null;
    this.project = project;
    this.setInspection(null);
    this.appliedHidden.clear();
    this.setHighlight('select', null);
    this.setHighlight('hover', null);
    this.flight = null;
    this.autoFit = true;
    this.pendingCamera = null;
    this.pendingSelection = null;
    this.dataWaterLevel = null;
    this.location = project ? siteLocation(project.manifest) : null;
    if (project) this.envSettings = defaultEnvironment(project.manifest, Date.now());
    this.applyEnvironment();
    this.emitState();
    if (project) {
      const sync = new LayerSync({
        getAdapter: this.getAdapter,
        ctx: {
          url: (ref) => this.opts.resolveUrl(project.id, ref),
          scene: this,
          // the open manifest's: a saved line-up re-creates the layers of its date
          shiftOf: (layerId) => dateShiftOf((this.project ?? project).manifest, layerId),
        },
        onLoaded: (layer, handle) => {
          // a layer made again draws every node: hide again what the record hides
          this.appliedHidden.delete(layer.id);
          this.applyHidden(layer.id, handle);
          this.contentChanged();
          for (const cb of this.loadedCbs) cb(layer.id);
        },
        onError: (layer, e) => {
          console.error(`Layer "${layer.name}" could not be loaded`, e);
        },
        onMissing: (layer) => {
          // flight lines have no adapter: the app draws them in its own scene
          if (isDrawnElsewhere(layer.kind) || this.warnedKinds.has(layer.kind)) return;
          this.warnedKinds.add(layer.kind);
          console.warn(`No adapter for ${layer.kind} layers yet; "${layer.name}" is skipped`);
        },
      });
      this.sync = sync;
      sync.sync(project.manifest.layers, this.opts.store.getState().hidden);
    }
    this.contentChanged();
  }

  /**
   * For an adapter whose layer changed what it shows after it was made: a drawing's picture that
   * is fetched when the drawing is first shown (the raster adapter). The ground, the content
   * bounds and the shadows then follow, as when a layer loads.
   */
  contentUpdated(): void {
    if (!this.disposed) this.contentChanged();
  }

  /** Called when layers load, unload or change visibility. */
  private contentChanged() {
    this.contentDirty = true;
    const box = this.contentBox();
    const boundsChanged = !this.lastContent.equals(box);
    let terrain = false;
    for (const [root] of this.targets) {
      // ground imagery, and a drape that stands in for the ground (the street map), replace it
      if (
        (root.userData.aioRaster === true || root.userData.aioGround === true) &&
        visibleChain(root)
      )
        terrain = true;
      else
        root.traverse((o) => {
          if (!terrain && o.userData.type === 'terrain' && visibleChain(o)) terrain = true;
        });
    }
    this.env.setGroundVisible(!terrain);
    if (!box.isEmpty()) {
      const centre = box.getCenter(new Vector3());
      const radius = box.getSize(new Vector3()).length() / 2;
      this.contentCentre.copy(centre);
      this.env.setContentRadius(radius, centre);
      // shadows fall from the content onto the ground and the water below it
      const sb = box.clone();
      sb.min.y = Math.min(sb.min.y, 0, this.env.waterY ?? 0);
      this.env.setShadowBounds(sb);
      if (this.env.waterY !== null) this.maskDirty = true;
      this.zoomToSite(radius);
      this.lastContent.copy(box);
      this.applyDistanceCap();
      applySection(this.clippingPlanes, this._section, this.contentCentre);
      if (this.autoFit) {
        const pose = poseForPreset(
          'iso',
          { center: centre, radius },
          this.camera.fov,
          this.aspect,
          HOME_MARGIN,
        );
        this.camera.position.copy(pose.position);
        this.controls.target.copy(pose.target);
        this.controls.update();
      }
    }
    if (box.isEmpty()) this.lastContent.makeEmpty();
    if (boundsChanged) this.emitState();
    if (this.pendingSelection) this.applySelection(this.pendingSelection);
    if (this.pendingCamera) this.handleCamera(this.pendingCamera);
    this.rebuildCallouts();
    this.shadowDirty = true;
    this.need = true;
  }

  /** The visible models and clouds (without ground imagery or modelled terrain). */
  private solidBox(): Box3 {
    const box = new Box3();
    const tmp = new Box3();
    for (const [root] of this.targets) {
      if (!visibleChain(root)) continue;
      // ground imagery does not drive framing
      if (root.userData.aioRaster === true || root.userData.aioGround === true) continue;
      expandWithoutTerrain(root, box, tmp);
    }
    for (const bounds of this.solidBounds) {
      const b = bounds();
      if (b && !b.isEmpty()) box.union(b);
    }
    return box;
  }

  private contentBox(): Box3 {
    const box = this.solidBox();
    const tmp = new Box3();
    // no model or cloud yet: what the flights and photos cover (a video-first project)
    if (box.isEmpty()) {
      for (const bounds of this.boundsProviders) {
        if (this.solidBounds.has(bounds)) continue;
        const b = bounds();
        if (b && !b.isEmpty()) box.union(b);
      }
    }
    if (box.isEmpty()) {
      for (const [root] of this.targets)
        if (visibleChain(root) && root.userData.aioGround !== true)
          box.union(tmp.setFromObject(root));
    }
    return box;
  }

  contentBounds(): Box3 | null {
    const box = this.contentBox();
    return box.isEmpty() ? null : box;
  }

  siteBounds(): Box3 | null {
    const box = this.solidBox();
    if (!box.isEmpty()) return box;
    const centre = new Vector3();
    for (const bounds of this.boundsProviders) {
      const near = this.nearBounds.get(bounds);
      const b = near ? near() : bounds();
      if (!b || b.isEmpty()) continue;
      b.getCenter(centre);
      if (near || Math.hypot(centre.x, centre.z) <= FAR_M) box.union(b);
    }
    return box.isEmpty() ? null : box;
  }

  private contentSphere(): { center: Vector3; radius: number } | null {
    const box = this.contentBox();
    if (box.isEmpty()) return null;
    return {
      center: box.getCenter(new Vector3()),
      radius: box.getSize(new Vector3()).length() / 2,
    };
  }

  /** Water level of a modelled sea (local y), set by the mesh adapter; null when it goes. */
  setWaterLevel(level: number | null): void {
    if (level === this.dataWaterLevel) return;
    this.dataWaterLevel = level;
    this.applyWater();
    this.shadowDirty = true;
    this.emitState();
  }

  /** Redraw the shadow map on the next frame (content moved or changed visibility). */
  invalidateShadows(): void {
    this.shadowDirty = true;
    this.need = true;
  }

  private findNode(id: string, layerId?: string) {
    for (const [root, lid] of this.targets) {
      if (layerId && lid !== layerId) continue;
      // an engineering component by its id, any other node by its name
      const node = nodeById(root, id);
      if (node) return { node, root, layerId: lid };
    }
    return null;
  }

  private applySelection(sel: Selection | null) {
    if (this.inspectionView && (sel?.kind !== 'issue' || sel.id !== this.inspectionView.issueId)) {
      this.flight = null;
      this.setInspection(null);
    }
    this.pendingSelection = null;
    if (sel?.kind !== 'asset') {
      if (this.setHighlight('select', null)) this.rebuildCallouts();
      this.need = true;
      return;
    }
    const hit = this.findNode(sel.id, sel.layer);
    if (!hit) {
      this.pendingSelection = sel;
      this.setHighlight('select', null);
    } else this.setHighlight('select', hit.node);
    this.rebuildCallouts();
    this.need = true;
  }

  /**
   * The Centre on project view (`siteBounds`, else around the origin). Zooming closes in on the
   * site from there, however far the rest of the content reaches.
   */
  private siteFrame(): { pose: CameraPose; radius: number } {
    const box = this.siteBounds();
    const sphere = box
      ? { center: box.getCenter(new Vector3()), radius: box.getSize(new Vector3()).length() / 2 }
      : { center: new Vector3(), radius: SITE_DEFAULT_RADIUS };
    const pose = poseForPreset('iso', sphere, this.camera.fov, this.aspect, HOME_MARGIN);
    return { pose, radius: sphere.radius };
  }

  /** Let the orbit close in on a framed site of this radius. */
  private zoomToSite(radius: number) {
    this.normalMinDistance = Math.max(radius * 0.002, 0.05);
    this.controls.minDistance = this.inspectionView ? 0.05 : this.normalMinDistance;
  }

  /** Fly to the Centre on project view. */
  private flyToSite() {
    const { pose, radius } = this.siteFrame();
    this.zoomToSite(radius);
    this.autoFit = false;
    this.fly(pose);
  }

  /**
   * The orbit target lies more than twice their radius away from both the content and the site
   * bounds: the camera looks at empty ground (the layer it looked at went).
   */
  private strayed(content: Box3): boolean {
    const target = this.controls.target;
    const near = (box: Box3 | null) => {
      if (!box || box.isEmpty()) return false;
      const radius = Math.max(box.getSize(new Vector3()).length() / 2, SITE_DEFAULT_RADIUS);
      return box.distanceToPoint(target) <= 2 * radius;
    };
    return !near(content) && !near(this.siteBounds());
  }

  private handleCamera(req: CameraRequest) {
    const store = this.opts.store.getState();
    const current: CameraPose = { position: this.camera.position, target: this.controls.target };
    const t = req.target;
    if (t.kind === 'home' && !t.preserveSection) this.roomOverview();
    else if (t.kind === 'point' && t.inspection) this.setInspection(t.inspection, t.p[1]);
    else this.setInspection(null);
    let pose: CameraPose | null = null;
    if (t.kind === 'home') {
      const sphere = this.contentSphere();
      if (sphere) pose = poseForPreset('iso', sphere, this.camera.fov, this.aspect, HOME_MARGIN);
    } else if (t.kind === 'site') {
      if (this.siteBounds() || !this.sync || this.sync.pendingCount() === 0) {
        const site = this.siteFrame();
        pose = site.pose;
        this.zoomToSite(site.radius);
      }
    } else if (t.kind === 'point') {
      // A deliberately requested inspection position must never land behind a cut.
      if (
        t.inspection &&
        this.clippingPlanes.some((plane) => plane.distanceToPoint(new Vector3(...t.p)) < -1e-6)
      ) {
        this.setSection({ enabled: false });
        if (this._tool === 'section') this.setTool('select');
      }
      pose = poseForPoint(
        new Vector3(...t.p),
        current,
        t.distance,
        t.dir ? new Vector3(...t.dir) : undefined,
      );
    } else if (t.kind === 'box') {
      const box = new Box3(new Vector3(...t.min), new Vector3(...t.max));
      if (!box.isEmpty()) pose = frameBox(box, current, this.camera.fov, this.aspect);
    } else if (t.selection.kind === 'layer') {
      const box = layerBox(this.scene, t.selection.layer ?? t.selection.id);
      if (box) pose = frameBox(box, current, this.camera.fov, this.aspect);
    } else {
      const hit =
        t.selection.kind === 'asset' ? this.findNode(t.selection.id, t.selection.layer) : null;
      if (hit)
        pose = frameBox(new Box3().setFromObject(hit.node), current, this.camera.fov, this.aspect);
    }
    if (!pose) {
      // wait for layers still loading; give up when nothing is pending
      this.pendingCamera = this.sync && this.sync.pendingCount() > 0 ? req : null;
      if (!this.pendingCamera) store.consumeCamera(req.seq);
      return;
    }
    this.pendingCamera = null;
    this.autoFit = false;
    this.fly(pose);
    store.consumeCamera(req.seq);
  }

  /**
   * Let the orbit reach a pose that looks up (a photo taken inside a tank, looking at the roof):
   * the limit opens to that pose's angle until the next flight or restored view.
   */
  private allowPose(position: Vector3, target: Vector3) {
    if (this.indoor) {
      this.controls.maxPolarAngle = Math.PI;
      return;
    }
    const d = position.clone().sub(target);
    const polar = Math.acos(Math.min(1, Math.max(-1, d.y / Math.max(d.length(), 1e-9))));
    this.controls.maxPolarAngle = Math.max(MAX_POLAR, Math.min(Math.PI, polar + 0.01));
  }

  private fly(to: CameraPose) {
    const ms = reducedMotion() ? 0 : FLY_MS;
    this.allowPose(to.position, to.target);
    const from = { position: this.camera.position.clone(), target: this.controls.target.clone() };
    this.flight = {
      from,
      to: { position: to.position.clone(), target: to.target.clone() },
      start: performance.now(),
      ms,
    };
    if (ms === 0) this.stepFlight(performance.now());
    this.need = true;
  }

  private stepFlight(now: number) {
    const f = this.flight;
    if (!f) return;
    const k = f.ms > 0 ? easeInOutCubic((now - f.start) / f.ms) : 1;
    this.camera.position.lerpVectors(f.from.position, f.to.position, k);
    this.controls.target.lerpVectors(f.from.target, f.to.target, k);
    if (k >= 1) this.flight = null;
    this.need = true;
  }

  /* ----------------------------------------------------------------------- callouts */

  private anchorOf(node: Object3D): Vector3 {
    let a = this.anchors.get(node);
    if (!a) {
      const b = new Box3().setFromObject(node);
      a = b.isEmpty()
        ? node.getWorldPosition(new Vector3())
        : new Vector3((b.min.x + b.max.x) / 2, b.max.y, (b.min.z + b.max.z) / 2);
      this.anchors.set(node, a);
    }
    return a;
  }

  /** Visible bounding-box volume, to pick the most prominent component of a group. */
  private volumeOf(node: Object3D): number {
    let v = this.volumes.get(node);
    if (v === undefined) {
      const size = new Box3().setFromObject(node).getSize(new Vector3());
      v = Math.max(size.x, 1e-3) * Math.max(size.y, 1e-3) * Math.max(size.z, 1e-3);
      this.volumes.set(node, v);
    }
    return v;
  }

  private nodeIn(root: Object3D, name: string): Object3D | null {
    let cache = this.nodeCache.get(root);
    if (!cache) {
      cache = new Map();
      this.nodeCache.set(root, cache);
    }
    let node = cache.get(name);
    if (node === undefined) {
      node = root.name === name ? root : (root.getObjectByName(name) ?? null);
      cache.set(name, node);
    }
    return node;
  }

  /** Title and detail lines for a component, from the manifest tag or the glTF extras. */
  private describe(node: Object3D): string[] {
    const ud = node.userData as { tag?: unknown; type?: unknown };
    let manifestTag: AssetTag | undefined;
    for (const [root] of this.targets)
      manifestTag ??= ((root.userData.aioTags ?? []) as AssetTag[]).find(
        (t) => t.node === node.name,
      );
    const title = manifestTag?.tag ?? (typeof ud.tag === 'string' ? ud.tag : node.name);
    const detail =
      extrasName(node) ??
      manifestTag?.area ??
      (typeof ud.type === 'string' ? ud.type.replace(/_/g, ' ') : '');
    return detail ? [title, detail] : [title];
  }

  private frameNodes(nodes: readonly Object3D[]) {
    const box = new Box3();
    for (const n of nodes) box.expandByObject(n);
    const pose = frameBox(
      box,
      { position: this.camera.position, target: this.controls.target },
      this.camera.fov,
      this.aspect,
    );
    if (!pose) return;
    this.autoFit = false;
    this.fly(pose);
  }

  /**
   * Callouts for the label mode: none when off; otherwise selected and hovered components, with
   * one per component group in `key` mode and every tagged component in `all` mode.
   */
  private rebuildCallouts() {
    if (this._labelMode === 'off') {
      this.groupNodes.clear();
      this.overlay.setCallouts([]);
      return;
    }
    const specs: CalloutSpec[] = [];
    // a hidden component has no callout; a hovered component has the hover brief instead
    const shownSel = this.highlight.selected;
    const selected = shownSel && visibleChain(shownSel) ? shownSel : null;
    const shownHover = this.highlight.hovered;
    const hovered =
      shownHover && visibleChain(shownHover) && !componentOf(shownHover) ? shownHover : null;
    const mode = this._labelMode;
    const groups = new Map<string, { nodes: Object3D[]; tags: AssetTag[] }>();
    let hoverListed = false;
    for (const [root] of this.targets) {
      if (!visibleChain(root)) continue;
      const tags = (root.userData.aioTags ?? []) as AssetTag[];
      for (const t of tags) {
        const node = this.nodeIn(root, t.node);
        if (!node || !visibleChain(node)) continue;
        if (mode === 'key' && t.area) {
          const g = groups.get(t.area) ?? { nodes: [], tags: [] };
          g.nodes.push(node);
          g.tags.push(t);
          groups.set(t.area, g);
        }
        if (node === selected) continue;
        const isHover = node === hovered;
        if (mode !== 'all' && !isHover) continue;
        if (isHover) hoverListed = true;
        const detail = extrasName(node) ?? t.area ?? '';
        specs.push({
          id: t.node,
          anchor: this.anchorOf(node),
          lines: detail ? [t.tag, detail] : [t.tag],
          selected: false,
          forced: isHover,
        });
      }
    }
    this.groupNodes.clear();
    for (const [area, g] of groups) {
      const only = g.nodes.length === 1 ? g.nodes[0] : undefined;
      const onlyTag = g.tags[0];
      if (only && onlyTag) {
        if (only === selected || only === hovered) continue;
        specs.push({
          id: onlyTag.node,
          anchor: this.anchorOf(only),
          lines: [onlyTag.tag, groupLabel(area)],
          selected: false,
          rank: 1,
        });
        continue;
      }
      let rep = g.nodes[0];
      for (const n of g.nodes) if (rep && this.volumeOf(n) > this.volumeOf(rep)) rep = n;
      if (!rep) continue;
      const id = `group:${area}`;
      this.groupNodes.set(id, g.nodes);
      specs.push({
        id,
        anchor: this.anchorOf(rep),
        lines: [groupLabel(area), `${g.nodes.length} components`],
        selected: false,
        rank: 1,
      });
    }
    if (hovered && hovered !== selected && !hoverListed)
      specs.push({
        id: hovered.name,
        anchor: this.anchorOf(hovered),
        lines: this.describe(hovered),
        selected: false,
        forced: true,
      });
    if (selected)
      specs.push({
        id: selected.name,
        anchor: this.anchorOf(selected),
        lines: this.describe(selected),
        selected: true,
      });
    this.overlay.setCallouts(specs);
  }

  /* ----------------------------------------------------------------------- picking */

  private intersect(ndcX: number, ndcY: number): Intersection[] {
    this.raycaster.setFromCamera(this.ndc.set(ndcX, ndcY), this.camera);
    this.raycaster.layers.mask = 1 | (1 << PICK_LAYER);
    return visibleHits(this.raycaster, this.targets.keys(), this.clippingPlanes);
  }

  private rootOf(o: Object3D): [Object3D, string] | null {
    for (let p: Object3D | null = o; p; p = p.parent) {
      const lid = this.targets.get(p);
      if (lid !== undefined) return [p, lid];
    }
    return null;
  }

  private isUnder(node: Object3D, root: Object3D) {
    for (let p: Object3D | null = node; p; p = p.parent) if (p === root) return true;
    return false;
  }

  /** The selectable node under a screen point, or null. */
  pick(ndcX: number, ndcY: number): { node: Object3D; layerId: string } | null {
    for (const h of this.intersect(ndcX, ndcY)) {
      const owner = this.rootOf(h.object);
      if (!owner) continue;
      const [root, layerId] = owner;
      const tagged = (root.userData.aioTagged ?? new Set<string>()) as Set<string>;
      const node = selectableNode(h.object, root, tagged);
      return node ? { node, layerId } : null;
    }
    return null;
  }

  private toNdc(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
  }

  private readonly onPointerDown = (e: PointerEvent) => {
    this.downAt = [e.clientX, e.clientY];
  };

  private readonly onPointerUp = (e: PointerEvent) => {
    const d = this.downAt;
    this.downAt = null;
    if (!d || e.button !== 0 || e.defaultPrevented) return;
    const slop = e.pointerType === 'touch' ? 12 : CLICK_SLOP_PX;
    if (Math.hypot(e.clientX - d[0], e.clientY - d[1]) > slop) return;
    if (this.claimClick(e)) return;
    const [x, y] = this.toNdc(e);
    const picked = this.pick(x, y);
    this.opts.store
      .getState()
      .select(picked ? { kind: 'asset', id: nodeId(picked.node), layer: picked.layerId } : null);
  };

  private readonly onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
    this.hoverEvent = e;
    if (this.hoverRaf) return;
    this.hoverRaf = requestAnimationFrame(() => {
      this.hoverRaf = 0;
      const ev = this.hoverEvent;
      if (!ev || this.disposed) return;
      const [x, y] = this.toNdc(ev);
      const aiming = this._tool === 'pcselect';
      const node = aiming ? null : (this.pick(x, y)?.node ?? null);
      if (this.setHighlight('hover', node)) {
        this.need = true;
        this.rebuildCallouts();
      }
      this.canvas.style.cursor = aiming ? 'crosshair' : node ? 'pointer' : '';
    });
  };

  private readonly onPointerLeave = () => {
    this.hoverEvent = null;
    if (this.setHighlight('hover', null)) {
      this.need = true;
      this.rebuildCallouts();
    }
  };

  private readonly onKey = (e: KeyboardEvent) => {
    // Ctrl+Shift+F, Cmd+Shift+F on macOS
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
      e.preventDefault();
      this.setPerfOverlay(this.perfHold === null);
      return;
    }
    if (e.key !== 'Escape') return;
    // Escape clears a selected component, unless a field or a dialog took it
    if (e.defaultPrevented || typing(e.target)) return;
    const store = this.opts.store.getState();
    if (store.selection?.kind === 'asset') store.select(null);
  };

  /* ----------------------------------------------------------------------- misc */

  /** While a section is on, show back faces so cut solids read as shells; restore after. */
  private applySectionSide(mesh: Mesh, enabled: boolean) {
    const mats: Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (m.userData.aioKeepSide === true) continue;
      m.userData.aioBaseSide ??= m.side;
      const side = enabled ? DoubleSide : (m.userData.aioBaseSide as Side);
      if (m.side === side) continue;
      m.side = side;
      m.needsUpdate = true;
    }
  }

  private emitState() {
    for (const cb of this.stateCbs) cb();
  }

  /**
   * OrbitControls takes its keydown listener off `canvas.getRootNode()` when it is disposed. React
   * detaches the view before its effects clean up, so by then that is the detached subtree, not the
   * document the listener was added to: the listener stayed, and with it this stage, its renderer
   * and the whole detached workspace DOM (the maps and their WebGL contexts), one set per project
   * opened (T8 soak, 6 MB of renderer heap per project switch). Dispose against the root it used.
   */
  private disposeControls(): void {
    const root = this.controlsRoot;
    Object.defineProperty(this.canvas, 'getRootNode', { value: () => root, configurable: true });
    try {
      this.controls.dispose();
    } finally {
      Reflect.deleteProperty(this.canvas, 'getRootNode');
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // read before the scene is torn down: the renderer's uniforms name them
    const shared = moduleTextures(this.renderer, this.scene);
    cancelAnimationFrame(this.raf);
    if (this.hoverRaf) cancelAnimationFrame(this.hoverRaf);
    this.ro.disconnect();
    this.unsubscribe();
    this.sync?.dispose();
    this.sync = null;
    window.removeEventListener('keydown', this.onKey);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.disposeControls();
    this.overlay.dispose();
    this.highlight.dispose();
    this.env.dispose();
    this.warmup.dispose();
    this.renderer.dispose();
    // three's module-level textures would keep this renderer (and its canvas) alive otherwise
    for (const t of shared) t.dispose();
    // Geometry and textures shared with another stage (comparing dates) still hold this
    // renderer's dispose listeners; losing the context frees its GPU copies now.
    (this.renderer as Partial<WebGLRenderer>).forceContextLoss?.();
    this.canvas.remove();
    this.host.remove();
    this.frameCbs.clear();
    this.providers.clear();
    this.holders.clear();
    this.stateCbs.clear();
    this.pickCbs.clear();
    this.hiddenCbs.clear();
    this.offHidden();
  }
}

/** The distance from `p` to the farthest corner of `box`. */
function farthestCorner(box: Box3, p: Vector3): number {
  const dx = Math.max(Math.abs(box.min.x - p.x), Math.abs(box.max.x - p.x));
  const dy = Math.max(Math.abs(box.min.y - p.y), Math.abs(box.max.y - p.y));
  const dz = Math.max(Math.abs(box.min.z - p.z), Math.abs(box.max.z - p.z));
  return Math.hypot(dx, dy, dz);
}
