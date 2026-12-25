import { getActiveScene, isEngineStage, onActiveScene, type SceneHandle } from '@aio/engine';
import {
  isLocalSpace,
  layersOfSpace,
  spaceOfIssue,
  type Issue,
  type ProjectManifest,
  type Vec3,
} from '@aio/schema';
import { issuesOnScreen, sameItems, type Workspace } from '@aio/workspace';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  LineSegments,
  Matrix4,
  Mesh,
  type Plane,
  Points,
  Raycaster,
  SRGBColorSpace,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import type { StoreApi } from 'zustand/vanilla';
import {
  areaBuffers,
  clipRing,
  hitArea,
  issueAreas,
  screenAreas,
  type AreaHit,
  type IssueArea,
} from './areas';
import { hitItems, layoutPins, pinPasses, type PinItem, type PinLabel } from './declutter';
import { shiftOfManifest } from '../model/dateFrame';
import { mapToLocal, type MapToLocal } from './drape';
import { createDrapeLayer } from './drapeLayer';
import { issuePins, type IssuePin } from './mesh';
import { createOcclusion, type OcclusionFactory } from './occlusion';
import {
  hasLocalScan,
  pinDisplay as defaultDisplay,
  pinSpace,
  statusPasses,
  type HiddenStatus,
  type PinDisplayState,
} from './pinDisplay';

/** Screen radius (CSS px) within which pins merge into a count badge. */
const CLUSTER_RADIUS = 26;
const DRAG_PX = 4;
/** Most rows in the list a co-located cluster opens on click. */
const LIST_MAX = 80;
// A cut through a finding must retain its anchor on either side despite round-off.
const SECTION_EPSILON = 1e-6;

const DISC_VERT = /* glsl */ `
attribute vec3 color;
attribute float size;
attribute float kind;
uniform float uDpr;
varying vec3 vColor;
varying float vKind;
varying float vSize;
void main() {
  vColor = color;
  vKind = kind;
  vSize = size * uDpr;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = vSize;
}`;

