import type { AltitudePlan } from '@aio/schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const call = vi.fn();
const replaceManifest = vi.fn();
/** The open project as the store reads it; a test may give it survey dates. */
type OpenProject = {
  id: string;
  manifest: {
    origin: number[];
    captures: { id: string }[];
    layers: { id: string; space?: string }[];
    spaces?: { id: string; name: string }[];
  };
} | null;
const P1 = { id: 'p1', manifest: { origin: [0, 0, 30], captures: [], layers: [] } };
let openProject: OpenProject = P1;
/** Open another project (or none), as the shell does. */
function openOther(p: OpenProject): void {
  openProject = p;
}

/** The clouds whose survey day an import asks for (`builder:cloudDates`); none by default. */
const noClouds = () => Promise.resolve({ ok: true, value: { ok: true, clouds: [] } });
let cloudScan: (req: unknown) => Promise<unknown> = noClouds;
/** The `builder:cloudDates` requests, apart from `call` so the other tests count as before. */
const cloudCalls: unknown[] = [];

vi.mock('../shell', () => ({
  bridge: {
    // an import scans for drone spheres first; these tests have none, and do not count the scan.
    // It reads the dates of its .zpc clouds last; the tests of that card give clouds.
    call: (channel: string, ...a: unknown[]) => {
      if (channel === 'builder:cloudDates') {
        cloudCalls.push(a[0]);
        return cloudScan(a[0]);
      }
      return channel === 'panos:scan'
        ? Promise.resolve({
            ok: true,
            value: {
              ok: true,
              scan: { scanId: 's', spheres: [], ready: [], skipped: [], files: 0 },
            },
          })
        : (call(channel, ...a) as unknown);
    },
  },
  shell: {
    getState: () => ({ loadLibrary: () => Promise.resolve(), setPalette: () => undefined }),
  },
}));
vi.mock('@aio/workspace', () => ({
  workspace: {
    getState: () => ({ project: openProject, replaceManifest }),
  },
}));
vi.mock('../panos/panos', () => ({
  openPanoScan: vi.fn(),
  panoImport: { setState: vi.fn(), subscribe: vi.fn(() => () => undefined) },
}));
vi.mock('./pick', () => ({ terrainHeightAt: () => null }));
// an import can write photo corrections (thermal twins): the store reads orientation.json again
const { loadOrientation } = vi.hoisted(() => ({ loadOrientation: vi.fn(() => Promise.resolve()) }));
vi.mock('./orientationFile', () => ({ loadOrientation }));
// drawing the pages of a PDF needs the app window; the store only has to wait for it
const finishStaged = vi.fn();
vi.mock('../drawings/importFlow', () => ({
  finishStagedDrawings: (...a: unknown[]) => finishStaged(...a) as unknown,
}));
// the picker is its own store; here only that it is asked to open
const openDroppedExports = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../flyability/pickerStore', () => ({ openDroppedExports }));
// the store listens for progress on the preload bridge, which a test does not have
vi.stubGlobal('window', {});

import { clearToasts, toastQueue } from '@aio/ui';
import { DROPPED_NOTE } from './importSummary';
import { builder } from './state';
import { activeSpace } from '../spaces/activeSpace';

const plan = (over: Partial<AltitudePlan> = {}): AltitudePlan => ({
  files: 0,
  absolute: 0,
  relative: 0,
  datum: null,
  recommended: 'absolute',
  takeoff: null,
  takeoffAbsAlt: null,
  ...over,
});
/** A plan that asks for the take-off height before the import runs. */
const asks = plan({ files: 2, relative: 2, recommended: 'relative' });
const planned = (p: AltitudePlan) => ({ ok: true, value: { ok: true, plan: p } });
const imported = {
  ok: true,
  value: { ok: true, manifest: { layers: [], captures: [] }, items: [] },
};

/** A reply the test gives when it chooses to. */
function later<T>() {
  let give: (v: T) => void = () => undefined;
  const reply = new Promise<T>((resolve) => {
    give = resolve;
  });
  return { reply, give };
}

const calls = (channel: string) => call.mock.calls.filter((c) => c[0] === channel);
const b = () => builder.getState();

