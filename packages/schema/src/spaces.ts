import type { Issue } from './annotation';
import type { Vec3 } from './common';
import type { Layer } from './layers';
import type { Crs, ProjectManifest, Space } from './manifest';

/** The id of the implicit space every layer without `space` is in. */
export const DEFAULT_SPACE_ID = 'main';

/** The longest name a space may have (`builder:renameSpace`, `InspectorSelection`). */
export const SPACE_NAME_MAX = 200;

/** What a project holds besides its layers that is in a space: findings and saved measurements. */
export interface SpaceRecords {
  issues?: readonly Pick<Issue, 'sightings' | 'space'>[];
  measurements?: readonly { space?: string | undefined }[];
}

/**
 * Whether any finding or saved measurement is in `main`, outside the listed spaces: an older one
 * that names no space, or a finding whose layer and recorded space are both gone. For
 * `spacesOf`, so such a record stays reachable in a project whose layers all name a space.
 */
export function holdsOutside(m: ProjectManifest, held: SpaceRecords): boolean {
  return (
    (held.measurements ?? []).some((x) => spaceOfMeasurement(x, m) === DEFAULT_SPACE_ID) ||
    (held.issues ?? []).some((i) => spaceOfIssue(m, i) === DEFAULT_SPACE_ID)
  );
}

/**
 * The spaces of a project, in order: the listed ones, then the implicit `main` space (the
 * project's own `crs` and `origin`). `main` is left out when the project lists spaces, every
 * layer names a listed one and nothing else is held outside them (`outside`, from `holdsOutside`: a
 * finding or a measurement in `main`; a caller that does not know the records leaves it out).
 * It comes last (29 Nov 2026) so it is never the space shown by default while a listed one
 * exists; a project that lists no space has `main` alone.
 */
export function spacesOf(m: ProjectManifest, outside = false): Space[] {
  const listed = (m.spaces ?? []).filter((s) => s.id !== DEFAULT_SPACE_ID);
  const implicit: Space = { id: DEFAULT_SPACE_ID, name: m.name, crs: m.crs, origin: m.origin };
  // a layer that names a space the project no longer lists is outside too (`spaceOfLayer`)
  const inside = (l: Pick<Layer, 'space'>) => listed.some((s) => s.id === l.space);
  if (listed.length > 0 && !outside && m.layers.every(inside)) return listed;
  return [...listed, implicit];
}

/**
 * The space shown when none was chosen: the first listed one, else `main`. What is held outside
 * the spaces never changes it, since `main` comes last.
 */
export function defaultSpaceId(m: ProjectManifest): string {
  return spacesOf(m)[0]?.id ?? DEFAULT_SPACE_ID;
}

/** What a reading of a space needs of the project: the spaces it lists. */
interface ListsSpaces {
  spaces?: readonly { id: string }[] | undefined;
}

/** The space `named` read against the project: itself while listed, else `main`. */
function listedOrMain(named: string | undefined, m: ListsSpaces | undefined): string {
  if (named === undefined || named === DEFAULT_SPACE_ID) return DEFAULT_SPACE_ID;
  if (m === undefined) return named;
  return (m.spaces ?? []).some((s) => s.id === named) ? named : DEFAULT_SPACE_ID;
}

/**
 * The space a layer is in. Read against the project (`m`), a layer that names a space the project
 * no longer lists is in `main`, outside the spaces, as its frame is the project's (`layerFrame`):
 * it shows under "Outside the spaces" instead of in no space at all. That happens when a space is
 * deleted while an import that files into it is on its way, and in a hand-edited or synced
 * manifest. Without `m` the answer is the space the layer names. Python: `space_of_layer`.
 */
export function spaceOfLayer(l: Pick<Layer, 'space'>, m?: ListsSpaces): string {
  return listedOrMain(l.space, m);
}

/** The layers of one space, in manifest order (`main`: also those naming an unlisted space). */
export function layersOfSpace(m: ProjectManifest, spaceId: string): Layer[] {
  return m.layers.filter((l) => spaceOfLayer(l, m) === spaceId);
}

/**
 * The space of an issue: that of the first sighting whose layer the project still has (`main`
 * when that layer names a space the project no longer lists), else the
 * space recorded on the issue (`Issue.space`) while the project lists it, else `main`. So a
 * finding stays in its space when the layer it was seen on is deleted.
 */
export function spaceOfIssue(
  m: Pick<ProjectManifest, 'layers' | 'spaces'>,
  issue: Pick<Issue, 'sightings' | 'space'>,
): string {
  for (const s of issue.sightings) {
    const layer = m.layers.find((l) => l.id === s.layer);
    if (layer) return spaceOfLayer(layer, m);
  }
  const kept = issue.space;
  if (kept !== undefined && (m.spaces ?? []).some((s) => s.id === kept)) return kept;
  return DEFAULT_SPACE_ID;
}

/**
 * The space a saved measurement was made in: the one recorded on it, else `main`. Read against
 * the project (`m`), one whose recorded space the project no longer lists is in `main` as well,
 * so it shows under "Outside the spaces" instead of in no space (deleting a space removes its
 * measurements, so only a hand-edited or synced file holds one).
 */
export function spaceOfMeasurement(
  measurement: { space?: string | undefined },
  m?: ListsSpaces,
): string {
  return listedOrMain(measurement.space, m);
}

/**
 * The frame a layer's files are written in: its space's crs and origin, else the project's (a
 * layer of a space the project does not list). A cloud's coordinates are read against this origin.
 */
export function layerFrame(
  m: ProjectManifest,
  l: Pick<Layer, 'space'>,
): { crs: Crs; origin: Vec3 } {
  return spaceFrame(m, spaceOfLayer(l)) ?? { crs: m.crs, origin: m.origin };
}

