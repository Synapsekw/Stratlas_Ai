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

/** The sidebar's wiring: the annotations eye shows and hides the issue pins (one shared flag). */
function Harness({ log, withEye }: { log: boolean[]; withEye: boolean }) {
  const [shown, setShown] = useState(true);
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
              shown,
              onToggle: (visible) => {
                log.push(visible);
                setShown(visible);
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

function mount(log: boolean[], withEye = true): HTMLElement {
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

describe('the Annotations eye (issue pins in 3D)', () => {
  it('the group header has an eye that turns the issues off and on again', () => {
    const log: boolean[] = [];
    const host = mount(log);
    const eye = () => host.querySelector('[data-testid="tree-group-eye-annotations"]');
    expect(eye()?.getAttribute('aria-label')).toBe('Annotations: hide all');
    expect(eye()?.getAttribute('aria-pressed')).toBe('true');
    click(eye());
    expect(log).toEqual([false]);
    expect(eye()?.getAttribute('aria-label')).toBe('Annotations: show all');
    expect(eye()?.getAttribute('aria-pressed')).toBe('false');
    expect(eye()?.classList.contains('off')).toBe(true);
    click(eye());
    expect(log).toEqual([false, true]);
    expect(eye()?.getAttribute('aria-pressed')).toBe('true');
  });

  it('the Issues and Drafts rows have the same eye, and dim while the issues are off', () => {
    const log: boolean[] = [];
    const host = mount(log);
    const issuesEye = () =>
      host.querySelector('[aria-label="Hide Issues"], [aria-label="Show Issues"]');
    const draftsEye = () =>
      host.querySelector('[aria-label="Hide Drafts"], [aria-label="Show Drafts"]');
    expect(issuesEye()?.getAttribute('aria-label')).toBe('Hide Issues');
    expect(draftsEye()?.getAttribute('aria-label')).toBe('Hide Drafts');
    click(draftsEye());
    expect(log).toEqual([false]);
    expect(issuesEye()?.getAttribute('aria-label')).toBe('Show Issues');
    expect(host.querySelectorAll('[data-testid="tree-annotations-row"].hidden')).toHaveLength(2);
    click(issuesEye());
    expect(log).toEqual([false, true]);
    expect(host.querySelectorAll('[data-testid="tree-annotations-row"].hidden')).toHaveLength(0);
  });

  it('without the wiring the group keeps no eye (a tree that cannot hide issues offers none)', () => {
    const host = mount([], false);
    expect(host.querySelector('[data-testid="tree-group-eye-annotations"]')).toBeNull();
    expect(host.querySelector('[aria-label="Hide Issues"]')).toBeNull();
  });
});
