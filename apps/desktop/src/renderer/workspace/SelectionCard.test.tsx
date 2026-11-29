// @vitest-environment jsdom
import type * as Engine from '@aio/engine';
import type { ComponentInfo } from '@aio/engine';
import type { Issue, ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const light: ComponentInfo = {
  id: 'light-l1-2',
  name: 'Warning light 2',
  category: 'Lighting',
  description: 'Red lens facing south.',
  tag: 'WL-2',
  basis: 'measured',
  status: 'accepted',
  parent: 'flue-1',
  unobserved: ['back', 'top'],
  quality: {
    params: { height: 'measured', lensDiameter: 'inferred', colour: 'user' },
    residualM: 0.012,
    coverage: 0.3,
  },
  dimensions: {
    height: { value: 32.4, unit: 'm' },
    size: { value: [1.2, 0.8], unit: 'm' },
    yawDeg: { value: 270, unit: 'deg' },
  },
};
const flue: ComponentInfo = { id: 'flue-1', name: 'Flue 1', category: 'Structure' };
import { fakeComponentStage } from './__fixtures__/fakeComponentStage';

const stage = fakeComponentStage({ chimney: [flue, light] });
vi.mock('@aio/engine', async (importOriginal) => ({
  ...(await importOriginal<typeof Engine>()),
  getActiveStage: () => stage,
}));

const { SelectionCard, cameraRow, firstPoint, ownFrameOf } = await import('./SelectionCard');

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const manifest = (georef?: unknown) =>
  ({
    schema: 'aio.project/1',
    id: 'p',
    name: 'P',
    crs: { epsg: 32640 },
    origin: [0, 0, 0],
    captures: [],
    layers: [
      {
        kind: 'mesh',
        id: 'chimney',
        name: 'Chimney model',
        visible: true,
        src: { path: 'models/chimney.glb' },
        transform: I,
        ...(georef ? { georef } : {}),
      },
    ],
    severityModels: [],
    classCatalogues: [],
  }) as unknown as ProjectManifest;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | undefined;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  stage.reset();
  workspace.getState().openProject({ id: 'p', root: '/p', manifest: manifest() });
  root = createRoot(host);
  act(() => root?.render(<SelectionCard />));
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  workspace.getState().closeProject();
});
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const selectLight = () => {
  act(() => {
    workspace.getState().select({ kind: 'asset', id: 'light-l1-2', layer: 'chimney' });
  });
};

