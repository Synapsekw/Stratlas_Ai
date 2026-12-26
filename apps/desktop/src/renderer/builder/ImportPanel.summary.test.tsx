// @vitest-environment jsdom
import { ProjectManifest, type ImportItem, type JobRecord } from '@aio/schema';
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const { ImportLayer } = await import('./ImportPanel');
const { builder } = await import('./state');
const { jobs } = await import('../shell');
const { closeImportSummary, dismissArrivals, importSummary } =
  await import('../flyability/summaryStore');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = 'E:/p';
const INSP_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const INSP_B = 'bbbbbbbb-0000-4000-8000-000000000002';

const summary = (at: string) => ({
  at,
  clouds: { flights: 6, merged: 1 },
  flightLines: 6,
  findings: { total: 95, unrated: 95, unplaced: 4, differ: 0 },
  pictures: { original: 95, annotated: 95, thermal: 93 },
  videos: { main: 2, thermal: 1, bytes: 1024, missing: 0 },
  leftOut: {
    poisWithoutSnapshot: 13,
    adjustedPictures: 95,
    cameraFrames: 60,
    thumbnails: 0,
    invalidPoses: 0,
  },
});
const space = (id: string, name: string, inspectionId: string, at?: string) => ({
  id,
  name,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  source: { kind: 'flyability', inspectionId, ...(at ? { summary: summary(at) } : {}) },
});
const manifest = (spaces: unknown[]) =>
  ProjectManifest.parse({
    schema: 'aio.project/1',
    id: 'p1',
    name: 'Tank survey',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: [],
    severityModels: [],
    classCatalogues: [],
    layers: [],
    spaces,
  });
const BEFORE = [space('s-a', 'North tank', INSP_A), space('s-b', 'South tank', INSP_B)];
const AFTER = [
  space('s-a', 'North tank', INSP_A, '2026-11-29T10:00:00Z'),
  space('s-b', 'South tank', INSP_B),
];

const job = (id: string, status: JobRecord['status'], inspection: string) =>
  ({
    id,
    pipeline: 'flyability.import',
    project: ROOT,
    status,
    progress: 0,
    startedAt: '2026-11-29T09:55:00Z',
    params: { inspections: [{ id: inspection }] },
  }) as unknown as JobRecord;

/** An import of `inspection` runs and ends; the project is then read again as `after`. */
const runImport = (id: string, inspection: string, after: unknown[] | null) => {
  act(() => {
    jobs.setState({ jobs: [job(id, 'running', inspection)] });
  });
  act(() => {
    jobs.setState({ jobs: [job(id, 'done', inspection)] });
  });
  if (after)
    act(() => {
      workspace.getState().replaceManifest(manifest(after));
    });
};

let host: HTMLDivElement;
let root: Root;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => {
  const el = byId(id);
  if (!el) throw new Error(`no ${id}`);
  act(() => {
    el.click();
  });
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  workspace.getState().openProject({ id: 'p1', root: ROOT, manifest: manifest(BEFORE) });
  builder.setState({ importResult: null, importing: null, importNotice: null });
  jobs.setState({ jobs: [] });
  root = createRoot(host);
  act(() => {
    root.render(<ImportLayer />);
  });
});
afterEach(() => {
  act(() => {
    closeImportSummary();
    dismissArrivals();
    root.unmount();
  });
  host.remove();
  builder.setState({ importResult: null });
  jobs.setState({ jobs: [] });
  workspace.getState().closeProject();
});

const COUNTS = t('fly.queue.doneCounts', {
  list: '7 point clouds, 6 flight lines, 95 observations, 283 pictures, 3 videos',
});

describe('the import card after an Inspector import', () => {
  it('says what arrived in the space once the import card itself has closed, and opens the summary', () => {
    runImport('j1', INSP_A, null);
    // the project still reads as before the import: nothing is said yet
    expect(byId('import-arrived')).toBeNull();
    act(() => {
      workspace.getState().replaceManifest(manifest(AFTER));
    });
    const row = byId('import-arrived-row');
    expect(row?.textContent).toContain('North tank');
    expect(byId('import-counts')?.textContent).toBe(COUNTS);
    click('import-what-arrived');
    expect(byId('import-summary')?.textContent).toContain(
      t('fly.summary.titleSpace', { name: 'North tank' }),
    );
    expect(byId('import-summary-row-findings')?.textContent).toContain('observations');
    act(() => {
      closeImportSummary();
    });
    click('import-arrived-close');
    expect(byId('import-arrived')).toBeNull();
    expect(importSummary.getState().arrivals).toEqual([]);
  });

  it('a row of the card that stays open (another file failed) carries the counts of its import', () => {
    const items: ImportItem[] = [
      {
        file: 'North tank',
        kind: 'flyability',
        status: 'imported',
        jobId: 'j1',
        inspections: [INSP_A],
        message: t('fly.queue.done'),
      },
      { file: 'notes.txt', kind: 'unknown', status: 'skipped' },
    ];
    act(() => {
      builder.setState({ importResult: { items, error: null } });
    });
    expect(byId('import-counts')).toBeNull();
    runImport('j1', INSP_A, AFTER);
    const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="import-row"]')];
    expect(rows[0]?.textContent).toContain(COUNTS);
    expect(rows[1]?.textContent).not.toContain('point clouds');
    expect(byId('import-arrived')).toBeNull();
    click('import-what-arrived');
    expect(byId('import-summary')).not.toBeNull();
    act(() => {
      closeImportSummary();
    });
    // closing the card takes what its rows said with it: no second card pops up
    const close = [...(byId('import-panel')?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Close',
    );
    act(() => {
      close?.click();
    });
    expect(byId('import-panel')).toBeNull();
    expect(byId('import-arrived')).toBeNull();
  });

  it('an import on processing tools that record no counts says so, with no number and no summary to open', () => {
    runImport('j1', INSP_B, AFTER);
    expect(byId('import-arrived-row')?.textContent).toContain('South tank');
    expect(byId('import-counts')?.textContent).toBe(t('fly.summary.unknown'));
    expect(byId('import-what-arrived')).toBeNull();
  });

  it('an old project with no summary shows no card at all', () => {
    expect(byId('import-arrived')).toBeNull();
    expect(byId('import-panel')).toBeNull();
  });
});
