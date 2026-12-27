import type {
  ComparisonResult,
  HeightTiles,
  MeasurementsFile,
  SurveyMeasurement,
} from '@aio/schema';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectManifest } from '@aio/schema';
import { methodReviewOf } from '@aio/survey';
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const call = vi.fn((channel: string) =>
  Promise.resolve(
    channel === 'survey:writeMeasurements'
      ? { ok: true, value: { ok: true } }
      : { ok: false, error: 'not in this test' },
  ),
);
const jobsState = vi.hoisted(() => ({
  jobs: [] as { id: string; pipeline: string; project: string; status: string }[],
}));
vi.mock('../shell', () => ({ bridge: { call }, jobs: { getState: () => jobsState } }));
vi.mock('../author', () => ({ authorName: () => '' }));

const {
  compareStore,
  carriedIds,
  compute,
  computeAll,
  computeSeries,
  computeSpread,
  engineClient,
  followMeasurements,
  loadCompare,
  hasCarried,
  isStale,
  neighboursOf,
  checkFingerprints,
  keepsCarried,
  acceptCarriedQuietly,
  prepareSurfaces,
  recomputeCarried,
  recomputeStandard,
  refreshSurfaces,
  scheduleCheck,
  seriesStale,
  datedStale,
  setEnginePort,
  setTonnes,
  spreadItem,
  setEngineStarter,
} = await import('./compareStore');
const {
  isDirty,
  measureStore,
  patchMeasurement,
  revertMeasurements,
  saveMeasurements,
  undoMeasureChange,
} = await import('./measureStore');
const { acceptMethod } = await import('./methodAccept');
const { serveEngine } = await import('./engineServe');
const { RunCancelled } = await import('./engineClient');

const DIR = join(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  '..',
  'packages',
  'schema',
  'src',
  '__fixtures__',
  'survey',
);
const cone = JSON.parse(
  readFileSync(join(DIR, 'tiles', 'cone', 'tiles.json'), 'utf8'),
) as HeightTiles;

const ring = Array.from({ length: 24 }, (_, k): [number, number, number] => [
  302010 + 8 * Math.cos((2 * Math.PI * k) / 24),
  2574010 + 8 * Math.sin((2 * Math.PI * k) / 24),
  0,
]);
const UPDATED = '2026-10-01T00:00:00.000Z';
const pit: SurveyMeasurement = {
  id: 'm1',
  family: 'polygon',
  tool: 'volume',
  label: 'Pit',
  scope: { kind: 'site' },
  points: ring,
  items: [
    {
      id: 'a',
      from: { kind: 'reference', mode: 'level', levelM: 100 },
      to: { kind: 'current' },
      useDeadband: false,
    },
  ],
  results: [],
  createdAt: UPDATED,
  updatedAt: UPDATED,
};

let ports: MessageChannel | null = null;

beforeEach(() => {
  call.mockClear();
  ports = new MessageChannel();
  serveEngine(ports.port2, (url) => {
    const m = /survey\/surfaces\/cone\/(.+)$/.exec(url);
    return Promise.resolve(
      m?.[1] ? new Uint8Array(readFileSync(join(DIR, 'tiles', 'cone', m[1]))) : null,
    );
  });
  setEnginePort(ports.port1);
  engineClient().setContext({
    base: 'aio://project/p1/',
    surfaces: [{ ...cone, capture: 'c2' }],
    captures: ['c1', 'c2'],
    designs: [],
    site: { verticalDatum: { kind: 'project' } },
  });
  compareStore.setState({ projectId: 'p1', status: 'ready', current: {}, computed: {} });
  const file: MeasurementsFile = { schema: 'aio.measurements/1', measurements: [pit] };
  measureStore.setState({
    projectId: 'p1',
    status: 'ready',
    readOnly: false,
    file,
    savedText: JSON.stringify(file),
    resultsUnwritten: false,
    // autosave on: a derived result must still not write the file
    autosave: true,
    message: null,
  });
});

afterEach(() => {
  setEnginePort(null);
  ports?.port1.close();
  ports?.port2.close();
  ports = null;
});

const stored = () => measureStore.getState().file.measurements.find((m) => m.id === 'm1');
const writes = () => call.mock.calls.filter(([c]) => c === 'survey:writeMeasurements').length;

describe('results the app computes on its own', () => {
  it('are shown and kept for the next save, but are not a person edit', async () => {
    const r = await compute('m1', { auto: true });
    expect(r?.results[0]?.status).toBe('ok');
    const m = stored();
    expect(m?.results).toHaveLength(1);
    expect(m?.results[0]?.fingerprint).toBe(r?.results[0]?.fingerprint);
    expect(m?.updatedAt).toBe(UPDATED);
    const s = measureStore.getState();
    expect(isDirty(s)).toBe(false);
    expect(s.resultsUnwritten).toBe(true);
    expect(writes()).toBe(0);
    // the current fingerprint matches: not stale
    expect(compareStore.getState().current.m1).toEqual([r?.results[0]?.fingerprint]);

    // the next save writes them
    expect(await saveMeasurements()).toBe(true);
    expect(writes()).toBe(1);
    expect(measureStore.getState().resultsUnwritten).toBe(false);
  });

  it('leave a person edit unsaved, and revert keeps the derived results', async () => {
    measureStore.setState({ autosave: false });
    patchMeasurement('m1', { label: 'Pit north' });
    expect(isDirty(measureStore.getState())).toBe(true);
    await compute('m1', { auto: true });
    expect(isDirty(measureStore.getState())).toBe(true);
    expect(writes()).toBe(0);
    revertMeasurements();
    expect(stored()?.label).toBe('Pit');
    expect(stored()?.results).toHaveLength(1);
    expect(isDirty(measureStore.getState())).toBe(false);
  });

  it('computeAll passes auto on: the results are no person edit', async () => {
    await computeAll(['m1'], { auto: true });
    expect(stored()?.results).toHaveLength(1);
    expect(stored()?.updatedAt).toBe(UPDATED);
    expect(isDirty(measureStore.getState())).toBe(false);
    expect(writes()).toBe(0);
  });

  it('a person Recompute is an edit (autosave writes it)', async () => {
    await compute('m1');
    expect(stored()?.results).toHaveLength(1);
    expect(stored()?.updatedAt).not.toBe(UPDATED);
    expect(writes()).toBe(1);
  });
});

