import { volumetricModel, type VolumetricInput, type VolumetricModel } from '@aio/project/export';
import type { ReportViewsFrame, SurveyMeasurement } from '@aio/schema';
import { workspace } from '@aio/workspace';
import {
  forgetMeasureWrites,
  measureStore,
  renameMeasurement,
  saveMeasurements,
} from '../../survey/measureStore';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readMeasurements, writeMeasurements } from '../../../main/survey';
import { readReportText, writeReportText } from '../../../main/reportText';
import { CHANGED_ON_DISK_PHRASE } from '../../../main/fsutil';
import type { MeasurementsFile } from '@aio/schema';
import { t } from '@aio/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { picturesFingerprint, volumetricView } from './editorView';
import { captureRequest, exportRun, exportVolumetric, takePicturesNow } from './exportRun';
import { editText } from './editorModel';

const { call, opened } = vi.hoisted(() => ({
  call: vi.fn(),
  opened: { pkg: null as { header: { exports: string[] } } | null },
}));
const { textFlush } = vi.hoisted(() => ({ textFlush: vi.fn<() => Promise<void>>() }));
vi.mock('./textOutputs', () => ({
  flushVolumetricText: textFlush,
  captureVolumetricText: (projectId: string) => ({ projectId, generation: 0 }),
  verifyVolumetricText: () => null,
}));
vi.mock('../../shell', () => ({
  bridge: { call },
  shell: { getState: () => ({ pkg: opened.pkg }) },
}));
vi.mock('../../reportPage/volumetric/chrome', () => ({ dateText: (d: string) => `on ${d}` }));
const { takeReportPictures } = vi.hoisted(() => ({ takeReportPictures: vi.fn() }));
vi.mock('./liveStage', () => ({ takeReportPictures }));
const { exportIssues, toast } = vi.hoisted(() => ({
  exportIssues: vi.fn(),
  toast: { start: vi.fn(), progress: vi.fn(), finish: vi.fn(), dismiss: vi.fn() },
}));
vi.mock('../../exports/exports', () => ({
  exportIssues,
  toasts: { getState: () => toast },
}));
const { showPictureProgress, hide } = vi.hoisted(() => {
  const hide = vi.fn();
  return { hide, showPictureProgress: vi.fn(() => hide) };
});
vi.mock('./PictureProgress', () => ({ showPictureProgress }));

const ring = (dx: number): [number, number][] => [
  [dx, 0],
  [dx + 10, 0],
  [dx + 10, 10],
];
const pileDate = (capture: string, volumeM3: number, dx: number) => ({
  capture,
  volumeM3,
  densityTPerM3: 1.6,
  areaM2: 100,
  peakM: 4,
  plusMinusM3: null,
  outline: ring(dx),
});
const input = (frame: ReportViewsFrame | null): VolumetricInput => ({
  captures: [
    { id: 'c1', label: 'June', date: '2026-06-01' },
    { id: 'c2', label: 'July', date: '2026-07-01' },
  ],
  piles: [
    {
      id: 'small',
      label: 'Small pile',
      material: null,
      base: 'Lowest point',
      dates: [pileDate('c1', 100, 0), pileDate('c2', 120, 0)],
    },
    {
      id: 'large',
      label: 'Large pile',
      material: null,
      base: 'Lowest point',
      dates: [pileDate('c1', 1000, 40), pileDate('c2', 1200, 40)],
    },
  ],
  project: { name: 'Demo yard', customer: null, site: null, crs: 'EPSG:32639' },
  method: { cellM: 0.1, gsdCm: 3, siteDensityTPerM3: null },
  frame,
});

const pile = (id: string, dx: number) =>
  ({
    id,
    tool: 'volume',
    family: 'polygon',
    label: id,
    scope: { kind: 'site' },
    createdAt: '2026-01-01T00:00:00Z',
    points: ring(dx).map(([e, n]) => [e, n, 0]),
    items: [],
    results: [],
  }) as unknown as SurveyMeasurement;
