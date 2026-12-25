// Detect and scan a Flyability Inspector export folder for the inspection picker. Reads only the
// small JSON files (inspection, flight, map, poi, snapshot, asset) and lists the snapshot and
// flight folders (names and sizes) to count the pictures and videos an import brings; never opens
// a cloud, log, picture or video, and never copies the operator e-mail or a flight's launch
// location into the result.
import { spacesOf, type InspectorScan, type ProjectManifest } from '@aio/schema';
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

type Json = Record<string, unknown>;
interface Rec {
  data: Json;
  dir: string;
}

async function readJson(path: string): Promise<Json | null> {
  try {
    const v: unknown = JSON.parse(await readFile(path, 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
  } catch {
    return null;
  }
}

/** The records `<root>/<kind>/<id>/<file>` (never a `.backup` revision). */
async function records(root: string, kind: string, file: string): Promise<Rec[]> {
  let names: string[];
  try {
    names = await readdir(join(root, kind));
  } catch {
    return [];
  }
  const out: Rec[] = [];
  for (const n of names.sort()) {
    const dir = join(root, kind, n);
    const data = await readJson(join(dir, file));
    if (data) out.push({ data, dir });
  }
  return out;
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

/** Whether a file listed under `key` (`point_clouds`, `trajectories`) of a map is on disk. */
async function hasListed(map: Rec, key: string): Promise<boolean> {
  const list = map.data[key];
  if (!Array.isArray(list)) return false;
  for (const item of list) {
    const name = str((item as Json | null)?.file_path);
    if (name && (await isFile(join(map.dir, name)))) return true;
  }
  return false;
}

async function generationOf(flights: Rec[]): Promise<InspectorScan['generation']> {
  const found = new Set<InspectorScan['generation']>();
  for (const f of flights) {
    let names: string[] = [];
    try {
      names = await readdir(f.dir);
    } catch {
      /* no folder */
    }
    for (const n of names) {
      if (/_obcbag\.bag$/i.test(n)) found.add('2024-bag');
      else if (/_obcbag\.mcap$/i.test(n)) found.add('2025-mcap');
    }
  }
  const [only] = [...found];
  return found.size === 1 && only ? only : 'unknown';
}

/** Compare strings by Unicode code point (Python's `str` order), not by locale or UTF-16 unit. */
export function byCodePoint(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i) ?? 0;
    const y = b.codePointAt(j) ?? 0;
    if (x !== y) return x - y;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  return (i < a.length ? 1 : 0) - (j < b.length ? 1 : 0);
}

/** The picture files the import takes (python flyability/pipeline.py, `PHOTO_SUFFIXES`). */
const PICTURE = /\.(jpe?g|png)$/i;
/**
 * Which files of a flight's folder are its videos: the rule of the import
 * (python flyability/video.py, `split_videos`; the shared cases are in
 * `__fixtures__/video-files.json`). A video ends in `.mov` or `.mp4` and has no dot in front (a
 * file browser of another system leaves such copies); a name that says thermal is the thermal
 * camera's, the first by name; the others are the main camera's, in the order they play.
 */
const VIDEO = /\.(mov|mp4)$/i;
const THERMAL_VIDEO = /thermal/i;

export function splitVideos(names: readonly string[]): { main: string[]; thermal: string | null } {
  const videos = names
    .filter((n) => !n.startsWith('.') && VIDEO.test(n))
    .sort((a, b) => byCodePoint(a.toLowerCase(), b.toLowerCase()) || byCodePoint(a, b));
  return {
    main: videos.filter((n) => !THERMAL_VIDEO.test(n)),
    thermal: videos.find((n) => THERMAL_VIDEO.test(n)) ?? null,
  };
}

/** The file names in a folder, lower case (a missing folder holds none). */
async function fileNames(dir: string): Promise<Set<string>> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return new Set(entries.filter((e) => e.isFile()).map((e) => e.name.toLowerCase()));
  } catch {
    return new Set();
  }
}

/**
 * Which pictures of a snapshot an import brings: the original and the annotated one (the keys
 * `original_rbg` and `result_annotated` of its `picture`) and the thermal original
 * (`original_thermal`), each by the key of the record alone, as python flyability/export.py
 * reads them: a file the record does not name is not brought, so it is not counted (a snapshot
 * without a thermal picture brings two pictures and counts none). Each counts only when its file
 * is in the snapshot's folder and is a picture the import takes. The adjusted picture, the
 * thumbnail and the extra camera frame are never brought.
 */
