// @vitest-environment jsdom
import type { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalogue, makeIssue, photoSighting, tankModel } from '../testing';
import type { ShapeItem } from './DrawLayer';
import { IssueDetail } from './IssueDetail';
import { IssueRegister } from './IssueRegister';
import { PhotoViewer } from './PhotoViewer';
import { VideoAnnotator } from './VideoAnnotator';
import { AnnotationToolbar } from './AnnotationToolbar';
import { annotateUi, issueSaver, setAnnotateReadOnly } from '../runtime';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no ResizeObserver: a stand-in that never fires.
const noop = () => undefined;
globalThis.ResizeObserver = class {
  observe = noop;
  unobserve = noop;
  disconnect = noop;
};
// jsdom has no layout: scrolling is a no-op.
Element.prototype.scrollIntoView = function scrollIntoView() {
  return undefined;
};

function renderToString(node: ReactNode): string {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  act(() => {
    root.render(node);
  });
  const html = el.innerHTML;
  act(() => {
    root.unmount();
  });
  el.remove();
  return html;
}

const manifest: ProjectManifest = {
  schema: 'aio.project/1',
  id: 'hcl',
  name: 'HCl',
  crs: { epsg: 32639 },
  origin: [0, 0, 0],
  captures: [],
  layers: [
    {
      kind: 'photos',
      id: 'photos',
      name: 'Photos',
      visible: true,
      items: [{ id: 'F01', src: { path: 'photos/F01.jpg' } }],
    },
    {
      kind: 'video',
      id: 'f108',
      name: 'Flight 108',
      visible: true,
      src: { path: 'video/f108.mp4' },
      flight: { src: { path: 'flights/f108.json' }, startUtcMs: 0 },
      lens: { model: 'ftheta', hfovDeg: 114, aspect: 16 / 9 },
      offsetMs: 0,
    },
  ],
  severityModels: [tankModel],
  classCatalogues: [catalogue],
};

describe('components render', () => {
  afterEach(() => {
    workspace.getState().closeProject();
  });

  it('lists issues with codes and model severity colours', () => {
    workspace.getState().openProject({ id: 'hcl', root: 'r', manifest }, [
      makeIssue(),
      makeIssue({
        id: 'b',
        code: 'F02',
        title: 'Roof blisters',
        severity: 3,
        classId: 'blister',
      }),
    ]);
    workspace.getState().select({ kind: 'issue', id: 'b' });
    const html = renderToString(<IssueRegister />);
    expect(html).toContain('F01');
    expect(html).toContain('Roof blisters');
    expect(html).toContain('#e5484d');
    expect(html).toMatch(
      /aria-selected="true"[^>]*data-id="b"|data-id="b"[^>]*aria-selected="true"/,
    );
  });

  it('shows the detail form with workflow buttons', () => {
    workspace
      .getState()
      .openProject({ id: 'hcl', root: 'r', manifest }, [makeIssue({ sightings: [photoSighting] })]);
    const html = renderToString(<IssueDetail issueId="i1" />);
    expect(html).toContain('Mark reviewed');
    expect(html).toContain('Photo F01 · box');
    expect(html).toContain('aio://project/hcl/photos/F01.jpg');
  });

  it('only offers merge targets in the issue’s own space', () => {
    const scoped: ProjectManifest = {
      ...manifest,
      spaces: ['north', 'south'].map((id) => ({
        id,
        name: id,
        crs: { local: 'room' },
        origin: [0, 0, 0],
      })),
      layers: [],
    };
    workspace
      .getState()
      .openProject({ id: 'hcl', root: 'r', manifest: scoped }, [
        makeIssue({ id: 'a', space: 'north' }),
        makeIssue({ id: 'b', code: 'F02', space: 'south' }),
        makeIssue({ id: 'c', code: 'F03', space: 'north' }),
      ]);
    const html = renderToString(<IssueDetail issueId="a" />);
    expect(html).toContain('F03');
    expect(html).not.toContain('F02');
  });

  it('renders the photo viewer, video annotator and 3D toolbar', () => {
    workspace.getState().openProject({ id: 'hcl', root: 'r', manifest }, []);
    expect(renderToString(<PhotoViewer layerId="photos" photoId="F01" />)).toContain(
      'aio://project/hcl/photos/F01.jpg',
    );
    expect(renderToString(<PhotoViewer layerId="photos" photoId="F01" viewOnly />)).toContain(
      'Turn 90 degrees clockwise',
    );
    expect(renderToString(<VideoAnnotator layerId="f108" />)).toContain('Annotate');
    expect(renderToString(<AnnotationToolbar />)).toContain('Cloud box');
  });

  it('in a read-only package shows issues without any edit control or annotation tool', () => {
    workspace
      .getState()
      .openProject({ id: 'hcl', root: 'r', manifest }, [
        makeIssue({ sightings: [photoSighting, photoSighting], note: 'Lining blistered at seam' }),
      ]);
    setAnnotateReadOnly(true);
    try {
      const detail = renderToString(<IssueDetail issueId="i1" />);
      expect(detail).toContain('Lining blistered at seam');
      expect(detail).toContain('Photo F01 · box');
      for (const edit of [
        'Mark reviewed',
        'Delete issue',
        'Merge here',
        '<input',
        '<textarea',
        '<select',
      ]) {
        expect(detail).not.toContain(edit);
      }
      expect(renderToString(<IssueRegister />)).not.toContain('Undo');
      expect(renderToString(<AnnotationToolbar />)).toBe('');
      expect(renderToString(<VideoAnnotator layerId="f108" />)).not.toContain('Annotate');
      const photo = renderToString(<PhotoViewer layerId="photos" photoId="F01" />);
      expect(photo).toContain('aio://project/hcl/photos/F01.jpg');
      expect(photo).not.toContain('Rotated box');
      expect(photo).not.toContain('Turn 90 degrees clockwise');
    } finally {
      setAnnotateReadOnly(false);
    }
  });
});

