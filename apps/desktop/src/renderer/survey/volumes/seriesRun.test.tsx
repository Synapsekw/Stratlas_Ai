// @vitest-environment jsdom
import type { HeightTiles, SurveyMeasurement } from '@aio/schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore, useStore } from 'zustand';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Shown {
  status: string;
  captures: { id: string; date: string }[];
  surfaces: HeightTiles[];
}
const compare = createStore<Shown>()(() => ({ status: 'ready', captures: [], surfaces: [] }));
/** Each run asked for, answered by hand. */
const runs: { id: string; done: () => void }[] = [];

vi.mock('@aio/annotate', () => ({ useAnnotateReadOnly: () => false }));
vi.mock('../compareStore', () => ({
  useCompare: (sel: (s: Shown) => unknown) => useStore(compare, sel),
  computeSeries: (id: string) =>
    new Promise<boolean>((resolve) => {
      runs.push({
        id,
        done: () => {
          resolve(true);
        },
      });
    }),
  hasCarried: () => false,
  neighboursKey: () => '',
}));
vi.mock('../useInventory', () => ({ setSeriesFailed: vi.fn() }));

const { useSeriesRun } = await import('./seriesRun');

const pile = (id: string) =>
  ({
    id,
    points: [],
    items: [{ id: 'a' }],
    createdAt: '2026-01-01',
  }) as unknown as SurveyMeasurement;
const surface = (id: string) =>
  ({
    id,
    capture: id,
    createdAt: '2026-01-01',
    source: { kind: 'kit-dsm' },
  }) as unknown as HeightTiles;

function Probe({ piles }: { piles: SurveyMeasurement[] }) {
  useSeriesRun(piles);
  return null;
}

let root: Root;
const render = async (piles: SurveyMeasurement[]) => {
  await act(async () => {
    root.render(<Probe piles={piles} />);
    await Promise.resolve();
  });
};
const put = async (patch: Partial<Shown>) => {
  await act(async () => {
    compare.setState(patch);
    await Promise.resolve();
  });
};
const answer = async (k: number) => {
  await act(async () => {
    runs[k]?.done();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
};
const asked = () => runs.map((r) => r.id);

beforeEach(() => {
  runs.length = 0;
  compare.setState({ status: 'ready', captures: [], surfaces: [] });
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
});

describe('useSeriesRun', () => {
  it('works the piles out when the survey dates arrive, and again when a surface or a date does', async () => {
    const piles = [pile('p')];
    await render(piles);
    expect(asked()).toEqual([]);
    await put({ captures: [{ id: 'c1', date: '2026-01-01' }] });
    expect(asked()).toEqual(['p']);
    await answer(0);
    await put({ surfaces: [surface('c1')] });
    expect(asked()).toEqual(['p', 'p']);
    await answer(1);
    await put({ captures: [{ id: 'c1', date: '2026-01-02' }] });
    expect(asked()).toEqual(['p', 'p', 'p']);
  });

  it('a run from before a surface was ready does not count for after it', async () => {
    const a = pile('a');
    const b = pile('b');
    await put({ captures: [{ id: 'c1', date: '2026-01-01' }] });
    await render([b]);
    expect(asked()).toEqual(['b']);
    // the surface is ready while b is still being worked out without it; a goes first now
    await render([a, b]);
    await put({ surfaces: [surface('c1')] });
    const before = runs.length;
    // the old run of b answers, then the list changes (a figure was stored)
    await answer(0);
    await render([{ ...a }, { ...b }]);
    for (let k = 0; k < 6; k++) await answer(k);
    for (let k = 6; k < 12; k++) await answer(k);
    expect(asked().slice(before)).toContain('b');
  });
});
