import { emptyMeasurements, Issue, MeasurementsFile, ReportTextFile } from '@aio/schema';

/** Revision of the exact bytes read; a missing optional file has the empty-byte revision. */
export async function savedFileRevision(bytes: Uint8Array | null): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes ?? []));
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
}

/** Verify and parse the same bytes, so a later write cannot change this report/package input. */
export async function verifiedMeasurementFile(
  bytes: Uint8Array | null,
  expected?: string | null,
): Promise<MeasurementsFile> {
  if (expected && (await savedFileRevision(bytes)) !== expected)
    throw new Error('The saved measurements changed. Check the measurements and export again.');
  if (bytes === null) return emptyMeasurements();
  return MeasurementsFile.parse(JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')));
}

/** The report edits of exactly the bytes an export checked; null when the project has none. */
export async function verifiedReportText(
  bytes: Uint8Array | null,
  expected: string,
): Promise<ReportTextFile | null> {
  if ((await savedFileRevision(bytes)) !== expected)
    throw new Error('The saved report text changed. Check the report and export again.');
  if (bytes === null) return null;
  return ReportTextFile.parse(JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')));
}

/** A revision of the complete saved issue list, including status, notes, pins and evidence.
 * Parse in schema order so that the editor and the file agree independent of property order. */
export async function issueRevision(issues: readonly Issue[]): Promise<string> {
  const json = JSON.stringify(Issue.array().parse(issues));
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
}

/** Compare at the actual read, after the native save dialog. Never silently shrink a selection. */
export async function verifiedIssues(
  issues: Issue[],
  wanted: ReadonlySet<string> | null,
  expected?: string | null,
): Promise<Issue[]> {
  const ids = new Set(issues.map((i) => i.id));
  if (ids.size !== issues.length)
    throw new Error('Duplicate issue IDs. Reconcile the inspection before exporting.');
  if (wanted && [...wanted].some((id) => !ids.has(id)))
    throw new Error('The issue selection has changed. Check the selected findings and try again.');
  if (expected && (await issueRevision(issues)) !== expected)
    throw new Error(
      'The saved findings changed. Reopen the project and check the findings before exporting.',
    );
  return wanted ? issues.filter((i) => wanted.has(i.id)) : issues;
}
