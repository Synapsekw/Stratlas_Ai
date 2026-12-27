import { fromWgs84 } from '@aio/geo';
import { Georef, parseManifest, type ProjectManifest } from '@aio/schema';
import {
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createProject,
  ensureCapture,
  readManifestFile,
  updateCapture,
  updateLayers,
  writeManifestFile,
} from './create';
import {
  BENTLEY_NO_FOLDER,
  INSPECTOR_CHOOSE,
  inspectorSameExport,
  INSPECTOR_WAITING,
  NO_PIPELINE,
  UNSUPPORTED_XML,
  importDay,
  importRawFiles,
  isImportableExtension,
  planRawAltitudes,
  type ImportDeps,
  type PipelineJobs,
  type VideoTools,
} from './raw';
import { writeInspectorFixture } from './flyability/fixture';
import { makeTiff, withExif } from './testing';
import { xt2Thermal, xt2Visual } from './xt2Fixture';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aio-builder-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const ORIGIN = (() => {
  const p = fromWgs84([48.1352, 29.0276, 0], 32639);
  return [Math.round(p[0]), Math.round(p[1]), 30] as [number, number, number];
})();

const deps = (over: Partial<ImportDeps> = {}): ImportDeps => ({
  images: { resizeJpeg: (src, dst) => copyFile(src, dst) },
  jobs: NO_PIPELINE,
  utcOffsetMin: 180,
  ...over,
});

async function project(): Promise<string> {
  const r = await createProject(dir, {
    name: 'EBSM flare',
    type: 'inspection',
    epsg: 32639,
    origin: ORIGIN,
    severityTemplate: null,
  });
  return r.root;
}

