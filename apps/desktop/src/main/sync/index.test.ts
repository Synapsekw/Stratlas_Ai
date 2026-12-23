import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectCacheKey } from '@aio/sync/blobs';
import {
  createDeviceKeys,
  createIdentityService,
  createIdentityStore,
  type IdentityService,
} from '../identity';
import { devicePort, journalIdentity, teamJournal } from '../identityPorts';
import { createJournalService, type JournalService } from '../journal';
import { collectHandlers } from '../notYet';
import { createTeamConfigStore } from './config';
import { createTeamEngine } from './engine';
import { registerSyncIpc } from './index';
import { acceptedBlobPaths, createSyncService, safeJoin, type ServerTransport } from './service';
import { teamPinState } from '../teamPin';
import { TeamStatus, type Heads, type Op } from '@aio/schema';

/**
 * These tests run the real stack (identity, journal, merge, sync) on real folders: a test of two
 * copies makes 200 to 1,200 file system calls (about 50 to 80 files written and as many renames)
 * and waits on the disk for four fifths of its time. Alone that is 0.2 to 1 s a test (measured
 * 10 Oct 2026); it grows with whatever else uses the disk, and beside other test runs on the
 * same machine the 5 s default ran out in three sessions. No sleep, lock or retry is behind it.
 */
vi.setConfig({ testTimeout: 30_000 });

let base: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aio-sync-'));
});
/** Journal services a test made: their kept segments are closed after it. */
const journals: JournalService[] = [];
afterEach(async () => {
  await Promise.all(journals.splice(0).map((j) => j.closeAll()));
  // a test that failed half way may still be writing: its folder then takes a few tries to go,
  // and must not fail the next test with ENOTEMPTY or EBUSY
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

interface Issue {
  id: string;
  code: string;
  title: string;
  severity: number;
  updatedAt?: string;
}
const issue = (id: string, code: string, severity = 1): Issue => ({
  id,
  code,
  title: `Finding ${code}`,
  severity,
});

async function writeProject(dir: string, issues: Issue[]) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ name: 'Pipe rack review' }));
  await writeFile(join(dir, 'issues.json'), JSON.stringify({ schema: 'aio.issues/1', issues }));
}
const readIssues = async (dir: string) =>
  (JSON.parse(await readFile(join(dir, 'issues.json'), 'utf8')) as { issues: Issue[] }).issues;
const editIssue = async (dir: string, id: string, patch: Partial<Issue>) => {
  const issues = await readIssues(dir);
  await writeFile(
    join(dir, 'issues.json'),
    JSON.stringify({
      schema: 'aio.issues/1',
      issues: issues.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    }),
  );
};

/**
 * One "machine": its own userData, vault and identity, with a project open as `p`, and the real
 * M9 stack (M9 integration): T2's identity service, T1's journal service, T4's merge engine.
 */
async function machine(
  name: string,
  initials: string,
  root: string,
  opts: { pkg?: boolean; server?: ServerTransport } = {},
) {
  const userData = join(base, `user-${initials}`);
  await mkdir(userData, { recursive: true });
  await writeFile(
    join(userData, 'identity.json'),
    JSON.stringify({
      schema: 'aio.identity/1',
      actor: `a_${initials.toLowerCase().padEnd(26, 'a')}`,
      name,
      initials,
      createdAt: '2026-10-07T08:00:00.000Z',
    }),
  );
  const secrets = new Map<string, string>();
  const app = { name: 'test-app', version: '0.9.0' };
  const projectRoot = (id: string) => (id === 'p' && !opts.pkg ? root : undefined);
  const isPackage = () => opts.pkg ?? false;
  const config = createTeamConfigStore(join(userData, 'team', 'projects.json'));
  const cards: string[] = [];
  // eslint-disable-next-line prefer-const -- the journal signs with the identity made below
  let identity: IdentityService;
  const journal = createJournalService({
    userData,
    projects: { root: projectRoot, package: (id) => (isPackage() ? id : undefined) },
    identity: () => journalIdentity(identity, app)(),
    replicaOf: async (r) => (await config.get(r)).replicaId,
  });
  journals.push(journal);
  identity = createIdentityService({
    store: createIdentityStore(join(userData, 'identity.json'), { osUser: () => name }),
    keys: createDeviceKeys('svc', (service, account) => ({
      getPassword: () => secrets.get(`${service}/${account}`) ?? null,
      setPassword: (v: string) => void secrets.set(`${service}/${account}`, v),
    })),
    journal: teamJournal(() => journal),
    projectRoot,
    isPackage,
    chooseCardPath: (defaultName) => {
      const path = join(userData, defaultName);
      cards.push(path);
      return Promise.resolve(path);
    },
    app,
  });
  const device = devicePort(identity, app);
  const events: { event: string; payload: unknown }[] = [];
  const engine = createTeamEngine({
    journal,
    device,
    changed: (projectId, records) =>
      events.push({ event: 'journal:changed', payload: { projectId, records } }),
    notice: (projectId, notices) =>
      events.push({ event: 'sync:notice', payload: { projectId, notices } }),
  });
  let saveTo: string | null = null;
  const server = opts.server;
  const service = createSyncService({
    userData,
    projectRoot,
    isPackage,
    teamSettings: () => Promise.resolve(undefined),
    device,
    journal: engine.journal,
    merge: engine.merge,
    store: journal.store,
    cacheKey: (r) => projectCacheKey(r),
    shareAsOwner: (projectId) => identity.shareAsOwner(projectId),
    app,
    emit: (event: string, payload: unknown) => {
      events.push({ event, payload });
    },
    saveDialog: () => Promise.resolve(saveTo),
    ...(server ? { serverTransport: () => Promise.resolve(server) } : {}),
  });
  const ipc = collectHandlers((handle) => {
    registerSyncIpc({ handle, service, engine, projectRoot, isPackage });
  });
  /** This person's identity card (a file in their userData). */
  const card = async () => {
    const r = await identity.exportCard();
    if (!r.ok || !r.path) throw new Error('no card');
    return r.path;
  };
  return {
    ipc,
    root,
    userData,
    events,
    saveAs: (p: string | null) => (saveTo = p),
    device,
    identity,
    journal,
    card,
  };
}

