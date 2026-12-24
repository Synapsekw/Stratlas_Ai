import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import {
  InspectionDeliveryRevision,
  type InspectionPrintRevision,
  type Issue,
  type IpcRequest,
} from '@aio/schema';
import { z } from 'zod';
import { fileInside } from '@aio/project/fs';
import { buildInspectionPackage } from '@aio/project/package';
import {
  inspectionEvidence,
  issuesCsv,
  reviewExceptions,
  verifiedIssues,
} from '@aio/project/export';
import { dateShiftOf } from '@aio/workspace';
import { readIssues, readManifest } from '../project';
import { locationLine } from '../../renderer/flyability/locationCheck';

export interface DeliveryDeps {
  root: (projectId: string) => string | undefined;
  choose: (name: string, extension: string) => Promise<string | null>;
  print: (
    args: {
      projectId: string;
      issueRevision: string;
      issueIds: string[];
      outPath: string;
      kind: 'house' | 'register' | 'measurements-csv';
    },
    revision: InspectionPrintRevision,
  ) => Promise<void>;
  signOff: (
    projectId: string,
    issueIds: string[],
  ) => Promise<{
    shared: boolean;
    findings: { approved: number; total: number };
    approved: readonly unknown[];
    required: number;
  } | null>;
}
type Scope = Pick<InspectionDeliveryRevision, 'issueIds' | 'spaceIds'>;
export const fingerprint = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const revisionHome = 'report/revisions';
const attachment = z.object({
  kind: z.enum(['projectPdf', 'registerPdf', 'issuesCsv', 'measurementsCsv']),
  name: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^/\\:]+\.(pdf|csv)$/),
  bytes: z.number().int().positive(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
});
const recordSchema = z
  .object({
    schema: z.literal('quadrion.inspection-revision/1'),
    revision: InspectionDeliveryRevision,
    source: z.string(),
    attachments: z.array(attachment).min(3),
  })
  .strict();
export type RecordFile = z.infer<typeof recordSchema>;
export const series = (id: string) =>
  fingerprint(id.trim().normalize('NFC').toLowerCase()).slice(0, 24);
export const folder = (r: InspectionDeliveryRevision) =>
  series(r.reportId) + '-' + String(r.revision);
export function rootOf(deps: DeliveryDeps, projectId: string) {
  const root = deps.root(projectId);
  if (!root) throw Error('Open an editable inspection project first.');
  return root;
}
async function storage(root: string, create: boolean) {
  let dir = root;
  for (const part of revisionHome.split('/')) {
    dir = join(dir, part);
    if (create)
      await mkdir(dir).catch((e: unknown) => {
        if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) throw e;
      });
    const item = await lstat(dir).catch((e: unknown) => {
      if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return null;
      throw e;
    });
    if (!item) return null;
    if (!item.isDirectory() || item.isSymbolicLink())
      throw Error('The revision folder must be a local project directory.');
  }
  return dir;
}
export async function history(root: string) {
  const dir = await storage(root, false);
  if (!dir) return [];
  const out: RecordFile[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!/^[a-f0-9]{24}-[1-9]\d*$/.test(entry.name)) continue;
    const path = await fileInside(root, revisionHome + '/' + entry.name + '/revision.json');
    if (!path || !entry.isDirectory())
      throw Error('A report revision is unreadable. Restore it before issuing again.');
    const saved = recordSchema.parse(JSON.parse(await readFile(path, 'utf8')));
    if (
      folder(saved.revision) !== entry.name ||
      out.some((r) => r.revision.key === saved.revision.key)
    )
      throw Error('An inspection revision does not match its folder.');
    out.push(saved);
  }
  return out.sort(
    (a, b) =>
      b.revision.revision - a.revision.revision ||
      b.revision.issuedAt.localeCompare(a.revision.issuedAt),
  );
}
export function superseded(records: RecordFile[], r: InspectionDeliveryRevision) {
  return records.some(
    (s) => series(s.revision.reportId) === series(r.reportId) && s.revision.revision > r.revision,
  );
}

