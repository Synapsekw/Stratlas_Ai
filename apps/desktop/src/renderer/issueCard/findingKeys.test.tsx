// @vitest-environment jsdom
import { t } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleIssues, sampleManifest } from '../../../../../packages/project/src/export/fixtures';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { shell } from '../shell';
import { setActiveSpace } from '../spaces/activeSpace';
import { setSpaceBusyProbe } from '../spaces/switchGuard';
import { IssueCard, type CardPlace } from './IssueCard';
import { beginIssueEdit } from './state';

// Checking files on disk needs the desktop protocol. Keep selection, evidence and the card live.
vi.mock('../inspectionReview/availability', () => ({
  useInspectionAvailability: () => ({
    checking: false,
    missingPhotos: new Set(),
    missingUrls: new Set(),
    unavailableVideos: new Set(),
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const initialShell = shell.getState();
const selected = () => workspace.getState().selection?.id;
const press = (key: string, target: Element = document.body, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(e);
  });
  return e.defaultPrevented;
};

function SelectedCard({ place, order }: { place: CardPlace; order?: readonly string[] }) {
  const id = useWorkspace((s) => s.selection?.id);
  return id ? <IssueCard place={place} issueId={id} {...(order && { order })} /> : null;
}

function show(place: CardPlace, order?: readonly string[]) {
  act(() => {
    root.render(<SelectedCard place={place} {...(order && { order })} />);
  });
}

beforeEach(() => {
  Element.prototype.scrollTo = () => undefined;
  HTMLImageElement.prototype.decode = () => new Promise<void>(() => undefined);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const issues = spacesIssues();
  const first = issues[0];
  if (!first) throw new Error('Missing fixture');
  issues.push({ ...first, id: 'fly-4', code: 'F04' }, { ...first, id: 'fly-5', code: 'F05' });
  workspace.getState().openProject({ id: 'p', root: '/p', manifest: spacesManifest() }, issues);
  setActiveSpace('p', 'tank-a');
  workspace.getState().select({ kind: 'issue', id: first.id });
  shell.setState({ screen: 'scene', rightCollapsed: false });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  document.body.replaceChildren();
  setSpaceBusyProbe(null);
  workspace.getState().closeProject();
  shell.setState(initialShell);
});

describe('local finding shortcuts', () => {
  it('walks the scene in code order, skips other rooms and wraps like the card buttons', () => {
    show('scene');
    expect(press('j')).toBe(true);
    expect(selected()).toBe('fly-3');
    expect(press('k')).toBe(true);
    expect(selected()).toBe('fly-1');
    const prev = document.querySelector('button[aria-label="' + t('card.prev') + '"]');
    expect(prev?.getAttribute('aria-keyshortcuts')).toBe('K');
    expect(prev?.getAttribute('title')).toContain('K');
    if (!prev) throw new Error('Missing previous button');
    expect(press('k', prev)).toBe(true);
    expect(selected()).toBe('fly-5');
  });

  it('uses only the ordered rows passed by Issues, and yields to its focused grid', () => {
    shell.setState({ screen: 'issues' });
    show('issues', ['fly-1', 'fly-5', 'fly-3']);
    const grid = document.body.appendChild(document.createElement('div'));
    grid.setAttribute('data-issue-list', '');
    expect(press('j', grid)).toBe(false);
    expect(selected()).toBe('fly-1');
    expect(press('j')).toBe(true);
    expect(selected()).toBe('fly-5');
    expect(press('k')).toBe(true);
    expect(selected()).toBe('fly-1');
    show('issues', ['fly-1']);
    expect(press('j')).toBe(false);
    expect(document.querySelector('[aria-keyshortcuts="J"]')).toBeNull();
  });

  it('can keep stepping out of a local finding with no pin or photo', () => {
    const issues = workspace.getState().issues;
    const first = issues[0];
    if (!first) throw new Error('Missing fixture');
    const unplaced = { ...first, sightings: [], source: 'human' as const };
    delete unplaced.external;
    workspace.setState({ issues: [unplaced, ...issues.slice(1)] });
    show('scene');
    expect(press('j')).toBe(true);
    expect(selected()).toBe('fly-3');
  });

  it('only steps a visible card during handoff from the folded sidebar to its drawer', () => {
    show('scene');
    const card = document.querySelector('[data-testid="issue-card"]');
    if (!card) throw new Error('Missing card');
    card.setAttribute('inert', '');
    expect(press('j')).toBe(false);
    shell.setState({ rightCollapsed: true });
    card.removeAttribute('inert');
    expect(press('j')).toBe(true);
    expect(selected()).toBe('fly-3');
  });

  it('leaves text, controls, composing, commands and handled events alone', () => {
    show('scene');
    for (const html of [
      '<input>',
      '<select></select>',
      '<textarea></textarea>',
      '<button></button>',
      '<div contenteditable="true"><span></span></div>',
      '<div role="tree"></div>',
      '<div role="button"></div>',
      '<div role="toolbar"></div>',
      '<div class="vwin"><div></div></div>',
    ]) {
      const host = document.body.appendChild(document.createElement('div'));
      host.innerHTML = html;
      const target = host.querySelector(':empty');
      if (!target) throw new Error('Missing key target');
      expect(press('j', target), html).toBe(false);
      host.remove();
    }
    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
      { isComposing: true },
      { repeat: true },
    ])
      expect(press('k', document.body, init)).toBe(false);
    document.body.addEventListener(
      'keydown',
      (e) => {
        e.preventDefault();
      },
      { once: true },
    );
    press('j');
    expect(selected()).toBe('fly-1');
  });

  it('waits for dialogs, menu, video annotation, edits and measuring to finish', () => {
    show('scene');
    for (const html of [
      '<div aria-modal="true"></div>',
      '<div role="menu"></div>',
      '<div role="dialog"></div>',
      '<div role="alertdialog"></div>',
      '<div class="surface-pop"></div>',
      '<div class="ann-video"><button aria-pressed="true"></button></div>',
    ]) {
      const host = document.body.appendChild(document.createElement('div'));
      host.innerHTML = html;
      expect(press('k')).toBe(false);
      host.remove();
    }
    shell.setState({ paletteOpen: true });
    expect(press('j')).toBe(false);
    shell.setState({ paletteOpen: false });
    const done = beginIssueEdit('editing');
    try {
      expect(press('j')).toBe(false);
    } finally {
      done();
    }
    setSpaceBusyProbe(() => 'measure');
    expect(press('j')).toBe(false);
    expect(selected()).toBe('fly-1');
    setSpaceBusyProbe(null);
    expect(press('j')).toBe(true);
  });

  it('does not advertise or claim finding keys in Media, Road or a mapped project', () => {
    for (const place of ['media', 'road'] as const) {
      show(place);
      expect(press('k')).toBe(false);
      expect(document.querySelector('[aria-keyshortcuts="K"]')).toBeNull();
    }
    const issues = sampleIssues();
    const first = issues[0];
    if (!first) throw new Error('Missing fixture');
    act(() => {
      workspace.getState().openProject({ id: 'q', root: '/q', manifest: sampleManifest() }, issues);
      workspace.getState().select({ kind: 'issue', id: first.id });
      root.render(<SelectedCard place="scene" />);
    });
    expect(press('j')).toBe(false);
    expect(document.querySelector('[aria-keyshortcuts="J"]')).toBeNull();
  });
});
