// @vitest-environment jsdom
import { createStore } from 'zustand/vanilla';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ set: vi.fn() }));
// the switch itself is only watched; the store of the space on screen is the real one
vi.mock('./activeSpace', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  setActiveSpace: h.set,
}));

import { annotateUi } from '@aio/annotate';
import { ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { activeSpace } from './activeSpace';

import { alignCamera, photoAlign, positionEdit } from '../builder/alignSession';
import { moveSession } from '../flyability/movePoint';
import { lineUpApp, type LineUpStore } from '../lineup/lineUpStore';
import { cleanup } from '../pointcloud/cleanupStore';
import { roadStore } from '../road/store';
import { shell } from '../shell';
import { measureStore } from '../survey/measureStore';
import { connectSpaceWork, endSpaceWork, readSpaceBusy, readSpaceUnsaved } from './spaceWork';
import { spaceBusy, spaceHoldsUnsaved, switchSpace } from './switchGuard';

/** Each tool that counts as open, by the state its own panel reads, and how to open it here. */
const OPENERS: Record<string, [string, () => void]> = {
  'a measuring tool': [
    'measure',
    () => {
      measureStore.setState({ tool: { tool: 'distance', template: null, picks: {} } });
    },
  ],
  'a drawing under way': [
    'measure',
    () => {
      measureStore.setState({ draw: {} as never });
    },
  ],
  'a measurement whose points are edited': [
    'measure',
    () => {
      measureStore.setState({ editing: {} as never });
    },
  ],
  "the road's measure on the map": [
    'measure',
    () => {
      roadStore.setState({ measure: { mode: 'distance' as never, vertices: [[1, 2]] as never } });
    },
  ],
  'the annotation tools': [
    'annotate',
    () => {
      shell.setState({ annotating: true });
    },
  ],
  'a photo annotation awaiting confirmation': [
    'annotate',
    () => {
      annotateUi.setState({
        pending: {
          sighting: {
            on: 'image',
            layer: 'old',
            photo: 'photo',
            geom: { type: 'point', x: 1, y: 1 },
          },
        },
      });
    },
  ],
  'Move point': [
    'move-point',
    () => {
      moveSession.setState({ issueId: 'i1' });
    },
  ],
  "Edit position's panel": [
    'position-edit',
    () => {
      positionEdit.setState({ panel: { mode: 'many' } as never });
    },
  ],
  'a photo being aligned to the map': [
    'position-edit',
    () => {
      photoAlign.setState({ session: {} as never });
    },
  ],
  'a clip being aligned to the map': [
    'position-edit',
    () => {
      alignCamera.setState({
        session: { layerId: 'v1', original: [], keys: [], trial: null, history: [] } as never,
      });
    },
  ],
  'the line-up step': [
    'line-up',
    () => {
      lineUpApp.getState().store?.setState({ dialog: { a: 'd1', b: 'd2' } as never });
    },
  ],
  'the clean-up panel': [
    'clean-up',
    () => {
      cleanup.store.setState({ panelOpen: true });
    },
  ],
  'a clean-up selection that waits': [
    'clean-up',
    () => {
      cleanup.store.setState({ pending: {} as never });
    },
  ],
  'a clean-up run under way': [
    'clean-up',
    () => {
      cleanup.store.setState({ busy: 'noise' });
    },
  ],
};

/** A line-up step with only what is read and closed here. */
const lineUpStep = () => {
  const step = createStore<Pick<LineUpStore, 'dialog' | 'close'>>()((set) => ({
    dialog: null,
    close: () => {
      set({ dialog: null });
    },
  }));
  return step as never;
};

const closeAll = () => {
  measureStore.setState({ tool: null, draw: null, editing: null });
  roadStore.setState({ measure: { mode: null, vertices: [] } });
  shell.setState({ annotating: false });
  annotateUi.setState({ pending: null });
  moveSession.setState({ issueId: null });
  positionEdit.setState({ panel: null });
  photoAlign.setState({ session: null });
  alignCamera.setState({ session: null });
  cleanup.store.setState({ panelOpen: false, pending: null, busy: null });
};

let stop: () => void = () => undefined;
beforeEach(() => {
  h.set.mockClear();
  closeAll();
  lineUpApp.setState({ store: lineUpStep() });
  stop = connectSpaceWork();
});
afterEach(() => {
  stop();
  closeAll();
  lineUpApp.setState({ store: null });
  workspace.setState({ project: null } as never);
  activeSpace().setState({ byProject: {} });
});

describe('what counts as an open tool', () => {
  it('nothing is open in an app at rest', () => {
    expect(readSpaceBusy()).toBeNull();
    lineUpApp.setState({ store: null });
    expect(readSpaceBusy()).toBeNull();
  });

  it.each(Object.entries(OPENERS))('%s is open work', (_name, [busy, open]) => {
    open();
    expect(readSpaceBusy()).toBe(busy);
    // the guard reads the same, and keeps the space
    expect(spaceBusy()).toBe(busy);
    expect(switchSpace('p1', 's-b')).toBe(false);
    expect(h.set).not.toHaveBeenCalled();
  });

  it('with several open, the first in the order of the guard is named', () => {
    OPENERS['the clean-up panel']?.[1]();
    OPENERS['Move point']?.[1]();
    expect(readSpaceBusy()).toBe('move-point');
  });

  it.each(Object.entries(OPENERS).filter(([name]) => name !== 'a clean-up run under way'))(
    '%s is closed by a switch the person asked for',
    (_name, [, open]) => {
      open();
      expect(switchSpace('p1', 's-b', { force: true })).toBe(true);
      expect(h.set).toHaveBeenCalledWith('p1', 's-b');
      expect(readSpaceBusy()).toBeNull();
    },
  );

  it('a clean-up run under way is left to finish', () => {
    OPENERS['a clean-up run under way']?.[1]();
    endSpaceWork();
    expect(cleanup.store.getState().busy).toBe('noise');
  });

  it('nothing unsaved is held in an app at rest', () => {
    expect(readSpaceUnsaved()).toBe(false);
    expect(spaceHoldsUnsaved()).toBe(false);
  });

  // a tool that is open and holds nothing yet may be closed by a switch the person asked for
  it.each(['a measuring tool', 'Move point', 'the clean-up panel'])(
    '%s holds nothing unsaved',
    (name) => {
      OPENERS[name]?.[1]();
      expect(readSpaceBusy()).not.toBeNull();
      expect(spaceHoldsUnsaved()).toBe(false);
    },
  );

  it.each(
    Object.keys(OPENERS).filter(
      (name) => !['a measuring tool', 'Move point', 'the clean-up panel'].includes(name),
    ),
  )('%s holds unsaved work', (name) => {
    OPENERS[name]?.[1]();
    expect(spaceHoldsUnsaved()).toBe(true);
  });

  it("the road's measure before its first point holds nothing, with a point it does", () => {
    roadStore.setState({ measure: { mode: 'distance' as never, vertices: [] } });
    expect(spaceHoldsUnsaved()).toBe(false);
    roadStore.setState({ measure: { mode: 'distance' as never, vertices: [[1, 2]] as never } });
    expect(spaceHoldsUnsaved()).toBe(true);
  });

  it('after the stop nothing counts again', () => {
    OPENERS['Move point']?.[1]();
    stop();
    expect(spaceBusy()).toBeNull();
    expect(switchSpace('p1', 's-b')).toBe(true);
  });
});

describe('a space that leaves the project while it is on screen', () => {
  const space = (id: string, pending = false) => ({
    id,
    name: id,
    crs: { local: 'flyability' },
    origin: [0, 0, 0],
    source: {
      kind: 'flyability' as const,
      inspectionId: `insp-${id}`,
      ...(pending && { pending }),
    },
  });
  const cloud = (id: string, sp: string) => ({
    kind: 'photos' as const,
    id,
    name: id,
    items: [],
    space: sp,
  });
  const manifest = (spaces: ReturnType<typeof space>[]) =>
    ProjectManifest.parse({
      schema: 'aio.project/1',
      id: 'p1',
      name: 'Tank survey',
      crs: { epsg: 32636 },
      origin: [0, 0, 0],
      captures: [],
      severityModels: [],
      classCatalogues: [],
      layers: [cloud('a1', 's-a')],
      spaces,
    });
  const open = (m: ProjectManifest) => {
    workspace.setState({ project: { id: 'p1', root: 'x', manifest: m } } as never);
  };

  it('main tidies the empty space on screen: the open tool does not go on over another space', () => {
    activeSpace().setState({ byProject: { p1: 's-b' } });
    open(manifest([space('s-a'), space('s-b', true)]));
    stop();
    stop = connectSpaceWork();
    OPENERS['a drawing under way']?.[1]();
    OPENERS['Move point']?.[1]();
    // the import of s-b never ran: main takes its empty space out of the manifest
    open(manifest([space('s-a')]));
    expect(readSpaceBusy()).toBeNull();
    expect(measureStore.getState().draw).toBeNull();
    expect(moveSession.getState().issueId).toBeNull();
  });

  it('a manifest change that keeps the space on screen ends nothing', () => {
    activeSpace().setState({ byProject: { p1: 's-a' } });
    open(manifest([space('s-a'), space('s-b', true)]));
    stop();
    stop = connectSpaceWork();
    OPENERS['a drawing under way']?.[1]();
    open(manifest([space('s-a')]));
    expect(readSpaceBusy()).toBe('measure');
  });

  it('a switch the person made ends nothing by itself', () => {
    activeSpace().setState({ byProject: { p1: 's-a' } });
    open(manifest([space('s-a'), space('s-b')]));
    stop();
    stop = connectSpaceWork();
    OPENERS['Move point']?.[1]();
    activeSpace().setState({ byProject: { p1: 's-b' } });
    open(manifest([space('s-a'), space('s-b')]));
    expect(readSpaceBusy()).toBe('move-point');
  });
});
