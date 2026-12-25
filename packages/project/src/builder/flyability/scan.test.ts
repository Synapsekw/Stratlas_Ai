import { ProjectManifest, uniqueSpaceName } from '@aio/schema';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeInspectorFixture, FIXTURE_EMAIL } from './fixture';
import { byCodePoint, scanInspectorExport, splitVideos } from './scan';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'inspector-scan-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('scanInspectorExport', () => {
  it('lists inspections, flights, alignment and finding counts', async () => {
    const ids = await writeInspectorFixture(dir, { generation: '2025' });
    const scan = await scanInspectorExport(dir, null);
    expect(scan.generation).toBe('2025-mcap');
    expect(scan.asset).toBe('Synthetic chamber');
    expect(scan.inspections).toHaveLength(1);
    const insp = scan.inspections[0];
    if (!insp) throw new Error('no inspection');
    expect(insp).toMatchObject({
      id: ids.inspectionId,
      name: 'Synthetic room',
      mergedCloud: true,
      findings: 3,
      importedAs: null,
    });
    const [a, b] = ids.flightIds.map((id) => insp.flights.find((f) => f.id === id));
    expect(a).toMatchObject({ aligned: 'relocalised', cloud: true, path: true });
    expect(b).toMatchObject({ aligned: 'transform', cloud: true, path: true });
    expect(a?.name).toBe('Flight #1');
  });

  it('reads the 2024 generation from the log suffix and a reference flight', async () => {
    await writeInspectorFixture(dir, { generation: '2024', transform: false });
    const scan = await scanInspectorExport(dir, null);
    expect(scan.generation).toBe('2024-bag');
    expect(scan.inspections[0]?.flights.map((f) => f.aligned)).toEqual([
      'relocalised',
      'reference',
    ]);
  });

  it('marks an inspection already imported as a space', async () => {
    const ids = await writeInspectorFixture(dir);
    const manifest = {
      name: 'P',
      layers: [],
      spaces: [
        {
          id: 'space-room',
          name: 'Room',
          source: { kind: 'flyability', inspectionId: ids.inspectionId },
        },
      ],
    } as unknown as ProjectManifest;
    const scan = await scanInspectorExport(dir, manifest);
    expect(scan.inspections[0]?.importedAs).toBe('space-room');
  });

  it('skips backup files and holds no e-mail', async () => {
    await writeInspectorFixture(dir);
    const scan = await scanInspectorExport(dir, null);
    const text = JSON.stringify(scan);
    expect(text).not.toContain(FIXTURE_EMAIL);
    expect(text).not.toContain('Old name');
    expect(text).not.toContain('Old flight');
  });

  async function snapshot(root: string, id: string, extra: Record<string, unknown>): Promise<void> {
    await mkdir(join(root, 'snapshots', id), { recursive: true });
    await writeFile(join(root, 'snapshots', id, 'snapshot.json'), JSON.stringify({ id, ...extra }));
  }

  it('counts orphan and unknown-flight snapshots like the import', async () => {
    const ids = await writeInspectorFixture(dir);
    await snapshot(dir, 'orphan-1', { flight_id: ids.flightIds[0], poi_id: '' });
    await snapshot(dir, 'lost-1', { flight_id: 'nope', poi_id: ids.poiIds[0] });
    await snapshot(dir, 'lost-2', { flight_id: 'nope', poi_id: 'unknown-poi' });
    const scan = await scanInspectorExport(dir, null);
    // 3 POIs, orphan-1 and lost-2 (own keys); lost-1 joins POI 1 in the sole inspection.
    expect(scan.inspections[0]?.findings).toBe(5);
  });

  it('groups flights and findings per inspection and skips strays', async () => {
    const ids = await writeInspectorFixture(dir);
    const insp2 = 'insp-two';
    await mkdir(join(dir, 'inspections', insp2), { recursive: true });
    await writeFile(
      join(dir, 'inspections', insp2, 'inspection.json'),
      JSON.stringify({ id: insp2, name: 'Second', asset_id: ids.assetId }),
    );
    for (const [fid, at] of [
      ['fl-late', 200],
      ['fl-early', 100],
    ] as const) {
      await mkdir(join(dir, 'flights', fid), { recursive: true });
      await writeFile(
        join(dir, 'flights', fid, 'flight.json'),
        JSON.stringify({ id: fid, name: fid, inspection_id: insp2, datetime_utc: at }),
      );
    }
    await snapshot(dir, 's-2a', { flight_id: 'fl-late', poi_id: ids.poiIds[1] });
    await snapshot(dir, 's-stray', { flight_id: 'nope', poi_id: ids.poiIds[1] });
    const scan = await scanInspectorExport(dir, null);
    const [first, second] = scan.inspections;
    expect(first?.flights).toHaveLength(2);
    expect(first?.findings).toBe(3);
    expect(second?.flights.map((f) => f.id)).toEqual(['fl-early', 'fl-late']);
    expect(second?.findings).toBe(1);
    expect(second?.mergedCloud).toBe(false);
  });

  it('names and orders flights like the import', async () => {
    // Same case as test_flight_ids_and_order_match_the_scan in python/tests/test_flyability_export.py.
    const ids = await writeInspectorFixture(dir);
    const iid = ids.inspectionId;
    const flights: [string, Record<string, unknown>][] = [
      ['fl-no-id', { name: 'b', inspection_id: iid, datetime_utc: 5 }],
      ['fl-empty-id', { id: '', name: 'a', inspection_id: iid, datetime_utc: 5 }],
      ['fl-upper', { id: 'z1', name: 'Z', inspection_id: iid, datetime_utc: 5.7 }],
      ['fl-lower', { id: 'z0', name: 'a', inspection_id: iid, datetime_utc: 5 }],
      ['fl-none', { id: 'n0', name: 7, inspection_id: iid }],
    ];
    for (const [folder, data] of flights) {
      await mkdir(join(dir, 'flights', folder), { recursive: true });
      await writeFile(join(dir, 'flights', folder, 'flight.json'), JSON.stringify(data));
    }
    const scan = await scanInspectorExport(dir, null);
    const order = scan.inspections[0]?.flights.map((f) => f.id);
    expect(order?.filter((f) => !ids.flightIds.includes(f))).toEqual([
      'n0',
      'z1',
      'fl-empty-id',
      'z0',
      'fl-no-id',
    ]);
  });
});

