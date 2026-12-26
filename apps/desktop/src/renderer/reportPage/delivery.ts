import {
  inspectionEvidence,
  measurementPhoto,
  type ReportModel,
  type ReportRow,
} from '@aio/project/export';
import {
  isConfirmedFinding,
  InspectionPrintRevision,
  spaceOfIssue,
  spaceOfLayer,
  type Issue,
  type Layer,
  type ProjectManifest,
  type SurveyMeasurement,
} from '@aio/schema';
import { t } from '@aio/ui';
import { measurementBelongs } from '../inspectionReview/measurement';
import type { InspectionPrint } from './reviewPrint';

interface Scope {
  manifest: ProjectManifest;
  /** May contain registration fallback scans that must never enter printed layer summaries. */
  scene: ProjectManifest;
  issues: Issue[];
  delivery?: InspectionPrintRevision;
}

const key = (layer: string, photo: string) => JSON.stringify([layer, photo]);

/** Only run after verifiedIssues checked the complete file and resolved the exact selection. */
export function deliveryScope(
  params: URLSearchParams,
  manifest: ProjectManifest,
  issues: Issue[],
  linked: readonly SurveyMeasurement[] = [],
): Scope {
  const raw = params.get('delivery');
  if (raw === null) return { manifest, scene: manifest, issues };
  const delivery = InspectionPrintRevision.parse(JSON.parse(raw));
  const ids = new Set(params.get('ids')?.split(','));
  const roomIds = new Set(delivery.spaceIds);
  const rooms = (manifest.spaces ?? []).filter(
    (room) => roomIds.has(room.id) && room.source?.kind === 'flyability' && !room.source.pending,
  );
  if (
    !params.get('revision') ||
    !issues.length ||
    ids.size !== issues.length ||
    rooms.length !== roomIds.size ||
    issues.some((i) => !ids.has(i.id))
  )
    throw new Error(t('inspectionPrint.invalidScope'));

  const flights = new Map<string, Set<string>>();
  const videos = new Set<string>();
  const photos = new Set<string>();
  const selected = issues.map((issue) => {
    const room = spaceOfIssue(manifest, issue);
    if (
      !isConfirmedFinding(issue) ||
      !roomIds.has(room) ||
      (issue.status !== 'approved' && issue.status !== 'closed')
    )
      throw new Error(t('inspectionPrint.invalidScope'));
    const active = flights.get(room) ?? new Set<string>();
    if (issue.external?.flight) active.add(issue.external.flight);
    flights.set(room, active);
    if (issue.external?.video) videos.add(issue.external.video.layer);
    const chosen = new Set<string>();
    for (const pick of inspectionEvidence(manifest, issue)) {
      if (!pick.item) throw new Error(t('inspectionPrint.badPhoto', { code: issue.code }));
      chosen.add(key(pick.layer, pick.photo));
      photos.add(key(pick.layer, pick.photo));
    }
    const sightings = issue.sightings.filter((s) =>
      s.on === 'image'
        ? chosen.has(key(s.layer, s.photo))
        : manifest.layers.some((l) => l.id === s.layer && spaceOfLayer(l, manifest) === room),
    );
    const scopedIssue = { ...issue, space: room, sightings };
    if (!isConfirmedFinding(scopedIssue))
      throw new Error(t('inspectionPrint.needsMark', { code: issue.code }));
    return scopedIssue;
  });
  if (flights.size !== roomIds.size) throw new Error(t('inspectionPrint.invalidScope'));
  const spaces = rooms.map((room) => {
    const source = room.source;
    const summary = source?.summary;
    const active = flights.get(room.id);
    if (!summary) return room;
    const copies = summary.videos?.copies?.filter((c) => active?.has(c.flight));
    for (const c of copies ?? []) videos.add(c.layer);
    return {
      ...room,
      source: {
        ...source,
        summary: {
          ...summary,
          flights: summary.flights?.filter((f) => active?.has(f.id)),
          videos: summary.videos ? { ...summary.videos, copies } : undefined,
        },
      },
    };
  });
  const scans = new Set(
    selected.flatMap((i) => i.sightings.filter((s) => s.on === 'pointcloud').map((s) => s.layer)),
  );
  for (const m of linked) if (m.source) scans.add(m.source.layer);
  for (const [room, active] of flights) {
    scans.add(room + '-merged');
    for (const id of active) scans.add(room + '-' + id.slice(0, 8) + '-cloud');
  }
  const fallback: Layer[] = [];
  const layers: Layer[] = [];
  for (const layer of manifest.layers) {
    const room = spaceOfLayer(layer, manifest);
    if (!roomIds.has(room)) continue;
    switch (layer.kind) {
      case 'photos': {
        const items = layer.items.filter((p) => photos.has(key(layer.id, p.id)));
        if (items.length) layers.push({ ...layer, items });
        break;
      }
      case 'flightline':
        if (flights.get(room)?.has(layer.flight)) layers.push(layer);
        break;
      case 'video':
        if (videos.has(layer.id)) layers.push(layer);
        break;
      case 'pointcloud':
        // Same stable Inspector IDs as inspectionCloudSets. Never use editable layer names.
        if (scans.has(layer.id)) layers.push(layer);
        else if (layer.id.startsWith(room + '-') && layer.id.endsWith('-cloud'))
          fallback.push(layer);
        break;
    }
  }
  const captures = manifest.captures.filter((c) => layers.some((l) => l.capture === c.id));
  const scoped = { ...manifest, spaces, layers, captures };
  return {
    delivery,
    issues: selected,
    manifest: scoped,
    scene: fallback.length ? { ...scoped, layers: [...layers, ...fallback] } : scoped,
  };
}

