/**
 * Imagery and surface change (M8 C2) as producers of the Changes panel (`@aio/change` registry):
 * **Run imagery change** starts `change.raster` on the pair's orthos, **Run surface change**
 * starts `change.surface` on their DSMs or point clouds. The thresholds come from Settings
 * (`Settings.change`, founder defaults otherwise). When the job finishes, the open project reloads
 * its manifest (`MANIFEST_WRITERS` in `jobs.ts`) so the heat map and polygon layers appear.
 *
 * `registerImageryProducers()` is called once at start (`registerAppChangeProducers`); it is
 * idempotent.
 */
import {
  registerChangeProducer,
  type ChangePairContext,
  type ChangeProducer,
  type ChangeRunResult,
  type ChangeState,
} from '@aio/change';
import {
  DEFAULT_CHANGE_THRESHOLDS,
  type ChangeRasterParams,
  type ChangeScope,
  type ChangeSurfaceParams,
  type ChangeThresholds,
  type JobRecord,
  type Layer,
  type LonLatRing,
  type PipelineName,
} from '@aio/schema';
import { t } from '@aio/ui';
import type { z } from 'zod';

type RasterLayer = Extract<Layer, { kind: 'raster' }>;
type CloudLayer = Extract<Layer, { kind: 'pointcloud' }>;
type RasterParams = z.input<typeof ChangeRasterParams>;
type SurfaceParams = z.input<typeof ChangeSurfaceParams>;
type SurfaceInput = SurfaceParams['from'];

/** The conservative, balanced and sensitive presets of `ChangeThresholds.raster`. */
export const RASTER_PRESETS: Record<
  ChangeThresholds['raster']['preset'],
  { threshold: number; minAreaM2: number }
> = {
  conservative: { threshold: 0.5, minAreaM2: 2 },
  balanced: { threshold: 0.4, minAreaM2: 1 },
  sensitive: { threshold: 0.3, minAreaM2: 0.5 },
};

const ORTHO_FORMATS: readonly string[] = ['kit-pyramid', 'image', 'cog'];
/**
 * A `kit-pyramid` DSM, and an `image` one added as a file, are shaded reliefs for viewing:
 * `change.surface` reads their heights from the `aio.grid/1` grid in `sources/` (and says so when
 * there is none).
 */
const DSM_FORMATS: readonly string[] = ['cog', 'kit-pyramid', 'image'];
/** `png-packed` clouds are read from their `sources/<id>.las`. */
const CLOUD_FORMATS: readonly string[] = ['kit-packed', 'copc', 'png-packed'];

/** Layers of one date only (a layer common to both dates is no comparison). */
function own(mine: readonly Layer[], other: readonly Layer[]): Layer[] {
  const theirs = new Set(other.map((l) => l.id));
  return mine.filter((l) => !theirs.has(l.id) && !l.derived);
}

const isOrtho = (l: Layer): l is RasterLayer =>
  l.kind === 'raster' && l.role === 'ortho' && ORTHO_FORMATS.includes(l.format);
const isDsm = (l: Layer): l is RasterLayer =>
  l.kind === 'raster' && l.role === 'dsm' && DSM_FORMATS.includes(l.format);
const isCloud = (l: Layer): l is CloudLayer =>
  l.kind === 'pointcloud' && CLOUD_FORMATS.includes(l.format) && !l.scalar;

/** The two orthos to compare: the first ortho of each date; a sentence when one is missing. */
export function orthoPair(ctx: ChangePairContext): { from: RasterLayer; to: RasterLayer } | string {
  const from = own(ctx.layersFrom, ctx.layersTo).find(isOrtho);
  const to = own(ctx.layersTo, ctx.layersFrom).find(isOrtho);
  if (!from || !to) return 'Imagery change needs an ortho on each date.';
  return { from, to };
}

