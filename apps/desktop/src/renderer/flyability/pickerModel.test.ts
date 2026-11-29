import type { InspectorMission, InspectorScan } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import {
  arrivals,
  chamberTick,
  flatScan,
  folderName,
  initialChoice,
  leftOutPois,
  mergeMissions,
  missionRequest,
  missionTotals,
  SPACE_NAME_MAX,
  selectionOf,
  spaceNames,
  toggleChamber,
  toggleFlight,
  toggleInspection,
  toggleVideos,
} from './pickerModel';

const flight = (id: string, cloud = true, path = true) => ({
  id,
  name: id,
  cloud,
  path,
  aligned: 'relocalised' as const,
});
const scan: InspectorScan = {
  root: '/x',
  generation: '2024-bag',
  asset: 'Chamber',
  inspections: [
    {
      id: 'a',
      name: 'A',
      mergedCloud: true,
      findings: 95,
      photos: 120,
      importedAs: null,
      flights: [flight('a1'), flight('a2'), flight('a3', false, false)],
    },
    {
      id: 'b',
      name: 'B',
      mergedCloud: false,
      findings: 3,
      photos: 3,
      importedAs: 's-b',
      flights: [flight('b1'), flight('b2')],
    },
  ],
};

describe('picker model', () => {
  it('the picker preselects new inspections and marks imported ones', () => {
    const c = initialChoice(scan);
    expect(c.inspections.a).toEqual({ on: true, flights: ['a1', 'a2'] });
    expect(c.inspections.b).toEqual({ on: false, flights: [] });
    expect(selectionOf(c, scan)).toEqual({ inspections: [{ id: 'a' }] });
  });

  it('unticking every flight unticks the inspection', () => {
    let c = initialChoice(scan);
    c = toggleFlight(c, scan, 'a', 'a1');
    expect(c.inspections.a?.on).toBe(true);
    c = toggleFlight(c, scan, 'a', 'a2');
    expect(c.inspections.a).toEqual({ on: false, flights: [] });
    expect(selectionOf(c, scan)).toBeNull();
    // ticking a flight brings the inspection back
    c = toggleFlight(c, scan, 'a', 'a2');
    expect(selectionOf(c, scan)).toEqual({ inspections: [{ id: 'a', flights: ['a2'] }] });
  });

  it('all flights ticked sends no flight list', () => {
    let c = toggleInspection(initialChoice(scan), scan, 'b');
    expect(selectionOf(c, scan)).toEqual({ inspections: [{ id: 'a' }, { id: 'b' }] });
    c = toggleFlight(c, scan, 'b', 'b2');
    expect(selectionOf(c, scan)).toEqual({
      inspections: [{ id: 'a' }, { id: 'b', flights: ['b1'] }],
    });
  });

  it('a flight with no data cannot be ticked, and the toggle flips a whole inspection', () => {
    let c = toggleFlight(initialChoice(scan), scan, 'a', 'a3');
    expect(c.inspections.a?.flights).toEqual(['a1', 'a2']);
    c = toggleInspection(c, scan, 'a');
    expect(c.inspections.a?.on).toBe(false);
    c = toggleInspection(c, scan, 'a');
    expect(c.inspections.a).toEqual({ on: true, flights: ['a1', 'a2'] });
  });
});

const chamber = (id: string, extra: Partial<InspectorScan['inspections'][number]> = {}) => ({
  root: `/m/${id}`,
  generation: '2025-mcap' as const,
  asset: null,
  inspections: [
    {
      id,
      name: `Inspection ${id}`,
      mergedCloud: true,
      findings: 2,
      photos: 5,
      importedAs: null,
      flights: [flight(`${id}1`), flight(`${id}2`, false, true)],
      ...extra,
    },
  ],
});
const mission: InspectorMission = {
  root: '/m',
  exports: [
    { path: '/m/x/Chamber A', name: 'Chamber A', scan: chamber('a') },
    { path: '/m/x/Chamber B', name: 'Chamber B', scan: chamber('b') },
    { path: '/m/x/Chamber C', name: 'Chamber C', scan: chamber('c', { importedAs: 's-c' }) },
  ],
  skipped: { folders: ['Raw'], files: 2 },
  capped: false,
};

