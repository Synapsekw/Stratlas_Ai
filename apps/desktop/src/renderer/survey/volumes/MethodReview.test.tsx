// @vitest-environment jsdom
import { defaultSurveySettings, type ComparisonResult, type SurveyMeasurement } from '@aio/schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const s = vi.hoisted(() => ({
  settings: undefined as Record<string, unknown> | undefined,
  readOnly: false,
  stale: new Set<string>(),
  replaced: vi.fn<(next: unknown[], opts?: unknown) => number>(() => 7),
  note: vi.fn(),
}));
vi.mock('../compareStore', () => {
  const state = {
    current: {},
    seriesCurrent: {},
    captures: [
      { id: 'c1', date: '2020-12-31', label: 'First' },
      { id: 'c2', date: '2021-01-10', label: 'Second' },
    ],
  };
  return {
    compareStore: { getState: () => state },
    useCompare: (sel: (x: unknown) => unknown) => sel(state),
    isStale: (_s: unknown, m: { id: string }) => s.stale.has(m.id),
    seriesStale: (m: { id: string }) => s.stale.has(m.id),
  };
});
vi.mock('../measureStore', () => ({
  useMeasure: (sel: (x: unknown) => unknown) => sel({ settings: s.settings, readOnly: s.readOnly }),
  replaceMeasurements: s.replaced,
  setMeasureNote: s.note,
}));
vi.mock('../../author', () => ({ authorName: () => 'A. Surveyor' }));
vi.mock('@aio/annotate', () => ({ useAnnotateReadOnly: () => false }));
vi.mock('../card/CardActions', () => ({ CardActions: () => null, CardMenu: () => null }));
vi.mock('../../shell', () => ({ useShell: () => null }));

const { MethodReview } = await import('./MethodReview');

const T = '2026-12-05T00:00:00.000Z';
const result = (net: number, capture: string, over: Partial<ComparisonResult> = {}) =>
  ({
    item: 'a',
    status: 'ok',
    cutM3: 0,
    fillM3: net,
    netM3: net,
    totalM3: net,
    areaM2: 100,
    areaCutM2: 0,
    areaFillM2: 100,
    areaUnchangedM2: 0,
    uncoveredM2: 0,
    fromLabel: 'Triangulated toe',
    toLabel: capture,
    toCapture: capture,
    deadbandM: 0,
    usedDeadband: false,
    cellM: 0.05,
    engine: 'ts',
    fingerprint: `sha256:${capture}`,
    computedAt: T,
    ...over,
  }) as ComparisonResult;
const pile = (id: string, over: Partial<SurveyMeasurement> = {}): SurveyMeasurement => ({
  id,
  family: 'polygon',
  tool: 'volume',
  label: `Pile ${id}`,
  scope: { kind: 'site' },
  points: [
    [0, 0, 0],
    [10, 0, 0],
    [10, 10, 0],
  ],
  items: [{ id: 'a', from: { kind: 'smart' }, to: { kind: 'current' }, useDeadband: false }],
  results: [],
  createdAt: T,
  ...over,
});
/** Moved by the app: 150 to 148 on the first date, 200 to 190 on the second. */
const moved = (id: string, over: Partial<SurveyMeasurement> = {}) =>
  pile(id, {
    results: [result(190, 'c2')],
    series: [result(148, 'c1')],
    methodReview: {
      from: 'kit',
      changedAt: T,
      rows: [
        { item: 'a', capture: 'c1', netM3: 150, base: 'tin', cellM: 0.1 },
        { item: 'a', capture: 'c2', netM3: 200, base: 'tin', cellM: 0.1 },
      ],
    },
    ...over,
  });

let host: HTMLDivElement;
let root: Root;
const onPile = vi.fn();
const render = (piles: SurveyMeasurement[]) => {
  act(() => {
    root.render(<MethodReview piles={piles} onPile={onPile} />);
  });
};
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const click = (el: HTMLElement | undefined) => {
  act(() => {
    el?.click();
  });
};

beforeEach(() => {
  s.settings = defaultSurveySettings();
  s.readOnly = false;
  s.stale.clear();
  s.replaced.mockClear();
  s.note.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
});

