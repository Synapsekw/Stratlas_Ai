// @vitest-environment jsdom
import { ChangeSet, type AioBridge } from '@aio/schema';
import { collabStore, resetCollabStore } from '@aio/collab/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChangePanel, type ChangePanelProps } from './ChangePanel';
import { registerChangeProducer } from './producers';
import { changeStore } from './store';
import { SITE } from './testing';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
  delete (globalThis as { aio?: AioBridge }).aio;
  workspace.getState().closeProject();
  resetCollabStore();
  changeStore.setState({
    projectId: null,
    sets: {},
    summaries: [],
    misaligned: null,
    pair: null,
    area: null,
  });
});

const set = (lineUp?: object) =>
  ChangeSet.parse({
    schema: 'aio.change/1',
    id: 'd1-d2-issues',
    from: 'd1',
    to: 'd2',
    producer: 'issues',
    createdAt: '2026-10-06T08:00:00Z',
    items: [{ kind: 'issue', id: 'issue:F01', verdict: 'new', at: [1, 2, 3] }],
    ...(lineUp ? { lineUp } : {}),
  });

async function render(props: Partial<ChangePanelProps> = {}) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <ChangePanel
        captures={SITE.captures.map((c) => ({ id: c.id, label: c.label }))}
        defaultPair={{ from: 'd1', to: 'd2' }}
        context={() => null}
        actions={{
          confirm: () => Promise.resolve(null),
          closeResolved: () => Promise.resolve(null),
          makeIssue: () => Promise.resolve(null),
          openIssue: () => undefined,
          canMakeIssue: () => false,
          issueCode: () => null,
          author: () => 'me',
        }}
        {...props}
      />,
    );
    await Promise.resolve();
  });
  return host;
}

function open(lined: boolean) {
  workspace.getState().openProject(
    {
      id: 'p',
      root: 'E:/x',
      manifest: {
        ...SITE,
        captures: SITE.captures.map((c) =>
          c.id === 'd2' && lined
            ? { ...c, lineUp: { eastM: 2, northM: 0, with: 'd1', at: '2026-10-10T00:00:00.000Z' } }
            : c,
        ),
      },
    },
    [],
  );
}

it('explains reopened evidence and exposes the previous decision, note and issue separately', async () => {
  open(false);
  const before = {
    kind: 'region',
    id: 'region:0001',
    verdict: 'changed',
    outlineLocal: [
      [0, 0, 0],
      [2, 0, 0],
      [0, 0, 2],
    ],
    review: {
      status: 'dismissed',
      by: 'reviewer',
      at: '2026-10-06T09:00:00Z',
      note: 'Earlier shadow',
      issueId: 'old-issue',
    },
    aiLabel: { kind: 'vehicle', what: 'Earlier truck', at: '2026-10-06T09:00:00Z' },
  };
  const changed = ChangeSet.parse({
    ...set(),
    producer: 'change.raster',
    items: [
      {
        ...before,
        review: undefined,
        aiLabel: undefined,
        previousEvidence: { reason: 'changed', at: '2026-10-07T09:00:00Z', item: before },
      },
    ],
  });
  const openIssue = vi.fn();
  changeStore.setState({ projectId: 'p', sets: { [changed.id]: changed }, readOnly: false });
  await render({
    actions: {
      confirm: () => Promise.resolve(null),
      closeResolved: () => Promise.resolve(null),
      makeIssue: () => Promise.resolve(null),
      openIssue,
      canMakeIssue: () => false,
      issueCode: () => null,
      author: () => 'me',
    },
  });
  act(() => {
    changeStore.getState().select({ setId: changed.id, itemId: 'region:0001' });
  });
  expect(q('change-row')?.getAttribute('data-status')).toBe('open');
  expect(q('change-previous-evidence')?.textContent).toContain('Evidence changed');
  expect(q('change-previous-evidence')?.textContent).toContain('Earlier shadow');
  expect(q('change-previous-evidence')?.textContent).toContain('Earlier truck');
  expect(q('change-ai-label')).toBeNull();
  act(() => {
    (q('change-previous-issue') as HTMLButtonElement).click();
  });
  expect(openIssue).toHaveBeenCalledWith('old-issue');
});

