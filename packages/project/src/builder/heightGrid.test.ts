import { fromWgs84, toWgs84 } from '@aio/geo';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProject } from './create';
import { updateManifestFile } from './manifestFile';
import { importRawFiles, NO_PIPELINE, type ImportDeps } from './raw';
import { removeItems } from './remove';
import { makeTiff, type FixtureTiff } from './testing';

/**
 * The heights of a DSM added as a GeoTIFF (`sources/<layer>.json` and `.png`, `aio.grid/1`).
 * `python/tests/test_dsm_import_grid.py` reads the same files with the pipelines' own reader:
 * after a change on purpose, write them again with `QUADRION_UPDATE_FIXTURES=1`.
 */
const FIXTURES = fileURLToPath(
  new URL('../../../../python/tests/fixtures/dsm_import/', import.meta.url),
);
const EPSG = 32631;
const E0 = 301000;
const N0 = 2575000;

/** The ground of every test: a plane, so its height at any place is known. */
const ground = (e: number, n: number) => 100 + 0.05 * (e - E0) - 0.03 * (n - N0);

let dir: string;
let root: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aio-grid-'));
  root = await emptyProject('Pile yard');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const emptyProject = async (name: string, epsg = EPSG) =>
  (
    await createProject(dir, {
      name,
      type: 'inspection',
      epsg,
      origin: epsg === 4326 ? [1, 23, 0] : [E0, N0, 0],
      severityTemplate: null,
    })
  ).root;

const deps: ImportDeps = {
  images: { resizeJpeg: (src, dst) => copyFile(src, dst) },
  jobs: NO_PIPELINE,
  utcOffsetMin: 0,
};
const tiff = (o: FixtureTiff) => makeTiff(o, (x) => new Uint8Array(deflateSync(x)));

/** `width` x `height` values: `at` gives the model place of a pixel's centre. */
function sampled(
  width: number,
  height: number,
  at: (col: number, row: number) => [number, number],
  store: (z: number) => number = (z) => z,
  gaps: Record<string, number> = {},
): number[] {
  return Array.from({ length: width * height }, (_, i) => {
    const col = i % width;
    const row = Math.floor(i / width);
    return gaps[`${String(col)},${String(row)}`] ?? store(ground(...at(col + 0.5, row + 0.5)));
  });
}

const FT =
  '<GDALMetadata><Item name="UNITTYPE" sample="0" role="unittype">ft</Item></GDALMetadata>';
const CM =
  '<GDALMetadata><Item name="OFFSET" sample="0" role="offset">50</Item>' +
  '<Item name="SCALE" sample="0" role="scale">0.01</Item></GDALMetadata>';

/** A 0.5 m DSM in the project CRS, north up. */
const plain = (over: Partial<FixtureTiff> = {}): FixtureTiff => ({
  width: 9,
  height: 6,
  samples: 1,
  bits: 32,
  format: 'float',
  values: sampled(9, 6, (i, j) => [E0 + i * 0.5, N0 - j * 0.5]),
  epsg: EPSG,
  pixelScale: [0.5, 0.5],
  tiepoint: [E0, N0],
  ...over,
});

const turnedAt = (i: number, j: number): [number, number] => {
  const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  return [E0 + c * i * 0.5 + s * j * 0.4, N0 + s * i * 0.5 - c * j * 0.4];
};
const [LON, LAT] = toWgs84([E0, N0, 0], EPSG);
const STEP = 0.000005;

const CASES: Record<string, FixtureTiff> = {
  feet: plain({
    values: sampled(
      9,
      6,
      (i, j) => [E0 + i * 0.5, N0 - j * 0.5],
      (z) => z / 0.3048,
      { '2,1': -9999, '8,5': -9999 },
    ),
    nodata: '-9999',
    gdalMetadata: FT,
  }),
  // whole centimetres over 50 m, the tiepoint in the middle of the first pixel
  point: plain({
    bits: 16,
    format: 'uint',
    values: sampled(
      9,
      6,
      (i, j) => [E0 + (i - 0.5) * 0.5, N0 - (j - 0.5) * 0.5],
      (z) => Math.round((z - 50) / 0.01),
      { '4,3': 0 },
    ),
    nodata: '0',
    gdalMetadata: CM,
    pixelIsPoint: true,
  }),
  // turned by 30 degrees, cells of 0.5 x 0.4 m
  turned: (() => {
    const [ox, oy] = turnedAt(0, 0);
    const [ax, ay] = turnedAt(1, 0);
    const [bx, by] = turnedAt(0, 1);
    const o: FixtureTiff = {
      ...plain({ width: 14, height: 12, nodata: '-9999' }),
      values: sampled(14, 12, turnedAt, undefined, { '6,5': -9999 }),
      transform: [ax - ox, bx - ox, 0, ox, ay - oy, by - oy, 0, oy, 0, 0, 0, 0, 0, 0, 0, 1],
    };
    delete o.pixelScale;
    delete o.tiepoint;
    return o;
  })(),
  lonlat: plain({
    width: 16,
    height: 12,
    epsg: 4326,
    pixelScale: [STEP, STEP],
    tiepoint: [LON, LAT],
    nodata: '-9999',
    values: sampled(
      16,
      12,
      (i, j) => {
        const p = fromWgs84([LON + i * STEP, LAT - j * STEP, 0], EPSG);
        return [p[0], p[1]];
      },
      undefined,
      { '7,6': -9999 },
    ),
  }),
};