const readManifest = async (root: string): Promise<ProjectManifest> => {
  const r = parseManifest(JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')));
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

/** A tiny but valid GLB (an empty scene). */
function glb(): Uint8Array {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"},"scenes":[{"nodes":[]}]}  ');
  const out = new Uint8Array(12 + 8 + json.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, json.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  return out;
}

describe('createProject', () => {
  it('creates the package folders, a valid manifest and an empty issue register', async () => {
    const r = await createProject(dir, {
      name: 'EBSM flare',
      type: 'inspection',
      epsg: 32639,
      origin: ORIGIN,
      severityTemplate: null,
    });
    expect(r.root).toBe(join(dir, 'projects', 'ebsm-flare'));
    expect(r.manifest.id).toBe('ebsm-flare');
    expect((await readManifest(r.root)).type).toBe('inspection');
    const issues = JSON.parse(await readFile(join(r.root, 'issues.json'), 'utf8')) as unknown;
    expect(issues).toEqual({ schema: 'aio.issues/1', issues: [] });
    expect(await readdir(r.root)).toEqual(
      expect.arrayContaining(['models', 'photos', 'video', 'flights']),
    );
  });

  it('never overwrites an existing project folder', async () => {
    const req = {
      name: 'Same',
      type: 'fusion' as const,
      epsg: 32639,
      origin: ORIGIN,
      severityTemplate: null,
    };
    const a = await createProject(dir, req);
    const b = await createProject(dir, req);
    expect(a.manifest.id).toBe('same');
    expect(b.manifest.id).toBe('same-2');
  });
});

describe('writeManifestFile (M10 G0)', () => {
  it('keeps a layer of a kind from a newer Stratlas when this build saves the project', async () => {
    const root = await project();
    const file = join(root, 'manifest.json');
    const newer = { kind: 'gaussian-splat', id: 'splat-1', name: 'Splat', later: { x: [1, 'ü'] } };
    const raw = JSON.parse(await readFile(file, 'utf8')) as { layers: unknown[] };
    await writeFile(file, JSON.stringify({ ...raw, layers: [...raw.layers, newer] }));

    const m = await readManifest(root);
    expect(m.layers.map((l) => l.id)).not.toContain('splat-1');
    await writeManifestFile(root, { ...m, name: 'Renamed here' });

    const saved = JSON.parse(await readFile(file, 'utf8')) as { name: string; layers: unknown[] };
    expect(saved.name).toBe('Renamed here');
    expect(saved.layers.at(-1)).toEqual(newer);
    expect(JSON.parse(await readFile(`${file}.bak`, 'utf8'))).toMatchObject({ name: 'EBSM flare' });
  });
});

describe('importRawFiles', () => {
  it('imports GPS photos with poses, a GLB and captures, and backs up the manifest', async () => {
    const root = await project();
    const a = join(dir, 'DSC00001.JPG');
    const b = join(dir, 'DJI_0461.JPG');
    await writeFile(
      a,
      withExif({
        make: 'SONY',
        dateTimeOriginal: '2019:01:24 11:45:58',
        focal35: 200,
        width: 7952,
        height: 5304,
        lat: 29.0276,
        lon: 48.1352,
        alt: 140,
      }),
    );
    await writeFile(
      b,
      withExif({
        make: 'Hasselblad',
        dateTimeOriginal: '2019:01:24 09:00:00',
        focal35: 24,
        width: 4000,
        height: 3000,
        lat: 29.0277,
        lon: 48.1353,
        alt: 90,
        dji: {
          GimbalYawDegree: '+10',
          GimbalPitchDegree: '-40',
          GimbalRollDegree: '0',
          AbsoluteAltitude: '+90.5',
        },
      }),
    );
    await writeFile(join(dir, 'flare.glb'), glb());
    const progress: number[] = [];
    const r = await importRawFiles(
      root,
      [a, b, join(dir, 'flare.glb')],
      deps({ onProgress: (d) => progress.push(d) }),
    );
    expect(r.items.map((i) => [i.kind, i.status])).toEqual([
      ['photo', 'imported'],
      ['photo', 'imported'],
      ['mesh', 'imported'],
    ]);
    expect(progress.at(-1)).toBe(3);
    const m = await readManifest(root);
    const photos = m.layers.find((l) => l.kind === 'photos');
    expect(photos?.kind === 'photos' && photos.items.map((p) => p.id)).toEqual([
      'dsc00001',
      'dji-0461',
    ]);
    if (photos?.kind !== 'photos') throw new Error('no photos layer');
    expect(photos.items[0]?.pos?.[1]).toBeCloseTo(110, 3);
    expect(photos.items[0]?.q).toBeUndefined();
    expect(photos.items[1]?.q).toBeDefined();
    expect(photos.items[1]?.takenAt).toBe('2019-01-24T09:00:00+03:00');
    expect(m.captures.map((c) => c.date)).toEqual(['2019-01-24']);
    expect(m.layers.find((l) => l.kind === 'mesh')).toMatchObject({
      id: 'mesh-flare',
      src: { path: 'models/flare.glb' },
    });
    expect(await readdir(join(root, 'photos', 'thumbs'))).toEqual(['dji-0461.jpg', 'dsc00001.jpg']);
    expect(r.backup).toMatch(/manifest\.json\.bak$/);
  });

  it('imports the same photo twice as two items, never clobbering the first', async () => {
    const root = await project();
    const a = join(dir, 'p.jpg');
    await writeFile(a, withExif({ lat: 29.0276, lon: 48.1352 }));
    await importRawFiles(root, [a], deps());
    await importRawFiles(root, [a], deps());
    const m = await readManifest(root);
    const photos = m.layers.flatMap((l) => (l.kind === 'photos' ? l.items.map((p) => p.id) : []));
    expect(photos).toEqual(['p', 'p-2']);
  });

  it('hands a point cloud to the pipeline pack, or says it is missing', async () => {
    const root = await project();
    const las = join(dir, 'site.laz');
    await writeFile(las, new Uint8Array([1, 2, 3]));
    const none = await importRawFiles(root, [las], deps());
    expect(none.items[0]).toMatchObject({ kind: 'pointcloud', status: 'needs-pipeline' });
    expect(none.items[0]?.message).toMatch(/processing tools/i);
    expect(none.items[0]?.message).toContain('Settings, Processing tools');
    expect(none.items[0]?.message).not.toMatch(/pipeline pack/i);

    const started: unknown[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: 'job-1' });
      },
    };
    const queued = await importRawFiles(root, [las], deps({ jobs }));
    expect(queued.items[0]).toMatchObject({ status: 'queued', jobId: 'job-1' });
    expect(started[0]).toMatchObject({
      method: 'pointcloud.toCopc',
      params: { src: las, epsg: 32639 },
    });
  });

  it('hands a DXF plan to drawing.import and refuses a DWG with what to do', async () => {
    const root = await project();
    const dxf = join(dir, 'plot.dxf');
    const dwg = join(dir, 'plot.dwg');
    await writeFile(dxf, '0\nEOF\n');
    await writeFile(dwg, new Uint8Array([1, 2, 3]));
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: 'job-d' });
      },
    };
    const r = await importRawFiles(root, [dxf, dwg], deps({ jobs }));
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({ kind: 'drawing', status: 'queued', jobId: 'job-d' });
    expect(r.items[1]).toMatchObject({ kind: 'drawing', status: 'skipped' });
    expect(r.items[1]?.message).toMatch(/DXF/);
    expect(started).toEqual([expect.objectContaining({ method: 'drawing.import' })]);
    expect(started[0]?.params.src).toBe(dxf);
  });

  it('hands a LandXML or 12da design to design.import and leaves other XML alone', async () => {
    const root = await project();
    const xml = join(dir, 'pad.xml');
    const twelve = join(dir, 'pad.12da');
    const other = join(dir, 'notes.xml');
    await writeFile(xml, '<?xml version="1.0"?>\n<LandXML version="1.2"></LandXML>\n');
    await writeFile(twelve, 'model "design"\n');
    await writeFile(other, '<?xml version="1.0"?>\n<notes/>\n');
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: `job-${String(started.length)}` });
      },
    };
    const r = await importRawFiles(root, [xml, twelve, other], deps({ jobs }));
    expect(r.items.map((i) => [i.kind, i.status])).toEqual([
      ['design', 'queued'],
      ['design', 'queued'],
      ['unknown', 'skipped'],
    ]);
    expect(started.map((s) => [s.method, s.params.src])).toEqual([
      ['design.import', xml],
      ['design.import', twelve],
    ]);
  });

  it('hands a Bentley block to bentley.import with the photos folder the person picks', async () => {
    const root = await project();
    const at = join(dir, 'at.xml');
    await writeFile(
      at,
      '<?xml version="1.0" encoding="utf-8"?>\n<BlocksExchange version="3.2"></BlocksExchange>\n',
    );
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const titles: string[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: 'job-b' });
      },
    };
    const pickFolder = (title: string) => {
      titles.push(title);
      return Promise.resolve('D:/jobs/photos');
    };
    const r = await importRawFiles(root, [at], { ...deps({ jobs }), pickFolder });
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'bentley', status: 'queued', jobId: 'job-b' }),
    ]);
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      method: 'bentley.import',
      params: { xml: at, photos: 'D:/jobs/photos' },
    });
    expect(titles).toEqual(['Choose the photos folder of at.xml']);
  });

  it('skips a Bentley block when no folder is chosen, and other XML in words', async () => {
    const root = await project();
    const at = join(dir, 'at.xml');
    const other = join(dir, 'notes.xml');
    await writeFile(at, '<BlocksExchange version="3.2"/>');
    await writeFile(other, '<?xml version="1.0"?>\n<notes/>\n');
    const started: string[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method) => {
        started.push(method);
        return Promise.resolve({ jobId: 'j' });
      },
    };
    const r = await importRawFiles(root, [at, other], {
      ...deps({ jobs }),
      pickFolder: () => Promise.resolve(null),
    });
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'bentley', status: 'skipped', message: BENTLEY_NO_FOLDER }),
      expect.objectContaining({ kind: 'unknown', status: 'skipped', message: UNSUPPORTED_XML }),
    ]);
    expect(started).toEqual([]);
  });

  it('skips a Bentley block when the host cannot ask for a folder', async () => {
    const root = await project();
    const at = join(dir, 'at.xml');
    await writeFile(at, '<BlocksExchange version="3.2"/>');
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: () => Promise.resolve({ jobId: 'j' }),
    };
    const r = await importRawFiles(root, [at], deps({ jobs }));
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'bentley', status: 'skipped', message: BENTLEY_NO_FOLDER }),
    ]);
  });

  it('reports a Bentley block as needing the pipeline without asking for the folder', async () => {
    const root = await project();
    const at = join(dir, 'at.xml');
    await writeFile(at, '<BlocksExchange version="3.2"/>');
    let asked = 0;
    const pickFolder = () => {
      asked += 1;
      return Promise.resolve('D:/jobs/photos');
    };
    const r = await importRawFiles(root, [at], { ...deps(), pickFolder });
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'bentley', status: 'needs-pipeline' }),
    ]);
    expect(asked).toBe(0);
  });

  it('converts a .zpc like any point cloud, filed under the day Add data chose', async () => {
    const root = await project();
    const zpcFile = join(dir, 'Mast cloud.zpc');
    await writeFile(zpcFile, 'PK\u0003\u0004');
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: 'j' });
      },
    };
    const r = await importRawFiles(
      root,
      [zpcFile],
      deps({ jobs, cloudDates: { [zpcFile]: '2026-03-04' } }),
    );
    expect(r.items[0]).toMatchObject({ kind: 'pointcloud', status: 'queued' });
    expect(started[0]).toMatchObject({
      method: 'pointcloud.toCopc',
      params: { src: zpcFile, out: 'clouds/mast-cloud.copc.laz', surveyDate: '2026-03-04' },
    });
    expect(isImportableExtension('.zpc')).toBe(true);
  });

  it('with Inspector exports looked for, a .zpc, an AT export and a plain folder go the old way', async () => {
    const root = await project();
    const zpcFile = join(dir, 'Mast cloud.zpc');
    await writeFile(zpcFile, 'PK');
    const at = join(dir, 'Block', 'at.xml');
    const photos = join(dir, 'Block', 'photos');
    await mkdir(photos, { recursive: true });
    await writeFile(at, '<BlocksExchange version="3.2"/>');
    // a folder of a survey, no export in it or one level down
    const survey = join(dir, 'Survey');
    await mkdir(join(survey, 'Flight 1'), { recursive: true });
    await writeFile(join(survey, 'Flight 1', 'notes.txt'), 'x');
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: `j${String(started.length)}` });
      },
    };
    const r = await importRawFiles(root, [zpcFile, at, survey], {
      ...deps({ jobs, cloudDates: { [zpcFile]: '2026-03-04' } }),
      flyabilityUi: true,
      inspector: { inspections: [{ id: 'not-here' }] },
      pickFolder: () => Promise.resolve(photos),
    });
    expect(r.items.some((i) => i.kind === 'flyability')).toBe(false);
    // the paths as given: only an Inspector export is handed over by its real folder
    expect(started.map((s) => [s.method, s.params.src ?? s.params.xml])).toEqual([
      ['pointcloud.toCopc', zpcFile],
      ['bentley.import', at],
    ]);
    expect(started[1]?.params).toMatchObject({ xml: at, photos });
  });

  it('a cloud marked Not dated gets no surveyDate', async () => {
    const root = await project();
    const zpcFile = join(dir, 'a.zpc');
    const lasFile = join(dir, 'b.las');
    await writeFile(zpcFile, 'PK\u0003\u0004');
    await writeFile(lasFile, 'LASF');
    const started: Record<string, unknown>[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (_method, params) => {
        started.push(params);
        return Promise.resolve({ jobId: 'j' });
      },
    };
    await importRawFiles(root, [zpcFile, lasFile], deps({ jobs, cloudDates: { [zpcFile]: null } }));
    expect(started).toHaveLength(2);
    for (const p of started) expect(p).not.toHaveProperty('surveyDate');
  });

  it('hands an OPF project to opf.import', async () => {
    const root = await project();
    const opf = join(dir, 'project.opf');
    await writeFile(opf, '{"format":"application/opf-project+json","version":"1.0","items":[]}');
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: 'job-o' });
      },
    };
    const r = await importRawFiles(root, [opf], deps({ jobs }));
    expect(r.items).toEqual([
      expect.objectContaining({
        file: 'project.opf',
        kind: 'opf',
        status: 'queued',
        jobId: 'job-o',
      }),
    ]);
    expect(started).toEqual([expect.objectContaining({ method: 'opf.import' })]);
    expect(started[0]?.params.src).toBe(opf);
    // without the pack: what to do, kind still opf
    const none = await importRawFiles(root, [opf], deps());
    expect(none.items[0]).toMatchObject({ kind: 'opf', status: 'needs-pipeline' });
  });

  it('imports a small GeoTIFF ortho as a placed image raster', async () => {
    const root = await project();
    const tif = join(dir, 'ortho.tif');
    const values = Array.from({ length: 4 * 2 * 3 }, (_, i) => (i * 40) % 256);
    await writeFile(
      tif,
      makeTiff(
        {
          width: 4,
          height: 2,
          samples: 3,
          bits: 8,
          values,
          epsg: 32639,
          pixelScale: [0.5, 0.5],
          tiepoint: [ORIGIN[0] - 1, ORIGIN[1] + 1],
          compression: 8,
        },
        (x) => new Uint8Array(deflateSync(x)),
      ),
    );
    const r = await importRawFiles(root, [tif], deps());
    expect(r.items[0]).toMatchObject({ kind: 'raster', status: 'imported' });
    const m = await readManifest(root);
    const layer = m.layers.find((l) => l.kind === 'raster');
    expect(layer).toMatchObject({
      role: 'ortho',
      format: 'image',
      src: { path: 'rasters/ortho.png' },
      corners: { tl: [-1, 0, -1], tr: [1, 0, -1], bl: [-1, 0, 0] },
    });
  });

  it('imports heights with a coverage band, a plane per band, as a DSM with its gaps', async () => {
    const root = await project();
    const tif = join(dir, 'heights.tif');
    await writeFile(
      tif,
      makeTiff(
        {
          width: 4,
          height: 4,
          samples: 2,
          bits: 32,
          format: 'float',
          planar: true,
          predictor: 3,
          // the pixels outside the survey hold 0 with a coverage of 0
          values: Array.from({ length: 16 }, (_, i) => (i < 4 ? [0, 0] : [50 + i, 1])).flat(),
          epsg: 32639,
          pixelScale: [0.5, 0.5],
          tiepoint: [ORIGIN[0] - 1, ORIGIN[1] + 1],
          compression: 8,
        },
        (x) => new Uint8Array(deflateSync(x)),
      ),
    );
    const r = await importRawFiles(root, [tif], deps());
    expect(r.items[0]).toMatchObject({ kind: 'raster', status: 'imported' });
    expect(r.items[0]?.message).toContain('Heights 54.0 to 65.0 m.');
    const m = await readManifest(root);
    expect(m.layers.find((l) => l.kind === 'raster')).toMatchObject({ role: 'dsm' });
  });

  describe('a GeoTIFF over the size limits', () => {
    const TOO_LARGE =
      'This GeoTIFF is too large to import yet (over 300 MB, over 12,000 x 12,000 pixels, or a BigTIFF). Reduce or split it in other software, then import the parts.';

    /** A valid 4 x 2 ortho (classic TIFF, Deflate). */
    const smallTiff = () =>
      makeTiff(
        {
          width: 4,
          height: 2,
          samples: 3,
          bits: 8,
          values: Array.from({ length: 4 * 2 * 3 }, (_, i) => (i * 40) % 256),
          epsg: 32639,
          pixelScale: [0.5, 0.5],
          tiepoint: [ORIGIN[0] - 1, ORIGIN[1] + 1],
          compression: 8,
        },
        (x) => new Uint8Array(deflateSync(x)),
      );

    /** The same file with the image size in its first IFD changed to `w` x `h` (header only). */
    function declareSize(b: Uint8Array, w: number, h: number): Uint8Array {
      const out = b.slice();
      const v = new DataView(out.buffer);
      const at = v.getUint32(4, true);
      for (let i = 0; i < v.getUint16(at, true); i++) {
        const e = at + 2 + i * 12;
        const tag = v.getUint16(e, true);
        if (tag !== 256 && tag !== 257) continue;
        const value = tag === 256 ? w : h;
        if (v.getUint16(e + 2, true) === 3) v.setUint16(e + 8, value, true);
        else v.setUint32(e + 8, value, true);
      }
      return out;
    }

    /** A job runner that records every start. */
    function recorder() {
      const started: string[] = [];
      const jobs: PipelineJobs = {
        available: () => Promise.resolve(true),
        start: (method) => {
          started.push(method);
          return Promise.resolve({ jobId: 'job-r' });
        },
      };
      return { started, jobs };
    }

    async function expectRefused(file: string) {
      const root = await project();
      const { started, jobs } = recorder();
      const r = await importRawFiles(root, [file], deps({ jobs }));
      expect(r.items).toEqual([
        { file: 'big.tif', kind: 'raster', status: 'error', message: TOO_LARGE },
      ]);
      expect(started).toEqual([]);
      expect((await readManifest(root)).layers.filter((l) => l.kind === 'raster')).toEqual([]);
      expect(await readdir(join(root, 'rasters'))).toEqual([]);
    }

    it('refuses a file over the byte limit, with no job and no layer', async () => {
      const tif = join(dir, 'big.tif');
      await writeFile(tif, smallTiff());
      const fh = await open(tif, 'r+');
      await fh.truncate(300 * 1024 * 1024 + 1);
      await fh.close();
      await expectRefused(tif);
    });

    it('refuses a file over the pixel limit, with no job and no layer', async () => {
      const tif = join(dir, 'big.tif');
      await writeFile(tif, declareSize(smallTiff(), 12_001, 12_000));
      await expectRefused(tif);
    });

    it('refuses a BigTIFF, with no job and no layer', async () => {
      const tif = join(dir, 'big.tif');
      const b = new Uint8Array(64);
      new DataView(b.buffer).setUint16(0, 0x4949);
      new DataView(b.buffer).setUint16(2, 43, true);
      await writeFile(tif, b);
      await expectRefused(tif);
    });

    it('says the same when the processing tools are not installed', async () => {
      const root = await project();
      const tif = join(dir, 'big.tif');
      await writeFile(tif, declareSize(smallTiff(), 13_000, 13_000));
      const r = await importRawFiles(root, [tif], deps());
      expect(r.items[0]).toMatchObject({ status: 'error', message: TOO_LARGE });
    });

    it('still imports a small file as a layer, with no job', async () => {
      const root = await project();
      const tif = join(dir, 'ok.tif');
      await writeFile(tif, smallTiff());
      const { started, jobs } = recorder();
      const r = await importRawFiles(root, [tif], deps({ jobs }));
      expect(r.items[0]).toMatchObject({ kind: 'raster', status: 'imported' });
      expect(started).toEqual([]);
    });
  });

  it('imports a video with its SRT as a clip, a flight file and the timing check', async () => {
    const root = await project();
    await writeFile(join(dir, 'DJI_0498.MP4'), new Uint8Array(16));
    await writeFile(join(dir, 'DJI_0498.SRT'), 'srt text');
    const seen: unknown[] = [];
    const video: VideoTools = {
      probe: () =>
        Promise.resolve({
          width: 3840,
          height: 2160,
          codec: 'avc1',
          durationMs: 9009,
          frameTimesMs: [0, 33.4],
        }),
      flightFromSrt: (srt, o) => {
        seen.push({ srt, aspect: o.aspect, utc: o.utcOffsetMin });
        return {
          doc: {
            startUtcMs: Date.UTC(2023, 11, 25, 8, 35, 42, 772),
            lens: { model: 'pinhole', hfovDeg: 71.59, aspect: 1.7778 },
            samples: [{ t: 0, pos: [0, 100, 0], q: [0, 0, 0, 1] }],
            heights: { source: 'relative', absOffsetM: 0, takeoffH: o.heights.takeoffH },
          },
          warnings: ['No gimbal angles.'],
          timing: { withinOneFrame: true, maxErrorMs: 1.3, frameMs: 33.4 },
          orientation: 'estimated',
          heightSource: 'relative',
        };
      },
      srtAltitudes: () => ({ readings: [] }),
    };
    // only the MP4 is given: the SRT next to it is found on disk
    const r = await importRawFiles(root, [join(dir, 'DJI_0498.MP4')], deps({ video }));
    expect(r.items[0]).toMatchObject({
      kind: 'video',
      status: 'imported',
      layerId: 'clip-dji-0498',
    });
    expect(r.items[0]?.message).toMatch(/within 1\.3 ms.*No gimbal/);
    expect(seen).toEqual([{ srt: 'srt text', aspect: 3840 / 2160, utc: 180 }]);
    const m = await readManifest(root);
    expect(m.layers.find((l) => l.kind === 'video')).toMatchObject({
      src: { path: 'video/dji-0498.mp4' },
      flight: {
        src: { path: 'flights/dji-0498.json' },
        startUtcMs: Date.UTC(2023, 11, 25, 8, 35, 42, 772),
      },
      offsetMs: 0,
      name: 'DJI_0498 · 11:35',
    });
    const flight = JSON.parse(await readFile(join(root, 'flights', 'dji-0498.json'), 'utf8')) as {
      schema: string;
    };
    expect(flight.schema).toBe('aio.flight/1');
    expect(m.captures.map((c) => c.date)).toContain('2023-12-25');
  });

  const djiVideo = (codec: string): VideoTools => ({
    probe: () =>
      Promise.resolve({ width: 5120, height: 2700, codec, durationMs: 4000, frameTimesMs: [0] }),
    flightFromSrt: () => ({
      doc: {
        startUtcMs: Date.UTC(2023, 1, 21, 13, 22, 38),
        lens: { model: 'pinhole', hfovDeg: 72.2, aspect: 1.8963 },
        samples: [{ t: 0, pos: [0, 100, 0], q: [0, 0, 0, 1] }],
        heights: { source: 'relative', absOffsetM: 0, takeoffH: 30 },
      },
      warnings: [],
      timing: { withinOneFrame: true, maxErrorMs: 1, frameMs: 20 },
      orientation: 'gimbal',
      heightSource: 'relative',
    }),
    srtAltitudes: () => ({ readings: [] }),
  });

  it('writes a review proxy instead of copying the original when a proxy step is given', async () => {
    const root = await project();
    await writeFile(join(dir, 'DJI_0658.MOV'), new Uint8Array(16));
    await writeFile(join(dir, 'DJI_0658.SRT'), 'srt');
    const calls: string[][] = [];
    const posters: string[] = [];
    const r = await importRawFiles(
      root,
      [join(dir, 'DJI_0658.MOV'), join(dir, 'DJI_0658.SRT')],
      deps({
        video: djiVideo('apch'),
        proxy: async (src, out) => {
          calls.push([src, out]);
          await writeFile(out, 'proxy');
        },
        poster: async (video, _at, out) => {
          posters.push(video);
          await writeFile(out, 'jpg');
        },
      }),
    );
    expect(r.items[0]).toMatchObject({ kind: 'video', status: 'imported' });
    expect(r.items[0]?.message).toMatch(/1920 px/);
    expect(calls).toEqual([[join(dir, 'DJI_0658.MOV'), join(root, 'video', 'dji-0658.mp4')]]);
    expect(posters).toEqual([join(root, 'video', 'dji-0658.mp4')]);
    expect(await readdir(join(root, 'video'))).toEqual(['dji-0658.mp4']);
    const m = await readManifest(root);
    expect(m.layers.find((l) => l.kind === 'video')).toMatchObject({
      src: { path: 'video/dji-0658.mp4' },
      poster: { path: 'posters/dji-0658.jpg' },
    });
  });

  it('copies a playable original when the proxy fails, and fails an unplayable one', async () => {
    const root = await project();
    for (const n of ['A.MP4', 'A.SRT', 'B.MOV', 'B.SRT'])
      await writeFile(join(dir, n), new Uint8Array(4));
    const failing = () => Promise.reject(new Error('ffmpeg missing'));
    const a = await importRawFiles(
      root,
      [join(dir, 'A.MP4')],
      deps({ video: djiVideo('hvc1'), proxy: failing }),
    );
    expect(a.items[0]).toMatchObject({ status: 'imported' });
    expect(a.items[0]?.message).toMatch(/ffmpeg missing.*original was copied/);
    expect(await readdir(join(root, 'video'))).toEqual(['a.mp4']);
    const b = await importRawFiles(
      root,
      [join(dir, 'B.MOV')],
      deps({ video: djiVideo('apch'), proxy: failing }),
    );
    expect(b.items[0]).toMatchObject({ status: 'error' });
  });

  it('skips a video without SRT telemetry and an unknown file, and reports both', async () => {
    const root = await project();
    await writeFile(join(dir, 'clip.mp4'), new Uint8Array(16));
    await writeFile(join(dir, 'notes.docx'), new Uint8Array(4));
    const r = await importRawFiles(root, [join(dir, 'clip.mp4'), join(dir, 'notes.docx')], deps());
    expect(r.items.map((i) => [i.kind, i.status])).toEqual([
      ['video', 'skipped'],
      ['unknown', 'skipped'],
    ]);
    expect(r.items[0]?.message).toMatch(/SRT/);
  });
});

