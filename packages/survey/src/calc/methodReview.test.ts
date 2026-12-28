import { MeasurementsFile, type ComparisonResult, type SurveyMeasurement } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { acceptMethodReview, methodReviewOf, methodReviewOfCarried } from './methodReview';

const T0 = '2026-12-01T00:00:00.000Z';
const T1 = '2026-12-02T00:00:00.000Z';
const res = (capture: string, netM3: number, over: Partial<ComparisonResult> = {}) =>
  ({
    item: 'a',
    status: 'ok',
    cutM3: 0,
    fillM3: Math.max(netM3, 0),
    netM3,
    totalM3: Math.abs(netM3),
    areaM2: 10,
    areaCutM2: 0,
    areaFillM2: 10,
    areaUnchangedM2: 0,
    uncoveredM2: 0,
    fromLabel: 'Triangulated toe',
    toLabel: capture,
    toCapture: capture,
    deadbandM: 0,
    usedDeadband: false,
    cellM: 0.05,
    engine: 'ts',
    fingerprint: `f ${capture} ${String(netM3)}`,
    computedAt: T0,
    ...over,
  }) as ComparisonResult;
const kit = (capture: string, netM3: number) =>
  res(capture, netM3, {
    cellM: 0.1,
    carried: { from: 'kit', base: 'tin', pile: 'p01', epoch: capture },
  });
const pile = (over: Partial<SurveyMeasurement>): SurveyMeasurement => ({
  id: 'm1',
  family: 'polygon',
  tool: 'volume',
  label: 'Pile',
  scope: { kind: 'site' },
  points: [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
  ],
  items: [{ id: 'a', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false }],
  results: [],
  createdAt: T0,
  ...over,
});

describe('the change of calculation of an old kit pile', () => {
  it('keeps every carried date once, the headline for its own', () => {
    const m = pile({ results: [kit('c2', 60)], series: [kit('c1', 50), kit('c2', 60)] });
    expect(methodReviewOfCarried(m, T1)).toEqual({
      from: 'kit',
      changedAt: T1,
      rows: [
        { item: 'a', capture: 'c1', netM3: 50, base: 'tin', cellM: 0.1 },
        { item: 'a', capture: 'c2', netM3: 60, base: 'tin', cellM: 0.1 },
      ],
    });
    expect(methodReviewOfCarried(pile({ results: [res('c2', 60)] }), T1)).toBeUndefined();
  });

  it('puts the old figure beside the one of the same date now, and waits for a person', () => {
    const record = methodReviewOfCarried(
      pile({ results: [kit('c2', 60)], series: [kit('c1', 50)] }),
      T1,
    );
    const m = pile({ results: [res('c2', 58)], ...(record ? { methodReview: record } : {}) });
    const v = methodReviewOf(m);
    expect(v?.pending).toBe(true);
    expect(v?.rows.map((r) => [r.capture, r.oldM3, r.now?.netM3])).toEqual([
      ['c1', 50, undefined],
      ['c2', 60, 58],
    ]);
  });

  it('is nothing while the kit figures still show, or for a pile that never had one', () => {
    expect(methodReviewOf(pile({ results: [kit('c2', 60)] }))).toBeNull();
    expect(methodReviewOf(pile({ results: [res('c2', 60)] }))).toBeNull();
  });

  it('lists a pile an earlier version moved without a record, on the date it replaced', () => {
    const m = pile({
      results: [res('c2', 58)],
      previousResults: [{ netM3: 60, totalM3: 60, label: 'kit, Triangulated', replacedAt: T0 }],
    });
    const v = methodReviewOf(m);
    expect(v).toMatchObject({ pending: true, changedAt: T0 });
    expect(v?.rows).toMatchObject([{ capture: 'c2', oldM3: 60, oldBase: 'tin', oldCellM: 0.1 }]);
    // a figure replaced by something else than the kit's move is no change of calculation
    const other = {
      ...m,
      previousResults: [{ ...v, netM3: 1, totalM3: 1, label: 'x', replacedAt: T0 }],
    };
    expect(methodReviewOf(other as SurveyMeasurement)).toBeNull();
  });

  it('does not guess the date of an old figure once a newer one took its place', () => {
    const m = pile({
      results: [res('c3', 3000, { computedAt: T1 })],
      previousResults: [{ netM3: 1000, totalM3: 1000, label: 'kit, Triangulated', replacedAt: T0 }],
    });
    expect(methodReviewOf(m)?.rows).toMatchObject([{ capture: '', oldM3: 1000, now: undefined }]);
    const done = acceptMethodReview(m, T1);
    expect(done.methodReview?.rows[0]).not.toHaveProperty('acceptedM3');
    expect(
      MeasurementsFile.safeParse({ schema: 'aio.measurements/1', measurements: [done] }).success,
    ).toBe(true);
  });

  it('keeps no old figure for a date that had none', () => {
    const m = pile({ series: [kit('c1', 50), { ...kit('c2', 0), status: 'refused' }] });
    expect(methodReviewOfCarried(m, T1)?.rows.map((r) => r.capture)).toEqual(['c1']);
  });

  it('accepting records who, when and the figures then; once', () => {
    const m = pile({
      results: [res('c2', 58)],
      previousResults: [{ netM3: 60, totalM3: 60, label: 'kit, Triangulated', replacedAt: T0 }],
    });
    const done = acceptMethodReview(m, T1, 'A. Surveyor');
    expect(done.methodReview).toMatchObject({
      acceptedAt: T1,
      acceptedBy: 'A. Surveyor',
      rows: [{ netM3: 60, acceptedM3: 58 }],
    });
    expect(done.results).toBe(m.results);
    expect(methodReviewOf(done)?.pending).toBe(false);
    expect(acceptMethodReview(done, T0, 'Other')).toBe(done);
    const plain = pile({});
    expect(acceptMethodReview(plain, T1)).toBe(plain);
  });
});
