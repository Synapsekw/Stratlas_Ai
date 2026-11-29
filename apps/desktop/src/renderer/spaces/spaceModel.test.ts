import { Issue, ProjectManifest } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import { setOutsideHeld } from './outsideHeld';
import {
  activeSpaceOf,
  crumbShown,
  inSpace,
  issuesInSpace,
  mapAvailable,
  measurementsInSpace,
  offSpaceLayers,
  projectSpaces,
  renameProblem,
  scopeChange,
  scopedManifest,
  spaceEditable,
  spaceToRecord,
  switcherShown,
  typedSpaceName,
  withSpaceRecorded,
} from './spaceModel';

const photos = (id: string, space?: string) => ({
  kind: 'photos' as const,
  id,
  name: id,
  items: [],
  ...(space ? { space } : {}),
});

const base = {
  schema: 'aio.project/1' as const,
  id: 'p1',
  name: 'Tank survey',
  crs: { epsg: 32640 },
  origin: [10, 20, 30] as [number, number, number],
  captures: [],
  severityModels: [],
  classCatalogues: [],
};

const one = ProjectManifest.parse({ ...base, layers: [photos('l1')] });
const two = ProjectManifest.parse({
  ...base,
  layers: [photos('lm'), photos('la', 's-a'), photos('lb', 's-a')],
  spaces: [{ id: 's-a', name: 'Inside', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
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

describe('a rename and the name of the project', () => {
  it("the project's own name is free: Outside the spaces is never shown under it", () => {
    // the list the crumb has while something lies outside the spaces: `main` carries the
    // project's name, and is shown as "Outside the spaces"
    const spaces = [
      { id: 's-a', name: 'Tank 1' },
      { id: 's-b', name: 'Tank 2' },
      { id: 'main', name: 'Tank survey' },
    ];
    expect(renameProblem(spaces, 's-b', 'Tank survey')).toBeNull();
    expect(renameProblem(spaces, 's-b', ' tank 1 ')).toBe('taken');
  });
});

describe('space model', () => {
  it('one space hides the switcher', () => {
    expect(switcherShown(one)).toBe(false);
    expect(switcherShown(two)).toBe(true);
  });

  it('an older project is one main space', () => {
    expect(activeSpaceOf(one, undefined)).toBe('main');
    expect(activeSpaceOf(one, 's-gone')).toBe('main');
  });

  it('a pref naming a gone space falls back to the first listed space, never to main', () => {
    expect(activeSpaceOf(two, 's-a')).toBe('s-a');
    expect(activeSpaceOf(two, 'gone')).toBe('s-a');
    expect(activeSpaceOf(two, undefined)).toBe('s-a');
    // main is still there to choose
    expect(activeSpaceOf(two, 'main')).toBe('main');
  });

  it('the crumb shows as soon as the project lists a space, also a single one', () => {
    expect(crumbShown(one)).toBe(false);
    expect(crumbShown(two)).toBe(true);
    const single = ProjectManifest.parse({
      ...base,
      layers: [photos('la', 's-a')],
      spaces: [{ id: 's-a', name: 'Inside', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
    });
    expect(crumbShown(single)).toBe(true);
    // one space: the crumb is there, yet nothing is scoped
    expect(switcherShown(single)).toBe(false);
  });

  it('something held outside the spaces lists main, last, and scopes the window', () => {
    const all = ProjectManifest.parse({
      ...base,
      layers: [photos('la', 's-a')],
      spaces: [{ id: 's-a', name: 'Inside', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
    });
    expect(projectSpaces(all, false).map((s) => s.id)).toEqual(['s-a']);
    expect(projectSpaces(all, true).map((s) => s.id)).toEqual(['s-a', 'main']);
    expect(switcherShown(all, true)).toBe(true);
    // never the space shown first, yet a choice of it is kept
    expect(activeSpaceOf(all, undefined, true)).toBe('s-a');
    expect(activeSpaceOf(all, 'main', true)).toBe('main');
    expect(activeSpaceOf(all, 'main', false)).toBe('s-a');
    expect(scopedManifest(all, 'main', true).layers).toEqual([]);
    expect(scopedManifest(all, 'main', false)).toBe(all);
    // main has the project's own frame: a map here, none in a project whose own frame is local
    expect(mapAvailable(all, 'main')).toBe(true);
    // a caller that passes only the manifest is told what the window holds of the open project
    try {
      setOutsideHeld(all.id, true);
      expect(projectSpaces(all).map((s) => s.id)).toEqual(['s-a', 'main']);
      expect(activeSpaceOf(all, 'main')).toBe('main');
      expect(switcherShown(all)).toBe(true);
      // said of another project: nothing of this one
      setOutsideHeld('other', true);
      expect(switcherShown(all)).toBe(false);
    } finally {
      setOutsideHeld(null);
    }
    // a project that lists no space is main alone
    expect(projectSpaces(one, true).map((s) => s.id)).toEqual(['main']);
  });

  it('a local space has no map view', () => {
    expect(mapAvailable(two, 's-a')).toBe(false);
    expect(mapAvailable(two, 'main')).toBe(true);
    expect(mapAvailable(two, 'missing')).toBe(false);
  });

  it('a project crs the map cannot project still has the map view', () => {
    const plane = ProjectManifest.parse({ ...base, crs: { epsg: 2229 }, layers: [photos('l1')] });
    const wkt = ProjectManifest.parse({
      ...base,
      crs: { wkt: 'PROJCS["Custom grid",GEOGCS["WGS 84"]]' },
      layers: [photos('l1')],
    });
    expect(mapAvailable(plane, 'main')).toBe(true);
    expect(mapAvailable(wkt, 'main')).toBe(true);
  });

  it('a project whose own crs is local has no map, with spaces listed or not', () => {
    const implicit = ProjectManifest.parse({
      ...base,
      crs: { local: 'flyability' },
      layers: [photos('l1')],
    });
    expect(mapAvailable(implicit, 'main')).toBe(false);
    const state = ProjectManifest.parse({ ...base, crs: { epsg: 2229 }, layers: [photos('l1')] });
    expect(mapAvailable(state, 'main')).toBe(true);
  });

  it('lists the layers outside a space', () => {
    expect(offSpaceLayers(two, 's-a')).toEqual(['lm']);
    expect(offSpaceLayers(two, 'main')).toEqual(['la', 'lb']);
  });

  it('switching space hides the other space and restores what was shown', () => {
    const toA = scopeChange(two, 'main', 's-a', {}, {});
    expect(toA.hide).toEqual(['lm']);
    expect(toA.show).toEqual(['la', 'lb']);
    // the user hid lb inside s-a, then goes back to main
    const back = scopeChange(two, 's-a', 'main', { lb: true, lm: true }, toA.memory);
    expect(back.memory['s-a']).toEqual(['lb']);
    expect(back.hide).toEqual(['la', 'lb']);
    expect(back.show).toEqual(['lm']);
    // returning to s-a keeps lb hidden
    const again = scopeChange(two, 'main', 's-a', { la: true, lb: true }, back.memory);
    expect(again.show).toEqual(['la']);
    expect(again.hide).toEqual(['lb', 'lm']);
  });

  it('first entry keeps what is hidden now hidden', () => {
    // lb is hidden (manifest visible:false or a timeline date); first entry must not show it
    const first = scopeChange(two, 'main', 's-a', { lb: true }, {});
    expect(first.show).toEqual(['la']);
    expect(first.hide).toEqual(['lb', 'lm']);
    expect(first.memory['s-a']).toEqual(['lb']);
  });

  it('issues follow the space of their first sighting', () => {
    const all = [issue('i1', 'lm'), issue('i2', 'la'), issue('i3', 'nowhere')];
    expect(issuesInSpace(two, all, 's-a').map((i) => i.id)).toEqual(['i2']);
    expect(issuesInSpace(two, all, 'main').map((i) => i.id)).toEqual(['i1', 'i3']);
    expect(all.filter(inSpace(two, 's-a')).map((i) => i.id)).toEqual(['i2']);
  });
});

describe('what belongs to a space', () => {
  it('main is listed last and is never the space shown by default', () => {
    // a layer outside the spaces brings `main` back (item 6): it must not become the default
    expect(activeSpaceOf(two, undefined)).toBe('s-a');
    // a choice the person made is kept, also when it is `main`
    expect(activeSpaceOf(two, 'main')).toBe('main');
  });

  it('a measurement belongs to the space recorded on it, an older one to main', () => {
    const ms = [{ id: 'old' }, { id: 'a', space: 's-a' }, { id: 'b', space: 's-b' }];
    expect(measurementsInSpace(ms, 's-a').map((m) => m.id)).toEqual(['a']);
    expect(measurementsInSpace(ms, 'main').map((m) => m.id)).toEqual(['old']);
  });

  it('only a listed space is recorded on new things, never main', () => {
    expect(spaceToRecord(two, 's-a')).toBe('s-a');
    expect(spaceToRecord(two, 'main')).toBeUndefined();
    expect(spaceToRecord(two, 'gone')).toBeUndefined();
    expect(spaceToRecord(one, 'main')).toBeUndefined();
  });

  it('a new issue records the space of its layer, an older one is left as written', () => {
    const before = [issue('old', 'la')];
    const now = [...before, issue('new', 'la'), issue('outside', 'lm'), issue('lost', 'nope')];
    const out = withSpaceRecorded(two, now, new Set(before.map((i) => i.id)));
    expect(out.map((i) => [i.id, i.space])).toEqual([
      ['old', undefined],
      ['new', 's-a'],
      ['outside', undefined],
      ['lost', undefined],
    ]);
    // nothing to record: the same list, so nothing is written
    expect(withSpaceRecorded(two, before, new Set(['old']))).toBe(before);
    expect(withSpaceRecorded(one, now, new Set())).toBe(now);
    // a space an import recorded is never replaced
    const kept = [{ ...issue('imported', 'la'), space: 's-b' }];
    expect(withSpaceRecorded(two, kept, new Set())).toBe(kept);
  });

  it('with its space recorded an issue stays there when its layer is deleted (item 12)', () => {
    const [recorded] = withSpaceRecorded(two, [issue('f', 'la')], new Set());
    const without = ProjectManifest.parse({
      ...base,
      layers: [photos('lm'), photos('lb', 's-a')],
      spaces: two.spaces,
    });
    expect(recorded && inSpace(without, 's-a')(recorded)).toBe(true);
    // the defect: without it the finding fell to main and showed in no space of the crumb
    expect(inSpace(without, 'main')(issue('f', 'la'))).toBe(true);
  });

  it('main cannot be renamed or deleted', () => {
    expect(spaceEditable(two, 's-a')).toBe(true);
    expect(spaceEditable(two, 'main')).toBe(false);
    expect(spaceEditable(two, 'gone')).toBe(false);
  });

  it('a new name is checked before main is asked', () => {
    const spaces = [
      { id: 's-a', name: 'Tank 1' },
      { id: 's-b', name: 'Tank 2' },
    ];
    expect(renameProblem(spaces, 's-a', '   ')).toBe('empty');
    expect(renameProblem(spaces, 's-a', ' Tank 1 ')).toBe('same');
    expect(renameProblem(spaces, 's-a', ' tank 2 ')).toBe('taken');
    expect(renameProblem(spaces, 's-a', 'tank 1')).toBeNull();
    expect(renameProblem(spaces, 's-a', 'Boiler')).toBeNull();
    expect(typedSpaceName(`  ${'x'.repeat(300)}  `)).toHaveLength(200);
  });
});
