import { brand } from '@aio/brand';
import {
  pipelineParams,
  type AioBridge,
  type Issue,
  type IpcRequest,
  type JobEvent,
  type JobLogLine,
  type JobRecord,
  type PipelineName,
  type RuntimeInfo,
} from '@aio/schema';
import { t } from '@aio/ui';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Bridge } from './bridge';

const LOG_KEEP = 2000;

/** One pipeline with its form filled in, for the start dialog (`processing/PipelineDialog`). */
export interface JobDraft {
  pipeline: PipelineName;
  project: string;
  values: Record<string, string>;
}

/**
 * A job record as the renderer holds it: main's record plus a local mark. `quiet` is set (and
 * never cleared) for jobs started with `startQuiet`; absent means not quiet. Main never sends it.
 */
export type JobEntry = JobRecord & { quiet?: true };

/** `job` with the quiet mark of `known` (or of the quiet ids) carried over. */
function withQuiet(job: JobRecord, known?: JobEntry, ids?: readonly string[]): JobEntry {
  return known?.quiet || ids?.includes(job.id) ? { ...job, quiet: true } : job;
}

export interface JobsState {
  /** null until the first jobs:list answer. */
  runtime: RuntimeInfo | null;
  /** Newest first. */
  jobs: JobEntry[];
  logs: Record<string, JobLogLine[]>;
  selected: string | null;
  /**
   * Ids of jobs started quietly (background work): never selected, never announced. An id leaves
   * once its job has ended and been seen (`watchJobEnds`), is removed, or is gone (`pruneQuiet`).
   */
  quiet: string[];
  error: string | null;
}

export interface JobsActions {
  /** Load the list and follow jobs:event. Safe to call more than once. */
  init: () => Promise<void>;
  refresh: () => Promise<void>;
  select: (id: string | null) => Promise<void>;
  /** Start a job; returns an error sentence or null. */
  start: (req: IpcRequest<'jobs:start'>) => Promise<string | null>;
  /**
   * Start a job as background work: it joins the list but does not take the Processing selection
   * and its end is not announced. Returns the job id, or why it did not start.
   */
  /** Forget the quiet ids of jobs that are no longer at work (ended, removed or unknown). */
  pruneQuiet: () => void;
  startQuiet: (req: IpcRequest<'jobs:start'>) => Promise<{ jobId: string } | { error: string }>;
  cancel: (id: string) => Promise<string | null>;
  /**
   * Take finished jobs off the list for good (main forgets them); a job still at work is left
   * alone. Their outputs stay on disk. Returns an error sentence or null.
   */
  remove: (ids: readonly string[]) => Promise<string | null>;
  open: (id: string, what: 'output' | 'log' | 'project') => Promise<string | null>;
}

export type Jobs = JobsState & JobsActions;

/** Fold one pushed event into the list and logs (pure, for tests). */
export function applyJobEvent(
  s: Pick<JobsState, 'jobs' | 'logs'>,
  e: JobEvent,
): Pick<JobsState, 'jobs' | 'logs'> {
  if (e.type === 'update') {
    const i = s.jobs.findIndex((j) => j.id === e.job.id);
    // An invoke answer can arrive after newer pushed events; never go back in time.
    const known = s.jobs[i];
    if (known && known.updatedAt > e.job.updatedAt) return s;
    const next = withQuiet(e.job, known);
    const jobs = i < 0 ? [next, ...s.jobs] : s.jobs.map((j, k) => (k === i ? next : j));
    return { jobs, logs: s.logs };
  }
  const prev = s.logs[e.jobId] ?? [];
  const next = prev.length >= LOG_KEEP ? [...prev.slice(-LOG_KEEP + 1), e.line] : [...prev, e.line];
  return { jobs: s.jobs, logs: { ...s.logs, [e.jobId]: next } };
}

/** Pipelines that add layers to the project manifest when they finish. */
const MANIFEST_WRITERS: ReadonlySet<string> = new Set([
  'pointcloud.to_copc',
  'volumetric.build',
  'road.build',
  // M8 change: heat maps, change areas, change clouds and model deviation as derived layers
  'change.raster',
  'change.surface',
  'change.cloud',
  'change.mesh',
  // M8 models: the drawing's plan and vector layers, fitted draft parts
  'drawing.import',
  'model.fit_cloud',
  // M10 OPF: a photos layer, point clouds and rasters from an OPF project
  'opf.import',
  // Bentley: a run and a photos layer
  'bentley.import',
  // Flyability Inspector: spaces, a photos layer, clouds, paths and findings
  'flyability.import',
  // the flight videos of an Inspector import: each finished copy becomes a video layer
  'flyability.videos',
  // M10 photo products: ortho, DSM, DTM, cloud and mesh layers of a run. `photo.align` and
  // `photo.georef` write only their run folder, the tiles jobs `tilesets.json` (TILESET_WRITERS)
  // and the pack jobs the data folder, so none of them reloads the manifest.
  'photo.products',
  // Walks 360: walk.process writes only walks/<id>/, but reopening the manifest links the new
  // raw-path and orientation files into the walk's layer (`withWalkLayers` in main)
  'walk.process',
  // Drone panoramas: main files each stitch outcome into the manifest, so the renderer reloads it
  'pano.stitch',
  // Point cloud cleanup: a cleaned copy is a new layer (the noise run writes edits/ only, and the
  // reload is harmless for it)
  'pointcloud.clean',
]);