describe('scanInspectorExport, what will arrive', () => {
  /** Give a fixture snapshot its picture files, as an export holds them. */
  async function pictures(
    root: string,
    id: string,
    files: readonly string[],
    picture: Record<string, unknown>,
  ): Promise<void> {
    const folder = join(root, 'snapshots', id);
    const path = join(folder, 'snapshot.json');
    const data = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    await writeFile(path, JSON.stringify({ ...data, picture }));
    for (const f of files) await writeFile(join(folder, f), 'x');
  }

  it('counts the pictures an import brings, by kind, not one per snapshot', async () => {
    const ids = await writeInspectorFixture(dir);
    const [s0 = '', s1 = '', s2 = '', s3 = ''] = ids.snapshotIds;
    // the original and the annotated one, with what an import never brings beside them
    for (const s of [s0, s1])
      await pictures(
        dir,
        s,
        [`${s}_rgb.jpg`, 'result_annotated.jpg', 'result.jpg', 'thumbnail.jpg', '001_0001.JPG'],
        { original_rbg: `${s}_rgb.jpg`, result_annotated: 'result_annotated.jpg' },
      );
    // a thermal original as a third picture: the one the record names (`original_thermal`)
    await pictures(dir, s2, [`${s2}_rgb.jpg`, 'result_annotated.jpg', 'th.jpg'], {
      original_rbg: `${s2}_rgb.jpg`,
      result_annotated: 'result_annotated.jpg',
      original_thermal: 'th.jpg',
    });
    // a picture the record names but the folder does not hold is not counted; nor is a file
    // the import does not take as a picture, nor a thermal file the record does not name (the
    // import reads the record's key only: python flyability/export.py, `image("original_thermal")`)
    await pictures(dir, s3, [`${s3}_thermal.JPG`, 'result_annotated.tiff'], {
      original_rbg: `${s3}_rgb.jpg`,
      result_annotated: 'result_annotated.tiff',
    });
    const insp = (await scanInspectorExport(dir, null)).inspections[0];
    expect(insp?.photos).toBe(4);
    expect(insp?.pictures).toEqual({ original: 3, annotated: 3, thermal: 1 });
  });

  it('a file is a picture or a video by its extension, not by the letters its name ends in', async () => {
    const ids = await writeInspectorFixture(dir);
    const [s0 = ''] = ids.snapshotIds;
    const [a = ''] = ids.flightIds;
    // names that end in the letters of an extension with no dot before them: the import reads
    // the suffix (python flyability/pipeline.py, `PHOTO_SUFFIXES`) and takes neither
    await pictures(dir, s0, ['scan_png', 'notajpg'], {
      original_rbg: 'scan_png',
      result_annotated: 'notajpg',
    });
    await writeFile(join(dir, 'flights', a, 'footage_mov'), 'x'.repeat(300));
    await writeFile(join(dir, 'flights', a, 'summp4'), 'x'.repeat(300));
    const insp = (await scanInspectorExport(dir, null)).inspections[0];
    expect(insp?.pictures).toEqual({ original: 0, annotated: 0, thermal: 0 });
    expect(insp?.videos).toEqual({ main: 0, thermal: 0, bytes: 0 });
  });

  it('an export without picture files brings no picture', async () => {
    await writeInspectorFixture(dir);
    const insp = (await scanInspectorExport(dir, null)).inspections[0];
    expect(insp?.pictures).toEqual({ original: 0, annotated: 0, thermal: 0 });
  });

  it('counts the flight videos and their size, main camera and thermal apart', async () => {
    const ids = await writeInspectorFixture(dir);
    const [a = '', b = ''] = ids.flightIds;
    // flight A: a main camera video in two files and a thermal one; flight B: none
    await writeFile(join(dir, 'flights', a, '000_0001.MOV'), 'x'.repeat(1000));
    await writeFile(join(dir, 'flights', a, '000_0002.MOV'), 'x'.repeat(500));
    await writeFile(join(dir, 'flights', a, 'SYNTH_1_thermal.mp4'), 'x'.repeat(200));
    await writeFile(join(dir, 'flights', a, 'SYNTH_1_thermal.stn'), 'x'.repeat(4000));
    await writeFile(join(dir, 'flights', b, 'notes.txt'), 'x');
    const insp = (await scanInspectorExport(dir, null)).inspections[0];
    expect(insp?.videos).toEqual({ main: 1, thermal: 1, bytes: 1700 });
    expect(insp?.flights.find((f) => f.id === a)?.videos).toBe(2);
    expect(insp?.flights.find((f) => f.id === a)?.thermalVideo).toBe(true);
    expect(insp?.flights.find((f) => f.id === b)?.videos).toBe(0);
    expect(insp?.flights.find((f) => f.id === b)?.thermalVideo).toBeUndefined();
  });

  it('takes as videos what the import takes: the shared cases', async () => {
    const shared = JSON.parse(
      await readFile(join(import.meta.dirname, '__fixtures__', 'video-files.json'), 'utf8'),
    ) as { cases: { what: string; names: string[]; main: string[]; thermal: string | null }[] };
    expect(shared.cases.length).toBeGreaterThan(5);
    for (const c of shared.cases)
      expect(splitVideos(c.names), c.what).toEqual({ main: c.main, thermal: c.thermal });
  });

  it('does not count other video formats, stray copies or a second thermal file', async () => {
    const ids = await writeInspectorFixture(dir);
    const [a = ''] = ids.flightIds;
    const put = (name: string, size: number) =>
      writeFile(join(dir, 'flights', a, name), 'x'.repeat(size));
    await put('000_0001.MOV', 1000);
    await put('._000_0001.MOV', 4096);
    await put('000_0001.m4v', 300);
    await put('000_0001.avi', 300);
    await put('000_0001.mkv', 300);
    await put('a_thermal.mp4', 200);
    await put('b_thermal.mp4', 50);
    const insp = (await scanInspectorExport(dir, null)).inspections[0];
    expect(insp?.videos).toEqual({ main: 1, thermal: 1, bytes: 1200 });
    expect(insp?.flights.find((f) => f.id === a)?.videos).toBe(1);
  });

  it('reads the description, and when a flight started and how long it lasted', async () => {
    const ids = await writeInspectorFixture(dir);
    const ipath = join(dir, 'inspections', ids.inspectionId, 'inspection.json');
    const insp0 = JSON.parse(await readFile(ipath, 'utf8')) as Record<string, unknown>;
    await writeFile(ipath, JSON.stringify({ ...insp0, description: '  box room  ' }));
    const [a = ''] = ids.flightIds;
    const fpath = join(dir, 'flights', a, 'flight.json');
    const f0 = JSON.parse(await readFile(fpath, 'utf8')) as Record<string, unknown>;
    await writeFile(
      fpath,
      JSON.stringify({ ...f0, datetime_utc: 1732684613, duration: 61_500_000 }),
    );
    const insp = (await scanInspectorExport(dir, null)).inspections[0];
    expect(insp?.description).toBe('box room');
    const fa = insp?.flights.find((f) => f.id === a);
    expect(fa?.startedAt).toBe('2024-11-27T05:16:53.000Z');
    expect(fa?.durationS).toBe(61.5);
    // a flight that records neither says neither
    const fb = insp?.flights.find((f) => f.id !== a);
    expect(fb && 'startedAt' in fb).toBe(false);
    expect(fb && 'durationS' in fb).toBe(false);
  });

  it('uses the full phase span for a confirmed end stamp and keeps the recorded order', async () => {
    const { inspectionId, flightIds } = await writeInspectorFixture(dir);
    const [a = '', b = ''] = flightIds;
    const stamp = 1_732_684_613;
    await writeFile(
      join(dir, 'flights', a, 'flight.json'),
      JSON.stringify({ id: a, inspection_id: inspectionId, datetime_utc: stamp - 10 }),
    );
    await writeFile(
      join(dir, 'flights', b, 'flight.json'),
      JSON.stringify({
        id: b,
        inspection_id: inspectionId,
        datetime_utc: stamp + 0.9,
        audit: { created_date: stamp - 63, created_by: FIXTURE_EMAIL },
        duration: 60_000_000,
        time_sync: { phase_start_time: 1_000_000, phase_end_time: 66_250_000 },
      }),
    );
    const scan = await scanInspectorExport(dir, null);
    const flights = scan.inspections[0]?.flights;
    expect(flights?.map((f) => f.id)).toEqual([a, b]);
    expect(flights?.[1]).toMatchObject({ startedAt: '2024-11-27T05:15:47.000Z', durationS: 60 });
    expect(JSON.stringify(scan)).not.toContain(FIXTURE_EMAIL);
    expect(flights?.[1]).not.toHaveProperty('audit');
  });

  it('keeps start stamps and ambiguous or incomplete flight clocks unchanged', async () => {
    const { inspectionId } = await writeInspectorFixture(dir);
    const stamp = 1_732_684_613;
    const base = {
      inspection_id: inspectionId,
      datetime_utc: stamp,
      duration: 60_000_000,
      audit: { created_date: stamp - 60 },
      time_sync: { phase_start_time: 0, phase_end_time: 60_000_000 },
    };
    const cases = {
      start: { audit: { created_date: stamp } },
      short: {
        audit: { created_date: stamp - 3 },
        duration: 3_000_000,
        time_sync: { phase_start_time: 0, phase_end_time: 3_000_000 },
      },
      durationMismatch: { duration: 56_999_999 },
      phaseMismatch: { time_sync: { phase_start_time: 0, phase_end_time: 63_000_001 } },
      noPhase: { time_sync: undefined },
      noAudit: { audit: undefined },
      noDuration: { duration: undefined },
    };
    for (const [id, extra] of Object.entries(cases)) {
      await mkdir(join(dir, 'flights', id));
      await writeFile(
        join(dir, 'flights', id, 'flight.json'),
        JSON.stringify({ id, ...base, ...extra }),
      );
    }
    const flights = (await scanInspectorExport(dir, null)).inspections[0]?.flights;
    for (const id of Object.keys(cases))
      expect(flights?.find((f) => f.id === id)?.startedAt, id).toBe('2024-11-27T05:16:53.000Z');
  });

  it('an inspection without a description has none', async () => {
    await writeInspectorFixture(dir);
    const insp = (await scanInspectorExport(dir, null)).inspections[0];
    expect(insp && 'description' in insp).toBe(false);
  });

  it('counts the points of interest no snapshot names', async () => {
    const ids = await writeInspectorFixture(dir);
    for (const id of ['poi-lone-1', 'poi-lone-2']) {
      await mkdir(join(dir, 'pois', id), { recursive: true });
      await writeFile(join(dir, 'pois', id, 'poi.json'), JSON.stringify({ id, name: id }));
    }
    const scan = await scanInspectorExport(dir, null);
    expect(scan.inspections[0]?.poisWithoutSnapshot).toBe(2);
    // the three of the fixture are each named by a snapshot
    expect(scan.inspections[0]?.findings).toBe(3);
    expect(ids.poiIds).toHaveLength(3);
  });

  it('the points of interest without a snapshot are a count of the export, the same on each inspection', async () => {
    // as python flyability/export.py counts them (`Inspection.pois_without_snapshot`): a point of
    // interest names its asset, not an inspection, so no inspection owns it and nothing adds it up
    const ids = await writeInspectorFixture(dir);
    await mkdir(join(dir, 'pois', 'poi-lone'), { recursive: true });
    await writeFile(
      join(dir, 'pois', 'poi-lone', 'poi.json'),
      JSON.stringify({ id: 'poi-lone', name: 'lone', asset_id: ids.assetId }),
    );
    for (const [id, asset] of [
      ['insp-two', ids.assetId],
      ['insp-three', 'another-asset'],
    ] as const) {
      await mkdir(join(dir, 'inspections', id), { recursive: true });
      await writeFile(
        join(dir, 'inspections', id, 'inspection.json'),
        JSON.stringify({ id, name: id, asset_id: asset }),
      );
    }
    const scan = await scanInspectorExport(dir, null);
    expect(scan.inspections.map((i) => i.poisWithoutSnapshot)).toEqual([1, 1, 1]);
  });

  it('an inspection whose record has no name has none, as the import reads it', async () => {
    // the import names its space `Inspection <first 8 of the id>`; the picker does the same from ''
    const ids = await writeInspectorFixture(dir);
    const ipath = join(dir, 'inspections', ids.inspectionId, 'inspection.json');
    const insp0 = JSON.parse(await readFile(ipath, 'utf8')) as Record<string, unknown>;
    await writeFile(ipath, JSON.stringify({ ...insp0, name: null }));
    expect((await scanInspectorExport(dir, null)).inspections[0]?.name).toBe('');
  });

  it('the scan passes the contract', async () => {
    const ids = await writeInspectorFixture(dir);
    await writeFile(join(dir, 'flights', ids.flightIds[0] ?? '', '000_0001.MOV'), 'x');
    const { InspectorScan } = await import('@aio/schema');
    const scan = await scanInspectorExport(dir, null);
    expect(InspectorScan.parse(scan)).toEqual(scan);
  });
});

