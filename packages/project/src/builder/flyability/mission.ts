// Find the Flyability Inspector exports in a picked folder: the export itself, or a mission folder
// where the chambers' exports sit some levels down beside raw drone folders, reports and ROV dives.
// The walk lists folders only (one readdir each), never opens a file, never goes into an export,
// and stops at a depth and a folder cap so a whole drive picked by mistake stays quick. A folder
// picked inside an export (its `inspections` folder, one flight) is taken as that export.
import type { InspectorMission, ProjectManifest } from '@aio/schema';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { scanInspectorExport } from './scan';

/**
 * The folders the top folder of an Inspector export holds, by name. The walk takes a folder for an
 * export when it holds the `INSPECTOR_EXPORT_REQUIRED` ones; `inspections` and `assets` are read
 * for the names, `orgs` is never read. The picker's hint names all of them, so a person can tell
 * the top folder from the ones inside it.
 */
export const INSPECTOR_EXPORT_FOLDERS: readonly string[] = [
  'assets',
  'flights',
  'inspections',
  'maps',
  'orgs',
  'pois',
  'snapshots',
];
/** The folders without which a folder is no export. */
export const INSPECTOR_EXPORT_REQUIRED: readonly string[] = [
  'flights',
  'maps',
  'pois',
  'snapshots',
];
const REQUIRED = INSPECTOR_EXPORT_REQUIRED;

/** How deep below the picked folder an export may sit (the picked folder is depth 0). */
export const MISSION_MAX_DEPTH = 5;
/**
 * The walk of a folder dropped on Add data or a raw import (9 Nov 2026): the folder itself or one
 * of its children. Only the Inspector picker and the library drop walk a mission folder deep, so
 * a survey folder with an export somewhere inside still imports its own photos and clouds.
 */
export const SHALLOW_WALK = { maxDepth: 1 } as const;
/**
 * How far above a picked folder its export may be (29 Nov 2026). The deepest folder of an export
 * a person opens is a flight's or a snapshot's own folder, two or three levels down.
 */
export const EXPORT_ABOVE_MAX = 6;
/** Folders listed at most; past it the walk stops and says so (`capped`). */
export const MISSION_MAX_DIRS = 5000;

/** Folders the walk never enters nor reports: hidden, system, archive revisions. */
const IGNORED = /^(\..*|\$.*|system volume information|__macosx|.*\.backup)$/i;
/** Files the operating system adds to a folder; not counted as skipped files. */
const OS_FILES = /^(thumbs\.db|desktop\.ini|\.ds_store|\._.*|\..*)$/i;

export interface MissionWalkOptions {
  maxDepth?: number;
  maxDirs?: number;
}

export interface ExportWalk {
  /** Export folders, absolute, in folder order (Chamber 2 before Chamber 10). */
  exports: string[];
  skipped: InspectorMission['skipped'];
  /** The loose files counted in `skipped.files`, relative to the picked folder. */
  looseFiles: string[];
  capped: boolean;
  /**
   * Set when the picked folder holds no export but lies inside one: that export, which is then
   * the only entry of `exports`. Nothing beside it was walked, so nothing is reported as skipped.
   */
  above?: string;
}

const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/**
 * The exports in `path` (itself, or at most `maxDepth` levels down), and what was left out. When
 * there is none and `path` is a folder inside an export, that export is the answer (`above`).
 */