describe('picker model, mission folders', () => {
  it('counts what the folder holds in the words of the summary', () => {
    // each space: one cloud flight plus its merged cloud, two flight lines, two findings and,
    // from a scan that does not say which pictures, two pictures per snapshot
    expect(missionTotals(mission)).toEqual({
      spaces: 3,
      clouds: 6,
      flightLines: 6,
      findings: 6,
      pictures: 30,
      videos: 0,
    });
  });

  it('an export of two inspections is two spaces', () => {
    const both: InspectorMission = {
      root: '/x',
      exports: [{ path: '/x', name: 'Chamber', scan }],
      skipped: { folders: [], files: 0 },
      capped: false,
    };
    expect(missionTotals(both).spaces).toBe(2);
  });

  it('ticks every new chamber, and a chamber tick flips all its inspections', () => {
    const scan = flatScan(mission);
    let c = initialChoice(scan);
    expect(mission.exports.map((e) => chamberTick(c, e.scan))).toEqual(['all', 'all', 'none']);
    c = toggleFlight(c, scan, 'a', 'a1');
    expect(chamberTick(c, mission.exports[0]?.scan ?? scan)).toBe('some');
    c = toggleChamber(c, mission.exports[0]?.scan ?? scan);
    expect(chamberTick(c, mission.exports[0]?.scan ?? scan)).toBe('all');
    c = toggleChamber(c, mission.exports[0]?.scan ?? scan);
    expect(chamberTick(c, mission.exports[0]?.scan ?? scan)).toBe('none');
  });

  it('sends the ticked chambers as paths, each new one named after its folder', () => {
    let c = initialChoice(flatScan(mission));
    c = toggleChamber(c, mission.exports[2]?.scan ?? flatScan(mission));
    expect(missionRequest(c, mission)).toEqual({
      paths: ['/m/x/Chamber A', '/m/x/Chamber B', '/m/x/Chamber C'],
      inspector: {
        inspections: [
          { id: 'a', space: 'Chamber A' },
          { id: 'b', space: 'Chamber B' },
          // already a space: it goes back into it, under its own name
          { id: 'c' },
        ],
      },
    });
    c = toggleChamber(
      toggleChamber(c, mission.exports[0]?.scan ?? flatScan(mission)),
      mission.exports[2]?.scan ?? flatScan(mission),
    );
    expect(missionRequest(c, mission)?.paths).toEqual(['/m/x/Chamber B']);
  });

  it('an export picked itself keeps its inspection names', () => {
    const own: InspectorMission = {
      ...mission,
      root: '/m/x/Chamber A',
      exports: mission.exports.slice(0, 1),
    };
    expect(missionRequest(initialChoice(flatScan(own)), own)).toEqual({
      paths: ['/m/x/Chamber A'],
      inspector: { inspections: [{ id: 'a' }] },
    });
  });

  it('nothing ticked sends nothing', () => {
    let c = initialChoice(flatScan(mission));
    for (const e of mission.exports.slice(0, 2)) c = toggleChamber(c, e.scan);
    expect(missionRequest(c, mission)).toBeNull();
  });

  it('a long chamber name is cut to what a space name takes', () => {
    const long: InspectorMission = {
      ...mission,
      exports: [
        { ...mission.exports[0], name: 'x'.repeat(250) } as InspectorMission['exports'][number],
      ],
    };
    const r = missionRequest(initialChoice(flatScan(long)), long);
    expect(r?.inspector.inspections[0]?.space).toHaveLength(SPACE_NAME_MAX);
  });
});