const q = (id: string) => host?.querySelector(`[data-testid="${id}"]`) ?? null;

it('shows previous comments read-only without migrating the old assignment or thread controls', async () => {
  open(false);
  const id = `region:g1-${'a'.repeat(24)}`;
  const changed = ChangeSet.parse({
    ...set(),
    producer: 'change.raster',
    items: [
      {
        kind: 'region',
        id,
        verdict: 'changed',
        previousDiscussionId: 'region:0001',
      },
    ],
  });
  const target = { kind: 'change-item' as const, id: 'region:0001', in: changed.id };
  const actor = `a_${'r'.repeat(26)}`;
  const at = `1790000000000.0000.d_${'a'.repeat(52)}`;
  collabStore.setState({
    projectId: 'p',
    loaded: true,
    me: { actor, name: 'Rana Example', initials: 'RE', role: 'owner' },
    state: {
      comments: [
        {
          id: 'c_aaaaaaaaaaaaaaaa',
          target,
          author: actor,
          text: 'Earlier discussion survives',
          visibility: 'team',
          mentions: [],
          createdAt: at,
          versions: 1,
          deleted: false,
        },
      ],
      assignments: [{ target, assignee: actor, by: actor, at }],
      approvals: [],
      policy: null,
    },
  });
  changeStore.setState({ projectId: 'p', sets: { [changed.id]: changed }, readOnly: false });
  await render();
  act(() => {
    changeStore.getState().select({ setId: changed.id, itemId: id });
  });
  const previous = q('change-previous-discussion');
  expect(previous?.textContent).toContain('Previous discussion');
  expect(previous?.textContent).toContain('Earlier discussion survives');
  expect(previous?.querySelector('[data-testid="comment-composer"]')).toBeNull();
  expect(previous?.querySelector('[data-testid="assign-menu"]')).toBeNull();
  expect(previous?.querySelector('button, textarea, [role="tablist"]')).toBeNull();
  const current = q('change-collab');
  expect(current?.textContent).not.toContain('Earlier discussion survives');
  expect(current?.querySelector('[data-testid="assignee"]')).toBeNull();
  expect(collabStore.getState().state.assignments).toEqual([
    { target, assignee: actor, by: actor, at },
  ]);
});

