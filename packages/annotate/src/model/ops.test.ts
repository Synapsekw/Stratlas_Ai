import { Issue, type InspectionLocator, type Sighting } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { LATER, NOW, ctx, makeIssue, meshSighting, photoSighting, videoSighting } from '../testing';
import {
  addSighting,
  canTransition,
  createIssue,
  mergeIssues,
  moveSighting,
  nextStatus,
  removeSighting,
  setStatus,
  updateIssue,
  validateIssue,
} from './ops';

describe('inspection review', () => {
  const issue = makeIssue({ sightings: [photoSighting] });
  const photos = [{ layer: 'photos', photo: 'F01' }];
  it('requires a drawn defect and reopens the observation if its last mark is removed', () => {
    const observation = makeIssue({
      title: 'Exposed reinforcement',
      severity: 1,
      external: {
        source: 'flyability',
        poi: '1',
        snapshots: ['F01'],
        wallDistanceM: null,
        hitDistanceM: null,
        locationCheck: 'unchecked',
      },
      sightings: [
        {
          on: 'image',
          layer: 'photos',
          photo: 'F01',
          geom: { type: 'box', x: 0, y: 0, w: 4000, h: 3000 },
        },
      ],
    });
    const patch = { inspectionReview: { classification: 'confirmed' as const } };
    expect(updateIssue(observation, patch, LATER, ctx).ok).toBe(false);
    const marked = addSighting(
      observation,
      {
        on: 'image',
        layer: 'photos',
        photo: 'F01',
        geom: { type: 'box', x: 10, y: 12, w: 28, h: 19 },
      },
      LATER,
    );
    const saved = updateIssue(marked, patch, LATER, ctx);
    if (!saved.ok) throw new Error(saved.error);
    const removed = removeSighting(saved.value, 1, LATER);
    expect(removed.ok && removed.value.inspectionReview?.classification).toBe('observation');
    expect(removed.ok && removed.value.status).toBe('draft');
  });
  const decision = {
    kind: 'video',
    outcome: 'deferred',
    reason: 'Check flight log',
    subject: 'clip',
    at: LATER,
  } as const;
  it('confirms a described and rated observation and can demote it without losing evidence', () => {
    const observation = {
      ...issue,
      status: 'draft' as const,
      title: 'POI-36-1',
      note: 'POI-36-1',
      severity: 'uncertain' as const,
    };
    const inspectionReview = { classification: 'confirmed' as const, photos };
    expect(updateIssue(observation, { inspectionReview }, LATER, ctx).ok).toBe(false);
    expect(updateIssue(observation, { inspectionReview, severity: 1 }, LATER, ctx).ok).toBe(false);
    const saved = updateIssue(
      observation,
      { inspectionReview, severity: 1, title: 'Crack at joint' },
      LATER,
      ctx,
    );
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.value.status).toBe('reviewed');
    expect(saved.value.inspectionReview).toEqual(inspectionReview);
    const back = updateIssue(
      saved.value,
      { inspectionReview: { ...inspectionReview, classification: 'observation' } },
      LATER,
      ctx,
    );
    expect(back.ok && back.value.status).toBe('draft');
    expect(back.ok && back.value.sightings).toEqual(observation.sightings);
    const unrated = updateIssue(saved.value, { severity: 'uncertain' }, LATER, ctx);
    expect(unrated.ok && unrated.value.inspectionReview?.classification).toBe('observation');
  });
  it('round trips the selected evidence, action and decision through normal issue edits', () => {
    const inspectionReview = {
      photos,
      measurementId: 'm1',
      measurementPhoto: photos[0],
      action: 'Inspect seam',
      locator: { component: 'Inlet', landmark: 'Hatch', station: '1 m above floor' },
      decisions: [decision],
    };
    const result = updateIssue(issue, { inspectionReview }, LATER, ctx);
    expect(result.ok && Issue.parse(result.value).inspectionReview).toEqual(inspectionReview);
    expect(result.ok && result.value.updatedAt).toBe(LATER);
    expect(issue.inspectionReview).toBeUndefined();
  });
  it('requires a measurement and a matching sighting for a new photo pairing', () => {
    const photo = { layer: 'photos', photo: 'F01' };
    expect(
      Issue.safeParse({ ...issue, inspectionReview: { measurementPhoto: photo } }).success,
    ).toBe(false);
    const inspectionReview = {
      measurementId: 'm1',
      measurementPhoto: { ...photo, layer: 'elsewhere' },
    };
    expect(updateIssue(issue, { inspectionReview }, LATER, ctx).ok).toBe(false);
  });
  it('requires a matching pin layer for a new camera but keeps an older view editable', () => {
    const locator: InspectionLocator = {
      view: { eye: [0, 1, 2], target: [1, 2, 3], position: [1, 2, 3], layer: 'scan', fov: 40 },
    };
    const patch = { inspectionReview: { locator } };
    expect(updateIssue(issue, patch, LATER, ctx).ok).toBe(false);
    const placed = makeIssue({
      sightings: [
        photoSighting,
        { on: 'pointcloud', layer: 'scan', geom: { type: 'point3', p: [1, 2, 3] } },
      ],
    });
    const saved = updateIssue(placed, patch, LATER, ctx);
    expect(saved.ok && Issue.parse(saved.value).inspectionReview?.locator).toEqual(locator);
    const removed = { ...issue, ...patch };
    expect(
      updateIssue(
        removed,
        { inspectionReview: { locator: { ...locator, landmark: 'South hatch' } } },
        LATER,
        ctx,
      ).ok,
    ).toBe(true);
  });
  it('rejects another finding’s photos, duplicate selections and incomplete decisions', () => {
    expect(
      updateIssue(
        issue,
        { inspectionReview: { photos: [{ layer: 'photos', photo: 'F02' }] } },
        LATER,
        ctx,
      ).ok,
    ).toBe(false);
    for (const inspectionReview of [
      { photos: [...photos, ...photos] },
      { photos: [] },
      { locator: { component: 'X'.repeat(161) } },
      { locator: { view: { eye: [1, 2, 3], target: [1, 2, 3], position: [1, 2, 3], layer: 'l' } } },
      { decisions: [decision, decision] },
      { decisions: [{ ...decision, reason: ' ' }] },
    ]) {
      expect(Issue.safeParse({ ...issue, inspectionReview }).success).toBe(false);
    }
  });
});

