import { ProjectManifest, type ProjectManifestInput } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { planPackage, runFileTravels, type SourceFile } from './plan';

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function manifest(): ProjectManifest {
  const m: ProjectManifestInput = {
    schema: 'aio.project/1',
    id: 'test-site',
    name: 'Example site',
    crs: { epsg: 32639 },
    origin: [0, 0, 0],
    captures: [],
    layers: [
      { kind: 'mesh', id: 'tank', name: 'Tank', src: { path: 'models/tank.glb' }, transform: I },
      {
        kind: 'pointcloud',
        id: 'c1',
        name: 'Cloud 1',
        src: { path: 'clouds/f101.bin' },
        format: 'kit-packed',
      },
      {
        kind: 'pointcloud',
        id: 'c2',
        name: 'Cloud 2',
        src: { path: 'clouds/big/index.json' },
        format: 'png-packed',
      },
      ...['v1', 'v2'].map((id) => ({
        kind: 'video' as const,
        id,
        name: id,
        src: { path: `video/${id}.mp4` },
        poster: { path: `posters/${id}.jpg` },
        flight: { src: { path: 'flights/f101.json' }, startUtcMs: 0 },
        lens: { model: 'pinhole' as const, hfovDeg: 80, aspect: 1.5 },
      })),
      {
        kind: 'raster',
        id: 'ortho',
        name: 'Ortho',
        src: { path: 'rasters/ortho/tiles.json' },
        role: 'ortho',
        format: 'kit-pyramid',
      },
      {
        kind: 'photos',
        id: 'photos',
        name: 'Photos',
        items: [{ id: 'p1', src: { path: 'photos/p1.jpg' } }],
      },
      {
        kind: 'legacy',
        id: 'legacy',
        name: 'Original review',
        viewer: 'aik',
        entry: { path: 'legacy/OPEN Review.html' },
      },
    ],
    severityModels: [],
    classCatalogues: [],
  };
  return ProjectManifest.parse(m);
}

const files: SourceFile[] = [
  { path: 'manifest.json', size: 900 },
  { path: 'issues.json', size: 100 },
  { path: 'issues.json.bak', size: 100 },
  { path: 'IMPORT-REPORT.md', size: 10 },
  { path: 'thumbnail.jpg', size: 50 },
  { path: 'report/report.pdf', size: 1000 },
  { path: 'models/tank.glb', size: 2000 },
  { path: 'clouds/f101.bin', size: 3000 },
  { path: 'clouds/big/index.json', size: 10 },
  { path: 'clouds/big/c000.png', size: 4000 },
  { path: 'video/v1.mp4', size: 5000 },
  { path: 'video/v2.mp4', size: 6000 },
  { path: 'posters/v1.jpg', size: 7 },
  { path: 'posters/v2.jpg', size: 8 },
  { path: 'flights/f101.json', size: 70 },
  { path: 'rasters/ortho/tiles.json', size: 5 },
  { path: 'rasters/ortho/0/0_0.webp', size: 500 },
  { path: 'photos/p1.jpg', size: 300 },
  { path: 'photos/thumbs/p1.jpg', size: 30 },
  { path: 'photos/masks/p1_mask.png', size: 40 },
  { path: 'legacy/OPEN Review.html', size: 20 },
  { path: 'legacy/data/model.js', size: 9000 },
  { path: 'old.aio', size: 99999 },
  { path: 'x.tmp', size: 1 },
  { path: 'manifest.before-video-1080.json', size: 900 },
  { path: 'issues.before-video-1080.json', size: 100 },
  { path: 'video.before-1080/v1_00.mp4', size: 400 },
  { path: 'posters.before-1080/v1_00.jpg', size: 4 },
  { path: 'video.next-1080/v1.mp4', size: 5000 },
  { path: 'video/v3.mp4.part', size: 10 },
];

const paths = (p: ReturnType<typeof planPackage>) => p.members.map((m) => m.path).sort();

