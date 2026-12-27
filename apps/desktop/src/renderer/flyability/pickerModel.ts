import {
  SPACE_NAME_MAX,
  uniqueSpaceName,
  type InspectorMission,
  type InspectorScan,
  type InspectorSelection,
} from '@aio/schema';

type Inspection = InspectorScan['inspections'][number];
type Flight = Inspection['flights'][number];
type Export = InspectorMission['exports'][number];

/** What is ticked: per inspection, whether it comes in and which of its flights. */
export interface Choice {
  inspections: Readonly<Record<string, { on: boolean; flights: readonly string[] }>>;
  /** Inspections whose flight videos are left out (the videos tick taken off). */
  videosOff?: readonly string[];
}

/** The longest space name a selection may carry (`InspectorSelection` `space`). */
export { SPACE_NAME_MAX };

/** A flight with neither a cloud nor a path has nothing to bring in. */
export const importable = (f: Flight): boolean => f.cloud || f.path;

const importableIds = (i: Inspection): string[] => i.flights.filter(importable).map((f) => f.id);

/** New inspections ticked with every flight that has data; imported ones unticked (and marked). */
export function initialChoice(scan: InspectorScan): Choice {
  const out: Record<string, { on: boolean; flights: readonly string[] }> = {};
  for (const i of scan.inspections) {
    const fresh = i.importedAs === null;
    out[i.id] = { on: fresh, flights: fresh ? importableIds(i) : [] };
  }
  return { inspections: out };
}

/** The whole inspection on (every flight with data) or off. */
export function toggleInspection(choice: Choice, scan: InspectorScan, id: string): Choice {
  const i = scan.inspections.find((x) => x.id === id);
  const cur = choice.inspections[id];
  if (!i || !cur) return choice;
  const all = importableIds(i);
  const full = cur.on && all.every((f) => cur.flights.includes(f));
  const next = full ? { on: false, flights: [] } : { on: true, flights: all };
  return { ...choice, inspections: { ...choice.inspections, [id]: next } };
}

/** One flight; the last flight unticked unticks the inspection, a flight ticked ticks it. */
export function toggleFlight(
  choice: Choice,
  scan: InspectorScan,
  inspectionId: string,
  flightId: string,
): Choice {
  const i = scan.inspections.find((x) => x.id === inspectionId);
  const cur = choice.inspections[inspectionId];
  const f = i?.flights.find((x) => x.id === flightId);
  if (!i || !cur || !f || !importable(f)) return choice;
  const flights = cur.flights.includes(flightId)
    ? cur.flights.filter((x) => x !== flightId)
    : [...cur.flights, flightId];
  const next = { on: flights.length > 0, flights };
  return { ...choice, inspections: { ...choice.inspections, [inspectionId]: next } };
}

/** The flight videos of an inspection: brought (as smaller copies), or left out. */
export function toggleVideos(choice: Choice, id: string): Choice {
  const off = choice.videosOff ?? [];
  return { ...choice, videosOff: off.includes(id) ? off.filter((x) => x !== id) : [...off, id] };
}

/** Whether the flight videos of an inspection come in (the tick is on until taken off). */
export const videosOn = (choice: Choice, id: string): boolean =>
  !(choice.videosOff ?? []).includes(id);

/** Whether the export holds a flight video of this inspection. */
export const hasVideos = (i: Inspection): boolean =>
  (i.videos?.main ?? 0) + (i.videos?.thermal ?? 0) > 0;

/**
 * The request for `builder:import`; null when nothing is ticked. `flights` is left out for all,
 * and `videos` is sent only as false (the videos tick taken off an inspection that has videos).
 */
export function selectionOf(choice: Choice, scan: InspectorScan): InspectorSelection | null {
  const picked: InspectorSelection['inspections'] = [];
  for (const i of scan.inspections) {
    const c = choice.inspections[i.id];
    if (!c?.on) continue;
    const all = importableIds(i);
    const flights = all.filter((f) => c.flights.includes(f));
    // an inspection with flights but none ticked has nothing to bring in
    if (all.length > 0 && flights.length === 0) continue;
    picked.push({
      id: i.id,
      ...(flights.length === all.length ? {} : { flights }),
      ...(videosOn(choice, i.id) ? {} : { videos: false }),
    });
  }
  return picked.length === 0 ? null : { inspections: picked };
}

