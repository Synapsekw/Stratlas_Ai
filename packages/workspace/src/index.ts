import type {
  AssetRef,
  DirectionKey,
  Issue,
  OrientationFile,
  ProjectManifest,
  Vec3,
  WindowKind,
} from '@aio/schema';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CaptureIndex } from './captures';
import { bindClock, clockOf, createClock, shouldCommit, type ClockState } from './clock';
import { clipStartMs } from './timeline';

export type SelectionKind = 'asset' | 'issue' | 'clip' | 'photo' | 'layer' | 'pano';

export interface Selection {
  kind: SelectionKind;
  id: string;
  /** Optional layer the selection belongs to (mesh node, photo set, video layer). */
  layer?: string;
}

export interface OpenProject {
  /** Stable id used in aio://project/<id>/ URLs. */
  id: string;
  root: string;
  manifest: ProjectManifest;
}

/** Source photograph for an indoor inspection view. */
export interface InspectionView {
  issueId: string;
  layer: string;
  photo: string;
  flight?: string;
}

/** A request for the 3D camera; the scene consumes it and clears it. */
export interface CameraRequest {
  seq: number;
  target:
    | {
        kind: 'point';
        p: Vec3;
        distance?: number;
        /**
         * Direction from the point to the camera (local frame, any length). Absent: keep the
         * current viewing direction.
         */
        dir?: Vec3;
        /** Keep the finding and its evidence visible without drawing the cameras over it. */
        inspection?: InspectionView;
      }
    | { kind: 'selection'; selection: Selection }
    /** Frame a box in the local frame (Zoom to a dataset or a date). */
    | { kind: 'box'; min: Vec3; max: Vec3 }
    /** Changing rooms also frames the room, leaving its own section intact. */
    | { kind: 'home'; preserveSection?: boolean }
    /**
     * Centre on project: the models and clouds, else what lies within FAR_M of the origin
     * (photo places a bad GPS put far away left out), else the origin.
     */
    | { kind: 'site' };
}

export interface WorkspaceState {
  project: OpenProject | null;
  /**
   * The latest ask to open a panorama's sphere view (a Datasets row's Open): the panoramas adapter
   * of that layer enters it. `seq` makes the same pano asked twice a new request.
   */
  panoRequest: { seq: number; layer: string; id: string } | null;
  /**
   * Counts `openProject` calls (never reset, not even by `closeProject`). A change means the
   * project was opened afresh and visibility was reset from its manifest; `replaceManifest`
   * and issue edits leave it alone.
   */
  openSeq: number;
  issues: Issue[];
  /**
   * Project clock, UTC milliseconds: exact after every seek and pause, written about COMMIT_HZ
   * times a second while playing. What must follow every frame reads `clockOf(store)` (`useClock`).
   */
  nowMs: number;
  playing: boolean;
  rate: number;
  /** Video layer id whose clip drives the clock while playing. */
  activeClip: string | null;
  selection: Selection | null;
  hidden: Record<string, true>;
  /** Draw 3D photo cameras and markers for visible layers, except during inspection. */
  photoCamerasVisible: boolean;
  /**
   * The open project's survey dates and their layers (the capture index), set by the app; null
   * until it is known. Views read it with `hidden` to leave out the annotations of a date that is
   * not on screen (`issuesOnScreen`).
   */
  dates: CaptureIndex | null;
  focusedWindow: WindowKind | null;
  camera: CameraRequest | null;
  /** The latest camera request, kept after the 3D view consumes it (the map follows it). */
  lastCamera: CameraRequest | null;
  /**
   * Camera direction keyframes of one clip being edited and not saved yet (Set camera direction):
   * the 3D view and the map draw that clip's camera from them instead of the saved ones.
   */
  directionDraft: DirectionDraft | null;
  /**
   * The open project's `orientation.json` (camera directions set by hand: video direction
   * keyframes, photo corrections), or null when it has none (or it is still loading).
   */
  orientation: OrientationFile | null;
  /**
   * Whether `orientation` has been read for this open (false from every `openProject` until the
   * file is read or saved). Nothing is edited from an orientation that is not loaded.
   */
  orientationLoaded: boolean;
}

