import { describe, expect, it } from 'vitest';
import { ipc } from './ipc';
const scope = {
  projectId: 'sample',
  issueRevision: 'f'.repeat(64),
  reportId: 'INSP-004',
  preparedBy: 'Team',
  reviewedBy: 'Reviewer',
  approvedBy: 'Approver',
  reason: 'First issue',
  issueIds: ['finding'],
  spaceIds: ['tank'],
};
describe('inspection delivery boundary', () => {
  it('requires a named nonempty scope and never accepts a revision number or destination from the caller', () => {
    const s = ipc['delivery:issue'].request;
    expect(s.safeParse(scope).success).toBe(true);
    for (const change of [
      { issueIds: [] },
      { issueIds: ['a', 'a'] },
      { spaceIds: [] },
      { approvedBy: ' ' },
      { reportId: '../other' },
      { revision: 3 },
      { out: 'foo.pdf' },
    ])
      expect(s.safeParse({ ...scope, ...change }).success).toBe(false);
  });
  it('keeps passwords out of previews and requires a preview before writing', () => {
    const options = {
      photos: true,
      videos: true,
      paths: true,
      clouds: true,
      measurements: true,
      projectPdf: true,
      registerPdf: true,
      measurementsCsv: true,
      issuesCsv: true,
      encrypted: true,
      allowAi: false,
      exports: [],
    };
    const p = {
      projectId: scope.projectId,
      issueRevision: scope.issueRevision,
      key: '6ccca1ef-3d78-4d41-94b6-fb7fa93d9119',
      options,
    };
    expect(ipc['delivery:preview'].request.safeParse(p).success).toBe(true);
    expect(ipc['delivery:preview'].request.safeParse({ ...p, passphrase: 'secret' }).success).toBe(
      false,
    );
    expect(ipc['delivery:export'].request.safeParse(p).success).toBe(false);
  });
});
