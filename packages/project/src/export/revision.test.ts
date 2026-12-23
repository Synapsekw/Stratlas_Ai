import { expect, it } from 'vitest';
import { spacesIssues } from './spaceFixtures';
import { issueRevision, verifiedIssues } from './revision';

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
