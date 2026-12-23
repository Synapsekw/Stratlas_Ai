import { mkdir, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize, relative, sep } from 'node:path';
import {
  checkOp,
  genesisOf,
  pinFromGenesis,
  randomId,
  replayTeam,
  type TeamReplay,
} from '@aio/journal';
import {
  TEAM_FILE,
  TEAM_SCHEMA,
  TeamProject,
  type AppStamp,
  type DeviceRecord,
  type ExchangePreview,
  type Heads,
  type IpcEvent,
  type IpcRequest,
  type Member,
  type Op,
  type PullPage,
  type PushResult,
  type TeamSettings,
  type TeamStatus,
} from '@aio/schema';
import {
  ExchangeError,
  formatBytes,
  headsOf,
  mergeHeads,
  openExchange,
  opsSince,
  planFor,
  planIngest,
  previewExchange,
  writeExchange,
  type BundleBlob,
  type LocalView,
  type OpenedExchange,
} from '@aio/sync/exchange';
import { createHubTransport, HubUnreachable, type HubFs, type HubTransport } from '@aio/sync/hub';
import { readJson, writeJsonAtomic } from '../fsutil';
import { ensureTeamPin, teamPinOf, trustedTeamFile } from '../teamPin';
import { createTeamConfigStore, type TeamConfigStore } from './config';
import { createJournalStore, type JournalStore } from './journalStore';
import type { DevicePort, JournalPort, MergePort, ProjectCtx } from './ports';

type Emitted = 'sync:progress' | 'exchange:progress' | 'journal:changed';

/** T7's HTTP transport as sync uses it (`teamServers().transport`). */
export interface ServerTransport {
  heads(): Promise<Heads>;
  pushOps(ops: readonly Op[]): Promise<PushResult>;
  pullOps(since: Heads, cursor?: string | null): Promise<PullPage>;
  members(): Promise<Member[]>;
}

/** T6: binaries of a project around sync and exchange files. */
export interface BlobHooks {
  /** The file of a registered blob on this computer: in the project, or in the download cache. */
  file(projectId: string, sha256: string, rel: string): Promise<string | null>;
  /** Ops or files arrived: index again and fetch what the policies say. */
  changed(projectId: string): Promise<void>;
}

