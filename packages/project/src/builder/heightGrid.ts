import { fromWgs84, toWgs84 } from '@aio/geo';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createDeflate } from 'node:zlib';
import { heightReader, type TiffCorners, type TiffImage } from './tiff';

/**
 * The heights of a DSM added as a GeoTIFF, kept beside its picture so that it can be measured:
 * `sources/<layer id>.json` and `.png`, the `aio.grid/1` pair `change/sources.py` (`grid_source`)
 * reads. H = offset + value * scale in metres, value 0 is no data; north up, square cells, project
 * CRS, `x0` and `y1` the outer corner of the first cell. The encoding is the one of
 * `write_height_grid` (`photo/surface.py`), at the full size of the file: volumes depend on it.
 */
export interface HeightGrid {
  x0: number;
  y1: number;
  /** Cell size in metres. */
  res: number;
  width: number;
  height: number;
  /** One step of the stored heights, in metres. */
  scale: number;
  /** The file's own cells were not north up, square and in the project CRS. */
  resampled: boolean;
}

export type HeightGridResult = { ok: true; grid: HeightGrid } | { ok: false; reason: string };

const SOURCES = 'sources';
/** Cells of a resampled grid: a turned 12,000 x 12,000 file needs up to twice its own. */
const MAX_CELLS = 300_000_000;
/** How far a cell of a file read as it is may lie from its place, in cells. */
const STRAIGHT = 0.01;
/** Another CRS is computed exactly at every so many cells, and straight in between. */
const LATTICE = 64;
/** PNG bytes handed to the compressor at a time. */
const BATCH_BYTES = 4 * 1024 * 1024;

const files = (root: string, id: string) => ({
  json: join(root, SOURCES, `${id}.json`),
  png: join(root, SOURCES, `${id}.png`),
});

/** Forget the height grid of a layer id (none is fine). */
export async function removeHeightGrid(root: string, id: string): Promise<void> {
  const f = files(root, id);
  await rm(f.json, { force: true });
  await rm(f.png, { force: true });
}

/** Give the height grid of a layer to the id it was saved with (none is fine). */
export async function renameHeightGrid(root: string, from: string, to: string): Promise<void> {
  const a = files(root, from);
  const b = files(root, to);
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(await readFile(a.json, 'utf8')) as Record<string, unknown>;
  } catch (e) {
    if ((e as { code?: unknown }).code === 'ENOENT') return;
    throw e;
  }
  await rename(a.png, b.png);
  await writeFile(b.json, `${JSON.stringify({ ...doc, file: `${to}.png` }, null, 1)}\n`);
  await rm(a.json, { force: true });
}

type Point = [number, number];

/** Fills `out` with the heights (metres, NaN for none) of a row, north to south. */
type RowReader = (row: number, out: Float64Array) => void;

interface Layout {
  x0: number;
  y1: number;
  res: number;
  width: number;
  height: number;
  row: RowReader;
  resampled: boolean;
}

/** Without the noise of the arithmetic: a 0.05 m cell reads 0.05. */
const digits = (v: number, n: number) => Number(v.toPrecision(n));