/** Unsaved direction keyframes of a clip (an empty list shows the logged direction). */
export interface DirectionDraft {
  layerId: string;
  keys: readonly DirectionKey[];
}

export interface WorkspaceActions {
  /** Open a project afresh (the open one too); its orientation is not loaded until set. */
  openProject(project: OpenProject, issues?: Issue[]): void;
  closeProject(): void;
  /**
   * Replace the open project's manifest after an edit (import, alignment). Clock, selection and
   * visibility stay; new layers saved as hidden start hidden, and a known layer the new manifest
   * saves switched off (it was saved on) is hidden at once.
   */
  replaceManifest(manifest: ProjectManifest): void;
  /** Seek: the clock and the workspace's `nowMs` move at once. */
  setTime(nowMs: number): void;
  /**
   * A playback frame: the clock moves, the workspace's `nowMs` follows about COMMIT_HZ times a
   * second (at once when not playing).
   */
  tick(nowMs: number): void;
  play(): void;
  pause(): void;
  setRate(rate: number): void;
  setActiveClip(layerId: string | null): void;
  select(selection: Selection | null): void;
  /** A display choice for this project session, independent of layer and survey visibility. */
  setPhotoCamerasVisible(visible: boolean): void;
  setLayerVisible(layerId: string, visible: boolean): void;
  /** Show or hide many layers in one update (the master and group eyes of the layer tree). */
  setLayersVisible(layerIds: readonly string[], visible: boolean): void;
  /** Show and hide layers in one update (date jumps). No-op when both lists are empty. */
  applyVisibility(show: readonly string[], hide: readonly string[]): void;
  isLayerVisible(layerId: string): boolean;
  /** The open project's capture index (null: none); the app sets it when it changes. */
  setDates(dates: CaptureIndex | null): void;
  upsertIssue(issue: Issue): void;
  removeIssue(issueId: string): void;
  focus(window: WindowKind | null): void;
  flyTo(target: CameraRequest['target']): void;
  /** Ask the panoramas adapter of `layer` to enter panorama `id`. */
  openPano(layer: string, id: string): void;
  consumeCamera(seq: number): void;
  /** Show a clip's camera from unsaved direction keyframes, or `null` for the saved ones. */
  setDirectionDraft(draft: DirectionDraft | null): void;
  /**
   * The project's orientation file after it loaded or was saved (`loaded`, default true); `null,
   * false` while it is being read again.
   */
  setOrientation(file: OrientationFile | null, loaded?: boolean): void;
}

export type Workspace = WorkspaceState & WorkspaceActions;

const initial: WorkspaceState = {
  panoRequest: null,
  project: null,
  openSeq: 0,
  issues: [],
  nowMs: 0,
  playing: false,
  rate: 1,
  activeClip: null,
  selection: null,
  hidden: {},
  photoCamerasVisible: true,
  dates: null,
  focusedWindow: null,
  camera: null,
  lastCamera: null,
  directionDraft: null,
  orientation: null,
  orientationLoaded: false,
};

