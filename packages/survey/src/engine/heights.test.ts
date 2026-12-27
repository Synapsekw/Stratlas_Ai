import type { ComparisonItem, HeightTiles } from '@aio/schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { compareItem, compareItems } from './compare';
import { betweenSurveys, HeightChecks, heightsMissing } from './heights';
import { projectResolver, type ProjectSurfacesInput } from './resolver';
import { compareSeries } from './series';
import { encodeTile, TILE } from './tiles';

/** A site of 4 by 4 tiles at 0.5 m (512 m a side) as `survey.prepare` writes it. */
const COLS = 4;
const CELL = 0.5;
const E0 = 500_000;
const N0 = 2_700_000;
type Height = (x: number, y: number) => number;

const files = new Map<string, Uint8Array>();
async function prepare(id: string, capture: string, h: Height): Promise<HeightTiles> {
  let n = COLS * TILE;
  let grid = Float64Array.from({ length: n * n }, (_, k) =>
    h(((k % n) + 0.5) * CELL, (Math.floor(k / n) + 0.5) * CELL),
  );
  let levels = 0;
  for (; ; levels++) {
    const side = n / TILE;
    for (let t = 0; t < side * side; t++) {
      const [c, r] = [t % side, Math.floor(t / side)];
      const tile = Float64Array.from(
        { length: TILE * TILE },
        (_, k) => grid[(r * TILE + Math.floor(k / TILE)) * n + c * TILE + (k % TILE)] ?? NaN,
      );
      files.set(
        `survey/surfaces/${id}/${String(levels)}/${String(c)}_${String(r)}.bin`,
        await encodeTile(tile),
      );
    }
    if (side === 1) break;
    const half = n / 2;
    const from = grid;
    const at = (i: number, j: number) => from[j * half * 2 + i] ?? NaN;
    grid = Float64Array.from({ length: half * half }, (_, k) => {
      const [i, j] = [2 * (k % half), 2 * Math.floor(k / half)];
      return (at(i, j) + at(i + 1, j) + at(i, j + 1) + at(i + 1, j + 1)) / 4;
    });
    n = half;
  }
  const size = COLS * TILE * CELL;
  return {
    schema: 'aio.height-tiles/1',
    id,
    name: id,
    source: { kind: 'dsm', layer: id },
    capture,
    crs: { epsg: 32640 },
    cellM: CELL,
    tileSize: 256,
    originE: E0,
    originN: N0,
    cols: COLS,
    rows: COLS,
    levels: levels + 1,
    bounds: [E0, N0, 0, E0 + size, N0 + size, 100],
    tiles: Array.from({ length: COLS * COLS }, (_, k) => `${k % COLS}_${Math.floor(k / COLS)}`),
    fingerprint: `fp-${id}`,
    preparedAt: '2026-01-01T00:00:00Z',
  };
}

const hills: Height = (x, y) => 20 + 3 * Math.sin(x / 40) * Math.cos(y / 55);
let surfaces: HeightTiles[] = [];
beforeAll(async () => {
  surfaces = [
    await prepare('first', 'd1', hills),
    await prepare('same', 'd2', (x, y) => hills(x, y) + (x < 80 && y < 80 ? 4 : 0)),
    await prepare('leaning', 'd3', (x, y) => hills(x, y) + 0.017 * (x - 256)),
  ];
}, 60_000);

function project(extra: Partial<ProjectSurfacesInput> = {}) {
  const fetched: string[] = [];
  const checks = new HeightChecks();
  const captures = ['d1', 'd2', 'd3'];
  const at = (capture?: string) =>
    projectResolver({
      surfaces,
      captures,
      ...(capture !== undefined ? { capture } : {}),
      fetchBytes: (path) => {
        fetched.push(path);
        return Promise.resolve(files.get(path) ?? null);
      },
      ...extra,
    });
  const heights = (a: Parameters<HeightChecks['check']>[0], b: typeof a) =>
    checks.check(a, b, captures);
  return { at, fetched, heights };
}

/** A small polygon in one corner: the check still looks at the whole site. */
const ring = [
  [E0 + 300, N0 + 300],
  [E0 + 330, N0 + 300],
  [E0 + 330, N0 + 330],
  [E0 + 300, N0 + 330],
];
const sv = (surface: string) => ({ kind: 'survey' as const, surface });
const item = (from: ComparisonItem['from'], to: ComparisonItem['to']): ComparisonItem => ({
  id: 'a',
  from,
  to,
  useDeadband: false,
});