describe('surfaces read again in the background', () => {
  it('a failed read keeps the surfaces read before and the store ready', async () => {
    const surfaces = [{ ...cone, capture: 'c2' }];
    compareStore.setState({ status: 'ready', surfaces, error: null });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // `call` answers survey:surfaces with a failure here
    await refreshSurfaces();
    expect(compareStore.getState().status).toBe('ready');
    expect(compareStore.getState().surfaces).toBe(surfaces);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('the first read of a project failing fails the store', async () => {
    compareStore.setState({ status: 'loading', surfaces: [] });
    await refreshSurfaces();
    expect(compareStore.getState().status).toBe('error');
  });
});

describe('a run the measurement outgrew', () => {
  it('stores nothing when an item changed while it ran: the change is computed next', async () => {
    const running = compute('m1', { auto: true });
    // the person sets another level while the first run is still out (the Set of the base editor)
    const file = measureStore.getState().file;
    measureStore.setState({
      file: {
        ...file,
        measurements: file.measurements.map((m) =>
          m.id === 'm1'
            ? {
                ...m,
                items: m.items.map((it) => ({
                  ...it,
                  from: { kind: 'reference' as const, mode: 'level' as const, levelM: 90 },
                })),
              }
            : m,
        ),
      },
    });
    const r = await running;
    expect(r?.results[0]?.status).toBe('ok');
    // the answer was for level 100: not stored for level 90, and not taken as current
    expect(stored()?.results).toEqual([]);
    expect(compareStore.getState().current.m1).toBeUndefined();
    expect(compareStore.getState().running.m1).toBe(false);
    // the next run is for level 90
    const next = await compute('m1', { auto: true });
    expect(stored()?.results[0]?.fingerprint).toBe(next?.results[0]?.fingerprint);
    expect(next?.results[0]?.fingerprint).not.toBe(r?.results[0]?.fingerprint);
  });
});

describe('the check after a change', () => {
  it('lets a run in flight finish instead of replacing it: a person Recompute stays an edit', async () => {
    // an engine that reads its tiles only when let: the run is still out when the check fires
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    setEnginePort(null);
    ports?.port1.close();
    ports?.port2.close();
    ports = new MessageChannel();
    serveEngine(ports.port2, async (url) => {
      await gate;
      const m = /survey\/surfaces\/cone\/(.+)$/.exec(url);
      return m?.[1] ? new Uint8Array(readFileSync(join(DIR, 'tiles', 'cone', m[1]))) : null;
    });
    setEnginePort(ports.port1);
    engineClient().setContext({
      base: 'aio://project/p1/',
      surfaces: [{ ...cone, capture: 'c2' }],
      captures: ['c1', 'c2'],
      designs: [],
      site: { verticalDatum: { kind: 'project' } },
    });
    measureStore.setState({ focus: 'm1' });

    // a person's Recompute, then the check a change schedules, while the run is still out
    const person = compute('m1');
    scheduleCheck(0);
    const early = await Promise.race([
      person,
      new Promise<'still out'>((resolve) => {
        setTimeout(() => {
          resolve('still out');
        }, 150);
      }),
    ]);
    // the check did not start a run of its own over the person's (that cancelled it: null)
    expect(early).toBe('still out');
    release();
    const r = await person;
    expect(r?.results[0]?.status).toBe('ok');
    // stored as the person's edit, once
    expect(stored()?.results).toHaveLength(1);
    expect(stored()?.updatedAt).not.toBe(UPDATED);
    await vi.waitFor(() => {
      expect(compareStore.getState().running.m1).toBe(false);
    });
    expect(writes()).toBe(1);
  });

  it('is no longer running when the engine stops under a run', async () => {
    // an engine that never reads its tiles: the run is out when the engine is put away
    setEnginePort(null);
    ports?.port1.close();
    ports?.port2.close();
    ports = new MessageChannel();
    serveEngine(ports.port2, () => new Promise<Uint8Array | null>(() => undefined));
    setEnginePort(ports.port1);
    engineClient().setContext({
      base: 'aio://project/p1/',
      surfaces: [{ ...cone, capture: 'c2' }],
      captures: ['c1', 'c2'],
      designs: [],
      site: { verticalDatum: { kind: 'project' } },
    });
    const run = compute('m1');
    expect(compareStore.getState().running.m1).toBe(true);
    setEnginePort(null);
    expect(await run).toBeNull();
    // cancelled, and nothing took its place: Recompute is offered again
    expect(compareStore.getState().running.m1).toBe(false);
  });

  it('stays running when a newer run of the same measurement replaced it', async () => {
    const first = compute('m1', { auto: true });
    const second = compute('m1');
    expect(await first).toBeNull();
    // the first answer (cancelled) must not say the measurement is done
    expect(compareStore.getState().running.m1).toBe(true);
    expect((await second)?.results[0]?.status).toBe('ok');
    expect(compareStore.getState().running.m1).toBe(false);
  });
});

describe('an engine that dies', () => {
  afterEach(() => {
    setEngineStarter(null);
  });

  it('fails the run with what happened, and the next Recompute starts a new engine with the same project', async () => {
    // every engine started here; the first never reads its tiles, so its run is out when it dies
    const started: MessageChannel[] = [];
    setEngineStarter(() => {
      const ch = new MessageChannel();
      const first = started.length === 0;
      started.push(ch);
      serveEngine(ch.port2, (url) => {
        if (first) return new Promise<Uint8Array | null>(() => undefined);
        const m = /survey\/surfaces\/cone\/(.+)$/.exec(url);
        return Promise.resolve(
          m?.[1] ? new Uint8Array(readFileSync(join(DIR, 'tiles', 'cone', m[1]))) : null,
        );
      });
      return ch.port1;
    });
    engineClient().setContext({
      base: 'aio://project/p1/',
      surfaces: [{ ...cone, capture: 'c2' }],
      captures: ['c1', 'c2'],
      designs: [],
      site: { verticalDatum: { kind: 'project' } },
    });
    expect(started).toHaveLength(1);

    const run = compute('m1');
    expect(compareStore.getState().running.m1).toBe(true);
    // the worker reports an uncaught error (as the browser does on its Worker object)
    const dying = started[0]?.port1 as unknown as { onerror?: (ev: { message?: string }) => void };
    dying.onerror?.({ message: 'Uncaught RangeError: Array buffer allocation failed' });
    expect(await run).toBeNull();
    const s = compareStore.getState();
    expect(s.running.m1).toBe(false);
    expect(s.problems.m1).toMatch(/comparison engine stopped/);
    expect(s.problems.m1).toMatch(/Recompute/);
    expect(stored()?.results).toEqual([]);

    // Recompute: a new engine, told the project again, computes
    const again = await compute('m1');
    expect(started).toHaveLength(2);
    expect(again?.results[0]?.status).toBe('ok');
    expect(compareStore.getState().problems.m1).toBeUndefined();
    expect(stored()?.results).toHaveLength(1);
    for (const ch of started) {
      ch.port1.close();
      ch.port2.close();
    }
  });
});

describe('a live run while editing a lined-up date', () => {
  it('receives the stored-frame ring, as the saved runs do', async () => {
    const manifest: ProjectManifest = {
      schema: 'aio.project/1',
      id: 'p1',
      name: 'P',
      crs: { epsg: 32640 },
      origin: [0, 0, 0],
      captures: [
        { id: 'c1', label: 'One', date: '2026-01-01' },
        {
          id: 'c2',
          label: 'Two',
          date: '2026-02-01',
          lineUp: { eastM: 2, northM: -1, with: 'c1', at: '2026-10-16T08:00:00Z' },
        },
      ],
      layers: [],
      severityModels: [],
      classCatalogues: [],
    };
    workspace.getState().openProject({ id: 'p1', root: 'E:/t', manifest });
    const file: MeasurementsFile = {
      schema: 'aio.measurements/1',
      measurements: [{ ...pit, scope: { kind: 'survey', capture: 'c2' } }],
    };
    measureStore.setState({ file, savedText: JSON.stringify(file), autosave: false });
    const off = followMeasurements();
    // the vertices as drawn: the date's shift (2 m east, 1 m south) added
    const drawn = ring.map(([e, n, z]): [number, number, number] => [e + 2, n - 1, z]);
    measureStore.setState({
      focus: 'm1',
      editing: { points: drawn, dragging: null, selected: null } as never,
    });
    // the live run goes through the debounced engine: give it more than the default 1 s, which a
    // full parallel `pnpm check` can use up
    await vi.waitFor(
      () => {
        expect(compareStore.getState().computed.m1?.live).toBe(true);
      },
      { timeout: 5000 },
    );
    expect(compareStore.getState().computed.m1?.ringKey).toContain('302018');
    expect(compareStore.getState().computed.m1?.ringKey).not.toContain('302020');
    off();
  });
});

describe('survey dates that arrive while the project is open', () => {
  const manifest = (dates: Record<string, string>): ProjectManifest => ({
    schema: 'aio.project/1',
    id: 'p1',
    name: 'P',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: Object.entries(dates).map(([id, date]) => ({ id, label: id, date })),
    layers: [],
    severityModels: [],
    classCatalogues: [],
  });
  const open = (m: ProjectManifest) => {
    workspace.getState().openProject({ id: 'p1', root: 'E:/t', manifest: m });
  };
  const ids = () => compareStore.getState().captures.map((c) => c.id);
  let off: () => void = () => undefined;

  beforeEach(() => {
    compareStore.setState({ captures: [], surfaces: [{ ...cone, capture: 'c2' }], designs: [] });
  });
  afterEach(() => {
    off();
    call.mockReset();
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'survey:writeMeasurements'
          ? { ok: true, value: { ok: true } }
          : { ok: false, error: 'not in this test' },
      ),
    );
    workspace.getState().closeProject();
    compareStore.setState({ captures: [], surfaces: [] });
  });

  it('are taken in date order, told to the engine, and the focused volume is computed', async () => {
    open(manifest({}));
    off = followMeasurements();
    const context = vi.spyOn(engineClient(), 'setContext');
    measureStore.setState({ focus: 'm1' });
    workspace.getState().replaceManifest(manifest({ c2: '2026-02-01', c1: '2026-01-01' }));
    expect(ids()).toEqual(['c1', 'c2']);
    expect(context).toHaveBeenCalledTimes(1);
    expect(context.mock.calls[0]?.[0].captures).toEqual(['c1', 'c2']);
    await vi.waitFor(
      () => {
        expect(stored()?.results[0]?.status).toBe('ok');
      },
      { timeout: 5000 },
    );
    // a date changed is taken too; any other edit of the manifest leaves the dates as they are
    workspace.getState().replaceManifest(manifest({ c2: '2025-12-01', c1: '2026-01-01' }));
    expect(ids()).toEqual(['c2', 'c1']);
    const same = compareStore.getState().captures;
    workspace
      .getState()
      .replaceManifest({ ...manifest({ c2: '2025-12-01', c1: '2026-01-01' }), name: 'Q' });
    expect(compareStore.getState().captures).toBe(same);
    expect(context).toHaveBeenCalledTimes(2);
  });

  it('are not lost while the project is still loading', async () => {
    const answers: (() => void)[] = [];
    call.mockImplementation(
      (channel: string) =>
        new Promise((resolve) => {
          answers.push(() => {
            resolve(
              (channel === 'survey:surfaces'
                ? { ok: true, value: { ok: true, surfaces: [{ ...cone, capture: 'c2' }] } }
                : { ok: false, error: 'not in this test' }) as never,
            );
          });
        }),
    );
    compareStore.setState({ projectId: null, status: 'idle' });
    const first = manifest({});
    open(first);
    off = followMeasurements();
    const context = vi.spyOn(engineClient(), 'setContext');
    const load = loadCompare({ id: 'p1', root: 'E:/t', manifest: first });
    expect(compareStore.getState().status).toBe('loading');
    workspace.getState().replaceManifest(manifest({ c1: '2026-01-01', c2: '2026-02-01' }));
    for (const a of answers) a();
    await load;
    expect(compareStore.getState().status).toBe('ready');
    expect(ids()).toEqual(['c1', 'c2']);
    expect(context.mock.calls.at(-1)?.[0].captures).toEqual(['c1', 'c2']);
  });

  it('that came before the load began, or while nothing followed, are taken as well', async () => {
    // the load is handed the manifest of the render before
    compareStore.setState({ projectId: null, status: 'idle' });
    open(manifest({ c1: '2026-01-01' }));
    await loadCompare({ id: 'p1', root: 'E:/t', manifest: manifest({}) });
    expect(ids()).toEqual(['c1']);
    // the measurements layer was off screen when the manifest changed
    compareStore.setState({ status: 'ready' });
    workspace.getState().replaceManifest(manifest({ c1: '2026-01-01', c2: '2026-02-01' }));
    expect(ids()).toEqual(['c1']);
    off = followMeasurements();
    expect(ids()).toEqual(['c1', 'c2']);
  });

  it('an older read of the surfaces that answers late does not undo a newer one', async () => {
    const answers: ((capture: string) => void)[] = [];
    call.mockImplementation((channel: string) =>
      channel === 'survey:surfaces'
        ? new Promise((resolve) => {
            answers.push((capture) => {
              resolve({
                ok: true,
                value: { ok: true, surfaces: [{ ...cone, capture }] },
              } as never);
            });
          })
        : Promise.resolve({ ok: false, error: 'not in this test' }),
    );
    const older = refreshSurfaces();
    const asked = answers.length;
    const newer = refreshSurfaces();
    for (const a of answers.slice(asked)) a('new');
    await newer;
    for (const a of answers.slice(0, asked)) a('old');
    await older;
    expect(compareStore.getState().surfaces.map((x) => x.capture)).toEqual(['new']);
  });
});