beforeEach(() => {
  call.mockReset();
  replaceManifest.mockReset();
  finishStaged.mockReset();
  loadOrientation.mockClear();
  openDroppedExports.mockClear();
  clearToasts();
  openProject = P1;
  cloudScan = noClouds;
  cloudCalls.length = 0;
  builder.setState({
    importing: null,
    importResult: null,
    heightsPrompt: null,
    cloudDatesPrompt: null,
    queued: 0,
    importNotice: null,
  });
});

describe('the space an import goes into', () => {
  const chambers = (layers: { id: string; space?: string }[] = []) => ({
    id: 'p1',
    manifest: {
      origin: [0, 0, 30],
      captures: [],
      layers,
      spaces: [
        { id: 's-a', name: 'Tank 1' },
        { id: 's-b', name: 'Tank 2' },
      ],
    },
  });
  const sent = () => calls('builder:import').map((c) => (c[1] as { space?: string }).space);
  beforeEach(() => {
    activeSpace().setState({ byProject: {} });
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(plan()) : imported),
    );
  });

  it('an import sends the space on screen', async () => {
    openOther(chambers());
    activeSpace().getState().set('p1', 's-b');
    await b().importFiles(['a.jpg']);
    expect(sent()).toEqual(['s-b']);
  });

  it('with no space chosen it is the first listed one, never main', async () => {
    // a layer outside the spaces lists `main` too (item 6): it comes last and is not the default
    openOther(chambers([{ id: 'photos-1' }, { id: 'cloud-a', space: 's-a' }]));
    await b().importFiles(['a.jpg']);
    expect(sent()).toEqual(['s-a']);
  });

  it('main on screen, and a project without spaces, send none', async () => {
    openOther(chambers([{ id: 'photos-1' }]));
    activeSpace().getState().set('p1', 'main');
    await b().importFiles(['a.jpg']);
    openOther(P1);
    await b().importFiles(['b.jpg']);
    expect(calls('builder:import').map((c) => 'space' in (c[1] as object))).toEqual([false, false]);
  });

  it('a notice says what stayed outside a space with its own frame', async () => {
    const local = chambers();
    const tank = { id: 's-a', name: 'Tank 1', crs: { local: 'flyability' }, origin: [0, 0, 0] };
    const manifest = { ...local.manifest, crs: { epsg: 32640 }, spaces: [tank] };
    openOther({ ...local, manifest });
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'builder:altitudePlan'
          ? planned(plan())
          : {
              ok: true,
              value: {
                ok: true,
                // main left the photos placed by GPS outside the tank
                manifest: { ...manifest, layers: [{ id: 'photos-gps' }] },
                items: [{ file: 'a.jpg', kind: 'photo', status: 'imported' }],
              },
            },
      ),
    );
    await b().importFiles(['a.jpg']);
    const notice = toastQueue().find((x) => x.testId === 'import-outside-space');
    expect(notice?.message).toContain('1 dataset has map coordinates and stays outside Tank 1');
  });
});

describe('importFiles, photo corrections', () => {
  it('reads orientation.json again after an import that returns a manifest', async () => {
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan'
        ? Promise.resolve(planned(plan()))
        : Promise.resolve(imported),
    );
    await b().importFiles(['a.jpg']);
    expect(replaceManifest).toHaveBeenCalledTimes(1);
    expect(loadOrientation).toHaveBeenCalledTimes(1);
  });

  it('leaves orientation.json alone when the import failed', async () => {
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan'
        ? Promise.resolve(planned(plan()))
        : Promise.resolve({ ok: true, value: { ok: false, error: 'no', items: [] } }),
    );
    await b().importFiles(['a.jpg']);
    expect(loadOrientation).not.toHaveBeenCalled();
  });
});