describe('the heights of two surveys', () => {
  it('says that a pair leans, over the whole site, and leaves the volume as it is', async () => {
    const p = project();
    const it0 = item(sv('first'), sv('leaning'));
    const r = await compareItem(ring, it0, p.at(), { heights: p.heights });
    expect(r.heights?.state).toBe('lean');
    expect(r.heights?.slopeMPer100M).toBeCloseTo(1.7, 1);
    expect(r.heights?.lowM).toBeCloseTo(-3.9, 0);
    expect(r.heights?.highM).toBeCloseTo(3.9, 0);
    const plain = await compareItem(ring, it0, p.at());
    expect(plain.heights).toBeUndefined();
    expect([r.status, r.netM3, r.fingerprint]).toEqual([
      plain.status,
      plain.netM3,
      plain.fingerprint,
    ]);
  });

  it('is later minus earlier whichever side is From', async () => {
    const p = project();
    const r = await compareItem(ring, item(sv('leaning'), sv('first')), p.at(), {
      heights: p.heights,
    });
    const s = await compareItem(ring, item(sv('first'), sv('leaning')), p.at(), {
      heights: p.heights,
    });
    expect(r.heights).toEqual(s.heights);
  });

  it('finds two dates level though one has a new pile', async () => {
    const p = project();
    const r = await compareItem(ring, item(sv('first'), sv('same')), p.at(), {
      heights: p.heights,
    });
    expect(r.heights?.state).toBe('level');
  });

  it('never says it of a figure on a base, or of a refused one', async () => {
    const p = project();
    const own = await compareItem(ring, item({ kind: 'smart' }, { kind: 'current' }), p.at(), {
      heights: p.heights,
    });
    expect(own.status).toBe('ok');
    expect(own.heights).toBeUndefined();
    const off = ring.map(([e = 0, n = 0]) => [e + 5000, n]);
    const none = await compareItem(off, item(sv('first'), sv('leaning')), p.at(), {
      heights: p.heights,
    });
    expect(none.status).toBe('refused');
    expect(none.heights).toBeUndefined();
  });

  it('is worked out once per pair, from a few coarse tiles', async () => {
    const p = project();
    const items = [item(sv('first'), sv('leaning')), item(sv('first'), sv('leaning'))];
    await compareItems(ring, items, p.at(), { heights: p.heights });
    await compareItem(ring, items[0] ?? item(sv('first'), sv('leaning')), p.at('d3'), {
      heights: p.heights,
    });
    const coarse = p.fetched.filter((x) => !/\/0\/\d+_\d+\.bin$/.test(x));
    expect(coarse.length).toBeGreaterThan(0);
    expect(coarse.length).toBeLessThanOrEqual(8);
    expect(new Set(coarse).size).toBe(coarse.length);
  });

  it('asks again when a date is lined up anew', async () => {
    const a = project();
    const b = project({ shifts: { d3: [2, 0] } });
    const checks = new HeightChecks();
    const pair = async (p: ReturnType<typeof project>) => {
      const [x, y] = [await p.at()(sv('first')), await p.at()(sv('leaning'))];
      if (x.kind !== 'grid' || y.kind !== 'grid') throw new Error('Not grids');
      return checks.check(x, y, ['d1', 'd2', 'd3']);
    };
    await pair(a);
    await pair(b);
    expect(b.fetched.length).toBeGreaterThan(0);
  });

  it('marks each date of a series between surveys', async () => {
    const p = project();
    const rows = await compareSeries(
      ring,
      item({ kind: 'previous' }, { kind: 'current' }),
      (c) => p.at(c),
      ['d2', 'd3'],
      { heights: p.heights },
    );
    expect(rows.map((r) => r.heights?.state)).toEqual(['level', 'lean']);
  });

  it('answers unknown when a surface cannot be read, and looks again', async () => {
    const p = project({ fetchBytes: () => Promise.reject(new Error('gone')) });
    const checks = new HeightChecks();
    const [x, y] = [await p.at()(sv('first')), await p.at()(sv('leaning'))];
    if (x.kind !== 'grid' || y.kind !== 'grid') throw new Error('Not grids');
    expect((await checks.check(x, y)).state).toBe('unknown');
  });

  it('knows which saved figures were never checked', () => {
    const pair = item(sv('first'), { kind: 'current' });
    expect(betweenSurveys(pair)).toBe(true);
    expect(heightsMissing(pair, { status: 'ok' })).toBe(true);
    expect(heightsMissing(pair, { status: 'refused' })).toBe(false);
    expect(heightsMissing(pair, { status: 'ok', heights: { state: 'level' } })).toBe(false);
    expect(heightsMissing(item({ kind: 'smart' }, { kind: 'current' }), { status: 'ok' })).toBe(
      false,
    );
    const design = item({ kind: 'design', design: 'd', layer: 'l' }, { kind: 'current' });
    expect(betweenSurveys(design)).toBe(false);
  });
});