function layoutOf(
  t: TiffImage,
  c: TiffCorners,
  heightAt: (i: number) => number,
  src: number,
  epsg: number,
): Layout | { reason: string } {
  const { width: w, height: h } = t;
  // one pixel to the right and one down, in the file's own coordinates
  const a: Point = [(c.tr[0] - c.tl[0]) / w, (c.tr[1] - c.tl[1]) / w];
  const b: Point = [(c.bl[0] - c.tl[0]) / h, (c.bl[1] - c.tl[1]) / h];
  const det = a[0] * b[1] - b[0] * a[1];
  if (!Number.isFinite(det) || det === 0)
    return { reason: 'its cells have no size. Export it again from the software that made it' };
  const same = src === epsg;
  const size = a[0];
  const drift =
    Math.max(Math.abs(a[1]) * w, Math.abs(b[0]) * h, Math.abs(size + b[1]) * Math.max(w, h)) / size;
  if (same && size > 0 && drift < STRAIGHT)
    return {
      x0: c.tl[0],
      y1: c.tl[1],
      res: digits(size, 12),
      width: w,
      height: h,
      resampled: false,
      row: (y, out) => {
        for (let x = 0; x < w; x++) out[x] = heightAt(y * w + x);
      },
    };

  const place = (i: number, j: number): Point => {
    const p: Point = [c.tl[0] + a[0] * i + b[0] * j, c.tl[1] + a[1] * i + b[1] * j];
    if (same) return p;
    const q = fromWgs84(toWgs84([p[0], p[1], 0], src), epsg);
    return [q[0], q[1]];
  };
  /** Where a place in the project CRS is in the file: columns and rows from its outer corner. */
  const pixel = (e: number, n: number): Point => {
    let [x, y] = [e, n];
    if (!same) {
      const q = fromWgs84(toWgs84([e, n, 0], epsg), src);
      [x, y] = [q[0], q[1]];
    }
    const [dx, dy] = [x - c.tl[0], y - c.tl[1]];
    return [(dx * b[1] - dy * b[0]) / det, (dy * a[0] - dx * a[1]) / det];
  };
  const apart = (p: Point, q: Point) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  const mid = place(w / 2, h / 2);
  const res = digits(
    Math.min(apart(mid, place(w / 2 + 1, h / 2)), apart(mid, place(w / 2, h / 2 + 1))),
    same ? 12 : 6,
  );
  // the box around the edges, which are curved when the file is in another CRS
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let k = 0; k <= 32; k++) {
    const [i, j] = [(w * k) / 32, (h * k) / 32];
    for (const [e, n] of [place(i, 0), place(i, h), place(0, j), place(w, j)]) {
      x0 = Math.min(x0, e);
      x1 = Math.max(x1, e);
      y0 = Math.min(y0, n);
      y1 = Math.max(y1, n);
    }
  }
  const width = Math.max(1, Math.ceil((x1 - x0) / res - 1e-6));
  const height = Math.max(1, Math.ceil((y1 - y0) / res - 1e-6));
  if (!Number.isFinite(width * height) || !(res > 0))
    return { reason: `it could not be placed in EPSG:${String(epsg)}. Export it in that CRS` };
  if (width * height > MAX_CELLS)
    return {
      reason:
        'turned north up with square cells it would be too large. ' +
        `Export it north up with square cells in EPSG:${String(epsg)}`,
    };

  /** Bilinear between the pixels that have a height; none where the pixel it lies in has none. */
  const sample = (u: number, v: number): number => {
    const [i, j] = [Math.floor(u), Math.floor(v)];
    if (i < 0 || j < 0 || i >= w || j >= h) return NaN;
    if (Number.isNaN(heightAt(j * w + i))) return NaN;
    const [i0, j0] = [Math.floor(u - 0.5), Math.floor(v - 0.5)];
    const [fu, fv] = [u - 0.5 - i0, v - 0.5 - j0];
    let sum = 0;
    let weight = 0;
    for (let q = 0; q < 2; q++) {
      const y = j0 + q;
      if (y < 0 || y >= h) continue;
      for (let p = 0; p < 2; p++) {
        const x = i0 + p;
        if (x < 0 || x >= w) continue;
        const z = heightAt(y * w + x);
        if (Number.isNaN(z)) continue;
        const k = (p ? fu : 1 - fu) * (q ? fv : 1 - fv);
        sum += z * k;
        weight += k;
      }
    }
    return weight > 0 ? sum / weight : NaN;
  };

  const nodes = Math.ceil(width / LATTICE) + 1;
  /** Columns and rows of the file at the lattice nodes of one line of cell centres. */
  const latticeLine = (row: number) => {
    const out = new Float64Array(nodes * 2);
    for (let k = 0; k < nodes; k++) {
      const p = pixel(x0 + (k * LATTICE + 0.5) * res, y1 - (row + 0.5) * res);
      out[k * 2] = p[0];
      out[k * 2 + 1] = p[1];
    }
    return out;
  };
  let block = -1;
  let top = new Float64Array(0);
  let bottom = top;
  const row: RowReader = (y, out) => {
    const at = Math.floor(y / LATTICE);
    if (at !== block) {
      top = at === block + 1 && block >= 0 ? bottom : latticeLine(at * LATTICE);
      bottom = latticeLine((at + 1) * LATTICE);
      block = at;
    }
    const fy = y / LATTICE - at;
    const node = (k: number) => (top[k] ?? NaN) * (1 - fy) + (bottom[k] ?? NaN) * fy;
    for (let k = 0; k + 1 < nodes; k++) {
      const [u0, v0, u1, v1] = [node(k * 2), node(k * 2 + 1), node(k * 2 + 2), node(k * 2 + 3)];
      const end = Math.min(LATTICE, width - k * LATTICE);
      for (let i = 0; i < end; i++) {
        const f = i / LATTICE;
        out[k * LATTICE + i] = sample(u0 + (u1 - u0) * f, v0 + (v1 - v0) * f);
      }
    }
  };
  return { x0, y1, res, width, height, row, resampled: true };
}

function chunk(type: string, body: Uint8Array): Uint8Array[] {
  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint32(0, body.length);
  for (let i = 0; i < 4; i++) head[4 + i] = type.charCodeAt(i);
  const tail = new Uint8Array(4);
  new DataView(tail.buffer).setUint32(0, crc32(body, crc32(head.subarray(4))));
  return [head, body, tail];
}

