// @vitest-environment jsdom
// The custom base editor's Use ground here and Interpolate between, from the buttons and from a
// vertex row's right-click menu.
import {
  defaultSurveySettings,
  type BaseSpec,
  type ProjectManifest,
  type SurveyMeasurement,
} from '@aio/schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('./measureStore', () => ({
  useMeasure: (sel: (s: unknown) => unknown) => sel({ settings: defaultSurveySettings() }),
}));

const { workspace } = await import('@aio/workspace');
const { BaseEditor } = await import('./BaseEditor');

type Custom = Extract<BaseSpec, { kind: 'custom' }>;

const m = {
  id: 'm1',
  family: 'polygon',
  tool: 'volume',
  label: 'P1',
  points: [
    [0, 0, 10],
    [3, 0, 50],
    [6, 0, 50],
    [6, 6, 12],
    [0, 6, 10],
  ],
  items: [],
  results: [],
  scope: { kind: 'site' },
  createdAt: '2026-10-25T00:00:00Z',
} as unknown as SurveyMeasurement;

const base: Custom = {
  kind: 'custom',
  vertices: m.points.map((p) => ({ e: p[0], n: p[1], z: p[2] })),
};

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function mount(onChange: (b: BaseSpec) => void, of = m, value = base) {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<BaseEditor m={of} base={value} disabled={false} onChange={onChange} />);
  });
  return host;
}

const vertexButton = (k: number) => {
  const b = document.querySelector<HTMLButtonElement>(`[aria-label="Select vertex ${String(k)}"]`);
  if (!b) throw new Error(`no vertex ${String(k)}`);
  return b;
};

describe('the custom base editor', () => {
  it('interpolates a selected run between its neighbours from the button', () => {
    const onChange = vi.fn();
    mount(onChange);
    const interpolate = document.querySelector<HTMLButtonElement>(
      '[data-testid="survey-base-interpolate"]',
    );
    expect(interpolate?.getAttribute('aria-disabled')).toBe('true');
    act(() => {
      vertexButton(2).click();
    });
    act(() => {
      vertexButton(3).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    });
    expect(interpolate?.getAttribute('aria-disabled')).toBeNull();
    act(() => {
      interpolate?.click();
    });
    const next = onChange.mock.calls[0]?.[0] as Custom;
    // vertex 1 (z 10) to vertex 4 (z 12), 12 m along the edge: 3 m and 6 m in
    expect(next.vertices[1]?.z).toBeCloseTo(10.5, 9);
    expect(next.vertices[2]?.z).toBeCloseTo(11, 9);
  });

  it("offers Use ground here and Interpolate between on a row's right-click", () => {
    const onChange = vi.fn();
    mount(onChange);
    const row = vertexButton(2).closest('tr');
    act(() => {
      row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    const menu = document.querySelector('[data-testid="survey-base-menu"]');
    const items = [...(menu?.querySelectorAll('[role="menuitem"]') ?? [])];
    expect(items.map((i) => i.textContent)).toEqual(['Use ground here', 'Interpolate between']);
    // the right-clicked vertex alone is one run with a vertex either side
    expect(items[1]?.getAttribute('aria-disabled')).toBeNull();
    act(() => {
      (items[0] as HTMLButtonElement).click();
    });
    const next = onChange.mock.calls[0]?.[0] as Custom;
    expect(next.vertices[1]).toEqual({ e: 3, n: 0, offsetM: 0 });
    expect(next.vertices[0]).toEqual(base.vertices[0]);
  });
});

describe('the custom base editor on a lined-up date', () => {
  // June is lined up 2 m east and 1 m south: the polygon and its base are saved before that move
  const manifest = {
    schema: 'aio.project/1',
    id: 'p1',
    name: 'Dated',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: [
      {
        id: 'jun',
        label: 'June',
        date: '2026-06-01',
        lineUp: { eastM: 2, northM: -1, with: 'jan', at: '2026-10-16T08:00:00Z' },
      },
    ],
    layers: [],
    severityModels: [],
    classCatalogues: [],
  } as unknown as ProjectManifest;
  const jun: SurveyMeasurement = { ...m, scope: { kind: 'survey', capture: 'jun' } };
  const cells = (row: number) =>
    [
      ...(document
        .querySelectorAll('[data-testid="survey-base-row"]')
        [row]?.querySelectorAll('td.mono') ?? []),
    ].map((td) => Number(td.textContent));

  beforeEach(() => {
    workspace.getState().openProject({ id: 'p1', root: 'E:/t', manifest });
  });
  afterEach(() => {
    workspace.getState().closeProject();
  });

  it('shows the vertices where the polygon is drawn', () => {
    mount(vi.fn(), jun);
    // N, then E (the default order)
    expect(cells(1)).toEqual([-1, 5]);
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = '';
    // a site-wide measurement is drawn where it is saved
    mount(vi.fn());
    expect(cells(1)).toEqual([0, 3]);
  });

  it('saves edited and seeded vertices as the polygon is saved, without the line-up', () => {
    const onChange = vi.fn();
    mount(onChange, jun, { ...base, vertices: base.vertices.slice(0, 3) });
    act(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="survey-base-ground"]')?.click();
    });
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ vertices: [{}, { e: 3, n: 0 }, {}] });
    const seed = [...document.querySelectorAll('button')].find((b) =>
      b.textContent.includes("Use the polygon's vertices"),
    );
    act(() => {
      seed?.click();
    });
    const seeded = onChange.mock.lastCall?.[0] as Custom;
    expect(seeded.vertices.map((v) => [v.e, v.n])).toEqual(m.points.map((p) => [p[0], p[1]]));
  });
});
