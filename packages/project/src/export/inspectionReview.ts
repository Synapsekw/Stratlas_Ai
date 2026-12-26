import {
  defectMarks,
  findingLocationState,
  type InspectionReviewDecision,
  type InspectionReviewKind,
  type Issue,
} from '@aio/schema';

export interface InspectionException {
  kind: InspectionReviewKind;
  subject: string;
  /** Omitted if the decision concerned earlier evidence, or there is no decision yet. */
  decision?: InspectionReviewDecision;
}

export interface InspectionFiles {
  missingPhotos: ReadonlySet<string>;
  unavailableVideos: ReadonlySet<string>;
}

function evidence(issue: Issue, kind: InspectionReviewKind) {
  const ext = issue.external;
  switch (kind) {
    case 'draft':
      return [
        issue.status,
        issue.title,
        issue.note,
        issue.classId,
        issue.severityModelId,
        issue.severity,
      ];
    case 'unrated':
      return [issue.severity, issue.classId, issue.severityModelId, issue.title];
    case 'missing-photo':
      return [
        ext?.snapshots,
        issue.inspectionReview?.photos?.map((p) => [p.layer, p.photo]),
        issue.sightings.flatMap((s) => (s.on === 'image' ? [[s.layer, s.photo]] : [])),
      ];
    case 'video':
      return [ext?.flight, ext?.capturedAt, ext?.video?.layer, ext?.video?.t];
    default:
      return [
        ext?.locationCheck,
        ext?.wallDistanceM,
        ext?.hitDistanceM,
        issue.sightings.flatMap((s) =>
          s.on === 'pointcloud' && s.geom.type === 'point3' ? [[s.layer, s.geom.p]] : [],
        ),
        // A POI can move to a different observation while the saved coordinates stay the same.
        // A package may intentionally omit the recording, so bind to the source observation.
        ext?.flight,
        ext?.snapshots,
        ext?.capturedAt,
        ext?.locationSourceChanged === true,
        ext?.locationSourceFingerprint,
        ext?.originalLocation === undefined
          ? []
          : ext.originalLocation === null
            ? null
            : [
                ext.originalLocation.layer,
                ext.originalLocation.p,
                ext.originalLocation.locationCheck,
                ext.originalLocation.hitDistanceM,
              ],
      ];
  }
}

/** Bind a decision to the actual evidence, never to updatedAt (saving the decision changes it). */
export function inspectionSubject(issue: Issue, kind: InspectionReviewKind): string {
  const value = JSON.stringify([
    1,
    issue.id,
    issue.space,
    issue.external?.poi,
    kind,
    evidence(issue, kind),
  ]);
  if (value.length <= 512) return value;
  // A long photo list or note must fit the same field without losing changes near the end.
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < value.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(value.charCodeAt(i))) * 0x100000001b3n);
  }
  return 'v1:' + hash.toString(16);
}

export function canVerifyException(kind: InspectionReviewKind): boolean {
  return kind !== 'draft' && kind !== 'unrated';
}

/** The register, report preview and delivery must all classify the pin in the same way. */
export function reviewExceptions(issue: Issue, files: InspectionFiles): InspectionException[] {
  if (issue.inspectionReview?.classification === 'reference') return [];
  const entries: InspectionException[] = [];
  const add = (kind: InspectionReviewKind) => {
    const subject = inspectionSubject(issue, kind);
    const decision = issue.inspectionReview?.decisions?.find(
      (d) =>
        d.kind === kind &&
        d.subject === subject &&
        d.reason.trim() &&
        (d.outcome === 'deferred' || canVerifyException(kind)),
    );
    entries.push(decision ? { kind, subject, decision } : { kind, subject });
  };
  if (issue.status === 'draft') add('draft');
  if (issue.severity === 'uncertain') add('unrated');
  const ext = issue.external;
  if (ext?.source !== 'flyability') return entries;
  const selected = issue.inspectionReview?.photos;
  const unmarkedSelection =
    issue.inspectionReview?.classification === 'confirmed' &&
    !!selected?.length &&
    !defectMarks(issue).some((s) =>
      selected.some((p) => p.layer === s.layer && p.photo === s.photo),
    );
  if (
    unmarkedSelection ||
    !issue.sightings.some((s) => s.on === 'image') ||
    files.missingPhotos.has(issue.id)
  )
    add('missing-photo');
  const location = findingLocationState(issue);
  if (location !== 'agrees') add(location);
  if (!ext.video || files.unavailableVideos.has(issue.id)) add('video');
  return entries;
}
