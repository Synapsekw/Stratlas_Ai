import { canonicalJson, type TeamPin } from '@aio/journal';
import type { Conflict, Op, QuarantineEntry, RecordRef } from '@aio/schema';
import { mergeStateFiles, stateFiles, type MergedFile, type WaitingReview } from './apply';
import { releaseDraft, resolveDrafts, type OpDraft } from './conflicts';
import { project, type Projection } from './project';
import { refKey } from './rules/records';

/**
 * The four `sync:*` inbox channels as functions over injected I/O, so main wires each with one
 * line (T5 owns `main/sync/index.ts`). Answers follow the IPC shapes: `{ ok: true, ... }` or
 * `{ ok: false, error }` with a plain sentence.
 */
export interface InboxDeps {
  /** Every op of the project the journal holds (all chains). */
  ops: () => Promise<readonly Op[]>;
  /** The actor using this copy. */
  viewer: string;
  /** Distinguish this copy from another one used by the same person. */
  chain?: () => Promise<string>;
  /** Device public keys from `journal/devices/` (checked: hash, payload, signature). */
  keys?: () => Promise<ReadonlyMap<string, string>>;
  /** This machine's time (clock-ahead hold). */
  now?: () => number;
  /** The genesis this copy pinned when the project was shared (`team.json`); null when none. */
  pin?: () => Promise<TeamPin | null>;
  /** Seal, sign and append one op through the journal service (op first, then state). */
  append: (draft: OpDraft) => Promise<void>;
  /** Read a project-relative state file; null when absent. */
  read: (path: string) => Promise<string | null>;
  /** Write merged state files through the journal service (atomic, `.bak`). */
  write: (files: readonly MergedFile[], missing: readonly WaitingReview[]) => Promise<void>;
}

interface Failure {
  ok: false;
  error: string;
}

export interface InboxState extends Projection {
  /** Incoming edits that could not be written, separate from conflicts and quarantine. */
  problems: string[];
  /** Remote manifest entries that differ here. Sync never writes the manifest. */
  historyOnly: RecordRef[];
  /** Files changed by refresh, or that would change on a read-only inspection. */
  changed: string[];
}

