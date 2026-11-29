import { isLocalSpace, type ImportItem, type ProjectManifest } from '@aio/schema';

/** The conversions that run as jobs and whose results are written in the project's map frame. */
const MAP_JOBS: ReadonlySet<ImportItem['kind']> = new Set([
  'pointcloud',
  'drawing',
  'opf',
  'design',
  'bentley',
]);

/**
 * How many datasets of an import stay outside the space it was sent into (29 Nov 2026). A space
 * with its own frame takes no layer that carries map coordinates (`spaceForNewLayer` in
 * `@aio/schema`: main applies the rule); the import card and its notice say how many stayed out,
 * so nobody looks for them in the space. Counted: the layers the import added that name no space,
 * and its conversions still to run as jobs, whose results are always in the map frame. Zero when
 * the import had no space, or its space takes everything.
 */
export function keptOutsideSpace(
  before: ProjectManifest,
  after: ProjectManifest,
  space: string | undefined,
  items: readonly ImportItem[],
): number {
  if (space === undefined || !isLocalSpace(after, space)) return 0;
  const had = new Set(before.layers.map((l) => l.id));
  const added = after.layers.filter((l) => !had.has(l.id) && l.space === undefined).length;
  const queued = items.filter((i) => i.status === 'queued' && MAP_JOBS.has(i.kind)).length;
  return added + queued;
}
