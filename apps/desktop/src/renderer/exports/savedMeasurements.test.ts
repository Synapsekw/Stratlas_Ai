// @vitest-environment jsdom
import { emptyMeasurements, MeasurementsFile } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { beforeEach, expect, it, vi } from 'vitest';
import { spacesManifest } from '../../../../../packages/project/src/export/spaceFixtures';
import {
  forgetMeasureWrites,
  measureStore,
  renameMeasurement,
  saveMeasurements,
} from '../survey/measureStore';
import {
  captureMeasurementSave,
  flushMeasurementSave,
  hasPersonEdits,
  verifyMeasurementSave,
} from './savedMeasurements';

const io = vi.hoisted((): { saved: unknown; gate: Promise<void> | null; writes: number } => ({
  saved: {},
  gate: null,
  writes: 0,
}));
vi.mock('../shell', () => ({
  bridge: {
    call: async (channel: string, payload: { file?: unknown }) => {
      if (channel === 'survey:writeMeasurements') {
        await io.gate;
        io.saved = structuredClone(payload.file);
        io.writes++;
        return { ok: true, value: { ok: true } };
      }
      if (channel === 'survey:readMeasurements')
        return {
          ok: true,
          value: {
            ok: true,
            file: io.saved,
            readOnly: false,
            revision: 'a'.repeat(64),
          },
        };
      return { ok: false, error: 'Unexpected channel' };
    },
  },
  jobs: { getState: () => ({}) },
}));

beforeEach(() => {
  forgetMeasureWrites();
  io.gate = null;
  io.writes = 0;
  const file = MeasurementsFile.parse({
    ...emptyMeasurements(),
    measurements: [
      {
        id: 'line',
        family: 'line',
        tool: 'distance',
        label: 'Before',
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
  io.saved = structuredClone(file);
  workspace.setState({ project: { id: 'p', root: 'C:/p', manifest: spacesManifest() } } as never);
  measureStore.setState({
    projectId: 'p',
    status: 'ready',
    readOnly: false,
    file,
    savedText: JSON.stringify(file),
    saving: false,
    autosave: false,
    resultsUnwritten: false,
  });
});

it('awaits an in-flight save of the requested revision and does not write it twice', async () => {
  renameMeasurement('line', 'Requested');
  let release: () => void = () => undefined;
  io.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writing = saveMeasurements();
  let finished = false;
  const flushing = flushMeasurementSave(captureMeasurementSave('p')).then((r) => {
    finished = true;
    return r;
  });
  await Promise.resolve();
  expect(finished).toBe(false);
  release();
  await writing;
  expect(await flushing).toEqual({ ok: true, value: 'a'.repeat(64) });
  expect(io.writes).toBe(1);
  expect(io.saved).toMatchObject({ measurements: [{ label: 'Requested' }] });
});

it('without leave to save edits, writes only figures the app worked out', async () => {
  measureStore.setState({ resultsUnwritten: true });
  expect(await flushMeasurementSave(captureMeasurementSave('p'), false)).toMatchObject({
    ok: true,
  });
  expect(io.writes).toBe(1);
  renameMeasurement('line', 'Edited');
  measureStore.setState({ resultsUnwritten: true });
  expect(await flushMeasurementSave(captureMeasurementSave('p'), false)).toMatchObject({
    ok: false,
  });
  expect(io.writes).toBe(1);
  expect(hasPersonEdits(measureStore.getState())).toBe(true);
});

it('refuses a new edit arriving during a save and retains it unsaved', async () => {
  renameMeasurement('line', 'Requested');
  let release: () => void = () => undefined;
  io.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const token = captureMeasurementSave('p');
  const flushing = flushMeasurementSave(token);
  await vi.waitFor(() => {
    expect(measureStore.getState().saving).toBe(true);
  });
  renameMeasurement('line', 'Later');
  release();
  expect(await flushing).toMatchObject({
    ok: false,
    error: expect.stringContaining('changed') as unknown,
  });
  expect(measureStore.getState().file.measurements[0]?.label).toBe('Later');
  expect(measureStore.getState().savedText).not.toContain('Later');
  expect(verifyMeasurementSave(token)).toContain('changed');
});

it('refuses when a file changed on disk after saving the requested revision', async () => {
  io.saved = emptyMeasurements();
  expect(await flushMeasurementSave(captureMeasurementSave('p'))).toMatchObject({ ok: false });
});

it('does not write through a read-only Player', async () => {
  measureStore.setState({ readOnly: true });
  expect(await flushMeasurementSave(captureMeasurementSave('p'))).toMatchObject({ ok: true });
  expect(io.writes).toBe(0);
});

it('accepts an empty conversion marker added on load without treating it as changed measurement evidence', async () => {
  const file = { ...measureStore.getState().file, kitPilesConverted: [] };
  measureStore.setState({ file, savedText: JSON.stringify(file) });
  expect(await flushMeasurementSave(captureMeasurementSave('p'))).toMatchObject({ ok: true });
  expect(io.writes).toBe(0);
});
