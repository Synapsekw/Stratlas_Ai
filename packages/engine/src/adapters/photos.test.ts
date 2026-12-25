// @vitest-environment jsdom
import type { Layer } from '@aio/schema';
import { createWorkspace } from '@aio/workspace';
import type { InstancedMesh, LineSegments } from 'three';
import {
  PerspectiveCamera,
  Scene,
  Vector3,
  type Box3,
  type Plane,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { configureEngine } from '../config';
import type { SceneHandle } from '../types';
import {
  createPhotosAdapter,
  frustumDepth,
  imageHalfExtents,
  needsPins,
  photoMatrix,
  photoStations,
  posedPhotos,
} from './photos';

type PhotosLayer = Extract<Layer, { kind: 'photos' }>;

const layer: PhotosLayer = {
  kind: 'photos',
  id: 'photos',
  name: 'Photos',
  visible: true,
  items: [
    // looking north (-Z) from 2 m up
    { id: 'p1', src: { path: 'photos/p1.jpg' }, pos: [0, 2, 0], q: [0, 0, 0, 1] },
    { id: 'p2', src: { path: 'photos/p2.jpg' }, pos: [1, 2, 0], q: [0, 0, 0, 1] },
    { id: 'p3', src: { path: 'photos/p3.jpg' }, pos: [2, 2, 0], q: [0, 0, 0, 1] },
    { id: 'unposed', src: { path: 'photos/u.jpg' } },
  ],
};

function handle(canvas: HTMLCanvasElement): SceneHandle {
  const camera = new PerspectiveCamera(50, 1, 0.01, 100);
  camera.position.set(1, 2, 5);
  camera.lookAt(1, 2, 0);
  camera.updateMatrixWorld();
  return {
    scene: new Scene(),
    camera,
    renderer: { domElement: canvas } as unknown as WebGLRenderer,
    projectId: 'p',
    requestRender: () => undefined,
    onFrame: () => () => undefined,
    holdContinuous: () => () => undefined,
    projectionReceivers: () => [],
    raycast: () => null,
    raycastRay: () => null,
    addRaycastProvider: () => () => undefined,
    clippingPlanes: [] as Plane[],
    addRaycastTarget: () => () => undefined,
    addContentBounds: () => () => undefined,
    addProjectionReceiver: () => () => undefined,
  };
}

const click = (canvas: HTMLCanvasElement, x: number, y: number) => {
  canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, button: 0 }));
  canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, button: 0 }));
};