export async function findInspectorExports(
  path: string,
  opts: MissionWalkOptions = {},
): Promise<ExportWalk> {
  const root = resolve(path);
  const maxDepth = opts.maxDepth ?? MISSION_MAX_DEPTH;
  const maxDirs = opts.maxDirs ?? MISSION_MAX_DIRS;
  const exports: string[] = [];
  const folders: string[] = [];
  const looseFiles: string[] = [];
  let visited = 0;
  let capped = false;
  /** Whether the picked path could be listed: only a folder can lie inside an export. */
  const picked = { isFolder: false };
  /** Real paths listed already: a junction or link is followed once, and never in a loop. */
  const seen = new Set<string>();
  const fold = (n: string) => (process.platform === 'win32' ? n.toLowerCase() : n);
  const required = REQUIRED.map(fold);

  /** Whether `dir` is or holds an export; the folders beside an export's path are noted. */
  const visit = async (dir: string, depth: number): Promise<boolean> => {
    if (visited >= maxDirs) {
      capped = true;
      return false;
    }
    visited++;
    let entries;
    try {
      const real = await realpath(dir);
      if (seen.has(fold(real))) return false;
      seen.add(fold(real));
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    const dirs: string[] = [];
    for (const e of entries) {
      if (IGNORED.test(e.name)) continue;
      // a junction or symbolic link counts as the folder it points to
      const isDir =
        e.isDirectory() ||
        (e.isSymbolicLink() &&
          (await stat(join(dir, e.name)).then(
            (x) => x.isDirectory(),
            () => false,
          )));
      if (isDir) dirs.push(e.name);
    }
    dirs.sort(byName);
    if (depth === 0) picked.isFolder = true;
    const names = new Set(dirs.map(fold));
    if (required.every((n) => names.has(n))) {
      exports.push(dir);
      return true;
    }
    const without: string[] = [];
    let holds = false;
    for (const name of dirs) {
      const child = join(dir, name);
      if (depth < maxDepth && (await visit(child, depth + 1))) holds = true;
      else without.push(child);
    }
    // only on the way to an export (or at the picked folder) is anything reported as left out
    if (holds || depth === 0) {
      folders.push(...without.map((p) => relative(root, p)));
      for (const e of entries)
        if (e.isFile() && !OS_FILES.test(e.name))
          looseFiles.push(relative(root, join(dir, e.name)));
    }
    return holds;
  };

  await visit(root, 0);
  if (exports.length === 0 && picked.isFolder) {
    const above = await exportAbove(root, required, fold);
    if (above !== null)
      return {
        exports: [above],
        skipped: { folders: [], files: 0 },
        looseFiles: [],
        capped: false,
        above,
      };
  }
  const depthOf = (p: string) => p.split(sep).length;
  folders.sort((a, b) => depthOf(a) - depthOf(b) || byName(a, b));
  return { exports, skipped: { folders, files: looseFiles.length }, looseFiles, capped };
}

/** The export `dir` lies inside (one of its parents, nearest first), or null. Lists folders only. */
async function exportAbove(
  dir: string,
  required: readonly string[],
  fold: (n: string) => string,
): Promise<string | null> {
  let at = dir;
  for (let up = 0; up < EXPORT_ABOVE_MAX; up++) {
    const parent = dirname(at);
    if (parent === at) return null;
    at = parent;
    let entries;
    try {
      entries = await readdir(at, { withFileTypes: true });
    } catch {
      continue;
    }
    const names = new Set<string>();
    for (const e of entries) {
      if (IGNORED.test(e.name)) continue;
      const isDir =
        e.isDirectory() ||
        (e.isSymbolicLink() &&
          (await stat(join(at, e.name)).then(
            (x) => x.isDirectory(),
            () => false,
          )));
      if (isDir) names.add(fold(e.name));
    }
    if (required.every((n) => names.has(n))) return at;
  }
  return null;
}

/** The inspection ids of an export (`inspections/<id>/inspection.json`, else the folder name). */
export async function inspectionIdsOf(exportRoot: string): Promise<string[]> {
  let names: string[];
  try {
    names = (await readdir(join(exportRoot, 'inspections'))).sort();
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const n of names) {
    try {
      const v = JSON.parse(
        await readFile(join(exportRoot, 'inspections', n, 'inspection.json'), 'utf8'),
      ) as { id?: unknown } | null;
      out.push(typeof v?.id === 'string' && v.id !== '' ? v.id : n);
    } catch {
      /* not an inspection record */
    }
  }
  return out;
}

/** The export's asset name as the import reads it: the first asset record's name, else null. */
export async function assetNameOf(exportRoot: string): Promise<string | null> {
  let names: string[];
  try {
    names = (await readdir(join(exportRoot, 'assets'))).sort();
  } catch {
    return null;
  }
  for (const n of names) {
    try {
      const v = JSON.parse(await readFile(join(exportRoot, 'assets', n, 'asset.json'), 'utf8')) as {
        name?: unknown;
      } | null;
      if (typeof v?.name === 'string') return v.name;
    } catch {
      /* not an asset record */
    }
  }
  return null;
}

const sameKey = (p: string) =>
  process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p);

/**
 * Every export in a picked folder, read for the picker. A chamber is named after its export
 * folder; an export picked itself is named after its sole inspection (else its asset, else the
 * folder). Two chambers of one name are told apart by their path below the picked folder. A folder
 * picked inside an export answers that export, with `exportAbove` naming the folder that was read.
 */
export async function scanInspectorMission(
  path: string,
  manifest: ProjectManifest | null,
  opts: MissionWalkOptions = {},
): Promise<InspectorMission> {
  const root = resolve(path);
  const walk = await findInspectorExports(root, opts);
  const exports: InspectorMission['exports'] = [];
  // one after the other: the exports often sit on one slow drive
  for (const p of walk.exports) {
    const scan = await scanInspectorExport(p, manifest);
    // an export read from a folder inside it is named as if it had been picked itself
    const own = sameKey(p) === sameKey(root) || walk.above !== undefined;
    const sole = scan.inspections.length === 1 ? (scan.inspections[0]?.name.trim() ?? '') : '';
    const asset = scan.asset?.trim() ?? '';
    const name = !own ? basename(p) : sole !== '' ? sole : asset !== '' ? asset : basename(p);
    exports.push({ path: p, name, scan });
  }
  // chambers of one name: named by their last folders below the picked folder, as few as tell
  // them apart ("Day 1 / Export")
  const parts = exports.map((e) =>
    relative(root, e.path)
      .split(sep)
      .filter((x) => x !== ''),
  );
  const counts = (names: string[]) => {
    const n = new Map<string, number>();
    for (const x of names) n.set(x, (n.get(x) ?? 0) + 1);
    return n;
  };
  const first = counts(exports.map((e) => e.name));
  exports.forEach((e, k) => {
    const p = parts[k] ?? [];
    if ((first.get(e.name) ?? 0) < 2 || p.length === 0) return;
    for (let n = Math.min(2, p.length); n <= p.length; n++) {
      const name = p.slice(-n).join(' / ');
      const clash = exports.some(
        (_o, j) => j !== k && (parts[j] ?? []).slice(-n).join(' / ') === name,
      );
      e.name = name;
      if (!clash) break;
    }
  });
  return {
    root,
    exports,
    skipped: walk.skipped,
    capped: walk.capped,
    ...(walk.above !== undefined ? { exportAbove: walk.above } : {}),
  };
}