describe('importFiles, one import at a time', () => {
  it('starts one import when files are dropped again while the first drop is being prepared', async () => {
    const reading = later<unknown>();
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan' ? reading.reply : Promise.resolve(imported),
    );
    const first = b().importFiles(['a.jpg', 'b.jpg']);
    // nothing shows yet: the heights of the files are still being read
    expect(b().importing).toBeNull();
    const second = b().importFiles(['a.jpg', 'b.jpg']);
    reading.give(planned(plan()));
    await Promise.all([first, second]);
    expect(calls('builder:altitudePlan')).toHaveLength(1);
    expect(calls('builder:import')).toEqual([
      ['builder:import', { projectId: 'p1', paths: ['a.jpg', 'b.jpg'] }],
    ]);
    expect(b().importing).toBeNull();
    expect(b().importResult).toEqual({
      items: [],
      error: null,
      newDates: [],
      dateSource: null,
      paths: ['a.jpg', 'b.jpg'],
    });
    expect(replaceManifest).toHaveBeenCalledTimes(1);
  });

  it('a drop while the heights prompt is open waits, and runs after the prompt is confirmed', async () => {
    // a.jpg asks for the take-off height, b.jpg does not
    call.mockImplementation((channel: string, req: { paths: string[] }) =>
      Promise.resolve(
        channel === 'builder:altitudePlan'
          ? planned(req.paths.includes('a.jpg') ? asks : plan())
          : imported,
      ),
    );
    await b().importFiles(['a.jpg']);
    expect(b().heightsPrompt?.paths).toEqual(['a.jpg']);
    // the prompt is not an import: the panel does not say "importing" while it is open
    expect(b().importing).toBeNull();
    await b().importFiles(['b.jpg']);
    // the prompt stays, nothing is imported behind it
    expect(b().heightsPrompt?.paths).toEqual(['a.jpg']);
    expect(b().queued).toBe(1);
    expect(calls('builder:import')).toHaveLength(0);
    await b().confirmHeights({ source: 'auto', takeoffH: 31, takeoffFrom: 'typed' });
    expect(calls('builder:import').map((c) => (c[1] as { paths: string[] }).paths)).toEqual([
      ['a.jpg'],
      ['b.jpg'],
    ]);
    expect(b().queued).toBe(0);
  });

  it('a drop that asks for heights too waits for the open prompt, and asks after it is cancelled', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(asks) : imported),
    );
    await b().importFiles(['a.jpg']);
    await b().importFiles(['b.jpg']);
    // the first prompt is not replaced
    expect(b().heightsPrompt?.paths).toEqual(['a.jpg']);
    expect(calls('builder:altitudePlan')).toHaveLength(1);
    b().cancelHeights();
    await vi.waitFor(() => {
      expect(b().heightsPrompt?.paths).toEqual(['b.jpg']);
    });
    expect(calls('builder:import')).toHaveLength(0);
  });

  it('takes the next drop after the heights could not be read', async () => {
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan'
        ? Promise.reject(new Error('bridge gone'))
        : Promise.resolve(imported),
    );
    await expect(b().importFiles(['a.jpg'])).rejects.toThrow('bridge gone');
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(plan()) : imported),
    );
    await b().importFiles(['b.jpg']);
    expect(calls('builder:import')).toEqual([
      ['builder:import', { projectId: 'p1', paths: ['b.jpg'] }],
    ]);
  });

  it('runs the import confirmed in the heights prompt first, then the drop prepared behind it', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(asks) : imported),
    );
    await b().importFiles(['a.jpg']);
    // a second drop is being prepared while the prompt of the first is still open
    const reading = later<unknown>();
    const running = later<unknown>();
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan' ? reading.reply : running.reply,
    );
    const second = b().importFiles(['b.jpg']);
    const confirmed = b().confirmHeights({ source: 'auto', takeoffH: 31, takeoffFrom: 'typed' });
    expect(b().importing).toEqual({ done: 0, total: 1, file: '' });
    // the second drop's heights arrive while the confirmed import runs: it waits its turn
    reading.give(planned(plan()));
    await second;
    expect(b().heightsPrompt).toBeNull();
    running.give(imported);
    await confirmed;
    expect(calls('builder:import')).toEqual([
      [
        'builder:import',
        {
          projectId: 'p1',
          paths: ['a.jpg'],
          altitude: { source: 'auto', takeoffH: 31, takeoffFrom: 'typed' },
        },
      ],
      ['builder:import', { projectId: 'p1', paths: ['b.jpg'] }],
    ]);
    expect(b().importing).toBeNull();
  });

  it('queues a drop made while an import runs, says so, and imports it next', async () => {
    const running = later<unknown>();
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan' ? Promise.resolve(planned(plan())) : running.reply,
    );
    const first = b().importFiles(['a.jpg']);
    await Promise.resolve();
    await vi.waitFor(() => {
      expect(b().importing).not.toBeNull();
    });
    await b().importFiles(['b.mp4']);
    expect(b().queued).toBe(1);
    expect(b().importNotice).toBe(
      'An import is running. These files are imported when it finishes.',
    );
    // the same files again are not queued twice
    await b().importFiles(['b.mp4']);
    expect(b().queued).toBe(1);
    running.give(imported);
    await first;
    expect(calls('builder:import').map((c) => (c[1] as { paths: string[] }).paths)).toEqual([
      ['a.jpg'],
      ['b.mp4'],
    ]);
    expect(b().queued).toBe(0);
    expect(b().importNotice).toBeNull();
  });

  it('queues a drop of other files made while the first is being prepared', async () => {
    const reading = later<unknown>();
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan' ? reading.reply : Promise.resolve(imported),
    );
    const first = b().importFiles(['a.jpg']);
    await b().importFiles(['c.jpg']);
    expect(b().queued).toBe(1);
    reading.give(planned(plan()));
    await first;
    expect(calls('builder:import').map((c) => (c[1] as { paths: string[] }).paths)).toEqual([
      ['a.jpg'],
      ['c.jpg'],
    ]);
  });

  it('a drop queued in one project is never imported into the project opened next', async () => {
    const running = later<unknown>();
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan' ? Promise.resolve(planned(plan())) : running.reply,
    );
    const first = b().importFiles(['a.jpg']);
    await vi.waitFor(() => {
      expect(b().importing).not.toBeNull();
    });
    await b().importFiles(['b.jpg']);
    expect(b().queued).toBe(1);
    openOther({ id: 'p2', manifest: { origin: [0, 0, 0], captures: [], layers: [] } });
    running.give(imported);
    await first;
    // its turn came in another project: it is dropped, and the panel says so
    expect(b().queued).toBe(0);
    expect(b().importNotice).toBe(DROPPED_NOTE);
    expect(calls('builder:import')).toEqual([
      ['builder:import', { projectId: 'p1', paths: ['a.jpg'] }],
    ]);
  });

  it('closing the project drops its waiting files and the notice goes with Close', async () => {
    const running = later<unknown>();
    call.mockImplementation((channel: string) =>
      channel === 'builder:altitudePlan' ? Promise.resolve(planned(plan())) : running.reply,
    );
    const first = b().importFiles(['a.jpg']);
    await vi.waitFor(() => {
      expect(b().importing).not.toBeNull();
    });
    await b().importFiles(['b.jpg']);
    openOther(null);
    running.give(imported);
    await first;
    // the same project opened again: the dropped files do not come in behind the user's back
    openOther(P1);
    expect(calls('builder:import')).toHaveLength(1);
    expect(b().queued).toBe(0);
    expect(b().importNotice).toBe(DROPPED_NOTE);
    b().dismissImport();
    expect(b().importNotice).toBeNull();
  });

  it('an import that throws ends the import, and the waiting drop runs', async () => {
    const failing = later<unknown>();
    let imports = 0;
    call.mockImplementation((channel: string) => {
      if (channel === 'builder:altitudePlan') return Promise.resolve(planned(plan()));
      imports++;
      return imports === 1
        ? failing.reply.then(() => Promise.reject(new Error('bridge gone')))
        : Promise.resolve(imported);
    });
    const first = b().importFiles(['a.jpg']);
    await vi.waitFor(() => {
      expect(b().importing).not.toBeNull();
    });
    await b().importFiles(['b.jpg']);
    failing.give(undefined);
    await expect(first).rejects.toThrow('bridge gone');
    await vi.waitFor(() => {
      expect(calls('builder:import')).toHaveLength(2);
    });
    await vi.waitFor(() => {
      expect(b().importing).toBeNull();
    });
    expect(b().cancellable).toBe(false);
    expect(b().queued).toBe(0);
  });

  it('a waiting drop that throws as well after a failed import says so, not unhandled', async () => {
    const failing = later<unknown>();
    let imports = 0;
    call.mockImplementation((channel: string) => {
      if (channel === 'builder:altitudePlan') return Promise.resolve(planned(plan()));
      imports++;
      return imports === 1
        ? failing.reply.then(() => Promise.reject(new Error('bridge gone')))
        : Promise.reject(new Error('bridge still gone'));
    });
    const first = b().importFiles(['a.jpg']);
    await vi.waitFor(() => {
      expect(b().importing).not.toBeNull();
    });
    await b().importFiles(['b.jpg']);
    failing.give(undefined);
    await expect(first).rejects.toThrow('bridge gone');
    await vi.waitFor(() => {
      expect(b().importResult?.error).toBe('bridge still gone');
    });
    expect(b().importing).toBeNull();
  });
});

