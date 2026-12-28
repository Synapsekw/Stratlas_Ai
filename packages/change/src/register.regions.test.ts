import { ChangeSet, type ChangeItem } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { mergeReviews } from './register';

type Region = Extract<ChangeItem, { kind: 'region' }>;
const review = {
  status: 'dismissed' as const,
  by: 'reviewer',
  at: '2026-10-06T09:00:00Z',
  note: 'Shadow',
  issueId: 'issue-a',
};
const aiLabel = { kind: 'vehicle' as const, what: 'Truck', at: '2026-10-06T09:00:00Z' };
const ring: [number, number, number][] = [
  [0, 2, 0],
  [4, 2, 0],
  [4, 2, 4],
  [0, 2, 4],
  [0, 2, 0],
];
const region = (id = 'region:0001', extra: Partial<Region> = {}): Region => ({
  kind: 'region',
  id,
  verdict: 'changed',
  method: 'gradient',
  outlineLocal: ring,
  areaM2: 16,
  score: 0.7,
  ...extra,
});
const make = (items: ChangeItem[], extra: object = {}): ChangeSet => ({
  schema: 'aio.change/1',
  id: 'c1-c2-raster',
  from: 'c1',
  to: 'c2',
  producer: 'change.raster',
  createdAt: '2026-10-06T10:00:00Z',
  items,
  layers: [],
  stats: {},
  run: { params: { method: 'gradient', threshold: 0.5 } },
  reviewEvidence: { version: 1, inputs: 'source-a', algorithm: 'region-v1' },
  ...extra,
});

