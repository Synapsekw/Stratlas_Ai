import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { changeStore } from '@aio/change';
import { MeasurementsFile, type IpcChannel, type IpcRequest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spacesManifest } from '../../../../../packages/project/src/export/spaceFixtures';
import { collectHandlers } from '../../main/notYet';
import { registerSurveyIpc } from '../../main/survey';
import { registerChangeIpc } from '../../main/change';
import {
  forgetMeasureWrites,
  isDirty,
  measureStore,
  renameMeasurement,
  saveMeasurements,
} from '../survey/measureStore';
import { captureMeasurementSave, flushMeasurementSave } from './savedMeasurements';
import { captureProjectData, flushProjectData } from './savedProjectData';

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../shell', () => ({ bridge: { call }, jobs: { getState: () => ({}) } }));

let root: string;
let path: string;
let ipc: ReturnType<typeof collectHandlers>;
const measurements = (label: string) =>
  MeasurementsFile.parse({
    schema: 'aio.measurements/1',
    measurements: [
      {
        id: 'line',
        family: 'line',
        tool: 'distance',
        label,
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
  });

async function loadEditor() {
  const loaded = await ipc.call('survey:readMeasurements', { projectId: 'p' });
  if (!loaded.ok) throw new Error(loaded.error);
  measureStore.setState({
    projectId: 'p',
    status: 'ready',
    readOnly: false,
    file: loaded.file,
    savedText: JSON.stringify(loaded.file),
    saving: false,
    autosave: false,
    resultsUnwritten: false,
    message: null,
  });
}

beforeEach(async () => {
  forgetMeasureWrites();
  root = await mkdtemp(join(tmpdir(), 'aio-measure-verification-'));
  path = join(root, 'survey', 'measurements.json');
  await mkdir(join(root, 'survey'));
  await writeFile(path, JSON.stringify(measurements('Loaded A')));
  ipc = collectHandlers((handle) => {
    const projects = {
      root: (id: string) => (id === 'p' ? root : undefined),
      package: () => undefined,
    };
    registerSurveyIpc({ handle, projects });
    registerChangeIpc({ handle, registry: projects, emit: () => undefined });
  });
  vi.stubGlobal('aio', { invoke: ipc.call });
  call.mockImplementation(async (channel: IpcChannel, payload: IpcRequest<IpcChannel>) => ({
    ok: true,
    value: await ipc.call(channel, payload),
  }));
  workspace.setState({ project: { id: 'p', root, manifest: spacesManifest() } } as never);
  await loadEditor();
});

afterEach(async () => {
  forgetMeasureWrites();
  await changeStore.getState().load(null);
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

it.each([false, true])(
  'exports the actual bytes of a legacy change record after the save barrier (edit=%s)',
  async (edit) => {
    const id = 'd1-d2-raster-area-line';
    const path = join(root, 'change', `${id}.json`);
    await mkdir(join(root, 'change'));
    const original =
      JSON.stringify(
        {
          schema: 'aio.change/1',
          id,
          from: 'd1',
          to: 'd2',
          producer: 'change.raster',
          createdAt: '2026-10-19T08:00:00Z',
          items: [],
        },
        null,
        2,
      ) + '\n';
    await writeFile(path, original);
    await changeStore.getState().load('p');
    const loaded = changeStore.getState().sets[id];
    if (!loaded) throw new Error(changeStore.getState().error ?? 'No change record loaded');
    expect(loaded.scope).toEqual({ id: 'line', name: 'Loaded A' });
    const saving = edit
      ? changeStore.getState().save({ ...loaded, scope: { id: 'line', name: 'Edited area' } })
      : Promise.resolve(true);
    const token = captureProjectData('p');
    if (!token.ok) throw new Error(token.error);
    const saved = await flushProjectData(token.value);
    expect(await saving).toBe(true);
    const bytes = await readFile(path);
    expect(saved).toMatchObject({
      ok: true,
      value: {
        changeRevisions: [
          { path: `change/${id}.json`, revision: createHash('sha256').update(bytes).digest('hex') },
        ],
      },
    });
    if (!edit) expect(bytes.toString('utf8')).toBe(original);
  },
);

it.each([true, false])(
  'a refused verification (persist=%s) cannot authorize overwriting an external replacement',
  async (persist) => {
    const external = JSON.stringify(measurements('External B'));
    await writeFile(path, external);
    expect(await flushMeasurementSave(captureMeasurementSave('p'), persist)).toMatchObject({
      ok: false,
      error: expect.stringContaining('differ') as unknown,
    });
    renameMeasurement('line', 'Unsaved A prime');
    expect(await saveMeasurements()).toBe(false);
    expect(await readFile(path, 'utf8')).toBe(external);
    expect(measureStore.getState().file.measurements[0]?.label).toBe('Unsaved A prime');
    expect(isDirty(measureStore.getState())).toBe(true);
  },
);

it('an explicit editor reload acknowledges the replacement and permits its next edit', async () => {
  await writeFile(path, JSON.stringify(measurements('External B')));
  expect(await flushMeasurementSave(captureMeasurementSave('p'))).toMatchObject({ ok: false });
  await loadEditor();
  expect(measureStore.getState().file.measurements[0]?.label).toBe('External B');
  renameMeasurement('line', 'Edited B');
  expect(await saveMeasurements()).toBe(true);
  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
    measurements: [{ label: 'Edited B' }],
  });
});
