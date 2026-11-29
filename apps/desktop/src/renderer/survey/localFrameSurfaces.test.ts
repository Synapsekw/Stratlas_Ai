// @vitest-environment jsdom
/**
 * A cloud or a DSM in a local frame is never a survey surface (29 Nov 2026): the survey lists grey
 * it with the reason and no job starts on it, in a project made in the wizard (a map frame that
 * holds local spaces) and in one made by a drop (its own frame is local) alike. A georeferenced
 * project reads as it did.
 */
import type { JobRecord, ProjectManifest } from '@aio/schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const started: { pipeline: string; project: string; params: Record<string, unknown> }[] = [];
const jobList: JobRecord[] = [];
vi.mock('../shell', () => ({
  bridge: {
    call: (channel: string) =>
      Promise.resolve(
        channel === 'survey:surfaces'
          ? { ok: true, value: { ok: true, surfaces: [] } }
          : channel === 'survey:readQa'
            ? { ok: true, value: { ok: true, files: [], readOnly: false } }
            : channel === 'survey:readHydroRuns'
              ? { ok: true, value: { ok: true, runs: [] } }
              : {
                  ok: true,
                  value: { ok: true, file: { schema: 'aio.terrain-edits/1', edits: [] } },
                },
      ),
  },
  jobs: {
    getState: () => ({
      jobs: jobList,
      selected: null,
      init: () => Promise.resolve(),
      start: (req: (typeof started)[number]) => {
        started.push(req);
        return Promise.resolve(null);
      },
    }),
    subscribe: () => () => undefined,
  },
  shell: { getState: () => ({ settings: {}, pkg: null }), subscribe: () => () => undefined },
}));
vi.mock('../author', () => ({ authorName: () => '' }));

const { cloudLayers, dtmFilterBlock, prepareCapture, qaStore, runDtmFilter, sourceOfCapture } =
  await import('./qaStore');
const { surfaceStates } = await import('./surfaceStates');
const { prepareParams } = await import('./compareStore');
const hydroStore = await import('./hydroStore');
const { workspace } = await import('@aio/workspace');
const { activeSpace } = await import('../spaces/activeSpace');

const REASON = 'Needs map coordinates. This space has its own frame.';
const LISTED = 'This space has its own frame';

const captures = [
  { id: 'd1', label: 'Tank', date: '2026-11-01' },
  { id: 'd2', label: 'Site', date: '2026-11-02' },
];
const tankCloud = {
  kind: 'pointcloud',
  id: 'pc-tank',
  name: 'Tank cloud',
  capture: 'd1',
  space: 's-a',
  format: 'copc',
};
const siteCloud = { kind: 'pointcloud', id: 'pc-site', name: 'Site cloud', capture: 'd2' };
const tank = { id: 's-a', name: 'Tank', crs: { local: 'tank' }, origin: [0, 0, 0] };

/** Made in the wizard: a map frame, one local space with a cloud, one cloud on the map. */
const wizard = {
  id: 'p',
  name: 'Plant',
  crs: { epsg: 32636 },
  origin: [500000, 2300000, 0],
  captures,
  spaces: [tank],
  layers: [tankCloud, siteCloud],
} as unknown as ProjectManifest;

/** Made by a drop: the project's own frame is local, and so is every layer in it. */
const dropped = {
  id: 'p',
  name: 'Tank',
  crs: { local: 'tank' },
  origin: [0, 0, 0],
  captures,
  layers: [
    { ...tankCloud, space: undefined },
    { kind: 'raster', id: 'dsm-tank', role: 'dsm', name: 'Floor', capture: 'd2' },
  ],
} as unknown as ProjectManifest;

/** The same layers with no local frame anywhere. */
const georeferenced = {
  ...wizard,
  spaces: undefined,
  layers: [{ ...tankCloud, space: undefined }, siteCloud],
} as unknown as ProjectManifest;

const open = (manifest: ProjectManifest) => {
  workspace.setState({
    project: { id: 'p', root: 'C:/projects/p', manifest },
  } as unknown as Parameters<typeof workspace.setState>[0]);
};

beforeEach(() => {
  started.length = 0;
  jobList.length = 0;
  qaStore.setState({ projectId: 'p', root: 'C:/projects/p', surfaces: [], busy: null });
  qaStore.setState({ message: null, readOnly: false });
});

describe('the survey surface of a date', () => {
  it('is never a cloud in a local frame', () => {
    expect(sourceOfCapture(wizard, 'd1')).toBeNull();
    expect(sourceOfCapture(wizard, 'd2')).toEqual({ kind: 'cloud', layer: 'pc-site' });
    expect(sourceOfCapture(dropped, 'd1')).toBeNull();
    expect(sourceOfCapture(dropped, 'd2')).toBeNull();
  });

  it('is the date own cloud in a georeferenced project, as before', () => {
    expect(sourceOfCapture(georeferenced, 'd1')).toEqual({ kind: 'cloud', layer: 'pc-tank' });
    // a manifest given by its layers alone cannot say, and reads as before
    expect(sourceOfCapture({ layers: wizard.layers }, 'd1')).toEqual({
      kind: 'cloud',
      layer: 'pc-tank',
    });
  });

  it('says why and starts no job when a local date is prepared', async () => {
    await prepareCapture(wizard, 'd1');
    expect(started).toEqual([]);
    expect(qaStore.getState().message).toEqual({ kind: 'error', text: `Tank: ${REASON}` });
    expect(qaStore.getState().busy).toBeNull();
  });
});