describe('importFiles, the survey day of a .zpc cloud', () => {
  const cloud = { path: 'D:/export/block.zpc', name: 'block.zpc', headerDay: '2026-10-12' };
  const withCloud = () => Promise.resolve({ ok: true, value: { ok: true, clouds: [cloud] } });
  const imports = () => calls('builder:import').map((c) => c[1] as Record<string, unknown>);

  it('asks before the import, and passes the confirmed day to main', async () => {
    cloudScan = withCloud;
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(plan()) : imported),
    );
    await b().importFiles(['D:/export']);
    expect(b().cloudDatesPrompt?.clouds).toEqual([cloud]);
    expect(b().importing).toBeNull();
    expect(imports()).toEqual([]);
    // a drop while the card is open waits behind it
    await b().importFiles(['b.jpg']);
    expect(b().queued).toBe(1);
    cloudScan = noClouds;
    await b().confirmCloudDates({ [cloud.path]: '2026-03-04' });
    expect(b().cloudDatesPrompt).toBeNull();
    expect(imports()[0]).toEqual({
      projectId: 'p1',
      paths: ['D:/export'],
      cloudDates: { [cloud.path]: '2026-03-04' },
    });
    // the confirmed import is not asked again; the waiting drop is (and has no cloud here)
    expect(imports().map((r) => r.paths)).toEqual([['D:/export'], ['b.jpg']]);
    expect(cloudCalls).toHaveLength(2);
    // the heights of the confirmed drop were read once, before its card
    const planned1 = calls('builder:altitudePlan').map((c) => (c[1] as { paths: string[] }).paths);
    expect(planned1).toEqual([['D:/export'], ['b.jpg']]);
  });

  it('starts the confirmed import at once: the heights are not read again, the days kept', async () => {
    cloudScan = withCloud;
    // the heights could not be read before the card; read again they would ask for a take-off
    let plans = 0;
    call.mockImplementation((channel: string) => {
      if (channel !== 'builder:altitudePlan') return Promise.resolve(imported);
      plans++;
      return Promise.resolve(plans === 1 ? { ok: false, error: 'busy' } : planned(asks));
    });
    await b().importFiles(['D:/export']);
    expect(b().cloudDatesPrompt?.clouds).toEqual([cloud]);
    await b().confirmCloudDates({ [cloud.path]: '2026-03-04' });
    expect(calls('builder:altitudePlan')).toHaveLength(1);
    expect(b().heightsPrompt).toBeNull();
    expect(imports()).toEqual([
      { projectId: 'p1', paths: ['D:/export'], cloudDates: { [cloud.path]: '2026-03-04' } },
    ]);
  });

  it('asks after the heights card, with the confirmed heights', async () => {
    cloudScan = withCloud;
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(asks) : imported),
    );
    await b().importFiles(['D:/export']);
    expect(b().heightsPrompt?.paths).toEqual(['D:/export']);
    expect(b().cloudDatesPrompt).toBeNull();
    const altitude = { source: 'auto', takeoffH: 31, takeoffFrom: 'typed' } as const;
    await b().confirmHeights(altitude);
    expect(b().heightsPrompt).toBeNull();
    expect(b().cloudDatesPrompt?.altitude).toEqual(altitude);
    expect(imports()).toEqual([]);
    await b().confirmCloudDates({ [cloud.path]: null });
    expect(imports()).toEqual([
      { projectId: 'p1', paths: ['D:/export'], altitude, cloudDates: { [cloud.path]: null } },
    ]);
  });

  it('imports nothing when the card is cancelled, and the next drop runs', async () => {
    cloudScan = withCloud;
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(plan()) : imported),
    );
    await b().importFiles(['D:/export']);
    cloudScan = noClouds;
    await b().importFiles(['b.jpg']);
    b().cancelCloudDates();
    await vi.waitFor(() => {
      expect(imports().map((r) => r.paths)).toEqual([['b.jpg']]);
    });
    expect(b().cloudDatesPrompt).toBeNull();
  });

  it('imports the clouds not dated when their dates cannot be read, and says so', async () => {
    cloudScan = () => Promise.reject(new Error('bridge gone'));
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(plan()) : imported),
    );
    await b().importFiles(['D:/export']);
    expect(b().cloudDatesPrompt).toBeNull();
    expect(imports()).toEqual([{ projectId: 'p1', paths: ['D:/export'] }]);
    expect(b().importNotice).toMatch(/not dated/);
  });

  it('does not read cloud dates for drawings or 360 video', async () => {
    call.mockImplementation(() => Promise.resolve(imported));
    await b().importFiles(['plan.pdf'], undefined, { drawings: true });
    await b().importFiles(['walk.insv'], undefined, { as360: true });
    expect(cloudCalls).toEqual([]);
  });
});