/** An owner adds a person from their identity card as a reviewer (T2). */
async function addMember(
  owner: Awaited<ReturnType<typeof machine>>,
  person: Awaited<ReturnType<typeof machine>>,
) {
  const added = await owner.identity.add({
    projectId: 'p',
    card: await person.card(),
    role: 'reviewer',
    certify: true,
  });
  expect(added).toMatchObject({ ok: true });
}

describe('sync IPC', () => {
  it('registers the team, sync and exchange channels', async () => {
    const a = await machine('Rana Example', 'RE', join(base, 'a'));
    expect(a.ipc.channels()).toEqual([
      'exchange:export',
      'exchange:import',
      'exchange:peers',
      'exchange:plan',
      'exchange:preview',
      'exchange:reply',
      'sync:conflicts',
      'sync:now',
      'sync:quarantine',
      'sync:release',
      'sync:resolve',
      'team:hubProjects',
      'team:leave',
      'team:share',
      'team:status',
    ]);
    // a project that is not open has no conflicts and nothing quarantined
    expect(await a.ipc.call('sync:conflicts', { projectId: 'nope' })).toEqual({
      ok: true,
      conflicts: [],
    });
  });

  it('a project alone stays unshared: status off, nothing written to it', async () => {
    const dir = join(base, 'alone');
    await writeProject(dir, [issue('i1', 'F01')]);
    const a = await machine('Rana Example', 'RE', dir);
    expect(await a.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
      ok: true,
      status: { mode: 'off', pending: 0, conflicts: 0 },
    });
    await expect(readFile(join(dir, 'team.json'))).rejects.toThrow();
    // no replica, no device key, nothing in userData for a private project
    await expect(readFile(join(a.userData, 'team', 'projects.json'))).rejects.toThrow();
    await expect(readFile(join(a.userData, 'journal-cache'))).rejects.toThrow();
  });

  it('reading the conflicts and quarantine of a private project writes nothing to it', async () => {
    const dir = join(base, 'quiet');
    await writeProject(dir, [issue('i1', 'F01')]);
    const a = await machine('Rana Example', 'RE', dir);
    expect(await a.ipc.call('sync:conflicts', { projectId: 'p' })).toEqual({
      ok: true,
      conflicts: [],
    });
    expect(await a.ipc.call('sync:quarantine', { projectId: 'p' })).toEqual({
      ok: true,
      entries: [],
    });
    await expect(stat(join(dir, 'journal'))).rejects.toThrow();
  });

  it('refuses to share a read-only package', async () => {
    const a = await machine('Rana Example', 'RE', join(base, 'pkg'), { pkg: true });
    const r = await a.ipc.call('team:share', { projectId: 'p', mode: 'exchange' });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/read-only/) as unknown });
  });

  it('makes a project a team project for exchange files (team.json, a project.share op)', async () => {
    const dir = join(base, 'a');
    await writeProject(dir, [issue('i1', 'F01')]);
    const a = await machine('Rana Example', 'RE', dir);
    const r = await a.ipc.call('team:share', { projectId: 'p', mode: 'exchange' });
    expect(r).toMatchObject({ ok: true, status: { mode: 'exchange', name: 'Pipe rack review' } });
    const team = JSON.parse(await readFile(join(dir, 'team.json'), 'utf8')) as {
      teamProjectId: string;
    };
    expect(team.teamProjectId).toMatch(/^t_[a-z2-7]{26}$/);
  });

  it('sharing pins the genesis in team.json, signed by the owner device', async () => {
    const dir = join(base, 'a');
    await writeProject(dir, [issue('i1', 'F01')]);
    const a = await machine('Rana Example', 'RE', dir);
    await a.ipc.call('team:share', { projectId: 'p', mode: 'exchange' });
    const state = await teamPinState(dir);
    expect(state).toMatchObject({ status: 'signed' });
    const me = await a.device.me();
    const genesis = (await a.journal.store.ops(dir)).find(
      (o) => o.kind === 'member.add' && o.act === me.actor,
    );
    expect(state?.status === 'signed' && state.pin.op).toBe(genesis?.id);
  });
});

