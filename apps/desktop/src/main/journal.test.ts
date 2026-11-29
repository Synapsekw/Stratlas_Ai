import { generateKeyPairSync } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signerFromKey, verifyJournal } from '@aio/journal';
import {
  AntennaDeletionsFile,
  emptyCleanup,
  emptyRemovalPlan,
  type AntennasFile,
  type Issue,
  type IpcChannel,
  type IpcResponse,
  type JobRecord,
} from '@aio/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { auditCsv, createAuditExport } from './exports/audit';
import { writeJsonAtomic } from './fsutil';
import { validated, type Handler } from './ipc';
import {
  createJournalService,
  readJournalFiles,
  registerJournalIpc,
  type JournalIdentity,
  type JournalService,
} from './journal';
import { collectHandlers } from './notYet';
import { viewsRecord } from './reportViews';
import { deleteAntennas, readAntennas, writeAntennas } from './telecom';

const signer = signerFromKey(generateKeyPairSync('ed25519').privateKey);
const identity: JournalIdentity = {
  actor: `a_${'r'.repeat(26)}`,
  name: 'Rana Example',
  initials: 'RE',
  device: { id: signer.device, publicKey: signer.publicKey },
  signer,
  app: { name: 'test-app', version: '0.9.0' },
};

const dirs: string[] = [];
/** Every service a test made: their kept segments are closed after it (no handle left to GC). */
const journals: JournalService[] = [];
afterEach(async () => {
  await Promise.all(journals.splice(0).map((j) => j.closeAll()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tmp(name: string) {
  const d = mkdtempSync(join(tmpdir(), `aio-journal-${name}-`));
  dirs.push(d);
  return d;
}

const f01: Issue = {
  id: 'i_f01',
  code: 'F01',
  classId: 'corrosion',
  severityModelId: 'sev-5',
  severity: 3,
  status: 'draft',
  title: 'Corrosion on flange',
  note: '',
  author: 'Rana Example',
  createdAt: '2026-10-01T06:00:00.000Z',
  updatedAt: '2026-10-01T06:00:00.000Z',
  sightings: [{ on: 'mesh', layer: 'site-mesh', geom: { type: 'spoint', p: [1, 2, 3] } }],
  source: 'human',
} as Issue;

function setup(opts: { afterAppend?: (rel: string) => void; userData?: string } = {}) {
  const root = tmp('project');
  const userData = opts.userData ?? tmp('userdata');
  writeFileSync(
    join(root, 'issues.json'),
    JSON.stringify({ schema: 'aio.issues/1', issues: [f01] }),
  );
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify({ schema: 'aio.project/1', layers: [] }),
  );
  return { root, userData };
}

function service(
  root: string,
  userData: string,
  extra: {
    afterAppend?: (rel: string) => void;
    replicaOf?: (root: string) => Promise<string>;
    identity?: () => Promise<JournalIdentity>;
  } = {},
) {
  const changed: unknown[] = [];
  const pkg = new Set<string>();
  const journal = createJournalService({
    userData,
    projects: { root: (id) => (id === 'p' ? root : undefined), package: (id) => pkg.has(id) },
    identity: extra.identity ?? (() => Promise.resolve(identity)),
    emitChanged: (e) => changed.push(e),
    now: () => Date.UTC(2026, 9, 7, 9, 0, 0),
    ...(extra.afterAppend ? { afterAppend: extra.afterAppend } : {}),
    ...(extra.replicaOf ? { replicaOf: extra.replicaOf } : {}),
  });
  journals.push(journal);
  const writeIssues = journal.wrap('project:writeIssues', async ({ issues }) => {
    await writeJsonAtomic(
      join(root, 'issues.json'),
      { schema: 'aio.issues/1', issues },
      { backup: true },
    );
    return { ok: true };
  });
  /** `project:open` as main wraps it: it answers before the journal's open check. */
  const openNow = journal.wrap('project:open', () =>
    Promise.resolve({
      ok: true as const,
      id: 'p',
      root,
      manifest: {} as never,
      issues: [],
    }),
  );
  /** Open, then wait for the open check (recovery, outside edits). */
  const open = async (req: { path: string }) => {
    const r = await openNow(req);
    await journal.flush(root);
    return r;
  };
  return { journal, changed, writeIssues, open, openNow, pkg };
}

/** A promise released by the test. */
function held<T>() {
  let release!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    release = r;
  });
  return { promise, release };
}

const issuesOnDisk = (root: string) =>
  (JSON.parse(readFileSync(join(root, 'issues.json'), 'utf8')) as { issues: Issue[] }).issues;

describe('journal IPC', () => {
  it('registers the history, verify, redact and audit export channels', () => {
    const { root, userData } = setup();
    const { journal } = service(root, userData);
    const ipc = collectHandlers((handle) => {
      registerJournalIpc({
        handle,
        journal,
        exportAudit: () => Promise.resolve({ ok: true, path: null, count: 0 }),
      });
    });
    expect(ipc.channels()).toEqual([
      'audit:export',
      'journal:history',
      'journal:redact',
      'journal:verify',
    ]);
  });
});

describe('journal service', () => {
  it('records three labelled edits of F01 with before and after, signed and intact', async () => {
    const { root, userData } = setup();
    const { journal, writeIssues, open } = service(root, userData);
    await open({ path: root });
    const steps: [Partial<Issue>, string][] = [
      [{ severity: 4 }, 'F01 severity 3 to 4'],
      [{ note: 'Pitting near the weld' }, 'Edit F01'],
      [{ status: 'reviewed' }, 'F01 to reviewed'],
    ];
    let cur = f01;
    for (const [patch, label] of steps) {
      cur = { ...cur, ...patch };
      expect(
        await writeIssues({ projectId: 'p', issues: [cur], commands: [{ label, ids: ['i_f01'] }] }),
      ).toEqual({ ok: true });
    }
    expect(issuesOnDisk(root)[0]?.status).toBe('reviewed');
    const h = await journal.history({
      projectId: 'p',
      filter: { target: { rec: 'issue', id: 'i_f01' } },
    });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries.map((e) => e.label)).toEqual([
      'F01 to reviewed',
      'Edit F01',
      'F01 severity 3 to 4',
    ]);
    expect(h.entries[2]).toMatchObject({
      how: 'hand',
      state: 'ok',
      actor: { id: identity.actor, name: 'Rana Example', initials: 'RE' },
      changes: [{ field: 'severity', before: 3, after: 4 }],
    });
    expect(h.entries[0]?.changes).toEqual([
      { field: 'status', before: 'draft', after: 'reviewed' },
    ]);
    const v = await journal.verify('p');
    if (!v.ok) throw new Error(v.error);
    expect(v.report.problems).toEqual([]);
    expect(v.report.counts.signed).toBe(3);
  });

  it('marks the ops the merge engine holds in quarantine, in a shared folder only', async () => {
    const { root, userData } = setup();
    const { journal, writeIssues, open } = service(root, userData);
    await open({ path: root });
    await writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 4 }] });
    const held = new Set<string>();
    const asked: string[] = [];
    journal.setQuarantined((r) => {
      asked.push(r);
      return Promise.resolve(held);
    });
    const first = await journal.history({ projectId: 'p' });
    if (!first.ok) throw new Error(first.error);
    const op = first.entries[0]?.op ?? '';
    expect(first.entries[0]?.state).toBe('ok');
    // a private folder never asks the engine
    expect(asked).toEqual([]);

    writeFileSync(join(root, 'team.json'), JSON.stringify({ schema: 'aio.team/1' }));
    held.add(op);
    await writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 5 }] });
    const shared = await journal.history({ projectId: 'p' });
    if (!shared.ok) throw new Error(shared.error);
    expect(shared.entries.find((e) => e.op === op)?.state).toBe('quarantined');
    expect(shared.entries[0]?.state).toBe('ok');
    expect(asked).toEqual([root]);
  });

  it('keeps the history after a restart, and an agent edit says so', async () => {
    const { root, userData } = setup();
    const first = service(root, userData);
    await first.open({ path: root });
    await first.writeIssues({
      projectId: 'p',
      issues: [{ ...f01, title: 'Corrosion on the flange' }],
      commands: [
        { label: 'Edit F01', ids: ['i_f01'], via: { agent: { conversation: 'c1', callId: 't1' } } },
      ],
    });
    const second = service(root, userData);
    await second.open({ path: root });
    await second.writeIssues({ projectId: 'p', issues: [{ ...f01, title: 'Flange' }] });
    const h = await second.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries.map((e) => e.how)).toEqual(['hand', 'agent']);
    expect(h.entries[1]?.changes).toEqual([
      { field: 'title', before: 'Corrosion on flange', after: 'Corrosion on the flange' },
    ]);
    // one chain: the replica id is kept per folder in userData
    expect(readdirSync(join(root, 'journal', 'ops'))).toHaveLength(1);
  });

  it('finishes a write that crashed between the op and the state write', async () => {
    const { root, userData } = setup();
    const crashing = service(root, userData, {
      afterAppend: () => {
        throw new Error('power cut');
      },
    });
    await crashing.open({ path: root });
    await expect(
      crashing.writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 5 }] }),
    ).rejects.toThrow('power cut');
    expect(issuesOnDisk(root)[0]?.severity).toBe(3);

    const restarted = service(root, userData);
    await restarted.open({ path: root });
    expect(issuesOnDisk(root)[0]?.severity).toBe(5);
    const h = await restarted.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries).toHaveLength(1);
    expect(h.entries[0]).toMatchObject({ kind: 'issue.patch', how: 'hand' });
  });

  it('records an edit made outside the app on the next open', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    writeFileSync(
      join(root, 'issues.json'),
      JSON.stringify({ schema: 'aio.issues/1', issues: [{ ...f01, severity: 1 }] }),
    );
    await s.open({ path: root });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries).toEqual([
      expect.objectContaining({
        how: 'external',
        via: { external: { found: 'open' } },
        changes: [{ field: 'severity', before: 3, after: 1 }],
      }),
    ]);
    expect(s.changed).toEqual([{ projectId: 'p', records: [{ rec: 'issue', id: 'i_f01' }] }]);
  });

  it('undoes the ops of a write the handler refused', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    const refusing = s.journal.wrap('project:writeIssues', () =>
      Promise.resolve({ ok: false, error: 'Severity model missing' }),
    );
    expect(await refusing({ projectId: 'p', issues: [{ ...f01, severity: 9 }] })).toEqual({
      ok: false,
      error: 'Severity model missing',
    });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries.map((e) => [e.label, e.changes?.[0]?.after])).toEqual([
      ['Not saved, change undone', 3],
      [undefined, 9],
    ]);
  });

  it('attributes what a pipeline job changed to the pipeline', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    const job = {
      id: 'job-1',
      pipeline: 'inspection.run',
      project: root,
      params: {},
      status: 'running',
      progress: 0,
      steps: [],
      artifacts: [],
      createdAt: '2026-10-07T09:00:00.000Z',
      updatedAt: '2026-10-07T09:00:00.000Z',
      packVersion: '0.9.0',
    } as JobRecord;
    const start = s.journal.wrap('jobs:start', () => Promise.resolve({ ok: true as const, job }));
    await start({ pipeline: 'inspection.run', project: root, params: {} });
    mkdirSync(join(root, 'detections'), { recursive: true });
    writeFileSync(
      join(root, 'issues.json'),
      JSON.stringify({
        schema: 'aio.issues/1',
        issues: [{ ...f01, note: 'Found by the pipeline' }],
      }),
    );
    await s.journal.jobEvent({ type: 'update', job: { ...job, status: 'done' } });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries[0]).toMatchObject({
      how: 'pipeline',
      via: { pipeline: { name: 'inspection.run', jobId: 'job-1', packVersion: '0.9.0' } },
    });
  });

  it('records the in-app change comparison as its run, so a review after it is not outside', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    const set = {
      schema: 'aio.change/1',
      id: 'c1-c2',
      items: [{ id: 'it1', kind: 'vector', verdict: 'added' }],
    };
    const compute = s.journal.wrap('change:compute', () => {
      mkdirSync(join(root, 'change'), { recursive: true });
      writeFileSync(join(root, 'change', 'c1-c2.json'), JSON.stringify(set));
      return Promise.resolve({ ok: true as const, ids: ['c1-c2'] });
    });
    await compute({ jobId: 'cmp-1', projectId: 'p', from: 'c1', to: 'c2', kinds: ['vector'] });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries.length).toBeGreaterThan(0);
    expect(h.entries.every((e) => e.how === 'pipeline')).toBe(true);
    expect(s.changed).toEqual([]);
  });

  it('switches off for a private project with the switch recorded, never for a team project', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    expect(await s.journal.setJournal('p', false, 'Scratch copy')).toEqual({ ok: true });
    await s.writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 2 }] });
    let h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.off).toBe(true);
    expect(h.entries.map((e) => e.kind)).toEqual(['journal.off']);
    await s.journal.setJournal('p', true);
    h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries.map((e) => e.kind)).toEqual(['journal.on', 'journal.off']);
    writeFileSync(join(root, 'team.json'), JSON.stringify({ schema: 'aio.team/1' }));
    expect((await s.journal.setJournal('p', false)).ok).toBe(false);
  });

  it('redacts a payload and the history still verifies', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    await s.writeIssues({ projectId: 'p', issues: [{ ...f01, note: 'Call Rana on 555 0100' }] });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    const op = h.entries[0]?.op ?? '';
    expect(await s.journal.redact({ projectId: 'p', op, reason: 'Personal data' })).toEqual({
      ok: true,
    });
    const files = await readJournalFiles(root);
    expect([...files.values()].join('')).not.toContain('555 0100');
    const r = verifyJournal(files, { now: new Date(Date.UTC(2026, 9, 7, 9, 0, 0)) });
    expect(r.problems).toEqual([]);
    expect(r.counts.redacted).toBe(1);
    const after = await s.journal.history({ projectId: 'p' });
    if (!after.ok) throw new Error(after.error);
    expect(after.entries.find((e) => e.op === op)?.redacted?.by).toBe(identity.actor);
  });

  describe('M10 tilesets, ground control and runs', () => {
    const tilesFile = (names: string[]) => ({
      schema: 'aio.tilesets/1',
      entries: names.map((n) => ({
        id: n,
        name: n,
        kind: 'imported',
        src: `tiles/${n}/tileset.json`,
      })),
    });
    const put = (root: string, rel: string, v: unknown) => {
      mkdirSync(join(root, ...rel.split('/').slice(0, -1)), { recursive: true });
      writeFileSync(join(root, ...rel.split('/')), JSON.stringify(v));
    };
    const hist = async (s: ReturnType<typeof service>) => {
      const h = await s.journal.history({ projectId: 'p' });
      if (!h.ok) throw new Error(h.error);
      return h.entries;
    };
    const pipelineOf = (via: unknown) =>
      (via as { pipeline?: { name?: string } } | undefined)?.pipeline?.name;
    const jobOf = (pipeline: string, root: string) =>
      ({
        id: 'job-m10',
        pipeline,
        project: root,
        params: {},
        status: 'running',
        progress: 0,
        steps: [],
        artifacts: [],
        createdAt: '2026-10-07T09:00:00.000Z',
        updatedAt: '2026-10-07T09:00:00.000Z',
        packVersion: '0.9.0',
      }) as JobRecord;

    it('records a tilesets:write as one labelled op before the write, shown as by hand', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const write = s.journal.wrap('tilesets:write', ({ file }) => {
        writeFileSync(join(root, 'tilesets.json'), JSON.stringify(file));
        return { ok: true as const };
      });
      const file = tilesFile(['a']) as never;
      expect(await write({ projectId: 'p', file })).toEqual({ ok: true });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({
        kind: 'record.external',
        label: '3D Tiles list edited',
      });
      // a labelled in-app record.external write shows as by hand
      expect(e[0]?.how).toBe('hand');
      expect(e[0]?.via).toBeUndefined();
    });

    it('journals telecom:writeAntennas against telecom/antennas.json', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const write = s.journal.wrap('telecom:writeAntennas', ({ file }) => {
        put(root, 'telecom/antennas.json', file);
        return { ok: true as const };
      });
      const file = { schema: 'aio.antennas/1', units: [] } as never;
      expect(await write({ projectId: 'p', file })).toEqual({ ok: true });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ kind: 'record.external' });
      expect(JSON.stringify(e[0])).toContain('telecom/antennas.json');
    });

    it('journals telecom:deleteAntennas as one op on telecom/antennas.json', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const del = s.journal.wrap('telecom:deleteAntennas', () => {
        const file = { schema: 'aio.antennas/1', units: [] } as never;
        put(root, 'telecom/antennas.json', file);
        return { ok: true as const, deleted: ['ant-a3'], file };
      });
      expect(await del({ projectId: 'p', ids: ['ant-a3'] })).toMatchObject({ ok: true });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ kind: 'record.external' });
      expect(JSON.stringify(e[0])).toContain('telecom/antennas.json');
    });

    it('undo of a delete restores the crop file and removes the deletion record', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const projects = {
        root: (id: string) => (id === 'p' ? root : undefined),
        package: () => undefined,
      };
      const contract = JSON.parse(
        readFileSync(
          new URL(
            '../../../../packages/schema/src/__fixtures__/antennas-contract.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ) as { example: AntennasFile };
      const before = contract.example;
      const unit = before.units.find((u) => u.origin !== 'flagged');
      if (!unit) throw new Error('no detected unit');
      const write = s.journal.wrap('telecom:writeAntennas', ({ projectId, file }) =>
        writeAntennas(projects, projectId, file),
      );
      const del = s.journal.wrap('telecom:deleteAntennas', ({ projectId, ids }) =>
        deleteAntennas(projects, projectId, ids),
      );
      expect(await write({ projectId: 'p', file: before })).toEqual({ ok: true });
      const crop = join(root, 'telecom', 'crops', `${unit.id}.jpg`);
      mkdirSync(join(root, 'telecom', 'crops'), { recursive: true });
      writeFileSync(crop, Buffer.from([7, 7]));
      await readAntennas(projects, 'p');
      const records = () =>
        AntennaDeletionsFile.parse(
          JSON.parse(readFileSync(join(root, 'telecom', 'antenna-deletions.json'), 'utf8')),
        ).deletions.map((d) => d.unitId);

      expect(await del({ projectId: 'p', ids: [unit.id] })).toMatchObject({ ok: true });
      expect(existsSync(crop)).toBe(false);
      expect(records()).toEqual([unit.id]);
      const afterDelete = (await s.journal.history({ projectId: 'p' })) as { entries: unknown[] };

      // the undo: the file as it was before the delete, written back
      expect(await write({ projectId: 'p', file: before })).toEqual({ ok: true });
      expect(readFileSync(crop)).toEqual(Buffer.from([7, 7]));
      expect(records()).toEqual([]);
      const afterUndo = (await s.journal.history({ projectId: 'p' })) as {
        entries: { kind: string }[];
      };
      // one history entry covers the list, the record and the crop together
      expect(afterUndo.entries).toHaveLength(afterDelete.entries.length + 1);
      expect(afterUndo.entries[0]).toMatchObject({ kind: 'record.external' });
      expect(JSON.stringify(afterUndo.entries[0])).toContain('telecom/antennas.json');

      // the redo deletes again cleanly
      await readAntennas(projects, 'p');
      expect(await del({ projectId: 'p', ids: [unit.id] })).toMatchObject({
        ok: true,
        deleted: [unit.id],
      });
      expect(existsSync(crop)).toBe(false);
      expect(records()).toEqual([unit.id]);
    });

    it('journals thermal:write against thermal/thermal.json', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const write = s.journal.wrap('thermal:write', ({ file }) => {
        put(root, 'thermal/thermal.json', file);
        return { ok: true as const };
      });
      const file = { schema: 'aio.thermal/1', photos: {}, readings: [], hotspots: [] } as never;
      expect(await write({ projectId: 'p', file })).toEqual({ ok: true });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ kind: 'record.external' });
      expect(JSON.stringify(e[0])).toContain('thermal/thermal.json');
    });

    it('journals report:writeText against report/<report>.json', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const write = s.journal.wrap('report:writeText', ({ file }) => {
        put(root, 'report/volumetric.json', file);
        return { ok: true as const };
      });
      const file = { schema: 'aio.report-text/1', report: 'volumetric', parts: {} } as never;
      expect(await write({ projectId: 'p', report: 'volumetric', file })).toEqual({ ok: true });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ kind: 'record.external', label: 'Report text edited' });
      expect(JSON.stringify(e[0])).toContain('report/volumetric.json');
    });

    it('journals report:saveViews as one op with the picture names and sizes, not bytes', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const frame = {
        schema: 'aio.report-views/1',
        extent: [0, 0, 10, 10],
        widthPx: 10,
        heightPx: 10,
        mPerPx: 1,
        views: [{ name: 'map', kind: 'photo', capture: 'c1', file: 'map.jpg' }],
        markers3d: {},
        fingerprint: 'fp',
      } as never;
      const files = [{ name: 'map.jpg', data: new Uint8Array(1234).fill(7) }];
      const save = s.journal.wrap('report:saveViews', (req) => {
        put(root, 'report/views/volumetric/frame.json', viewsRecord(req.frame, req.files));
        return { ok: true as const };
      });
      expect(await save({ projectId: 'p', report: 'volumetric', frame, files })).toEqual({
        ok: true,
      });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ kind: 'record.external', label: 'Report pictures taken' });
      expect(JSON.stringify(e[0])).toContain('report/views/volumetric/frame.json');
      // the op names frame.json (which lists the names and sizes), never the picture bytes
      const ops = join(root, 'journal', 'ops');
      const text = readdirSync(ops, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => readFileSync(join(d.parentPath, d.name), 'utf8'))
        .join('\n');
      expect(text).toContain('report/views/volumetric/frame.json');
      expect(text).not.toContain('7,7,7');
    });

    it('records a photo:writeGcp as one op on the run gcp.json', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const write = s.journal.wrap('photo:writeGcp', ({ gcp }) => {
        put(root, 'photogrammetry/r1/gcp.json', gcp);
        return { ok: true as const };
      });
      await write({ projectId: 'p', run: 'r1', gcp: { schema: 'aio.gcp/1' } as never });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ kind: 'record.external', label: 'Ground control edited' });
    });

    it('journals a cleanup recipe write as one op', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const write = s.journal.wrap('pointcloud:writeCleanup', ({ layerId, recipe }) => {
        put(root, `edits/pointcloud/${layerId}.json`, recipe);
        return { ok: true as const, trashed: [] };
      });
      await write({ projectId: 'p', layerId: 'a', recipe: emptyCleanup('a') });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({ kind: 'record.external', label: 'Point cloud cleanup edited' });
    });

    it('refuses a cleanup layer id that leaves edits/pointcloud before the journal sees it', async () => {
      const { root, userData } = setup();
      // what '../../outside' would name: a JSON file outside edits/pointcloud
      put(root, 'outside.json', { secret: true });
      const s = service(root, userData);
      await s.open({ path: root });
      const files = (d: string) => readdirSync(d, { recursive: true }).map(String).sort();
      const before = { root: files(root), userData: files(userData) };
      let ran = false;
      // as main's handle() composes it: validated, then the journal, then the handler
      const write = validated(
        'pointcloud:writeCleanup',
        s.journal.wrap('pointcloud:writeCleanup', () => {
          ran = true;
          return { ok: true as const, trashed: [] };
        }),
      );
      for (const layerId of ['../../outside', '../x', '..'])
        await expect(write({ projectId: 'p', layerId, recipe: null })).rejects.toThrow(
          /Invalid request/,
        );
      await s.journal.flush(root);
      expect(ran).toBe(false);
      expect(await hist(s)).toHaveLength(0);
      expect({ root: files(root), userData: files(userData) }).toEqual(before);
    });

    it('records a tilesets:import after it went through, none after a refused one', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const refused = s.journal.wrap('tilesets:import', () =>
        Promise.resolve({ ok: false as const, error: 'No tileset.json' }),
      );
      await refused({ projectId: 'p', path: 'x' });
      expect(await hist(s)).toHaveLength(0);
      const ok = s.journal.wrap('tilesets:import', () => {
        put(root, 'tilesets.json', tilesFile(['bridge']));
        return Promise.resolve({
          ok: true as const,
          entry: tilesFile(['bridge']).entries[0] as never,
        });
      });
      await ok({ projectId: 'p', path: 'x' });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]).toMatchObject({
        kind: 'record.external',
        label: 'Imported 3D Tiles "bridge"',
      });
    });

    it('records a builder:remove on every journaled file its plan names, none when refused', async () => {
      const { root, userData } = setup();
      put(root, 'manifest.json', {
        schema: 'aio.project/1',
        layers: [{ id: 'ph', kind: 'photos' }],
      });
      put(root, 'tilesets.json', tilesFile(['keep', 'gone']));
      const s = service(root, userData);
      await s.open({ path: root });
      const plan = { ...emptyRemovalPlan(), tilesets: ['gone'] };
      const refused = s.journal.wrap('builder:remove', () =>
        Promise.resolve({ ok: false as const, error: 'A file is in use.' }),
      );
      await refused({ projectId: 'p', targets: [{ layer: 'ph' }] });
      expect(await hist(s)).toHaveLength(0);
      const remove = s.journal.wrap('builder:remove', () => {
        put(root, 'manifest.json', { schema: 'aio.project/1', layers: [] });
        put(root, 'tilesets.json', tilesFile(['keep']));
        return Promise.resolve({ ok: true as const, manifest: {} as never, plan });
      });
      await remove({ projectId: 'p', targets: [{ layer: 'ph' }] });
      const e = await hist(s);
      expect(e.map((x) => [x.kind, x.target])).toEqual([
        ['record.external', { rec: 'file', id: 'tilesets.json' }],
        ['manifest.entry', { rec: 'manifest', id: 'ph', in: 'layers' }],
      ]);
    });

    it('records a removed run so the next open finds nothing changed outside the app', async () => {
      const { root, userData } = setup();
      put(root, 'photogrammetry/r1/run.json', { schema: 'aio.photo-run/1', state: 'failed' });
      put(root, 'photogrammetry/r1/gcp.json', { schema: 'aio.gcp/1', points: [] });
      const s = service(root, userData);
      await s.open({ path: root });
      const plan = {
        ...emptyRemovalPlan(),
        runs: [{ id: 'r1', status: 'failed' as const, why: 'asked' as const }],
        files: ['photogrammetry/r1'],
      };
      const remove = s.journal.wrap('builder:remove', () => {
        rmSync(join(root, 'photogrammetry', 'r1'), { recursive: true, force: true });
        return Promise.resolve({ ok: true as const, manifest: {} as never, plan });
      });
      await remove({ projectId: 'p', targets: [{ run: 'r1' }] });
      await s.open({ path: root });
      const e = await hist(s);
      expect(e.length).toBeGreaterThan(0);
      expect(e.filter((x) => x.via !== undefined)).toEqual([]);
    });

    it('records the findings and measurements a removed space took, so the next open finds nothing changed outside the app', async () => {
      const { root, userData } = setup();
      const space = {
        id: 'fly-1',
        name: 'Tank 1',
        crs: { local: 'flyability' },
        origin: [0, 0, 0],
      };
      put(root, 'manifest.json', { schema: 'aio.project/1', layers: [], spaces: [space] });
      put(root, 'issues.json', { schema: 'aio.issues/1', issues: [{ id: 'f-1' }, { id: 'f-2' }] });
      put(root, 'survey/measurements.json', {
        schema: 'aio.measurements/1',
        measurements: [{ id: 'm-1', space: 'fly-1' }],
      });
      const s = service(root, userData);
      await s.open({ path: root });
      const plan = {
        ...emptyRemovalPlan(),
        spaces: [{ id: 'fly-1', name: 'Tank 1' }],
        touches: { issues: 1, walkPins: 0, measurements: 1 },
      };
      const remove = s.journal.wrap('builder:remove', () => {
        put(root, 'manifest.json', { schema: 'aio.project/1', layers: [], spaces: [] });
        put(root, 'issues.json', { schema: 'aio.issues/1', issues: [{ id: 'f-2' }] });
        put(root, 'survey/measurements.json', { schema: 'aio.measurements/1', measurements: [] });
        return Promise.resolve({ ok: true as const, manifest: {} as never, plan });
      });
      await remove({ projectId: 'p', targets: [{ space: 'fly-1' }] });
      const after = await hist(s);
      expect(after.length).toBeGreaterThan(0);
      await s.open({ path: root });
      const e = await hist(s);
      expect(e).toHaveLength(after.length);
      expect(e.filter((x) => x.via !== undefined)).toEqual([]);
    });

    it('records a builder:renameSpace as a manifest change, none when refused', async () => {
      const { root, userData } = setup();
      const space = {
        id: 'fly-1',
        name: 'Tank 1',
        crs: { local: 'flyability' },
        origin: [0, 0, 0],
      };
      put(root, 'manifest.json', { schema: 'aio.project/1', layers: [], spaces: [space] });
      const s = service(root, userData);
      await s.open({ path: root });
      const refused = s.journal.wrap('builder:renameSpace', () =>
        Promise.resolve({
          ok: false as const,
          error: 'Another space of this project has that name.',
        }),
      );
      await refused({ projectId: 'p', spaceId: 'fly-1', name: 'Tank 2' });
      expect(await hist(s)).toHaveLength(0);
      const rename = s.journal.wrap('builder:renameSpace', () => {
        put(root, 'manifest.json', {
          schema: 'aio.project/1',
          layers: [],
          spaces: [{ ...space, name: 'North tank' }],
        });
        return Promise.resolve({ ok: true as const, manifest: {} as never });
      });
      await rename({ projectId: 'p', spaceId: 'fly-1', name: 'North tank' });
      const after = await hist(s);
      expect(after.length).toBeGreaterThan(0);
      // the next open finds nothing changed outside the app
      await s.open({ path: root });
      expect((await hist(s)).filter((x) => x.via !== undefined)).toEqual([]);
    });

    it('records photo:applyPoses with apply true as a manifest change, none for a preview', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const apply = s.journal.wrap('photo:applyPoses', ({ apply: on }) => {
        if (on) {
          put(root, 'manifest.json', {
            schema: 'aio.project/1',
            layers: [{ id: 'ph', kind: 'photos', cameras: 'new' }],
          });
        }
        return Promise.resolve({
          ok: true as const,
          cameras: 1,
          medianMoveM: 0,
          maxMoveM: 0,
          applied: on,
        });
      });
      await apply({ projectId: 'p', run: 'r1', layer: 'ph', apply: false });
      expect(await hist(s)).toHaveLength(0);
      await apply({ projectId: 'p', run: 'r1', layer: 'ph', apply: true });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]?.kind).toBe('manifest.entry');
      expect(e[0]?.target).toEqual({ rec: 'manifest', id: 'ph', in: 'layers' });
    });

    it('records the corrections photo:applyPoses moves out of orientation.json', async () => {
      const { root, userData } = setup();
      put(root, 'orientation.json', { schema: 'aio.orientation/1', clips: {}, photos: { ph: {} } });
      const s = service(root, userData);
      await s.open({ path: root });
      const apply = s.journal.wrap('photo:applyPoses', () => {
        put(root, 'manifest.json', {
          schema: 'aio.project/1',
          layers: [{ id: 'ph', kind: 'photos', cameras: 'new' }],
        });
        put(root, 'orientation.json', { schema: 'aio.orientation/1', clips: {}, photos: {} });
        return Promise.resolve({
          ok: true as const,
          cameras: 1,
          medianMoveM: 0,
          maxMoveM: 0,
          applied: true,
        });
      });
      await apply({ projectId: 'p', run: 'r1', layer: 'ph', apply: true });
      const ids = (await hist(s)).map((x) => x.target.id);
      expect(ids).toContain('ph');
      expect(ids).toContain('orientation.json');
    });

    it('records builder:rereadPhotos with its orientation change, none for a dry run', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const reread = s.journal.wrap('builder:rereadPhotos', ({ dryRun }) => {
        if (!dryRun) {
          put(root, 'manifest.json', {
            schema: 'aio.project/1',
            layers: [{ id: 'ph', kind: 'photos', items: 'reread' }],
          });
          put(root, 'orientation.json', {
            schema: 'aio.orientation/1',
            clips: {},
            photos: { ph: { a: { yawDeg: 0, pitchDeg: 0, rollDeg: 0, offsetM: [0, 1, 0] } } },
          });
        }
        return Promise.resolve({
          ok: true as const,
          manifest: {} as never,
          reread: 1,
          kept: 1,
          twins: 0,
          notFound: 0,
          refined: false,
        });
      });
      await reread({ projectId: 'p', layerId: 'ph', dryRun: true });
      expect(await hist(s)).toHaveLength(0);
      await reread({ projectId: 'p', layerId: 'ph' });
      const ids = (await hist(s)).map((x) => x.target.id);
      expect(ids).toContain('ph');
      expect(ids).toContain('orientation.json');
    });

    it('records builder:recentre as one external manifest step, never a per-layer undo', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      const recentre = s.journal.wrap('builder:recentre', () => {
        put(root, 'manifest.json', {
          schema: 'aio.project/1',
          origin: [10, 20, 0],
          layers: [
            { id: 'm', kind: 'mesh', transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 5, 1] },
          ],
        });
        return Promise.resolve({
          ok: true as const,
          backup: 'b',
        } as IpcResponse<'builder:recentre'>);
      });
      await recentre({ projectId: 'p', at: [10, 20] });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(e[0]?.kind).toBe('record.external');
      expect(e[0]?.label).toBe('Project re-centred');
    });

    it('attributes a photo.align job run.json and gcp.json to the pipeline', async () => {
      const { root, userData } = setup();
      put(root, 'photogrammetry/r1/run.json', { schema: 'aio.photo-run/1', state: 'new' });
      put(root, 'photogrammetry/r1/gcp.json', { schema: 'aio.gcp/1', points: [] });
      const s = service(root, userData);
      await s.open({ path: root });
      const job = jobOf('photo.align', root);
      await s.journal.wrap('jobs:start', () => Promise.resolve({ ok: true as const, job }))({
        pipeline: 'photo.align',
        project: root,
        params: {},
      });
      put(root, 'photogrammetry/r1/run.json', { schema: 'aio.photo-run/1', state: 'aligned' });
      put(root, 'photogrammetry/r1/gcp.json', { schema: 'aio.gcp/1', points: [1] });
      await s.journal.jobEvent({ type: 'update', job: { ...job, status: 'done' } });
      const e = await hist(s);
      expect(e).toHaveLength(2);
      expect(e.map((x) => pipelineOf(x.via))).toEqual(['photo.align', 'photo.align']);
    });

    it('records a tiles.mesh job adding a tilesets.json entry with via.pipeline', async () => {
      const { root, userData } = setup();
      put(root, 'tilesets.json', tilesFile([]));
      const s = service(root, userData);
      await s.open({ path: root });
      const job = jobOf('tiles.mesh', root);
      await s.journal.wrap('jobs:start', () => Promise.resolve({ ok: true as const, job }))({
        pipeline: 'tiles.mesh',
        project: root,
        params: {},
      });
      put(root, 'tilesets.json', tilesFile(['m1']));
      await s.journal.jobEvent({ type: 'update', job: { ...job, status: 'done' } });
      const e = await hist(s);
      expect(e).toHaveLength(1);
      expect(pipelineOf(e[0]?.via)).toBe('tiles.mesh');
    });

    it('takes tilesets.json and run files of a project journaled by an older build as a silent baseline', async () => {
      const { root, userData } = setup();
      const first = service(root, userData);
      await first.open({ path: root });
      // the files an older build did not journal are on disk, with no snapshot
      put(root, 'tilesets.json', tilesFile(['old']));
      put(root, 'photogrammetry/r1/run.json', { schema: 'aio.photo-run/1', id: 'r1' });
      put(root, 'photogrammetry/r1/gcp.json', { schema: 'aio.photo-gcp/1', points: [] });
      await first.journal.flush(root);
      const cache = join(userData, 'journal-cache');
      const metaFile = join(cache, readdirSync(cache)[0] ?? '', 'meta.json');
      const meta = JSON.parse(readFileSync(metaFile, 'utf8')) as {
        files: Record<string, string>;
        fileSet?: number;
      };
      meta.files = Object.fromEntries(
        Object.entries(meta.files).filter(([k]) => !/tilesets|photogrammetry/.test(k)),
      );
      Reflect.deleteProperty(meta, 'fileSet');
      writeFileSync(metaFile, JSON.stringify(meta));

      const s = service(root, userData);
      const count = async () => (await hist(s)).length;
      const base = await count();
      await s.open({ path: root });
      expect(await count()).toBe(base);
      // a job start is quiet too
      const job = jobOf('tiles.mesh', root);
      await s.journal.wrap('jobs:start', () => Promise.resolve({ ok: true as const, job }))({
        pipeline: 'tiles.mesh',
        project: root,
        params: {},
      });
      expect(await count()).toBe(base);
      // a real change afterwards is recorded once
      put(root, 'tilesets.json', tilesFile(['old', 'new']));
      await s.journal.jobEvent({ type: 'update', job: { ...job, status: 'done' } });
      const e = await hist(s);
      expect(e).toHaveLength(base + 1);
      expect(pipelineOf(e[0]?.via)).toBe('tiles.mesh');
    });

    it('saves and appends nothing with the journal off', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      await s.open({ path: root });
      await s.journal.setJournal('p', false);
      const before = (await hist(s)).length;
      const t = s.journal.wrap('tilesets:write', ({ file }) => {
        writeFileSync(join(root, 'tilesets.json'), JSON.stringify(file));
        return { ok: true as const };
      });
      const g = s.journal.wrap('photo:writeGcp', ({ gcp }) => {
        put(root, 'photogrammetry/r1/gcp.json', gcp);
        return { ok: true as const };
      });
      expect(await t({ projectId: 'p', file: tilesFile(['a']) as never })).toEqual({ ok: true });
      expect(await g({ projectId: 'p', run: 'r1', gcp: { schema: 'aio.gcp/1' } as never })).toEqual(
        { ok: true },
      );
      expect(existsSync(join(root, 'tilesets.json'))).toBe(true);
      expect(existsSync(join(root, 'photogrammetry/r1/gcp.json'))).toBe(true);
      expect(await hist(s)).toHaveLength(before);
    });

    it('appends nothing for a package project', async () => {
      const { root, userData } = setup();
      const s = service(root, userData);
      s.pkg.add('p');
      const t = s.journal.wrap('tilesets:write', () => ({
        ok: false as const,
        error: 'read-only',
      }));
      await t({ projectId: 'p', file: tilesFile(['a']) as never });
      expect(readdirSync(root)).not.toContain('journal');
    });
  });

  it('never journals a package', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    s.pkg.add('p');
    const calls: string[] = [];
    const w = s.journal.wrap('project:writeIssues', () => {
      calls.push('handler');
      return { ok: false, error: 'read-only' };
    });
    await w({ projectId: 'p', issues: [f01] });
    expect(calls).toEqual(['handler']);
    expect(readdirSync(root)).not.toContain('journal');
  });

  /** `library:rename` as main wraps it: the handler rewrites the manifest's name. */
  const renameIn = (s: ReturnType<typeof service>, root: string) =>
    s.journal.wrap('library:rename', ({ name }) => {
      writeFileSync(
        join(root, 'manifest.json'),
        JSON.stringify({ schema: 'aio.project/1', name, layers: [] }),
      );
      return { ok: true as const, name };
    });

  it("records a project renamed in the library as the app's own change, not one made outside", async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    expect(await renameIn(s, root)({ projectId: 'p', name: 'North yard' })).toEqual({
      ok: true,
      name: 'North yard',
    });
    // the next open finds nothing new: the change is already in the journal
    await s.open({ path: root });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries).toHaveLength(1);
    expect(h.entries[0]).toMatchObject({ kind: 'manifest.entry', how: 'hand' });
    expect(h.entries[0]?.via).toBeUndefined();
  });

  it('leaves a folder never opened here without a journal when it is renamed', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await renameIn(s, root)({ projectId: 'p', name: 'North yard' });
    expect(readdirSync(root)).not.toContain('journal');
    // its first open takes the baseline with the new name: nothing to record
    await s.open({ path: root });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries).toEqual([]);
  });

  /** `project:open` whose handler makes side-folder walks layers and saves before it answers. */
  const openMigrating = (s: ReturnType<typeof service>, root: string) =>
    s.journal.wrap('project:open', () => {
      const m = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as object;
      writeFileSync(
        join(root, 'manifest.json'),
        JSON.stringify({ ...m, layers: [{ id: 'walk-x', kind: 'walk', name: 'Walk x' }] }),
      );
      return Promise.resolve({
        ok: true as const,
        id: 'p',
        root,
        manifest: {} as never,
        issues: [],
      });
    });

  it("records the walk layers made on open as the app's own change, an edit before it as outside", async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    // renamed outside the app while it was closed
    writeFileSync(
      join(root, 'manifest.json'),
      JSON.stringify({ schema: 'aio.project/1', name: 'Outside', layers: [] }),
    );
    await openMigrating(s, root)({ path: root });
    await s.journal.flush(root);
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    const own = h.entries.filter((e) => e.via === undefined);
    const outside = h.entries.filter((e) => e.via !== undefined);
    expect(own).toEqual([
      expect.objectContaining({
        kind: 'manifest.entry',
        how: 'hand',
        target: { rec: 'manifest', id: 'walk-x', in: 'layers' },
      }),
    ]);
    expect(outside).toEqual([
      expect.objectContaining({
        how: 'external',
        via: { external: { found: 'open' } },
        target: { rec: 'manifest', id: 'project' },
      }),
    ]);
    // the next open finds nothing new
    await s.open({ path: root });
    const again = await s.journal.history({ projectId: 'p' });
    if (!again.ok) throw new Error(again.error);
    expect(again.entries).toHaveLength(2);
  });

  it('forgets a deleted folder: its segment is closed and a new project there starts afresh', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    await s.writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 5 }] });
    expect(Object.keys((await s.journal.meta(root)).files)).toContain('issues.json');
    await s.journal.forget(root);
    // nothing of this process holds the folder: it can be moved away (the recycle bin)
    const bin = `${root}-bin`;
    dirs.push(bin);
    renameSync(root, bin);
    // a new project made later in a folder of the same name is not compared with the old one
    mkdirSync(root);
    writeFileSync(
      join(root, 'issues.json'),
      JSON.stringify({ schema: 'aio.issues/1', issues: [] }),
    );
    writeFileSync(join(root, 'manifest.json'), JSON.stringify({ schema: 'aio.project/1' }));
    expect((await s.journal.meta(root)).files).toEqual({});
    await s.open({ path: root });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries).toEqual([]);
  });

  it('answers an open before any journal work: no replica, baseline copy or device key on the way', async () => {
    // a small private project opened on a cold first start (CI run 37575692965: the project card
    // stayed on "Opening" while the journal took its first look at the folder)
    const { root, userData } = setup();
    const gate = held<string>();
    const order: string[] = [];
    let replicaAsked = false;
    const s = service(root, userData, {
      replicaOf: () => {
        replicaAsked = true;
        return gate.promise;
      },
      identity: () => {
        order.push('device key asked');
        return Promise.resolve(identity);
      },
    });
    const cache = join(userData, 'journal-cache');
    // the replica lookup never answers until released: an open that waited for it would not answer
    const answered = await Promise.race([
      (async () => {
        await s.openNow({ path: root });
        return 'answered';
      })(),
      new Promise<string>((r) => {
        setTimeout(() => {
          r('blocked');
        }, 2000);
      }),
    ]);
    expect(answered).toBe('answered');
    order.push('open answered');
    expect(existsSync(cache)).toBe(false);

    gate.release('r_abcdefghijklmnop');
    await s.journal.flush(root);
    order.push('open check done');
    // the first look took the baseline after the project was shown, and never needed the vault
    expect(replicaAsked).toBe(true);
    expect(readdirSync(cache)).toHaveLength(1);
    expect(order).toEqual(['open answered', 'open check done']);
    expect(s.changed).toEqual([]);
  });

  it('holds a write made during the open check until outside edits are recorded', async () => {
    const { root, userData } = setup();
    const first = service(root, userData);
    await first.open({ path: root });
    await first.writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 4 }] });
    await first.journal.closeAll();
    writeFileSync(
      join(root, 'issues.json'),
      JSON.stringify({ schema: 'aio.issues/1', issues: [{ ...f01, severity: 1 }] }),
    );

    const gate = held<string>();
    const s = service(root, userData, { replicaOf: () => gate.promise });
    await s.openNow({ path: root });
    let saved = false;
    const write = (async () => {
      const r = await s.writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 2 }] });
      saved = true;
      return r;
    })();
    await new Promise((r) => setTimeout(r, 50));
    expect(saved).toBe(false);
    expect(issuesOnDisk(root)[0]?.severity).toBe(1);

    gate.release((await first.journal.meta(root)).replicaId);
    expect(await write).toEqual({ ok: true });
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries.map((e) => [e.how, e.changes?.[0]?.before, e.changes?.[0]?.after])).toEqual([
      ['hand', 1, 2],
      ['external', 4, 1],
      ['hand', 3, 4],
    ]);
  });

  it('holds a write made during the open check until a crashed write is finished', async () => {
    const { root, userData } = setup();
    const crashing = service(root, userData, {
      afterAppend: () => {
        throw new Error('power cut');
      },
    });
    await crashing.open({ path: root });
    await expect(
      crashing.writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 5 }] }),
    ).rejects.toThrow('power cut');
    await crashing.journal.closeAll();

    const gate = held<string>();
    const s = service(root, userData, { replicaOf: () => gate.promise });
    await s.openNow({ path: root });
    const write = s.writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 2 }] });
    gate.release((await crashing.journal.meta(root)).replicaId);
    expect(await write).toEqual({ ok: true });
    expect(issuesOnDisk(root)[0]?.severity).toBe(2);
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    // the crashed write was finished first: the new one changes its result, not the old file
    expect(h.entries.map((e) => [e.changes?.[0]?.before, e.changes?.[0]?.after])).toEqual([
      [5, 2],
      [3, 5],
    ]);
  });

  it('runs a comparison started during the first open check after it, as its own run', async () => {
    const { root, userData } = setup();
    const gate = held<string>();
    const s = service(root, userData, { replicaOf: () => gate.promise });
    await s.openNow({ path: root });
    const ran: string[] = [];
    const compute = s.journal.wrap('change:compute', () => {
      ran.push('compute');
      mkdirSync(join(root, 'change'), { recursive: true });
      writeFileSync(
        join(root, 'change', 'c1-c2.json'),
        JSON.stringify({ schema: 'aio.change/1', id: 'c1-c2', items: [] }),
      );
      return Promise.resolve({ ok: true as const, ids: ['c1-c2'] });
    });
    const done = compute({ jobId: 'cmp-1', projectId: 'p', from: 'c1', to: 'c2', kinds: [] });
    await new Promise((r) => setTimeout(r, 50));
    // not taken into the first baseline: the handler waits for it
    expect(ran).toEqual([]);
    gate.release('r_abcdefghijklmnop');
    await done;
    const h = await s.journal.history({ projectId: 'p' });
    if (!h.ok) throw new Error(h.error);
    expect(h.entries.map((e) => e.how)).toEqual(['pipeline']);
  });

  it('leaves channels that are not writers untouched', () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    const h: Handler<IpcChannel> = () => ({});
    expect(s.journal.wrap('app:getInfo', h as Handler<'app:getInfo'>)).toBe(h);
  });

  it('holds project writers for the open check, never the reads a shown project makes', () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    const h: Handler<IpcChannel> = () => ({});
    const waits = (c: IpcChannel) => s.journal.wrap(c, h) !== h;
    // what the renderer asks right after an open: never held up by the journal
    const reads: IpcChannel[] = [
      'collab:read',
      'members:list',
      'sync:conflicts',
      'sync:quarantine',
      'team:status',
      'project:readVolumes',
      'change:list',
      'report:list',
      'report:readText',
      'report:volumetricModel',
      'walks:list',
      'builder:cancelImport',
      'panos:scan',
      'panos:cancelImport',
      'blobs:status',
      'ai:project',
      'library:reveal',
      'builder:removePlan',
      'builder:trash',
    ];
    expect(reads.filter(waits)).toEqual([]);
    const writers: IpcChannel[] = [
      'project:writeCentreline',
      'builder:updateLayers',
      'builder:recentre',
      'builder:updateCapture',
      'builder:updateClasses',
      'builder:addSeverityModel',
      'builder:ensureCapture',
      'builder:removeCapture',
      'walks:remove',
      'panos:import',
      'builder:remove',
      'builder:emptyTrash',
      'change:compute',
      'model:build',
      'library:rename',
      'library:delete',
    ];
    expect(writers.filter(waits)).toEqual(writers);
  });
});

