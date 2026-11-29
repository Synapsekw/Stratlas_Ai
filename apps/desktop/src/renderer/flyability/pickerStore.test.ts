import type { InspectorMission, InspectorScan } from '@aio/schema';
import { clearToasts, toastQueue } from '@aio/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  call: vi.fn(),
  importFiles: vi.fn(() => Promise.resolve()),
  spaces: [] as { id?: string; name: string }[],
}));
vi.mock('../shell', () => ({ bridge: { call: h.call } }));
vi.mock('../builder/state', () => ({
  builder: { getState: () => ({ importFiles: h.importFiles }) },
}));
vi.mock('@aio/workspace', () => ({
  workspace: {
    getState: () => ({ project: { id: 'p1', manifest: { spaces: h.spaces } } }),
  },
}));

import {
  closeInspectorPicker,
  confirmInspectorPicker,
  openDroppedExports,
  openInspectorPicker,
  picker,
  toggleChamberTick,
  toggleFlightTick,
  toggleVideosTick,
} from './pickerStore';

const scan: InspectorScan = {
  root: '/exp',
  generation: '2024-bag',
  asset: 'Chamber',
  inspections: [
    {
      id: 'a',
      name: 'A',
      mergedCloud: true,
      findings: 4,
      photos: 6,
      importedAs: null,
      flights: [
        { id: 'a1', name: 'a1', cloud: true, path: true, aligned: 'reference' },
        { id: 'a2', name: 'a2', cloud: true, path: true, aligned: 'transform' },
      ],
    },
  ],
};

const one = (sc: InspectorScan): InspectorMission => ({
  root: '/exp',
  exports: [{ path: '/exp', name: 'A', scan: sc }],
  skipped: { folders: [], files: 0 },
  capped: false,
});