// Reuse digests only while the same file identity, length and both high-resolution
// change stamps match. A large room can contain gigabytes of shared video and scans.
export function fileDigests() {
  const memo = new Map<string, { stamp: string; hash: string }>();
  const stamp = async (file: string) => {
    const s = await stat(file, { bigint: true });
    return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
  };
  return async (file: string) => {
    const before = await stamp(file);
    const last = memo.get(file);
    if (last?.stamp === before) return last.hash;
    const h = createHash('sha256');
    for await (const b of createReadStream(file)) h.update(b as Buffer);
    if (before !== (await stamp(file)))
      throw Error('An evidence file changed while it was being read. Try again.');
    const hash = h.digest('hex');
    if (memo.size >= 8192) memo.clear();
    memo.set(file, { stamp: before, hash });
    return hash;
  };
}
type Digests = ReturnType<typeof fileDigests>;
export async function storedFile(
  root: string,
  saved: RecordFile,
  info: RecordFile['attachments'][number],
  digest: Digests,
) {
  const file = await fileInside(root, [revisionHome, folder(saved.revision), info.name].join('/'));
  if (!file || (await digest(file)) !== info.hash || (await stat(file)).size !== info.bytes)
    throw Error('An issued attachment is missing or has changed. Restore the original revision.');
  return file;
}

function authorise(issues: Issue[], missingPhotos: Set<string>, unavailableVideos: Set<string>) {
  const exceptions: string[] = [];
  for (const i of issues) {
    if (
      i.external?.source !== 'flyability' ||
      (i.status !== 'approved' && i.status !== 'closed') ||
      i.severity === 'uncertain'
    )
      throw Error(i.code + ' must be a rated, approved inspection finding.');
    for (const e of reviewExceptions(i, { missingPhotos, unavailableVideos }, locationLine)) {
      if (!e.decision || e.kind === 'missing-photo')
        throw Error(
          i.code +
            ' needs attention before issue (' +
            e.kind +
            '). Check the finding and its evidence.',
        );
      exceptions.push(
        i.code + ' · ' + e.kind + ' · ' + e.decision.outcome + ' · ' + e.decision.reason,
      );
    }
  }
  return exceptions;
}
export async function snapshot(
  deps: DeliveryDeps,
  digest: Digests,
  projectId: string,
  scope: Scope,
  expected?: string,
) {
  const root = rootOf(deps, projectId);
  const [m, i] = await Promise.all([readManifest(root), readIssues(root)]);
  if (!m.ok) throw Error(m.error);
  if (!i.ok) throw Error(i.error);
  const manifest = m.value;
  const issues = await verifiedIssues(i.value, new Set(scope.issueIds), expected);
  const rooms = new Set(scope.spaceIds);
  if (
    !issues.length ||
    issues.some((x) => !x.space || !rooms.has(x.space)) ||
    scope.spaceIds.some((id) => !issues.some((x) => x.space === id))
  )
    throw Error('Select at least one approved finding in each chosen room.');
  const files = await buildInspectionPackage(root, manifest, issues, {
    spaceIds: scope.spaceIds,
    photos: true,
    videos: true,
    paths: true,
    measurements: true,
    clouds: true,
  });
  const missingPhotos = new Set<string>(),
    unavailableVideos = new Set<string>();
  const names = new Set(files.members.map((m) => m.name));
  for (const issue of issues) {
    const photos = inspectionEvidence(manifest, issue);
    if (!photos.length || photos.some((p) => !p.src || !names.has(p.src)))
      missingPhotos.add(issue.id);
    const v = manifest.layers.find((l) => l.id === issue.external?.video?.layer);
    if (
      v?.kind !== 'video' ||
      !names.has('path' in v.src ? v.src.path : 'assets/sha256/' + v.src.hash)
    )
      unavailableVideos.add(issue.id);
  }
  const exceptions = authorise(issues, missingPhotos, unavailableVideos);
  const sign = await deps.signOff(projectId, scope.issueIds);
  if (
    sign?.shared &&
    (sign.findings.approved !== issues.length || sign.approved.length < sign.required)
  )
    throw Error('Current team approvals are required for the selected findings and report.');
  const signatures = [];
  for (const part of files.members)
    signatures.push([
      part.name,
      'data' in part
        ? createHash('sha256').update(part.data).digest('hex')
        : await digest(part.file),
    ]);
  // Also bind the local scan inputs of the PDF. It can need a registered fallback flight
  // which isn't itself intentionally offered to the recipient.
  const relevant = manifest.layers.filter(
    (l) => l.kind === 'pointcloud' && l.space && rooms.has(l.space),
  );
  for (const layer of relevant)
    if (layer.kind === 'pointcloud') {
      const name = 'path' in layer.src ? layer.src.path : 'assets/sha256/' + layer.src.hash;
      if (!names.has(name)) {
        const path = await fileInside(root, name);
        signatures.push([name, path ? await digest(path) : null]);
      }
    }
  const approval = sign?.shared ? { required: sign.required, approved: sign.approved } : null;
  const source = fingerprint({
    manifest: files.manifest,
    issues,
    signatures,
    missing: files.missing,
    approval,
    scans: relevant,
  });
  return { root, source, manifest, issues, exceptions };
}

