// @vitest-environment jsdom
import { DEFAULT_SECTION, setActiveScene, type EngineStage, type SectionState } from '@aio/engine';
import { Issue, ProjectManifest, type Vec3 } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Box3, BoxGeometry, Mesh, MeshBasicMaterial, Scene, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setActiveSpace } from '../../spaces/activeSpace';
import { CutawayTab } from '../CutawayTool';
import { useEngineStage } from '../StageTools';
import { stagePrefs } from '../stagePrefs';
import { cutaway, useCutaway } from '../useCutaway';
import { SectionPanel } from './measure';
import { useRoomSections } from './roomSections';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const manifest = ProjectManifest.parse({
  schema: 'aio.project/1',
  id: 'p1',
  name: 'Survey',
  crs: { epsg: 32640 },
  origin: [0, 0, 0],
  captures: [],
  severityModels: [],
  classCatalogues: [],
  spaces: ['a', 'b', 'c'].map((id) => ({
    id,
    name: id,
    crs: { local: 'flyability' },
    origin: [0, 0, 0],
  })),
  layers: [
    ...['a', 'b'].map((space) => ({
      kind: 'pointcloud',
      id: 'scan-' + space,
      space,
      name: space,
      format: 'copc',
      src: { path: space + '.laz' },
    })),
    {
      kind: 'mesh',
      id: 'model',
      space: 'c',
      name: 'Model',
      src: { path: 'model.glb' },
      transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    },
  ],
});
function finding(id: string, space: string, p: Vec3): Issue {
  return Issue.parse({
    id,
    code: id,
    title: id,
    classId: 'c',
    severityModelId: 'm',
    severity: 'uncertain',
    status: 'draft',
    note: '',
    author: 'a',
    source: 'human',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z',
    sightings: [{ on: 'pointcloud', layer: 'scan-' + space, geom: { type: 'point3', p } }],
  });
}
const findings = [
  finding('F01', 'a', [13.125, 9.127, 28.75]),
  finding('F02', 'a', [4, -115.632, 10]),
  finding('F03', 'b', [50, 430, 400]),
];

function makeStage() {
  const listeners = new Set<() => void>();
  const stage = {
    scene: new Scene(),
    requestRender: () => undefined,
    onFrame() {
      return () => undefined;
    },
    section: { ...DEFAULT_SECTION },
    camera: { position: new Vector3(3, 2, 3) },
    controls: { target: new Vector3() },
    sectionOrigin: () => new Vector3(10, -31, 20),
    contentBounds: () => new Box3(new Vector3(-22, -62, -5), new Vector3(42, 0, 45)),
    setTool: () => undefined,
    setViewPreset: () => undefined,
    onStateChange(cb: () => void) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    setSection(patch: Partial<SectionState>) {
      stage.section = { ...stage.section, ...patch };
      for (const notify of listeners) notify();
    },
  };
  return stage as unknown as EngineStage;
}

let root: Root;
let host: HTMLDivElement;
let stage: EngineStage;

function Controls({ asset }: { asset: boolean }) {
  const engine = useEngineStage();
  useCutaway(engine);
  useRoomSections(engine);
  return asset ? <CutawayTab /> : engine && <SectionPanel stage={engine} />;
}
const render = (cutaway = false) => {
  act(() => {
    root.render(<Controls asset={cutaway} />);
  });
};
const button = (label: string) => {
  const b = [...host.querySelectorAll('button')].find((el) => el.textContent.trim() === label);
  if (!b) throw new Error('Missing button ' + label);
  return b;
};
const click = (label: string) => {
  act(() => {
    button(label).click();
  });
};
const offset = () => {
  const slider = host.querySelector<HTMLInputElement>('[data-testid="section-offset"]');
  if (!slider) throw new Error('Missing section offset');
  return slider;
};
const changeRoom = (id: string) => {
  act(() => {
    setActiveSpace('p1', id);
  });
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  stage = makeStage();
  setActiveScene(stage);
  setActiveSpace('p1', 'a');
  workspace.getState().openProject({ id: 'p1', root: 'r', manifest }, findings);
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  setActiveScene(null);
  workspace.getState().closeProject();
  stagePrefs.setState({ byProject: {} });
});

