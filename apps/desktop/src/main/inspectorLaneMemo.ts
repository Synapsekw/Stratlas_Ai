import { InspectorRestartNotice, InspectorSelection } from '@aio/schema';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { readJson, writeJsonAtomic } from './fsutil';
import type { LaneMemo, LaneMemoStore } from './inspectorLane';
import type { VideoLaneMemo, VideoLaneStore } from './inspectorVideos';

const LineEntry = z.object({
  project: z.string(),
  src: z.string(),
  inspections: InspectorSelection.shape.inspections.element.array(),
  jobId: z.string().optional(),
  resume: z.string().optional(),
});

const Memo = z.object({
  line: z.array(z.unknown()),
  notices: z.array(z.unknown()),
});

const EMPTY: LaneMemo = { line: [], notices: [] };

/** Each item that reads as it should; one that does not is left out, not the whole record. */
function valid<T>(items: readonly unknown[], schema: z.ZodType<T>): T[] {
  return items.flatMap((i) => {
    const r = schema.safeParse(i);
    return r.success ? [r.data] : [];
  });
}

/**
 * The Inspector import line kept in the app data (`inspector-lane.json`, 30 Nov 2026): the line
 * as it stands and the restart notices not shown yet (`inspectorLane`). Written whole, through a
 * temporary file renamed over the old one, so a close mid-write leaves the old record or the new
 * one, never half of one. A record that cannot be read counts as empty: the app starts as before.
 */
export function inspectorLaneMemo(file: string): LaneMemoStore & { saveSync(m: LaneMemo): void } {
  return {
    async load() {
      const raw = await readJson(file).catch(() => undefined);
      const m = Memo.safeParse(raw);
      if (!m.success) return EMPTY;
      return {
        // zod writes the optional keys as `?: T | undefined`; a parsed entry never holds undefined
        line: valid(m.data.line, LineEntry) as LaneMemo['line'],
        notices: valid(m.data.notices, InspectorRestartNotice),
      };
    },
    async save(m) {
      await writeJsonAtomic(file, m);
    },
    /** As the app quits, when promises may not get to run. */
    saveSync(m) {
      writeSync(file, m, 'Inspector import line');
    },
  };
}

function writeSync(file: string, data: unknown, what: string): void {
  const tmp = `${file}.${String(process.pid)}.quit.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    renameSync(tmp, file);
  } catch (e) {
    console.error(`Could not write the ${what} on quit: ${String(e)}`);
  }
}

const VideoEntry = z.object({
  project: z.string(),
  src: z.string(),
  inspections: z.array(z.string()),
  resume: z.string().optional(),
});

/**
 * The flight video lane kept in the app data (`inspector-videos.json`, 30 Nov 2026, review C2):
 * the copy job that runs (as a resume) and the ones that wait, in order (`inspectorVideoLane`).
 * Written and read as `inspectorLaneMemo` does.
 */
export function videoLaneMemo(file: string): VideoLaneStore & { saveSync(m: VideoLaneMemo): void } {
  return {
    async load() {
      const raw = await readJson(file).catch(() => undefined);
      const m = z.object({ line: z.array(z.unknown()) }).safeParse(raw);
      return { line: m.success ? (valid(m.data.line, VideoEntry) as VideoLaneMemo['line']) : [] };
    },
    async save(m) {
      await writeJsonAtomic(file, m);
    },
    saveSync(m) {
      writeSync(file, m, 'flight video line');
    },
  };
}
