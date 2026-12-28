import { diffRecordFile } from '@aio/journal';
import { ChangeSet, type ChangeReview } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { createInbox } from './inbox';
import { TeamSim } from './testing/generator';

const PATH = 'change/a-b-raster.json';
const AT = '2026-12-26T08:00:00Z';
const LATER = '2026-12-26T08:02:00Z';
const REVIEW: ChangeReview = {
  status: 'dismissed',
  by: 'Reviewer',
  at: '2026-12-26T08:01:00Z',
  note: 'Shadow in the old run',
  issueId: 'old-issue',
};

function region(): ChangeSet {
  return ChangeSet.parse({
    schema: 'aio.change/1',
    id: 'a-b-raster',
    producer: 'change.raster',
    from: 'a',
    to: 'b',
    layers: [],
    stats: {},
    createdAt: AT,
    reviewEvidence: { version: 1, algorithm: 'region-evidence-v1', inputs: 'source-a' },
    items: [
      {
        id: 'region:g1-1234',
        kind: 'region',
        verdict: 'changed',
        score: 0.5,
        outlineLocal: [
          [0, 0, 0],
          [0, 0, 1],
          [1, 0, 0],
        ],
      },
    ],
  });
}

function reviewed(source: ChangeSet, review = REVIEW): ChangeSet {
  return { ...source, items: source.items.map((item) => ({ ...item, review })) };
}

function first(set: ChangeSet) {
  const item = set.items[0];
  if (!item) throw new Error('Test fixture needs its region');
  return item;
}

function replaceInputs(set: ChangeSet, inputs: string) {
  if (!set.reviewEvidence) throw new Error('Test fixture needs known inputs');
  set.reviewEvidence.inputs = inputs;
}

function writeReview(sim: TeamSim, source: ChangeSet, review = REVIEW, who = 0): void {
  for (const draft of diffRecordFile(PATH, source, reviewed(source, review))) {
    sim.write(who, draft.kind, draft.target, draft.payload);
  }
}

/** Production diff, sealed journal, sync, inbox and strict file parsing; only storage is in memory. */
function receiver(sim: TeamSim, source: ChangeSet) {
  let file = JSON.stringify(source);
  const inbox = createInbox({
    ops: () => Promise.resolve(sim.known(1)),
    viewer: sim.person(1).actor,
    append: (draft) => {
      sim.write(1, draft.kind, draft.target, draft.payload);
      return Promise.resolve();
    },
    read: (path) => Promise.resolve(path === PATH ? file : null),
    write: (files) => {
      for (const out of files) if (out.path === PATH) file = out.text;
      return Promise.resolve();
    },
  });
  return {
    inbox,
    async refresh() {
      sim.syncAll();
      const result = await inbox.refresh();
      expect(result.problems).toEqual([]);
      return ChangeSet.parse(JSON.parse(file));
    },
  };
}