describe('thermal twins of a raw import (photo position edit)', () => {
  // the FLIR core rounds lat/lon and wraps a negative altitude; the visual twin is DJI written
  const visual = (time: string) =>
    xt2Visual({
      dateTimeOriginal: `2026:03:03 ${time}`,
      lat: 29.02771,
      lon: 48.13531,
      absAlt: -4.501,
      relAlt: 14.7,
      gimbal: { yaw: 63.1, pitch: -90, roll: 0 },
    });
  const thermal = (time: string) =>
    xt2Thermal({ dateTimeOriginal: `2026:03:03 ${time}`, lat: 29.0277, lon: 48.1353, alt: -4.502 });
  const items = (m: ProjectManifest) =>
    m.layers.flatMap((l) => (l.kind === 'photos' ? l.items : []));
  type Fixes = Parameters<NonNullable<ImportDeps['saveCorrections']>>[0];

  it('places a thermal without DJI XMP at its visual twin, saved after the manifest', async () => {
    const root = await project();
    const t = join(dir, 'X_0005_R.JPG');
    const v = join(dir, 'X_0006.jpg');
    await writeFile(t, thermal('10:00:00'));
    await writeFile(v, visual('10:00:01'));
    const calls: Fixes[] = [];
    let thermalSaved = false;
    const r = await importRawFiles(
      root,
      [t, v],
      deps({
        saveCorrections: async (fixes) => {
          calls.push(fixes);
          thermalSaved = items(await readManifest(root)).some((p) => p.id === 'x-0005-r');
        },
      }),
    );
    const m = await readManifest(root);
    const [th, vi] = items(m);
    if (!th?.pos || !vi?.pos) throw new Error('photos not placed');
    // its own place stays the imported pos; the correction moves it onto the twin
    expect(th.pos[1]).toBeLessThan(1e5);
    expect(th.q).toEqual(vi.q);
    expect(calls).toHaveLength(1);
    expect(thermalSaved).toBe(true);
    const fix = calls[0]?.[0];
    expect(calls[0]).toHaveLength(1);
    expect(fix?.layerId).toBe('photos-2026-03-03');
    expect(fix?.photoId).toBe('x-0005-r');
    fix?.offsetM.forEach((o, i) => {
      expect(o).toBeCloseTo((vi.pos?.[i] ?? 0) - (th.pos?.[i] ?? 0), 4);
    });
    expect(r.items[0]?.message).toBe(
      'Thermal photo without position data: placed at its visual twin X_0006.jpg.',
    );
    expect(r.items[1]?.message).toBeUndefined();
  });

  it('finds the twin among the photos already in the project', async () => {
    const root = await project();
    const v = join(dir, 'X_0006.jpg');
    await writeFile(v, visual('10:00:01'));
    await importRawFiles(root, [v], deps());
    const t = join(dir, 'X_0005_R.JPG');
    await writeFile(t, thermal('10:00:00'));
    const calls: Fixes[] = [];
    const r = await importRawFiles(
      root,
      [t],
      deps({
        saveCorrections: (fixes) => {
          calls.push(fixes);
          return Promise.resolve();
        },
      }),
    );
    expect(calls[0]?.map((f) => [f.layerId, f.photoId])).toEqual([
      ['photos-2026-03-03-2', 'x-0005-r'],
    ]);
    expect(r.items[0]?.message).toMatch(/visual twin x-0006\./);
  });

  it("aims a thermal at a project twin's corrected place, and never at a pinned one", async () => {
    const root = await project();
    const v = join(dir, 'X_0006.jpg');
    await writeFile(v, visual('10:00:01'));
    await importRawFiles(root, [v], deps());
    const twin = items(await readManifest(root))[0];
    if (!twin?.pos) throw new Error('twin not placed');
    const t = join(dir, 'X_0005_R.JPG');
    await writeFile(t, thermal('10:00:00'));
    const calls: Fixes[] = [];
    const save = (fixes: Fixes) => {
      calls.push(fixes);
      return Promise.resolve();
    };
    const r = await importRawFiles(
      root,
      [t],
      deps({
        saveCorrections: save,
        corrections: () =>
          Promise.resolve({
            'photos-2026-03-03': {
              'x-0006': { yawDeg: 0, pitchDeg: 0, rollDeg: 0, offsetM: [0, 3, 0] },
            },
          }),
      }),
    );
    const th = items(r.manifest).find((p) => p.id === 'x-0005-r');
    if (!th?.pos) throw new Error('thermal not placed');
    const want = [twin.pos[0], twin.pos[1] + 3, twin.pos[2]];
    calls[0]?.[0]?.offsetM.forEach((o, i) => {
      expect(o).toBeCloseTo((want[i] ?? 0) - (th.pos?.[i] ?? 0), 4);
    });
    expect(calls).toHaveLength(1);

    // a pinned photo is drawn at its pin: it is no twin
    const m = await readManifest(root);
    for (const l of m.layers)
      if (l.kind === 'photos')
        l.items = l.items
          .filter((p) => p.id !== 'x-0005-r')
          .map((p) => (p.id === 'x-0006' ? { ...p, pin: { ground: [0, 0, 0], eyeM: 1.6 } } : p));
    await writeManifestFile(root, m);
    calls.length = 0;
    const again = await importRawFiles(root, [t], deps({ saveCorrections: save }));
    expect(calls).toHaveLength(0);
    expect(again.items[0]?.message ?? '').not.toMatch(/visual twin x-0006/);
  });

  it('keeps a thermal with no twin in 3 s at its own place, and says so for a wrapped altitude', async () => {
    const root = await project();
    const t = join(dir, 'X_0005_R.JPG');
    const v = join(dir, 'X_0006.jpg');
    await writeFile(t, thermal('10:00:00'));
    await writeFile(v, visual('10:00:05'));
    let called = false;
    const r = await importRawFiles(
      root,
      [t, v],
      deps({
        saveCorrections: () => {
          called = true;
          return Promise.resolve();
        },
      }),
    );
    expect(called).toBe(false);
    expect(items(await readManifest(root))[0]?.q).toBeUndefined();
    expect(r.items[0]?.message).toMatch(
      /Thermal photo without position data and no visual twin found: check its position\.$/,
    );
  });

  it('reports a correction that could not be saved on the thermal row', async () => {
    const root = await project();
    const t = join(dir, 'X_0005_R.JPG');
    const v = join(dir, 'X_0006.jpg');
    await writeFile(t, thermal('10:00:00'));
    await writeFile(v, visual('10:00:01'));
    const r = await importRawFiles(
      root,
      [t, v],
      deps({ saveCorrections: () => Promise.reject(new Error('disk full')) }),
    );
    expect(r.items[0]?.status).toBe('imported');
    expect(r.items[0]?.message).toMatch(/not saved \(disk full\)\.$/);
  });
});

