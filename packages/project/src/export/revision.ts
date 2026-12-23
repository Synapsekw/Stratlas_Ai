import { Issue } from '@aio/schema';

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