function surfaceOf(layers: Layer[]): SurfaceInput | null {
  const dsms = layers.filter(isDsm);
  // an `image` DSM comes last: one added before its heights were kept has none to compare
  const dsm = dsms.find((l) => l.format !== 'image');
  if (dsm) return { layer: dsm.id, kind: 'dsm' };
  const cloud = layers.find(isCloud);
  if (cloud) return { layer: cloud.id, kind: 'cloud' };
  return dsms[0] ? { layer: dsms[0].id, kind: 'dsm' } : null;
}

/** The surfaces to compare: a DSM of each date, else a point cloud, else a DSM added as a file. */
export function surfacePair(
  ctx: ChangePairContext,
): { from: SurfaceInput; to: SurfaceInput } | string {
  const from = surfaceOf(own(ctx.layersFrom, ctx.layersTo));
  const to = surfaceOf(own(ctx.layersTo, ctx.layersFrom));
  if (!from || !to) return 'Surface change needs a DSM or a point cloud on each date.';
  return { from, to };
}

export function rasterParams(
  ctx: ChangePairContext,
  pair: { from: RasterLayer; to: RasterLayer },
  thresholds: ChangeThresholds = DEFAULT_CHANGE_THRESHOLDS,
): RasterParams {
  const preset = RASTER_PRESETS[thresholds.raster.preset];
  return {
    from: ctx.from,
    to: ctx.to,
    layerFrom: pair.from.id,
    layerTo: pair.to.id,
    method: 'gradient',
    threshold: preset.threshold,
    minAreaM2: preset.minAreaM2,
    maxShiftPx: thresholds.registration.maxShiftPx,
  };
}

export function surfaceParams(
  ctx: ChangePairContext,
  pair: { from: SurfaceInput; to: SurfaceInput },
  thresholds: ChangeThresholds = DEFAULT_CHANGE_THRESHOLDS,
): SurfaceParams {
  return {
    from: pair.from,
    to: pair.to,
    captures: { from: ctx.from, to: ctx.to },
    minDepthM: thresholds.surface.minDepthM,
    minAreaM2: thresholds.surface.minAreaM2,
  };
}

/** One polygon a run is limited to: filed under `scope`, clipped to `ring`. */
export interface ChangeArea {
  scope: ChangeScope;
  ring: LonLatRing;
}

/** Imagery change inside one area; the `orthoPair` sentence when it cannot run. */
export function areaRasterParams(
  ctx: ChangePairContext,
  area: ChangeArea,
  thresholds?: ChangeThresholds,
): RasterParams | string {
  const pair = orthoPair(ctx);
  if (typeof pair === 'string') return pair;
  return { ...rasterParams(ctx, pair, thresholds), mask: area.ring, scope: area.scope };
}

/**
 * Surface change inside one area, totalled as one region named after it; the `surfacePair`
 * sentence when it cannot run.
 */
export function areaSurfaceParams(
  ctx: ChangePairContext,
  area: ChangeArea,
  thresholds?: ChangeThresholds,
): SurfaceParams | string {
  const pair = surfacePair(ctx);
  if (typeof pair === 'string') return pair;
  const { scope, ring } = area;
  return {
    ...surfaceParams(ctx, pair, thresholds),
    mask: ring,
    scope,
    areas: [{ id: scope.id, name: scope.name, ring }],
  };
}

/** A refused run, as the Changes panel keeps it (offers Line up dates). */
export type Misaligned = NonNullable<ChangeState['misaligned']>;

/**
 * The panel state for a job the pipeline refused because the two dates sit apart
 * (`failure.code === 'misaligned'`, Task 5); null for any other end, which stays the job's own
 * error text.
 */
export function misalignedOf(job: JobRecord, producer: string): Misaligned | null {
  const f = job.failure;
  if (job.status !== 'failed' || f?.code !== 'misaligned') return null;
  const { from, to, shiftM } = f.data;
  if (typeof from !== 'string' || typeof to !== 'string') return null;
  if (typeof shiftM !== 'number' || !Number.isFinite(shiftM)) return null;
  return { from, to, shiftM, producer };
}

