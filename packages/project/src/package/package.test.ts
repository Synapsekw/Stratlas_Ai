import { georefToLayerTransform, worldOfModelPoint, type ProjectGeo } from '@aio/geo';
import {
  emptyCleanup,
  ProjectManifest,
  type Georef,
  type ProjectManifestInput,
  type Vec3,
} from '@aio/schema';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readManifestFile } from '../builder/create';
import { encodeGlb, parseGlb } from '../import/glb';
import { exportPackage, openPackage, scanProject } from './package';
import { extractProject } from './unpack';
import { writeZip } from './writer';

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function manifest(): ProjectManifest {
  const m: ProjectManifestInput = {
    schema: 'aio.project/1',
    id: 'tiny',
    name: 'Tiny tank',
    customer: 'KOC',
    crs: { epsg: 32639 },
    origin: [0, 0, 0],
    captures: [{ id: 'c', label: 'Survey', date: '2023-11-22' }],
    layers: [
      { kind: 'mesh', id: 'tank', name: 'Tank', src: { path: 'models/tank.glb' }, transform: I },
      {
        kind: 'pointcloud',
        id: 'cloud',
        name: 'Cloud',
        src: { path: 'clouds/f101.bin' },
        format: 'kit-packed',
      },
    ],
    severityModels: [],
    classCatalogues: [],
  };
  return ProjectManifest.parse(m);
}

let dir: string;
let root: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aio-pkg-'));
  root = join(dir, 'tiny');
  const files: Record<string, string> = {
    'manifest.json': JSON.stringify(manifest()),
    'issues.json': JSON.stringify({ schema: 'aio.issues/1', issues: [] }),
    'models/tank.glb': 'glb'.repeat(100),
    'clouds/f101.bin': 'xyz'.repeat(1000),
    'thumbnail.jpg': 'jpg',
  };
  for (const [rel, body] of Object.entries(files)) {
    await mkdir(dirname(join(root, rel)), { recursive: true });
    await writeFile(join(root, rel), body);
  }
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe('scanProject', () => {
  it('lists every file with its size and a forward-slash path', async () => {
    const files = await scanProject(root);
    expect(files.map((f) => f.path).sort()).toEqual([
      'clouds/f101.bin',
      'issues.json',
      'manifest.json',
      'models/tank.glb',
      'thumbnail.jpg',
    ]);
    expect(files.find((f) => f.path === 'clouds/f101.bin')?.size).toBe(3000);
  });
});