describe('photo frustums', () => {
  it('hides camera shapes, markers and hit targets without losing the photo layer bounds', async () => {
    const store = createWorkspace();
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
    host.append(canvas);
    const h = handle(canvas);
    let bounds: (() => Box3 | null) | undefined;
    h.addContentBounds = (read) => {
      bounds = read;
      return () => undefined;
    };
    const adapter = createPhotosAdapter(store);
    const view = await adapter.create(layer, { url: () => '', scene: h });
    const group = h.scene.getObjectByName('photos:photos');
    const markers = host.querySelector<HTMLElement>('[data-markers=photo]');
    expect(group?.visible).toBe(true);
    store.getState().setPhotoCamerasVisible(false);
    expect(group?.visible).toBe(false);
    expect(markers?.style.display).toBe('none');
    click(canvas, 100, 100);
    expect(store.getState().selection).toBeNull();
    expect(bounds?.()?.max.x).toBe(2);
    view.dispose();

    // A room change or a layer reload must honour the current choice on the first frame.
    const next = await adapter.create(layer, { url: () => '', scene: h });
    expect(h.scene.getObjectByName('photos:photos')?.visible).toBe(false);
    next.setVisible(false);
    store.getState().setPhotoCamerasVisible(true);
    expect(h.scene.getObjectByName('photos:photos')?.visible).toBe(false);
    expect(bounds?.()).toBeNull();
    next.setVisible(true);
    expect(host.querySelector<HTMLElement>('[data-markers=photo]')?.style.display).toBe('');
    expect(h.scene.getObjectByName('photos:photos')?.visible).toBe(true);
    next.dispose();
  });

  it('hides camera graphics and their click targets during inspection, respecting the layer eye', async () => {
    const store = createWorkspace();
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
    const h = handle(canvas);
    let changed: () => void = vi.fn();
    const stop = vi.fn();
    const state = { inspection: null as null | { issueId: string; photo: string; layer: string } };
    Object.assign(h, {
      setViewPreset: vi.fn(),
      setTool: vi.fn(),
      claimClicks: () => vi.fn(),
      onStateChange(cb: () => void) {
        changed = cb;
        return stop;
      },
    });
    Object.defineProperty(h, 'inspection', { get: () => state.inspection });
    const view = await createPhotosAdapter(store).create(layer, { url: () => '', scene: h });
    const group = h.scene.getObjectByName('photos:photos');
    expect(group?.visible).toBe(true);
    state.inspection = { issueId: 'check', photo: 'p1', layer: 'photos' };
    changed();
    expect(group?.visible).toBe(false);
    store.getState().setPhotoCamerasVisible(false);
    store.getState().setPhotoCamerasVisible(true);
    expect(group?.visible).toBe(false);
    store.getState().setPhotoCamerasVisible(false);
    state.inspection = null;
    changed();
    expect(group?.visible).toBe(false);
    store.getState().setPhotoCamerasVisible(true);
    expect(group?.visible).toBe(true);
    state.inspection = { issueId: 'check', photo: 'p1', layer: 'photos' };
    changed();
    view.setVisible(false);
    state.inspection = null;
    changed();
    expect(group?.visible).toBe(false);
    view.setVisible(true);
    expect(group?.visible).toBe(true);
    view.dispose();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('draws only posed photos, sized to their spacing', () => {
    expect(posedPhotos(layer.items).map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(frustumDepth([[0, 0, 0]])).toBe(1);
    expect(
      frustumDepth([
        [0, 0, 0],
        [1, 0, 0],
        [2, 0, 0],
      ]),
    ).toBeCloseTo(0.6);
    // clamped for very dense or very sparse sets
    expect(
      frustumDepth([
        [0, 0, 0],
        [0.01, 0, 0],
      ]),
    ).toBe(0.08);
    expect(
      frustumDepth([
        [0, 0, 0],
        [500, 0, 0],
      ]),
    ).toBe(20);
  });

  it('sizes frustums to the spread of a site, not to bursts taken from one hover point', () => {
    // Al-Zour: a few photos at a time from one hover point (5 cm apart), stations ~500 m apart.
    const burst = (x: number, z: number): [number, number, number][] => [
      [x, 150, z],
      [x + 0.05, 150, z],
      [x + 0.1, 150, z + 0.05],
    ];
    const site = [
      ...burst(-450, -150),
      ...burst(350, -140),
      ...burst(-880, -310),
      ...burst(880, 220),
    ];
    expect(frustumDepth(site)).toBeGreaterThan(10);
    // a dense set inside one asset keeps its spacing-based size
    const ring = Array.from({ length: 120 }, (_, i): [number, number, number] => {
      const a = (i / 120) * Math.PI * 2;
      return [5 * Math.cos(a), 3, 5 * Math.sin(a)];
    });
    expect(frustumDepth(ring)).toBeCloseTo(0.6 * 2 * 5 * Math.sin(Math.PI / 120), 3);
  });

  it('groups photos taken from one point into a station', () => {
    const stations = photoStations(
      [
        { pos: [0, 100, 0] },
        { pos: [0.05, 100, 0] },
        { pos: [400, 30, 0] },
        { pos: [0.1, 100.1, 0] },
      ],
      10,
    );
    expect(stations.map((s) => s.photos)).toEqual([[0, 1, 3], [2]]);
    expect(stations[0]?.pos).toEqual([0, 100, 0]);
  });

  it('pins photos that are lost at site scale, not a dense set inside an asset', () => {
    const far = photoStations(
      [{ pos: [-450, 150, -150] }, { pos: [350, 30, -140] }, { pos: [-880, 120, -310] }],
      15,
    );
    expect(needsPins(far, 15)).toBe(true);
    const ring = Array.from({ length: 120 }, (_, i) => {
      const a = (i / 120) * Math.PI * 2;
      return { pos: [5 * Math.cos(a), 3, 5 * Math.sin(a)] as [number, number, number] };
    });
    const depth = frustumDepth(ring.map((r) => r.pos));
    expect(needsPins(photoStations(ring, depth), depth)).toBe(false);
  });

  it('widens the image with the lens and caps fisheyes', () => {
    const [hx, hy] = imageHalfExtents({ model: 'pinhole', hfovDeg: 90, aspect: 2 });
    expect(hx).toBeCloseTo(1);
    expect(hy).toBeCloseTo(0.5);
    expect(imageHalfExtents({ model: 'ftheta', hfovDeg: 180, aspect: 1 })[0]).toBeCloseTo(
      Math.tan((50 * Math.PI) / 180),
    );
  });

  it('places the frustum at the photo pose, looking down -Z', () => {
    const [p] = posedPhotos(layer.items);
    if (!p) throw new Error('no photo');
    const tip = new Vector3(0, 0, -1).applyMatrix4(photoMatrix(p, 0.5));
    expect(tip.toArray()).toEqual([0, 2, -0.5]);
  });

  it('tells Centre on project which photos lie near the origin', async () => {
    const canvas = document.createElement('canvas');
    const h = handle(canvas);
    let near: (() => Box3 | null) | undefined;
    let whole: (() => Box3 | null) | undefined;
    h.addContentBounds = (b, opts) => {
      whole = b;
      near = opts?.near;
      return () => undefined;
    };
    const mixed: PhotosLayer = {
      ...layer,
      items: [
        ...layer.items,
        // a phone's wrong GPS, 91 km away
        { id: 'far', src: { path: 'photos/far.jpg' }, pos: [91_000, 2, 0], q: [0, 0, 0, 1] },
      ],
    };
    const lh = await createPhotosAdapter(createWorkspace()).create(mixed, {
      url: () => '',
      scene: h,
    });
    expect(whole?.()?.max.x).toBe(91_000);
    expect(near?.()?.max.x).toBe(2);
    lh.dispose();
  });

  it('selects the clicked photo and paints it in the accent colour', async () => {
    const store = createWorkspace();
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect;
    const h = handle(canvas);
    const adapter = createPhotosAdapter(store);
    const lh = await adapter.create(layer, { url: () => '', scene: h });
    const planes = h.scene.getObjectByName('photos:photos')?.children[2] as InstancedMesh;
    expect(planes.count).toBe(3);
    // the middle photo sits straight ahead of the camera
    canvas.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 0 }),
    );
    canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: 100, clientY: 100, button: 0 }));
    expect(store.getState().selection).toEqual({ kind: 'photo', id: 'p2', layer: 'photos' });
    // a drag is not a click
    store.getState().select(null);
    canvas.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 0 }),
    );
    canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: 140, clientY: 100, button: 0 }));
    expect(store.getState().selection).toBeNull();
    lh.dispose();
    expect(h.scene.getObjectByName('photos:photos')).toBeUndefined();
  });

  it('on the 3D stage takes a click through its claims, with how far along the ray the plane is hit', async () => {
    const store = createWorkspace();
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect;
    const claims: {
      handler: (e: PointerEvent) => boolean;
      opts?: { depth: (e: PointerEvent) => number | null };
    }[] = [];
    const h = {
      ...handle(canvas),
      setViewPreset: () => undefined,
      onStateChange: () => vi.fn(),
      setTool: () => undefined,
      claimClicks: (
        handler: (e: PointerEvent) => boolean,
        opts?: { depth: (e: PointerEvent) => number | null },
      ) => {
        claims.push({ handler, ...(opts ? { opts } : {}) });
        return () => undefined;
      },
    };
    const lh = await createPhotosAdapter(store).create(layer, { url: () => '', scene: h });
    // the canvas's own listener is not used: a plain click there does nothing
    click(canvas, 100, 100);
    expect(store.getState().selection).toBeNull();
    const frustum = claims.find((c) => c.opts);
    if (!frustum?.opts) throw new Error('no claim with a depth');
    const at = (x: number, y: number) =>
      new PointerEvent('pointerup', { clientX: x, clientY: y, button: 0 });
    // the middle photo's image plane is straight ahead, just beyond the photo 5 m out
    const d = frustum.opts.depth(at(100, 100));
    expect(d).toBeGreaterThan(5);
    expect(d).toBeLessThan(7);
    expect(frustum.opts.depth(at(1, 1))).toBeNull();
    expect(frustum.handler(at(100, 100))).toBe(true);
    expect(store.getState().selection).toEqual({ kind: 'photo', id: 'p2', layer: 'photos' });
    lh.dispose();
  });

  it('leaves a click on a photo to an armed pick (the pane is picking)', async () => {
    const store = createWorkspace();
    const pane = document.createElement('div');
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect;
    pane.append(canvas);
    document.body.append(pane);
    const lh = await createPhotosAdapter(store).create(layer, {
      url: () => '',
      scene: handle(canvas),
    });
    pane.dataset.picking = 'true';
    click(canvas, 100, 100);
    expect(store.getState().selection).toBeNull();
    delete pane.dataset.picking;
    click(canvas, 100, 100);
    expect(store.getState().selection).toEqual({ kind: 'photo', id: 'p2', layer: 'photos' });
    lh.dispose();
    pane.remove();
  });

  it('asks the app to open a plain click instead of only selecting the photo', async () => {
    const opened: string[] = [];
    configureEngine({
      onPhotoOpen: (_layerId, photoId) => {
        opened.push(photoId);
      },
    });
    try {
      const store = createWorkspace();
      const canvas = document.createElement('canvas');
      canvas.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect;
      const h = handle(canvas);
      const lh = await createPhotosAdapter(store).create(layer, { url: () => '', scene: h });
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 0 }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointerup', { clientX: 100, clientY: 100, button: 0 }),
      );
      expect(opened).toEqual(['p2']);
      expect(store.getState().selection).toBeNull();
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', { clientX: 100, clientY: 100, button: 0, ctrlKey: true }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointerup', { clientX: 100, clientY: 100, button: 0, ctrlKey: true }),
      );
      expect(opened).toEqual(['p2']);
      expect(store.getState().selection).toEqual({ kind: 'photo', id: 'p2', layer: 'photos' });
      lh.dispose();
    } finally {
      configureEngine({ onPhotoOpen: null });
    }
  });

  it('draws one marker per place, lists a merged place and stems site-scale photos', async () => {
    const site: PhotosLayer = {
      kind: 'photos',
      id: 'site',
      name: 'Drone photos',
      visible: true,
      items: [
        {
          id: 'a1',
          src: { path: 'photos/a1.jpg' },
          pos: [0, 2, 0],
          q: [0, 0, 0, 1],
          takenAt: '2023-02-21T10:30:48Z',
        },
        {
          id: 'a2',
          src: { path: 'photos/a2.jpg' },
          pos: [0.05, 2, 0],
          q: [0, 0, 0, 1],
          takenAt: '2023-02-21T10:30:55Z',
        },
        { id: 'b', src: { path: 'photos/b.jpg' }, pos: [600, 120, -300], q: [0, 0, 0, 1] },
        { id: 'c', src: { path: 'photos/c.jpg' }, pos: [-700, 90, 400] },
        { id: 'nowhere', src: { path: 'photos/n.jpg' } },
      ],
    };
    const store = createWorkspace();
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect;
    host.append(canvas);
    document.body.append(host);
    const h = handle(canvas);
    h.camera.position.set(0, 2, 50);
    h.camera.lookAt(0, 2, 0);
    h.camera.updateMatrixWorld();
    const lh = await createPhotosAdapter(store).create(site, {
      url: (r) => `aio://project/p/${'path' in r ? r.path : r.hash}`,
      scene: h,
    });
    // stems for the three places (a1 and a2 share one; c has a place but no orientation)
    const stems = h.scene.getObjectByName('photos:site')?.getObjectByName('photo-stems') as
      LineSegments | undefined;
    expect(stems?.geometry.getAttribute('position').count).toBe(6);
    // a click on the a place: one icon with a count of two opens their list
    click(canvas, 100, 100);
    const icons = [...host.querySelectorAll<HTMLElement>('[data-markers=photo] .aio-mk')].filter(
      (e) => e.style.display !== 'none',
    );
    expect(icons.map((e) => e.dataset.count)).toEqual(['2']);
    const list = host.querySelector('[data-testid=marker-list]');
    const rows = [...(list?.querySelectorAll('button') ?? [])];
    expect(rows.map((r) => r.querySelector('b')?.textContent)).toEqual(['a1', 'a2']);
    expect(rows[0]?.querySelector('img')?.getAttribute('src')).toBe('aio://thumb/p/photos/a1.jpg');
    rows[1]?.click();
    expect(store.getState().selection).toEqual({ kind: 'photo', id: 'a2', layer: 'site' });
    expect(host.querySelector('[data-testid=marker-list]')).toBeNull();
    lh.dispose();
    expect(host.querySelector('[data-markers]')).toBeNull();
    host.remove();
  });

  it('rings the marker of a photo moved by hand, not a pinned one', async () => {
    const moved = {
      yawDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      offsetM: [0, 5, 0] as [number, number, number],
    };
    const set: PhotosLayer = {
      kind: 'photos',
      id: 'set',
      name: 'Photos',
      visible: true,
      items: [
        { id: 'moved', src: { path: 'photos/m.jpg' }, pos: [-5, 2, 0] },
        {
          id: 'pinned',
          src: { path: 'photos/p.jpg' },
          pos: [5, 2, 0],
          pin: { ground: [5, 0, 0], eyeM: 2 },
        },
      ],
    };
    const store = createWorkspace();
    store.setState({
      orientation: {
        schema: 'aio.orientation/1',
        updatedAt: '2026-10-21T00:00:00Z',
        photos: { set: { moved, pinned: moved } },
      },
    } as never);
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect;
    host.append(canvas);
    document.body.append(host);
    const h = handle(canvas);
    h.camera.position.set(0, 2, 20);
    h.camera.lookAt(0, 2, 0);
    h.camera.updateMatrixWorld();
    const lh = await createPhotosAdapter(store).create(set, { url: () => '', scene: h });
    click(canvas, 1, 1);
    const icons = [...host.querySelectorAll<HTMLElement>('[data-markers=photo] .aio-mk')].filter(
      (e) => e.style.display !== 'none',
    );
    expect(icons.map((e) => e.dataset.edited)).toEqual(['true', undefined]);
    lh.dispose();
    host.remove();
  });
});