/**
 * Pipelines that add 3D Tiles to the project's `tilesets.json`: the site view lists its tilesets
 * again when one finishes (`workspace/siteTiles.ts`). `photo.products` runs `tiles.mesh` inside
 * itself for the `tiles` product.
 */
export const TILESET_WRITERS: ReadonlySet<string> = new Set([
  'tiles.mesh',
  'tiles.cloud',
  'photo.products',
]);
/** Pipelines that also write issues.json (and road.json): the open project reopens whole. */
const PROJECT_WRITERS: ReadonlySet<string> = new Set(['road.build']);

/** A project folder as a key: slashes one way, no trailing slash, lower case. */
export const folderKey = (p: string): string =>
  p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
/** Two spellings of one project folder. */
export const sameFolder = (a: string, b: string): boolean => folderKey(a) === folderKey(b);

function justFinished(
  prev: readonly JobRecord[],
  next: readonly JobRecord[],
  root: string,
  pipelines: ReadonlySet<string>,
): boolean {
  return next.some(
    (j) =>
      j.status === 'done' &&
      pipelines.has(j.pipeline) &&
      sameFolder(j.project, root) &&
      prev.find((p) => p.id === j.id)?.status !== 'done',
  );
}

/**
 * True when a job that writes the manifest of the project at `root` has just finished: the open
 * project should reload its manifest (a converted point cloud appears as a layer).
 */
export function finishedManifestJob(
  prev: readonly JobRecord[],
  next: readonly JobRecord[],
  root: string,
): boolean {
  return justFinished(prev, next, root, MANIFEST_WRITERS);
}

/**
 * True when a job that rewrites the project's issues (the road builder) has just finished: the
 * open project should reload its manifest and its issues.
 */
export function finishedProjectJob(
  prev: readonly JobRecord[],
  next: readonly JobRecord[],
  root: string,
): boolean {
  return justFinished(prev, next, root, PROJECT_WRITERS);
}

/** Pipelines that write change sets (`change/*.json`) when they finish (M8). */
const CHANGE_WRITERS: ReadonlySet<string> = new Set([
  'change.raster',
  'change.surface',
  'change.cloud',
  'change.mesh',
  'change.frames',
]);

/**
 * True when a change pipeline of the project at `root` has just finished: the Changes panel
 * should read the project's change sets again.
 */
export function finishedChangeJob(
  prev: readonly JobRecord[],
  next: readonly JobRecord[],
  root: string,
): boolean {
  return justFinished(prev, next, root, CHANGE_WRITERS);
}

/** Pipelines that merge issues into the project's issues.json when they finish. */
const ISSUE_WRITERS: ReadonlySet<string> = new Set(['inspection.run']);

/**
 * True when a job that writes the issues of the project at `root` has just finished: the open
 * project should take the merged issues from disk (inspection pipeline).
 */
export function finishedIssuesJob(
  prev: readonly JobRecord[],
  next: readonly JobRecord[],
  root: string,
): boolean {
  return next.some(
    (j) =>
      j.status === 'done' &&
      ISSUE_WRITERS.has(j.pipeline) &&
      sameFolder(j.project, root) &&
      prev.find((p) => p.id === j.id)?.status !== 'done',
  );
}

const PASS_WRITERS: ReadonlySet<string> = new Set(['detect.vlm', 'walk.track']);

/**
 * True when a local detector run (`detect.vlm`) or a walk tracking (`walk.track`) on the project
 * at `root` has just finished: it wrote a pass file, so an open Detections review should read the
 * passes again.
 */
export function finishedPassJob(
  prev: readonly JobRecord[],
  next: readonly JobRecord[],
  root: string,
): boolean {
  return justFinished(prev, next, root, PASS_WRITERS);
}

/**
 * The open project's issues after a pipeline merged issues.json on disk: the disk list, except
 * where the person changed an issue in the app since (newer `updatedAt`) or made one that is not
 * saved yet. Returns the list and whether it holds unsaved work to write back.
 */
export function mergeDiskIssues(
  open: readonly Issue[],
  disk: readonly Issue[],
): { issues: Issue[]; unsaved: boolean } {
  const local = new Map(open.map((i) => [i.id, i]));
  let unsaved = false;
  const issues = disk.map((d) => {
    const mine = local.get(d.id);
    if (mine && mine.updatedAt > d.updatedAt) {
      unsaved = true;
      return mine;
    }
    return d;
  });
  const onDisk = new Set(disk.map((i) => i.id));
  for (const i of open)
    if (!onDisk.has(i.id)) {
      issues.push(i);
      unsaved = true;
    }
  return { issues, unsaved };
}

/**
 * Jobs that finished or failed between two lists (both known before, so the first load of the
 * job history says nothing), for the screen reader announcement.
 */
export function jobsEnded(
  prev: readonly JobRecord[],
  next: readonly JobRecord[],
  quiet: ReadonlySet<string> = new Set(),
): { job: JobRecord; ok: boolean }[] {
  return next
    .filter((j) => {
      if (quiet.has(j.id)) return false;
      if (j.status !== 'done' && j.status !== 'failed') return false;
      const before = prev.find((p) => p.id === j.id);
      return before !== undefined && before.status !== j.status;
    })
    .map((job) => ({ job, ok: job.status === 'done' }));
}

