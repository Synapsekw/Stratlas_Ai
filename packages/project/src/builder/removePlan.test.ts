import { Layer } from '@aio/schema';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FIXTURE_JOBS,
  OUTSIDE,
  RUN_DONE,
  RUN_FAILED,
  RUN_FOLDERS,
  makeRemoveProject,
} from './removeFixture';
import { readManifestFile, writeManifestFile } from './create';
import {
  areaLayerId,
  layerRefs,
  namesAny,
  ownedPaths,
  planRemoval,
  planRemovalDetailed,
  valuesUnder,
} from './removePlan';

let dir: string;
let root: string;
beforeEach(async () => {
  ({ dir, root } = await makeRemoveProject());
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});
const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id).sort();
const put = async (rel: string, text = 'x') => {
  const f = join(root, ...rel.split('/'));
  await mkdir(dirname(f), { recursive: true });
  await writeFile(f, text);
};
const photos = (id: string, paths: string[]): Layer => ({
  kind: 'photos',
  id,
  name: id,
  visible: true,
  items: paths.map((path, i) => ({ id: `${id}-${String(i)}`, src: { path } })),
});
const addLayers = async (...layers: Layer[]) => {
  const m = await readManifestFile(root);
  await writeManifestFile(root, { ...m, layers: [...m.layers, ...layers] });
};