describe('planPackage', () => {
  it('keeps report history in working backups only, even if a layer or issue references it', () => {
    const history = [
      'report/revisions/issued/record.json',
      'report/revisions/superseded/register.pdf',
      'report/revisions/.pending-1/draft.csv',
      'Report/Revisions/issued/findings.csv',
    ];
    const visible = 'report/issued.pdf';
    const source = [visible, ...history].map((path) => ({ path, size: 1 }));
    const assets = {
      base: new Set(history.slice(0, 2)),
      byLayer: new Map([['tank', history.slice(2)]]),
    };
    expect(paths(planPackage(manifest(), source, [], [], { assets }))).toEqual([visible]);
    expect(paths(planPackage(manifest(), source, [], [], { readOnly: false }))).toEqual(
      [visible, ...history].sort(),
    );
  });

  it('selects vector and content-addressed assets, panorama thumbnails and external walk dependencies', () => {
    const hash = 'a'.repeat(64);
    const m = ProjectManifest.parse({
      ...manifest(),
      layers: [
        {
          kind: 'vector',
          id: 'v',
          name: 'Line',
          src: { path: 'geo/network.geojson' },
          format: 'geojson',
        },
        { kind: 'pointcloud', id: 'c', name: 'Points', format: 'copc', src: { hash } },
        {
          kind: 'panoramas',
          id: 'pan',
          name: 'Spheres',
          items: [{ id: 'p', src: { path: 'panoramas/p.png' } }],
        },
        {
          kind: 'walk',
          id: 'w',
          name: 'Walk',
          durationS: 30,
          record: { path: 'walks/w/walk.json' },
          src: { path: 'walks/w/playback.mp4' },
          poster: { path: 'other/poster.jpg' },
          path: { raw: { path: 'other/raw.json' } },
          flight: { src: { path: 'other/flight.json' }, startUtcMs: 0 },
        },
      ],
    });
    const wanted = [
      'geo/network.geojson',
      `assets/sha256/${hash}`,
      'panoramas/p.png',
      'panoramas/thumbs/p.jpg',
      'walks/w/walk.json',
      'walks/w/playback.mp4',
      'other/poster.jpg',
      'other/raw.json',
      'other/flight.json',
      'walks/w/stills/1.jpg',
    ];
    const list = [
      ...wanted,
      'walks/w/unused.jpg',
      'walks/w/private.txt',
      'private.csv',
      'geo/private.geojson',
      `assets/sha256/${'b'.repeat(64)}`,
    ].map((path) => ({ path, size: 1 }));
    expect(paths(planPackage(m, list, []))).toEqual(wanted.sort());
    expect(paths(planPackage(m, list, ['v', 'c', 'pan', 'w']))).toEqual([]);
  });

  it('keeps supported project records without adding loose files or work folders', () => {
    const wanted = [
      'issues.json',
      'thumbnail.jpg',
      'volumes.json',
      'road.json',
      'road/centreline.geojson',
      'edits/boundaries.json',
      'orientation.json',
      'report/template.json',
      'report/report.pdf',
      'survey/measurements.json',
      'survey/qa/a.json',
      'survey/surfaces/a/0/0_0.bin',
      'survey/hydro/run/run.json',
      'survey/haul/run/haul.geojson',
      'telecom/antennas.json',
      'rf/sectors.json',
      'photogrammetry/a/report/accuracy.json',
    ];
    const list = [
      ...wanted,
      'private.json',
      'AI/chat.json',
      'survey/secret.json',
      'survey/hydro/run/work/notes.json',
      'report/notes.json',
      'report/private.txt',
      'photogrammetry/a/report/private.txt',
    ].map((path) => ({ path, size: 1 }));
    const plan = planPackage(manifest(), list, []);
    expect(paths(plan)).toEqual(wanted.sort());
    expect(plan.baseBytes).toBe(wanted.length);
  });

  it('skips backups, temp files, import notes and packages', () => {
    const p = planPackage(manifest(), files, []);
    expect(paths(p)).not.toContain('issues.json.bak');
    expect(paths(p)).not.toContain('IMPORT-REPORT.md');
    expect(paths(p)).not.toContain('old.aio');
    expect(paths(p)).not.toContain('x.tmp');
    expect(paths(p).filter((x) => /before|next|\.part$/.test(x))).toEqual([]);
    // The manifest is written fresh by the exporter.
    expect(paths(p)).not.toContain('manifest.json');
    expect(paths(p)).toContain('issues.json');
    expect(paths(p)).toContain('report/report.pdf');
    // Every layer but the retired viewer.
    expect(p.manifest.layers).toHaveLength(7);
  });

  it('never packs a retired viewer', () => {
    const p = planPackage(manifest(), files, []);
    expect(paths(p)).not.toContain('legacy/OPEN Review.html');
    expect(paths(p)).not.toContain('legacy/data/model.js');
    expect(p.manifest.layers.some((l) => l.kind === 'legacy')).toBe(false);
    expect(p.layers.some((l) => l.kind === 'legacy')).toBe(false);
    expect(p.excluded).toContain('legacy');
  });

  it('keeps the grids beside a retired stockpile viewer', () => {
    const m = manifest();
    const stockpile = {
      ...m,
      layers: m.layers.map((l) =>
        l.kind === 'legacy' ? { ...l, viewer: 'volumetric' as const } : l,
      ),
    };
    const p = planPackage(stockpile, files, []);
    expect(paths(p)).toContain('legacy/data/model.js');
    expect(paths(p)).not.toContain('legacy/OPEN Review.html');
    expect(p.manifest.layers.some((l) => l.kind === 'legacy')).toBe(false);
    // The grids are no layer's files: they count with the base and cannot be left out.
    expect(p.baseBytes).toBe(100 + 50 + 1000 + 9000);
    expect(paths(planPackage(stockpile, files, ['legacy']))).toContain('legacy/data/model.js');
  });

  it('leaves out a viewer folder no layer names any more', () => {
    const m = manifest();
    // After a re-import the manifest has no legacy layer, and the older folder is still on disk.
    const reimported = { ...m, layers: m.layers.filter((l) => l.kind !== 'legacy') };
    const p = planPackage(reimported, files, []);
    expect(paths(p)).not.toContain('legacy/OPEN Review.html');
    expect(paths(p)).not.toContain('legacy/data/model.js');
    expect(p.baseBytes).toBe(planPackage(m, files, []).baseBytes);
  });

  it('keeps legacy/data of a project with volumes when no layer names the viewer', () => {
    const m = manifest();
    const reimported = { ...m, layers: m.layers.filter((l) => l.kind !== 'legacy') };
    const p = planPackage(reimported, [...files, { path: 'volumes.json', size: 10 }], []);
    expect(paths(p)).toContain('legacy/data/model.js');
    expect(paths(p)).not.toContain('legacy/OPEN Review.html');
  });

  it('keeps a file under a retired viewer folder that another layer uses', () => {
    const m = manifest();
    const shared = {
      ...m,
      layers: m.layers.map((l) =>
        l.kind === 'mesh' ? { ...l, src: { path: 'legacy/data/model.js' } } : l,
      ),
    };
    const p = planPackage(shared, files, []);
    expect(paths(p)).toContain('legacy/data/model.js');
    expect(paths(p)).not.toContain('legacy/OPEN Review.html');
  });

  it('drops the files of excluded clouds, including the chunks beside an index', () => {
    const p = planPackage(manifest(), files, ['c1', 'c2']);
    expect(paths(p)).not.toContain('clouds/f101.bin');
    expect(paths(p)).not.toContain('clouds/big/c000.png');
    expect(paths(p)).not.toContain('clouds/big/index.json');
    expect(p.manifest.layers.map((l) => l.id)).not.toContain('c1');
    expect(p.excluded).toEqual(['c1', 'c2', 'legacy']);
  });

  it('keeps a flight file while any clip that uses it stays', () => {
    const one = planPackage(manifest(), files, ['v1']);
    expect(paths(one)).not.toContain('video/v1.mp4');
    expect(paths(one)).not.toContain('posters/v1.jpg');
    expect(paths(one)).toContain('flights/f101.json');
    const both = planPackage(manifest(), files, ['v1', 'v2']);
    expect(paths(both)).not.toContain('flights/f101.json');
  });

  it('carries the height grid of a DSM in a working archive', () => {
    const grid = ['sources/raster-a.json', 'sources/raster-a.png'];
    const source = grid.map((path) => ({ path, size: 1 }));
    const p = planPackage(manifest(), source, [], [], { readOnly: false });
    expect(p.members.map((f) => f.path)).toEqual(grid);
  });

  it('drops a tile pyramid folder and photo thumbnails', () => {
    const p = planPackage(manifest(), files, ['ortho', 'photos'], [], {
      assets: { byLayer: new Map(), base: new Set(['photos/masks/p1_mask.png']) },
    });
    expect(paths(p)).not.toContain('rasters/ortho/0/0_0.webp');
    expect(paths(p)).not.toContain('photos/thumbs/p1.jpg');
    // Issue masks are not a layer's files: they stay with the issues.
    expect(paths(p)).toContain('photos/masks/p1_mask.png');
  });

  it('reports bytes per layer, the base and the total for the exclusions', () => {
    // The index, not every sibling, identifies the chunks of this cloud.
    const p = planPackage(manifest(), files, ['c2'], [], {
      assets: { byLayer: new Map([['c2', ['clouds/big/c000.png']]]), base: new Set() },
    });
    const byId = Object.fromEntries(p.layers.map((l) => [l.id, l]));
    expect(byId.c1?.bytes).toBe(3000);
    expect(byId.c2?.bytes).toBe(4010);
    expect(byId.c2?.files).toBe(2);
    // Shared flight file belongs to neither clip alone.
    expect(byId.v1?.bytes).toBe(5007);
    // A retired viewer is not offered: it has no share and its files are not base files.
    expect(byId.legacy).toBeUndefined();
    expect(p.baseBytes).toBe(100 + 50 + 1000);
    expect(p.totalBytes).toBe(p.members.reduce((n, m) => n + m.size, 0));
    expect(p.totalFiles).toBe(p.members.length);
  });

  it('ignores exclusions that name no layer', () => {
    const p = planPackage(manifest(), files, ['nope']);
    expect(p.excluded).toEqual(['legacy']);
  });

  it('carries change sets and models without draft previews or unreferenced drawings', () => {
    const m = manifest();
    const draft = {
      kind: 'mesh' as const,
      id: 'model-draft-site',
      name: 'Site model (draft)',
      src: { path: 'models/draft-site.glb' },
      transform: I,
      visible: true,
      derived: { kind: 'model' as const, source: ['site'], draft: true },
    };
    const built = { ...draft, id: 'model-site', src: { path: 'models/site.glb' } };
    const withModels = ProjectManifest.parse({
      ...m,
      layers: [...m.layers, draft, { ...built, derived: { kind: 'model', source: ['site'] } }],
    });
    const extra: SourceFile[] = [
      { path: 'models/draft-site.glb', size: 11 },
      { path: 'models/site.glb', size: 12 },
      { path: 'models/site.procmodel.json', size: 13 },
      { path: 'drawings/plot.dxf', size: 14 },
      { path: 'drawings/plot/placement.json', size: 15 },
      { path: 'change/c1-c2-issues.json', size: 16 },
    ];
    const p = planPackage(withModels, [...files, ...extra], [], [], {
      assets: { byLayer: new Map(), base: new Set(['change/c1-c2-issues.json']) },
    });
    expect(p.excluded).toEqual(['model-draft-site', 'legacy']);
    expect(p.manifest.layers.map((l) => l.id)).not.toContain('model-draft-site');
    expect(p.manifest.layers.map((l) => l.id)).toContain('model-site');
    expect(paths(p)).not.toContain('models/draft-site.glb');
    expect(paths(p)).toContain('models/site.glb');
    expect(paths(p)).toContain('models/site.procmodel.json');
    expect(paths(p)).toContain('change/c1-c2-issues.json');
    expect(paths(p)).not.toContain('drawings/plot.dxf');
    expect(paths(p)).not.toContain('drawings/plot/placement.json');
  });
});