/** A 16-bit grey PNG written as it is made: the image is never held in memory whole. */
async function writeGreyPng(
  file: string,
  width: number,
  height: number,
  fill: (row: number, out: Uint16Array) => void,
): Promise<void> {
  const stride = width * 2;
  const perBatch = Math.max(1, Math.floor(BATCH_BYTES / (stride + 1)));
  function* rows(): Generator<Uint8Array> {
    const values = new Uint16Array(width);
    let above = new Uint8Array(stride);
    let line = new Uint8Array(stride);
    for (let y = 0; y < height; y += perBatch) {
      const n = Math.min(perBatch, height - y);
      const out = new Uint8Array(n * (stride + 1));
      for (let r = 0; r < n; r++) {
        fill(y + r, values);
        const at = r * (stride + 1);
        out[at] = 2; // filter "up": neighbouring heights differ little
        for (let x = 0; x < width; x++) {
          const v = values[x] ?? 0;
          line[x * 2] = v >> 8;
          line[x * 2 + 1] = v & 0xff;
        }
        for (let i = 0; i < stride; i++) out[at + 1 + i] = (line[i] ?? 0) - (above[i] ?? 0);
        [above, line] = [line, above];
      }
      yield out;
    }
  }
  const head = new Uint8Array(13);
  const v = new DataView(head.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  head[8] = 16; // bits; colour type 0 is grey
  await pipeline(
    Readable.from(rows(), { objectMode: true, highWaterMark: 1 }),
    createDeflate({ level: 6, chunkSize: 1024 * 1024 }),
    async function* (parts: AsyncIterable<Uint8Array>) {
      yield Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
      yield* chunk('IHDR', head);
      for await (const p of parts) yield* chunk('IDAT', p);
      yield* chunk('IEND', new Uint8Array(0));
    },
    createWriteStream(file),
  );
}

/**
 * Write the height grid of layer `id` from a decoded DSM whose corners `c` are in `src`, or say
 * why its heights cannot be kept (then no grid is left under that id, an older one included).
 */
export async function writeHeightGrid(
  root: string,
  id: string,
  t: TiffImage,
  c: TiffCorners,
  src: number,
  epsg: number,
): Promise<HeightGridResult> {
  await removeHeightGrid(root, id);
  if (epsg === 4326)
    return {
      ok: false,
      reason:
        'the coordinates of this project are in degrees, not metres. ' +
        'Make a project in a UTM zone',
    };
  const enc = t.heights;
  if (enc?.unitM === null)
    return {
      ok: false,
      reason: 'the unit of its heights is not known. Export it in metres or feet',
    };
  if (enc && !(Number.isFinite(enc.scale) && enc.scale !== 0 && Number.isFinite(enc.offset)))
    return {
      ok: false,
      reason: 'the scale or offset of its heights cannot be used. Export it in plain metres',
    };
  if (t.masked)
    return {
      ok: false,
      reason:
        'its empty cells are marked by a separate mask, which cannot be read here. ' +
        'Export it with a no-data value',
    };
  const heightAt = heightReader(t);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < t.width * t.height; i++) {
    const z = heightAt(i);
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  }
  if (lo > hi) return { ok: false, reason: 'it holds no heights. Export it again with heights' };
  const g = layoutOf(t, c, heightAt, src, epsg);
  if ('reason' in g) return { ok: false, reason: g.reason };

  // as `write_height_grid`: whole millimetres a step, 0 kept for no data
  const offset = Math.floor(lo - 1);
  const scale = Math.max(1, Math.ceil(((hi - offset) / 65000) * 1000)) / 1000;
  const f = files(root, id);
  const heights = new Float64Array(g.width);
  try {
    await mkdir(join(root, SOURCES), { recursive: true });
    await writeGreyPng(f.png, g.width, g.height, (y, out) => {
      g.row(y, heights);
      for (let x = 0; x < g.width; x++) {
        const z = heights[x] ?? NaN;
        out[x] = Number.isNaN(z)
          ? 0
          : Math.min(65535, Math.max(1, Math.round((z - offset) / scale)));
      }
    });
    const doc = {
      schema: 'aio.grid/1',
      kind: 'dsm',
      file: `${id}.png`,
      x0: g.x0,
      y1: g.y1,
      res: g.res,
      width: g.width,
      height: g.height,
      scale,
      offset,
      nodata: 0,
      epsg,
    };
    await writeFile(f.json, `${JSON.stringify(doc, null, 1)}\n`);
  } catch (e) {
    await removeHeightGrid(root, id).catch(() => undefined);
    throw e;
  }
  const { x0, y1, res, width, height, resampled } = g;
  return { ok: true, grid: { x0, y1, res, width, height, scale, resampled } };
}
