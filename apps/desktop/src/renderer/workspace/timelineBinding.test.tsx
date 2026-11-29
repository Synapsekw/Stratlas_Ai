// @vitest-environment jsdom
import { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// no video file is read here: the lengths are the model's defaults
vi.mock('../media', () => ({ useMedia: () => ({ durations: {}, flights: {} }) }));
vi.mock('../builder/alignSession', () => ({
  jumpToKeyframe: vi.fn(),
  moveKeyframe: vi.fn(),
  timelineKeys: () => undefined,
}));

const { activeSpace, setActiveSpace } = await import('../spaces/activeSpace');
const { useTimelineBinding } = await import('./timelineBinding');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const video = (id: string, startUtcMs: number, space?: string) => ({
  kind: 'video' as const,
  id,
  name: id,
  src: { path: `video/${id}.mp4` },
  flight: { src: { path: `flights/${id}.json` }, startUtcMs },
  lens: { model: 'pinhole' as const, hfovDeg: 80, aspect: 1.7778 },
  offsetMs: 0,
  ...(space ? { space } : {}),
});
const localSpace = (id: string) => ({
  id,
  name: `Tank ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
});
const base = {
  schema: 'aio.project/1' as const,
  id: 'p1',
  name: 'Tank survey',
  crs: { epsg: 32636 },
  origin: [0, 0, 0] as [number, number, number],
  captures: [],
  severityModels: [],
  classCatalogues: [],
};
const mixed = ProjectManifest.parse({
  ...base,
  layers: [
    video('site', 1000),
    video('a1', 2000, 's-a'),
    video('a2', 3000, 's-a'),
    video('b1', 4000, 's-b'),
  ],
  spaces: [localSpace('s-a'), localSpace('s-b')],
});
const single = ProjectManifest.parse({
  ...base,
  layers: [video('a1', 2000, 's-a'), video('a2', 3000, 's-a')],
  spaces: [localSpace('s-a')],
});

/** The clips of the strip's model, as text. */
function Probe() {
  const clips = (useTimelineBinding().model?.clips ?? []).map((c) => c.layerId);
  return <output>{clips.join(' ')}</output>;
}
const shown = () => host.textContent.split(' ').filter(Boolean);

let host: HTMLDivElement;
let root: Root | undefined;
const show = (manifest: ProjectManifest) => {
  act(() => {
    workspace.getState().openProject({ id: 'p1', root: 'x', manifest });
    root = createRoot(host);
    root.render(<Probe />);
  });
};

beforeEach(() => {
  localStorage.clear();
  activeSpace().setState({ byProject: {} });
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  act(() => {
    workspace.getState().closeProject();
  });
});

describe('the footage strip lists the videos of the space on screen', () => {
  it('shows the first space with its own videos, not the whole project', () => {
    show(mixed);
    expect(shown()).toEqual(['a1', 'a2']);
  });

  it('follows the space on screen', () => {
    show(mixed);
    act(() => {
      setActiveSpace('p1', 's-b');
    });
    expect(shown()).toEqual(['b1']);
    act(() => {
      setActiveSpace('p1', 'main');
    });
    expect(shown()).toEqual(['site']);
  });

  it('lists every video of a project that shows one space', () => {
    show(single);
    expect(shown()).toEqual(['a1', 'a2']);
  });
});