/**
 * The frame (crs and origin) of a space, or null when the project has no such space. `main` is
 * always the project's own frame, listed by `spacesOf` or not: it is there as soon as a finding
 * or a measurement is held outside the spaces.
 */
export function spaceFrame(m: ProjectManifest, spaceId: string): { crs: Crs; origin: Vec3 } | null {
  if (spaceId === DEFAULT_SPACE_ID) return { crs: m.crs, origin: m.origin };
  const s = spacesOf(m).find((x) => x.id === spaceId);
  return s ? { crs: s.crs, origin: s.origin } : null;
}

/** Whether a crs is a local metric frame with no map coordinates. */
export function isLocalCrs(crs: Crs): boolean {
  return 'local' in crs;
}

/**
 * The one test for a local frame (29 Nov 2026): whether the frame this layer's files are written
 * in is local, so it has no map, no latitude and longitude and no result in a map grid. It reads
 * the layer's own frame and never compares it with the project's, so a project whose own frame is
 * local answers the same as one that holds local spaces. Python: `is_local_frame` in
 * `aio_pipelines/spaces.py`.
 */
export function isLocalFrame(m: ProjectManifest, l: Pick<Layer, 'space'>): boolean {
  return isLocalCrs(layerFrame(m, l).crs);
}

/** Whether a space of the project has a local frame; false when the project has no such space. */
export function isLocalSpace(m: ProjectManifest, spaceId: string): boolean {
  const frame = spaceFrame(m, spaceId);
  return frame !== null && isLocalCrs(frame.crs);
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * Whether a layer is placed by map coordinates: its files or positions were written in the
 * project's map frame (a converted point cloud, a raster, a drawing, a placed model) or come
 * from GPS (a photo or panorama with a position, a video or walk with a flight track). A layer
 * that has none (photos without GPS, a 360 walk without a track, a model not placed yet) is
 * drawn wherever its space puts it.
 *
 * Read against the project (`m`), by what the layer holds and never by its kind alone: a layer
 * filed in a listed space with its own frame was written in that space's metres, whatever its
 * kind, so it carries no map coordinates. That is the video of a confined-space flight (its
 * pose file is the flight's track in the space) and every other layer of an Inspector import. A
 * drone video with a GPS track names no such space (a new layer names none yet, and
 * `spaceForNewLayer` keeps it outside a local space), so it still answers by its kind. A layer
 * in `main` answers by its kind as well, also in a project whose own frame is a local grid.
 */
export function carriesGeoreference(l: Layer, m: ProjectManifest): boolean {
  const space = spaceOfLayer(l, m);
  if (space !== DEFAULT_SPACE_ID && isLocalSpace(m, space)) return false;
  switch (l.kind) {
    case 'photos':
    case 'panoramas':
      return l.items.some((i) => i.pos !== undefined || i.pin?.gps !== undefined);
    case 'walk':
      return l.flight !== undefined;
    case 'mesh':
      return (
        l.georef !== undefined ||
        l.placement !== undefined ||
        l.transform.some((v, i) => v !== IDENTITY[i])
      );
    case 'flightline':
      return false;
    default:
      return true;
  }
}

/**
 * The space a layer made while `space` is on screen goes into (29 Nov 2026), or undefined when
 * it names none: no space on screen, `main`, a space the project does not list, or a layer
 * with map coordinates while that space has its own frame. Read against a local frame, map
 * coordinates would be taken for metres of the space, so such a layer stays outside the spaces.
 */
export function spaceForNewLayer(
  m: ProjectManifest,
  space: string | undefined,
  l: Layer,
): string | undefined {
  if (space === undefined || space === DEFAULT_SPACE_ID) return undefined;
  if (!(m.spaces ?? []).some((s) => s.id === space)) return undefined;
  return isLocalSpace(m, space) && carriesGeoreference(l, m) ? undefined : space;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The names a new space must differ from: those of the listed spaces, in order, whatever each
 * holds. `main` is not one of them, and neither is the project's own name (the window shows
 * `main` as "Outside the spaces", so a space may be named as its project). The one rule of the
 * picker, the spaces the app makes ahead and the pipeline (`space_names` in
 * `aio_pipelines/spaces.py`); a caller that names several spaces in one go adds each name it made
 * before the next. The shared cases are in
 * `packages/project/src/builder/flyability/__fixtures__/space-names.json`.
 */
export function takenSpaceNames(m: Pick<ProjectManifest, 'spaces'>): string[] {
  return (m.spaces ?? []).filter((s) => s.id !== DEFAULT_SPACE_ID).map((s) => s.name);
}

/**
 * A name for a new space that no space in `taken` has. A name that is taken gets the export
 * folder's name in brackets when that tells it apart, then a number from 2: `Tank 1`,
 * `Tank 1 (export-b)`, `Tank 1 (2)`. Names are compared without case and outer blanks. The app
 * (the picker, the spaces made ahead) and the pipeline (`flyability.import`) use the same rule,
 * so the name shown before an import is the name the space gets.
 */
export function uniqueSpaceName(name: string, taken: readonly string[], folder?: string): string {
  const base = name.trim() || 'Space';
  const free = (n: string) => !taken.some((t) => sameName(t, n));
  const fit = (suffix: string) =>
    `${base.slice(0, SPACE_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
  if (free(base)) return base.slice(0, SPACE_NAME_MAX);
  const from = folder?.trim() ?? '';
  if (from !== '' && !sameName(from, base)) {
    const named = fit(` (${from.slice(0, 80)})`);
    if (free(named)) return named;
  }
  for (let n = 2; ; n++) {
    const numbered = fit(` (${String(n)})`);
    if (free(numbered)) return numbered;
  }
}