// kind: 0 pin, 1 draft pin, 2 selected pin, 3 cluster badge
const DISC_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vKind;
varying float vSize;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r = length(c);
  float aa = 2.0 / vSize;
  float alpha = 1.0 - smoothstep(1.0 - aa, 1.0, r);
  if (alpha <= 0.0) discard;
  bool selected = vKind > 1.5 && vKind < 2.5;
  bool cluster = vKind > 2.5;
  float ringAt = cluster ? 0.84 : (selected ? 0.66 : 0.72);
  float ring = smoothstep(ringAt - aa, ringAt, r);
  vec3 ink = selected ? vec3(0.93, 0.95, 0.97) : vec3(0.03, 0.04, 0.05);
  vec3 col = mix(vColor, ink, ring);
  float a = alpha * ((vKind > 0.5 && vKind < 1.5) ? 0.72 : 1.0);
  gl_FragColor = vec4(col, a);
}`;

// World-sized soft splats, pulled towards the camera so the surface under them does not cut
// them; additive, so overlapping issues run from red through orange to yellow-white.
const HEAT_VERT = /* glsl */ `
attribute float weight;
uniform float uRadius;
uniform float uScale;
varying float vWeight;
void main() {
  vWeight = weight;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = max(-mv.z, 0.001);
  mv.xyz -= normalize(mv.xyz) * min(uRadius, d * 0.5);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(2.0 * uRadius * uScale / max(-mv.z, 0.001), 2.0, 512.0);
}`;

const HEAT_FRAG = /* glsl */ `
varying float vWeight;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float w = exp(-r2 * 3.5) * vWeight;
  gl_FragColor = vec4(vec3(0.95, 0.26, 0.07) * w * 0.16, 1.0);
}`;

// Placed areas (findings on a model): pulled towards the camera by a share of the distance so
// the outline stays in front of the surface it lies on, depth-tested against everything else.
const AREA_VERT = /* glsl */ `
#include <clipping_planes_pars_vertex>
attribute vec3 color;
uniform float uPull;
varying vec3 vColor;
void main() {
  vColor = color;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  #include <clipping_planes_vertex>
  float d = max(-mvPosition.z, 0.001);
  mvPosition.xyz -= normalize(mvPosition.xyz) * min(uPull * d, d * 0.5);
  gl_Position = projectionMatrix * mvPosition;
}`;

const AREA_FRAG = /* glsl */ `
#include <clipping_planes_pars_fragment>
uniform float uAlpha;
varying vec3 vColor;
void main() {
  #include <clipping_planes_fragment>
  gl_FragColor = vec4(vColor, uAlpha);
}`;

const srgb = new Color();
const rgbOf = (css: string): [number, number, number] => {
  srgb.setStyle(css);
  const o = { r: 0, g: 0, b: 0 };
  srgb.getRGB(o, SRGBColorSpace);
  return [o.r, o.g, o.b];
};

/** Growable float buffers for one Points object. */
class PointBuffer {
  readonly geometry = new BufferGeometry();
  private cap = 0;
  constructor(private readonly attrs: Record<string, number>) {
    this.ensure(64);
  }
  ensure(n: number): void {
    if (n <= this.cap) return;
    this.cap = Math.max(n, this.cap * 2);
    for (const [name, size] of Object.entries(this.attrs)) {
      const a = new BufferAttribute(new Float32Array(this.cap * size), size);
      a.setUsage(35048); // DynamicDrawUsage
      this.geometry.setAttribute(name, a);
    }
    this.geometry.setDrawRange(0, 0);
  }
  array(name: string): Float32Array {
    return (this.geometry.getAttribute(name) as BufferAttribute).array as Float32Array;
  }
  commit(n: number): void {
    for (const name of Object.keys(this.attrs)) {
      const a = this.geometry.getAttribute(name) as BufferAttribute;
      a.needsUpdate = true;
    }
    this.geometry.setDrawRange(0, n);
    // positions change every layout: skip three's bounding sphere culling
    this.geometry.boundingSphere = null;
  }
}

const LABEL_CSS = [
  'position:absolute',
  'left:0',
  'top:0',
  'pointer-events:none',
  'white-space:nowrap',
  'will-change:transform',
].join(';');

/** Pooled DOM labels over the canvas: only the labels in view exist. */
class LabelLayer {
  readonly root: HTMLDivElement | null;
  private pool: HTMLDivElement[] = [];
  constructor(host: HTMLElement | null) {
    if (!host || typeof document === 'undefined') {
      this.root = null;
      return;
    }
    const root = document.createElement('div');
    root.className = 'ann-pin-labels';
    root.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1';
    host.append(root);
    this.root = root;
  }
  render(labels: readonly PinLabel[]): void {
    const root = this.root;
    if (!root) return;
    while (this.pool.length < labels.length) {
      const el = document.createElement('div');
      el.style.cssText = LABEL_CSS;
      root.append(el);
      this.pool.push(el);
    }
    this.pool.forEach((el, i) => {
      const l = labels[i];
      if (!l) {
        if (el.style.display !== 'none') el.style.display = 'none';
        return;
      }
      el.style.display = '';
      if (el.textContent !== l.text) el.textContent = l.text;
      const count = l.kind === 'count';
      el.dataset.kind = l.kind;
      el.dataset.key = l.key;
      el.style.font = count
        ? '700 11px/1 "IBM Plex Mono", Consolas, monospace'
        : '600 11px/16px "IBM Plex Mono", Consolas, monospace';
      el.style.color = count ? '#0b0d10' : '#eef1f5';
      el.style.padding = count ? '0' : '0 5px 0 6px';
      el.style.background = count ? 'transparent' : 'rgba(14, 17, 22, 0.86)';
      el.style.borderLeft = count ? '0' : `2px solid ${l.color}`;
      el.style.borderRadius = count ? '0' : '2px';
      el.style.transform = count
        ? `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px) translate(-50%, -50%)`
        : `translate(${l.x.toFixed(1)}px, ${(l.y - 8).toFixed(1)}px)`;
    });
  }
  /** The issue whose code label is under a client point (labels take no pointer events). */
  hitCode(clientX: number, clientY: number): string | null {
    // Later labels paint above earlier ones, including the hovered code over a selected code.
    for (let i = this.pool.length - 1; i >= 0; i--) {
      const el = this.pool[i];
      if (!el) continue;
      if (el.style.display === 'none' || el.dataset.kind !== 'code') continue;
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom)
        return el.dataset.key ?? null;
    }
    return null;
  }
  dispose(): void {
    this.root?.remove();
    this.pool = [];
  }
}

/** A small list of the issues in a cluster that zooming cannot separate. */
function openClusterList(
  host: HTMLElement,
  at: { x: number; y: number },
  pins: readonly IssuePin[],
  pick: (id: string) => void,
  distanceToCamera?: (pin: IssuePin) => number,
): () => void {
  const box = document.createElement('div');
  box.className = 'ann-cluster-list';
  box.setAttribute('role', 'listbox');
  box.setAttribute('aria-label', `${pins.length} issues here`);
  box.style.cssText = [
    'position:absolute',
    'left:0',
    'top:0',
    'z-index:5',
    'max-height:240px',
    'overflow-y:auto',
    'min-width:150px',
    'padding:4px',
    'background:var(--bg-1, #12161c)',
    'border:1px solid var(--line-strong, #39424e)',
    'border-radius:6px',
    'box-shadow:0 12px 32px rgba(0,0,0,.45)',
    'font:500 12px/1 "IBM Plex Mono", Consolas, monospace',
    'color:var(--fg-0, #eef1f5)',
  ].join(';');
  const sorted = [...pins].sort((a, b) => b.rank - a.rank || a.code.localeCompare(b.code));
  for (const p of sorted.slice(0, LIST_MAX)) {
    const row = document.createElement('button');
    row.type = 'button';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(p.selected));
    row.tabIndex = -1;
    row.style.cssText =
      'display:flex;align-items:center;gap:8px;width:100%;height:24px;padding:0 6px;border:0;border-radius:4px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left';
    const dot = document.createElement('i');
    dot.style.cssText = `width:8px;height:8px;border-radius:2px;background:${p.color};flex:none`;
    row.append(dot, document.createTextNode(p.code));
    if (distanceToCamera) {
      const depth = document.createElement('span');
      depth.style.cssText = 'margin-left:auto;white-space:nowrap';
      depth.textContent = distanceToCamera(p).toFixed(1) + ' m';
      depth.title = 'Distance from camera';
      row.append(depth);
    }
    row.onmouseenter = () => {
      row.style.background = 'var(--bg-3, #222a34)';
    };
    row.onmouseleave = () => {
      row.style.background = 'transparent';
    };
    row.onclick = () => {
      pick(p.issueId);
    };
    box.append(row);
  }
  if (pins.length > LIST_MAX) {
    const more = document.createElement('div');
    more.style.cssText = 'padding:6px;color:var(--fg-3, #7d8794)';
    more.textContent = `${pins.length - LIST_MAX} more: zoom in`;
    box.append(more);
  }
  host.append(box);
  // Keep the choices reachable at the right and bottom edges of the canvas.
  box.style.left = `${Math.max(0, Math.min(at.x + 12, host.clientWidth - box.offsetWidth))}px`;
  box.style.top = `${Math.max(0, Math.min(at.y - 12, host.clientHeight - box.offsetHeight))}px`;
  const rows = Array.from(box.querySelectorAll('button'));
  const focus = (index: number) => {
    const row = rows[index];
    if (!row) return;
    for (const other of rows) other.tabIndex = other === row ? 0 : -1;
    row.focus();
  };
  box.onkeydown = (event) => {
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') close();
    else if (event.key === 'ArrowDown') focus((index + 1) % rows.length);
    else if (event.key === 'ArrowUp') focus((index + rows.length - 1) % rows.length);
    else if (event.key === 'Home') focus(0);
    else if (event.key === 'End') focus(rows.length - 1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  focus(
    Math.max(
      0,
      rows.findIndex((row) => row.getAttribute('aria-selected') === 'true'),
    ),
  );
  const away = (e: PointerEvent) => {
    if (!box.contains(e.target as Node)) close();
  };
  const esc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  function close() {
    box.remove();
    window.removeEventListener('pointerdown', away, true);
    window.removeEventListener('keydown', esc);
  }
  window.addEventListener('pointerdown', away, true);
  window.addEventListener('keydown', esc);
  return close;
}

const heatWeight = (rank: number, top: number) =>
  rank < 0 ? 0.35 : 0.45 + 0.55 * (top > 1 ? (rank - 1) / (top - 1) : 1);

/** The pin hit test of each 3D canvas an overlay is on (`issueAt`). */
const pinHits = new WeakMap<object, (clientX: number, clientY: number) => string | null>();

/**
 * The issue whose pin, cluster or code label is under client point (x, y) on `canvas` (the 3D
 * renderer's canvas), or null: a tool on the same canvas leaves that click to the issue.
 */
export function issueAt(canvas: object, clientX: number, clientY: number): string | null {
  return pinHits.get(canvas)?.(clientX, clientY) ?? null;
}

/**
 * The issues of the space on screen (`spaceOfIssue`: the space of a sighting's layer, else the
 * one recorded on the issue). The same array when none is left out, so nothing redraws for it.
 */
export function issuesOfSpace(
  issues: readonly Issue[],
  manifest: ProjectManifest | null | undefined,
  spaceId: string | null,
): readonly Issue[] {
  if (spaceId === null || !manifest) return issues;
  const localLayers = isLocalSpace(manifest, spaceId)
    ? new Set(layersOfSpace(manifest, spaceId).map((l) => l.id))
    : null;
  const out: Issue[] = [];
  for (const issue of issues) {
    if (spaceOfIssue(manifest, issue) !== spaceId) continue;
    // A higher-priority mesh sighting in a different frame must not displace the
    // local anchor. Preserve orphaned findings filed by their recorded space.
    if (localLayers && issue.sightings.some((s) => !localLayers.has(s.layer))) {
      const sightings = issue.sightings.filter((s) => localLayers.has(s.layer));
      if (sightings.length) {
        out.push({ ...issue, sightings });
        continue;
      }
    }
    out.push(issue);
  }
  return sameItems(out, issues) ? issues : out;
}

/**
 * The issues whose kind (draft or not) is not hidden on its own; the selected one always stays.
 * The same array when none is left out.
 */
export function issuesOfStatus(
  issues: readonly Issue[],
  hidden: HiddenStatus,
  selectedId: string | null,
): readonly Issue[] {
  if (hidden.issues !== true && hidden.drafts !== true) return issues;
  return issues.filter((i) => i.id === selectedId || statusPasses(i.status, hidden));
}

export interface IssueOverlayOptions {
  /** How pins behind surfaces are found (tests pass a stand-in). */
  occlusion?: OcclusionFactory;
  /**
   * Draw on this scene only, not on whichever is active (a second 3D view, comparing two dates:
   * the same pins in both views).
   */
  scene?: SceneHandle;
}

/**
 * Issue pins in the active scene, built for thousands of issues: one GPU point draw for every
 * pin and cluster badge (severity colour, constant screen size), pins behind the model left out
 * (a depth snapshot of the opaque surfaces, see `createOcclusion`), screen-space clustering
 * of the pins in sight only
 * with count badges coloured by the worst member, codes only for the selected and hovered
 * pin or while the view is uncrowded (pooled DOM labels, only those in view), the pin filter
 * and an optional severity heat map. A pin click selects its issue; a badge click flies in
 * to separate its pins, or lists them when they share one spot. Issues' polygon map sightings
 * are draped on the ground (same filter; the selected one outlined) and select on click.
 * An issue of a survey date draws only while that date is on screen in `store` (`issuesOnScreen`:
 * hide the date's layers and its pins, shapes and heat go with them).
 * Follows the active scene through `onActiveScene`. Returns an uninstall function.
 */
export function installIssueOverlay(
  store: StoreApi<Workspace>,
  display: StoreApi<PinDisplayState> = defaultDisplay,
  options: IssueOverlayOptions = {},
): () => void {
  const occlusionOf = options.occlusion ?? createOcclusion;
  let detach: (() => void) | null = null;

  const attach = (handle: SceneHandle) => {
    const group = new Group();
    group.name = 'annotate-issue-pins';
    group.renderOrder = 1000;
    handle.scene.add(group);

    const discBuf = new PointBuffer({ position: 3, color: 3, size: 1, kind: 1 });
    const discMat = new ShaderMaterial({
      vertexShader: DISC_VERT,
      fragmentShader: DISC_FRAG,
      uniforms: { uDpr: { value: 1 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const discs = new Points(discBuf.geometry, discMat);
    discs.name = 'annotate-pin-discs';
    discs.frustumCulled = false;
    discs.renderOrder = 1001;
    group.add(discs);

    const heatBuf = new PointBuffer({ position: 3, weight: 1 });
    const heatMat = new ShaderMaterial({
      vertexShader: HEAT_VERT,
      fragmentShader: HEAT_FRAG,
      uniforms: { uRadius: { value: 1 }, uScale: { value: 1 } },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const heat = new Points(heatBuf.geometry, heatMat);
    heat.name = 'annotate-issue-heat';
    heat.frustumCulled = false;
    heat.renderOrder = 999;
    heat.visible = false;
    group.add(heat);

    const el = handle.renderer.domElement;
    const host = (el as Partial<HTMLElement>).parentElement ?? null;
    const labels = new LabelLayer(host);

    let pins: IssuePin[] = [];
    let items: PinItem[] = [];
    let obstacles: Vector3[] = [];
    let hoverId: string | null = null;
    let dirty = true;
    const lastView = new Matrix4();
    const lastProj = new Matrix4();
    let lastW = 0;
    let lastH = 0;
    let closeList: (() => void) | null = null;
    let listPins: IssuePin[] = [];
    let scanOcclusion = false;
    const v = new Vector3();
    const planes = handle.clippingPlanes;
    let lastPlanes: Plane[] = [];
    const inSection = (p: Vec3) => {
      if (!planes.length) return true;
      v.set(...p);
      return planes.every((plane) => plane.distanceToPoint(v) >= -SECTION_EPSILON);
    };

    // placed areas: one line draw and one fill draw for all of them
    const areaGroup = new Group();
    areaGroup.name = 'annotate-issue-areas';
    areaGroup.visible = false;
    group.add(areaGroup);
    const areaMaterial = (alpha: number) =>
      new ShaderMaterial({
        vertexShader: AREA_VERT,
        fragmentShader: AREA_FRAG,
        clipping: true,
        clippingPlanes: planes,
        uniforms: { uPull: { value: 0.003 }, uAlpha: { value: alpha } },
        transparent: true,
        depthTest: true,
        depthWrite: false,
        side: DoubleSide,
      });
    const lineMat = areaMaterial(0.95);
    const fillMat = areaMaterial(0.16);
    const areaLines = new LineSegments(new BufferGeometry(), lineMat);
    areaLines.name = 'annotate-area-lines';
    areaLines.frustumCulled = false;
    areaLines.renderOrder = 998;
    const areaFill = new Mesh(new BufferGeometry(), fillMat);
    areaFill.name = 'annotate-area-fill';
    areaFill.frustumCulled = false;
    areaFill.renderOrder = 997;
    areaGroup.add(areaFill, areaLines);
    let areas: IssueArea[] = [];
    let areaHits: AreaHit[] = [];
    const writeAreas = () => {
      const s = store.getState();
      const lit = new Set<string>();
      if (s.selection?.kind === 'issue') lit.add(s.selection.id);
      if (hoverId) lit.add(hoverId);
      const b = areaBuffers(areas, lit, rgbOf);
      const lineGeo = new BufferGeometry();
      lineGeo.setAttribute('position', new BufferAttribute(b.lines, 3));
      lineGeo.setAttribute('color', new BufferAttribute(b.lineColors, 3));
      const fillGeo = new BufferGeometry();
      fillGeo.setAttribute('position', new BufferAttribute(b.fill, 3));
      fillGeo.setAttribute('color', new BufferAttribute(b.fillColors, 3));
      // a fresh geometry frees the old buffers on the GPU
      areaLines.geometry.dispose();
      areaFill.geometry.dispose();
      areaLines.geometry = lineGeo;
      areaFill.geometry = fillGeo;
      areaGroup.visible = areas.length > 0;
    };
    const occlusion = occlusionOf(handle, group, () => {
      dirty = true;
      handle.requestRender();
    });

    // component callouts keep their plates off the drawn pins and badges
    const offObstacles = isEngineStage(handle) ? handle.addLabelObstacles(() => obstacles) : null;

    // the issues whose survey date is on screen (all of them without dates or with none hidden)
    // and, in a project of several spaces, those of the space on screen
    const onScreen = (s: Workspace): readonly Issue[] =>
      issuesOfSpace(
        issuesOnScreen(s.issues, s.dates, s.hidden),
        s.project?.manifest,
        pinSpace.getState(),
      );
    let shown = onScreen(store.getState());

    // polygon map sightings draped on the ground
    const drape = createDrapeLayer(handle);
    let toLocal: MapToLocal | null = null;
    const drapeAll = () => {
      const s = store.getState();
      const m = s.project?.manifest;
      const { filter: f, hiddenStatus } = display.getState();
      const sel = s.selection?.kind === 'issue' ? s.selection.id : null;
      const kept = issuesOfStatus(shown, hiddenStatus, sel);
      toLocal = m ? mapToLocal(m.crs, m.origin, shiftOfManifest(m)) : null;
      drape.shapes(
        f === 'all' ? kept : kept.filter((i) => pinPasses(i.severity, f)),
        m?.severityModels ?? [],
        toLocal,
      );
    };
    const drapeSelection = () => {
      const s = store.getState();
      const id = s.selection?.kind === 'issue' ? s.selection.id : null;
      drape.select(
        shown.find((x) => x.id === id) ?? null,
        s.project?.manifest.severityModels ?? [],
        toLocal,
      );
    };

    let heatSources: IssuePin[] = [];
    const rebuild = () => {
      // A popup belongs to the pins it was built from, including their room and visibility.
      closeList?.();
      closeList = null;
      const s = store.getState();
      const d = display.getState();
      scanOcclusion = d.hideBehindScans && hasLocalScan(s.project?.manifest, pinSpace.getState());
      const sel = s.selection?.kind === 'issue' ? s.selection.id : null;
      const models = s.project?.manifest.severityModels ?? [];
      // a lined-up date's pins and areas sit where its layers are drawn
      const shiftOf = shiftOfManifest(s.project?.manifest);
      // drafts or the other issues switched off on their own (the Annotations rows)
      const kept = issuesOfStatus(shown, d.hiddenStatus, sel);
      areas = issueAreas(kept, models, sel, d.filter, s.hidden, shiftOf);
      const drawn = new Set(areas.map((a) => a.issueId));
      pins = issuePins(kept, models, sel, d.filter, drawn, shiftOf);
      writeAreas();
      // the heat map follows a severity threshold, and still shows with the pins off
      heatSources = d.heat
        ? issuePins(kept, models, null, d.filter === 'off' ? 'all' : d.filter, undefined, shiftOf)
        : [];
      writeHeat();
      dirty = true;
      handle.requestRender();
    };

    const writeHeat = () => {
      const heatPins = planes.length ? heatSources.filter((pin) => inSection(pin.p)) : heatSources;
      heatBuf.ensure(heatPins.length);
      const hp = heatBuf.array('position');
      const hw = heatBuf.array('weight');
      const top = Math.max(1, ...heatPins.map((p) => p.rank));
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      heatPins.forEach((p, i) => {
        for (let k = 0; k < 3; k++) {
          const v = p.p[k] ?? 0;
          hp[i * 3 + k] = v;
          lo[k] = Math.min(lo[k] ?? v, v);
          hi[k] = Math.max(hi[k] ?? v, v);
        }
        hw[i] = heatWeight(p.rank, top);
      });
      heatBuf.commit(heatPins.length);
      const diag = heatPins.length
        ? Math.hypot(
            (hi[0] ?? 0) - (lo[0] ?? 0),
            (hi[1] ?? 0) - (lo[1] ?? 0),
            (hi[2] ?? 0) - (lo[2] ?? 0),
          )
        : 0;
      (heatMat.uniforms.uRadius as { value: number }).value = Math.min(
        60,
        Math.max(0.5, diag / 22),
      );
      heat.visible = heatPins.length > 0;
    };

    const project = (w: number, h: number) => (p: Vec3) => {
      // Section cuts also apply to selected pins, before decluttering or surface occlusion.
      if (!inSection(p)) return null;
      v.set(p[0], p[1], p[2]).project(handle.camera);
      if (v.z < -1 || v.z > 1) return null;
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      if (x < -40 || y < -40 || x > w + 40 || y > h + 40) return null;
      return { x, y };
    };

    // like `project`, but keeps points off the viewport: only those behind the near plane drop
    const looseProject = (w: number, h: number) => (p: Vec3) => {
      v.set(p[0], p[1], p[2]).applyMatrix4(handle.camera.matrixWorldInverse);
      if (-v.z <= handle.camera.near) return null;
      v.applyMatrix4(handle.camera.projectionMatrix);
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
    };

    // An area is hittable when some sample of it that is in view is not behind the model (the
    // depth snapshot, like the pins). With no sample in view (zoomed right in) it counts as shown.
    const areaVisible = (
      a: IssueArea,
      hit: AreaHit | undefined,
      onView: (p: { x: number; y: number }) => boolean,
    ): boolean => {
      if (!hit) return false;
      if (hit.rings.length === 0) return false;
      const samples: Vec3[] = [a.centre, ...a.ring];
      if (a.kind === 'prism') for (const p of a.ring) samples.push([p[0], p[1] + a.height, p[2]]);
      const proj = looseProject(el.clientWidth || 1, el.clientHeight || 1);
      let seen = false;
      for (const p of samples) {
        if (!inSection(p)) continue;
        const s = proj(p);
        if (!s || !onView(s)) continue;
        seen = true;
        if (occlusion.clear(p)) return true;
      }
      return !seen;
    };

    const layout = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      const cam = handle.camera;
      const out = layoutPins({
        pins,
        screen: project(w, h),
        radius: CLUSTER_RADIUS,
        hoverId,
        width: w,
        height: h,
        visible: (pin) => occlusion.clear(pin.p),
        occludeSelected: scanOcclusion,
      });
      // hits keep off-screen coordinates (only points behind the camera drop), so an area whose
      // corners left the viewport can still be hovered and picked
      // a hair in front of the near plane, so the cut points still project
      const near = handle.camera.near * 1.01;
      const viewDepth = (p: Vec3) =>
        -v.set(p[0], p[1], p[2]).applyMatrix4(handle.camera.matrixWorldInverse).z;
      const all = screenAreas(areas, looseProject(w, h), (ring) => {
        let clipped = clipRing(ring, viewDepth, near);
        for (const plane of planes)
          clipped = clipRing(clipped, (p) => plane.distanceToPoint(v.set(...p)), -SECTION_EPSILON);
        return clipped;
      });
      const onView = (p: { x: number; y: number }) => p.x >= 0 && p.y >= 0 && p.x <= w && p.y <= h;
      const visible = areas.map((a, k) => areaVisible(a, all[k], onView));
      areaHits = all.map((hit, k) => {
        const area = areas[k];
        return {
          ...hit,
          rings: visible[k] ? hit.rings : [],
          centre: area && inSection(area.centre) ? hit.centre : null,
        };
      });
      const areaLabels: PinLabel[] = [];
      const labelled = new Set<string>();
      areas.forEach((a, k) => {
        const c = areaHits[k]?.centre;
        if (!c || !onView(c) || !visible[k] || labelled.has(a.issueId)) return;
        if (!occlusion.clear(a.centre)) return;
        labelled.add(a.issueId);
        areaLabels.push({
          key: a.issueId,
          kind: 'code',
          text: a.code,
          x: c.x,
          y: c.y,
          color: a.color,
        });
      });
      group.userData.areas = areaHits.map((hit, k) => ({
        issueId: hit.issueId,
        x: visible[k] ? (hit.centre?.x ?? null) : null,
        y: visible[k] ? (hit.centre?.y ?? null) : null,
      }));
      items = out.items;
      // A snapshot can remove choices after the menu opened. Leave an unchanged menu alone.
      if (closeList) {
        const visiblePins = new Set(items.flatMap((item) => item.members));
        if (listPins.some((pin) => !visiblePins.has(pin))) {
          closeList();
          closeList = null;
        }
      }
      group.userData.layout = out;
      discBuf.ensure(items.length);
      const pos = discBuf.array('position');
      const col = discBuf.array('color');
      const size = discBuf.array('size');
      const kind = discBuf.array('kind');
      items.forEach((it, i) => {
        pos.set(it.world, i * 3);
        col.set(rgbOf(it.color), i * 3);
        size[i] = it.size;
        kind[i] = it.kind === 'cluster' ? 3 : it.selected ? 2 : it.draft ? 1 : 0;
      });
      discBuf.commit(items.length);
      obstacles = items.map((it) => new Vector3(...it.world));
      labels.render([...out.labels, ...areaLabels]);
      const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
      (discMat.uniforms.uDpr as { value: number }).value = dpr;
      (heatMat.uniforms.uScale as { value: number }).value =
        (h * dpr) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    };

    // The stage edits its shared planes in place. A fixed camera still needs a new layout.
    const sectionChanged = () => {
      if (lastPlanes.length === planes.length && lastPlanes.every((p, i) => planes[i]?.equals(p)))
        return false;
      lastPlanes = planes.map((p) => p.clone());
      occlusion.invalidate?.();
      closeList?.();
      closeList = null;
      hoverId = null;
      if (hoverCursor) {
        el.style.cursor = '';
        el.title = '';
        hoverCursor = false;
      }
      if (heatSources.length) writeHeat();
      return true;
    };

    const offFrame = handle.onFrame(() => {
      const cam = handle.camera;
      cam.updateMatrixWorld();
      const changed = sectionChanged();
      // only while pins draw: the heat map has its own depth test
      if (pins.length > 0 || areas.length > 0) occlusion.frame(performance.now(), scanOcclusion);
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (
        !changed &&
        !dirty &&
        w === lastW &&
        h === lastH &&
        lastView.equals(cam.matrixWorldInverse) &&
        cam.projectionMatrix.equals(lastProj)
      ) {
        return;
      }
      dirty = false;
      lastW = w;
      lastH = h;
      lastView.copy(cam.matrixWorldInverse);
      lastProj.copy(cam.projectionMatrix);
      layout();
    });

    const unsub = store.subscribe((s, prev) => {
      if (s.hidden !== prev.hidden || s.project !== prev.project) occlusion.invalidate?.();
      // a layer switch redraws only when it puts a date's issues on or off screen
      let issues = false;
      if (
        s.issues !== prev.issues ||
        s.hidden !== prev.hidden ||
        s.dates !== prev.dates ||
        (pinSpace.getState() !== null && s.project !== prev.project)
      ) {
        const next = onScreen(s);
        issues = !sameItems(next, shown);
        shown = next;
      }
      if (
        issues ||
        s.hidden !== prev.hidden ||
        s.selection !== prev.selection ||
        s.project !== prev.project
      )
        rebuild();
      // a selected issue of a hidden kind still drapes
      const someHidden = Object.keys(display.getState().hiddenStatus).length > 0;
      if (issues || s.project !== prev.project || (someHidden && s.selection !== prev.selection))
        drapeAll();
      if (issues || s.selection !== prev.selection || s.project !== prev.project) drapeSelection();
    });
    // another space came on screen: its pins, areas and heat replace the ones drawn
    const offSpace = pinSpace.subscribe(() => {
      occlusion.invalidate?.();
      shown = onScreen(store.getState());
      rebuild();
      drapeAll();
      drapeSelection();
    });
    const unsubDisplay = display.subscribe((d, prev) => {
      rebuild();
      if (d.filter !== prev.filter || d.hiddenStatus !== prev.hiddenStatus) drapeAll();
    });

    const local = (e: { clientX: number; clientY: number }) => {
      const r = (el as Partial<HTMLElement>).getBoundingClientRect?.();
      return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: e.clientX, y: e.clientY };
    };

    const choose = (at: { x: number; y: number }, pins: IssuePin[], showDistance = false) => {
      closeList?.();
      if (!host) return;
      listPins = pins;
      closeList = openClusterList(
        host,
        at,
        pins,
        (id) => {
          closeList?.();
          closeList = null;
          store.getState().select({ kind: 'issue', id });
        },
        showDistance ? (pin) => v.set(...pin.p).distanceTo(handle.camera.position) : undefined,
      );
    };

    const expand = (it: PinItem, at: { x: number; y: number }) => {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const m of it.members) {
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k] ?? 0, m.p[k] ?? 0);
          hi[k] = Math.max(hi[k] ?? 0, m.p[k] ?? 0);
        }
      }
      const spread = Math.hypot(
        (hi[0] ?? 0) - (lo[0] ?? 0),
        (hi[1] ?? 0) - (lo[1] ?? 0),
        (hi[2] ?? 0) - (lo[2] ?? 0),
      );
      const distance = Math.max(spread * 1.4, 2);
      const now = v.set(...it.world).distanceTo(handle.camera.position);
      if (spread > 0.05 && now > distance * 1.25) {
        store.getState().flyTo({ kind: 'point', p: it.world, distance });
        return;
      }
      choose(at, it.members);
    };

    const targetAt = (e: { clientX: number; clientY: number }) => {
      if (sectionChanged()) layout();
      const at = local(e);
      const hits = hitItems(items, at.x, at.y);
      const nearest = hits[0];
      // Preserve precise marker centres even when a forced label covers one.
      const labelled =
        nearest && Math.hypot(nearest.x - at.x, nearest.y - at.y) <= 1
          ? null
          : labels.hitCode(e.clientX, e.clientY);
      return { at, hit: labelled ? undefined : nearest, labelled, hits };
    };

    const rc = new Raycaster();
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.button === 0) down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      if (
        e.defaultPrevented ||
        !down ||
        Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_PX
      ) {
        down = null;
        return;
      }
      down = null;
      const { at, hit, labelled, hits } = targetAt(e);
      if (labelled) {
        store.getState().select({ kind: 'issue', id: labelled });
        return;
      }
      if (!hit) {
        const areaId = hitArea(areaHits, at.x, at.y);
        if (areaId) {
          store.getState().select({ kind: 'issue', id: areaId });
          return;
        }
        // a draped map shape under the click
        const r = (el as Partial<HTMLElement>).getBoundingClientRect?.();
        if (!r?.width || !r.height) return;
        rc.setFromCamera(
          new Vector2((at.x / r.width) * 2 - 1, -(at.y / r.height) * 2 + 1),
          handle.camera,
        );
        const id = drape.pick(rc);
        if (id) store.getState().select({ kind: 'issue', id });
        return;
      }
      if (hits.length > 1) {
        choose(
          at,
          hits.flatMap((item) => item.members),
          true,
        );
        return;
      }
      const first = hit.members[0];
      if (hit.kind === 'pin' && first)
        store.getState().select({ kind: 'issue', id: first.issueId });
      else expand(hit, at);
    };
    let hoverCursor = false;
    const onMove = (e: PointerEvent) => {
      if (e.buttons) return;
      const { at, hit, labelled, hits } = targetAt(e);
      const areaId = hit || labelled ? null : hitArea(areaHits, at.x, at.y);
      const id = hit?.kind === 'pin' ? (hit.members[0]?.issueId ?? null) : (labelled ?? areaId);
      const style = (el as Partial<HTMLElement>).style;
      if (style) {
        const over = hit !== undefined || labelled !== null || areaId !== null;
        if (over && (style.cursor === '' || hoverCursor)) {
          style.cursor = 'pointer';
          hoverCursor = true;
        } else if (!over && hoverCursor) {
          style.cursor = '';
          hoverCursor = false;
        }
        (el as Partial<HTMLElement>).title =
          !labelled && hits.length > 1
            ? 'Click to choose an issue'
            : hit?.kind === 'cluster'
              ? `${hit.members.length} issues: click to expand`
              : (areas.find((a) => a.issueId === (areaId ?? labelled))?.title ?? '');
      }
      if (id !== hoverId) {
        const wasArea = areas.some((a) => a.issueId === hoverId);
        hoverId = id;
        if (wasArea || areas.some((a) => a.issueId === id)) writeAreas();
        dirty = true;
        handle.requestRender();
      }
    };
    // The stage normally clears selection before the overlay sees pointerup. Keep the
    // current finding until the inspector makes a choice. Drawing tools take priority.
    const releaseChoice = isEngineStage(handle)
      ? handle.claimClicks(
          (e) => {
            if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_PX) return false;
            const { hit, hits } = targetAt(e);
            return hit !== undefined && hits.length > 1;
          },
          { depth: () => 0 },
        )
      : null;
    el.addEventListener('pointerdown', onDown as EventListener);
    el.addEventListener('pointerup', onUp as EventListener);
    el.addEventListener('pointermove', onMove as EventListener);
    const pinHit = (clientX: number, clientY: number): string | null => {
      const { hit, labelled } = targetAt({ clientX, clientY });
      return labelled ?? hit?.members[0]?.issueId ?? null;
    };
    pinHits.set(el, pinHit);
    rebuild();
    drapeAll();
    drapeSelection();

    detach = () => {
      unsub();
      offSpace();
      unsubDisplay();
      offFrame();
      offObstacles?.();
      releaseChoice?.();
      occlusion.dispose();
      closeList?.();
      el.removeEventListener('pointerdown', onDown as EventListener);
      el.removeEventListener('pointerup', onUp as EventListener);
      el.removeEventListener('pointermove', onMove as EventListener);
      if (pinHits.get(el) === pinHit) pinHits.delete(el);
      labels.dispose();
      drape.dispose();
      areaLines.geometry.dispose();
      areaFill.geometry.dispose();
      lineMat.dispose();
      fillMat.dispose();
      handle.scene.remove(group);
      discBuf.geometry.dispose();
      heatBuf.geometry.dispose();
      discMat.dispose();
      heatMat.dispose();
      handle.requestRender();
    };
  };

  // a given scene (a second 3D view comparing dates) instead of the active one
  if (options.scene) {
    attach(options.scene);
    return () => {
      detach?.();
      detach = null;
    };
  }

  const off = onActiveScene((h) => {
    detach?.();
    detach = null;
    if (h) attach(h);
  });
  const current = getActiveScene();
  if (current) attach(current);
  return () => {
    off();
    detach?.();
    detach = null;
  };
}

/**
 * Tell every issue overlay which space is on screen (the app does, when the project has several
 * spaces): the pins, areas and heat of the other spaces are no longer drawn. null draws all.
 * A property of `installIssueOverlay` so it travels with it wherever the overlay is exported.
 */
installIssueOverlay.showSpace = (spaceId: string | null): void => {
  pinSpace.setState(spaceId, true);
};