describe('picker model, what will arrive', () => {
  const insp = (extra: Partial<InspectorScan['inspections'][number]> = {}) => ({
    id: 'a',
    name: 'A',
    mergedCloud: true,
    findings: 95,
    photos: 96,
    importedAs: null,
    flights: [
      { ...flight('a1'), videos: 2 },
      { ...flight('a2'), videos: 1 },
      { ...flight('a3', false, true), videos: 0 },
    ],
    pictures: { original: 96, annotated: 96, thermal: 0 },
    videos: { main: 2, thermal: 2, bytes: 5 * 1024 ** 3 },
    ...extra,
  });
  const all = { flights: ['a1', 'a2', 'a3'] };

  it('counts two pictures per snapshot, and three with the thermal original', () => {
    expect(arrivals(insp(), all, true).pictures).toEqual({
      total: 192,
      original: 96,
      annotated: 96,
      thermal: 0,
    });
    const thermal = insp({ pictures: { original: 96, annotated: 96, thermal: 96 } });
    expect(arrivals(thermal, all, true).pictures.total).toBe(288);
  });

  it('counts the clouds and flight lines of the ticked flights, and the merged cloud', () => {
    expect(arrivals(insp(), all, true)).toMatchObject({ clouds: 3, flightLines: 3, findings: 95 });
    expect(arrivals(insp(), { flights: ['a3'] }, true)).toMatchObject({
      clouds: 1,
      flightLines: 1,
    });
    expect(arrivals(insp({ mergedCloud: false }), { flights: ['a3'] }, true).clouds).toBe(0);
  });

  it('lists the videos by kind with their size, or none when they are left out', () => {
    expect(arrivals(insp(), all, true).videos).toEqual({
      count: 4,
      main: 2,
      thermal: 2,
      bytes: 5 * 1024 ** 3,
    });
    expect(arrivals(insp(), all, false).videos).toBeNull();
    // some flights only: the main camera items of those flights; the rest is not known per flight
    expect(arrivals(insp(), { flights: ['a2', 'a3'] }, true).videos).toEqual({
      count: 1,
    });
    expect(arrivals(insp({ videos: { main: 0, thermal: 0, bytes: 0 } }), all, true).videos).toBe(
      null,
    );
  });

  it('a videos tick is kept through the other ticks and sent as videos: false', () => {
    const sc: InspectorScan = { ...scan, inspections: [insp()] };
    let c = toggleVideos(initialChoice(sc), 'a');
    expect(c.videosOff).toEqual(['a']);
    c = toggleFlight(c, sc, 'a', 'a1');
    c = toggleInspection(c, sc, 'a');
    c = toggleChamber(c, sc);
    c = toggleChamber(c, sc);
    expect(selectionOf(c, sc)).toEqual({ inspections: [{ id: 'a', videos: false }] });
    expect(selectionOf(toggleVideos(c, 'a'), sc)).toEqual({ inspections: [{ id: 'a' }] });
  });

  it('sums the points of interest without a snapshot of an export', () => {
    const sc: InspectorScan = {
      ...scan,
      inspections: [insp({ poisWithoutSnapshot: 26 }), insp({ id: 'b', poisWithoutSnapshot: 0 })],
    };
    expect(leftOutPois(sc)).toBe(26);
    expect(leftOutPois(scan)).toBe(0);
  });
});

describe('picker model, space names', () => {
  const own: InspectorMission = {
    root: '/drops/exp-b',
    exports: [{ path: '/drops/exp-b', name: 'Inspection a', scan: chamber('a') }],
    skipped: { folders: [], files: 0 },
    capped: false,
  };

  it('a name the project already has is made distinct', () => {
    const c = initialChoice(flatScan(own));
    expect(spaceNames(c, own, []).get('a')).toEqual({ name: 'Inspection a', renamed: false });
    expect(spaceNames(c, own, ['inspection A ']).get('a')).toEqual({
      name: 'Inspection a (exp-b)',
      renamed: true,
    });
    // the name shown is the name the import is asked for
    expect(missionRequest(c, own, ['Inspection a'])?.inspector.inspections).toEqual([
      { id: 'a', space: 'Inspection a (exp-b)' },
    ]);
    expect(missionRequest(c, own, [])?.inspector.inspections).toEqual([{ id: 'a' }]);
  });

  it('two inspections of one name in one import are told apart', () => {
    const twice: InspectorMission = {
      ...mission,
      exports: [
        { path: '/m/one/Tank', name: 'Tank', scan: chamber('a') },
        { path: '/m/two/Tank', name: 'Tank', scan: chamber('b') },
      ],
    };
    const c = initialChoice(flatScan(twice));
    const names = spaceNames(c, twice, []);
    expect(names.get('a')).toEqual({ name: 'Tank', renamed: false });
    expect(names.get('b')).toEqual({ name: 'Tank (2)', renamed: true });
    // an unticked one keeps no name from the next
    const off = toggleChamber(c, twice.exports[0]?.scan ?? flatScan(twice));
    expect(spaceNames(off, twice, []).get('b')).toEqual({ name: 'Tank', renamed: false });
  });

  it('an inspection that is a space already keeps its space: no new name', () => {
    const c = toggleChamber(initialChoice(flatScan(mission)), mission.exports[2]?.scan ?? scan);
    expect(spaceNames(c, mission, ['Chamber C']).has('c')).toBe(false);
  });

  it('a folder inside an export is that export: its inspections keep their names', () => {
    const inside: InspectorMission = {
      ...own,
      root: '/drops/exp-b/inspections',
      exportAbove: '/drops/exp-b',
    };
    const c = initialChoice(flatScan(inside));
    expect(missionRequest(c, inside, [])).toEqual({
      paths: ['/drops/exp-b'],
      inspector: { inspections: [{ id: 'a' }] },
    });
  });

  it('an inspection without a name is named as the import names it', () => {
    const blank: InspectorMission = {
      ...own,
      exports: [{ path: '/drops/exp-b', name: 'x', scan: chamber('abcdefghijkl', { name: '  ' }) }],
    };
    const c = initialChoice(flatScan(blank));
    expect(spaceNames(c, blank, []).get('abcdefghijkl')?.name).toBe('Inspection abcdefgh');
  });
});