describe('createIssue', () => {
  it('creates a draft issue from a sighting with the next code', () => {
    const r = createIssue(
      [makeIssue({ code: 'F01' }), makeIssue({ id: 'i2', code: 'F07' })],
      { sighting: photoSighting, classId: 'blister', severity: 3, author: 'DR', now: NOW, id: 'n' },
      ctx,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({
      id: 'n',
      code: 'F08',
      status: 'draft',
      classId: 'blister',
      severityModelId: 'tank-1-5',
      severity: 3,
      title: 'Coating blister',
      source: 'human',
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(r.value.sightings).toEqual([photoSighting]);
  });

  it('takes the severity model from the class', () => {
    const r = createIssue(
      [],
      { sighting: meshSighting, classId: 'pothole', severity: 2, author: 'DR', now: NOW },
      ctx,
    );
    expect(r.ok && r.value.severityModelId).toBe('road-3');
  });

  it('rejects a severity that is not in the model', () => {
    const r = createIssue(
      [],
      { sighting: meshSighting, classId: 'pothole', severity: 5, author: 'DR', now: NOW },
      ctx,
    );
    expect(r).toEqual({
      ok: false,
      error: 'Issue F01: severity 5 is not in model "Road distress"',
    });
  });

  it('rejects uncertain when the model has no uncertain level', () => {
    const r = createIssue(
      [],
      { sighting: meshSighting, classId: 'pothole', severity: 'uncertain', author: 'DR', now: NOW },
      ctx,
    );
    expect(r.ok).toBe(false);
  });

  it('uses a custom prefix and source', () => {
    const r = createIssue(
      [makeIssue({ code: 'D03' })],
      {
        sighting: meshSighting,
        classId: 'crack',
        severity: 'uncertain',
        author: 'agent',
        now: NOW,
        prefix: 'D',
        source: 'agent',
      },
      ctx,
    );
    expect(r.ok && r.value.code).toBe('D04');
    expect(r.ok && r.value.source).toBe('agent');
  });

  it('rejects an unknown class', () => {
    const r = createIssue(
      [],
      { sighting: meshSighting, classId: 'nope', severity: 3, author: 'DR', now: NOW },
      ctx,
    );
    expect(r).toEqual({ ok: false, error: 'Class "nope" is not in any class catalogue' });
  });
});

describe('validateIssue', () => {
  it('accepts a valid issue', () => {
    expect(validateIssue(makeIssue(), ctx).ok).toBe(true);
  });

  it('rejects a missing severity model', () => {
    const r = validateIssue(makeIssue({ severityModelId: 'gone' }), ctx);
    expect(r).toEqual({
      ok: false,
      error: 'Issue F01: severity model "gone" is not in the project',
    });
  });

  it('rejects a schema violation with a readable message', () => {
    const r = validateIssue(makeIssue({ code: 'bad' }), ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('Issue code must look like F01');
  });
});

describe('sightings', () => {
  it('adds a sighting and touches updatedAt', () => {
    const next = addSighting(makeIssue(), videoSighting, LATER);
    expect(next.sightings).toHaveLength(2);
    expect(next.updatedAt).toBe(LATER);
  });

  it('removes a sighting but never the last one', () => {
    const two = addSighting(makeIssue(), photoSighting, NOW);
    const r = removeSighting(two, 0, LATER);
    expect(r.ok && r.value.sightings).toEqual([photoSighting]);
    const last = removeSighting(makeIssue(), 0, LATER);
    expect(last).toEqual({
      ok: false,
      error: 'Issue F01 needs at least one sighting; delete the issue instead',
    });
  });

  it('rejects an index out of range', () => {
    expect(removeSighting(makeIssue(), 3, LATER).ok).toBe(false);
  });

  it('moves a sighting to another issue (link across datasets)', () => {
    const a = addSighting(makeIssue({ id: 'a' }), photoSighting, NOW);
    const b = makeIssue({ id: 'b', code: 'F02' });
    const r = moveSighting(a, 1, b, LATER);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.from?.sightings).toEqual([meshSighting]);
    expect(r.value.to.sightings).toEqual([meshSighting, photoSighting]);
  });

  it('moving the last sighting empties the source issue', () => {
    const a = makeIssue({ id: 'a', sightings: [photoSighting] });
    const b = makeIssue({ id: 'b', code: 'F02' });
    const r = moveSighting(a, 0, b, LATER);
    expect(r.ok && r.value.from).toBeNull();
  });

  it('merges all sightings of one issue into another', () => {
    const a = makeIssue({ id: 'a' });
    const b = makeIssue({ id: 'b', code: 'F02', sightings: [photoSighting, videoSighting] });
    const merged = mergeIssues(a, b, LATER);
    expect(merged.sightings).toEqual([meshSighting, photoSighting, videoSighting]);
    expect(merged.note).toContain('Merged F02');
  });

  const areaFrom = (i: number): Sighting => ({
    on: 'mesh',
    layer: 'tank',
    geom: {
      type: 'spolygon',
      points: [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 1],
      ],
    },
    from: { sighting: i },
  });

  it('removeSighting reindexes from', () => {
    const issue = makeIssue({ sightings: [meshSighting, photoSighting, areaFrom(1)] });
    const r = removeSighting(issue, 0, LATER);
    expect(r.ok && r.value.sightings).toEqual([photoSighting, areaFrom(0)]);
  });

  it('mergeIssues shifts from by the sightings already there', () => {
    const target = makeIssue({ id: 't', sightings: [meshSighting, videoSighting] });
    const source = makeIssue({ id: 's', code: 'F02', sightings: [photoSighting, areaFrom(0)] });
    expect(mergeIssues(target, source, LATER).sightings.slice(2)).toEqual([
      photoSighting,
      areaFrom(2),
    ]);
  });

  it('moveSighting drops from on the moved sighting and reindexes the rest', () => {
    const from = makeIssue({ id: 'a', sightings: [videoSighting, photoSighting, areaFrom(1)] });
    const to = makeIssue({ id: 'b', code: 'F02', sightings: [meshSighting] });
    const plain: Sighting = {
      on: 'mesh',
      layer: 'tank',
      geom: {
        type: 'spolygon',
        points: [
          [0, 0, 0],
          [1, 0, 0],
          [1, 0, 1],
        ],
      },
    };
    const r = moveSighting(from, 2, to, LATER);
    expect(r.ok && r.value.to.sightings[1]).toEqual(plain);
    const moved = moveSighting(from, 0, to, LATER);
    expect(moved.ok && moved.value.from?.sightings).toEqual([photoSighting, areaFrom(0)]);
  });
});

describe('status workflow', () => {
  it('moves forward one step at a time', () => {
    expect(canTransition('draft', 'reviewed')).toBe(true);
    expect(canTransition('reviewed', 'approved')).toBe(true);
    expect(canTransition('approved', 'closed')).toBe(true);
    expect(canTransition('draft', 'approved')).toBe(false);
    expect(canTransition('draft', 'closed')).toBe(false);
  });

  it('can step back one level to reopen', () => {
    expect(canTransition('closed', 'approved')).toBe(true);
    expect(canTransition('reviewed', 'draft')).toBe(true);
    expect(canTransition('closed', 'draft')).toBe(false);
  });

  it('names the next status', () => {
    expect(nextStatus('draft')).toBe('reviewed');
    expect(nextStatus('closed')).toBeNull();
  });

  it('sets a status or explains why not', () => {
    const r = setStatus(makeIssue(), 'reviewed', LATER);
    expect(r.ok && r.value.status).toBe('reviewed');
    expect(setStatus(makeIssue(), 'closed', LATER)).toEqual({
      ok: false,
      error: 'Issue F01 cannot go from draft to closed',
    });
  });
});

describe('updateIssue', () => {
  it('changes class and follows its severity model', () => {
    const r = updateIssue(makeIssue(), { classId: 'pothole', severity: 3 }, LATER, ctx);
    expect(r.ok && r.value.severityModelId).toBe('road-3');
    expect(r.ok && r.value.updatedAt).toBe(LATER);
  });

  it('validates the change', () => {
    const r = updateIssue(makeIssue(), { classId: 'pothole' }, LATER, ctx);
    expect(r.ok).toBe(false);
  });

  it('edits title and note', () => {
    const r = updateIssue(makeIssue(), { title: 'New', note: 'n' }, LATER, ctx);
    expect(r.ok && r.value.title).toBe('New');
    expect(r.ok && r.value.note).toBe('n');
  });
});