describe('the clouds of the DTM filter', () => {
  it('lists a cloud in a local frame greyed with the reason, after the ones it can read', () => {
    expect(cloudLayers(wizard)).toEqual([
      { id: 'pc-site', name: 'Site cloud', capture: 'd2' },
      { id: 'pc-tank', name: 'Tank cloud', capture: 'd1', disabledReason: LISTED },
    ]);
  });

  it('lists the clouds of a georeferenced project as before', () => {
    expect(cloudLayers(georeferenced)).toEqual([
      { id: 'pc-tank', name: 'Tank cloud', capture: 'd1' },
      { id: 'pc-site', name: 'Site cloud', capture: 'd2' },
    ]);
    expect(dtmFilterBlock(georeferenced, { found: true, pdal: true })).toBeNull();
  });

  it('is blocked with the reason when every cloud is in a local frame', () => {
    expect(dtmFilterBlock(dropped, { found: true, pdal: true })).toBe(REASON);
    // one cloud on the map is enough
    expect(dtmFilterBlock(wizard, { found: true, pdal: true })).toBeNull();
  });

  it('starts no job on a cloud in a local frame', async () => {
    open(wizard);
    await runDtmFilter('pc-tank', 'equipment');
    expect(started).toEqual([]);
    expect(qaStore.getState().message).toEqual({ kind: 'error', text: REASON });
    await runDtmFilter('pc-site', 'equipment');
    expect(started.map((s) => s.pipeline)).toEqual(['survey.cleanup']);
  });
});

describe('the surface state of each date', () => {
  it('reads a date whose only source is in a local frame as none, not as missing', () => {
    const s = surfaceStates(wizard, [], []);
    expect(s.get('d1')).toEqual({ kind: 'none' });
    expect(s.get('d2')).toEqual({ kind: 'missing' });
    const d = surfaceStates(dropped, [], []);
    expect(d.get('d1')).toEqual({ kind: 'none' });
    expect(d.get('d2')).toEqual({ kind: 'none' });
  });

  it('reads the dates of a georeferenced project as before', () => {
    const s = surfaceStates(georeferenced, [], []);
    expect(s.get('d1')).toEqual({ kind: 'missing' });
    expect(s.get('d2')).toEqual({ kind: 'missing' });
  });
});

describe('the surfaces prepared for a comparison', () => {
  it('leave out every source in a local frame', () => {
    expect(prepareParams(wizard, [])?.surfaces.map((s) => s.id)).toEqual(['pc-site']);
    expect(prepareParams(dropped, [])).toBeNull();
    // a DSM with no date in a local project is left out too
    const undated = {
      ...dropped,
      layers: [{ kind: 'raster', id: 'dsm-x', role: 'dsm', name: 'Floor' }],
    } as unknown as ProjectManifest;
    expect(prepareParams(undated, [])).toBeNull();
  });

  it('are those of a georeferenced project as before', () => {
    expect(prepareParams(georeferenced, [])?.surfaces.map((s) => s.id)).toEqual([
      'pc-tank',
      'pc-site',
    ]);
  });
});

describe('terrain analysis on a local space', () => {
  const dsm = { kind: 'raster', id: 'dsm-1', role: 'dsm', name: 'DSM', capture: 'd2' };
  const withDsm = { ...wizard, layers: [tankCloud, dsm] } as unknown as ProjectManifest;

  it('prepares no DSM that is in a local frame', () => {
    expect(hydroStore.prepareParams(dropped)).toBeNull();
    expect(hydroStore.prepareParams(withDsm)?.surfaces.map((s) => s.id)).toEqual(['dsm-d2']);
  });

  it('says why, and starts nothing, while the space on screen has its own frame', async () => {
    open(withDsm);
    activeSpace().getState().set('p', 's-a');
    expect(hydroStore.hydroBlock()).toBe(REASON);
    expect(await hydroStore.prepareSurfaces()).toBe(REASON);
    expect(await hydroStore.startHydro('hydro.flood', { level: 1 }, 'flood')).toBe(REASON);
    expect(started).toEqual([]);
  });

  it('runs as before on the space with the map', async () => {
    open(withDsm);
    activeSpace().getState().set('p', 'main');
    expect(hydroStore.hydroBlock()).toBeNull();
    expect(await hydroStore.prepareSurfaces()).toBeNull();
    expect(started.map((s) => s.pipeline)).toEqual(['survey.prepare']);
  });

  it('says why in a project whose own frame is local, instead of "no DSM"', async () => {
    open(dropped);
    expect(await hydroStore.prepareSurfaces()).toBe(REASON);
    expect(started).toEqual([]);
  });
});
