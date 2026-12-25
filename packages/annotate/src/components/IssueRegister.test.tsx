// @vitest-environment jsdom
import { Issue, ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setIssueView, issueView } from '../model/view';
import { issueEditor, issueSaver, setAnnotateReadOnly, setIssueListActions } from '../runtime';
import { addClass } from '../model/catalogueOps';
import { IssueDetail } from './IssueDetail';
import { catalogue, makeIssue, strictModel, tankModel, videoSighting } from '../testing';
import { hiddenFilterCount, IssueRegister } from './IssueRegister';
import { NEW_CLASS_OPTION, registerClassCreator } from './NewClassRow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const noop = () => undefined;
globalThis.ResizeObserver = class {
  observe = noop;
  unobserve = noop;
  disconnect = noop;
};

const manifest: ProjectManifest = {
  schema: 'aio.project/1',
  id: 'big',
  name: 'Big',
  crs: { epsg: 32639 },
  origin: [0, 0, 0],
  captures: [],
  layers: [],
  severityModels: [tankModel, strictModel],
  classCatalogues: [catalogue],
};

const many = (n: number): Issue[] =>
  Array.from({ length: n }, (_, k) =>
    makeIssue({
      id: `i${k}`,
      code: `D${String(k).padStart(4, '0')}`,
      severity: ((k % 5) + 1) as Issue['severity'],
      classId: k % 2 ? 'crack' : 'blister',
      title: k % 3 ? `Bleeding at km ${k % 9}.1` : 'Longitudinal cracking',
    }),
  );

function mount(ui: ReactElement = <IssueRegister />) {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  act(() => {
    root.render(ui);
  });
  const q = (sel: string) => el.querySelector(sel);
  return {
    el,
    q,
    render: (next: ReactElement) => {
      act(() => {
        root.render(next);
      });
    },
    rows: () => el.querySelectorAll('.ann-row').length,
    change: (label: string, value: string) => {
      const s = q(`select[aria-label="${label}"]`);
      if (!(s instanceof HTMLSelectElement)) throw new Error(`no select ${label}`);
      act(() => {
        s.value = value;
        s.dispatchEvent(new Event('change', { bubbles: true }));
      });
    },
    click: (sel: string, init?: MouseEventInit) => {
      const b = q(sel);
      if (!b) throw new Error(`no ${sel}`);
      act(() => {
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
      });
    },
    unmount: () => {
      act(() => {
        root.unmount();
      });
      el.remove();
    },
  };
}

