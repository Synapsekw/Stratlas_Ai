import type { Issue, InspectionReview } from './annotation';
import type { ProjectManifest } from './manifest';
import { spaceOfIssue } from './spaces';

export type InspectionKind = NonNullable<InspectionReview['classification']>;

export function describesDefect(text: string): boolean {
  const value = text.trim();
  return (
    !!value &&
    !/^(?:poi(?:[\s_-]*\d+)*|finding|observation|photo|[a-z]{1,3}\d{2,4}|none|n\/a|unknown)$/i.test(
      value,
    )
  );
}

/** A cast pin or an old compatibility rectangle cannot establish where a defect is. */
export function defectMarks(issue: Issue) {
  return issue.sightings.filter(
    (s): s is Extract<Issue['sightings'][number], { on: 'image' }> =>
      s.on === 'image' &&
      !s.evidenceOnly &&
      s.geom.type !== 'mask' &&
      (!issue.external || s.geom.type !== 'box' || !!s.drawn),
  );
}

export function hasDefectMark(issue: Issue): boolean {
  if (defectMarks(issue).length) return true;
  // A directly placed 3D finding can be the only evidence in a scan-only project.
  return (
    !issue.external &&
    !issue.sightings.some((s) => s.on === 'image') &&
    issue.sightings.some((s) => s.on === 'pointcloud' && !s.from)
  );
}

/** Explicit confirmation, a description and a rating are all required. Approval stays separate. */
export function isConfirmedFinding(issue: Issue): boolean {
  return (
    issue.inspectionReview?.classification === 'confirmed' &&
    issue.status !== 'draft' &&
    issue.severity !== 'uncertain' &&
    hasDefectMark(issue) &&
    (describesDefect(issue.title) || describesDefect(issue.note))
  );
}

/** null keeps ordinary map, road and other non-inspection records on their existing workflow. */
export function inspectionKind(m: ProjectManifest, i: Issue): InspectionKind | null {
  if (!i.external && !i.inspectionReview?.classification && m.purpose !== 'confined-space') {
    const room = spaceOfIssue(m, i);
    if (!m.spaces?.some((s) => s.id === room && s.source?.kind === 'flyability')) return null;
  }
  if (i.inspectionReview?.classification === 'reference') return 'reference';
  return isConfirmedFinding(i) ? 'confirmed' : 'observation';
}

export interface InspectionCounts {
  confirmed: number;
  observations: number;
  references: number;
  photos: number;
}

/** Count unique linked photographs in the input scope, including evidence still awaiting review. */
export function inspectionScope(m: ProjectManifest, records: readonly Issue[]) {
  const photos = new Set<string>();
  const reportable: Issue[] = [];
  const counts: InspectionCounts = { confirmed: 0, observations: 0, references: 0, photos: 0 };
  let inspection = m.purpose === 'confined-space';
  for (const i of records) {
    const kind = inspectionKind(m, i);
    if (kind === null || kind === 'confirmed') reportable.push(i);
    if (kind === null) continue;
    inspection = true;
    if (kind === 'reference') counts.references++;
    else if (kind === 'observation') counts.observations++;
    else counts.confirmed++;
    for (const s of i.sightings)
      if (s.on === 'image') photos.add(JSON.stringify([s.layer, s.photo]));
  }
  counts.photos = photos.size;
  return { reportable, review: inspection ? counts : undefined };
}