describe('byCodePoint', () => {
  it('orders by code point, upper case first, astral after BMP', () => {
    expect(['b', 'a', 'Z', '\u{1F600}', '\uFFFD'].sort(byCodePoint)).toEqual([
      'Z',
      'a',
      'b',
      '\uFFFD',
      '\u{1F600}',
    ]);
    expect(byCodePoint('ab', 'a')).toBeGreaterThan(0);
    expect(byCodePoint('a', 'a')).toBe(0);
  });
});

describe('scanInspectorExport against the import (the committed Python fixture)', () => {
  // The synthetic export of python/tests/flyability_synth.py as a tree of its files, and the
  // project the Python import made of that very export; both are written by
  // python/tests/test_flyability_import.py (`-k committed_fixture`, AIO_REGEN_FIXTURES=1).
  const FIXTURE = join(import.meta.dirname, '__fixtures__', 'python-output');

  it('the picker counts for a space what its import says arrived', async () => {
    const tree = JSON.parse(await readFile(join(FIXTURE, 'export-tree.json'), 'utf8')) as {
      files: Record<string, unknown>;
    };
    for (const [rel, doc] of Object.entries(tree.files)) {
      const path = join(dir, ...rel.split('/'));
      await mkdir(join(path, '..'), { recursive: true });
      // every other file by its name only: the scan opens none of them
      await writeFile(path, doc === null ? '' : JSON.stringify(doc));
    }
    const manifest = ProjectManifest.parse(
      JSON.parse(await readFile(join(FIXTURE, 'manifest.json'), 'utf8')),
    );
    const [space] = manifest.spaces ?? [];
    const summary = space?.source?.summary;
    if (!space || !summary) throw new Error('the fixture has no space with a summary');

    const scan = await scanInspectorExport(dir, null);
    expect(scan.inspections).toHaveLength(1);
    const insp = scan.inspections[0];
    if (!insp) throw new Error('no inspection');
    // the space: that inspection's, under the name the picker would show for it
    expect(insp.id).toBe(space.source?.inspectionId);
    expect(uniqueSpaceName(insp.name, [])).toBe(space.name);
    expect(insp.description).toBe(space.description);
    // point clouds: one per flight that has one, and the merged one
    expect(insp.flights.filter((f) => f.cloud).length).toBe(summary.clouds.flights);
    expect(insp.mergedCloud ? 1 : 0).toBe(summary.clouds.merged);
    expect(insp.flights.filter((f) => f.path).length).toBe(summary.flightLines);
    expect(insp.findings).toBe(summary.findings.total);
    // pictures by kind: the thermal one is the picture the snapshot's record names
    expect(insp.pictures).toEqual(summary.pictures);
    expect(summary.pictures.thermal).toBeGreaterThan(0);
    // left out: the export's points of interest without a snapshot
    expect(insp.poisWithoutSnapshot).toBe(summary.leftOut.poisWithoutSnapshot);
    expect(summary.leftOut.poisWithoutSnapshot).toBeGreaterThan(0);
    // the flights, in the import's order, with the same start and duration
    expect(
      insp.flights.map((f) => [
        f.id,
        f.name,
        f.startedAt === undefined ? null : Date.parse(f.startedAt),
        f.durationS ?? null,
      ]),
    ).toEqual(
      (summary.flights ?? []).map((f) => [
        f.id,
        f.name,
        f.startedAt === undefined ? null : Date.parse(f.startedAt),
        f.durationS ?? null,
      ]),
    );
    // the videos: the items the picker counts are the items the import planned, with their size
    expect((insp.videos?.main ?? 0) + (insp.videos?.thermal ?? 0)).toBeGreaterThan(0);
    expect(summary.videos).toMatchObject({ ...insp.videos });
    expect(summary.videos?.copies).toHaveLength(
      (insp.videos?.main ?? 0) + (insp.videos?.thermal ?? 0),
    );
  });
});