describe('picker model, several dropped folders', () => {
  const single = (path: string, id: string): InspectorMission => ({
    root: path,
    exports: [{ path, name: `Inspection ${id}`, scan: chamber(id) }],
    skipped: { folders: [], files: 1 },
    capped: false,
  });

  it('one folder is its own mission, untouched', () => {
    const m = single('D:\\drops\\Room A', 'a');
    expect(mergeMissions([{ path: 'D:\\drops\\Room A', mission: m }])).toBe(m);
  });

  it('three dropped exports are one mission of three spaces, named after their folders', () => {
    const m = mergeMissions([
      { path: 'D:\\drops\\Room A', mission: single('D:\\drops\\Room A', 'a') },
      { path: 'D:/drops/Room B/', mission: single('D:/drops/Room B/', 'b') },
      { path: 'D:/drops/Room C', mission: single('D:/drops/Room C', 'c') },
    ]);
    expect(m.exports.map((e) => e.name)).toEqual(['Room A', 'Room B', 'Room C']);
    expect(m.skipped.files).toBe(3);
    expect(m.exportAbove).toBeUndefined();
    const r = missionRequest(initialChoice(flatScan(m)), m, []);
    expect(r?.paths).toEqual(['D:\\drops\\Room A', 'D:/drops/Room B/', 'D:/drops/Room C']);
    expect(r?.inspector.inspections).toEqual([
      { id: 'a', space: 'Room A' },
      { id: 'b', space: 'Room B' },
      { id: 'c', space: 'Room C' },
    ]);
  });

  it('a folder of exports among them keeps its spaces, and what it skipped says where', () => {
    const m = mergeMissions([
      { path: '/drops/Room Z', mission: single('/drops/Room Z', 'z') },
      { path: '/m', mission },
    ]);
    expect(m.exports.map((e) => e.name)).toEqual(['Room Z', 'Chamber A', 'Chamber B', 'Chamber C']);
    expect(m.skipped).toEqual({ folders: ['m/Raw'], files: 3 });
  });

  it('a dropped folder with no export is named as left out, never dropped in silence', () => {
    const none: InspectorMission = {
      root: '/drops/Photos',
      exports: [],
      skipped: { folders: ['a', 'b'], files: 4 },
      capped: true,
    };
    const m = mergeMissions([
      { path: '/drops/Room A', mission: single('/drops/Room A', 'a') },
      { path: '/drops/Photos', mission: none },
    ]);
    expect(m.exports).toHaveLength(1);
    expect(m.skipped.folders).toEqual(['Photos']);
    expect(m.capped).toBe(true);
  });

  it('the same export dropped twice is listed once', () => {
    const m = mergeMissions([
      { path: 'D:/drops/Room A', mission: single('D:/drops/Room A', 'a') },
      { path: 'd:\\drops\\room a\\', mission: single('d:\\drops\\room a\\', 'a') },
    ]);
    expect(m.exports).toHaveLength(1);
  });

  it('reads the last folder of a path', () => {
    expect(folderName('D:\\drops\\Room A\\')).toBe('Room A');
    expect(folderName('/drops/Room B')).toBe('Room B');
    expect(folderName('D:\\')).toBe('D:');
  });
});