describe('camera heights of a raw import (data-conventions 3a)', () => {
  // a DJI photo 113.7 m above its take-off point; the aircraft logs absolute = relative + 41.9
  const djiPhoto = (rel: string | null, abs: string | null) =>
    withExif({
      make: 'DJI',
      lat: 29.0276,
      lon: 48.1352,
      ...(abs ? { alt: Number(abs) } : {}),
      dji: {
        GimbalYawDegree: '+10',
        GimbalPitchDegree: '-40',
        GimbalRollDegree: '0',
        ...(abs ? { AbsoluteAltitude: abs } : {}),
        ...(rel ? { RelativeAltitude: rel } : {}),
      },
    });
  const photoY = async (root: string) => {
    const m = await readManifest(root);
    // every import files its photos in a layer of its own
    return m.layers.flatMap((l) => (l.kind === 'photos' ? l.items.map((p) => p.pos?.[1]) : []));
  };

  it('relative altitude plus the confirmed take-off height when the project has no datum', async () => {
    const root = await project();
    const f = join(dir, 'DJI_0001.JPG');
    await writeFile(f, djiPhoto('+113.70', '+155.60'));
    const r = await importRawFiles(
      root,
      [f],
      deps({ altitude: { source: 'auto', takeoffH: 41.5, takeoffFrom: 'terrain' } }),
    );
    expect(r.items[0]?.heightSource).toBe('relative');
    expect(r.heights).toEqual({ source: 'relative', offsetM: 41.5, from: 'terrain' });
    // H = 41.5 + 113.7, origin H 30
    expect((await photoY(root))[0]).toBeCloseTo(125.2, 6);
  });

  it('takes the origin height as take-off height when nothing is confirmed, and says so', async () => {
    const root = await project();
    const f = join(dir, 'DJI_0001.JPG');
    await writeFile(f, djiPhoto('+113.70', '+155.60'));
    const r = await importRawFiles(root, [f], deps());
    expect(r.heights).toEqual({ source: 'relative', offsetM: 30, from: 'origin' });
    expect((await photoY(root))[0]).toBeCloseTo(113.7, 6);
  });

  it('absolute altitude plus the project datum when the project defines one', async () => {
    const root = await project();
    const m = await readManifest(root);
    await writeManifestFile(root, {
      ...m,
      verticalDatum: { absAltOffsetM: 100, note: 'Plant EL = absolute + 100' },
    });
    const f = join(dir, 'DJI_0001.JPG');
    await writeFile(f, djiPhoto('+113.70', '+155.60'));
    const r = await importRawFiles(root, [f], deps());
    expect(r.items[0]?.heightSource).toBe('absolute');
    expect(r.heights).toEqual({
      source: 'absolute',
      offsetM: 100,
      from: 'datum',
      note: 'Plant EL = absolute + 100',
    });
    // H = 155.6 + 100, origin H 30
    expect((await photoY(root))[0]).toBeCloseTo(225.6, 6);
  });

  it('saves an offset picked at import as the project datum', async () => {
    const root = await project();
    const f = join(dir, 'DJI_0001.JPG');
    await writeFile(f, djiPhoto('+113.70', '+155.60'));
    const r = await importRawFiles(
      root,
      [f],
      deps({ altitude: { source: 'absolute', absAltOffsetM: -18.5 } }),
    );
    expect(r.heights).toMatchObject({ source: 'absolute', offsetM: -18.5, from: 'datum' });
    expect((await readManifest(root)).verticalDatum?.absAltOffsetM).toBe(-18.5);
    expect((await photoY(root))[0]).toBeCloseTo(155.6 - 18.5 - 30, 6);
  });

  it('falls back per file and reports absolute altitude without a datum as uncorrected', async () => {
    const root = await project();
    const abs = join(dir, 'ABS.JPG');
    const none = join(dir, 'NONE.JPG');
    await writeFile(abs, djiPhoto(null, '+155.60'));
    await writeFile(none, djiPhoto(null, null));
    const r = await importRawFiles(root, [abs], deps());
    expect(r.items[0]?.heightSource).toBe('absolute');
    expect(r.items[0]?.message).toMatch(/no datum correction/);
    expect(r.heights).toEqual({ source: 'absolute', offsetM: 0, from: 'uncorrected' });
    const n = await importRawFiles(root, [none], deps());
    expect(n.items[0]?.heightSource).toBe('none');
    expect(n.items[0]?.message).toMatch(/No altitude logged/);
    expect(await photoY(root)).toEqual([125.6, 0]);
  });

  it('plans the rule from what the files carry, with the take-off point', async () => {
    const root = await project();
    const a = join(dir, 'DJI_0001.JPG');
    const b = join(dir, 'DJI_0002.JPG');
    await writeFile(a, djiPhoto('+113.70', '+155.60'));
    await writeFile(b, djiPhoto('+2.00', '+43.90'));
    await writeFile(join(dir, 'DJI_0498.MP4'), new Uint8Array(16));
    await writeFile(join(dir, 'DJI_0498.SRT'), 'srt');
    const video: VideoTools = {
      probe: () => Promise.reject(new Error('unused')),
      flightFromSrt: () => {
        throw new Error('unused');
      },
      srtAltitudes: () => ({
        readings: [{ lat: 29.0277, lon: 48.1352, abs: 60, rel: 18 }],
      }),
    };
    const plan = await planRawAltitudes(root, [a, b, join(dir, 'DJI_0498.MP4')], { video });
    expect(plan).toMatchObject({
      files: 3,
      absolute: 3,
      relative: 3,
      datum: null,
      recommended: 'relative',
      takeoffAbsAlt: 41.9,
    });
    // the lowest logged position (photo b, 2 m above take-off) at the origin
    expect(plan.takeoff?.relAltM).toBe(2);
    expect(Math.abs(plan.takeoff?.x ?? 99)).toBeLessThan(1);
    const m = await readManifest(root);
    await writeManifestFile(root, { ...m, verticalDatum: { absAltOffsetM: 100 } });
    const withDatum = await planRawAltitudes(root, [a], { video });
    expect(withDatum.recommended).toBe('absolute');
  });
});

describe('updateLayers', () => {
  it('saves a mesh transform after a backup and refuses a lens on a mesh', async () => {
    const root = await project();
    await writeFile(join(dir, 'm.glb'), glb());
    await importRawFiles(root, [join(dir, 'm.glb')], deps());
    const t = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 5, 6, 7, 1];
    const r = await updateLayers(root, ['mesh-m'], { transform: t });
    expect(r.manifest.layers.find((l) => l.id === 'mesh-m')).toMatchObject({ transform: t });
    expect(r.backup).toMatch(/manifest\.json\.bak$/);
    await expect(
      updateLayers(root, ['mesh-m'], { lens: { model: 'pinhole', hfovDeg: 70, aspect: 1.5 } }),
    ).rejects.toThrow(/video/);
    await expect(updateLayers(root, ['nope'], { transform: t })).rejects.toThrow(/nope/);
  });

  it('clears the positions of a photos layer and refuses it on other layers', async () => {
    const root = await project();
    const a = join(dir, 'DSC00001.JPG');
    await writeFile(
      a,
      withExif({ make: 'SONY', focal35: 35, width: 64, height: 48, lat: 29.0276, lon: 48.1352 }),
    );
    await writeFile(join(dir, 'm.glb'), glb());
    await importRawFiles(root, [a, join(dir, 'm.glb')], deps());
    const before = (await readManifest(root)).layers.find((l) => l.kind === 'photos');
    expect(before?.kind === 'photos' && before.items.every((p) => p.pos)).toBe(true);
    const id = before?.id ?? '';
    const r = await updateLayers(root, [id], { photoPositions: 'clear' });
    const l = r.manifest.layers.find((x) => x.id === id);
    expect(l?.kind === 'photos' && l.items.length > 0 && l.items.every((p) => !p.pos && !p.q)).toBe(
      true,
    );
    expect(r.backup).toMatch(/manifest\.json\.bak$/);
    await expect(updateLayers(root, ['mesh-m'], { photoPositions: 'clear' })).rejects.toThrow(
      /not photos/,
    );
  });

  it('saves and clears a video orientation bias without touching the other fields', async () => {
    const root = await project();
    const m = await readManifest(root);
    const clip = {
      kind: 'video' as const,
      id: 'clip-a',
      name: 'Clip A',
      visible: true,
      src: { path: 'video/a.mp4' },
      flight: { src: { path: 'flights/a.json' }, startUtcMs: 1676974958000 },
      lens: { model: 'pinhole' as const, hfovDeg: 72.2, aspect: 1.8972 },
      offsetMs: 144000,
    };
    await writeManifestFile(root, { ...m, layers: [...m.layers, clip] });
    const r = await updateLayers(root, ['clip-a'], {
      orientation: { yawDeg: 0.41234, pitchDeg: -7.98765, rollDeg: 0.2 },
    });
    expect(r.manifest.layers.find((l) => l.id === 'clip-a')).toMatchObject({
      offsetMs: 144000,
      lens: clip.lens,
      orientation: { yawDeg: 0.412, pitchDeg: -7.988, rollDeg: 0.2 },
    });
    const moved = await updateLayers(root, ['clip-a'], { positionOffsetM: [1.23456, 40, -2] });
    expect(moved.manifest.layers.find((l) => l.id === 'clip-a')).toMatchObject({
      positionOffsetM: [1.235, 40, -2],
      orientation: { pitchDeg: -7.988 },
    });
    const cleared = await updateLayers(root, ['clip-a'], {
      orientation: null,
      positionOffsetM: null,
    });
    const after = cleared.manifest.layers.find((l) => l.id === 'clip-a');
    expect(after && 'orientation' in after).toBe(false);
    expect(after && 'positionOffsetM' in after).toBe(false);
    expect((await readManifest(root)).layers.find((l) => l.id === 'clip-a')).toMatchObject({
      offsetMs: 144000,
    });
  });

  it('sets and clears the capture of any layer, and refuses an unknown capture', async () => {
    const root = await project();
    await writeFile(join(dir, 'm.glb'), glb());
    await importRawFiles(root, [join(dir, 'm.glb')], deps());
    const m = await readManifest(root);
    await writeManifestFile(root, {
      ...m,
      captures: [{ id: 'c1', label: 'First survey', date: '2026-01-10' }],
    });
    const set = await updateLayers(root, ['mesh-m'], { capture: 'c1' });
    expect(set.manifest.layers.find((l) => l.id === 'mesh-m')).toMatchObject({ capture: 'c1' });
    await expect(updateLayers(root, ['mesh-m'], { capture: 'c9' })).rejects.toThrow(/c9/);
    const cleared = await updateLayers(root, ['mesh-m'], { capture: null });
    const after = cleared.manifest.layers.find((l) => l.id === 'mesh-m');
    expect(after && 'capture' in after).toBe(false);
  });

  it('sets and clears the placement of a walk, and refuses it on another kind', async () => {
    const root = await project();
    await writeFile(join(dir, 'm.glb'), glb());
    await importRawFiles(root, [join(dir, 'm.glb')], deps());
    const m = await readManifest(root);
    await writeManifestFile(root, {
      ...m,
      layers: [
        ...m.layers,
        {
          kind: 'walk',
          id: 'walk-a',
          name: 'A',
          visible: true,
          record: { path: 'walks/a/walk.json' },
          src: { path: 'walks/a/playback.mp4' },
          durationS: 12,
        },
      ],
    });
    const place = {
      pins: [{ t: 1, surface: '@model', at: [0, 0] as [number, number] }],
      yawOffsetDeg: 5,
      quality: 'unplaced' as const,
    };
    const set = await updateLayers(root, ['walk-a'], { walk: place });
    expect(set.manifest.layers.find((l) => l.id === 'walk-a')).toMatchObject({
      place: { ...place, heightM: 1.7 },
    });
    await expect(updateLayers(root, ['mesh-m'], { walk: place })).rejects.toThrow(/360 walk/);
    const cleared = await updateLayers(root, ['walk-a'], { walk: null });
    const after = cleared.manifest.layers.find((l) => l.id === 'walk-a');
    expect(after && 'place' in after).toBe(false);
  });
});

