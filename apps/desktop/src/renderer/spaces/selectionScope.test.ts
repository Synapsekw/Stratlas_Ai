import { Issue, ProjectManifest } from '@aio/schema';
import { createWorkspace } from '@aio/workspace';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createActiveSpaceStore } from './activeSpace';
import { followSelectionScope } from './selectionScope';

const photos = (id: string, space?: string) => ({
  kind: 'photos' as const,
  id,
  name: id,
  items: [],
  ...(space ? { space } : {}),
});
const localSpace = (id: string) => ({
  id,
  name: `Tank ${id}`,
  crs: { local: 'flyability' },
  origin: [0, 0, 0],
  source: { kind: 'flyability' as const, inspectionId: `insp-${id}` },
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
const two = ProjectManifest.parse({
  ...base,
  layers: [photos('la', 's-a'), photos('lb', 's-b')],
  spaces: [localSpace('s-a'), localSpace('s-b')],
});
const single = ProjectManifest.parse({
  ...base,
  layers: [photos('la', 's-a')],
  spaces: [localSpace('s-a')],
});
const issue = (id: string, layer: string): Issue =>
  Issue.parse({
    id,
    code: 'F01',
    classId: 'c',
    severityModelId: 'm',
    severity: 'uncertain',
    status: 'draft',
    title: id,
    note: '',
    author: 'a',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z',
    sightings: [{ on: 'mesh', layer, geom: { type: 'spoint', p: [0, 0, 0], n: [0, 1, 0] } }],
    source: 'human',
  });

let store: ReturnType<typeof createWorkspace>;
let spaces: ReturnType<typeof createActiveSpaceStore>;
let stop: () => void;
const picked = () => store.getState().selection;

beforeEach(() => {
  store = createWorkspace();
  spaces = createActiveSpaceStore(null);
  stop = followSelectionScope(store, spaces);
  store
    .getState()
    .openProject({ id: 'p1', root: 'x', manifest: two }, [issue('f-a', 'la'), issue('f-b', 'lb')]);
});
afterEach(() => {
  stop();
});

describe('the picked issue follows the space on screen', () => {
  it('an issue of the space left is let go when another space comes on screen', () => {
    store.getState().select({ kind: 'issue', id: 'f-a' });
    spaces.getState().set('p1', 's-b');
    expect(picked()).toBeNull();
  });

  it('an issue of the space entered stays picked (Move point picks, then switches)', () => {
    store.getState().select({ kind: 'issue', id: 'f-b' });
    spaces.getState().set('p1', 's-b');
    expect(picked()).toEqual({ kind: 'issue', id: 'f-b' });
  });

  it('releases a picked photo of the room left', () => {
    store.getState().select({ kind: 'photo', id: 'p-a', layer: 'la' });
    spaces.getState().set('p1', 's-b');
    expect(picked()).toBeNull();
  });

  it('a selected layer is left alone', () => {
    store.getState().select({ kind: 'layer', id: 'la' });
    spaces.getState().set('p1', 's-b');
    expect(picked()).toEqual({ kind: 'layer', id: 'la' });
  });

  it('the space on screen leaving the project counts as a switch', () => {
    spaces.getState().set('p1', 's-b');
    store.getState().select({ kind: 'issue', id: 'f-a' });
    // picking alone decides nothing: only a change of space does
    expect(picked()).toEqual({ kind: 'issue', id: 'f-a' });
    store.getState().select({ kind: 'issue', id: 'f-b' });
    // s-b is deleted: s-a comes on screen, and with one space nothing is scoped
    store.getState().replaceManifest(single);
    expect(picked()).toEqual({ kind: 'issue', id: 'f-b' });
  });

  it('after the stop nothing is let go', () => {
    stop();
    store.getState().select({ kind: 'issue', id: 'f-a' });
    spaces.getState().set('p1', 's-b');
    expect(picked()).toEqual({ kind: 'issue', id: 'f-a' });
  });
});
