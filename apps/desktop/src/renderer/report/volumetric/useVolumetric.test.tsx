// @vitest-environment jsdom
import { volumetricModel, type VolumetricInput } from '@aio/project/export';
import type { MeasurementsFile, ReportTextFile } from '@aio/schema';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editText } from './editorModel';
import { useVolumetric, type VolumetricEditor, type VolumetricOptions } from './useVolumetric';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../../shell', () => ({ bridge: { call } }));
vi.mock('../../author', () => ({ authorName: () => 'Surveyor' }));
const { reportIfChangedOnDisk, disk } = vi.hoisted(() => ({
  reportIfChangedOnDisk: vi.fn(),
  disk: { reloads: 0 },
}));
vi.mock('../../diskChanged', () => ({
  diskChanged: { getState: () => ({ reloads: 0 }) },
  CHANGED_ON_DISK_PHRASE: 'was changed by someone else since you opened it.',
  reportIfChangedOnDisk,
  useDiskChanged: (pick: (s: { reloads: number }) => unknown) => pick(disk),
}));

const pileDate = (capture: string, volumeM3: number) => ({
  capture,
  volumeM3,
  densityTPerM3: 1.6,
  areaM2: 100,
  peakM: 4,
  plusMinusM3: null,
  outline: [
    [0, 0],
    [10, 0],
    [10, 10],
  ] as [number, number][],
});
const input: VolumetricInput = {
  captures: [
    { id: 'c1', label: 'May', date: '2026-05-01' },
    { id: 'c2', label: 'June', date: '2026-06-01' },
    { id: 'c3', label: 'July', date: '2026-07-01' },
  ],
  piles: [
    {
      id: 'm1',
      label: 'SP1',
      material: null,
      base: 'Lowest point',
      dates: [pileDate('c1', 900), pileDate('c2', 1000), pileDate('c3', 1200)],
    },
  ],
  project: { name: 'Demo yard', customer: 'Yard owner', site: null, crs: 'EPSG:32639' },
  method: { cellM: 0.1, gsdCm: 3, siteDensityTPerM3: null },
  frame: null,
};
const model = volumetricModel(input);
const { workspace } = await import('@aio/workspace');
const { emptyMeasurements, defaultSurveySettings } = await import('@aio/schema');
const { forgetMeasureWrites, measureStore, saveSiteSettings, setComputedResults } =
  await import('../../survey/measureStore');
const { beginMaterialsSave, cancelMaterialsSave, endMaterialsSave } =
  await import('../../survey/volumes/materialsSave');

let saved: ReportTextFile | null = null;
let readOnly = false;
const writes: ReportTextFile[] = [];
const measurementWrites: MeasurementsFile[] = [];
let writeGate: Promise<void> | null = null;
let writeError: string | null = null;
const modelCalls: { compareWith?: string }[] = [];
let measurementFile: MeasurementsFile;
let savedModel = model;
const replacement = (): MeasurementsFile => ({
  ...emptyMeasurements(),
  measurements: [
    {
      id: 'line',
      family: 'line',
      tool: 'distance',
      label: 'New saved measurement',
      scope: { kind: 'site' },
      points: [
        [0, 0, 0],
        [2, 0, 0],
      ],
      items: [],
      results: [],
      createdAt: '2026-10-06T09:00:00Z',
    },
  ],
});

beforeEach(() => {
  disk.reloads = 0;
  forgetMeasureWrites();
  measurementWrites.length = 0;
  writeGate = null;
  writeError = null;
  savedModel = model;
  measurementFile = emptyMeasurements();
  workspace.setState({
    project: { id: 'p1', root: 'C:/p1', manifest: { captures: [], layers: [] } },
  } as never);
  measureStore.setState({
    projectId: 'p1',
    status: 'ready',
    file: measurementFile,
    savedText: JSON.stringify(measurementFile),
    settings: defaultSurveySettings(),
    saving: false,
    readOnly: false,
    autosave: false,
    resultsUnwritten: false,
  });
  vi.useFakeTimers();
  saved = null;
  readOnly = false;
  writes.length = 0;
  modelCalls.length = 0;
  call.mockReset();
  call.mockImplementation((channel: string, req: Record<string, unknown>) => {
    if (channel === 'report:readText')
      return Promise.resolve({ ok: true, value: { ok: true, file: saved, readOnly } });
    if (channel === 'survey:readMeasurements')
      return Promise.resolve({
        ok: true,
        value: {
          ok: true,
          file: measurementFile,
          readOnly,
          revision: 'a'.repeat(64),
        },
      });
    if (channel === 'report:writeText') {
      writes.push(req.file as ReportTextFile);
      return Promise.resolve({ ok: true, value: { ok: true } });
    }
    if (channel === 'survey:writeMeasurements') {
      const file = req.file as MeasurementsFile;
      measurementWrites.push(file);
      const error = writeError;
      return (writeGate ?? Promise.resolve()).then(() => {
        if (error === null) measurementFile = file;
        return { ok: true, value: error === null ? { ok: true } : { ok: false, error } };
      });
    }
    if (channel === 'survey:writeSettings')
      return Promise.resolve({ ok: true, value: { ok: true } });
    if (channel === 'report:volumetricModel') {
      modelCalls.push({ ...(req.compareWith ? { compareWith: req.compareWith as string } : {}) });
      return Promise.resolve({ ok: true, value: { ok: true, model: savedModel } });
    }
    return Promise.resolve({ ok: false, error: `unexpected ${channel}` });
  });
});

