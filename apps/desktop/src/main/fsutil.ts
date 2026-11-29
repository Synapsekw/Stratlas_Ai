import { createHash } from 'node:crypto';
import { copyFile, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

/** Read and parse a JSON file; `undefined` when the file does not exist. Throws on bad JSON. */
export async function readJson(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  return parseJsonText(text);
}

const parseJsonText = (text: string): unknown =>
  JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;

/** Codes Windows gives a rename onto a file that another process has open at that moment. */
const LOCKED = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * Rename `from` over `to`. Windows refuses to replace a file while any other process holds it
 * open, even only to read it (a search indexer, antivirus, a backup or sync client, a test reading
 * the settings), so there a refused rename is tried again for about 2.5 s before it fails.
 */
async function renameOver(from: string, to: string): Promise<void> {
  for (let wait = 10; ; wait *= 2) {
    try {
      await rename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (process.platform !== 'win32' || !LOCKED.has(code) || wait > 1280) throw e;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

// ---------------------------------------------------------------- compare-before-write

/**
 * What a file looked like when it was last read or written: its modification time and size, and
 * the SHA-256 of its bytes when known. Two people with one project folder open on a shared drive
 * compare this before a write, so neither silently replaces the other's save.
 */
export interface DiskVersion {
  mtimeMs: number;
  size: number;
  hash?: string;
}

/** A remembered version, or null when the file did not exist when it was last read. */
export type ExpectedVersion = DiskVersion | null;

/** Stable phrase of the refusal; the renderer matches it to offer Reload (no IPC code exists). */
export const CHANGED_ON_DISK_PHRASE = 'was changed by someone else since you opened it.';

/** The sentence a refused write shows, naming the file (`issues.json`). */
export function changedOnDiskMessage(name: string): string {
  return `${name} ${CHANGED_ON_DISK_PHRASE} Reload to see their changes; your edit was not saved.`;
}

/** A write refused because the file changed on disk since it was last read. Nothing was written. */
export class ChangedOnDiskError extends Error {
  readonly code = 'changed-on-disk' as const;
  readonly file: string;
  constructor(file: string, name: string = basename(file)) {
    super(changedOnDiskMessage(name));
    this.name = 'ChangedOnDiskError';
    this.file = file;
  }
}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/** Size and modification time of a file; null when it does not exist. */
async function statOf(file: string): Promise<DiskVersion | null> {
  try {
    const s = await stat(file);
    return { mtimeMs: s.mtimeMs, size: s.size };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

/** Files up to this size are always compared by their bytes (project records are a few kB). */
const HASH_ALWAYS_BYTES = 4 * 1024 * 1024;
/** A modification time this close to now may be shared by a save racing this one. */
const SETTLED_MS = 2000;

/**
 * Is the file still as `expect` says? A different size is a change. At the same size, the hash
 * decides whenever it is known: the time alone cannot, because two writes in one clock tick carry
 * the same time (Windows stamps files from a clock moving in 1 to 16 ms steps; FAT and some
 * network shares keep whole seconds), and a touch or a sync client writing the same bytes moves the
 * time without a change. Only a large file (over `HASH_ALWAYS_BYTES`, not read twice per write)
 * trusts an equal time, when it is not in whole seconds and is older than `SETTLED_MS`: a save
 * racing this one would have to have landed in that very tick. Without a hash, the time decides.
 */
async function unchanged(file: string, expect: ExpectedVersion): Promise<boolean> {
  const now = await statOf(file);
  if (now === null || expect === null) return now === expect;
  if (now.size !== expect.size) return false;
  if (expect.hash === undefined) return now.mtimeMs === expect.mtimeMs;
  const settled =
    now.mtimeMs === expect.mtimeMs &&
    now.mtimeMs % 1000 !== 0 &&
    Date.now() - now.mtimeMs > SETTLED_MS;
  if (settled && now.size > HASH_ALWAYS_BYTES) return true;
  try {
    return sha256(await readFile(file)) === expect.hash;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

const keyOf = (file: string) => {
  const r = resolve(file);
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/**
 * What this process last read or wrote, per file, for the record writers that compare before
 * writing (issues, change sets, detections, models, boundaries, narrative). A reader the person
 * sees remembers; every `writeJsonAtomic` of a remembered file (any writer of this process, such
 * as a sync merge) updates it, so the app's own writes never refuse the next one.
 */
export class SeenFiles {
  private readonly map = new Map<string, ExpectedVersion>();
  /** The remembered version; undefined when the file was never read here (no check). */
  expect(file: string): ExpectedVersion | undefined {
    return this.map.get(keyOf(file));
  }
  remember(file: string, version: ExpectedVersion): void {
    this.map.set(keyOf(file), version);
  }
  has(file: string): boolean {
    return this.map.has(keyOf(file));
  }
  forget(file: string): void {
    this.map.delete(keyOf(file));
  }
}

/** The app's one registry (main process). */
export const seenFiles = new SeenFiles();

/**
 * Read a JSON file and remember its version in `seen`: `undefined` value and a null version when
 * the file does not exist. Throws on bad JSON (the version is remembered all the same).
 */
export async function readJsonSeen(file: string, seen: SeenFiles = seenFiles): Promise<unknown> {
  const buf = await readBytesSeen(file, seen);
  return buf === null ? undefined : parseJsonText(buf.toString('utf8'));
}

/** Read a file's bytes and remember their version in `seen`; null when it does not exist. */
export async function readBytesSeen(
  file: string,
  seen: SeenFiles = seenFiles,
): Promise<Buffer | null> {
  const fh = await open(file, 'r').catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  });
  if (fh === null) {
    seen.remember(file, null);
    return null;
  }
  try {
    const s = await fh.stat();
    const buf = await fh.readFile();
    seen.remember(file, { mtimeMs: s.mtimeMs, size: buf.length, hash: sha256(buf) });
    return buf;
  } finally {
    await fh.close();
  }
}

/** Remember text this process read some other way (the bytes as read, with a fresh stat). */
export async function rememberText(
  file: string,
  text: string | null,
  seen: SeenFiles = seenFiles,
): Promise<void> {
  if (text === null) {
    seen.remember(file, null);
    return;
  }
  const s = await statOf(file);
  const bytes = Buffer.from(text, 'utf8');
  seen.remember(file, s && { mtimeMs: s.mtimeMs, size: bytes.length, hash: sha256(bytes) });
}

/**
 * Whether `seen` remembers the file and it is still as remembered. For a writer of this process
 * that rewrites a remembered file some other way than `writeJsonAtomic` (a removal): asked right
 * before the rewrite, inside the file's turn (`inTurn`), so only a file nobody else changed is
 * remembered again after it.
 */
export async function stillAsSeen(file: string, seen: SeenFiles = seenFiles): Promise<boolean> {
  const expect = seen.expect(file);
  return expect !== undefined && unchanged(file, expect);
}

/** Refuse with `ChangedOnDiskError` unless the file is still as `expect` says. */
async function check(file: string, expect: ExpectedVersion | undefined, name?: string) {
  if (expect === undefined) return;
  if (!(await unchanged(file, expect))) throw new ChangedOnDiskError(file, name);
}

/**
 * The e2e real-data guard's check (`realDataGuard.ts` installs it when QUADRION_E2E=1), reached
 * through a global so this module keeps importing only node: modules (tools/compat runs it bare).
 */
function guardWrite(file: string, op: string): void {
  (
    globalThis as { __stratlasAssertWritable?: (p: string, op: string) => void }
  ).__stratlasAssertWritable?.(file, op);
}

let writes = 0;
/** A temp name next to `file`, unique per write: two writes in one millisecond stay apart. */
const tempName = (file: string) => {
  writes += 1;
  return `${file}.${String(process.pid)}.${String(Date.now())}.${String(writes)}.tmp`;
};

/**
 * The writes of each file on their way, by `keyOf`: the promise that settles when the last one
 * called is done. A write starts when every write of that file called before it has finished (or
 * failed), so two never run at once: neither the compare and rename of one nor its `.bak` can
 * fall between those of another.
 */
const turns = new Map<string, Promise<void>>();

/**
 * Run `task` after every write of `file` called before it, in the order of the calls. Exported
 * for a writer of this process that replaces a remembered file some other way than
 * `writeJsonAtomic` (a removal): it takes the same turn, and must not write the file through
 * `writeJsonAtomic` inside it (that would wait for itself).
 */
export function inTurn<T>(file: string, task: () => Promise<T>): Promise<T> {
  const key = keyOf(file);
  const run = (turns.get(key) ?? Promise.resolve()).then(task);
  const done = run.then(
    () => undefined,
    () => undefined,
  );
  turns.set(key, done);
  void done.then(() => {
    if (turns.get(key) === done) turns.delete(key);
  });
  return run;
}

/**
 * Write JSON atomically: write a temp file next to the target, then rename over it, so a crash
 * never leaves a half-written file. With `backup`, the previous version is kept as `<file>.bak`,
 * itself copied to a temp file and renamed, so a crash leaves either the old or the new `.bak`
 * whole. With `expect` (from `SeenFiles.expect`, or any version), the write is refused with
 * `ChangedOnDiskError` and nothing is touched when the file is no longer that version (null: the
 * file must not exist); `undefined` writes without a check. `name` is the file's name in the
 * refusal (default: its base name). `seenFiles` keeps the version written when it knew the file.
 * Writes of one file run one at a time, in the order they were called (`inTurn`).
 */
export async function writeJsonAtomic(
  file: string,
  data: unknown,
  opts: WriteOptions = {},
): Promise<void> {
  await writeJsonVersion(file, data, opts);
}

interface WriteOptions {
  backup?: boolean;
  expect?: ExpectedVersion | undefined;
  name?: string;
}

/** `writeJsonAtomic`, answering the version written. */
export async function writeJsonVersion(
  file: string,
  data: unknown,
  opts: WriteOptions = {},
): Promise<DiskVersion> {
  const { expect } = opts;
  return writeInTurn(file, data, opts, () => expect);
}

/**
 * The write itself, in its turn among the writes of `file`. `expect` is asked when the turn
 * comes, and `seen` remembers the version written before the next write starts.
 */
async function writeInTurn(
  file: string,
  data: unknown,
  opts: { backup?: boolean; name?: string },
  expect: () => ExpectedVersion | undefined,
  seen?: SeenFiles,
): Promise<DiskVersion> {
  // the data as it is now: the caller may change it while this write waits
  const text = `${JSON.stringify(data, null, 2)}\n`;
  // under the e2e guard, never into the founder's real data (realDataGuard.ts)
  guardWrite(file, 'writeJsonAtomic');
  return inTurn(file, async () => {
    const expected = expect();
    // refuse before anything is touched (the .bak included)
    await check(file, expected, opts.name);
    if (opts.backup) {
      // the backup goes first so a kill leaves at most one temp file next to the target
      const bak = tempName(`${file}.bak`);
      try {
        await copyFile(file, bak);
        await renameOver(bak, `${file}.bak`);
      } catch (e) {
        await rm(bak, { force: true });
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    const tmp = tempName(file);
    let version: DiskVersion;
    try {
      await writeFile(tmp, text, 'utf8');
      const s = await stat(tmp);
      version = { mtimeMs: s.mtimeMs, size: s.size, hash: sha256(text) };
      // and again right before the rename: the window left is the rename itself
      await check(file, expected, opts.name);
      await renameOver(tmp, file);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
    if (seenFiles.has(file)) seenFiles.remember(file, version);
    seen?.remember(file, version);
    return version;
  });
}

/**
 * `writeJsonAtomic` for a record the person edits: compare with what `seen` remembers of the file
 * (no check when it was never read here), then remember what was written.
 *
 * The comparison is made when the write's turn comes, not when it was called. Two saves of one
 * file close together (the second called before the first was done) were both made over the
 * version read; the second is then compared with what the first wrote, so the app's own write is
 * not taken for someone else's. Both are written, in the order of the calls, and the later one
 * stays. A save by someone else is still refused, whether it landed before the two or between
 * them: the file then matches neither what was read nor what this app wrote.
 */
export async function writeJsonSeen(
  file: string,
  data: unknown,
  opts: { backup?: boolean; name?: string } = {},
  seen: SeenFiles = seenFiles,
): Promise<DiskVersion> {
  return writeInTurn(file, data, opts, () => seen.expect(file), seen);
}

/**
 * Remove a record the person edits, kept as `<file>.bak`: in the file's turn, compared with what
 * `seen` remembers, renamed with the Windows lock retry, then remembered as absent so the next
 * write of the file is not taken for someone else's change. A file that is not there is fine.
 */
export async function removeJsonSeen(
  file: string,
  opts: { name?: string } = {},
  seen: SeenFiles = seenFiles,
): Promise<void> {
  guardWrite(file, 'removeJsonSeen');
  await inTurn(file, async () => {
    await check(file, seen.expect(file), opts.name);
    try {
      await renameOver(file, `${file}.bak`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    seen.remember(file, null);
  });
}

/** `rename` with the Windows lock retry of the atomic writes. */
export const renameRetrying = renameOver;

/** True for a `ChangedOnDiskError` (also across module copies, by its code). */
export function isChangedOnDisk(e: unknown): e is ChangedOnDiskError {
  return (
    e instanceof ChangedOnDiskError ||
    (e instanceof Error && (e as { code?: unknown }).code === 'changed-on-disk')
  );
}
