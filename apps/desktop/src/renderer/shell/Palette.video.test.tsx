// @vitest-environment jsdom
import { ProjectManifest } from '@aio/schema';
import type { Command, PaletteCommand } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  commands: [] as Command[],
  startAlign: vi.fn(),
  alignCamera: vi.fn(),
}));
vi.mock('@aio/ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  CommandPalette: ({ commands }: { commands: PaletteCommand[] }) => {
    h.commands = commands;
    return null;
  },
}));
vi.mock('../builder/alignSession', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  alignCamera: { getState: () => ({ start: h.alignCamera }) },
}));
import { builder } from '../builder/state';
import { shell } from '../shell';
import { activeSpace, setActiveSpace } from '../spaces/activeSpace';
import { setCloudsVisible } from '../workspace/tools/cloud';
import { Palette } from './Palette';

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
/** A drone clip on the map and a flight video in a tank with its own frame. */
const mixed = ProjectManifest.parse({
  schema: 'aio.project/1',
  id: 'p',
  name: 'Site',
  crs: { epsg: 32636 },
  origin: [0, 0, 0],
  captures: [],
  severityModels: [],
  classCatalogues: [],
  layers: [video('site', 1000), video('tank-1', 2000, 's-a')],
  spaces: [{ id: 's-a', name: 'Tank', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
});
const REASON = 'Needs map coordinates. This space has its own frame.';
const TOOLS = ['builder:calibrate-video', 'builder:align-camera'];

let host: HTMLDivElement;
let root: Root | undefined;
const cmd = (id: string) => h.commands.find((c) => c.id === id) as PaletteCommand | undefined;
function mount() {
  shell.setState({ paletteOpen: true } as never);
  act(() => {
    root = createRoot(host);
    root.render(<Palette />);
  });
}

beforeEach(() => {
  localStorage.clear();
  activeSpace().setState({ byProject: {} });
  host = document.createElement('div');
  document.body.append(host);
  h.commands = [];
  h.startAlign.mockClear();
  h.alignCamera.mockClear();
  builder.setState({ startAlign: h.startAlign } as never);
  act(() => {
    workspace.getState().openProject({ id: 'p', root: 'x', manifest: mixed });
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  act(() => {
    workspace.getState().closeProject();
  });
});

describe('palette tools and the space on screen', () => {
  it('offers video layers from the current space only', () => {
    mount();
    expect(cmd('layer:tank-1')).toBeDefined();
    expect(cmd('layer:site')).toBeUndefined();
    act(() => {
      setActiveSpace('p', 'main');
    });
    expect(cmd('layer:site')).toBeDefined();
    expect(cmd('layer:tank-1')).toBeUndefined();
  });

  it('lists only the current room scans and restores its flight selection when colouring them', () => {
    workspace.getState().replaceManifest(
      ProjectManifest.parse({
        ...mixed,
        layers: ['merged', 'flight', 'outside'].map((id) => ({
          kind: 'pointcloud',
          id,
          name: id,
          format: 'copc',
          src: { path: id + '.copc.laz' },
          visible: id === 'merged',
          ...(id === 'outside' ? {} : { space: 's-a' }),
        })),
      }),
    );
    workspace.getState().applyVisibility(['flight'], ['merged']);
    setCloudsVisible(false);
    mount();
    expect(cmd('layer:flight')).toBeDefined();
    expect(cmd('layer:outside')).toBeUndefined();
    act(() => cmd('cloud-colour:height')?.run());
    expect(workspace.getState().hidden).toEqual({ merged: true, outside: true });
    act(() => {
      setActiveSpace('p', 'main');
    });
    expect(cmd('layer:flight')).toBeUndefined();
    expect(cmd('layer:outside')).toBeDefined();
  });

  it('greys Calibrate and Align camera with the reason while a space with its own frame is on screen', () => {
    // the tank is the first listed space: it is on screen
    mount();
    for (const id of TOOLS) {
      expect(cmd(id)?.disabled, id).toBe(true);
      expect(cmd(id)?.hint, id).toBe(REASON);
      act(() => cmd(id)?.run());
    }
    expect(h.startAlign).not.toHaveBeenCalled();
    expect(h.alignCamera).not.toHaveBeenCalled();
  });

  it('runs them on the clip of the space on screen, never on one of another space', () => {
    setActiveSpace('p', 'main');
    // the active clip is the tank's: outside the spaces the drone clip is the one to fit
    workspace.getState().setActiveClip('tank-1');
    mount();
    for (const id of TOOLS) {
      expect(cmd(id)?.disabled, id).toBeFalsy();
      act(() => cmd(id)?.run());
    }
    expect(h.startAlign).toHaveBeenCalledWith({ kind: 'video', layerId: 'site' });
    expect(h.alignCamera).toHaveBeenCalledWith('site');
  });
});