/**
 * Call `onEnd` for each job that ends, except quiet ones, then forget the quiet ids of ended jobs
 * (the list must not grow for the life of the app). Returns the stop.
 */
export function watchJobEnds(
  store: StoreApi<Jobs>,
  onEnd: (ended: { job: JobRecord; ok: boolean }) => void,
): () => void {
  return store.subscribe((s, prev) => {
    for (const ended of jobsEnded(prev.jobs, s.jobs, new Set(s.quiet))) onEnd(ended);
    if (s.quiet.length > 0) s.pruneQuiet();
  });
}

export function isActive(job: Pick<JobRecord, 'status'>): boolean {
  return job.status === 'starting' || job.status === 'running' || job.status === 'cancelling';
}

/**
 * The finished record of job `id` once it is no longer at work (done, failed, cancelled or
 * interrupted), as the store holds it. Null when the store does not know the job, and when
 * `signal` aborts first (the caller gave up waiting).
 */
export function waitForJob(
  store: StoreApi<Jobs>,
  id: string,
  signal?: AbortSignal,
): Promise<JobRecord | null> {
  const find = () => store.getState().jobs.find((j) => j.id === id);
  const known = find();
  if (!known || signal?.aborted) return Promise.resolve(null);
  if (!isActive(known)) return Promise.resolve(known);
  return new Promise((resolve) => {
    const done = (job: JobRecord | null) => {
      off();
      signal?.removeEventListener('abort', onAbort);
      resolve(job);
    };
    const onAbort = () => {
      done(null);
    };
    const off = store.subscribe(() => {
      const job = find();
      if (!job) done(null);
      else if (!isActive(job)) done(job);
    });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function canResume(job: Pick<JobRecord, 'status'>): boolean {
  return job.status === 'failed' || job.status === 'cancelled' || job.status === 'interrupted';
}

export function createJobsStore(bridge: Bridge, on: AioBridge['on'] | undefined): StoreApi<Jobs> {
  let following = false;
  return createStore<Jobs>()((set, get) => ({
    runtime: null,
    jobs: [],
    logs: {},
    selected: null,
    quiet: [],
    error: null,

    init: async () => {
      if (!following && on) {
        following = true;
        on('jobs:event', (e) => {
          set((s) => applyJobEvent(s, e));
        });
      }
      await get().refresh();
    },

    refresh: async () => {
      const r = await bridge.call('jobs:list', {});
      if (!r.ok) {
        set({ error: r.error });
        return;
      }
      set((s) => ({
        runtime: r.value.runtime,
        jobs: r.value.jobs.map((j) =>
          withQuiet(
            j,
            s.jobs.find((k) => k.id === j.id),
            s.quiet,
          ),
        ),
        error: null,
        selected: s.selected ?? r.value.jobs[0]?.id ?? null,
      }));
      const sel = get().selected;
      if (sel && !get().logs[sel]) await get().select(sel);
    },

    select: async (id) => {
      set({ selected: id });
      if (!id) return;
      const r = await bridge.call('jobs:log', { jobId: id, tail: 1000 });
      if (r.ok) set((s) => ({ logs: { ...s.logs, [id]: mergeLog(r.value.lines, s.logs[id]) } }));
    },

    pruneQuiet: () => {
      const { jobs: list, quiet } = get();
      const live = quiet.filter((id) => list.some((j) => j.id === id && isActive(j)));
      if (live.length !== quiet.length) set({ quiet: live });
    },

    startQuiet: async (req) => {
      const r = await bridge.call('jobs:start', req);
      if (!r.ok) return { error: r.error };
      if (!r.value.ok) return { error: r.value.error };
      const job = r.value.job;
      set((s) => ({
        ...applyJobEvent(s, { type: 'update', job }),
        jobs: applyJobEvent(s, { type: 'update', job }).jobs.map((j) =>
          j.id === job.id ? { ...j, quiet: true as const } : j,
        ),
        quiet: [...s.quiet, job.id],
        logs: s.logs[job.id] ? s.logs : { ...s.logs, [job.id]: [] },
      }));
      return { jobId: job.id };
    },

    start: async (req) => {
      const r = await bridge.call('jobs:start', req);
      if (!r.ok) return r.error;
      if (!r.value.ok) return r.value.error;
      const job = r.value.job;
      set((s) => ({
        ...applyJobEvent(s, { type: 'update', job }),
        selected: job.id,
        logs: 'resume' in req ? s.logs : { ...s.logs, [job.id]: s.logs[job.id] ?? [] },
      }));
      return null;
    },

    cancel: async (id) => {
      const r = await bridge.call('jobs:cancel', { jobId: id });
      if (!r.ok) return r.error;
      return r.value.ok ? null : (r.value.error ?? 'The job could not be cancelled.');
    },

    remove: async (ids) => {
      const wanted = new Set(ids);
      const jobIds = get()
        .jobs.filter((j) => wanted.has(j.id) && !isActive(j))
        .map((j) => j.id);
      if (jobIds.length === 0) return null;
      const r = await bridge.call('jobs:remove', { jobIds });
      if (!r.ok) return r.error;
      const gone = new Set(r.value.removed);
      set((s) => {
        const logs = Object.fromEntries(Object.entries(s.logs).filter(([id]) => !gone.has(id)));
        return {
          jobs: s.jobs.filter((j) => !gone.has(j.id)),
          logs,
          selected: s.selected !== null && gone.has(s.selected) ? null : s.selected,
          quiet: s.quiet.filter((id) => !gone.has(id)),
        };
      });
      return null;
    },

    open: async (id, what) => {
      const r = await bridge.call('jobs:open', { jobId: id, what });
      if (!r.ok) return r.error;
      return r.value.ok ? null : (r.value.error ?? 'Nothing to open.');
    },
  }));
}

/** History from main, plus any live lines that arrived while it was loading. */
function mergeLog(history: JobLogLine[], live: JobLogLine[] | undefined): JobLogLine[] {
  if (!live?.length) return history;
  const last = history.at(-1);
  const from = last ? live.findIndex((l) => l.time > last.time) : 0;
  return from < 0 ? history : [...history, ...live.slice(from)];
}

// ---------------------------------------------------------------- new job forms

export interface Field {
  key: string;
  label: string;
  /**
   * `file` picks one file, `files` one or more (separated by `;`, sent as a list when several);
   * `list` ticks any of `options` (kept comma-separated, always sent as a list).
   */
  kind: 'folder' | 'file' | 'files' | 'text' | 'number' | 'origin' | 'select' | 'list';
  /** A select whose values are 'true' / 'false' sends a boolean. */
  boolean?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
  options?: { value: string; label: string }[];
  /** File types offered by the Choose button of a `file` or `files` field. */
  filters?: { name: string; extensions: string[] }[];
}

const GEO_FILES = ['geojson', 'json', 'kml', 'dxf', 'shp', 'js'];

export const FORMS: Record<PipelineName, Field[]> = {
  'aik.cameras': [
    {
      key: 'photos',
      label: 'Original photos',
      kind: 'folder',
      required: true,
      help: 'Read only. Subfolders become flights.',
    },
    {
      key: 'origin',
      label: 'Asset base',
      kind: 'origin',
      placeholder: 'Latitude, longitude, ground altitude (m)',
      help: 'Leave empty to use the mean photo position.',
    },
    { key: 'assetHeight', label: 'Asset height (m)', kind: 'number', placeholder: 'Optional' },
    { key: 'longEdge', label: 'Review copy long edge (px)', kind: 'number', placeholder: '2560' },
    { key: 'out', label: 'Cameras file', kind: 'text', placeholder: 'cameras.json' },
    { key: 'photosOut', label: 'Review copies folder', kind: 'text', placeholder: 'photos' },
  ],
  'aik.project': [
    { key: 'job', label: 'Kit job file', kind: 'text', placeholder: 'job.yaml' },
    {
      key: 'placement',
      label: 'Placement',
      kind: 'select',
      options: [
        { value: '', label: 'As the profile says' },
        { value: 'point', label: 'Pins' },
        { value: 'patch', label: 'Patches' },
      ],
    },
    { key: 'grid', label: 'Ray grid', kind: 'number', placeholder: '48' },
    { key: 'out', label: 'Surface file', kind: 'text', placeholder: 'surface.json' },
  ],
  'aik.records': [
    { key: 'job', label: 'Kit job file', kind: 'text', placeholder: 'job.yaml' },
    { key: 'out', label: 'Records file', kind: 'text', placeholder: 'records.json' },
    { key: 'csv', label: 'Findings CSV', kind: 'text', placeholder: 'findings.csv' },
  ],
  'volumetric.process': [
    { key: 'job', label: 'Survey job file', kind: 'text', placeholder: 'job.json' },
    { key: 'out', label: 'Piles file', kind: 'text', placeholder: 'piles.json' },
  ],
  'volumetric.build': [
    {
      key: 'job',
      label: 'Survey job file',
      kind: 'text',
      placeholder: 'volumetric/job.json',
      help: 'Written by the first build from the new project wizard. Edit its detect block, then run again.',
    },
  ],
  'pointcloud.to_copc': [
    {
      key: 'src',
      label: 'Point cloud file',
      kind: 'text',
      required: true,
      placeholder: 'D:/scans/site.laz',
      help: 'LAS, LAZ, E57, PLY or a Bentley .zpc. Read only.',
    },
    { key: 'epsg', label: 'Project EPSG', kind: 'number', placeholder: 'From the project' },
    { key: 'out', label: 'COPC file', kind: 'text', placeholder: 'clouds/<name>.copc.laz' },
  ],
  'inspection.run': [
    {
      key: 'detections',
      label: t('jobs.inspection.detections'),
      kind: 'text',
      placeholder: 'detections',
      help: t('jobs.inspection.detectionsHelp'),
    },
    {
      key: 'includeDrafts',
      label: t('jobs.inspection.drafts'),
      kind: 'select',
      boolean: true,
      options: [
        { value: '', label: t('jobs.inspection.draftsLeaveOut') },
        { value: 'true', label: t('jobs.inspection.draftsCount') },
      ],
    },
    {
      key: 'minConfidence',
      label: t('jobs.inspection.minConfidence'),
      kind: 'number',
      placeholder: t('jobs.inspection.minConfidenceHint'),
    },
    {
      key: 'clusterM',
      label: t('jobs.inspection.clusterM'),
      kind: 'number',
      placeholder: t('jobs.inspection.clusterMHint'),
    },
    {
      key: 'hfovDeg',
      label: t('jobs.inspection.hfovDeg'),
      kind: 'number',
      placeholder: '70',
      help: t('jobs.inspection.hfovDegHelp'),
    },
    {
      key: 'out',
      label: t('jobs.inspection.out'),
      kind: 'text',
      placeholder: 'inspection',
    },
  ],
  'road.build': [
    {
      key: 'centreline',
      label: t('jobs.road.centreline'),
      kind: 'file',
      required: true,
      placeholder: 'road/centreline-drawn.geojson',
      help: t('jobs.road.centrelineHelp'),
      filters: [{ name: t('jobs.road.filterGeo'), extensions: GEO_FILES }],
    },
    {
      key: 'ortho',
      label: t('jobs.road.ortho'),
      kind: 'files',
      placeholder: 'D:/survey/ortho.tif',
      help: t('jobs.road.orthoHelp'),
      filters: [{ name: t('jobs.road.filterRaster'), extensions: ['tif', 'tiff'] }],
    },
    {
      key: 'defects',
      label: t('jobs.road.defects'),
      kind: 'file',
      placeholder: 'D:/survey/defects.geojson',
      help: t('jobs.road.defectsHelp'),
      filters: [{ name: t('jobs.road.filterGeo'), extensions: GEO_FILES }],
    },
    {
      key: 'units',
      label: t('jobs.road.units'),
      kind: 'select',
      options: [
        { value: '', label: t('jobs.road.unitsChainage') },
        { value: 'grid', label: t('jobs.road.unitsGrid') },
      ],
    },
    {
      key: 'unitLength',
      label: t('jobs.road.unitLength'),
      kind: 'number',
      placeholder: '31',
      help: t('jobs.road.unitLengthHelp'),
    },
    { key: 'lanes', label: t('jobs.road.lanes'), kind: 'number', placeholder: '2' },
    { key: 'laneWidth', label: t('jobs.road.laneWidth'), kind: 'number', placeholder: '3.65' },
    {
      key: 'pavement',
      label: t('jobs.road.pavement'),
      kind: 'file',
      help: t('jobs.road.pavementHelp'),
      filters: [{ name: t('jobs.road.filterRaster'), extensions: ['tif', 'tiff'] }],
    },
    {
      key: 'orthoCm',
      label: t('jobs.road.orthoCm'),
      kind: 'number',
      placeholder: t('jobs.road.orthoCmPlaceholder'),
    },
    { key: 'centrelineEpsg', label: t('jobs.road.centrelineEpsg'), kind: 'number' },
  ],
  'system.selftest': [
    {
      key: 'seconds',
      label: 'Wait (s)',
      kind: 'number',
      placeholder: '0',
      help: 'A wait step to try cancel and resume.',
    },
  ],
  // M8: these run from the Changes panel and the Model builder, which fill every parameter; the
  // forms here cover the flat parameters for a manual run.
  'change.raster': [
    { key: 'from', label: 'Earlier capture id', kind: 'text', required: true },
    { key: 'to', label: 'Later capture id', kind: 'text', required: true },
    { key: 'layerFrom', label: 'Earlier ortho layer id', kind: 'text', required: true },
    { key: 'layerTo', label: 'Later ortho layer id', kind: 'text', required: true },
    {
      key: 'method',
      label: 'Method',
      kind: 'select',
      required: true,
      options: [
        { value: 'gradient', label: 'Gradient (robust to light)' },
        { value: 'ssim', label: 'Structural similarity' },
        { value: 'rgb', label: 'Colour difference' },
      ],
    },
    { key: 'threshold', label: 'Change score from (0 to 1)', kind: 'number', placeholder: '0.5' },
    { key: 'minAreaM2', label: 'Smallest area (m²)', kind: 'number', placeholder: '2' },
    { key: 'maxShiftPx', label: 'Largest shift (px)', kind: 'number', placeholder: '2' },
  ],
  'change.surface': [],
  // Line up dates: run by the line-up step, which fills both dates and their layers
  'change.lineup': [],
  'change.cloud': [
    { key: 'layerFrom', label: 'Earlier point cloud layer id', kind: 'text', required: true },
    { key: 'layerTo', label: 'Later point cloud layer id', kind: 'text', required: true },
    { key: 'minDistM', label: 'Significant from (m)', kind: 'number', placeholder: '0.05' },
    { key: 'maxDistM', label: 'Far from (m)', kind: 'number', placeholder: '0.30' },
  ],
  'change.mesh': [
    { key: 'layerFrom', label: 'Earlier model layer id', kind: 'text', required: true },
    { key: 'layerTo', label: 'Later model layer id', kind: 'text', required: true },
    { key: 'samples', label: 'Sample points', kind: 'number', placeholder: '1000000' },
  ],
  'change.frames': [
    { key: 'from', label: 'Earlier capture id', kind: 'text', required: true },
    { key: 'to', label: 'Later capture id', kind: 'text', required: true },
    { key: 'maxPoseM', label: 'Largest camera distance (m)', kind: 'number', placeholder: '10' },
    { key: 'maxAngleDeg', label: 'Largest view angle (°)', kind: 'number', placeholder: '15' },
    { key: 'minAreaPx', label: 'Smallest change (pixels)', kind: 'number', placeholder: '400' },
  ],
  'drawing.import': [
    {
      key: 'src',
      label: 'Drawing (DXF)',
      kind: 'file',
      required: true,
      help: 'Read only. DWG is not supported: save as DXF first.',
      filters: [{ name: 'DXF drawing', extensions: ['dxf'] }],
    },
    {
      key: 'units',
      label: 'Drawing units',
      kind: 'select',
      options: [
        { value: '', label: 'As the file says' },
        { value: 'mm', label: 'Millimetres' },
        { value: 'cm', label: 'Centimetres' },
        { value: 'm', label: 'Metres' },
        { value: 'in', label: 'Inches' },
        { value: 'ft', label: 'Feet' },
        { value: 'us-ft', label: 'US survey feet' },
      ],
    },
  ],
  'model.fit_cloud': [
    { key: 'layer', label: 'Point cloud layer id', kind: 'text', required: true },
    { key: 'distM', label: 'Fit distance (m)', kind: 'number', placeholder: '0.05' },
    { key: 'model', label: 'Add to model id', kind: 'text', placeholder: 'A new model' },
  ],
  // M10 (G0): photo.align and photo.products start from the Builder's Process photos wizard (G4),
  // and the raster packs from Settings, Map packs (G7), which fill every parameter; the forms here
  // cover the flat parameters for a manual run. G3 owns the photo.* entries, G5 the opf.* entries.
  'photo.align': [],
  'photo.georef': [
    { key: 'run', label: 'Run id', kind: 'text', required: true },
    {
      key: 'useGnss',
      label: 'Use GNSS positions',
      kind: 'select',
      boolean: true,
      options: [
        { value: '', label: 'Yes (default)' },
        { value: 'false', label: 'No, control points only' },
      ],
    },
  ],
  'photo.products': [
    { key: 'run', label: 'Run id', kind: 'text', required: true, placeholder: '20261007-0915' },
    {
      key: 'products',
      label: 'Products',
      kind: 'list',
      required: true,
      options: [
        { value: 'ortho', label: 'Orthomosaic' },
        { value: 'dsm', label: 'Surface model (DSM)' },
        { value: 'dtm', label: 'Terrain model (DTM)' },
        { value: 'cloud', label: 'Point cloud' },
        { value: 'mesh', label: 'Textured mesh' },
        { value: 'tiles', label: '3D Tiles' },
      ],
    },
    {
      key: 'preset',
      label: 'Quality',
      kind: 'select',
      options: [
        { value: '', label: "The run's own" },
        { value: 'fast', label: 'Fast (no 3D model)' },
        { value: 'standard', label: 'Standard' },
        { value: 'high', label: 'High (slowest)' },
      ],
    },
    { key: 'gsdCm', label: 'Ortho pixel (cm)', kind: 'number', placeholder: 'From the photos' },
    { key: 'capture', label: 'Survey date (capture id)', kind: 'text', placeholder: 'Optional' },
    { key: 'meshTriangles', label: 'Mesh triangles', kind: 'number', placeholder: '2000000' },
  ],
  'opf.import': [
    {
      key: 'src',
      label: 'OPF project',
      kind: 'file',
      required: true,
      help: 'The .opf file (Pix4D or any OPF 1.x project). Read only; files outside its folder are refused.',
      filters: [{ name: 'OPF project', extensions: ['opf', 'json'] }],
    },
    {
      key: 'products',
      label: 'Bring in',
      kind: 'list',
      help: 'Leave all unticked to bring in every output the OPF project has.',
      options: [
        { value: 'cloud', label: 'Point cloud' },
        { value: 'ortho', label: 'Orthomosaic' },
        { value: 'dsm', label: 'Surface model (DSM)' },
        { value: 'mesh', label: 'Mesh' },
      ],
    },
    {
      key: 'photosRoot',
      label: 'Photos folder',
      kind: 'folder',
      help: 'Where the photos are when the OPF names them by absolute paths or they moved. Read only.',
    },
  ],
  // Started from Add data (the inspections and severity model come from there), not this form
  'flyability.import': [
    {
      key: 'src',
      label: 'Inspector export folder',
      kind: 'folder',
      required: true,
      help: 'The folder a Flyability Inspector export wrote. Read only.',
    },
  ],
  // Started by the app when an Inspector import ends, never from this form
  'flyability.videos': [],
  'bentley.import': [
    {
      key: 'xml',
      label: 'AT export',
      kind: 'file',
      required: true,
      help: 'The BlocksExchange .xml that Bentley iTwin Capture Modeler (ContextCapture) exported. Read only.',
      filters: [{ name: 'BlocksExchange AT export', extensions: ['xml'] }],
    },
    {
      key: 'photos',
      label: 'Photos folder',
      kind: 'folder',
      required: true,
      help: 'The folder that holds the photos of the block; its subfolders are searched. Read only.',
    },
    { key: 'name', label: 'Layer name', kind: 'text', placeholder: 'The XML file name' },
  ],
  'opf.export': [
    {
      key: 'run',
      label: 'Run id',
      kind: 'text',
      required: true,
      placeholder: '20261007-0915',
      help: 'A processing run of this project (its folder under photogrammetry).',
    },
    {
      key: 'out',
      label: 'Export to folder',
      kind: 'folder',
      required: true,
      help: `An empty folder, or an earlier ${brand.productName} OPF export, which is replaced.`,
    },
  ],
  'tiles.mesh': [{ key: 'layer', label: 'Mesh layer id', kind: 'text', required: true }],
  'tiles.cloud': [{ key: 'layer', label: 'Point cloud layer id', kind: 'text', required: true }],
  'packs.imagery': [],
  'packs.terrain': [],
  // M11 (G0): survey.prepare, survey.compare, survey.section, survey.cleanup, geo.calibration and
  // haul.analyse take lists of surfaces, points or rings, so they start from the Survey panels,
  // which fill every parameter; the forms here cover the flat parameters for a manual run.
  'survey.prepare': [],
  'survey.compare': [],
  'survey.overlay': [
    { key: 'surface', label: 'Prepared surface id', kind: 'text', required: true },
    {
      key: 'kind',
      label: 'Overlay',
      kind: 'select',
      required: true,
      options: [
        { value: 'contours', label: 'Contours' },
        { value: 'slope', label: 'Slope' },
        { value: 'elevation', label: 'Elevation' },
        { value: 'relief', label: 'Shaded relief' },
      ],
    },
  ],
  'survey.section': [],
  'survey.export': [
    {
      key: 'what',
      label: 'Export',
      kind: 'select',
      required: true,
      options: [
        { value: 'surface', label: 'Surface' },
        { value: 'ortho', label: 'Orthomosaic' },
        { value: 'cloud', label: 'Point cloud' },
        { value: 'contours', label: 'Contours' },
      ],
    },
    {
      key: 'format',
      label: 'Format',
      kind: 'select',
      required: true,
      options: [
        { value: 'geotiff', label: 'GeoTIFF' },
        { value: 'laz', label: 'LAZ' },
        { value: 'dxf', label: 'DXF' },
        { value: 'landxml', label: 'LandXML' },
        { value: '12da', label: '12d Archive (12da)' },
        { value: 'csv', label: 'CSV' },
      ],
    },
    {
      key: 'crs',
      label: 'Coordinates',
      kind: 'select',
      required: true,
      options: [
        { value: 'site', label: 'Site grid (calibrated when it applies)' },
        { value: 'wgs84', label: 'WGS 84' },
      ],
    },
    { key: 'surface', label: 'Prepared surface id', kind: 'text', placeholder: 'For a surface' },
    { key: 'layer', label: 'Layer id', kind: 'text', placeholder: 'For an ortho or a cloud' },
    { key: 'overlay', label: 'Overlay id', kind: 'text', placeholder: 'For contours' },
    { key: 'out', label: 'Export to', kind: 'text', required: true, placeholder: 'A full path' },
  ],
  'survey.qa': [
    { key: 'capture', label: 'Survey date (capture id)', kind: 'text', required: true },
    { key: 'surface', label: 'Prepared surface id', kind: 'text', required: true },
    {
      key: 'level',
      label: 'Checks',
      kind: 'select',
      required: true,
      options: [
        { value: 'strict', label: 'Strict' },
        { value: 'moderate', label: 'Moderate' },
        { value: 'lenient', label: 'Lenient' },
        { value: 'off', label: 'Off' },
      ],
    },
  ],
  'survey.cleanup': [],
  'design.import': [
    {
      key: 'src',
      label: 'Design file',
      kind: 'file',
      required: true,
      help: 'Read only; a copy is kept with the project.',
      filters: [
        { name: 'Design', extensions: ['xml', 'landxml', 'dxf', '12da', 'csv', 'txt', 'ttm'] },
      ],
    },
    {
      key: 'format',
      label: 'Format',
      kind: 'select',
      options: [
        { value: '', label: 'From the file' },
        { value: 'landxml', label: 'LandXML' },
        { value: 'dxf', label: 'DXF' },
        { value: '12da', label: '12d Archive (12da)' },
        { value: 'csv', label: 'CSV points' },
        { value: 'ttm', label: 'Trimble TTM' },
      ],
    },
    { key: 'name', label: 'Name', kind: 'text', placeholder: 'From the file name' },
    {
      key: 'units',
      label: 'Design units',
      kind: 'select',
      options: [
        { value: '', label: 'As the file says' },
        { value: 'm', label: 'Metres' },
        { value: 'mm', label: 'Millimetres' },
        { value: 'cm', label: 'Centimetres' },
        { value: 'ft', label: 'Feet' },
        { value: 'us-ft', label: 'US survey feet' },
        { value: 'in', label: 'Inches' },
      ],
    },
    {
      key: 'useCalibration',
      label: 'Local coordinates',
      kind: 'select',
      boolean: true,
      options: [
        { value: '', label: 'No' },
        { value: 'true', label: 'Place through the site calibration' },
      ],
    },
  ],
  'geo.calibration': [],
  'hydro.flood': [
    { key: 'surface', label: 'Prepared surface id', kind: 'text', required: true },
    { key: 'levelM', label: 'Water level (m)', kind: 'number', required: true },
    {
      key: 'mode',
      label: 'Flood',
      kind: 'select',
      required: true,
      options: [
        { value: 'all-below', label: 'Every cell below the level' },
        { value: 'connected', label: 'Connected water only' },
      ],
    },
  ],
  'hydro.flow': [
    { key: 'surface', label: 'Prepared surface id', kind: 'text', required: true },
    {
      key: 'mode',
      label: 'Show',
      kind: 'select',
      required: true,
      options: [
        { value: 'catchment', label: 'Catchments' },
        { value: 'streams', label: 'Streams' },
        { value: 'runoff', label: 'Runoff paths' },
      ],
    },
    {
      key: 'method',
      label: 'Flow direction',
      kind: 'select',
      options: [
        { value: '', label: 'Default' },
        { value: 'd8', label: 'D8' },
        { value: 'dinf', label: 'D-infinity' },
      ],
    },
    {
      key: 'depressions',
      label: 'Depressions',
      kind: 'select',
      options: [
        { value: '', label: 'Default' },
        { value: 'fill', label: 'Fill' },
        { value: 'breach', label: 'Breach' },
      ],
    },
    {
      key: 'streamAreaM2',
      label: 'Stream threshold (m²)',
      kind: 'number',
      placeholder: 'Optional',
    },
  ],
  'hydro.rainfall': [
    { key: 'surface', label: 'Prepared surface id', kind: 'text', required: true },
    {
      key: 'hyetograph',
      label: 'Rainfall (CSV)',
      kind: 'file',
      required: true,
      help: 'Time in minutes and intensity in mm/h. Read only.',
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    },
    { key: 'manningN', label: "Manning's n", kind: 'number', required: true, placeholder: '0.03' },
    {
      key: 'infiltrationMmPerH',
      label: 'Infiltration (mm/h)',
      kind: 'number',
      required: true,
      placeholder: '0',
    },
    {
      key: 'cellM',
      label: 'Cell (m)',
      kind: 'number',
      required: true,
      placeholder: '1',
      help: '0.5, 1 or 2.',
    },
    { key: 'durationMin', label: 'Duration (min)', kind: 'number', placeholder: 'The rainfall' },
  ],
  'haul.analyse': [],
  // starts from the 360 video list (or by itself after a walk import), which fills the walk and
  // the original's path
  'walk.process': [],
  // starts from the Datasets rows of a drone sphere (and by itself after a panorama import)
  'pano.stitch': [],
  // starts from the engineering model wizard (a run id, the sources and the region), never from a form
  'model.evidence': [],
  // started from the Clean up panel only
  'pointcloud.clean': [],
  // started from a photo menu's Classify on point cloud only
  'segment.lift': [],
  // started from the antenna inventory panel only
  'telecom.antennas': [],
  // started from the antenna flagging tool only
  'telecom.flag': [],
  // empty on purpose: the RF tab launches rf.coverage in a later task, never from a form
  'rf.coverage': [],
  // started by the thermal bench, never from a form
  'thermal.decode': [],
  // started by the thermal bench (Find hot spots), never from a form
  'thermal.hotspots': [],
  // empty on purpose: detectors start from the photo review, never from a form
  'detect.vlm': [],
  // started quietly after a local model run over walk frames, never from a form
  'walk.track': [],
};

/** Turn the form's text values into checked params, or say what is wrong. */
export function buildParams(
  pipeline: PipelineName,
  values: Record<string, string>,
): { ok: true; params: Record<string, unknown> } | { ok: false; error: string } {
  const params: Record<string, unknown> = {};
  for (const f of FORMS[pipeline]) {
    const raw = (values[f.key] ?? '').trim();
    if (!raw) {
      if (f.required) return { ok: false, error: `${f.label} is required.` };
      continue;
    }
    if (f.kind === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) return { ok: false, error: `${f.label} must be a number.` };
      params[f.key] = n;
    } else if (f.kind === 'origin') {
      const parts = raw
        .split(/[,\s]+/)
        .filter(Boolean)
        .map(Number);
      if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
        return { ok: false, error: `${f.label}: give latitude, longitude and ground altitude.` };
      }
      params[f.key] = parts;
    } else if (f.boolean) {
      params[f.key] = raw === 'true';
    } else if (f.kind === 'list') {
      const allowed = new Set((f.options ?? []).map((o) => o.value));
      const list = [
        ...new Set(
          raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ];
      const bad = list.find((v) => !allowed.has(v));
      if (bad !== undefined)
        return { ok: false, error: `${f.label}: "${bad}" is not one of the choices.` };
      if (!list.length) {
        if (f.required) return { ok: false, error: `${f.label} is required.` };
        continue;
      }
      params[f.key] = list;
    } else if (f.kind === 'files') {
      const list = raw
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      params[f.key] = list.length === 1 ? list[0] : list;
    } else {
      params[f.key] = raw;
    }
  }
  const r = pipelineParams(pipeline).safeParse(params);
  if (!r.success) {
    const first = r.error.issues[0];
    const field = FORMS[pipeline].find((f) => f.key === first?.path[0]);
    return { ok: false, error: `${field?.label ?? 'A value'}: ${first?.message ?? 'not valid'}` };
  }
  return { ok: true, params: r.data };
}
