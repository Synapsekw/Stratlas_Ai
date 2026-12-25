// @vitest-environment jsdom
import { setActiveScene, type SceneHandle } from '@aio/engine';
import type { Issue, ProjectManifest } from '@aio/schema';
import { createWorkspace } from '@aio/workspace';
import { PerspectiveCamera, Scene, type WebGLRenderer } from 'three';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { catalogue, makeIssue, tankModel } from '../testing';
import { installIssueOverlay, issueAt, issuesOfSpace } from './overlay';
import { createPinDisplay } from './pinDisplay';

const cloud = (id: string, space: string) => ({
  kind: 'pointcloud' as const,
  id,
  name: id,
  uri: `clouds/${id}.copc.laz`,
  space,
});
const space = (id: string) => ({
  id,
  name: `Chamber ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0] as [number, number, number],
});
/** Two chambers, no survey dates: an Inspector project. */
const manifest = {
  schema: 'aio.project/1',
  id: 'p',
  name: 'P',
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  captures: [],
  layers: [cloud('cloud-a', 's-a'), cloud('cloud-b', 's-b')],
  spaces: [space('s-a'), space('s-b')],
  severityModels: [tankModel],
  classCatalogues: [catalogue],
} as unknown as ProjectManifest;

const pinOn = (id: string, layer: string, x: number, over: Partial<Issue> = {}): Issue =>
  makeIssue({
    id,
    code: id,
    sightings: [{ on: 'mesh', layer, geom: { type: 'spoint', p: [x, 2, 0], n: [0, 1, 0] } }],
    ...over,
  });

function fakeHandle() {
  const frames: ((dt: number) => void)[] = [];
  const el = document.createElement('canvas');
  Object.defineProperty(el, 'clientWidth', { value: 800 });
  Object.defineProperty(el, 'clientHeight', { value: 600 });
  const host = document.createElement('div');
  host.append(el);
  document.body.append(host);
  const handle = {
    scene: new Scene(),
    camera: (() => {
      const c = new PerspectiveCamera(50, 800 / 600, 0.1, 1000);
      c.position.set(0, 2, 40);
      c.lookAt(0, 2, 0);
      c.updateMatrixWorld();
      return c;
    })(),
    renderer: { domElement: el } as unknown as WebGLRenderer,
    projectId: 'p',
    requestRender: () => undefined,
    onFrame: (cb: (dt: number) => void) => {
      frames.push(cb);
      return () => frames.splice(frames.indexOf(cb), 1);
    },
    holdContinuous: () => () => undefined,
    projectionReceivers: () => [],
    raycast: () => null,
    raycastRay: () => null,
    addRaycastProvider: () => () => undefined,
    clippingPlanes: [],
    addRaycastTarget: () => () => undefined,
    addContentBounds: () => () => undefined,
    addProjectionReceiver: () => () => undefined,
  } satisfies SceneHandle;
  return { handle, frames };
}

type Layout = { items: { kind: string; members: { issueId: string }[] }[] } | undefined;
const drawn = (h: SceneHandle): string[] =>
  ((h.scene.getObjectByName('annotate-issue-pins')?.userData.layout as Layout)?.items ?? [])
    .flatMap((i) => i.members.map((m) => m.issueId))
    .sort();

describe('issue pins and the space on screen', () => {
  afterEach(() => {
    installIssueOverlay.showSpace(null);
    setActiveScene(null);
    document.body.replaceChildren();
  });

  const open = (issues: Issue[]) => {
    const store = createWorkspace();
    store.getState().openProject({ id: 'p', root: 'r', manifest }, issues);
    const uninstall = installIssueOverlay(store, createPinDisplay(null));
    onTestFinished(uninstall);
    const { handle, frames } = fakeHandle();
    setActiveScene(handle);
    const frame = () => {
      frames.forEach((f) => {
        f(16);
      });
    };
    frame();
    return { store, handle, frame };
  };

  function click(el: HTMLCanvasElement, clientX: number, clientY: number) {
    for (const type of ['pointerdown', 'pointerup'])
      el.dispatchEvent(new MouseEvent(type, { button: 0, clientX, clientY }));
  }

  it('does not open a finding when a drawing tool consumed the click', () => {
    const { store, handle } = open([pinOn('wall', 'cloud-a', 0)]);
    const canvas = handle.renderer.domElement;
    const coords = { button: 0, clientX: 400, clientY: 300, cancelable: true };
    canvas.dispatchEvent(new MouseEvent('pointerdown', coords));
    const up = new MouseEvent('pointerup', coords);
    up.preventDefault();
    canvas.dispatchEvent(up);
    expect(store.getState().selection).toBeNull();
    click(canvas, 400, 300);
    expect(store.getState().selection).toEqual({ kind: 'issue', id: 'wall' });
  });

  it('dismisses a pending choice when its room is replaced', () => {
    installIssueOverlay.showSpace('s-a');
    const { store, handle, frame } = open([
      pinOn('F36', 'cloud-a', 0),
      pinOn('F72', 'cloud-a', 0.426),
      pinOn('other', 'cloud-b', 0),
    ]);
    store.getState().select({ kind: 'issue', id: 'F36' });
    frame();
    click(handle.renderer.domElement, 403, 300);
    expect(document.querySelector('[role=listbox]')).toBeTruthy();
    installIssueOverlay.showSpace('s-b');
    expect(document.querySelector('[role=listbox]')).toBeNull();
  });

  it('switches directly between centres and dismisses the midpoint choice without clearing selection', () => {
    const { store, handle, frame } = open([
      pinOn('F36', 'cloud-a', 0),
      pinOn('F72', 'cloud-a', 0.426),
    ]);
    store.getState().select({ kind: 'issue', id: 'F36' });
    frame();
    const canvas = handle.renderer.domElement;
    click(canvas, 407, 300);
    expect(store.getState().selection).toEqual({ kind: 'issue', id: 'F72' });
    frame();
    click(canvas, 400, 300);
    expect(store.getState().selection).toEqual({ kind: 'issue', id: 'F36' });
    frame();
    click(canvas, 403, 300);
    expect(document.querySelectorAll('[role=option]')).toHaveLength(2);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(document.querySelector('[role=listbox]')).toBeNull();
    expect(store.getState().selection).toEqual({ kind: 'issue', id: 'F36' });
  });

  it('offers a keyboard choice with camera distances for coincident screen positions', () => {
    const { store, handle, frame } = open([
      pinOn('F36', 'cloud-a', 0),
      pinOn('F72', 'cloud-a', 0, {
        sightings: [
          {
            on: 'mesh',
            layer: 'cloud-a',
            geom: { type: 'spoint', p: [0, 2, -15.6], n: [0, 1, 0] },
          },
        ],
      }),
    ]);
    store.getState().select({ kind: 'issue', id: 'F36' });
    frame();
    const canvas = handle.renderer.domElement;
    click(canvas, 400, 300);
    const rows = document.querySelectorAll<HTMLButtonElement>('[role=option]');
    expect(Array.from(rows, (r) => r.textContent)).toEqual([
      expect.stringMatching(/F36.*40\.0 m/),
      expect.stringMatching(/F72.*55\.6 m/),
    ]);
    expect(document.activeElement).toBe(rows[0]);
    rows[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(rows[1]);
    rows[1]?.click();
    expect(store.getState().selection).toEqual({ kind: 'issue', id: 'F72' });
    expect(document.querySelector('[role=listbox]')).toBeNull();
  });

  it('clicks the visible code even inside a neighbouring pin hit margin', () => {
    const { store, handle, frame } = open([
      pinOn('F36', 'cloud-a', 0),
      pinOn('F72', 'cloud-a', -0.2),
    ]);
    store.getState().select({ kind: 'issue', id: 'F36' });
    frame();
    const canvas = handle.renderer.domElement;
    canvas.dispatchEvent(new MouseEvent('pointermove', { clientX: 397, clientY: 300 }));
    frame();
    const code = document.querySelector<HTMLElement>('[data-key="F72"]');
    expect(code).toBeTruthy();
    if (code) code.getBoundingClientRect = () => new DOMRect(406, 292, 34, 16);
    expect(issueAt(canvas, 410, 300)).toBe('F72');
    click(canvas, 410, 300);
    expect(store.getState().selection).toEqual({ kind: 'issue', id: 'F72' });
  });

  it('pins of another space are not drawn', () => {
    const { handle, frame } = open([pinOn('in-a', 'cloud-a', -6), pinOn('in-b', 'cloud-b', 6)]);
    // the defect (item 9): with no survey dates nothing told the chambers apart
    expect(drawn(handle)).toEqual(['in-a', 'in-b']);
    installIssueOverlay.showSpace('s-a');
    frame();
    expect(drawn(handle)).toEqual(['in-a']);
    installIssueOverlay.showSpace('s-b');
    frame();
    expect(drawn(handle)).toEqual(['in-b']);
    // one space, or no project: every pin again
    installIssueOverlay.showSpace(null);
    frame();
    expect(drawn(handle)).toEqual(['in-a', 'in-b']);
  });

  it('a new issue is drawn only in the space of its layer', () => {
    const { store, handle, frame } = open([pinOn('in-a', 'cloud-a', -6)]);
    installIssueOverlay.showSpace('s-a');
    frame();
    store.getState().upsertIssue(pinOn('in-b', 'cloud-b', 6));
    frame();
    expect(drawn(handle)).toEqual(['in-a']);
  });

  it('a finding whose layer was deleted stays with the space recorded on it', () => {
    const { handle, frame } = open([
      pinOn('kept', 'gone', -6, { space: 's-b' }),
      pinOn('in-a', 'cloud-a', 6),
    ]);
    installIssueOverlay.showSpace('s-b');
    frame();
    expect(drawn(handle)).toEqual(['kept']);
  });

  it('an overlay installed after the space was set starts scoped', () => {
    installIssueOverlay.showSpace('s-b');
    const { handle } = open([pinOn('in-a', 'cloud-a', -6), pinOn('in-b', 'cloud-b', 6)]);
    expect(drawn(handle)).toEqual(['in-b']);
  });

  it('the same list comes back when no issue is left out', () => {
    const issues = [pinOn('in-a', 'cloud-a', 0)];
    expect(issuesOfSpace(issues, manifest, 's-a')).toBe(issues);
    expect(issuesOfSpace(issues, manifest, null)).toBe(issues);
    expect(issuesOfSpace(issues, manifest, 's-b')).toEqual([]);
  });
});
