// @vitest-environment jsdom
import { defaultSurveySettings } from '@aio/schema';
import { frameOf } from '../survey/measureScene';
import type { SceneHandle } from '@aio/engine';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Mesh, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { siteCursorText, siteDisplay } from '../survey/SiteSettings';
import { cursorFrameLabel, cursorReadoutText, elevationText, useSceneCursor } from './SceneCursor';

describe('cursor elevation', () => {
  it('cursor without site settings formats through formatQuantity', () => {
    expect(elevationText(12.34)).toBe('12.3 m');
  });

  it('cursor follows feet', () => {
    const s = defaultSurveySettings();
    siteDisplay.setState({
      exists: true,
      settings: { ...s, units: { ...s.units, distance: 'ft' } },
      transformer: null,
      projector: null,
    });
    expect(siteCursorText(100, 200, 10)).toContain('32.808');
    siteDisplay.setState({ exists: false, settings: null });
  });
});

describe('cursor in a local space', () => {
  const local = frameOf({ crs: { local: 'flyability' }, origin: [0, 0, 0] });
  const utm = frameOf({ crs: { epsg: 32640 }, origin: [500000, 2700000, 0] });

  it('names the frame by the active space, not the project', () => {
    expect(cursorFrameLabel({ local: 'flyability' })).toBe('Local frame');
    expect(cursorFrameLabel({ epsg: 32640 })).toBe('UTM 40N · WGS84');
  });

  it('reads plain metres on X, Y, Z from the origin: file x east, y north, z up', () => {
    // scene point (x east, y up, z south) -> file (x, -z, y)
    expect(cursorReadoutText(local, [1.5, 3, -2])).toBe('X 1.50  Y 2.00  Z 3.00');
  });

  it('keeps the easting and northing of a georeferenced frame', () => {
    expect(cursorReadoutText(utm, [10, 4, -20])).toContain('E 500 010.0');
  });
});

it('clears local coordinates when the pointer leaves a wall for the navigation plane', () => {
  const object = new Mesh();
  const scene = {
    camera: new PerspectiveCamera(),
    clippingPlanes: [],
    raycast: () => ({ object, point: new Vector3(1, 2, -3), distance: 4 }),
  } as unknown as SceneHandle;
  function Readout() {
    const { cursor, onMove } = useSceneCursor(() => scene);
    return <div onPointerMove={onMove}>{cursor ?? 'empty'}</div>;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  const old = workspace.getState().project;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let tick: FrameRequestCallback = () => undefined;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    tick = cb;
    return 1;
  });
  const move = () => {
    act(() => {
      host.firstElementChild?.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
      tick(0);
    });
  };
  try {
    workspace.setState({
      project: {
        id: 'cursor',
        root: '',
        manifest: {
          id: 'cursor',
          name: 'Cursor',
          origin: [0, 0, 0],
          crs: { local: 'room' },
          layers: [
            {
              id: 'wall',
              kind: 'mesh',
              name: 'Wall',
              visible: true,
              src: { path: 'wall.glb' },
              transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
            },
          ],
          schema: 'aio.project/1',
          severityModels: [],
          classCatalogues: [],
          captures: [],
        },
      },
    });
    act(() => {
      root.render(<Readout />);
    });
    if (host.firstElementChild)
      host.firstElementChild.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    move();
    expect(host.textContent).toBe('empty');
    object.userData.aioLayer = 'wall';
    move();
    expect(host.textContent).toContain('X 1.00');
    object.name = 'env:ground';
    move();
    expect(host.textContent).toBe('empty');
  } finally {
    act(() => {
      root.unmount();
    });
    workspace.setState({ project: old });
    vi.unstubAllGlobals();
  }
});