describe('importFiles, the paths in the result', () => {
  it('keeps the paths it gave main, so a walk it added can be processed from its original', async () => {
    call.mockImplementation(() => Promise.resolve(imported));
    await b().importFiles(['D:/cam/VID_1.insv'], undefined, { as360: true });
    expect(b().importResult?.paths).toEqual(['D:/cam/VID_1.insv']);
  });

  it('a folder import keeps the files main found in it, so its walks get their original', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'builder:import'
          ? {
              ok: true,
              value: {
                ok: true,
                manifest: { layers: [], captures: [] },
                items: [{ file: 'VID_1.insv', kind: 'video', status: 'imported' }],
                files: ['D:/flight/VID_1.insv'],
              },
            }
          : planned(plan()),
      ),
    );
    await b().importFiles(['D:/flight']);
    expect(b().importResult?.paths).toEqual(['D:/flight/VID_1.insv', 'D:/flight']);
  });

  it('keeps them when main refused the import with rows', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'builder:import'
          ? { ok: true, value: { ok: false, error: 'no', items: [] } }
          : planned(plan()),
      ),
    );
    await b().importFiles(['a.mp4']);
    expect(b().importResult).toEqual({ items: [], error: 'no', paths: ['a.mp4'] });
  });
});

describe('importFiles with drawings whose pages are drawn in the window', () => {
  const pdf = {
    file: 'a.pdf',
    kind: 'drawing',
    status: 'queued',
    drawing: { stem: 'a', src: 'drawings/a.pdf', name: 'a.pdf' },
  };
  const staged = {
    ok: true,
    value: { ok: true, manifest: { layers: [], captures: [] }, items: [pdf] },
  };
  interface Io {
    items(): { status: string }[];
    setItem(index: number, patch: Record<string, unknown>): void;
  }

  it('stays busy until the pages are in, so a second import waits its turn', async () => {
    const drawing = later<undefined>();
    finishStaged.mockImplementation(() => drawing.reply);
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(plan()) : staged),
    );
    const first = b().importFiles(['a.pdf'], undefined, { drawings: true });
    await vi.waitFor(() => {
      expect(finishStaged).toHaveBeenCalledTimes(1);
    });
    // the page question may be open now: the import is still running
    expect(b().importing).toEqual({ done: 0, total: 1, file: '' });
    await b().importFiles(['b.pdf'], undefined, { drawings: true });
    await b().importFiles(['c.jpg']);
    expect(calls('builder:import')).toHaveLength(1);
    expect(calls('builder:altitudePlan')).toHaveLength(0);
    expect(b().queued).toBe(2);
    // the pages are in: the waiting drops run in the order they came
    finishStaged.mockImplementation(() => Promise.resolve());
    drawing.give(undefined);
    await first;
    expect(b().importing).toBeNull();
    expect(calls('builder:import').map((c) => (c[1] as { paths: string[] }).paths)).toEqual([
      ['a.pdf'],
      ['b.pdf'],
      ['c.jpg'],
    ]);
    expect(b().queued).toBe(0);
  });

  it('is free again when drawing the pages failed', async () => {
    finishStaged.mockImplementation(() => Promise.reject(new Error('window gone')));
    call.mockImplementation(() => Promise.resolve(staged));
    await expect(b().importFiles(['a.pdf'], undefined, { drawings: true })).rejects.toThrow(
      'window gone',
    );
    expect(b().importing).toBeNull();
  });

  it('changes rows only in the result it started with', async () => {
    const drawing = later<undefined>();
    finishStaged.mockImplementation(() => drawing.reply);
    call.mockImplementation(() => Promise.resolve(staged));
    const first = b().importFiles(['a.pdf'], undefined, { drawings: true });
    await vi.waitFor(() => {
      expect(finishStaged).toHaveBeenCalledTimes(1);
    });
    const io = finishStaged.mock.calls[0]?.[1] as Io;
    io.setItem(0, { status: 'imported', layerId: 'sheet-a' });
    expect(b().importResult?.items[0]).toMatchObject({ file: 'a.pdf', status: 'imported' });
    // another result is on show (the panel was closed and something else reported): left alone
    const other = {
      items: [{ file: 'x.jpg', kind: 'photo' as const, status: 'imported' as const }],
      error: null,
    };
    builder.setState({ importResult: other });
    io.setItem(0, { status: 'error', message: 'late' });
    expect(b().importResult).toBe(other);
    // the import still knows its own rows
    expect(io.items()[0]?.status).toBe('error');
    drawing.give(undefined);
    await first;
  });
});