describe('IssueRegister at scale', () => {
  afterEach(() => {
    workspace.getState().closeProject();
  });

  it('classifies local videos and imports on their own scale, saves, reopens and filters the result', async () => {
    const model = { ...tankModel, id: 'room-scale' };
    const mixed: ProjectManifest = {
      ...manifest,
      crs: { local: 'flyability' },
      severityModels: [...manifest.severityModels, model],
      classCatalogues: [
        ...manifest.classCatalogues,
        {
          id: 'room',
          name: 'Room',
          assetType: 'confined-space',
          classes: [{ id: 'finding', label: 'Finding', color: '#abcdef', severityModel: model.id }],
        },
      ],
    };
    const draft = makeIssue({
      id: 'clip',
      classId: 'finding',
      severityModelId: model.id,
      severity: 'uncertain',
      sightings: [videoSighting],
    });
    const imported = makeIssue({
      ...draft,
      id: 'imported',
      code: 'F02',
      severity: 3,
      source: 'import',
      external: {
        source: 'flyability',
        poi: '1',
        snapshots: ['photo'],
        wallDistanceM: null,
        hitDistanceM: null,
        locationCheck: 'no-hit',
      },
    });
    let savedManifest = JSON.stringify(mixed);
    let savedIssues = JSON.stringify([draft, imported]);
    const reopen = () => {
      workspace
        .getState()
        .openProject(
          { id: 'big', root: 'r', manifest: ProjectManifest.parse(JSON.parse(savedManifest)) },
          Issue.array().parse(JSON.parse(savedIssues)),
        );
    };
    reopen();
    const off = registerClassCreator((label, extra) => {
      const m = ProjectManifest.parse(JSON.parse(savedManifest));
      const r = addClass(m.classCatalogues, m.severityModels, { ...extra, label });
      if (!r.ok) throw new Error(r.error);
      const next = { ...m, classCatalogues: r.value.catalogues };
      savedManifest = JSON.stringify(next);
      workspace.getState().replaceManifest(next);
      return Promise.resolve(r.value.cls);
    });
    const ui = mount(<IssueDetail issueId="clip" embedded />);
    try {
      const select = ui.q('[aria-label="Finding class"]');
      expect(select).not.toBeNull();
      expect(select?.textContent).not.toContain('Pothole');
      const preset = [...(select?.querySelectorAll('option') ?? [])].find(
        (o) => o.textContent === 'Spalling',
      );
      if (!preset) throw new Error('No spalling option');
      await act(async () => {
        ui.change('Finding class', preset.value);
        await Promise.resolve();
      });
      expect(workspace.getState().issues[0]).toMatchObject({
        classId: 'spalling',
        severity: 'uncertain',
        severityModelId: model.id,
      });
      expect(workspace.getState().project?.manifest.classCatalogues[0]).toEqual(catalogue);
      expect(workspace.getState().project?.manifest.classCatalogues[1]?.classes.at(-1)?.id).toBe(
        'spalling',
      );
      ui.render(<IssueRegister />);
      expect(ui.q('select[aria-label="Class"]')?.textContent).not.toContain('Pothole');
      ui.click('[data-tick="F02"]');
      expect(ui.q('[aria-label="Set class"]')?.textContent).not.toContain('Pothole');
      ui.change('Set class', 'spalling');
      expect(workspace.getState().issues[1]).toMatchObject({
        classId: 'spalling',
        severity: 3,
        severityModelId: model.id,
        external: imported.external,
      });
      act(() => {
        issueEditor.undo();
      });
      expect(workspace.getState().issues[1]?.classId).toBe('finding');
      vi.stubGlobal('aio', {
        invoke: (_channel: string, req: { issues: Issue[] }) => {
          savedIssues = JSON.stringify(req.issues);
          return Promise.resolve({ ok: true });
        },
      });
      await act(async () => {
        await issueSaver.flush();
      });
      vi.unstubAllGlobals();
      act(() => {
        workspace.getState().closeProject();
        reopen();
      });
      ui.change('Class', 'spalling');
      expect(ui.rows()).toBe(1);
      expect(ui.q('.ann-row')?.getAttribute('data-id')).toBe('clip');
      expect(ui.q('.ann-row')?.textContent).toContain('Spalling');
    } finally {
      ui.unmount();
      off();
      vi.unstubAllGlobals();
    }
  });

  it('never reclassifies a new selection after an inspection preset fails or finishes late', async () => {
    const local: ProjectManifest = {
      ...manifest,
      crs: { local: 'flyability' },
      classCatalogues: [{ ...catalogue, assetType: 'confined-space' }],
    };
    workspace.getState().openProject({ id: 'big', root: 'r', manifest: local }, many(2));
    let finish: () => void = noop;
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let reject = true;
    const off = registerClassCreator(async () => {
      if (reject) throw new Error('No space left');
      await wait;
      return { id: 'crack', label: 'Crack', severityModel: tankModel.id, color: '#e5484d' };
    });
    const ui = mount(<IssueDetail issueId="i0" embedded />);
    try {
      const preset = [
        ...ui.el.querySelectorAll<HTMLOptionElement>('[aria-label="Finding class"] option'),
      ].find((o) => o.textContent === 'Spalling');
      if (!preset) throw new Error('No spalling option');
      await act(async () => {
        ui.change('Finding class', preset.value);
        await Promise.resolve();
      });
      expect(ui.q('[role="alert"]')?.textContent).toContain('No space left');
      expect(workspace.getState().issues[0]?.classId).toBe('blister');
      reject = false;
      ui.change('Finding class', preset.value);
      ui.render(<IssueDetail issueId="i1" embedded />);
      await act(async () => {
        finish();
        await wait;
      });
      expect(workspace.getState().issues.map((i) => i.classId)).toEqual(['blister', 'crack']);
    } finally {
      ui.unmount();
      off();
    }
  });

  it('renders only the rows in view for 2,115 issues', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(2115));
    const ui = mount();
    expect(ui.el.textContent).toContain('2115');
    expect(ui.rows()).toBeGreaterThan(5);
    expect(ui.rows()).toBeLessThan(60);
    expect(ui.q('[aria-label="Finding location"]')).toBeNull();
    ui.unmount();
  });

  it('counts and groups current placements within the room, and limits ticks and navigation to matches', () => {
    const video = makeIssue({ id: 'clip', code: 'F01', sightings: [videoSighting] });
    const pinned = makeIssue({
      id: 'manual',
      code: 'F02',
      sightings: [{ on: 'pointcloud', layer: 'cloud', geom: { type: 'point3', p: [0, 0, 0] } }],
    });
    const imported = makeIssue({
      ...pinned,
      id: 'imported',
      code: 'F03',
      source: 'import',
      external: {
        source: 'flyability',
        poi: '1',
        snapshots: ['s'],
        wallDistanceM: null,
        hitDistanceM: 1.5,
        locationCheck: 'unchecked',
      },
    });
    const local: ProjectManifest = { ...manifest, crs: { local: 'flyability' } };
    workspace
      .getState()
      .openProject({ id: 'big', root: 'r', manifest: local }, [
        video,
        pinned,
        imported,
        { ...video, id: 'elsewhere', code: 'F04' },
      ]);
    let order: readonly string[] = [];
    const ui = mount(
      <IssueRegister
        issueFilter={(i) => i.id !== 'elsewhere'}
        onOrderChange={(ids) => {
          order = ids;
        }}
      />,
    );
    try {
      const location = ui.q('[aria-label="Finding location"]');
      expect(location?.textContent).toContain('Unplaced (1)');
      expect(location?.textContent).toContain('Unchecked (1)');
      expect(location?.textContent).toContain('Manually placed (1)');
      ui.change('Group', 'location');
      expect(ui.el.querySelectorAll('.ann-group')).toHaveLength(3);
      ui.click('[aria-label="Select all shown"]');
      ui.change('Finding location', 'unplaced');
      expect(order).toEqual(['clip']);
      expect(ui.el.textContent).toContain('1 selected');
      ui.change('Finding location', 'unchecked');
      expect(order).toEqual(['imported']);
      expect(ui.q('[aria-label="Set status"]')).toBeNull();
      ui.change('Finding location', 'moved');
      expect(order).toEqual(['manual']);
      expect(ui.q('.ann-row')?.textContent).toContain('Manually placed');
      ui.change('Finding location', '');
      expect(order).toHaveLength(3);
    } finally {
      ui.unmount();
    }
  });

  it('groups by severity with headers that collapse', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(50));
    const ui = mount();
    ui.change('Group', 'severity');
    const heads = () => [...ui.el.querySelectorAll('.ann-group')].map((h) => h.textContent);
    expect(heads()[0]).toContain('Severity 5');
    expect(heads()[0]).toContain('10');
    const before = ui.rows();
    ui.click('.ann-group');
    expect(ui.rows()).toBeLessThan(before);
    ui.unmount();
  });

  it('sets the status of the checked issues in one step and undoes it', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(20));
    const ui = mount();
    ui.click('[data-tick="D0000"]');
    ui.click('[data-tick="D0003"]', { shiftKey: true });
    expect(ui.el.textContent).toContain('4 selected');
    ui.change('Set status', 'reviewed');
    const status = (id: string) => workspace.getState().issues.find((i) => i.id === id)?.status;
    expect(['i0', 'i1', 'i2', 'i3', 'i4'].map(status)).toEqual([
      'reviewed',
      'reviewed',
      'reviewed',
      'reviewed',
      'draft',
    ]);
    act(() => {
      issueEditor.undo();
    });
    expect(status('i2')).toBe('draft');
    ui.unmount();
  });

  it('forgets checks and the range anchor when a different space is shown', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(5));
    const north = <IssueRegister issueFilter={(i) => i.id !== 'i4'} />;
    const ui = mount(north);
    try {
      ui.click('[data-tick="D0000"]');
      ui.click('[aria-label="Select all shown"]');
      expect(ui.el.textContent).toContain('4 selected');
      ui.render(<IssueRegister issueFilter={(i) => i.id === 'i4'} />);
      expect(ui.q('[aria-label="Set status"]')).toBeNull();
      ui.click('[data-tick="D0004"]');
      ui.change('Set status', 'approved');
      expect(workspace.getState().issues.map((i) => i.status)).toEqual([
        'draft',
        'draft',
        'draft',
        'draft',
        'approved',
      ]);
      ui.render(north);
      ui.click('[data-tick="D0003"]', { shiftKey: true });
      expect(ui.el.textContent).toContain('1 selected');
    } finally {
      ui.unmount();
    }
  });

  it('uses the space as the denominator and for severity counts before user filters', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(7));
    const ui = mount(<IssueRegister issueFilter={(i) => ['i0', 'i1', 'i5'].includes(i.id)} />);
    try {
      expect(ui.q('.ann-h .sub')?.textContent).toBe('3');
      expect(ui.q('[title="Severity 1"]')?.textContent).toBe('2');
      expect(ui.q('[title="Severity 2"]')?.textContent).toBe('1');
      expect(ui.q('[title="Severity 5"]')).toBeNull();
      ui.click('[title="Severity 1"]');
      expect(ui.q('.ann-h .sub')?.textContent).toBe('2 of 3');
      expect(ui.q('[title="Severity 2"]')?.textContent).toBe('1');
    } finally {
      ui.unmount();
    }
  });

  it('prunes checks and the shift anchor permanently when rows are filtered out', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(5));
    const ui = mount();
    try {
      ui.click('[data-tick="D0001"]');
      ui.click('[data-tick="D0000"]');
      ui.change('Class', 'crack');
      ui.change('Set status', 'approved');
      expect(workspace.getState().issues.map((i) => i.status)).toEqual([
        'draft',
        'approved',
        'draft',
        'draft',
        'draft',
      ]);
      ui.change('Class', '');
      ui.click('[data-tick="D0004"]', { shiftKey: true });
      expect(ui.el.textContent).toContain('2 selected');
    } finally {
      ui.unmount();
    }
  });

  it('does not apply an asynchronous class creation to a selection left behind', async () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(2));
    let finish: () => void = noop;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const create = vi.fn(async () => {
      await pending;
      return { id: 'crack', label: 'Crack', severityModel: tankModel.id, color: '#e5484d' };
    });
    const off = registerClassCreator(create);
    const ui = mount(<IssueRegister issueFilter={(i) => i.id === 'i0'} />);
    try {
      ui.click('[aria-label="Select all shown"]');
      ui.change('Set class', NEW_CLASS_OPTION);
      const field = ui.q('[aria-label="New class name"]');
      if (!(field instanceof HTMLInputElement)) throw new Error('no name field');
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          field,
          'Crack',
        );
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => {
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(create).toHaveBeenCalledOnce();
      ui.render(<IssueRegister issueFilter={(i) => i.id === 'i1'} />);
      await act(async () => {
        finish();
        await pending;
      });
      expect(workspace.getState().issues[0]?.classId).toBe('blister');
    } finally {
      ui.unmount();
      off();
    }
  });

  it('walks grouped rows in display order and never selects collapsed issues', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(5));
    const ui = mount();
    try {
      ui.change('Group', 'severity');
      ui.click('[data-id="i4"]');
      ui.click('.ann-group');
      const press = (key: string) => {
        act(() => {
          ui.q('[data-issue-list]')?.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true }),
          );
        });
      };
      press(' ');
      expect(ui.q('[aria-label="Set status"]')).toBeNull();
      press('Home');
      expect(workspace.getState().selection).toEqual({ kind: 'issue', id: 'i3' });
      ui.click('[aria-label="Select all shown"]');
      ui.change('Set status', 'approved');
      expect(workspace.getState().issues.map((i) => i.status)).toEqual([
        'approved',
        'approved',
        'approved',
        'approved',
        'draft',
      ]);
    } finally {
      ui.unmount();
    }
  });

  it('selects every shown issue and merges duplicates', () => {
    workspace
      .getState()
      .openProject({ id: 'big', root: 'r', manifest }, [
        ...many(6),
        makeIssue({ id: 'dup', code: 'F99', title: 'Pothole twin' }),
      ]);
    const ui = mount();
    const search = ui.q('input[type="search"]');
    if (!(search instanceof HTMLInputElement)) throw new Error('no search');
    act(() => {
      // React tracks input values: set it through the prototype so the input event counts.
      // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the input as this
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      set?.call(search, 'longitudinal');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(ui.rows()).toBe(2);
    ui.click('input[aria-label="Select all shown"]');
    expect(ui.el.textContent).toContain('2 selected');
    ui.click('button[aria-label="Merge selected"]');
    expect(workspace.getState().issues).toHaveLength(6);
    ui.unmount();
  });

  it('shows a chip for a scope set from outside and clears it with the chip button', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(20));
    const ui = mount();
    expect(ui.q('[data-testid="issue-scope-chip"]')).toBeNull();
    act(() => {
      setIssueView({ scope: { label: 'Three findings', ids: ['i1', 'i2', 'i3'] } });
    });
    expect(ui.rows()).toBe(3);
    const chip = ui.q('[data-testid="issue-scope-chip"]');
    expect(chip?.textContent).toContain('Three findings');
    ui.click('button[aria-label="Clear the filter Three findings"]');
    expect(ui.q('[data-testid="issue-scope-chip"]')).toBeNull();
    expect(ui.rows()).toBeGreaterThan(5);
    ui.unmount();
  });

  it('opens every group when the grouping is changed from outside the register', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(50));
    const ui = mount();
    ui.change('Group', 'severity');
    const collapsedRows = () => ui.rows();
    const open = collapsedRows();
    ui.click('.ann-group');
    expect(collapsedRows()).toBeLessThan(open);
    act(() => {
      setIssueView({ groupBy: 'class' });
    });
    act(() => {
      setIssueView({ groupBy: 'severity' });
    });
    expect(collapsedRows()).toBe(open);
    ui.unmount();
  });

  it('resumes a room’s virtual window and filter controls, leaving bulk checks behind', () => {
    const project = { id: 'big', root: 'r', manifest };
    const issues = many(200);
    workspace.getState().openProject(project, issues);
    const room = <IssueRegister rememberFor="tank-a" />;
    const ui = mount(room);
    try {
      ui.click('[data-testid="issue-filters"]');
      ui.click('[data-id="i1"]');
      ui.click('[data-tick="D0001"]');
      const list = ui.q('[data-issue-list]');
      if (!list) throw new Error('Missing list');
      list.scrollTop = 2400;
      ui.render(<IssueRegister key="tank-b" rememberFor="tank-b" />);
      expect(ui.q('[data-issue-list]')?.scrollTop).toBe(0);
      expect(ui.q('[data-testid="issue-more-filters"]')).toBeNull();
      ui.render(room);
      expect(ui.q('[data-issue-list]')?.scrollTop).toBe(2400);
      expect(ui.q('[data-id="i50"]')).not.toBeNull();
      expect(ui.q('[data-testid="issue-more-filters"]')).not.toBeNull();
      expect(ui.q('[aria-label="Set status"]')).toBeNull();
      ui.render(<div />);
      workspace.getState().select({ kind: 'issue', id: 'i190' });
      ui.render(room);
      expect(ui.q('[data-id="i190"]')?.getAttribute('aria-selected')).toBe('true');
      ui.render(<div />);
      workspace.getState().openProject(project, issues);
      ui.render(room);
      expect(ui.q('[data-issue-list]')?.scrollTop).toBe(0);
      expect(ui.q('[data-testid="issue-more-filters"]')).toBeNull();
    } finally {
      ui.unmount();
    }
  });

  it('keeps a filter when the register is left and opened again', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(20));
    const first = mount();
    first.change('Group', 'severity');
    first.unmount();
    expect(issueView.getState().groupBy).toBe('severity');
    const second = mount();
    const group = second.q('select[aria-label="Group"]');
    expect(group instanceof HTMLSelectElement && group.value).toBe('severity');
    second.unmount();
  });

  it('select toggle works with Space', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(5));
    const ui = mount();
    const tick = ui.q('[data-tick="D0001"]');
    if (!(tick instanceof HTMLButtonElement)) throw new Error('the tick is not a button');
    // a real checkbox control in a grid row (a listbox option may hold no control)
    expect(tick.getAttribute('role')).toBe('checkbox');
    expect(tick.getAttribute('aria-label')).toBe('Select D0001');
    expect(tick.getAttribute('aria-checked')).toBe('false');
    expect(tick.closest('[role="gridcell"]')?.parentElement?.getAttribute('role')).toBe('row');
    expect(ui.q('[data-issue-list]')?.getAttribute('role')).toBe('grid');
    // select the row first: the list's own Space ticks the selected row, so a key that reached
    // the list as well would tick it twice (back off)
    const row = tick.closest('.ann-row');
    act(() => {
      row?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(row?.getAttribute('aria-selected')).toBe('true');
    expect(tick.tabIndex).toBe(0);
    const space = () => {
      const ev = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
      act(() => {
        tick.focus();
        tick.dispatchEvent(ev);
      });
      return ev;
    };
    const ev = space();
    expect(ev.defaultPrevented).toBe(true);
    expect(tick.getAttribute('aria-checked')).toBe('true');
    expect(ui.el.textContent).toContain('1 selected');
    space();
    expect(tick.getAttribute('aria-checked')).toBe('false');
    expect(ui.el.textContent).not.toContain('1 selected');
    ui.unmount();
  });

  it('an arrow pressed on a tick steps the list and takes focus back to it', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(5));
    const ui = mount();
    const list = ui.q('[data-issue-list]');
    if (!(list instanceof HTMLElement)) throw new Error('no list');
    const row = (code: string) => ui.q(`[data-tick="${code}"]`)?.closest('.ann-row');
    act(() => {
      row('D0001')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    // the grid names its rows and the selected one
    expect(list.getAttribute('aria-rowcount')).toBe('5');
    expect(row('D0001')?.getAttribute('aria-rowindex')).toBe('2');
    expect(list.getAttribute('aria-activedescendant')).toBe(row('D0001')?.id);
    // Tab from the list lands on the selected row's tick: the one tick in the Tab order
    expect([...ui.el.querySelectorAll('.ann-tick[tabindex="0"]')]).toHaveLength(1);
    const tick = ui.q('[data-tick="D0001"]');
    if (!(tick instanceof HTMLButtonElement)) throw new Error('no tick');
    const press = (target: HTMLElement, key: string) => {
      act(() => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        );
      });
    };
    act(() => {
      tick.focus();
    });
    press(tick, 'ArrowDown');
    expect(row('D0002')?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(list);
    expect(list.getAttribute('aria-activedescendant')).toBe(row('D0002')?.id);
    // Space now ticks the selected row, not the one the tick was on
    press(list, ' ');
    expect(ui.q('[data-tick="D0002"]')?.getAttribute('aria-checked')).toBe('true');
    expect(tick.getAttribute('aria-checked')).toBe('false');
    ui.unmount();
  });

  it('a press on a tick puts the focus on the list, so the arrows work after it', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(5));
    const ui = mount();
    const search = ui.q('input[type="search"]');
    if (!(search instanceof HTMLInputElement)) throw new Error('no search');
    act(() => {
      search.focus();
    });
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => {
      ui.q('[data-tick="D0003"]')?.dispatchEvent(down);
    });
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(ui.q('[data-issue-list]'));
    ui.unmount();
  });

  it('only browses in a read-only package: no checkboxes, bulk actions or undo', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(30));
    setAnnotateReadOnly(true);
    try {
      const ui = mount();
      expect(ui.rows()).toBeGreaterThan(5);
      expect(ui.q('input[type="checkbox"]')).toBeNull();
      expect(ui.q('.ann-bulk')).toBeNull();
      expect(ui.q('select[aria-label="Set status"]')).toBeNull();
      expect(ui.q('button[aria-label="Merge selected"]')).toBeNull();
      expect(ui.el.textContent).toContain('Read-only');
      expect(ui.el.textContent).not.toContain('Undo');
      ui.change('Group', 'status');
      expect(ui.q('.ann-group')).not.toBeNull();
      ui.click('.ann-row', { ctrlKey: true });
      expect(ui.el.textContent).not.toContain('selected');
      ui.unmount();
    } finally {
      setAnnotateReadOnly(false);
    }
  });
});

