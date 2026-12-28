// @vitest-environment jsdom
import { defaultSurveySettings, emptyMeasurements, MeasurementsFile } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { spacesManifest } from '../../../../../packages/project/src/export/spaceFixtures';
import { forgetMeasureWrites, measureStore } from '../survey/measureStore';
import { materialsDraft } from '../survey/volumes/materialsDraft';
import {
  captureMeasurementSave,
  flushMeasurementSave,
  verifyMeasurementSave,
} from './savedMeasurements';
import { saveMeasuredCsv } from './measuredCsv';

interface Disk {
  saved: unknown;
  settingsError: string | null;
  settingsGate: Promise<void> | null;
  writeError: string | null;
  /** What happens while the native save dialog is open. */
  asking: () => void;
  files: { data: string; measurementSource?: unknown }[];
}
const io = vi.hoisted((): Disk => ({
  saved: {},
  settingsError: null,
  settingsGate: null,
  writeError: null,
  asking: () => undefined,
  files: [],
}));
vi.mock('../shell', () => ({
  bridge: {
    call: async (channel: string, payload: { file?: unknown }) => {
      if (channel === 'survey:writeSettings') {
        await io.settingsGate;
        return {
          ok: true,
          value: io.settingsError ? { ok: false, error: io.settingsError } : { ok: true },
        };
      }
      if (channel === 'survey:writeMeasurements') {
        if (io.writeError) return { ok: true, value: { ok: false, error: io.writeError } };
        io.saved = structuredClone(payload.file);
        return { ok: true, value: { ok: true } };
      }
      if (channel === 'survey:readMeasurements')
        return {
          ok: true,
          value: { ok: true, file: io.saved, readOnly: false, revision: 'a'.repeat(64) },
        };
      if (channel === 'dialog:savePath') {
        io.asking();
        return { ok: true, value: { path: 'C:/out.csv' } };
      }
      if (channel === 'dialog:saveFile') {
        io.files.push(payload as Disk['files'][number]);
        return { ok: true, value: { path: 'C:/out.csv' } };
      }
      return { ok: false, error: 'Unexpected channel' };
    },
  },
  jobs: { getState: () => ({}) },
}));

const pile = {
  id: 'pile',
  family: 'polygon',
  tool: 'volume',
  label: 'Pile',
  scope: { kind: 'site' },
  points: [
    [0, 0, 0],
    [4, 0, 0],
    [4, 4, 0],
  ],
  items: [{ id: 'v', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false }],
  results: [],
  createdAt: '2026-01-01T00:00:00Z',
};
let sequence = 0;
let id = '';
function open(projectId: string) {
  const file = MeasurementsFile.parse({ ...emptyMeasurements(), measurements: [pile] });
  io.saved = structuredClone(file);
  measureStore.setState({
    projectId,
    status: 'ready',
    readOnly: false,
    file,
    savedText: JSON.stringify(file),
    settings: {
      ...defaultSurveySettings(),
      materials: [{ id: 'rock', name: 'Rock', densityTPerM3: 1.5 }],
    },
    saving: false,
    autosave: false,
    resultsUnwritten: false,
  });
  workspace.setState({
    project: { id: projectId, root: `C:/${projectId}`, manifest: spacesManifest() },
  } as never);
}
const check = (projectId = id) => verifyMeasurementSave(captureMeasurementSave(projectId));

beforeEach(() => {
  forgetMeasureWrites();
  materialsDraft.getState().cancel();
  io.settingsError = null;
  io.settingsGate = null;
  io.writeError = null;
  io.asking = () => undefined;
  io.files = [];
  id = `materials-guard-${String(++sequence)}`;
  open(id);
});

