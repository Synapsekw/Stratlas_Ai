/**
 * Do two dates agree in height over the ground that did not change? The TypeScript twin of
 * `check_level` in `aio_pipelines/change/level.py` as of commit 9314e875e (same limits, same
 * states; `level.fixture.json` holds the two together). It looks at a height difference (later
 * minus earlier) over all the ground both dates cover and asks in turn:
 *
 * 1. Is there ground that did not change? Cells at zero are (`MIN_GROUND` of all cells), whatever
 *    the rest does: earthworks can raise most of a site by one amount. Unless they are only where
 *    a tilted plane or a bent surface through more of the cells crosses zero: those are surveys
 *    that lean, or bend as they do without ground control.
 * 2. Do most cells (`MIN_COMMON`) lie on one plane away from zero? Then the surveys sit at
 *    different heights (`offset`) or lean against each other (`lean`), and every volume between
 *    them would be wrong.
 * 3. Otherwise the answer is `unknown`: nothing is claimed.
 *
 * The first question uses a tight tolerance taken from the survey noise: a loose one lets a tilted
 * plane swallow unchanged ground and a thin layer beside it.
 */
import type { SurfaceHeights } from '@aio/schema';

/** What the check found; heights in metres, later minus earlier, over the ground it judged. */
export type SurfaceLevel = Pick<
  SurfaceHeights,
  'state' | 'offsetM' | 'lowM' | 'highM' | 'slopeMPer100M'
> & { share: number };

/** The largest height difference allowed over unchanged ground, metres. */
export const MAX_VERTICAL_M = 0.05;
/** Cells within this of zero may be unchanged ground. */
const NEAR_M = 0.5;
/** Cells within this of the whole difference's plane lie on it: surveys that lean are rough too. */
const ON_COMMON_M = 0.3;
/** The share of the cells that must be unchanged ground. */
const MIN_GROUND = 0.05;
/** Ground at zero is refuted by a surface that holds this share of it, and more cells besides. */
const CROSSES = 0.7;
const MORE = 1.25;
/** The share of the cells a bent surface needs. */
const MIN_BENT = 0.5;
/** The share of the cells a plane away from zero needs to be the surveys, not the earthworks. */
const MIN_COMMON = 0.4;
/** Heights that vary by less than this along the plane are an offset, not a lean. */
const MIN_LEAN_M = 0.1;
const MIN_CELLS = 17;
const SAMPLE = 20_000;
const TRIES = 300;

type Random = () => number;
/** The columns of a surface's terms (x, y, 1, then x², xy, y² for a bent one), a value per cell. */
type Terms = readonly Float64Array[];