/**
 * Every export's inspections as one scan, for the per-inspection ticks (inspection ids are
 * unique across exports; a repeat of one already listed is left out).
 */
export function flatScan(mission: InspectorMission): InspectorScan {
  const seen = new Set<string>();
  const inspections: Inspection[] = [];
  for (const e of mission.exports)
    for (const i of e.scan.inspections) {
      if (seen.has(i.id)) continue;
      seen.add(i.id);
      inspections.push(i);
    }
  return {
    root: mission.root,
    generation: mission.exports[0]?.scan.generation ?? 'unknown',
    asset: mission.exports.length === 1 ? (mission.exports[0]?.scan.asset ?? null) : null,
    inspections,
  };
}

/** The picked folder as a mission of one export (a picker opened on a bare scan). */
export function missionOfScan(path: string, scan: InspectorScan): InspectorMission {
  return {
    root: path,
    exports: [{ path, name: scan.asset ?? path, scan }],
    skipped: { folders: [], files: 0 },
    capped: false,
  };
}

/** The last folder of a path, whichever way its separators lean. */
export function folderName(path: string): string {
  return (
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? path
  );
}

/** One folder however it was written: separators, a trailing one and case do not tell two apart. */
const folderKey = (path: string): string =>
  path
    .replace(/[\\/]+/g, '/')
    .replace(/\/$/, '')
    .toLowerCase();

/** Whether the export is the picked folder itself (or the picked folder lies inside it). */
function isPicked(mission: InspectorMission, e: Export): boolean {
  const key = folderKey(e.path);
  return (
    key === folderKey(mission.root) ||
    (mission.exportAbove !== undefined && key === folderKey(mission.exportAbove))
  );
}

/** A dropped folder whose one export another dropped folder (`as`) already brings. */
export interface SameExport {
  /** The dropped folder's name. */
  folder: string;
  /** The name of the dropped folder that brings the export. */
  as: string;
}

/** The mission the picker shows: several dropped folders also say which of them were merged. */
export type PickerMission = InspectorMission & {
  /** Dropped folders of an export listed already: each is imported once (absent when none). */
  sameExport?: readonly SameExport[];
};

/**
 * Several folders read at once (dropped together) as the one mission the picker shows, in drop
 * order. One folder is its own mission, untouched. With several, each dropped export is listed
 * like an export of a folder of exports: named after its folder. An export met twice is listed
 * once, and a dropped folder that only repeats an export listed already (an export and its
 * `inspections` folder) is named in `sameExport`; a dropped folder that holds no export is named
 * among the skipped folders, and what a folder of exports skipped is listed under that folder's
 * name.
 */
export function mergeMissions(
  found: readonly { path: string; mission: InspectorMission }[],
): PickerMission {
  const [only] = found;
  if (only && found.length === 1) return only.mission;
  const exports: Export[] = [];
  /** Each export listed, by folder: the dropped folder that brought it. */
  const broughtBy = new Map<string, string>();
  const folders: string[] = [];
  const sameExport: SameExport[] = [];
  let files = 0;
  let capped = false;
  for (const { path, mission } of found) {
    capped ||= mission.capped;
    if (mission.exports.length === 0) {
      folders.push(folderName(path));
      continue;
    }
    const sole = mission.exports.length === 1 ? mission.exports[0] : undefined;
    const as = sole ? broughtBy.get(folderKey(sole.path)) : undefined;
    if (sole && as !== undefined) {
      // the export folder itself again says nothing: it is listed under its own name
      if (folderKey(path) !== folderKey(sole.path))
        sameExport.push({ folder: folderName(path), as });
      continue;
    }
    files += mission.skipped.files;
    folders.push(...mission.skipped.folders.map((f) => `${folderName(path)}/${f}`));
    for (const e of mission.exports) {
      const key = folderKey(e.path);
      if (broughtBy.has(key)) continue;
      broughtBy.set(key, folderName(path));
      exports.push(isPicked(mission, e) ? { ...e, name: folderName(e.path) } : e);
    }
  }
  return {
    root: '',
    exports,
    skipped: { folders, files },
    capped,
    ...(sameExport.length > 0 ? { sameExport } : {}),
  };
}

