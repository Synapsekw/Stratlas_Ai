import { issueRevision, inspectionSubject } from '@aio/project/export';
import { openPackage, openZip, writeZip } from '@aio/project/package';
import { Issue, PackageHeader, type InspectionDeliveryOptions } from '@aio/schema';
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  forPrint,
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import {
  createDelivery,
  packageAttachments,
  savePackageAttachment,
  type DeliveryDeps,
} from './delivery';

let base: string, root: string;
const options: InspectionDeliveryOptions = {
  projectPdf: true,
  registerPdf: true,
  issuesCsv: true,
  measurementsCsv: false,
  measurements: false,
  photos: true,
  clouds: true,
  videos: false,
  paths: true,
  exports: ['report-pdf'],
  encrypted: false,
  allowAi: false,
};
async function write(name: string, value: string) {
  const file = join(root, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, value);
}
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'issue-delivery-'));
  root = join(base, 'project');
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});
async function setup() {
  const m = spacesManifest();
  await write('manifest.json', JSON.stringify(m));
  const rows = spacesIssues().map((i) => Issue.parse(i));
  const i = rows[0];
  if (!i) throw Error('fixture');
  i.status = 'approved';
  i.sightings = forPrint(i).sightings;
  i.inspectionReview = {
    classification: 'confirmed',
    decisions: [
      {
        kind: 'video',
        outcome: 'deferred',
        at: '2026-11-01T08:15:30Z',
        reason: 'No recording',
        subject: inspectionSubject(i, 'video'),
      },
    ],
  };
  for (const path of [
    'clouds/cloud-a.copc.laz',
    'photos/snap-1.jpg',
    'photos/snap-1-annotated.jpg',
    'photos/snap-1-thermal.jpg',
    'flights/line-a1.json',
    'report/wrong.pdf',
  ])
    await write(path, 'example');
  const request = async () => {
    await write('issues.json', JSON.stringify({ schema: 'aio.issues/1', issues: rows }));
    return {
      projectId: m.id,
      issueRevision: await issueRevision(rows),
      reportId: 'IN-5',
      issueIds: [i.id],
      spaceIds: ['tank-a'],
      preparedBy: 'Team',
      reviewedBy: 'Reviewer',
      approvedBy: 'Owner',
      reason: 'First issue',
    };
  };
  const print = vi.fn<DeliveryDeps['print']>(async (args, revision) => {
    await writeFile(args.outPath, 'printed ' + String(revision.revision) + ' ' + args.kind);
  });
  const out = join(base, 'customer.aio');
  const choose = vi.fn<DeliveryDeps['choose']>(() => Promise.resolve(out));
  const signOff = vi.fn<DeliveryDeps['signOff']>(() => Promise.resolve(null));
  const service = createDelivery({ root: () => root, choose, print, signOff });
  return { service, request, i, print, choose, signOff, out, rows };
}
describe('inspection revision and handover', () => {
  it('binds an issued revision to the approved scope, files and chosen permissions', async () => {
    const { service, request, out } = await setup();
    const req = await request();
    const a = await service.issue(req);
    expect(a.ok).toBe(true);
    if (!a.ok) throw Error(a.error);
    expect(a.revision).toMatchObject({ revision: 1, state: 'current', issueIds: ['fly-1'] });
    const p = {
      projectId: req.projectId,
      key: a.revision.key,
      issueRevision: req.issueRevision,
      options,
    };
    const preview = await service.preview(p);
    if (!preview.ok) throw Error(preview.error);
    expect(preview.missing).toEqual([]);
    expect(preview.files.filter((f) => f.path.startsWith('report/'))).toHaveLength(3);
    expect(
      (await service.export({ ...p, token: preview.token, options: { ...options, allowAi: true } }))
        .ok,
    ).toBe(false);
    expect((await service.export({ ...p, token: preview.token })).ok).toBe(true);
    const opened = await openPackage(out);
    if (!opened.ok) throw Error('package did not reopen');
    expect([...opened.value.archive.entries.keys()].sort()).toEqual(
      preview.files.map((f) => f.path).sort(),
    );
    expect(opened.value.header.exports).toEqual(['report-pdf']);
    expect(opened.value.manifest.spaces?.map((s) => s.id)).toEqual(['tank-a']);
    expect(packageAttachments(opened.value)).toEqual([
      'IN-5-R01-Tank-A-Register.pdf',
      'IN-5-R01-Tank-A-Report.pdf',
    ]);
    const permitted = {
      ...opened.value,
      header: { ...opened.value.header, exports: ['issues-csv' as const] },
    };
    expect(packageAttachments(permitted)).toEqual([
      a.revision.files.find((f) => f.endsWith('.csv')),
    ]);
    expect(
      packageAttachments({ ...permitted, header: { ...permitted.header, delivery: undefined } }),
    ).toEqual([]);
  });
  it('keeps old files intact but refuses a changed or superseded issue and a cancelled save', async () => {
    const { service, request, i, choose, out } = await setup();
    const req = await request();
    const a = await service.issue(req);
    if (!a.ok) throw Error(a.error);
    const p = {
      projectId: req.projectId,
      key: a.revision.key,
      issueRevision: req.issueRevision,
      options,
    };
    const preview = await service.preview(p);
    if (!preview.ok) throw Error(preview.error);
    choose.mockResolvedValueOnce(null);
    expect(await service.export({ ...p, token: preview.token })).toMatchObject({
      ok: true,
      canceled: true,
    });
    choose.mockImplementationOnce(async () => {
      i.title = 'Correction';
      await request();
      return out;
    });
    expect((await service.export({ ...p, token: preview.token })).ok).toBe(false);
    expect(await readdir(base)).toEqual(['project']);
    expect(await service.list(p)).toMatchObject({ ok: true, revisions: [{ state: 'stale' }] });
    i.status = 'reviewed';
    expect((await service.issue(await request())).ok).toBe(false);
    i.status = 'approved';
    expect(await service.issue({ ...(await request()), reason: 'Corrected' })).toMatchObject({
      ok: true,
      revision: { revision: 2, previous: 1 },
    });
    expect(await service.list(p)).toMatchObject({
      ok: true,
      revisions: [{ state: 'current' }, { state: 'superseded' }],
    });
    expect(
      (await service.preview({ ...p, issueRevision: (await request()).issueRevision })).ok,
    ).toBe(false);
    expect((await service.save({ ...p, file: '../../manifest.json' })).ok).toBe(false);
    const file = a.revision.files.find((x) => x.endsWith('.pdf'));
    if (!file) throw Error('missing report');
    choose.mockResolvedValueOnce(join(base, 'saved.pdf'));
    expect((await service.save({ ...p, file })).ok).toBe(true);
    expect(await readFile(join(base, 'saved.pdf'), 'utf8')).toContain('printed 1');
  });
  it('rejects scope drift, unresolved decisions, unrated findings and a missing team sign-off before printing', async () => {
    const { service, request, i, print, signOff } = await setup();
    expect((await service.issue({ ...(await request()), spaceIds: ['tank-b'] })).ok).toBe(false);
    signOff.mockResolvedValueOnce({
      shared: true,
      findings: { approved: 1, total: 1 },
      approved: [],
      required: 1,
    });
    expect((await service.issue(await request())).ok).toBe(false);
    i.severity = 'uncertain';
    expect((await service.issue(await request())).ok).toBe(false);
    i.severity = 3;
    delete i.inspectionReview?.classification;
    expect((await service.issue(await request())).ok).toBe(false);
    i.inspectionReview = { classification: 'confirmed' };
    expect((await service.issue(await request())).ok).toBe(false);
    expect(print).not.toHaveBeenCalled();
  });
  it('detects a replaced PDF even after preview and never overwrites the last good delivery', async () => {
    const { service, request, out } = await setup();
    const req = await request();
    const a = await service.issue(req);
    if (!a.ok) throw Error(a.error);
    const p = {
      projectId: req.projectId,
      key: a.revision.key,
      issueRevision: req.issueRevision,
      options,
    };
    const preview = await service.preview(p);
    if (!preview.ok) throw Error(preview.error);
    const folder = join(root, 'report', 'revisions');
    const [dir] = await readdir(folder);
    const file = a.revision.files.find((x) => x.endsWith('-Report.pdf'));
    if (!dir || !file) throw Error('missing revision');
    await writeFile(out, 'previous delivery');
    await writeFile(join(folder, dir, file), 'altered attachment');
    expect((await service.export({ ...p, token: preview.token })).ok).toBe(false);
    expect(await readFile(out, 'utf8')).toBe('previous delivery');
    const changed = await service.preview(p);
    if (!changed.ok) throw Error(changed.error);
    expect(changed.missing).toHaveLength(1);
    expect(changed.files.map((f) => f.path)).not.toContain('report/' + file);
    expect(
      await service.preview({ ...p, options: { ...options, projectPdf: false } }),
    ).toMatchObject({ ok: true, missing: [] });
  });

  it('requires an encrypted delivery to be unlocked and honours its restricted export list', async () => {
    const { service, request, out } = await setup();
    const req = await request();
    const a = await service.issue(req);
    if (!a.ok) throw Error(a.error);
    const p = {
      projectId: req.projectId,
      key: a.revision.key,
      issueRevision: req.issueRevision,
      options: { ...options, encrypted: true, exports: [] },
    };
    const preview = await service.preview(p);
    if (!preview.ok) throw Error(preview.error);
    const locked = { ...p, token: preview.token };
    expect((await service.export({ ...locked, passphrase: 'short' })).ok).toBe(false);
    const passphrase = 'Test recipient package';
    expect(await service.export({ ...locked, passphrase })).toMatchObject({
      ok: true,
      canceled: false,
    });
    expect((await openPackage(out)).ok).toBe(false);
    const opened = await openPackage(out, passphrase);
    if (!opened.ok) throw Error('recipient could not open the delivery');
    expect(opened.value.header).toMatchObject({
      readOnly: true,
      aiPolicy: 'forbid',
      editPolicy: 'forbid',
      exports: [],
    });
    expect(packageAttachments(opened.value)).toEqual([]);
  });

  it('never publishes half an issue or one whose input files changed while printing', async () => {
    const { service, request, print } = await setup();
    print.mockRejectedValueOnce(new Error('print failed'));
    expect(await service.issue(await request())).toMatchObject({
      ok: false,
      error: 'print failed',
    });
    print.mockImplementationOnce(async (a) => {
      await writeFile(a.outPath, 'pdf');
      await write('photos/snap-1.jpg', 'new image');
    });
    expect((await service.issue(await request())).ok).toBe(false);
    expect(await service.list({ projectId: 'tanks' })).toEqual({ ok: true, revisions: [] });
  });
});

