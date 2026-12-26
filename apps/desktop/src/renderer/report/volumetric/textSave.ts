import type { ReportTextFile } from '@aio/schema';
import { readableError } from '../../bridge';

export interface ReportTextSnapshot {
  file: ReportTextFile | null;
  state: 'idle' | 'saving' | 'saved' | 'error';
  error: string | null;
  /** Remains true until the newest edit has actually reached disk. */
  pending: boolean;
}

export interface ReportTextSave {
  readonly snapshot: ReportTextSnapshot;
  edit(file: ReportTextFile): void;
  /** Join an active write, drain later edits, or retry a retained failure. */
  flush(): Promise<string | null>;
  /** Wait only for work already issued; never start a retry. */
  settled(): Promise<void>;
  /** Retire this session when the person explicitly reloads from disk. */
  discard(reason: string): void;
  subscribe(listener: (snapshot: ReportTextSnapshot) => void): () => void;
}

/** One project's text session. Its writer captures the project, never the current selection. */
export function createReportTextSave(
  initial: ReportTextFile | null,
  opts: {
    write(file: ReportTextFile): Promise<string | null>;
    prepare?: (file: ReportTextFile) => ReportTextFile;
  },
): ReportTextSave {
  let snapshot: ReportTextSnapshot = {
    file: initial,
    state: 'idle',
    error: null,
    pending: false,
  };
  let revision = 0;
  let running: Promise<string | null> | null = null;
  let retired: string | null = null;
  const retirement = () => retired;
  const listeners = new Set<(value: ReportTextSnapshot) => void>();
  const publish = (next: Partial<ReportTextSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener(snapshot);
  };

  const run = async (): Promise<string | null> => {
    while (snapshot.pending && snapshot.file !== null) {
      const stopped = retirement();
      if (stopped !== null) return stopped;
      const edited = snapshot.file;
      const version = revision;
      let written = edited;
      let error: string | null;
      try {
        written = opts.prepare?.(edited) ?? edited;
        publish({ state: 'saving', error: null });
        error = await opts.write(written);
      } catch (cause) {
        error = readableError(cause);
      }
      const ended = retirement();
      if (ended !== null) return ended;
      if (error !== null) {
        publish({ state: 'error', error });
        return error;
      }
      // A later edit owns the current file; an old acknowledgement cannot clear it.
      if (revision === version) publish({ file: written, pending: false });
    }
    publish({ state: 'saved', error: null });
    return null;
  };

  return {
    get snapshot() {
      return snapshot;
    },
    edit(file) {
      if (retired !== null) return;
      if (snapshot.file === file) return;
      revision += 1;
      publish({ file, pending: true, error: null, state: running ? 'saving' : 'idle' });
    },
    flush() {
      if (retired !== null) return Promise.resolve(retired);
      if (running) return running;
      if (!snapshot.pending) return Promise.resolve(null);
      // Assign the promise before starting the writer, including synchronous bridge failures.
      running = Promise.resolve()
        .then(run)
        .finally(() => {
          running = null;
        });
      return running;
    },
    async settled() {
      await running;
    },
    discard(reason) {
      retired = reason;
      publish({ pending: false, state: 'idle', error: null });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
