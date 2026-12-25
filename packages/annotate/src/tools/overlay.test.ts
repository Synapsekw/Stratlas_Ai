// @vitest-environment jsdom
import { setActiveScene, type SceneHandle } from '@aio/engine';
import type { Issue, ProjectManifest } from '@aio/schema';
import { createWorkspace } from '@aio/workspace';
import type { Points } from 'three';
import { PerspectiveCamera, Plane, Scene, Vector3, type WebGLRenderer } from 'three';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { catalogue, makeIssue, tankModel } from '../testing';
import { installIssueOverlay, issueAt, issuesOfSpace } from './overlay';
import { createPinDisplay } from './pinDisplay';

const cloud = (id: string, space: string) => ({
  kind: 'pointcloud' as const,
  id,
  name: id,
  visible: true,
  src: { path: `clouds/${id}.copc.laz` },
  format: 'copc' as const,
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
    clippingPlanes: [] as Plane[],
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
    const display = createPinDisplay(null);
    const uninstall = installIssueOverlay(store, display);
    onTestFinished(uninstall);
    const { handle, frames } = fakeHandle();
    setActiveScene(handle);
    const frame = () => {
      frames.forEach((f) => {
        f(16);
      });
    };
    frame();
    return { store, handle, frame, display };
  };

  function click(el: HTMLCanvasElement, clientX: number, clientY: number) {
    for (const type of ['pointerdown', 'pointerup'])
      el.dispatchEvent(new MouseEvent(type, { button: 0, clientX, clientY }));
  }

  it('clips selected pins, labels, heat and hits as a section moves and flips with a fixed camera', () => {
    const { store, handle, frame, display } = open([
      pinOn('left', 'cloud-a', -6),
      pinOn('centre', 'cloud-a', 0),
      pinOn('right', 'cloud-a', 6),
    ]);
    store.getState().select({ kind: 'issue', id: 'left' });
    display.getState().setHeat(true);
    frame();
    const canvas = handle.renderer.domElement;
    const heat = handle.scene.getObjectByName('annotate-issue-heat') as Points;
    const codes = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-kind="code"]'))
        .filter((e) => e.style.display !== 'none')
        .map((e) => e.textContent)
        .sort();
    expect(issueAt(canvas, 303, 300)).toBe('left');
    const plane = new Plane(new Vector3(1, 0, 0), -1e-10);
    handle.clippingPlanes.push(plane);
    frame();
    expect(drawn(handle)).toEqual(['centre', 'right']);
    expect(codes()).toEqual(['centre', 'right']);
    expect(heat.geometry.drawRange.count).toBe(2);
    expect(issueAt(canvas, 303, 300)).toBeNull();
    expect(issueAt(canvas, 496, 300)).toBe('right');
    plane.negate();
    frame();
    expect(drawn(handle)).toEqual(['centre', 'left']);
    expect(issueAt(canvas, 496, 300)).toBeNull();
    expect(store.getState().selection).toEqual({ kind: 'issue', id: 'left' });
    plane.constant = -7;
    frame();
    expect(drawn(handle)).toEqual([]);
    expect(codes()).toEqual([]);
    expect(heat.visible).toBe(false);
    handle.clippingPlanes.length = 0;
    frame();
    expect(drawn(handle)).toEqual(['centre', 'left', 'right']);
    expect(heat.visible).toBe(true);
    expect(heat.geometry.drawRange.count).toBe(3);
    expect(issueAt(canvas, 303, 300)).toBe('left');
  });

  it('recounts a cluster and dismisses its open menu when a section changes', () => {
    const { handle, frame } = open([
      pinOn('A', 'cloud-a', -0.01),
      pinOn('B', 'cloud-a', 0),
      pinOn('C', 'cloud-a', 0.01),
    ]);
    click(handle.renderer.domElement, 400, 300);
    expect(document.querySelectorAll('[role=option]')).toHaveLength(3);
    handle.clippingPlanes.push(new Plane(new Vector3(1, 0, 0), 0));
    frame();
    expect(document.querySelector('[role=listbox]')).toBeNull();
    expect(document.querySelector('[data-kind="count"]')?.textContent).toBe('2');
    click(handle.renderer.domElement, 400, 300);
    expect(Array.from(document.querySelectorAll('[role=option]'), (r) => r.textContent)).toEqual([
      'B',
      'C',
    ]);
  });

  it('clips placed outlines, code labels and their selectable footprint together', () => {
    const { store, handle, frame } = open([
      pinOn('area', 'cloud-a', 0, {
        sightings: [
          {
            on: 'mesh',
            layer: 'cloud-a',
            from: { sighting: 0 },
            geom: {
              type: 'spolygon',
              points: [
                [-4, 0, 0],
                [4, 0, 0],
                [4, 4, 0],
                [-4, 4, 0],
              ],
            },
          },
        ],
      }),
    ]);
    const canvas = handle.renderer.domElement;
    handle.clippingPlanes.push(new Plane(new Vector3(1, 0, 0), -1));
    frame();
    click(canvas, 360, 300);
    expect(store.getState().selection).toBeNull();
    const code = document.querySelector<HTMLElement>('[data-key="area"]');
    expect(code?.style.display).toBe('none');
    click(canvas, 440, 300);
    expect(store.getState().selection).toEqual({ kind: 'issue', id: 'area' });
    handle.clippingPlanes.length = 0;
    frame();
    expect(code?.style.display).toBe('');
  });

  it('removes hidden scan pins from hits and open menus, including a selection, only when opted in', () => {
    const store = createWorkspace();
    store
      .getState()
      .openProject({ id: 'p', root: 'r', manifest }, [
        pinOn('A', 'cloud-a', 0),
        pinOn('B', 'cloud-a', 0.426),
      ]);
    installIssueOverlay.showSpace('s-a');
    const display = createPinDisplay(null);
    const { handle, frames } = fakeHandle();
    const frame = () => {
      frames.forEach((f) => {
        f(16);
      });
    };
    let blocked = false;
    let update: () => void = () => undefined;
    let enabled = false;
    const uninstall = installIssueOverlay(store, display, {
      scene: handle,
      occlusion: (_handle, _skip, onUpdate) => {
        update = onUpdate;
        return {
          frame: (_now, scans) => {
            enabled = !!scans;
          },
          clear: () => !enabled || !blocked,
          dispose: () => undefined,
        };
      },
    });
    onTestFinished(uninstall);
    store.getState().select({ kind: 'issue', id: 'A' });
    frame();
    expect(enabled).toBe(false);
    display.getState().setHideBehindScans(true);
    frame();
    expect(enabled).toBe(true);
    click(handle.renderer.domElement, 403, 300);
    expect(document.querySelectorAll('[role=option]')).toHaveLength(2);
    blocked = true;
    update();
    frame();
    expect(drawn(handle)).toEqual([]);
    expect(document.querySelector('[role=listbox]')).toBeNull();
    expect(issueAt(handle.renderer.domElement, 400, 300)).toBeNull();
    display.getState().setHideBehindScans(false);
    frame();
    expect(drawn(handle)).toEqual(['A', 'B']);
    expect(issueAt(handle.renderer.domElement, 400, 300)).toBe('A');
  });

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

  it('resolves pins and heat from the active room when another room has a higher-priority mesh sighting', () => {
    installIssueOverlay.showSpace('s-a');
    const mixed = pinOn('mixed', 'cloud-b', 6);
    mixed.sightings.unshift({
      on: 'pointcloud',
      layer: 'cloud-a',
      geom: { type: 'point3', p: [-6, 2, 0] },
    });
    const { handle, frame, display } = open([mixed]);
    display.getState().setHeat(true);
    frame();
    const canvas = handle.renderer.domElement;
    expect(issueAt(canvas, 303, 300)).toBe('mixed');
    expect(issueAt(canvas, 496, 300)).toBeNull();
    const heat = handle.scene.getObjectByName('annotate-issue-heat') as Points;
    expect(heat.geometry.getAttribute('position').getX(0)).toBe(-6);
    expect(mixed.sightings).toHaveLength(2);
    installIssueOverlay.showSpace('s-b');
    frame();
    expect(drawn(handle)).toEqual([]);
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