describe('importFiles, the survey dates an import made', () => {
  const row = (file: string, kind: 'photo' | 'video' | 'mesh', layerId: string) => ({
    file,
    kind,
    status: 'imported' as const,
    layerId,
  });
  const reply = (
    items: ReturnType<typeof row>[],
    layers: { id: string; capture?: string }[],
    captures: { id: string }[],
    createdCaptures?: string[],
  ) => ({
    ok: true,
    value: {
      ok: true,
      manifest: { layers, captures },
      items,
      ...(createdCaptures ? { createdCaptures } : {}),
    },
  });

  beforeEach(() => {
    openProject = {
      id: 'p1',
      manifest: { origin: [0, 0, 30], captures: [{ id: 'capture-a' }], layers: [] },
    };
  });

  it('lists the dates the import created and where the date was read from', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'builder:altitudePlan'
          ? planned(plan())
          : reply(
              [row('a.jpg', 'photo', 'photos-b'), row('b.mp4', 'video', 'clip-b')],
              [
                { id: 'photos-b', capture: 'capture-b' },
                { id: 'clip-b', capture: 'capture-b' },
              ],
              // capture-c was added by another save during the import: not the import's
              [{ id: 'capture-a' }, { id: 'capture-b' }, { id: 'capture-c' }],
              ['capture-b'],
            ),
      ),
    );
    await b().importFiles(['flight']);
    expect(b().importResult?.newDates).toEqual(['capture-b']);
    expect(b().importResult?.dateSource).toBe('both');
  });

  it('reads the source from the photos alone, and no new date for a day that had one', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'builder:altitudePlan'
          ? planned(plan())
          : reply(
              [row('a.jpg', 'photo', 'photos-a')],
              [{ id: 'photos-a', capture: 'capture-a' }],
              [{ id: 'capture-a' }],
            ),
      ),
    );
    await b().importFiles(['a.jpg']);
    expect(b().importResult?.newDates).toEqual([]);
    expect(b().importResult?.dateSource).toBe('photos');
  });

  it('lists no date when main names none, also when the project has dates it did not have before', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'builder:altitudePlan'
          ? planned(plan())
          : reply(
              [row('b.mp4', 'video', 'clip-b')],
              [{ id: 'clip-b', capture: 'capture-a' }],
              [{ id: 'capture-a' }, { id: 'capture-elsewhere' }],
            ),
      ),
    );
    await b().importFiles(['flight']);
    expect(b().importResult?.newDates).toEqual([]);
  });

  it('has no source when the import dated nothing', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'builder:altitudePlan'
          ? planned(plan())
          : reply([row('m.glb', 'mesh', 'mesh')], [{ id: 'mesh' }], [{ id: 'capture-a' }]),
      ),
    );
    await b().importFiles(['m.glb']);
    expect(b().importResult?.newDates).toEqual([]);
    expect(b().importResult?.dateSource).toBeNull();
  });
});