describe('a weighed tonnage typed into the weight calculator', () => {
  const project = (id: string): { id: string; root: string; manifest: ProjectManifest } => ({
    id,
    root: `E:/${id}`,
    manifest: {
      schema: 'aio.project/1',
      id,
      name: id,
      crs: { epsg: 32640 },
      origin: [0, 0, 0],
      captures: [{ id: 'c1', label: 'One', date: '2026-01-01' }],
      layers: [],
      severityModels: [],
      classCatalogues: [],
    },
  });

  afterEach(() => {
    workspace.getState().closeProject();
    compareStore.setState({ tonnes: {} });
  });

  it('is held by measurement id while the project stays open', () => {
    workspace.getState().openProject(project('p1'));
    setTonnes('m1', 4321.5);
    expect(compareStore.getState().tonnes).toEqual({ m1: 4321.5 });
  });

  it('is gone once the project is closed, and stays gone when the same project opens again', async () => {
    workspace.getState().openProject(project('p1'));
    setTonnes('m1', 4321.5);
    workspace.getState().closeProject();
    expect(compareStore.getState().tonnes).toEqual({});
    // the same project again: the store still names it, and its load is skipped
    workspace.getState().openProject(project('p1'));
    await loadCompare(project('p1'));
    expect(compareStore.getState().projectId).toBe('p1');
    expect(compareStore.getState().tonnes).toEqual({});
  });

  it('never shows in another project that has a measurement of the same id', () => {
    workspace.getState().openProject(project('p1'));
    setTonnes('m1', 4321.5);
    // switched without a close in between, before the other project's load has run
    workspace.getState().openProject(project('p2'));
    expect(compareStore.getState().tonnes).toEqual({});
  });
});

