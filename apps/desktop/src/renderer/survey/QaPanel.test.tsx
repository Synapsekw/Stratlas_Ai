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
    useCall: () => null,
    bridge: { call: () => Promise.resolve({ ok: false, error: 'unexpected' }) },
  };
});
vi.mock('./qaHelpers', () => ({
  useFocusCapture: () => h.focus,
  editFrom: () => null,
  ringOf: () => [],
}));
vi.mock('./SurveyPicker', () => ({ SurveyPicker: () => null }));

const { QaSide } = await import('./Qa');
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
const render = () => {
  act(() => {
    root.render(<QaSide />);
  });
};
const surveys = () =>
  [...(q<HTMLSelectElement>('qa-capture')?.options ?? [])].map((o) => [
    o.value,
    o.disabled,
    o.textContent,
  ]);
/** "None (compare to the previous survey only)": the check needs no checkpoint file. */
const withoutCheckpoints = () => {
  act(() => {
    host.querySelectorAll<HTMLInputElement>('.qa-mode input[type="radio"]')[2]?.click();
  });
};

beforeEach(() => {
  h.focus = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  qaStore.setState({ panel: 'qa', qa: {}, busy: null, message: null, readOnly: false });
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  qaStore.setState({ panel: null });
  workspace.getState().closeProject();
});

describe('Check against points with a survey in a local frame', () => {
  it('a survey whose only cloud is in a local frame is listed greyed with the reason', () => {
    h.focus = 'c1';
    open([cloud('a', 'c1'), cloud('t', 'c2', 's-a')], { spaces: [tank] });
    render();
    expect(surveys()).toEqual([
      ['c1', false, 'Day 1'],
      ['c2', true, `Day 2 (${LISTED})`],
    ]);
    withoutCheckpoints();
    // the survey on the map can be checked
    expect(q<HTMLButtonElement>('qa-run')?.disabled).toBe(false);
    expect(q('qa-run-why')).toBeNull();
  });

  it('greys the check with the reason while such a survey is the one in focus', () => {
    h.focus = 'c2';
    open([cloud('a', 'c1'), cloud('t', 'c2', 's-a')], { spaces: [tank] });
    render();
    withoutCheckpoints();
    const run = q<HTMLButtonElement>('qa-run');
    expect(run?.disabled).toBe(true);
    expect(q('qa-run-why')?.textContent).toBe(WHY);
  });

  it('a georeferenced project is unchanged', () => {
    h.focus = 'c2';
    open([cloud('a', 'c1'), cloud('t', 'c2')]);
    render();
    expect(surveys()).toEqual([
      ['c1', false, 'Day 1'],
      ['c2', false, 'Day 2'],
    ]);
    withoutCheckpoints();
    const run = q<HTMLButtonElement>('qa-run');
    expect(run?.disabled).toBe(false);
    expect(q('qa-run-why')).toBeNull();
  });
});
