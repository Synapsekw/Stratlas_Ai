import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTiff } from './testing';
import { readTiffHeaderFile } from './tiffFile';
import {
  decodeTiff,
  epsgFromPrj,
  parseWorldFile,
  rasterToRgba,
  readTiffGeo,
  readTiffHeader,
  tiffCorners,
} from './tiff';

const deflate = (b: Uint8Array) => new Uint8Array(deflateSync(b));

const rgb = (w: number, h: number) =>
  Array.from({ length: w * h * 3 }, (_, i) => (i * 37 + Math.floor(i / 3) * 11) % 256);

describe('decodeTiff', () => {
  for (const [name, compression, predictor] of [
    ['uncompressed', 1, 1],
    ['LZW with predictor', 5, 2],
    ['Deflate', 8, 1],
  ] as const) {
    it(`reads an ${name} RGB GeoTIFF in several strips`, () => {
      const values = rgb(7, 5);
      const t = decodeTiff(
        makeTiff(
          {
            width: 7,
            height: 5,
            samples: 3,
            bits: 8,
            values,
            compression,
            predictor,
            rowsPerStrip: 2,
            epsg: 32639,
            pixelScale: [0.5, 0.5],
            tiepoint: [221000, 3214500],
          },
          deflate,
        ),
      );
      expect([t.width, t.height, t.samples, t.bits]).toEqual([7, 5, 3, 8]);
      expect([...t.data]).toEqual(values);
      expect(t.geo.epsg).toBe(32639);
    });
  }

  for (const [name, o] of [
    ['with the floating point predictor', { predictor: 3, samples: 1 }],
    ['with the floating point predictor and two bands', { predictor: 3, samples: 2 }],
    ['with a plane per band', { planar: true, samples: 3 }],
    ['with a plane per band and the predictor', { planar: true, predictor: 3, samples: 2 }],
  ] as const) {
    it(`reads float heights ${name}`, () => {
      const values = Array.from({ length: 7 * 5 * o.samples }, (_, i) =>
        Math.fround(51.5 + i * 0.137 - (i % 5) * 20),
      );
      const file = { width: 7, height: 5, bits: 32, format: 'float', values, ...o } as const;
      const t = decodeTiff(makeTiff({ ...file, compression: 8, rowsPerStrip: 2 }, deflate));
      expect([...t.data]).toEqual(values);
    });
  }

  it('reads a float DSM with its no-data value', () => {
    const t = decodeTiff(
      makeTiff(
        {
          width: 2,
          height: 2,
          samples: 1,
          bits: 32,
          format: 'float',
          values: [1.5, 2.5, -9999, 4],
          nodata: '-9999',
        },
        deflate,
      ),
    );
    expect(t.format).toBe('float');
    expect([...t.data]).toEqual([1.5, 2.5, -9999, 4]);
    expect(t.nodata).toBe(-9999);
  });

  it('reports the size without decoding', () => {
    const b = makeTiff(
      { width: 3, height: 2, samples: 1, bits: 16, values: [1, 2, 3, 4, 5, 6] },
      deflate,
    );
    expect(readTiffHeader(b)).toMatchObject({ width: 3, height: 2, bits: 16, bigTiff: false });
    expect([...decodeTiff(b).data]).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('rejects files that are not TIFF', () => {
    expect(() => decodeTiff(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(/TIFF/);
  });
});

describe('georeference', () => {
  it('reads the placement without decoding the strips', () => {
    const b = makeTiff(
      {
        width: 200,
        height: 120,
        samples: 3,
        bits: 8,
        values: new Array<number>(200 * 120 * 3).fill(90),
        epsg: 32639,
        pixelScale: [0.5, 0.5],
        tiepoint: [1000, 2000],
      },
      deflate,
    );
    const head = b.subarray(0, 1024);
    expect(readTiffGeo(head)).toEqual({ width: 200, height: 120, geo: decodeTiff(b).geo });
  });

  it('gives the outer corners from the tiepoint and pixel size', () => {
    const c = tiffCorners({
      width: 100,
      height: 50,
      geo: { pixelScale: [0.5, 0.5], tiepoint: [0, 0, 1000, 2000], pixelIsPoint: false },
    });
    expect(c).toEqual({ tl: [1000, 2000], tr: [1050, 2000], bl: [1000, 1975] });
  });

  it('puts the first pixel around the tiepoint of a point raster, not beside it', () => {
    const c = tiffCorners({
      width: 100,
      height: 50,
      geo: { pixelScale: [0.5, 0.5], tiepoint: [0, 0, 1000, 2000], pixelIsPoint: true },
    });
    expect(c).toEqual({ tl: [999.75, 2000.25], tr: [1049.75, 2000.25], bl: [999.75, 1975.25] });
    const turned = tiffCorners({
      width: 100,
      height: 50,
      geo: {
        transform: [0.5, 0, 0, 1000, 0, -0.5, 0, 2000, 0, 0, 0, 0, 0, 0, 0, 1],
        pixelIsPoint: true,
      },
    });
    expect(turned).toEqual(c);
  });

  it('reads a world file (centre of the first pixel) the same way', () => {
    const wf = parseWorldFile('0.5\n0\n0\n-0.5\n1000.25\n1999.75\n');
    const c = tiffCorners({ width: 100, height: 50, geo: { pixelIsPoint: false } }, wf);
    expect(c.tl).toEqual([1000, 2000]);
    expect(c.bl).toEqual([1000, 1975]);
  });

  it('finds the EPSG code of a .prj', () => {
    expect(
      epsgFromPrj(
        'PROJCS["WGS 84 / UTM zone 39N",GEOGCS["WGS 84",AUTHORITY["EPSG","4326"]],AUTHORITY["EPSG","32639"]]',
      ),
    ).toBe(32639);
    expect(epsgFromPrj('PROJCS["WGS_1984_UTM_Zone_39N",GEOGCS["GCS_WGS_1984"]]')).toBe(32639);
  });

  it('takes the plan grid of a compound .prj, not its vertical datum', () => {
    expect(
      epsgFromPrj(
        'COMPD_CS["WGS 84 / UTM zone 39N + EGM96 height",' +
          'PROJCS["WGS 84 / UTM zone 39N",GEOGCS["WGS 84",AUTHORITY["EPSG","4326"]],' +
          'AUTHORITY["EPSG","32639"]],' +
          'VERT_CS["EGM96 height",VERT_DATUM["EGM96 geoid",2005],AUTHORITY["EPSG","5773"]]]',
      ),
    ).toBe(32639);
  });
});

describe('rasterToRgba', () => {
  it('downsamples an ortho and keeps no-data transparent', () => {
    const t = decodeTiff(
      makeTiff({ width: 4, height: 2, samples: 3, bits: 8, values: rgb(4, 2) }, deflate),
    );
    const img = rasterToRgba(t, 'ortho', 2);
    expect([img.width, img.height]).toEqual([2, 1]);
    expect(img.data[3]).toBe(255);
  });

  it('shades a DSM and reports its height range', () => {
    const t = decodeTiff(
      makeTiff(
        {
          width: 3,
          height: 3,
          samples: 1,
          bits: 32,
          format: 'float',
          values: [10, 11, 12, 10, 11, 12, -9999, 11, 12],
          nodata: '-9999',
          pixelScale: [1, 1],
        },
        deflate,
      ),
    );
    const img = rasterToRgba(t, 'dsm');
    expect(img.range).toEqual([10, 12]);
    expect(img.data[6 * 4 + 3]).toBe(0);
    expect(img.data[3]).toBe(255);
  });

  it('reports the height range in metres for heights stored as scaled numbers or in feet', () => {
    const range = (values: number[], items: string) =>
      rasterToRgba(
        decodeTiff(
          makeTiff(
            {
              width: 3,
              height: 1,
              samples: 1,
              bits: 16,
              values,
              nodata: '0',
              gdalMetadata: `<GDALMetadata>\n${items}\n</GDALMetadata>`,
              pixelScale: [1, 1],
            },
            deflate,
          ),
        ),
        'dsm',
      ).range?.map((v) => Math.round(v * 1e4) / 1e4);
    const item = (role: string, v: string) =>
      `  <Item name="${role.toUpperCase()}" sample="0" role="${role}">${v}</Item>`;
    expect(range([0, 1000, 1200], `${item('offset', '100')}\n${item('scale', '0.01')}`)).toEqual([
      110, 112,
    ]);
    expect(range([0, 100, 200], item('unittype', 'ft'))).toEqual([30.48, 60.96]);
    expect(range([0, 100, 200], item('unittype', 'U.S.  survey foot'))).toEqual([30.4801, 60.9601]);
    // a unit that is not known gives no figure in metres
    expect(range([0, 100, 200], item('unittype', 'fathom'))).toBeUndefined();
  });
});

describe('the unit of the heights in the GeoTIFF keys', () => {
  const heights = (verticalUnit: number, gdalMetadata?: string) =>
    decodeTiff(
      makeTiff(
        {
          width: 1,
          height: 1,
          samples: 1,
          bits: 32,
          format: 'float',
          values: [100],
          epsg: 32631,
          verticalUnit,
          ...(gdalMetadata ? { gdalMetadata } : {}),
        },
        deflate,
      ),
    ).heights;

  it('is used when the band names none', () => {
    expect(heights(9001)).toBeUndefined();
    expect(heights(9002)).toEqual({ scale: 1, offset: 0, unitM: 0.3048 });
    expect(heights(9003)).toEqual({ scale: 1, offset: 0, unitM: 1200 / 3937 });
    expect(heights(9014)).toEqual({ scale: 1, offset: 0, unitM: null });
  });

  it('gives way to the unit of the band', () => {
    const m =
      '<GDALMetadata><Item name="UNITTYPE" sample="0" role="unittype">m</Item></GDALMetadata>';
    expect(heights(9002, m)).toBeUndefined();
  });
});

describe('the header of a TIFF file, wherever its directory lies', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'aio-tiff-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  // 200 x 120 colour pixels: 72 000 bytes of image, more than the 64 KB read from the start
  const sheet = (directoryLast: boolean) =>
    makeTiff(
      {
        width: 200,
        height: 120,
        samples: 3,
        bits: 8,
        values: new Array<number>(200 * 120 * 3).fill(90),
        directoryLast,
      },
      deflateSync,
    );

  it('reads a directory written after the image data, as libtiff writes it', async () => {
    const bytes = sheet(true);
    // the directory really is past what the old read looked at
    expect(new DataView(bytes.buffer).getUint32(4, true)).toBeGreaterThan(64 * 1024);
    expect(() => readTiffHeader(bytes.subarray(0, 64 * 1024))).toThrow(RangeError);
    const file = join(dir, 'last.tif');
    await writeFile(file, bytes);
    expect(await readTiffHeaderFile(file)).toEqual({
      width: 200,
      height: 120,
      samples: 3,
      bits: 8,
      compression: 1,
      bigTiff: false,
    });
    // and the whole file decodes as before
    expect(decodeTiff(bytes)).toMatchObject({ width: 200, height: 120, samples: 3 });
  });

  it('answers what the reader of the file start answers when the directory is there', async () => {
    const bytes = sheet(false);
    const file = join(dir, 'first.tif');
    await writeFile(file, bytes);
    expect(await readTiffHeaderFile(file)).toEqual(readTiffHeader(bytes.subarray(0, 64 * 1024)));
  });

  it('says so when the file is no TIFF, or is cut before its directory', async () => {
    const text = join(dir, 'notes.tif');
    await writeFile(text, 'not a tiff at all');
    await expect(readTiffHeaderFile(text)).rejects.toThrow('Not a TIFF file.');
    const cut = join(dir, 'cut.tif');
    await writeFile(cut, sheet(true).subarray(0, 70_000));
    await expect(readTiffHeaderFile(cut)).rejects.toThrow('cut short');
  });
});

describe('decompression limits', () => {
  it('refuses a strip that unpacks far beyond its size', () => {
    const bomb = () => new Uint8Array(deflateSync(Buffer.alloc(32 << 20)));
    const t = makeTiff(
      { width: 2, height: 2, samples: 3, bits: 8, values: rgb(2, 2), compression: 8 },
      bomb,
    );
    expect(() => decodeTiff(t)).toThrow(/unpacks to more than/);
  });
});