let root: Root | undefined;
let ed: VolumetricEditor;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.useRealTimers();
});

function Probe(props: VolumetricOptions) {
  const editor = useVolumetric(props);
  useEffect(() => {
    ed = editor;
  });
  return null;
}
const opts: VolumetricOptions = {
  projectId: 'p1',
  dataKey: 'd1',
  customer: 'Yard owner',
  companyName: 'Survey firm',
};
async function mount(o: VolumetricOptions = opts) {
  const host = document.createElement('div');
  root = createRoot(host);
  await act(async () => {
    root?.render(<Probe {...o} />);
    await vi.runOnlyPendingTimersAsync();
  });
}
const rerender = async (o: VolumetricOptions) =>
  act(async () => {
    root?.render(<Probe {...o} />);
    await vi.runOnlyPendingTimersAsync();
  });
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

describe('useVolumetric', () => {
  it('retries a loading refusal when measurements become ready without changed props', async () => {
    measureStore.setState({ status: 'loading' });
    await mount();
    expect(ed.ready).toBe(false);
    expect(ed.error).toMatch(/not ready/i);
    expect(modelCalls).toHaveLength(0);
    await act(async () => {
      measureStore.setState({ status: 'ready' });
      await vi.runOnlyPendingTimersAsync();
    });
    expect(ed.ready).toBe(true);
    expect(ed.error).toBeNull();
    expect(modelCalls).toHaveLength(1);
  });

  it('asks again once a Materials Save ends or its failed draft is cancelled', async () => {
    const save = beginMaterialsSave('p1');
    await mount();
    expect(ed.ready).toBe(false);
    expect(ed.error).toMatch(/materials are still being saved/i);
    await act(async () => {
      endMaterialsSave('p1', save, 'Disk full');
      await vi.runOnlyPendingTimersAsync();
    });
    expect(ed.error).toMatch(/Disk full/);
    expect(modelCalls).toHaveLength(0);
    await act(async () => {
      cancelMaterialsSave('p1');
      await vi.runOnlyPendingTimersAsync();
    });
    expect(ed.error).toBeNull();
    expect(ed.ready).toBe(true);
    expect(modelCalls).toHaveLength(1);
  });

  it('retries a clean file replacement during the guarded model request and ignores the old response', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const originalCall = call.getMockImplementation();
    let first = true;
    call.mockImplementation((channel: string, req: Record<string, unknown>): unknown => {
      if (channel === 'report:volumetricModel' && first) {
        first = false;
        modelCalls.push({});
        return pending;
      }
      return originalCall?.(channel, req);
    });
    await mount();
    expect(modelCalls).toHaveLength(1);
    measurementFile = replacement();
    savedModel = volumetricModel({
      ...input,
      project: { ...input.project, name: 'Saved replacement' },
    });
    await act(async () => {
      measureStore.setState({ file: measurementFile, savedText: JSON.stringify(measurementFile) });
      finish({ ok: true, value: { ok: true, model } });
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(2);
    expect(ed.error).toBeNull();
    expect(ed.model).toBe(savedModel);
    expect(ed.ready).toBe(true);
  });

  it('invalidates every compared-date cache when the clean saved file changes', async () => {
    await mount();
    await act(async () => {
      ed.setCompareWith('c1');
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(2);
    measurementFile = replacement();
    savedModel = volumetricModel({ ...input, project: { ...input.project, name: 'New figures' } });
    await act(async () => {
      measureStore.setState({ file: measurementFile, savedText: JSON.stringify(measurementFile) });
      await vi.runOnlyPendingTimersAsync();
    });
    expect(ed.model).toBe(savedModel);
    await act(async () => {
      ed.setCompareWith(null);
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(4);
    expect(ed.model).toBe(savedModel);
  });

  it('invalidates a cached clean model on explicit reload even with unchanged measurements and props', async () => {
    await mount();
    savedModel = volumetricModel({
      ...input,
      project: { ...input.project, name: 'Reloaded figures' },
    });
    disk.reloads += 1;
    await rerender({ ...opts });
    expect(modelCalls).toHaveLength(2);
    expect(ed.model).toBe(savedModel);
  });

  it('refreshes a clean preview after site settings were saved, without changing measurement props', async () => {
    await mount();
    savedModel = volumetricModel({
      ...input,
      project: { ...input.project, name: 'Saved settings' },
    });
    await act(async () => {
      expect(
        await saveSiteSettings({
          ...measureStore.getState().settings,
          materials: [{ id: 'aggregate', name: 'Aggregate', densityTPerM3: 1.8 }],
        }),
      ).toBeNull();
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(2);
    expect(ed.model).toBe(savedModel);
  });

  it('keeps a changed-file preview blocked while dirty and fetches the newly saved model after Save', async () => {
    await mount();
    const edited = replacement();
    await act(async () => {
      measureStore.setState({ file: edited });
      await vi.runOnlyPendingTimersAsync();
    });
    expect(ed.model).toBeNull();
    expect(ed.error).toMatch(/save.*measurements/i);
    expect(modelCalls).toHaveLength(1);
    measurementFile = edited;
    savedModel = volumetricModel({ ...input, project: { ...input.project, name: 'After Save' } });
    await act(async () => {
      measureStore.setState({ savedText: JSON.stringify(edited) });
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(2);
    expect(ed.ready).toBe(true);
    expect(ed.model).toBe(savedModel);
    expect(measureStore.getState().autosave).toBe(false);
  });

  // a finished background job swaps the manifest: a new project object under the same id
  const replaceSameProject = () => {
    const ws = workspace.getState();
    if (!ws.project) throw new Error('no project is open');
    ws.replaceManifest({ ...ws.project.manifest });
  };

  it('retries when the same project gets a new manifest during the guarded model request', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const originalCall = call.getMockImplementation();
    let first = true;
    call.mockImplementation((channel: string, req: Record<string, unknown>): unknown => {
      if (channel === 'report:volumetricModel' && first) {
        first = false;
        modelCalls.push({});
        return pending;
      }
      return originalCall?.(channel, req);
    });
    await mount();
    expect(modelCalls).toHaveLength(1);
    savedModel = volumetricModel({
      ...input,
      project: { ...input.project, name: 'Replaced project' },
    });
    await act(async () => {
      replaceSameProject();
      finish({ ok: true, value: { ok: true, model } });
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(2);
    expect(ed.error).toBeNull();
    expect(ed.model).toBe(savedModel);
    expect(ed.ready).toBe(true);
  });

  it('drops every cached model when the same project gets a new manifest, then reuses the new ones', async () => {
    await mount();
    await act(async () => {
      ed.setCompareWith('c1');
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(2);
    savedModel = volumetricModel({
      ...input,
      project: { ...input.project, name: 'Replaced project' },
    });
    await act(async () => {
      replaceSameProject();
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(3);
    expect(ed.model).toBe(savedModel);
    await act(async () => {
      ed.setCompareWith(null);
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(4);
    expect(ed.model).toBe(savedModel);
    await act(async () => {
      ed.setCompareWith('c1');
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toHaveLength(4);
    expect(ed.model).toBe(savedModel);
  });

  it('keeps refusing a dirty preview when the same project gets a new manifest', async () => {
    measureStore.setState({ file: replacement() });
    await mount();
    await act(async () => {
      replaceSameProject();
      await vi.runOnlyPendingTimersAsync();
    });
    expect(ed.model).toBeNull();
    expect(ed.error).toMatch(/save.*measurements/i);
    expect(modelCalls).toHaveLength(0);
    expect(measureStore.getState().autosave).toBe(false);
  });

  it('refuses a stale saved-data preview when the measurements have unsaved edits', async () => {
    // a person's edit, with figures the app worked out waiting too: neither is saved silently
    measureStore.setState({ file: replacement(), resultsUnwritten: true });
    await mount();
    expect(ed.model).toBeNull();
    expect(ed.error).toMatch(/save.*measurements/i);
    expect(ed.saveFirst?.reason).toBe('edits');
    expect(modelCalls).toHaveLength(0);
    expect(measurementWrites).toHaveLength(0);
    expect(measureStore.getState().autosave).toBe(false);
  });

  it('saves figures the app worked out itself, once, and goes on to the preview', async () => {
    const worked = replacement();
    measureStore.setState({
      file: worked,
      savedText: JSON.stringify(worked),
      resultsUnwritten: true,
    });
    await mount();
    await settle();
    expect(measurementWrites).toEqual([worked]);
    expect(ed.error).toBeNull();
    expect(ed.saveFirst).toBeNull();
    expect(ed.ready).toBe(true);
    expect(modelCalls).toHaveLength(1);
    expect(measureStore.getState()).toMatchObject({ resultsUnwritten: false, autosave: false });
  });

  it('saves figures that arrive while its own save is in flight, and counts them as no edit', async () => {
    const worked = replacement();
    measureStore.setState({
      file: worked,
      savedText: JSON.stringify(worked),
      resultsUnwritten: true,
    });
    let release: () => void = () => undefined;
    writeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await mount();
    expect(measureStore.getState().saving).toBe(true);
    await act(async () => {
      setComputedResults('line', () => [
        {
          item: 'volume',
          status: 'ok',
          cutM3: 0,
          fillM3: 5,
          netM3: 5,
          totalM3: 5,
          areaM2: 1,
          areaCutM2: 0,
          areaFillM2: 1,
          areaUnchangedM2: 0,
          uncoveredM2: 0,
          fromLabel: 'Lowest point',
          toLabel: 'July',
          deadbandM: 0,
          usedDeadband: false,
          cellM: 0.1,
          fingerprint: 'f',
          engine: 'ts',
          computedAt: '2026-10-06T09:00:00Z',
        },
      ]);
      await vi.runOnlyPendingTimersAsync();
    });
    await act(async () => {
      writeGate = null;
      release();
      await vi.runOnlyPendingTimersAsync();
    });
    await settle();
    expect(measurementWrites).toHaveLength(2);
    expect(measurementWrites[1]?.measurements[0]?.results).toHaveLength(1);
    expect(ed.error).toBeNull();
    expect(ed.saveFirst).toBeNull();
    expect(ed.ready).toBe(true);
  });

  it('says why its own save failed, tries once, and goes on after Save and continue', async () => {
    const worked = replacement();
    measureStore.setState({
      file: worked,
      savedText: JSON.stringify(worked),
      resultsUnwritten: true,
    });
    writeError = 'Disk full';
    await mount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(measurementWrites).toHaveLength(1);
    expect(ed.error).toMatch(/could not save measurements.*Disk full/i);
    expect(ed.saveFirst?.reason).toBe('figures');
    expect(modelCalls).toHaveLength(0);
    writeError = null;
    await act(async () => {
      ed.saveFirst?.run();
      await vi.runOnlyPendingTimersAsync();
    });
    await settle();
    expect(measurementWrites).toHaveLength(2);
    expect(ed.error).toBeNull();
    expect(ed.ready).toBe(true);
  });

  it('never writes in a read-only project: it previews the saved figures', async () => {
    readOnly = true;
    measureStore.setState({ readOnly: true, resultsUnwritten: true });
    await mount();
    expect(measurementWrites).toHaveLength(0);
    expect(ed.saveFirst).toBeNull();
    expect(ed.ready).toBe(true);
  });

  it('keeps an edit unsaved when Save and continue fails, with the reason', async () => {
    const edited = replacement();
    measureStore.setState({ file: edited });
    writeError = 'Disk full';
    await mount();
    await act(async () => {
      ed.saveFirst?.run();
      await vi.runOnlyPendingTimersAsync();
    });
    expect(ed.saveFirst).toMatchObject({ reason: 'edits', saving: false });
    expect(ed.saveFirst?.error).toMatch(/Disk full/);
    expect(ed.ready).toBe(false);
    expect(measureStore.getState().file).toBe(edited);
    writeError = null;
    await act(async () => {
      ed.saveFirst?.run();
      await vi.runOnlyPendingTimersAsync();
    });
    await settle();
    expect(ed.saveFirst).toBeNull();
    expect(ed.ready).toBe(true);
    expect(modelCalls).toHaveLength(1);
  });
  it('loads the saved edits and the model, and resolves the defaults', async () => {
    saved = editText(null, 'title', 'Monthly yard report', {}, new Date('2026-10-01T00:00:00Z'));
    await mount();
    expect(ed.ready).toBe(true);
    expect(ed.texts.title).toEqual({ text: 'Monthly yard report', generated: false });
    expect(ed.texts.preparedFor.text).toBe('Yard owner');
    expect(ed.texts.preparedBy.text).toBe('Survey firm');
    expect(ed.texts.summary.generated).toBe(true);
    expect(ed.preview?.text.title).toBe('Monthly yard report');
  });

  it('saves an edit as a user version after 600 ms, once', async () => {
    await mount();
    act(() => {
      ed.setText('summary', 'Edited summary.');
    });
    act(() => {
      ed.setText('summary', 'Edited summary for the yard.');
    });
    expect(ed.texts.summary).toEqual({ text: 'Edited summary for the yard.', generated: false });
    expect(ed.preview?.text.summary).toBe('Edited summary for the yard.');
    await act(() => vi.advanceTimersByTimeAsync(599));
    expect(writes).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(writes).toHaveLength(1);
    expect(writes[0]?.parts.summary?.versions.at(-1)).toMatchObject({
      source: 'user',
      author: 'Surveyor',
      text: 'Edited summary for the yard.',
    });
    expect(ed.saveState).toBe('saved');
  });

  it('Reset to generated adds a template version with the generated text', async () => {
    await mount();
    act(() => {
      ed.setText('summary', 'Mine.');
    });
    act(() => {
      ed.reset('summary');
    });
    expect(ed.texts.summary.generated).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(600));
    const last = writes.at(-1)?.parts.summary?.versions.at(-1);
    expect(last).toMatchObject({ source: 'template', text: ed.generated.summary });
  });

  it('caps pile notes and keeps one page on', async () => {
    await mount();
    act(() => {
      ed.setPileNote('m1', 'y'.repeat(300));
    });
    expect(ed.pileNotes.m1).toHaveLength(280);
    act(() => {
      ed.setPage('cover', false);
    });
    act(() => {
      ed.setPage('piles', false);
    });
    act(() => {
      ed.setPage('change', false);
    });
    expect(ed.pages).toEqual({ cover: false, piles: false, change: true });
  });

  it('flushes a pending save on unmount', async () => {
    await mount();
    act(() => {
      ed.setText('intro', 'Scope of the survey.');
    });
    expect(writes).toHaveLength(0);
    act(() => root?.unmount());
    root = undefined;
    await settle();
    expect(writes).toHaveLength(1);
    expect(writes[0]?.parts.intro?.versions.at(-1)?.text).toBe('Scope of the survey.');
  });

  it('never writes in a read-only package', async () => {
    readOnly = true;
    await mount();
    expect(ed.readOnly).toBe(true);
    act(() => {
      ed.setText('summary', 'Edited.');
    });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    act(() => root?.unmount());
    root = undefined;
    await settle();
    expect(writes).toHaveLength(0);
  });

  it('fetches the model once per compared date and data fingerprint', async () => {
    await mount();
    expect(modelCalls).toEqual([{}]);
    await rerender({ ...opts });
    expect(modelCalls).toHaveLength(1);
    await act(async () => {
      ed.setCompareWith('c1');
      await vi.runOnlyPendingTimersAsync();
    });
    expect(modelCalls).toEqual([{}, { compareWith: 'c1' }]);
    await rerender({ ...opts, dataKey: 'd2' });
    expect(modelCalls).toEqual([{}, { compareWith: 'c1' }, { compareWith: 'c1' }]);
    await act(async () => {
      ed.setCompareWith(null);
      await vi.runOnlyPendingTimersAsync();
    });
    await rerender({ ...opts, dataKey: 'd1' });
    // back to a pair already fetched: served from the cache
    expect(modelCalls).toHaveLength(4);
  });

  it('shows a failed model fetch', async () => {
    call.mockImplementation((channel: string) =>
      channel === 'report:volumetricModel'
        ? Promise.resolve({ ok: true, value: { ok: false, error: 'no figures' } })
        : channel === 'survey:readMeasurements'
          ? Promise.resolve({
              ok: true,
              value: {
                ok: true,
                file: emptyMeasurements(),
                readOnly: false,
                revision: 'a'.repeat(64),
              },
            })
          : Promise.resolve({ ok: true, value: { ok: true, file: null, readOnly: false } }),
    );
    await mount();
    expect(ed.ready).toBe(false);
    expect(ed.error).toBe('no figures');
  });
});
