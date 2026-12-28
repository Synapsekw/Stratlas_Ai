import { expect, it } from 'vitest';
import { spacesIssues } from './spaceFixtures';
import { issueRevision, savedFileRevision, verifiedIssues, verifiedReportText } from './revision';

it('verifies the exact revisions, independent of object key order, before filtering', async () => {
  const issues = spacesIssues();
  const revision = await issueRevision(issues);
  const reverse = issues.map(
    (i) => ({ status: i.status, ...Object.fromEntries(Object.entries(i).reverse()) }) as typeof i,
  );
  expect(await issueRevision(reverse)).toBe(revision);
  expect(await verifiedIssues(issues, new Set(['fly-1']), revision)).toEqual(
    issues.filter((i) => i.id === 'fly-1'),
  );
  const changed = issues.map((i) => ({ ...i, status: 'approved' as const }));
  await expect(verifiedIssues(changed, null, revision)).rejects.toThrow(/changed/);
  await expect(verifiedIssues(issues, new Set(['fly-1', 'gone']), revision)).rejects.toThrow(
    /selection/,
  );
  await expect(verifiedIssues([...issues, ...issues], null)).rejects.toThrow(/duplicate/i);
  expect(await verifiedIssues(issues, new Set(), revision)).toEqual([]);
});

it('reads report edits from the very bytes whose revision it checked', async () => {
  const text = { schema: 'aio.report-text/1', report: 'volumetric', parts: {}, compareWith: 'c1' };
  const bytes = new TextEncoder().encode(JSON.stringify(text));
  const revision = await savedFileRevision(bytes);
  expect(await verifiedReportText(bytes, revision)).toMatchObject({ compareWith: 'c1' });
  // the same edits written another way are another file
  const rewritten = new TextEncoder().encode(JSON.stringify(text, null, 2));
  await expect(verifiedReportText(rewritten, revision)).rejects.toThrow(/report text.*changed/i);
  await expect(verifiedReportText(null, revision)).rejects.toThrow(/report text.*changed/i);
  // a project without edits has the empty-byte revision
  const none = await savedFileRevision(null);
  expect(await verifiedReportText(null, none)).toBeNull();
  await expect(verifiedReportText(bytes, none)).rejects.toThrow(/report text.*changed/i);
  const broken = new TextEncoder().encode('{"report":');
  await expect(verifiedReportText(broken, await savedFileRevision(broken))).rejects.toThrow();
});