/** Whether all, some or none of an export's inspections come in. */
export function chamberTick(choice: Choice, scan: InspectorScan): 'all' | 'some' | 'none' {
  const picked = selectionOf(choice, scan)?.inspections ?? [];
  if (picked.length === 0) return 'none';
  const full = scan.inspections.every((i) => {
    const c = choice.inspections[i.id];
    return c?.on === true && importableIds(i).every((f) => c.flights.includes(f));
  });
  return full ? 'all' : 'some';
}

/** The whole export on (every inspection with every flight that has data) or off. */
export function toggleChamber(choice: Choice, scan: InspectorScan): Choice {
  const on = chamberTick(choice, scan) !== 'all';
  const next = { ...choice.inspections };
  for (const i of scan.inspections)
    next[i.id] = on ? { on: true, flights: importableIds(i) } : { on: false, flights: [] };
  return { ...choice, inspections: next };
}

/** What an import of one inspection brings, counted as the summary after the import counts it. */
export interface Arrivals {
  /** The ticked flights' clouds and the merged one. */
  clouds: number;
  flightLines: number;
  findings: number;
  pictures: { total: number; original: number; annotated: number; thermal: number };
  /**
   * The flight videos, or null when there are none or they are left out. With every flight ticked
   * the export's own count by kind and the size of the files; with some flights only, the main
   * camera videos of those flights (the scan knows no more per flight).
   */
  videos: { count: number; main?: number; thermal?: number; bytes?: number } | null;
}

/**
 * What ticking this inspection (with these flights) brings. The pictures are the original and the
 * annotated one of each snapshot and the thermal original where the export holds one; a scan that
 * does not say which (an older build) counts two per snapshot.
 */
export function arrivals(
  i: Inspection,
  c: { flights: readonly string[] },
  withVideos = true,
): Arrivals {
  const usable = i.flights.filter(importable);
  const ticked = usable.filter((f) => c.flights.includes(f.id));
  const p = i.pictures ?? { original: i.photos, annotated: i.photos, thermal: 0 };
  let videos: Arrivals['videos'] = null;
  if (withVideos && i.videos && hasVideos(i)) {
    if (ticked.length === usable.length) {
      const { main, thermal, bytes } = i.videos;
      videos = { count: main + thermal, main, thermal, bytes };
    } else {
      // one item per flight and camera, as the import plans them
      const count =
        ticked.filter((f) => (f.videos ?? 0) > 0).length +
        ticked.filter((f) => f.thermalVideo === true).length;
      videos = count > 0 ? { count } : null;
    }
  }
  return {
    clouds: ticked.filter((f) => f.cloud).length + (i.mergedCloud ? 1 : 0),
    flightLines: ticked.filter((f) => f.path).length,
    findings: i.findings,
    pictures: { total: p.original + p.annotated + p.thermal, ...p },
    videos,
  };
}

/**
 * The points of interest of an export that no snapshot names: the import leaves them out. A point
 * of interest names its asset, not an inspection, so this is one number for the export: the scan
 * gives the same count on each inspection (as the import's summary does on each space), and it is
 * taken once, never added up.
 */
export function leftOutPois(scan: InspectorScan): number {
  return scan.inspections.reduce((n, i) => Math.max(n, i.poisWithoutSnapshot ?? 0), 0);
}

/** What the selected inspections will bring. Without a choice this counts the whole folder. */
export function missionTotals(
  mission: InspectorMission,
  choice?: Choice,
): {
  spaces: number;
  clouds: number;
  flightLines: number;
  findings: number;
  pictures: number;
  videos: number;
} {
  const out = { spaces: 0, clouds: 0, flightLines: 0, findings: 0, pictures: 0, videos: 0 };
  const scan = flatScan(mission);
  const selected = choice ? (selectionOf(choice, scan)?.inspections ?? []) : null;
  for (const i of scan.inspections) {
    const entry = selected?.find((s) => s.id === i.id);
    if (selected && !entry) continue;
    const a = arrivals(i, { flights: entry?.flights ?? importableIds(i) }, entry?.videos !== false);
    out.spaces += 1;
    out.clouds += a.clouds;
    out.flightLines += a.flightLines;
    out.findings += a.findings;
    out.pictures += a.pictures.total;
    out.videos += a.videos?.count ?? 0;
  }
  return out;
}