export async function issueFiles(
  deps: DeliveryDeps,
  digest: Digests,
  req: IpcRequest<'delivery:issue'>,
) {
  const {
    projectId,
    issueIds,
    issueRevision,
    reportId,
    preparedBy,
    reviewedBy,
    approvedBy,
    reason,
    spaceIds,
  } = req;
  const current = await snapshot(deps, digest, projectId, req, issueRevision);
  const { root, manifest, issues, exceptions } = current;
  const prior = (await history(root)).find((s) => series(s.revision.reportId) === series(reportId));
  const revision = (prior?.revision.revision ?? 0) + 1;
  const data: InspectionPrintRevision = {
    reportId,
    revision,
    preparedBy,
    reviewedBy,
    approvedBy,
    reason,
    spaceIds,
    issuedAt: new Date().toISOString(),
    exceptions,
    ...(prior ? { previous: prior.revision.revision } : {}),
  };
  const rooms =
    manifest.spaces
      ?.filter((s) => spaceIds.includes(s.id))
      .map((s) => s.name)
      .join('-') ?? 'Inspection';
  const stem = (
    reportId +
    '-R' +
    String(revision).padStart(2, '0') +
    '-' +
    rooms.slice(0, 50)
  ).replace(/[^\p{L}\p{N}._-]+/gu, '-');
  const dir = await storage(root, true);
  if (!dir) throw Error('Cannot open revision folder.');
  const draft = await mkdtemp(join(dir, '.pending-'));
  try {
    const attachments: RecordFile['attachments'] = [];
    const print = async (kind: 'house' | 'register' | 'measurements-csv', file: string) =>
      deps.print({ projectId, issueIds, issueRevision, kind, outPath: file }, data);
    const add = async (
      kind: RecordFile['attachments'][number]['kind'],
      suffix: string,
      make: (file: string) => Promise<void>,
    ) => {
      const name = stem + suffix,
        file = join(draft, name);
      await make(file);
      attachments.push({ kind, name, bytes: (await stat(file)).size, hash: await digest(file) });
    };
    await add('projectPdf', '-Report.pdf', (file) => print('house', file));
    await add('registerPdf', '-Register.pdf', (file) => print('register', file));
    await add('issuesCsv', '-Findings.csv', (file) =>
      writeFile(
        file,
        issuesCsv({ manifest, issues, shiftOf: (id) => dateShiftOf(manifest, id) }),
        'utf8',
      ),
    );
    if (issues.some((i) => i.inspectionReview?.measurementId))
      await add('measurementsCsv', '-Measurements.csv', (file) => print('measurements-csv', file));
    const after = await snapshot(deps, digest, projectId, req, issueRevision);
    if (after.root !== root || after.source !== current.source)
      throw Error('The selected inspection changed while printing. Review it and issue again.');
    const rev: InspectionDeliveryRevision = {
      ...data,
      key: randomUUID(),
      issueIds,
      state: 'current',
      files: attachments.map((a) => a.name),
    };
    const record = recordSchema.parse({
      schema: 'quadrion.inspection-revision/1',
      revision: rev,
      source: current.source,
      attachments,
    });
    await writeFile(join(draft, 'revision.json'), JSON.stringify(record, null, 2) + '\n', 'utf8');
    // A competing issuer cannot replace a non-empty revision directory.
    await rename(draft, join(dir, folder(rev)));
    return rev;
  } catch (e) {
    await rm(draft, { recursive: true, force: true });
    throw e;
  }
}