export function createWorkspace(): StoreApi<Workspace> {
  let seq = 0;
  let panoSeq = 0;
  const clock = createClock(initial.nowMs);
  const moveClock = (nowMs: number) => {
    if (clock.getState().nowMs !== nowMs) clock.setState({ nowMs });
  };
  const store = createStore<Workspace>()((set, get) => ({
    ...initial,
    openProject: (project, issues = []) => {
      const firstClip = project.manifest.layers.find((l) => l.kind === 'video');
      set({
        ...initial,
        openSeq: get().openSeq + 1,
        project,
        issues,
        activeClip: firstClip?.id ?? null,
        nowMs: firstClip?.kind === 'video' ? clipStartMs(firstClip) : 0,
        hidden: Object.fromEntries(
          project.manifest.layers.filter((l) => !l.visible).map((l) => [l.id, true as const]),
        ),
      });
    },
    replaceManifest: (manifest) => {
      const { project, hidden, activeClip } = get();
      if (!project) return;
      const known = new Map(project.manifest.layers.map((l) => [l.id, l.visible]));
      // A saved cleaned copy replaces its source even if that scan was only switched on in
      // this session. Only act on arrival, so both can still be shown for comparison later.
      const cleaned = new Set(
        manifest.layers.flatMap((l) =>
          !known.has(l.id) && l.visible && l.kind === 'pointcloud' && l.derived?.kind === 'cleanup'
            ? (l.derived.source ?? [])
            : [],
        ),
      );
      const added = manifest.layers.filter(
        (l) =>
          !l.visible &&
          (known.get(l.id) !== false || (l.kind === 'pointcloud' && cleaned.has(l.id))),
      );
      const clip = activeClip ? null : manifest.layers.find((l) => l.kind === 'video');
      set({
        project: { ...project, manifest },
        ...(clip?.kind === 'video' ? { activeClip: clip.id, nowMs: clipStartMs(clip) } : {}),
        ...(added.length
          ? {
              hidden: { ...hidden, ...Object.fromEntries(added.map((l) => [l.id, true as const])) },
            }
          : {}),
      });
    },
    closeProject: () => {
      set({ ...initial, openSeq: get().openSeq });
    },
    setTime: (nowMs) => {
      moveClock(nowMs);
      set({ nowMs });
    },
    tick: (nowMs) => {
      moveClock(nowMs);
      const s = get();
      if (s.nowMs !== nowMs && shouldCommit(s.nowMs, nowMs, s.playing, s.rate)) set({ nowMs });
    },
    play: () => {
      set({ playing: true, nowMs: clock.getState().nowMs });
    },
    pause: () => {
      set({ playing: false, nowMs: clock.getState().nowMs });
    },
    setRate: (rate) => {
      if (!(rate > 0 && rate <= 16))
        throw new Error(`Playback rate must be between 0 and 16, got ${rate}`);
      set({ rate });
    },
    setActiveClip: (activeClip) => {
      set({ activeClip });
    },
    select: (selection) => {
      const target = get().camera?.target;
      const oldPhoto = target?.kind === 'point' && target.inspection;
      if (oldPhoto && (selection?.kind !== 'issue' || selection.id !== oldPhoto.issueId))
        set({ selection, camera: null });
      else set({ selection });
    },
    setPhotoCamerasVisible: (photoCamerasVisible) => {
      set({ photoCamerasVisible });
    },
    setLayerVisible: (layerId, visible) => {
      const hidden = Object.fromEntries(
        Object.entries(get().hidden).filter(([id]) => id !== layerId),
      ) as Record<string, true>;
      if (!visible) hidden[layerId] = true;
      set({ hidden });
    },
    setLayersVisible: (layerIds, visible) => {
      const before = get().hidden;
      const hidden: Record<string, true> = { ...before };
      for (const id of layerIds) {
        if (visible) Reflect.deleteProperty(hidden, id);
        else hidden[id] = true;
      }
      const changed =
        Object.keys(hidden).length !== Object.keys(before).length ||
        Object.keys(hidden).some((id) => !before[id]);
      if (changed) set({ hidden });
    },
    applyVisibility: (show, hide) => {
      if (show.length === 0 && hide.length === 0) return;
      const hidden = { ...get().hidden };
      for (const id of show) Reflect.deleteProperty(hidden, id);
      for (const id of hide) hidden[id] = true;
      set({ hidden });
    },
    isLayerVisible: (layerId) => !get().hidden[layerId],
    setDates: (dates) => {
      if (dates !== get().dates) set({ dates });
    },
    upsertIssue: (issue) => {
      const issues = get().issues.filter((i) => i.id !== issue.id);
      set({ issues: [...issues, issue] });
    },
    removeIssue: (issueId) => {
      set({ issues: get().issues.filter((i) => i.id !== issueId) });
    },
    focus: (focusedWindow) => {
      set({ focusedWindow });
    },
    flyTo: (target) => {
      seq += 1;
      const camera = { seq, target };
      set({ camera, lastCamera: camera });
    },
    openPano: (layer, id) => {
      panoSeq += 1;
      set({ panoRequest: { seq: panoSeq, layer, id } });
    },
    consumeCamera: (s) => {
      if (get().camera?.seq === s) set({ camera: null });
    },
    setDirectionDraft: (directionDraft) => {
      set({ directionDraft });
    },
    setOrientation: (orientation, orientationLoaded = true) => {
      set({ orientation, orientationLoaded });
    },
  }));
  // first listener: a `nowMs` written any other way (openProject, setState) moves the clock
  // before any other subscriber of the store runs
  store.subscribe((s, prev) => {
    if (s.nowMs !== prev.nowMs) moveClock(s.nowMs);
  });
  bindClock(store, clock);
  return store;
}