describe('audit exports', () => {
  it('writes CSV with a BOM, Arabic names intact and formulas neutralised', () => {
    const csv = auditCsv([
      {
        op: 'a'.repeat(64),
        chain: `d_${'a'.repeat(52)}.r_${'b'.repeat(16)}`,
        seq: 1,
        hlc: `1790000000000.0000.d_${'a'.repeat(52)}`,
        at: '2026-09-21T13:46:40.000Z',
        actor: { id: `a_${'c'.repeat(26)}`, name: 'رنا مثال', initials: 'رم' },
        device: `d_${'a'.repeat(52)}`,
        kind: 'issue.patch',
        target: { rec: 'issue', id: 'i_f01' },
        label: '=HYPERLINK("x")',
        how: 'hand',
        changes: [{ field: 'note', before: 'قديم', after: 'جديد, "new"' }],
        state: 'ok',
      },
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('رنا مثال');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"note: قديم to جديد, ""new"""');
    expect(csv.split('\r\n')).toHaveLength(3);
  });

  it('exports CSV and JSON through the save dialog, JSON with the whole journal', async () => {
    const { root, userData } = setup();
    const s = service(root, userData);
    await s.open({ path: root });
    await s.writeIssues({ projectId: 'p', issues: [{ ...f01, severity: 4 }] });
    const out = tmp('out');
    const exportAudit = createAuditExport({
      journal: s.journal,
      projectName: () => 'Demo site',
      app: { name: 'test-app', version: '0.9.0' },
      choose: (name) => Promise.resolve(join(out, name)),
      now: () => new Date('2026-10-07T09:00:00.000Z'),
    });
    const csv = await exportAudit({ projectId: 'p', format: 'audit-csv' });
    expect(csv).toMatchObject({ ok: true, count: 2 });
    const json = await exportAudit({ projectId: 'p', format: 'audit-json' });
    if (!json.ok || !json.path) throw new Error('no export');
    expect(json.path.endsWith('demo-site-audit-2026-10-07.json')).toBe(true);
    const doc = JSON.parse(readFileSync(json.path, 'utf8')) as {
      schema: string;
      journal: Record<string, string>;
      verify: { ok: boolean };
      head: { root: string };
    };
    expect(doc.schema).toBe('aio.audit/1');
    expect(doc.verify.ok).toBe(true);
    const report = verifyJournal(new Map(Object.entries(doc.journal)), {
      now: new Date('2026-10-07T09:00:00.000Z'),
    });
    expect(report.head?.root).toBe(doc.head.root);
    expect(Object.keys(doc.journal).some((p) => p.startsWith('journal/checkpoints/'))).toBe(true);
    const cancelled = createAuditExport({
      journal: s.journal,
      projectName: () => 'Demo site',
      app: { name: 'test-app', version: '0.9.0' },
      choose: () => Promise.resolve(null),
    });
    expect(await cancelled({ projectId: 'p', format: 'audit-csv' })).toMatchObject({
      ok: true,
      path: null,
    });
  });
});
