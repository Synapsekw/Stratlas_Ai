// Browser-only: the imperative map behind MapView. Owns one MapLibre map, mirrors @aio/workspace
// (project, issues, clock, active clip, selection, visibility) into overlay sources and writes
// clicks back as selections.
import { getActiveScene, onActiveScene, reducedMotion, type SceneHandle } from '@aio/engine';
import { clipCamera, clipKeys, clipPoseAt, normaliseSamples } from '@aio/geo';
import {
  isLocalFrame,
  isLocalSpace,
  spaceOfIssue,
  shiftCorners,
  shiftedDirectionKeys,
  shiftLocal,
  type DateShift,
  type Issue,
  type ProjectManifest,
  type Layer,
  type PoseSample,
  type Vec3,
} from '@aio/schema';
import {
  assetUrl,
  dateShiftOf,
  issuesOnScreen,
  shiftKey,
  layerDisplay,
  nowOf,
  sameItems,
  type createWorkspace,
  type Workspace,
} from '@aio/workspace';
import type { Feature, FeatureCollection } from 'geojson';
import {
  AttributionControl,
  Map as MapLibreMap,
  NavigationControl,
  Popup,
  ScaleControl,
  type AddLayerObject,
  type GeoJSONSource,
  type CircleLayerSpecification,
  type ExpressionSpecification,
  type MapLayerMouseEvent,
} from 'maplibre-gl';
import { Vector3 } from 'three';
import { drawPreview, isRepeatClick, type MapDrawSeam } from './draw';
import { frameProjection, type FrameProjection } from './geo';
import { RASTERS_TOP, loadsWithProject, rasterBefore, rasterOpacity } from './rasterDisplay';
import {
  ALL_ISSUES,
  footprint,
  headingLine,
  issueAnchor,
  rasterQuad,
  severityRankColors,
  type LonLat,
  type MapIssueDisplay,
  type ShiftOf,
} from './overlays';
import { shiftedGeoJson } from './shiftGeoJson';
import { type FitCamera, fitFor } from './fitView';
import { bboxOf, orderPacks, type MapPack } from './packs';
import { pyramidView, type PyramidIndex } from './pyramid';
import {
  issueFeatures,
  issueShapeBounds,
  styleLayers,
  type MapOverlay,
  type OverlayLayer,
} from './vector';
import { MAP_INK } from './ink';
import { MapMediaMarkers } from './mediaMarkers';
import { addPhotoPins, mediaPoints, PHOTO_SOURCE, photoPinData } from './photoPins';
import { installBasemap } from './runtime';
import { buildStyle } from './style';

/** A camera animation length, or 0 (jump) under reduced motion (OS or Settings). */
const ms = (duration: number): number => (reducedMotion() ? 0 : duration);

type VideoLayer = Extract<Layer, { kind: 'video' }>;
type RasterLayer = Extract<Layer, { kind: 'raster' }>;
type VectorLayer = Extract<Layer, { kind: 'vector' }>;

/**
 * The issues that have a place on the map. A finding of a space with its own frame is in metres
 * of that space: read with the project's projection it would be pinned far from the site and
 * stretch the box the map frames, so it has no pin, no part in the box and nothing to fly to.
 * The list itself comes back when nothing is left out.
 */
export function issuesOnMap(
  issues: readonly Issue[],
  m: ProjectManifest | undefined,
): readonly Issue[] {
  if (!m?.spaces?.length) return issues;
  const kept = issues.filter((i) => !isLocalSpace(m, spaceOfIssue(m, i)));
  return kept.length === issues.length ? issues : kept;
}

/** How issues are coloured on the map: by their severity model or by their class. */
export type IssueColorBy = 'severity' | 'class';
type Collection = FeatureCollection;

const EMPTY: Collection = { type: 'FeatureCollection', features: [] };
const EMPTY_KEY = JSON.stringify(EMPTY);
/**
 * The drone overlay redraws at most this often during playback (about 15 times a second): every
 * `setData` re-tiles the source in MapLibre's worker, and the video already shows the motion.
 */
const DRONE_MS = 66;

/** Issue shapes (map polygons) draw from this zoom; below it they are points. */
const SHAPE_ZOOM = 17;
/** Every issue layer a hover or click can hit (badges, markers, focus, shapes). */
export const ISSUE_LAYERS = [
  'aio-issue-shape-fill',
  'aio-issue-shape-line',
  'aio-issues-cluster',
  'aio-issues-far-cluster',
  'aio-issues-circle',
  'aio-issues-circle-far',
  'aio-issues-focus',
  'aio-issues-focus-far',
];
/** The lowest issue layer (the heat map): overlays go under it. */
const OVERLAY_BEFORE = 'aio-issues-heat';

/** Overlay ink: the dark Mission tokens, because the street map under them is always dark. */
const INK = MAP_INK;

const SRC = {
  flights: 'aio-flights',
  drone: 'aio-drone',
  issues: 'aio-issues',
  /** Shaped issues' points: they cluster less far, their polygons take over close in. */
  issuesFar: 'aio-issues-far',
  issuesFocus: 'aio-issues-focus',
  issuesHeat: 'aio-issues-heat',
  shapes: 'aio-issue-shapes',
  view: 'aio-view3d',
  draw: 'aio-draw',
};

export interface MapControllerOptions {
  packs: readonly MapPack[];
  store: ReturnType<typeof createWorkspace>;
  showFlights: boolean;
  /** Pack base URL override (dev harness); the app uses aio://packs/. */
  packBase?: string;
  /** The current drawing seam (map sightings), read on every click. */
  draw?: () => MapDrawSeam | null;
  /** How issues are drawn (pins filter, heat map), read on every issue redraw. */
  issues?: () => MapIssueDisplay;
}

export interface MapController {
  /** The underlying MapLibre map (exports, tests, dev harness). */
  readonly map: MapLibreMap;
  resize(): void;
  /** Redraw the drawing preview and switch the cursor and double-click for drawing. */
  updateDraw(): void;
  /** Redraw the issue markers after the display settings changed. */
  updateIssues(): void;
  /** GeoJSON overlays (road centreline, PCI units, density) drawn under the issues. */
  setOverlays(overlays: readonly MapOverlay[]): void;
  /** Show only these issues (null: all). */
  setIssueFilter(only: ReadonlySet<string> | null): void;
  setIssueColor(by: IssueColorBy): void;
  /** Show the 3D camera's view wedge (default off). */
  setCameraWedge(on: boolean): void;
  /**
   * A one-shot point pick (placing a walk on the map): the next click on the map reports its
   * local point (`[x, 0, z]`) to `onPick` instead of selecting, then the pick disarms. The cursor
   * is a crosshair while armed; Escape cancels (`onCancel`). A new pick replaces a waiting one
   * (without its `onCancel`). Returns a function that disarms it. Needs a project with a map
   * projection; until then clicks are ignored while armed.
   */
  pickPoint(onPick: (local: Vec3) => void, onCancel?: () => void): () => void;
  /**
   * A live pointer session (placing a walk): hover points, clicks and draggable handles, all in
   * local coordinates. It stays armed until the returned function is called (it never disarms
   * itself); the cursor is a crosshair (a grab hand over a handle) and a double click does not
   * zoom. A press on a handle drags it with map panning off; Escape calls `onCancel`. A new
   * session replaces the old one, and it replaces a waiting `pickPoint` (one owner of the pointer
   * at a time). Needs a project with a map projection; events are ignored until there is one.
   */
  pointerSession(s: MapPointerSession): () => void;
  /**
   * Keep the map alive but off screen (the stage shows only its 3D view): it stops following the
   * workspace and the 3D camera, so it does no drawing work, and catches up when shown again.
   * Making a new MapLibre map on every return to Map cost a WebGL context and its shader programs.
   */
  setHidden(hidden: boolean): void;
  /**
   * Blend raster layers (the timelapse crossfade between two dated orthos): while set, each listed
   * layer is drawn, also when the workspace hides it (its pyramid tiles load), at the given
   * `raster-opacity` instead of its usual one. Layers not listed keep their normal display. A new
   * blend replaces the last; `null` restores the normal display.
   */
  setRasterBlend(blend: RasterBlend | null): void;
  dispose(): void;
}

/** Raster layers and the opacity each is drawn at while blended (`setRasterBlend`). */
export type RasterBlend = readonly { layerId: string; opacity: number }[];

/** A live pointer session on the map (placing a walk): hover, clicks and draggable handles. */
export interface MapPointerSession {
  /** The pointer moved over the map (not dragging): its local point; null when it left the map. */
  onMove?: (local: Vec3 | null) => void;
  /** A click on the map (not on a handle being dragged): its local point. Stays armed. */
  onClick?: (local: Vec3) => void;
  /** The handles a press can grab, in local coordinates, read on every press. */
  handles?: () => readonly { id: string; local: Vec3 }[];
  onDrag?: (id: string, local: Vec3) => void;
  onDragEnd?: (id: string, local: Vec3 | null) => void;
  /** Escape. */
  onCancel?: () => void;
}

