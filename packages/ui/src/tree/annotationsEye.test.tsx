// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { DatasetTree } from './DatasetTree';
import type { TreeGroup } from './model';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// an imported inspection: its findings come in as drafts, so the group lists Issues and Drafts
const groups: TreeGroup[] = [
  {
    kind: 'pointclouds',
    label: 'Point clouds',
    icon: 'cloud',
    count: 1,
    items: [{ id: 'c1', layerId: 'c1', layerKind: 'pointcloud', name: 'Cloud 1' }],
  },
  {
    kind: 'annotations',
    label: 'Annotations',
    icon: 'anno',
    count: 4,
    items: [
      { id: 'issues', name: 'Issues', meta: '4' },
      { id: 'drafts', name: 'Drafts', meta: '4' },
    ],
  },
];

type Row = 'issues' | 'drafts';

/** The sidebar's wiring: each row's eye hides its own kind of issue; the heading both. */
function Harness({ log, withEye }: { log: [string, ...Row[]][]; withEye: boolean }) {
  const [hidden, setHidden] = useState<Partial<Record<Row, true>>>({});
  return (
    <DatasetTree
      groups={groups}
      hidden={{}}
      selectedId={null}
      activeClip={null}
      collapsed={false}
      onToggleVisible={() => undefined}
      onSetVisible={() => undefined}
      onSelect={() => undefined}
      annotationsEye={
        withEye
          ? {
              hidden,
              onSet: (rows, visible) => {
                log.push([visible ? 'show' : 'hide', ...rows]);
                setHidden((h) => {
                  const next = { ...h };
                  for (const r of rows) {
                    if (visible) Reflect.deleteProperty(next, r);
                    else next[r] = true;
                  }
                  return next;
                });
              },
            }
          : undefined
      }
    />
  );
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

function mount(log: [string, ...Row[]][], withEye = true): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root?.render(<Harness log={log} withEye={withEye} />));
  return host;
}

const click = (el: Element | null | undefined) => {
  if (!(el instanceof HTMLElement)) throw new Error('nothing to click');
  act(() => {
    el.click();
  });
};

describe('the Annotations eyes (issue pins in 3D)', () => {
  const issuesEye = (host: HTMLElement) =>
    host.querySelector('[aria-label="Hide Issues"], [aria-label="Show Issues"]');
  const draftsEye = (host: HTMLElement) =>
    host.querySelector('[aria-label="Hide Drafts"], [aria-label="Show Drafts"]');
  const head = (host: HTMLElement) =>
    host.querySelector('[data-testid="tree-group-eye-annotations"]');

  it('the Issues eye hides the other issues and the Drafts eye only the drafts', () => {
    const log: [string, ...Row[]][] = [];
    const host = mount(log);
    expect(issuesEye(host)?.getAttribute('aria-label')).toBe('Hide Issues');
    expect(draftsEye(host)?.getAttribute('aria-label')).toBe('Hide Drafts');
    click(draftsEye(host));
    expect(log).toEqual([['hide', 'drafts']]);
    expect(draftsEye(host)?.getAttribute('aria-label')).toBe('Show Drafts');
    expect(issuesEye(host)?.getAttribute('aria-label')).toBe('Hide Issues');
    expect(host.querySelectorAll('[data-testid="tree-annotations-row"].hidden')).toHaveLength(1);
    click(issuesEye(host));
    expect(log.at(-1)).toEqual(['hide', 'issues']);
    click(draftsEye(host));
    expect(log.at(-1)).toEqual(['show', 'drafts']);
    expect(issuesEye(host)?.getAttribute('aria-label')).toBe('Show Issues');
  });

  it('the heading eye hides both, is mixed while one is off, and shows both again', () => {
    const log: [string, ...Row[]][] = [];
    const host = mount(log);
    expect(head(host)?.getAttribute('aria-label')).toBe('Annotations: hide all');
    click(head(host));
    expect(log).toEqual([['hide', 'issues', 'drafts']]);
    expect(head(host)?.getAttribute('data-visibility')).toBe('none');
    expect(head(host)?.getAttribute('aria-label')).toBe('Annotations: show all');
    expect(host.querySelectorAll('[data-testid="tree-annotations-row"].hidden')).toHaveLength(2);
    click(issuesEye(host));
    expect(head(host)?.getAttribute('data-visibility')).toBe('mixed');
    expect(head(host)?.getAttribute('aria-pressed')).toBe('mixed');
    click(head(host));
    expect(log.at(-1)).toEqual(['show', 'issues', 'drafts']);
    expect(head(host)?.getAttribute('data-visibility')).toBe('all');
  });

  it('without the wiring the group keeps no eye (a tree that cannot hide issues offers none)', () => {
    const host = mount([], false);
    expect(head(host)).toBeNull();
    expect(host.querySelector('[aria-label="Hide Issues"]')).toBeNull();
  });
});