describe('geographic review identity and evidence', () => {
  it('retains the unique legacy discussion for comment-only regions after reordering', () => {
    const other = region('region:0002', { outlineLocal: ring.map(([x, y, z]) => [x + 100, y, z]) });
    const nextId = `region:g1-${'a'.repeat(24)}`;
    const old = make([region(), other], { reviewEvidence: undefined });
    const next = make([{ ...other, id: `region:g1-${'b'.repeat(24)}` }, region(nextId)]);
    const merged = mergeReviews(old, next);
    expect(merged.items[1]).toHaveProperty('previousDiscussionId', 'region:0001');
    expect(merged.items[1]).not.toHaveProperty('previousEvidence');
    expect(merged.items[1]).not.toHaveProperty('review');
    expect(merged.items[0]).toHaveProperty('previousDiscussionId', 'region:0002');
    const reopened = ChangeSet.parse(JSON.parse(JSON.stringify(merged)));
    const again = mergeReviews(reopened, next);
    expect(again.items[1]).toHaveProperty('previousDiscussionId', 'region:0001');
  });

  it('does not attach a previous discussion to ambiguous, split, moved or different-context regions', () => {
    const old = make([region()]);
    const canonical = region(`region:g1-${'a'.repeat(24)}`);
    const duplicate = make([region(), region('region:0002')]);
    const moved = {
      ...canonical,
      outlineLocal: ring.map(([x, y, z]): [number, number, number] => [x + 1, y, z]),
    };
    const split = {
      ...canonical,
      outlineLocal: [
        [0, 2, 0],
        [2, 2, 0],
        [0, 2, 2],
      ] as typeof ring,
    };
    for (const [before, after] of [
      [duplicate, make([canonical])],
      [old, make([moved])],
      [old, make([split])],
      [old, make([canonical], { to: 'c3' })],
      [old, make([canonical, { ...canonical, id: 'duplicate' }])],
    ] as const) {
      expect(mergeReviews(before, after).items.every((i) => !('previousDiscussionId' in i))).toBe(
        true,
      );
    }
  });

  it('keeps discussion metadata out of the strict prior evidence snapshot', () => {
    const canonical = region(`region:g1-${'a'.repeat(24)}`, { review });
    const old = make([{ ...canonical, previousDiscussionId: 'region:0001' }]);
    const merged = mergeReviews(old, make([{ ...canonical, review: undefined, score: 0.8 }]));
    expect(merged.items[0]).toHaveProperty('previousDiscussionId', 'region:0001');
    expect(merged.items[0]).not.toHaveProperty('previousEvidence.item.previousDiscussionId');
    expect(ChangeSet.safeParse(JSON.parse(JSON.stringify(merged))).success).toBe(true);
  });

  it('does not give a relocated ordinal the prior review, issue link or AI label', () => {
    const old = make([region(undefined, { review, aiLabel })]);
    const moved = region(undefined, { outlineLocal: ring.map(([x, y, z]) => [x + 100, y, z]) });
    const got = mergeReviews(old, make([moved])).items[0];
    expect(got).not.toHaveProperty('review');
    expect(got).not.toHaveProperty('aiLabel');
    expect(got).not.toHaveProperty('previousEvidence');
  });

  it('keeps the uniquely identical region after ordering, winding and start-vertex changes', () => {
    const old = make([region(undefined, { review, aiLabel })]);
    const rotated: typeof ring = [
      [4, 2, 4],
      [4, 2, 0],
      [0, 2, 0],
      [0, 2, 4],
    ];
    const got = mergeReviews(old, make([region('region:0007', { outlineLocal: rotated })]))
      .items[0];
    expect(got).toMatchObject({ id: 'region:0007', review, aiLabel });
  });

  it.each([
    { verdict: 'fill' as const },
    { areaM2: 17 },
    { score: 0.8 },
    { volume: { cutM3: 0, fillM3: 9, netM3: 9 } },
    { outlineLocal: ring.map(([x, , z]): [number, number, number] => [x, 3, z]) },
  ])('reopens materially changed evidence and preserves the previous decision: %j', (changed) => {
    const oldItem = region(undefined, { review, aiLabel });
    const got = mergeReviews(make([oldItem]), make([region(undefined, changed)])).items[0];
    expect(got).not.toHaveProperty('review');
    expect(got).not.toHaveProperty('aiLabel');
    expect(got).toMatchObject({
      previousEvidence: { reason: 'changed', item: oldItem, inputs: 'source-a' },
    });
    expect(
      ChangeSet.safeParse(mergeReviews(make([oldItem]), make([region(undefined, changed)])))
        .success,
    ).toBe(true);
  });

  it.each([
    { reviewEvidence: undefined },
    { reviewEvidence: { version: 1, inputs: 'source-b', algorithm: 'region-v1' } },
    { run: { params: { method: 'gradient', threshold: 0.6 } } },
    { lineUp: { to: { eastM: 2, northM: 0 } } },
  ])('does not trust changed or absent provenance: %j', (changed) => {
    const old = make([region(undefined, { review, aiLabel })]);
    const got = mergeReviews(old, make([region()], changed)).items[0];
    expect(got).not.toHaveProperty('review');
    expect(got).not.toHaveProperty('aiLabel');
    expect(got).toHaveProperty('previousEvidence.item.review', review);
  });

  it('treats two legacy files without provenance as unknown rather than equal', () => {
    const old = make([region(undefined, { review })], { reviewEvidence: undefined });
    const got = mergeReviews(old, make([region()], { reviewEvidence: undefined })).items[0];
    expect(got).not.toHaveProperty('review');
    expect(got).toHaveProperty('previousEvidence.reason', 'unknown');
  });

  it('does not transfer ambiguous duplicate shapes or split regions', () => {
    const old = make([region('a', { review }), region('b', { review })]);
    expect(mergeReviews(old, make([region('a')])).items[0]).not.toHaveProperty('review');
    const split = region('a', {
      outlineLocal: [
        [0, 2, 0],
        [2, 2, 0],
        [2, 2, 4],
        [0, 2, 4],
      ],
    });
    expect(
      mergeReviews(make([region('a', { review })]), make([split])).items[0],
    ).not.toHaveProperty('review');
  });

  it('does not trust IDs across date-pair or producer contexts', () => {
    const old = make([region(undefined, { review })]);
    expect(mergeReviews(old, make([region()], { to: 'c3' })).items[0]).not.toHaveProperty('review');
    expect(
      mergeReviews(old, make([region()], { producer: 'change.surface' })).items[0],
    ).not.toHaveProperty('review');
  });

  it('keeps a previous snapshot through repeated reruns without a fresh review', () => {
    const once = mergeReviews(
      make([region(undefined, { review })]),
      make([region(undefined, { score: 0.8 })]),
    );
    const twice = mergeReviews(once, make([region(undefined, { score: 0.8 })]));
    expect(twice.items[0]).toHaveProperty('previousEvidence.item.review', review);
    expect(twice.items[0]).not.toHaveProperty('review');
  });

  it('ignores display-only changes and keeps a newly supplied review over an older one', () => {
    const old = make([region(undefined, { review, aiLabel })]);
    const fresh = { ...review, status: 'confirmed' as const, note: 'Checked again' };
    const got = mergeReviews(
      old,
      make([region(undefined, { review: fresh, label: 'Renamed' })], {
        createdAt: '2026-11-01T10:00:00Z',
        run: {
          jobId: 'new-job',
          params: { method: 'gradient', threshold: 0.5, out: 'another-folder' },
        },
      }),
    ).items[0];
    expect(got).toHaveProperty('review', fresh);
  });
});