const measurements = [pile('small', 0), pile('large', 40)];
const dates = ['c1', 'c2'];
const pair = { from: 'c1', to: 'c2' };
const current = picturesFingerprint(measurements, dates, pair);
const frameOf = (fingerprint: string): ReportViewsFrame => ({
  schema: 'aio.report-views/1',
  extent: [0, 0, 10, 10],
  widthPx: 100,
  heightPx: 100,
  mPerPx: 0.1,
  views: [],
  markers3d: {},
  fingerprint,
});
const modelWith = (frame: ReportViewsFrame | null): VolumetricModel =>
  volumetricModel(input(frame));
let savedModel = modelWith(null);

/** The `[state, message]` pairs the toasts were finished with. */
const finished = () => toast.finish.mock.calls.map((c) => [c[1], c[2]] as [unknown, unknown]);

/** The order things happened in. */
let log: string[] = [];

beforeEach(() => {
  textFlush.mockReset().mockResolvedValue(undefined);
  log = [];
  opened.pkg = null;
  call.mockReset();
  savedModel = modelWith(null);
  const file = { schema: 'aio.measurements/1' as const, measurements };
  workspace.setState({
    project: { id: 'p1', root: 'C:/p1', manifest: { captures: [], layers: [] } },
  } as never);
  measureStore.setState({
    projectId: 'p1',
    status: 'ready',
    file,
    savedText: JSON.stringify(file),
    saving: false,
    readOnly: false,
    autosave: false,
    resultsUnwritten: false,
  });
  call.mockImplementation((channel: string) => {
    if (channel === 'survey:readMeasurements')
      return Promise.resolve({
        ok: true,
        value: { ok: true, file, readOnly: false, revision: 'a'.repeat(64) },
      });
    if (channel === 'report:volumetricModel')
      return Promise.resolve({ ok: true, value: { ok: true, model: savedModel } });
    if (channel === 'report:readText')
      return Promise.resolve({
        ok: true,
        value: { ok: true, file: null, readOnly: false, revision: 'b'.repeat(64) },
      });
    return Promise.resolve({ ok: false, error: `unexpected ${channel}` });
  });
  takeReportPictures.mockReset();
  takeReportPictures.mockImplementation(() => {
    log.push(`pictures:${exportRun.getState().phase}`);
    return Promise.resolve({ ok: true, frame: frameOf(current), unpictured: [] });
  });
  exportIssues.mockReset();
  exportIssues.mockImplementation((format: string) => {
    log.push(`export:${format}:${exportRun.getState().phase}`);
    return Promise.resolve('done');
  });
  showPictureProgress.mockClear();
  hide.mockReset();
  hide.mockImplementation(() => {
    log.push('card hidden');
  });
  for (const f of Object.values(toast)) f.mockReset();
});
afterEach(() => {
  exportRun.setState({ phase: 'idle', format: null, error: null });
  volumetricView.setState({ openFor: null, taken: {} });
});

describe('captureRequest', () => {
  it('names the piles in the report order, the dates and the fingerprint', () => {
    const plan = captureRequest('p1', modelWith(null), measurements);
    expect(plan.current).toBe(false);
    expect(plan.req).toMatchObject({ projectId: 'p1', dates, pair, fingerprint: current });
    // largest first, as the report lists them, each with its name for the progress card
    expect(plan.req.piles.map((p) => [p.id, p.label])).toEqual([
      ['large', 'Large pile'],
      ['small', 'Small pile'],
    ]);
    expect(plan.req.dateLabels).toEqual({ c1: 'on 2026-06-01', c2: 'on 2026-07-01' });
  });

  it('tells current pictures from stale ones', () => {
    expect(captureRequest('p1', modelWith(frameOf(current)), measurements).current).toBe(true);
    expect(captureRequest('p1', modelWith(frameOf('v1-old')), measurements).current).toBe(false);
  });
});

