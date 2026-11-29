import type { Issue } from './annotation';
import type { Vec3 } from './common';
import type { Layer } from './layers';
import type { Crs, ProjectManifest, Space } from './manifest';

/** The id of the implicit space every layer without `space` is in. */
export const DEFAULT_SPACE_ID = 'main';

/** The longest name a space may have (`builder:renameSpace`, `InspectorSelection`). */
export const SPACE_NAME_MAX = 200;

/**
 * The spaces of a project, in order: the listed ones, then the implicit `main` space (the
 * project's own `crs` and `origin`). `main` is left out when the project lists spaces and every
 * layer names one. It comes last (29 Nov 2026) so it is never the space shown by default while a
 * listed one exists; a project that lists no space has `main` alone.
 */
export function spacesOf(m: ProjectManifest): Space[] {
  const listed = (m.spaces ?? []).filter((s) => s.id !== DEFAULT_SPACE_ID);
  const implicit: Space = { id: DEFAULT_SPACE_ID, name: m.name, crs: m.crs, origin: m.origin };
  if (listed.length > 0 && m.layers.every((l) => l.space !== undefined)) return listed;
  return [...listed, implicit];
}

/** The space shown when none was chosen: the first listed one, else `main`. */
export function defaultSpaceId(m: ProjectManifest): string {
  return spacesOf(m)[0]?.id ?? DEFAULT_SPACE_ID;
}

/** The space a layer is in. */
export function spaceOfLayer(l: Pick<Layer, 'space'>): string {
  return l.space ?? DEFAULT_SPACE_ID;
}

/** The layers of one space, in manifest order. */
export function layersOfSpace(m: ProjectManifest, spaceId: string): Layer[] {
  return m.layers.filter((l) => spaceOfLayer(l) === spaceId);
}

/**
 * The space of an issue: that of the first sighting whose layer the project still has, else the
 * space recorded on the issue (`Issue.space`) while the project lists it, else `main`. So a
 * finding stays in its space when the layer it was seen on is deleted.
 */
export function spaceOfIssue(
  m: ProjectManifest,
  issue: Pick<Issue, 'sightings' | 'space'>,
): string {
  for (const s of issue.sightings) {
    const layer = m.layers.find((l) => l.id === s.layer);
    if (layer) return spaceOfLayer(layer);
  }
  const kept = issue.space;
  if (kept !== undefined && (m.spaces ?? []).some((s) => s.id === kept)) return kept;
  return DEFAULT_SPACE_ID;
}

/** The space a saved measurement was made in: the one recorded on it, else `main`. */
export function spaceOfMeasurement(measurement: { space?: string | undefined }): string {
  return measurement.space ?? DEFAULT_SPACE_ID;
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

/** The frame (crs and origin) of a space, or null when the project has no such space. */
export function spaceFrame(m: ProjectManifest, spaceId: string): { crs: Crs; origin: Vec3 } | null {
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

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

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
