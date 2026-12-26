/**
 * Surveying in the Builder (M11): the site's survey settings (`survey/settings.json`, G1), its
 * measurements (`survey/measurements.json`, G3), the comparison templates of the project
 * (`survey/templates.json`) and of the user library (userData), its designs (`survey/designs.json`,
 * G6) and the prepared surfaces for the From and To pickers (`survey/surfaces/<id>/tiles.json`,
 * G2). Every write is atomic with a `.bak` and refused for packages; measurements and designs are
 * journaled (`survey:writeMeasurements` and `survey:writeDesigns` are journaled writers in
 * `journal.ts`). The computing runs as pipeline jobs (`survey.*`, `design.import`) through
 * `jobs:start`. The site settings are G1's (`geodesy.ts`), the prepared surfaces G2's
 * (`listSurfaces`) and the designs G6's (`surveyDesigns.ts`).
 */
import { renameWhenFree } from '@aio/project/fs';
import { savedFileRevision } from '@aio/project/export';
import {
  HeightTiles,
  MEASUREMENTS_FILE,
  MeasurementsFile,
  SURFACES_DIR,
  SURVEY_TEMPLATES_FILE,
  SURVEY_TEMPLATES_USERDATA,
  SurveyTemplatesFile,
  emptyMeasurements,
  emptySurveyTemplates,
  type IpcRequest,
  type IpcResponse,
} from '@aio/schema';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { z } from 'zod';
import { isChangedOnDisk, readBytesSeen, readJsonSeen, writeJsonSeen } from './fsutil';
import { probeDesign } from './designProbe';
import { newerOnDisk, newerThanThisBuild } from './newer';
import { surveySettingsHandlers, type JournalAppend } from './geodesy';
import { notYet, type Handle } from './notYet';
import { readDesigns, readPackageDesigns, writeDesigns } from './surveyDesigns';

/** A package's archive, read in place (members by project-relative name). */
export interface SurveyArchive {
  entries: ReadonlyMap<string, unknown>;
  read(name: string): Promise<Buffer>;
}

/** The registry slice this module needs: project ids to folders, packages read in place. */
export interface SurveyProjects {
  root(id: string): string | undefined;
  package(id: string): { archive: SurveyArchive } | undefined;
}

/** The same deps as G1's site settings (`geodesy.ts`), plus userData for the template library. */
export interface SurveyIpcDeps {
  handle: Handle;
  /** Without it (G0 tests) the measurement and template channels answer "not available yet". */
  projects?: { root(id: string): string | undefined; package(id: string): unknown };
  /** The archive of an open package, for read-only reads. */
  projectPackage?: (id: string) => SurveyArchive | undefined;
  /** userData, for the person's template library (`survey-templates.json`). */
  userData?: () => string;
  /** The journal service, for G1's site settings (`survey.settings`). */
  journal?: JournalAppend;
}

const NO_MEMBERS: SurveyArchive = {
  entries: new Map(),
  read: () => Promise.reject(new Error('The package has no such member.')),
};

/** Folders and packages as this module reads them. */
function access(
  deps: Omit<SurveyIpcDeps, 'handle' | 'userData' | 'journal'>,
): SurveyProjects | undefined {
  const { projects, projectPackage } = deps;
  if (!projects) return undefined;
  return {
    root: (id) => projects.root(id),
    package: (id) =>
      projects.package(id) ? { archive: projectPackage?.(id) ?? NO_MEMBERS } : undefined,
  };
}

interface Failure {
  ok: false;
  error: string;
  code?: 'read-only' | 'not-implemented';
}

const READ_ONLY_MEASUREMENTS =
  'This project is a read-only package. Its measurements cannot be changed.';
const READ_ONLY_TEMPLATES = 'This project is a read-only package. Its templates cannot be changed.';
const READ_ONLY_DESIGNS = 'This project is a read-only package. Its designs cannot be changed.';

export function why(e: unknown): string {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'the folder is read only';
  return e instanceof Error ? e.message : String(e);
}

function invalid(
  name: string,
  e: { issues: readonly { path: readonly PropertyKey[]; message: string }[] },
): string {
  const first = e.issues[0];
  const where = first?.path.length ? ` at ${first.path.map(String).join('.')}` : '';
  return `${name} is invalid${where}: ${first?.message ?? 'unknown error'}`;
}

