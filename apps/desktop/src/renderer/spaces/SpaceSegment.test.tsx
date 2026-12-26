// @vitest-environment jsdom
import {
  Issue,
  ProjectManifest,
  emptyMeasurements,
  emptyRemovalPlan,
  type RemovalPlan,
} from '@aio/schema';
import { clearToasts, toastQueue } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeImportSummary, importSummary } from '../flyability/summaryStore';
import { measureStore } from '../survey/measureStore';
import { activeSpace } from './activeSpace';
import { issuesFromDisk } from './issuesFromDisk';
import { setSpacePorts, type SpacePorts } from './spaceActions';
import { SpaceSegment } from './SpaceSegment';
import { scopedManifest } from './spaceModel';
import { setSpaceBusyProbe } from './switchGuard';

const saver = vi.hoisted(() => ({
  schedule: vi.fn<(projectId: string, issues: unknown[]) => void>(),
  flush: vi.fn(() => Promise.resolve()),
}));
// the saver writes through the bridge: here it only says what it was asked to save
vi.mock('@aio/annotate', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  issueSaver: saver,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const photos = (id: string, space?: string) => ({
  kind: 'photos' as const,
  id,
  name: id,
  items: [],
  ...(space ? { space } : {}),
});
const localSpace = (id: string) => ({
  id,
  name: `Tank ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  source: { kind: 'flyability' as const, inspectionId: 'insp-1' },
});
const base = {
  schema: 'aio.project/1' as const,
  id: 'p1',
  name: 'Tank survey',
  crs: { epsg: 32636 },
  origin: [10, 20, 30] as [number, number, number],
  captures: [],
  severityModels: [],
  classCatalogues: [],
};
const one = ProjectManifest.parse({ ...base, layers: [photos('l1')] });
const two = ProjectManifest.parse({
  ...base,
  layers: [photos('la', 's-a'), photos('lb', 's-b')],
  spaces: [localSpace('s-a'), localSpace('s-b')],
});

let host: HTMLDivElement;
let root: Root;
const open = (manifest: typeof one) => {
  workspace.setState({ project: { id: 'p1', root: 'x', manifest } } as never);
};
/** One listed space and nothing outside it. */
const oneListed = ProjectManifest.parse({
  ...base,
  layers: [photos('la', 's-a')],
  spaces: [localSpace('s-a')],
});
/** A layer outside the spaces: the implicit `main` is a space of the project again. */
const withMain = ProjectManifest.parse({
  ...base,
  layers: [photos('lm'), photos('la', 's-a'), photos('lb', 's-b')],
  spaces: [localSpace('s-a'), localSpace('s-b')],
});
const issue = (id: string, layer: string): Issue =>
  Issue.parse({
    id,
    code: 'F01',
    classId: 'c',
    severityModelId: 'm',
    severity: 'uncertain',
    status: 'draft',
    title: id,
    note: '',
    author: 'a',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z',
    sightings: [{ on: 'mesh', layer, geom: { type: 'spoint', p: [0, 0, 0], n: [0, 1, 0] } }],
    source: 'human',
  });
const measurement = (id: string, space: string) => ({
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
  ] as [number, number, number][],
  createdAt: '2026-01-01T00:00:00.000Z',
  space,
});
/** What goes with s-b, as main would plan it. */
const PLAN: RemovalPlan = {
  ...emptyRemovalPlan(),
  spaces: [{ id: 's-b', name: 'Tank s-b' }],
  layers: [{ id: 'lb', name: 'lb', kind: 'photos', why: { filedUnder: 's-b' } }],
  files: ['photos/lb'],
  bytes: 2048,
  touches: { issues: 2, walkPins: 0, measurements: 1 },
};
/** What Undo and Redo were told to forget, as the tests of each delete read it. */
const forgotten: ((issue: Issue) => boolean)[] = [];
/** Main, faked: the calls it got, and answers a test can replace. */
function fakeMain(over: Partial<SpacePorts> = {}) {
  const log: unknown[][] = [];
  const ports: SpacePorts = {
    rename: (projectId, spaceId, name) => {
      log.push(['rename', projectId, spaceId, name]);
      const m = workspace.getState().project?.manifest;
      if (!m) return Promise.resolve({ ok: false, error: 'closed' });
      const manifest = {
        ...m,
        spaces: (m.spaces ?? []).map((sp) => (sp.id === spaceId ? { ...sp, name } : sp)),
      };
      return Promise.resolve({ ok: true, value: { ok: true, manifest } });
    },
    planOf: (targets) => {
      log.push(['plan', targets]);
      return Promise.resolve(PLAN);
    },
    removeNow: (targets, shown) => {
      log.push(['remove', targets, shown]);
      const m = workspace.getState().project?.manifest;
      // as the removal store does on success: the saved manifest replaces the open one
      if (m)
        workspace.getState().replaceManifest({
          ...m,
          layers: m.layers.filter((l) => l.space !== 's-b'),
          spaces: (m.spaces ?? []).filter((sp) => sp.id !== 's-b'),
        });
      return Promise.resolve(null);
    },
    settle: (projectId) => {
      log.push(['settle', projectId]);
      return Promise.resolve();
    },
    forget: (gone) => {
      forgotten.push(gone);
    },
    ...over,
  };
  setSpacePorts(ports);
  return log;
}
const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
const menuItems = () => [...document.body.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
const openMenu = () => {
  act(() => {
    q('crumb-space')?.click();
  });
};
const pick = (testId: string) => {
  openMenu();
  act(() => {
    q(testId)?.click();
  });
};
const type = (el: HTMLElement | null, text: string) => {
  if (!(el instanceof HTMLInputElement)) throw new Error('no field');
  // React follows the field through its own `value`: the prototype's setter gets past that
  const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  act(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- applied to the field below
    const set = value?.set;
    if (set) Reflect.apply(set, el, [text]);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const toasts = () => toastQueue().map((x) => x.message);
const render = () => {
  act(() => {
    root = createRoot(host);
    root.render(<SpaceSegment />);
  });
};
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  activeSpace().setState({ byProject: {} });
  clearToasts();
  forgotten.length = 0;
  saver.schedule.mockClear();
  saver.flush.mockClear();
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  document.body.innerHTML = '';
  workspace.setState({ project: null, issues: [] } as never);
  measureStore.setState({ projectId: null, file: emptyMeasurements(), savedText: '' });
  closeImportSummary();
  setSpacePorts(null);
  setSpaceBusyProbe(null);
});

describe('SpaceSegment', () => {
  it('a project that lists no space has no crumb', () => {
    open(one);
    render();
    expect(q('crumb-space')).toBeNull();
  });

  it('one listed space has the crumb too: it can be renamed and asked what arrived', () => {
    open(oneListed);
    render();
    expect(q('crumb-space')?.textContent).toContain('Tank s-a');
    openMenu();
    const spaces = menuItems().filter((e) => e.getAttribute('role') === 'menuitemradio');
    expect(spaces.map((e) => e.textContent)).toEqual(['Tank s-a']);
    expect(q('crumb-space-summary')?.textContent).toContain('What arrived');
    expect(q('crumb-space-rename')).not.toBeNull();
    expect(q('crumb-space-delete')).not.toBeNull();
  });

  it('picking a space sets it for the project', () => {
    open(two);
    render();
    const trigger = q('crumb-space');
    expect(trigger?.textContent).toContain('Tank s-a');
    expect(trigger?.getAttribute('aria-haspopup')).toBe('menu');
    act(() => {
      trigger?.click();
    });
    const item = [...document.body.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((e) =>
      e.textContent.includes('Tank s-b'),
    );
    expect(item).toBeTruthy();
    act(() => {
      item?.click();
    });
    expect(activeSpace().getState().byProject.p1).toBe('s-b');
    expect(q('crumb-space')?.textContent).toContain('Tank s-b');
  });

  it('the Layers column lists only the active space', () => {
    expect(scopedManifest(two, 's-b').layers.map((l) => l.id)).toEqual(['lb']);
    expect(scopedManifest(one, 'main')).toBe(one);
  });
});

describe('the crumb: main, and the switch guard', () => {
  it('main is listed last, under its own words, and is not the space shown first', () => {
    open(withMain);
    render();
    expect(q('crumb-space')?.textContent).toContain('Tank s-a');
    openMenu();
    const spaces = menuItems().filter((e) => e.getAttribute('role') === 'menuitemradio');
    expect(spaces.map((e) => e.textContent)).toEqual([
      'Tank s-a',
      'Tank s-b',
      'Outside the spaces',
    ]);
  });

  it('main can be neither renamed nor deleted', () => {
    open(withMain);
    activeSpace().getState().set('p1', 'main');
    render();
    expect(q('crumb-space')?.textContent).toContain('Outside the spaces');
    openMenu();
    expect(q('crumb-space-rename')).toBeNull();
    expect(q('crumb-space-delete')).toBeNull();
  });

  it('a pick goes through the switch guard: the space stays while a tool is open', () => {
    open(two);
    render();
    setSpaceBusyProbe(() => 'measure');
    pick('crumb-space-s-b');
    expect(q('crumb-space')?.textContent).toContain('Tank s-a');
    expect(activeSpace().getState().byProject.p1).toBeUndefined();
    expect(toasts()).toEqual([
      'A tool is open in this space. Finish or close it, then switch space.',
    ]);
    setSpaceBusyProbe(null);
    pick('crumb-space-s-b');
    expect(q('crumb-space')?.textContent).toContain('Tank s-b');
  });

  it('the tip reads the description of the space', () => {
    open(
      ProjectManifest.parse({
        ...base,
        layers: [photos('la', 's-a'), photos('lb', 's-b')],
        spaces: [{ ...localSpace('s-a'), description: 'North boiler.' }, localSpace('s-b')],
      }),
    );
    vi.useFakeTimers();
    render();
    // never the native tooltip (the app bans it): the app's own tip shows the description
    expect(q('crumb-space')?.hasAttribute('title')).toBe(false);
    expect(q('crumb-space')?.getAttribute('aria-label')).toBe(
      'Space: Tank s-a. North boiler. Choose a space.',
    );
    act(() => {
      q('crumb-space')?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(document.body.textContent).toContain('North boiler.');
    vi.useRealTimers();
  });
});

describe('the crumb: What arrived', () => {
  it('opens what the import brought, for the space on screen', () => {
    open(two);
    activeSpace().getState().set('p1', 's-b');
    render();
    expect(importSummary.getState().open).toBeNull();
    pick('crumb-space-summary');
    expect(importSummary.getState().open).toEqual({ projectId: 'p1', spaceIds: ['s-b'] });
  });

  it('is not offered for a space no Inspector import made, nor for main', () => {
    const made = { id: 's-m', name: 'Made by hand', crs: { local: 'site' }, origin: [0, 0, 0] };
    open(
      ProjectManifest.parse({
        ...base,
        layers: [photos('lm'), photos('la', 's-m')],
        spaces: [made],
      }),
    );
    render();
    openMenu();
    expect(q('crumb-space-summary')).toBeNull();
    // it can still be renamed
    expect(q('crumb-space-rename')).not.toBeNull();
    pick('crumb-space-main');
    openMenu();
    expect(q('crumb-space-summary')).toBeNull();
  });
});

describe('the crumb: what is held outside the spaces', () => {
  /** Every layer names a space; an older measurement and an older finding name none. */
  const older = () => {
    const file = {
      ...emptyMeasurements(),
      measurements: [
        measurement('m-a', 's-a'),
        { ...measurement('m-old', 's-a'), space: undefined },
      ],
    };
    measureStore.setState({ projectId: 'p1', file, savedText: JSON.stringify(file) });
  };
  const radios = () =>
    menuItems()
      .filter((e) => e.getAttribute('role') === 'menuitemradio')
      .map((e) => e.textContent);

  it('an older measurement without a space keeps Outside the spaces listed, last, never first', () => {
    open(two);
    older();
    render();
    expect(q('crumb-space')?.textContent).toContain('Tank s-a');
    openMenu();
    expect(radios()).toEqual(['Tank s-a', 'Tank s-b', 'Outside the spaces']);
    act(() => {
      q('crumb-space-main')?.click();
    });
    expect(activeSpace().getState().byProject.p1).toBe('main');
    expect(q('crumb-space')?.textContent).toContain('Outside the spaces');
  });

  it('a finding whose layer is gone and that names no space does the same', () => {
    workspace.setState({
      project: { id: 'p1', root: 'x', manifest: oneListed },
      issues: [issue('f-a', 'la'), issue('f-old', 'gone')],
    } as never);
    render();
    openMenu();
    expect(radios()).toEqual(['Tank s-a', 'Outside the spaces']);
  });

  it('it leaves the list with the last thing held there, and the first space is shown', () => {
    open(two);
    older();
    activeSpace().getState().set('p1', 'main');
    render();
    expect(q('crumb-space')?.textContent).toContain('Outside the spaces');
    act(() => {
      const file = { ...emptyMeasurements(), measurements: [measurement('m-a', 's-a')] };
      measureStore.setState({ file });
    });
    expect(q('crumb-space')?.textContent).toContain('Tank s-a');
    openMenu();
    expect(radios()).toEqual(['Tank s-a', 'Tank s-b']);
  });

  it('the measurements of another project say nothing of this one', () => {
    open(two);
    older();
    measureStore.setState({ projectId: 'p-other' });
    render();
    openMenu();
    expect(radios()).toEqual(['Tank s-a', 'Tank s-b']);
  });
});

describe('the crumb: Rename', () => {
  const openRename = () => {
    pick('crumb-space-rename');
  };

  it('Rename asks main and the crumb shows the new name', async () => {
    const log = fakeMain();
    open(two);
    render();
    openRename();
    const field = q('space-rename-input');
    expect((field as HTMLInputElement | null)?.value).toBe('Tank s-a');
    type(field, '  Boiler 3 ');
    act(() => {
      q('space-rename-save')?.click();
    });
    await settle();
    expect(log).toEqual([['rename', 'p1', 's-a', 'Boiler 3']]);
    expect(q('space-rename-dialog')).toBeNull();
    expect(q('crumb-space')?.textContent).toContain('Boiler 3');
    expect(toasts()).toEqual(['Renamed to Boiler 3.']);
  });

  it('the name-taken message describes the field', () => {
    fakeMain();
    open(two);
    render();
    pick('crumb-space-rename');
    type(q('space-rename-input'), 'tank S-B');
    const field = q('space-rename-input');
    const said = q('space-rename-taken');
    expect(said?.id).toBeTruthy();
    expect(field?.getAttribute('aria-describedby')).toBe(said?.id);
    // gone with the problem
    type(q('space-rename-input'), 'Another');
    expect(q('space-rename-input')?.hasAttribute('aria-describedby')).toBe(false);
  });

  it('a name another space has is refused before main is asked', () => {
    const log = fakeMain();
    open(two);
    render();
    openRename();
    type(q('space-rename-input'), 'tank S-B');
    expect(q('space-rename-taken')?.textContent).toBe(
      'Another space of this project has that name.',
    );
    expect((q('space-rename-save') as HTMLButtonElement | null)?.disabled).toBe(true);
    type(q('space-rename-input'), '   ');
    expect((q('space-rename-save') as HTMLButtonElement | null)?.disabled).toBe(true);
    expect(log).toEqual([]);
  });

  it('the name it has closes the dialog without asking main', () => {
    const log = fakeMain();
    open(two);
    render();
    openRename();
    act(() => {
      q('space-rename-save')?.click();
    });
    expect(q('space-rename-dialog')).toBeNull();
    expect(log).toEqual([]);
  });

  it('a refusal by main stays in the dialog with its reason', async () => {
    fakeMain({
      rename: () =>
        Promise.resolve({ ok: true, value: { ok: false, error: 'The project is a package.' } }),
    });
    open(two);
    render();
    openRename();
    type(q('space-rename-input'), 'Boiler 3');
    act(() => {
      q('space-rename-save')?.click();
    });
    await settle();
    expect(q('space-rename-error')?.textContent).toBe(
      'Could not rename the space. The project is a package.',
    );
    expect(q('crumb-space')?.textContent).toContain('Tank s-a');
    expect(toasts()).toEqual([]);
  });
});

describe('the crumb: Delete space', () => {
  const onB = () => {
    // the project opens with its findings, as from disk
    workspace.setState({
      project: { id: 'p1', root: 'x', manifest: two },
      issues: [issue('f-a', 'la'), issue('f-b1', 'lb'), issue('f-b2', 'lb')],
    } as never);
    activeSpace().getState().set('p1', 's-b');
    const file = {
      ...emptyMeasurements(),
      measurements: [measurement('m-a', 's-a'), measurement('m-b', 's-b')],
    };
    measureStore.setState({ projectId: 'p1', file, savedText: JSON.stringify(file) });
    render();
  };

  it('Delete lists what goes with the space, as main counts it', async () => {
    const log = fakeMain();
    onB();
    pick('crumb-space-delete');
    await settle();
    // the window's own writes land before main counts the files
    expect(log).toEqual([
      ['settle', 'p1'],
      ['plan', [{ space: 's-b' }]],
    ]);
    expect(q('space-delete-title')?.textContent).toBe('Delete Tank s-b?');
    expect(q('space-delete-dialog')?.textContent).toContain(
      'The space goes with everything in it. Its files move to the project trash.',
    );
    expect(
      [...(q('space-delete-lines')?.querySelectorAll('li') ?? [])].map((li) => li.textContent),
    ).toEqual(['1 dataset', '2 inspection records', '1 measurement']);
    expect(q('space-delete-confirm')?.textContent).toContain('Delete space');
    // nothing went yet
    expect(workspace.getState().issues).toHaveLength(3);
  });

  it('Delete removes the space with the plan shown, and the window follows', async () => {
    const log = fakeMain();
    onB();
    pick('crumb-space-delete');
    await settle();
    act(() => {
      q('space-delete-confirm')?.click();
    });
    await settle();
    expect(log.slice(2)).toEqual([
      ['settle', 'p1'],
      ['remove', [{ space: 's-b' }], PLAN],
    ]);
    // Undo and Redo forget the findings of the space, and only those
    expect(forgotten).toHaveLength(1);
    expect(
      ['f-a', 'f-b1', 'f-b2'].filter((id) => forgotten[0]?.(issue(id, id === 'f-a' ? 'la' : 'lb'))),
    ).toEqual(['f-b1', 'f-b2']);
    // one space is left: no dialog, and the crumb shows the space that stays, untouched
    expect(q('space-delete-dialog')).toBeNull();
    expect(q('crumb-space')?.textContent).toContain('Tank s-a');
    expect(workspace.getState().issues.map((i) => i.id)).toEqual(['f-a']);
    expect(measureStore.getState().file.measurements.map((m) => m.id)).toEqual(['m-a']);
    // main took them out of the files: the window has nothing to save for it
    expect(saver.schedule).not.toHaveBeenCalled();
    expect(JSON.parse(measureStore.getState().savedText)).toEqual(measureStore.getState().file);
    expect(toasts()).toEqual(['Deleted Tank s-b.']);
  });

  it('a measurement not saved yet is counted: the dialog lists what leaves the window', async () => {
    fakeMain();
    onB();
    // made in s-b since the last save: the file on disk, which main counts, does not hold it
    const s = measureStore.getState();
    measureStore.setState({
      file: { ...s.file, measurements: [...s.file.measurements, measurement('m-b2', 's-b')] },
    });
    pick('crumb-space-delete');
    await settle();
    expect(
      [...(q('space-delete-lines')?.querySelectorAll('li') ?? [])].map((li) => li.textContent),
    ).toEqual(['1 dataset', '2 inspection records', '2 measurements']);
  });

  it('Delete counts the flight videos of the space among its datasets, with their size', async () => {
    // as main plans a space with a cloud and the copies of two flight videos (each a `video`
    // layer of the space); the size is that of the space's folders, the copies included
    const why = { filedUnder: 's-b' };
    fakeMain({
      planOf: () =>
        Promise.resolve({
          ...PLAN,
          layers: [
            { id: 'cloud', name: 'Cloud', kind: 'pointcloud', why },
            { id: 's-b-aaaa-video', name: 'Flight #1 video', kind: 'video', why },
            { id: 's-b-aaaa-thermal-video', name: 'Flight #1 thermal video', kind: 'video', why },
          ],
          files: ['imports/flyability/s-b', 'video/flyability/s-b'],
          bytes: 3 * 1024 ** 3,
        }),
    });
    onB();
    pick('crumb-space-delete');
    await settle();
    expect(
      [...(q('space-delete-lines')?.querySelectorAll('li') ?? [])].map((li) => li.textContent),
    ).toEqual(['3 datasets', '2 inspection records', '1 measurement']);
    expect(q('space-delete-space')?.textContent).toContain('3.0 GB');
  });

  it('the dialog is described by the sentence and by the counts of what goes', async () => {
    fakeMain();
    onB();
    pick('crumb-space-delete');
    await settle();
    const dialog = document.body.querySelector('[role="alertdialog"]');
    const described = document.getElementById(dialog?.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toContain('The space goes with everything in it.');
    expect(described?.textContent).toContain('2 inspection records');
    expect(described?.textContent).toContain('1 measurement');
  });

  it('with a tool open Delete says to finish it first and asks nothing', async () => {
    const log = fakeMain();
    onB();
    setSpaceBusyProbe(() => 'measure');
    pick('crumb-space-delete');
    await settle();
    expect(q('space-delete-dialog')).toBeNull();
    expect(log).toEqual([]);
    expect(toasts()).toEqual([
      'A tool is open in this space. Finish or close it, then switch space.',
    ]);
    // the tool is closed: Delete asks as before
    setSpaceBusyProbe(null);
    pick('crumb-space-delete');
    await settle();
    expect(q('space-delete-dialog')).not.toBeNull();
  });

  it('a finding deleted earlier in the space is forgotten by Undo too', async () => {
    fakeMain();
    onB();
    // f-b2 was deleted in the window before the space goes: it is in no list, only in Undo
    workspace.setState({ issues: workspace.getState().issues.filter((i) => i.id !== 'f-b2') });
    pick('crumb-space-delete');
    await settle();
    act(() => {
      q('space-delete-confirm')?.click();
    });
    await settle();
    expect(forgotten[0]?.(issue('f-b2', 'lb'))).toBe(true);
    expect(forgotten[0]?.(issue('f-a', 'la'))).toBe(false);
  });

  it('after the only listed space is deleted focus goes to the project crumb, not the page', async () => {
    fakeMain({
      removeNow: () => {
        const m = workspace.getState().project?.manifest;
        if (m) workspace.getState().replaceManifest({ ...m, layers: [], spaces: [] });
        return Promise.resolve(null);
      },
    });
    const project = document.createElement('button');
    project.dataset.testid = 'crumb-project';
    document.body.append(project);
    workspace.setState({
      project: { id: 'p1', root: 'x', manifest: oneListed },
      issues: [],
    } as never);
    render();
    pick('crumb-space-delete');
    await settle();
    act(() => {
      q('space-delete-confirm')?.click();
    });
    await settle();
    expect(q('space-delete-dialog')).toBeNull();
    expect(q('crumb-space')).toBeNull();
    expect(document.activeElement).toBe(project);
  });

  it('Cancel deletes nothing', async () => {
    const log = fakeMain();
    onB();
    pick('crumb-space-delete');
    await settle();
    act(() => {
      q('space-delete-cancel')?.click();
    });
    expect(q('space-delete-dialog')).toBeNull();
    expect(log.some((l) => l[0] === 'remove')).toBe(false);
    expect(q('crumb-space')?.textContent).toContain('Tank s-b');
  });

  it('a refused plan shows its reason and only Close', async () => {
    const log = fakeMain({
      planOf: () => Promise.resolve({ ...PLAN, refused: 'An import still fills this space.' }),
    });
    onB();
    pick('crumb-space-delete');
    await settle();
    expect(q('space-delete-refused')?.textContent).toContain('An import still fills this space.');
    expect(q('space-delete-confirm')).toBeNull();
    expect(q('space-delete-close')).not.toBeNull();
    expect(log.some((l) => l[0] === 'remove')).toBe(false);
  });

  it('a delete that fails stays in the dialog, and nothing leaves the window', async () => {
    fakeMain({ removeNow: () => Promise.resolve('A file is in use.') });
    onB();
    pick('crumb-space-delete');
    await settle();
    act(() => {
      q('space-delete-confirm')?.click();
    });
    await settle();
    expect(q('space-delete-error')?.textContent).toBe(
      'Could not delete the space. A file is in use.',
    );
    expect(workspace.getState().issues).toHaveLength(3);
    expect(measureStore.getState().file.measurements).toHaveLength(2);
    expect(toasts()).toEqual([]);
  });
});

describe('a new issue records its space', () => {
  it('an issue made in a space keeps the space, an older one is left alone', () => {
    workspace.getState().openProject({ id: 'p1', root: 'x', manifest: two }, [issue('old', 'la')]);
    expect(saver.schedule).not.toHaveBeenCalled();
    // no crumb needs to be on screen for it
    workspace.getState().upsertIssue(issue('new', 'lb'));
    expect(workspace.getState().issues.map((i) => [i.id, i.space])).toEqual([
      ['old', undefined],
      ['new', 's-b'],
    ]);
    expect(saver.schedule).toHaveBeenCalledTimes(1);
    expect(saver.schedule.mock.calls[0]?.[0]).toBe('p1');
    // undone and made again (redo): it is new again, and recorded again
    workspace.getState().removeIssue('new');
    workspace.getState().upsertIssue(issue('new', 'lb'));
    expect(workspace.getState().issues.at(-1)?.space).toBe('s-b');
    workspace.getState().closeProject();
    render();
  });

  it('issues read from disk after the open are not new: none gets a space or is saved back', () => {
    workspace.getState().openProject({ id: 'p1', root: 'x', manifest: two }, [issue('old', 'la')]);
    // a teammate's merge brought one more: the reload says so before it shows them
    const disk = [issue('old', 'la'), issue('theirs', 'lb')];
    issuesFromDisk(disk);
    workspace.setState({ issues: disk });
    expect(workspace.getState().issues.map((i) => [i.id, i.space])).toEqual([
      ['old', undefined],
      ['theirs', undefined],
    ]);
    expect(saver.schedule).not.toHaveBeenCalled();
    // an issue made here afterwards is still recorded
    workspace.getState().upsertIssue(issue('new', 'lb'));
    expect(workspace.getState().issues.at(-1)?.space).toBe('s-b');
    expect(saver.schedule).toHaveBeenCalledTimes(1);
    workspace.getState().closeProject();
    render();
  });

  it('a project of one listed space records it too', () => {
    const single = ProjectManifest.parse({
      ...base,
      layers: [photos('la', 's-a')],
      spaces: [localSpace('s-a')],
    });
    workspace.getState().openProject({ id: 'p1', root: 'x', manifest: single }, []);
    workspace.getState().upsertIssue(issue('new', 'la'));
    expect(workspace.getState().issues[0]?.space).toBe('s-a');
    workspace.getState().closeProject();
    render();
  });
});