describe('region review journal evidence', () => {
  it.each(['origin', 'receiver', 'both', 'missing outline'])(
    'rejects rerun replay when unique usable geometry is unavailable at %s',
    async (where) => {
      const sim = new TeamSim({ people: 2 });
      const before = region();
      const next = region();
      next.createdAt = LATER;
      if (where === 'origin' || where === 'both')
        before.items.push({ ...first(before), id: 'region:g1-duplicate' });
      if (where === 'receiver' || where === 'both')
        next.items.push({ ...first(next), id: 'region:g1-duplicate' });
      if (where === 'missing outline') {
        for (const set of [before, next]) {
          const item = first(set);
          if (item.kind === 'region') delete item.outlineLocal;
        }
      }
      const saved = {
        ...before,
        items: before.items.map((item, index) =>
          index === 0 ? { ...item, review: REVIEW } : item,
        ),
      };
      for (const draft of diffRecordFile(PATH, before, saved))
        sim.write(0, draft.kind, draft.target, draft.payload);
      const out = await receiver(sim, next).refresh();
      expect(out.items.every((item) => item.review === undefined)).toBe(true);
    },
  );

  it.each(['duplicate', 'missing outline'])(
    'shares a new review within the exact same ambiguous artifact (%s)',
    async (shape) => {
      const sim = new TeamSim({ people: 2 });
      const before = region();
      if (shape === 'duplicate') before.items.push({ ...first(before), id: 'region:g1-duplicate' });
      else {
        const item = first(before);
        if (item.kind === 'region') delete item.outlineLocal;
      }
      writeReview(sim, before);
      const out = await receiver(sim, before).refresh();
      expect(out.items.every((item) => item.review?.status === 'dismissed')).toBe(true);
    },
  );

  it('does not reactivate a dismissed review preserved as a previous evidence snapshot', async () => {
    const sim = new TeamSim({ people: 2 });
    const before = region();
    writeReview(sim, before);
    const next = region();
    next.createdAt = LATER;
    first(next).score = 0.9;
    const reopened = ChangeSet.parse({
      ...next,
      items: next.items.map((item) => ({
        ...item,
        previousEvidence: { reason: 'changed', at: LATER, item: reviewed(before).items[0] },
      })),
    });
    expect(reopened.items[0]?.review).toBeUndefined();
    const out = await receiver(sim, reopened).refresh();
    expect(out.items[0]?.review).toBeUndefined();
    expect(out.items[0]).toMatchObject({ previousEvidence: { item: { review: REVIEW } } });
  });

  it('rejects a remote-only review of changed inputs without a local previous snapshot', async () => {
    const sim = new TeamSim({ people: 2 });
    writeReview(sim, region());
    const next = region();
    replaceInputs(next, 'source-b');
    const out = await receiver(sim, next).refresh();
    expect(out.items[0]?.review).toBeUndefined();
    expect(out.items[0]).not.toHaveProperty('previousEvidence');
  });

  it('shares a review across an equivalent known rerun with a different ring ordering', async () => {
    const sim = new TeamSim({ people: 2 });
    writeReview(sim, region());
    const next = region();
    next.createdAt = LATER;
    const item = next.items[0];
    if (item?.kind === 'region') item.outlineLocal?.reverse();
    expect((await receiver(sim, next).refresh()).items[0]?.review).toEqual(REVIEW);
  });

  it('shares a newly written review of the exact same legacy artifact', async () => {
    const sim = new TeamSim({ people: 2 });
    const legacy = region();
    delete legacy.reviewEvidence;
    writeReview(sim, legacy);
    expect((await receiver(sim, legacy).refresh()).items[0]?.review).toEqual(REVIEW);
  });

  it('shares a legacy review when saving also updates derived review statistics', async () => {
    const sim = new TeamSim({ people: 2 });
    const legacy = region();
    delete legacy.reviewEvidence;
    const saved = reviewed(legacy);
    saved.stats = { ...saved.stats, items: 1, open: 0, changed: 1 };
    for (const draft of diffRecordFile(PATH, legacy, saved))
      sim.write(0, draft.kind, draft.target, draft.payload);
    expect((await receiver(sim, legacy).refresh()).items[0]?.review).toEqual(REVIEW);
  });

  it('does not treat a read-only previous discussion link as different legacy evidence', async () => {
    const sim = new TeamSim({ people: 2 });
    const legacy = region();
    delete legacy.reviewEvidence;
    writeReview(sim, legacy);
    const received = structuredClone(legacy);
    const item = first(received);
    if (item.kind !== 'region') throw new Error('Expected a region fixture');
    item.previousDiscussionId = 'region:1';
    const out = await receiver(sim, received).refresh();
    expect(first(out).review).toEqual(REVIEW);
    expect(first(out)).toHaveProperty('previousDiscussionId', 'region:1');
  });

  it.each(['timestamp', 'score', 'known inputs'])(
    'does not replay a newly bound legacy review after a replacement changes %s',
    async (changed) => {
      const sim = new TeamSim({ people: 2 });
      const legacy = region();
      delete legacy.reviewEvidence;
      writeReview(sim, legacy);
      const next = structuredClone(legacy);
      if (changed === 'timestamp') next.createdAt = LATER;
      if (changed === 'score') first(next).score = 0.9;
      if (changed === 'known inputs')
        next.reviewEvidence = { version: 1, algorithm: 'region-evidence-v1', inputs: 'source-a' };
      expect((await receiver(sim, next).refresh()).items[0]?.review).toBeUndefined();
    },
  );

  it.each([true, false])(
    'keeps an old unbound review history-only (known inputs: %s)',
    async (known) => {
      const sim = new TeamSim({ people: 2 });
      const current = region();
      if (!known) delete current.reviewEvidence;
      const target = { rec: 'change-item', id: first(current).id, in: current.id };
      sim.write(0, 'change.review', target, { set: { review: REVIEW } });
      const copy = receiver(sim, current);
      expect((await copy.refresh()).items[0]?.review).toBeUndefined();
      const projection = await copy.inbox.inspect();
      expect(projection.history(target, 'note')).toEqual([
        expect.objectContaining({ value: REVIEW.note }),
      ]);
    },
  );

  it('does not let a later old-evidence write replace or contaminate a new review', async () => {
    const sim = new TeamSim({ people: 2 });
    const next = region();
    replaceInputs(next, 'source-b');
    const currentReview: ChangeReview = { status: 'confirmed', by: 'Current reviewer', at: LATER };
    writeReview(sim, next, currentReview, 1);
    writeReview(sim, region());
    const copy = receiver(sim, next);
    expect((await copy.refresh()).items[0]?.review).toEqual(currentReview);
    expect((await copy.refresh()).items[0]?.review).toEqual(currentReview);
    const projection = await copy.inbox.inspect();
    expect(projection.conflicts).toEqual([]);
  });

  it('keeps conflict resolution bound to the same evidence', async () => {
    const sim = new TeamSim({ people: 2 });
    const source = region();
    const confirmed: ChangeReview = { status: 'confirmed', by: 'Other reviewer', at: LATER };
    writeReview(sim, source);
    writeReview(sim, source, confirmed, 1);
    const copy = receiver(sim, source);
    await copy.refresh();
    const listed = await copy.inbox.conflicts();
    if (!listed.ok) throw new Error(listed.error);
    const conflict = listed.conflicts.find((entry) => entry.field === 'status');
    expect(conflict).toBeDefined();
    if (!conflict) throw new Error('Expected the concurrent review conflict');
    expect(await copy.inbox.resolve({ conflict: conflict.id, choice: 'theirs' })).toEqual({
      ok: true,
    });
    expect((await copy.refresh()).items[0]?.review?.status).toBe('dismissed');
    const changed = region();
    first(changed).score = 0.9;
    expect((await receiver(sim, changed).refresh()).items[0]?.review).toBeUndefined();
  });

  it('keeps producer fields out of reviews when a newly journaled result is reviewed', async () => {
    const sim = new TeamSim({ people: 2 });
    const source = region();
    for (const draft of diffRecordFile(PATH, null, source))
      sim.write(0, draft.kind, draft.target, draft.payload);
    writeReview(sim, source);
    expect((await receiver(sim, source).refresh()).items[0]?.review).toEqual(REVIEW);
  });

  it('does not restore a cleared note or issue link from an earlier whole review', async () => {
    const sim = new TeamSim({ people: 2 });
    const source = region();
    writeReview(sim, source);
    const nextReview: ChangeReview = { status: 'open', by: 'Reviewer', at: LATER };
    for (const draft of diffRecordFile(PATH, reviewed(source), reviewed(source, nextReview)))
      sim.write(0, draft.kind, draft.target, draft.payload);
    expect((await receiver(sim, source).refresh()).items[0]?.review).toEqual(nextReview);
  });

  it('keeps a new review when a producer rerun removes only the old evidence review', async () => {
    const sim = new TeamSim({ people: 2 });
    const before = reviewed(region());
    const next = region();
    first(next).score = 0.9;
    next.createdAt = LATER;
    const currentReview: ChangeReview = { status: 'confirmed', by: 'Current reviewer', at: LATER };
    writeReview(sim, next, currentReview, 1);
    for (const draft of diffRecordFile(PATH, before, next))
      sim.write(0, draft.kind, draft.target, draft.payload);
    expect((await receiver(sim, next).refresh()).items[0]?.review).toEqual(currentReview);
  });

  it('preserves ordinary non-region review replay without a new evidence binding', async () => {
    const sim = new TeamSim({ people: 2 });
    const source = region();
    source.items = [{ id: 'issue:one', kind: 'issue', verdict: 'new' }];
    delete source.reviewEvidence;
    writeReview(sim, source);
    expect((await receiver(sim, source).refresh()).items[0]?.review).toEqual(REVIEW);
  });
});