describe('outputs after Materials Save', () => {
  it('refuses after the assignment write failed, until the retry succeeds', async () => {
    materialsDraft.getState().edit('rock', { densityTPerM3: 1.8 });
    materialsDraft.getState().assign('rock', ['pile']);
    io.writeError = 'Disk full';
    expect(await materialsDraft.getState().save()).toContain('Disk full');
    expect(check()).toMatch(/materials/i);
    expect(await flushMeasurementSave(captureMeasurementSave(id))).toMatchObject({ ok: false });
    io.writeError = null;
    expect(await materialsDraft.getState().save()).toBeNull();
    expect(check()).toBeNull();
    expect(await flushMeasurementSave(captureMeasurementSave(id))).toMatchObject({ ok: true });
  });

  it('refuses after a failed density-only Save, until Cancel', async () => {
    materialsDraft.getState().edit('rock', { densityTPerM3: 1.8 });
    io.settingsError = 'Settings locked';
    expect(await materialsDraft.getState().save()).toContain('Settings locked');
    expect(check()).toMatch(/materials/i);
    materialsDraft.getState().cancel();
    expect(check()).toBeNull();
  });

  it('refuses while the settings write is out, and a request made before it', async () => {
    const before = captureMeasurementSave(id);
    let release: () => void = () => undefined;
    io.settingsGate = new Promise((resolve) => {
      release = resolve;
    });
    materialsDraft.getState().edit('rock', { densityTPerM3: 1.8 });
    const saving = materialsDraft.getState().save();
    expect(check()).toMatch(/materials/i);
    // Cancel cannot recall a write already issued: outputs wait for it to land
    materialsDraft.getState().cancel();
    expect(check()).toMatch(/materials/i);
    release();
    await saving;
    expect(check()).toBeNull();
    expect(verifyMeasurementSave(before)).toContain('changed');
  });

  it('keeps the failure with its project across a switch and does not block another', async () => {
    materialsDraft.getState().assign('rock', ['pile']);
    io.writeError = 'Disk full';
    await materialsDraft.getState().save();
    const first = id;
    open(`${first}-other`);
    expect(check(`${first}-other`)).toBeNull();
    open(first);
    expect(check()).toMatch(/materials/i);
    io.writeError = null;
    expect(await materialsDraft.getState().save()).toBeNull();
    expect(check()).toBeNull();
  });

  it('keeps a save interrupted by a project switch blocked until it is retried', async () => {
    let release: () => void = () => undefined;
    io.settingsGate = new Promise((resolve) => {
      release = resolve;
    });
    materialsDraft.getState().edit('rock', { densityTPerM3: 1.8 });
    const saving = materialsDraft.getState().save();
    const first = id;
    open(`${first}-other`);
    release();
    await saving;
    expect(check(`${first}-other`)).toBeNull();
    open(first);
    expect(check()).toMatch(/materials/i);
    expect(await materialsDraft.getState().save()).toBeNull();
    expect(check()).toBeNull();
  });

  it('leaves outputs alone for a draft that was never submitted', () => {
    materialsDraft.getState().edit('rock', { densityTPerM3: 1.8 });
    expect(check()).toBeNull();
  });

  it('the volume over time CSV is refused after a failed Save and written after the retry', async () => {
    materialsDraft.getState().edit('rock', { densityTPerM3: 1.8 });
    materialsDraft.getState().assign('rock', ['pile']);
    io.writeError = 'Disk full';
    await materialsDraft.getState().save();
    await expect(saveMeasuredCsv('piles.csv', 'rows')).rejects.toThrow(/materials/i);
    expect(io.files).toHaveLength(0);
    io.writeError = null;
    await materialsDraft.getState().save();
    expect(await saveMeasuredCsv('piles.csv', 'rows')).toBe('C:/out.csv');
    expect(io.files[0]).toMatchObject({
      data: 'rows',
      measurementSource: { projectId: id, revision: 'a'.repeat(64) },
    });
  });

  it('the CSV is refused when a density is saved while its dialog is open', async () => {
    io.asking = () => {
      const s = measureStore.getState();
      measureStore.setState({
        settings: { ...s.settings, materials: [{ id: 'rock', name: 'Rock', densityTPerM3: 3 }] },
      });
    };
    await expect(saveMeasuredCsv('piles.csv', 'rows')).rejects.toThrow('changed');
    expect(io.files).toHaveLength(0);
  });
});