describe('SelectionCard for an engineering component', () => {
  it('shows the record: id, tag, basis per value, fit, coverage in words, unseen sides', () => {
    selectLight();
    const card = q('component-card');
    const text = card?.textContent ?? '';
    expect(text).toContain('Warning light 2');
    expect(text).toContain('Lighting');
    expect(text).toContain('Red lens facing south.');
    expect(q('component-id')?.textContent).toBe('light-l1-2');
    expect(text).toContain('WL-2');
    expect(q('component-basis')?.textContent).toBe('Measured');
    const values = [...host.querySelectorAll('[data-testid="component-value"]')].map(
      (v) => v.textContent,
    );
    expect(values).toEqual([
      'Height32.4 m · Measured',
      'Size1.2 × 0.8 m',
      'Yaw270°',
      'Lens diameterInferred',
      'ColourSet by you',
    ]);
    expect(q('component-scale')).toBeNull();
    expect(text).toContain('Within 12 mm of the measured points');
    expect(text).toContain('Sparsely covered by the evidence');
    expect(text).not.toMatch(/\d+ ?%/);
    expect(text).toContain('Back, Top');
    expect(text).toContain('Flue 1');
    expect(text).not.toMatch(/[–—]/);
  });

  it('focuses the component through the selection framing and clears', () => {
    selectLight();
    const flyTo = vi.spyOn(workspace.getState(), 'flyTo');
    act(() => q('component-focus')?.click());
    expect(flyTo).toHaveBeenCalledWith({
      kind: 'selection',
      selection: { kind: 'asset', id: 'light-l1-2', layer: 'chimney' },
    });
    flyTo.mockRestore();
    act(() => q('component-clear')?.click());
    expect(workspace.getState().selection).toBeNull();
  });

  it('clears the selection on Escape in the card', () => {
    selectLight();
    const card = q('component-card');
    act(() => {
      card?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(workspace.getState().selection).toBeNull();
  });

  it('labels lengths provisional, never measured metres, while the scale is provisional', () => {
    act(() => {
      workspace.getState().openProject({
        id: 'p',
        root: '/p',
        manifest: manifest({ scale: { factor: 1, status: 'provisional' } }),
      });
    });
    selectLight();
    const values = [...host.querySelectorAll('[data-testid="component-value"]')].map(
      (v) => v.textContent,
    );
    expect(values[0]).toBe('Height32.4 m (provisional scale) · Measured, provisional scale');
    // an angle does not depend on the scale
    expect(values[2]).toBe('Yaw270°');
    expect(q('component-scale')?.textContent).toBe('Provisional: lengths are not yet true metres');
    expect(q('component-basis')?.textContent).toBe('Measured, provisional scale');
  });

  it('says when the engine hides the component and shows it again', () => {
    stage.setNodeVisible('chimney', 'light-l1-2', false);
    selectLight();
    expect(q('component-card')?.textContent).toContain('Hidden in the 3D view');
    act(() => q('component-show')?.click());
    expect(stage.setNodeVisible).toHaveBeenLastCalledWith('chimney', 'light-l1-2', true);
    expect(q('component-card')?.textContent).not.toContain('Hidden in the 3D view');
  });

  it('keeps the list, its search and the focused row from the layer card to a component', () => {
    act(() => {
      workspace.getState().select({ kind: 'layer', id: 'chimney' });
    });
    const search = q('component-search') as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        search,
        'light',
      );
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const rowButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="component-row"][data-id="light-l1-2"] .cl-name',
    );
    act(() => {
      rowButton?.focus();
      rowButton?.click();
    });
    expect(q('component-card')).not.toBeNull();
    expect(q('component-search')).toBe(search);
    expect(search.value).toBe('light');
    expect(document.activeElement).toBe(rowButton);
  });

  it('lists the components when the engineering layer itself is selected', () => {
    act(() => {
      workspace.getState().select({ kind: 'layer', id: 'chimney' });
    });
    expect(q('component-list')).not.toBeNull();
  });

  it('offers Place model on the card of a model layer', async () => {
    const { builder } = await import('../builder/state');
    act(() => {
      workspace.getState().select({ kind: 'layer', id: 'chimney' });
    });
    act(() => q('layer-place-model')?.click());
    expect(builder.getState().align).toEqual({ kind: 'place', layerId: 'chimney' });
    builder.getState().stopAlign();
  });

  it('follows a rebuilt layer: new components and changed values show at once', () => {
    act(() => {
      workspace.getState().select({ kind: 'layer', id: 'chimney' });
    });
    const rows = () =>
      [...host.querySelectorAll('[data-testid="component-row"]')].map((r) =>
        r.getAttribute('data-id'),
      );
    expect(rows()).toEqual(['light-l1-2', 'flue-1']);
    const flue2: ComponentInfo = { id: 'flue-2', name: 'Flue 2', category: 'Structure' };
    act(() => {
      stage.load('chimney', [flue, flue2, light]);
    });
    expect(rows()).toEqual(['light-l1-2', 'flue-1', 'flue-2']);
    // same ids, a corrected value: the card shows the new one
    selectLight();
    act(() => {
      stage.load('chimney', [
        flue,
        flue2,
        { ...light, dimensions: { ...light.dimensions, height: { value: 25, unit: 'm' } } },
      ]);
    });
    const values = [...host.querySelectorAll('[data-testid="component-value"]')].map(
      (v) => v.textContent,
    );
    expect(values[0]).toBe('Height25 m · Measured');
  });

  it('puts the card and a long list in one scrolling host', () => {
    act(() => {
      workspace.getState().select({ kind: 'layer', id: 'chimney' });
    });
    const scroller = host.querySelector('[data-testid="selection-scroll"]');
    expect(scroller).not.toBeNull();
    expect(scroller?.querySelector('[data-testid="component-list"]')).toBeInstanceOf(HTMLElement);
    expect(scroller?.querySelector('section.ctx')).toBeInstanceOf(HTMLElement);
  });

  it('leaves Place model out of a read-only package', async () => {
    const { setAnnotateReadOnly } = await import('@aio/annotate');
    act(() => {
      setAnnotateReadOnly(true);
      workspace.getState().select({ kind: 'layer', id: 'chimney' });
    });
    expect(q('layer-place-model')).toBeNull();
    act(() => {
      setAnnotateReadOnly(false);
    });
    expect(q('layer-place-model')).not.toBeNull();
  });

  it('keeps the plain asset card for a node without a component record', () => {
    act(() => {
      workspace.getState().select({ kind: 'asset', id: 'Pipe_3', layer: 'chimney' });
    });
    expect(q('component-card')).toBeNull();
    expect(host.textContent).toContain('Pipe_3');
  });
});

describe('firstPoint', () => {
  it('reads an issue pin where its lined-up date is drawn', () => {
    const issue = {
      sightings: [{ on: 'mesh', layer: 'chimney', geom: { type: 'spoint', p: [10, 4, 20] } }],
    } as unknown as Issue;
    expect(firstPoint(issue)).toEqual([10, 4, 20]);
    expect(firstPoint(issue, () => ({ eastM: 2, northM: 1 }))).toEqual([12, 4, 19]);
  });
});

describe('the camera row of a clip card', () => {
  const clip = {
    kind: 'video',
    id: 'clip',
    name: 'Clip',
    visible: true,
    src: { path: 'video/clip.mp4' },
    flight: { src: { path: 'flights/clip.json' }, startUtcMs: 0 },
    lens: { model: 'pinhole', hfovDeg: 80, aspect: 1.7778 },
    offsetMs: 0,
  } as Parameters<typeof cameraRow>[0];

  it('offers Align camera to map for a drone clip whose direction was estimated', () => {
    expect(cameraRow(clip, true, null, false)).toHaveLength(1);
  });

  it('offers nothing for the flight video of a space with its own frame: it has no map', () => {
    expect(cameraRow(clip, true, null, true)).toEqual([]);
  });
});

