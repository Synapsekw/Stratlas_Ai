// @vitest-environment jsdom
import { ProjectManifest, type HeightTiles, type JobRecord } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../shell', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    jobs: createStore(() => ({ jobs: [] as JobRecord[], start: () => Promise.resolve(null) })),
    shell: createStore(() => ({ pkg: null, settings: {} })),
    bridge: { call: () => Promise.resolve({ ok: false, error: 'unexpected' }) },
  };
});
vi.mock('./hydroMap', () => ({ attachHydroMap: () => () => undefined }));

const { HydroPanel } = await import('./Hydro');
const { hydro } = await import('./hydroStore');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WHY = 'Needs map coordinates. This space has its own frame.';
const tank = { id: 's-a', name: 'Tank', crs: { local: 'tank' }, origin: [0, 0, 0] };
const cloud = (id: string, space?: string) => ({
  kind: 'pointcloud',
  id,
  name: `Scan ${id}`,
  visible: true,
  src: { path: `clouds/${id}.copc.laz` },
  format: 'copc',
  ...(space ? { space } : {}),
});

function open(layers: unknown[], frame: Record<string, unknown> = {}) {
  workspace.getState().openProject({
    id: 'p',
    root: 'D:/p',
    manifest: ProjectManifest.parse({
      schema: 'aio.project/1',
      id: 'p',
      name: 'P',
      customer: 'E2E',
      site: 'Synthetic site',
      origin: [500000, 3200000, 0],
      crs: { epsg: 32639 },
      captures: [],
      layers,
      severityModels: [],
      classCatalogues: [],
      ...frame,
    }),
  });
}

let host: HTMLElement;
let root: Root;
const render = () => {
  act(() => {
    root.render(<HydroPanel map />);
  });
};
const button = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text);
const why = () => host.querySelector('[data-testid="hydro-why"]');
/** A prepared surface and a flood level typed in: the Flood form is ready to run. */
const ready = () => {
  act(() => {
    hydro.setState({
      surfaces: [
        {
          id: 's1',
          name: 'S1',
          cellM: 0.5,
          originE: 0,
          originN: 0,
          bounds: [0, 0, 0, 5, 5, 1],
        } as unknown as HeightTiles,
      ],
      drafts: { 'flood.level': '5', 'flood.mode': 'all-below' },
    });
  });
};

beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  hydro.setState({ surfaces: [], runs: [], drafts: {}, tab: 'flood', busy: false, error: null });
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  workspace.getState().closeProject();
});

describe('HydroPanel on a space with its own frame', () => {
  it('says why and greys Prepare surfaces and the run button', () => {
    open([cloud('t', 's-a')], { spaces: [tank] });
    render();
    expect(why()?.textContent).toBe(WHY);
    const prepare = button('Prepare surfaces');
    expect(prepare?.disabled).toBe(true);
    ready();
    const flood = button('Flood');
    expect(flood?.disabled).toBe(true);
    // each greyed run button is described by the reason shown above it
    expect(flood?.getAttribute('aria-describedby')).toBe('hydro-why');
    const submits = [...host.querySelectorAll<HTMLButtonElement>('button[type="submit"]')];
    expect(submits.length).toBeGreaterThan(0);
    for (const b of submits) expect(b.getAttribute('aria-describedby')).toBe('hydro-why');
  });

  it('does the same in a project whose own frame is local', () => {
    open([cloud('t')], { crs: { local: 'tank' }, origin: [0, 0, 0] });
    render();
    expect(why()?.textContent).toBe(WHY);
    expect(button('Prepare surfaces')?.disabled).toBe(true);
  });

  it('a georeferenced project is unchanged', () => {
    open([cloud('a')]);
    render();
    expect(why()).toBeNull();
    const prepare = button('Prepare surfaces');
    expect(prepare?.disabled).toBe(false);
    ready();
    const flood = button('Flood');
    expect(flood?.disabled).toBe(false);
  });
});
