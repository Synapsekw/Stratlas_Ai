import { ProjectManifest, type JobRecord } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import {
  arrivedSpaces,
  closeImportSummary,
  connectImportSummary,
  dismissArrivals,
  importSummary,
  openImportSummary,
} from './summaryStore';

const ROOT = 'E:/p';
const INSP_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const INSP_B = 'bbbbbbbb-0000-4000-8000-000000000002';

const summary = (at: string) => ({
  at,
  clouds: { flights: 2, merged: 1 },
  flightLines: 2,
  findings: { total: 5, unrated: 5, unplaced: 1, differ: 0 },
  pictures: { original: 5, annotated: 5, thermal: 0 },
  leftOut: {
    poisWithoutSnapshot: 0,
    adjustedPictures: 5,
    cameraFrames: 0,
    thumbnails: 0,
    invalidPoses: 0,
  },
});
const space = (id: string, inspectionId: string, at?: string) => ({
  id,
  name: `Space ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  source: { kind: 'flyability', inspectionId, ...(at ? { summary: summary(at) } : {}) },
});
const manifest = (spaces: unknown[], id = 'p1') =>
  ProjectManifest.parse({
    schema: 'aio.project/1',
    id,
    name: 'Tank survey',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: [],
    severityModels: [],
    classCatalogues: [],
    layers: [],
    spaces,
  });

type Job = Pick<JobRecord, 'id' | 'pipeline' | 'project' | 'status' | 'params' | 'startedAt'>;
const job = (id: string, status: JobRecord['status'], inspections: string[]): Job => ({
  id,
  pipeline: 'flyability.import',
  project: ROOT,
  status,
  startedAt: '2026-11-29T09:55:00Z',
  params: { inspections: inspections.map((i) => ({ id: i })) },
});

let jobs = createStore<{ jobs: Job[] }>()(() => ({ jobs: [] }));
let off: () => void = () => undefined;

beforeEach(() => {
  jobs = createStore<{ jobs: Job[] }>()(() => ({ jobs: [] }));
  workspace.getState().openProject({
    id: 'p1',
    root: ROOT,
    manifest: manifest([space('s-a', INSP_A), space('s-b', INSP_B)]),
  });
  off = connectImportSummary(jobs);
});
afterEach(() => {
  off();
  dismissArrivals();
  closeImportSummary();
  workspace.getState().closeProject();
});

const now = () => {
  const p = workspace.getState().project;
  if (!p) throw new Error('no project');
  return arrivedSpaces(importSummary.getState().arrivals, p.id, p.manifest);
};

describe('what arrived, after an import of the open project', () => {
  it('an import that ends is listed once its counts are on the space', () => {
    jobs.setState({ jobs: [job('j1', 'running', [INSP_A])] });
    expect(now()).toEqual([]);
    jobs.setState({ jobs: [job('j1', 'done', [INSP_A])] });
    // the project is still the one from before the import ended: nothing is said yet
    expect(now()).toEqual([]);
    workspace
      .getState()
      .replaceManifest(
        manifest([space('s-a', INSP_A, '2026-11-29T10:00:00Z'), space('s-b', INSP_B)]),
      );
    expect(now().map((a) => [a.jobId, a.space.id, a.state])).toEqual([['j1', 's-a', 'fresh']]);
  });

  it('an import on tools that record no counts reads as unknown, never as the counts of an older import', () => {
    workspace.getState().replaceManifest(manifest([space('s-a', INSP_A, '2026-11-01T10:00:00Z')]));
    jobs.setState({ jobs: [job('j1', 'running', [INSP_A])] });
    jobs.setState({ jobs: [job('j1', 'done', [INSP_A])] });
    expect(now()).toEqual([]);
    workspace.getState().replaceManifest(manifest([space('s-a', INSP_A, '2026-11-01T10:00:00Z')]));
    expect(now().map((a) => a.state)).toEqual(['unknown']);
  });

  it('a job already done when the list is first read, a failed one and another project’s are not news', () => {
    jobs.setState({ jobs: [job('old', 'done', [INSP_A])] });
    jobs.setState({ jobs: [job('old', 'done', [INSP_A]), job('j2', 'running', [INSP_B])] });
    jobs.setState({ jobs: [job('old', 'done', [INSP_A]), job('j2', 'failed', [INSP_B])] });
    jobs.setState({ jobs: [{ ...job('j3', 'running', [INSP_A]), project: 'E:/other' }] });
    jobs.setState({ jobs: [{ ...job('j3', 'done', [INSP_A]), project: 'E:/other' }] });
    jobs.setState({
      jobs: [{ ...job('j4', 'running', [INSP_A]), pipeline: 'pointcloud.to_copc' }],
    });
    jobs.setState({ jobs: [{ ...job('j4', 'done', [INSP_A]), pipeline: 'pointcloud.to_copc' }] });
    expect(importSummary.getState().arrivals).toEqual([]);
  });

  it('Close forgets them, and so does another project', () => {
    jobs.setState({ jobs: [job('j1', 'running', [INSP_A])] });
    jobs.setState({ jobs: [job('j1', 'done', [INSP_A])] });
    expect(importSummary.getState().arrivals).toHaveLength(1);
    dismissArrivals();
    expect(importSummary.getState().arrivals).toEqual([]);

    jobs.setState({ jobs: [job('j5', 'running', [INSP_A])] });
    jobs.setState({ jobs: [job('j5', 'done', [INSP_A])] });
    openImportSummary(['s-a']);
    expect(importSummary.getState().open).toEqual({ projectId: 'p1', spaceIds: ['s-a'] });
    workspace.getState().openProject({ id: 'p2', root: 'E:/q', manifest: manifest([], 'p2') });
    expect(importSummary.getState().arrivals).toEqual([]);
    expect(importSummary.getState().open).toBeNull();
  });
});

describe('openImportSummary', () => {
  it('opens the summary of one space or several, and does nothing with no project', () => {
    openImportSummary('s-b');
    expect(importSummary.getState().open).toEqual({ projectId: 'p1', spaceIds: ['s-b'] });
    closeImportSummary();
    expect(importSummary.getState().open).toBeNull();
    openImportSummary([]);
    expect(importSummary.getState().open).toBeNull();
    workspace.getState().closeProject();
    openImportSummary('s-b');
    expect(importSummary.getState().open).toBeNull();
  });
});