async function picturesOf(s: Rec): Promise<{ original: 0 | 1; annotated: 0 | 1; thermal: 0 | 1 }> {
  const pic = s.data.picture;
  const keys = pic && typeof pic === 'object' && !Array.isArray(pic) ? (pic as Json) : {};
  const names = await fileNames(s.dir);
  const has = (key: string): boolean => {
    const name = str(keys[key])?.toLowerCase() ?? '';
    return name !== '' && PICTURE.test(name) && names.has(name);
  };
  return {
    original: has('original_rbg') ? 1 : 0,
    annotated: has('result_annotated') ? 1 : 0,
    thermal: has('original_thermal') ? 1 : 0,
  };
}

/** The video files of a flight: how many of the main camera, whether a thermal one, their size. */
async function videosOf(dir: string): Promise<{ main: number; thermal: number; bytes: number }> {
  const files = new Map<string, number>();
  try {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (!e.isFile()) continue;
      try {
        files.set(e.name, (await stat(join(dir, e.name))).size);
      } catch {
        /* gone meanwhile */
      }
    }
  } catch {
    /* no folder */
  }
  const { main, thermal } = splitVideos([...files.keys()]);
  const taken = thermal === null ? main : [...main, thermal];
  return {
    main: main.length,
    thermal: thermal === null ? 0 : 1,
    bytes: taken.reduce((n, name) => n + (files.get(name) ?? 0), 0),
  };
}

const finite = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/** Some exports stamp the end of the flight. Only shift the display clock when both
 * durations agree with the elapsed time since creation. Keep the raw stamp for ordering. */
function flightStart(f: Json, stamp: number, durationUs: number | null): number {
  const created = finite((f.audit as Json | null)?.created_date);
  const sync = f.time_sync as Json | null;
  const start = finite(sync?.phase_start_time);
  const end = finite(sync?.phase_end_time);
  if (
    created === null ||
    created <= 0 ||
    start === null ||
    start < 0 ||
    end === null ||
    end <= start ||
    durationUs === null ||
    durationUs <= 0
  )
    return stamp;
  const elapsed = stamp - created;
  const span = (end - start) / 1_000_000;
  return elapsed > 3 &&
    Math.abs(elapsed - span) <= 3 &&
    Math.abs(elapsed - durationUs / 1_000_000) <= 3
    ? Math.trunc(stamp - span)
    : stamp;
}

/** When a flight started and how long it lasted (`duration`, µs). */
function flightTimes(f: Json): { startedAt?: string; durationS?: number } {
  const at = finite(f.datetime_utc);
  const us = finite(f.duration);
  const started =
    at !== null && at > 0 ? new Date(flightStart(f, Math.trunc(at), us) * 1000) : null;
  return {
    ...(started && !Number.isNaN(started.getTime()) ? { startedAt: started.toISOString() } : {}),
    ...(us !== null && us > 0 ? { durationS: us / 1_000_000 } : {}),
  };
}

function alignment(f: Json): 'relocalised' | 'transform' | 'reference' {
  if (f.relocalized === true) return 'relocalised';
  return f.transform != null ? 'transform' : 'reference';
}