describe('a finding drawn on a video frame', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    workspace.getState().openProject({ id: 'hcl', root: 'r', manifest }, []);
    workspace.getState().setTime(12_375);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(480);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(270);
    act(() => {
      root.render(
        <div data-video-window="f108">
          <div className="decoder" />
          <div>
            <VideoAnnotator layerId="f108" />
          </div>
        </div>,
      );
    });
  });
  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
    annotateUi.setState({
      pending: null,
      lastClassId: null,
      lastSeverity: null,
      imageTool: 'select',
    });
    issueSaver.cancel();
    workspace.getState().closeProject();
  });

  // VideoWindow installs the decoder in a sibling host after the overlay has mounted.
  function loadVideo(width: number, height: number) {
    const video = document.createElement('video');
    host.querySelector('.decoder')?.append(video);
    Object.defineProperties(video, {
      videoWidth: { value: width },
      videoHeight: { value: height },
      duration: { value: 30 },
    });
    act(() => {
      video.dispatchEvent(new Event('loadedmetadata'));
    });
  }
  function click(text: string) {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === text);
    if (!button) throw new Error('Missing button ' + text);
    act(() => {
      button.click();
    });
  }

  it('moves the controls out of the drawing area without changing the frame or tool', () => {
    loadVideo(160, 120);
    click('Annotate');
    click('Box');
    const bar = host.querySelector<HTMLElement>('[aria-label="Video annotation"]');
    const toggle = () => bar?.querySelector<HTMLButtonElement>('[aria-label^="Move tools"]');
    expect(toggle()?.getAttribute('aria-label')).toBe('Move tools to the bottom');
    act(() => {
      toggle()?.click();
    });
    expect(bar?.style.bottom).toBe('8px');
    expect(toggle()?.getAttribute('aria-label')).toBe('Move tools to the top');
    expect(annotateUi.getState().imageTool).toBe('box');
    expect(workspace.getState().nowMs).toBe(12_375);
    act(() => {
      toggle()?.click();
    });
    expect(bar?.style.bottom).toBe('');
  });

  it('stops on the chosen frame as soon as annotation starts', () => {
    loadVideo(1920, 1080);
    act(() => {
      workspace.getState().play();
    });
    click('Annotate');
    expect(workspace.getState().playing).toBe(false);
  });

  it('does not allow marking a missing frame before the clip loads or outside its duration', () => {
    const toggle = host.querySelector<HTMLButtonElement>('[aria-label="Video annotation"] button');
    expect(toggle?.disabled).toBe(true);
    loadVideo(1920, 1080);
    expect(toggle?.disabled).toBe(false);
    for (const ms of [-100, 30_100]) {
      act(() => {
        workspace.getState().setTime(ms);
      });
      expect(toggle?.disabled).toBe(true);
    }
  });

  it.each([
    { width: 1920, height: 1080, x: 480, y: 216, w: 960, h: 432 },
    // A 4:3 camera has 60 display pixels of empty space on either side.
    { width: 640, height: 480, x: 106.7, y: 96, w: 426.7, h: 192 },
  ])(
    'saves the box in the original $width x $height frame at the paused second',
    ({ width, height, x, y, w, h }) => {
      loadVideo(width, height);
      click('Annotate');
      click('Box');
      const svg = host.querySelector('svg.ann-draw');
      if (!svg) throw new Error('Missing drawing layer');
      svg.setPointerCapture = noop;
      for (const [type, clientX, clientY] of [
        ['pointerdown', 120, 54],
        ['pointerup', 360, 162],
      ] as const) {
        act(() => {
          svg.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY }));
        });
      }
      act(() => host.querySelector<HTMLButtonElement>('.sev-row')?.click());
      click('Create issue');
      const [issue] = workspace.getState().issues;
      expect(issue).toMatchObject({
        status: 'draft',
        source: 'human',
        sightings: [
          { on: 'video', layer: 'f108', track: [{ t: 12.375, geom: { type: 'box', x, y, w, h } }] },
        ],
      });
      expect(workspace.getState().selection).toEqual({ kind: 'issue', id: issue?.id });
      expect(issueSaver.status.state).toBe('pending');
    },
  );
});