/** Metres per screen pixel at a latitude and MapLibre zoom (512 px tiles). */
export function metresPerPx(lat: number, zoom: number): number {
  return (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/**
 * Two overlay styles that draw the same: vector layers rebuild theirs on every layer switch
 * (`styleLayers`), and re-adding the layers for that cost a style rebuild per toggle.
 */
function sameLayers(a: readonly OverlayLayer[], b: readonly OverlayLayer[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

function fc(features: Feature[]): Collection {
  return { type: 'FeatureCollection', features };
}

/** Pose samples of a flight file, smoothed like every other reader (`normaliseSamples`). */
function parsePoses(json: unknown): PoseSample[] {
  const samples = (json as { samples?: unknown } | null)?.samples;
  if (!Array.isArray(samples)) return [];
  const valid = samples.filter(
    (s): s is PoseSample =>
      typeof s === 'object' &&
      s !== null &&
      typeof (s as PoseSample).t === 'number' &&
      Array.isArray((s as PoseSample).pos) &&
      Array.isArray((s as PoseSample).q),
  );
  return normaliseSamples(valid);
}

export function createMapController(
  el: HTMLElement,
  { packs, store, showFlights, packBase, draw, issues: issueDisplay }: MapControllerOptions,
): MapController {
  installBasemap(packs, packBase ? { packBase } : {});
  const createdWithCamera = store.getState().lastCamera;
  let projectOpened = false;
  const ordered = orderPacks(packs);
  const lang = document.documentElement.lang.startsWith('ar') ? 'ar' : 'en';
  const maxZoom = Math.max(6, ...packs.map((p) => p.maxZoom));
  const home = ordered.find((p) => p.maxZoom > 6) ?? ordered[0];
  const homeBox = home?.bbox ?? [-180, -85, 180, 85];

  const map = new MapLibreMap({
    container: el,
    style: buildStyle({ lang, maxZoom }),
    bounds: [
      [homeBox[0], homeBox[1]],
      [homeBox[2], homeBox[3]],
    ],
    maxZoom: 22,
    renderWorldCopies: false,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
  });
  // Test hook: end-to-end tests query rendered features through the container.
  Object.assign(el, { __aioMap: map });
  /** The camera as a comparable key (centre and zoom). */
  const cameraKey = (): string => {
    const c = map.getCenter();
    return `${map.getZoom().toFixed(6)} ${c.lng.toFixed(7)} ${c.lat.toFixed(7)}`;
  };
  /**
   * The camera the map itself last set (at creation, or framing the project). While a walk is
   * placed on the map the person frames it: a camera that moved since is not framed over.
   */
  let ownCamera = cameraKey();
  map.addControl(new AttributionControl({ compact: true }), 'bottom-right');
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');

  let disposed = false;
  let proj: FrameProjection | null = null;
  let projectId: string | null = null;

  /** The date shift of a layer in the open project (line up dates), or null. */
  const shiftOf: ShiftOf = (layerId) => {
    const m = store.getState().project?.manifest;
    return m ? dateShiftOf(m, layerId) : null;
  };
  let rasterIds: string[] = [];
  const flights = new Map<string, { layer: VideoLayer; samples: PoseSample[] }>();
  const cleanups: (() => void)[] = [];

  const setData = (id: string, data: Collection) => {
    void map.getSource<GeoJSONSource>(id)?.setData(data);
  };

  function addOverlayLayers(): void {
    for (const id of Object.values(SRC)) {
      if (id === SRC.issues || id === SRC.issuesFar) continue;
      map.addSource(id, { type: 'geojson', data: EMPTY });
    }
    // Issues cluster on the GPU side of MapLibre: badges carry the count and the worst rank.
    // Issues with a polygon map sighting cluster only until their shapes show (SHAPE_ZOOM).
    for (const [id, maxZoom] of [
      [SRC.issues, 19],
      [SRC.issuesFar, SHAPE_ZOOM - 1],
    ] as const) {
      map.addSource(id, {
        type: 'geojson',
        data: EMPTY,
        cluster: true,
        clusterRadius: 42,
        clusterMaxZoom: maxZoom,
        clusterProperties: { top: ['max', ['get', 'rank']] },
      });
    }
    // a mark that draws nothing: orthos and their tiles go under it, drawings above
    // (`rasterBefore`)
    map.addLayer({ id: RASTERS_TOP, type: 'background', layout: { visibility: 'none' } });
    map.addLayer({
      id: 'aio-view3d-fill',
      type: 'fill',
      source: SRC.view,
      paint: { 'fill-color': INK.fg0, 'fill-opacity': 0.08 },
    });
    map.addLayer({
      id: 'aio-view3d-line',
      type: 'line',
      source: SRC.view,
      paint: { 'line-color': INK.fg0, 'line-opacity': 0.5, 'line-width': 1 },
    });
    map.addLayer({
      id: 'aio-flights-line',
      type: 'line',
      source: SRC.flights,
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
        visibility: showFlights ? 'visible' : 'none',
      },
      paint: {
        'line-color': ['case', ['get', 'active'], INK.acc, INK.fg2],
        'line-width': ['case', ['get', 'selected'], 4, ['get', 'active'], 3, 2],
        'line-opacity': ['case', ['get', 'active'], 1, 0.7],
      },
    });
    map.addLayer({
      id: 'aio-drone-footprint',
      type: 'fill',
      source: SRC.drone,
      filter: ['==', ['geometry-type'], 'Polygon'],
      layout: { visibility: showFlights ? 'visible' : 'none' },
      paint: { 'fill-color': INK.acc, 'fill-opacity': 0.18, 'fill-outline-color': INK.acc },
    });
    map.addLayer({
      id: 'aio-drone-heading',
      type: 'line',
      source: SRC.drone,
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: {
        'line-cap': 'round',
        visibility: showFlights ? 'visible' : 'none',
      },
      paint: { 'line-color': INK.accStrong, 'line-width': 3 },
    });
    map.addLayer({
      id: 'aio-drone-point',
      type: 'circle',
      source: SRC.drone,
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { visibility: showFlights ? 'visible' : 'none' },
      paint: {
        'circle-radius': 6,
        'circle-color': INK.accStrong,
        'circle-stroke-color': INK.bg0,
        'circle-stroke-width': 2,
      },
    });
    // Photo pins (clustered), under the issues.
    addPhotoPins(map);
    // Heat map above the rasters and overlays, under every marker.
    map.addLayer({
      id: 'aio-issues-heat',
      type: 'heatmap',
      source: SRC.issuesHeat,
      maxzoom: 21,
      paint: {
        'heatmap-weight': ['get', 'weight'],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 18, 2.2],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 10, 6, 15, 18, 19, 40],
        'heatmap-opacity': 0.75,
        'heatmap-color': [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0,
          'rgba(0,0,0,0)',
          0.15,
          'rgba(120,179,214,0.45)',
          0.4,
          '#ebc751',
          0.7,
          '#f48d3c',
          1,
          '#f05653',
        ],
      },
    });
    const color: ExpressionSpecification = ['get', 'sevColor'];
    map.addLayer({
      id: 'aio-issue-shape-fill',
      type: 'fill',
      source: SRC.shapes,
      minzoom: SHAPE_ZOOM,
      paint: { 'fill-color': color, 'fill-opacity': 0.16 },
    });
    map.addLayer({
      id: 'aio-issue-shape-halo',
      type: 'line',
      source: SRC.shapes,
      minzoom: SHAPE_ZOOM - 1,
      filter: ['==', ['get', 'selected'], true],
      layout: { 'line-join': 'round' },
      paint: { 'line-color': INK.fg0, 'line-width': 6, 'line-opacity': 0.9 },
    });
    map.addLayer({
      id: 'aio-issue-shape-line',
      type: 'line',
      source: SRC.shapes,
      minzoom: SHAPE_ZOOM,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': color,
        'line-width': ['case', ['get', 'selected'], 2.5, 1.8],
        'line-opacity': 0.95,
      },
    });
    const circlePaint: CircleLayerSpecification['paint'] = {
      'circle-radius': [
        'case',
        ['get', 'selected'],
        9,
        ['+', 3, ['*', 0.9, ['to-number', ['get', 'severity'], 1]]],
      ],
      'circle-color': color,
      'circle-stroke-color': ['case', ['get', 'selected'], INK.fg0, INK.bg0],
      'circle-stroke-width': ['case', ['get', 'selected'], 3, 1],
    };
    // issues without a shape are always points; shaped issues are points until their shape shows
    for (const [src, prefix, maxzoom] of [
      [SRC.issues, 'aio-issues', 24],
      [SRC.issuesFar, 'aio-issues-far', SHAPE_ZOOM],
    ] as const) {
      map.addLayer({
        id: `${prefix}-cluster`,
        type: 'circle',
        source: src,
        maxzoom,
        filter: ['has', 'point_count'],
        paint: {
          'circle-radius': ['step', ['get', 'point_count'], 10, 10, 12, 50, 15, 200, 18, 1000, 21],
          'circle-color': INK.fg2,
          'circle-stroke-color': INK.bg0,
          'circle-stroke-width': 1.5,
        },
      });
      map.addLayer({
        id: `${prefix}-count`,
        type: 'symbol',
        source: src,
        maxzoom,
        filter: ['has', 'point_count'],
        layout: {
          'text-field': ['get', 'point_count_abbreviated'],
          'text-font': ['Noto Sans Medium'],
          'text-size': 11,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': INK.bg0 },
      });
    }
    map.addLayer({
      id: 'aio-issues-circle',
      type: 'circle',
      source: SRC.issues,
      filter: ['!', ['has', 'point_count']],
      paint: circlePaint,
    });
    // Shaped issues are points until their shape shows.
    map.addLayer({
      id: 'aio-issues-circle-far',
      type: 'circle',
      source: SRC.issuesFar,
      maxzoom: SHAPE_ZOOM,
      filter: ['!', ['has', 'point_count']],
      paint: circlePaint,
    });
    // Codes only where they fit (symbol collision) and only close in.
    map.addLayer({
      id: 'aio-issues-label',
      type: 'symbol',
      source: SRC.issues,
      filter: ['!', ['has', 'point_count']],
      minzoom: 17,
      layout: {
        'text-field': ['get', 'code'],
        'text-font': ['Noto Sans Medium'],
        'text-size': 11,
        'text-offset': [0, 1.2],
        'text-anchor': 'top',
        'text-padding': 4,
      },
      paint: { 'text-color': INK.fg0, 'text-halo-color': INK.bg0, 'text-halo-width': 1.5 },
    });
    // The selected and hovered issues; a shaped one is its polygon (with a halo) close in.
    const focusPaint: CircleLayerSpecification['paint'] = {
      'circle-radius': ['case', ['get', 'selected'], 9, 7],
      'circle-color': color,
      'circle-stroke-color': ['case', ['get', 'selected'], INK.fg0, INK.bg0],
      'circle-stroke-width': ['case', ['get', 'selected'], 3, 2],
    };
    map.addLayer({
      id: 'aio-issues-focus',
      type: 'circle',
      source: SRC.issuesFocus,
      filter: ['!', ['get', 'hasShape']],
      paint: focusPaint,
    });
    map.addLayer({
      id: 'aio-issues-focus-far',
      type: 'circle',
      source: SRC.issuesFocus,
      maxzoom: SHAPE_ZOOM,
      filter: ['get', 'hasShape'],
      paint: focusPaint,
    });
    map.addLayer({
      id: 'aio-issues-focus-label',
      type: 'symbol',
      source: SRC.issuesFocus,
      layout: {
        'text-field': ['get', 'code'],
        'text-font': ['Noto Sans Medium'],
        'text-size': 12,
        'text-offset': [0, 1.3],
        'text-anchor': 'top',
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': INK.fg0, 'text-halo-color': INK.bg0, 'text-halo-width': 2 },
    });
    map.addLayer({
      id: 'aio-draw-line',
      type: 'line',
      source: SRC.draw,
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': INK.accStrong, 'line-width': 2, 'line-dasharray': [2, 1.5] },
    });
    map.addLayer({
      id: 'aio-draw-point',
      type: 'circle',
      source: SRC.draw,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 4,
        'circle-color': INK.accStrong,
        'circle-stroke-color': INK.bg0,
        'circle-stroke-width': 1.5,
      },
    });
  }

  // ----- drawing (map sightings) -----
  let lastClick: { x: number; y: number; t: number } | null = null;
  let ready = false;
  /** Kept alive but not on screen (`setHidden`): the workspace and the 3D view are not followed. */
  let offScreen = false;
  /** Brings a map that was hidden up to the workspace (set once the map has loaded). */
  let catchUp: (() => void) | null = null;
  // ----- a one-shot point pick -----
  let picking: { onPick: (local: Vec3) => void; onCancel: (() => void) | undefined } | null = null;
  function onPickKey(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || !picking) return;
    const p = picking;
    disarmPick();
    p.onCancel?.();
  }
  function disarmPick(): void {
    if (!picking) return;
    picking = null;
    window.removeEventListener('keydown', onPickKey);
    const drawing = draw?.()?.mode != null;
    map.getCanvas().style.cursor = drawing ? 'crosshair' : '';
    // double click zooms again, unless a drawing still wants it
    if (!drawing) map.doubleClickZoom.enable();
  }
  function pickPoint(onPick: (local: Vec3) => void, onCancel?: () => void): () => void {
    stopSession();
    disarmPick();
    const armed = { onPick, onCancel };
    picking = armed;
    window.addEventListener('keydown', onPickKey);
    map.getCanvas().style.cursor = 'crosshair';
    // a double click while picking is two picks at most, never a zoom
    map.doubleClickZoom.disable();
    return () => {
      if (picking === armed) disarmPick();
    };
  }

  // ----- a live pointer session (placing a walk) -----
  /** A press this close to a handle (screen px) grabs it. */
  const HANDLE_PX = 12;
  let session: MapPointerSession | null = null;
  let grabbed: { id: string; last: Vec3 | null } | null = null;
  /**
   * The press that ended was a handle grab: MapLibre still sends a click after a press that moved
   * less than 3 px, and that click is part of the drag, not a click of its own. Reset on every
   * press.
   */
  let swallowClick = false;

  function handleAt(point: { x: number; y: number }): string | null {
    if (!session?.handles || !proj) return null;
    let best: string | null = null;
    let bestD = HANDLE_PX;
    for (const h of session.handles()) {
      const p = map.project(proj.toLonLat(h.local));
      const d = Math.hypot(p.x - point.x, p.y - point.y);
      if (d <= bestD) {
        best = h.id;
        bestD = d;
      }
    }
    return best;
  }
  function endGrab(): void {
    const g = grabbed;
    if (!g) return;
    grabbed = null;
    swallowClick = true;
    window.removeEventListener('mouseup', onWindowUp);
    map.dragPan.enable();
    session?.onDragEnd?.(g.id, g.last);
  }
  const onWindowUp = (): void => {
    endGrab();
  };
  function onSessionKey(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || !session) return;
    // taken here: the placing strip's own Escape listener must not act on it a second time
    e.preventDefault();
    const s = session;
    endGrab();
    s.onCancel?.();
  }
  function stopSession(): void {
    if (!session) return;
    endGrab();
    session = null;
    swallowClick = false;
    window.removeEventListener('keydown', onSessionKey);
    const drawing = draw?.()?.mode != null || picking !== null;
    map.getCanvas().style.cursor = drawing ? 'crosshair' : '';
    if (!drawing) map.doubleClickZoom.enable();
  }
  function pointerSession(s: MapPointerSession): () => void {
    disarmPick();
    stopSession();
    session = s;
    window.addEventListener('keydown', onSessionKey);
    map.getCanvas().style.cursor = 'crosshair';
    // a double click while placing is two clicks at most, never a zoom
    map.doubleClickZoom.disable();
    return () => {
      if (session === s) stopSession();
    };
  }
  function onSessionDown(e: MapLayerMouseEvent): void {
    if (!session) return;
    swallowClick = false;
    const id = handleAt(e.point);
    if (id === null) return;
    // the handle moves, the map does not
    e.preventDefault();
    grabbed = { id, last: null };
    map.dragPan.disable();
    window.addEventListener('mouseup', onWindowUp);
  }
  function onSessionMove(e: MapLayerMouseEvent): void {
    if (!session || !proj) return;
    const local = proj.toLocal(e.lngLat.lng, e.lngLat.lat);
    if (grabbed) {
      grabbed.last = local;
      session.onDrag?.(grabbed.id, local);
      return;
    }
    map.getCanvas().style.cursor = handleAt(e.point) === null ? 'crosshair' : 'grab';
    session.onMove?.(local);
  }

  /** The draw preview on the map, as JSON: an unchanged one is not sent again. */
  let drawDrawn = EMPTY_KEY;
  function updateDraw(): void {
    const d = draw?.() ?? null;
    const on = d?.mode != null || picking !== null || session !== null;
    if (map.getSource(SRC.draw)) {
      // the stage hands a new seam on every render (during playback several times a second): a
      // preview sent again re-tiles its source in the worker and redraws the map, also hidden
      const preview = drawPreview(d?.mode ?? null, d?.vertices ?? []);
      const key = JSON.stringify(preview);
      if (key !== drawDrawn) {
        drawDrawn = key;
        setData(SRC.draw, preview);
      }
    }
    map.getCanvas().style.cursor = on ? 'crosshair' : '';
    if (on) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
  }

  // ----- project rasters -----
  async function rasterImages(layer: RasterLayer, p: FrameProjection, id: string) {
    const out: { url: string; quad: [LonLat, LonLat, LonLat, LonLat] }[] = [];
    if (layer.format === 'image' && layer.corners) {
      out.push({
        url: assetUrl(id, layer.src),
        quad: rasterQuad(shiftCorners(layer.corners, shiftOf(layer.id)), p),
      });
    } else if (layer.format === 'kit-pyramid') {
      // One coarse level stays as a backdrop (at most 16 tiles); finer tiles follow the view.
      const res = await fetch(assetUrl(id, layer.src));
      const tiles = (await res.json()) as {
        levels?: { z: number; tileSize: number; cols: number; rows: number; pattern: string }[];
        corners?: { tl: Vec3; tr: Vec3; bl: Vec3 };
      };
      // the placement is the tiles index's, else the layer's; a lined-up date moves it. The
      // pyramid index keeps the moved corners, so the finer tiles land there too.
      const placed = tiles.corners ?? layer.corners;
      const corners = placed ? shiftCorners(placed, shiftOf(layer.id)) : undefined;
      if (corners && tiles.levels?.length)
        pyramids.push({ layer, index: { levels: tiles.levels, corners } });
      const levels = [...(tiles.levels ?? [])].sort((a, b) => b.cols * b.rows - a.cols * a.rows);
      const level = levels.find((l) => l.cols * l.rows <= 16) ?? levels[levels.length - 1];
      if (!corners || !level) return out;
      const { tl, tr, bl } = corners;
      const at = (u: number, v: number): Vec3 => [
        tl[0] + (tr[0] - tl[0]) * u + (bl[0] - tl[0]) * v,
        tl[1] + (tr[1] - tl[1]) * u + (bl[1] - tl[1]) * v,
        tl[2] + (tr[2] - tl[2]) * u + (bl[2] - tl[2]) * v,
      ];
      for (let y = 0; y < level.rows; y++) {
        for (let x = 0; x < level.cols; x++) {
          const path = level.pattern
            .replace('{z}', String(level.z))
            .replace('{x}', String(x))
            .replace('{y}', String(y));
          const u0 = x / level.cols;
          const u1 = (x + 1) / level.cols;
          const v0 = y / level.rows;
          const v1 = (y + 1) / level.rows;
          out.push({
            url: assetUrl(id, { path }),
            quad: rasterQuad({ tl: at(u0, v0), tr: at(u1, v0), bl: at(u0, v1) }, p),
          });
        }
      }
    }
    return out;
  }

  /** Hidden drawings whose picture the map has not fetched: added when they are first shown. */
  const waitingRasters = new Map<string, RasterLayer>();

  /** The blended layers and their opacities (`setRasterBlend`); null: the normal display. */
  let blend: ReadonlyMap<string, number> | null = null;

  /** Whether a raster layer is off on the map: hidden in the workspace and not blended. */
  function rasterHidden(layerId: string, s: Workspace): boolean {
    return s.hidden[layerId] === true && !blend?.has(layerId);
  }

  /** The opacity a raster picture or tile draws at: the blend's, else the usual one. */
  function rasterAlpha(layer: RasterLayer, fine = false): number {
    return (
      blend?.get(layer.id) ??
      rasterOpacity(layer.role, layerDisplay.getState().byLayer[layer.id], fine)
    );
  }

  function addRasterImages(
    layer: RasterLayer,
    images: readonly { url: string; quad: [LonLat, LonLat, LonLat, LonLat] }[],
  ): void {
    images.forEach((img, i) => {
      const sid = `aio-raster-${layer.id}-${i}`;
      // a reload of the same project that overlapped this one may have added it already
      if (map.getSource(sid)) return;
      map.addSource(sid, { type: 'image', url: img.url, coordinates: img.quad });
      map.addLayer(
        {
          id: sid,
          type: 'raster',
          source: sid,
          metadata: { layerId: layer.id },
          paint: {
            'raster-opacity': rasterAlpha(layer),
            'raster-fade-duration': 0,
          },
        },
        rasterBefore(layer.role),
      );
      rasterIds.push(sid);
    });
  }

  async function loadRasters(layers: readonly RasterLayer[], p: FrameProjection, id: string) {
    const all: LonLat[] = [];
    for (const layer of layers) {
      // a hidden drawing is only placed in the bounds; its picture waits for its first show
      if (!loadsWithProject(layer, rasterHidden(layer.id, store.getState())) && layer.corners) {
        waitingRasters.set(layer.id, layer);
        all.push(...rasterQuad(shiftCorners(layer.corners, shiftOf(layer.id)), p));
        continue;
      }
      let images: Awaited<ReturnType<typeof rasterImages>> = [];
      try {
        images = await rasterImages(layer, p, id);
      } catch (e) {
        console.warn(`Map: raster ${layer.id} not shown`, e);
      }
      if (disposed || projectId !== id) return all;
      addRasterImages(layer, images);
      for (const img of images) all.push(...img.quad);
    }
    return all;
  }

  /** Fetch the picture of every waiting drawing that is shown by now. */
  function showWaitingRasters(s: Workspace): void {
    if (!proj || !projectId) return;
    for (const [id, layer] of waitingRasters) {
      if (rasterHidden(id, s) || !layer.corners) continue;
      waitingRasters.delete(id);
      addRasterImages(layer, [
        {
          url: assetUrl(projectId, layer.src),
          quad: rasterQuad(shiftCorners(layer.corners, shiftOf(layer.id)), proj),
        },
      ]);
    }
  }

  // ----- kit pyramids at full detail: the tiles of the level that matches the view -----
  const pyramids: { layer: RasterLayer; index: PyramidIndex }[] = [];
  const pyrTiles = new Map<string, { sid: string; layerId: string; z: number }>();
  const missing = new Set<string>();
  let pyrTimer: ReturnType<typeof setTimeout> | null = null;

  function dropTile(key: string): void {
    const t = pyrTiles.get(key);
    if (!t) return;
    if (map.getLayer(t.sid)) map.removeLayer(t.sid);
    if (map.getSource(t.sid)) map.removeSource(t.sid);
    pyrTiles.delete(key);
  }

  function updatePyramids(): void {
    if (!proj || !pyramids.length || !ready) return;
    const p = proj;
    const b = map.getBounds();
    const corners = [
      p.toLocal(b.getWest(), b.getNorth()),
      p.toLocal(b.getEast(), b.getNorth()),
      p.toLocal(b.getEast(), b.getSouth()),
      p.toLocal(b.getWest(), b.getSouth()),
    ];
    const view = {
      minX: Math.min(...corners.map((c) => c[0])),
      maxX: Math.max(...corners.map((c) => c[0])),
      minZ: Math.min(...corners.map((c) => c[2])),
      maxZ: Math.max(...corners.map((c) => c[2])),
    };
    const mpp = metresPerPx(map.getCenter().lat, map.getZoom());
    const keep = new Set<string>();
    const stale: string[] = [];
    for (const { layer, index } of pyramids) {
      const coarse = Math.max(...index.levels.filter((l) => l.cols * l.rows <= 16).map((l) => l.z));
      const v = pyramidView(index, view, mpp);
      const hidden = rasterHidden(layer.id, store.getState());
      for (const t of v && v.z > coarse && !hidden ? v.tiles : []) {
        const key = `${layer.id}/${t.key}`;
        keep.add(key);
        if (pyrTiles.has(key) || missing.has(key)) continue;
        const sid = `aio-pyr-${layer.id}-${t.z}-${t.x}-${t.y}`;
        map.addSource(sid, {
          type: 'image',
          url: assetUrl(projectId ?? '', { path: t.path }),
          coordinates: rasterQuad(t.corners, p),
        });
        map.addLayer(
          {
            id: sid,
            type: 'raster',
            source: sid,
            metadata: { layerId: layer.id },
            paint: {
              'raster-opacity': rasterAlpha(layer, true),
              'raster-fade-duration': 0,
            },
          },
          rasterBefore(layer.role),
        );
        pyrTiles.set(key, { sid, layerId: layer.id, z: t.z });
      }
      if (v) for (const [key, t] of pyrTiles) if (!keep.has(key) && t.z !== v.z) stale.push(key);
      for (const [key, t] of pyrTiles) if (!keep.has(key) && t.z === v?.z) dropTile(key);
      if (!v) for (const key of [...pyrTiles.keys()]) if (!keep.has(key)) dropTile(key);
    }
    // Tiles of the previous level stay a moment, under the new ones, while those load.
    if (pyrTimer) clearTimeout(pyrTimer);
    pyrTimer = setTimeout(() => {
      pyrTimer = null;
      for (const key of stale) if (!keep.has(key)) dropTile(key);
    }, 900);
  }

  function clearProject(): void {
    for (const key of [...pyrTiles.keys()]) dropTile(key);
    pyramids.length = 0;
    missing.clear();
    for (const sid of rasterIds) {
      if (map.getLayer(sid)) map.removeLayer(sid);
      if (map.getSource(sid)) map.removeSource(sid);
    }
    rasterIds = [];
    waitingRasters.clear();
    shiftedVectors.clear();
    flights.clear();
    for (const id of Object.values(SRC)) setData(id, EMPTY);
    droneDrawn = EMPTY_KEY;
    drawDrawn = EMPTY_KEY;
  }

  // ----- flights -----
  async function loadFlights(layers: readonly VideoLayer[], p: FrameProjection, id: string) {
    const all: LonLat[] = [];
    await Promise.all(
      layers.map(async (layer) => {
        try {
          const res = await fetch(assetUrl(id, layer.flight.src));
          const shift = shiftOf(layer.id);
          const samples = parsePoses(await res.json()).map((s) =>
            shift ? { ...s, pos: shiftLocal(s.pos, shift) } : s,
          );
          if (disposed || projectId !== id) return;
          flights.set(layer.id, { layer, samples });
          for (const s of samples) all.push(p.toLonLat(s.pos));
        } catch (e) {
          console.warn(`Map: flight path for ${layer.id} not shown`, e);
        }
      }),
    );
    return all;
  }

  function renderFlights(s: Workspace): void {
    if (!proj) return;
    const features: Feature[] = [];
    for (const [id, { samples }] of flights) {
      if (s.hidden[id] || samples.length < 2) continue;
      const p = proj;
      features.push({
        type: 'Feature',
        id,
        properties: {
          layerId: id,
          active: s.activeClip === id,
          selected: s.selection?.kind === 'clip' && s.selection.id === id,
        },
        geometry: { type: 'LineString', coordinates: samples.map((x) => p.toLonLat(x.pos)) },
      });
    }
    setData(SRC.flights, fc(features));
  }

  /** What the drone overlay shows now, as JSON: an unchanged drone is not sent again. */
  let droneDrawn = EMPTY_KEY;
  function setDrone(data: Collection): void {
    const key = data === EMPTY ? EMPTY_KEY : JSON.stringify(data);
    if (key === droneDrawn) return;
    droneDrawn = key;
    setData(SRC.drone, data);
  }

  function renderDrone(s: Workspace): void {
    const f = s.activeClip ? flights.get(s.activeClip) : undefined;
    if (!proj || !f || s.hidden[f.layer.id]) {
      setDrone(EMPTY);
      return;
    }
    if (!f.samples.length) {
      setDrone(EMPTY);
      return;
    }
    // the camera as every view draws it: direction keyframes (an unsaved draft first), else the
    // log turned by the clip's calibration
    // the samples carry the date shift, so the look-at targets take it too
    const keys = shiftedDirectionKeys(
      s.directionDraft?.layerId === f.layer.id
        ? s.directionDraft.keys
        : clipKeys(s.orientation, f.layer.id),
      shiftOf(f.layer.id),
    );
    // the full-rate clock: while playing the workspace's `nowMs` trails it by up to a commit
    // (COMMIT_MS), and a throttled redraw should land where the video is, not where it was
    const flightMs = nowOf(store) - f.layer.flight.startUtcMs;
    const cam = clipPoseAt(f.samples, flightMs, clipCamera(f.layer, keys));
    const pose: PoseSample = { t: flightMs, pos: cam.log.pos, q: cam.log.q };
    const height = Math.max(1, pose.pos[1]);
    const biased: PoseSample = { t: flightMs, pos: cam.pos, q: cam.q };
    const ring = footprint(biased, f.layer.lens, {
      maxRange: Math.min(3000, height * 8),
    }).map((v) => (proj ? proj.toLonLat(v) : [0, 0]));
    const first = ring[0];
    // which way the camera looks: an arrow from the drone, longer as it flies higher
    const head = headingLine(biased, Math.min(80, Math.max(12, height * 0.6)));
    setDrone(
      fc([
        ...(head
          ? [
              {
                type: 'Feature' as const,
                properties: {},
                geometry: {
                  type: 'LineString' as const,
                  coordinates: head.map((v) => (proj ? proj.toLonLat(v) : [0, 0])),
                },
              },
            ]
          : []),
        ...(first
          ? [
              {
                type: 'Feature' as const,
                properties: {},
                geometry: { type: 'Polygon' as const, coordinates: [[...ring, first]] },
              },
            ]
          : []),
        {
          type: 'Feature',
          properties: { layerId: f.layer.id },
          geometry: { type: 'Point', coordinates: proj.toLonLat(pose.pos) },
        },
      ]),
    );
  }

  // ----- photos and 360s -----
  /** The photo and 360 marker plates of the open project (they take their own clicks). */
  let media: MapMediaMarkers | null = null;
  function renderPhotos(s: Workspace): void {
    if (proj && map.getSource(PHOTO_SOURCE)) setData(PHOTO_SOURCE, photoPinData(s, proj));
    media?.update(s);
    // a photo or 360 placed, pinned or shown again widens what the home view frames
    if (proj && baseBoxPts) projectBox = bboxOf([...baseBoxPts, ...mediaPoints(s, proj)]);
  }

  // ----- issues -----
  let wedge = false;
  function applyWedge(): void {
    for (const id of ['aio-view3d-fill', 'aio-view3d-line'])
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', wedge ? 'visible' : 'none');
  }
  let issueFilter: ReadonlySet<string> | null = null;
  let issueColor: IssueColorBy = 'severity';
  let hoverIssue: string | null = null;
  /** The issues drawn last: those whose survey date is on screen in this map's store. */
  let drawnIssues: readonly Issue[] | null = null;
  /**
   * Points without a shape cluster up to z19; shaped ones until their polygons show. An issue of
   * a survey date draws only while that date is on screen (`issuesOnScreen`).
   */
  function renderIssues(s: Workspace, focusOnly = false): void {
    if (!map.getSource(SRC.issues)) return;
    const manifest = s.project?.manifest;
    const shown = issuesOnMap(issuesOnScreen(s.issues, s.dates, s.hidden), manifest);
    drawnIssues = shown;
    const f = issueFeatures(shown, {
      models: manifest?.severityModels ?? [],
      catalogues: manifest?.classCatalogues ?? [],
      selectedId: s.selection?.kind === 'issue' ? s.selection.id : null,
      proj,
      shiftOf,
      only: issueFilter,
      display: issueDisplay?.() ?? ALL_ISSUES,
      hoverId: hoverIssue,
    });
    setData(SRC.issuesFocus, fc(f.focus));
    if (focusOnly) return;
    setData(SRC.issues, fc(f.points.filter((p) => !p.properties?.hasShape)));
    setData(SRC.issuesFar, fc(f.points.filter((p) => p.properties?.hasShape)));
    setData(SRC.issuesHeat, fc(f.heat));
    setData(SRC.shapes, fc(f.shapes));
  }
  function applyIssueColor(): void {
    const prop = issueColor === 'class' ? 'classColor' : 'sevColor';
    if (!map.getLayer('aio-issues-circle')) return;
    map.setPaintProperty('aio-issue-shape-fill', 'fill-color', ['get', prop]);
    map.setPaintProperty('aio-issue-shape-line', 'line-color', ['get', prop]);
    for (const id of [
      'aio-issues-circle',
      'aio-issues-circle-far',
      'aio-issues-focus',
      'aio-issues-focus-far',
    ])
      map.setPaintProperty(id, 'circle-color', ['get', prop]);
  }

  // ----- GeoJSON overlays (props and manifest vector layers) -----
  interface Mounted {
    overlay: MapOverlay;
    layerIds: string[];
  }
  const mounted = new Map<string, Mounted>();
  let propOverlays: readonly MapOverlay[] = [];
  let vectorOverlays: MapOverlay[] = [];

  function unmount(id: string): void {
    const m = mounted.get(id);
    if (!m) return;
    for (const l of m.layerIds) if (map.getLayer(l)) map.removeLayer(l);
    if (map.getSource(`aio-ov-${id}`)) map.removeSource(`aio-ov-${id}`);
    mounted.delete(id);
  }

  function mountLayers(o: MapOverlay): string[] {
    const ids: string[] = [];
    for (const l of o.layers) {
      const lid = `aio-ov-${o.id}-${l.id}`;
      map.addLayer(
        {
          id: lid,
          type: l.type,
          source: `aio-ov-${o.id}`,
          ...(l.paint ? { paint: l.paint } : {}),
          layout: { ...(l.layout ?? {}), visibility: o.visible === false ? 'none' : 'visible' },
          ...(l.filter ? { filter: l.filter } : {}),
          ...(l.minzoom !== undefined ? { minzoom: l.minzoom } : {}),
          ...(l.maxzoom !== undefined ? { maxzoom: l.maxzoom } : {}),
        } as AddLayerObject,
        l.above ? 'aio-draw-line' : OVERLAY_BEFORE,
      );
      ids.push(lid);
    }
    return ids;
  }

  function syncOverlays(): void {
    if (!ready) return;
    const wanted = [...vectorOverlays, ...propOverlays];
    const ids = new Set(wanted.map((o) => o.id));
    for (const id of [...mounted.keys()]) if (!ids.has(id)) unmount(id);
    for (const o of wanted) {
      const m = mounted.get(o.id);
      const sid = `aio-ov-${o.id}`;
      if (!m) {
        map.addSource(sid, { type: 'geojson', data: o.data });
        mounted.set(o.id, { overlay: o, layerIds: mountLayers(o) });
        continue;
      }
      if (m.overlay.data !== o.data) void map.getSource<GeoJSONSource>(sid)?.setData(o.data);
      if (m.overlay.layers !== o.layers && !sameLayers(m.overlay.layers, o.layers)) {
        for (const l of m.layerIds) if (map.getLayer(l)) map.removeLayer(l);
        m.layerIds = mountLayers(o);
      } else if ((m.overlay.visible !== false) !== (o.visible !== false)) {
        for (const l of m.layerIds)
          map.setLayoutProperty(l, 'visibility', o.visible === false ? 'none' : 'visible');
      }
      m.overlay = o;
    }
  }

  function overlayAt(
    e: MapLayerMouseEvent,
  ): { o: MapOverlay; props: Record<string, unknown> } | null {
    const layers = [...mounted.values()]
      .filter((m) => m.overlay.visible !== false && (m.overlay.onClick ?? m.overlay.tooltip))
      .flatMap((m) => m.layerIds)
      .filter((l) => map.getLayer(l));
    if (!layers.length) return null;
    const hit = map.queryRenderedFeatures(e.point, { layers })[0];
    if (!hit) return null;
    const id = hit.layer.id;
    const m = [...mounted.values()].find((x) => x.layerIds.includes(id));
    return m ? { o: m.overlay, props: hit.properties } : null;
  }

  /** Lined-up vector layers: their GeoJSON fetched once per shift and rewritten (null: loading). */
  const shiftedVectors = new Map<string, FeatureCollection | null>();

  function shiftedVectorData(l: VectorLayer, id: string, shift: DateShift): FeatureCollection {
    const key = `${l.id}|${shiftKey(shift)}`;
    const hit = shiftedVectors.get(key);
    if (hit) return hit;
    if (hit === undefined && proj) {
      shiftedVectors.set(key, null);
      const p = proj;
      void fetch(assetUrl(id, l.src))
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
          return res.json() as Promise<GeoJSON.GeoJSON>;
        })
        .then((gj) => {
          if (disposed || projectId !== id) return;
          const moved = shiftedGeoJson(gj, shift, p);
          shiftedVectors.set(
            key,
            moved.type === 'FeatureCollection'
              ? moved
              : fc([
                  moved.type === 'Feature'
                    ? moved
                    : { type: 'Feature', properties: {}, geometry: moved },
                ]),
          );
          applyVisibility(store.getState());
        })
        .catch((e: unknown) => {
          // forget the marker: the next sync tries again
          shiftedVectors.delete(key);
          console.warn(`Map: vector ${l.id} not shown`, e);
        });
    }
    // not the unshifted drawing while the moved one loads
    return EMPTY;
  }

  function vectorOverlaysFor(layers: readonly Layer[], id: string, s: Workspace): MapOverlay[] {
    return layers
      .filter((l): l is VectorLayer => l.kind === 'vector')
      .map((l) => {
        const shift = shiftOf(l.id);
        return {
          id: `layer-${l.id}`,
          data: shift ? shiftedVectorData(l, id, shift) : assetUrl(id, l.src),
          layers: styleLayers(l.style),
          visible: !s.hidden[l.id],
        };
      });
  }

  // ----- hover tooltip over issues and overlays -----
  /** The hover redraw waiting for the next frame (cancelled on dispose). */
  let hoverRaf = 0;
  const tip = new Popup({
    closeButton: false,
    closeOnClick: false,
    className: 'aio-map-tip',
    offset: 12,
    maxWidth: '320px',
  });
  function onHover(e: MapLayerMouseEvent): void {
    if (draw?.()?.mode) {
      tip.remove();
      return;
    }
    const issueLayers = ISSUE_LAYERS.filter((l) => map.getLayer(l));
    const hit = issueLayers.length
      ? map.queryRenderedFeatures(e.point, { layers: issueLayers })[0]
      : undefined;
    let text: string | null;
    if (hit && 'point_count' in hit.properties) {
      text = `${String(hit.properties.point_count)} issues: click to expand`;
    } else if (hit) {
      const p = hit.properties as { code?: string; title?: string; severityLabel?: string };
      text = `${p.code ?? ''} · ${p.title ?? ''}${p.severityLabel ? `\n${p.severityLabel}` : ''}`;
    } else {
      const ov = overlayAt(e);
      text = ov?.o.tooltip?.(ov.props) ?? null;
    }
    map.getCanvas().style.cursor = hit || text ? 'pointer' : '';
    if (!text) {
      tip.remove();
      return;
    }
    const el = document.createElement('div');
    el.textContent = text;
    el.style.whiteSpace = 'pre-line';
    tip.setLngLat(e.lngLat).setDOMContent(el).addTo(map);
  }

  /** Cluster badges take the colour of their worst member, from the project's models. */
  function paintClusters(s: Workspace): void {
    if (!map.getLayer('aio-issues-cluster')) return;
    const pairs = severityRankColors(s.project?.manifest.severityModels ?? []);
    const color = pairs.length
      ? (['match', ['get', 'top'], ...pairs.flat(), INK.fg2] as unknown as ExpressionSpecification)
      : INK.fg2;
    for (const id of ['aio-issues-cluster', 'aio-issues-far-cluster'])
      if (map.getLayer(id)) map.setPaintProperty(id, 'circle-color', color);
  }

  /** Drawings follow the opacity the person chose (`layerDisplay`), blended layers the blend's. */
  function applyRasterDisplay(): void {
    const layers = store.getState().project?.manifest.layers ?? [];
    const set = (sid: string, fine: boolean) => {
      const layerId = (map.getLayer(sid)?.metadata as { layerId?: string } | undefined)?.layerId;
      const layer = layers.find((l) => l.id === layerId);
      if (layer?.kind !== 'raster') return;
      map.setPaintProperty(sid, 'raster-opacity', rasterAlpha(layer, fine));
    };
    for (const sid of rasterIds) set(sid, false);
    for (const t of pyrTiles.values()) set(t.sid, true);
  }

  /** Rasters on or off (workspace `hidden`, unless blended); waiting drawings and tiles follow. */
  function applyRasterVisibility(s: Workspace): void {
    showWaitingRasters(s);
    for (const sid of rasterIds) {
      const layerId = (map.getLayer(sid)?.metadata as { layerId?: string } | undefined)?.layerId;
      if (layerId)
        map.setLayoutProperty(sid, 'visibility', rasterHidden(layerId, s) ? 'none' : 'visible');
    }
    updatePyramids();
  }

  function applyVisibility(s: Workspace): void {
    applyRasterVisibility(s);
    const project = s.project;
    if (project) {
      vectorOverlays = vectorOverlaysFor(project.manifest.layers, project.id, s);
      syncOverlays();
    }
  }

  // ----- 3D camera view wedge -----
  function renderView(scene: SceneHandle | null): void {
    if (!proj || !scene) {
      setData(SRC.view, EMPTY);
      return;
    }
    const cam = scene.camera;
    const pos = cam.position;
    const dir = cam.getWorldDirection(new Vector3());
    const heading = Math.atan2(dir.x, -dir.z);
    const len = Math.min(2000, Math.max(60, pos.y * 2));
    const half = (((cam.fov * cam.aspect) / 2) * Math.PI) / 180;
    const pt = (a: number): Vec3 => [pos.x + Math.sin(a) * len, 0, pos.z - Math.cos(a) * len];
    const p = proj;
    const ring = [
      [pos.x, 0, pos.z] as Vec3,
      pt(heading - Math.min(half, 1.3)),
      pt(heading + Math.min(half, 1.3)),
    ].map((v) => p.toLonLat(v));
    const first = ring[0];
    if (!first) return;
    setData(
      SRC.view,
      fc([
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [[...ring, first]] },
        },
      ]),
    );
  }

  // ----- project lifecycle -----
  async function openProject(s: Workspace): Promise<void> {
    clearProject();
    // the last project's frame goes with it: a resize while this one loads frames nothing
    projectBox = null;
    baseBoxPts = null;
    framedHome = false;
    // the camera request standing when the map was created; a later one (made while the style and
    // the project load) is shown instead of the project's extent
    const startCamera = projectOpened ? s.lastCamera : createdWithCamera;
    projectOpened = true;
    const project = s.project;
    projectId = project?.id ?? null;
    proj = project ? frameProjection(project.manifest.crs, project.manifest.origin) : null;
    media?.dispose();
    media = null;
    if (!project || !proj) return;
    const id = project.id;
    media = new MapMediaMarkers({
      map,
      proj,
      url: (src) => assetUrl(id, src),
      // a pick, a pointer session or a drawing takes every click (onClick)
      busy: () => picking !== null || session !== null || draw?.()?.mode != null,
    });
    const layers = project.manifest.layers;
    const rasters = layers.filter((l): l is RasterLayer => l.kind === 'raster');
    // a flight of a space with its own frame is metres of that space (a confined-space flight
    // video): read with the project's projection it would land far from the site, draw a line
    // there and stretch the box the map frames. The map has no place for it (`isLocalFrame`).
    const videos = layers.filter(
      (l): l is VideoLayer => l.kind === 'video' && !isLocalFrame(project.manifest, l),
    );
    const [rasterPts, flightPts] = await Promise.all([
      loadRasters(rasters, proj, id),
      loadFlights(videos, proj, id),
    ]);
    if (disposed || projectId !== id) return;
    const now = store.getState();
    renderFlights(now);
    renderDrone(now);
    renderPhotos(now);
    paintClusters(now);
    renderIssues(now);
    applyVisibility(now);
    const issuePts = issuesOnMap(now.issues, project.manifest)
      .map((i) => issueAnchor(i, proj, shiftOf))
      .filter((x): x is LonLat => !!x);
    baseBoxPts = [...rasterPts, ...flightPts, ...issuePts];
    projectBox = bboxOf([...baseBoxPts, ...mediaPoints(now, proj)]);
    // a camera request made while the map was starting (the agent's fly_to) wins over the start view
    if (now.lastCamera && now.lastCamera !== startCamera) {
      followCamera(now);
      return;
    }
    // a walk is being placed here and the person has framed the map: keep their view
    if (session && cameraKey() !== ownCamera) return;
    const fit = homeCamera();
    if (fit) map.jumpTo(fit);
    else map.jumpTo({ center: proj.toLonLat([0, 0, 0]), zoom: 15 });
    ownCamera = cameraKey();
    framedHome = fit !== null;
  }

  /** What the project covers (rasters, flights, issues, photos, 360s), for the home view. */
  let projectBox: ReturnType<typeof bboxOf> = null;
  /** The rasters, flights and issues of the box; the photos and 360s are added as they change. */
  let baseBoxPts: (readonly [number, number])[] | null = null;
  /** The camera is the project's home framing the map set itself: a resize frames it again. */
  let framedHome = false;

  /** The camera that frames the project in the map as it is sized now, or null. */
  function homeCamera(): FitCamera | null {
    if (!projectBox) return null;
    const canvas = map.getCanvas();
    return fitFor([projectBox], { width: canvas.clientWidth, height: canvas.clientHeight });
  }

  // While the camera is still the map's own home framing, a new map size frames the project again
  // (the side panel opening, the window resized, Split). Once the person moves it, it stays.
  map.on('resize', () => {
    if (!framedHome || cameraKey() !== ownCamera) {
      framedHome = false;
      return;
    }
    const fit = homeCamera();
    if (!fit) return;
    map.jumpTo(fit);
    ownCamera = cameraKey();
  });

  /** A camera request (fly to a point or an issue) moves the map too; the 3D view consumes it. */
  function followCamera(s: Workspace): void {
    const req = s.lastCamera;
    if (!req || !proj) return;
    const t = req.target;
    if (t.kind === 'home') {
      const fit = homeCamera();
      if (fit) {
        // framed again once it lands where it was sent (the person may take the camera on the way)
        map.once('moveend', () => {
          const c = map.getCenter();
          if (
            Math.abs(map.getZoom() - fit.zoom) > 1e-3 ||
            Math.abs(c.lng - fit.center[0]) > 1e-7 ||
            Math.abs(c.lat - fit.center[1]) > 1e-7
          )
            return;
          // the map may have changed size on the way: land on the frame for the size it has now
          const now = homeCamera();
          if (now) map.jumpTo(now);
          ownCamera = cameraKey();
          framedHome = true;
        });
        map.easeTo({ ...fit, duration: ms(500) });
      }
    } else if (t.kind === 'site') {
      // Centre on project: the origin, close enough to see the site
      map.easeTo({ center: proj.toLonLat([0, 0, 0]), zoom: 16, duration: ms(500) });
    } else if (t.kind === 'point') {
      const at = proj.toLonLat(t.p);
      const d = t.distance;
      let zoom = map.getZoom();
      if (d !== undefined) {
        const wantMpp = (d * 1.5) / Math.max(200, map.getCanvas().clientWidth);
        zoom = Math.log2((40_075_016.686 * Math.cos((at[1] * Math.PI) / 180)) / (512 * wantMpp));
      }
      map.easeTo({ center: at, zoom: Math.min(22, Math.max(3, zoom)), duration: ms(500) });
    } else if (t.kind === 'box') {
      const a = proj.toLonLat(t.min);
      const b = proj.toLonLat(t.max);
      map.fitBounds(
        [
          [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
          [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
        ],
        { padding: 40, maxZoom: 19, duration: ms(500) },
      );
    } else if (t.selection.kind === 'issue') {
      const id = t.selection.id;
      const issue = s.issues.find((i) => i.id === id);
      if (issue && issuesOnMap([issue], s.project?.manifest).length > 0) focusIssueOnMap(issue);
    }
  }

  function focusIssueOnMap(issue: Issue): void {
    const b = issueShapeBounds(issue, proj, shiftOf);
    if (b) {
      // Small defects get context around them; large ones fill the view.
      const padM = 4;
      const dLat = padM / 111_000;
      const dLon = padM / (111_000 * Math.cos((b[1] * Math.PI) / 180));
      map.fitBounds(
        [
          [b[0] - dLon, b[1] - dLat],
          [b[2] + dLon, b[3] + dLat],
        ],
        { padding: 60, maxZoom: 22, duration: ms(600) },
      );
      return;
    }
    const at = issueAnchor(issue, proj, shiftOf);
    if (at) map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 18), duration: ms(500) });
  }

  function focusSelection(s: Workspace): void {
    if (s.selection?.kind !== 'issue') return;
    const id = s.selection.id;
    const issue = issuesOnMap(s.issues, s.project?.manifest).find((i) => i.id === id);
    const at = issue ? issueAnchor(issue, proj, shiftOf) : null;
    if (at && !map.getBounds().contains(at)) map.easeTo({ center: at, duration: ms(300) });
  }

  // ----- clicks -----
  function onClick(e: MapLayerMouseEvent): void {
    if (picking) {
      // armed for a point: this click is it, not a selection
      if (!proj) return;
      const p = picking;
      disarmPick();
      p.onPick(proj.toLocal(e.lngLat.lng, e.lngLat.lat));
      return;
    }
    if (session) {
      // a session takes every click, except the one MapLibre sends after a handle grab that
      // moved less than 3 px (that press was a drag)
      if (swallowClick) {
        swallowClick = false;
        return;
      }
      if (proj) session.onClick?.(proj.toLocal(e.lngLat.lng, e.lngLat.lat));
      return;
    }
    const d = draw?.() ?? null;
    if (d?.mode) {
      const at = { x: e.point.x, y: e.point.y, t: performance.now() };
      const repeat = isRepeatClick(lastClick, at);
      lastClick = at;
      if (!repeat)
        d.onClick([e.lngLat.lng, e.lngLat.lat], {
          x: e.originalEvent.clientX,
          y: e.originalEvent.clientY,
        });
      return;
    }
    // photos and 360s are marker plates that take their own clicks (mediaMarkers.ts)
    const hit = map.queryRenderedFeatures(e.point, {
      layers: ISSUE_LAYERS.concat('aio-drone-point', 'aio-flights-line').filter((l) =>
        map.getLayer(l),
      ),
    })[0];
    const props = hit?.properties as
      { issueId?: string; layerId?: string; cluster_id?: number } | undefined;
    const st = store.getState();
    const ov = props ? null : overlayAt(e);
    if (props?.cluster_id !== undefined && hit?.geometry.type === 'Point') {
      // Expand a badge: zoom to where it splits.
      const center = hit.geometry.coordinates as [number, number];
      const src = map.getSource<GeoJSONSource>(hit.source);
      void src?.getClusterExpansionZoom(props.cluster_id).then((zoom) => {
        map.easeTo({ center, zoom: Math.min(zoom, 20), duration: ms(400) });
      });
    } else if (props?.issueId) {
      st.select({ kind: 'issue', id: props.issueId });
    } else if (props?.layerId) {
      st.setActiveClip(props.layerId);
      st.select({ kind: 'clip', id: props.layerId });
    } else if (ov?.o.onClick) {
      ov.o.onClick(ov.props, [e.lngLat.lng, e.lngLat.lat]);
    } else if (e.originalEvent.altKey && proj) {
      // Alt+click: move the 3D camera to this ground point.
      st.flyTo({ kind: 'point', p: proj.toLocal(e.lngLat.lng, e.lngLat.lat) });
    }
  }

  map.on('load', () => {
    if (disposed) return;
    addOverlayLayers();
    ready = true;
    map.on('click', onClick);
    map.on('dblclick', (e) => {
      const d = draw?.() ?? null;
      if (!d?.mode) return;
      e.preventDefault();
      d.onFinish();
    });
    const drawing = () => picking !== null || session !== null || draw?.()?.mode != null;
    for (const id of ['aio-flights-line', 'aio-drone-point']) {
      map.on('mouseenter', id, () => {
        if (!drawing()) map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', id, () => {
        if (!drawing()) map.getCanvas().style.cursor = '';
      });
    }
    cleanups.push(() => {
      if (hoverRaf) cancelAnimationFrame(hoverRaf);
    });
    map.on('mousedown', onSessionDown);
    map.on('mouseup', () => {
      endGrab();
    });
    map.on('mouseout', () => {
      if (session && !grabbed) session.onMove?.(null);
    });
    map.on('mousemove', (e) => {
      if (session) {
        onSessionMove(e);
        return;
      }
      if (drawing()) return;
      if (hoverRaf) cancelAnimationFrame(hoverRaf);
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        onHover(e);
      });
    });
    map.on('mouseout', () => tip.remove());
    // A tile of a pyramid that is not in the package (outside the survey) is not asked for again.
    map.on('error', (e: { sourceId?: string; error?: unknown }) => {
      const sid = e.sourceId;
      if (sid?.startsWith('aio-pyr-')) {
        for (const [key, t] of pyrTiles)
          if (t.sid === sid) {
            missing.add(key);
            dropTile(key);
          }
        return;
      }
      console.error('Map error', e.error ?? e);
    });
    map.on('moveend', () => {
      updatePyramids();
    });
    applyIssueColor();
    applyWedge();
    syncOverlays();
    updateDraw();
    // Hover shows a pin's code wherever it is.
    for (const layer of ['aio-issues-circle', 'aio-issues-circle-far']) {
      map.on('mousemove', layer, (e) => {
        const id = (e.features?.[0]?.properties as { issueId?: string } | undefined)?.issueId;
        if (id && id !== hoverIssue) {
          hoverIssue = id;
          renderIssues(store.getState(), true);
        }
      });
      map.on('mouseleave', layer, () => {
        if (hoverIssue === null) return;
        hoverIssue = null;
        renderIssues(store.getState(), true);
      });
    }

    let prev = store.getState();
    void openProject(prev);
    let frame = 0;
    let droneTimer: ReturnType<typeof setTimeout> | undefined;
    let droneAt = -Infinity;
    const drawDrone = () => {
      frame = 0;
      droneAt = performance.now();
      renderDrone(store.getState());
    };
    /** The next drone redraw: on the next frame, but not sooner than `DRONE_MS` after the last. */
    const queueDrone = () => {
      if (frame || droneTimer !== undefined) return;
      const wait = droneAt + DRONE_MS - performance.now();
      if (wait <= 0) {
        frame = requestAnimationFrame(drawDrone);
        return;
      }
      droneTimer = setTimeout(() => {
        droneTimer = undefined;
        if (!disposed && !offScreen) frame = requestAnimationFrame(drawDrone);
      }, wait);
    };
    cleanups.push(layerDisplay.subscribe(applyRasterDisplay));
    const follow = (s: Workspace) => {
      // hidden, the map lets the workspace run on; it catches up from `prev` when shown
      if (offScreen) return;
      const last = prev;
      prev = s;
      if (s.project !== last.project) {
        paintClusters(s);
        void openProject(s);
        return;
      }
      if (s.issues !== last.issues || s.selection !== last.selection) renderIssues(s);
      // a layer switch redraws the issues only when it puts a date's issues on or off screen
      else if (
        (s.hidden !== last.hidden || s.dates !== last.dates) &&
        !sameItems(
          issuesOnMap(issuesOnScreen(s.issues, s.dates, s.hidden), s.project?.manifest),
          drawnIssues ?? s.issues,
        )
      )
        renderIssues(s);
      if (
        s.selection !== last.selection ||
        s.hidden !== last.hidden ||
        s.orientation !== last.orientation
      )
        renderPhotos(s);
      if (
        s.activeClip !== last.activeClip ||
        s.selection !== last.selection ||
        s.hidden !== last.hidden
      )
        renderFlights(s);
      if (s.hidden !== last.hidden) applyVisibility(s);
      if (s.selection !== last.selection) focusSelection(s);
      if (s.lastCamera !== last.lastCamera) followCamera(s);
      if (
        s.nowMs !== last.nowMs ||
        s.activeClip !== last.activeClip ||
        s.hidden !== last.hidden ||
        s.directionDraft !== last.directionDraft ||
        s.orientation !== last.orientation
      )
        queueDrone();
    };
    cleanups.push(store.subscribe(follow));
    catchUp = () => {
      follow(store.getState());
      renderView(getActiveScene());
      // a drone redraw that waited out the hidden time
      queueDrone();
    };

    // Mirror the 3D camera as a view wedge, at most 10 times a second.
    let unFrame: (() => void) | null = null;
    const attach = (scene: SceneHandle | null) => {
      unFrame?.();
      unFrame = null;
      renderView(scene);
      if (!scene) return;
      let last = 0;
      unFrame = scene.onFrame(() => {
        if (offScreen) return;
        const t = performance.now();
        if (t - last < 100) return;
        last = t;
        renderView(scene);
      });
    };
    const offScene = onActiveScene(attach);
    attach(getActiveScene());
    cleanups.push(
      offScene,
      () => unFrame?.(),
      () => {
        if (frame) cancelAnimationFrame(frame);
        clearTimeout(droneTimer);
      },
    );
  });

  return {
    map,
    resize: () => {
      map.resize();
    },
    updateDraw: () => {
      if (ready) updateDraw();
    },
    updateIssues: () => {
      if (ready) renderIssues(store.getState());
    },
    setOverlays: (overlays) => {
      propOverlays = overlays;
      syncOverlays();
    },
    setIssueFilter: (only) => {
      issueFilter = only;
      if (ready) renderIssues(store.getState());
    },
    setIssueColor: (by) => {
      issueColor = by;
      applyIssueColor();
    },
    setCameraWedge: (on) => {
      wedge = on;
      applyWedge();
    },
    setHidden: (on) => {
      if (offScreen === on) return;
      offScreen = on;
      if (!on && !disposed) catchUp?.();
    },
    setRasterBlend: (next) => {
      if (disposed) return;
      const was = blend;
      blend = next ? new Map(next.map((b) => [b.layerId, b.opacity])) : null;
      // a new set of layers shows or hides pictures; a step of the same blend moves opacities only
      const sameSet =
        (was?.size ?? 0) === (blend?.size ?? 0) &&
        [...(blend?.keys() ?? [])].every((id) => was?.has(id));
      if (!sameSet && ready) applyRasterVisibility(store.getState());
      applyRasterDisplay();
    },
    pickPoint,
    pointerSession,
    dispose: () => {
      if (disposed) return;
      stopSession();
      disarmPick();
      disposed = true;
      ready = false;
      if (pyrTimer) clearTimeout(pyrTimer);
      tip.remove();
      for (const c of cleanups.splice(0)) c();
      media?.dispose();
      media = null;
      map.remove();
      // The container may outlive the map (a detached tree a listener still holds): drop the test
      // hook so it does not keep the map, its style and its WebGL context alive.
      Reflect.deleteProperty(el, '__aioMap');
      flights.clear();
      mounted.clear();
      pyramids.length = 0;
      pyrTiles.clear();
    },
  };
}
