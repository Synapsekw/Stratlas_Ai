import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emptyMeasurements,
  MeasurementsFile,
  type ComparisonResult,
  type Layer,
  type PickedOn,
  type ProjectManifest,
  type SitePoint,
} from '@aio/schema';
import { initialDraw, measurementReadout } from '@aio/survey';
import { captureIndex, workspace } from '@aio/workspace';
import { timeline } from '../workspace/timeline';
import type { VertexPick } from './measureSource';
import {
  copyToSurvey,
  drawEvent,
  editEvent,
  isDirty,
  liveReading,
  loadMeasurements,
  measureStore,
  saveMeasurements,
  saveMaterials,
  saveSiteSettings,
  startEditing,
  startTool,
  stopTool,
  flipAzimuth,
  forgetMeasureWrites,
  askNewFolder,
  deleteMeasurements,
  endNewFolder,
  measureFolders,
  renameMeasurement,
  revealMeasurement,
  revertMeasurements,
  select,
  setMeasurementColour,
  setMeasurementHidden,
  setMeasurementsHidden,
  setMeasureVisibilityMemory,
  dismissUndoDelete,
  setAutosave,
  setComputedResults,
  setSeries,
  undoDeleteMeasurements,
  replaceMeasurements,
  setMeasureNote,
  undoMeasureChange,
  updateMeasurement,
  addMeasurement,
  dropSpaceMeasurements,
  setMeasureSpace,
} from './measureStore';
import { measurementsOn } from './measureDates';
import { createMeasureVisibilityMemory } from './measureVisibility';

const io = vi.hoisted(() => ({
  saved: emptyFile(),
  writes: 0,
  settingsFail: false,
  readOnly: false,
  /** Writes per project. */
  writesTo: new Map<string, number>(),
  /** While set, a call on this channel waits for it before it answers. */
  gate: null as { channel: string; wait: Promise<void> } | null,
  /** While set, a write is refused (the disk is full). */
  writeFails: false,
}));
function emptyFile(): MeasurementsFile {
  return { schema: 'aio.measurements/1' as const, measurements: [] };
}
vi.mock('../shell', () => ({
  bridge: {
    call: async (channel: string, payload: { file?: unknown; projectId?: string }) => {
      if (io.gate?.channel === channel) await io.gate.wait;
      if (channel === 'survey:writeSettings')
        return {
          ok: true,
          value: io.settingsFail ? { ok: false, error: 'Settings locked' } : { ok: true },
        };
      if (channel === 'survey:writeMeasurements') {
        if (io.writeFails) return { ok: true, value: { ok: false, error: 'Disk full' } };
        io.saved = MeasurementsFile.parse(JSON.parse(JSON.stringify(payload.file)) as unknown);
        io.writes++;
        const p = payload.projectId ?? '';
        io.writesTo.set(p, (io.writesTo.get(p) ?? 0) + 1);
        return { ok: true, value: { ok: true } };
      }
      if (channel === 'survey:readMeasurements')
        return { ok: true, value: { ok: true, file: io.saved, readOnly: io.readOnly } };
      return { ok: false, error: 'Not configured' };
    },
  },
  jobs: { getState: () => ({}) },
}));

/** The deletion the notice offers to undo (the latest). */
const topUndo = () => measureStore.getState().undoDeletes.at(-1) ?? null;

const env = { view: '3d' as const, clampZ: () => -99, snap: () => null };
const click = (raw: SitePoint) => {
  drawEvent({ type: 'click', raw, screen: { x: 1, y: 1 }, shift: true }, env);
};

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
  } as unknown as Storage;
}
let memory = createMeasureVisibilityMemory(memoryStorage());

const measurement = (id: string, style?: { color: string; fill?: string }) => ({
  id,
  family: 'line' as const,
  tool: 'distance' as const,
  label: id,
  scope: { kind: 'site' as const },
  items: [],
  results: [],
  points: [
    [0, 0, 0],
    [3, 4, 0],
  ] as SitePoint[],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...(style ? { style } : {}),
});
/** Load a saved file with these measurements for 'p1' through the mocked bridge. */
async function loadFile(
  ms: (ReturnType<typeof measurement> & { folder?: string })[],
): Promise<void> {
  io.saved = MeasurementsFile.parse({ schema: 'aio.measurements/1', measurements: ms });
  measureStore.setState({ projectId: null });
  await loadMeasurements('p1');
}

beforeEach(() => {
  io.saved = emptyFile();
  io.writes = 0;
  io.readOnly = false;
  io.writesTo.clear();
  io.gate = null;
  io.writeFails = false;
  io.settingsFail = false;
  forgetMeasureWrites();
  memory = createMeasureVisibilityMemory(memoryStorage());
  setMeasureVisibilityMemory(memory);
  measureStore.setState({
    file: emptyMeasurements(),
    savedText: JSON.stringify(emptyMeasurements()),
    projectId: 'test',
    status: 'ready',
    readOnly: false,
    tool: null,
    draw: null,
    editing: null,
    selected: [],
    focus: null,
    message: null,
    autosave: false,
    saving: false,
    measurementsVisible: true,
    hiddenMeasurements: [],
    // a test that does not load a file starts with no undo or reveal of the one before
    undoDeletes: [],
    reveal: null,
  });
});

describe('telecom fixed point drawing and persistence', () => {
  it('finishes tilt on the second actual pick, preserving its height without angle locking', () => {
    startTool('antenna-tilt');
    click([10, 20, 30]);
    click([10, 20, 40]);
    expect(measureStore.getState().file.measurements[0]?.points).toEqual([
      [10, 20, 30],
      [10, 20, 40],
    ]);
    expect(measureStore.getState().tool).toBeNull();
    expect(io.writes).toBe(0);
    expect(isDirty(measureStore.getState())).toBe(true);
  });

  it('rejects coincident endpoints and lets the user replace the last pick', () => {
    startTool('clearance');
    click([1, 2, 3]);
    click([1, 2, 3]);
    expect(measureStore.getState().file.measurements).toHaveLength(0);
    expect(measureStore.getState().draw?.points).toHaveLength(1);
    expect(measureStore.getState().message).toBeTruthy();
    click([1, 2, 8]);
    expect(measureStore.getState().file.measurements).toHaveLength(1);
  });

  it('supports undo and cancel while typed values and an early Finish cannot construct points', () => {
    startTool('azimuth');
    click([0, 0, 10]);
    click([0, 0, 20]);
    drawEvent({ type: 'key', key: '5' }, env);
    drawEvent({ type: 'key', key: 'Enter' }, env);
    expect(measureStore.getState().draw?.points).toHaveLength(2);
    drawEvent({ type: 'undo' }, env);
    expect(measureStore.getState().draw?.points).toHaveLength(1);
    drawEvent({ type: 'key', key: 'Escape' }, env);
    expect(measureStore.getState().tool).toBeNull();
  });

  it('prevents map picks and read-only input from creating telecom measurements', () => {
    startTool('clearance');
    drawEvent(
      { type: 'click', raw: [1, 2, 3], screen: { x: 1, y: 1 }, shift: false },
      { view: 'map' },
    );
    expect(measureStore.getState().draw?.points).toHaveLength(0);
    measureStore.setState({ readOnly: true });
    click([1, 2, 3]);
    click([1, 2, 4]);
    expect(measureStore.getState().file.measurements).toHaveLength(0);
    stopTool();
    startTool('azimuth');
    expect(measureStore.getState().tool).toBeNull();
  });

  it('keeps azimuth at three vertices during edits and preserves a flipped normal on save/reopen', async () => {
    startTool('azimuth');
    click([0, 0, 0]);
    click([0, 0, 2]);
    click([2, 0, 0]);
    const m = measureStore.getState().file.measurements[0];
    expect(m).toBeDefined();
    if (!m) return;
    flipAzimuth(m.id);
    startEditing();
    editEvent({ type: 'down-mid', seg: 0 });
    editEvent({ type: 'delete', vertex: 0 });
    expect(measureStore.getState().editing?.points).toHaveLength(3);
    editEvent({ type: 'set', vertex: 0, coords: { z: 1 } });
    expect(measureStore.getState().file.measurements[0]?.points[0]?.[2]).toBe(1);
    await saveMeasurements();
    expect(isDirty(measureStore.getState())).toBe(false);
    await loadMeasurements(null);
    await loadMeasurements('test');
    const reopened = measureStore.getState().file.measurements[0];
    expect(reopened && measurementReadout(reopened)[0]?.value).toBe(180);
    startTool('azimuth');
    click([0, 0, 1]);
    await loadMeasurements(null);
    expect(measureStore.getState().tool).toBeNull();
  });
});

