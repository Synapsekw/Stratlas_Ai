/**
 * Report text that changes while an export is being prepared (the figures, the pictures, the save
 * dialog) must stop the export: the file would print other words than the pictures and the pages
 * were prepared for. The writers here are the real ones.
 */
import { volumetricModel, type VolumetricModel } from '@aio/project/export';
import type { ReportTextFile, SurveyMeasurement } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ExportScope } from '../../exports/exports';
import { measureStore } from '../../survey/measureStore';
import { exportRun, exportVolumetric } from './exportRun';
import { registerVolumetricCommit, registerVolumetricSave } from './textOutputs';
import { createReportTextSave, type ReportTextSave } from './textSave';

const { call, takeReportPictures, exportIssues, toast } = vi.hoisted(() => ({
  call: vi.fn(),
  takeReportPictures: vi.fn(),
  exportIssues: vi.fn(),
  toast: { start: vi.fn(), progress: vi.fn(), finish: vi.fn(), dismiss: vi.fn() },
}));
vi.mock('../../shell', () => ({ bridge: { call }, shell: { getState: () => ({ pkg: null }) } }));
vi.mock('../../reportPage/volumetric/chrome', () => ({ dateText: (d: string) => d }));
vi.mock('./liveStage', () => ({ takeReportPictures }));
vi.mock('../../exports/exports', () => ({ exportIssues, toasts: { getState: () => toast } }));
vi.mock('./PictureProgress', () => ({ showPictureProgress: () => () => undefined }));

const text = (compareWith: string): ReportTextFile => ({
  schema: 'aio.report-text/1',
  report: 'volumetric',
  parts: {},
  compareWith,
});
const model: VolumetricModel = volumetricModel({
  captures: [{ id: 'c1', label: 'June', date: '2026-06-01' }],
  piles: [],
  project: { name: 'Demo yard', customer: null, site: null, crs: 'EPSG:32639' },
  method: { cellM: 0.1, gsdCm: 3, siteDensityTPerM3: null },
  frame: null,
});

let sequence = 0;
let id = '';
let save: ReportTextSave;
let writeError: string | null;
let disk: ReportTextFile | null;
let duringModel: () => void;
let duringPictures: () => void;
let duringDialog: () => void;
let dispatched: ExportScope[];

beforeEach(() => {
  id = `text-delivery-${String(++sequence)}`;
  writeError = null;
  disk = null;
  dispatched = [];
  duringModel = duringPictures = duringDialog = () => undefined;
  save = createReportTextSave(null, {
    write: (file) => {
      if (writeError === null) disk = file;
      return Promise.resolve(writeError);
    },
  });
  registerVolumetricSave(id, save);
  const file = { schema: 'aio.measurements/1' as const, measurements: [] as SurveyMeasurement[] };
  workspace.setState({
    project: { id, root: `C:/${id}`, manifest: { captures: [], layers: [] } },
  } as never);
  measureStore.setState({
    projectId: id,
    status: 'ready',
    file,
    savedText: JSON.stringify(file),
    saving: false,
    readOnly: false,
    autosave: false,
    resultsUnwritten: false,
  });
  call.mockReset().mockImplementation((channel: string) => {
    if (channel === 'survey:readMeasurements')
      return Promise.resolve({
        ok: true,
        value: { ok: true, file, readOnly: false, revision: 'a'.repeat(64) },
      });
    if (channel === 'report:readText')
      return Promise.resolve({
        ok: true,
        value: { ok: true, file: disk, readOnly: false, revision: 'b'.repeat(64) },
      });
    if (channel === 'report:volumetricModel') {
      duringModel();
      return Promise.resolve({ ok: true, value: { ok: true, model } });
    }
    return Promise.resolve({ ok: false, error: `unexpected ${channel}` });
  });
  takeReportPictures.mockReset().mockImplementation(() => {
    duringPictures();
    return Promise.resolve({ ok: true, frame: null, unpictured: [] });
  });
  // the save dialog, then the last check, as `exportIssues` does
  exportIssues.mockReset().mockImplementation((_format: string, scope: ExportScope) => {
    duringDialog();
    const changed = scope.check?.() ?? null;
    if (changed !== null) return Promise.resolve('error');
    dispatched.push(scope);
    return Promise.resolve('done');
  });
  toast.finish.mockReset();
});
afterEach(() => {
  exportRun.setState({ phase: 'idle', format: null, error: null });
});

it('exports the saved text by its revision when nothing changes', async () => {
  save.edit(text('c1'));
  expect(await exportVolumetric('volumetric-pdf')).toBe('done');
  expect(disk?.compareWith).toBe('c1');
  expect(dispatched).toEqual([
    expect.objectContaining({ textRevision: 'b'.repeat(64) }) as unknown,
  ]);
});

it('takes no pictures when the comparison changed while the figures were worked out', async () => {
  duringModel = () => {
    save.edit(text('c0'));
  };
  expect(await exportVolumetric('volumetric-pdf')).toBe('failed');
  expect(takeReportPictures).not.toHaveBeenCalled();
  expect(exportIssues).not.toHaveBeenCalled();
  expect(toast.finish).toHaveBeenCalledWith(
    expect.any(String),
    'error',
    expect.stringMatching(/report text changed/i),
  );
});

it('writes no file when the text was edited and saved while the pictures were taken', async () => {
  duringPictures = () => {
    save.edit(text('c0'));
    void save.flush();
  };
  expect(await exportVolumetric('volumetric-html')).toBe('failed');
  expect(dispatched).toEqual([]);
});

it('writes no file when an edit during the save dialog could not be saved', async () => {
  duringDialog = () => {
    writeError = 'Disk full';
    save.edit(text('c0'));
    void save.flush();
  };
  expect(await exportVolumetric('volumetric-pdf')).toBe('failed');
  expect(dispatched).toEqual([]);
});

it('counts a field the person was still typing in, with the editor open or just closed', async () => {
  const release = registerVolumetricCommit(id, () => {
    if (typed) save.edit(text('c0'));
    typed = false;
  });
  let typed = false;
  duringDialog = () => {
    typed = true;
  };
  expect(await exportVolumetric('volumetric-pdf')).toBe('failed');
  expect(dispatched).toEqual([]);
  // the editor commits its fields as it closes
  await save.flush();
  duringDialog = () => {
    save.edit(text('c1'));
    release();
  };
  expect(await exportVolumetric('volumetric-pdf')).toBe('failed');
  expect(dispatched).toEqual([]);
});

it('exports again once the later edit is saved', async () => {
  duringDialog = () => {
    save.edit(text('c0'));
  };
  expect(await exportVolumetric('volumetric-pdf')).toBe('failed');
  duringDialog = () => undefined;
  expect(await exportVolumetric('volumetric-pdf')).toBe('done');
  expect(disk?.compareWith).toBe('c0');
  expect(dispatched).toHaveLength(1);
});
