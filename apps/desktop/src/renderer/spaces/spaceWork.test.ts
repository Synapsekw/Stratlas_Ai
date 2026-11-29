// @vitest-environment jsdom
import { createStore } from 'zustand/vanilla';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock('./activeSpace', () => ({ setActiveSpace: h.set }));

import { alignCamera, photoAlign, positionEdit } from '../builder/alignSession';
import { moveSession } from '../flyability/movePoint';
import { lineUpApp, type LineUpStore } from '../lineup/lineUpStore';
import { cleanup } from '../pointcloud/cleanupStore';
import { roadStore } from '../road/store';
import { shell } from '../shell';
import { measureStore } from '../survey/measureStore';
import { connectSpaceWork, endSpaceWork, readSpaceBusy } from './spaceWork';
import { spaceBusy, switchSpace } from './switchGuard';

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
      roadStore.setState({ measure: { mode: 'distance' as never, vertices: [] } });
    },
  ],
  'the annotation tools': [
    'annotate',
    () => {
      shell.setState({ annotating: true });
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

  it('after the stop nothing counts again', () => {
    OPENERS['Move point']?.[1]();
    stop();
    expect(spaceBusy()).toBeNull();
    expect(switchSpace('p1', 's-b')).toBe(true);
  });
});
