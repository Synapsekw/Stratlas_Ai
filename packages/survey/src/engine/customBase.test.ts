// A custom base on a lined-up date (audit V06): its vertices are stored as the ring is, so they take
// the ring's prepared line-up. The same checks as `test_survey_compare.py`; the shared fixtures
// (`custom-base-*`, parity.test.ts) hold the two executors to one result and one fingerprint.
import type { BaseSpec, ComparisonItem } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { compareItem, type CompareOptions, type ResolvedSurface, type Turn } from './compare';
import { ArraySurface } from './tiles';

const E0 = 302000;
const N0 = 2574000;
const BOX: [number, number][] = [
  [E0 + 4, N0 + 4],
  [E0 + 16, N0 + 4],
  [E0 + 16, N0 + 16],
  [E0 + 4, N0 + 16],
];

function grid(cell: number, fn: (x: number) => number): ResolvedSurface {
  const n = Math.round(30 / cell);
  const h = Float64Array.from({ length: n * n }, (_, k) => fn(((k % n) + 0.5) * cell));
  return {
    kind: 'grid',
    name: 'g',
    fingerprint: 'fp-g',
    grid: new ArraySurface(E0, N0, cell, n, n, h),
  };
}

/** A level design at 100 m well past the ring: the exact path. */
const design: ResolvedSurface = {
  kind: 'tin',
  name: 'd',
  fingerprint: 'd',
  tin: {
    header: {},
    vertices: Float64Array.of(
      ...[E0 - 50, N0 - 50, 100],
      ...[E0 + 80, N0 - 50, 100],
      ...[E0 + 15, N0 + 90, 100],
    ),
    triangles: Uint32Array.of(0, 1, 2),
  },
  offsetM: 0,
};

const base = (zs: readonly number[], ring = BOX): BaseSpec => ({
  kind: 'custom',
  vertices: ring.map(([e, n], k) => ({ e, n, z: zs[k] ?? 0 })),
});
/** 98 m at the west edge to 99.2 m at the east one: 1.4 m under 100 m on average. */
const TILTED = base([98, 99.2, 99.2, 98]);
const TRUTH = 144 * 1.4;

const run = (
  from: BaseSpec,
  surface: ResolvedSurface,
  opts: CompareOptions = {},
  ring = BOX,
  swap = false,
) => {
  const to: ComparisonItem['to'] = { kind: 'survey', surface: 's' };
  const sides = swap ? { from: to, to: from } : { from, to };
  return compareItem(
    ring,
    { id: 'q', ...sides, useDeadband: false },
    () => Promise.resolve(surface),
    opts,
  );
};

const turn = (rotationDeg: number, scale: number, back = 200): Turn => ({
  rotationDeg,
  scale,
  pivotE: E0 - back,
  pivotN: N0 - back,
});

describe('a custom base on a lined-up date', () => {
  it.each<[string, CompareOptions, number]>([
    ['shift', { ringShift: [1, 0] }, 1],
    ['turn', { ringShift: [2, -1], ringTurn: turn(0.8, 1) }, 1],
    ['scale', { ringShift: [2, -1], ringTurn: turn(0.8, 1.02, 60) }, 1.02],
  ])('moves with its ring: %s', async (_name, opts, scale) => {
    const level = grid(0.1, () => 100);
    expect((await run(TILTED, level)).fillM3 / TRUTH).toBeCloseTo(1, 9);
    const want = TRUTH * scale * scale;
    expect((await run(TILTED, level, opts)).fillM3 / want).toBeCloseTo(1, 6);
    // on the To side too
    expect((await run(TILTED, level, opts, BOX, true)).cutM3 / want).toBeCloseTo(1, 6);
    const exact = await run(TILTED, design, opts);
    expect(exact.cellM).toBe(0);
    expect(exact.fillM3 / want).toBeCloseTo(1, 9);
  });

  it('reads the height under an offset vertex where the vertex was moved to', async () => {
    // the ground steps up at x = 11: the stored box lies on the low side, the placed one above
    const ring: [number, number][] = [
      [E0 + 4, N0 + 4],
      [E0 + 10, N0 + 4],
      [E0 + 10, N0 + 10],
      [E0 + 4, N0 + 10],
    ];
    const under: BaseSpec = {
      kind: 'custom',
      vertices: ring.map(([e, n]) => ({ e, n, offsetM: -1 })),
    };
    const step = grid(0.5, (x) => (x > 11 ? 103 : 100));
    expect((await run(under, step, { ringShift: [8, 0] }, ring)).fillM3).toBeCloseTo(36, 9);
  });

  it('keeps the triangles of a turned rectangle', async () => {
    const uneven = base([98, 99, 98, 99]);
    const want = (await run(uneven, design)).fillM3;
    for (let k = 1; k <= 12; k++) {
      const r = await run(uneven, design, {
        ringShift: [1.37, -0.61],
        ringTurn: turn(0.13 * k, 1),
      });
      expect(r.fillM3 / want).toBeCloseTo(1, 9);
    }
  });

  it('changes the fingerprint of a base it moves, and of nothing else', async () => {
    // the prints of the engine before it moved the base (the same as in `test_survey_compare.py`)
    const still = 'sha256:20b706e992c341e60b7446b7459841e3073f38499edfb4bafe95b3005dc99927';
    const removed = 'sha256:707271bec9f818867a392bb4b414499d97ade29b496a14cba75a0d0aeb389723';
    const smart = 'sha256:760a1634e9bf3ad6f5ba141e6f7519010aa41bb3283ffcb78771194c49fc08bf';
    const level = grid(0.5, () => 100);
    const tilted = base(BOX.map(([e]) => 98 + 0.1 * (e - (E0 + 4))));
    const fp = async (b: BaseSpec, opts: CompareOptions) => (await run(b, level, opts)).fingerprint;
    // prepared before the line-up: nothing was moved, the saved result was right
    expect(await fp(tilted, { ringShift: [0, 0], ringCurrent: [2, -1] })).toBe(still);
    expect(await fp({ kind: 'smart' }, { ringShift: [2, -1] })).toBe(smart);
    expect(await fp(tilted, { ringShift: [2, -1] })).not.toBe(still);
    // the line-up was taken off, but the surface still sits at it: that base was wrong too
    expect(await fp(tilted, { ringShift: [2, -1], ringCurrent: [0, 0] })).not.toBe(removed);
  });
});
