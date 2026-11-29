/**
 * The space of the layers a queued import job adds (29 Nov 2026). `builder:import` puts every
 * layer it adds in the space on screen. The layers of its queued jobs (a point cloud conversion,
 * a DXF, an OPF project, a design, a Bentley block) are written later by the processing tools,
 * which know nothing of spaces, so the app files them when the job ends: a note in the job's own
 * folder says which space was on screen and which layers the project had then, and every layer
 * the project has gained since that names no space goes into that space. The note lives with the
 * job, so a job resumed after the app closed still files its layers.
 *
 * A space with its own frame (every space an Inspector import makes) takes none of these layers:
 * they are in the project's map frame, so the filer does nothing there.
 *
 * Limit, in a space of a map frame: a layer another import without a space adds to the same
 * project while this job runs is taken for this job's.
 */
import type * as Builder from '@aio/project/builder';
import {
  isLocalSpace,
  spaceForNewLayer,
  type JobEvent,
  type JobRecord,
  type PipelineName,
} from '@aio/schema';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BUILDER_PIPELINES } from './builderJobs';
import { writeJsonAtomic } from './fsutil';

/** The note, in `<project>/jobs/<job id>/`. */
export const JOB_SPACE_FILE = 'import-space.json';
/**
 * The note's format. It is the app's own short-lived file (written when a job starts, deleted when
 * it ends), so it carries a plain number and no schema id of the project's registry.
 */
const NOTE_VERSION = 1;

/** The builder's conversions whose layers are filed here; an Inspector import makes its own spaces. */
const FILED: ReadonlySet<PipelineName> = new Set(
  Object.values(BUILDER_PIPELINES).filter((p) => p !== 'flyability.import'),
);

type Lib = Pick<typeof Builder, 'readManifestFile' | 'updateManifestFile'>;
const load = (lib?: () => Promise<Lib>): Promise<Lib> =>
  (lib ?? (() => import('@aio/project/builder')))();

const noteFile = (project: string, jobId: string) => join(project, 'jobs', jobId, JOB_SPACE_FILE);

/** Remember the space on screen for a job the import just started. */
export async function noteJobSpace(
  project: string,
  jobId: string,
  space: string,
  lib?: () => Promise<Lib>,
): Promise<void> {
  const m = await (await load(lib)).readManifestFile(project);
  const file = noteFile(project, jobId);
  // the job's folder is there once the job has started; made here when this comes first
  await mkdir(dirname(file), { recursive: true });
  await writeJsonAtomic(file, {
    version: NOTE_VERSION,
    space,
    had: m.layers.map((l) => l.id),
  });
}

async function readNote(
  job: Pick<JobRecord, 'project' | 'id'>,
): Promise<{ space: string; had: Set<string> } | null> {
  try {
    const v = JSON.parse(await readFile(noteFile(job.project, job.id), 'utf8')) as {
      version?: unknown;
      space?: unknown;
      had?: unknown;
    } | null;
    if (v?.version !== NOTE_VERSION || typeof v.space !== 'string' || !Array.isArray(v.had))
      return null;
    return {
      space: v.space,
      had: new Set(v.had.filter((x): x is string => typeof x === 'string')),
    };
  } catch {
    // no note: the import had no space on screen
    return null;
  }
}

/**
 * Files a finished import job's layers into the space its import had on screen, before the window
 * hears that the job ended (the window reads the manifest again on that event).
 */
export function jobSpaceFiler(deps: { log?: (line: string) => void; lib?: () => Promise<Lib> }) {
  return {
    /** Whether this event may need filing: a builder conversion that ended well. */
    files(e: JobEvent): boolean {
      return e.type === 'update' && e.job.status === 'done' && FILED.has(e.job.pipeline);
    },
    /** The ids of the layers put in the space (none without a note, or when the space is gone). */
    async file(e: JobEvent): Promise<string[]> {
      if (e.type !== 'update') return [];
      const note = await readNote(e.job);
      if (note === null) return [];
      try {
        const { updateManifestFile } = await load(deps.lib);
        const r = await updateManifestFile(e.job.project, (m) => {
          // a space deleted while the job ran: the layers stay outside the spaces
          if (!(m.spaces ?? []).some((s) => s.id === note.space))
            return { manifest: null, ids: [] };
          // a space with its own frame takes none of them: every layer these conversions write
          // is in the project's map frame. The only layer that could pass the test below there
          // is one without map coordinates, which is another import's, not this job's. The
          // import's notice already said that the job's dataset stays outside the space.
          if (isLocalSpace(m, note.space)) return { manifest: null, ids: [] };
          // in a space of a map frame: still only a layer the space can take
          const ids = m.layers
            .filter(
              (l) =>
                l.space === undefined &&
                !note.had.has(l.id) &&
                spaceForNewLayer(m, note.space, l) !== undefined,
            )
            .map((l) => l.id);
          if (ids.length === 0) return { manifest: null, ids };
          const mine = new Set(ids);
          return {
            manifest: {
              ...m,
              layers: m.layers.map((l) => (mine.has(l.id) ? { ...l, space: note.space } : l)),
            },
            ids,
          };
        });
        // filed once: a later event of the same job finds no note
        await rm(noteFile(e.job.project, e.job.id), { force: true });
        return r.ids;
      } catch (err) {
        deps.log?.(
          `The layers of job ${e.job.id} were not put in their space: ${err instanceof Error ? err.message : String(err)}`,
        );
        return [];
      }
    },
  };
}

export type JobSpaceFiler = ReturnType<typeof jobSpaceFiler>;
