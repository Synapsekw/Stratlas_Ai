import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Where **Prepare the videos** finds the export a space's flight videos are copied from (2 Dec
 * 2026). The import records the export's folder and the inspections it holds in the space's plan,
 * `imports/flyability/<spaceId>/videos.json` (`export`), inside the project; so a project moved,
 * copied or restored from backup still finds it, where the job records (kept by the project's
 * old folder) no longer match. A project imported before the record falls back to the folder its
 * import or copy job names. When neither folder holds the export any more (a drive unplugged, the
 * export moved), the person picks it, and only the same export goes on.
 */

/** The plan's record of the export: its folder and the inspections it holds. */
export interface ExportRecord {
  folder: string;
  inspections: string[];
}

/** A picked folder that is another export (it lacks an inspection the space came from). */
export const OTHER_EXPORT =
  'This folder holds another export, not the one this space was imported from. Pick the export folder the space came from.';
/** A picked folder that is no Inspector export at all. */
export const NOT_AN_EXPORT =
  'This folder is not an Inspector export. Pick the export folder the space came from.';
/** The title of the folder picker. */
export const PICK_TITLE =
  'The export folder is no longer where it was: pick it to prepare the videos';

const PLAN_SCHEMA = 'aio.flyability-videos/1';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

async function readJsonFile(path: string): Promise<unknown> {
  try {
    // a BOM is read as the pipeline reads it (utf-8-sig)
    const text = await readFile(path, 'utf8');
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;
  } catch {
    return null;
  }
}

const isFolder = (path: string) =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );

/**
 * The export record of the plan of a space made for `inspectionId`, from the project at `root`;
 * null when no space of it has one (an import before 2 Dec 2026, or no plan).
 */
export async function recordedExport(
  root: string,
  inspectionId: string,
): Promise<ExportRecord | null> {
  const manifest = await readJsonFile(join(root, 'manifest.json'));
  const spaces = isObject(manifest) && Array.isArray(manifest.spaces) ? manifest.spaces : [];
  for (const s of spaces) {
    if (!isObject(s) || typeof s.id !== 'string' || !isObject(s.source)) continue;
    if (s.source.kind !== 'flyability' || s.source.inspectionId !== inspectionId) continue;
    const plan = await readJsonFile(join(root, 'imports', 'flyability', s.id, 'videos.json'));
    if (!isObject(plan) || plan.schema !== PLAN_SCHEMA || !isObject(plan.export)) continue;
    const { folder, inspections } = plan.export;
    if (typeof folder !== 'string' || folder === '') continue;
    return {
      folder,
      inspections: Array.isArray(inspections)
        ? inspections.filter((i): i is string => typeof i === 'string')
        : [],
    };
  }
  return null;
}

/**
 * The ids of the inspections an export folder holds, named as the import names them (a record's
 * `id`, else its folder's name); null when the folder is not there.
 */
export async function exportInspections(folder: string): Promise<string[] | null> {
  if (!(await isFolder(folder))) return null;
  let names: string[];
  try {
    names = (await readdir(join(folder, 'inspections'), { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    const data = await readJsonFile(join(folder, 'inspections', name, 'inspection.json'));
    if (!isObject(data)) continue;
    out.push(typeof data.id === 'string' && data.id !== '' ? data.id : name);
  }
  return out;
}

/** Whether `folder` is the export: it holds every inspection expected. Null when it is no export. */
async function holds(folder: string, expected: readonly string[]): Promise<boolean | null> {
  const ids = await exportInspections(folder);
  if (ids === null || ids.length === 0) return null;
  return expected.every((i) => ids.includes(i));
}

export type SourceAnswer = { src: string } | { cancelled: true } | { error: string };

/**
 * The export folder to copy the videos of `inspectionId` from: the folder the project records,
 * else (an older import) `fallback`, the folder its jobs name; each only while it holds the
 * export. Else the person picks the folder (`pick`, null when they cancel), and a folder that is
 * not the same export (the inspections recorded, or at least the space's own) is refused.
 */
export async function prepareSource(o: {
  root: string;
  inspectionId: string;
  fallback?: string | undefined;
  pick: () => Promise<string | null>;
}): Promise<SourceAnswer> {
  const record = await recordedExport(o.root, o.inspectionId);
  const expected = [
    o.inspectionId,
    ...(record?.inspections ?? []).filter((i) => i !== o.inspectionId),
  ];
  for (const folder of [record?.folder, o.fallback])
    if (folder !== undefined && (await holds(folder, expected)) === true) return { src: folder };
  const picked = await o.pick();
  if (picked === null) return { cancelled: true };
  const same = await holds(picked, expected);
  if (same === null) return { error: NOT_AN_EXPORT };
  return same ? { src: picked } : { error: OTHER_EXPORT };
}