/** Parse a JSON value read from disk or an archive as `schema`, refusing a newer build's file. */
export function parseAs<S extends z.ZodType>(
  raw: unknown,
  schema: S,
  family: string,
  name: string,
): { ok: true; value: z.infer<S> } | { ok: false; error: string } {
  const newer = newerThanThisBuild(raw, family, name);
  if (newer) return { ok: false, error: newer };
  const parsed = schema.safeParse(raw);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: invalid(name, parsed.error) };
}

/** A member of a package as JSON, or undefined when the package has none. */
export async function readArchiveJson(archive: SurveyArchive, rel: string): Promise<unknown> {
  if (!archive.entries.has(rel)) return undefined;
  const text = (await archive.read(rel)).toString('utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;
}

// ---------------------------------------------------------------- measurements

export async function readMeasurements(
  projects: SurveyProjects,
  projectId: string,
  verificationOnly = false,
): Promise<IpcResponse<'survey:readMeasurements'>> {
  const root = projects.root(projectId);
  const pkg = root === undefined ? projects.package(projectId) : undefined;
  if (root === undefined && !pkg)
    return { ok: false, error: `Project "${projectId}" is not open.` };
  let raw: unknown;
  let bytes: Buffer | null;
  try {
    if (root !== undefined) {
      const path = join(root, ...MEASUREMENTS_FILE.split('/'));
      // An export/preview check must not acknowledge a replacement the editor has not loaded.
      bytes = verificationOnly
        ? await readFile(path).catch((error: unknown) => {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw error;
          })
        : await readBytesSeen(path);
    } else {
      bytes = pkg?.archive.entries.has(MEASUREMENTS_FILE)
        ? await pkg.archive.read(MEASUREMENTS_FILE)
        : null;
    }
    raw = bytes === null ? undefined : JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    return { ok: false, error: `Could not read the measurements: ${why(e)}` };
  }
  const readOnly = root === undefined;
  const revision = await savedFileRevision(bytes);
  if (raw === undefined) return { ok: true, file: emptyMeasurements(), readOnly, revision };
  const r = parseAs(raw, MeasurementsFile, 'aio.measurements', MEASUREMENTS_FILE);
  return r.ok ? { ok: true, file: r.value, readOnly, revision } : r;
}

export async function writeMeasurements(
  projects: SurveyProjects,
  projectId: string,
  input: MeasurementsFile,
): Promise<IpcResponse<'survey:writeMeasurements'>> {
  if (projects.package(projectId))
    return { ok: false, error: READ_ONLY_MEASUREMENTS, code: 'read-only' };
  const root = projects.root(projectId);
  if (root === undefined) return { ok: false, error: `Project "${projectId}" is not open.` };
  const file = MeasurementsFile.parse(input);
  const path = join(root, ...MEASUREMENTS_FILE.split('/'));
  const newer = await newerOnDisk(path, 'aio.measurements', MEASUREMENTS_FILE);
  if (newer) return { ok: false, error: newer };
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeJsonSeen(path, file, { backup: true, name: MEASUREMENTS_FILE });
    return { ok: true };
  } catch (e) {
    if (isChangedOnDisk(e)) return { ok: false, error: e.message };
    return { ok: false, error: `The measurements were not saved: ${why(e)}` };
  }
}

// ---------------------------------------------------------------- templates

type TemplatesFile = z.infer<typeof SurveyTemplatesFile>;

async function readTemplatesAt(path: string, name: string) {
  const raw = await readJsonSeen(path);
  if (raw === undefined) return { ok: true as const, value: null };
  return parseAs(raw, SurveyTemplatesFile, 'aio.survey-templates', name);
}