describe('saved measurement view visibility', () => {
  it('drawing and editing do not unhide; a new measurement is visible', async () => {
    await loadFile([measurement('m1'), measurement('m2')]);
    setMeasurementsHidden(['m1'], true);
    startTool('distance');
    click([0, 0, 0]);
    click([3, 4, 0]);
    drawEvent({ type: 'key', key: 'Enter' }, env);
    const s = measureStore.getState();
    expect(s.hiddenMeasurements).toEqual(['m1']);
    expect(s.hiddenMeasurements).not.toContain(s.focus);
    select(['m2'], 'm2');
    startEditing();
    expect(measureStore.getState().hiddenMeasurements).toEqual(['m1']);
  });
});

describe('one Distance tool, with a measure-without-saving mode (D19)', () => {
  it('a transient Distance reads, finishes and keeps its line, but never adds a measurement', () => {
    startTool('distance', { transient: true });
    expect(measureStore.getState().tool).toMatchObject({ tool: 'distance', transient: true });
    click([0, 0, 0]);
    click([3, 4, 0]);
    drawEvent({ type: 'key', key: 'Enter' }, env);
    const s = measureStore.getState();
    expect(s.file.measurements).toHaveLength(0);
    expect(isDirty(s)).toBe(false);
    // the result stays on the canvas: its points, done, the tool still on
    expect(s.draw?.done).toBe(true);
    expect(s.draw?.points).toHaveLength(2);
    expect(s.tool?.tool).toBe('distance');
    // moving the pointer keeps the finished line; the next click starts a new one
    drawEvent({ type: 'move', raw: [9, 9, 0], screen: { x: 2, y: 2 }, shift: false }, env);
    expect(measureStore.getState().draw?.points).toHaveLength(2);
    click([5, 5, 0]);
    expect(measureStore.getState().draw?.points).toHaveLength(1);
  });

  it('a read-only project always measures transient, and only with the tools that read', () => {
    measureStore.setState({ readOnly: true });
    startTool('distance');
    expect(measureStore.getState().tool).toMatchObject({ tool: 'distance', transient: true });
    click([0, 0, 0]);
    click([0, 10, 0]);
    expect(measureStore.getState().draw?.points).toHaveLength(2);
    drawEvent({ type: 'finish' }, env);
    expect(measureStore.getState().file.measurements).toHaveLength(0);
    stopTool();
    startTool('area');
    expect(measureStore.getState().tool).toBeNull();
  });

  it('a normal Distance puts the line in the project on Enter (unsaved until Save)', () => {
    startTool('distance');
    expect(measureStore.getState().tool?.transient).toBeFalsy();
    click([0, 0, 0]);
    click([3, 4, 0]);
    drawEvent({ type: 'key', key: 'Enter' }, env);
    const s = measureStore.getState();
    expect(s.file.measurements.map((m) => [m.tool, m.label])).toEqual([['distance', 'Distance 1']]);
    expect(s.reveal).toEqual({ id: s.focus, seq: s.reveal?.seq, openSidebar: false });
    expect(io.writes).toBe(0);
  });

  it('hides and shows one saved measurement in the views', () => {
    startTool('distance');
    click([0, 0, 0]);
    click([3, 4, 0]);
    drawEvent({ type: 'finish' }, env);
    const id = measureStore.getState().file.measurements[0]?.id ?? '';
    setMeasurementHidden(id, true);
    expect(measureStore.getState().hiddenMeasurements).toEqual([id]);
    setMeasurementHidden(id, false);
    expect(measureStore.getState().hiddenMeasurements).toEqual([]);
    // view state only: the file is untouched
    expect(isDirty(measureStore.getState())).toBe(true);
    expect(io.writes).toBe(0);
  });
});

describe('measurement layers: remembered visibility and edits', () => {
  const two = () => loadFile([measurement('m1'), measurement('m2')]);
  const find = (id: string) => measureStore.getState().file.measurements.find((m) => m.id === id);

  it('hiding is personal view state: not unsaved, no write, remembered on reload', async () => {
    await two();
    setMeasurementsHidden(['m1'], true);
    expect(isDirty(measureStore.getState())).toBe(false);
    expect(io.writes).toBe(0);
    measureStore.setState({ projectId: null });
    await loadMeasurements('p1');
    expect(measureStore.getState().hiddenMeasurements).toEqual(['m1']);
  });

  it('a deleted hidden id survives Revert and is pruned on the next load', async () => {
    await two();
    setMeasurementsHidden(['m1'], true);
    deleteMeasurements(['m1']);
    revertMeasurements();
    expect(measureStore.getState().hiddenMeasurements).toEqual(['m1']);
    io.saved = MeasurementsFile.parse({
      schema: 'aio.measurements/1',
      measurements: [measurement('m2')],
    });
    measureStore.setState({ projectId: null });
    await loadMeasurements('p1');
    expect(measureStore.getState().hiddenMeasurements).toEqual([]);
    expect(memory.load('p1')).toEqual([]);
  });

  it('a read-only package still hides and remembers', async () => {
    io.readOnly = true;
    await two();
    setMeasurementsHidden(['m1'], true);
    expect(memory.load('p1')).toEqual(['m1']);
  });

  it('a preset colour sets the colour, and the fill only when it matched', async () => {
    await loadFile([
      measurement('m1', { color: '#ffd166', fill: '#ffd166' }),
      measurement('m2', { color: '#ffd166', fill: '#000000' }),
      measurement('m3'),
    ]);
    setMeasurementColour(['m1', 'm2', 'm3'], '#ef476f');
    expect(find('m1')?.style).toMatchObject({ color: '#ef476f', fill: '#ef476f' });
    expect(find('m2')?.style).toMatchObject({ color: '#ef476f', fill: '#000000' });
    expect(find('m3')?.style).toEqual({ color: '#ef476f' });
    expect(isDirty(measureStore.getState())).toBe(true);
  });

  it('renames up to 200 characters, never to empty', async () => {
    await two();
    expect(renameMeasurement('m1', '  Fence line  ')).toBe(true);
    expect(find('m1')?.label).toBe('Fence line');
    expect(renameMeasurement('m1', 'Fence line')).toBe(false);
    expect(renameMeasurement('m1', '   ')).toBe(false);
    expect(renameMeasurement('m1', 'x'.repeat(201))).toBe(false);
    expect(renameMeasurement('m1', 'x'.repeat(200))).toBe(true);
  });

  it('asks the tree to reveal a measurement and to open a new folder', () => {
    revealMeasurement('m1');
    const seq = measureStore.getState().reveal?.seq ?? 0;
    expect(measureStore.getState().reveal).toEqual({ id: 'm1', seq, openSidebar: true });
    askNewFolder(['m1', 'm2']);
    expect(measureStore.getState().newFolder).toMatchObject({ ids: ['m1', 'm2'] });
    expect(measureStore.getState().reveal).toMatchObject({ id: 'm1', seq: seq + 1 });
    endNewFolder();
    expect(measureStore.getState().newFolder).toBeNull();
  });

  it('lists the distinct folders A to Z', () => {
    const f = MeasurementsFile.parse({
      schema: 'aio.measurements/1',
      measurements: [
        { ...measurement('a'), folder: ' Zed ' },
        { ...measurement('b'), folder: 'alpha' },
        { ...measurement('c'), folder: 'Zed' },
        { ...measurement('d'), folder: '  ' },
      ],
    });
    expect(measureFolders(f)).toEqual(['alpha', 'Zed']);
  });
});

