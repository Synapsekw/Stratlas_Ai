import { ChangeVerdict, regionEvidenceKey, regionIdentity, type ChangeSet } from '@aio/schema';
import { contentHash } from './hash';

/**
 * Bind a region review to producer evidence, independently of its geometric id. Known inputs
 * and unique usable geometry can prove equivalence across reruns. Otherwise new reviews may
 * only share the exact saved artifact, including its run timestamp. Unknown/ambiguous reruns
 * are never treated as equivalent.
 * Human review/AI/history fields and derived register counts do not change the artifact.
 */
export function regionReviewBindings(set: ChangeSet): ReadonlyMap<string, string> {
  const regions = set.items.filter((item) => item.kind === 'region');
  if (regions.length === 0) return new Map();
  const shapes = new Map(regions.map((item) => [item.id, regionIdentity(item)]));
  const counts = new Map<string, number>();
  for (const shape of shapes.values())
    if (shape !== null) counts.set(shape, (counts.get(shape) ?? 0) + 1);
  let artifact: string | undefined;
  return new Map(
    regions.map((item) => {
      const shape = shapes.get(item.id);
      if (set.reviewEvidence && shape && counts.get(shape) === 1)
        return [
          item.id,
          contentHash({ version: 'region-evidence-v1', key: regionEvidenceKey(set, item) }),
        ];
      // Hash an exact artifact once per file, not once per ambiguous or legacy region.
      artifact ??= exactArtifactEvidence(set);
      return [item.id, artifact];
    }),
  );
}

function exactArtifactEvidence(set: ChangeSet): string {
  const artifact = {
    ...set,
    stats: Object.fromEntries(
      Object.entries(set.stats).filter(
        ([key]) => !(['items', 'open', ...ChangeVerdict.options] as string[]).includes(key),
      ),
    ),
    items: set.items.map((entry) => {
      const producer = { ...entry };
      delete producer.review;
      if (producer.kind === 'region') {
        delete producer.aiLabel;
        delete producer.previousEvidence;
        delete producer.previousDiscussionId;
      }
      return producer;
    }),
  };
  return contentHash({ version: 'exact-artifact-v1', artifact });
}