export async function readTemplates(
  projects: SurveyProjects,
  userData: string,
  projectId: string | undefined,
): Promise<IpcResponse<'survey:readTemplates'>> {
  let project: TemplatesFile | null = null;
  try {
    if (projectId !== undefined) {
      const root = projects.root(projectId);
      const pkg = root === undefined ? projects.package(projectId) : undefined;
      if (root === undefined && !pkg)
        return { ok: false, error: `Project "${projectId}" is not open.` };
      if (root !== undefined) {
        const r = await readTemplatesAt(
          join(root, ...SURVEY_TEMPLATES_FILE.split('/')),
          SURVEY_TEMPLATES_FILE,
        );
        if (!r.ok) return r;
        project = r.value;
      } else if (pkg) {
        const raw = await readArchiveJson(pkg.archive, SURVEY_TEMPLATES_FILE);
        if (raw !== undefined) {
          const r = parseAs(
            raw,
            SurveyTemplatesFile,
            'aio.survey-templates',
            SURVEY_TEMPLATES_FILE,
          );
          if (!r.ok) return r;
          project = r.value;
        }
      }
    }
    const u = await readTemplatesAt(join(userData, SURVEY_TEMPLATES_USERDATA), 'Your templates');
    if (!u.ok) return u;
    return { ok: true, project, user: u.value ?? emptySurveyTemplates() };
  } catch (e) {
    return { ok: false, error: `Could not read the templates: ${why(e)}` };
  }
}

export async function writeTemplates(
  projects: SurveyProjects,
  userData: string,
  req: { scope: 'project' | 'user'; projectId?: string | undefined; file: TemplatesFile },
): Promise<IpcResponse<'survey:writeTemplates'>> {
  let path: string;
  let name: string;
  if (req.scope === 'project') {
    if (req.projectId === undefined)
      return { ok: false, error: 'Project templates need an open project.' };
    if (projects.package(req.projectId))
      return { ok: false, error: READ_ONLY_TEMPLATES, code: 'read-only' };
    const root = projects.root(req.projectId);
    if (root === undefined) return { ok: false, error: `Project "${req.projectId}" is not open.` };
    path = join(root, ...SURVEY_TEMPLATES_FILE.split('/'));
    name = SURVEY_TEMPLATES_FILE;
  } else {
    path = join(userData, SURVEY_TEMPLATES_USERDATA);
    name = SURVEY_TEMPLATES_USERDATA;
  }
  const file = SurveyTemplatesFile.parse(req.file);
  const newer = await newerOnDisk(path, 'aio.survey-templates', name);
  if (newer) return { ok: false, error: newer };
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeJsonSeen(path, file, { backup: true, name });
    return { ok: true };
  } catch (e) {
    if (isChangedOnDisk(e)) return { ok: false, error: e.message };
    return { ok: false, error: `The templates were not saved: ${why(e)}` };
  }
}

// ---------------------------------------------------------------- prepared surfaces (G2)

const surfaceJson = new RegExp(`^${SURFACES_DIR}/([A-Za-z0-9][A-Za-z0-9._-]{0,79})/tiles[.]json$`);

/**
 * The prepared surfaces of a project (`survey/surfaces/<id>/tiles.json`, `aio.height-tiles/1`),
 * sorted by id, for the From and To pickers (G2). A folder without a valid `tiles.json` (a surface
 * being prepared, or one a newer build wrote) is left out; a package is read in place.
 */