describe('photogrammetry run folders', () => {
  const run = 'photogrammetry/20261007-0915';
  const files: SourceFile[] = [
    'run.json',
    'gcp.json',
    'gcp.json.bak',
    'report/accuracy.json',
    'report/align.json',
    'report/products.json',
    'cameras-sfm.json',
    'sparse/cameras.txt',
    'sparse/frame.json',
    'mesh/full.glb',
    'ortho.tif',
    'dsm.tif',
    'work/database.db',
    'work/products/ab12/depth/1.bin',
  ].map((p) => ({ path: `${run}/${p}`, size: 10 }));
  const extra: SourceFile[] = [
    { path: 'tilesets.json', size: 5 },
    { path: 'tiles/20261007-0915-mesh/tileset.json', size: 5 },
  ];

  it('carries run.json, gcp.json, report/ and tiles, never work/', () => {
    const p = planPackage(manifest(), [...files, ...extra], [], [], {
      assets: { byLayer: new Map(), base: new Set(['tiles/20261007-0915-mesh/tileset.json']) },
    });
    expect(
      p.members
        .map((m) => m.path)
        .filter((x) => x.startsWith('photogrammetry/') || x.startsWith('tile'))
        .sort(),
    ).toEqual([
      `${run}/gcp.json`,
      `${run}/report/accuracy.json`,
      `${run}/report/align.json`,
      `${run}/report/products.json`,
      `${run}/run.json`,
      'tiles/20261007-0915-mesh/tileset.json',
      'tilesets.json',
    ]);
  });

  it('does not count left-out run files in baseBytes', () => {
    const p = planPackage(manifest(), files, []);
    expect(p.baseBytes).toBe(5 * 10);
  });

  it('keeps a file a layer owns even inside a run folder', () => {
    const m = manifest();
    m.layers.push({
      kind: 'raster',
      id: 'o',
      name: 'Ortho',
      src: { path: `${run}/ortho.tif` },
      format: 'cog',
    } as never);
    const p = planPackage(m, files, []);
    expect(p.members.some((x) => x.path === `${run}/ortho.tif`)).toBe(true);
  });

  it('runFileTravels', () => {
    expect(runFileTravels(`${run}/report/x/y.json`)).toBe(true);
    expect(runFileTravels(`${run}/work/database.db`)).toBe(false);
    expect(runFileTravels('photogrammetry/readme.txt')).toBe(true); // not a run folder file
    expect(runFileTravels('models/a.glb')).toBe(true);
  });

  it('a layer whose folder is the run folder does not carry its work files', () => {
    const m = manifest();
    m.layers.push({
      kind: 'raster',
      id: 'pyr',
      name: 'Pyramid',
      src: { path: `${run}/pyramid.json` },
      format: 'kit-pyramid',
    } as never);
    const p = planPackage(m, [...files, { path: `${run}/pyramid.json`, size: 10 }], []);
    expect(p.members.some((x) => x.path === `${run}/work/database.db`)).toBe(false);
    expect(p.members.some((x) => x.path === `${run}/report/accuracy.json`)).toBe(true);
    expect(p.members.some((x) => x.path === `${run}/pyramid.json`)).toBe(true);
  });
});