describe('exportPackage and openPackage', () => {
  it('delivers only selected drawing pages and their sidecars while a working copy retains originals', async () => {
    const pages = ['site-p1', 'site-p2', 'detail', 'plot'];
    const project = ProjectManifest.parse({
      ...manifest(),
      layers: [...pages, 'direct'].map((id) => ({
        kind: 'raster',
        id,
        name: id,
        role: 'plan',
        format: 'image',
        src: { path: id === 'direct' ? 'drawings/direct.png' : `drawings/${id}/plan.png` },
        corners: { tl: [0, 0, 0], tr: [1, 0, 0], bl: [0, 0, 1] },
      })),
    });
    const originals = ['drawings/site.pdf', 'drawings/detail.png', 'drawings/plot.dxf'];
    const page = (id: string) =>
      ['plan.png', 'placement.json', 'parts.procmodel.json'].map(
        (name) => `drawings/${id}/${name}`,
      );
    const all = [...originals, ...pages.flatMap(page), 'drawings/direct.png'];
    for (const path of all) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), path);
    }
    const deliver = async (name: string, exclude: string[], readOnly = true) => {
      const out = join(dir, `${name}.aio`);
      await exportPackage({ root, out, manifest: project, exclude, header: { readOnly } });
      const opened = await openPackage(out);
      if (!opened.ok) throw new Error(opened.error);
      return [...opened.value.archive.entries.keys()]
        .filter((path) => path.startsWith('drawings/'))
        .sort();
    };
    expect(await deliver('some', ['site-p2', 'detail'])).toEqual(
      [...page('site-p1'), ...page('plot'), 'drawings/direct.png'].sort(),
    );
    expect(await deliver('none', [...pages, 'direct'])).toEqual([]);
    expect(await deliver('working', [], false)).toEqual(all.sort());
  });

  it('keeps only the report pictures in the current frame and the clips, posters and shared poses selected for delivery', async () => {
    const src = { path: 'imports/flyability/room/poses/flight.json' };
    const project = ProjectManifest.parse({
      ...manifest(),
      layers: [
        { kind: 'flightline', id: 'line', name: 'Flight', flight: 'f', src, bootStartS: 0 },
        ...['main', 'thermal'].map((id) => ({
          kind: 'video',
          id,
          name: id,
          src: { path: `video/flyability/room/${id}.mp4` },
          poster: { path: `posters/${id}.jpg` },
          flight: { src, startUtcMs: 0 },
          lens: { model: 'pinhole', hfovDeg: 80, aspect: 1.5 },
        })),
      ],
    });
    const frame = {
      schema: 'aio.report-views/1',
      extent: [0, 0, 1, 1],
      widthPx: 64,
      heightPx: 64,
      mPerPx: 1 / 64,
      markers3d: {},
      fingerprint: 'example',
      views: [{ name: 'Overview', kind: 'photo', capture: 'c', file: 'new.jpg' }],
    };
    const wanted = [
      src.path,
      'video/flyability/room/main.mp4',
      'posters/main.jpg',
      'report/views/volumetric/new.jpg',
      'report/issued.pdf',
    ];
    for (const path of [
      ...wanted,
      'imports/flyability/room/videos.json',
      'video/flyability/room/thermal.mp4',
      'posters/thermal.jpg',
      'report/views/volumetric/old.jpg',
    ]) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), path);
    }
    await writeFile(join(root, 'report/views/volumetric/frame.json'), JSON.stringify(frame));
    const out = join(dir, 'report.aio');
    await exportPackage({ root, out, manifest: project, exclude: ['line', 'thermal'], header: {} });
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    expect([...opened.value.archive.entries.keys()].sort()).toEqual(
      [
        'aio-package.json',
        'manifest.json',
        'issues.json',
        'thumbnail.jpg',
        'report/views/volumetric/frame.json',
        ...wanted,
      ].sort(),
    );
  });

  it('carries only the grid files named by volume pile ids and capture epochs', async () => {
    const totals = { fill: 0, cut: 0, net: 0 };
    const volumes = {
      schema: 'aio.volumes/1',
      densityTPerM3: 1,
      deadbandM: 0,
      defaultBase: 'tin',
      bases: [{ id: 'tin', label: 'Tin' }],
      captures: ['e1', 'e2'].map((epoch) => ({
        epoch,
        captureId: epoch,
        date: '2026-01-01',
        label: epoch,
      })),
      piles: [{ id: 'P01', name: 'Pile', zoneRing: [], change: totals, epochs: {} }],
      totals: {},
      pileChange: totals,
      siteChange: totals,
      grids: {
        format: 'vs-kit-js',
        piles: 'volumetric/data/piles/{id}.js',
        dsm: 'volumetric/data/dsm_{epoch}.js',
        coarse: 'volumetric/data/vol.js',
      },
    };
    const names = ['data/piles/P01.js', 'data/dsm_e1.js', 'data/dsm_e2.js', 'data/vol.js'];
    await writeFile(join(root, 'volumes.json'), JSON.stringify(volumes));
    await mkdir(join(root, 'legacy/data/piles'), { recursive: true });
    for (const file of ['piles/old.js', 'private.js', 'vol.js'])
      await writeFile(join(root, 'legacy/data', file), file);
    await mkdir(join(root, 'volumetric/data/piles'), { recursive: true });
    for (const file of [
      ...names,
      'data/piles/old.js',
      'data/dsm_old.js',
      'data/site.js',
      'job.json',
    ])
      await writeFile(join(root, 'volumetric', file), file);
    const out = join(dir, 'grids.aio');
    await exportPackage({ root, out, manifest: manifest(), exclude: [], header: {} });
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    const found = [...opened.value.archive.entries.keys()].filter(
      (p) => p.startsWith('volumetric/') || p.startsWith('legacy/'),
    );
    expect(found.sort()).toEqual(names.map((n) => `volumetric/${n}`).sort());
  });

  it('refuses a selected layer pointing at a private record before creating an unusable archive', async () => {
    const out = join(dir, 'private.aio');
    const project = ProjectManifest.parse({
      ...manifest(),
      layers: [
        {
          kind: 'vector',
          id: 'line',
          name: 'Flight',
          format: 'geojson',
          src: { path: 'ai/conversations/private.json' },
        },
      ],
    });
    await mkdir(join(root, 'ai', 'conversations'), { recursive: true });
    await writeFile(join(root, 'ai', 'conversations', 'private.json'), 'private');
    await expect(
      exportPackage({ root, out, manifest: project, exclude: [], header: {} }),
    ).rejects.toThrow(/Flight/);
    expect(existsSync(out)).toBe(false);
    await exportPackage({ root, out, manifest: project, exclude: ['line'], header: {} });
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.value.archive.entries.has('ai/conversations/private.json')).toBe(false);
  });

  it('keeps the current point cloud noise copy and omits old copies', async () => {
    const path = 'edits/pointcloud/cloud.noise-j1.copc.laz';
    const recipe = {
      ...emptyCleanup('cloud'),
      noise: {
        path,
        params: { outlier: { meanK: 8, multiplier: 2 } },
        marked: 1,
        total: 10,
        runId: 'j1',
      },
    };
    await mkdir(join(root, 'edits', 'pointcloud'), { recursive: true });
    await writeFile(join(root, 'edits', 'pointcloud', 'cloud.json'), JSON.stringify(recipe));
    await writeFile(join(root, path), 'current');
    await writeFile(join(root, 'edits', 'pointcloud', 'cloud.noise-old.copc.laz'), 'old');
    const out = join(dir, 'cleanup.aio');
    await exportPackage({ root, out, manifest: manifest(), exclude: [], header: {} });
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    expect(
      [...opened.value.archive.entries.keys()].filter((p) => p.startsWith('edits/')).sort(),
    ).toEqual(['edits/pointcloud/cloud.json', path]);
  });

  it('follows an active 3D tileset to its nested content without unrelated files beside it', async () => {
    const files: Record<string, string> = {
      'tilesets.json': JSON.stringify({
        schema: 'aio.tilesets/1',
        entries: [
          { id: 'site', name: 'Site', kind: 'mesh', src: 'tiles/site/tileset.json', visible: true },
        ],
      }),
      'tiles/site/tileset.json': JSON.stringify({
        root: {
          content: { uri: 'child/index.json' },
          children: [{ content: { uri: 'tiles/{level}/{x}/{y}.glb' } }],
        },
      }),
      'tiles/site/child/index.json': JSON.stringify({
        root: { contents: [{ uri: '../surface.glb' }, { url: 'points.pnts' }] },
      }),
      'tiles/site/child/points.pnts': 'points',
      'tiles/site/surface.glb': 'surface',
      'tiles/site/tiles/0/1/1.glb': 'implicit',
      'tiles/site/unused.glb': 'private',
      'tiles/site/child/data.json': 'private',
      'tiles/old/tileset.json': 'private',
    };
    for (const [path, body] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), body);
    }
    const out = join(dir, 'site.aio');
    await exportPackage({ root, out, manifest: manifest(), exclude: [], header: {} });
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    expect(
      [...opened.value.archive.entries.keys()].filter((p) => p.startsWith('tiles/')).sort(),
    ).toEqual([
      'tiles/site/child/index.json',
      'tiles/site/child/points.pnts',
      'tiles/site/surface.glb',
      'tiles/site/tiles/0/1/1.glb',
      'tiles/site/tileset.json',
    ]);
  });

  it.each([{ exclude: [] }, { exclude: ['a'] }, { exclude: ['a', 'b'] }])(
    'ships only referenced chunks and tiles when excluding $exclude',
    async ({ exclude }) => {
      const project = ProjectManifest.parse({
        ...manifest(),
        layers: [
          ...['a', 'b'].map((id) => ({
            kind: 'pointcloud',
            id,
            name: id,
            format: 'png-packed',
            src: { path: `clouds/${id}.json` },
          })),
          {
            kind: 'raster',
            id: 'ortho',
            name: 'Map',
            role: 'ortho',
            format: 'kit-pyramid',
            src: { path: 'rasters/tiles.json' },
          },
        ],
      });
      const files: Record<string, string> = {
        'clouds/private.txt': 'secret',
        'clouds/unused.png': 'secret',
        'rasters/extra.jpg': 'secret',
        'rasters/tiles.json': JSON.stringify({
          schema: 'aio.tiles/1',
          levels: [{ z: 1, cols: 2, rows: 1, pattern: 'imagery/{z}/{x}_{y}.webp' }],
        }),
        'imagery/1/0_0.webp': 'tile',
        'imagery/1/1_0.webp': 'tile',
        'imagery/1/2_0.webp': 'outside',
        'shared/overview.png': 'overview',
        'issues.json': JSON.stringify({
          schema: 'aio.issues/1',
          issues: [
            {
              sightings: [
                {
                  on: 'image',
                  layer: 'photos',
                  photo: 'p',
                  geom: { type: 'mask', src: { path: 'review/custom_mask.png' } },
                },
              ],
            },
          ],
        }),
        'review/custom_mask.png': 'mask',
        'review/custom_overlay.png': 'overlay',
        'review/loose.png': 'secret',
        'photos/masks/unrelated_mask.png': 'secret',
        'photos/masks/unrelated_overlay.png': 'secret',
      };
      for (const id of ['a', 'b']) {
        files[`clouds/${id}.json`] = JSON.stringify({
          schema: 'aio.pngcloud/1',
          chunks: [{ file: 'shared/overview.png' }, { file: `clouds/${id}.png` }],
        });
        files[`clouds/${id}.png`] = id;
      }
      for (const [path, body] of Object.entries(files)) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), body);
      }
      const out = join(dir, 'indexed.aio');
      await exportPackage({ root, out, manifest: project, exclude, header: {} });
      const opened = await openPackage(out);
      if (!opened.ok) throw new Error(opened.error);
      const entries = [...opened.value.archive.entries.keys()];
      expect(entries.sort()).toEqual(
        [
          'manifest.json',
          'aio-package.json',
          'issues.json',
          'thumbnail.jpg',
          'review/custom_mask.png',
          'review/custom_overlay.png',
          'rasters/tiles.json',
          'imagery/1/0_0.webp',
          'imagery/1/1_0.webp',
          ...(exclude.length === 2 ? [] : ['shared/overview.png']),
          ...['a', 'b']
            .filter((id) => !exclude.includes(id))
            .flatMap((id) => [`clouds/${id}.json`, `clouds/${id}.png`]),
        ].sort(),
      );
    },
  );

  it('writes a customer package that opens with its header, manifest and issues', async () => {
    const out = join(dir, 'tiny.aio');
    const r = await exportPackage({
      root,
      out,
      manifest: manifest(),
      exclude: ['cloud'],
      header: { readOnly: true, aiPolicy: 'forbid', exports: ['issues-csv'] },
      createdBy: 'Quadrion AI 0.1.0',
    });
    expect(r.bytes).toBeGreaterThan(300);

    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    const { header, manifest: m, archive, issuesJson } = opened.value;
    expect(header).toMatchObject({
      schema: 'aio.package/1',
      projectId: 'tiny',
      readOnly: true,
      aiPolicy: 'forbid',
      exports: ['issues-csv'],
      excludedLayers: ['cloud'],
      createdBy: 'Quadrion AI 0.1.0',
    });
    expect(m.layers.map((l) => l.id)).toEqual(['tank']);
    expect(archive.entries.has('clouds/f101.bin')).toBe(false);
    expect(issuesJson).toEqual({ schema: 'aio.issues/1', issues: [] });
    // Header first, then the manifest: a reader finds the policy without scanning.
    expect([...archive.entries.keys()].slice(0, 2)).toEqual(['aio-package.json', 'manifest.json']);
  });

  it('asks for the passphrase of an encrypted package and refuses a wrong one', async () => {
    const out = join(dir, 'tiny.aio');
    await exportPackage({
      root,
      out,
      manifest: manifest(),
      exclude: [],
      header: { readOnly: true, aiPolicy: 'allow', exports: [] },
      passphrase: 'correct horse',
    });
    const locked = await openPackage(out);
    expect(locked.ok).toBe(false);
    expect(!locked.ok && locked.needsPassphrase).toBe(true);
    const wrong = await openPackage(out, 'battery staple');
    expect(!wrong.ok && wrong.needsPassphrase).toBe(true);
    expect(!wrong.ok && wrong.error).toMatch(/passphrase/i);
    const right = await openPackage(out, 'correct horse');
    expect(right.ok && right.value.header.aiPolicy).toBe('allow');
    expect(right.ok && right.value.archive.encrypted).toBe(true);
  });

  it('treats a package without a header as a read-only customer package', async () => {
    const out = join(dir, 'bare.aio');
    await writeZip(out, [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest())) },
      { name: 'models/tank.glb', data: Buffer.from('glb') },
      { name: 'clouds/f101.bin', data: Buffer.from('xyz') },
    ]);
    const r = await openPackage(out);
    expect(r.ok && r.value.header).toMatchObject({ readOnly: true, aiPolicy: 'forbid' });
  });

  it('names the missing file and the fix when a layer file is not in the package', async () => {
    const out = join(dir, 'partial.aio');
    await writeZip(out, [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest())) },
      { name: 'models/tank.glb', data: Buffer.from('glb') },
    ]);
    const r = await openPackage(out);
    expect(!r.ok && r.error).toMatch(/clouds\/f101\.bin/);
    expect(!r.ok && r.error).toMatch(/Cloud/);
    expect(!r.ok && r.error).toMatch(/new copy|export/i);
  });

  describe('a retired viewer layer', () => {
    const withViewer = (): ProjectManifest => {
      const m = manifest();
      return ProjectManifest.parse({
        ...m,
        layers: [
          ...m.layers,
          {
            kind: 'legacy',
            id: 'legacy',
            name: 'Original review',
            viewer: 'volumetric',
            entry: { path: 'legacy/Review.html' },
          },
        ],
      });
    };

    it('is left out of a new package, which keeps the grids and still opens', async () => {
      for (const [rel, body] of [
        ['legacy/Review.html', '<!doctype html>'],
        ['legacy/lib/viewer.js', 'js'],
        ['legacy/data/vol.js', 'grid'],
        ['legacy/data/private.js', 'private'],
      ] as const) {
        await mkdir(dirname(join(root, rel)), { recursive: true });
        await writeFile(join(root, rel), body);
      }
      const out = join(dir, 'tiny.aio');
      await exportPackage({ root, out, manifest: withViewer(), exclude: [], header: {} });

      const opened = await openPackage(out);
      if (!opened.ok) throw new Error(opened.error);
      const { header, manifest: m, archive } = opened.value;
      expect(m.layers.map((l) => l.id)).toEqual(['tank', 'cloud']);
      expect(header.excludedLayers).toEqual(['legacy']);
      expect(archive.entries.has('legacy/Review.html')).toBe(false);
      expect(archive.entries.has('legacy/lib/viewer.js')).toBe(false);
      expect(archive.entries.has('legacy/data/vol.js')).toBe(true);
      expect(archive.entries.has('legacy/data/private.js')).toBe(false);
    });

    it('does not stop a package made before it was retired from opening', async () => {
      const out = join(dir, 'older.aio');
      await writeZip(out, [
        { name: 'manifest.json', data: Buffer.from(JSON.stringify(withViewer())) },
        { name: 'models/tank.glb', data: Buffer.from('glb') },
        { name: 'clouds/f101.bin', data: Buffer.from('xyz') },
        { name: 'legacy/Review.html', data: Buffer.from('<!doctype html>') },
        { name: 'legacy/data/vol.js', data: Buffer.from('grid') },
      ]);
      const r = await openPackage(out);
      if (!r.ok) throw new Error(r.error);
      // The entry is kept as it was written; consumers ignore it.
      expect(r.value.manifest.layers.map((l) => l.id)).toEqual(['tank', 'cloud', 'legacy']);
      expect(r.value.archive.entries.has('legacy/Review.html')).toBe(true);
    });

    it('needs no viewer file in the package', async () => {
      const out = join(dir, 'no-viewer.aio');
      await writeZip(out, [
        { name: 'manifest.json', data: Buffer.from(JSON.stringify(withViewer())) },
        { name: 'models/tank.glb', data: Buffer.from('glb') },
        { name: 'clouds/f101.bin', data: Buffer.from('xyz') },
      ]);
      const r = await openPackage(out);
      expect(r.ok).toBe(true);
    });
  });

  it('a walk layer needs its record and playback copy', async () => {
    const m = ProjectManifest.parse({
      ...manifest(),
      layers: [
        {
          kind: 'walk',
          id: 'walk-a',
          name: 'Walk',
          record: { path: 'walks/a/walk.json' },
          src: { path: 'walks/a/playback.mp4' },
          durationS: 30,
        },
      ],
    });
    const out = join(dir, 'walk.aio');
    await writeZip(out, [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(m)) },
      { name: 'walks/a/walk.json', data: Buffer.from('{}') },
    ]);
    const r = await openPackage(out);
    expect(!r.ok && r.error).toMatch(/walks\/a\/playback\.mp4/);
    await writeZip(out, [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(m)) },
      { name: 'walks/a/playback.mp4', data: Buffer.from('v') },
    ]);
    const r2 = await openPackage(out);
    expect(!r2.ok && r2.error).toMatch(/walks\/a\/walk\.json/);
  });

  it('refuses a target without enough free space before it starts', async () => {
    await expect(
      exportPackage({
        root,
        out: join(dir, 'tiny.aio'),
        manifest: manifest(),
        exclude: [],
        header: {},
        freeBytes: () => Promise.resolve(10),
      }),
    ).rejects.toThrow(/space/i);
  });
});

