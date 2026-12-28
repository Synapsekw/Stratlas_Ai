import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLevel, type SurfaceLevel } from './level';

type Numbers = 'offsetM' | 'lowM' | 'highM' | 'slopeMPer100M';
interface Case extends Record<Numbers, number | null> {
  name: string;
  n: number;
  cell: number;
  state: SurfaceLevel['state'];
  share: number;
}
const { cases } = JSON.parse(
  readFileSync(new URL('./level.fixture.json', import.meta.url), 'utf8'),
) as { cases: Case[] };

const noise = (r: number, c: number, a: number) => {
  const v = Math.sin(c * 12.9898 + r * 78.233) * 43758.5453;
  return (v - Math.floor(v) - 0.5) * 2 * a;
};

/** The surfaces the fixture's numbers were worked out on: later minus earlier, one per case. */
const SURFACES: Record<string, (r: number, c: number, n: number) => number> = {
  level: (r, c) => noise(r, c, 0.05),
  offset: (r, c) => noise(r, c, 0.05) - 1.7,
  lean: (r, c, n) => noise(r, c, 0.05) + 0.017 * (c - n / 2),
  'small-lean': (r, c, n) => noise(r, c, 0.05) + 0.6 * (r / n - 0.5),
  'lean-earthworks': (r, c, n) =>
    noise(r, c, 0.25) +
    0.017 * c -
    1 -
    (r >= 0.2 * n && r < 0.55 * n && c >= 0.2 * n && c < 0.6 * n ? 3 : 0),
  pad: (r, c, n) => noise(r, c, 0.05) + (c < 0.7 * n ? 1 : 0),
  ramp: (r, c, n) => noise(r, c, 0.05) + (c >= 0.3 * n ? 0.03 * (c - 0.3 * n) : 0),
  changed: (r, c) => noise(r, c, 0.05) + 6 * Math.sin(c / 9) * Math.cos(r / 7) + 4,
  holes: (r, c, n) => (c >= 0.75 * n ? NaN : noise(r, c, 0.05) + 0.017 * c),
  bowl: (r, c, n) => {
    const [u, v] = [(c - n / 2) / (n / 2), (r - n / 2) / (n / 2)];
    return noise(r, c, 0.05) + (u * u + v * v) / 2 - 0.33;
  },
  twist: (r, c, n) => noise(r, c, 0.05) + ((c - n / 2) / (n / 2)) * ((r - n / 2) / (n / 2)),
  'thin-side': (r, c, n) => noise(r, c, 0.05) + (c < 0.25 * n ? 0.3 : 0),
  'thin-band': (r, c, n) => noise(r, c, 0.05) + (c >= 0.375 * n && c < 0.625 * n ? 0.4 : 0),
  'thin-low': (r, c, n) => noise(r, c, 0.05) + (c < 0.25 * n ? 0.2 : 0),
  'small-offset': (r, c) => noise(r, c, 0.05) + 0.12,
  'too-few': (r, c) => (r > 0 || c >= 16 ? NaN : noise(r, c, 0.05)),
};

function surface(name: string, n: number): Float64Array {
  const f = SURFACES[name];
  if (!f) throw new Error(`No surface ${name}`);
  return Float64Array.from({ length: n * n }, (_, k) => f(Math.floor(k / n), k % n, n));
}

describe('checkLevel', () => {
  it.each(cases)('$name: $state, as the Python check', (c) => {
    const got = checkLevel(surface(c.name, c.n), c.n, c.cell);
    expect(got.state).toBe(c.state);
    expect(Math.abs(got.share - c.share)).toBeLessThan(0.02);
    for (const k of ['offsetM', 'lowM', 'highM', 'slopeMPer100M'] as const) {
      const want = c[k];
      if (want === null) expect(got[k]).toBeUndefined();
      else expect(Math.abs((got[k] ?? NaN) - want), k).toBeLessThan(0.015);
    }
  });

  it('gives the same answer for the same surfaces', () => {
    const z = surface('lean-earthworks', 200);
    expect(checkLevel(z, 200, 1)).toEqual(checkLevel(z.slice(), 200, 1));
  });
});