beforeEach(() => {
  h.call.mockReset();
  h.importFiles.mockClear();
  h.spaces = [];
  clearToasts();
  closeInspectorPicker();
});
describe('exports dropped into an open project', () => {
  const found = () => {
    h.call.mockResolvedValue({ ok: true, value: { ok: true, mission: one(scan) } });
  };

  it('one dropped export opens the picker on it, with no notice', async () => {
    found();
    await openDroppedExports(['/drops/one']);
    expect(picker.getState().path).toBe('/drops/one');
    expect(toastQueue()).toEqual([]);
  });

  /** Each dropped folder is an export of one inspection, named after the folder's last letter. */
  const eachItsOwn = () => {
    h.call.mockImplementation((_channel: string, req: { path: string }) => {
      const id = req.path.slice(-1);
      const sc = { ...scan, root: req.path, inspections: [{ ...scan.inspections[0], id }] };
      return Promise.resolve({
        ok: true,
        value: {
          ok: true,
          mission: {
            root: req.path,
            exports: [{ path: req.path, name: 'A', scan: sc }],
            skipped: { folders: [], files: 0 },
            capped: false,
          },
        },
      });
    });
  };

  it('three dropped exports open one picker with three spaces', async () => {
    eachItsOwn();
    await openDroppedExports(['/drops/Room a', '/drops/Room b', '/drops/Room c']);
    expect(h.call).toHaveBeenCalledTimes(3);
    const s = picker.getState();
    expect(s.reading).toBe(false);
    expect(s.mission?.exports.map((e) => e.path)).toEqual([
      '/drops/Room a',
      '/drops/Room b',
      '/drops/Room c',
    ]);
    expect(s.scan?.inspections.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    // nothing is put off to a second drop
    expect(toastQueue()).toEqual([]);
    await confirmInspectorPicker();
    expect(h.importFiles).toHaveBeenCalledWith(
      ['/drops/Room a', '/drops/Room b', '/drops/Room c'],
      undefined,
      {
        inspector: {
          inspections: [
            { id: 'a', space: 'Room a' },
            { id: 'b', space: 'Room b' },
            { id: 'c', space: 'Room c' },
          ],
        },
      },
    );
  });

  it('one of several that cannot be read is named, and the others are still offered', async () => {
    eachItsOwn();
    h.call.mockImplementationOnce(() =>
      Promise.resolve({ ok: true, value: { ok: false, error: 'no access' } }),
    );
    await openDroppedExports(['/drops/Room a', '/drops/Room b']);
    expect(picker.getState().mission?.exports.map((e) => e.path)).toEqual(['/drops/Room b']);
    expect(toastQueue().map((x) => [x.tone, x.message, x.detail])).toEqual([
      [
        'error',
        'Could not open this folder as a Flyability Inspector export.',
        'Room a: no access',
      ],
    ]);
  });

  it('the same folder dropped twice is read once', async () => {
    eachItsOwn();
    await openDroppedExports(['D:\\drops\\Room a', 'd:/drops/room a/']);
    expect(h.call).toHaveBeenCalledTimes(1);
  });

  it('none: nothing opens', async () => {
    await openDroppedExports([]);
    expect(h.call).not.toHaveBeenCalled();
    expect(picker.getState().path).toBeNull();
  });
});

afterEach(() => {
  closeInspectorPicker();
});

describe('inspector picker store', () => {
  it('a failed scan shows an error toast and no dialog', async () => {
    h.call.mockResolvedValue({ ok: true, value: { ok: false, error: 'bad' } });
    await openInspectorPicker('/exp');
    expect(picker.getState().path).toBeNull();
    expect(toastQueue().map((x) => [x.tone, x.message])).toEqual([
      ['error', 'Could not open this folder as a Flyability Inspector export.'],
    ]);
  });

  it('scans with the open project id and opens on the result', async () => {
    h.call.mockResolvedValue({ ok: true, value: { ok: true, mission: one(scan) } });
    await openInspectorPicker('/exp');
    expect(h.call).toHaveBeenCalledWith('builder:inspectorScan', { projectId: 'p1', path: '/exp' });
    expect(picker.getState().path).toBe('/exp');
  });

  it('import sends the choice with the path', async () => {
    h.call.mockResolvedValue({ ok: true, value: { ok: true, mission: one(scan) } });
    await openInspectorPicker('/exp');
    toggleFlightTick('a', 'a2');
    await confirmInspectorPicker();
    expect(h.importFiles).toHaveBeenCalledWith(['/exp'], undefined, {
      inspector: { inspections: [{ id: 'a', flights: ['a1'] }] },
    });
    expect(picker.getState().path).toBeNull();
  });

  it('an import that throws shows an error toast', async () => {
    h.call.mockResolvedValue({ ok: true, value: { ok: true, mission: one(scan) } });
    h.importFiles.mockRejectedValueOnce(new Error('disk gone'));
    await openInspectorPicker('/exp');
    await confirmInspectorPicker();
    expect(toastQueue().map((x) => [x.tone, x.message, x.detail])).toEqual([
      ['error', 'Could not start the import.', 'disk gone'],
    ]);
  });

  it('says it is reading while the folder is read, and cannot import yet', async () => {
    let done: (v: unknown) => void = () => undefined;
    h.call.mockReturnValue(new Promise((r) => (done = r)));
    const p = openInspectorPicker('/exp');
    expect(picker.getState()).toMatchObject({ path: '/exp', reading: true, choice: null });
    await confirmInspectorPicker();
    expect(h.importFiles).not.toHaveBeenCalled();
    done({ ok: true, value: { ok: true, mission: one(scan) } });
    await p;
    expect(picker.getState()).toMatchObject({ path: '/exp', reading: false });
    expect(picker.getState().choice).not.toBeNull();
  });

  it('a read that throws closes the picker and says so', async () => {
    h.call.mockRejectedValue(new Error('bridge gone'));
    await openInspectorPicker('/exp');
    expect(picker.getState().path).toBeNull();
    expect(toastQueue().map((x) => [x.tone, x.detail])).toEqual([['error', 'bridge gone']]);
  });

  it('a name the project already has is sent made distinct', async () => {
    h.spaces = [{ name: 'A' }];
    h.call.mockResolvedValue({ ok: true, value: { ok: true, mission: one(scan) } });
    await openInspectorPicker('/drops/exp');
    expect(picker.getState().taken).toEqual(['A']);
    await confirmInspectorPicker();
    expect(h.importFiles).toHaveBeenCalledWith(['/exp'], undefined, {
      inspector: { inspections: [{ id: 'a', space: 'A (exp)' }] },
    });
  });

  it('a new space must differ from the listed spaces, never from the project itself', async () => {
    // `main` (the project's own frame) reads "Outside the spaces" in the window: its name is free
    h.spaces = [
      { id: 'fly-old', name: 'Tank' },
      { id: 'main', name: 'A' },
    ];
    h.call.mockResolvedValue({ ok: true, value: { ok: true, mission: one(scan) } });
    await openInspectorPicker('/drops/exp');
    expect(picker.getState().taken).toEqual(['Tank']);
    await confirmInspectorPicker();
    expect(h.importFiles).toHaveBeenCalledWith(['/exp'], undefined, {
      inspector: { inspections: [{ id: 'a' }] },
    });
  });

  it('the videos tick taken off is sent with the inspection', async () => {
    h.call.mockResolvedValue({ ok: true, value: { ok: true, mission: one(scan) } });
    await openInspectorPicker('/exp');
    toggleVideosTick('a');
    await confirmInspectorPicker();
    expect(h.importFiles).toHaveBeenCalledWith(['/exp'], undefined, {
      inspector: { inspections: [{ id: 'a', videos: false }] },
    });
  });

  it('a scan that comes back after a close opens nothing', async () => {
    let done: (v: unknown) => void = () => undefined;
    h.call.mockReturnValue(new Promise((r) => (done = r)));
    const p = openInspectorPicker('/exp');
    closeInspectorPicker();
    done({ ok: true, value: { ok: true, mission: one(scan) } });
    await p;
    expect(picker.getState().path).toBeNull();
  });

  it('an export with no inspections says so', async () => {
    h.call.mockResolvedValue({
      ok: true,
      value: { ok: true, mission: one({ ...scan, inspections: [] }) },
    });
    await openInspectorPicker('/exp');
    expect(picker.getState().path).toBeNull();
    expect(toastQueue()).toHaveLength(1);
  });

  it('a mission folder imports each ticked chamber from its own folder', async () => {
    const b = { ...scan, inspections: [{ ...scan.inspections[0], id: 'b' }] } as InspectorScan;
    const mission: InspectorMission = {
      root: '/m',
      exports: [
        { path: '/m/x/Chamber A', name: 'Chamber A', scan },
        { path: '/m/x/Chamber B', name: 'Chamber B', scan: b },
      ],
      skipped: { folders: ['Raw'], files: 0 },
      capped: false,
    };
    h.call.mockResolvedValue({ ok: true, value: { ok: true, mission } });
    await openInspectorPicker('/m');
    toggleChamberTick('/m/x/Chamber A');
    await confirmInspectorPicker();
    expect(h.importFiles).toHaveBeenCalledWith(['/m/x/Chamber B'], undefined, {
      inspector: { inspections: [{ id: 'b', space: 'Chamber B' }] },
    });
  });

  it('a folder with no export opens the picker on its empty state', async () => {
    h.call.mockResolvedValue({
      ok: true,
      value: {
        ok: true,
        mission: { root: '/x', exports: [], skipped: { folders: ['a'], files: 0 }, capped: false },
      },
    });
    await openInspectorPicker('/x');
    expect(picker.getState().path).toBe('/x');
    expect(picker.getState().mission?.exports).toEqual([]);
    expect(toastQueue()).toHaveLength(0);
  });
});