describe('MethodReview', () => {
  it('is not there without a moved pile, or once every one is accepted', () => {
    const done = moved('b');
    if (done.methodReview) done.methodReview.acceptedAt = T;
    render([pile('a', { results: [result(1, 'c2')] }), done]);
    expect(host.innerHTML).toBe('');
  });

  it('says how many, and opens to the old and new figure, difference, date, method and grid', () => {
    render([moved('a', { series: [] }), pile('x')]);
    expect(host.textContent).toContain('1 pile moved to the current calculation');
    expect(all('volumes-method-pile')).toHaveLength(0);
    const button = all('volumes-method-review')[0];
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    click(button);
    const rows = [...host.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.children].map((c) => c.textContent),
    );
    // newest first; a date with no new figure yet says so, never zero
    expect(rows[0]?.slice(1)).toEqual(['200.0', '190.0', '−10.0 −5.0%']);
    expect(rows[1]?.slice(1)).toEqual(['150.0', 'Not computed yet']);
    const how = all('volumes-method-pile')[0]?.textContent ?? '';
    expect(how).toMatch(/Old: Smooth toe surface, 0\.10+ m grid/);
    expect(how).toMatch(/New: Toe surface, 0\.05\d* m grid/);
    expect(how).toContain('5 Dec 2026');
  });

  it('accepts one pile, or all that have a new figure, as an edit with Undo', () => {
    // one of its dates is not worked out yet
    const none = moved('c', { series: [] });
    render([moved('a'), moved('b'), none]);
    click(all('volumes-method-review')[0]);
    click(all('volumes-method-accept')[0]);
    const [first, opts] = s.replaced.mock.calls[0] as [SurveyMeasurement[], unknown];
    expect(first.map((m) => m.id)).toEqual(['a']);
    expect(first[0]?.methodReview?.acceptedBy).toBe('A. Surveyor');
    expect(opts).toEqual({ undoable: true });
    expect(s.note).toHaveBeenCalledWith(expect.objectContaining({ undo: true }));
    // the pile without a new figure cannot be accepted, and Accept all leaves it
    click(all('volumes-method-accept')[2]);
    expect(s.replaced).toHaveBeenCalledTimes(1);
    expect(all('volumes-method-accept-all')[0]?.textContent).toContain('Accept all 2');
    click(all('volumes-method-accept-all')[0]);
    const [both] = s.replaced.mock.calls[1] as [SurveyMeasurement[]];
    expect(both.map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('an old figure whose date is not known stands without a comparison, and can be accepted', () => {
    const was = { netM3: 60, totalM3: 60, label: 'kit, Triangulated' };
    render([
      pile('a', {
        results: [result(190, 'c2')],
        previousResults: [{ ...was, replacedAt: '2026-10-01T00:00:00.000Z' }],
      }),
    ]);
    click(all('volumes-method-review')[0]);
    expect(host.querySelector('tbody')?.textContent).toBe('Date not known60.0Not compared');
    click(all('volumes-method-accept')[0]);
    expect(s.replaced).toHaveBeenCalledTimes(1);
  });

  it('a pile measured against one fixed survey needs no figure on its other dates', () => {
    render([
      moved('a', {
        items: [
          {
            id: 'a',
            from: { kind: 'smart' },
            to: { kind: 'survey', surface: 's2' },
            useDeadband: false,
          },
        ],
        series: [],
      }),
    ]);
    click(all('volumes-method-review')[0]);
    click(all('volumes-method-accept')[0]);
    expect(s.replaced).toHaveBeenCalledTimes(1);
  });

  it('shows no stale figure as the new one', () => {
    s.stale.add('a');
    render([moved('a')]);
    click(all('volumes-method-review')[0]);
    expect(host.querySelector('tbody')?.textContent).toContain('Stale, recompute');
    expect(host.querySelector('tbody')?.textContent).not.toContain('190');
  });

  it('a read-only project shows the list and offers no Accept', () => {
    s.readOnly = true;
    render([moved('a'), moved('b')]);
    click(all('volumes-method-review')[0]);
    expect(all('volumes-method-pile')).toHaveLength(2);
    expect(all('volumes-method-accept')).toHaveLength(0);
    expect(all('volumes-method-accept-all')).toHaveLength(0);
  });
});