describe('updateCapture', () => {
  const dated = async () => {
    const root = await project();
    await writeFile(join(dir, 'm.glb'), glb());
    await importRawFiles(root, [join(dir, 'm.glb')], deps());
    const m = await readManifest(root);
    await writeManifestFile(root, {
      ...m,
      captures: [
        { id: 'c1', label: 'First survey', date: '2026-01-10' },
        { id: 'c2', label: 'Second survey', date: '2026-02-10' },
      ],
    });
    return root;
  };

  it('renames a survey date and leaves its date, the other dates and the layers alone', async () => {
    const root = await dated();
    const before = await readManifest(root);
    const r = await updateCapture(root, 'c1', { label: '  Baseline  ' });
    expect(r.backup).toMatch(/manifest\.json\.bak$/);
    expect(r.manifest.captures).toEqual([
      { id: 'c1', label: 'Baseline', date: '2026-01-10' },
      { id: 'c2', label: 'Second survey', date: '2026-02-10' },
    ]);
    expect(r.manifest.layers).toEqual(before.layers);
    expect((await readManifest(root)).captures[0]?.label).toBe('Baseline');
  });

  it('sets the colour and icon of a date and puts them back to automatic', async () => {
    const root = await dated();
    const set = await updateCapture(root, 'c2', { colour: 5, icon: 'flag' });
    expect(set.manifest.captures[1]).toEqual({
      id: 'c2',
      label: 'Second survey',
      date: '2026-02-10',
      colour: 5,
      icon: 'flag',
    });
    const reset = await updateCapture(root, 'c2', { colour: null, icon: null });
    expect(reset.manifest.captures[1]).toEqual({
      id: 'c2',
      label: 'Second survey',
      date: '2026-02-10',
    });
    expect((await readManifest(root)).captures[1]).toEqual(reset.manifest.captures[1]);
  });

  it('refuses a date the project does not have', async () => {
    const root = await dated();
    await expect(updateCapture(root, 'c9', { label: 'Nope' })).rejects.toThrow(/c9/);
  });
});

describe('ensureCapture', () => {
  const dated = async () => {
    const root = await project();
    const m = await readManifest(root);
    await writeManifestFile(root, {
      ...m,
      captures: [
        { id: 'c1', label: 'First survey', date: '2026-01-10' },
        { id: 'c2', label: 'Second survey', date: '2026-03-10' },
      ],
    });
    return root;
  };

  it('adds a survey date for a new day, in date order, named Survey', async () => {
    const root = await dated();
    const r = await ensureCapture(root, '2026-02-10');
    expect(r.created).toBe(true);
    expect(r.captureId).toBe('capture-2026-02-10');
    expect(r.manifest.captures.map((c) => c.date)).toEqual([
      '2026-01-10',
      '2026-02-10',
      '2026-03-10',
    ]);
    expect(r.manifest.captures[1]).toEqual({
      id: 'capture-2026-02-10',
      label: 'Survey',
      date: '2026-02-10',
    });
    expect((await readManifest(root)).captures).toEqual(r.manifest.captures);
  });

  it('finds the date that is already there and writes nothing', async () => {
    const root = await dated();
    const before = await readFile(join(root, 'manifest.json'), 'utf8');
    const r = await ensureCapture(root, '2026-03-10');
    expect(r).toMatchObject({ captureId: 'c2', created: false });
    expect(await readFile(join(root, 'manifest.json'), 'utf8')).toBe(before);
  });

  it('asked twice for the same new day, makes one date', async () => {
    const root = await dated();
    const a = await ensureCapture(root, '2026-05-01');
    const b = await ensureCapture(root, '2026-05-01');
    expect(b).toMatchObject({ captureId: a.captureId, created: false });
    expect(b.manifest.captures.filter((c) => c.date === '2026-05-01')).toHaveLength(1);
  });

  it('refuses a day that is not a date', async () => {
    const root = await dated();
    await expect(ensureCapture(root, '10 March')).rejects.toThrow('is not a date');
  });

  it('adds the date while something else is reading the manifest', async () => {
    // Windows refuses the rename while a handle is open (EPERM). The app's journal reads the
    // manifest when a job ends, which is when the maps of a photo run ask for their survey date:
    // a refused write left those maps without a date. The write waits the reader out.
    const root = await dated();
    const reader = await open(join(root, 'manifest.json'), 'r');
    const added = ensureCapture(root, '2026-03-14');
    setTimeout(() => void reader.close(), 50);
    const r = await added;
    expect(r).toMatchObject({ captureId: 'capture-2026-03-14', created: true });
    expect((await readManifest(root)).captures.map((c) => c.id)).toContain('capture-2026-03-14');
    // every save has a temporary file of its own name now: none of them may stay
    expect((await readdir(root)).filter((n) => n.endsWith('.partial'))).toEqual([]);
  });
});

describe('isImportableExtension', () => {
  it('knows what the builder takes and what it leaves out', () => {
    expect(isImportableExtension('.lrf')).toBe(false);
    expect(isImportableExtension('.db')).toBe(false);
    expect(isImportableExtension('.srt')).toBe(true);
    expect(isImportableExtension('.jpg')).toBe(true);
    expect(isImportableExtension('.mp4')).toBe(true);
    expect(isImportableExtension('.glb')).toBe(true);
    expect(isImportableExtension('.dxf')).toBe(true);
    expect(isImportableExtension('.dwg')).toBe(true);
    expect(isImportableExtension('.insv')).toBe(true);
    expect(isImportableExtension('.lrv')).toBe(true);
  });
});

describe('importDay', () => {
  it('is the most frequent day, a tie to the earlier, null for none', () => {
    expect(importDay([])).toBeNull();
    expect(importDay(['2019-01-25', '2019-01-24', '2019-01-25'])).toBe('2019-01-25');
    expect(importDay(['2019-01-25', '2019-01-24'])).toBe('2019-01-24');
  });
});

describe('one import is one survey date', () => {
  const photo = async (name: string, taken: string | undefined): Promise<string> => {
    const f = join(dir, name);
    await writeFile(
      f,
      withExif({
        ...(taken ? { dateTimeOriginal: taken } : {}),
        lat: 29.0276,
        lon: 48.1352,
        alt: 100,
      }),
    );
    return f;
  };
  const photosOf = (m: ProjectManifest) =>
    m.layers.flatMap((l) => (l.kind === 'photos' ? [l] : []));

  it('files every layer of a dated import under the day most files carry', async () => {
    const root = await project();
    const files = [
      await photo('a.jpg', '2019:01:24 10:00:00'),
      await photo('b.jpg', '2019:01:24 10:01:00'),
      await photo('c.jpg', '2019:01:24 10:02:00'),
      await photo('d.jpg', '2019:01:25 10:00:00'),
    ];
    await writeFile(join(dir, 'flare.glb'), glb());
    const r = await importRawFiles(root, [...files, join(dir, 'flare.glb')], deps());
    const m = await readManifest(root);
    expect(m.captures.map((c) => c.date)).toEqual(['2019-01-24']);
    const id = m.captures[0]?.id;
    expect(m.layers.find((l) => l.kind === 'mesh')?.capture).toBe(id);
    const photos = photosOf(m);
    expect(photos).toHaveLength(1);
    expect(photos[0]).toMatchObject({ id: 'photos-2019-01-24', capture: id });
    expect(photos[0]?.items.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(r.items.filter((i) => i.kind === 'photo').map((i) => i.layerId)).toEqual(
      Array(4).fill('photos-2019-01-24'),
    );
  });

  it('a tie goes to the earlier day', async () => {
    const root = await project();
    const files = [
      await photo('a.jpg', '2019:01:25 10:00:00'),
      await photo('b.jpg', '2019:01:24 10:00:00'),
    ];
    await importRawFiles(root, files, deps());
    expect((await readManifest(root)).captures.map((c) => c.date)).toEqual(['2019-01-24']);
  });

  it('a second import on the same day gets a photos layer of its own and adds no date', async () => {
    const root = await project();
    const first = await importRawFiles(root, [await photo('a.jpg', '2019:01:24 10:00:00')], deps());
    const second = await importRawFiles(
      root,
      [await photo('b.jpg', '2019:01:24 11:00:00')],
      deps(),
    );
    const m = await readManifest(root);
    expect(m.captures).toHaveLength(1);
    const id = m.captures[0]?.id ?? '';
    expect(first.createdCaptures).toEqual([id]);
    expect(second.createdCaptures).toEqual([]);
    const photos = photosOf(m);
    expect(photos.map((l) => [l.id, l.name, l.capture, l.items.map((p) => p.id)])).toEqual([
      ['photos-2019-01-24', 'Photos, 24 Jan 2019', id, ['a']],
      ['photos-2019-01-24-2', 'Photos 2, 24 Jan 2019', id, ['b']],
    ]);
    expect(second.items.map((i) => i.layerId)).toEqual(['photos-2019-01-24-2']);
  });

  it('names each photos layer after its import: the date, then a number for the same day', async () => {
    const root = await project();
    await importRawFiles(root, [await photo('a.jpg', '2024:11:06 10:00:00')], deps());
    await importRawFiles(root, [await photo('b.jpg', '2024:11:06 11:00:00')], deps());
    await importRawFiles(root, [await photo('c.jpg', undefined)], deps());
    await importRawFiles(root, [await photo('d.jpg', undefined)], deps());
    expect(photosOf(await readManifest(root)).map((l) => [l.id, l.name])).toEqual([
      ['photos-2024-11-06', 'Photos, 6 Nov 2024'],
      ['photos-2024-11-06-2', 'Photos 2, 6 Nov 2024'],
      ['photos', 'Photos'],
      ['photos-2', 'Photos 2'],
    ]);
  });

  it('an import with no dated file adds no date, tags nothing and files its photos in a layer of its own', async () => {
    const root = await project();
    await writeFile(join(dir, 'flare.glb'), glb());
    const r = await importRawFiles(
      root,
      [await photo('a.jpg', undefined), join(dir, 'flare.glb')],
      deps(),
    );
    expect(r.createdCaptures).toEqual([]);
    const again = await importRawFiles(root, [await photo('b.jpg', undefined)], deps());
    expect(again.items.map((i) => i.layerId)).toEqual(['photos-2']);
    const m = await readManifest(root);
    expect(m.captures).toEqual([]);
    expect(m.layers.every((l) => l.capture === undefined)).toBe(true);
    const photos = photosOf(m);
    expect(photos.map((l) => [l.id, l.items.map((p) => p.id)])).toEqual([
      ['photos', ['a']],
      ['photos-2', ['b']],
    ]);
  });

  it('names no created date when the day had one, or another save added it meanwhile', async () => {
    const root = await project();
    await ensureCapture(root, '2019-01-24');
    const had = await importRawFiles(root, [await photo('a.jpg', '2019:01:24 10:00:00')], deps());
    expect(had.createdCaptures).toEqual([]);
    expect(photosOf(had.manifest)[0]).toMatchObject({
      id: 'photos-2019-01-24',
      capture: 'capture-2019-01-24',
    });
    // the day has no date when the import reads the project; another writer adds it meanwhile
    let added = false;
    const meanwhile = await importRawFiles(
      root,
      [await photo('b.jpg', '2019:01:25 10:00:00')],
      deps({
        images: {
          resizeJpeg: async (src, dst) => {
            if (!added) await ensureCapture(root, '2019-01-25');
            added = true;
            await copyFile(src, dst);
          },
        },
      }),
    );
    expect(meanwhile.createdCaptures).toEqual([]);
    expect(meanwhile.manifest.captures.filter((c) => c.date === '2019-01-25')).toHaveLength(1);
    const made = await importRawFiles(root, [await photo('c.jpg', '2019:01:26 10:00:00')], deps());
    expect(made.createdCaptures).toEqual(['capture-2019-01-26']);
  });

  it("a video's day is its local start day", async () => {
    const root = await project();
    await writeFile(join(dir, 'DJI_0498.MP4'), new Uint8Array(16));
    await writeFile(join(dir, 'DJI_0498.SRT'), 'srt text');
    const video: VideoTools = {
      probe: () =>
        Promise.resolve({
          width: 3840,
          height: 2160,
          codec: 'avc1',
          durationMs: 9009,
          frameTimesMs: [0, 33.4],
        }),
      flightFromSrt: () => ({
        doc: {
          startUtcMs: Date.UTC(2024, 10, 5, 22, 30),
          lens: { model: 'pinhole', hfovDeg: 71.59, aspect: 1.7778 },
          samples: [{ t: 0, pos: [0, 100, 0], q: [0, 0, 0, 1] }],
          heights: { source: 'relative', absOffsetM: 0, takeoffH: 30 },
        },
        warnings: [],
        timing: { withinOneFrame: true, maxErrorMs: 1.3, frameMs: 33.4 },
        orientation: 'estimated',
        heightSource: 'relative',
      }),
      srtAltitudes: () => ({ readings: [] }),
    };
    await importRawFiles(root, [join(dir, 'DJI_0498.MP4')], deps({ video }));
    const m = await readManifest(root);
    expect(m.captures.map((c) => c.date)).toEqual(['2024-11-06']);
    expect(m.layers.find((l) => l.kind === 'video')?.capture).toBe(m.captures[0]?.id);
  });

  it('a cancelled import files what it read', async () => {
    const root = await project();
    const stop = new AbortController();
    const files = [
      await photo('a.jpg', '2019:01:24 10:00:00'),
      await photo('b.jpg', '2019:01:24 10:01:00'),
    ];
    const r = await importRawFiles(
      root,
      files,
      deps({
        signal: stop.signal,
        onProgress: () => {
          stop.abort();
        },
      }),
    );
    expect(r.items.map((i) => i.status)).toEqual(['imported', 'skipped']);
    const m = await readManifest(root);
    expect(m.captures.map((c) => c.date)).toEqual(['2019-01-24']);
    expect(photosOf(m)[0]).toMatchObject({ id: 'photos-2019-01-24', capture: m.captures[0]?.id });
    expect(photosOf(m)[0]?.items.map((p) => p.id)).toEqual(['a']);
  });
});

describe('model textures with spaces in their names', () => {
  it('imports an OBJ with a spaced texture and does not file its JPEG as a photo', async () => {
    const root = await project();
    const src = join(dir, 'src');
    await mkdir(src, { recursive: true });
    const quad = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\n';
    await writeFile(
      join(src, 'tower.obj'),
      `mtllib tower.mtl\nusemtl a\n${quad}f 1/1 2/2 3/3 4/4\n`,
    );
    await writeFile(join(src, 'tower.mtl'), 'newmtl a\nmap_Kd tower stack_texture.jpg\n');
    const tex = join(src, 'tower stack_texture.jpg');
    await writeFile(tex, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]));
    const r = await importRawFiles(root, [join(src, 'tower.obj'), tex], deps());
    const mesh = r.items.find((i) => i.kind === 'mesh');
    expect(mesh?.status).toBe('imported');
    expect(mesh?.message).not.toContain('not found');
    expect(r.items.find((i) => i.file === 'tower stack_texture.jpg')?.status).toBe('skipped');
    expect(r.manifest.layers.some((l) => l.kind === 'photos')).toBe(false);
  });
});

