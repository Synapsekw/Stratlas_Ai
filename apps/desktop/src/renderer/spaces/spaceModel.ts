import {
  DEFAULT_SPACE_ID,
  SPACE_NAME_MAX,
  isLocalSpace,
  layersOfSpace,
  spaceFrame,
  spaceOfIssue,
  spaceOfLayer,
  spaceOfMeasurement,
  spacesOf,
  type Issue,
  type ProjectManifest,
  type Space,
} from '@aio/schema';
import { outsideHeldFor } from './outsideHeld';

/** Hidden layer ids per space, remembered while another space is on screen. */
export type SpaceMemory = Record<string, string[]>;

/**
 * The spaces of a project as the window lists them: the listed ones, then "Outside the spaces"
 * (`main`) when a layer names no space or when the project holds a finding or a saved
 * measurement outside its spaces. `outside` says the latter; left out, it is what the window
 * knows of the open project (`outsideHeld`), so every reader of the space on screen agrees.
 */
export function projectSpaces(m: ProjectManifest, outside = outsideHeldFor(m.id)): Space[] {
  return spacesOf(m, outside);
}

/** The preferred space when the project still has it, else the first space. */
export function activeSpaceOf(
  m: ProjectManifest,
  pref: string | undefined,
  outside?: boolean,
): string {
  const spaces = projectSpaces(m, outside);
  if (pref !== undefined && spaces.some((s) => s.id === pref)) return pref;
  return spaces[0]?.id ?? 'main';
}

/**
 * Whether the window is scoped to one space at a time: two spaces or more. (The name is older
 * than the crumb's own rule, `crumbShown`.)
 */
export function switcherShown(m: ProjectManifest, outside?: boolean): boolean {
  return projectSpaces(m, outside).length > 1;
}

/**
 * Whether the title bar shows the Space crumb: as soon as the project lists a space, also a
 * single one, so it can be renamed and asked what arrived in it. A project that lists no space
 * has none.
 */
export function crumbShown(m: ProjectManifest): boolean {
  return (m.spaces ?? []).some((s) => s.id !== DEFAULT_SPACE_ID);
}

/**
 * False only for a space with a local frame (`isLocalSpace`), or no such space. A georeferenced
 * crs the map cannot project (WKT, a state plane or national grid) still has the map view.
 */
export function mapAvailable(m: ProjectManifest, spaceId: string): boolean {
  return spaceFrame(m, spaceId) !== null && !isLocalSpace(m, spaceId);
}

/** Ids of the layers that belong to another space. */
export function offSpaceLayers(m: ProjectManifest, spaceId: string): string[] {
  const inside = new Set(layersOfSpace(m, spaceId).map((l) => l.id));
  return m.layers.filter((l) => !inside.has(l.id)).map((l) => l.id);
}

export function inSpace(m: ProjectManifest, spaceId: string): (issue: Issue) => boolean {
  return (issue) => spaceOfIssue(m, issue) === spaceId;
}

export function issuesInSpace(
  m: ProjectManifest,
  issues: readonly Issue[],
  spaceId: string,
): Issue[] {
  return issues.filter(inSpace(m, spaceId));
}

/**
 * Switching space: the layers to show and hide (idempotent intents for `applyVisibility`) and the
 * memory to keep. The hidden layers of the space left are remembered; the space entered gets back
 * what was hidden in it, and every layer of another space is hidden. Only the workspace's
 * in-memory hidden set changes through this, never a saved `visible` (checked for R17).
 */
export function scopeChange(
  m: ProjectManifest,
  from: string | null,
  to: string,
  hidden: Readonly<Record<string, true>>,
  memory: SpaceMemory,
): { show: string[]; hide: string[]; memory: SpaceMemory } {
  const next: SpaceMemory = { ...memory };
  if (from !== null && from !== to) {
    next[from] = layersOfSpace(m, from)
      .filter((l) => hidden[l.id])
      .map((l) => l.id);
  }
  // First entry: what is hidden now (saved `visible: false`, timeline dates) stays hidden.
  next[to] ??= layersOfSpace(m, to)
    .filter((l) => hidden[l.id])
    .map((l) => l.id);
  const kept = new Set(next[to]);
  const show: string[] = [];
  const hide: string[] = [];
  for (const l of layersOfSpace(m, to)) (kept.has(l.id) ? hide : show).push(l.id);
  hide.push(...offSpaceLayers(m, to));
  return { show, hide, memory: next };
}