export async function listSurfaces(
  src: { root: string } | { archive: SurveyArchive },
): Promise<IpcResponse<'survey:surfaces'>> {
  const texts: string[] = [];
  try {
    if ('root' in src) {
      const dir = join(src.root, ...SURFACES_DIR.split('/'));
      let names: string[] = [];
      try {
        names = (await readdir(dir, { withFileTypes: true }))
          .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
          .map((d) => d.name);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      for (const name of names.sort()) {
        try {
          texts.push(await readFile(join(dir, name, 'tiles.json'), 'utf8'));
        } catch {
          // being prepared: no tiles.json yet
        }
      }
    } else {
      const keys = [...src.archive.entries.keys()].filter((k) => surfaceJson.test(k)).sort();
      for (const k of keys) texts.push((await src.archive.read(k)).toString('utf8'));
    }
  } catch (e) {
    return {
      ok: false,
      error: `Could not read the prepared surfaces: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  const surfaces: HeightTiles[] = [];
  for (const t of texts) {
    try {
      const parsed = HeightTiles.safeParse(JSON.parse(t));
      if (parsed.success) surfaces.push(parsed.data);
    } catch {
      // not JSON: left out
    }
  }
  surfaces.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ok: true, surfaces };
}

const READ_ONLY_SURFACES =
  'This project is a read-only package. Its survey surfaces cannot be prepared.';

/**
 * Write a prepared surface the app made itself (only a kit DSM grid, `kit-dsm`): the tiles into
 * a staging folder beside it, `tiles.json` last, then the staging folder takes the place of
 * `survey/surfaces/<id>/`, so a reader never sees half a surface.
 */
export async function writeSurface(
  projects: SurveyProjects,
  req: IpcRequest<'survey:writeSurface'>,
): Promise<IpcResponse<'survey:writeSurface'>> {
  const { projectId, files } = req;
  if (projects.package(projectId))
    return { ok: false, error: READ_ONLY_SURFACES, code: 'read-only' };
  const root = projects.root(projectId);
  if (root === undefined) return { ok: false, error: `Project "${projectId}" is not open.` };
  const tiles = HeightTiles.parse(req.tiles);
  if (tiles.source.kind !== 'kit-dsm')
    return { ok: false, error: 'Only a kit DSM surface is written here; run Prepare surfaces.' };
  const parent = join(root, ...SURFACES_DIR.split('/'));
  const dest = join(parent, tiles.id);
  const staging = join(parent, `.${tiles.id}.writing`);
  const old = join(parent, `.${tiles.id}.old`);
  try {
    await rm(staging, { recursive: true, force: true });
    for (const f of files) {
      const path = join(staging, ...f.path.split('/'));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, f.data);
    }
    await mkdir(staging, { recursive: true });
    await writeFile(
      join(staging, 'tiles.json'),
      `${JSON.stringify(tiles, null, 2)}
`,
      'utf8',
    );
    await rm(old, { recursive: true, force: true });
    // Windows refuses a rename for a moment while antivirus or the indexer reads a fresh file
    try {
      await renameWhenFree(dest, old);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    await renameWhenFree(staging, dest);
    await rm(old, { recursive: true, force: true });
    return { ok: true };
  } catch (e) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    return { ok: false, error: `The surface "${tiles.name}" was not saved: ${why(e)}` };
  }
}

export function registerSurveyIpc({ handle, userData, journal, ...deps }: SurveyIpcDeps): void {
  const projects = access(deps);
  const what = 'Surveying';
  const unavailable = (): Failure => notYet(what);
  const settings = surveySettingsHandlers(journal ? { ...deps, journal } : deps);
  handle('survey:readSettings', settings.read);
  handle('survey:writeSettings', settings.write);
  handle('survey:readMeasurements', ({ projectId, verificationOnly }) =>
    projects ? readMeasurements(projects, projectId, verificationOnly) : unavailable(),
  );
  handle('survey:writeMeasurements', ({ projectId, file }) =>
    projects ? writeMeasurements(projects, projectId, file) : unavailable(),
  );
  handle('survey:readTemplates', ({ projectId }) =>
    projects && userData ? readTemplates(projects, userData(), projectId) : unavailable(),
  );
  handle('survey:writeTemplates', (req) =>
    projects && userData ? writeTemplates(projects, userData(), req) : unavailable(),
  );
  // designs (G6): surveyDesigns.ts
  handle('survey:readDesigns', ({ projectId }) => {
    if (!projects) return unavailable();
    const root = projects.root(projectId);
    if (root !== undefined) return readDesigns(root);
    const pkg = projects.package(projectId);
    if (pkg) return readPackageDesigns(pkg.archive);
    return { ok: false, error: `Project "${projectId}" is not open.` };
  });
  // a look at a design file before importing it (no project needed)
  handle('survey:probeDesign', ({ path }) => probeDesign(path));
  handle('survey:writeDesigns', ({ projectId, file }) => {
    if (!projects) return unavailable();
    if (projects.package(projectId))
      return { ok: false, error: READ_ONLY_DESIGNS, code: 'read-only' };
    const root = projects.root(projectId);
    if (root === undefined)
      return { ok: false, error: `Project "${projectId}" is not open. Open it, then try again.` };
    return writeDesigns(root, file);
  });
  handle('survey:writeSurface', (req) => (projects ? writeSurface(projects, req) : unavailable()));
  handle('survey:surfaces', ({ projectId }) => {
    if (!projects) return unavailable();
    const root = projects.root(projectId);
    if (root !== undefined) return listSurfaces({ root });
    const pkg = projects.package(projectId);
    if (pkg) return listSurfaces({ archive: pkg.archive });
    return { ok: false, error: `Project "${projectId}" is not open. Open it, then try again.` };
  });
}