// Two full copies syncing through a folder: slow on a loaded Windows machine.
describe('hub folder sync between two copies', () => {
  async function pair() {
    const hub = join(base, 'hub');
    await mkdir(hub);
    const aDir = join(base, 'a');
    await writeProject(aDir, [issue('i1', 'F01'), issue('i2', 'F02')]);
    const a = await machine('Rana Example', 'RE', aDir);
    expect(
      await a.ipc.call('team:share', { projectId: 'p', mode: 'hub', hubPath: hub }),
    ).toMatchObject({ ok: true });
    // Omar gets a copy of the project folder (USB or the NAS) and joins through the hub
    const bDir = join(base, 'b');
    await cp(aDir, bDir, { recursive: true });
    const b = await machine('Omar Sample', 'OS', bDir);
    // Rana adds Omar from his identity card (T2), so his changes count on her copy
    await addMember(a, b);
    expect(await a.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true });
    expect(
      await b.ipc.call('team:share', { projectId: 'p', mode: 'hub', hubPath: hub }),
    ).toMatchObject({
      ok: true,
      status: { mode: 'hub' },
    });
    return { hub, a, b, aDir, bDir };
  }

  it('shows what did not land and retries a restored review file on a zero-pull sync', async () => {
    const { a, b, aDir, bDir } = await pair();
    const target = { rec: 'detection', id: 'a1', in: 'ai-run1.json' };
    const layer = { rec: 'manifest', id: 'dem', in: 'layers' };
    const path = join(bDir, 'detections', target.in);
    const original = await readFile(join(bDir, 'manifest.json'), 'utf8');
    await a.journal.append(aDir, [
      { kind: 'manifest.entry', target: layer, payload: { set: { name: 'Revised DEM' } } },
      { kind: 'detection.review', target, payload: { set: { status: 'accepted', severity: 3 } } },
    ]);
    expect(await a.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true });
    expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true, pulled: 2 });
    const statusOf = async (copy: typeof a) => {
      const result = await copy.ipc.call('team:status', { projectId: 'p' });
      if (!result.ok) throw new Error(result.error);
      return TeamStatus.parse(result.status);
    };
    const waiting = {
      pending: 0,
      conflicts: 0,
      quarantined: 0,
      mergeProblems: [expect.stringContaining('detections/ai-run1.json') as unknown],
      historyOnly: [layer],
    };
    expect(await statusOf(b)).toMatchObject(waiting);
    expect((await statusOf(a)).historyOnly ?? []).toEqual([]);
    expect((await statusOf(a)).mergeProblems ?? []).toEqual([]);
    expect(await readFile(join(bDir, 'manifest.json'), 'utf8')).toBe(original);
    await expect(stat(path)).rejects.toThrow();
    // An unrelated local edit invalidates the counts cache. Status must stay read-only.
    await editIssue(bDir, 'i1', { title: 'Local edit' });
    await b.journal.catchUp(bDir);
    expect(await statusOf(b)).toMatchObject({ ...waiting, pending: 1 });
    await mkdir(join(bDir, 'detections'));
    await writeFile(
      path,
      JSON.stringify({
        schema: 'aio.detections/1',
        source: 'ai',
        detections: [
          {
            id: 'a1',
            photo: 'p001',
            class: 'crack',
            bbox: [1, 1, 5, 5],
            status: 'draft',
            severity: 2,
          },
        ],
      }),
    );
    b.events.length = 0;
    expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true, pulled: 0 });
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
      detections: [{ id: 'a1', status: 'accepted', severity: 3 }],
    });
    expect((await readIssues(bDir))[0]?.title).toBe('Local edit');
    const after = await statusOf(b);
    expect(after.mergeProblems ?? []).toEqual([]);
    expect(after.historyOnly).toEqual([layer]);
    expect(b.events.some((e) => e.event === 'journal:changed')).toBe(true);
    // The baseline exception ends once the file is present. Later local edits still win.
    const reviewed = await readFile(path, 'utf8');
    await writeFile(path, reviewed.replace('accepted', 'rejected'));
    expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true, pushed: 1 });
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
      detections: [{ id: 'a1', status: 'rejected' }],
    });
  });

  it.each(['empty', 'other item', 'invalid JSON', 'invalid shape'])(
    'retries a missing review item after its producer file is supplied (%s)',
    async (initial) => {
      const { a, b, aDir, bDir } = await pair();
      const target = { rec: 'detection', id: 'a1', in: 'review.json' };
      const path = join(bDir, 'detections', target.in);
      const detection = (id: string, status = 'draft') => ({
        id,
        photo: 'p001',
        class: 'crack',
        bbox: [1, 1, 5, 5],
        status,
      });
      const pass = (...detections: ReturnType<typeof detection>[]) =>
        JSON.stringify({ schema: 'aio.detections/1', source: 'ai', detections });
      await mkdir(join(bDir, 'detections'));
      const before =
        initial === 'other item'
          ? pass(detection('b2'))
          : initial === 'invalid JSON'
            ? '{broken'
            : initial === 'invalid shape'
              ? '{"detections":[]}'
              : pass();
      await writeFile(path, before);
      await a.journal.append(aDir, [
        { kind: 'detection.review', target, payload: { set: { status: 'accepted', severity: 3 } } },
      ]);
      expect(await a.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true });
      expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({
        ok: true,
        pulled: 1,
      });
      expect(await b.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
        status: { mergeProblems: [expect.stringContaining(target.in) as unknown] },
      });
      await writeFile(path, pass(detection('a1'), detection('b2', 'rejected')));
      if (initial === 'other item') await b.journal.opened('p', bDir);
      expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({
        ok: true,
        pulled: 0,
      });
      expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
        detections: [
          { id: 'a1', status: 'accepted', severity: 3 },
          { id: 'b2', status: 'rejected' },
        ],
      });
      expect(await b.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
        status: { mergeProblems: [] },
      });
      const records = (await b.journal.store.ops(bDir)).filter((o) => o.target.rec === 'detection');
      expect(records.filter((o) => o.target.id === 'a1')).toHaveLength(1);
      if (initial === 'other item') {
        expect(records.filter((o) => o.target.id === 'b2').at(-1)?.payload).toMatchObject({
          set: { status: 'rejected' },
        });
      }
    },
  );

  it('retries a failed state write after the remote op is already in the journal', async () => {
    const { a, b, aDir, bDir } = await pair();
    await editIssue(aDir, 'i1', { severity: 4 });
    expect(await a.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true });
    // Force the atomic backup to fail after ingest, without corrupting the original.
    const blocked = join(bDir, 'issues.json.bak');
    await mkdir(blocked);
    expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: false });
    expect((await readIssues(bDir))[0]?.severity).toBe(1);
    expect((await b.journal.store.ops(bDir)).some((op) => op.kind === 'issue.patch')).toBe(true);
    await rename(blocked, join(bDir, 'unblocked'));
    expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true, pulled: 0 });
    expect((await readIssues(bDir))[0]?.severity).toBe(4);
  });

  it('A edits, A syncs, B syncs and has the edit', async () => {
    const { a, b, bDir, aDir } = await pair();
    await editIssue(aDir, 'i1', { severity: 4 });
    expect(await a.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true, pushed: 1 });
    expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({
      ok: true,
      pulled: 1,
      conflicts: 0,
    });
    expect((await readIssues(bDir)).find((i) => i.id === 'i1')?.severity).toBe(4);
    expect(b.events.some((e) => e.event === 'journal:changed')).toBe(true);
    expect(await b.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
      status: { mode: 'hub', pending: 0, reachable: true },
    });
  });

  it('an edit made while the hub is unreachable stays local and syncs when it is back', async () => {
    const { hub, a, b, aDir, bDir } = await pair();
    await rename(hub, `${hub}-away`);
    await editIssue(aDir, 'i2', { title: 'Corroded flange' });
    const offline = await a.ipc.call('sync:now', { projectId: 'p' });
    expect(offline).toMatchObject({
      ok: false,
      error: expect.stringMatching(/cannot be reached/) as unknown,
    });
    expect(await a.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
      status: { reachable: false, pending: 1 },
    });
    expect((await readIssues(aDir)).find((i) => i.id === 'i2')?.title).toBe('Corroded flange');
    await rename(`${hub}-away`, hub);
    expect(await a.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: true, pushed: 1 });
    await b.ipc.call('sync:now', { projectId: 'p' });
    expect((await readIssues(bDir)).find((i) => i.id === 'i2')?.title).toBe('Corroded flange');
  });

  it('concurrent edits of one field give a conflict in both copies; other fields merge', async () => {
    const { a, b, aDir, bDir } = await pair();
    // both edits also move updatedAt: bookkeeping, never a conflict of its own
    await editIssue(aDir, 'i1', { severity: 3, updatedAt: '2026-10-07T09:00:00.000Z' });
    await editIssue(bDir, 'i1', {
      severity: 4,
      title: 'Omar title',
      updatedAt: '2026-10-07T09:01:00.000Z',
    });
    await a.ipc.call('sync:now', { projectId: 'p' });
    expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({
      ok: true,
      conflicts: 1,
    });
    expect(await a.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({
      ok: true,
      conflicts: 1,
    });
    const left = (await readIssues(aDir)).find((i) => i.id === 'i1');
    const right = (await readIssues(bDir)).find((i) => i.id === 'i1');
    expect(left).toEqual(right);
    expect(left?.title).toBe('Omar title');
    for (const m of [a, b]) {
      expect(await m.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
        status: { conflicts: 1 },
      });
    }
  });

  it('Keep mine resolves a conflict on both copies after the next sync', async () => {
    const { a, b, aDir, bDir } = await pair();
    await editIssue(aDir, 'i1', { severity: 3 });
    await editIssue(bDir, 'i1', { severity: 4 });
    await a.ipc.call('sync:now', { projectId: 'p' });
    await b.ipc.call('sync:now', { projectId: 'p' });
    await a.ipc.call('sync:now', { projectId: 'p' });
    const listed = await a.ipc.call('sync:conflicts', { projectId: 'p' });
    if (!listed.ok) throw new Error(listed.error);
    expect(listed.conflicts.map((c) => c.field)).toEqual(['severity']);
    const c = listed.conflicts[0];
    if (!c) return;
    expect(
      await a.ipc.call('sync:resolve', { projectId: 'p', conflict: c.id, choice: 'ours' }),
    ).toEqual({
      ok: true,
    });
    await a.ipc.call('sync:now', { projectId: 'p' });
    await b.ipc.call('sync:now', { projectId: 'p' });
    expect((await readIssues(aDir)).find((i) => i.id === 'i1')?.severity).toBe(3);
    expect((await readIssues(bDir)).find((i) => i.id === 'i1')?.severity).toBe(3);
    for (const m of [a, b]) {
      expect(await m.ipc.call('sync:conflicts', { projectId: 'p' })).toEqual({
        ok: true,
        conflicts: [],
      });
    }
  });

  it('Verify accepts the chains imported from the other copy', async () => {
    const { a, b, aDir, bDir } = await pair();
    await editIssue(aDir, 'i1', { severity: 4 });
    await editIssue(bDir, 'i2', { severity: 3 });
    await a.ipc.call('sync:now', { projectId: 'p' });
    await b.ipc.call('sync:now', { projectId: 'p' });
    await a.ipc.call('sync:now', { projectId: 'p' });
    for (const m of [a, b]) {
      const v = await m.journal.verify('p');
      if (!v.ok) throw new Error(v.error);
      expect(v.report.problems).toEqual([]);
      expect(v.report.ok).toBe(true);
      expect(v.report.chains.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('a copy without team.json lists the hub projects and joins one', async () => {
    const hub = join(base, 'hub');
    await mkdir(hub);
    const aDir = join(base, 'a');
    await writeProject(aDir, [issue('i1', 'F01')]);
    const bDir = join(base, 'b');
    await cp(aDir, bDir, { recursive: true });
    const a = await machine('Rana Example', 'RE', aDir);
    await a.ipc.call('team:share', { projectId: 'p', mode: 'hub', hubPath: hub });
    const b = await machine('Omar Sample', 'OS', bDir);
    const listed = await b.ipc.call('team:hubProjects', { hubPath: hub });
    if (!listed.ok) throw new Error(listed.error);
    expect(listed.projects.map((p) => p.name)).toEqual(['Pipe rack review']);
    const joined = await b.ipc.call('team:share', {
      projectId: 'p',
      mode: 'hub',
      hubPath: hub,
      teamProjectId: listed.projects[0]?.teamProjectId ?? '',
    });
    expect(joined).toMatchObject({ ok: true, status: { mode: 'hub', name: 'Pipe rack review' } });
    const team = JSON.parse(await readFile(join(bDir, 'team.json'), 'utf8')) as {
      teamProjectId: string;
    };
    expect(team.teamProjectId).toBe(listed.projects[0]?.teamProjectId);
  });

  it('leaving stops syncing this copy and keeps the data', async () => {
    const { b, bDir } = await pair();
    expect(await b.ipc.call('team:leave', { projectId: 'p' })).toEqual({ ok: true });
    expect(await b.ipc.call('sync:now', { projectId: 'p' })).toMatchObject({ ok: false });
    expect(await readIssues(bDir)).toHaveLength(2);
  });
});

/** A team server that holds a project only once a push carries its `project.share` (as T7's). */
function fakeServer() {
  const ops: Op[] = [];
  const missing = () =>
    Object.assign(new Error('This server holds no such project.'), { code: 'not-found' });
  const held = () => ops.some((o) => o.kind === 'project.share');
  const transport: ServerTransport = {
    heads() {
      if (!held()) return Promise.reject(missing());
      const heads: Heads = {};
      for (const o of ops) {
        if ((heads[o.chain]?.seq ?? 0) < o.seq) heads[o.chain] = { seq: o.seq, id: o.id };
      }
      return Promise.resolve(heads);
    },
    pullOps(since) {
      if (!held()) return Promise.reject(missing());
      const ops_ = ops.filter((o) => o.seq > (since[o.chain]?.seq ?? 0));
      return Promise.resolve({ ops: ops_, cursor: null, more: false });
    },
    pushOps(pushed) {
      if (!held() && !pushed.some((o) => o.kind === 'project.share')) {
        return Promise.reject(missing());
      }
      const fresh = pushed.filter((o) => !ops.some((x) => x.id === o.id));
      ops.push(...fresh);
      return Promise.resolve({
        accepted: fresh.map((o) => o.id),
        duplicates: [],
        refused: [],
        receipts: [],
      });
    },
    members: () => Promise.resolve([]),
  };
  return { ops, transport };
}

describe('team server sync', () => {
  it('shares a new project to a server that does not hold it yet: the first push creates it', async () => {
    const server = fakeServer();
    const root = join(base, 'a');
    await writeProject(root, [issue('i1', 'F01')]);
    const a = await machine('Rana Example', 'RE', root, { server: server.transport });
    const shared = await a.ipc.call('team:share', {
      projectId: 'p',
      mode: 'server',
      serverId: 's_test',
    });
    expect(shared).toMatchObject({ ok: true, status: { mode: 'server' } });
    expect(server.ops.map((o) => o.kind)).toContain('project.share');
    expect(server.ops.map((o) => o.kind)).toContain('member.add');
    const again = await a.ipc.call('sync:now', { projectId: 'p' });
    expect(again).toMatchObject({ ok: true, pulled: 0, pushed: 0 });
  });
});

describe('roles across copies', () => {
  it("a non-member's edits are quarantined at the owner, who can apply them anyway", async () => {
    const hub = join(base, 'hub');
    await mkdir(hub);
    const aDir = join(base, 'a');
    await writeProject(aDir, [issue('i1', 'F01')]);
    const a = await machine('Rana Example', 'RE', aDir);
    await a.ipc.call('team:share', { projectId: 'p', mode: 'hub', hubPath: hub });
    const bDir = join(base, 'b');
    await cp(aDir, bDir, { recursive: true });
    const b = await machine('Omar Sample', 'OS', bDir);
    await b.ipc.call('team:share', { projectId: 'p', mode: 'hub', hubPath: hub });
    await editIssue(bDir, 'i1', { severity: 5 });
    await b.ipc.call('sync:now', { projectId: 'p' });
    await a.ipc.call('sync:now', { projectId: 'p' });
    expect((await readIssues(aDir))[0]?.severity).toBe(1);
    const q = await a.ipc.call('sync:quarantine', { projectId: 'p' });
    if (!q.ok) throw new Error(q.error);
    expect(q.entries.map((e) => e.reason)).toContain('non-member');
    const held = q.entries.find((e) => e.kind === 'issue.patch');
    if (!held) throw new Error('nothing held');
    expect(await a.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
      status: { quarantined: q.entries.length },
    });
    expect(await a.ipc.call('sync:release', { projectId: 'p', op: held.op })).toEqual({ ok: true });
    expect((await readIssues(aDir))[0]?.severity).toBe(5);
  });
});

describe('exchange files between two copies', () => {
  async function pair() {
    const aDir = join(base, 'a');
    await writeProject(aDir, [issue('i1', 'F01')]);
    const a = await machine('Rana Example', 'RE', aDir);
    await a.ipc.call('team:share', { projectId: 'p', mode: 'exchange' });
    const bDir = join(base, 'b');
    await cp(aDir, bDir, { recursive: true });
    const b = await machine('Omar Sample', 'OS', bDir);
    await addMember(a, b);
    return { a, b, aDir, bDir };
  }

  it('retries missing reviews on reimport without counting duplicate ops or losing later edits', async () => {
    const { a, b, aDir, bDir } = await pair();
    const target = { rec: 'detection', id: 'a1', in: 'review.json' };
    await a.journal.append(aDir, [
      { kind: 'detection.review', target, payload: { set: { status: 'accepted' } } },
    ]);
    const path = join(base, 'review.aiosync');
    a.saveAs(path);
    expect(
      await a.ipc.call('exchange:export', { jobId: 'out', projectId: 'p', kind: 'patch' }),
    ).toMatchObject({ ok: true });
    const apply = (jobId: string) => b.ipc.call('exchange:import', { jobId, projectId: 'p', path });
    expect(await apply('first')).toMatchObject({ ok: true });
    expect(await b.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
      status: {
        mode: 'exchange',
        mergeProblems: [expect.stringContaining('review.json') as unknown],
      },
    });
    const sidecar = join(bDir, 'detections', target.in);
    await mkdir(join(bDir, 'detections'));
    await writeFile(
      sidecar,
      JSON.stringify({
        schema: 'aio.detections/1',
        source: 'ai',
        detections: [
          { id: 'a1', photo: 'p001', class: 'crack', bbox: [1, 1, 5, 5], status: 'draft' },
        ],
      }),
    );
    await b.journal.opened('p', bDir);
    // A separate, real edit after the file arrived still goes into the local journal.
    const supplied = await readFile(sidecar, 'utf8');
    await writeFile(sidecar, supplied.replace('crack', 'corrosion'));
    expect(await apply('retry')).toMatchObject({ ok: true, applied: 0 });
    expect(JSON.parse(await readFile(sidecar, 'utf8'))).toMatchObject({
      detections: [{ id: 'a1', class: 'corrosion', status: 'accepted' }],
    });
    expect(await b.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
      status: { mergeProblems: [] },
    });
  });

  it('A exports a patch, B previews and applies it; a second import says already applied', async () => {
    const { a, b, aDir, bDir } = await pair();
    await editIssue(aDir, 'i1', { severity: 5 });
    const file = join(base, 'for-omar.aiosync');
    a.saveAs(file);
    const plan = await a.ipc.call('exchange:plan', { projectId: 'p', kind: 'patch' });
    expect(plan).toMatchObject({ ok: true });
    const out = await a.ipc.call('exchange:export', { jobId: 'j1', projectId: 'p', kind: 'patch' });
    expect(out).toMatchObject({ ok: true, path: file });
    const preview = await b.ipc.call('exchange:preview', { projectId: 'p', path: file });
    expect(preview).toMatchObject({
      ok: true,
      preview: { signature: 'valid', sender: { name: 'Rana Example' }, alreadyApplied: false },
    });
    if (!preview.ok) throw new Error('no preview');
    expect(preview.preview.byKind['issue.patch']).toBe(1);
    const imported = await b.ipc.call('exchange:import', {
      jobId: 'j2',
      projectId: 'p',
      path: file,
    });
    expect(imported).toMatchObject({ ok: true, held: 0, conflicts: 0 });
    expect((await readIssues(bDir))[0]?.severity).toBe(5);
    expect(await b.ipc.call('exchange:preview', { projectId: 'p', path: file })).toMatchObject({
      ok: true,
      preview: { alreadyApplied: true, newOps: 0 },
    });
    expect(
      await b.ipc.call('exchange:import', { jobId: 'j3', projectId: 'p', path: file }),
    ).toMatchObject({
      ok: true,
      applied: 0,
    });
  });

  it('a patch for a peer carries only what that peer has not been sent', async () => {
    const { a, b, aDir } = await pair();
    const peer = (await b.device.signer())?.device ?? '';
    await editIssue(aDir, 'i1', { severity: 2 });
    a.saveAs(join(base, 'one.aiosync'));
    await a.ipc.call('exchange:export', { jobId: 'j', projectId: 'p', kind: 'patch', peer });
    await editIssue(aDir, 'i1', { severity: 3 });
    expect(
      await a.ipc.call('exchange:plan', { projectId: 'p', kind: 'patch', peer }),
    ).toMatchObject({ ops: 1 });
  });

  it('an encrypted file asks for its passphrase and opens with it', async () => {
    const { a, b, aDir } = await pair();
    await editIssue(aDir, 'i1', { severity: 2 });
    const file = join(base, 'locked.aiosync');
    a.saveAs(file);
    await a.ipc.call('exchange:export', {
      jobId: 'j',
      projectId: 'p',
      kind: 'patch',
      passphrase: 'long enough phrase',
    });
    expect(await b.ipc.call('exchange:preview', { projectId: 'p', path: file })).toMatchObject({
      ok: false,
      needsPassphrase: true,
    });
    expect(
      await b.ipc.call('exchange:preview', {
        projectId: 'p',
        path: file,
        passphrase: 'long enough phrase',
      }),
    ).toMatchObject({ ok: true, preview: { header: { encrypted: true } } });
  });

  it('refuses a file for another team project', async () => {
    const { a, aDir } = await pair();
    const otherDir = join(base, 'other');
    await writeProject(otherDir, [issue('x', 'F09')]);
    const other = await machine('Lina Test', 'LT', otherDir);
    await other.ipc.call('team:share', { projectId: 'p', mode: 'exchange' });
    await editIssue(otherDir, 'x', { severity: 2 });
    const file = join(base, 'other.aiosync');
    other.saveAs(file);
    await other.ipc.call('exchange:export', { jobId: 'j', projectId: 'p', kind: 'patch' });
    expect(aDir).toBeTruthy();
    expect(await a.ipc.call('exchange:preview', { projectId: 'p', path: file })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/another team project/) as unknown,
    });
  });

  it('a copy without team.json joins the team project by importing a file', async () => {
    const aDir = join(base, 'a');
    await writeProject(aDir, [issue('i1', 'F01')]);
    const bDir = join(base, 'b');
    await cp(aDir, bDir, { recursive: true });
    const a = await machine('Rana Example', 'RE', aDir);
    await a.ipc.call('team:share', { projectId: 'p', mode: 'exchange' });
    await editIssue(aDir, 'i1', { severity: 4 });
    const file = join(base, 'join.aiosync');
    a.saveAs(file);
    await a.ipc.call('exchange:export', { jobId: 'j', projectId: 'p', kind: 'bundle' });
    const b = await machine('Omar Sample', 'OS', bDir);
    const preview = await b.ipc.call('exchange:preview', { projectId: 'p', path: file });
    expect(preview.ok && preview.preview.problems.join(' ')).toMatch(
      /part of the team project "Pipe rack review"/,
    );
    await b.ipc.call('exchange:import', { jobId: 'j', projectId: 'p', path: file });
    expect(await b.ipc.call('team:status', { projectId: 'p' })).toMatchObject({
      status: { mode: 'exchange', name: 'Pipe rack review' },
    });
  });
});