export interface Inbox {
  conflicts(): Promise<{ ok: true; conflicts: Conflict[] } | Failure>;
  resolve(req: {
    conflict: string;
    choice: 'ours' | 'theirs' | 'restore';
    /** Restore: the op in history whose value to write back. */
    op?: string;
    /** Edit: the value the person typed (not in the T0 request yet; see the README). */
    value?: unknown;
  }): Promise<{ ok: true } | Failure>;
  quarantine(): Promise<{ ok: true; entries: QuarantineEntry[] } | Failure>;
  release(req: { op: string }): Promise<{ ok: true } | Failure>;
  /** Read-only status, including after reopening the project. */
  inspect(): Promise<InboxState>;
  /** Project and write merged state files (after a sync or import). */
  refresh(): Promise<InboxState>;
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

function manifestRecord(manifest: unknown, ref: RecordRef): Record<string, unknown> {
  if (!manifest || typeof manifest !== 'object') return {};
  const root = manifest as Record<string, unknown>;
  if (ref.id === 'project' && !ref.in) return root;
  // The journal uses `in: layers`. Also accept `layer:<id>` and `capture:<id>`.
  const legacy = /^(layer|capture):(.+)$/.exec(ref.id);
  const group = ref.in ?? (legacy ? `${legacy[1]}s` : '');
  const id = ref.in ? ref.id : legacy?.[2];
  const items: unknown = root[group];
  if (!id || !Array.isArray(items)) return {};
  return (items as (Record<string, unknown> | null)[]).find((item) => item?.id === id) ?? {};
}

async function historyOnly(p: Projection, incoming: Set<string>, read: InboxDeps['read']) {
  const entries = p.subRecords.filter((r) => r.ref.rec === 'manifest');
  if (!entries.length) return [];
  const text = await read('manifest.json');
  let manifest: unknown;
  try {
    manifest = text === null ? null : JSON.parse(text);
  } catch {
    manifest = null;
  }
  const out: RecordRef[] = [];
  for (const { ref } of entries) {
    const here = manifestRecord(manifest, ref);
    const winners = new Map(p.history(ref).map((w) => [w.field, w]));
    for (const [field, w] of winners) {
      if (!incoming.has(w.op)) continue;
      const present = Object.hasOwn(here, field);
      if (w.absent ? !present : present && canonicalJson(here[field]) === canonicalJson(w.value))
        continue;
      out.push(ref);
      break;
    }
  }
  return out;
}

export function createInbox(deps: InboxDeps): Inbox {
  const current = async (ops?: readonly Op[]): Promise<Projection> =>
    project(ops ?? (await deps.ops()), {
      viewer: deps.viewer,
      ...(deps.keys ? { keys: await deps.keys() } : {}),
      ...(deps.now ? { now: deps.now() } : {}),
      ...(deps.pin ? { pin: await deps.pin() } : {}),
    });
  const state = async (write: boolean): Promise<InboxState> => {
    let ops = await deps.ops();
    let p = await current(ops);
    // codes renumbered here are written down, so they stay (every copy picks the same ones)
    if (write && p.recodes.length > 0) {
      for (const r of p.recodes) {
        await deps.append({
          kind: 'issue.recode',
          target: { rec: 'issue', id: r.issue },
          payload: { from: r.from, to: r.to },
          label: `${r.from} to ${r.to} (made apart with the same code)`,
        });
      }
      ops = await deps.ops();
      p = await current(ops);
    }
    const chain = await deps.chain?.();
    const applied = new Set(p.applied);
    const remote = ops.filter(
      (o) => applied.has(o.id) && (chain ? o.chain !== chain : o.act !== deps.viewer),
    );
    const targets = new Set(remote.map((o) => refKey(o.target)));
    const incoming = new Set(remote.map((o) => o.id));
    const paths = new Set(
      stateFiles({
        issues: p.issues.filter((i) => targets.has(refKey({ rec: 'issue', id: i.id }))),
        subRecords: p.subRecords.filter((r) => targets.has(refKey(r.ref))),
        boundaries: remote.some((o) => o.kind === 'boundary.edit') ? p.boundaries : [],
        narrative: remote.some((o) => o.kind === 'narrative.version') ? p.narrative : [],
      }),
    );
    const { files, problems, missing } = await mergeStateFiles(p, deps.read, paths);
    const history = remote.some((o) => o.target.rec === 'manifest')
      ? await historyOnly(p, incoming, deps.read)
      : [];
    if (write) await deps.write(files, missing);
    return { ...p, problems, historyOnly: history, changed: files.map((f) => f.path) };
  };
  const refresh = () => state(true);
  return {
    refresh,
    inspect: () => state(false),
    async conflicts() {
      try {
        return { ok: true, conflicts: (await current()).conflicts };
      } catch (e) {
        return { ok: false, error: `The conflicts could not be read: ${why(e)}` };
      }
    },
    async resolve({ conflict, choice, op, value }) {
      try {
        const p = await current();
        const c = p.conflicts.find((x) => x.id === conflict);
        if (!c) return { ok: false, error: 'This conflict is already resolved.' };
        let chosen = value;
        if (choice === 'restore' && op !== undefined) {
          const h = p.history(c.target, c.field).find((w) => w.op === op);
          if (!h || h.absent)
            return { ok: false, error: 'That earlier value is not in the history.' };
          chosen = h.value;
        }
        if (choice === 'restore' && chosen === undefined) {
          return { ok: false, error: 'Choose an earlier value or type a new one.' };
        }
        for (const d of resolveDrafts(c, choice, chosen)) await deps.append(d);
        await refresh();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: `The choice was not saved: ${why(e)}` };
      }
    },
    async quarantine() {
      try {
        return { ok: true, entries: (await current()).quarantined };
      } catch (e) {
        return { ok: false, error: `The quarantined changes could not be read: ${why(e)}` };
      }
    },
    async release({ op }) {
      try {
        const p = await current();
        const role = p.team.members.get(deps.viewer)?.role;
        if (p.team.shared && role !== 'owner') {
          return { ok: false, error: 'Only an owner can apply a quarantined change.' };
        }
        const entry = p.quarantined.find((q) => q.op === op);
        if (!entry) return { ok: false, error: 'This change is no longer quarantined.' };
        await deps.append(releaseDraft(entry));
        await refresh();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: `The change was not applied: ${why(e)}` };
      }
    },
  };
}