/** The value, which the test has made sure is there. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('missing');
  return v;
}

describe('results over time and the spread across bases', () => {
  const caps = [
    { id: 'c1', label: 'One', date: '2026-01-01' },
    { id: 'c2', label: 'Two', date: '2026-02-01' },
  ];
  /** Put a measurement in the file as it is now, with some fields changed. */
  const put = (patch: Partial<SurveyMeasurement>) => {
    const file = measureStore.getState().file;
    measureStore.setState({
      file: {
        ...file,
        measurements: file.measurements.map((m) => (m.id === 'm1' ? { ...m, ...patch } : m)),
      },
    });
  };
  const kit = (r: ComparisonResult, epoch: string): ComparisonResult => ({
    ...r,
    netM3: 60,
    totalM3: 64,
    fingerprint: `kit:P01:${epoch}:plane`,
    carried: { from: 'kit', base: 'plane', pile: 'P01', epoch },
  });

  beforeEach(() => {
    compareStore.setState({ captures: caps });
  });

  it('computeSeries computes only missing and stale dates', async () => {
    const spy = vi.spyOn(engineClient(), 'series');
    expect(await computeSeries('m1')).toBe(true);
    expect(stored()?.series?.map((r) => r.toCapture)).toEqual(['c1', 'c2']);
    expect(spy).toHaveBeenCalledTimes(1);
    // derived numbers, not a person's edit
    expect(isDirty(measureStore.getState())).toBe(false);
    expect(stored()?.updatedAt).toBe(UPDATED);
    expect(stored()?.series?.some((r) => seriesStale(must(stored()), r))).toBe(false);

    // nothing missing or stale: nothing run, nothing stored
    expect(await computeSeries('m1')).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);

    // c1's row was computed from other inputs: only c1 is run again
    put({
      series: stored()?.series?.map((r) =>
        r.toCapture === 'c1' ? { ...r, fingerprint: 'old' } : r,
      ),
    });
    const row = must(stored()?.series?.[0]);
    expect(seriesStale(must(stored()), row)).toBe(true);
    await computeSeries('m1');
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1]?.[0].captures).toEqual(['c1']);
    expect(stored()?.series?.map((r) => r.fingerprint)).not.toContain('old');

    // a date asked for on its own: only that one, when it is missing
    put({ series: [] });
    await computeSeries('m1', { captures: ['c2'] });
    expect(spy.mock.calls[2]?.[0].captures).toEqual(['c2']);
    expect(stored()?.series?.map((r) => r.toCapture)).toEqual(['c2']);
    spy.mockRestore();
  });

  it('runs a pile with the piles it shares an edge with, and a moved neighbour makes it stale', async () => {
    // a second pile whose edge runs along the west side of m1's ring, and one far away
    const west: SurveyMeasurement = {
      ...pit,
      id: 'm2',
      label: 'West',
      points: [
        [302002, 2574005, 0],
        [302002.2, 2574015, 0],
        [301990, 2574015, 0],
        [301990, 2574005, 0],
      ],
      results: [],
    };
    const far: SurveyMeasurement = {
      ...west,
      id: 'm3',
      points: west.points.map((p): [number, number, number] => [p[0] - 100, p[1], 0]),
    };
    put({
      items: [{ id: 'a', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false }],
    });
    const file = measureStore.getState().file;
    measureStore.setState({ file: { ...file, measurements: [...file.measurements, west, far] } });
    const run = vi.spyOn(engineClient(), 'run');
    const series = vi.spyOn(engineClient(), 'series');
    await compute('m1');
    await computeSeries('m1');
    const nb = run.mock.calls[0]?.[0].neighbours;
    expect(nb).toEqual([west.points.map((p) => [p[0], p[1]])]);
    expect(series.mock.calls[0]?.[0].neighbours).toEqual(nb);
    const rows = must(stored()?.series);
    expect(rows.some((r) => seriesStale(must(stored()), r))).toBe(false);

    // a later survey date without heights yet, on which the traced neighbour has no outline: the
    // pile's current figure is still the one of the latest survey, with its neighbour
    const traced = { ...west, outlines: [{ capture: 'c2', points: west.points }] };
    const before = compareStore.getState();
    measureStore.setState({
      file: {
        ...measureStore.getState().file,
        measurements: measureStore
          .getState()
          .file.measurements.map((m) => (m.id === 'm2' ? traced : m)),
      },
    });
    compareStore.setState({
      surfaces: [{ ...cone, capture: 'c2' }],
      captures: [...before.captures, { id: 'c3', label: 'Three', date: '2026-03-01' }],
    });
    expect(neighboursOf(must(stored()), must(stored()).points)).toEqual(nb);
    compareStore.setState({ surfaces: before.surfaces, captures: before.captures });

    // the neighbour moves away: m1's dates are worked out on other inputs
    measureStore.setState({
      file: {
        ...measureStore.getState().file,
        measurements: measureStore
          .getState()
          .file.measurements.map((m) => (m.id === 'm2' ? { ...m, points: far.points } : m)),
      },
    });
    series.mockClear();
    await computeSeries('m1');
    expect(series).toHaveBeenCalledTimes(1);
    expect(series.mock.calls[0]?.[0].neighbours).toBeUndefined();
    run.mockRestore();
    series.mockRestore();
  });

  it('a carried result is not stale', async () => {
    await computeSeries('m1');
    const m = must(stored());
    const [first, second] = m.series ?? [];
    const carried = kit(must(first), 'e1');
    expect(seriesStale(m, carried)).toBe(false);
    // the result on the card: a fingerprint that is not the current one, still not stale
    compareStore.setState({ current: { m1: ['something else'] } });
    expect(isStale(compareStore.getState(), m, carried)).toBe(false);
    expect(isStale(compareStore.getState(), m, must(first))).toBe(true);

    // a carried date is kept, not run again
    put({ series: [carried, must(second)] });
    const spy = vi.spyOn(engineClient(), 'series');
    await computeSeries('m1');
    expect(spy).not.toHaveBeenCalled();
    expect(stored()?.series?.[0]?.carried?.base).toBe('plane');
    spy.mockRestore();
  });

  it('the check after a change does not replace a carried figure on its own', async () => {
    const r = await compute('m1', { live: true });
    put({ results: [kit(must(r?.results[0]), 'e2')] });
    compareStore.setState({ computed: {}, current: {} });
    measureStore.setState({ focus: 'm1' });
    scheduleCheck(0);
    // the check has run: fingerprints taken, the polygon computed (for its heat map only)
    await vi.waitFor(() => {
      const s = compareStore.getState();
      expect(s.current.m1).toHaveLength(1);
      expect(s.computed.m1).toBeDefined();
      expect(s.running.m1).toBe(false);
    });
    // the run was for the heat map only: what is shown is the stored kit figure, not the engine's
    const shown = compareStore.getState().computed.m1;
    expect(shown?.heatOnly).toBe(true);
    expect(shown?.heat.length).toBeGreaterThan(0);
    expect(shown?.results).toHaveLength(1);
    expect(shown?.results[0]?.carried?.epoch).toBe('e2');
    expect(shown?.results[0]?.netM3).toBe(60);
    expect(stored()?.results[0]?.carried?.epoch).toBe('e2');
    measureStore.setState({ focus: null });
  });

  it('a carried pile absent on the latest date gets no engine figure from the check', async () => {
    const r = await compute('m1', { live: true });
    put({ results: [], series: [kit({ ...must(r?.results[0]), toCapture: 'c1' }, 'e1')] });
    compareStore.setState({ computed: {}, current: {} });
    measureStore.setState({ focus: 'm1' });
    scheduleCheck(0);
    await vi.waitFor(() => {
      const s = compareStore.getState();
      expect(s.current.m1).toHaveLength(1);
      expect(s.computed.m1).toBeDefined();
      expect(s.running.m1).toBe(false);
    });
    expect(compareStore.getState().computed.m1?.results).toEqual([]);
    expect(stored()?.results).toEqual([]);
    measureStore.setState({ focus: null });
  });

  it('series rows are stale after a vertex is edited, until computed again', async () => {
    await computeSeries('m1');
    const row = must(stored()?.series?.[1]);
    expect(seriesStale(must(stored()), row)).toBe(false);
    put({ points: ring.map(([e, n, z], k) => (k === 0 ? [e + 1, n, z] : [e, n, z])) });
    expect(seriesStale(must(stored()), row)).toBe(true);
    expect(await computeSeries('m1')).toBe(true);
    expect(stored()?.series?.some((x) => seriesStale(must(stored()), x))).toBe(false);
  });

  it('a stored figure still counts on its own date once a later survey date is added', async () => {
    // the pile was opened while c2 was the latest date: its stored figure is c2's
    await compute('m1', { auto: true });
    await computeSeries('m1');
    const figure = must(stored()?.results[0]);
    expect(figure.toCapture).toBe('c2');
    // c3 arrives with its own surface, and "current" means c3 from now on
    const later = [...caps, { id: 'c3', label: 'Three', date: '2026-03-01' }];
    const surfaces = [
      { ...cone, capture: 'c2' },
      { ...cone, id: 'cone3', capture: 'c3', fingerprint: 'sha256:c3' },
    ];
    compareStore.setState({ captures: later, surfaces });
    engineClient().setContext({
      base: 'aio://project/p1/',
      surfaces,
      captures: ['c1', 'c2', 'c3'],
      designs: [],
      site: { verticalDatum: { kind: 'project' } },
    });
    await checkFingerprints();
    const m = must(stored());
    expect(isStale(compareStore.getState(), m, figure)).toBe(true);
    expect(datedStale(m, figure, true)).toBe(false);
    // a reopened project has not worked its dates out yet
    const { seriesCurrent, seriesInputs } = compareStore.getState();
    compareStore.setState({ seriesCurrent: {}, seriesInputs: {} });
    expect(datedStale(m, figure, true)).toBe(false);
    compareStore.setState({ seriesCurrent, seriesInputs });
    // an edited outline makes it stale on its own date too
    const moved = ring.map(([e, n, z]): [number, number, number] => [e + 1, n, z]);
    expect(datedStale({ ...m, points: moved }, figure, true)).toBe(true);
    // and so do other heights on that date
    expect(datedStale(m, { ...figure, fingerprint: 'sha256:other' }, true)).toBe(true);
    // on the latest date the stored figure goes by the current fingerprints as before
    compareStore.setState({ captures: caps, surfaces: surfaces.slice(0, 1) });
    expect(datedStale(m, figure, true)).toBe(true);
    compareStore.setState({ surfaces: [] });
  });

  it("works each date out on that date's own outline; a changed outline makes it stale", async () => {
    const moved = ring.map(([e, n, z]): [number, number, number] => [e + 2, n, z]);
    put({ outlines: [{ capture: 'c1', points: moved }] });
    const series = vi.spyOn(engineClient(), 'series');
    const prints = vi.spyOn(engineClient(), 'seriesFingerprints');
    expect(await computeSeries('m1')).toBe(true);
    const asked = series.mock.calls.map(([req]) => ({ ring: req.ring, captures: req.captures }));
    expect(asked).toEqual([
      { ring: moved.map(([e, n]) => [e, n]), captures: ['c1'] },
      { ring: ring.map(([e, n]) => [e, n]), captures: ['c2'] },
    ]);
    expect(prints.mock.calls.map(([req]) => req.captures)).toEqual([['c1'], ['c2']]);
    expect(stored()?.series?.map((r) => r.toCapture)).toEqual(['c1', 'c2']);
    const row = must(stored()?.series?.[0]);
    expect(seriesStale(must(stored()), row)).toBe(false);
    // one date's outline edited: the dates are stale until computed again
    put({ outlines: [{ capture: 'c1', points: ring.map(([e, n, z]) => [e + 3, n, z]) }] });
    expect(seriesStale(must(stored()), row)).toBe(true);
    series.mockRestore();
    prints.mockRestore();
  });

  it('no mixed series: an item with carried figures is not computed over time', async () => {
    const r = await compute('m1', { live: true });
    const fresh = must(r?.results[0]);
    const spy = vi.spyOn(engineClient(), 'series');
    // a carried figure on the latest date
    put({ results: [kit(fresh, 'e2')] });
    expect(await computeSeries('m1')).toBe(false);
    expect(stored()?.series).toBeUndefined();
    // only carried figures over time (absent on the latest date)
    put({ results: [], series: [kit({ ...fresh, toCapture: 'c1' }, 'e1')] });
    expect(await computeSeries('m1')).toBe(false);
    expect(stored()?.series).toHaveLength(1);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('recomputeStandard accepts a pile absent on the latest date and keeps was', async () => {
    const r = await compute('m1', { live: true });
    const fresh = must(r?.results[0]);
    put({
      results: [],
      series: [
        kit({ ...fresh, toCapture: 'c1' }, 'e1'),
        { ...kit({ ...fresh, toCapture: 'c2' }, 'e2'), netM3: 70, totalM3: 72 },
      ],
    });
    expect(await recomputeStandard('m1')).toBeNull();
    const m = stored();
    expect(m?.results).toHaveLength(1);
    expect(m?.results[0]?.carried).toBeUndefined();
    expect(m?.series).toBeUndefined();
    // the latest carried figure is the "was"
    expect(m?.previousResults).toEqual([
      expect.objectContaining({ netM3: 70, totalM3: 72, label: 'kit, Best-fit plane' }),
    ]);
  });

  it('editing a carried pile accepts the standard base: the next check replaces it, keeping was', async () => {
    const r = await compute('m1', { live: true });
    put({ results: [kit(must(r?.results[0]), 'e2')] });
    const off = followMeasurements();
    try {
      measureStore.setState({ focus: 'm1' });
      // the person moves a vertex
      put({ points: ring.map(([e, n, z], k) => (k === 0 ? [e + 1, n, z] : [e, n, z])) });
      await vi.waitFor(
        () => {
          expect(stored()?.results[0]?.carried).toBeUndefined();
        },
        { timeout: 5000 },
      );
      const m = stored();
      expect(m?.results[0]?.status).toBe('ok');
      expect(m?.previousResults).toEqual([
        expect.objectContaining({ netM3: 60, totalM3: 64, label: 'kit, Best-fit plane' }),
      ]);
      expect(m?.updatedAt).not.toBe(UPDATED);
    } finally {
      off();
      measureStore.setState({ focus: null });
    }
  });

  it('a carried pile left as it was is not taken as accepted', async () => {
    const r = await compute('m1', { live: true });
    put({ results: [kit(must(r?.results[0]), 'e2')] });
    const off = followMeasurements();
    try {
      compareStore.setState({ computed: {}, current: {} });
      measureStore.setState({ focus: 'm1' });
      // a label is not an input
      put({ label: 'Renamed' });
      await vi.waitFor(() => {
        const s = compareStore.getState();
        expect(s.computed.m1).toBeDefined();
        expect(s.running.m1).toBe(false);
      });
      expect(stored()?.results[0]?.carried?.epoch).toBe('e2');
    } finally {
      off();
      measureStore.setState({ focus: null });
    }
  });

  it('Recompute all keeps a carried pile only while its points are as they were', async () => {
    const r = await compute('m1', { live: true });
    const off = followMeasurements();
    try {
      put({ results: [kit(must(r?.results[0]), 'e2')] });
      expect(keepsCarried(must(stored()))).toBe(true);
      put({ label: 'Renamed' });
      expect(keepsCarried(must(stored()))).toBe(true);
      put({ points: ring.map((p): [number, number, number] => [p[0] + 1, p[1], p[2]]) });
      expect(hasCarried(must(stored()))).toBe(true);
      expect(keepsCarried(must(stored()))).toBe(false);
    } finally {
      off();
    }
  });

  it('a cancelled spread run is no longer computing', async () => {
    put({
      items: [{ id: 'a', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false }],
    });
    const spy = vi.spyOn(engineClient(), 'spread').mockRejectedValueOnce(new RunCancelled());
    expect(await computeSpread('m1')).toBeNull();
    expect(compareStore.getState().spreads.m1).toBeUndefined();
    spy.mockRestore();
  });

  it('read-only: computeSeries holds the dates in memory and writes nothing', async () => {
    measureStore.setState({ readOnly: true });
    const series = vi.spyOn(engineClient(), 'series');
    const spread = vi.spyOn(engineClient(), 'spread');
    const before = measureStore.getState().savedText;
    // a client opening a package sees the whole volume history, as the report prints it
    expect(await computeSeries('m1')).toBe(true);
    expect(series).toHaveBeenCalled();
    expect(stored()?.series?.map((r) => r.toCapture)).toEqual(['c1', 'c2']);
    expect(measureStore.getState().resultsUnwritten).toBe(false);
    expect(writes()).toBe(0);
    expect(measureStore.getState().savedText).not.toBe(before);
    // nothing else is computed or stored in a read-only project
    put({
      items: [{ id: 'a', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false }],
    });
    expect(await computeSpread('m1')).toBeNull();
    expect(await recomputeStandard('m1')).not.toBeNull();
    expect(spread).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
  });

  it('no spread next to a figure carried from the kit', async () => {
    const smart = { id: 'a', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false };
    const m: SurveyMeasurement = { ...pit, items: [smart as SurveyMeasurement['items'][number]] };
    expect(spreadItem(m)?.id).toBe('a');
    const r = await compute('m1', { live: true });
    const carried = kit(must(r?.results[0]), 'e1');
    expect(spreadItem({ ...m, results: [carried] })).toBeNull();
    // a pile absent on the latest date: carried figures over time only
    expect(spreadItem({ ...m, series: [carried] })).toBeNull();
    put({ items: m.items, results: [carried] });
    const spy = vi.spyOn(engineClient(), 'spread');
    expect(await computeSpread('m1')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('spread is memoised per fingerprint', async () => {
    put({
      items: [{ id: 'a', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false }],
    });
    const spy = vi.spyOn(engineClient(), 'spread');
    const a = await computeSpread('m1');
    expect(a?.nets.length).toBeGreaterThanOrEqual(2);
    expect(await computeSpread('m1')).toEqual(a);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(compareStore.getState().spreads.m1?.value).toEqual(a);
    // not stored on the measurement
    expect(JSON.stringify(measureStore.getState().file)).not.toContain('nets');

    // other inputs, another fingerprint: computed again
    put({ points: ring.map(([e, n, z]) => [e + 0.5, n, z]) });
    await computeSpread('m1');
    expect(spy).toHaveBeenCalledTimes(2);

    // a base outside the spread bases has none, and nothing is run
    put({
      items: [
        {
          id: 'a',
          from: { kind: 'reference', mode: 'level', levelM: 100 },
          to: { kind: 'current' },
          useDeadband: false,
        },
      ],
    });
    expect(await computeSpread('m1')).toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('recomputeStandard says why when nothing ran: engine not ready, too few points', async () => {
    const r = await compute('m1', { live: true });
    put({ results: [kit(must(r?.results[0]), 'e2')] });
    compareStore.setState({ status: 'loading' });
    expect(await recomputeStandard('m1')).toBe(t('vol.card.engineStarting'));
    compareStore.setState({ status: 'ready' });
    put({ points: ring.slice(0, 2) });
    expect(await recomputeStandard('m1')).toBe(t('vol.card.needPoints'));
    // the carried figure stays
    expect(stored()?.results[0]?.carried).toBeDefined();
  });

  it('recomputeStandard replaces a carried figure with the engine one and keeps was', async () => {
    const r = await compute('m1', { live: true });
    const fresh = must(r?.results[0]);
    put({
      results: [kit(fresh, 'e2')],
      series: [kit({ ...fresh, toCapture: 'c1' }, 'e1')],
    });
    expect(await recomputeStandard('m1')).toBeNull();
    const m = stored();
    expect(m?.results).toHaveLength(1);
    expect(m?.results[0]?.carried).toBeUndefined();
    expect(m?.results[0]?.fingerprint).toBe(fresh.fingerprint);
    expect(m?.previousResults).toEqual([
      expect.objectContaining({ netM3: 60, totalM3: 64, label: 'kit, Best-fit plane' }),
    ]);
    // the carried figures over time go; the engine computes those dates on demand
    expect(m?.series).toBeUndefined();
    // both dates' old figures stay on record, and the person's own Recompute is the acceptance
    expect(m?.methodReview?.rows.map((x) => [x.capture, x.netM3, x.base])).toEqual([
      ['c1', 60, 'plane'],
      [fresh.toCapture, 60, 'plane'],
    ]);
    expect(m?.methodReview?.acceptedAt).toBeDefined();
    // the person accepted it: an edit
    expect(m?.updatedAt).not.toBe(UPDATED);
    expect(isStale(compareStore.getState(), must(m), must(m?.results[0]))).toBe(false);
  });

  it('Recompute all keeps carried kit figures and their history', async () => {
    // a pile with no carried figure: Recompute all stores it as the person's edit
    await computeAll(['m1']);
    expect(stored()?.updatedAt).not.toBe(UPDATED);
    put({ updatedAt: UPDATED });
    const r = await compute('m1', { live: true });
    const fresh = must(r?.results[0]);
    put({
      results: [kit(fresh, 'e2')],
      series: [kit({ ...fresh, toCapture: 'c1' }, 'e1')],
    });
    expect(carriedIds(['m1'])).toEqual(['m1']);
    await computeAll(['m1']);
    const m = stored();
    expect(m?.results[0]?.carried?.epoch).toBe('e2');
    expect(m?.results[0]?.netM3).toBe(60);
    expect(m?.series?.[0]?.carried?.epoch).toBe('e1');
    expect(m?.previousResults).toBeUndefined();
    // nothing the person changed
    expect(m?.updatedAt).toBe(UPDATED);
  });

  /** The file last written to disk. */
  const lastWritten = () =>
    (
      call.mock.calls.filter(([c]) => c === 'survey:writeMeasurements').at(-1) as unknown as
        [string, { file: MeasurementsFile }] | undefined
    )?.[1].file;
  /** A carried kit headline on m1, as last saved. */
  const carriedSaved = async () => {
    const r = await compute('m1', { live: true });
    put({ results: [kit(must(r?.results[0]), 'e2')] });
    const s = measureStore.getState();
    measureStore.setState({ savedText: JSON.stringify(s.file), resultsUnwritten: false });
    call.mockClear();
  };

  it('acceptCarriedQuietly writes the standard base on the saved file, keeping was, not an edit', async () => {
    await carriedSaved();
    expect(await acceptCarriedQuietly(['m1'])).toEqual(['m1']);
    const s = measureStore.getState();
    expect(isDirty(s)).toBe(false);
    expect(s.resultsUnwritten).toBe(false);
    expect(s.undoChange).toBeNull();
    expect(stored()?.updatedAt).toBe(UPDATED);
    expect(stored()?.results[0]?.carried).toBeUndefined();
    const disk = must(lastWritten()).measurements.find((m) => m.id === 'm1');
    expect(disk?.results[0]?.carried).toBeUndefined();
    expect(disk?.results[0]?.fingerprint).toBe(stored()?.results[0]?.fingerprint);
    expect(disk?.previousResults).toEqual([
      expect.objectContaining({ netM3: 60, totalM3: 64, label: 'kit, Best-fit plane' }),
    ]);
    expect(carriedIds(['m1'])).toEqual([]);
    // moved by the app: waits for a person, on disk too
    expect(disk?.methodReview?.rows).toHaveLength(1);
    expect(disk?.methodReview?.acceptedAt).toBeUndefined();
    expect(methodReviewOf(must(disk))?.pending).toBe(true);
    // accepted: an ordinary edit that one Undo takes back
    expect(acceptMethod([must(stored())])).toBe(1);
    expect(methodReviewOf(must(stored()))?.pending).toBe(false);
    expect(isDirty(measureStore.getState())).toBe(true);
    const { undoChange } = measureStore.getState();
    expect(undoMeasureChange(must(undoChange).seq)).toBe(true);
    expect(methodReviewOf(must(stored()))?.pending).toBe(true);
  });

  it('a new figure that is stale cannot be accepted, nor any in a read-only project', async () => {
    await carriedSaved();
    await acceptCarriedQuietly(['m1']);
    const m = must(stored());
    expect(
      acceptMethod([{ ...m, results: m.results.map((x) => ({ ...x, status: 'stale' })) }]),
    ).toBe(0);
    measureStore.setState({ readOnly: true });
    expect(acceptMethod([m])).toBe(0);
    expect(methodReviewOf(must(stored()))?.pending).toBe(true);
  });

  it('acceptCarriedQuietly leaves a person edit unsaved and unwritten', async () => {
    await carriedSaved();
    measureStore.setState({ autosave: false });
    patchMeasurement('m1', { label: 'Pit north' });
    expect(await acceptCarriedQuietly(['m1'])).toEqual(['m1']);
    expect(isDirty(measureStore.getState())).toBe(true);
    expect(stored()?.label).toBe('Pit north');
    const disk = must(lastWritten()).measurements.find((m) => m.id === 'm1');
    expect(disk?.label).toBe('Pit');
    expect(disk?.results[0]?.carried).toBeUndefined();
    expect(disk?.previousResults).toHaveLength(1);
  });

  it('acceptCarriedQuietly in a read-only project accepts nothing', async () => {
    await carriedSaved();
    measureStore.setState({ readOnly: true });
    expect(await acceptCarriedQuietly(['m1'])).toEqual([]);
    expect(stored()?.results[0]?.carried).toBeDefined();
    expect(writes()).toBe(0);
  });

  it('acceptCarriedQuietly leaves a pile carried when its standard figure is refused', async () => {
    const r = await compute('m1', { live: true });
    const fresh = must(r?.results[0]);
    // the pile lies off every prepared surface: the engine refuses it
    const off = ring.map((p): [number, number, number] => [p[0] + 5000, p[1], p[2]]);
    put({
      points: off,
      results: [kit(fresh, 'e2')],
      series: [kit({ ...fresh, toCapture: 'c1' }, 'e1')],
    });
    const s = measureStore.getState();
    measureStore.setState({ savedText: JSON.stringify(s.file), resultsUnwritten: false });
    call.mockClear();
    expect(await acceptCarriedQuietly(['m1'])).toEqual([]);
    const m = stored();
    expect(m?.results[0]?.carried?.epoch).toBe('e2');
    expect(m?.series?.[0]?.carried?.epoch).toBe('e1');
    expect(m?.previousResults).toBeUndefined();
    expect(writes()).toBe(0);
    expect(carriedIds(['m1'])).toEqual(['m1']);
  });

  it('recomputeCarried accepts the standard base for each carried pile, keeping was', async () => {
    const r = await compute('m1', { live: true });
    put({ results: [kit(must(r?.results[0]), 'e2')] });
    expect(await recomputeCarried(['m1'])).toEqual([]);
    const m = stored();
    expect(m?.results[0]?.carried).toBeUndefined();
    expect(m?.previousResults).toHaveLength(1);
    expect(carriedIds(['m1'])).toEqual([]);
  });
});

describe('prepareSurfaces', () => {
  const manifest = {
    crs: 'EPSG:32640',
    captures: [{ id: 'c1', label: 'Survey 1', date: '2026-09-05' }],
    layers: [{ id: 'dsm-c1', name: 'DSM', kind: 'raster', role: 'dsm', capture: 'c1' }],
  } as unknown as Pick<ProjectManifest, 'captures' | 'layers' | 'crs'>;
  const started = () => call.mock.calls.filter(([channel]) => channel === 'jobs:start').length;

  afterEach(() => {
    jobsState.jobs = [];
    call.mockClear();
  });

  it('starts none beside a prepare job already at work on the project, the background one', async () => {
    compareStore.setState({ projectId: null, root: 'D:/p', surfaces: [], preparing: null });
    jobsState.jobs = [
      { id: 'j1', pipeline: 'survey.prepare', project: 'D:\\p\\', status: 'running' },
    ];
    expect(await prepareSurfaces(manifest)).toBeNull();
    expect(started()).toBe(0);
    expect(compareStore.getState().preparing).toBeNull();
  });

  it('starts one when no prepare job is at work there (another pipeline or folder aside)', async () => {
    compareStore.setState({ projectId: null, root: 'D:/p', surfaces: [], preparing: null });
    jobsState.jobs = [
      { id: 'j1', pipeline: 'survey.prepare', project: 'D:/p', status: 'done' },
      { id: 'j2', pipeline: 'survey.prepare', project: 'D:/other', status: 'running' },
      { id: 'j3', pipeline: 'photo.align', project: 'D:/p', status: 'running' },
    ];
    await prepareSurfaces(manifest);
    expect(started()).toBe(1);
  });
});