/** What the producers need from the app (injected in tests). */
export interface ProducerDeps {
  /** The open project's folder, or null. */
  root(): string | null;
  thresholds(): ChangeThresholds | undefined;
  /** Start a pipeline job: its id, or an error sentence. */
  start(
    pipeline: PipelineName,
    project: string,
    params: Record<string, unknown>,
  ): Promise<{ jobId: string } | { error: string }>;
  /** The job's record once it has ended (null when unknown): to see why a run was refused. */
  finished?: (jobId: string) => Promise<JobRecord | null>;
  /** The open project's id: a late answer for another project is ignored. */
  projectId?: () => string | null;
  /** Keep (or clear, with null) a refused run for the Changes panel. */
  setMisaligned?: (m: Misaligned | null) => void;
  /** Say why a whole-map run ended without a result (or clear that, with null). */
  setFailed?: (why: string | null) => void;
}

/**
 * Start one change job for the panel: clears a kept refusal, then keeps the job's misaligned
 * refusal (with the params of a scoped run, so the replay stays inside the area).
 */
export async function startChangeRun(
  deps: ProducerDeps,
  latest: { run: number },
  producer: 'raster' | 'surface',
  pipeline: PipelineName,
  params: Record<string, unknown>,
): Promise<ChangeRunResult> {
  const root = deps.root();
  if (!root) return { ok: false, error: 'Open a project first.' };
  deps.setMisaligned?.(null);
  deps.setFailed?.(null);
  const run = ++latest.run;
  const project = deps.projectId?.() ?? null;
  const r = await deps.start(pipeline, root, params);
  if ('error' in r) return { ok: false, error: r.error };
  // a refusal for the dates' gap is the panel's offer to line them up; other ends stay as they are
  const { finished, setMisaligned, setFailed } = deps;
  if (finished && setMisaligned)
    void finished(r.jobId).then((job) => {
      // a late answer belongs to a run that is no longer the panel's
      if (run !== latest.run || (deps.projectId?.() ?? null) !== project) return;
      const m = job ? misalignedOf(job, producer) : null;
      if (m) setMisaligned(params.scope ? { ...m, params } : m);
      // an area's run says so on its own set (`recordVolumesOutcome`)
      else if (job?.status === 'failed' && job.error && !params.scope) setFailed?.(job.error);
    });
  return { ok: true, jobId: r.jobId };
}

export function imageryProducers(deps: ProducerDeps): ChangeProducer[] {
  const latest = { run: 0 };
  return [
    {
      id: 'raster',
      label: t('change.run.imagery'),
      menuLabel: t('change.menu.imagery'),
      kinds: ['region'],
      available: (ctx) => {
        const pair = orthoPair(ctx);
        return typeof pair === 'string' ? pair : true;
      },
      run: (ctx) => {
        const pair = orthoPair(ctx);
        if (typeof pair === 'string') return Promise.resolve({ ok: false, error: pair });
        return startChangeRun(deps, latest, 'raster', 'change.raster', {
          ...rasterParams(ctx, pair, deps.thresholds()),
        });
      },
    },
    {
      id: 'surface',
      label: t('change.run.surface'),
      menuLabel: t('change.menu.surface'),
      kinds: ['region'],
      available: (ctx) => {
        const pair = surfacePair(ctx);
        return typeof pair === 'string' ? pair : true;
      },
      run: (ctx) => {
        const pair = surfacePair(ctx);
        if (typeof pair === 'string') return Promise.resolve({ ok: false, error: pair });
        return startChangeRun(deps, latest, 'surface', 'change.surface', {
          ...surfaceParams(ctx, pair, deps.thresholds()),
        });
      },
    },
  ];
}

let registered: (() => void) | null = null;

/** Offer imagery and surface change in the Changes panel (idempotent); returns the undo. */
export function registerImageryProducers(deps: ProducerDeps): () => void {
  if (registered) return registered;
  const offs = imageryProducers(deps).map((p) => registerChangeProducer(p));
  registered = () => {
    for (const off of offs) off();
    registered = null;
  };
  return registered;
}
