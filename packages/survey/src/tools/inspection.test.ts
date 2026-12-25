import { defaultSurveySettings, type SitePoint } from '@aio/schema';
import { describe, expect, it, vi } from 'vitest';
import { formatRow, measurementReadout, primaryRow, secondaryRows } from './readout';
import { inspectionMeasurementProblem, inspectionProjection, surfaceOffset } from './inspection';
import { planArea } from './geometry';

const local = { localAxes: true };
const wall: SitePoint[] = [
  [15, 3, -2],
  [15, 5, -2],
  [15, 5, 1],
  [15, 3, 1],
];
const area = (points: SitePoint[]) => ({ tool: 'area' as const, points });

describe('local scan measurements', () => {
  it('keeps a small positive local dimension distinct from zero at the chosen precision', () => {
    const { units, precision } = defaultSurveySettings();
    const patch = primaryRow(
      area([
        [0, 0, 0],
        [0.1, 0, 0],
        [0, 0, 0.03],
      ]),
      local,
    );
    const gap = primaryRow(
      {
        tool: 'clearance',
        points: [
          [0, 0, 1],
          [0, 0, 1.0002],
        ],
      },
      local,
    );
    if (!patch || !gap) throw new Error('expected two valid measurements');
    expect(formatRow(patch, units, precision)).toBe('<0.01 m²');
    expect(formatRow(gap, units, precision)).toBe('<0.001 m');
    expect(formatRow(gap, { ...units, distance: 'mm' }, { ...precision, distance: 1 })).toBe(
      '0.2 mm',
    );
    expect(formatRow({ ...gap, value: 0 }, units, precision)).toBe('0.000 m');
  });
  it('heads a vertical patch with its projected wall area and shows the 3D perimeter', () => {
    const m = area(wall);
    expect(primaryRow(m, local)).toMatchObject({
      key: 'slope-area',
      label: 'Patch area',
      value: 6,
    });
    expect(secondaryRows(m, local)).toEqual([
      expect.objectContaining({ label: '3D perimeter', value: 10 }),
    ]);
    expect(measurementReadout(m, local).map((r) => [r.key, r.value])).toEqual([
      ['slope-area', 6],
      ['perimeter', 10],
      ['area', 0],
    ]);
    expect(primaryRow(m)?.value).toBe(0);
    expect(secondaryRows(m)[0]?.value).toBe(4);
    expect(planArea(inspectionProjection(wall) ?? [])).toBeCloseTo(6, 10);
    expect(primaryRow(area([...wall].reverse()), local)?.value).toBeCloseTo(6, 10);
  });
  it('projects concave outlines on a sloping plane, including a repeated closing point', () => {
    const pts: SitePoint[] = [
      [0, 0, 0],
      [3, 0, 4],
      [3, 2, 4],
      [1.5, 1, 2],
      [0, 2, 0],
      [0, 0, 0],
    ];
    expect(primaryRow(area(pts), local)?.value).toBeCloseTo(7.5, 10);
    expect(planArea(inspectionProjection(pts) ?? [])).toBeCloseTo(7.5, 10);
    expect(primaryRow(area(pts), local, ['area'])?.value).toBeCloseTo(4.5, 10);
    expect(inspectionMeasurementProblem('area', pts)).toBeNull();
  });
  it('refuses collapsed or self-crossing outlines even when signed area is nonzero', () => {
    for (const p of [
      [
        [1, 2, 3],
        [1, 2, 4],
        [1, 2, 5],
      ],
      [
        [0, 0, 0],
        [0, 4, 4],
        [0, 0, 3],
        [0, 3, 0],
      ],
      [
        [2, 2, 2],
        [4, 2, 2],
        [4, 2, 4],
        [4, 2, 2],
        [2, 2, 4],
      ],
    ] satisfies SitePoint[][]) {
      expect(inspectionMeasurementProblem('area', p)).toBeTruthy();
      expect(primaryRow(area(p), local)).toBeNull();
    }
  });
  it('reads a traced 3D path, not an endpoint chord or a terrain profile', () => {
    const m = { tool: 'distance' as const, points: wall.slice(0, 3) };
    const heightAt = vi.fn(() => 50);
    expect(primaryRow(m, local)).toMatchObject({
      key: 'slope-length',
      label: '3D length',
      value: 5,
    });
    expect(measurementReadout(m, { ...local, surface: { heightAt } }).map((r) => r.value)).toEqual([
      5, 2, 3,
    ]);
    measurementReadout(area(wall), { ...local, surface: { heightAt } });
    expect(heightAt).not.toHaveBeenCalled();
    expect(
      inspectionMeasurementProblem('distance', [
        [1, 2, 3],
        [1, 2, 3],
      ]),
    ).toBeTruthy();
    expect(
      primaryRow(
        {
          tool: 'distance',
          points: [
            [1, 2, 3],
            [1, 2, 3],
          ],
        },
        local,
      ),
    ).toBeNull();
    expect(inspectionMeasurementProblem('clearance', wall)).toBeTruthy();
    expect(inspectionMeasurementProblem('clearance', wall.slice(0, 2))).toBeNull();
  });
});
describe('offset from the plane through three reference picks', () => {
  it('measures the perpendicular on either side of a vertical face, independent of pick order', () => {
    for (const dx of [-0.02, 0, 0.02]) {
      const points: SitePoint[] = [...wall.slice(0, 3), [15 + dx, 4, -1]];
      for (const reference of [points, [...points.slice(0, 3).reverse(), ...points.slice(3)]]) {
        const offset = surfaceOffset(reference);
        if (!offset.ok) throw new Error(offset.message);
        expect(offset.foot).toEqual([15, 4, -1]);
        expect(offset.distanceM).toBeCloseTo(Math.abs(dx), 12);
        const m = { tool: 'surface-offset' as const, points: reference };
        expect(primaryRow(m, local)?.value).toBeCloseTo(Math.abs(dx), 12);
        expect(measurementReadout(m).map((r) => r.key)).toEqual(['surface-offset']);
        expect(secondaryRows(m, local)).toEqual([]);
      }
    }
  });
  it('avoids cancellation at large coordinates and projects to an inclined plane', () => {
    const o: SitePoint = [1e6, 2e6, 3e6];
    const points: SitePoint[] = [
      o,
      [1e6 + 3, 2e6, 3e6 + 4],
      [1e6, 2e6 + 1, 3e6],
      [1e6 + 1.5 - 0.04, 2e6 + 0.3, 3e6 + 2 + 0.03],
    ];
    const offset = surfaceOffset(points);
    if (!offset.ok) throw new Error(offset.message);
    expect(offset.distanceM).toBeCloseTo(0.05, 8);
    expect(offset.foot).toEqual([
      expect.closeTo(1e6 + 1.5, 8),
      expect.closeTo(2e6 + 0.3, 8),
      expect.closeTo(3e6 + 2, 8),
    ]);
  });
  it('rejects missing, coincident, nearly collinear and nonfinite reference picks', () => {
    for (const points of [
      wall.slice(0, 3),
      [...wall, [0, 0, 0]],
      [
        [1, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [2, 1, 0],
      ],
      [
        [1, 0, 0],
        [2, 0, 0],
        [3, 1e-7, 0],
        [0, 0, 9],
      ],
      [
        [1, 0, 0],
        [1, 1, 0],
        [1, 0, 1],
        [NaN, 0, 0],
      ],
    ] satisfies SitePoint[][]) {
      expect(inspectionMeasurementProblem('surface-offset', points)).toBeTruthy();
      expect(primaryRow({ tool: 'surface-offset', points }, local)).toBeNull();
    }
  });
});
