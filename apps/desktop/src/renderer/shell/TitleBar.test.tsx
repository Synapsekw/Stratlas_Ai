// @vitest-environment jsdom
import { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import {
  closeEvidence,
  evidence,
  openEvidence,
  startEvidenceSplit,
  stepEvidence,
} from '../issueCard/evidence';
import { PANEL_PREFS_KEY } from '../panelPrefs';
import { beginIssueEdit } from '../issueCard/state';
import { setActiveSpace } from '../spaces/activeSpace';
import { setSpaceBusyProbe } from '../spaces/switchGuard';
import { stagePrefs } from '../workspace/stagePrefs';
import { timelinePref } from '../workspace/timelinePref';
import { videoDock } from '../workspace/video/videoDockStore';
import { shell } from '../shell';
import { help } from '../help/store';
import { photoUi } from '../photogrammetry/store';
import { processing } from '../processing/store';
import { LayersHandle, Rail } from './Rail';
import { customerOf, TitleBar } from './TitleBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAME = 'North quarry stockpile survey with a very long project name, phase two';
const CUSTOMER = 'Example Aggregates Holdings Limited';

const manifest = ProjectManifest.parse({
  schema: 'aio.project/1',
  id: 'p',
  name: NAME,
  customer: CUSTOMER,
  crs: { epsg: 32633 },
  origin: [500000, 4500000, 0],
  captures: [],
  layers: [],
  severityModels: [],
  classCatalogues: [],
});

let host: HTMLDivElement;
let root: Root | undefined;
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (el: Element | null) => {
  if (!el) throw new Error('nothing to click');
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
};
const render = (node: React.ReactNode) => {
  act(() => {
    root = createRoot(host);
    root.render(node);
  });
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  shell.setState({
    screen: 'scene',
    pkg: null,
    origin: null,
    rightCollapsed: false,
    library: [],
    settings: { ...shell.getState().settings, sidebarCollapsed: false },
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  workspace.getState().closeProject();
  host.remove();
  help.getState().closeHelp();
  processing.getState().closeDrawer();
  photoUi.setState({ view: null });
});

describe('TitleBar', () => {
  it('breadcrumb shows the full project name and customer', () => {
    workspace.getState().openProject({ id: 'p', root: 'C:/p', manifest });
    render(<TitleBar />);
    expect(q('crumb-customer')?.textContent).toBe(CUSTOMER);
    // the full name, never cut in the DOM (only drawn with an ellipsis when it must)
    expect(q('crumb-project')?.querySelector('b')?.textContent).toBe(NAME);
    expect(q('crumb-project')?.getAttribute('aria-label')).toContain(NAME);
  });

  it('is an ordered list whose last crumb is where you are', () => {
    workspace.getState().openProject({ id: 'p', root: 'C:/p', manifest });
    render(<TitleBar />);
    const items = [...document.body.querySelectorAll('.tb-crumbs > ol > li')];
    expect(items.map((li) => li.className)).toEqual(['tb-crumb-customer', 'tb-crumb-project']);
    expect(items.at(-1)?.getAttribute('aria-current')).toBe('location');
    expect(items[0]?.hasAttribute('aria-current')).toBe(false);
  });

  it('a project that lists one space has the Space crumb, and it is where you are', () => {
    const space = { id: 's-a', name: 'Tank 1', crs: { local: 'flyability' }, origin: [0, 0, 0] };
    workspace.getState().openProject({
      id: 'p',
      root: 'C:/p',
      manifest: ProjectManifest.parse({ ...manifest, spaces: [space] }),
    });
    render(<TitleBar />);
    const items = [...document.body.querySelectorAll('.tb-crumbs > ol > li')];
    expect(items.map((li) => li.className)).toEqual([
      'tb-crumb-customer',
      'tb-crumb-project',
      'tb-crumb-space',
    ]);
    expect(q('crumb-space')?.textContent).toContain('Tank 1');
    expect(items.at(-1)?.getAttribute('aria-current')).toBe('location');
    expect(items[1]?.hasAttribute('aria-current')).toBe(false);
  });

  it('falls back to the site for the customer, and says when no project is open', () => {
    expect(customerOf({ site: 'Quarry road, North county' })).toBe('North county');
    expect(customerOf({ customer: 'C', site: 'S' })).toBe('C');
    expect(customerOf(undefined)).toBeNull();
    shell.setState({ screen: 'projects' });
    render(<TitleBar />);
    expect(q('crumb-customer')).toBeNull();
    expect(q('crumb-project')?.textContent).toBe('No project open');
  });

  it('the project menu holds Project settings and the Audit trail', () => {
    workspace.getState().openProject({ id: 'p', root: 'C:/p', manifest });
    render(<TitleBar />);
    click(q('crumb-project'));
    expect(q('menu-audit-trail')).not.toBeNull();
    click(q('menu-project-settings'));
    expect(shell.getState().screen).toBe('settings');
    expect(shell.getState().settingsPage).toBe('project');
  });

  it('carries the connection and the AI status chip on every screen', () => {
    shell.setState({ screen: 'issues' });
    render(<TitleBar />);
    expect(q('ai-status-chip')?.closest('.titlebar')).not.toBeNull();
    expect(q('connection-chip')?.closest('.titlebar')).not.toBeNull();
  });

  it('on the Scene, toggles Layers and the right panel', () => {
    workspace.getState().openProject({ id: 'p', root: 'C:/p', manifest });
    render(<TitleBar />);
    const layers = q('layers-toggle');
    expect(layers?.getAttribute('aria-pressed')).toBe('true');
    expect(layers?.getAttribute('aria-keyshortcuts')).toContain('Control+B');
    click(q('right-toggle'));
    expect(shell.getState().rightCollapsed).toBe(true);
    act(() => {
      shell.setState({ screen: 'issues' });
    });
    expect(q('layers-toggle')).toBeNull();
    expect(q('right-toggle')).toBeNull();
  });
});

describe('Focus scan', () => {
  beforeEach(() => {
    shell.setState({ stageMode: '3d', autoFold: false });
    workspace
      .getState()
      .openProject({ id: 'tanks', root: '/tanks', manifest: spacesManifest() }, spacesIssues());
    setActiveSpace('tanks', 'tank-a');
  });
  afterEach(() => {
    setSpaceBusyProbe(null);
    act(() => {
      closeEvidence();
      shell.setState({ autoFold: false, layersOverlayOpen: false, windowWidth: window.innerWidth });
      stagePrefs.setState({ byProject: {} });
      timelinePref.setState({ byProject: {} });
      videoDock.setState({ byProject: {} });
    });
  });

  it('temporarily folds both panels and keeps the current split, picture and playback', () => {
    const stop = startEvidenceSplit();
    try {
      expect(openEvidence('fly-1')).toBe(true);
      stepEvidence(1, 3);
      const photo = evidence.getState().open;
      const split = stagePrefs.getState().byProject.tanks?.split;
      const saved = localStorage.getItem(PANEL_PREFS_KEY);
      videoDock.getState().popOut('tanks');
      workspace.setState({ playing: true, nowMs: 12345 });
      render(<TitleBar />);
      expect(q('focus-scan')?.getAttribute('aria-keyshortcuts')).toBe('Shift+F');
      click(q('focus-scan'));
      expect(q('focus-scan')?.getAttribute('aria-pressed')).toBe('true');
      expect(q('layers-toggle')?.getAttribute('aria-pressed')).toBe('false');
      expect(q('right-toggle')?.getAttribute('aria-pressed')).toBe('false');
      expect(localStorage.getItem(PANEL_PREFS_KEY)).toBe(saved);
      expect(shell.getState().stageMode).toBe('split');
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      });
      expect(evidence.getState().open).toBe(photo);
      click(q('focus-scan'));
      expect(q('layers-toggle')?.getAttribute('aria-pressed')).toBe('true');
      expect(q('right-toggle')?.getAttribute('aria-pressed')).toBe('true');
      expect(stagePrefs.getState().byProject.tanks?.split).toEqual(split);
      expect(videoDock.getState().byProject.tanks).toBe('floating');
      expect(workspace.getState()).toMatchObject({ playing: true, nowMs: 12345 });
      expect(localStorage.getItem(PANEL_PREFS_KEY)).toBe(saved);
    } finally {
      stop();
    }
  });

  it('leaves already folded panels, hidden footage and a closed player alone', () => {
    shell.setState({
      rightCollapsed: true,
      settings: { ...shell.getState().settings, sidebarCollapsed: true },
    });
    timelinePref.getState().set('tanks', false);
    videoDock.getState().close('tanks');
    render(<TitleBar />);
    click(q('focus-scan'));
    click(q('focus-scan'));
    expect(q('focus-scan')?.getAttribute('aria-pressed')).toBe('false');
    expect(q('layers-toggle')?.getAttribute('aria-pressed')).toBe('false');
    expect(q('right-toggle')?.getAttribute('aria-pressed')).toBe('false');
    expect(timelinePref.getState().byProject.tanks).toBe(false);
    expect(videoDock.getState().byProject.tanks).toBe('closed');
  });

  it('restores on a finding card request, opening Layers, or changing rooms', () => {
    render(<TitleBar />);
    click(q('focus-scan'));
    act(() => {
      shell.getState().setRight(false);
    });
    expect(q('focus-scan')?.getAttribute('aria-pressed')).toBe('false');
    click(q('focus-scan'));
    click(q('layers-toggle'));
    expect(q('layers-toggle')?.getAttribute('aria-pressed')).toBe('true');
    expect(q('focus-scan')?.getAttribute('aria-pressed')).toBe('false');
    click(q('focus-scan'));
    act(() => {
      setActiveSpace('tanks', 'tank-b');
    });
    expect(q('focus-scan')?.getAttribute('aria-pressed')).toBe('false');
    expect(q('right-toggle')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('does not hide an unfinished edit or carry through to an outdoor project', () => {
    render(<TitleBar />);
    setSpaceBusyProbe(() => 'measure');
    click(q('focus-scan'));
    expect(q('focus-scan')?.getAttribute('aria-pressed')).toBe('false');
    setSpaceBusyProbe(null);
    const endEdit = beginIssueEdit('form');
    try {
      click(q('focus-scan'));
      expect(q('focus-scan')?.getAttribute('aria-pressed')).toBe('false');
    } finally {
      endEdit();
    }
    click(q('focus-scan'));
    expect(q('focus-scan')?.getAttribute('aria-pressed')).toBe('true');
    act(() => {
      workspace.getState().openProject({ id: 'p', root: '/p', manifest });
    });
    expect(q('focus-scan')).toBeNull();
    expect(q('right-toggle')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('restores a narrow overlay but rechecks the layout band after resizing', () => {
    shell.setState({ autoFold: true, windowWidth: 1100, layersOverlayOpen: true });
    render(<TitleBar />);
    click(q('focus-scan'));
    expect(q('layers-toggle')?.getAttribute('aria-pressed')).toBe('false');
    click(q('focus-scan'));
    expect(q('layers-toggle')?.getAttribute('aria-pressed')).toBe('true');
    click(q('focus-scan'));
    act(() => {
      shell.getState().setWindowWidth(1366);
    });
    click(q('focus-scan'));
    expect(q('layers-toggle')?.getAttribute('aria-pressed')).toBe('false');
    expect(shell.getState().settings.sidebarCollapsed).toBe(false);
  });
});

describe('Rail', () => {
  it('lists the screens once, then Processing, the guide and Settings', () => {
    render(<Rail />);
    const names = [...document.body.querySelectorAll('.rail .nav-item .lbl')].map(
      (b) => b.textContent,
    );
    expect(names).toEqual([
      'Projects',
      'Globe',
      'Scene',
      'Issues',
      'Inspect',
      'Reports',
      'Processing',
      'User guide',
      'Settings',
    ]);
  });

  it('keeps Create maps from photos in the Processing group on every screen', () => {
    workspace.getState().openProject({ id: 'p', root: 'C:/p', manifest });
    shell.setState({
      screen: 'settings',
      settings: { ...shell.getState().settings, sidebarCollapsed: true },
    });
    render(<Rail />);
    const group = q('rail-processing-group');
    expect(group?.getAttribute('aria-label')).toBe('Processing');
    const make = q('rail-create-maps');
    expect(make?.closest('[data-testid="rail-processing-group"]')).toBe(group);
    expect(make?.querySelector('.tip')?.textContent).toBe('Create maps from photos');
    click(make);
    expect(photoUi.getState().view?.kind).toBe('wizard');
    act(() => {
      shell.setState({ pkg: { file: 'a.aio', header: { readOnly: true } } as never });
    });
    expect(q('rail-create-maps')).toBeNull();
  });

  it('counts the library on Projects and the issues on Issues', () => {
    shell.setState({ library: [{ id: 'a' }, { id: 'b' }] as never });
    render(<Rail />);
    expect(q('rail-projects')?.querySelector('.count')?.textContent).toBe('2');
  });

  it('goes to a screen and marks it current', () => {
    shell.setState({ screen: 'projects' });
    render(<Rail />);
    click(q('rail-issues'));
    expect(shell.getState().screen).toBe('issues');
    expect(q('rail-issues')?.getAttribute('aria-current')).toBe('page');
  });

  it('opens the processing drawer and the guide', () => {
    render(<Rail />);
    click(q('rail-processing'));
    expect(processing.getState().open).toBe(true);
    expect(q('rail-processing')?.getAttribute('aria-pressed')).toBe('true');
    click(q('help-open'));
    expect(help.getState().open).toBe(true);
  });

  it('the Layers tab shows on the Scene only, open or folded', () => {
    render(<LayersHandle />);
    expect(q('panel-handle-left')?.getAttribute('aria-expanded')).toBe('true');
    act(() => {
      shell.setState({ settings: { ...shell.getState().settings, sidebarCollapsed: true } });
    });
    expect(q('panel-handle-left')?.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      shell.setState({ screen: 'issues' });
    });
    expect(q('panel-handle-left')).toBeNull();
  });
});