describe('IssueRegister right-click menu', () => {
  afterEach(() => {
    workspace.getState().closeProject();
  });

  const rightClick = (ui: ReturnType<typeof mount>, code: string) => {
    const row = [...ui.el.querySelectorAll('.ann-row')].find((r) => r.textContent.includes(code));
    if (!row) throw new Error(`no row ${code}`);
    const ev = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 30,
      clientY: 40,
    });
    act(() => {
      row.dispatchEvent(ev);
    });
    return ev;
  };

  it('offers Place on model for the row, or for every checked row', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(5));
    const placeOnModel = vi.fn<(ids: readonly string[]) => void>();
    const off = setIssueListActions({ placeOnModel });
    const ui = mount();
    expect(rightClick(ui, 'D0001').defaultPrevented).toBe(true);
    const item = () => document.querySelector('[data-testid="issue-place-on-model"]');
    expect(item()?.textContent).toBe('Place on model...');
    act(() => {
      item()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(placeOnModel).toHaveBeenLastCalledWith(['i1']);
    expect(item()).toBeNull();
    ui.click('[data-tick="D0002"]');
    ui.click('[data-tick="D0003"]');
    rightClick(ui, 'D0003');
    expect(item()?.textContent).toBe('Place 2 on model...');
    act(() => {
      item()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect([...(placeOnModel.mock.lastCall?.[0] ?? [])].sort()).toEqual(['i2', 'i3']);
    // a row that is not among the checked ones acts alone
    rightClick(ui, 'D0004');
    expect(item()?.textContent).toBe('Place on model...');
    expect(document.activeElement).toBe(item());
    act(() => {
      item()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(placeOnModel).toHaveBeenLastCalledWith(['i4']);
    // Esc closes it
    rightClick(ui, 'D0004');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(item()).toBeNull();
    // so does a press elsewhere
    rightClick(ui, 'D0004');
    expect(item()).not.toBeNull();
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(item()).toBeNull();
    ui.unmount();
    off();
  });

  it('a right-click asks the issue menu hook when one is set', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(3));
    const issueMenu =
      vi.fn<(at: { x: number; y: number }, ids: readonly string[], clicked: string) => void>();
    const off = setIssueListActions({ issueMenu });
    const ui = mount();
    expect(rightClick(ui, 'D0002').defaultPrevented).toBe(true);
    expect(issueMenu).toHaveBeenLastCalledWith({ x: 30, y: 40 }, ['i2'], 'i2');
    ui.click('[data-tick="D0001"]');
    ui.click('[data-tick="D0002"]');
    rightClick(ui, 'D0002');
    const [, ids, clicked] = issueMenu.mock.lastCall ?? [];
    expect([...(ids ?? [])].sort()).toEqual(['i1', 'i2']);
    expect(clicked).toBe('i2');
    expect(document.querySelector('[data-testid="issue-place-on-model"]')).toBeNull();
    ui.unmount();
    off();
  });

  it('issueFilter leaves other issues out of the list', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(3));
    const ui = mount(<IssueRegister issueFilter={(i) => i.id !== 'i2'} />);
    const codes = [...ui.el.querySelectorAll('.ann-row')].map((r) => r.textContent);
    expect(codes.some((c) => c.includes('D0001'))).toBe(true);
    expect(codes.some((c) => c.includes('D0002'))).toBe(false);
    ui.unmount();
  });

  it('leaves the browser menu alone in a read-only package', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(2));
    const off = setIssueListActions({ placeOnModel: vi.fn() });
    setAnnotateReadOnly(true);
    const ui = mount();
    try {
      expect(rightClick(ui, 'D0001').defaultPrevented).toBe(false);
      expect(document.querySelector('[data-testid="issue-row-menu"]')).toBeNull();
    } finally {
      ui.unmount();
      setAnnotateReadOnly(false);
      off();
    }
  });

  it('leaves the browser menu alone without the action', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(2));
    const ui = mount();
    expect(rightClick(ui, 'D0001').defaultPrevented).toBe(false);
    expect(document.querySelector('[data-testid="issue-row-menu"]')).toBeNull();
    ui.unmount();
  });

  it('takes the screen title and actions into its own header row, so a screen has one heading', () => {
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(3));
    const ui = mount(
      <IssueRegister
        heading="Issue register"
        headingLevel={2}
        actions={
          <button type="button" data-testid="extra">
            Export
          </button>
        }
      />,
    );
    // under the screen's h1: an h2, so the heading levels go up by one
    const heads = [...ui.el.querySelectorAll('h1, h2, h3')].map(
      (h) => `${h.tagName} ${h.textContent}`,
    );
    expect(heads).toEqual(['H2 Issue register']);
    const row = ui.q('.ann-h');
    expect(row?.querySelector('[data-testid="extra"]')).not.toBeNull();
    expect(row?.textContent).toContain('Undo');
    ui.unmount();
  });
});