/** The name a new space gets, and whether it had to be changed to stay the only one of its name. */
export interface SpacePlan {
  name: string;
  renamed: boolean;
}

/** The name an inspection is listed under: its own, else the one the import gives a nameless one. */
export function inspectionLabel(i: Pick<Inspection, 'id' | 'name'>): string {
  return i.name.trim() || `Inspection ${i.id.slice(0, 8)}`;
}

/**
 * The name of the space each inspection that has none yet gets, by the one naming rule of the
 * import: the name of the export's folder for the sole inspection of an export found below the
 * picked folder (an inspection's own name is often only a date), else the inspection's name
 * (`Inspection <first 8 of its id>` when it has none), made distinct (`uniqueSpaceName`) from
 * `taken` and from the ticked inspections before it. `taken` is `takenSpaceNames` of the project:
 * its listed spaces' names, never the project's own. The spaces the app makes ahead
 * (`packages/project/src/builder/raw.ts`) and the pipeline (`new_space_name` in python
 * flyability/pipeline.py) hold the same rule, and `missionRequest` asks by name for every space
 * whose name is not the inspection's own, so the name shown here is the name that is made. The
 * shared cases: `packages/project/src/builder/flyability/__fixtures__/space-names.json`. An
 * inspection that is a space already has no entry: it merges into its space, under that name.
 */
export function spaceNames(
  choice: Choice,
  mission: InspectorMission,
  taken: readonly string[],
): Map<string, SpacePlan> {
  const out = new Map<string, SpacePlan>();
  const used = [...taken];
  const seen = new Set<string>();
  for (const e of mission.exports) {
    const picked = isPicked(mission, e);
    const sole = e.scan.inspections.length === 1 ? e.scan.inspections[0] : undefined;
    const ticked = new Set((selectionOf(choice, e.scan)?.inspections ?? []).map((i) => i.id));
    for (const i of e.scan.inspections) {
      if (seen.has(i.id)) continue;
      seen.add(i.id);
      if (i.importedAs !== null) continue;
      const base = (!picked && sole?.id === i.id ? e.name.trim() : '') || inspectionLabel(i);
      const name = uniqueSpaceName(base, used, folderName(e.path));
      out.set(i.id, { name, renamed: name !== base.slice(0, SPACE_NAME_MAX) });
      if (ticked.has(i.id)) used.push(name);
    }
  }
  return out;
}

/**
 * The import request: the ticked exports' folders and their inspections. A new space is asked for
 * by name where the import would not give that name by itself: the sole inspection of an export
 * found below the picked folder (named after the export's folder), and a name that had to be made
 * distinct (`spaceNames`). Null when nothing is ticked.
 */
export function missionRequest(
  choice: Choice,
  mission: InspectorMission,
  taken: readonly string[] = [],
): { paths: string[]; inspector: InspectorSelection } | null {
  const paths: string[] = [];
  const picked: InspectorSelection['inspections'] = [];
  const sent = new Set<string>();
  const names = spaceNames(choice, mission, taken);
  for (const e of mission.exports) {
    const sel = selectionOf(choice, e.scan);
    if (!sel) continue;
    const own = isPicked(mission, e);
    const sole = e.scan.inspections.length === 1 ? e.scan.inspections[0] : undefined;
    const fresh = sel.inspections.filter((i) => !sent.has(i.id));
    if (fresh.length === 0) continue;
    paths.push(e.path);
    for (const i of fresh) {
      sent.add(i.id);
      const plan = names.get(i.id);
      const named = plan !== undefined && ((!own && sole?.id === i.id) || plan.renamed);
      picked.push(named ? { ...i, space: plan.name } : i);
    }
  }
  return picked.length === 0 ? null : { paths, inspector: { inspections: picked } };
}