describe('the photo viewer with suggestions (Inspect)', () => {
  type ViewerProps = Partial<Parameters<typeof PhotoViewer>[0]>;
  type ToStage = (p: { x: number; y: number }) => { x: number; y: number };
  let host: HTMLDivElement;
  let root: Root;
  const BOX = { type: 'box', x: 100, y: 100, w: 50, h: 40 } as const;
  // the toolbar of a viewer with no new props: five tools, a separator, Fit and Rotate
  const BEFORE = 8;

  beforeEach(() => {
    // jsdom has no layout or pointer capture: a 400 x 300 stage
    Element.prototype.setPointerCapture = () => undefined;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 400 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      value: 300,
    });
    workspace
      .getState()
      .openProject({ id: 'hcl', root: 'r', manifest }, [makeIssue({ sightings: [photoSighting] })]);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
    workspace.getState().closeProject();
  });

  const renderViewer = (props: ViewerProps) => {
    act(() => {
      root.render(<PhotoViewer layerId="photos" photoId="F01" {...props} />);
    });
  };
  // the photo arrives: 800 x 600 pixels
  const loaded = () => {
    const img = host.querySelector<HTMLImageElement>('img.ann-img');
    if (!img) throw new Error('no photo');
    Object.defineProperty(img, 'naturalWidth', { value: 800 });
    Object.defineProperty(img, 'naturalHeight', { value: 600 });
    act(() => {
      img.dispatchEvent(new Event('load'));
    });
  };
  const pointer = (
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    at: { x: number; y: number },
  ) => {
    act(() => {
      host
        .querySelector('svg')
        ?.dispatchEvent(
          new MouseEvent(type, { bubbles: true, clientX: at.x, clientY: at.y, button: 0 }),
        );
    });
  };
  // the overlay hands out the image to stage mapping, used here to aim the clicks
  const capture = () => {
    const ref: { f: ToStage | null } = { f: null };
    const overlay = (f: ToStage) => {
      ref.f = f;
      return null;
    };
    const toStage: ToStage = (p) => {
      if (!ref.f) throw new Error('no overlay');
      return ref.f(p);
    };
    return { overlay, toStage };
  };

  it('keeps linked Inspector photos selectable without treating their frames as editable marks', () => {
    const photo = { on: 'image', layer: 'photos', photo: 'F01' } as const;
    const frame = { type: 'box', x: 0, y: 0, w: 800, h: 600 } as const;
    const finding = makeIssue({
      source: 'import',
      severity: 'uncertain',
      external: {
        source: 'flyability',
        poi: 'poi',
        snapshots: ['F01'],
        locationCheck: 'unchecked',
        wallDistanceM: null,
        hitDistanceM: null,
      },
      sightings: [
        { ...photo, geom: frame },
        { ...photo, geom: BOX },
        { ...photo, geom: { type: 'point', x: 560, y: 280 } },
      ],
    });
    workspace.getState().openProject({ id: 'hcl', root: 'r', manifest }, [finding]);
    workspace.getState().select({ kind: 'issue', id: finding.id });
    renderViewer({ look: 'detections' });
    loaded();
    expect(host.querySelectorAll('svg .shape')).toHaveLength(2);
    expect(host.querySelector('svg .shape')?.closest('g')?.style.getPropertyValue('--c')).toBe(
      '#00efff',
    );
    renderViewer({ viewOnly: true });
    expect(host.querySelectorAll('svg .shape')).toHaveLength(2);
    expect(host.querySelectorAll('svg .halo')).toHaveLength(2);
    expect(workspace.getState().issues[0]?.sightings).toEqual(finding.sightings);
  });

  it.each([
    { frame: 'room', expected: ['F01', 'F04'] },
    { frame: 'local project', expected: ['F01', 'F04'] },
    { frame: 'map', expected: ['F01', 'F02 (3D)', 'F04'] },
  ])('shows exact photo markings and only eligible 3D pins in a $frame', ({ frame, expected }) => {
    const local = { local: 'flyability' };
    const space = frame === 'room' ? 'north' : undefined;
    const m: ProjectManifest = {
      ...manifest,
      crs: frame === 'local project' ? local : manifest.crs,
      spaces: ['north', 'south'].map((id) => ({
        id,
        name: id,
        crs: local,
        origin: manifest.origin,
      })),
      layers: [
        {
          kind: 'photos',
          id: 'photos',
          name: 'Photos',
          space,
          visible: true,
          items: [
            {
              id: 'F01',
              src: { path: 'photos/F01.jpg' },
              pos: [0, 0, 0],
              q: [0, 0, 0, 1],
              lens: { model: 'ftheta', hfovDeg: 114, aspect: 4 / 3 },
            },
            { id: 'other', src: { path: 'photos/other.jpg' } },
          ],
        },
        {
          kind: 'pointcloud',
          id: 'scan',
          name: 'Scan',
          space,
          visible: true,
          format: 'copc',
          src: { path: 'scan.laz' },
        },
        {
          kind: 'pointcloud',
          id: 'south-scan',
          name: 'South',
          space: 'south',
          visible: true,
          format: 'copc',
          src: { path: 'south.laz' },
        },
      ],
    };
    // Both points project inside the photo. Only F01 and F04 were marked on this exact image.
    workspace.getState().openProject({ id: 'hcl', root: 'r', manifest: m }, [
      makeIssue({ sightings: [photoSighting] }),
      makeIssue({
        id: 'second',
        code: 'F02',
        sightings: [
          { on: 'pointcloud', layer: 'scan', geom: { type: 'point3', p: [0, 0, -3] } },
          { on: 'image', layer: 'photos', photo: 'other', geom: BOX },
        ],
      }),
      makeIssue({
        id: 'third',
        code: 'F03',
        sightings: [
          { on: 'pointcloud', layer: 'south-scan', geom: { type: 'point3', p: [1, 0, -3] } },
        ],
      }),
      makeIssue({
        id: 'fourth',
        code: 'F04',
        sightings: [{ on: 'image', layer: 'photos', photo: 'F01', geom: BOX }],
      }),
    ]);
    renderViewer({ look: 'detections' });
    loaded();
    const labels = () => [...host.querySelectorAll('svg text')].map((el) => el.textContent).sort();
    expect(labels()).toEqual(expected);
    renderViewer({ viewOnly: true, projected: false });
    expect(labels()).toEqual(['F01', 'F04']);
  });

  it('draws extra shapes dashed after the issue shapes and reports their clicks', () => {
    const onExtraSelect = vi.fn();
    const { overlay, toStage } = capture();
    const extra: ShapeItem = { key: 'det:d1', geom: BOX, color: 'var(--warn)', dashed: true };
    renderViewer({ extraShapes: () => [extra], onExtraSelect, overlay });
    loaded();
    const ai = host.querySelector('svg .shape.ai');
    expect(ai).not.toBeNull();
    // drawn last, after the issue's own shape
    const shapes = [...host.querySelectorAll('svg .shape')];
    expect(shapes).toHaveLength(2);
    expect(shapes[1]).toBe(ai);
    const mid = toStage({ x: 125, y: 120 });
    pointer('pointerdown', mid);
    pointer('pointerup', mid);
    expect(onExtraSelect).toHaveBeenCalledWith('det:d1');
    expect(workspace.getState().selection).toBeNull();
  });

  it('reports the edit of an editable extra shape to onExtraEdit, not to the issues', () => {
    const onExtraEdit = vi.fn();
    const { overlay, toStage } = capture();
    renderViewer({
      extraShapes: () => [
        {
          key: 'det:d1',
          geom: BOX,
          color: 'var(--warn)',
          dashed: true,
          selected: true,
          editable: true,
        },
      ],
      onExtraEdit,
      overlay,
    });
    loaded();
    // move the whole box 10 photo pixels to the right
    pointer('pointerdown', toStage({ x: 125, y: 120 }));
    pointer('pointermove', toStage({ x: 135, y: 120 }));
    pointer('pointerup', toStage({ x: 135, y: 120 }));
    expect(onExtraEdit).toHaveBeenCalledTimes(1);
    const [key, geom] = onExtraEdit.mock.calls[0] as [string, { type: string; x: number }];
    expect(key).toBe('det:d1');
    expect(geom.type).toBe('box');
    expect(geom.x).toBeCloseTo(110);
    expect(workspace.getState().issues[0]?.sightings).toEqual([photoSighting]);
  });

  it('renders as before without the new props (Lightbox)', () => {
    renderViewer({});
    loaded();
    expect(host.querySelector('svg .shape.ai')).toBeNull();
    expect(host.querySelector('svg.det-look')).toBeNull();
    expect(host.querySelectorAll('svg .shape')).toHaveLength(1);
    const toolbar = host.querySelector('[role="toolbar"][aria-label="Photo annotation tools"]');
    expect(toolbar?.children).toHaveLength(BEFORE);
  });

  it('puts the extra controls at the end of the toolbar and passes the look on', () => {
    renderViewer({ toolbarExtra: <button type="button">Ask AI</button>, look: 'detections' });
    loaded();
    const toolbar = host.querySelector('[role="toolbar"]');
    expect(toolbar?.lastElementChild?.textContent).toBe('Ask AI');
    expect(host.querySelector('svg.det-look')).not.toBeNull();
  });

  it('places the overlay with the view transform', () => {
    renderViewer({
      overlay: (toStage) => {
        const p = toStage({ x: 200, y: 100 });
        return <div data-testid="pin" style={{ left: p.x, top: p.y }} />;
      },
    });
    expect(host.querySelector('[data-testid="pin"]')).toBeNull();
    loaded();
    const img = host.querySelector<HTMLImageElement>('img.ann-img');
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(
      img?.style.transform ?? '',
    );
    if (!m) throw new Error('no view transform');
    const [x, y, scale] = [Number(m[1]), Number(m[2]), Number(m[3])];
    expect(scale).not.toBe(1);
    const pin = host.querySelector<HTMLElement>('[data-testid="pin"]');
    expect(parseFloat(pin?.style.left ?? '')).toBeCloseTo(200 * scale + x);
    expect(parseFloat(pin?.style.top ?? '')).toBeCloseTo(100 * scale + y);
  });
});