describe('rf coverage runs', () => {
  const run = 'rf/runs/rf-20261017-0900';
  const files: SourceFile[] = [
    'rf/sectors.json',
    'rf/sectors.json.bak',
    'rf/catalogue.json',
    'rf/patterns/x-2600-4.msi',
    `${run}/run.json`,
    `${run}/rsrp.tif`,
    `${run}/best.tif`,
    `${run}/overlap.tif`,
    `${run}/pathloss/sec-a-B3.f32`,
    `${run}/pathloss/sec-b-B3.f32`,
    `${run}/path-loss-sec-c.f32`,
  ].map((path) => ({ path, size: 10 }));

  it('carries the sectors, the catalogue, run.json and the composite grids', () => {
    const p = planPackage(manifest(), files, [], [], {
      assets: { byLayer: new Map(), base: new Set(['rf/patterns/x-2600-4.msi']) },
    });
    expect(
      p.members
        .map((m) => m.path)
        .filter((x) => x.startsWith('rf/'))
        .sort(),
    ).toEqual([
      'rf/catalogue.json',
      'rf/patterns/x-2600-4.msi',
      `${run}/best.tif`,
      `${run}/overlap.tif`,
      `${run}/rsrp.tif`,
      `${run}/run.json`,
      'rf/sectors.json',
    ]);
  });

  it('leaves out the per-sector path-loss cache and counts it nowhere', () => {
    const p = planPackage(manifest(), files, [], [], {
      assets: { byLayer: new Map(), base: new Set(['rf/patterns/x-2600-4.msi']) },
    });
    expect(p.members.some((m) => /path-?loss/.test(m.path))).toBe(false);
    expect(p.baseBytes).toBe(7 * 10);
  });
});