describe('Filters (n)', () => {
  afterEach(() => {
    setIssueView({ dataset: '' });
    workspace.getState().closeProject();
  });

  it('Filters (n) counts the active hidden filters', () => {
    expect(hiddenFilterCount({ dataset: '', mine: false })).toBe(0);
    expect(hiddenFilterCount({ dataset: 'video', mine: false })).toBe(1);
    expect(hiddenFilterCount({ dataset: 'mesh', mine: true })).toBe(2);
    workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(20));
    const ui = mount();
    const button = () => ui.q('[data-testid="issue-filters"]');
    // three filters show (severity, class, status); the dataset waits behind Filters
    expect(ui.q('select[aria-label="Class"]')).not.toBeNull();
    expect(ui.q('select[aria-label="Status"]')).not.toBeNull();
    expect(ui.q('select[aria-label="Dataset"]')).toBeNull();
    expect(button()?.textContent).toBe('Filters');
    expect(button()?.getAttribute('aria-expanded')).toBe('false');
    ui.click('[data-testid="issue-filters"]');
    expect(button()?.getAttribute('aria-expanded')).toBe('true');
    ui.change('Dataset', 'video');
    expect(button()?.textContent).toBe('Filters (1)');
    // folded away again, the count still says a filter cuts the list
    ui.click('[data-testid="issue-filters"]');
    expect(ui.q('select[aria-label="Dataset"]')).toBeNull();
    expect(button()?.textContent).toBe('Filters (1)');
    act(() => {
      setIssueView({ dataset: '' });
    });
    expect(button()?.textContent).toBe('Filters');
    ui.unmount();
  });
});

it('leaves command keys and group controls alone while the issue list has focus', () => {
  workspace.getState().openProject({ id: 'big', root: 'r', manifest }, many(4));
  const ui = mount();
  try {
    const press = (selector: string, key: string, init: KeyboardEventInit = {}) => {
      const target = ui.q(selector);
      if (!target) throw new Error('Missing ' + selector);
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      act(() => {
        target.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    const list = '[data-issue-list]';
    ui.click('[data-id="i1"]');
    expect(press(list, 'j', { ctrlKey: true })).toBe(false);
    expect(press(list, 'k', { metaKey: true })).toBe(false);
    expect(press(list, 'j', { isComposing: true })).toBe(false);
    expect(workspace.getState().selection?.id).toBe('i1');
    expect(press(list, 'j')).toBe(true);
    expect(workspace.getState().selection?.id).toBe('i2');
    ui.change('Group', 'severity');
    expect(press('.ann-group', 'Enter')).toBe(false);
    expect(press('.ann-group', ' ')).toBe(false);
    expect(press('.ann-group', 'j')).toBe(false);
    expect(workspace.getState().selection?.id).toBe('i2');
  } finally {
    ui.unmount();
    workspace.getState().closeProject();
  }
});