describe('an engineering model through a .aio package (acceptance E)', () => {
  const rad = Math.PI / 180;
  // synthetic: the model 12.5 m east, 40 m north and 3 m up from the origin, turned 30 degrees
  const anchor: Vec3 = [400012.5, 3100040, 33];
  const c = Math.cos(30 * rad);
  const s = Math.sin(30 * rad);
  const georef: Georef = {
    schema: 'aio.georef/1',
    crs: { epsg: 32639 },
    anchor,
    axes: 'x-east,y-up,z-south',
    units: 'm',
    modelToCrs: [c, -s, 0, 0, 0, 0, 1, 0, -s, -c, 0, 0, ...anchor, 1],
    heading: { deg: 30, status: 'measured' },
    scale: { factor: 1, status: 'measured' },
    horizontal: { status: 'surveyed', accuracyM: 0.02 },
    vertical: { datum: 'unknown', status: 'unknown' },
    provenance: { by: 'engineer', runId: 'run-1' },
  };
  const project: ProjectGeo = { crs: { epsg: 32639 }, origin: [400000, 3100000, 30] };
  const extras = (id: string, h: number) => ({
    component: id,
    name: id,
    description: `Synthetic flue ${id}, ${String(h)} m`,
    category: 'Flues',
    kind: 'flue',
    status: 'accepted',
    part: id,
    basis: 'measured',
    quality: { params: { height: 'measured' }, residualM: 0.01 },
    dimensions: { height: h },
  });
  const POSITIONS = new Float32Array([0, 0, 0, 3.5, 50, -2, -4, 120, 6]);

  /** A bundle-like GLB: two component nodes with extras, `aioGeoref` in the asset extras. */
  function bundleGlb(): Uint8Array {
    const g = encodeGlb({
      generator: 'test',
      nodes: [
        { name: 'flue-1', mesh: 0, extras: extras('flue-1', 6) },
        { name: 'flue-2', mesh: 0, extras: extras('flue-2', 7) },
      ],
      scene: [0, 1],
      meshes: [
        {
          name: 'flue',
          primitives: [{ material: 0, positions: POSITIONS, indices: new Uint32Array([0, 1, 2]) }],
        },
      ],
      materials: [{ name: 'steel' }],
      images: [],
    });
    const { json, bin } = parseGlb(g);
    const text = new TextEncoder().encode(
      JSON.stringify({ ...json, asset: { ...json.asset, extras: { aioGeoref: georef } } }),
    );
    const jsonLen = text.length + ((4 - (text.length % 4)) % 4);
    const total = 20 + jsonLen + 8 + bin.byteLength;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, jsonLen, true);
    dv.setUint32(16, 0x4e4f534a, true);
    out.set(text, 20);
    out.fill(0x20, 20 + text.length, 20 + jsonLen);
    dv.setUint32(20 + jsonLen, bin.byteLength, true);
    dv.setUint32(24 + jsonLen, 0x004e4942, true);
    out.set(bin, 28 + jsonLen);
    return out;
  }

  function engineeringManifest(): ProjectManifest {
    const placed = georefToLayerTransform(georef, project);
    if (placed.kind !== 'placed') throw new Error('not placed');
    return ProjectManifest.parse({
      schema: 'aio.project/1',
      id: 'stack',
      name: 'Synthetic stack',
      crs: project.crs,
      origin: project.origin,
      captures: [],
      layers: [
        {
          kind: 'mesh',
          id: 'model-stack',
          name: 'Stack',
          visible: true,
          src: { path: 'models/stack.glb' },
          transform: placed.transform,
          georef,
          placement: 'placed',
          derived: { kind: 'model', source: ['stack'] },
        },
      ],
      severityModels: [],
      classCatalogues: [],
    });
  }

  let eroot: string;
  let glb: Uint8Array;
  const MODEL_FILES = [
    'models/stack.glb',
    'models/stack.procmodel.json',
    'models/stack.georeference.json',
    'models/stack.components.json',
  ];
  beforeEach(async () => {
    eroot = join(dir, 'stack');
    glb = bundleGlb();
    const files: Record<string, string | Uint8Array> = {
      'manifest.json': JSON.stringify(engineeringManifest()),
      'issues.json': JSON.stringify({ schema: 'aio.issues/1', issues: [] }),
      'models/stack.glb': glb,
      'models/stack.procmodel.json': '{"schema":"aio.procmodel/2"}',
      'models/stack.georeference.json': JSON.stringify(georef),
      'models/stack.components.json': '[{"id":"flue-1"},{"id":"flue-2"}]',
      'engineering/run-1/run.json': '{}',
      'engineering/run-1/evidence.json': '{}',
      'engineering/run-1/img/photo-1.jpg': 'jpg',
      'engineering/run-1/ai/abc.json': '{}',
    };
    for (const [rel, body] of Object.entries(files)) {
      await mkdir(dirname(join(eroot, rel)), { recursive: true });
      await writeFile(join(eroot, rel), body);
    }
  });

  async function pack(readOnly: boolean): Promise<string> {
    const out = join(dir, readOnly ? 'stack-view.aio' : 'stack.aio');
    await exportPackage({
      root: eroot,
      out,
      manifest: engineeringManifest(),
      exclude: [],
      header: { readOnly, aiPolicy: 'forbid', exports: [] },
    });
    return out;
  }

  it('keeps the placement, the model files and the GLB, and leaves the run folder out', async () => {
    const out = await pack(false);
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    const { manifest: m, archive, header } = opened.value;
    const layer = m.layers.find((l) => l.id === 'model-stack');
    expect(layer?.kind === 'mesh' && layer.georef).toEqual(georef);
    expect(layer?.kind === 'mesh' && layer.placement).toBe('placed');
    for (const f of MODEL_FILES) expect(archive.entries.has(f), f).toBe(true);
    expect([...archive.entries.keys()].filter((k) => k.startsWith('engineering/'))).toEqual([]);

    const ex = await extractProject({
      archive,
      header,
      manifest: m,
      file: out,
      dataRoot: join(dir, 'data'),
      freeBytes: () => Promise.resolve(undefined),
    });
    // the manifest is read back through the schema, as opening the project does
    const back = await readManifestFile(ex.root);
    const before = engineeringManifest().layers[0];
    const after = back.layers.find((l) => l.id === 'model-stack');
    if (before?.kind !== 'mesh' || after?.kind !== 'mesh') throw new Error('no mesh layer');
    expect(after.georef).toEqual(before.georef);
    expect(after.placement).toBe('placed');
    expect(after.transform).toEqual(before.transform);
    expect(await readdir(ex.root)).not.toContain('engineering');

    // the GLB is the same bytes, so every component's extras and vertex are too
    const copy = new Uint8Array(await readFile(join(ex.root, 'models', 'stack.glb')));
    expect(Buffer.from(copy).equals(Buffer.from(glb))).toBe(true);
    const nodes = (parseGlb(copy).json.nodes ?? []).map((n) => [n.name, n.extras]);
    expect(nodes).toEqual([
      ['flue-1', extras('flue-1', 6)],
      ['flue-2', extras('flue-2', 7)],
    ]);
    const exProject: ProjectGeo = { crs: back.crs, origin: back.origin };
    for (let i = 0; i < 3; i++) {
      const v: Vec3 = [
        POSITIONS[3 * i] ?? NaN,
        POSITIONS[3 * i + 1] ?? NaN,
        POSITIONS[3 * i + 2] ?? NaN,
      ];
      const a = worldOfModelPoint(before.transform, project, v);
      const b = worldOfModelPoint(after.transform, exProject, v);
      for (let k = 0; k < 3; k++)
        expect(Math.abs((a[k] ?? NaN) - (b[k] ?? NaN))).toBeLessThan(0.001);
      // and both are where the georeference puts that vertex
      const at = (j: number) => georef.modelToCrs[j] ?? NaN;
      const truth = [0, 1, 2].map(
        (k) => at(k) * v[0] + at(4 + k) * v[1] + at(8 + k) * v[2] + at(12 + k),
      );
      for (let k = 0; k < 3; k++)
        expect(Math.abs((b[k] ?? NaN) - (truth[k] ?? NaN))).toBeLessThan(0.001);
    }
    for (const f of MODEL_FILES) expect(existsSync(join(ex.root, ...f.split('/'))), f).toBe(true);
  });

  it('a read-only package keeps the placement and cannot be extracted to edit', async () => {
    const out = await pack(true);
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    const layer = opened.value.manifest.layers.find((l) => l.id === 'model-stack');
    expect(layer?.kind === 'mesh' && layer.georef).toEqual(georef);
    expect(opened.value.header.readOnly).toBe(true);
    await expect(
      extractProject({
        archive: opened.value.archive,
        header: opened.value.header,
        manifest: opened.value.manifest,
        file: out,
        dataRoot: join(dir, 'data'),
      }),
    ).rejects.toThrow(/read-only/);
  });

  it('leaving the model layer out leaves its model files out too', async () => {
    const out = join(dir, 'without.aio');
    await exportPackage({
      root: eroot,
      out,
      manifest: engineeringManifest(),
      exclude: ['model-stack'],
      header: { readOnly: true, aiPolicy: 'forbid', exports: [] },
    });
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    for (const f of MODEL_FILES) expect(opened.value.archive.entries.has(f), f).toBe(false);
  });
});