/** A small seeded generator (mulberry32): the same surfaces always give the same answer. */
function seeded(seed: number): Random {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let v = Math.imul(s ^ (s >>> 15), 1 | s);
    v = (v + Math.imul(v ^ (v >>> 7), 61 | v)) ^ v;
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

const at = (a: ArrayLike<number>, k: number) => a[k] ?? NaN;

/** The value a share `q` (0 to 1) of the values lies under, between two values linearly. */
function quantile(values: Float64Array, q: number): number {
  const sorted = values.slice().sort();
  const pos = q * (sorted.length - 1);
  const k = Math.floor(pos);
  const lo = at(sorted, k);
  return lo + (pos - k) * ((sorted[k + 1] ?? lo) - lo);
}
const median = (values: Float64Array) => quantile(values, 0.5);

/** The survey noise of the difference: the spread between cells side by side. */
function noiseOf(dod: ArrayLike<number>, nx: number): number {
  const steps: number[] = [];
  for (let k = 1; k < dod.length; k++) {
    const d = Math.abs(at(dod, k) - at(dod, k - 1));
    if (k % nx !== 0 && Number.isFinite(d)) steps.push(d);
  }
  return steps.length > 0 ? (median(Float64Array.from(steps)) * 1.4826) / Math.SQRT2 : 0;
}

/** The heights of the surface with coefficients `p` at every cell. */
function heightsOf(a: Terms, p: readonly number[]): Float64Array {
  const out = new Float64Array(a[0]?.length ?? 0);
  a.forEach((col, j) => {
    const pj = at(p, j);
    for (let k = 0; k < out.length; k++) out[k] = at(out, k) + pj * at(col, k);
  });
  return out;
}

/** Least squares over the cells `on` (all when absent); a term the cells cannot fix is 0. */
function fit(a: Terms, z: Float64Array, on?: Uint8Array): number[] {
  const m = a.length;
  // columns to one size, so the normal equations keep their digits
  const size = a.map((col) => col.reduce((s, v) => Math.max(s, Math.abs(v)), 0) || 1);
  const g = a.map(() => new Float64Array(m + 1));
  const row = new Float64Array(m + 1);
  for (let k = 0; k < z.length; k++) {
    if (on && !on[k]) continue;
    for (let j = 0; j < m; j++) row[j] = at(a[j] ?? [], k) / at(size, j);
    row[m] = at(z, k);
    g.forEach((gi, i) => {
      for (let j = 0; j <= m; j++) gi[j] = at(gi, j) + at(row, i) * at(row, j);
    });
  }
  const scale = Math.max(...g.map((gi, i) => at(gi, i)));
  const left = new Set(a.keys());
  const solved: number[] = [];
  while (left.size > 0) {
    // the largest diagonal left (the matrix is symmetric and never negative)
    const i = [...left].reduce((x, y) => (at(g[y] ?? [], y) > at(g[x] ?? [], x) ? y : x));
    const pivot = g[i];
    if (!pivot || !(at(pivot, i) > 1e-12 * scale)) break;
    left.delete(i);
    solved.push(i);
    const by = at(pivot, i);
    for (let j = 0; j <= m; j++) pivot[j] = at(pivot, j) / by;
    g.forEach((gr, r) => {
      const f = at(gr, i);
      if (r !== i && f !== 0) for (let j = 0; j <= m; j++) gr[j] = at(gr, j) - f * at(pivot, j);
    });
  }
  const p = a.map(() => 0);
  for (const i of solved) p[i] = at(g[i] ?? [], m) / at(size, i);
  return p;
}

/** The cells within `tol` of the surface `along`. */
function within(z: Float64Array, along: Float64Array, tol: number): Uint8Array {
  return Uint8Array.from(z, (v, k) => (Math.abs(v - at(along, k)) < tol ? 1 : 0));
}
const count = (on: Uint8Array) => on.reduce((s, v) => s + v, 0);

/** Least squares again and again on the cells within each tolerance of the surface before. */
function refit(a: Terms, z: Float64Array, start: number[], tols: readonly number[]) {
  let p = start;
  for (const tol of tols) {
    const on = within(z, heightsOf(a, p), tol);
    if (count(on) < a.length) return null;
    p = fit(a, z, on);
  }
  return p;
}

/** The plane most of the cells lie on (RANSAC, then least squares on its cells). */
function planeOf(a: Terms, z: Float64Array, tol: number, random: Random): number[] | null {
  const [x, y] = a;
  const n = z.length;
  if (!x || !y || n < MIN_CELLS) return null;
  let best = 0;
  let plane: number[] | null = null;
  for (let t = 0; t < TRIES; t++) {
    const i = Math.floor(random() * n);
    const j = Math.floor(random() * n);
    const k = Math.floor(random() * n);
    const [x1, y1, z1] = [at(x, j) - at(x, i), at(y, j) - at(y, i), at(z, j) - at(z, i)];
    const [x2, y2, z2] = [at(x, k) - at(x, i), at(y, k) - at(y, i), at(z, k) - at(z, i)];
    const det = x1 * y2 - x2 * y1;
    // three cells on one line
    if (Math.abs(det) < 1e-12) continue;
    const p = (z1 * y2 - z2 * y1) / det;
    const q = (x1 * z2 - x2 * z1) / det;
    const h = at(z, i) - p * at(x, i) - q * at(y, i);
    let on = 0;
    for (let c = 0; c < n; c++)
      // read directly: the one loop that runs for every try and cell
      if (Math.abs((z[c] ?? 0) - (p * (x[c] ?? 0) + q * (y[c] ?? 0) + h)) < tol) on++;
    if (on > best) {
      best = on;
      plane = [p, q, h];
    }
  }
  return plane && refit(a, z, plane, new Array<number>(8).fill(tol));
}

/** The quadratic surface most of the cells lie on, when it holds `MIN_BENT` of them. */
function bentOf(a: Terms, z: Float64Array, tol: number): Float64Array | null {
  const [x, y] = a;
  if (!x || !y) return null;
  const q = [...a, x.map((v) => v * v), x.map((v, k) => v * at(y, k)), y.map((v) => v * v)];
  const first = fit(q, z);
  const rough = heightsOf(q, first);
  const wide = Math.max(tol, 3 * median(z.map((v, k) => Math.abs(v - at(rough, k)))));
  const tols = Array.from({ length: 12 }, (_, k) => wide * (tol / wide) ** (k / 11));
  const p = refit(q, z, first, tols);
  if (!p) return null;
  const along = heightsOf(q, p);
  return count(within(z, along, tol)) / z.length >= MIN_BENT ? along : null;
}

/** What the surface `along` says of the two dates, where the cells lie on it (never beyond). */
function judge(
  along: Float64Array,
  z: Float64Array,
  on: Uint8Array,
  plane: readonly number[] | null,
): SurfaceLevel {
  const s = along.filter((_, k) => on[k] === 1);
  const lowM = quantile(s, 0.05);
  const highM = quantile(s, 0.95);
  const state =
    median(s.map(Math.abs)) <= MAX_VERTICAL_M
      ? 'level'
      : highM - lowM < MIN_LEAN_M
        ? 'offset'
        : plane
          ? 'lean'
          : 'bent';
  return {
    state,
    offsetM: median(z.filter((_, k) => on[k] === 1)),
    lowM,
    highM,
    ...(plane ? { slopeMPer100M: Math.hypot(at(plane, 0), at(plane, 1)) } : {}),
    share: s.length / z.length,
  };
}

/** The cells at zero, within the limit: at the height where the most of them lie. */
function groundOf(z: Float64Array, tight: number): Uint8Array {
  const cells = (h: number) => z.reduce((n, v) => n + (Math.abs(v - h) < tight ? 1 : 0), 0);
  let h = 0;
  let most = -1;
  for (let k = 0; k <= 10; k++) {
    const height = ((k - 5) / 5) * MAX_VERTICAL_M;
    const n = cells(height);
    if (n > most) {
      most = n;
      h = height;
    }
  }
  // more cells just beyond the limit: these are the edge of ground that sits higher or lower
  if (Math.abs(h) > 0.9 * MAX_VERTICAL_M && cells(1.8 * h) > 1.1 * most)
    return new Uint8Array(z.length);
  return Uint8Array.from(z, (v) => (Math.abs(v - h) < tight ? 1 : 0));
}

/** `SAMPLE` of the indices, each at most once (all of them when there are no more). */
function sampled(index: Int32Array, random: Random): Int32Array {
  if (index.length <= SAMPLE) return index;
  for (let k = 0; k < SAMPLE; k++) {
    const j = k + Math.floor(random() * (index.length - k));
    const v = at(index, k);
    index[k] = at(index, j);
    index[j] = v;
  }
  return index.slice(0, SAMPLE);
}

/**
 * Compare the heights of two dates from their difference `dod` (later minus earlier, NaN: no data)
 * on square cells of `cellM`, row by row, `nx` cells a row.
 */
export function checkLevel(dod: ArrayLike<number>, nx: number, cellM: number): SurfaceLevel {
  const valid: number[] = [];
  for (let k = 0; k < dod.length; k++) if (Number.isFinite(dod[k])) valid.push(k);
  if (valid.length < MIN_CELLS) return { state: 'unknown', share: 0 };
  const random = seeded(0);
  const index = sampled(Int32Array.from(valid), random);
  const n = index.length;
  let mc = 0;
  let mr = 0;
  for (const k of index) {
    mc += (k % nx) / n;
    mr += Math.floor(k / nx) / n;
  }
  const z = Float64Array.from(index, (k) => at(dod, k));
  // hundreds of metres from the middle, so the slope comes out per 100 m
  const a = [
    Float64Array.from(index, (k) => (((k % nx) - mc) * cellM) / 100),
    Float64Array.from(index, (k) => ((Math.floor(k / nx) - mr) * cellM) / 100),
    new Float64Array(n).fill(1),
  ];
  const tight = Math.min(0.15, Math.max(0.04, 1.5 * noiseOf(dod, nx)));
  const ground = groundOf(z, tight);
  const grounded = count(ground);

  // the surfaces that could cross zero there, each with the cells on it
  const isNear = (_: number, k: number) => Math.abs(at(z, k)) < NEAR_M;
  const refuted: SurfaceLevel[] = [];
  const consider = (along: Float64Array, plane: number[] | null) => {
    const on = within(z, along, tight);
    const crossed = ground.reduce((s, v, k) => s + (v && on[k] ? 1 : 0), 0);
    if (grounded === 0 || crossed < CROSSES * grounded || count(on) < MORE * grounded) return;
    const found = judge(along, z, on, plane);
    if (found.state !== 'level') refuted.push(found);
  };
  for (const plane of [
    planeOf(a, z, tight, random),
    planeOf(
      a.map((col) => col.filter(isNear)),
      z.filter(isNear),
      tight,
      random,
    ),
  ])
    if (plane) consider(heightsOf(a, plane), plane);
  const bent = bentOf(a, z, tight);
  if (bent) consider(bent, null);
  if (grounded / n >= MIN_GROUND && refuted.length === 0)
    return {
      state: 'level',
      offsetM: median(z.filter((_, k) => ground[k] === 1)),
      lowM: 0,
      highM: 0,
      slopeMPer100M: 0,
      share: grounded / n,
    };

  // a plane that explains nearly as much as the bend says it more simply
  const weight = (f: SurfaceLevel) => f.share * (f.state === 'bent' ? 0.9 : 1);
  const best = refuted.reduce<SurfaceLevel | null>(
    (x, f) => (x && weight(x) >= weight(f) ? x : f),
    null,
  );
  if (best?.state === 'bent') return best;
  const plane = planeOf(a, z, ON_COMMON_M, random);
  if (plane) {
    const along = heightsOf(a, plane);
    const on = within(z, along, ON_COMMON_M);
    if (count(on) / n >= MIN_COMMON) {
      const found = judge(along, z, on, plane);
      if (found.state !== 'level') return found;
    }
  }
  return best ?? { state: 'unknown', share: 0 };
}
