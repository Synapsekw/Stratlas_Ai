import { inferChangeScope, type ChangeItem, type ChangeSet } from './change';

type Region = Extract<ChangeItem, { kind: 'region' }>;

/** A comparison key, not a security signature. Object order and missing optional keys do not matter. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    entries.sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return value === undefined ? 'null' : JSON.stringify(value);
}

function canonicalRing(points: readonly (readonly number[])[], scale: number): string | null {
  let ring = points.map((p) => p.map((n) => Math.floor(n * scale + 0.5) + 0));
  if (ring.some((p) => p.some((n) => !Number.isFinite(n)))) return null;
  ring = ring.filter((p, i) => i === 0 || stable(p) !== stable(ring[i - 1]));
  if (ring.length > 1 && stable(ring[0]) === stable(ring.at(-1))) ring.pop();
  if (ring.length < 3) return null;
  // Polygon vertices are unique in the producers' simple outlines. Compare all tied minima so
  // an older file with a repeated non-adjacent vertex has no start/winding-dependent identity.
  let best: string | null = null;
  for (const direction of [ring, [...ring].reverse()]) {
    const keys = direction.map(stable);
    const first = [...keys].sort()[0];
    for (let i = 0; i < direction.length; i += 1) {
      if (keys[i] !== first) continue;
      const key = stable([...direction.slice(i), ...direction.slice(0, i)]);
      if (best === null || key < best) best = key;
    }
  }
  return best;
}

/** Exact identity at the precision producers already save. No centroid/overlap fallback. */
export function regionIdentity(item: ChangeItem): string | null {
  if (item.kind !== 'region') return null;
  if (item.outlineLocal) {
    const ring = canonicalRing(
      item.outlineLocal.map(([x, , z]) => [x, z]),
      1000,
    );
    return ring === null ? null : `local:${ring}`;
  }
  if (item.outline) {
    const ring = canonicalRing(item.outline, 100_000_000);
    return ring === null ? null : `wgs84:${ring}`;
  }
  return null;
}

function paramsOf(set: ChangeSet): Record<string, unknown> {
  const params = { ...set.run?.params };
  delete params.out;
  const scope = inferChangeScope(set);
  if (scope) params.scope = { id: scope.id };
  if (Array.isArray(params.areas))
    params.areas = params.areas.map((area: unknown) => {
      if (area === null || typeof area !== 'object' || Array.isArray(area)) return area;
      const copy = { ...area };
      delete (copy as Record<string, unknown>).name;
      return copy;
    });
  return params;
}

export function sameRegionContext(a: ChangeSet, b: ChangeSet): boolean {
  return (
    a.id === b.id &&
    a.from === b.from &&
    a.to === b.to &&
    a.producer === b.producer &&
    inferChangeScope(a)?.id === inferChangeScope(b)?.id
  );
}

/** The saved evidence as it stands, also usable to reject an AI answer after a rerun. */
export function regionEvidenceKey(set: ChangeSet, item: Region): string {
  return stable({
    from: set.from,
    to: set.to,
    producer: set.producer,
    scope: inferChangeScope(set)?.id,
    inputs: set.reviewEvidence,
    params: paramsOf(set),
    lineUp: set.lineUp,
    lineUpTurn: set.lineUpTurn,
    registration: set.registration,
    coverage: set.coverage,
    item: {
      verdict: item.verdict,
      method: item.method,
      score: item.score,
      areaM2: item.areaM2,
      volume: item.volume,
      distance: item.distance,
      at: item.at,
      bounds: item.bounds,
      outlineLocal: item.outlineLocal ? canonicalRing(item.outlineLocal, 1000) : undefined,
      outline: item.outline ? canonicalRing(item.outline, 100_000_000) : undefined,
    },
  });
}