describe('the Changes panel and a line-up', () => {
  it('shows the gap and Line up dates when a run was refused', async () => {
    open(false);
    changeStore.setState({
      misaligned: { from: 'd1', to: 'd2', shiftM: 2.014, producer: 'imagery' },
    });
    const onLineUp = vi.fn();
    await render({ onLineUp });
    expect(q('chg-misaligned')?.textContent).toContain('These dates are 2.01 m apart.');
    await act(async () => {
      (q('chg-lineup') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(onLineUp).toHaveBeenCalledWith('d1', 'd2');
  });

  it('shows no refusal for another pair', async () => {
    open(false);
    changeStore.setState({
      misaligned: { from: 'd2', to: 'd3', shiftM: 2, producer: 'imagery' },
    });
    await render({ onLineUp: vi.fn() });
    expect(q('chg-misaligned')).toBeNull();
  });

  it('offers Run again on a stale set', async () => {
    open(true);
    changeStore.setState({ projectId: 'p', sets: { 'd1-d2-issues': set() } });
    const onRerun = vi.fn();
    await render({ onRerun });
    expect(q('chg-stale')?.textContent).toContain('Out of date');
    await act(async () => {
      (q('chg-rerun') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(onRerun).toHaveBeenCalledWith('issues', expect.objectContaining({ id: 'd1-d2-issues' }));
  });

  it('shows the error of a Run again that fails', async () => {
    open(true);
    changeStore.setState({ projectId: 'p', sets: { 'd1-d2-issues': set() } });
    await render({ onRerun: () => Promise.resolve('No pack.') });
    await act(async () => {
      (q('chg-rerun') as HTMLButtonElement).click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(q('change-notice')?.textContent).toBe('No pack.');
  });

  it('shows nothing stale for a set computed after the line-up', async () => {
    open(true);
    changeStore.setState({
      projectId: 'p',
      sets: { 'd1-d2-issues': set({ to: { eastM: 2, northM: 0 } }) },
    });
    await render({ onRerun: vi.fn() });
    expect(q('chg-stale')).toBeNull();
    expect(q('chg-rerun')).toBeNull();
  });

  const surfaceSet = (stats: Record<string, number>) =>
    ChangeSet.parse({ ...set(), id: 'd1-d2-surface', producer: 'change.surface', stats });
  const openSurface = (stats: Record<string, number>) => {
    open(false);
    changeStore.setState({ projectId: 'p', sets: { 'd1-d2-surface': surfaceSet(stats) } });
  };

  it('warns about volumes from before the height check, and offers Run again', async () => {
    openSurface({ siteCutM3: 47_916, verticalOffsetM: 0.039 });
    const onRerun = vi.fn();
    await render({ onRerun });
    expect(q('chg-heights')?.textContent).toContain('may be wrong');
    await act(async () => {
      (q('chg-heights-rerun') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(onRerun).toHaveBeenCalledWith(
      'change.surface',
      expect.objectContaining({ id: 'd1-d2-surface' }),
    );
  });

  it('says when the heights of two dates could not be checked, and nothing when they agree', async () => {
    openSurface({ heightsChecked: 0 });
    await render({ onRerun: vi.fn() });
    expect(q('chg-heights')?.textContent).toContain('Too little ground');
    expect(q('chg-heights-rerun')).toBeNull();
    openSurface({ heightsChecked: 1 });
    await render({ onRerun: vi.fn() });
    expect(q('chg-heights')).toBeNull();
  });

  const areaSet = (volumesMissing?: object) =>
    ChangeSet.parse({
      ...set(),
      id: 'd1-d2-raster-area-a',
      producer: 'change.raster',
      scope: { id: 'a', name: 'Area A' },
      items: [{ kind: 'region', id: 'region:1', verdict: 'added', label: 'Area item' }],
      ...(volumesMissing ? { volumesMissing } : {}),
    });

  it("shows the area picker and only the chosen area's rows", async () => {
    open(false);
    changeStore.setState({
      projectId: 'p',
      sets: { 'd1-d2-issues': set(), 'd1-d2-raster-area-a': areaSet() },
    });
    await render();
    const rows = () => host?.querySelectorAll('[data-testid="change-row"]') ?? [];
    expect(rows().length).toBe(1);
    const pick = q('change-area') as HTMLSelectElement;
    expect([...pick.options].map((o) => o.textContent)).toEqual(['Whole map', 'Area A']);
    await act(async () => {
      pick.value = 'a';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(rows().length).toBe(1);
    expect(rows()[0]?.textContent).toContain('Area item');
  });

  it('offers no area picker without areas', async () => {
    open(false);
    changeStore.setState({ projectId: 'p', sets: { 'd1-d2-issues': set() } });
    await render();
    expect(q('change-area')).toBeNull();
  });

  it('shows why volumes are missing for an area', async () => {
    open(false);
    const why = { reason: 'No elevation model.', at: '2026-10-19T08:00:00Z' };
    changeStore.setState({
      projectId: 'p',
      sets: { 'd1-d2-raster-area-a': areaSet(why) },
      pair: { from: 'd1', to: 'd2' },
      area: 'a',
    });
    await render();
    expect(q('change-area-volumes-missing')?.textContent).toBe(
      'No volumes for this area: No elevation model.',
    );
  });

  it('keeps a fresh area that has no sets yet', async () => {
    open(false);
    changeStore.setState({
      projectId: 'p',
      sets: { 'd1-d2-issues': set() },
      pair: { from: 'd1', to: 'd2' },
      area: 'fresh',
    });
    await render();
    expect(changeStore.getState().area).toBe('fresh');
  });

  it('falls back to the whole map when a seen area loses its sets', async () => {
    open(false);
    changeStore.setState({
      projectId: 'p',
      sets: { 'd1-d2-issues': set(), 'd1-d2-raster-area-a': areaSet() },
      pair: { from: 'd1', to: 'd2' },
      area: 'a',
    });
    await render();
    expect(changeStore.getState().area).toBe('a');
    await act(async () => {
      changeStore.setState({ sets: { 'd1-d2-issues': set() } });
      await Promise.resolve();
    });
    expect(changeStore.getState().area).toBeNull();
    expect(host?.querySelectorAll('[data-testid="change-row"]').length).toBe(1);
  });

  it('shows no volumes note on the whole map', async () => {
    open(false);
    const why = { reason: 'No elevation model.', at: '2026-10-19T08:00:00Z' };
    changeStore.setState({
      projectId: 'p',
      sets: { 'd1-d2-raster': { ...areaSet(why), id: 'd1-d2-raster', scope: undefined } },
      pair: { from: 'd1', to: 'd2' },
    });
    await render();
    expect(q('change-area-volumes-missing')).toBeNull();
  });

  it('offers no whole-map runs while an area is shown', async () => {
    open(false);
    const off = registerChangeProducer({
      id: 'raster',
      label: 'Run imagery change',
      kinds: ['region'],
      available: () => true,
      run: () => Promise.resolve({ ok: true }),
    });
    try {
      changeStore.setState({
        projectId: 'p',
        sets: { 'd1-d2-raster-area-a': areaSet() },
        pair: { from: 'd1', to: 'd2' },
        area: 'a',
      });
      await render({ context: () => ({}) as never });
      const why = 'Choose "Whole map" to run for the whole map.';
      const run = q('change-run') as HTMLButtonElement;
      const more = q('change-run-more') as HTMLButtonElement;
      expect(run.disabled).toBe(true);
      expect(run.title).toBe(why);
      expect(more.disabled).toBe(true);
      expect(more.title).toBe(why);
      await act(async () => {
        changeStore.getState().setArea(null);
        await Promise.resolve();
      });
      expect((q('change-run') as HTMLButtonElement).disabled).toBe(false);
      expect((q('change-run-more') as HTMLButtonElement).disabled).toBe(false);
    } finally {
      off();
    }
  });

  it('Find changes is one button; the other comparisons sit in its menu, greyed with why', async () => {
    open(false);
    const ran: string[] = [];
    const offs = [
      registerChangeProducer({
        id: 'raster',
        label: 'Run imagery change',
        menuLabel: 'Imagery',
        kinds: ['region'],
        available: () => true,
        run: () => {
          ran.push('raster');
          return Promise.resolve({ ok: true });
        },
      }),
      registerChangeProducer({
        id: 'surface',
        label: 'Run surface change',
        menuLabel: 'Surface',
        kinds: ['region'],
        available: () => 'needs a DSM on each date',
        run: () => Promise.resolve({ ok: true }),
      }),
    ];
    try {
      changeStore.setState({ projectId: 'p', sets: {}, pair: { from: 'd1', to: 'd2' } });
      await render({ context: () => ({}) as never });
      // the menu sits on the floating layer, outside the panel
      const inBody = (id: string) =>
        document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      // no row of equal buttons: the producers are not drawn until the menu opens
      expect(q('change-producer-raster')).toBeNull();
      await act(async () => {
        (q('change-run-more') as HTMLButtonElement | null)?.click();
        await Promise.resolve();
      });
      expect(q('change-run-more')?.getAttribute('aria-expanded')).toBe('true');
      const items = [
        ...document.querySelectorAll('[data-testid="change-run-menu"] [role="menuitem"]'),
      ];
      // the label of each (a greyed one carries its reason on a line of its own)
      expect(
        items.map(
          (i) => (i.querySelector('.menu-name') ?? i.querySelector('.row-label'))?.textContent,
        ),
      ).toEqual(['Imagery', 'Surface']);
      const surface = inBody('change-producer-surface');
      expect(surface?.getAttribute('aria-disabled')).toBe('true');
      expect(surface?.getAttribute('aria-description')).toBe(
        'Not available for these dates: needs a DSM on each date',
      );
      // the reason is on screen too, a muted line under the label, as the other greyed tools say it
      expect(surface?.querySelector('.menu-note')?.textContent).toBe(
        'Not available for these dates: needs a DSM on each date',
      );
      expect(surface?.hasAttribute('title')).toBe(false);
      expect(inBody('change-producer-raster')?.querySelector('.menu-note')).toBeNull();
      await act(async () => {
        surface?.click();
        inBody('change-producer-raster')?.click();
        await Promise.resolve();
      });
      expect(ran).toEqual(['raster']);
      expect(inBody('change-run-menu')).toBeNull();
    } finally {
      for (const off of offs) off();
    }
  });

  it('keeps the picker for a chosen area that has no sets', async () => {
    open(false);
    changeStore.setState({
      projectId: 'p',
      sets: { 'd1-d2-issues': set() },
      pair: { from: 'd1', to: 'd2' },
      area: 'fresh',
    });
    await render();
    const pick = q('change-area') as HTMLSelectElement;
    expect(pick.value).toBe('fresh');
    expect([...pick.options].map((o) => o.textContent)).toEqual([
      'Whole map',
      'This area (no results yet)',
    ]);
    await act(async () => {
      pick.value = '';
      pick.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(changeStore.getState().area).toBeNull();
  });

  it("shows an area's refusal only on that area", async () => {
    open(false);
    changeStore.setState({
      projectId: 'p',
      sets: { 'd1-d2-raster-area-a': areaSet() },
      pair: { from: 'd1', to: 'd2' },
      misaligned: {
        from: 'd1',
        to: 'd2',
        shiftM: 2,
        producer: 'raster',
        params: { scope: { id: 'a', name: 'Area A' } },
      },
    });
    await render({ onLineUp: vi.fn() });
    expect(q('chg-misaligned')).toBeNull();
    await act(async () => {
      changeStore.getState().setArea('a');
      await Promise.resolve();
    });
    expect(q('chg-misaligned')).not.toBeNull();
  });
});

describe('the Changes panel and an AI label', () => {
  const labelled = () =>
    ChangeSet.parse({
      schema: 'aio.change/1',
      id: 'd1-d2-raster',
      from: 'd1',
      to: 'd2',
      producer: 'change.raster',
      createdAt: '2026-10-06T08:00:00Z',
      items: [
        {
          kind: 'region',
          id: 'region:1',
          verdict: 'changed',
          label: 'Changed area of 40 m²',
          aiLabel: { kind: 'vehicle', what: 'a tipper truck', at: '2026-11-11T08:00:00Z' },
        },
      ],
    });

  it("shows a region's AI label on its row and the app's tools when it is picked", async () => {
    open(false);
    changeStore.setState({ projectId: 'p', sets: { 'd1-d2-raster': labelled() } });
    const itemTools = vi.fn(() => <button data-testid="tool">Label</button>);
    await render({ itemTools });
    const chip = q('change-ai-label');
    expect(chip?.textContent).toBe('AI: Vehicle');
    expect(q('tool')).toBeNull();
    await act(async () => {
      (q('change-row') as HTMLElement).click();
      await Promise.resolve();
    });
    expect(q('tool')).not.toBeNull();
    expect(itemTools).toHaveBeenCalledWith(expect.objectContaining({ setId: 'd1-d2-raster' }));
  });
});
