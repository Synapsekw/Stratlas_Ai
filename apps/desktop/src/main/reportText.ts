/**
 * A customer report's saved edits (volumetric report, spec 2026-10-25 section 6):
 * `<root>/report/<report>.json` (`aio.report-text/1`). Read and written like the narrative
 * (`narrative.ts`): compare-before-write, a `.bak` of the previous file, the newer-version guard;
 * a package's file is read in place and never written.
 */
import { savedFileRevision } from '@aio/project/export';
import { ReportTextFile, reportTextPath, type IpcResponse, type ReportTypeId } from '@aio/schema';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isChangedOnDisk, readBytesSeen, writeJsonSeen } from './fsutil';
import { newerOnDisk, newerThanThisBuild } from './newer';

const FAMILY = 'aio.report-text';

function invalid(rel: string, e: { issues: { path: PropertyKey[]; message: string }[] }): string {
  const first = e.issues[0];
  const where = first?.path.length ? ` at ${first.path.map(String).join('.')}` : '';
  return `${rel} is invalid${where}: ${first?.message ?? 'unknown error'}`;
}

function why(e: unknown): string {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
    return 'the project folder is read only';
  return e instanceof Error ? e.message : String(e);
}

/** The edits in these bytes with their revision, so an export can bind to exactly them. */
async function parse(
  bytes: Buffer | null,
  rel: string,
  readOnly: boolean,
): Promise<IpcResponse<'report:readText'>> {
  const revision = await savedFileRevision(bytes);
  if (bytes === null) return { ok: true, file: null, readOnly, revision };
  const raw: unknown = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  const newer = newerThanThisBuild(raw, FAMILY, rel);
  if (newer) return { ok: false, error: newer };
  const parsed = ReportTextFile.safeParse(raw);
  return parsed.success
    ? { ok: true, file: parsed.data, readOnly, revision }
    : { ok: false, error: invalid(rel, parsed.error) };
}

export async function readReportText(
  root: string,
  report: ReportTypeId,
  verificationOnly = false,
): Promise<IpcResponse<'report:readText'>> {
  const rel = reportTextPath(report);
  const path = join(root, rel);
  try {
    // Editor loads acknowledge a baseline; export observers must preserve the loaded one.
    const bytes = await (verificationOnly
      ? readFile(path).catch((e: unknown) => {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
          throw e;
        })
      : readBytesSeen(path));
    return await parse(bytes, rel, false);
  } catch (e) {
    return { ok: false, error: `Could not read the report edits: ${why(e)}` };
  }
}

/** A package's report edits, read from the archive in place. */
export async function readPackageReportText(
  archive: { entries: ReadonlyMap<string, unknown>; read(name: string): Promise<Buffer> },
  report: ReportTypeId,
): Promise<IpcResponse<'report:readText'>> {
  const rel = reportTextPath(report);
  try {
    return await parse(archive.entries.has(rel) ? await archive.read(rel) : null, rel, true);
  } catch (e) {
    return { ok: false, error: `Could not read the report edits from the package: ${why(e)}` };
  }
}

export async function writeReportText(
  root: string,
  report: ReportTypeId,
  file: ReportTextFile,
): Promise<IpcResponse<'report:writeText'>> {
  const rel = reportTextPath(report);
  if (file.report !== report)
    return {
      ok: false,
      error: `The edits are for another report (${file.report}), not ${report}.`,
    };
  const newer = await newerOnDisk(join(root, rel), FAMILY, rel);
  if (newer) return { ok: false, error: newer };
  try {
    await mkdir(join(root, 'report'), { recursive: true });
    await writeJsonSeen(join(root, rel), file, { backup: true, name: rel });
    return { ok: true };
  } catch (e) {
    if (isChangedOnDisk(e)) return { ok: false, error: e.message };
    return { ok: false, error: `The report edits were not saved: ${why(e)}` };
  }
}
