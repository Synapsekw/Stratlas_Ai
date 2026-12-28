// @vitest-environment jsdom
import { emptyMeasurements, type ProjectManifest, type SitePoint } from '@aio/schema';
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as { channel: string; req: Record<string, unknown> }[]);
const io = vi.hoisted(
  (): {
    saved: unknown;
    saveError: string | null;
    dialog: (() => void) | null;
    cancel: boolean;
  } => ({
    saved: null,
    saveError: null,
    dialog: null,
    cancel: false,
  }),
);
vi.mock('../../shell', () => ({
  bridge: {
    call: (channel: string, req: Record<string, unknown>) => {
      calls.push({ channel, req });
      if (channel === 'survey:writeMeasurements') {
        if (io.saveError)
          return Promise.resolve({ ok: true, value: { ok: false, error: io.saveError } });
        io.saved = structuredClone(req.file);
        return Promise.resolve({ ok: true, value: { ok: true } });
      }
      if (channel === 'survey:readMeasurements')
        return Promise.resolve({
          ok: true,
          value: { ok: true, file: io.saved, readOnly: false, revision: 'a'.repeat(64) },
        });
      if (channel === 'dialog:saveFile' || channel === 'dialog:savePath') io.dialog?.();
      if (channel === 'dialog:saveFile')
        return Promise.resolve({ ok: true, value: { path: `C:/out/${String(req.defaultName)}` } });
      if (channel === 'dialog:savePath')
        return Promise.resolve({
          ok: true,
          value: {
            path: io.cancel
              ? null
              : String(req.defaultName).endsWith('.csv')
                ? `C:/out/${String(req.defaultName)}`
                : 'C:/out/line.dxf',
          },
        });
      if (channel === 'jobs:start')
        return Promise.resolve({ ok: true, value: { ok: true, job: { id: 'j1' } } });
      return Promise.resolve({ ok: false, error: 'Not configured' });
    },
  },
}));
vi.mock('../sectionStore', () => ({ waitForJob: () => Promise.resolve({ ok: true }) }));
const png = vi.hoisted(() => ({
  chartPng: vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3]))),
  savePng: vi.fn((_b: Uint8Array, name: string) => Promise.resolve(`C:/out/${name}`)),
}));
vi.mock('../../charts/exportChart', () => png);

const { exportMeasurement, exportChoices, chartOf } = await import('./exportMeasurement');
const { measurementHasChart } = await import('./chartRule');
const { forgetMeasureWrites, isDirty, measureStore, renameMeasurement } =
  await import('../measureStore');