describe('section controls', () => {
  it('restores each room independently, even when the stage is parked and resumed', () => {
    render();
    act(() => {
      stage.setSection({ enabled: true, mode: 'horizontal', offset: -23.1, flip: true });
    });
    const first = { ...stage.section };
    changeRoom('b');
    expect(stage.section).toEqual(DEFAULT_SECTION);
    act(() => {
      stage.setSection({ enabled: true, bearingDeg: 49, offset: 5.2 });
    });
    const second = { ...stage.section };
    act(() => {
      root.render(null);
    });
    changeRoom('a');
    render();
    expect(stage.section).toEqual(first);
    expect(button('Horizontal').getAttribute('aria-pressed')).toBe('true');
    changeRoom('b');
    expect(stage.section).toEqual(second);
    act(() => {
      stage.setSection({ enabled: false });
    });
    changeRoom('a');
    expect(stage.section).toEqual(first);
    changeRoom('b');
    expect(stage.section.enabled).toBe(false);
  });
  it('forgets all rooms on another open, including a new project with the same IDs', () => {
    render();
    click('Horizontal');
    changeRoom('b');
    click('Vertical');
    act(() => {
      workspace.getState().openProject({ id: 'p1', root: 'other', manifest }, findings);
    });
    expect(stage.section).toEqual(DEFAULT_SECTION);
    changeRoom('a');
    expect(stage.section).toEqual(DEFAULT_SECTION);
  });
  it('travels beyond each extreme in the active room without including distant rooms', () => {
    render();
    click('Horizontal');
    expect(Number(offset().min)).toBeLessThan(-84.632);
    expect(Number(offset().max)).toBeGreaterThan(40.127);
    expect(Number(offset().max)).toBeLessThan(41);
    click('Vertical');
    expect(Number(offset().min)).toBeLessThan(-32);
    expect(Number(offset().max)).toBeGreaterThan(32);
    expect(Number(offset().max)).toBeLessThan(33);
  });
  it('uses only local sightings for travel and the selected cut when a mesh is in another room', () => {
    const mixed = finding('F04', 'a', [20, 16.25, 12]);
    mixed.sightings.push({
      on: 'mesh',
      layer: 'model',
      geom: { type: 'spoint', p: [0, 900, 0], n: [0, 1, 0] },
    });
    workspace.getState().upsertIssue(mixed);
    workspace.getState().select({ kind: 'issue', id: mixed.id });
    render();
    click('Horizontal');
    expect(Number(offset().max)).toBeGreaterThan(47.25);
    expect(Number(offset().max)).toBeLessThan(48);
    click('Cut through F04');
    expect(stage.section.offset).toBeCloseTo(47.25, 9);
  });
  it('moves the live cut past both end findings and flips without moving the plane', () => {
    render();
    click('Horizontal');
    const slider = offset();
    const move = (value: string) => {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          slider,
          value,
        );
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    move(slider.min);
    expect(stage.section.offset).toBeLessThan(-84.632);
    move(slider.max);
    const end = stage.section.offset;
    expect(end).toBeGreaterThan(40.127);
    act(() => {
      host.querySelector<HTMLInputElement>('[data-testid="section-flip"]')?.click();
    });
    expect(stage.section).toMatchObject({ offset: end, flip: true, enabled: true });
    expect(slider.getAttribute('aria-valuetext')).toBe(end.toFixed(2) + ' m');
  });
  it('places a cut through the selected finding without rounding its position or changing the kept side', () => {
    workspace.getState().select({ kind: 'issue', id: 'F01' });
    stage.setSection({ mode: 'horizontal', flip: true });
    render();
    click('Cut through F01');
    expect(stage.section.offset).toBeCloseTo(40.127, 9);
    expect(stage.section).toMatchObject({ enabled: true, flip: true });
    act(() => {
      stage.setSection({ mode: 'vertical', bearingDeg: 135 });
    });
    click('Cut through F01');
    expect(stage.section.offset).toBeCloseTo(11.875 / Math.SQRT2, 9);
    changeRoom('b');
    expect(host.textContent).not.toContain('Cut through F01');
  });
  it('uses the live plane in a cloud room even when another room has a mesh', () => {
    render(true);
    expect(host.textContent).toMatch(/mesh/i);
    expect(host.querySelectorAll('button')).toHaveLength(2);
    click('Cut');
    expect(stage.section).toMatchObject({ enabled: true, bearingDeg: 135 });
    expect(button('Cut').getAttribute('aria-pressed')).toBe('true');
    click('Horizontal');
    expect(stage.section.mode).toBe('horizontal');
    click('Off');
    expect(stage.section.enabled).toBe(false);
    expect(stagePrefs.getState().byProject.p1?.cutaway).toBeUndefined();
  });
  it('keeps mesh opacity and the existing mesh Cut mode available in a model room', () => {
    changeRoom('c');
    render(true);
    click('Transparent');
    expect(host.querySelector('input[type="range"]')?.getAttribute('aria-label')).toBe('Opacity');
    click('Cut');
    expect(stagePrefs.getState().byProject.p1?.cutaway?.mode).toBe('cut');
  });
  it('releases mesh effects on leaving the model room without hiding either scan', () => {
    const model = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    model.name = 'layer:model';
    stage.scene.add(model);
    changeRoom('c');
    render(true);
    click('Transparent');
    expect(model.material.opacity).toBeCloseTo(0.3);
    expect(workspace.getState().hidden).toEqual({});
    changeRoom('a');
    expect(model.material.opacity).toBe(1);
    expect(cutaway.getState().engaged).toBe(false);
    click('Cut');
    expect(stage.section.enabled).toBe(true);
    expect(workspace.getState().hidden).toEqual({});
  });
});
