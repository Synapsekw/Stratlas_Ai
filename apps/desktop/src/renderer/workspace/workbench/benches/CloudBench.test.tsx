// @vitest-environment jsdom
import { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup } from '../../../pointcloud/cleanupStore';
import { qaStore } from '../../../survey/qaStore';
import { setActiveSpace } from '../../../spaces/activeSpace';
import { SpacesMount } from '../../../spaces/SpacesMount';
import { EMPTY_CTX, toolById } from '../../../tools/registry';
import { threeDates } from '../../__fixtures__/threeDates';
import { sectionStore } from '../sectionState';
import { CloudBench } from './CloudBench';
import { DisplayBench } from './DisplayBench';

vi.mock('@aio/pointcloud', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  PointCloudControls: () => <p>controls</p>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | undefined;
const q = (sel: string) => host.querySelector<HTMLElement>(sel);
const section = (id: string) => q(`[data-testid="wb-section-${id}"]`);

const cloud = (id: string, name: string) => ({
  kind: 'pointcloud',
  id,
  name,
  visible: true,
  src: { path: `${id}.copc.laz` },
  format: 'copc',
});
const withClouds = {
  ...threeDates,
  layers: [...threeDates.layers, cloud('scan-a', 'Scan A'), cloud('scan-b', 'Scan B')],
} as unknown as typeof threeDates;

const render = () => {
  root = createRoot(host);
  act(() => root?.render(<CloudBench />));
};

const rooms = ProjectManifest.parse({
  ...threeDates,
  captures: [],
  severityModels: [],
  classCatalogues: [],
  spaces: ['a', 'b'].map((id) => ({
    id,
    name: id,
    origin: [0, 0, 0],
    crs: { local: 'flyability' },
  })),
  layers: ['a', 'b'].flatMap((space) => [
    { ...cloud(`${space}-merged`, 'Merged cloud'), space },
    { ...cloud(`${space}-1`, 'Flight 1'), space, visible: false },
    { ...cloud(`${space}-2`, 'Flight 2'), space, visible: false },
  ]),
});
function renderRooms() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  setActiveSpace('pc', 'a');
  workspace.getState().openProject({ id: 'pc', root: '/pc', manifest: rooms });
  root = createRoot(host);
  act(() =>
    root?.render(
      <>
        <SpacesMount stage={null} />
        <CloudBench />
        <DisplayBench />
      </>,
    ),
  );
}
const visible = () =>
  rooms.layers.filter((l) => !workspace.getState().hidden[l.id]).map((l) => l.id);
const click = (id: string) => {
  const button = q(`[data-testid="${id}"]`);
  if (!button) throw new Error(`Missing ${id}`);
  act(() => {
    button.click();
  });
};

beforeEach(() => {
  localStorage.clear();
  sectionStore.setState({ byBench: {} });
  cleanup.closePanel();
  qaStore.setState({ panel: null });
  workspace.getState().openProject({ id: 'pc', root: '/pc', manifest: withClouds });
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  workspace.getState().closeProject();
  vi.restoreAllMocks();
});

