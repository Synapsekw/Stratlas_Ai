// @vitest-environment jsdom
/**
 * What an issue export asks main for: every issue of the project, or the issues of the chosen
 * scope (`export:run` `issueIds`), which is how the issue register of one space is made.
 */
import { issueSaver } from '@aio/annotate';
import { workspace } from '@aio/workspace';
import { emptyMeasurements, type MeasurementsFile } from '@aio/schema';
import { changeStore } from '@aio/change';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { bridge } from '../shell';
import { measureStore, renameMeasurement } from '../survey/measureStore';
import { reportScopes } from './exportModel';
import { exportIssues, runExportAction, toasts } from './exports';

const original = workspace.getState();
let calls: { channel: string; req: Record<string, unknown> }[] = [];
let disk: MeasurementsFile;
let dialogChange: (() => unknown) | null;
let saveError: string | null;

beforeEach(() => {
  calls = [];
  dialogChange = null;
  saveError = null;
  disk = {
    ...emptyMeasurements(),
    measurements: [
      {
        id: 'm',
        label: 'Before',
        family: 'line',
        tool: 'distance',
        scope: { kind: 'site' },
        points: [
          [0, 0, 0],
          [1, 0, 0],
        ],
        items: [],
        results: [],
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
  };
  measureStore.setState({
    projectId: 'tanks',
    status: 'ready',
    file: disk,
    savedText: JSON.stringify(disk),
    saving: false,
    readOnly: false,
    autosave: false,
    resultsUnwritten: false,
  });
  changeStore.setState({ projectId: null });
  vi.spyOn(issueSaver, 'flush').mockResolvedValue(undefined);
  vi.spyOn(bridge, 'call').mockImplementation((channel: string, req: Record<string, unknown>) => {
    calls.push({ channel, req });
    if (channel === 'dialog:savePath') dialogChange?.();
    if (channel === 'survey:writeMeasurements') {
      if (saveError) return Promise.resolve({ ok: true, value: { ok: false, error: saveError } });
      disk = structuredClone(req.file) as MeasurementsFile;
      return Promise.resolve({ ok: true, value: { ok: true } });
    }
    if (channel === 'survey:readMeasurements')
      return Promise.resolve({
        ok: true,
        value: {
          ok: true,
          file: disk,
          readOnly: false,
          revision: 'a'.repeat(64),
        },
      });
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
  it.each([
    'house-pdf',
    'survey-report-pdf',
    'measurements-csv',
    'stockpile-csv',
    'volumetric-pdf',
    'volumetric-html',
  ] as const)(
    '%s saves the requested measurements and binds the downstream reader',
    async (format) => {
      renameMeasurement('m', 'Requested');
      expect(await exportIssues(format)).toBe('done');
      expect(disk.measurements[0]?.label).toBe('Requested');
      expect(runs()[0]).toMatchObject({
        outPath: 'C:/out/report.pdf',
        measurementRevision: 'a'.repeat(64),
      });
      expect(measureStore.getState().autosave).toBe(false);
    },
  );
  it('keeps a failed measurement save out of the report and retains the edited label', async () => {
    renameMeasurement('m', 'Requested');
    saveError = 'Disk full';
    expect(await exportIssues('house-pdf')).toBe('error');
    expect(runs()).toHaveLength(0);
    expect(measureStore.getState().file.measurements[0]?.label).toBe('Requested');
    expect(disk.measurements[0]?.label).toBe('Before');
  });
  it.each(['edit', 'switch'] as const)(
    'refuses a report after a dialog-time %s',
    async (change) => {
      dialogChange = () => {
        if (change === 'edit') renameMeasurement('m', 'Later');
        else workspace.setState({ project: null });
      };
      expect(await exportIssues('house-pdf')).toBe('error');
      expect(runs()).toHaveLength(0);
    },
  );
  it('carries the report text revision and asks once more right before dispatch', async () => {
    const order: string[] = [];
    dialogChange = () => order.push('dialog');
    const check = () => {
      order.push(runs().length === 0 ? 'check' : 'late');
      return null;
    };
    const textRevision = 'b'.repeat(64);
    expect(await exportIssues('volumetric-pdf', { textRevision, check })).toBe('done');
    expect(order).toEqual(['dialog', 'check']);
    expect(runs()[0]).toMatchObject({ textRevision });
  });
  it('does not dispatch a report whose text changed while the save dialog was open', async () => {
    let changed: string | null = null;
    dialogChange = () => {
      changed = 'The report text changed.';
    };
    const textRevision = 'b'.repeat(64);
    expect(await exportIssues('volumetric-html', { textRevision, check: () => changed })).toBe(
      'error',
    );
    expect(runs()).toHaveLength(0);
    expect(toasts.getState().toasts.at(-1)?.message).toBe('The report text changed.');
  });
  it.each(['report-pdf', 'house-pdf', 'csv'] as const)(
    'does not dispatch %s after a failed write',
    async (format) => {
      vi.spyOn(issueSaver, 'status', 'get').mockReturnValue({
        state: 'error',
        error: 'backup failed',
      });
      vi.spyOn(issueSaver, 'schedule').mockImplementation(() => undefined);
      expect(await exportIssues(format)).toBe('error');
      expect(runs()).toHaveLength(0);
      expect(toasts.getState().toasts.at(-1)?.message).toContain('backup failed');
    },
  );
  it('retries the actual edits and binds the request to the saved issue contents', async () => {
    vi.spyOn(issueSaver, 'status', 'get')
      .mockReturnValueOnce({ state: 'error', error: 'write failed' })
      .mockReturnValue({ state: 'saved' });
    const retry = vi.spyOn(issueSaver, 'schedule').mockImplementation(() => undefined);
    expect(await exportIssues('csv')).toBe('done');
    expect(retry).toHaveBeenCalledWith('tanks', workspace.getState().issues);
    expect(runs()[0]?.issueRevision).toMatch(/^[a-f0-9]{64}$/);
  });
  it('refuses an obsolete selection before opening the save dialog', async () => {
    expect(await exportIssues('report-pdf', { issueIds: ['gone'] })).toBe('error');
    expect(runs()).toHaveLength(0);
  });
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
