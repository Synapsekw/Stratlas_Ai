// @vitest-environment jsdom
import type { SceneHandle } from '@aio/engine';
import {
  BufferGeometry,
  Group,
  Line,
  Mesh,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Scene,
  Vector3,
} from 'three';
import { expect, it } from 'vitest';
import { frameHit, rigHit } from './droneHits';

it('passes through cut video paths and frame graphics while retaining visible picks', () => {
  const pane = document.createElement('div');
  pane.getBoundingClientRect = () => new DOMRect(0, 0, 800, 800);
  const camera = new PerspectiveCamera(90, 1, 0.1, 100);
  camera.position.z = 10;
  camera.updateMatrixWorld();
  const scene = new Scene();
  const rig = new Group();
  rig.name = 'VideoRig';
  const line = new Line(
    new BufferGeometry().setFromPoints([new Vector3(-5, 0, 0), new Vector3(5, 0, 0)]),
  );
  line.userData.videoLayer = 'clip';
  const frame = new Mesh(new PlaneGeometry(10, 4));
  frame.name = 'DirectionFrame';
  frame.visible = false;
  rig.add(line, frame);
  scene.add(rig);
  const plane = new Plane(new Vector3(1, 0, 0), 0);
  const h = { scene, camera, clippingPlanes: [plane] } as unknown as SceneHandle;
  expect(rigHit(h, pane, 300, 400)).toBeNull();
  expect(rigHit(h, pane, 500, 400)).toMatchObject({ kind: 'path', layerId: 'clip' });
  line.visible = false;
  frame.visible = true;
  expect(frameHit(h, pane, 300, 400)).toBe(false);
  expect(frameHit(h, pane, 500, 400)).toBe(true);
  plane.negate();
  expect(frameHit(h, pane, 300, 400)).toBe(true);
  expect(rigHit(h, pane, 500, 400)).toBeNull();
  h.clippingPlanes.length = 0;
  expect(rigHit(h, pane, 500, 400)).toMatchObject({ kind: 'frame' });
});