export async function scanInspectorExport(
  root: string,
  manifest: ProjectManifest | null,
): Promise<InspectorScan> {
  const [inspections, flights, maps, pois, snapshots, assets] = await Promise.all([
    records(root, 'inspections', 'inspection.json'),
    records(root, 'flights', 'flight.json'),
    records(root, 'maps', 'map.json'),
    records(root, 'pois', 'poi.json'),
    records(root, 'snapshots', 'snapshot.json'),
    records(root, 'assets', 'asset.json'),
  ]);

  const idOf = (r: Rec): string => {
    const id = str(r.data.id);
    return id !== null && id !== '' ? id : basename(r.dir);
  };
  const spaces = manifest ? spacesOf(manifest) : [];
  const assetNames = new Map(assets.map((a) => [idOf(a), str(a.data.name)]));
  const poiIds = new Set(pois.map(idOf));
  const inspIds = inspections.map(idOf);
  const flightInsp = new Map(flights.map((f) => [idOf(f), str(f.data.inspection_id) ?? '']));

  // Same grouping as the import: a snapshot belongs to its flight's inspection, else to the sole
  // inspection, else it is skipped; its key is its POI when that is known, else its own.
  const findings = new Map<string, Set<string>>(inspIds.map((i) => [i, new Set<string>()]));
  const photos = new Map<string, number>();
  const pictures = new Map<string, { original: number; annotated: number; thermal: number }>();
  /** Points of interest a snapshot names, in any inspection. */
  const namedPois = new Set<string>();
  for (const s of snapshots) {
    namedPois.add(str(s.data.poi_id) ?? '');
    let iid = flightInsp.get(str(s.data.flight_id) ?? '');
    if (iid === undefined || !findings.has(iid)) {
      if (inspIds.length !== 1) continue;
      iid = inspIds[0];
    }
    const poi = str(s.data.poi_id) ?? '';
    photos.set(iid ?? '', (photos.get(iid ?? '') ?? 0) + 1);
    const sum = pictures.get(iid ?? '') ?? { original: 0, annotated: 0, thermal: 0 };
    const mine = await picturesOf(s);
    sum.original += mine.original;
    sum.annotated += mine.annotated;
    sum.thermal += mine.thermal;
    pictures.set(iid ?? '', sum);
    findings.get(iid ?? '')?.add(poiIds.has(poi) ? poi : 'orphan:' + idOf(s));
  }

  const mapsOf = (type: string, parent: string): Rec[] =>
    maps.filter((m) => m.data.parent_type === type && str(m.data.parent_id) === parent);
  // The import's order (python flyability/export.py): datetime_utc in whole seconds (none = 0),
  // then name, then id, both by code point so the picker and the import agree.
  const stamp = (f: Rec): number =>
    typeof f.data.datetime_utc === 'number' && Number.isFinite(f.data.datetime_utc)
      ? Math.trunc(f.data.datetime_utc)
      : 0;

  // A point of interest names its asset, not an inspection: those no snapshot names are left out
  // by the import. Their number is a count of the export, the same on each of its inspections (as
  // python flyability/export.py gives it); the picker shows it once per export and never adds up.
  const lonePois = pois.filter((p) => !namedPois.has(idOf(p))).length;

  const out: InspectorScan['inspections'] = [];
  for (const insp of inspections) {
    const inspId = idOf(insp);
    const own = flights
      .filter((f) => flightInsp.get(idOf(f)) === inspId)
      .sort(
        (x, y) =>
          stamp(x) - stamp(y) ||
          byCodePoint(str(x.data.name) ?? '', str(y.data.name) ?? '') ||
          byCodePoint(idOf(x), idOf(y)),
      );
    let mergedCloud = false;
    for (const m of mapsOf('Inspection', inspId)) {
      if (await hasListed(m, 'point_clouds')) {
        mergedCloud = true;
        break;
      }
    }
    const films = new Map<string, { main: number; thermal: number; bytes: number }>();
    for (const f of own) films.set(idOf(f), await videosOf(f.dir));
    const description = (str(insp.data.description) ?? '').trim().slice(0, 4000);
    out.push({
      id: inspId,
      // a name that is no text is no name (as the import reads it): the picker and the import
      // then both name the space `Inspection <first 8 of the id>`
      name: str(insp.data.name) ?? '',
      mergedCloud,
      findings: findings.get(inspId)?.size ?? 0,
      photos: photos.get(inspId) ?? 0,
      importedAs:
        spaces.find((s) => s.source?.kind === 'flyability' && s.source.inspectionId === inspId)
          ?.id ?? null,
      flights: await Promise.all(
        own.map(async (f) => {
          const fid = idOf(f);
          const map = mapsOf('Flight', fid)[0];
          return {
            id: fid,
            name: str(f.data.name) ?? fid,
            cloud: map ? await hasListed(map, 'point_clouds') : false,
            path: map ? await hasListed(map, 'trajectories') : false,
            aligned: alignment(f.data),
            ...flightTimes(f.data),
            videos: films.get(fid)?.main ?? 0,
            ...((films.get(fid)?.thermal ?? 0) > 0 ? { thermalVideo: true } : {}),
          };
        }),
      ),
      ...(description !== '' ? { description } : {}),
      pictures: pictures.get(inspId) ?? { original: 0, annotated: 0, thermal: 0 },
      // one footage item per flight and camera, whatever the number of files it is split in
      videos: {
        main: [...films.values()].filter((v) => v.main > 0).length,
        thermal: [...films.values()].filter((v) => v.thermal > 0).length,
        bytes: [...films.values()].reduce((n, v) => n + v.bytes, 0),
      },
      poisWithoutSnapshot: lonePois,
    });
  }

  let asset: string | null = null;
  for (const insp of inspections) {
    const name = assetNames.get(str(insp.data.asset_id) ?? '');
    if (name) {
      asset = name;
      break;
    }
  }
  return { root, generation: await generationOf(flights), asset, inspections: out };
}
