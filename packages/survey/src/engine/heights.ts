/**
 * Whether the two surveys of a comparison agree in height (`checkLevel`), once per pair of prepared
 * surfaces and never per measurement. The difference is taken over all the ground both dates
 * cover, on a coarse grid read from the surfaces' display pyramids: a few tiles a side however
 * large the site is. The cells are read where the prepared surfaces sit, so a corrected date is
 * compared as it is measured, and its line-up is part of what an answer is kept for.
 *
 * The answer goes on the result (`ComparisonResult.heights`). It never changes a volume and never
 * refuses one, and it is not an input of the fingerprint.
 */
import type { ComparisonItem, ComparisonResult, SurfaceHeights } from '@aio/schema';
import type { ResolvedSurface } from './compare';
import { canonical, type Json } from './fingerprint';
import { checkLevel } from './level';
import { sampleCells, type GridSurface } from './tiles';

/** The most cells the difference is taken on (`checkLevel` looks at 20,000 at most). */
const MAX_CELLS = 16_000;
/** Answers kept. */
const KEEP = 200;

type Grid = Extract<ResolvedSurface, { kind: 'grid' }>;

/** What a prepared surface needs to be looked at as a whole. */
export interface Overview {
  /** Names the surface and where its cells sit (its fingerprint and prepared line-up). */
  key: string;
  /** West, south, east and north edges of its data, project CRS metres. */
  bounds: readonly [number, number, number, number];
  /** The surface at the coarsest cells no larger than `cellM`. */
  at(cellM: number): GridSurface;
}

const SURVEY_KINDS: readonly string[] = ['survey', 'current', 'previous'];

/** True when both sides are surveys: the figure is the difference of two dates' heights. */
export const betweenSurveys = (item: Pick<ComparisonItem, 'from' | 'to'>): boolean =>
  SURVEY_KINDS.includes(item.from.kind) && SURVEY_KINDS.includes(item.to.kind);

/** A figure between two surveys whose heights were never compared (saved before the check). */
export const heightsMissing = (
  item: Pick<ComparisonItem, 'from' | 'to'>,
  r: Pick<ComparisonResult, 'status' | 'heights' | 'carried'>,
): boolean =>
  r.heights === undefined &&
  r.carried === undefined &&
  r.status !== 'refused' &&
  betweenSurveys(item);

const boundsOf = (s: Grid): Overview['bounds'] =>
  s.overview?.bounds ?? [
    s.grid.originE,
    s.grid.originN,
    s.grid.originE + s.grid.nx * s.grid.cellM,
    s.grid.originN + s.grid.ny * s.grid.cellM,
  ];

/** The two surfaces compared in height over all their common ground, `later` minus `earlier`. */
export async function compareHeights(earlier: Grid, later: Grid): Promise<SurfaceHeights> {
  const a = boundsOf(earlier);
  const b = boundsOf(later);
  const west = Math.max(a[0], b[0]);
  const south = Math.max(a[1], b[1]);
  const wide = Math.min(a[2], b[2]) - west;
  const high = Math.min(a[3], b[3]) - south;
  if (!(wide > 0 && high > 0)) return { state: 'unknown', share: 0 };
  const cell = Math.max(earlier.grid.cellM, later.grid.cellM, Math.sqrt((wide * high) / MAX_CELLS));
  const win = {
    cell,
    i0: 0,
    j0: 0,
    nx: Math.max(1, Math.floor(wide / cell)),
    ny: Math.max(1, Math.floor(high / cell)),
  };
  const heights = (s: Grid) => {
    const g = s.overview?.at(cell) ?? s.grid;
    return sampleCells(g, west - g.originE, south - g.originN, win);
  };
  const [za, zb] = await Promise.all([heights(earlier), heights(later)]);
  const found = checkLevel(
    zb.map((z, k) => z - (za[k] ?? NaN)),
    win.nx,
    cell,
  );
  // a tenth of a millimetre is plenty in a saved file
  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  return {
    state: found.state,
    share: round(found.share),
    ...(found.offsetM !== undefined ? { offsetM: round(found.offsetM) } : {}),
    ...(found.lowM !== undefined ? { lowM: round(found.lowM) } : {}),
    ...(found.highM !== undefined ? { highM: round(found.highM) } : {}),
    ...(found.slopeMPer100M !== undefined ? { slopeMPer100M: round(found.slopeMPer100M) } : {}),
  };
}

const keyOf = (s: Grid): Json => [
  s.overview?.key ?? s.fingerprint,
  s.capture ?? null,
  s.current ? [...s.current] : null,
  s.currentTurn ? { ...s.currentTurn } : null,
];

/** The answers of the pairs asked for so far (one for the engine's lifetime). */
export class HeightChecks {
  private readonly kept = new Map<string, Promise<SurfaceHeights>>();

  /**
   * How two surfaces agree in height, in the order of `captures` (dates in order) whichever side
   * of the comparison they are on. `scope` tells projects apart. A read that fails answers
   * `unknown` and is asked again the next time.
   */
  check(
    from: Grid,
    to: Grid,
    captures: readonly string[] = [],
    scope = '',
  ): Promise<SurfaceHeights> {
    const day = (s: Grid) => (s.capture === undefined ? -1 : captures.indexOf(s.capture));
    const swapped = day(to) >= 0 && day(from) > day(to);
    const [earlier, later] = swapped ? [to, from] : [from, to];
    const key = canonical([scope, keyOf(earlier), keyOf(later)]);
    let p = this.kept.get(key);
    if (!p) {
      const run = compareHeights(earlier, later);
      p = run.catch((): SurfaceHeights => {
        this.kept.delete(key);
        return { state: 'unknown', share: 0 };
      });
      this.kept.set(key, p);
      for (const old of this.kept.keys()) {
        if (this.kept.size <= KEEP) break;
        this.kept.delete(old);
      }
    }
    return p;
  }
}