interface Grid {
  x0: number;
  y1: number;
  res: number;
  width: number;
  height: number;
  scale: number;
  offset: number;
  file: string;
}
const readGrid = async (folder: string, id: string) =>
  JSON.parse(await readFile(join(folder, `${id}.json`), 'utf8')) as Grid;
const readPixels = async (folder: string, id: string) => {
  const { data, info } = await sharp(join(folder, `${id}.png`))
    .toColourspace('grey16')
    .raw({ depth: 'ushort' })
    .toBuffer({ resolveWithObject: true });
  expect(info.channels).toBe(1);
  return [...new Uint16Array(data.buffer, data.byteOffset, data.length / 2)];
};

async function add(name: string, o: FixtureTiff, into = root) {
  const file = join(dir, `${name}.tif`);
  await writeFile(file, tiff(o));
  const r = await importRawFiles(into, [file], deps);
  const [item] = r.items;
  if (!item) throw new Error('no item');
  return { ...item, sources: await readdir(join(into, 'sources')).catch(() => [] as string[]) };
}

describe('a DSM GeoTIFF added to a project', () => {
  it.each(Object.keys(CASES))(
    'keeps the heights of the "%s" file as the pipelines read them',
    async (name) => {
      const o = CASES[name];
      if (!o) throw new Error(name);
      const item = await add(name, o);
      const id = `raster-${name}`;
      expect(item).toMatchObject({ status: 'imported', layerId: id });
      expect(item.message).toMatch(/kept for volumes and surface change/);
      expect(item.sources.sort()).toEqual([`${id}.json`, `${id}.png`]);
      const made = join(root, 'sources');
      const kept = join(FIXTURES, 'sources');
      if (process.env.QUADRION_UPDATE_FIXTURES === '1') {
        await mkdir(kept, { recursive: true });
        await copyFile(join(dir, `${name}.tif`), join(FIXTURES, `${name}.tif`));
        for (const f of item.sources) await copyFile(join(made, f), join(kept, f));
      }
      expect(new Uint8Array(await readFile(join(FIXTURES, `${name}.tif`)))).toEqual(tiff(o));
      expect(await readGrid(made, id)).toEqual(await readGrid(kept, id));
      expect(await readPixels(made, id)).toEqual(await readPixels(kept, id));
    },
  );

  it('writes the grid the agreement asks for: metres, north up, its cells where the file has them', async () => {
    const o = CASES.feet;
    if (!o) throw new Error('feet');
    await add('feet', o);
    const g = await readGrid(join(root, 'sources'), 'raster-feet');
    expect(g).toEqual({
      schema: 'aio.grid/1',
      kind: 'dsm',
      file: 'raster-feet.png',
      x0: E0,
      y1: N0,
      res: 0.5,
      width: 9,
      height: 6,
      scale: 0.001,
      offset: 99,
      nodata: 0,
      epsg: EPSG,
    });
    const px = await readPixels(join(root, 'sources'), 'raster-feet');
    expect([px[1 * 9 + 2], px[5 * 9 + 8]]).toEqual([0, 0]);
    expect(px.filter((v) => v === 0)).toHaveLength(2);
    expect(g.offset + (px[3 * 9 + 4] ?? 0) * g.scale).toBeCloseTo(
      ground(E0 + 4.5 * 0.5, N0 - 3.5 * 0.5),
      3,
    );
  });

  it('keeps every pixel of a file larger than its picture', async () => {
    const width = 5000;
    await add('wide', plain({ width, height: 2, values: new Array<number>(width * 2).fill(7) }));
    expect(await readGrid(join(root, 'sources'), 'raster-wide')).toMatchObject({
      width,
      height: 2,
      res: 0.5,
    });
    expect(await readPixels(join(root, 'sources'), 'raster-wide')).toHaveLength(width * 2);
  });

  it('takes a no-data value a float cannot hold exactly, and one the file does not declare', async () => {
    const values = [10, 11, -3.40282e38, -9999, 12, 13];
    const o = plain({ width: 3, height: 2, values, nodata: '-3.40282e+38', gdalMetadata: FT });
    await add('gaps', o);
    const px = await readPixels(join(root, 'sources'), 'raster-gaps');
    expect(px.map((v) => v === 0)).toEqual([false, false, true, true, false, false]);
  });

  it.each([
    [
      'a unit that is not known',
      plain({ gdalMetadata: FT.replace('>ft<', '>fathom<') }),
      /unit.*not known.*metres or feet/,
    ],
    ['no heights', plain({ values: new Array<number>(54).fill(-9999) }), /no heights/],
    ['a CRS that is not bundled', plain({ epsg: 27700 }), /EPSG:27700.*EPSG:32631/],
  ])('says so when the heights cannot be kept: %s', async (_, o, why) => {
    // left by a layer that had this name before: never read as the new one's heights
    await mkdir(join(root, 'sources'), { recursive: true });
    await writeFile(join(root, 'sources', 'raster-bad.json'), '{}');
    const item = await add('bad', o);
    expect(item.status).toBe('imported');
    expect(item.message).toMatch(/heights were not kept/);
    expect(item.message).toMatch(/import it again/);
    expect(item.message).toMatch(why);
    expect(item.sources).toEqual([]);
  });

  it('says so when only a mask, which is not read, tells the empty cells', async () => {
    const b = tiff(plain());
    const v = new DataView(b.buffer);
    const next = 8 + 2 + v.getUint16(8, true) * 12;
    // a second directory with one tag: NewSubfileType (254) 4, a transparency mask
    const out = new Uint8Array(b.length + 18);
    out.set(b);
    const w = new DataView(out.buffer);
    w.setUint32(next, b.length, true);
    w.setUint16(b.length, 1, true);
    w.setUint16(b.length + 2, 254, true);
    w.setUint16(b.length + 4, 4, true);
    w.setUint32(b.length + 6, 1, true);
    w.setUint32(b.length + 10, 4, true);
    const file = join(dir, 'mask.tif');
    await writeFile(file, out);
    const r = await importRawFiles(root, [file], deps);
    expect(r.items[0]?.message).toMatch(/heights were not kept.*separate mask.*no-data value/);
  });

  it('says so in a project whose coordinates are degrees', async () => {
    const degrees = await emptyProject('Degrees', 4326);
    const item = await add('deg', plain(), degrees);
    expect(item.message).toMatch(/heights were not kept.*degrees/);
    expect(item.sources).toEqual([]);
  });

  it('keeps no grid for an ortho', async () => {
    const values = new Array<number>(54).fill(9);
    const item = await add('ortho', plain({ bits: 8, format: 'uint', values }));
    expect(item.message).not.toMatch(/heights/i);
    expect(item.sources).toEqual([]);
  });

  it('takes both files along when the layer is removed', async () => {
    await add('gone', plain());
    await removeItems(root, [{ layer: 'raster-gone' }]);
    expect(await readdir(join(root, 'sources')).catch(() => [])).toEqual([]);
  });

  it('files the grid under the id the layer was saved with', async () => {
    // another writer takes the id while the import runs: the import's layer gets the next one
    const file = join(dir, 'twice.tif');
    await writeFile(file, tiff(plain()));
    const r = await importRawFiles(root, [file], {
      ...deps,
      onProgress: () => {
        void updateManifestFile(root, (m) => ({
          manifest: {
            ...m,
            layers: [
              ...m.layers,
              {
                kind: 'raster',
                id: 'raster-twice',
                name: 'other',
                visible: true,
                src: { path: 'rasters/other/tiles.json' },
                role: 'ortho',
                format: 'kit-pyramid',
              },
            ],
          },
        }));
      },
    });
    expect(r.items[0]?.layerId).toBe('raster-twice-2');
    expect((await readdir(join(root, 'sources'))).sort()).toEqual([
      'raster-twice-2.json',
      'raster-twice-2.png',
    ]);
    expect((await readGrid(join(root, 'sources'), 'raster-twice-2')).file).toBe(
      'raster-twice-2.png',
    );
  });
});