describe('the frame a card prints a position in', () => {
  const tank = { id: 's-a', name: 'Tank 4', crs: { local: 'flyability' }, origin: [0, 0, 0] };
  const yard = { id: 's-y', name: 'Yard', crs: { epsg: 32640 }, origin: [10, 20, 0] };
  const m = { ...manifest(), spaces: [tank, yard] } as ProjectManifest;

  it('is the space of a flight video filed in a space with its own frame', () => {
    expect(ownFrameOf(m, { space: 's-a' })).toBe('Tank 4');
  });

  it('is the project grid for a layer on the map, in a map space or in one no longer listed', () => {
    expect(ownFrameOf(m, {})).toBeNull();
    expect(ownFrameOf(m, { space: 's-y' })).toBeNull();
    expect(ownFrameOf(m, { space: 'gone' })).toBeNull();
  });

  it('is the project itself when its own frame is local', () => {
    const dropped = { ...manifest(), crs: { local: 'flyability' } } as unknown as ProjectManifest;
    expect(ownFrameOf(dropped, {})).toBe('P');
  });
});

describe('the position line of a card in a space with its own frame', () => {
  const tank = { id: 's-a', name: 'Tank 4', crs: { local: 'flyability' }, origin: [0, 0, 0] };
  const photos = (id: string, space?: string) => ({
    kind: 'photos',
    id,
    name: id,
    visible: true,
    items: [{ id: 'p1', src: { path: `${id}/p1.jpg` }, pos: [1.5, 2.25, -3] }],
    ...(space ? { space } : {}),
  });
  const local = {
    ...manifest(),
    spaces: [tank],
    layers: [
      photos('tank-photos', 's-a'),
      photos('site-photos'),
      {
        kind: 'panoramas',
        id: 'tank-panos',
        name: 'tank-panos',
        visible: true,
        items: [{ id: 'o1', src: { path: 'o1.jpg' }, pos: [4, 5, 6], headingDeg: 90 }],
        space: 's-a',
      },
      {
        kind: 'video',
        id: 'tank-video',
        name: 'Flight 1 video',
        visible: true,
        src: { path: 'video/flyability/s-a/f1.mp4' },
        flight: { src: { path: 'imports/flyability/s-a/poses/f1.flight.json' }, startUtcMs: 0 },
        lens: { model: 'ftheta', hfovDeg: 114, aspect: 1.7778 },
        offsetMs: 0,
        space: 's-a',
      },
    ],
  } as unknown as ProjectManifest;
  const open = () => {
    act(() => {
      workspace.getState().openProject({ id: 'p', root: '/p', manifest: local });
    });
  };
  const dt = () => [...host.querySelectorAll('dl.kv dt')].map((e) => e.textContent);

  it('a photo and a panorama of the space print metres of the space, and no map coordinates', () => {
    open();
    // the space's own X, Y and Z (Z up), as a finding's card and the reports print a place there:
    // the view's metres are x, up, south
    for (const [sel, want] of [
      [{ kind: 'photo', id: 'p1', layer: 'tank-photos' }, 'X 1.50 Y 3.00 Z 2.25'],
      [{ kind: 'pano', id: 'o1', layer: 'tank-panos' }, 'X 4.00 Y -6.00 Z 5.00'],
    ] as const) {
      act(() => {
        workspace.getState().select(sel);
      });
      expect(q('card-own-frame')?.textContent.replace(/\s+/g, ' ')).toBe(want);
      expect(dt()[0]).toBe('Local frame of Tank 4');
      expect(dt()).not.toContain('Site frame');
      expect(host.textContent).not.toContain('EPSG');
    }
  });

  it('a photo outside the spaces keeps the site frame and the grid', () => {
    open();
    act(() => {
      workspace.getState().select({ kind: 'photo', id: 'p1', layer: 'site-photos' });
    });
    expect(q('card-own-frame')).toBeNull();
    expect(dt()).toContain('Site frame');
  });

  it("a flight video of the space prints the drone's place in metres of the space", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              samples: [
                { t: 0, pos: [7, 8, 9], q: [0, 0, 0, 1] },
                { t: 1000, pos: [7, 8, 9], q: [0, 0, 0, 1] },
              ],
            }),
        }),
      ),
    );
    open();
    await act(async () => {
      workspace.getState().select({ kind: 'clip', id: 'tank-video' });
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(q('card-own-frame')?.textContent.replace(/\s+/g, ' ')).toBe('X 7.00 Y -9.00 Z 8.00');
    expect(dt()[0]).toBe('Local frame of Tank 4');
    expect(dt()).not.toContain('Site frame');
    // no align row: the flight has no map to be aligned to
    expect(host.textContent).not.toContain('Align camera');
    vi.unstubAllGlobals();
  });
});