/**
 * The manifest as the Layers column shows it: only the active space's layers once the project has
 * several spaces. The same object when it has one, so memoised readers see no change.
 */
export function scopedManifest(
  m: ProjectManifest,
  spaceId: string,
  outside?: boolean,
): ProjectManifest {
  if (!switcherShown(m, outside)) return m;
  return { ...m, layers: layersOfSpace(m, spaceId) };
}

/**
 * The saved measurements made in a space. One without a space is in `main`, and so is one whose
 * recorded space the project (`m`) no longer lists.
 */
export function measurementsInSpace<T extends { space?: string | undefined }>(
  measurements: readonly T[],
  spaceId: string,
  m?: Pick<ProjectManifest, 'spaces'>,
): T[] {
  return measurements.filter((x) => spaceOfMeasurement(x, m) === spaceId);
}

/**
 * The space to record on new things made while `spaceId` is on screen (a measurement, and through
 * it an import): the space itself when the project lists it, else none (`main` is never written).
 */
export function spaceToRecord(m: ProjectManifest, spaceId: string): string | undefined {
  if (spaceId === DEFAULT_SPACE_ID) return undefined;
  return (m.spaces ?? []).some((s) => s.id === spaceId) ? spaceId : undefined;
}

/**
 * New issues with their space recorded (`Issue.space`): that of the first sighting whose layer
 * the project holds, when the project lists it. So the issue stays in its space when that layer
 * is deleted later. `known`: the ids already seen (never touched: an older issue stays as it was
 * written). Answers the same array when no issue changed.
 */
export function withSpaceRecorded(
  m: ProjectManifest,
  issues: readonly Issue[],
  known: ReadonlySet<string>,
): readonly Issue[] {
  const listed = new Set((m.spaces ?? []).map((s) => s.id));
  if (listed.size === 0) return issues;
  /** The listed space of the first sighting whose layer the project holds, if any. */
  const spaceFor = (i: Issue): string | null => {
    for (const s of i.sightings) {
      const layer = m.layers.find((l) => l.id === s.layer);
      if (!layer) continue;
      const space = spaceOfLayer(layer);
      return space !== DEFAULT_SPACE_ID && listed.has(space) ? space : null;
    }
    return null;
  };
  const out = issues.map((i) => {
    if (known.has(i.id) || i.space !== undefined) return i;
    const space = spaceFor(i);
    return space === null ? i : { ...i, space };
  });
  return out.some((i, at) => i !== issues[at]) ? out : issues;
}

/** Whether a space can be renamed and deleted: a listed one, never the implicit `main`. */
export function spaceEditable(m: ProjectManifest, spaceId: string): boolean {
  return spaceId !== DEFAULT_SPACE_ID && (m.spaces ?? []).some((s) => s.id === spaceId);
}

/**
 * Why a new name for a space cannot be saved, before main is asked: nothing typed, the name it
 * has, or a name another listed space of the project has (compared without case and outer blanks,
 * as `uniqueSpaceName` does; never the project's own name). null: it can be sent.
 */
export function renameProblem(
  spaces: readonly Pick<Space, 'id' | 'name'>[],
  spaceId: string,
  name: string,
): 'empty' | 'same' | 'taken' | null {
  const typed = name.trim();
  if (typed === '') return 'empty';
  const own = spaces.find((s) => s.id === spaceId);
  if (own?.name === typed) return 'same';
  const key = typed.toLowerCase();
  // `main` is not a name to differ from: the crumb shows it as "Outside the spaces", so a space
  // may be named as its project (`takenSpaceNames`, which main applies)
  const others = spaces.filter((s) => s.id !== spaceId && s.id !== DEFAULT_SPACE_ID);
  if (others.some((s) => s.name.trim().toLowerCase() === key)) return 'taken';
  return null;
}

/** A typed name as it is sent: trimmed and no longer than a space's name may be. */
export function typedSpaceName(name: string): string {
  return name.trim().slice(0, SPACE_NAME_MAX).trimEnd();
}
