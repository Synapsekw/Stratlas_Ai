// @vitest-environment jsdom
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spacesManifest } from '../../../../../packages/project/src/export/spaceFixtures';

const io = vi.hoisted(
  (): {
    calls: { channel: string; payload: Record<string, unknown> }[];
    saved: unknown;
    exported: unknown;
    fail: boolean;
    dialog: Promise<void> | null;
  } => ({
    calls: [],
    saved: null,
    exported: null,
    fail: false,
    dialog: null,
  }),
);
vi.mock('../shell', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    jobs: createStore(() => ({ jobs: [] })),
    shell: createStore(() => ({ pkg: null, settings: {} })),
    useShell: () => null,
    bridge: {
      call: async (channel: string, payload: Record<string, unknown>) => {
        io.calls.push({ channel, payload });
        if (channel === 'dialog:savePath') {
          await io.dialog;
          return { ok: true, value: { path: 'C:/out/measurements.csv' } };
        }
        if (channel === 'survey:writeMeasurements') {
          if (io.fail) return { ok: true, value: { ok: false, error: 'Disk full' } };
          io.saved = structuredClone(payload.file);
          return { ok: true, value: { ok: true } };
        }
        if (channel === 'survey:readMeasurements')
          return {
            ok: true,
            value: { ok: true, file: io.saved, readOnly: false, revision: 'a'.repeat(64) },
          };
        if (channel === 'jobs:start') {
          io.exported = structuredClone(io.saved);
          return {
            ok: true,
            value: { ok: false, error: 'Export stopped after reading test input' },
          };
        }
        return { ok: false, error: 'not in this test' };
      },
    },
  };
});

const { ExportDialog } = await import('./ExportDialog');
const { measureStore, setMeasureSpace, renameMeasurement, isDirty } =
  await import('./measureStore');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const line = (id: string, label: string, space?: string) => ({
  id,
  label,
  family: 'line' as const,
  tool: 'distance' as const,
  scope: { kind: 'site' as const },
  items: [],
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
  io.calls = [];
  io.saved = null;
  io.exported = null;
  io.fail = false;
  io.dialog = null;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

describe('measurement export uses the requested saved revision', () => {
  function ready() {
    mount('tank-a');
    const file = measureStore.getState().file;
    io.saved = structuredClone(file);
    act(() => {
      measureStore.setState({
        projectId: 'tanks',
        status: 'ready',
        readOnly: false,
        savedText: JSON.stringify(file),
        resultsUnwritten: false,
        saving: false,
        autosave: false,
      });
      renameMeasurement('a', 'Corrected wall');
    });
  }

  it('persists the edited label before the job reads the measurement file, preserving Autosave off', async () => {
    ready();
    await act(async () => {
      button('survey-export-run')?.click();
      await Promise.resolve();
    });
    expect(io.exported).toMatchObject({
      measurements: [{ id: 'a', label: 'Corrected wall' }, { id: 'b' }, { id: 'm' }],
    });
    expect(measureStore.getState().autosave).toBe(false);
    expect(io.calls.find((c) => c.channel === 'jobs:start')?.payload).toMatchObject({
      params: { measurementRevision: 'a'.repeat(64) },
    });
  });

  it('does not start the job when the save fails and keeps the edit for retry', async () => {
    ready();
    io.fail = true;
    await act(async () => {
      button('survey-export-run')?.click();
      await Promise.resolve();
    });
    expect(io.exported).toBeNull();
    expect(isDirty(measureStore.getState())).toBe(true);
    expect(byId('survey-export-note')?.textContent).toContain('Disk full');
  });

  it.each(['edit', 'project switch'] as const)(
    'refuses %s while the native dialog is open',
    async (change) => {
      ready();
      let release: () => void = () => undefined;
      io.dialog = new Promise<void>((resolve) => {
        release = resolve;
      });
      await act(async () => {
        button('survey-export-run')?.click();
        await Promise.resolve();
      });
      await act(async () => {
        if (change === 'edit') renameMeasurement('a', 'Later edit');
        else
          workspace.setState({
            project: { id: 'other', root: 'C:/other', manifest: spacesManifest() },
          } as never);
        release();
        await Promise.resolve();
      });
      expect(io.exported).toBeNull();
      expect(byId('survey-export-note')?.textContent).toMatch(/changed|again/i);
    },
  );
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
