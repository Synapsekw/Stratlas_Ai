// @vitest-environment jsdom
import { setIssueView } from '@aio/annotate';
import { Issue, ProjectManifest } from '@aio/schema';
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { setActiveSpace } from '../spaces/activeSpace';
import { IssuesScreen } from './Issues';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => undefined;
globalThis.ResizeObserver = class {
  observe = noop;
  unobserve = noop;
  disconnect = noop;
};
Element.prototype.scrollTo = noop;

const photos = (id: string, space?: string) => ({
  kind: 'photos' as const,
  id,
  name: id,
  items: [],
  ...(space ? { space } : {}),
});
const base = {
  schema: 'aio.project/1' as const,
  id: 'p1',
  name: 'Tank survey',
  crs: { epsg: 32640 },
  origin: [10, 20, 30] as [number, number, number],
  captures: [],
  severityModels: [],
  classCatalogues: [],
};
const space = (id: string) => ({
  id,
  name: id,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
});
const issue = (id: string, layer: string): Issue =>
  Issue.parse({
    id,
    code: 'F01',
    classId: 'c',
    severityModelId: 'm',
    severity: 'uncertain',
    status: 'draft',
    title: id,
    note: '',
    author: 'a',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z',
    sightings: [{ on: 'mesh', layer, geom: { type: 'spoint', p: [0, 0, 0], n: [0, 1, 0] } }],
    source: 'human',
  });

let root: Root | undefined;
const rows = () =>
  [...document.querySelectorAll('.ann-row')].map((row) => row.getAttribute('data-id'));
const card = () => document.querySelector('[data-testid="issue-card"]')?.getAttribute('data-issue');
const click = (selector: string) => {
  const item = document.querySelector<HTMLElement>(selector);
  if (!item) throw new Error(`Missing ${selector}`);
  act(() => {
    item.click();
  });
};
const render = (m: ProjectManifest, issues: Issue[]) => {
  act(() => {
    workspace.getState().openProject({ id: 'p1', root: 'r', manifest: m }, issues);
  });
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => {
    root?.render(<IssuesScreen />);
  });
};
afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = undefined;
  document.body.innerHTML = '';
  workspace.getState().closeProject();
});

describe('Issues screen and spaces', () => {
  it('with one space the filter lets every issue through', () => {
    // one listed space holding every layer: an issue on a layer that is gone falls to `main`,
    // which is not a space here, yet the list must still show it
    render(
      ProjectManifest.parse({
        ...base,
        layers: [photos('la', 's-a')],
        spaces: [space('s-a')],
      }),
      [issue('i1', 'la'), issue('i2', 'gone')],
    );
    expect(rows()).toEqual(['i1', 'i2']);
  });

  it('with two spaces the filter keeps the active space only', () => {
    render(
      ProjectManifest.parse({
        ...base,
        layers: [photos('lm'), photos('la', 's-a')],
        spaces: [space('s-a')],
      }),
      [issue('i-main', 'lm'), issue('i-in', 'la'), issue('i-none', 'gone')],
    );
    act(() => {
      setActiveSpace('p1', 's-a');
    });
    expect(rows()).toEqual(['i-in']);
    act(() => {
      setActiveSpace('p1', 'main');
    });
    expect(rows()).toEqual(['i-main', 'i-none']);
  });

  it('steps only through expanded rows in register order and hides a filtered or off-space card', () => {
    setActiveSpace('p1', 's-a');
    render(
      ProjectManifest.parse({
        ...base,
        layers: [photos('la', 's-a'), photos('lb', 's-b')],
        spaces: [space('s-a'), space('s-b')],
      }),
      [
        issue('north-1', 'la'),
        { ...issue('south', 'lb'), code: 'F02' },
        { ...issue('north-3', 'la'), code: 'F03' },
        { ...issue('north-4', 'la'), code: 'F04', status: 'reviewed' },
        { ...issue('north-5', 'la'), code: 'F05' },
      ],
    );
    act(() => {
      setIssueView({ text: 'north', status: 'draft', dir: 'desc' });
    });
    expect(rows()).toEqual(['north-5', 'north-3', 'north-1']);
    click('[data-id="north-3"]');
    expect(document.querySelector('[data-testid="issue-card-pos"]')?.textContent).toBe(
      t('card.position', { index: 2, total: 3 }),
    );
    click(`[aria-label="${t('card.next')}"]`);
    expect(card()).toBe('north-1');
    click(`[aria-label="${t('card.prev')}"]`);
    expect(card()).toBe('north-3');
    act(() => {
      setIssueView({ text: 'north-1' });
    });
    expect(card()).toBeUndefined();
    click('[data-id="north-1"]');
    expect(
      document.querySelector<HTMLButtonElement>(`[aria-label="${t('card.next')}"]`)?.disabled,
    ).toBe(true);
    act(() => {
      setIssueView({ text: '', status: '', groupBy: 'status' });
    });
    expect(rows()).toEqual(['north-5', 'north-3', 'north-1', 'north-4']);
    click(`[aria-label="${t('card.next')}"]`);
    expect(card()).toBe('north-4');
    click('.ann-group');
    expect(rows()).toEqual(['north-4']);
    expect(document.querySelector('[data-testid="issue-card-pos"]')?.textContent).toBe(
      t('card.position', { index: 1, total: 1 }),
    );
    act(() => {
      setActiveSpace('p1', 's-b');
    });
    expect(rows()).toEqual(['south']);
    expect(card()).toBeUndefined();
    act(() => {
      workspace.getState().select({ kind: 'issue', id: 'north-5' });
    });
    expect(card()).toBeUndefined();
  });
});
