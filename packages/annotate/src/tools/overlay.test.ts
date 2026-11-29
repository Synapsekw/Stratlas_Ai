import { setActiveScene, type SceneHandle } from '@aio/engine';
import type { Issue, ProjectManifest } from '@aio/schema';
import { createWorkspace } from '@aio/workspace';
import { PerspectiveCamera, Scene, type WebGLRenderer } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { catalogue, makeIssue, tankModel } from '../testing';
import { installIssueOverlay, issuesOfSpace } from './overlay';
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
  const el = new EventTarget() as EventTarget & {
    clientHeight: number;
    clientWidth: number;
    style: object;
  };
  el.clientHeight = 600;
  el.clientWidth = 800;
  el.style = {};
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
  });

  const open = (issues: Issue[]) => {
    const store = createWorkspace();
    store.getState().openProject({ id: 'p', root: 'r', manifest }, issues);
    const uninstall = installIssueOverlay(store, createPinDisplay(null));
    const { handle, frames } = fakeHandle();
    setActiveScene(handle);
    const frame = () => {
      frames.forEach((f) => {
        f(16);
      });
    };
    frame();
    return { store, handle, frame, uninstall };
  };

  it('pins of another space are not drawn', () => {
    const { handle, frame, uninstall } = open([
      pinOn('in-a', 'cloud-a', -6),
      pinOn('in-b', 'cloud-b', 6),
    ]);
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
    uninstall();
  });

  it('a new issue is drawn only in the space of its layer', () => {
    const { store, handle, frame, uninstall } = open([pinOn('in-a', 'cloud-a', -6)]);
    installIssueOverlay.showSpace('s-a');
    frame();
    store.getState().upsertIssue(pinOn('in-b', 'cloud-b', 6));
    frame();
    expect(drawn(handle)).toEqual(['in-a']);
    uninstall();
  });

  it('a finding whose layer was deleted stays with the space recorded on it', () => {
    const { handle, frame, uninstall } = open([
      pinOn('kept', 'gone', -6, { space: 's-b' }),
      pinOn('in-a', 'cloud-a', 6),
    ]);
    installIssueOverlay.showSpace('s-b');
    frame();
    expect(drawn(handle)).toEqual(['kept']);
    uninstall();
  });

  it('an overlay installed after the space was set starts scoped', () => {
    installIssueOverlay.showSpace('s-b');
    const { handle, uninstall } = open([pinOn('in-a', 'cloud-a', -6), pinOn('in-b', 'cloud-b', 6)]);
    expect(drawn(handle)).toEqual(['in-b']);
    uninstall();
  });

  it('the same list comes back when no issue is left out', () => {
    const issues = [pinOn('in-a', 'cloud-a', 0)];
    expect(issuesOfSpace(issues, manifest, 's-a')).toBe(issues);
    expect(issuesOfSpace(issues, manifest, null)).toBe(issues);
    expect(issuesOfSpace(issues, manifest, 's-b')).toEqual([]);
  });
});