describe('exchange files from outside the team (security review)', () => {
  it('refuses a file from someone who is not a member before writing anything', async () => {
    const aDir = join(base, 'a');
    await writeProject(aDir, [issue('i1', 'F01')]);
    const a = await machine('Rana Example', 'RE', aDir);
    await a.ipc.call('team:share', { projectId: 'p', mode: 'exchange' });
    // Mallory has a copy of the shared folder (team.json included) but was never added
    const mDir = join(base, 'm');
    await cp(aDir, mDir, { recursive: true });
    const m = await machine('Mallory Example', 'ME', mDir);
    await editIssue(mDir, 'i1', { severity: 5 });
    const file = join(base, 'mallory.aiosync');
    m.saveAs(file);
    expect(
      await m.ipc.call('exchange:export', { jobId: 'j', projectId: 'p', kind: 'bundle' }),
    ).toMatchObject({ ok: true });
    const teamBefore = await readFile(join(aDir, 'team.json'), 'utf8');
    const devicesBefore = (await a.journal.store.devices(aDir)).map((r) => r.id).sort();
    const r = await a.ipc.call('exchange:import', { jobId: 'j', projectId: 'p', path: file });
    expect(r).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Mallory Example is not a member/) as unknown,
    });
    expect(await readFile(join(aDir, 'team.json'), 'utf8')).toBe(teamBefore);
    expect((await a.journal.store.devices(aDir)).map((d) => d.id).sort()).toEqual(devicesBefore);
    expect((await readIssues(aDir)).find((i) => i.id === 'i1')?.severity).toBe(1);
  });

  it('places only files that an accepted op names', () => {
    const op = (id: string, sha: string, path: string) =>
      ({ id, kind: 'blob.add', payload: { sha256: sha, path } }) as unknown as Op;
    const ops = [op('a', 'a'.repeat(64), 'photos/a.jpg'), op('b', 'b'.repeat(64), 'photos/b.jpg')];
    const verdicts = new Map([
      ['a', { ok: true as const }],
      ['b', { ok: false as const, code: 'not-member' as const, reason: 'x' }],
    ]);
    expect([...acceptedBlobPaths(ops, { verdicts }).values()]).toEqual(['photos/a.jpg']);
  });
});

describe('bundle file paths', () => {
  it('keeps blob paths inside the project', () => {
    const root = join(base, 'p');
    expect(safeJoin(root, 'photos/a.jpg')).toBe(join(root, 'photos', 'a.jpg'));
    for (const bad of [
      '../x',
      'photos/../../x',
      '/etc/passwd',
      'C:/Windows/x',
      '',
      'a' + String.fromCharCode(0) + 'b',
    ]) {
      expect(safeJoin(root, bad)).toBeNull();
    }
  });
});
