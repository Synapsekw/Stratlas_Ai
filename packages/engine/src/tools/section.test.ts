import type { Plane } from 'three';
import { Box3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SECTION,
  applySection,
  sectionDirection,
  sectionPlane,
  sectionRange,
} from './section';

const centre = new Vector3(10, 4, -20);

describe('section travel', () => {
  const box = new Box3(new Vector3(-24, -65, -51), new Vector3(59, 14, 12));
  it.each([
    ['horizontal', 0, -69, 10],
    ['vertical', 90, -34, 49],
    ['vertical', 0, -32, 31],
    ['vertical', 180, -31, 32],
    ['vertical', 270, -49, 34],
    ['vertical', 135, -65 / Math.SQRT2, 81 / Math.SQRT2],
  ] as const)(
    'projects the scene onto the %s cut at %d° regardless of flip',
    (mode, bearingDeg, lo, hi) => {
      for (const flip of [false, true]) {
        const s = { ...DEFAULT_SECTION, mode, bearingDeg, flip };
        const range = sectionRange(s, centre, box, []);
        expect(range.min).toBeCloseTo(lo, 9);
        expect(range.max).toBeCloseTo(hi, 9);
      }
    },
  );

  it('projects outlying finding positions individually, without inventing a corner between them', () => {
    const s = { ...DEFAULT_SECTION, bearingDeg: 135 };
    const points = [new Vector3(110, 8, -20), new Vector3(10, 4, 80), new Vector3(-90, 3, -20)];
    const range = sectionRange(s, centre, box, points);
    expect(range.min).toBeCloseTo(-100 / Math.SQRT2, 9);
    expect(range.max).toBeCloseTo(100 / Math.SQRT2, 9);
    expect(sectionRange({ ...s, mode: 'horizontal' }, centre, null, points)).toEqual({
      min: -1,
      max: 4,
    });
  });

  it('cuts exactly through a finding beyond the scene for either side of a tilted bearing', () => {
    const point = new Vector3(88.624, -74.562, 12.127);
    for (const flip of [false, true]) {
      const s = { ...DEFAULT_SECTION, bearingDeg: 132, enabled: true, flip };
      const offset = point.clone().sub(centre).dot(sectionDirection(s));
      expect(sectionPlane({ ...s, offset }, centre)?.distanceToPoint(point)).toBeCloseTo(0, 10);
    }
  });
});

describe('sectionPlane', () => {
  it('is null when the section is off', () => {
    expect(sectionPlane(DEFAULT_SECTION, centre)).toBeNull();
  });

  it('cuts away the half toward the bearing (90 = east) through the centre', () => {
    const p = sectionPlane({ ...DEFAULT_SECTION, enabled: true, bearingDeg: 90 }, centre);
    if (!p) throw new Error('no plane');
    // three.js clips points with negative distance
    expect(p.distanceToPoint(new Vector3(20, 4, -20))).toBeLessThan(0); // east: removed
    expect(p.distanceToPoint(new Vector3(0, 4, -20))).toBeGreaterThan(0); // west: kept
    expect(p.distanceToPoint(centre)).toBeCloseTo(0, 9);
  });

  it('bearing 0 removes the north half and flip keeps it instead', () => {
    const p = sectionPlane({ ...DEFAULT_SECTION, enabled: true, bearingDeg: 0 }, centre);
    expect(p?.distanceToPoint(new Vector3(10, 4, -30))).toBeLessThan(0);
    const f = sectionPlane(
      { ...DEFAULT_SECTION, enabled: true, bearingDeg: 0, flip: true },
      centre,
    );
    expect(f?.distanceToPoint(new Vector3(10, 4, -30))).toBeGreaterThan(0);
  });

  it('moves along its normal by the offset', () => {
    const p = sectionPlane(
      { ...DEFAULT_SECTION, enabled: true, bearingDeg: 90, offset: 5 },
      centre,
    );
    expect(p?.distanceToPoint(new Vector3(15, 0, 0))).toBeCloseTo(0, 9);
  });

  it('horizontal mode removes everything above the cut height', () => {
    const p = sectionPlane(
      { ...DEFAULT_SECTION, enabled: true, mode: 'horizontal', offset: 2 },
      centre,
    );
    expect(p?.distanceToPoint(new Vector3(0, 7, 0))).toBeLessThan(0);
    expect(p?.distanceToPoint(new Vector3(0, 5, 0))).toBeGreaterThan(0);
  });
});

describe('applySection', () => {
  it('mutates the shared plane array in place', () => {
    const planes: Plane[] = [];
    const same = planes;
    applySection(planes, { ...DEFAULT_SECTION, enabled: true }, centre);
    expect(planes).toBe(same);
    expect(planes).toHaveLength(1);
    applySection(planes, DEFAULT_SECTION, centre);
    expect(planes).toHaveLength(0);
  });
});
