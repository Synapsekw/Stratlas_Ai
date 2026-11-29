// @vitest-environment jsdom
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spacesManifest } from '../../../../../packages/project/src/export/spaceFixtures';

vi.mock('../shell', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    jobs: createStore(() => ({ jobs: [] })),
    shell: createStore(() => ({ pkg: null, settings: {} })),
    useShell: () => null,
    bridge: { call: () => Promise.resolve({ ok: false, error: 'not in this test' }) },
  };
});

const { ExportDialog } = await import('./ExportDialog');
const { measureStore, setMeasureSpace } = await import('./measureStore');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const line = (id: string, label: string, space?: string) => ({
  id,
  label,
  family: 'line' as const,
  tool: 'distance' as const,
  points: [
    [0, 0, 0],
    [1, 0, 0],
  ],
  results: [],
  createdAt: '2026-11-29T00:00:00Z',
  ...(space ? { space } : {}),
});

let host: HTMLElement;
let root: Root;

function mount(space: string, scoped = true) {
  workspace.getState().openProject({ id: 'tanks', root: 'D:/tanks', manifest: spacesManifest() });
  measureStore.setState({
    file: {
      schema: 'aio.measurements/1',
      measurements: [
        line('a', 'Wall A', 'tank-a'),
        line('b', 'Wall B', 'tank-b'),
        line('m', 'Road'),
      ],
    } as never,
    selected: [],
  });
  setMeasureSpace(space, scoped);
  act(() => {
    root.render(<ExportDialog />);
  });
}

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const select = (id: string) => byId(id) as HTMLSelectElement | null;
const button = (id: string) => byId(id) as HTMLButtonElement | null;
const option = (id: string, value: string) =>
  select(id)?.querySelector<HTMLOptionElement>(`option[value="${value}"]`);

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  setMeasureSpace(null);
});

describe('Export survey data in a space with its own frame', () => {
  it('greys WGS 84 and the map formats, with the reason as text', () => {
    mount('tank-a');
    expect(select('survey-export-what')?.value).toBe('measurements');
    expect(option('survey-export-crs', 'wgs84')?.disabled).toBe(true);
    expect(option('survey-export-crs', 'epsg')?.disabled).toBe(true);
    expect(option('survey-export-crs', 'site')?.textContent).toBe('Local frame of Tank A');
    for (const f of ['geojson', 'shp', 'kml', 'landxml', '12da'])
      expect(option('survey-export-format', f)?.disabled).toBe(true);
    for (const f of ['dxf', 'csv']) expect(option('survey-export-format', f)?.disabled).toBe(false);
    for (const w of ['surface', 'ortho', 'cloud', 'contours', 'section'])
      expect(option('survey-export-what', w)?.disabled).toBe(true);
    expect(byId('survey-export-local')?.textContent).toBe(t('fly.local.exportOnly'));
    // the reason is on the page, never a native tooltip
    expect(document.querySelector('[data-testid="survey-export-dialog"] [title]')).toBeNull();
  });

  it('offers the file in local metres and exports the measurements of this space only', () => {
    mount('tank-a');
    expect(byId('survey-export-name')?.textContent).toBe('Measurements_local_m.dxf');
    expect(button('survey-export-run')?.disabled).toBe(false);
    expect(byId('survey-export-problem')).toBeNull();
    // no survey surface to cut a local space with
    expect(byId('survey-export-surface')).toBeNull();
  });

  it('keeps every choice outside the spaces of a project with map coordinates', () => {
    mount('main');
    expect(select('survey-export-what')?.value).toBe('surface');
    expect(option('survey-export-crs', 'wgs84')?.disabled).toBe(false);
    expect(option('survey-export-format', 'geojson')?.disabled).toBe(false);
    expect(option('survey-export-crs', 'site')?.textContent).toBe('Site grid');
    expect(byId('survey-export-local')).toBeNull();
  });

  it('refuses measurements of several spaces in one file, in words', () => {
    // not scoped: every measurement of the project is on the list
    mount('tank-a', false);
    expect(byId('survey-export-problem')?.textContent).toBe(t('fly.local.exportSpaces'));
    expect(button('survey-export-run')?.disabled).toBe(true);
  });
});