describe('an rf coverage run through a .aio package', () => {
  it('carries run.json and the composite grids but not the folder run.json names as its cache', async () => {
    const run = 'rf/runs/rf-20261017-0900';
    const put = async (rel: string, body: string): Promise<void> => {
      await mkdir(dirname(join(root, rel)), { recursive: true });
      await writeFile(join(root, rel), body);
    };
    await put('rf/sectors.json', '{}');
    await put('rf/sectors.origins.json', '{"schema":"aio.rf-origins/1"}');
    const common = { vendor: 'A', model: 'M', source: 'user', verified: false };
    const bandRangeMhz = [1700, 1900];
    const pattern = (file: string) => ({ file, frequencyMhz: 1800, etiltDeg: 2 });
    const antenna = {
      ...common,
      id: 'antenna',
      kind: 'antenna',
      ports: [
        {
          id: 'one',
          bandRangeMhz,
          gainDbi: 10,
          hBeamwidthDeg: 65,
          vBeamwidthDeg: 7,
          frontToBackDb: 28,
          etilt: { minDeg: 0, maxDeg: 10, stepDeg: 1 },
          patterns: [pattern('vendor/a/pattern.msi')],
        },
      ],
    };
    const aau = {
      ...common,
      id: 'aau',
      kind: 'aau',
      bandRangeMhz,
      ports: 4,
      totalPowerDbm: 40,
      ssbGainDbi: 10,
      ssbHBeamwidthDeg: 65,
      ssbVBeamwidthDeg: 7,
      patterns: [pattern('patterns/b/vertical.txt')],
    };
    await put(
      'rf/catalogue.json',
      JSON.stringify({ schema: 'aio.rf-catalogue/1', entries: [antenna, aau] }),
    );
    await put('rf/vendor/a/pattern.msi', 'pattern');
    await put('rf/patterns/b/vertical.txt', 'pattern');
    await put('rf/patterns/unused.msi', 'not referenced');
    await put('rf/vendor/a/private.txt', 'private');
    await put(`${run}/run.json`, JSON.stringify({ outputs: { pathLossDir: 'tiles' } }));
    await put(`${run}/rsrp.tif`, 'tif');
    await put(`${run}/tiles/sec-a.f32`, 'cache');
    await put(`${run}/pathloss/sec-b.f32`, 'cache');
    const out = join(dir, 'rf.aio');
    await exportPackage({
      root,
      out,
      manifest: manifest(),
      exclude: [],
      header: { readOnly: true, aiPolicy: 'allow', exports: [] },
    });
    const opened = await openPackage(out);
    if (!opened.ok) throw new Error(opened.error);
    const names = [...opened.value.archive.entries.keys()].filter((n) => n.startsWith('rf/'));
    expect(names.sort()).toEqual([
      'rf/catalogue.json',
      'rf/patterns/b/vertical.txt',
      `${run}/rsrp.tif`,
      `${run}/run.json`,
      'rf/sectors.json',
      'rf/sectors.origins.json',
      'rf/vendor/a/pattern.msi',
    ]);
  });
});