/** The app-wide workspace store. Tests create their own with createWorkspace(). */
export const workspace = createWorkspace();

export function useWorkspace<T>(selector: (s: Workspace) => T): T {
  return useStore(workspace, selector);
}

/** The app workspace's full-rate clock. */
export const clock = clockOf(workspace);

/** Follows the app's full-rate clock: for what moves with every playback frame (the playhead). */
export function useClock<T>(selector: (s: ClockState) => T): T {
  return useStore(clock, selector);
}

export {
  COMMIT_HZ,
  COMMIT_MS,
  clockOf,
  createClock,
  nowOf,
  shouldCommit,
  type ClockState,
  type ClockStore,
} from './clock';

/** aio:// URL for a project asset. Paths are relative to the project root. */
export function assetUrl(projectId: string, ref: AssetRef): string {
  if ('hash' in ref)
    return `aio://project/${encodeURIComponent(projectId)}/assets/sha256/${ref.hash}`;
  const clean = ref.path.replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.split('/').includes('..'))
    throw new Error(`Asset path "${ref.path}" may not leave the project folder`);
  return `aio://project/${encodeURIComponent(projectId)}/${clean.split('/').map(encodeURIComponent).join('/')}`;
}

export {
  canCompare,
  captureHidden,
  captureIndex,
  captureSelection,
  counterpart,
  dateSpellings,
  knownCapture,
  planDateMove,
  scopedStore,
  type CaptureHints,
  type CaptureIndex,
  type DateMove,
  type ScopedStore,
  type StoreScope,
} from './captures';

export { planFiling, recordingDay, type FilingGroup, type FilingPlan } from './surveyDays';

export {
  clipStartMs,
  clockInClip,
  extrasOf,
  followLayer,
  initialFocus,
  layerDate,
  openChange,
  snapshotPref,
  stepCapture,
  swapChange,
  visibleIn,
} from './timeline';
export type { ClipTiming, DatePref, VisibilityChange } from './timeline';

export { DATE_COLOURS, autoDateColour, dateTags } from './dateTags';
export type { DateTag } from './dateTags';

export {
  captureOnScreen,
  issueCapture,
  issueOnScreen,
  issuesByCapture,
  issuesOnScreen,
  sameItems,
  scopeOnScreen,
} from './dateVisibility';

export {
  cleanLayerDisplay,
  createLayerDisplay,
  layerDisplay,
  useLayerDisplay,
} from './layerDisplay';
export type { LayerDisplay, LayerDisplayState } from './layerDisplay';

export { captureShift, dateShiftOf, hintOnlyLayers, layerDateShifts, shiftKey } from './dateShifts';