describe('exportVolumetric', () => {
  it.each(['transport', 'read'] as const)(
    'refuses output when the report text %s fails',
    async (failure) => {
      const error = 'The report text could not be read.';
      call.mockImplementation((channel: string) => {
        if (channel === 'report:readText')
          return Promise.resolve(
            failure === 'transport'
              ? { ok: false, error }
              : { ok: true, value: { ok: false, error } },
          );
        if (channel === 'survey:readMeasurements')
          return Promise.resolve({
            ok: true,
            value: {
              ok: true,
              file: measureStore.getState().file,
              readOnly: false,
              revision: 'a'.repeat(64),
            },
          });
        if (channel === 'report:volumetricModel')
          return Promise.resolve({
            ok: true,
            value: { ok: true, model: modelWith(frameOf(current)) },
          });
        return Promise.resolve({ ok: false, error: `Unexpected ${channel}` });
      });
      expect(await exportVolumetric('volumetric-pdf')).toBe('failed');
      expect(exportIssues).not.toHaveBeenCalled();
      expect(takeReportPictures).not.toHaveBeenCalled();
      expect(finished()).toContainEqual(['error', error]);
    },
  );

  it.each(['export', 'pictures'] as const)(
    'reading external report text for %s cannot authorize a stale editor write',
    async (action) => {
      const root = await mkdtemp(join(tmpdir(), 'aio-report-source-'));
      const path = join(root, 'report', 'volumetric.json');
      try {
        await writeReportText(root, 'volumetric', editText(null, 'summary', 'Loaded A'));
        const loaded = await readReportText(root, 'volumetric');
        if (!loaded.ok || !loaded.file) throw new Error('Editor report text did not load');
        const external = JSON.stringify(editText(null, 'summary', 'External B'));
        await writeFile(path, external);
        call.mockImplementation(async (channel: string, req: Record<string, unknown>) => {
          if (channel === 'report:readText')
            return {
              ok: true,
              value: await readReportText(root, 'volumetric', req.verificationOnly === true),
            };
          if (channel === 'survey:readMeasurements')
            return {
              ok: true,
              value: {
                ok: true,
                file: measureStore.getState().file,
                readOnly: false,
                revision: 'a'.repeat(64),
              },
            };
          if (channel === 'report:volumetricModel')
            return { ok: true, value: { ok: true, model: modelWith(frameOf(current)) } };
          return { ok: false, error: `Unexpected ${channel}` };
        });
        expect(
          await (action === 'export' ? exportVolumetric('volumetric-pdf') : takePicturesNow()),
        ).toBe('done');
        const saved = await writeReportText(
          root,
          'volumetric',
          editText(loaded.file, 'summary', 'Unsaved A prime'),
        );
        expect(saved).toMatchObject({
          ok: false,
          error: expect.stringContaining(CHANGED_ON_DISK_PHRASE) as unknown,
        });
        expect(await readFile(path, 'utf8')).toBe(external);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it('a replacement between source reads refuses export without authorizing a stale subsequent save', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aio-picture-source-'));
    const path = join(root, 'survey', 'measurements.json');
    const projects = { root: () => root, package: () => undefined };
    try {
      await mkdir(join(root, 'survey'));
      await writeFile(path, JSON.stringify(measureStore.getState().file));
      const loaded = await readMeasurements(projects, 'p1');
      if (!loaded.ok) throw new Error(loaded.error);
      measureStore.setState({ file: loaded.file, savedText: JSON.stringify(loaded.file) });
      const external = JSON.stringify({
        ...loaded.file,
        measurements: loaded.file.measurements.map((m) => ({
          ...m,
          label: 'External replacement',
        })),
      });
      let reads = 0;
      call.mockImplementation(async (channel: string, req: Record<string, unknown>) => {
        if (channel === 'survey:readMeasurements') {
          if (++reads === 2) await writeFile(path, external);
          return {
            ok: true,
            value: await readMeasurements(projects, 'p1', req.verificationOnly === true),
          };
        }
        if (channel === 'survey:writeMeasurements')
          return {
            ok: true,
            value: await writeMeasurements(projects, 'p1', req.file as MeasurementsFile),
          };
        if (channel === 'report:readText')
          return {
            ok: true,
            value: { ok: true, file: null, readOnly: false, revision: 'b'.repeat(64) },
          };
        return { ok: false, error: `Unexpected ${channel}` };
      });
      expect(await exportVolumetric('volumetric-pdf')).toBe('failed');
      expect(reads).toBe(2);
      expect(exportIssues).not.toHaveBeenCalled();
      renameMeasurement('small', 'Unsaved old editor');
      expect(await saveMeasurements()).toBe(false);
      expect(await readFile(path, 'utf8')).toBe(external);
      expect(measureStore.getState().file.measurements[0]?.label).toBe('Unsaved old editor');
    } finally {
      forgetMeasureWrites();
      await rm(root, { recursive: true, force: true });
    }
  });

  const given = (frame: ReportViewsFrame | null) => {
    savedModel = modelWith(frame);
    return { model: savedModel, measurements };
  };

  it.each(['volumetric-pdf', 'volumetric-html'] as const)(
    'refuses %s outside the editor when retained report text cannot be saved',
    async (format) => {
      textFlush.mockRejectedValueOnce(new Error('Report edits were not saved.'));
      expect(await exportVolumetric(format, given(null))).toBe('failed');
      expect(textFlush).toHaveBeenCalledWith('p1');
      expect(takeReportPictures).not.toHaveBeenCalled();
      expect(exportIssues).not.toHaveBeenCalled();
      expect(finished()).toContainEqual(['error', 'Report edits were not saved.']);
    },
  );

  it('waits for the project text writer before preparing pictures for a menu export', async () => {
    let release: () => void = () => undefined;
    textFlush.mockImplementationOnce(
      () =>
        new Promise<void>((done) => {
          release = done;
        }),
    );
    const running = exportVolumetric('volumetric-pdf', given(null));
    await Promise.resolve();
    const startedEarly = takeReportPictures.mock.calls.length;
    release();
    expect(await running).toBe('done');
    expect(startedEarly).toBe(0);
    expect(textFlush).toHaveBeenCalledWith('p1');
  });

  it('takes no pictures when they are current, and writes the file with no card', async () => {
    const end = await exportVolumetric('volumetric-pdf', given(frameOf(current)));
    expect(takeReportPictures).not.toHaveBeenCalled();
    expect(showPictureProgress).not.toHaveBeenCalled();
    expect(log).toEqual(['export:volumetric-pdf:writing']);
    expect(end).toBe('done');
    expect(exportRun.getState()).toMatchObject({ phase: 'done', error: null });
  });

  it('takes the pictures first when there are none, under the card, then writes', async () => {
    const end = await exportVolumetric('volumetric-html', given(null));
    expect(log).toEqual(['pictures:pictures', 'export:volumetric-html:writing', 'card hidden']);
    expect(showPictureProgress).toHaveBeenCalledTimes(1);
    expect(takeReportPictures.mock.calls[0]?.[0]).toMatchObject({
      projectId: 'p1',
      fingerprint: current,
    });
    expect(volumetricView.getState().taken).toEqual({ p1: 1 });
    expect(end).toBe('done');
  });

  it('takes them again when they are stale', async () => {
    await exportVolumetric('volumetric-pdf', given(frameOf('v1-old')));
    expect(log).toEqual(['pictures:pictures', 'export:volumetric-pdf:writing', 'card hidden']);
  });

  it('names the format while it writes, for the card', async () => {
    exportIssues.mockImplementation(() => {
      expect(exportRun.getState()).toMatchObject({ phase: 'writing', format: 'volumetric-html' });
      return Promise.resolve('done');
    });
    await exportVolumetric('volumetric-html', given(null));
    expect(exportIssues).toHaveBeenCalledTimes(1);
  });

  it('does not export after Stop, and says it was stopped', async () => {
    takeReportPictures.mockResolvedValue({ ok: false, error: 'Taking them was stopped.' });
    const end = await exportVolumetric('volumetric-pdf', given(null));
    expect(exportIssues).not.toHaveBeenCalled();
    expect(end).toBe('stopped');
    expect(hide).toHaveBeenCalledTimes(1);
    expect(toast.finish).toHaveBeenCalledWith(
      expect.any(String),
      'error',
      'Taking them was stopped.',
    );
    expect(volumetricView.getState().taken).toEqual({});
  });

  it('does not export after a failed capture, and says why', async () => {
    takeReportPictures.mockResolvedValue({ ok: false, error: 'The 3D view is not available.' });
    const end = await exportVolumetric('volumetric-pdf', given(null));
    expect(exportIssues).not.toHaveBeenCalled();
    expect(end).toBe('failed');
    expect(exportRun.getState().error).toBe('The 3D view is not available.');
    expect(toast.finish).toHaveBeenCalledWith(
      expect.any(String),
      'error',
      'The pictures were not taken: The 3D view is not available.',
    );
  });

  it('says so when the capture throws, and takes the card down', async () => {
    takeReportPictures.mockRejectedValue(new Error('lost'));
    const end = await exportVolumetric('volumetric-pdf', given(null));
    expect(end).toBe('failed');
    expect(hide).toHaveBeenCalledTimes(1);
    expect(exportIssues).not.toHaveBeenCalled();
  });

  // a package cannot save new pictures: it exports with the ones it carries and says so
  describe('in a package', () => {
    beforeEach(() => {
      opened.pkg = { header: { exports: ['report-pdf'] } };
    });

    it('exports with stale pictures and says they may not match', async () => {
      const end = await exportVolumetric('volumetric-pdf', given(frameOf('v1-old')));
      expect(takeReportPictures).not.toHaveBeenCalled();
      expect(exportIssues).toHaveBeenCalledTimes(1);
      expect(end).toBe('done');
      expect(finished()).toContainEqual(['done', t('vreport.pictures.stalePackage')]);
    });

    it('says nothing more when the pictures are current', async () => {
      const end = await exportVolumetric('volumetric-pdf', given(frameOf(current)));
      expect(end).toBe('done');
      expect(finished()).toEqual([]);
    });

    it('refuses at once without pictures, before any is taken', async () => {
      const end = await exportVolumetric('volumetric-pdf', given(null));
      expect(end).toBe('failed');
      expect(exportRun.getState().error).toBe(t('vreport.pictures.nonePackage'));
      expect(takeReportPictures).not.toHaveBeenCalled();
      expect(showPictureProgress).not.toHaveBeenCalled();
      expect(exportIssues).not.toHaveBeenCalled();
      expect(finished()).toContainEqual(['error', t('vreport.pictures.nonePackage')]);
    });

    it('says nothing about pictures when the export itself failed or was cancelled', async () => {
      exportIssues.mockResolvedValue('error');
      await exportVolumetric('volumetric-pdf', given(frameOf('v1-old')));
      exportIssues.mockResolvedValue('cancelled');
      await exportVolumetric('volumetric-pdf', given(frameOf('v1-old')));
      expect(finished()).toEqual([]);
    });

    it('does nothing when the package does not allow the export', async () => {
      opened.pkg = { header: { exports: [] } };
      expect(await exportVolumetric('volumetric-pdf', given(null))).toBe('idle');
      expect(finished()).toEqual([]);
    });
  });

  it('a folder project says nothing about a package', async () => {
    await exportVolumetric('volumetric-pdf', given(frameOf('v1-old')));
    expect(takeReportPictures).toHaveBeenCalledTimes(1);
    expect(finished()).toEqual([]);
  });

  it('writes pending text before anything else', async () => {
    const flush = vi.fn(() => {
      log.push('flush');
      return Promise.resolve();
    });
    await exportVolumetric('volumetric-pdf', { ...given(null), flush });
    expect(log[0]).toBe('flush');
    expect(log[1]).toBe('pictures:pictures');
  });

  it('reports a failed export', async () => {
    exportIssues.mockResolvedValue('error');
    expect(await exportVolumetric('volumetric-pdf', given(frameOf(current)))).toBe('failed');
  });

  it('ends quietly when the save dialog is cancelled', async () => {
    exportIssues.mockResolvedValue('cancelled');
    expect(await exportVolumetric('volumetric-pdf', given(null))).toBe('idle');
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it('refuses a second run while one is going', async () => {
    let release: (v: string) => void = () => undefined;
    exportIssues.mockImplementation(
      () =>
        new Promise((r) => {
          release = r;
        }),
    );
    const first = exportVolumetric('volumetric-pdf', given(frameOf(current)));
    await vi.waitFor(() => {
      expect(exportRun.getState().phase).toBe('writing');
    });
    expect(await exportVolumetric('volumetric-html', given(frameOf(current)))).toBe('idle');
    release('done');
    await first;
    expect(exportIssues).toHaveBeenCalledTimes(1);
  });

  it('reads the saved text, the measurements and the model itself outside the editor', async () => {
    call.mockImplementation((channel: string, req: Record<string, unknown>) => {
      log.push(channel);
      if (channel === 'report:readText')
        return Promise.resolve({
          ok: true,
          value: {
            ok: true,
            file: { compareWith: 'c1' },
            readOnly: false,
            revision: 'b'.repeat(64),
          },
        });
      if (channel === 'survey:readMeasurements')
        return Promise.resolve({
          ok: true,
          value: {
            ok: true,
            file: { schema: 'aio.measurements/1', measurements },
            readOnly: false,
            revision: 'a'.repeat(64),
          },
        });
      if (channel === 'report:volumetricModel') {
        expect(req).toEqual({
          projectId: 'p1',
          compareWith: 'c1',
          measurementRevision: 'a'.repeat(64),
        });
        return Promise.resolve({ ok: true, value: { ok: true, model: modelWith(null) } });
      }
      return Promise.resolve({ ok: false, error: `unexpected ${channel}` });
    });
    const end = await exportVolumetric('volumetric-pdf');
    expect(end).toBe('done');
    expect(log).toContain('report:volumetricModel');
    expect(log.slice(-3)).toEqual([
      'pictures:pictures',
      'export:volumetric-pdf:writing',
      'card hidden',
    ]);
    // the wait for the figures shows as a running toast, gone once the pictures start
    expect(toast.progress).toHaveBeenCalledWith(
      expect.any(String),
      'Working out the figures...',
      0,
      0,
    );
    expect(toast.dismiss).toHaveBeenCalled();
  });

  it('says why when the model cannot be read', async () => {
    call.mockResolvedValue({ ok: false, error: 'No project is open.' });
    const end = await exportVolumetric('volumetric-pdf');
    expect(end).toBe('failed');
    expect(takeReportPictures).not.toHaveBeenCalled();
    expect(exportIssues).not.toHaveBeenCalled();
    expect(toast.finish).toHaveBeenCalledWith(expect.any(String), 'error', 'No project is open.');
  });
});

describe('takePicturesNow', () => {
  it('takes the pictures and exports nothing', async () => {
    const end = await takePicturesNow({ model: modelWith(null), measurements });
    expect(end).toBe('done');
    expect(log).toEqual(['pictures:pictures', 'card hidden']);
    expect(exportIssues).not.toHaveBeenCalled();
    expect(volumetricView.getState().taken).toEqual({ p1: 1 });
  });
});