export interface SyncServiceDeps {
  userData: string;
  /** Folder of an open folder project; undefined for packages and unknown ids. */
  projectRoot(projectId: string): string | undefined;
  /** An open read-only package (never written). */
  isPackage(projectId: string): boolean;
  teamSettings(): Promise<TeamSettings | undefined>;
  device: DevicePort;
  journal: JournalPort;
  merge: MergePort;
  store?: JournalStore;
  /** The project's folder in `journal-cache/` (one per project, shared with T1 and T6). */
  cacheKey?: (root: string) => string;
  /** T2: the person who shares a project becomes its first owner (a signed `member.add`). */
  shareAsOwner?: (projectId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** T7: the sync transport of a server-mode project; absent: server mode is not available. */
  serverTransport?: (serverId: string, teamProjectId: string) => Promise<ServerTransport>;
  /** T7: people the server granted, added as members by an owner. */
  addGranted?: (projectId: string, members: readonly Member[]) => Promise<unknown>;
  /** T6: what to do after ops or files arrived (index again, take in bundle files). */
  blobs?: BlobHooks;
  emit<E extends Emitted>(event: E, payload: IpcEvent<E>): void;
  /** Ask where to save an exchange file; null when cancelled. */
  saveDialog(defaultName: string): Promise<string | null>;
  app: AppStamp;
  hubFs?: HubFs;
  hubTimeoutMs?: number;
  now?: () => Date;
}

interface Fail {
  ok: false;
  error: string;
  code?: 'not-implemented' | 'read-only';
}

/** Per copy, rebuildable sync state in `journal-cache/<replica>/sync.json`. */
interface SyncState {
  held: Op[];
  imported: string[];
  hubHeads: Heads;
  reachable?: boolean;
}

export class SyncError extends Error {
  override name = 'SyncError';
}

const OFF: TeamStatus = { mode: 'off', pending: 0, conflicts: 0, quarantined: 0, unread: 0 };

const offlineMessage =
  'The shared folder cannot be reached. Your work is kept on this computer and syncs when the folder is back.';

/**
 * Sharing, hub sync and exchange files for open folder projects. The service only ever touches
 * the project folder, userData and the hub folder: no network, ever (server mode is T7).
 */
export function createSyncService(d: SyncServiceDeps) {
  const store = d.store ?? createJournalStore();
  const cacheKey = d.cacheKey ?? ((root: string) => root);
  const config: TeamConfigStore = createTeamConfigStore(join(d.userData, 'team', 'projects.json'));
  const now = d.now ?? (() => new Date());
  const inflight = new Map<string, Promise<SyncResult>>();
  const active = new Set<string>();

  async function ctxFor(projectId: string): Promise<ProjectCtx> {
    if (d.isPackage(projectId)) {
      throw new SyncError('Packages are read-only. Extract the project to edit it, then share it.');
    }
    const root = d.projectRoot(projectId);
    if (!root) throw new SyncError('Open the project first.');
    const signer = await d.device.signer();
    if (!signer) {
      throw new SyncError(
        'This computer has no device key, so changes cannot be signed. Check that the system key store is available.',
      );
    }
    const cfg = await config.get(root);
    return {
      projectId,
      root,
      replicaId: cfg.replicaId,
      chain: `${signer.device}.${cfg.replicaId}`,
      device: signer.device,
      cacheDir: join(d.userData, 'journal-cache', cacheKey(root)),
    };
  }

  async function readTeam(root: string): Promise<TeamProject | null> {
    const raw = await readJson(join(root, TEAM_FILE)).catch(() => undefined);
    const p = TeamProject.safeParse(raw);
    return p.success ? p.data : null;
  }

  async function projectName(root: string): Promise<string> {
    const raw = await readJson(join(root, 'manifest.json')).catch(() => undefined);
    const name = (raw as { name?: unknown } | undefined)?.name;
    return typeof name === 'string' && name.trim() ? name.trim() : basename(root);
  }

  const stateFile = (ctx: ProjectCtx) => join(ctx.cacheDir, 'sync.json');
  async function loadState(ctx: ProjectCtx): Promise<SyncState> {
    const raw = (await readJson(stateFile(ctx)).catch(() => undefined)) as
      Partial<SyncState> | undefined;
    return {
      held: raw?.held ?? [],
      imported: raw?.imported ?? [],
      hubHeads: raw?.hubHeads ?? {},
      ...(raw?.reachable !== undefined ? { reachable: raw.reachable } : {}),
    };
  }
  async function saveState(ctx: ProjectCtx, s: SyncState): Promise<void> {
    await mkdir(ctx.cacheDir, { recursive: true });
    await writeJsonAtomic(stateFile(ctx), s);
  }

  async function ownRecord(ctx: ProjectCtx): Promise<DeviceRecord> {
    const rec = await d.device.record();
    if (!rec) throw new SyncError('This computer has no device key, so changes cannot be signed.');
    await store.addDevices(ctx.root, [rec]);
    return rec;
  }

  /**
   * Pin the team genesis in team.json before ops from another copy come in (a project shared by
   * an older version is pinned on first use; signed when this device shared it).
   */
  async function pinBeforeIngest(ctx: ProjectCtx): Promise<void> {
    const ops = await store.ops(ctx.root);
    await ensureTeamPin(ctx.root, ops, await d.device.signer());
  }

  /** Check each op against its device key: its own hashes and, when signed, the signature. */
  function verified(
    ops: readonly Op[],
    devices: readonly DeviceRecord[],
  ): { good: Op[]; bad: number } {
    const keys = new Map(devices.map((r) => [r.id, r.key]));
    const good: Op[] = [];
    let bad = 0;
    for (const op of ops) {
      const c = checkOp(op, keys.get(op.dev));
      if (c.id && c.payload !== false && c.signature !== false) good.push(op);
      else bad++;
    }
    return { good, bad };
  }

  /** Ingest ops from another copy: plan with the held ones, append, merge, announce. */
  async function ingest(ctx: ProjectCtx, incoming: readonly Op[]) {
    const state = await loadState(ctx);
    const heads = await store.heads(ctx.root);
    const idAt = new Map((await store.ops(ctx.root)).map((o) => [`${o.chain}#${o.seq}`, o.id]));
    const plan = planIngest({ heads, idAt: (chain, seq) => idAt.get(`${chain}#${seq}`) }, [
      ...state.held,
      ...incoming,
    ]);
    // An empty pull can still finish a previous merge when a missing file has arrived.
    const merged = await d.journal.ingest(ctx, plan.apply);
    await saveState(ctx, { ...state, held: plan.held });
    if (merged.records.length > 0) {
      d.emit('journal:changed', { projectId: ctx.projectId, records: merged.records });
      await d.blobs?.changed(ctx.projectId);
    }
    return { plan, conflicts: merged.conflicts };
  }

  function hubFor(ctx: ProjectCtx, hubPath: string, team: string): HubTransport {
    return createHubTransport({
      root: hubPath,
      team,
      device: ctx.device,
      ...(d.hubFs ? { fs: d.hubFs } : {}),
      ...(d.hubTimeoutMs ? { timeoutMs: d.hubTimeoutMs } : {}),
    });
  }

  interface SyncResult {
    pulled: number;
    pushed: number;
    conflicts: number;
  }

  async function runHubSync(ctx: ProjectCtx): Promise<SyncResult> {
    const cfg = await config.get(ctx.root);
    const team = await readTeam(ctx.root);
    if (cfg.mode !== 'hub' || !cfg.hubPath || !team) {
      throw new SyncError('This project does not sync through a shared folder.');
    }
    const progress = (phase: IpcEvent<'sync:progress'>['phase'], done = 0, total = 0) => {
      d.emit('sync:progress', { projectId: ctx.projectId, phase, done, total });
    };
    progress('pull');
    await d.journal.flush(ctx);
    const hub = hubFor(ctx, cfg.hubPath, team.teamProjectId);
    const state = await loadState(ctx);
    await pinBeforeIngest(ctx);
    try {
      if (!(await hub.check())) await hub.ensure(team, now());
      const mine = await ownRecord(ctx);
      await hub.putDevice(mine);
      await store.addDevices(ctx.root, await hub.devices());
      const devices = await store.devices(ctx.root);
      const pulled = await hub.pull(await store.heads(ctx.root));
      const { good } = verified(pulled.ops, devices);
      progress('merge', 0, good.length);
      const { plan, conflicts } = await ingest(ctx, good);
      progress('push');
      const local = await store.ops(ctx.root);
      const pushed = await hub.pushOps(local);
      const me = await d.device.me();
      await hub.putPresence({
        schema: 'aio.presence/1',
        device: ctx.device,
        actor: me.actor,
        name: me.name,
        initials: me.initials,
        at: now().toISOString(),
      });
      await hub.sweep().catch(() => 0);
      const after = await loadState(ctx);
      await saveState(ctx, { ...after, hubHeads: headsOf(local), reachable: true });
      await config.update(ctx.root, { lastSync: now().toISOString() });
      progress('done', plan.apply.length, plan.apply.length);
      return { pulled: plan.apply.length, pushed: pushed.accepted.length, conflicts };
    } catch (e) {
      if (e instanceof HubUnreachable) {
        await saveState(ctx, { ...state, reachable: false });
        progress('offline');
        throw new SyncError(offlineMessage);
      }
      throw e;
    }
  }

  /**
   * Server mode (T7): pull every page since the heads this copy holds, merge, push what the server
   * lacks. The server checks chains, signatures and roles (403 lists each refused op). Unreachable:
   * work continues locally and syncs later.
   */
  async function runServerSync(ctx: ProjectCtx): Promise<SyncResult> {
    const cfg = await config.get(ctx.root);
    const team = await readTeam(ctx.root);
    if (cfg.mode !== 'server' || !cfg.serverId || !team || !d.serverTransport) {
      throw new SyncError('This project does not sync through a team server.');
    }
    const progress = (phase: IpcEvent<'sync:progress'>['phase'], done = 0, total = 0) => {
      d.emit('sync:progress', { projectId: ctx.projectId, phase, done, total });
    };
    progress('pull');
    await d.journal.flush(ctx);
    const state = await loadState(ctx);
    await pinBeforeIngest(ctx);
    try {
      const server = await d.serverTransport(cfg.serverId, team.teamProjectId);
      await ownRecord(ctx);
      const devices = await store.devices(ctx.root);
      // a project this device shared is new to the server (404) until a push carries its
      // `project.share`: nothing to pull yet, and the first push sends everything
      const sharedHere = (await store.ops(ctx.root)).some(
        (o) =>
          o.kind === 'project.share' &&
          o.dev === ctx.device &&
          (o.payload as { teamProjectId?: unknown } | undefined)?.teamProjectId ===
            team.teamProjectId,
      );
      const newHere = (e: unknown) =>
        sharedHere && (e as { code?: unknown } | null)?.code === 'not-found';
      const pulled: Op[] = [];
      let cursor: string | null = null;
      const since = await store.heads(ctx.root);
      for (let page = 0; page < 10_000; page++) {
        let r: PullPage;
        try {
          r = await server.pullOps(since, cursor);
        } catch (e) {
          if (page === 0 && newHere(e)) break;
          throw e;
        }
        pulled.push(...r.ops);
        cursor = r.cursor;
        if (!r.more || !cursor) break;
      }
      const { good } = verified(pulled, devices);
      progress('merge', 0, good.length);
      const { plan, conflicts } = await ingest(ctx, good);
      progress('push');
      const remote = await server.heads().catch((e: unknown) => {
        if (newHere(e)) return {};
        throw e;
      });
      const local = await store.ops(ctx.root);
      const pushed = await server.pushOps(opsSince(local, remote));
      // people the server granted join the team when an owner syncs
      await d.addGranted?.(ctx.projectId, await server.members().catch(() => [])).catch(() => 0);
      await saveState(ctx, { ...(await loadState(ctx)), reachable: true });
      await config.update(ctx.root, { lastSync: now().toISOString() });
      progress('done', plan.apply.length, plan.apply.length);
      if (pushed.refused.length > 0 && pushed.accepted.length === 0 && plan.apply.length === 0) {
        throw new SyncError(
          pushed.refused[0]?.message ?? 'The team server refused the changes of this copy.',
        );
      }
      return { pulled: plan.apply.length, pushed: pushed.accepted.length, conflicts };
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      if (code === 'unreachable' || code === 'timeout') {
        await saveState(ctx, { ...state, reachable: false });
        progress('offline');
        throw new SyncError(
          'The team server cannot be reached. Your work is kept on this computer and syncs when the server is back.',
        );
      }
      throw e;
    }
  }

  async function status(ctx: ProjectCtx): Promise<TeamStatus> {
    const cfg = await config.get(ctx.root);
    const team = await readTeam(ctx.root);
    const state = await loadState(ctx);
    const own = (await store.ops(ctx.root)).filter((o) => o.chain === ctx.chain);
    const head = own.at(-1)?.seq ?? 0;
    const sent =
      cfg.mode === 'hub'
        ? (state.hubHeads[ctx.chain]?.seq ?? 0)
        : Math.max(0, ...Object.values(cfg.peers).map((h) => h[ctx.chain]?.seq ?? 0));
    const counts = team ? await d.merge.counts(ctx) : { conflicts: 0, quarantined: 0 };
    return {
      mode: team ? cfg.mode : 'off',
      ...(team ? { teamProjectId: team.teamProjectId, name: team.name } : {}),
      ...(cfg.lastSync ? { lastSync: cfg.lastSync } : {}),
      pending: team && cfg.mode !== 'off' ? Math.max(0, head - sent) : 0,
      ...counts,
      unread: 0,
      ...((cfg.mode === 'hub' || cfg.mode === 'server') && state.reachable !== undefined
        ? { reachable: state.reachable }
        : {}),
      ...(cfg.mode === 'hub' && cfg.hubPath && team
        ? { online: await online(ctx, cfg.hubPath, team.teamProjectId) }
        : {}),
    };
  }

  /** Who else had the project open in the last two minutes (hub presence; advisory). */
  async function online(ctx: ProjectCtx, hubPath: string, team: string) {
    try {
      const fresh = now().getTime() - 2 * 60_000;
      return (await hubFor(ctx, hubPath, team).presence())
        .filter((p) => p.device !== ctx.device && Date.parse(p.at) >= fresh)
        .map((p) => ({ actor: p.actor, name: p.name, initials: p.initials, at: p.at }));
    } catch {
      return [];
    }
  }

  const fail = (e: unknown): Fail => {
    if (e instanceof SyncError || e instanceof ExchangeError)
      return { ok: false, error: e.message };
    return { ok: false, error: `Sync failed: ${e instanceof Error ? e.message : String(e)}` };
  };

  async function localView(ctx: ProjectCtx, opened?: OpenedExchange): Promise<LocalView> {
    const ops = await store.ops(ctx.root);
    const state = await loadState(ctx);
    const idAt = new Map(ops.map((o) => [`${o.chain}#${o.seq}`, o.id]));
    const blobPaths = blobPathsOf([...ops, ...(opened?.ops ?? [])]);
    const present = new Set<string>();
    for (const [sha, path] of blobPaths) {
      const file = safeJoin(ctx.root, path);
      if (file && (await stat(file).catch(() => null))) present.add(sha);
    }
    return {
      heads: headsOf(ops),
      idAt: (chain, seq) => idAt.get(`${chain}#${seq}`),
      held: state.held,
      ops,
      hasBlob: (sha) => present.has(sha),
      imported: new Set(state.imported),
    };
  }

  async function openFor(
    ctx: ProjectCtx,
    path: string,
    passphrase?: string,
  ): Promise<OpenedExchange> {
    const tmpDir = join(ctx.cacheDir, 'tmp');
    await mkdir(tmpDir, { recursive: true });
    const known = await store.devices(ctx.root);
    return openExchange(path, {
      tmpDir,
      ...(passphrase !== undefined ? { passphrase } : {}),
      knownDevices: (id) => known.find((r) => r.id === id),
    });
  }

  function teamCheck(local: TeamProject | null, opened: OpenedExchange): string | null {
    if (local && local.teamProjectId !== opened.header.teamProjectId) {
      return 'This exchange file is for another team project. Open the project it was exported from.';
    }
    return null;
  }

  async function joinFrom(ctx: ProjectCtx, opened: OpenedExchange): Promise<void> {
    const share = opened.ops.find((o) => o.kind === 'project.share');
    const name =
      (share?.payload as { name?: string } | undefined)?.name ?? (await projectName(ctx.root));
    const team: TeamProject = {
      schema: TEAM_SCHEMA,
      teamProjectId: opened.header.teamProjectId,
      name,
      createdAt: opened.header.createdAt,
      createdBy: opened.header.from.actor,
    };
    await writeJsonAtomic(join(ctx.root, TEAM_FILE), team);
    const cfg = await config.get(ctx.root);
    if (cfg.mode === 'off')
      await config.update(ctx.root, { mode: 'exchange', teamProjectId: team.teamProjectId });
  }

  async function syncNow(projectId: string) {
    try {
      const ctx = await ctxFor(projectId);
      let run = inflight.get(ctx.root);
      if (!run) {
        const cfg = await config.get(ctx.root);
        run = (cfg.mode === 'server' ? runServerSync(ctx) : runHubSync(ctx)).finally(() =>
          inflight.delete(ctx.root),
        );
        inflight.set(ctx.root, run);
      }
      return { ok: true as const, ...(await run) };
    } catch (e) {
      return fail(e);
    }
  }

  return {
    config,
    store,
    /** Projects whose status the renderer asked for (the scheduler syncs these). */
    active,

    async share(req: IpcRequest<'team:share'>) {
      if (req.mode === 'server' && !d.serverTransport) {
        return {
          ok: false as const,
          error: 'Team server sharing is not available in this build.',
          code: 'not-implemented' as const,
        };
      }
      try {
        const ctx = await ctxFor(req.projectId);
        if (req.mode === 'hub' && !req.hubPath) throw new SyncError('Choose a shared folder.');
        if (req.mode === 'server' && !req.serverId) throw new SyncError('Choose a team server.');
        const me = await d.device.me();
        let team = await readTeam(ctx.root);
        await d.journal.flush(ctx);
        if (!team && req.teamProjectId && req.mode === 'hub' && req.hubPath) {
          // join a team project the hub already holds: its team.json, then the first sync
          const found = (await hubFor(ctx, req.hubPath, req.teamProjectId).projects()).find(
            (t) => t.teamProjectId === req.teamProjectId,
          );
          if (!found) throw new SyncError('This team project is not in the shared folder.');
          // the hub folder is writable by anyone with access: keep its pin only when signed
          team = trustedTeamFile(found);
          await writeJsonAtomic(join(ctx.root, TEAM_FILE), team);
        }
        if (!team) {
          team = {
            schema: TEAM_SCHEMA,
            teamProjectId: randomId('t_', 26),
            name: req.name?.trim() ? req.name.trim() : await projectName(ctx.root),
            createdAt: now().toISOString(),
            createdBy: me.actor,
          };
          await writeJsonAtomic(join(ctx.root, TEAM_FILE), team);
          await d.journal.record(
            ctx,
            'project.share',
            { rec: 'project', id: team.teamProjectId },
            {
              teamProjectId: team.teamProjectId,
              name: team.name,
            },
          );
          // T2: the person who shares is the first owner (signed, with this device)
          const owner = await d.shareAsOwner?.(req.projectId);
          if (owner && !owner.ok) throw new SyncError(owner.error);
        }
        // pin the genesis (signed by this device when it shared), before the hub gets team.json
        await pinBeforeIngest(ctx);
        team = (await readTeam(ctx.root)) ?? team;
        await ownRecord(ctx);
        if (req.mode === 'hub' && req.hubPath) {
          const hub = hubFor(ctx, req.hubPath, team.teamProjectId);
          try {
            await hub.check();
            await hub.ensure(team, now());
          } catch (e) {
            if (e instanceof HubUnreachable)
              throw new SyncError(`The shared folder cannot be reached: ${req.hubPath}`);
            throw e;
          }
          await config.update(ctx.root, {
            mode: 'hub',
            teamProjectId: team.teamProjectId,
            hubPath: req.hubPath,
          });
          active.add(req.projectId);
          await syncNow(req.projectId);
        } else if (req.mode === 'server' && req.serverId) {
          await config.update(ctx.root, {
            mode: 'server',
            teamProjectId: team.teamProjectId,
            serverId: req.serverId,
            hubPath: undefined,
          });
          active.add(req.projectId);
          const first = await syncNow(req.projectId);
          if (!first.ok) throw new SyncError(first.error);
        } else {
          await config.update(ctx.root, {
            mode: 'exchange',
            teamProjectId: team.teamProjectId,
            hubPath: undefined,
          });
        }
        return { ok: true as const, status: await status(ctx) };
      } catch (e) {
        return fail(e);
      }
    },

    async status(projectId: string) {
      try {
        // a private project: answer without a device key, a replica or any write
        const root = d.isPackage(projectId) ? undefined : d.projectRoot(projectId);
        if (!root || !(await readTeam(root)) || !(await config.peek(root))) {
          return { ok: true as const, status: OFF };
        }
        const ctx = await ctxFor(projectId);
        active.add(projectId);
        return { ok: true as const, status: await status(ctx) };
      } catch (e) {
        return fail(e);
      }
    },

    async leave(projectId: string) {
      try {
        const ctx = await ctxFor(projectId);
        await config.update(ctx.root, { mode: 'off', hubPath: undefined });
        active.delete(projectId);
        return { ok: true as const };
      } catch (e) {
        return fail(e);
      }
    },

    syncNow,

    /** The other devices of the team project, with what this copy last exchanged with them. */
    async peers(projectId: string) {
      try {
        const ctx = await ctxFor(projectId);
        const cfg = await config.get(ctx.root);
        const peers = (await store.devices(ctx.root))
          .filter((r) => r.id !== ctx.device)
          .map((r) => ({
            device: r.id,
            actor: r.actor,
            name: r.name,
            initials: r.initials,
            ...(cfg.peers[r.id] ? { heads: cfg.peers[r.id] } : {}),
          }));
        return { ok: true as const, peers };
      } catch (e) {
        return fail(e);
      }
    },

    /** The team projects a hub folder holds (to join one from a second copy). */
    async hubProjects(hubPath: string) {
      try {
        const hub = createHubTransport({
          root: hubPath,
          team: '',
          device: 'd_',
          ...(d.hubFs ? { fs: d.hubFs } : {}),
          ...(d.hubTimeoutMs ? { timeoutMs: d.hubTimeoutMs } : {}),
        });
        if (!(await hub.check())) return { ok: true as const, projects: [] };
        const projects = (await hub.projects()).map((t) => ({
          teamProjectId: t.teamProjectId,
          name: t.name,
        }));
        return { ok: true as const, projects };
      } catch (e) {
        if (e instanceof HubUnreachable)
          return { ok: false as const, error: `The shared folder cannot be reached: ${hubPath}` };
        return fail(e);
      }
    },

    /** Should the scheduler sync this project now (hub mode, auto-sync on, interval passed)? */
    async due(projectId: string, force = false): Promise<boolean> {
      const root = d.projectRoot(projectId);
      if (!root || d.isPackage(projectId)) return false;
      const cfg = await config.get(root);
      if (cfg.mode !== 'hub' && cfg.mode !== 'server') return false;
      const prefs = await d.teamSettings();
      if (!prefs?.autoSync) return false;
      if (force) return true;
      const last = cfg.lastSync ? Date.parse(cfg.lastSync) : 0;
      return now().getTime() - last >= (prefs.intervalMin ?? 15) * 60_000;
    },

    async plan(req: IpcRequest<'exchange:plan'>) {
      try {
        const ctx = await ctxFor(req.projectId);
        await d.journal.flush(ctx);
        const { ops, blobs, heads } = await selection(ctx, req);
        return {
          ok: true as const,
          ops: ops.length,
          blobs: blobs.length,
          bytes:
            ops.reduce((n, op) => n + JSON.stringify(op).length + 1, 0) +
            blobs.reduce((n, b) => n + b.size, 0),
          heads,
        };
      } catch (e) {
        return fail(e);
      }
    },

    async exportFile(req: IpcRequest<'exchange:export'>) {
      try {
        const ctx = await ctxFor(req.projectId);
        const team = await readTeam(ctx.root);
        if (!team) throw new SyncError('Share this project first: Share, then Exchange files.');
        await d.journal.flush(ctx);
        const sel = await selection(ctx, req);
        if (sel.ops.length === 0 && sel.blobs.length === 0) {
          throw new SyncError('There are no changes to send: they already have everything.');
        }
        const day = now().toISOString().slice(0, 10);
        const name =
          `${team.name} ${req.kind === 'bundle' ? 'bundle' : 'changes'} ${day}.aiosync`.replace(
            /[\\/:*?"<>|]/g,
            '-',
          );
        const path = await d.saveDialog(name);
        if (!path) return { ok: true as const, path: null, bytes: 0 };
        const me = await d.device.me();
        const signer = await d.device.signer();
        const mine = await ownRecord(ctx);
        if (!signer)
          throw new SyncError('This computer has no device key, so changes cannot be signed.');
        const devices = (await store.devices(ctx.root)).filter(
          (r) => r.id === mine.id || sel.ops.some((o) => o.dev === r.id),
        );
        const written = await writeExchange({
          out: path,
          kind: req.kind,
          teamProjectId: team.teamProjectId,
          from: { actor: me.actor, device: ctx.device, name: me.name, app: d.app },
          signer,
          since: req.peer ? { heads: sel.since } : req.since ? { date: req.since } : { all: true },
          heads: sel.heads,
          ops: sel.ops,
          devices,
          blobs: sel.blobs,
          ...(req.passphrase !== undefined ? { passphrase: req.passphrase } : {}),
          now: now(),
          onProgress: (done, total) => {
            d.emit('exchange:progress', { jobId: req.jobId, phase: 'write', done, total });
          },
        });
        if (req.peer) {
          const cfg = await config.get(ctx.root);
          await config.update(ctx.root, {
            peers: { ...cfg.peers, [req.peer]: mergeHeads(cfg.peers[req.peer] ?? {}, sel.heads) },
          });
        }
        d.emit('exchange:progress', { jobId: req.jobId, phase: 'done', done: 1, total: 1 });
        return { ok: true as const, path, bytes: written.bytes };
      } catch (e) {
        return fail(e);
      }
    },

    async preview(req: IpcRequest<'exchange:preview'>) {
      let opened: OpenedExchange | null = null;
      try {
        const ctx = await ctxFor(req.projectId);
        opened = await openFor(ctx, req.path, req.passphrase);
        const local = await readTeam(ctx.root);
        const wrong = teamCheck(local, opened);
        if (wrong) throw new SyncError(wrong);
        const preview: ExchangePreview = previewExchange(opened, await localView(ctx, opened));
        if (!local) {
          preview.problems.push(
            `Applying it makes this project part of the team project "${teamName(opened)}".`,
          );
        }
        return { ok: true as const, preview };
      } catch (e) {
        if (
          e instanceof ExchangeError &&
          (e.code === 'needs-passphrase' || e.code === 'passphrase')
        ) {
          return { ok: false as const, error: e.message, needsPassphrase: true };
        }
        return fail(e);
      } finally {
        await opened?.close();
      }
    },

    async importFile(req: IpcRequest<'exchange:import'>) {
      let opened: OpenedExchange | null = null;
      try {
        const ctx = await ctxFor(req.projectId);
        opened = await openFor(ctx, req.path, req.passphrase);
        const local = await readTeam(ctx.root);
        const wrong = teamCheck(local, opened);
        if (wrong) throw new SyncError(wrong);
        if (opened.signature !== 'valid') {
          throw new SyncError(
            opened.signature === 'invalid'
              ? 'The exchange file was refused: its signature does not match the device that sent it.'
              : opened.signature === 'revoked-device'
                ? 'The exchange file was refused: it comes from a device that was removed from the team.'
                : 'The exchange file was refused: it does not say which device sent it, so it cannot be checked.',
          );
        }
        d.emit('exchange:progress', {
          jobId: req.jobId,
          phase: 'check',
          done: 0,
          total: opened.ops.length,
        });
        await d.journal.flush(ctx);
        // authorise before anything is written: the sender must be a member of the team as this
        // copy replays it with the file (pinned genesis; a joining copy pins what the file says)
        if (local) await pinBeforeIngest(ctx);
        const before = (await store.ops(ctx.root)) as unknown as Record<string, unknown>[];
        const combined = [...before, ...(opened.ops as unknown as Record<string, unknown>[])];
        const joinPin = local ? null : genesisOf(combined);
        const replay = replayTeam(combined, {
          verdicts: 'all',
          pin: local ? await teamPinOf(ctx.root) : joinPin ? pinFromGenesis(joinPin) : null,
        });
        const refusal = senderRefusal(replay, opened);
        if (refusal) throw new SyncError(refusal);
        if (!local) {
          await joinFrom(ctx, opened);
          await ensureTeamPin(ctx.root, combined, await d.device.signer());
        }
        // device records of the team and of the history it accepts, never a stranger's
        const trusted = new Set(replay.state.devices.keys());
        for (const o of opened.ops) if (replay.verdicts.get(o.id)?.ok !== false) trusted.add(o.dev);
        await store.addDevices(
          ctx.root,
          opened.devices.filter((r) => typeof r.id === 'string' && trusted.has(r.id)),
        );
        const view = await localView(ctx, opened);
        const plan = planFor(opened, view);
        if (plan.forks.length > 0)
          throw new SyncError(plan.forks[0]?.message ?? 'The file does not follow this copy.');
        // blobs first: a bundle's files are in place before the ops that name them apply, and
        // only files an accepted op names (a held op never places a file)
        const paths = acceptedBlobPaths([...view.ops, ...opened.ops], replay);
        let blobs = 0;
        for (const b of opened.header.blobs) {
          const rel = paths.get(b.sha256);
          const dest = rel ? safeJoin(ctx.root, rel) : null;
          if (!dest || view.hasBlob(b.sha256)) continue;
          await mkdir(join(dest, '..'), { recursive: true });
          if (await opened.copyBlob(b.sha256, dest)) blobs++;
          d.emit('exchange:progress', {
            jobId: req.jobId,
            phase: 'files',
            done: blobs,
            total: opened.header.blobs.length,
          });
        }
        const { plan: done, conflicts } = await ingest(ctx, opened.ops);
        if (blobs > 0) await d.blobs?.changed(ctx.projectId);
        const fresh = new Set(opened.ops.map((o) => o.id));
        const applied = done.apply.filter((o) => fresh.has(o.id)).length;
        const state = await loadState(ctx);
        if (!state.imported.includes(opened.header.id)) {
          await saveState(ctx, { ...state, imported: [...state.imported, opened.header.id] });
          await d.journal.record(
            ctx,
            'exchange.import',
            { rec: 'file', id: opened.header.id },
            {
              exchange: opened.header.id,
              kind: opened.header.kind,
              ops: applied,
            },
          );
        }
        // what they sent is what they hold: a patch back to them starts there
        const cfg = await config.get(ctx.root);
        const from = opened.header.from.device;
        await config.update(ctx.root, {
          // A copied team folder can already have team.json but no local sharing setup.
          // Show its import status without re-enabling a team the person explicitly left.
          ...(cfg.mode === 'off' && !cfg.teamProjectId
            ? { mode: 'exchange' as const, teamProjectId: opened.header.teamProjectId }
            : {}),
          peers: { ...cfg.peers, [from]: mergeHeads(cfg.peers[from] ?? {}, opened.header.heads) },
        });
        d.emit('exchange:progress', {
          jobId: req.jobId,
          phase: 'done',
          done: applied,
          total: applied,
        });
        return {
          ok: true as const,
          applied,
          duplicates: done.duplicates.filter((o) => fresh.has(o.id)).length,
          held: done.held.length,
          conflicts,
        };
      } catch (e) {
        if (
          e instanceof ExchangeError &&
          (e.code === 'needs-passphrase' || e.code === 'passphrase')
        ) {
          return { ok: false as const, error: e.message };
        }
        return fail(e);
      } finally {
        await opened?.close();
      }
    },
  };

  async function selection(
    ctx: ProjectCtx,
    req: { kind: 'patch' | 'bundle'; peer?: string | undefined; since?: string | undefined },
  ) {
    const all = await store.ops(ctx.root);
    const heads = headsOf(all);
    const cfg = await config.get(ctx.root);
    const since: Heads = req.peer ? (cfg.peers[req.peer] ?? {}) : {};
    let ops = opsSince(all, since);
    if (req.since && !req.peer) {
      const ms = Date.parse(req.since);
      // a run per chain must start where the chain does: from the first op on or after the date
      const firstSeq = new Map<string, number>();
      for (const op of ops) {
        if (Number(op.hlc.slice(0, 13)) >= ms && op.seq < (firstSeq.get(op.chain) ?? Infinity))
          firstSeq.set(op.chain, op.seq);
      }
      ops = ops.filter((op) => op.seq >= (firstSeq.get(op.chain) ?? Infinity));
    }
    const blobs: BundleBlob[] = [];
    if (req.kind === 'bundle') {
      for (const [sha, path] of blobPathsOf(ops)) {
        // T6: in the project folder, or in the download cache of a working copy
        const file = d.blobs
          ? await d.blobs.file(ctx.projectId, sha, path)
          : safeJoin(ctx.root, path);
        const s = file ? await stat(file).catch(() => null) : null;
        if (file && s?.isFile()) blobs.push({ sha256: sha, size: s.size, file });
      }
    }
    const total = blobs.reduce((n, b) => n + b.size, 0);
    if (total > 2 * 1024 ** 3) {
      throw new SyncError(
        `The files in this bundle add up to ${formatBytes(total)}. Exchange files are limited to 2 GB: export changes only and move large files through a shared folder or a USB copy of the project.`,
      );
    }
    return { ops, blobs, heads, since };
  }
}

export type SyncService = ReturnType<typeof createSyncService>;

function teamName(opened: OpenedExchange): string {
  const share = opened.ops.find((o) => o.kind === 'project.share');
  return (share?.payload as { name?: string } | undefined)?.name ?? opened.header.teamProjectId;
}

/**
 * Why an exchange file's sender may not change this project, or null: its device must belong to a
 * member who is not removed, and not be revoked, in the team the copy replays with the file.
 */
export function senderRefusal(
  replay: TeamReplay,
  opened: Pick<OpenedExchange, 'header'>,
): string | null {
  const from = opened.header.from;
  if (!replay.shared) {
    return 'The exchange file was refused: it does not carry the team of this project, so its sender cannot be checked.';
  }
  const device = replay.state.devices.get(from.device);
  const member = device ? replay.state.members.get(device.actor) : undefined;
  if (!device || !member || member.removed || device.actor !== from.actor) {
    return `The exchange file was refused: ${from.name} is not a member of this team project. Ask an owner to add them first.`;
  }
  if (device.revokedAt !== undefined) {
    return 'The exchange file was refused: it comes from a device that was removed from the team.';
  }
  return null;
}

/** sha256 to path from the `blob.add` ops the team accepts (verdicts of `replayTeam` 'all'). */
export function acceptedBlobPaths(ops: readonly Op[], replay: Pick<TeamReplay, 'verdicts'>) {
  return blobPathsOf(ops.filter((o) => replay.verdicts.get(o.id)?.ok !== false));
}

/** sha256 to project-relative path, from `blob.add` ops. */
function blobPathsOf(ops: readonly Op[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const op of ops) {
    if (op.kind !== 'blob.add') continue;
    const p = op.payload as { sha256?: unknown; path?: unknown } | undefined;
    if (typeof p?.sha256 === 'string' && typeof p.path === 'string') out.set(p.sha256, p.path);
  }
  return out;
}

/** A project-relative path inside the project, or null for anything that would leave it. */
export function safeJoin(root: string, rel: string): string | null {
  if (!rel || isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.includes('\0')) return null;
  const full = normalize(join(root, ...rel.split('/')));
  const back = relative(root, full);
  if (!back || back.startsWith('..') || isAbsolute(back) || back.split(sep).includes('..'))
    return null;
  return full;
}