describe('planRemoval', () => {
  it('a photos layer takes its runs, their layers by outputs and by id, the comparison, tilesets, surfaces, detections and jobs', async () => {
    const p = await planRemoval(root, [{ layer: 'photos-a' }], { jobs: FIXTURE_JOBS });
    expect(p.refused).toBeUndefined();
    expect(ids(p.runs)).toEqual([RUN_DONE, RUN_FAILED].sort());
    expect(ids(p.layers)).toEqual(
      [
        'chg-1-heat',
        'photos-a',
        `${RUN_DONE}-dsm`,
        `${RUN_DONE}-ortho`,
        `${RUN_FAILED}-ortho`,
      ].sort(),
    );
    // the failed run never listed it: found by the <run>-ortho convention
    expect(p.layers.find((l) => l.id === `${RUN_FAILED}-ortho`)?.why).toEqual({
      madeBy: RUN_FAILED,
    });
    expect(p.runs.find((r) => r.id === RUN_DONE)?.why).toEqual({ usedBy: 'photos-a' });
    expect(ids(p.changes)).toEqual(['chg-1']);
    expect(p.changes[0]?.name).toBe('2026-10-12 to 2026-10-26');
    expect([...p.tilesets].sort()).toEqual([`${RUN_DONE}-mesh`, 'dsm-tiles']);
    expect([...p.surfaces].sort()).toEqual(['s-a', 's-a-clean']);
    expect(p.detections).toEqual(['detections/pass-1.json']);
    expect([...p.jobs].sort()).toEqual(['job-done', 'job-failed']);
    expect(p.files).toEqual(
      expect.arrayContaining([
        `photogrammetry/${RUN_DONE}`,
        `photogrammetry/${RUN_FAILED}`,
        `rasters/${RUN_FAILED}-ortho`,
        `rasters/${RUN_DONE}-dsm`,
        `sources/${RUN_DONE}-ortho.json`,
        `sources/${RUN_DONE}-ortho.png`,
        'photos/p1.jpg',
        'photos/p2.jpg',
        'photos/thumbs/p1.jpg',
        'change/chg-1.json',
        'change/chg-1',
        'tiles/dsm-tiles',
        `tiles/${RUN_DONE}-mesh`,
        'survey/surfaces/s-a',
        'survey/surfaces/s-a-clean',
        'detections/pass-1.json',
        'jobs/job-failed',
        'jobs/job-done',
      ]),
    );
    expect(p.files).not.toContain('rasters/dsm-b');
    expect(p.files).not.toContain('photos/thumbs/p2.jpg'); // never there
    expect(p.touches).toEqual({ issues: 1, walkPins: 0 });
    expect(p.bytes).toBeGreaterThan(0);
  });

  it("a date takes its layers and the comparison into another date, and that date's layers stay", async () => {
    const p = await planRemoval(root, [{ capture: 'c1' }]);
    expect(p.captures).toEqual(['c1']);
    expect(p.layers.find((l) => l.id === 'photos-a')?.why).toEqual({ filedUnder: 'c1' });
    expect(ids(p.changes)).toEqual(['chg-1']);
    expect(ids(p.layers)).toContain('chg-1-heat');
    expect(ids(p.layers)).not.toContain('dsm-b');
    expect(p.surfaces).not.toContain('s-b');
    expect(p.tilesets).not.toContain('b-tiles');
    expect(p.captures).not.toContain('c2');
  });

  it('a date takes a run read from outside folders whose layers all go, never the folders', async () => {
    // founder 13 Oct 2026: deleting the date removes all of it, the run folder and its jobs too
    const run = '20261014-0700';
    const other = '20261014-0800';
    await put(
      `photogrammetry/${run}/run.json`,
      JSON.stringify({
        id: run,
        status: 'done',
        photos: { source: { folders: [OUTSIDE] } },
        outputs: { layers: [`${run}-ortho`], tilesets: [] },
      }),
    );
    // a second run with one layer in c2 and one in c3: c3 stays, so the run stays
    await put(
      `photogrammetry/${other}/run.json`,
      JSON.stringify({
        id: other,
        status: 'done',
        photos: { source: { folders: [OUTSIDE] } },
        outputs: { layers: [`${other}-ortho`, `${other}-dsm`], tilesets: [] },
      }),
    );
    for (const id of [`${run}-ortho`, `${run}-dsm`, `${other}-ortho`, `${other}-dsm`])
      await put(`rasters/${id}/tiles.json`, '{}');
    await put(`jobs/job-out/job.log`);
    const m = await readManifestFile(root);
    const r = (id: string, capture: string): Layer => ({
      kind: 'raster',
      id,
      name: id,
      visible: true,
      src: { path: `rasters/${id}/tiles.json` },
      role: 'dsm',
      format: 'kit-pyramid',
      capture,
    });
    await writeManifestFile(root, {
      ...m,
      layers: [
        ...m.layers,
        r(`${run}-ortho`, 'c2'),
        r(`${run}-dsm`, 'c2'), // not listed by the run: found by the <run>-* convention
        r(`${other}-ortho`, 'c2'),
        r(`${other}-dsm`, 'c3'),
      ],
    });
    const jobs = [{ id: 'job-out', pipeline: 'photo.align', status: 'done', params: { run } }];
    const p = await planRemoval(root, [{ capture: 'c2' }], { jobs });
    expect(p.refused).toBeUndefined();
    expect(p.runs).toEqual([{ id: run, status: 'done', why: { filedUnder: 'c2' } }]);
    expect(p.files).toEqual(
      expect.arrayContaining([`photogrammetry/${run}`, `rasters/${run}-dsm`, 'jobs/job-out']),
    );
    expect(p.files).not.toContain(`photogrammetry/${other}`);
    expect(p.files).not.toContain(`photogrammetry/${RUN_FOLDERS}`); // it has no layers at all
    expect(p.jobs).toEqual(['job-out']);
    expect(p.keptOutside).toEqual([OUTSIDE]);
  });

  it('keeps a date that a volume names, and says so', async () => {
    const p = await planRemoval(root, [{ capture: 'c3' }]);
    expect(ids(p.layers)).toEqual(['dsm-c']);
    expect(p.captures).toEqual([]);
    expect(p.keptCaptures).toEqual([{ id: 'c3', by: 'volume' }]);
  });

  it('never lists the folders a run reads in place', async () => {
    const p = await planRemoval(root, [{ run: RUN_FOLDERS }]);
    expect(p.files).toEqual([`photogrammetry/${RUN_FOLDERS}`]);
    expect(p.keptOutside).toEqual([OUTSIDE]);
  });

  it('keeps a cleaned copy when the cloud it came from is removed', async () => {
    const cloud = (id: string, extra: Partial<Layer> = {}): Layer =>
      ({
        kind: 'pointcloud',
        id,
        name: id,
        visible: true,
        src: { path: `clouds/${id}.copc.laz` },
        format: 'copc',
        ...extra,
      }) as Layer;
    await put('clouds/scan.copc.laz');
    await put('clouds/scan-cleaned.copc.laz');
    await addLayers(
      cloud('scan'),
      cloud('scan-cleaned', { derived: { kind: 'cleanup', source: ['scan'], runId: 'j1' } }),
    );
    const p = await planRemoval(root, [{ layer: 'scan' }], { jobs: [] });
    expect(ids(p.layers)).toEqual(['scan']);
    expect(p.files).not.toContain('clouds/scan-cleaned.copc.laz');
  });

  it('does not move a file another remaining layer names', async () => {
    expect((await planRemoval(root, [{ layer: 'mesh-a' }])).files).toEqual([]);
    const clip = await planRemoval(root, [{ layer: 'clip-1' }]);
    expect(clip.files).toEqual(['video/clip-1.mp4']);
  });

  it('removes a layer whose files are already gone', async () => {
    await rm(join(root, 'rasters', 'dsm-c'), { recursive: true });
    const p = await planRemoval(root, [{ layer: 'dsm-c' }]);
    expect(ids(p.layers)).toEqual(['dsm-c']);
    expect(p.files).toEqual([]);
  });

  it('lists a run folder without a readable run.json by its folder name', async () => {
    await writeFile(join(root, 'photogrammetry', RUN_FAILED, 'run.json'), 'not json');
    const p = await planRemoval(root, [{ run: RUN_FAILED }]);
    expect(p.runs).toEqual([{ id: RUN_FAILED, status: null, why: 'asked' }]);
    expect(p.files).toContain(`photogrammetry/${RUN_FAILED}`);
    expect(ids(p.layers)).toEqual([`${RUN_FAILED}-ortho`]);
  });

  it('refuses while a job of a removed run is live, naming it', async () => {
    const jobs = [
      { id: 'j1', pipeline: 'photo.products', status: 'running', params: { run: RUN_DONE } },
    ];
    const p = await planRemoval(root, [{ layer: 'photos-a' }], { jobs });
    expect(p.refused).toBe(`Creating maps for run ${RUN_DONE} is still running. Cancel it first.`);
    expect(p.files).toEqual([]);
  });

  it('refuses while a live job names a removed layer deep in its params', async () => {
    const jobs = [
      {
        id: 'j2',
        pipeline: 'change.raster',
        status: 'cancelling',
        params: { pair: { layerFrom: 'dsm-b' } },
      },
    ];
    const p = await planRemoval(root, [{ layer: 'dsm-b' }], { jobs });
    expect(p.refused).toMatch(/still running\. Cancel it first\./);
  });

  describe("an area comparison's row while its other job still runs", () => {
    const AREA = 'c1-c2-change-area-pad-a';
    const scope = { id: 'pad-a', name: 'Pad A' };
    const mask = [
      [55.1, 25.1],
      [55.2, 25.1],
      [55.2, 25.2],
      [55.1, 25.1],
    ];
    const row: Layer = {
      kind: 'raster',
      id: AREA,
      name: 'Pad A: change, 2026-10-12 to 2026-10-26',
      visible: true,
      capture: 'c2',
      role: 'plan',
      format: 'kit-pyramid',
      src: { path: 'change/c1-c2-raster-area-pad-a/heat/tiles.json' },
      derived: { kind: 'change', changeId: 'c1-c2-raster-area-pad-a', from: 'c1', to: 'c2' },
    };
    const surface = (params: Record<string, unknown>) => ({
      id: 'j9',
      pipeline: 'change.surface',
      status: 'running',
      params: {
        from: { layer: `${RUN_DONE}-dsm`, kind: 'dsm' },
        to: { layer: 'dsm-b', kind: 'dsm' },
        mask,
        ...params,
      },
    });

    it('is refused while a scoped volume job of that area runs: it would add the row back', async () => {
      await addLayers(row);
      const p = await planRemoval(root, [{ layer: AREA }], { jobs: [surface({ scope })] });
      expect(p.refused).toBe(
        'Comparing the surfaces uses "Pad A: change, 2026-10-12 to 2026-10-26" and is still running. Cancel it first.',
      );
    });

    it('is refused while a scoped imagery job of that area runs, its dates from its params', async () => {
      await addLayers(row);
      const raster = {
        id: 'j8',
        pipeline: 'change.raster',
        status: 'starting',
        params: { from: 'c1', to: 'c2', layerFrom: 'x', layerTo: 'y', mask, scope },
      };
      const p = await planRemoval(root, [{ layer: AREA }], { jobs: [raster] });
      expect(p.refused).toMatch(/^Comparing the imagery uses .* Cancel it first.$/);
    });

    it('goes when the job is of another area, of the whole map or has ended', async () => {
      await addLayers(row);
      for (const job of [
        surface({ scope: { id: 'pad-b', name: 'Pad B' } }),
        surface({}),
        { ...surface({ scope }), status: 'done' },
        surface({ scope, captures: { from: 'c2', to: 'c3' } }),
      ]) {
        const p = await planRemoval(root, [{ layer: AREA }], { jobs: [job] });
        expect(p.refused, JSON.stringify(job.params)).toBeUndefined();
      }
    });
  });

  it('names an area comparison row as the Python pipelines do (change/derived.py area_layer_id)', () => {
    // the values python's area_layer_id gives for the same arguments
    expect(areaLayerId('c1', 'c2', 'pad-a')).toBe('c1-c2-change-area-pad-a');
    expect(areaLayerId('capture 1/x', 'c2', 'pad-a')).toBe('capture-1-x-c2-change-area-pad-a');
    expect(areaLayerId('d'.repeat(70), 'e'.repeat(60), 'zone.7')).toBe(
      `${'d'.repeat(70)}-${'e'.repeat(31)}-area-b9d93a1b3114`,
    );
  });

  it('refuses while walk.process runs on a removed walk, naming the walk', async () => {
    await addLayers({
      kind: 'walk',
      id: 'walk-w1',
      name: 'Morning walk',
      visible: true,
      record: { path: 'walks/w1/walk.json' },
      src: { path: 'walks/w1/playback.mp4' },
      durationS: 10,
    });
    const job = { id: 'j3', pipeline: 'walk.process', status: 'running', params: { walk: 'w1' } };
    const p = await planRemoval(root, [{ layer: 'walk-w1' }], { jobs: [job] });
    expect(p.refused).toBe(
      'Processing the walk uses "Morning walk" and is still running. Cancel it first.',
    );
    const other = [{ ...job, params: { walk: 'w2' } }];
    expect((await planRemoval(root, [{ layer: 'walk-w1' }], { jobs: other })).refused).toBe(
      undefined,
    );
  });

  it('a finished job never refuses', async () => {
    const p = await planRemoval(root, [{ layer: 'photos-a' }], { jobs: FIXTURE_JOBS });
    expect(p.refused).toBeUndefined();
  });

  it('refuses a package and an unknown target', async () => {
    const pkg = 'This project is a read-only package. Nothing can be added or changed.';
    expect((await planRemoval(root, [{ layer: 'photos-a' }], { readOnly: pkg })).refused).toBe(pkg);
    expect((await planRemoval(root, [{ layer: 'nope' }])).refused).toBe(
      'There is no dataset "nope" in this project.',
    );
    expect((await planRemoval(root, [{ run: 'nope' }])).refused).toMatch(/no run "nope"/);
    expect((await planRemoval(root, [{ capture: 'nope' }])).refused).toMatch(/no survey date/);
  });

  it('refuses a space the project does not list, and the project own space', async () => {
    expect((await planRemoval(root, [{ space: 'nope' }])).refused).toBe(
      'There is no space "nope" in this project.',
    );
    expect((await planRemoval(root, [{ space: 'main' }])).refused).toMatch(
      /own space cannot be deleted/,
    );
  });

  it('refuses a run id that is not a plain folder name, before it reaches the disk', async () => {
    // a run folder one level up, which '../x' would name if it were joined
    await writeFile(join(dir, 'run.json'), JSON.stringify({ id: 'x', status: 'failed' }));
    for (const run of ['../x', 'a/b', '..', `${RUN_FAILED}/../${RUN_DONE}`]) {
      const p = await planRemoval(root, [{ run }]);
      expect(p.refused).toBe(`There is no run "${run}" in this project.`);
      expect(p.runs).toEqual([]);
      expect(p.files).toEqual([]);
    }
  });

  it('refuses a path that leads outside the project through a junction', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'aio-outside-'));
    try {
      await writeFile(join(outside, 'precious.tif'), 'keep');
      await rm(join(root, 'rasters', 'dsm-b'), { recursive: true });
      await symlink(outside, join(root, 'rasters', 'dsm-b'), 'junction');
      const p = await planRemoval(root, [{ layer: 'dsm-b' }]);
      expect(p.refused).toMatch(/rasters\/dsm-b" leads outside the project folder/);
      expect(p.files).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe('removing a space', () => {
  /**
   * Two spaces made by an Inspector import, each with a cloud and its finding photos; three
   * findings (two of space one, one of them on a layer that is gone already) and one of space two;
   * a measurement in each space and one outside them.
   */
  const twoSpaces = async () => {
    const m = await readManifestFile(root);
    const space = (id: string, name: string, inspectionId: string) => ({
      id,
      name,
      crs: { local: 'flyability' },
      origin: [0, 0, 0] as [number, number, number],
      source: { kind: 'flyability' as const, inspectionId },
    });
    const cloud = (id: string, sp: string): Layer => ({
      kind: 'pointcloud',
      id,
      name: id,
      visible: true,
      src: { path: `imports/flyability/${sp}/${id}.copc.laz` },
      format: 'copc',
      space: sp,
    });
    await writeManifestFile(root, {
      ...m,
      spaces: [space('fly-1', 'Tank 1', 'insp-1'), space('fly-2', 'Tank 2', 'insp-2')],
      layers: [
        ...m.layers,
        cloud('cloud-1', 'fly-1'),
        { ...photos('finds-1', ['imports/flyability/fly-1/photos/a.jpg']), space: 'fly-1' },
        cloud('cloud-2', 'fly-2'),
      ],
    });
    for (const f of [
      'imports/flyability/fly-1/cloud-1.copc.laz',
      'imports/flyability/fly-1/photos/a.jpg',
      'imports/flyability/fly-2/cloud-2.copc.laz',
    ])
      await put(f);
    await put(
      'issues.json',
      JSON.stringify({
        schema: 'aio.issues/1',
        issues: [
          { id: 'i-a', sightings: [{ on: 'image', layer: 'photos-a' }] },
          { id: 'f-1', sightings: [{ on: 'image', layer: 'finds-1' }] },
          // its layer was deleted earlier: the space recorded on it keeps it in space one
          { id: 'f-2', space: 'fly-1', sightings: [{ on: 'image', layer: 'gone' }] },
          { id: 'f-3', sightings: [{ on: 'scene', layer: 'cloud-2' }] },
        ],
      }),
    );
    await put(
      'survey/measurements.json',
      JSON.stringify({
        schema: 'aio.measurements/1',
        measurements: [{ id: 'm-1', space: 'fly-1' }, { id: 'm-2', space: 'fly-2' }, { id: 'm-3' }],
      }),
    );
  };

  it('a space is removed with its layers; its findings are counted', async () => {
    await twoSpaces();
    const p = await planRemoval(root, [{ space: 'fly-1' }]);
    expect(p.refused).toBeUndefined();
    expect(p.spaces).toEqual([{ id: 'fly-1', name: 'Tank 1' }]);
    expect(ids(p.layers)).toEqual(['cloud-1', 'finds-1']);
    expect(p.layers.every((l) => JSON.stringify(l.why) === '{"filedUnder":"fly-1"}')).toBe(true);
    // the space's folder whole, with the cloud and the finding picture in it
    expect(p.files).toEqual(['imports/flyability/fly-1']);
    expect(p.bytes).toBe(2);
    // both findings of the space, also the one whose layer went earlier; the measurement made in it
    expect(p.touches).toEqual({ issues: 2, walkPins: 0, measurements: 1 });
  });

  it('says which findings and measurements go with the space', async () => {
    await twoSpaces();
    const d = await planRemovalDetailed(root, [{ space: 'fly-1' }]);
    expect(d.gone).toEqual({ issues: ['f-1', 'f-2'], measurements: ['m-1'] });
    // a layer removed on its own keeps its findings, as before
    const layer = await planRemovalDetailed(root, [{ layer: 'cloud-2' }]);
    expect(layer.gone).toEqual({ issues: [], measurements: [] });
    expect(layer.plan.touches).toEqual({ issues: 1, walkPins: 0 });
    expect(layer.plan.spaces).toBeUndefined();
  });

  it('an empty space is removed alone', async () => {
    await twoSpaces();
    const m = await readManifestFile(root);
    await writeManifestFile(root, {
      ...m,
      spaces: [
        ...(m.spaces ?? []),
        { id: 'fly-3', name: 'Tank 3', crs: { local: 'flyability' }, origin: [0, 0, 0] },
      ],
    });
    const p = await planRemoval(root, [{ space: 'fly-3' }]);
    expect(p.refused).toBeUndefined();
    expect(p.spaces).toEqual([{ id: 'fly-3', name: 'Tank 3' }]);
    expect(p.layers).toEqual([]);
    expect(p.files).toEqual([]);
    expect(p.touches).toEqual({ issues: 0, walkPins: 0, measurements: 0 });
  });

  it('refuses while an Inspector import still fills the space', async () => {
    await twoSpaces();
    const job = (params: Record<string, unknown>, status = 'running') => ({
      id: 'j1',
      pipeline: 'flyability.import',
      status,
      params,
    });
    // by the space the job was given, and by the inspection the space was made for
    for (const params of [
      { inspections: [{ id: 'other' }], spaces: { other: 'fly-1' } },
      { inspections: [{ id: 'insp-1' }] },
    ]) {
      const p = await planRemoval(root, [{ space: 'fly-1' }], { jobs: [job(params)] });
      expect(p.refused).toBe(
        'The Inspector import into "Tank 1" is still running. Cancel it first.',
      );
    }
    // an import of another space, or one that has ended, does not stand in the way
    expect(
      (
        await planRemoval(root, [{ space: 'fly-1' }], {
          jobs: [job({ inspections: [{ id: 'insp-2' }] })],
        })
      ).refused,
    ).toBeUndefined();
    expect(
      (
        await planRemoval(root, [{ space: 'fly-1' }], {
          jobs: [job({ inspections: [{ id: 'insp-1' }] }, 'failed')],
        })
      ).refused,
    ).toBeUndefined();
  });

  /**
   * What the flight videos add to space one (`flyability.videos`): the copy of flight `aaaa` with
   * its `video` layer, a thermal copy that has no layer, half a copy, the plan file, and the rest
   * an import keeps beside it (the clouds record, the pose file of a video without a layer yet).
   */
  const video = (id: string, sp: string, file: string, pose: string): Layer => ({
    kind: 'video',
    id,
    name: id,
    visible: true,
    src: { path: `video/flyability/${sp}/${file}` },
    flight: { src: { path: `imports/flyability/${sp}/poses/${pose}` }, startUtcMs: 0 },
    lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
    offsetMs: 0,
    space: sp,
  });
  const withVideos = async () => {
    await twoSpaces();
    await addLayers(
      video('fly-1-aaaa-video', 'fly-1', 'aaaa.mp4', 'aaaa.flight.json'),
      video('fly-2-cccc-video', 'fly-2', 'cccc.mp4', 'cccc.flight.json'),
    );
    for (const f of [
      'video/flyability/fly-1/aaaa.mp4',
      'video/flyability/fly-1/aaaa-thermal.mp4',
      'video/flyability/fly-1/bbbb.mp4.part',
      'imports/flyability/fly-1/videos.json',
      'imports/flyability/fly-1/clouds.json',
      'imports/flyability/fly-1/poses/aaaa.flight.json',
      'imports/flyability/fly-1/poses/bbbb.video.flight.json',
      'video/flyability/fly-2/cccc.mp4',
      'imports/flyability/fly-2/videos.json',
      'imports/flyability/fly-2/poses/cccc.flight.json',
    ])
      await put(f);
  };

  it('a space goes with its flight videos: the copies, the plan file and the video layers', async () => {
    await withVideos();
    const p = await planRemoval(root, [{ space: 'fly-1' }]);
    expect(p.refused).toBeUndefined();
    expect(ids(p.layers)).toEqual(['cloud-1', 'finds-1', 'fly-1-aaaa-video']);
    // both folders whole: nothing of the space stays behind, nothing of the other space goes
    expect([...p.files].sort()).toEqual(['imports/flyability/fly-1', 'video/flyability/fly-1']);
    // the nine files of space one, one byte each
    expect(p.bytes).toBe(9);
  });

  it("a file in the space's folders that a kept dataset uses stays, the rest goes", async () => {
    await withVideos();
    // datasets outside the spaces that read a file from the folders of space one
    await addLayers(
      {
        kind: 'pointcloud',
        id: 'kept-cloud',
        name: 'kept-cloud',
        visible: true,
        src: { path: 'imports/flyability/fly-1/kept.copc.laz' },
        format: 'copc',
      },
      { ...video('kept-video', 'fly-1', 'kept.mp4', 'kept.flight.json'), space: undefined },
    );
    await put('imports/flyability/fly-1/kept.copc.laz');
    await put('imports/flyability/fly-1/poses/kept.flight.json');
    await put('video/flyability/fly-1/kept.mp4');
    const p = await planRemoval(root, [{ space: 'fly-1' }]);
    expect(p.refused).toBeUndefined();
    expect([...p.files].sort()).toEqual([
      'imports/flyability/fly-1/cloud-1.copc.laz',
      'imports/flyability/fly-1/clouds.json',
      'imports/flyability/fly-1/photos',
      'imports/flyability/fly-1/poses/aaaa.flight.json',
      'imports/flyability/fly-1/poses/bbbb.video.flight.json',
      'imports/flyability/fly-1/videos.json',
      'video/flyability/fly-1/aaaa-thermal.mp4',
      'video/flyability/fly-1/aaaa.mp4',
      'video/flyability/fly-1/bbbb.mp4.part',
    ]);
  });

  it('refuses while the flight videos of the space are being prepared', async () => {
    await withVideos();
    const job = (inspections: string[], status = 'running') => ({
      id: 'v1',
      pipeline: 'flyability.videos',
      status,
      params: { src: 'D:/export', inspections },
    });
    for (const status of ['starting', 'running', 'cancelling']) {
      const p = await planRemoval(root, [{ space: 'fly-1' }], {
        jobs: [job(['insp-2', 'insp-1'], status)],
      });
      expect(p.refused).toBe(
        'Preparing the flight videos of "Tank 1" is still running. Cancel it first.',
      );
    }
    // the videos of another space, or a copy job that has ended, do not stand in the way
    for (const j of [job(['insp-2']), job(['insp-1'], 'done'), job(['insp-1'], 'interrupted')])
      expect(
        (await planRemoval(root, [{ space: 'fly-1' }], { jobs: [j] })).refused,
      ).toBeUndefined();
    // a dataset of the space that is no flight video is not held by the copy job
    expect(
      (await planRemoval(root, [{ layer: 'cloud-1' }], { jobs: [job(['insp-1'])] })).refused,
    ).toBeUndefined();
  });

  it('refuses one flight video dataset while the copies of its space are being prepared', async () => {
    await withVideos();
    const job = (inspections: string[], status = 'running') => ({
      id: 'v1',
      pipeline: 'flyability.videos',
      status,
      params: { src: 'D:/export', inspections },
    });
    // the job would write the copy's state, and the copy itself, back
    for (const status of ['starting', 'running', 'cancelling']) {
      const p = await planRemoval(root, [{ layer: 'fly-1-aaaa-video' }], {
        jobs: [job(['insp-1'], status)],
      });
      expect(p.refused).toBe(
        'Preparing the flight videos of "Tank 1" is still running. Cancel it first.',
      );
    }
    // among several datasets too, and it names the space of the video
    expect(
      (
        await planRemoval(root, [{ layer: 'cloud-2' }, { layer: 'fly-2-cccc-video' }], {
          jobs: [job(['insp-1', 'insp-2'])],
        })
      ).refused,
    ).toBe('Preparing the flight videos of "Tank 2" is still running. Cancel it first.');
    // the copies of another space, an ended job, or no job: the dataset goes, with its copy
    for (const jobs of [
      [job(['insp-2'])],
      [job(['insp-1'], 'done')],
      [job(['insp-1'], 'failed')],
      [],
    ]) {
      const p = await planRemoval(root, [{ layer: 'fly-1-aaaa-video' }], { jobs });
      expect(p.refused).toBeUndefined();
      expect(ids(p.layers)).toEqual(['fly-1-aaaa-video']);
      expect([...p.files]).toContain('video/flyability/fly-1/aaaa.mp4');
    }
    // a video a person added to the space is no flight video of the import: never held
    const own = video('own-video', 'fly-1', 'x.mp4', 'x.flight.json');
    if (own.kind === 'video') own.src = { path: 'video/own/x.mp4' };
    await addLayers(own);
    expect(
      (await planRemoval(root, [{ layer: 'own-video' }], { jobs: [job(['insp-1'])] })).refused,
    ).toBeUndefined();
  });
});

describe('what a layer owns', () => {
  // an undated raw import names its photos layer `photos`, items at `photos/<file>`
  it('a photos layer named like its top-level folder owns only its items and thumbs', async () => {
    await addLayers(photos('photos', ['photos/a.jpg', 'photos/b.jpg']));
    for (const f of ['photos/a.jpg', 'photos/b.jpg', 'photos/thumbs/a.jpg', 'photos/masks/x.png'])
      await put(f);
    const p = await planRemoval(root, [{ layer: 'photos' }]);
    expect(p.refused).toBeUndefined();
    expect([...p.files].sort()).toEqual(['photos/a.jpg', 'photos/b.jpg', 'photos/thumbs/a.jpg']);
  });

  it('two photos layers in the same folder each take exactly their own items', async () => {
    await addLayers(photos('photos', ['photos/a.jpg']), photos('photos-2', ['photos/c.jpg']));
    for (const f of ['photos/a.jpg', 'photos/c.jpg']) await put(f);
    expect((await planRemoval(root, [{ layer: 'photos' }])).files).toEqual(['photos/a.jpg']);
    expect((await planRemoval(root, [{ layer: 'photos-2' }])).files).toEqual(['photos/c.jpg']);
  });

  it('never owns a top-level folder', () => {
    expect(ownedPaths(photos('photos', ['photos/a.jpg']))).toEqual([
      'photos/a.jpg',
      'photos/thumbs/a.jpg',
    ]);
  });

  // Windows paths are case-insensitive: `Photos/a.jpg` and `photos/a.jpg` are one file
  it.runIf(process.platform === 'win32')(
    'keeps a file a remaining layer names in other letter case',
    async () => {
      await addLayers(photos('gone', ['photos/a.jpg']), photos('stays', ['Photos/a.jpg']));
      await put('photos/a.jpg');
      const p = await planRemoval(root, [{ layer: 'gone' }]);
      expect(ids(p.layers)).toEqual(['gone']);
      expect(p.files).toEqual([]);
    },
  );

  it.runIf(process.platform === 'win32')(
    'never moves a hash asset named in other letter case',
    async () => {
      await addLayers(photos('hashed', ['Assets/sha256/x']));
      await put('assets/sha256/x');
      const p = await planRemoval(root, [{ layer: 'hashed' }]);
      expect(ids(p.layers)).toEqual(['hashed']);
      expect(p.files).toEqual([]);
    },
  );

  it('refuses a tileset whose src climbs out of the project, before it looks at the disk', async () => {
    const outside = join(root, '..', 'outside', 'tileset.json');
    await mkdir(dirname(outside), { recursive: true });
    await writeFile(outside, 'keep');
    try {
      const doc = JSON.parse(await readFile(join(root, 'tilesets.json'), 'utf8')) as {
        entries: unknown[];
      };
      doc.entries.push({
        id: 'c-tiles',
        name: 'c-tiles',
        kind: 'mesh',
        src: '../outside/tileset.json',
        visible: true,
        from: 'dsm-c',
      });
      await writeFile(join(root, 'tilesets.json'), JSON.stringify(doc));
      const p = await planRemoval(root, [{ layer: 'dsm-c' }]);
      expect(p.refused).toBe(
        '"../outside/tileset.json" leads outside the project folder (a link or junction). Nothing was removed.',
      );
      expect(p.files).toEqual([]);
      expect(p.tilesets).toEqual([]);
      expect(await readFile(outside, 'utf8')).toBe('keep');
    } finally {
      await rm(dirname(outside), { recursive: true, force: true });
    }
  });
});

describe('panoramas layers', () => {
  const panos = (id: string, srcs: string[]): Layer => ({
    kind: 'panoramas',
    id,
    name: id,
    visible: true,
    items: srcs.map((path, i) => ({
      id: `p${String(i)}`,
      src: { path },
      pos: [0, 0, 0],
      headingDeg: 0,
    })),
  });

  it('a drone import owns its whole folder: frames, images, thumbnails and run records', async () => {
    const files = [
      'panoramas/dr/p01/frames/a.JPG',
      'panoramas/dr/p01/frames/b.JPG',
      'panoramas/dr/p01/pano.jpg',
      'panoramas/dr/p01/thumb.jpg',
      'panoramas/dr/p01/stitch.json',
      'panoramas/dr/p02/pano.jpg',
      'panoramas/other/p01/pano.jpg',
    ];
    for (const f of files) await put(f, '12345');
    await addLayers(
      panos('dr', ['panoramas/dr/p01/pano.jpg', 'panoramas/dr/p02/pano.jpg']),
      panos('other', ['panoramas/other/p01/pano.jpg']),
    );
    const p = await planRemoval(root, [{ layer: 'dr' }]);
    expect(p.refused).toBeUndefined();
    expect(p.files).toEqual(['panoramas/dr']);
    expect(p.bytes).toBe(30);
  });

  it('an old panoramas layer still owns its images and thumbnails', async () => {
    for (const f of ['panoramas/x1.jpg', 'panoramas/thumbs/x1.jpg', 'panoramas/x2.jpg'])
      await put(f, '123');
    await addLayers(panos('old', ['panoramas/x1.jpg']));
    const p = await planRemoval(root, [{ layer: 'old' }]);
    expect([...p.files].sort()).toEqual(['panoramas/thumbs/x1.jpg', 'panoramas/x1.jpg']);
    expect(p.bytes).toBe(6);
  });
});

describe('helpers', () => {
  it('owns a folder named after the layer, else the file, plus thumbs and sources', () => {
    expect(
      ownedPaths({
        kind: 'raster',
        id: 'r-ortho',
        name: 'r',
        visible: true,
        src: { path: 'rasters/r-ortho/tiles.json' },
        role: 'ortho',
        format: 'kit-pyramid',
      }),
    ).toEqual(['rasters/r-ortho', 'sources/r-ortho.json', 'sources/r-ortho.png']);
    expect(
      ownedPaths({
        kind: 'photos',
        id: 'ph',
        name: 'p',
        visible: true,
        items: [
          { id: 'a', src: { path: 'photos/a.JPG' } },
          { id: 'h', src: { hash: 'a'.repeat(64) } },
        ],
      }),
    ).toEqual(['photos/a.JPG', 'photos/thumbs/a.jpg']);
  });

  it('finds layer names deep in change items and job params', () => {
    expect([
      ...valuesUnder(
        { items: [{ a: { layer: 'x' } }, { layerTo: 'y' }] },
        new Set(['layer', 'layerTo']),
      ),
    ]).toEqual(['x', 'y']);
    expect(namesAny({ p: [{ q: 'dsm-b' }] }, new Set(['dsm-b']))).toBe('dsm-b');
    expect(namesAny({ p: 3 }, new Set(['dsm-b']))).toBeNull();
  });
});

describe('layerRefs', () => {
  it('names the pose file of a flight line', () => {
    const fl = Layer.parse({
      kind: 'flightline',
      id: 'fl1',
      name: 'Flight 1',
      src: { path: 'imports/flyability/s1/poses/f1.json' },
      flight: 'f1',
      bootStartS: 0,
      space: 's1',
    });
    expect(layerRefs(fl)).toEqual(['imports/flyability/s1/poses/f1.json']);
  });
});
