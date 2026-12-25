import type { ProjectManifest } from '@aio/schema';

interface Camera {
  id: string;
  kind: 'main' | 'thermal';
}

/** The other prepared camera for this flight. Clip names are editable and repeat across rooms. */
export function pairedCamera(m: ProjectManifest, layerId: string): Camera | null {
  const active = m.layers.find((l) => l.id === layerId);
  if (active?.kind !== 'video') return null;
  const source = m.spaces?.find((s) => s.id === active.space)?.source;
  if (source?.kind !== 'flyability') return null;
  const copies = source.summary?.videos?.copies;
  let target: Camera;
  if (copies) {
    const from = copies.find((c) => c.layer === layerId);
    if (from?.state !== 'ready') return null;
    const other = copies.find((c) => c.flight === from.flight && c.kind !== from.kind);
    if (other?.state !== 'ready') return null;
    target = { id: other.layer, kind: other.kind };
  } else {
    // The original import format used paired ids and had no video copy summary.
    if (!layerId.endsWith('-video')) return null;
    target = layerId.endsWith('-thermal-video')
      ? { id: layerId.replace(/-thermal-video$/, '-video'), kind: 'main' }
      : { id: layerId.replace(/-video$/, '-thermal-video'), kind: 'thermal' };
  }
  const other = m.layers.find((l) => l.id === target.id);
  if (other?.kind !== 'video' || other.space !== active.space || other.id === active.id)
    return null;
  if (other.flight.startUtcMs !== active.flight.startUtcMs) return null;
  return target;
}
