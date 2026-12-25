import type { InspectionReviewKind, Issue } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { spacesIssues } from './spaceFixtures';
import { inspectionSubject, reviewExceptions } from './inspectionReview';

const files = { missingPhotos: new Set<string>(), unavailableVideos: new Set<string>() };
const finding = () => {
  const issue = spacesIssues()[0];
  if (!issue?.external) throw new Error('Expected an imported finding');
  return { ...issue, external: { ...issue.external, video: { layer: 'v', t: 0 } } };
};
const kinds = (issue: Issue) => reviewExceptions(issue, files).map((e) => e.kind);

describe('inspection review exceptions', () => {
  it('keeps the native draft and severity checks independent of import evidence', () => {
    const issue = finding();
    expect(kinds(issue)).toEqual(['draft']);
    const human: Issue = { ...issue };
    delete human.external;
    expect(kinds({ ...human, source: 'human', status: 'reviewed', severity: 'uncertain' })).toEqual(
      ['unrated'],
    );
  });

  it('counts missing links and unavailable files once and treats photo-only findings as unplaced', () => {
    const issue = finding();
    const absent = { missingPhotos: new Set([issue.id]), unavailableVideos: new Set([issue.id]) };
    expect(reviewExceptions(issue, absent).map((e) => e.kind)).toEqual([
      'draft',
      'missing-photo',
      'video',
    ]);
    expect(kinds({ ...issue, sightings: issue.sightings.filter((s) => s.on !== 'image') })).toEqual(
      ['draft', 'missing-photo'],
    );
    const noHit = spacesIssues()[2];
    if (!noHit) throw new Error('Expected a photo-only finding');
    expect(kinds(noHit)).toEqual(['draft', 'unrated', 'unplaced', 'video']);
  });

  it('matches only decisions about the current evidence, independently of other changes', () => {
    const base = finding();
    const moved = { ...base, external: { ...base.external, locationCheck: 'moved' as const } };
    const reviewed: Issue = {
      ...moved,
      inspectionReview: {
        decisions: [
          {
            kind: 'moved',
            outcome: 'verified',
            subject: inspectionSubject(moved, 'moved'),
            reason: 'Checked against the weld',
            at: '2026-12-01T01:00:00Z',
          },
        ],
      },
    };
    const state = (issue: Issue, kind: InspectionReviewKind) =>
      reviewExceptions(issue, files).find((e) => e.kind === kind)?.decision?.outcome;
    expect(state({ ...reviewed, status: 'approved' }, 'moved')).toBe('verified');
    expect(
      state(
        {
          ...reviewed,
          sightings: [
            { on: 'pointcloud', layer: 'cloud-a', geom: { type: 'point3', p: [3, 4, 5] } },
          ],
        },
        'moved',
      ),
    ).toBeUndefined();
    const decision = reviewed.inspectionReview?.decisions?.[0];
    if (!decision) throw new Error('Expected a saved decision');
    const invalid = {
      ...decision,
      kind: 'draft' as const,
      subject: inspectionSubject(reviewed, 'draft'),
    };
    expect(
      state({ ...reviewed, inspectionReview: { decisions: [invalid] } }, 'draft'),
    ).toBeUndefined();
    expect(
      state(
        { ...reviewed, inspectionReview: { decisions: [{ ...invalid, outcome: 'deferred' }] } },
        'draft',
      ),
    ).toBe('deferred');
  });

  it('checks the entire photo set even beyond the subject length limit', () => {
    const issue = finding();
    const many = (last: string) => ({
      ...issue,
      external: { ...issue.external, snapshots: ['a'.repeat(1000), last] },
    });
    const subject = inspectionSubject(many('north'), 'missing-photo');
    expect(subject.length).toBeLessThanOrEqual(512);
    expect(subject).not.toBe(inspectionSubject(many('south'), 'missing-photo'));
  });

  it('reopens a location decision when the recorded observation or original point changes', () => {
    const issue = finding();
    const moved = { ...issue, external: { ...issue.external, locationCheck: 'moved' as const } };
    const reviewed: Issue = {
      ...moved,
      inspectionReview: {
        decisions: [
          {
            kind: 'moved',
            outcome: 'verified',
            reason: 'Confirmed the wall and seam',
            at: '2026-12-01T01:00:00Z',
            subject: inspectionSubject(moved, 'moved'),
          },
        ],
      },
    };
    const outcome = (patch: Partial<typeof issue.external>) =>
      reviewExceptions({ ...reviewed, external: { ...moved.external, ...patch } }, files).find(
        (e) => e.kind === 'moved',
      )?.decision?.outcome;
    expect(outcome({})).toBe('verified');
    expect(outcome({ flight: 'return-flight' })).toBeUndefined();
    expect(outcome({ snapshots: ['another-shot'] })).toBeUndefined();
    expect(outcome({ capturedAt: '2026-11-01T08:12:00Z' })).toBeUndefined();
    expect(outcome({ locationSourceChanged: true })).toBeUndefined();
    expect(outcome({ locationSourceFingerprint: 'a'.repeat(64) })).toBeUndefined();
    expect(outcome({ originalLocation: null })).toBeUndefined();
  });

  it('keeps changed-source pins in the review queue even when old distances agreed', () => {
    const issue = finding();
    const changed = { ...issue, external: { ...issue.external, locationSourceChanged: true } };
    expect(kinds(changed)).toEqual(['draft', 'unchecked']);
    expect(kinds({ ...changed, sightings: issue.sightings.slice(1) })).toEqual([
      'draft',
      'unplaced',
    ]);
  });
});
