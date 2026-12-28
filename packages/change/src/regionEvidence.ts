import {
  regionIdentity,
  sameRegionContext,
  regionEvidenceKey,
  type ChangeItem,
  type ChangeSet,
} from '@aio/schema';
export { regionIdentity, sameRegionContext, regionEvidenceKey } from '@aio/schema';

type Region = Extract<ChangeItem, { kind: 'region' }>;

/** Unknown inputs never prove equivalence, including two files from an earlier version. */
function equivalent(a: ChangeSet, x: Region, b: ChangeSet, y: Region): boolean {
  return (
    !!a.reviewEvidence && !!b.reviewEvidence && regionEvidenceKey(a, x) === regionEvidenceKey(b, y)
  );
}

function uniqueRegions(items: readonly ChangeItem[]): Map<string, Region | null> {
  const byShape = new Map<string, Region | null>();
  for (const item of items) {
    if (item.kind !== 'region') continue;
    const key = regionIdentity(item);
    if (key !== null) byShape.set(key, byShape.has(key) ? null : item);
  }
  return byShape;
}

export function mergeRegionEvidence(previous: ChangeSet, next: ChangeSet): ChangeItem[] {
  if (!sameRegionContext(previous, next)) return next.items;
  const old = uniqueRegions(previous.items);
  const fresh = uniqueRegions(next.items);
  return next.items.map((item) => {
    if (item.kind !== 'region') return item;
    const key = regionIdentity(item);
    const before = key === null ? null : old.get(key);
    if (!before || key === null || !fresh.get(key)) return item;
    const previousDiscussionId =
      before.previousDiscussionId ?? (before.id !== item.id ? before.id : undefined);
    const discussion =
      previousDiscussionId && previousDiscussionId !== item.id ? { previousDiscussionId } : {};
    if (equivalent(previous, before, next, item))
      return {
        ...item,
        ...discussion,
        ...(!item.review && before.review ? { review: before.review } : {}),
        ...(!item.aiLabel && before.aiLabel ? { aiLabel: before.aiLabel } : {}),
        ...(!item.previousEvidence && before.previousEvidence
          ? { previousEvidence: before.previousEvidence }
          : {}),
      };
    if (!before.review && !before.aiLabel)
      return {
        ...item,
        ...discussion,
        ...(!item.previousEvidence && before.previousEvidence
          ? { previousEvidence: before.previousEvidence }
          : {}),
      };
    const snapshot = { ...before };
    delete snapshot.previousEvidence;
    delete snapshot.previousDiscussionId;
    return {
      ...item,
      ...discussion,
      previousEvidence: {
        reason:
          previous.reviewEvidence && next.reviewEvidence
            ? ('changed' as const)
            : ('unknown' as const),
        at: next.createdAt,
        item: snapshot,
        ...(previous.reviewEvidence ? { inputs: previous.reviewEvidence.inputs } : {}),
      },
    };
  });
}
