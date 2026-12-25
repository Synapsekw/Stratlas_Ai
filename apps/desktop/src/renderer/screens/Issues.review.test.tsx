// @vitest-environment jsdom
import { issueSaver, issueView, setIssueView } from '@aio/annotate';
import { inspectionSubject } from '@aio/project/export';
import type { Issue } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { activeSpaceNow, setActiveSpace } from '../spaces/activeSpace';
import { setSpaceBusyProbe } from '../spaces/switchGuard';
import { shell } from '../shell';
import { IssuesScreen } from './Issues';
import { ReportsScreen } from './Reports';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const noop = () => undefined;
globalThis.ResizeObserver = class {
  observe = noop;
  unobserve = noop;
  disconnect = noop;
};
Element.prototype.scrollTo = noop;
// jsdom cannot decode a project URL. Leave the preview in its loading state.
HTMLImageElement.prototype.decode = () => new Promise<void>(noop);

const files = {
  checking: false,
  missingPhotos: new Set<string>(),
  missingUrls: new Set<string>(),
  unavailableVideos: new Set<string>(),
  refresh: noop,
};
vi.mock('../inspectionReview/availability', () => ({ useInspectionAvailability: () => files }));
vi.mock('../report/PdfViewer', () => ({
  PdfViewer: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock('../shell', async (load) => ({
  ...(await load<object>()),
  useCall: (channel: string) =>
    channel === 'report:list'
      ? {
          ok: true,
          value: {
            files: [{ path: 'reports/prior.pdf', name: 'Previous review', sizeBytes: 200 }],
          },
        }
      : null,
}));

let root: Root;
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const rows = () =>
  [...document.querySelectorAll('.ann-row')].map((row) => row.getAttribute('data-id'));
const click = (id: string) => {
  const el = get(id);
  if (!el) throw new Error('Missing control ' + id);
  act(() => {
    el.click();
  });
};
const choose = (id: string, next: string) => {
  const el = get(id);
  if (!(el instanceof HTMLSelectElement)) throw new Error('Missing choice ' + id);
  act(() => {
    el.value = next;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const show = (where: 'reports' | 'issues') => {
  act(() => {
    root.render(where === 'reports' ? <ReportsScreen /> : <IssuesScreen />);
  });
};
const open = (issues: Issue[] = spacesIssues()) => {
  act(() => {
    workspace
      .getState()
      .openProject({ id: 'tanks', root: 'r', manifest: spacesManifest() }, issues);
    setActiveSpace('tanks', 'tank-a');
  });
};

beforeEach(() => {
  vi.spyOn(issueSaver, 'schedule').mockImplementation(noop);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  open();
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  document.body.innerHTML = '';
  workspace.getState().closeProject();
  setSpaceBusyProbe(null);
  files.missingPhotos.clear();
  files.unavailableVideos.clear();
  vi.restoreAllMocks();
});

describe('the confined space review queue', () => {
  it('opens the next expanded row in register order after a decision removes the current finding', () => {
    const first = spacesIssues()[0];
    if (!first) throw new Error('Expected a finding');
    open([...spacesIssues(), { ...first, id: 'fly-4', code: 'F04' }]);
    setIssueView({ dir: 'desc' });
    show('issues');
    click('review-count-draft');
    expect(rows()).toEqual(['fly-4', 'fly-3', 'fly-1']);
    expect(get('review-next')?.textContent).toContain('F04');
    act(() => document.querySelector<HTMLElement>('[data-tick="F04"]')?.click());
    act(() => document.querySelector<HTMLElement>('[data-id="fly-3"]')?.click());
    const reason = get('review-reason');
    if (!(reason instanceof HTMLTextAreaElement)) throw new Error('Missing reason');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
        reason,
        'Check the weld after cleaning.',
      );
      reason.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click('review-defer');
    expect(rows()).toEqual(['fly-4', 'fly-1']);
    expect(get('issue-card')).toBeNull();
    expect(get('review-next')?.textContent).toContain('F01');
    click('review-next');
    expect(get('issue-card')?.dataset.issue).toBe('fly-1');
    expect(document.querySelector('[data-tick="F04"]')?.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(document.querySelector('[data-issue-list]'));
  });

  it('explains a selection outside the search without changing it and can recover the matching list', () => {
    show('issues');
    click('review-count-draft');
    setIssueViewInAct({ text: 'pitting', dir: 'desc' });
    act(() => {
      workspace.getState().select({ kind: 'issue', id: 'fly-3' });
    });
    expect(get('issue-card')).toBeNull();
    expect(document.querySelector('.iss-side')?.textContent).toContain('F03');
    expect(get('review-next')?.textContent).toContain('F01');
    expect(workspace.getState().selection).toEqual({ kind: 'issue', id: 'fly-3' });
    setIssueViewInAct({ text: 'nothing' });
    expect(get('review-next')).toBeNull();
    click('review-reset-list');
    expect(rows()).toEqual(['fly-3', 'fly-1']);
    expect(get('review-count-draft')?.getAttribute('aria-pressed')).toBe('true');
    expect(get('issue-card')?.dataset.issue).toBe('fly-3');
  });

  it('offers the successor if an edit in Scene moved the current finding out of the queue', () => {
    const first = spacesIssues()[0];
    if (!first) throw new Error('Expected a finding');
    const issues = [...spacesIssues(), { ...first, id: 'fly-4', code: 'F04' }];
    open(issues);
    setIssueView({ dir: 'desc' });
    show('issues');
    click('review-count-draft');
    act(() => document.querySelector<HTMLElement>('[data-id="fly-3"]')?.click());
    act(() => {
      root.render(null);
    });
    workspace.setState({
      issues: issues.map((i) => (i.id === 'fly-3' ? { ...i, status: 'reviewed' } : i)),
    });
    show('issues');
    expect(rows()).toEqual(['fly-4', 'fly-1']);
    expect(get('review-next')?.textContent).toContain('F01');
    expect(get('review-reset-list')).toBeNull();
    expect(workspace.getState().selection).toEqual({ kind: 'issue', id: 'fly-3' });
  });

  it('keeps folds for a return from Scene but opens the full report set and restores them on clear', () => {
    setIssueView({ groupBy: 'severity' });
    show('issues');
    act(() => document.querySelector<HTMLElement>('.ann-group')?.click());
    expect(rows()).toEqual(['fly-3']);
    act(() => {
      root.render(null);
    });
    workspace.getState().select({ kind: 'issue', id: 'fly-1' });
    show('issues');
    expect(rows()).toEqual(['fly-3']);
    expect(get('review-next')?.textContent).toContain('F03');
    show('reports');
    click('review-count-draft');
    show('issues');
    expect(rows()).toEqual(['fly-1', 'fly-3']);
    click('review-clear');
    expect(rows()).toEqual(['fly-3']);
    expect(get('issue-card')).toBeNull();
    click('review-expand');
    expect(get('issue-card')?.dataset.issue).toBe('fly-1');
  });

  it('distinguishes a review with no matches in this space from a project with no findings', () => {
    show('reports');
    click('review-count-unchecked');
    show('issues');
    choose('review-room', 'tank-a');
    expect(rows()).toEqual([]);
    expect(document.querySelector('.ann-empty')?.textContent).toContain('this space');
    expect(get('review-next')).toBeNull();
    expect(get('review-next-room')?.textContent).toContain('Tank B');
    setSpaceBusyProbe(() => 'move-point');
    click('review-next-room');
    expect(activeSpaceNow()).toBe('tank-a');
    expect(rows()).toEqual([]);
    setSpaceBusyProbe(null);
    click('review-next-room');
    expect(rows()).toEqual(['fly-2']);
    expect(get('review-next')?.textContent).toContain('F02');
    click('review-next');
    expect(get('issue-card')?.dataset.issue).toBe('fly-2');
  });

  it('reveals only the group holding the selected finding when other groups are folded', () => {
    setIssueView({ groupBy: 'severity' });
    show('issues');
    act(() => document.querySelector<HTMLElement>('[data-id="fly-3"]')?.click());
    for (const button of document.querySelectorAll<HTMLElement>('.ann-group')) {
      act(() => {
        button.click();
      });
    }
    expect(rows()).toEqual([]);
    click('review-expand');
    expect(rows()).toEqual(['fly-3']);
    expect(get('issue-card')?.dataset.issue).toBe('fly-3');
  });

  it('keeps the current room counts alongside a prior PDF and opens exactly its unrated rows', () => {
    setIssueView({
      text: 'unrelated',
      status: 'closed',
      dir: 'desc',
      groupBy: 'status',
      location: 'moved',
    });
    show('reports');
    expect(document.body.textContent).toContain('Previous review');
    expect(get('review-count-unrated')?.textContent).toContain('2');
    choose('register-scope', 'tank-a');
    expect(get('review-count-unrated')?.textContent).toContain('1');
    click('review-count-unrated');
    expect(shell.getState().screen).toBe('issues');
    show('issues');
    expect(rows()).toEqual(['fly-3']);
    expect(issueView.getState()).toMatchObject({ dir: 'desc', groupBy: 'status', location: '' });
    click('review-clear');
    expect(issueView.getState()).toMatchObject({
      text: 'unrelated',
      status: 'closed',
      location: 'moved',
    });
  });

  it('keeps all-space matches in separate rooms and switches to the first matching room', () => {
    show('reports');
    click('review-count-unchecked');
    show('issues');
    expect(rows()).toEqual(['fly-2']);
    click('review-count-draft');
    choose('review-room', 'tank-a');
    expect(rows()).toEqual(['fly-1', 'fly-3']);
    choose('review-room', 'tank-b');
    expect(rows()).toEqual(['fly-2']);
    open();
    expect(get('review-count-draft')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('does not switch space, reset filters or leave Reports when another tool holds work', () => {
    shell.getState().go('reports');
    setIssueView({ text: 'pitting' });
    setSpaceBusyProbe(() => 'move-point');
    show('reports');
    click('review-count-unchecked');
    expect(shell.getState().screen).toBe('reports');
    expect(activeSpaceNow()).toBe('tank-a');
    expect(issueView.getState().text).toBe('pitting');
  });

  it('counts only outstanding checks and separates deferred and verified evidence by category', () => {
    const one = spacesIssues()[0];
    if (!one) throw new Error('Expected a finding');
    const issue: Issue = {
      ...one,
      inspectionReview: {
        decisions: [
          {
            kind: 'draft',
            outcome: 'deferred',
            subject: inspectionSubject(one, 'draft'),
            reason: 'Waiting for access',
            at: '2026-12-02T01:00:00Z',
          },
          {
            kind: 'video',
            outcome: 'verified',
            subject: inspectionSubject(one, 'video'),
            reason: 'No video recorded',
            at: '2026-12-02T02:00:00Z',
          },
        ],
      },
    };
    open([issue, ...spacesIssues().slice(1)]);
    show('reports');
    expect(get('review-count-draft')?.textContent).toContain('2');
    expect(get('review-count-video')?.textContent).toContain('2');
    show('issues');
    expect(rows()).toEqual(['fly-1', 'fly-3']);
    choose('review-state', 'open');
    expect(rows()).toEqual(['fly-3']);
    choose('review-state', 'all');
    expect(rows()).toEqual(['fly-1', 'fly-3']);
    choose('review-state', 'deferred');
    expect(rows()).toEqual(['fly-1']);
    expect(get('review-count-draft')?.textContent).toContain('1');
    expect(get('review-count-video')?.textContent).toContain('0');
    choose('review-state', 'verified');
    expect(rows()).toEqual(['fly-1']);
    expect(get('review-count-draft')?.textContent).toContain('0');
    expect(get('review-count-video')?.textContent).toContain('1');
    click('review-count-video');
    act(() => document.querySelector<HTMLElement>('[data-id="fly-1"]')?.click());
    expect(get('review-decision')?.textContent).toContain('No video recorded');
    click('review-reopen');
    expect(rows()).toEqual([]);
    choose('review-state', 'open');
    expect(rows()).toEqual(['fly-1', 'fly-3']);
  });

  it('keeps ordinary searches, sorting, collapsed groups and card navigation inside the queue', () => {
    show('issues');
    setIssueViewInAct({ dir: 'desc', groupBy: 'status' });
    click('review-count-draft');
    expect(rows()).toEqual(['fly-3', 'fly-1']);
    act(() => document.querySelector<HTMLElement>('[data-id="fly-3"]')?.click());
    expect(get('issue-card')?.dataset.issue).toBe('fly-3');
    setIssueViewInAct({ text: 'pitting' });
    expect(rows()).toEqual(['fly-1']);
    expect(get('issue-card')).toBeNull();
    setIssueViewInAct({ text: '' });
    act(() => document.querySelector<HTMLElement>('.ann-group')?.click());
    expect(rows()).toEqual([]);
    click('review-clear');
    expect(rows()).toEqual([]);
  });

  it('uses the same distance interpretation as the finding and updates counts after edits', () => {
    const one = spacesIssues()[0];
    if (!one?.external) throw new Error('Expected an imported finding');
    const old = {
      ...one,
      external: {
        ...one.external,
        locationCheck: 'disagrees' as const,
        wallDistanceM: 1.5,
        hitDistanceM: 4.8,
      },
    };
    open([old]);
    show('issues');
    expect(get('review-count-conflict')?.textContent).toContain('0');
    click('review-count-unchecked');
    expect(rows()).toEqual(['fly-1']);
    act(() => {
      workspace.setState({
        issues: [{ ...old, external: { ...old.external, hitDistanceM: 0.4 } }],
      });
    });
    expect(rows()).toEqual([]);
    click('review-count-conflict');
    expect(rows()).toEqual(['fly-1']);
  });

  it('shows single-space counts with a delivered report and sees a photo found missing on disk', () => {
    const m = spacesManifest();
    const one = spacesIssues().slice(0, 1);
    files.missingPhotos.add('fly-1');
    workspace.getState().openProject(
      {
        id: 'one',
        root: 'r',
        manifest: {
          ...m,
          id: 'one',
          spaces: m.spaces?.slice(0, 1) ?? [],
          layers: m.layers.filter((l) => l.space === 'tank-a'),
        },
      },
      one,
    );
    show('reports');
    expect(get('register-scope')).toBeNull();
    expect(get('review-count-missing-photo')?.textContent).toContain('1');
    click('review-count-missing-photo');
    show('issues');
    expect(rows()).toEqual(['fly-1']);
  });
});

function setIssueViewInAct(patch: Parameters<typeof setIssueView>[0]) {
  act(() => {
    setIssueView(patch);
  });
}