describe('a deletion can be undone', () => {
  const three = () =>
    loadFile([
      { ...measurement('m1'), folder: 'Fence' },
      measurement('m2', { color: '#ff0000', fill: '#00ff00' }),
      { ...measurement('m3'), folder: 'Fence' },
    ]);
  const ids = () => measureStore.getState().file.measurements.map((m) => m.id);
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('deleting offers an undo that brings the same measurements back in their places', async () => {
    await three();
    const before = measureStore.getState().file;
    deleteMeasurements(['m1', 'm3']);
    expect(ids()).toEqual(['m2']);
    expect(topUndo()?.items.map((x) => x.m.id)).toEqual(['m1', 'm3']);
    undoDeleteMeasurements();
    expect(measureStore.getState().file.measurements).toEqual(before.measurements);
    expect(isDirty(measureStore.getState())).toBe(false);
    expect(topUndo()).toBeNull();
  });

  it('the undo puts the measurements back after later edits, without doubling one already back', async () => {
    await three();
    deleteMeasurements(['m2']);
    revertMeasurements();
    // Revert brought it back already: the undo has nothing left to do
    expect(topUndo()).toBeNull();
    deleteMeasurements(['m1']);
    // a later edit: a new measurement at the end
    measureStore.setState((s) => ({
      file: { ...s.file, measurements: [...s.file.measurements, measurement('m4')] },
    }));
    undoDeleteMeasurements();
    expect(ids()).toEqual(['m1', 'm2', 'm3', 'm4']);
    undoDeleteMeasurements();
    expect(ids()).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  it('with Autosave on, the undo is saved too, even while the deletion is still being written', async () => {
    await three();
    setAutosave(true);
    deleteMeasurements(['m2']);
    // the deletion's save is in flight
    expect(measureStore.getState().saving).toBe(true);
    undoDeleteMeasurements();
    await flush();
    await flush();
    expect(io.saved.measurements.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(isDirty(measureStore.getState())).toBe(false);
  });

  it('dismissing, a project switch and a read-only file leave no undo', async () => {
    await three();
    deleteMeasurements(['m1']);
    dismissUndoDelete();
    expect(topUndo()).toBeNull();
    deleteMeasurements(['m2']);
    measureStore.setState({ projectId: null });
    await loadMeasurements('p1');
    expect(topUndo()).toBeNull();
    measureStore.setState({ readOnly: true });
    deleteMeasurements(['m1']);
    expect(topUndo()).toBeNull();
  });

  it('a second deletion keeps the first one undoable: Undo takes them back latest first', async () => {
    await three();
    const before = measureStore.getState().file;
    deleteMeasurements(['m1']);
    deleteMeasurements(['m3']);
    expect(topUndo()?.items.map((x) => x.m.id)).toEqual(['m3']);
    undoDeleteMeasurements();
    expect(ids()).toEqual(['m2', 'm3']);
    expect(topUndo()?.items.map((x) => x.m.id)).toEqual(['m1']);
    undoDeleteMeasurements();
    expect(measureStore.getState().file.measurements).toEqual(before.measurements);
    expect(topUndo()).toBeNull();
  });

  it('keeps the last 10 deletions; Revert trims what it brought back, Dismiss lets go of all', async () => {
    await loadFile(Array.from({ length: 12 }, (_, i) => measurement(`m${String(i)}`)));
    for (let i = 0; i < 12; i++) deleteMeasurements([`m${String(i)}`]);
    expect(measureStore.getState().undoDeletes).toHaveLength(10);
    for (let i = 0; i < 10; i++) undoDeleteMeasurements();
    // the two oldest deletions are gone for good
    expect(ids()).toEqual(Array.from({ length: 10 }, (_, i) => `m${String(i + 2)}`));
    expect(topUndo()).toBeNull();
    await three();
    deleteMeasurements(['m1']);
    deleteMeasurements(['m2']);
    expect(await saveMeasurements()).toBe(true);
    deleteMeasurements(['m3']);
    revertMeasurements();
    // m3 came back with Revert; m1 and m2 were saved gone, so their undos stay
    expect(measureStore.getState().undoDeletes.map((u) => u.items[0]?.m.id)).toEqual(['m1', 'm2']);
    dismissUndoDelete();
    expect(measureStore.getState().undoDeletes).toEqual([]);
  });
});

describe('an autosave and the undo against what happens meanwhile', () => {
  const gate = (channel: string) => {
    let open: () => void = () => undefined;
    io.gate = {
      channel,
      wait: new Promise<void>((r) => {
        open = r;
      }),
    };
    return () => {
      io.gate = null;
      open();
    };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };

  const rock = [{ id: 'rock', name: 'Rock', densityTPerM3: 1.6 }];
  const stockpile = (id: string) => ({
    ...measurement(id),
    family: 'polygon' as const,
    tool: 'volume' as const,
    points: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ] as SitePoint[],
  });
  const loadPiles = async () => {
    io.saved = MeasurementsFile.parse({
      ...emptyFile(),
      measurements: [stockpile('a'), stockpile('b')],
    });
    await loadMeasurements('yard');
  };
  it.each([false, true])('Materials Save awaits its own write with autosave %s', async (auto) => {
    await loadPiles();
    setAutosave(auto);
    const release = gate('survey:writeMeasurements');
    let finished = false;
    const save = saveMaterials(rock, { a: 'rock' }).then((err) => {
      finished = true;
      return err;
    });
    await flush();
    expect(finished).toBe(false);
    release();
    expect(await save).toBeNull();
    expect(io.writes).toBe(1);
    expect(isDirty(measureStore.getState())).toBe(false);
    await loadMeasurements(null);
    await loadMeasurements('yard');
    expect(measureStore.getState().file.measurements[0]?.material).toBe('rock');
  });

  it('saves only targeted materials and new assigned piles, retaining unrelated pending edits', async () => {
    await loadPiles();
    renameMeasurement('a', 'Unsaved name');
    deleteMeasurements(['b']);
    addMeasurement(stockpile('c'));
    addMeasurement(stockpile('other'));
    expect(await saveMaterials(rock, { a: 'rock', c: 'rock' })).toBeNull();
    expect(io.saved.measurements.map((m) => [m.id, m.label, m.material])).toEqual([
      ['a', 'a', 'rock'],
      ['b', 'b', undefined],
      ['c', 'c', 'rock'],
    ]);
    const state = measureStore.getState();
    expect(state.file.measurements.map((m) => m.label)).toEqual(['Unsaved name', 'c', 'other']);
    expect(isDirty(state)).toBe(true);
    expect(await saveMaterials(rock, { a: null })).toBeNull();
    expect(io.saved.measurements[0]?.material).toBeUndefined();
  });

  it('surfaces settings failure, then assignment failure, then succeeds on retry', async () => {
    await loadPiles();
    io.settingsFail = true;
    expect(await saveMaterials(rock, { a: 'rock' })).toContain('Settings locked');
    expect(io.writes).toBe(0);
    io.settingsFail = false;
    io.writeFails = true;
    expect(await saveMaterials(rock, { a: 'rock' })).toMatch(/saved.*Disk full/i);
    expect(measureStore.getState().settings.materials).toEqual(rock);
    expect(measureStore.getState().file.measurements[0]?.material).toBeUndefined();
    expect(measureStore.getState().saving).toBe(false);
    io.writeFails = false;
    expect(await saveMaterials(rock, { a: 'rock' })).toBeNull();
    expect(io.saved.measurements[0]?.material).toBe('rock');
  });

  it('rejects removed or incompatible assignment targets', async () => {
    await loadPiles();
    deleteMeasurements(['a']);
    addMeasurement(measurement('line'));
    expect(await saveMaterials(rock, { a: 'rock' })).toBeTruthy();
    expect(await saveMaterials(rock, { line: 'rock' })).toBeTruthy();
    expect(io.writes).toBe(0);
  });

  it('waits for a prior save and preserves edits made during the material write', async () => {
    await loadPiles();
    renameMeasurement('a', 'First');
    const release = gate('survey:writeMeasurements');
    const first = saveMeasurements();
    const material = saveMaterials(rock, { a: 'rock' });
    await flush();
    const release2 = gate('survey:writeMeasurements');
    const secondGate = io.gate;
    release();
    io.gate = secondGate;
    await first;
    await flush();
    expect(io.writes).toBe(1);
    renameMeasurement('a', 'Later');
    release2();
    expect(await material).toBeNull();
    expect(io.saved.measurements[0]).toMatchObject({ label: 'First', material: 'rock' });
    expect(measureStore.getState().file.measurements[0]).toMatchObject({
      label: 'Later',
      material: 'rock',
    });
    expect(isDirty(measureStore.getState())).toBe(true);
  });

  it('does not duplicate a new assigned row that appears in a refreshed baseline', async () => {
    await loadPiles();
    addMeasurement(stockpile('c'));
    const release = gate('survey:writeMeasurements');
    const save = saveMaterials(rock, { c: 'rock' });
    await flush();
    const state = measureStore.getState();
    measureStore.setState({ savedText: JSON.stringify(state.file) });
    release();
    expect(await save).toBeNull();
    const baseline = JSON.parse(measureStore.getState().savedText) as MeasurementsFile;
    expect(baseline.measurements.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(baseline.measurements.at(-1)?.material).toBe('rock');
  });

  it('keeps the newer material if the target was reassigned while writing', async () => {
    await loadPiles();
    const release = gate('survey:writeMeasurements');
    const save = saveMaterials(rock, { a: 'rock' });
    await flush();
    updateMeasurement('a', (m) => ({ ...m, material: 'sand' }));
    release();
    expect(await save).toBeTruthy();
    expect(io.saved.measurements[0]?.material).toBe('rock');
    expect(measureStore.getState().file.measurements[0]?.material).toBe('sand');
    expect(isDirty(measureStore.getState())).toBe(true);
  });

  it('keeps autosave working for edits while the assignment is in flight', async () => {
    await loadPiles();
    setAutosave(true);
    const release = gate('survey:writeMeasurements');
    const save = saveMaterials(rock, { a: 'rock' });
    await flush();
    renameMeasurement('a', 'Edited');
    release();
    expect(await save).toBeNull();
    await flush();
    expect(io.saved.measurements[0]).toMatchObject({ label: 'Edited', material: 'rock' });
    expect(isDirty(measureStore.getState())).toBe(false);
    expect(io.writes).toBe(2);
  });

  it('does not publish a late settings write after A to B to A', async () => {
    await loadPiles();
    const release = gate('survey:writeSettings');
    const save = saveSiteSettings({ ...measureStore.getState().settings, materials: rock });
    await loadMeasurements('elsewhere');
    // the project's own reload reads its files only once that write has landed
    const reopened = loadMeasurements('yard');
    await flush();
    expect(measureStore.getState().status).toBe('loading');
    release();
    expect(await save).toBeTruthy();
    await reopened;
    expect(measureStore.getState().status).toBe('ready');
    expect(measureStore.getState().settings.materials).not.toEqual(rock);
  });

  it('does not assign to another project when settings finish late', async () => {
    await loadPiles();
    const release = gate('survey:writeSettings');
    const save = saveMaterials(rock, { a: 'rock' });
    await flush();
    await loadMeasurements('elsewhere');
    release();
    expect(await save).toBeTruthy();
    expect(io.writes).toBe(0);
  });

  it('does not publish a late assignment write onto another load', async () => {
    await loadPiles();
    const release = gate('survey:writeMeasurements');
    const save = saveMaterials(rock, { a: 'rock' });
    await flush();
    await loadMeasurements('elsewhere');
    release();
    expect(await save).toBeTruthy();
    expect(measureStore.getState().file.measurements[0]?.material).toBeUndefined();
    expect(io.writesTo.get('elsewhere')).toBeUndefined();
  });

  it('a save still writing for one project does not touch, or save, the next one', async () => {
    await loadFile([measurement('m1'), measurement('m2')]);
    measureStore.setState({ projectId: 'A' });
    setAutosave(true);
    const writeA = gate('survey:writeMeasurements');
    deleteMeasurements(['m1']);
    expect(measureStore.getState().saving).toBe(true);
    // the person opens B; its file is still being read when A's write answers
    const readB = gate('survey:readMeasurements');
    void loadMeasurements('B');
    const bSaved = measureStore.getState().savedText;
    writeA();
    await flush();
    expect(io.writesTo.get('B') ?? 0).toBe(0);
    expect(measureStore.getState().projectId).toBe('B');
    expect(measureStore.getState().savedText).toBe(bSaved);
    expect(measureStore.getState().saving).toBe(false);
    readB();
    await flush();
    expect(io.writesTo.get('B') ?? 0).toBe(0);
    setAutosave(false);
  });

  it('opening a project again waits for its write still in flight, then reads what it wrote', async () => {
    await loadFile([measurement('m1'), measurement('m2')]);
    measureStore.setState({ projectId: 'A' });
    setAutosave(true);
    const writeA = gate('survey:writeMeasurements');
    deleteMeasurements(['m1']);
    expect(measureStore.getState().saving).toBe(true);
    // A, then B, then A again while A's first write is still in flight
    await loadMeasurements('B');
    const loadA = loadMeasurements('A');
    await flush();
    // the file is not read before the write lands
    expect(measureStore.getState().status).toBe('loading');
    writeA();
    await loadA;
    await flush();
    const loaded = measureStore.getState();
    expect(loaded.status).toBe('ready');
    expect(loaded.file.measurements.map((m) => m.id)).toEqual(['m2']);
    expect(isDirty(loaded)).toBe(false);
    expect(loaded.message).toBeNull();
    setAutosave(false);
  });

  it('a write that fails still lets the project open again', async () => {
    await loadFile([measurement('m1'), measurement('m2')]);
    measureStore.setState({ projectId: 'A' });
    setAutosave(true);
    io.writeFails = true;
    const writeA = gate('survey:writeMeasurements');
    deleteMeasurements(['m1']);
    await loadMeasurements('B');
    const loadA = loadMeasurements('A');
    writeA();
    await loadA;
    expect(measureStore.getState().status).toBe('ready');
    expect(measureStore.getState().file.measurements.map((m) => m.id)).toEqual(['m1', 'm2']);
    setAutosave(false);
  });

  /** A, then B, then A again, with each of A's two reads waiting for its own door. */
  async function aBaWithReadsHeld(): Promise<{
    openFirst: () => void;
    openSecond: () => void;
    done: Promise<unknown>;
  }> {
    io.saved = MeasurementsFile.parse({
      schema: 'aio.measurements/1',
      measurements: [measurement('m1'), measurement('m2')],
    });
    measureStore.setState({ projectId: null });
    const doors: (() => void)[] = [];
    const hold = () => {
      let open: () => void = () => undefined;
      const wait = new Promise<void>((r) => {
        open = r;
      });
      io.gate = { channel: 'survey:readMeasurements', wait };
      doors.push(open);
    };
    hold();
    const a1 = loadMeasurements('A');
    io.gate = null;
    const b = loadMeasurements('B');
    hold();
    const a2 = loadMeasurements('A');
    io.gate = null;
    await flush();
    const [openFirst = () => undefined, openSecond = () => undefined] = doors;
    return { openFirst, openSecond, done: Promise.all([a1, b, a2]) };
  }

  it('the first read of A answering after A was opened again is not taken as loaded', async () => {
    const { openFirst, openSecond, done } = await aBaWithReadsHeld();
    openFirst();
    await flush();
    // the latest load's read is still out: nothing to show or edit yet
    expect(measureStore.getState().status).toBe('loading');
    openSecond();
    await done;
    expect(measureStore.getState().status).toBe('ready');
    deleteMeasurements(['m1']);
    expect(measureStore.getState().file.measurements.map((m) => m.id)).toEqual(['m2']);
  });

  it('the first read of A answering late does not put back the file over an edit', async () => {
    const { openFirst, openSecond, done } = await aBaWithReadsHeld();
    openSecond();
    await flush();
    expect(measureStore.getState().status).toBe('ready');
    deleteMeasurements(['m1']);
    openFirst();
    await done;
    await flush();
    const s = measureStore.getState();
    expect(s.file.measurements.map((m) => m.id)).toEqual(['m2']);
    expect(isDirty(s)).toBe(true);
    expect(s.undoDeletes).toHaveLength(1);
  });

  it('saving is refused unless the file is loaded', async () => {
    for (const status of ['idle', 'loading', 'error'] as const) {
      measureStore.setState({
        status,
        file: { schema: 'aio.measurements/1', measurements: [measurement('m1')] },
      });
      expect(await saveMeasurements()).toBe(false);
    }
    expect(io.writes).toBe(0);
    expect(measureStore.getState().saving).toBe(false);
  });

  it('Undo while another measurement is being edited ends that edit: no geometry crosses over', async () => {
    await loadFile([
      measurement('x'),
      {
        ...measurement('r'),
        points: [
          [10, 10, 0],
          [13, 14, 0],
        ] as SitePoint[],
      },
    ]);
    select(['x'], 'x');
    startEditing();
    expect(measureStore.getState().editing).not.toBeNull();
    deleteMeasurements(['r']);
    undoDeleteMeasurements();
    editEvent({ type: 'set', vertex: 0, coords: { z: 7 } });
    const r = measureStore.getState().file.measurements.find((m) => m.id === 'r');
    expect(r?.points).toEqual([
      [10, 10, 0],
      [13, 14, 0],
    ]);
  });
});

describe('liveReading', () => {
  it('liveReading shows the primary row', () => {
    // distance headlines the slope length (13 m here), not the horizontal 5 m
    measureStore.setState({
      tool: { tool: 'distance', template: null, picks: {} },
      draw: {
        ...initialDraw('line'),
        points: [
          [0, 0, 0],
          [3, 4, 12],
        ],
        done: true,
      },
    });
    const reading = liveReading(measureStore.getState());
    expect(reading).toMatch(/^13(\.0+)? m$/);
  });
});

describe('a new measurement takes its source layer and date', () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const layers: Layer[] = [
    {
      kind: 'raster',
      id: 'dsm-jan',
      name: 'DSM',
      visible: true,
      role: 'dsm',
      format: 'cog',
      src: { path: 'rasters/dsm-jan.tif' },
      capture: 'jan',
    },
    {
      kind: 'mesh',
      id: 'model-jun',
      name: 'Model',
      visible: true,
      src: { path: 'models/model-jun.glb' },
      transform: I,
      capture: 'jun',
    },
  ];
  /** June is lined up 20 m south of January. */
  const manifest: ProjectManifest = {
    schema: 'aio.project/1',
    id: 'p1',
    name: 'Dated',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: [
      { id: 'jan', label: 'January', date: '2026-01-01' },
      {
        id: 'jun',
        label: 'June',
        date: '2026-06-01',
        lineUp: { eastM: 0, northM: -20, with: 'jan', at: '2026-10-16T08:00:00Z' },
      },
    ],
    layers,
    severityModels: [],
    classCatalogues: [],
  };
  const on = (layer: string | null, kind: PickedOn): VertexPick => ({ layer, on: kind });
  const clickOn = (raw: SitePoint, pick?: VertexPick) => {
    drawEvent({ type: 'click', raw, screen: { x: 1, y: 1 }, shift: true }, env, pick);
  };
  const triangle = (picks: VertexPick[]) => {
    startTool('area');
    clickOn([0, 0, 0], picks[0]);
    clickOn([10, 0, 0], picks[1]);
    clickOn([10, 10, 0], picks[2]);
    drawEvent({ type: 'finish' }, env);
    const m = measureStore.getState().file.measurements[0];
    if (!m) throw new Error('no measurement was drawn');
    return m;
  };

  beforeEach(() => {
    workspace.getState().openProject({ id: 'p1', root: 'E:/p', manifest });
    workspace.getState().setDates(captureIndex(manifest));
    timeline.setState({ focus: null });
  });
  afterEach(() => {
    workspace.setState({ project: null, dates: null });
    timeline.setState({ focus: null });
  });

  function openRoom() {
    const local = { ...manifest, crs: { local: 'flyability' } };
    workspace.getState().openProject({ id: 'p1', root: 'E:/p', manifest: local });
    workspace.getState().setDates(captureIndex(local));
    setMeasureSpace('main');
  }

  it('links one clearance using both real surface elevations and stops after two picks', () => {
    openRoom();
    const then = vi.fn();
    startTool('clearance', {
      inspectionLabel: 'Gap',
      forOther: { prompt: 'Pick both faces', then },
    });
    clickOn([1, 0, 0], on('model-jun', 'model'));
    clickOn([1, 0, 3], on('model-jun', 'model'));
    const saved = measureStore.getState().file.measurements[0];
    expect(then).toHaveBeenCalledWith(saved);
    expect(saved?.label).toBe('Gap 1');
    expect(measureStore.getState().tool).toBeNull();
  });

  it('clears the previous selection and waits for a separate offset sample', () => {
    openRoom();
    const m = triangle([]);
    select([m.id], m.id);
    startTool('surface-offset', { inspectionLabel: 'Offset' });
    expect(measureStore.getState().focus).toBeNull();
    expect(measureStore.getState().selected).toEqual([]);
    clickOn([0, 0, 0]);
    clickOn([1, 0, 0]);
    clickOn([0, 1, 0]);
    expect(measureStore.getState().draw?.cursor).toBeNull();
    expect(liveReading(measureStore.getState())).toBeNull();
    clickOn([0, 0, 0]);
    expect(measureStore.getState().draw?.points).toHaveLength(3);
    expect(measureStore.getState().message).toBeTruthy();
    clickOn([1, 1, 0]);
    expect(measureStore.getState().file.measurements).toHaveLength(2);
  });

  it('requires three noncollinear references and a fourth sample for an offset', () => {
    openRoom();
    startTool('surface-offset');
    const pick = (p: SitePoint) => {
      clickOn(p, on('model-jun', 'model'));
    };
    pick([0, 0, 0]);
    pick([2, 0, 0]);
    drawEvent({ type: 'finish' }, env);
    expect(measureStore.getState().file.measurements).toHaveLength(0);
    pick([3, 0, 0]);
    expect(measureStore.getState().draw?.points).toHaveLength(2);
    expect(measureStore.getState().message).toBeTruthy();
    pick([0, 0, 2]);
    pick([1, 0.08, 1]);
    const saved = measureStore.getState().file.measurements[0];
    expect(saved?.points).toHaveLength(4);
    expect(measureStore.getState().tool).toBeNull();
    if (!saved) throw Error('no saved offset');
    select([saved.id], saved.id);
    startEditing();
    editEvent({ type: 'delete', vertex: 1 });
    expect(measureStore.getState().file.measurements[0]?.points).toHaveLength(4);
  });

  it('rejects crossed wall patches and abandons live picks when leaving a room', () => {
    openRoom();
    startTool('area');
    for (const p of [
      [0, 0, 0],
      [1, 0, 1],
      [1, 0, 0],
      [0, 0, 1],
    ] as SitePoint[])
      clickOn(p, on('model-jun', 'model'));
    drawEvent({ type: 'finish' }, env);
    expect(measureStore.getState().file.measurements).toHaveLength(0);
    expect(measureStore.getState().message).toBeTruthy();
    setMeasureSpace('other', true);
    expect(measureStore.getState().tool).toBeNull();
    setMeasureSpace(null);
  });

  it('a drawn polygon is scoped to its first vertex layer date with one kind per vertex', () => {
    const m = triangle([
      on('model-jun', 'model'),
      on('dsm-jan', 'ground'),
      on('model-jun', 'model'),
    ]);
    expect(m.scope).toEqual({ kind: 'survey', capture: 'jun' });
    expect(m.source).toEqual({ layer: 'model-jun' });
    expect(m.pickedOn).toEqual(['model', 'ground', 'model']);
    // drawn points are saved in the date's frame: June's 20 m shift taken off
    expect(m.points[0]?.[0]).toBe(0);
    expect(Math.abs(m.points[0]?.[1] ?? 0)).toBe(20);
    expect(MeasurementsFile.safeParse(measureStore.getState().file).success).toBe(true);
  });

  it('a drawn volume has its comparison at once: the default base under the current survey', () => {
    const draw = (tool: 'volume' | 'area') => {
      startTool(tool);
      clickOn([0, 0, 0]);
      clickOn([10, 0, 0]);
      clickOn([10, 10, 0]);
      drawEvent({ type: 'finish' }, env);
      return measureStore.getState().file.measurements.at(-1);
    };
    const one = draw('volume');
    expect(one?.tool).toBe('volume');
    expect(one?.items).toEqual([
      {
        id: expect.any(String) as string,
        from: { kind: 'smart' },
        to: { kind: 'current' },
        useDeadband: false,
      },
    ]);
    expect(MeasurementsFile.safeParse(measureStore.getState().file).success).toBe(true);
    // no other tool is given one
    expect(draw('area')?.items).toEqual([]);
  });

  it('a typed point takes the last layer on the ground, and no pick falls back to the base layer', () => {
    timeline.setState({ focus: 'jan' });
    const m = triangle([]);
    expect(m.scope).toEqual({ kind: 'survey', capture: 'jan' });
    expect(m.source).toEqual({ layer: 'dsm-jan' });
    expect(m.pickedOn).toEqual(['ground', 'ground', 'ground']);
  });

  it('a project with no dates keeps site scope and still records the source', () => {
    workspace.setState({ dates: null });
    const m = triangle([on('dsm-jan', 'ground'), on('dsm-jan', 'ground'), on('dsm-jan', 'ground')]);
    expect(m.scope).toEqual({ kind: 'site' });
    expect(m.source).toEqual({ layer: 'dsm-jan' });
  });

  it('forgets the unsupported first source after deleting the first local line vertex', () => {
    const local = { ...manifest, crs: { local: 'flyability' } };
    workspace.getState().openProject({ id: 'p1', root: 'E:/p', manifest: local });
    workspace.getState().setDates(captureIndex(local));
    startTool('distance');
    clickOn([0, 0, 0], on('model-jun', 'model'));
    clickOn([10, 0, 0], on(null, 'model'));
    clickOn([20, 0, 0], on(null, 'model'));
    drawEvent({ type: 'finish' }, env);
    const m = measureStore.getState().file.measurements[0];
    if (!m) throw new Error('no line');
    expect(m.source?.layer).toBe('model-jun');
    select([m.id], m.id);
    startEditing();
    const remaining = measureStore.getState().editing?.points.slice(1);
    editEvent({ type: 'delete', vertex: 0 });
    const saved = measureStore.getState().file.measurements[0];
    expect(saved?.source).toBeUndefined();
    expect(saved?.scope).toEqual({ kind: 'site' });
    expect(saved?.points).toEqual(remaining);
  });

  it('re-dates a local first vertex on a new measured surface and keeps other vertices in place', () => {
    const local = { ...manifest, crs: { local: 'flyability' } };
    workspace.getState().openProject({ id: 'p1', root: 'E:/p', manifest: local });
    workspace.getState().setDates(captureIndex(local));
    const m = triangle([on(null, 'model'), on(null, 'model'), on(null, 'model')]);
    expect(m.source).toBeUndefined();
    // its custom base stays under the vertices that stay
    const vertices = m.points.map((p) => ({ e: p[0], n: p[1], z: 1 }));
    updateMeasurement(m.id, (x) => ({
      ...x,
      items: [
        {
          id: 'a',
          from: { kind: 'custom', vertices },
          to: { kind: 'current' },
          useDeadband: false,
        },
      ],
    }));
    select([m.id], m.id);
    startEditing();
    editEvent({ type: 'down', vertex: 0 });
    editEvent({ type: 'drag', p: [1, 2, 3] });
    editEvent({ type: 'up' }, on('model-jun', 'model'));
    const saved = measureStore.getState().file.measurements[0];
    expect(saved?.source).toEqual({ layer: 'model-jun' });
    expect(saved?.scope).toEqual({ kind: 'survey', capture: 'jun' });
    expect(saved?.points[0]).toEqual([1, 22, 3]);
    expect(saved?.points[1]?.[1]).toBe((m.points[1]?.[1] ?? 0) + 20);
    const base = saved?.items[0]?.from;
    expect(base?.kind === 'custom' && base.vertices[1]?.n).toBe(saved?.points[1]?.[1]);
  });

  it('a vertex edit keeps pickedOn as long as points', async () => {
    const m = triangle([on('dsm-jan', 'model'), on('dsm-jan', 'ground'), on('dsm-jan', 'model')]);
    select([m.id], m.id);
    startEditing();
    const now = () => measureStore.getState().file.measurements[0];
    const aligned = () => {
      expect(now()?.pickedOn).toHaveLength(now()?.points.length ?? -1);
    };
    editEvent({ type: 'down-mid', seg: 0 });
    editEvent({ type: 'up' });
    expect(now()?.pickedOn).toEqual(['model', 'model', 'ground', 'model']);
    aligned();
    editEvent({ type: 'delete', vertex: 2 });
    expect(now()?.pickedOn).toEqual(['model', 'model', 'model']);
    aligned();
    editEvent({ type: 'set', vertex: 0, coords: { z: 3 } });
    aligned();
    expect(now()?.points).toHaveLength(3);
    expect(await saveMeasurements()).toBe(true);
    expect(MeasurementsFile.safeParse(io.saved).success).toBe(true);
    expect(io.saved.measurements[0]?.pickedOn).toHaveLength(3);
  });

  it('a vertex edit with no date in focus moves the latest outline with the points', () => {
    const m = triangle([on('dsm-jan', 'ground'), on('dsm-jan', 'ground'), on('dsm-jan', 'ground')]);
    const earlier = m.points.map((p): SitePoint => [p[0] + 100, p[1], p[2]]);
    measureStore.setState((s) => ({
      file: {
        ...s.file,
        measurements: s.file.measurements.map((x) =>
          x.id === m.id
            ? {
                ...x,
                outlines: [
                  { capture: 'jan', points: earlier },
                  { capture: 'jun', points: x.points },
                ],
              }
            : x,
        ),
      },
    }));
    select([m.id], m.id);
    startEditing();
    editEvent({ type: 'set', vertex: 0, coords: { e: 5 } });
    const now = measureStore.getState().file.measurements[0];
    expect(now?.points[0]?.[0]).toBe(5);
    expect(now?.outlines?.[0]?.points).toEqual(earlier);
    expect(now?.outlines?.[1]?.points).toEqual(now?.points);
  });

  it('Flip keeps pickedOn aligned', () => {
    startTool('azimuth');
    clickOn([0, 0, 0], on('dsm-jan', 'model'));
    clickOn([0, 0, 2], on('dsm-jan', 'ground'));
    clickOn([2, 0, 0], on('dsm-jan', 'model'));
    const m = measureStore.getState().file.measurements[0];
    expect(m?.pickedOn).toEqual(['model', 'ground', 'model']);
    if (!m) return;
    flipAzimuth(m.id);
    const flipped = measureStore.getState().file.measurements[0];
    expect(flipped?.points[1]).toEqual([2, 0, 0]);
    expect(flipped?.pickedOn).toEqual(['model', 'model', 'ground']);
  });

  it('copyToSurvey makes a new measurement: not the kit pile, nor its figures, nor its review', () => {
    const m = triangle([on('dsm-jan', 'model'), on('dsm-jan', 'ground'), on('dsm-jan', 'model')]);
    updateMeasurement(m.id, (x) => ({
      ...x,
      origin: { kind: 'kit-pile', pile: 'p01' },
      series: [],
      previousResults: [
        { netM3: 60, totalM3: 60, label: 'kit, Triangulated', replacedAt: x.createdAt },
      ],
      methodReview: {
        from: 'kit',
        changedAt: x.createdAt,
        rows: [],
        acceptedAt: x.createdAt,
        acceptedBy: 'A',
      },
    }));
    copyToSurvey(m.id, 'jun');
    const copy = measureStore.getState().file.measurements.find((x) => x.id !== m.id);
    for (const key of ['origin', 'series', 'previousResults', 'methodReview'])
      expect(copy).not.toHaveProperty(key);
  });

  it('copyToSurvey keeps pickedOn', () => {
    const m = triangle([on('dsm-jan', 'model'), on('dsm-jan', 'ground'), on('dsm-jan', 'model')]);
    copyToSurvey(m.id, 'jun');
    const copy = measureStore.getState().file.measurements.find((x) => x.id !== m.id);
    expect(copy?.scope).toEqual({ kind: 'survey', capture: 'jun' });
    expect(copy?.pickedOn).toEqual(['model', 'ground', 'model']);
    expect(MeasurementsFile.safeParse(measureStore.getState().file).success).toBe(true);
  });
});

describe('replacing measurements as one undoable edit', () => {
  it('replaceMeasurements is one edit that waits for Save', async () => {
    await loadFile([measurement('a'), measurement('b'), measurement('c')]);
    const sets = vi.fn();
    const off = measureStore.subscribe(sets);
    const [a, b] = measureStore.getState().file.measurements;
    if (!a || !b) throw new Error('not loaded');
    const seq = replaceMeasurements(
      [
        { ...a, folder: 'One' },
        { ...b, folder: 'Two' },
      ],
      { undoable: true },
    );
    off();
    expect(sets).toHaveBeenCalledTimes(1);
    expect(seq).not.toBeNull();
    expect(measureStore.getState().file.measurements.map((m) => m.folder)).toEqual([
      'One',
      'Two',
      undefined,
    ]);
    expect(isDirty(measureStore.getState())).toBe(true);
    expect(io.writes).toBe(0);
    setMeasureNote({ text: 'Moved.', danger: false, undo: true });
    expect(measureStore.getState().note?.seq).toBe(seq);
    undoMeasureChange(seq ?? -1);
    expect(measureStore.getState().file.measurements.map((m) => m.folder)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(measureStore.getState().note).toBeNull();
    expect(measureStore.getState().undoChange).toBeNull();
    expect(isDirty(measureStore.getState())).toBe(false);
    // read-only: nothing is replaced
    measureStore.setState({ readOnly: true });
    expect(replaceMeasurements([{ ...a, folder: 'X' }], { undoable: true })).toBeNull();
    expect(measureStore.getState().file.measurements[0]?.folder).toBeUndefined();
  });

  it('an edit after the replacement lets go of its undo: Undo does nothing and the edit stays', async () => {
    await loadFile([measurement('a'), measurement('b')]);
    const [a, b] = measureStore.getState().file.measurements;
    if (!a || !b) throw new Error('not loaded');
    const seq = replaceMeasurements([{ ...a, folder: 'One' }], { undoable: true }) ?? -1;
    setMeasureNote({ text: 'Moved.', danger: false, undo: true });
    // an edit of another measurement keeps the undo
    renameMeasurement('b', 'Other');
    expect(measureStore.getState().undoChange?.seq).toBe(seq);
    // recomputed results keep it too
    updateMeasurement('a', (m) => ({ ...m, results: [] }));
    expect(measureStore.getState().undoChange?.seq).toBe(seq);
    // an edit of the moved one lets go of it
    renameMeasurement('a', 'Renamed');
    expect(measureStore.getState().undoChange).toBeNull();
    expect(measureStore.getState().note?.undo).toBeUndefined();
    expect(measureStore.getState().note?.text).toBe('Moved.');
    expect(undoMeasureChange(seq)).toBe(false);
    const now = measureStore.getState().file.measurements[0];
    expect(now?.label).toBe('Renamed');
    expect(now?.folder).toBe('One');
  });

  it('undoMeasureChange ignores a stale seq', async () => {
    await loadFile([measurement('a')]);
    const a = measureStore.getState().file.measurements[0];
    if (!a) throw new Error('not loaded');
    const first = replaceMeasurements([{ ...a, folder: 'One' }], { undoable: true }) ?? -1;
    const second = replaceMeasurements([{ ...a, folder: 'Two' }], { undoable: true }) ?? -1;
    expect(second).not.toBe(first);
    undoMeasureChange(first);
    expect(measureStore.getState().file.measurements[0]?.folder).toBe('Two');
    undoMeasureChange(second);
    expect(measureStore.getState().file.measurements[0]?.folder).toBe('One');
    // used once
    undoMeasureChange(second);
    expect(measureStore.getState().file.measurements[0]?.folder).toBe('One');
  });
});

describe('a recompute after a base change', () => {
  const result = (over: Partial<ComparisonResult>): ComparisonResult => ({
    item: 'a',
    status: 'ok',
    cutM3: 0,
    fillM3: 10,
    netM3: 10,
    totalM3: 10,
    areaM2: 20,
    areaCutM2: 0,
    areaFillM2: 20,
    areaUnchangedM2: 0,
    uncoveredM2: 0,
    fromLabel: 'Lowest point on the perimeter (38.000 m)',
    toLabel: 'Current survey',
    deadbandM: 0,
    usedDeadband: false,
    cellM: 0.1,
    engine: 'ts',
    fingerprint: 'old',
    computedAt: '2026-10-20T00:00:00.000Z',
    ...over,
  });
  const pile = () => ({
    id: 'v1',
    family: 'polygon' as const,
    tool: 'volume' as const,
    label: 'Volume 1',
    scope: { kind: 'site' as const },
    points: [
      [0, 0, 0],
      [4, 0, 0],
      [4, 4, 0],
    ] as SitePoint[],
    items: [
      {
        id: 'a',
        from: { kind: 'reference' as const, mode: 'perimeter-min' as const },
        to: { kind: 'current' as const },
        useDeadband: false,
      },
    ],
    results: [result({})],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const smart = () =>
    result({ fromLabel: 'Smart base (triangulated perimeter)', netM3: 7, fingerprint: 'new' });

  it.each([true, false])(
    'handles a stale result refreshed during Materials Save with autosave %s',
    async (auto) => {
      io.saved = MeasurementsFile.parse({
        schema: 'aio.measurements/1',
        measurements: [{ ...pile(), results: [result({ status: 'stale' })] }, measurement('other')],
      });
      await loadMeasurements('p1');
      setAutosave(auto);
      if (!auto) renameMeasurement('other', 'Local edit');
      let release!: () => void;
      io.gate = {
        channel: 'survey:writeMeasurements',
        wait: new Promise<void>((resolve) => {
          release = resolve;
        }),
      };
      const pending = saveMaterials([{ id: 'rock', name: 'Rock' }], { v1: 'rock' });
      await flush();
      expect(measureStore.getState().saving).toBe(true);
      setComputedResults('v1', () => [smart()]);
      expect(measureStore.getState().resultsUnwritten).toBe(true);
      io.gate = null;
      release();
      expect(await pending).toBeNull();
      await flush();
      expect(io.saved.measurements[0]?.material).toBe('rock');
      expect(io.saved.measurements[1]?.label).toBe('other');
      expect(measureStore.getState().file.measurements[0]?.results[0]?.fingerprint).toBe('new');
      if (auto) {
        expect(io.saved.measurements[0]?.results[0]).toMatchObject({
          status: 'ok',
          fingerprint: 'new',
        });
        expect(measureStore.getState().resultsUnwritten).toBe(false);
        expect(isDirty(measureStore.getState())).toBe(false);
        expect(io.writes).toBe(2);
        await loadMeasurements(null);
        await loadMeasurements('p1');
        expect(measureStore.getState().file.measurements[0]?.results[0]?.fingerprint).toBe('new');
      } else {
        expect(io.writes).toBe(1);
        expect(measureStore.getState().file.measurements[1]?.label).toBe('Local edit');
        expect(isDirty(measureStore.getState())).toBe(true);
        expect(measureStore.getState().resultsUnwritten).toBe(true);
      }
    },
  );

  it.each(['base', 'outline'] as const)(
    'Materials Save never pairs the saved %s with figures of an unsaved edit',
    async (kind) => {
      const second = { ...pile(), id: 'v2', label: 'Volume 2' };
      io.saved = MeasurementsFile.parse({
        schema: 'aio.measurements/1',
        measurements: [pile(), second],
      });
      measureStore.setState({ projectId: null });
      await loadMeasurements('p1');
      setAutosave(false);
      const before = JSON.parse(JSON.stringify(io.saved)) as MeasurementsFile;
      for (const id of ['v1', 'v2']) {
        updateMeasurement(id, (x) => ({
          ...x,
          ...(kind === 'base'
            ? { items: x.items.map((it) => ({ ...it, from: { kind: 'smart' as const } })) }
            : { points: [...x.points.slice(0, 2), [5, 5, 0] as SitePoint] }),
          results: x.results.map((r) => ({ ...r, status: 'stale' as const })),
        }));
        setComputedResults(id, () => [smart()]);
        setSeries(id, [{ ...smart(), toCapture: 'c1' }]);
      }
      expect(await saveMaterials([{ id: 'rock', name: 'Rock' }], { v1: 'rock' })).toBeNull();
      const [target, unrelated] = io.saved.measurements;
      expect(target).toEqual({ ...before.measurements[0], material: 'rock' });
      expect(unrelated).toEqual(before.measurements[1]);
      // the person's edit and its new figures stay in the app, unsaved
      const live = measureStore.getState();
      expect(live.file.measurements[0]?.results[0]?.fingerprint).toBe('new');
      expect(live.file.measurements[0]?.material).toBe('rock');
      expect(isDirty(live)).toBe(true);
      revertMeasurements();
      expect(measureStore.getState().file.measurements[1]).toEqual(before.measurements[1]);
      expect(isDirty(measureStore.getState())).toBe(false);
    },
  );

  it('figures of an edit put back by hand reach the saved copy only once recomputed', async () => {
    io.saved = MeasurementsFile.parse({ schema: 'aio.measurements/1', measurements: [pile()] });
    measureStore.setState({ projectId: null });
    await loadMeasurements('p1');
    setAutosave(false);
    const base = (kind: 'smart' | 'old') => {
      updateMeasurement('v1', (x) => ({
        ...x,
        items: x.items.map((it) => ({
          ...it,
          from:
            kind === 'smart'
              ? { kind: 'smart' as const }
              : { kind: 'reference' as const, mode: 'perimeter-min' as const },
        })),
      }));
    };
    base('smart');
    setSeries('v1', [{ ...smart(), toCapture: 'c1' }]);
    base('old');
    // one date is computed again for the first base; the other row is still the second base's
    setSeries('v1', [result({ toCapture: 'c2' })]);
    const saved = JSON.parse(measureStore.getState().savedText) as MeasurementsFile;
    expect(JSON.stringify(saved.measurements[0]?.series ?? [])).not.toContain('Smart base');
  });

  it('writes the new result in place of the stale one the base change saved', async () => {
    io.saved = MeasurementsFile.parse({ schema: 'aio.measurements/1', measurements: [pile()] });
    measureStore.setState({ projectId: null });
    await loadMeasurements('p1');
    setAutosave(true);
    // the person switches the base: the edit marks the result stale and autosave writes it
    updateMeasurement('v1', (x) => ({
      ...x,
      items: x.items.map((it) => ({ ...it, from: { kind: 'smart' as const } })),
      results: x.results.map((r) => ({ ...r, status: 'stale' as const })),
    }));
    await flush();
    expect(io.saved.measurements[0]?.results[0]?.status).toBe('stale');
    // the app recomputes the focused pile on its own
    setComputedResults('v1', () => [smart()]);
    await flush();
    const onDisk = io.saved.measurements[0]?.results[0];
    expect(onDisk?.status).toBe('ok');
    expect(onDisk?.fromLabel).toBe('Smart base (triangulated perimeter)');
    expect(isDirty(measureStore.getState())).toBe(false);
    setAutosave(false);
  });

  it('writes it once the base change save still in flight lands', async () => {
    io.saved = MeasurementsFile.parse({ schema: 'aio.measurements/1', measurements: [pile()] });
    measureStore.setState({ projectId: null });
    await loadMeasurements('p1');
    setAutosave(true);
    let open: () => void = () => undefined;
    io.gate = {
      channel: 'survey:writeMeasurements',
      wait: new Promise<void>((r) => {
        open = r;
      }),
    };
    updateMeasurement('v1', (x) => ({
      ...x,
      items: x.items.map((it) => ({ ...it, from: { kind: 'smart' as const } })),
      results: x.results.map((r) => ({ ...r, status: 'stale' as const })),
    }));
    expect(measureStore.getState().saving).toBe(true);
    // the recompute answers while the edit's write is still out
    setComputedResults('v1', () => [smart()]);
    io.gate = null;
    open();
    await flush();
    expect(io.saved.measurements[0]?.results[0]?.status).toBe('ok');
    setAutosave(false);
  });

  it('a result the app works out for a pile with none stored waits for the next save', async () => {
    io.saved = MeasurementsFile.parse({
      schema: 'aio.measurements/1',
      measurements: [{ ...pile(), results: [] }],
    });
    measureStore.setState({ projectId: null });
    await loadMeasurements('p1');
    setAutosave(true);
    const before = io.writes;
    setComputedResults('v1', () => [smart()]);
    await flush();
    expect(io.writes).toBe(before);
    setAutosave(false);
  });
});

describe('measurements and the space on screen', () => {
  afterEach(() => {
    setMeasureSpace(null);
    measureStore.setState({ offSpace: [] });
  });
  const inA = () => ({ ...measurement('a1'), space: 's-a' });
  const inB = () => ({ ...measurement('b1'), space: 's-b' });
  const ids = () => measureStore.getState().file.measurements.map((m) => m.id);
  /** What a view draws: the scenes ask `measurementsOn` with the store's state. */
  const drawn = () =>
    measurementsOn(measureStore.getState(), { dates: null, hidden: {} }).map((m) => m.id);

  it('a saved measurement carries the space on screen', () => {
    setMeasureSpace('s-a', true);
    startTool('distance');
    click([0, 0, 0]);
    click([3, 4, 0]);
    drawEvent({ type: 'finish' }, env);
    expect(measureStore.getState().file.measurements.map((m) => m.space)).toEqual(['s-a']);
    // it is what is saved
    expect(isDirty(measureStore.getState())).toBe(true);
  });

  it('no space is written in main, and with no space known', () => {
    addMeasurement(measurement('m0'));
    setMeasureSpace('main', true);
    addMeasurement(measurement('m1'));
    expect(measureStore.getState().file.measurements.map((m) => 'space' in m)).toEqual([
      false,
      false,
    ]);
  });

  it('a project of one listed space records it too, and hides nothing', async () => {
    await loadFile([measurement('old')]);
    setMeasureSpace('s-a', false);
    addMeasurement(measurement('new'));
    expect(measureStore.getState().file.measurements.at(-1)?.space).toBe('s-a');
    expect(measureStore.getState().hiddenMeasurements).toEqual([]);
    expect(drawn()).toEqual(['old', 'new']);
  });

  it('a copy keeps the space of its original', () => {
    setMeasureSpace('s-b', true);
    addMeasurement(inA());
    expect(measureStore.getState().file.measurements[0]?.space).toBe('s-a');
  });

  it('a measurement of a space the project no longer lists is drawn outside the spaces', async () => {
    const gone = { ...measurement('g1'), space: 's-gone' };
    await loadFile([measurement('old'), inA(), gone]);
    // the defect: with its space gone it was drawn in no space at all
    setMeasureSpace('main', true);
    expect(drawn()).toEqual(['old']);
    setMeasureSpace('main', true, ['s-a', 's-b']);
    expect(drawn()).toEqual(['old', 'g1']);
    setMeasureSpace('s-a', true, ['s-a', 's-b']);
    expect(drawn()).toEqual(['a1']);
    // it is not written anew: the file keeps what it names
    expect(measureStore.getState().file.measurements.at(-1)?.space).toBe('s-gone');
  });

  it('the views draw only the measurements of the space on screen', async () => {
    await loadFile([measurement('old'), inA(), inB()]);
    // the defect (item 10): every space drew every measurement
    expect(drawn()).toEqual(['old', 'a1', 'b1']);
    setMeasureSpace('s-a', true);
    expect(drawn()).toEqual(['a1']);
    setMeasureSpace('s-b', true);
    expect(drawn()).toEqual(['b1']);
    // an older measurement, with no space, is in main
    setMeasureSpace('main', true);
    expect(drawn()).toEqual(['old']);
    setMeasureSpace(null);
    expect(drawn()).toEqual(['old', 'a1', 'b1']);
    expect(measureStore.getState().hiddenMeasurements).toEqual([]);
  });

  it('a measurement made in a space is not drawn in the next one', async () => {
    await loadFile([inA()]);
    setMeasureSpace('s-a', true);
    addMeasurement(measurement('made'));
    expect(drawn()).toEqual(['a1', 'made']);
    setMeasureSpace('s-b', true);
    expect(drawn()).toEqual([]);
    // and it leaves the selection and the panel
    expect(measureStore.getState().selected).toEqual([]);
    expect(measureStore.getState().focus).toBeNull();
  });

  it('what a space hides is not an eye: it is not remembered and comes back', async () => {
    await loadFile([inA(), { ...measurement('a2'), space: 's-a' }, inB()]);
    setMeasureSpace('s-a', true);
    setMeasurementsHidden(['a2'], true);
    expect(memory.load('p1')).toEqual(['a2']);
    expect(drawn()).toEqual(['a1']);
    setMeasureSpace('s-b', true);
    // the eye of a2 holds while its space is off screen, and b1 was never hidden by a person
    expect(drawn()).toEqual(['b1']);
    expect(memory.load('p1')).toEqual(['a2']);
    setMeasurementsHidden(['b1'], true);
    setMeasurementsHidden(['b1'], false);
    expect(memory.load('p1')).toEqual(['a2']);
    setMeasureSpace('s-a', true);
    expect(drawn()).toEqual(['a1']);
    setMeasurementsHidden(['a2'], false);
    expect(drawn()).toEqual(['a1', 'a2']);
    expect(memory.load('p1')).toEqual([]);
    // none of it is an edit
    expect(isDirty(measureStore.getState())).toBe(false);
    expect(io.writes).toBe(0);
  });

  it('a reload keeps the scope', async () => {
    setMeasureSpace('s-b', true);
    await loadFile([inA(), inB()]);
    expect(drawn()).toEqual(['b1']);
  });

  it('a deleted space takes its measurements from the window without an unsaved change', async () => {
    await loadFile([measurement('old'), inA(), inB()]);
    renameMeasurement('b1', 'Wall');
    expect(isDirty(measureStore.getState())).toBe(true);
    select(['a1']);
    expect(dropSpaceMeasurements('s-a')).toBe(1);
    expect(ids()).toEqual(['old', 'b1']);
    expect(measureStore.getState().selected).toEqual([]);
    expect(measureStore.getState().focus).toBeNull();
    // the rename is still the only unsaved change
    revertMeasurements();
    expect(ids()).toEqual(['old', 'b1']);
    expect(isDirty(measureStore.getState())).toBe(false);
    expect(dropSpaceMeasurements('s-a')).toBe(0);
  });

  it('a deleted measurement of a deleted space cannot be brought back', async () => {
    await loadFile([inA(), inB()]);
    deleteMeasurements(['a1']);
    deleteMeasurements(['b1']);
    dropSpaceMeasurements('s-a');
    expect(measureStore.getState().undoDeletes.map((u) => u.items.map((x) => x.m.id))).toEqual([
      ['b1'],
    ]);
  });

  it('a save after a space was deleted never writes its measurements back', async () => {
    await loadFile([measurement('old'), inA(), inB()]);
    dropSpaceMeasurements('s-a');
    // the window holds what main left in the file, and has nothing to save for it
    expect(ids()).toEqual(['old', 'b1']);
    expect(isDirty(measureStore.getState())).toBe(false);
    renameMeasurement('b1', 'Wall');
    expect(await saveMeasurements()).toBe(true);
    expect(io.saved.measurements.map((m) => m.id)).toEqual(['old', 'b1']);
  });

  it('a measurement deleted but not saved yet goes with its space too: Revert cannot bring it back', async () => {
    await loadFile([measurement('old'), inA(), inB()]);
    // deleted in the window only: the file main rewrote still held it, and main took it out
    deleteMeasurements(['a1']);
    expect(dropSpaceMeasurements('s-a')).toBe(0);
    expect(isDirty(measureStore.getState())).toBe(false);
    revertMeasurements();
    expect(ids()).toEqual(['old', 'b1']);
    renameMeasurement('b1', 'Wall');
    expect(await saveMeasurements()).toBe(true);
    expect(io.saved.measurements.map((m) => m.id)).toEqual(['old', 'b1']);
  });
});
