// @vitest-environment jsdom
import { issueEditor, setAnnotateReadOnly } from '@aio/annotate';
import { setActiveScene, type EngineStage, type SavedView } from '@aio/engine';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { setActiveSpace } from '../spaces/activeSpace';
import { measureStore } from '../survey/measureStore';
import { annotateStage } from '../workspace/workbench/benches/annotateStage';
import { IssueCard, type CardPlace } from './IssueCard';

// The background file check needs the desktop protocol. Keep the card, editor and undo live.
vi.mock('../inspectionReview/availability', () => ({
  useInspectionAvailability: () => ({
    checking: false,
    missingPhotos: new Set(),
    missingUrls: new Set(),
    unavailableVideos: new Set(),
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const survey = measureStore.getState();
let host: HTMLDivElement;
let root: Root;
let pose: SavedView;
const camera = { fov: 42, updateProjectionMatrix: () => undefined };

function stage(projectId = 'p') {
  // No WebGL in jsdom. Publish the same stage interface the scene uses.
  setActiveScene({
    projectId,
    setViewPreset: () => undefined,
    setTool: () => undefined,
    camera,
    saveView: () => pose,
    restoreView: (next: SavedView) => {
      pose = next;
    },
  } as unknown as EngineStage);
}
function show(issueId = 'fly-1', place: CardPlace = 'scene') {
  act(() => {
    root.render(<IssueCard issueId={issueId} place={place} />);
  });
}
const find = (id: string) =>
  host.querySelector<HTMLElement>('[data-testid="inspection-' + id + '"]');
function control(id: string) {
  const el = find(id);
  if (!el) throw new Error('Missing ' + id);
  return el;
}
function input(id: string) {
  const el = control(id);
  if (!(el instanceof HTMLInputElement)) throw new Error('Expected a text input');
  return el;
}
function type(id: string, value: string) {
  const el = input(id);
  act(() => {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return el;
}
const current = () => workspace.getState().issues[0]?.inspectionReview;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  Element.prototype.scrollTo = () => undefined;
  HTMLImageElement.prototype.decode = () => new Promise<void>(() => undefined);
  root = createRoot(host);
  const issues = spacesIssues();
  if (issues[0]) issues[0].inspectionReview = { action: 'Check thickness' };
  workspace.getState().openProject({ id: 'p', root: '/p', manifest: spacesManifest() }, issues);
  setActiveSpace('p', 'tank-a');
  measureStore.setState({ projectId: 'p', status: 'ready' });
  annotateStage.setState({ show3d: true });
  pose = { position: [1.5, 4, 2], target: [1.5, 4, -2] };
  camera.fov = 42;
  stage();
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  setAnnotateReadOnly(false);
  setActiveScene(null);
  annotateStage.getState().clear();
  workspace.getState().closeProject();
  measureStore.setState(survey);
});

describe('location references on imported findings', () => {
  it('keeps each labelled reference through navigation and undoes one field at a time', () => {
    show('fly-1', 'issues');
    expect(find('save-view')).toBeNull();
    for (const id of ['component', 'landmark', 'station']) {
      expect(input(id).maxLength).toBe(160);
      expect(input(id).labels?.[0]?.textContent).toBeTruthy();
    }
    type('component', 'Roof plate');
    type('landmark', 'East hatch');
    type('station', '2 m above deck');
    show('fly-3');
    expect(current()?.locator).toEqual({
      component: 'Roof plate',
      landmark: 'East hatch',
      station: '2 m above deck',
    });
    expect(input('component').value).toBe('');
    expect(find('save-view')).toBeNull();
    show();
    act(() => {
      issueEditor.undo();
    });
    expect(input('station').value).toBe('');
    expect(input('component').value).toBe('Roof plate');
    const landmark = type('landmark', '   ');
    act(() => {
      landmark.blur();
    });
    expect(current()?.locator?.landmark).toBeUndefined();
    expect(current()?.action).toBe('Check thickness');
  });

  it('merges a blur and the camera click, reopens the saved view and resets only the view', () => {
    show();
    const el = type('component', 'Plate B');
    act(() => {
      el.blur();
      control('save-view').click();
    });
    expect(current()?.locator).toEqual({
      component: 'Plate B',
      view: {
        eye: [1.5, 4, 2],
        target: [1.5, 4, -2],
        fov: 42,
        position: [1.5, 4, -2.25],
        layer: 'cloud-a',
      },
    });
    pose = { position: [8, 2, 1], target: [0, 0, 0] };
    camera.fov = 40;
    act(() => {
      control('show-view').click();
    });
    expect(pose).toEqual({ position: [1.5, 4, 2], target: [1.5, 4, -2] });
    expect(camera.fov).toBe(42);
    act(() => {
      control('reset-view').click();
    });
    expect(current()?.locator?.view).toBeUndefined();
    expect(current()?.locator?.component).toBe('Plate B');
    expect(current()?.action).toBe('Check thickness');
    act(() => {
      issueEditor.undo();
    });
    expect(find('show-view')).not.toBeNull();
  });

  it('shows the reference and lets a package reader revisit the view without editing', () => {
    show();
    type('component', 'Roof panel 9');
    const el = type('station', 'At 4 m');
    act(() => {
      el.blur();
    });
    act(() => {
      control('save-view').click();
    });
    act(() => {
      setAnnotateReadOnly(true);
    });
    expect(control('locator').textContent).toContain('At 4 m');
    expect(host.textContent.match(/Roof panel 9/g)).toHaveLength(1);
    expect(control('locator').querySelector('input')).toBeNull();
    expect(find('save-view')).toBeNull();
    expect(find('reset-view')).toBeNull();
    pose = { position: [9, 0, 0], target: [0, 0, 0] };
    act(() => {
      control('show-view').click();
    });
    expect(pose.position).toEqual([1.5, 4, 2]);
  });

  it('saves the aligned pin and drops the saved view when the alignment changes', () => {
    const m = spacesManifest();
    m.captures = [
      { id: 'd1', label: 'First', date: '2026-02-10' },
      {
        id: 'd2',
        label: 'Second',
        date: '2026-03-10',
        lineUp: { eastM: 2, northM: 1, with: 'd1', at: '2026-10-16T08:00:00Z' },
      },
    ];
    const cloud = m.layers.find((l) => l.id === 'cloud-a');
    if (!cloud) throw new Error('Missing cloud');
    cloud.capture = 'd2';
    workspace.getState().replaceManifest(m);
    pose = { position: [3.5, 4, 2], target: [3.5, 4, -3] };
    show();
    act(() => {
      control('save-view').click();
    });
    expect(current()?.locator?.view?.position).toEqual([3.5, 4, -3.25]);
    act(() => {
      workspace.getState().replaceManifest(spacesManifest());
    });
    expect(find('show-view')).toBeNull();
    expect(find('save-view')).not.toBeNull();
  });

  it('offers no view if a different primary geometry supplies the report position', () => {
    const issues = spacesIssues();
    issues[0]?.sightings.unshift({
      on: 'pointcloud',
      layer: 'cloud-a',
      geom: { type: 'box3', min: [5, 6, 7], max: [6, 7, 8] },
    });
    workspace.setState({ issues });
    show();
    expect(find('save-view')).toBeNull();
  });

  it('rejects a view facing away from the pin and never replaces a usable view with it', () => {
    show();
    act(() => {
      control('save-view').click();
    });
    pose = { position: [0, 0, 0], target: [0, 0, 1] };
    act(() => {
      control('save-view').click();
    });
    expect(control('locator').querySelector('[role="alert"]')).not.toBeNull();
    expect(current()?.locator?.view?.eye).toEqual([1.5, 4, 2]);
  });

  it('ignores a moved pin, a layer from another room and a hidden or unrelated stage', () => {
    show();
    act(() => {
      control('save-view').click();
    });
    const setPin = (layer: string) => {
      act(() => {
        issueEditor.replaceSighting('fly-1', 0, {
          on: 'pointcloud',
          layer,
          geom: { type: 'point3', p: [1.5, 4, -1] },
        });
      });
    };
    setPin('cloud-a');
    expect(find('show-view')).toBeNull();
    expect(find('save-view')).not.toBeNull();
    setPin('cloud-b');
    expect(find('save-view')).toBeNull();
    setPin('cloud-a');
    act(() => {
      annotateStage.setState({ show3d: false });
    });
    expect(find('save-view')).toBeNull();
    act(() => {
      annotateStage.setState({ show3d: true });
      stage('other');
    });
    expect(find('save-view')).toBeNull();
    act(() => {
      setActiveSpace('p', 'tank-b');
    });
    expect(find('locator')).toBeNull();
  });

  it('does not carry an uncommitted reference into a reopened project with the same IDs', () => {
    show();
    type('landmark', 'West hatch');
    act(() => {
      workspace
        .getState()
        .openProject({ id: 'p', root: '/p', manifest: spacesManifest() }, spacesIssues());
    });
    expect(input('landmark').value).toBe('');
    expect(current()?.locator).toBeUndefined();
  });

  it('keeps the references editable after pin removal and restores the view only with its pin', () => {
    show();
    act(() => {
      control('save-view').click();
    });
    act(() => {
      issueEditor.removeSighting('fly-1', 0);
    });
    expect(find('save-view')).toBeNull();
    expect(find('show-view')).toBeNull();
    expect(find('reset-view')).toBeNull();
    const el = type('component', 'Weld');
    act(() => {
      el.blur();
    });
    expect(current()?.locator?.component).toBe('Weld');
    act(() => {
      issueEditor.undo();
      issueEditor.undo();
    });
    expect(find('show-view')).not.toBeNull();
  });
});
