// @vitest-environment jsdom
/**
 * What an issue export asks main for: every issue of the project, or the issues of the chosen
 * scope (`export:run` `issueIds`), which is how the issue register of one space is made.
 */
import { issueSaver } from '@aio/annotate';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { bridge } from '../shell';
import { reportScopes } from './exportModel';
import { exportIssues, runExportAction, toasts } from './exports';

const original = workspace.getState();
let calls: { channel: string; req: Record<string, unknown> }[] = [];

beforeEach(() => {
  calls = [];
  vi.spyOn(issueSaver, 'flush').mockResolvedValue(undefined);
  vi.spyOn(bridge, 'call').mockImplementation((channel: string, req: Record<string, unknown>) => {
    calls.push({ channel, req });
    return Promise.resolve({ ok: true, value: { ok: true, path: 'C:/out/report.pdf', count: 1 } });
  });
  workspace.setState({
    project: { id: 'tanks', root: 'C:/tanks', manifest: spacesManifest() },
    issues: spacesIssues(),
  } as never);
});
afterEach(() => {
  workspace.setState(original, true);
  toasts.setState({ toasts: [] });
  vi.restoreAllMocks();
});

const runs = () => calls.filter((c) => c.channel === 'export:run').map((c) => c.req);

describe('the issues an export asks for', () => {
  it('asks for every issue when no scope is given: the request names none', async () => {
    expect(await exportIssues('report-pdf')).toBe('done');
    const [req] = runs();
    expect(req).toMatchObject({ projectId: 'tanks', format: 'report-pdf' });
    expect(Object.keys(req ?? {})).not.toContain('issueIds');
  });

  it('asks for the issues of the chosen space', async () => {
    const [space, all] = reportScopes(spacesManifest(), spacesIssues(), 'tank-a');
    await exportIssues('report-pdf', { issueIds: space?.issueIds });
    expect(runs()[0]?.issueIds).toEqual(['fly-1', 'fly-3']);
    // all spaces: every issue, so the request names none
    await exportIssues('report-pdf', { issueIds: all?.issueIds });
    expect(Object.keys(runs()[1] ?? {})).not.toContain('issueIds');
  });

  it('passes the scope on from a menu or the Reports screen', async () => {
    runExportAction('report-pdf', { issueIds: ['fly-2'] });
    await vi.waitFor(() => {
      expect(runs()).toHaveLength(1);
    });
    expect(runs()[0]).toMatchObject({ format: 'report-pdf', issueIds: ['fly-2'] });
  });
});