/** Only same-room measurements explicitly linked to a printed finding are report material. */
export function issuedMeasurements(
  manifest: ProjectManifest,
  issues: readonly Issue[],
  measurements: readonly SurveyMeasurement[],
): SurveyMeasurement[] {
  const linked = new Set<SurveyMeasurement>();
  for (const issue of issues) {
    const id = issue.inspectionReview?.measurementId;
    if (!id) continue;
    const found = measurements.filter((m) => m.id === id && measurementBelongs(m, issue, manifest));
    if (
      found.length !== 1 ||
      !found[0] ||
      (issue.inspectionReview?.measurementPhoto && !measurementPhoto(manifest, issue))
    )
      throw new Error(t('inspectionPrint.badMeasurement', { code: issue.code }));
    linked.add(found[0]);
  }
  return [...linked];
}

/** Drafts may explain absent pictures. An issued page may not silently substitute evidence. */
export function validateIssuedEvidence(
  row: Pick<ReportRow, 'code' | 'position'>,
  evidence: InspectionPrint | undefined,
) {
  if (!evidence || evidence.photos.some((p) => !p.src))
    throw new Error(t('inspectionPrint.badPhoto', { code: row.code }));
  if (row.position && (!evidence.views?.overview || !evidence.views.detail))
    throw new Error(t('inspectionPrint.badView', { code: row.code }));
}

export function revisionLabel(d: InspectionPrintRevision): string {
  return t('inspectionPrint.issued', { id: d.reportId, revision: String(d.revision) });
}

export function revisionDetails(d: InspectionPrintRevision, m: ReportModel): [string, string][] {
  return [
    [t('inspectionPrint.issuedOn'), d.issuedAt.slice(0, 10)],
    [t('fly.report.scope'), (m.groups ?? []).map((g) => g.name).join(', ')],
    [t('inspectionPrint.prepared'), d.preparedBy],
    [t('inspectionPrint.reviewed'), d.reviewedBy],
    [t('inspectionPrint.approved'), d.approvedBy],
    [t('inspectionPrint.change'), d.reason],
  ];
}