describe('CloudBench', () => {
  it('limits rows, counts and display controls to the room, and restores just its merged cloud', () => {
    renderRooms();
    expect(host.querySelectorAll('[data-testid^="cloud-row-"]')).toHaveLength(3);
    expect(q('[data-testid="cloud-row-b-1"]')).toBeNull();
    expect(q('[data-testid="display-kind-pointcloud"]')?.textContent).toContain('3');
    expect(visible()).toEqual(['a-merged']);
    expect(q('[data-testid="cloud-show-all"]')?.textContent).toMatch(/Hide/);
    click('cloud-show-all');
    expect(visible()).toEqual([]);
    expect(q('[data-testid="cloud-show-all"]')?.textContent).toMatch(/Show/);
    click('cloud-show-all');
    expect(visible()).toEqual(['a-merged']);
  });

  it('restores independent flight selections across switches and controls, with one update per action', () => {
    renderRooms();
    const changed = vi.fn();
    const stop = workspace.subscribe((s, prev) => {
      if (s.hidden !== prev.hidden) changed();
    });
    try {
      click('cloud-isolate-a-1');
      expect(visible()).toEqual(['a-1']);
      expect(changed).toHaveBeenCalledTimes(1);
      click('cloud-eye-a-2');
      click('cloud-show-all');
      expect(changed).toHaveBeenCalledTimes(3);
      act(() => {
        setActiveSpace('pc', 'b');
      });
      expect(visible()).toEqual(['b-merged']);
      expect(q('[data-testid="cloud-row-a-1"]')).toBeNull();
      click('cloud-isolate-b-2');
      act(() => q('[data-testid="display-kind-pointcloud"] button')?.click());
      expect(visible()).toEqual([]);
      act(() => {
        setActiveSpace('pc', 'a');
      });
      expect(visible()).toEqual([]);
      const tool = toolById('pointcloud.show');
      changed.mockClear();
      act(() => tool?.start(EMPTY_CTX));
      expect(visible()).toEqual(['a-1', 'a-2']);
      expect(changed).toHaveBeenCalledTimes(1);
      act(() => {
        setActiveSpace('pc', 'b');
      });
      expect(visible()).toEqual([]);
      click('cloud-show-all');
      expect(visible()).toEqual(['b-2']);
      click('cloud-view-all');
      expect(visible()).toEqual(['b-merged', 'b-1', 'b-2']);
      act(() => tool?.stop?.(EMPTY_CTX));
      expect(visible()).toEqual([]);
      act(() => q('[data-testid="display-kind-pointcloud"] button')?.click());
      expect(visible()).toEqual(['b-merged', 'b-1', 'b-2']);
      click('cloud-isolate-b-merged');
      expect(visible()).toEqual(['b-merged']);
    } finally {
      stop();
    }
  });

  it('forgets the previous session on reopening and falls back to the import default', () => {
    renderRooms();
    click('cloud-isolate-a-1');
    click('cloud-show-all');
    act(() => {
      workspace.getState().openProject({ id: 'pc', root: '/pc', manifest: rooms });
    });
    act(() => {
      workspace.getState().setLayerVisible('a-merged', false);
    });
    click('cloud-show-all');
    expect(visible()).toEqual(['a-merged']);
  });

  it('has Show, Colour, Clouds, Clean up and Survey QA sections', () => {
    render();
    for (const id of ['cloud-show', 'cloud-colour', 'cloud-clouds', 'cloud-cleanup', 'cloud-qa'])
      expect(section(id), id).not.toBeNull();
    // the controls keep the testid the specs find them by
    expect(q('[data-testid="cloud-panel"]')?.textContent).toContain('controls');
  });

  it('shows and hides every cloud with the switch, and each with its eye', () => {
    render();
    expect(q('[data-testid="cloud-view-all"]')).toBeNull();
    expect(q('[data-testid="cloud-isolate-scan-a"]')).toBeNull();
    const all = q('[data-testid="cloud-show-all"]');
    expect(all?.getAttribute('aria-pressed')).toBe('true');
    act(() => all?.click());
    expect(workspace.getState().hidden['scan-a']).toBe(true);
    expect(workspace.getState().hidden['scan-b']).toBe(true);
    act(() => q('[data-testid="cloud-eye-scan-a"]')?.click());
    expect(workspace.getState().hidden['scan-a']).toBeUndefined();
    expect(workspace.getState().hidden['scan-b']).toBe(true);
  });

  it('lists the clouds with a count', () => {
    render();
    expect(section('cloud-clouds')?.textContent).toContain('Scan A');
    expect(section('cloud-clouds')?.textContent).toContain('Scan B');
  });

  it('Clean up opens the panel (its tab) and the button closes it again', () => {
    render();
    act(() => q('[data-testid="cleanup-tool"]')?.click());
    expect(cleanup.store.getState().panelOpen).toBe(true);
    act(() => q('[data-testid="cleanup-tool"]')?.click());
    expect(cleanup.store.getState().panelOpen).toBe(false);
  });

  it('Survey QA opens the check panel', () => {
    render();
    act(() => q('[data-testid="cloud-qa-open"]')?.click());
    expect(qaStore.getState().panel).toBe('qa');
  });

  it('says there is no point cloud when the project has none', () => {
    workspace.getState().openProject({ id: 'p3', root: '/p3', manifest: threeDates });
    render();
    expect(host.textContent).toContain('No point clouds');
    expect(section('cloud-show')).toBeNull();
  });
});
