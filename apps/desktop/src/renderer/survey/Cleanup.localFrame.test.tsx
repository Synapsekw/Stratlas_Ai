// @vitest-environment jsdom
import { ProjectManifest, type JobRecord } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted((): { focus: string | null } => ({ focus: null }));

vi.mock('../shell', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    jobs: createStore(() => ({ jobs: [] as JobRecord[] })),
    shell: createStore(() => ({ pkg: null, settings: {} })),
    useShell: () => null,
    bridge: {
      call: (channel: string) =>
        Promise.resolve(
          channel === 'app:setupStatus'
            ? { ok: true, value: { pipeline: { found: true, pdal: true } } }
            : { ok: false, error: 'unexpected' },
        ),
    },
  };
});
vi.mock('./qaHelpers', () => ({
  useFocusCapture: () => h.focus,
  editFrom: () => null,
  ringOf: () => [],
}));

const { CleanupPanel } = await import('./Cleanup');
const { qaStore } = await import('./qaStore');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LISTED = 'This space has its own frame';
const WHY = 'Needs map coordinates. This space has its own frame.';
const tank = { id: 's-a', name: 'Tank', crs: { local: 'tank' }, origin: [0, 0, 0] };
const cloud = (id: string, capture: string, space?: string) => ({
  kind: 'pointcloud',
  id,
  name: `Scan ${id}`,
  visible: true,
  capture,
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
      captures: [
        { id: 'c1', label: 'Day 1', date: '2026-01-01' },
        { id: 'c2', label: 'Day 2', date: '2026-02-01' },
      ],
      layers,
      severityModels: [],
      classCatalogues: [],
      ...frame,
    }),
  });
}

let host: HTMLElement;
let root: Root;
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the element
const q = <T extends HTMLElement = HTMLElement>(id: string) =>
  host.querySelector<T>(`[data-testid="${id}"]`);
async function render() {
  act(() => {
    root.render(<CleanupPanel />);
  });
  // the processing tools answer
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
const dtmClouds = () =>
  [...(q<HTMLSelectElement>('dtm-filter-layer')?.options ?? [])].map((o) => [
    o.value,
    o.disabled,
    o.textContent,
  ]);

beforeEach(() => {
  h.focus = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  qaStore.setState({ surfaces: [], busy: null, message: null, readOnly: false });
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  workspace.getState().closeProject();
});

describe('the DTM filter with a cloud in a local frame', () => {
  it('a cloud in a local frame is listed greyed with the reason', async () => {
    open([cloud('t', 'c2', 's-a'), cloud('a', 'c1')], { spaces: [tank] });
    await render();
    expect(dtmClouds()).toEqual([
      ['a', false, 'Scan a'],
      ['t', true, `Scan t (${LISTED})`],
    ]);
    // the cloud it can read is the one picked, and the filter can run
    expect(q<HTMLSelectElement>('dtm-filter-layer')?.value).toBe('a');
    expect(q<HTMLButtonElement>('dtm-filter-run')?.disabled).toBe(false);
    expect(q('dtm-filter-why')).toBeNull();
  });

  it('with only such clouds the filter is greyed with the reason', async () => {
    open([cloud('t', 'c2', 's-a')], { spaces: [tank] });
    await render();
    expect(dtmClouds()).toEqual([['t', true, `Scan t (${LISTED})`]]);
    expect(q<HTMLButtonElement>('dtm-filter-run')?.disabled).toBe(true);
    expect(q('dtm-filter-why')?.textContent).toBe(WHY);
  });

  it('a georeferenced project is unchanged', async () => {
    open([cloud('t', 'c2'), cloud('a', 'c1')]);
    await render();
    expect(dtmClouds()).toEqual([
      ['t', false, 'Scan t'],
      ['a', false, 'Scan a'],
    ]);
    expect(q<HTMLButtonElement>('dtm-filter-run')?.disabled).toBe(false);
    expect(q('dtm-filter-why')).toBeNull();
  });
});

describe('Prepare its surface for a survey whose cloud is in a local frame', () => {
  it('is greyed with the reason', async () => {
    h.focus = 'c2';
    open([cloud('t', 'c2', 's-a'), cloud('a', 'c1')], { spaces: [tank] });
    await render();
    const prepare = q<HTMLButtonElement>('cleanup-prepare');
    expect(prepare?.disabled).toBe(true);
    expect(q('cleanup-prepare-why')?.textContent).toBe(WHY);
  });

  it('a georeferenced project is unchanged', async () => {
    h.focus = 'c2';
    open([cloud('t', 'c2'), cloud('a', 'c1')]);
    await render();
    const prepare = q<HTMLButtonElement>('cleanup-prepare');
    expect(prepare?.disabled).toBe(false);
    expect(prepare?.textContent).toBe('Prepare its surface');
    expect(q('cleanup-prepare-why')?.textContent).toBe(
      'The survey in focus has no prepared surface.',
    );
  });
});