describe('Player inspection attachments', () => {
  const report = 'IN-5-R01-Tank-A-Report.pdf';
  const register = 'IN-5-R01-Tank-A-Register.pdf';
  const findings = 'IN-5-R01-Tank-A-Findings.csv';
  const measurements = 'IN-5-R01-Tank-A-Measurements.csv';
  async function delivery() {
    const path = join(base, 'issued.aio');
    const issuedAt = '2026-04-05T08:00:00Z';
    const header = PackageHeader.parse({
      schema: 'aio.package/1',
      projectId: 'tanks',
      createdAt: issuedAt,
      delivery: {
        reportId: 'IN-5',
        revision: 1,
        issuedAt,
        photos: true,
        videos: false,
        paths: false,
        measurements: true,
        clouds: true,
        omitted: [],
      },
    });
    const files = [report, register, findings, measurements, 'other.pdf', 'nested/' + report];
    await writeZip(
      path,
      files.map((name) => ({ name: 'report/' + name, data: Buffer.from('issued ' + name) })),
    );
    return { header, archive: await openZip(path) };
  }

  it('lists and saves both original PDFs and the findings CSV under default permissions', async () => {
    const pkg = await delivery();
    expect(packageAttachments(pkg)).toEqual([findings, register, report]);
    for (const file of [report, register, findings]) {
      const path = join(base, file);
      const saved = await savePackageAttachment(pkg, file, (name, ext) => {
        expect([name, ext]).toEqual([file, file === findings ? 'csv' : 'pdf']);
        return Promise.resolve(path);
      });
      expect(saved).toMatchObject({ ok: true, canceled: false, path });
      expect(await readFile(path)).toEqual(Buffer.from('issued ' + file));
    }
  });

  it('checks the permission for each issued file again before offering a save path', async () => {
    const pkg = await delivery();
    const filesOnly = { ...pkg, header: { ...pkg.header, exports: ['files' as const] } };
    expect(packageAttachments(filesOnly)).toEqual([measurements]);
    const choose = vi.fn<DeliveryDeps['choose']>(() => Promise.resolve(null));
    for (const file of [report, register, findings])
      expect((await savePackageAttachment(filesOnly, file, choose)).ok).toBe(false);
    for (const file of [measurements, 'other.pdf', 'nested/' + report, '../' + report])
      expect((await savePackageAttachment(pkg, file, choose)).ok).toBe(false);
    expect(choose).not.toHaveBeenCalled();
    expect(await savePackageAttachment(pkg, report, choose)).toEqual({ ok: true, canceled: true });
    choose.mockResolvedValueOnce(join(base, 'wrong.csv'));
    expect((await savePackageAttachment(pkg, report, choose)).ok).toBe(false);
    expect(await readdir(base)).toEqual(['issued.aio']);
  });
});