describe('pickAndImportFolder', () => {
  beforeEach(() => {
    openProject = { id: 'p1', manifest: { origin: [0, 0, 30], captures: [], layers: [] } };
  });

  it('imports the picked folder', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'dialog:openFolder'
          ? { ok: true, value: { path: 'D:/flight' } }
          : channel === 'builder:altitudePlan'
            ? planned(plan())
            : imported,
      ),
    );
    await b().pickAndImportFolder();
    expect(calls('dialog:openFolder')).toEqual([
      ['dialog:openFolder', { title: 'Import a flight folder' }],
    ]);
    expect(calls('builder:import')).toEqual([
      ['builder:import', { projectId: 'p1', paths: ['D:/flight'] }],
    ]);
  });

  it('does nothing when the pick is cancelled', async () => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'dialog:openFolder' ? { ok: true, value: { path: null } } : imported,
      ),
    );
    await b().pickAndImportFolder();
    expect(calls('builder:altitudePlan')).toHaveLength(0);
    expect(calls('builder:import')).toHaveLength(0);
  });
});

describe('importFiles, Flyability Inspector exports', () => {
  const answer = (status: 'skipped' | 'queued', files: string[] = ['export']) => ({
    ok: true,
    value: {
      ok: true,
      manifest: { layers: [], captures: [] },
      items: files.map((file) => ({ file, kind: 'flyability', status })),
    },
  });
  const run = (status: 'skipped' | 'queued', files?: string[]) => {
    call.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'builder:altitudePlan' ? planned(plan()) : answer(status, files)),
    );
  };

  it('an export without a choice opens the picker on its path', async () => {
    run('skipped');
    await b().importFiles(['D:\\drops\\export']);
    await vi.waitFor(() => {
      expect(openDroppedExports).toHaveBeenCalledWith(['D:\\drops\\export']);
    });
  });

  it('a folder dropped with a trailing separator still finds its path', async () => {
    run('skipped');
    await b().importFiles(['D:\\drops\\export\\']);
    await vi.waitFor(() => {
      expect(openDroppedExports).toHaveBeenCalledWith(['D:\\drops\\export\\']);
    });
  });

  it('a cancelled import opens no picker', async () => {
    call.mockImplementation((channel: string) => {
      if (channel === 'builder:altitudePlan') return Promise.resolve(planned(plan()));
      // Cancel is pressed while main works: the flag is set when main answers
      builder.setState({ cancelling: true });
      return Promise.resolve(answer('skipped'));
    });
    await b().importFiles(['/drops/export']);
    await new Promise((r) => setTimeout(r, 20));
    expect(openDroppedExports).not.toHaveBeenCalled();
  });

  it('several exports in one drop: the picker is handed every one of them, once', async () => {
    run('skipped', ['one', 'two', 'three']);
    await b().importFiles(['/drops/one', '/drops/two', '/drops/three']);
    await vi.waitFor(() => {
      expect(openDroppedExports).toHaveBeenCalledTimes(1);
    });
    expect(openDroppedExports).toHaveBeenCalledWith(['/drops/one', '/drops/two', '/drops/three']);
    // what to do with several is the picker's call, not the import's
    expect(toastQueue()).toEqual([]);
  });

  it('a picker that fails to open says so', async () => {
    run('skipped');
    openDroppedExports.mockImplementationOnce(() => Promise.reject(new Error('chunk')));
    await b().importFiles(['/drops/export']);
    await vi.waitFor(() => {
      expect(toastQueue().map((x) => x.message)).toContain(
        'Could not open this folder as a Flyability Inspector export.',
      );
    });
  });

  it('a choice goes to main with the import and opens no picker', async () => {
    run('skipped');
    const inspector = { inspections: [{ id: 'a' }] };
    await b().importFiles(['/drops/export'], undefined, { inspector });
    expect(calls('builder:import')[0]?.[1]).toMatchObject({ inspector });
    expect(openDroppedExports).not.toHaveBeenCalled();
  });

  it('a queued flyability item opens no picker and adds no toast (the card lists it)', async () => {
    run('queued');
    await b().importFiles(['/drops/export'], undefined, {
      inspector: { inspections: [{ id: 'a' }] },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(openDroppedExports).not.toHaveBeenCalled();
    expect(toastQueue()).toEqual([]);
    expect(b().importResult?.items[0]?.status).toBe('queued');
  });
});