const manifest = {
  captures: [],
  layers: [],
  crs: { kind: 'local' },
  origin: { e: 0, n: 0, z: 0 },
} as unknown as ProjectManifest;
const m = (id: string, tool: 'distance' | 'area' | 'azimuth' | 'volume' | 'elevation') => ({
  id,
  family:
    tool === 'area' || tool === 'volume'
      ? ('polygon' as const)
      : tool === 'elevation'
        ? ('point' as const)
        : ('line' as const),
  tool,
  label: `Name ${id}`,
  scope: { kind: 'site' as const },
  items: [],
  results: [],
  points: [
    [0, 0, 0],
    [3, 4, 0],
    [3, 0, 0],
  ] as SitePoint[],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

beforeEach(() => {
  forgetMeasureWrites();
  calls.length = 0;
  io.saveError = null;
  io.dialog = null;
  io.cancel = false;
  png.chartPng.mockClear();
  png.savePng.mockClear();
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 404 })));
  workspace.getState().openProject({ id: 'p1', root: '/p1', manifest });
  const file = {
    ...emptyMeasurements(),
    measurements: [m('line', 'distance'), m('pad', 'area')],
  };
  io.saved = structuredClone(file);
  measureStore.setState({
    file,
    projectId: 'p1',
    status: 'ready',
    readOnly: false,
    savedText: JSON.stringify(file),
    saving: false,
    autosave: false,
    resultsUnwritten: false,
    focus: 'line',
  });
});
afterEach(() => {
  workspace.getState().closeProject();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('export one measurement', () => {
  it.each(['csv', 'dxf'] as const)(
    '%s persists the requested edit and binds the output to that revision',
    async (format) => {
      renameMeasurement('line', 'Requested line');
      const file = measureStore.getState().file;
      const points: SitePoint[] = [
        [0, 0, 0],
        [6, 8, 0],
      ];
      measureStore.setState({
        file: {
          ...file,
          measurements: file.measurements.map((m) => (m.id === 'line' ? { ...m, points } : m)),
        },
      });
      await exportMeasurement('line', format);
      expect(io.saved).toMatchObject({ measurements: [{ label: 'Requested line', points }, {}] });
      const output = calls.find(
        (c) => c.channel === (format === 'csv' ? 'dialog:saveFile' : 'jobs:start'),
      );
      expect(output?.req).toMatchObject(
        format === 'csv'
          ? {
              outPath: 'C:/out/Requested-line.csv',
              measurementSource: { projectId: 'p1', revision: 'a'.repeat(64) },
            }
          : { params: { measurementRevision: 'a'.repeat(64) } },
      );
      if (format === 'csv') {
        const rows = String(output?.req.data)
          .trim()
          .split(/\r?\n/)
          .map((row) => row.split(','));
        expect(
          rows.some(
            (row) => row[1] === 'line' && row[2] === 'Requested line' && Number(row[13]) === 10,
          ),
        ).toBe(true);
      }
      expect(measureStore.getState().autosave).toBe(false);
    },
  );

  it.each(['csv', 'dxf'] as const)(
    '%s refuses a failed save and retains the unsaved edit',
    async (format) => {
      renameMeasurement('line', 'Unsaved line');
      io.saveError = 'Disk full';
      await expect(exportMeasurement('line', format)).rejects.toThrow(/save|Disk full/i);
      expect(
        calls.filter((c) => c.channel === 'jobs:start' || c.channel === 'dialog:saveFile'),
      ).toEqual([]);
      expect(isDirty(measureStore.getState())).toBe(true);
    },
  );

  it.each(['csv', 'dxf'] as const)(
    '%s refuses an edit during the destination dialog',
    async (format) => {
      io.dialog = () => renameMeasurement('line', 'Later edit');
      await expect(exportMeasurement('line', format)).rejects.toThrow(/changed/i);
      expect(
        calls.filter((c) => c.channel === 'jobs:start' || c.channel === 'dialog:saveFile'),
      ).toEqual([]);
      expect(measureStore.getState().file.measurements[0]?.label).toBe('Later edit');
    },
  );

  it.each(['csv', 'dxf'] as const)(
    '%s refuses a project switch during the destination dialog',
    async (format) => {
      io.dialog = () => {
        workspace.getState().openProject({ id: 'other', root: '/other', manifest });
      };
      await expect(exportMeasurement('line', format)).rejects.toThrow(/changed/i);
      expect(
        calls.filter((c) => c.channel === 'jobs:start' || c.channel === 'dialog:saveFile'),
      ).toEqual([]);
    },
  );

  it.each(['csv', 'dxf'] as const)(
    '%s cancellation leaves edits unsaved and creates no output',
    async (format) => {
      renameMeasurement('line', 'Keep this edit');
      io.cancel = true;
      expect(await exportMeasurement('line', format)).toBeNull();
      expect(calls.map((c) => c.channel)).toEqual(['dialog:savePath']);
      expect(isDirty(measureStore.getState())).toBe(true);
    },
  );

  it('refuses an edit while CSV figures are being computed and writes no output', async () => {
    vi.stubGlobal('fetch', () => {
      renameMeasurement('line', 'Changed during figures');
      return Promise.resolve(new Response(null, { status: 404 }));
    });
    await expect(exportMeasurement('line', 'csv')).rejects.toThrow(/changed/i);
    expect(calls.filter((c) => c.channel === 'dialog:saveFile')).toEqual([]);
    expect(measureStore.getState().file.measurements[0]?.label).toBe('Changed during figures');
  });

  it('export csv writes one measurement', async () => {
    const path = await exportMeasurement('pad', 'csv');
    const save = calls.find((c) => c.channel === 'dialog:saveFile');
    expect(save?.req.defaultName).toBe('Name-pad.csv');
    expect(path).toBe('C:/out/Name-pad.csv');
    const csv = String(save?.req.data);
    const rows = csv.trim().split('\n');
    expect(rows[0]).toMatch(/^ref,measurement_id,label/);
    expect(rows.length).toBeGreaterThan(1);
    // only that measurement, under the reference it has in the project
    for (const row of rows.slice(1)) expect(row.startsWith('M2,pad,')).toBe(true);
    expect(csv).not.toContain(',line,');
  });

  it("a kit pile's CSV carries the kit's material, as the card weighs it", async () => {
    measureStore.setState({
      file: {
        ...emptyMeasurements(),
        measurements: [{ ...m('pile', 'volume'), origin: { kind: 'kit-pile', pile: 'P01' } }],
      },
      kitDensity: { densityTPerM3: 1.6, names: { P01: 'Sand' } },
    });
    await exportMeasurement('pile', 'csv');
    const csv = String(calls.find((c) => c.channel === 'dialog:saveFile')?.req.data);
    const rows = csv.trim().split('\n').slice(1);
    expect(rows.length).toBeGreaterThan(0);
    // the measurement CSV's material column (the stockpile CSV has the density and tonnes)
    for (const row of rows) expect(row).toMatch(/^M1,pile,Name pile,,,volume,[^,]*,Sand,/);
    measureStore.setState({ kitDensity: null });
  });

  it('exports DXF through the survey export, for that measurement alone', async () => {
    expect(await exportMeasurement('line', 'dxf')).toBe('C:/out/line.dxf');
    const start = calls.find((c) => c.channel === 'jobs:start');
    expect(start?.req).toMatchObject({
      pipeline: 'survey.export',
      project: '/p1',
      params: {
        what: 'measurements',
        format: 'dxf',
        measurements: ['line'],
        out: 'C:/out/line.dxf',
      },
    });
  });

  it('png export only when the tool has a chart', async () => {
    expect(measurementHasChart(m('a', 'distance'))).toBe(true);
    expect(measurementHasChart(m('a', 'volume'))).toBe(true);
    expect(measurementHasChart(m('a', 'elevation'))).toBe(true);
    expect(measurementHasChart(m('a', 'area'))).toBe(false);
    expect(measurementHasChart(m('a', 'azimuth'))).toBe(false);
    const formats = (id: string) => exportChoices(id, { pkg: false }).map((c) => c.format);
    expect(formats('line')).toEqual(['csv', 'dxf', 'png']);
    expect(formats('pad')).toEqual(['csv', 'dxf']);
    await expect(exportMeasurement('pad', 'png')).rejects.toThrow();
    expect(png.chartPng).not.toHaveBeenCalled();
    // the card of that measurement draws its chart: that picture is saved
    document.body.innerHTML = card('line');
    expect(await exportMeasurement('line', 'png')).toBe('C:/out/Name-line.png');
    expect(png.chartPng).toHaveBeenCalledTimes(1);
  });

  it('greys PNG until the measurement chart is on screen, and only by its id', async () => {
    const pngChoice = () => exportChoices('line', { pkg: false }).find((c) => c.format === 'png');
    expect(pngChoice()?.disabled).toBe(t('mcard.chartNotShown'));
    await expect(exportMeasurement('line', 'png')).rejects.toThrow(t('mcard.chartNotShown'));
    // another measurement's card, even the focused one with a chart, is not this one's picture
    document.body.innerHTML = card('other');
    expect(chartOf('line')).toBeNull();
    expect(pngChoice()?.disabled).toBe(t('mcard.chartNotShown'));
    document.body.innerHTML = card('other') + card('line');
    expect(chartOf('line')).toBe(document.querySelectorAll('svg.pc-svg')[1]);
    expect(pngChoice()?.disabled).toBe(false);
    expect(png.savePng).not.toHaveBeenCalled();
  });

  it('greys DXF alone in a package', () => {
    const c = exportChoices('pad', { pkg: true });
    expect(c.find((x) => x.format === 'dxf')?.disabled).toBe(t('actions.reason.package'));
    expect(c.find((x) => x.format === 'csv')?.disabled).toBe(false);
  });
});

/** A measurement card as `MeasureCard` draws it, with its chart. */
function card(id: string): string {
  return (
    `<section class="mc" data-variant="detail" data-measure-id="${id}">` +
    '<div class="pc"><svg class="pc-svg"></svg></div>' +
    '<div data-testid="card-actions" data-has-chart="true"></div></section>'
  );
}