describe('obj placement', () => {
  it('stands a Pix4D OBJ export up and places it by its offset', async () => {
    const root = await project();
    const mesh = join(dir, 'tower', '2_densification', '3d_mesh');
    const params = join(dir, 'tower', '1_initial', 'params');
    await mkdir(mesh, { recursive: true });
    await mkdir(params, { recursive: true });
    const off = [ORIGIN[0] + 300, ORIGIN[1] - 200, 12];
    await writeFile(join(params, 'tower_offset.xyz'), `${off.join(' ')}\n`);
    const obj = join(mesh, 'tower.obj');
    await writeFile(obj, 'v 0 0 0\nv 1 0 0\nv 0 0 10\nf 1 2 3\n');
    const r = await importRawFiles(root, [obj], deps());
    const layer = r.manifest.layers.find((l) => l.kind === 'mesh');
    expect(layer?.kind === 'mesh' ? layer.transform : []).toEqual([
      1,
      0,
      0,
      0,
      0,
      0,
      -1,
      0,
      0,
      1,
      0,
      0,
      300,
      12 - ORIGIN[2],
      200,
      1,
    ]);
    expect(r.items[0]?.message).toContain('Pix4D export: stood upright (Z up)');
  });
  it('leaves a small OBJ outside a Pix4D layout as it is', async () => {
    const root = await project();
    const obj = join(dir, 'pad.obj');
    await writeFile(obj, 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    const r = await importRawFiles(root, [obj], deps());
    const layer = r.manifest.layers.find((l) => l.kind === 'mesh');
    expect(layer?.kind === 'mesh' ? layer.transform : []).toEqual([
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
    ]);
    expect(r.items[0]?.message).toContain('Up axis');
  });
});

describe('GLB georeference on import (engineering model 5.6)', () => {
  /** A tiny GLB with `asset.extras` (an empty scene). */
  function glbWithExtras(extras: Record<string, unknown>): Uint8Array {
    const text = JSON.stringify({ asset: { version: '2.0', extras }, scenes: [{ nodes: [] }] });
    const raw = new TextEncoder().encode(text);
    const len = raw.length + ((4 - (raw.length % 4)) % 4);
    const out = new Uint8Array(20 + len).fill(0x20);
    const v = new DataView(out.buffer);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, out.length, true);
    v.setUint32(12, len, true);
    v.setUint32(16, 0x4e4f534a, true);
    out.set(raw, 20);
    return out;
  }
  // synthetic: 12.5 m east, 40 m north and 3 m above the project origin, turned 90 degrees
  const anchor: [number, number, number] = [ORIGIN[0] + 12.5, ORIGIN[1] + 40, ORIGIN[2] + 3];
  const georef = {
    schema: 'aio.georef/1',
    crs: { epsg: 32639 },
    anchor,
    axes: 'x-east,y-up,z-south',
    units: 'm',
    // model +X to grid south, model north (-z) to grid east: heading 90
    modelToCrs: [0, -1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, ...anchor, 1],
    heading: { deg: 90, status: 'measured' },
    scale: { factor: 1, status: 'measured' },
    horizontal: { status: 'surveyed' },
    vertical: { datum: 'unknown', status: 'unknown' },
    provenance: { by: 'engineer' },
  };
  const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  it('importing a georeferenced GLB writes a placed mesh layer with its georef', async () => {
    const root = await project();
    await writeFile(join(dir, 'stack.glb'), glbWithExtras({ aioGeoref: georef }));
    const r = await importRawFiles(root, [join(dir, 'stack.glb')], deps());
    const layer = (await readManifest(root)).layers.find((l) => l.kind === 'mesh');
    if (layer?.kind !== 'mesh') throw new Error('no mesh layer');
    expect(layer.placement).toBe('placed');
    expect(layer.georef).toEqual(georef);
    // local = [E - E0, H - H0, -(N - N0)] of the model point, so the model origin sits at
    // [12.5, 3, -40] and model +X (grid south) maps to local +Z
    const t = layer.transform;
    const r6 = (x: number | undefined) => Math.round((x ?? NaN) * 1e6) / 1e6;
    expect([t[12], t[13], t[14]].map(r6)).toEqual([12.5, 3, -40]);
    expect([t[0], t[1], t[2]].map(r6)).toEqual([0, 0, 1]);
    expect(r.items[0]?.message).toContain('Placed from the georeference in the file.');
    expect(r.items[0]?.message).toContain('vertical datum is unknown');
    // the file is copied as it is
    const copied = await readFile(join(root, 'models', 'stack.glb'));
    expect(copied.equals(Buffer.from(glbWithExtras({ aioGeoref: georef })))).toBe(true);
  });

  it('importing a plain GLB writes exactly the current record', async () => {
    const root = await project();
    await writeFile(join(dir, 'plain.glb'), glb());
    const r = await importRawFiles(root, [join(dir, 'plain.glb')], deps());
    const layer = (await readManifest(root)).layers.find((l) => l.kind === 'mesh');
    expect(layer).toEqual({
      kind: 'mesh',
      id: 'mesh-plain',
      name: 'plain',
      visible: true,
      src: { path: 'models/plain.glb' },
      transform: IDENTITY,
    });
    expect(r.items[0]?.message).toBe('Place it with Align, Georeference model.');
  });

  it('an unusable georeference imports at identity, placement needed, never claimed placed', async () => {
    const root = await project();
    await writeFile(join(dir, 'bad.glb'), glbWithExtras({ aioGeoref: { schema: 'aio.georef/1' } }));
    const r = await importRawFiles(root, [join(dir, 'bad.glb')], deps());
    const layer = (await readManifest(root)).layers.find((l) => l.kind === 'mesh');
    if (layer?.kind !== 'mesh') throw new Error('no mesh layer');
    expect(layer.placement).toBe('needed');
    expect(layer.georef).toBeUndefined();
    expect(layer.transform).toEqual(IDENTITY);
    expect(r.items[0]?.message).not.toContain('Placed from');
    expect(r.items[0]?.message).toContain('Place model');
  });

  it('importing the same georeferenced file twice gives the same transform', async () => {
    const root = await project();
    await writeFile(join(dir, 'twice.glb'), glbWithExtras({ aioGeoref: georef }));
    await importRawFiles(root, [join(dir, 'twice.glb')], deps());
    await importRawFiles(root, [join(dir, 'twice.glb')], deps());
    const meshes = (await readManifest(root)).layers.flatMap((l) =>
      l.kind === 'mesh' ? [l.transform] : [],
    );
    expect(meshes).toHaveLength(2);
    expect(meshes[1]).toEqual(meshes[0]);
  });

  it('one write carries the transform, the georeference and the placement (Place model)', async () => {
    const root = await project();
    await writeFile(join(dir, 'bad.glb'), glbWithExtras({ aioGeoref: { schema: 'aio.georef/1' } }));
    await importRawFiles(root, [join(dir, 'bad.glb')], deps());
    const id = (await readManifest(root)).layers.find((l) => l.kind === 'mesh')?.id ?? '';
    const moved = [...IDENTITY];
    moved[12] = 7;
    const r = await updateLayers(root, [id], {
      transform: moved,
      georef: Georef.parse(georef),
      placement: 'placed',
    });
    const layer = r.manifest.layers.find((l) => l.id === id);
    if (layer?.kind !== 'mesh') throw new Error('no mesh layer');
    expect(layer.transform).toEqual(moved);
    expect(layer.georef).toEqual(georef);
    expect(layer.placement).toBe('placed');
    // what is on disk is that one write
    const saved = (await readManifest(root)).layers.find((l) => l.id === id);
    expect(saved).toEqual(layer);
  });

  it('refuses a ground placement on a layer that is not a model', async () => {
    const root = await project();
    const a = join(dir, 'DSC00001.JPG');
    await writeFile(a, withExif({ lat: 29.0276, lon: 48.1352 }));
    await importRawFiles(root, [a], deps());
    const id = (await readManifest(root)).layers.find((l) => l.kind === 'photos')?.id ?? '';
    await expect(updateLayers(root, [id], { placement: 'placed' })).rejects.toThrow(
      /only models take a ground placement/,
    );
  });

  it('an inspector export folder is not imported file by file', async () => {
    const root = await project();
    const exp = join(dir, 'export');
    const ids = await writeInspectorFixture(exp);
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve({ jobId: 'job-f' });
      },
    };
    const chosen = { inspections: [{ id: ids.inspectionId }] };
    const r = await importRawFiles(root, [exp], { ...deps({ jobs }), inspector: chosen });
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'flyability', status: 'queued', jobId: 'job-f' }),
    ]);
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      method: 'flyability.import',
      params: {
        // the job reads the export by its real folder (a short 8.3 temp path comes back long)
        src: await realpath(exp),
        inspections: chosen.inspections,
        catalogueId: 'confined-space',
        severityModel: { id: 'confined-space-4' },
      },
    });
    // no choice: asked, nothing queued; no pack: said so
    started.length = 0;
    const ask = await importRawFiles(root, [exp], { ...deps({ jobs }), flyabilityUi: true });
    expect(ask.items).toEqual([
      expect.objectContaining({ kind: 'flyability', status: 'skipped', message: INSPECTOR_CHOOSE }),
    ]);
    expect(started).toHaveLength(0);
    // the flag off: an export folder is no special case without a selection
    const off = await importRawFiles(root, [exp], { ...deps({ jobs }), flyabilityUi: false });
    expect(off.items.filter((x) => x.kind === 'flyability')).toEqual([]);
    expect(started).toHaveLength(0);
    // the flag on (the shipped default): the folder is asked about, never imported file by file
    const on = await importRawFiles(root, [exp], deps({ jobs }));
    expect(on.items).toEqual([
      expect.objectContaining({ kind: 'flyability', status: 'skipped', message: INSPECTOR_CHOOSE }),
    ]);
    expect(started).toHaveLength(0);
    const none = await importRawFiles(root, [exp], { ...deps(), inspector: chosen });
    expect(none.items[0]).toMatchObject({ kind: 'flyability', status: 'needs-pipeline' });
  });

  it('a mission folder queues one job per chamber, each into its own named space', async () => {
    const root = await project();
    const mission = join(dir, 'Mission 1');
    const a = await writeInspectorFixture(join(mission, 'Exports', 'Chamber A'));
    const b = await writeInspectorFixture(join(mission, 'Exports', 'Chamber B'), { seed: 1 });
    await mkdir(join(mission, 'Raw drone data'), { recursive: true });
    const started: { method: string; params: Record<string, unknown> }[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      // the first runs, the next waits for it (the app's one-at-a-time lane)
      start: (method, params) => {
        started.push({ method, params });
        return Promise.resolve(started.length === 1 ? { jobId: 'job-a' } : { waiting: true });
      },
    };
    const inspector = {
      inspections: [
        { id: a.inspectionId, space: 'Chamber A' },
        { id: b.inspectionId, flights: [b.flightIds[0] ?? ''], space: 'Chamber B' },
      ],
    };
    // the picker sends each chamber's own folder
    const chambers = [join(mission, 'Exports', 'Chamber A'), join(mission, 'Exports', 'Chamber B')];
    const held: (string | string[])[][] = [];
    const holdInspections = (_root: string, ids: readonly string[]) => {
      held.push(['hold', [...ids]]);
      return Promise.resolve(() => {
        held.push(['release']);
      });
    };
    const r = await importRawFiles(root, chambers, {
      ...deps({ jobs }),
      inspector,
      holdInspections,
    });
    expect(r.items).toEqual([
      expect.objectContaining({
        file: 'Chamber A',
        kind: 'flyability',
        status: 'queued',
        jobId: 'job-a',
      }),
      expect.objectContaining({
        file: 'Chamber B',
        kind: 'flyability',
        status: 'queued',
        message: INSPECTOR_WAITING,
      }),
    ]);
    expect(r.items[1]?.jobId).toBeUndefined();
    const spaces = (await readManifestFile(root)).spaces ?? [];
    expect(spaces.map((s) => [s.name, s.source?.inspectionId, s.crs])).toEqual([
      ['Chamber A', a.inspectionId, { local: 'flyability' }],
      ['Chamber B', b.inspectionId, { local: 'flyability' }],
    ]);
    // made ahead: pending until a job fills them; each row names its chamber's inspections
    expect(spaces.map((s) => s.source?.pending)).toEqual([true, true]);
    expect(r.items.map((i) => i.inspections)).toEqual([[a.inspectionId], [b.inspectionId]]);
    // the drop held its inspections while it saved their spaces, and let go after
    expect(held).toEqual([['hold', [a.inspectionId, b.inspectionId]], ['release']]);
    // the asset name the job itself would write
    expect(spaces.map((s) => s.source?.assetName)).toEqual([
      'Synthetic chamber',
      'Synthetic chamber',
    ]);
    // the fixture ids share their first 8 characters: the second space gets a free id
    expect(new Set(spaces.map((s) => s.id)).size).toBe(2);
    expect(started.map((s) => s.params.src)).toEqual([
      await realpath(join(mission, 'Exports', 'Chamber A')),
      await realpath(join(mission, 'Exports', 'Chamber B')),
    ]);
    // each job takes its own export's inspections, without the space name, into its space
    expect(started[0]?.params).toMatchObject({
      inspections: [{ id: a.inspectionId }],
      spaces: { [a.inspectionId]: spaces[0]?.id },
    });
    expect(started[1]?.params).toMatchObject({
      inspections: [{ id: b.inspectionId, flights: [b.flightIds[0]] }],
      spaces: { [b.inspectionId]: spaces[1]?.id },
    });
    expect(JSON.stringify(started)).not.toContain('"space"');

    // the same mission again: the chambers go back into their spaces, none is added
    started.length = 0;
    await importRawFiles(root, chambers, { ...deps({ jobs }), inspector });
    expect((await readManifestFile(root)).spaces).toHaveLength(2);
    expect(started).toHaveLength(2);
  });

  it('a chamber reached through a junction is handed to the job by its real folder', async () => {
    const root = await project();
    const real = join(dir, 'drive', 'Chamber A');
    const ids = await writeInspectorFixture(real);
    await mkdir(join(dir, 'Mission 1'), { recursive: true });
    await symlink(join(dir, 'drive'), join(dir, 'Mission 1', 'Linked'), 'junction');
    const started: Record<string, unknown>[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (_m, params) => {
        started.push(params);
        return Promise.resolve({ jobId: 'job-j' });
      },
    };
    await importRawFiles(root, [join(dir, 'Mission 1', 'Linked', 'Chamber A')], {
      ...deps({ jobs }),
      inspector: { inspections: [{ id: ids.inspectionId, space: 'Chamber A' }] },
    });
    expect(started.map((p) => p.src)).toEqual([await realpath(real)]);
  });

  it('a second space of the same name gets a distinct name', async () => {
    const root = await project();
    const m = await readManifestFile(root);
    // the project already holds a space of that name, made for another inspection
    await writeManifestFile(root, {
      ...m,
      spaces: [
        {
          id: 'fly-old',
          name: 'Tank 1',
          crs: { local: 'flyability' },
          origin: [0, 0, 0],
          source: { kind: 'flyability', inspectionId: 'another-inspection' },
        },
      ],
    });
    const b = await writeInspectorFixture(join(dir, 'export-b'));
    const c = await writeInspectorFixture(join(dir, 'Tank 1'), { seed: 1 });
    const d = await writeInspectorFixture(join(dir, 'export-d'), { seed: 2 });
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: () => Promise.resolve({ waiting: true }),
    };
    await importRawFiles(
      root,
      [join(dir, 'export-b'), join(dir, 'Tank 1'), join(dir, 'export-d')],
      {
        ...deps({ jobs }),
        inspector: {
          inspections: [
            { id: b.inspectionId, space: 'Tank 1' },
            // its folder has the taken name too, so only a number tells it apart
            { id: c.inspectionId, space: ' tank 1 ' },
            { id: d.inspectionId, space: 'Tank 2' },
          ],
        },
      },
    );
    const spaces = (await readManifestFile(root)).spaces ?? [];
    expect(spaces.map((s) => s.name)).toEqual([
      'Tank 1',
      'Tank 1 (export-b)',
      'tank 1 (2)',
      'Tank 2',
    ]);
    // the same export again goes back into its space under the name it has
    await importRawFiles(root, [join(dir, 'export-b')], {
      ...deps({ jobs }),
      inspector: { inspections: [{ id: b.inspectionId, space: 'Tank 1' }] },
    });
    expect((await readManifestFile(root)).spaces?.map((s) => s.name)).toEqual(
      spaces.map((s) => s.name),
    );
  });

  it('names a space made ahead by the one rule the picker and the pipeline hold', async () => {
    // the shared cases: pickerModel.test.ts and python/tests/test_flyability_import.py read them too
    interface NameCase {
      title: string;
      project: { name: string; spaces: { id: string; name: string }[]; layersInMain: boolean };
      earlier: string[];
      name: string;
      folder: string;
      want: string;
    }
    const { cases } = JSON.parse(
      await readFile(
        join(import.meta.dirname, 'flyability', '__fixtures__', 'space-names.json'),
        'utf8',
      ),
    ) as { cases: NameCase[] };
    expect(cases.length).toBeGreaterThan(5);
    const zero: [number, number, number] = [0, 0, 0];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: () => Promise.resolve({ waiting: true }),
    };
    for (const [n, c] of cases.entries()) {
      const made = await createProject(join(dir, `p${String(n)}`), {
        name: c.project.name,
        type: 'inspection',
        epsg: 32639,
        origin: ORIGIN,
        severityTemplate: null,
      });
      const m = await readManifestFile(made.root);
      await writeManifestFile(made.root, {
        ...m,
        spaces: c.project.spaces.map((s) => ({
          ...s,
          crs: { local: 'flyability' },
          origin: zero,
        })),
        layers: c.project.layersInMain
          ? [{ kind: 'photos', id: 'site-photos', name: 'Site photos', visible: true, items: [] }]
          : [],
      });
      // the names made earlier in the same import, each from an export of its own, then the case
      const paths: string[] = [];
      const inspections: { id: string; space: string }[] = [];
      for (const [k, name] of [...c.earlier, c.name].entries()) {
        const last = k === c.earlier.length;
        const path = join(
          dir,
          `c${String(n)}`,
          last ? 'case' : `e${String(k)}`,
          last ? c.folder : 'x',
        );
        const ids = await writeInspectorFixture(path, { seed: n * 10 + k + 1 });
        paths.push(path);
        inspections.push({ id: ids.inspectionId, space: name });
      }
      await importRawFiles(made.root, paths, { ...deps({ jobs }), inspector: { inspections } });
      const names = ((await readManifestFile(made.root)).spaces ?? []).map((s) => s.name);
      expect(names, c.title).toEqual([
        ...c.project.spaces.map((s) => s.name),
        ...c.earlier,
        c.want,
      ]);
    }
  });

  it('an inspection whose videos were left out says so to its job', async () => {
    const root = await project();
    const exp = join(dir, 'export');
    const ids = await writeInspectorFixture(exp);
    const started: Record<string, unknown>[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (_m, params) => {
        started.push(params);
        return Promise.resolve({ jobId: 'job-v' });
      },
    };
    await importRawFiles(root, [exp], {
      ...deps({ jobs }),
      inspector: { inspections: [{ id: ids.inspectionId, videos: false }] },
    });
    expect(started[0]?.inspections).toEqual([{ id: ids.inspectionId, videos: false }]);
    // videos wanted (or not said): the job is told nothing, and brings them
    started.length = 0;
    await importRawFiles(root, [exp], {
      ...deps({ jobs }),
      inspector: { inspections: [{ id: ids.inspectionId, videos: true }] },
    });
    expect(started[0]?.inspections).toEqual([{ id: ids.inspectionId }]);
  });

  it('a folder inside an export is handed to the job as the export', async () => {
    const root = await project();
    const exp = join(dir, 'export');
    const ids = await writeInspectorFixture(exp);
    const started: Record<string, unknown>[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (_m, params) => {
        started.push(params);
        return Promise.resolve({ jobId: 'job-i' });
      },
    };
    const inside = join(exp, 'inspections');
    // dropped without a choice: asked about as an export, never read file by file
    const ask = await importRawFiles(root, [inside], deps({ jobs }));
    expect(ask.items).toEqual([
      expect.objectContaining({ kind: 'flyability', status: 'skipped', message: INSPECTOR_CHOOSE }),
    ]);
    await importRawFiles(root, [inside], {
      ...deps({ jobs }),
      inspector: { inspections: [{ id: ids.inspectionId }] },
    });
    expect(started.map((p) => p.src)).toEqual([await realpath(exp)]);
  });

  it('an import that fails after it held its spaces made ahead lets go of them', async () => {
    const root = await project();
    const exp = join(dir, 'export');
    const ids = await writeInspectorFixture(exp);
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: () => Promise.resolve({ jobId: 'job-f' }),
    };
    const held: string[] = [];
    const holdInspections = () => {
      held.push('hold');
      return Promise.resolve(() => {
        held.push('release');
      });
    };
    await expect(
      importRawFiles(root, [exp], {
        ...deps({ jobs }),
        inspector: { inspections: [{ id: ids.inspectionId, space: 'Tank 1' }] },
        holdInspections,
        // the window went away while the import ran: reporting its progress throws
        onProgress: () => {
          throw new Error('The window is gone.');
        },
      }),
    ).rejects.toThrow('The window is gone.');
    // held, then let go: the space made ahead can be tidied or deleted again
    expect(held[0]).toBe('hold');
    expect(held).toContain('release');
  });

  it('two dropped folders of one export plan one job, and the second says so', async () => {
    const root = await project();
    const exp = join(dir, 'export');
    const ids = await writeInspectorFixture(exp);
    const started: Record<string, unknown>[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (_m, params) => {
        started.push(params);
        return Promise.resolve({ jobId: `job-${String(started.length)}` });
      },
    };
    // the export folder and a folder inside it, which is taken as that export
    const r = await importRawFiles(root, [exp, join(exp, 'inspections')], {
      ...deps({ jobs }),
      inspector: { inspections: [{ id: ids.inspectionId, space: 'Tank 1' }] },
    });
    // one import of the inspection, not two jobs writing into one space
    expect(started.map((p) => p.src)).toEqual([await realpath(exp)]);
    expect(r.items).toEqual([
      expect.objectContaining({ kind: 'flyability', status: 'queued', jobId: 'job-1' }),
      expect.objectContaining({
        file: 'inspections',
        kind: 'flyability',
        status: 'skipped',
        message: inspectorSameExport('inspections', 'export'),
      }),
    ]);
    // the picker's words (`fly.picker.sameExport`)
    expect(inspectorSameExport('inspections', 'export')).toBe(
      'inspections belongs to the same export as export; it is imported once.',
    );
    expect((await readManifestFile(root)).spaces?.map((s) => s.name)).toEqual(['Tank 1']);
  });

  describe('the space on screen', () => {
    const withSpace = async (): Promise<string> => {
      const root = await project();
      const m = await readManifestFile(root);
      await writeManifestFile(root, {
        ...m,
        spaces: [{ id: 'hall', name: 'Hall', crs: m.crs, origin: m.origin }],
      });
      return root;
    };
    const photo = async (name: string): Promise<string> => {
      const file = join(dir, name);
      await writeFile(
        file,
        withExif({
          make: 'SONY',
          dateTimeOriginal: '2019:01:24 11:45:58',
          focal35: 200,
          width: 800,
          height: 600,
          lat: 29.0276,
          lon: 48.1352,
          alt: 140,
        }),
      );
      return file;
    };

    it('every layer an import adds is put in it, and the layers it had stay where they were', async () => {
      const root = await withSpace();
      await writeFile(join(dir, 'old.glb'), glb());
      await importRawFiles(root, [join(dir, 'old.glb')], deps());
      await writeFile(join(dir, 'flare.glb'), glb());
      const r = await importRawFiles(
        root,
        [await photo('a.JPG'), join(dir, 'flare.glb')],
        deps({ space: 'hall' }),
      );
      const spaces = Object.fromEntries(r.manifest.layers.map((l) => [l.id, l.space]));
      expect(spaces).toEqual({
        'mesh-old': undefined,
        'mesh-flare': 'hall',
        'photos-2019-01-24': 'hall',
      });
    });

    it('main, no space, or a space the project does not list leaves the layers outside the spaces', async () => {
      const root = await withSpace();
      let n = 0;
      for (const space of ['main', 'gone', undefined]) {
        const r = await importRawFiles(
          root,
          [await photo(`p${String(n++)}.JPG`)],
          deps(space === undefined ? {} : { space }),
        );
        expect(r.manifest.layers.every((l) => l.space === undefined)).toBe(true);
      }
    });

    it('a layer with map coordinates stays outside a space with its own frame', async () => {
      const root = await project();
      const m = await readManifestFile(root);
      await writeManifestFile(root, {
        ...m,
        spaces: [{ id: 'tank', name: 'Tank', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
      });
      // a photo without GPS and a model not placed yet follow the space on screen
      await writeFile(join(dir, 'inside.JPG'), withExif({ make: 'SONY', width: 800, height: 600 }));
      await writeFile(join(dir, 'part.glb'), glb());
      const plain = await importRawFiles(
        root,
        [join(dir, 'inside.JPG'), join(dir, 'part.glb')],
        deps({ space: 'tank' }),
      );
      expect(plain.manifest.layers.map((l) => l.space)).toEqual(['tank', 'tank']);
      // a photo placed by GPS would be read against the tank's frame: it names no space
      const placed = await importRawFiles(root, [await photo('gps.JPG')], deps({ space: 'tank' }));
      const added = placed.manifest.layers.filter(
        (l) => !plain.manifest.layers.some((x) => x.id === l.id),
      );
      expect(added).toHaveLength(1);
      expect(added[0]?.space).toBeUndefined();
    });
  });

  it('a folder of data with an export deep inside is not taken for an Inspector export', async () => {
    const root = await project();
    const survey = join(dir, 'Survey');
    await writeInspectorFixture(join(survey, 'Deep', 'Exports', 'Chamber A'));
    await mkdir(survey, { recursive: true });
    await writeFile(join(survey, 'p.jpg'), withExif({ lat: 29.0276, lon: 48.1352 }));
    const r = await importRawFiles(root, [survey], deps());
    expect(r.items.filter((i) => i.kind === 'flyability')).toEqual([]);
    // a folder holding the chambers directly is still asked about once
    const ask = await importRawFiles(root, [join(survey, 'Deep', 'Exports')], deps());
    expect(ask.items).toEqual([
      expect.objectContaining({
        file: 'Exports',
        kind: 'flyability',
        status: 'skipped',
        message: INSPECTOR_CHOOSE,
      }),
    ]);
  });

  it('imports an inspector export into a local-frame project without sending an EPSG code', async () => {
    const root = await project();
    const m = await readManifestFile(root);
    await writeManifestFile(root, { ...m, crs: { local: 'flyability' }, origin: [0, 0, 0] });
    const exp = join(dir, 'export');
    const ids = await writeInspectorFixture(exp);
    const started: Record<string, unknown>[] = [];
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: (_m, params) => {
        started.push(params);
        return Promise.resolve({ jobId: 'job-l' });
      },
    };
    const inspector = { inspections: [{ id: ids.inspectionId }] };
    const r = await importRawFiles(root, [exp], { ...deps({ jobs }), inspector });
    expect(r.items).toEqual([expect.objectContaining({ kind: 'flyability', status: 'queued' })]);
    expect(started).toHaveLength(1);
    expect('epsg' in (started[0] ?? {})).toBe(false);
  });

  it('a photo dropped on a local project says only inspector exports go there', async () => {
    const root = await project();
    const m = await readManifestFile(root);
    await writeManifestFile(root, { ...m, crs: { local: 'flyability' }, origin: [0, 0, 0] });
    const a = join(dir, 'p.jpg');
    await writeFile(a, withExif({ lat: 29.0276, lon: 48.1352 }));
    const r = await importRawFiles(root, [a], deps());
    expect(r.items[0]).toMatchObject({
      status: 'error',
      message: expect.stringContaining('Only Flyability Inspector exports') as string,
    });
  });

  it('a photo dropped on a WKT project asks for an EPSG code', async () => {
    const root = await project();
    const m = await readManifestFile(root);
    await writeManifestFile(root, { ...m, crs: { wkt: 'PROJCS["Custom grid",GEOGCS["WGS 84"]]' } });
    const a = join(dir, 'p.jpg');
    await writeFile(a, withExif({ lat: 29.0276, lon: 48.1352 }));
    const r = await importRawFiles(root, [a], deps());
    expect(r.items[0]).toMatchObject({
      status: 'error',
      message: 'Raw import needs a project CRS given as an EPSG code.',
    });
  });

  it('heights of a local project plan nothing and do not throw', async () => {
    const root = await project();
    const m = await readManifestFile(root);
    await writeManifestFile(root, { ...m, crs: { local: 'flyability' }, origin: [0, 0, 0] });
    const a = join(dir, 'p.jpg');
    await writeFile(a, withExif({ lat: 29.0276, lon: 48.1352 }));
    expect(await planRawAltitudes(root, [a], {})).toMatchObject({
      files: 0,
      absolute: 0,
      relative: 0,
      takeoff: null,
      takeoffAbsAlt: null,
    });
  });

  it('refuses an export with the pack check message and reports a cancelled one', async () => {
    const root = await project();
    const exp = join(dir, 'export');
    const ids = await writeInspectorFixture(exp);
    const jobs: PipelineJobs = {
      available: () => Promise.resolve(true),
      start: () => Promise.reject(new Error('must not start')),
    };
    const inspector = { inspections: [{ id: ids.inspectionId, space: 'Chamber X' }] };
    const old = await importRawFiles(root, [exp], {
      ...deps({ jobs }),
      inspector,
      inspectorRefusal: () => Promise.resolve('Needs 0.31.0.'),
    });
    expect(old.items).toEqual([
      expect.objectContaining({ kind: 'flyability', status: 'error', message: 'Needs 0.31.0.' }),
    ]);
    // refused before any space is made
    expect((await readManifestFile(root)).spaces ?? []).toEqual([]);
    const ac = new AbortController();
    ac.abort();
    const gone = await importRawFiles(root, [exp], {
      ...deps({ jobs }),
      inspector,
      signal: ac.signal,
    });
    expect(gone.items).toEqual([
      expect.objectContaining({ kind: 'flyability', status: 'skipped' }),
    ]);
  });
});