describe('the project notes of Ask AI (A3)', () => {
  it('never packages ai/memory.json', () => {
    const files: SourceFile[] = ['ai/memory.json', 'issues.json'].map((path) => ({
      path,
      size: 10,
    }));
    const p = planPackage(manifest(), files, []);
    expect(p.members.map((m) => m.path)).not.toContain('ai/memory.json');
    expect(p.members.map((m) => m.path)).toContain('issues.json');
  });
});

describe('rf path-loss folders named by run.json', () => {
  const run = 'rf/runs/rf-20261017-0900';
  const files: SourceFile[] = [
    `${run}/run.json`,
    `${run}/rsrp.tif`,
    `${run}/cache/sec-a.f32`,
    `${run}/cache/deeper/sec-b.f32`,
    `${run}/cached-not/keep.txt`,
  ].map((path) => ({ path, size: 10 }));

  it('leaves out the folder the run names even in a working archive', () => {
    const p = planPackage(manifest(), files, [], [`${run}/cache`], { readOnly: false });
    expect(
      p.members
        .map((m) => m.path)
        .filter((x) => x.startsWith('rf/'))
        .sort(),
    ).toEqual([`${run}/cached-not/keep.txt`, `${run}/rsrp.tif`, `${run}/run.json`]);
  });
});

describe('planPackage with a flight line', () => {
  it('carries the pose file of a flight line', () => {
    const m = manifest();
    const withFlight = ProjectManifest.parse({
      ...m,
      layers: [
        ...m.layers,
        {
          kind: 'flightline',
          id: 'fl1',
          name: 'Flight 1',
          src: { path: 'imports/flyability/s1/poses/f1.json' },
          flight: 'f1',
          bootStartS: 0,
          space: 's1',
        },
      ],
    });
    const pose = 'imports/flyability/s1/poses/f1.json';
    const p = planPackage(withFlight, [...files, { path: pose, size: 12 }], []);
    expect(paths(p)).toContain(pose);
    expect(p.layers.find((l) => l.id === 'fl1')?.bytes).toBe(12);
  });
});
