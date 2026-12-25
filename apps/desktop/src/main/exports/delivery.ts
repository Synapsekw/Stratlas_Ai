import { randomUUID } from 'node:crypto';
import { copyFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, isAbsolute } from 'node:path';
import {
  buildInspectionPackage,
  writeZip,
  volumeFreeBytes,
  type ZipMember,
} from '@aio/project/package';
import {
  PACKAGE_HEADER_FILE,
  PACKAGE_SCHEMA,
  PackageHeader,
  type IpcRequest,
  type IpcResponse,
} from '@aio/schema';
import {
  fileDigests,
  fingerprint,
  history,
  issueFiles,
  rootOf,
  snapshot,
  storedFile,
  superseded,
  type DeliveryDeps,
} from './deliveryRecords';

export type { DeliveryDeps } from './deliveryRecords';
import type { PackageSource } from '../project';
type AttachmentSource = Pick<PackageSource, 'archive' | 'header'>;
const attachmentPermissions = [
  ['-Report.pdf', 'report-pdf'],
  ['-Register.pdf', 'report-pdf'],
  ['-Findings.csv', 'issues-csv'],
  ['-Measurements.csv', 'files'],
] as const;

export function packageAttachments(pkg: AttachmentSource) {
  if (!pkg.header.delivery) return [];
  const files: string[] = [];
  for (const name of pkg.archive.entries.keys()) {
    const file = /^report\/([^/\\:]+)$/.exec(name)?.[1];
    if (!file) continue;
    const permission = attachmentPermissions.find(
      ([suffix]) => file.length > suffix.length && file.endsWith(suffix),
    );
    if (permission && pkg.header.exports.includes(permission[1])) files.push(file);
  }
  return files.sort();
}

export async function savePackageAttachment(
  pkg: AttachmentSource,
  file: string,
  choose: DeliveryDeps['choose'],
): Promise<IpcResponse<'delivery:save'>> {
  try {
    if (!packageAttachments(pkg).includes(file))
      throw Error('Saving this attachment is not permitted.');
    const extension = extname(file).slice(1);
    const path = await choose(file, extension);
    if (!path) return { ok: true, canceled: true };
    if (extname(path).toLowerCase() !== '.' + extension)
      throw Error('Choose a file ending in .' + extension + '.');
    const tmp = join(dirname(path), '.attachment-' + randomUUID() + '.tmp');
    try {
      await pkg.archive.copyTo('report/' + file, tmp);
      await rename(tmp, path);
      return { ok: true, canceled: false, path, bytes: (await stat(path)).size };
    } finally {
      await rm(tmp, { force: true });
    }
  } catch (e) {
    return failure(e);
  }
}

const failure = (e: unknown) => ({
  ok: false as const,
  error: e instanceof Error ? e.message : String(e),
});
const bytes = (entry: ZipMember) => ('file' in entry ? entry.size : entry.data.byteLength);
const json = (name: string, object: unknown): ZipMember => ({
  name,
  data: Buffer.from(JSON.stringify(object, null, 2) + '\n'),
});

async function output(root: string, path: string, extension: string) {
  if (extname(path).toLowerCase() !== '.' + extension)
    throw Error('Choose a file ending in .' + extension + '.');
  const rel = relative(await realpath(root), await realpath(dirname(path)));
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\'))
    throw Error('Save this copy outside the source project.');
  return join(dirname(path), '.delivery-' + randomUUID() + '.tmp');
}

export function createDelivery(deps: DeliveryDeps) {
  const digest = fileDigests();
  const busy = new Set<string>();
  async function exclusive<T>(id: string, operation: () => Promise<T>) {
    const key = rootOf(deps, id);
    if (busy.has(key)) throw Error('A report is being issued or exported. Wait for it to finish.');
    busy.add(key);
    try {
      return await operation();
    } finally {
      busy.delete(key);
    }
  }
  async function plan(req: IpcRequest<'delivery:preview'>) {
    const { projectId, options, key } = req;
    const root = rootOf(deps, projectId);
    const records = await history(root);
    const saved = records.find((s) => s.revision.key === key);
    if (!saved || superseded(records, saved.revision))
      throw Error('Choose the latest issued revision.');
    const rev = saved.revision;
    const current = await snapshot(deps, digest, projectId, rev, req.issueRevision);
    if (current.source !== saved.source)
      throw Error('The selected inspection has changed. Review it and issue a new revision.');
    const selected = await buildInspectionPackage(root, current.manifest, current.issues, {
      ...options,
      spaceIds: rev.spaceIds,
    });
    const { missing, omitted } = selected;
    const extra: ZipMember[] = [];
    for (const info of saved.attachments) {
      if (!options[info.kind]) {
        omitted.push(info.name + ' omitted.');
        continue;
      }
      const name = 'report/' + info.name;
      try {
        const file = await storedFile(root, saved, info, digest);
        extra.push({ name, file, size: info.bytes });
      } catch {
        missing.push('Restore the issued ' + info.name + ' or leave it out.');
      }
    }
    if (options.measurementsCsv && !saved.attachments.some((a) => a.kind === 'measurementsCsv'))
      omitted.push('No linked measurements for this revision.');
    const { reportId, revision, issuedAt } = rev;
    const { photos, videos, clouds, paths, measurements } = options;
    const header = PackageHeader.parse({
      schema: PACKAGE_SCHEMA,
      projectId: selected.manifest.id,
      createdAt: new Date().toISOString(),
      readOnly: true,
      editPolicy: 'forbid',
      aiPolicy: options.allowAi ? 'allow' : 'forbid',
      exports: options.exports,
      excludedLayers: selected.excludedLayers,
      delivery: {
        reportId,
        revision,
        issuedAt,
        photos,
        videos,
        paths,
        clouds,
        measurements,
        omitted,
      },
      welcome: {
        message:
          reportId +
          ' · Revision ' +
          String(revision) +
          ' · ' +
          String(rev.spaceIds.length) +
          ' room(s) · ' +
          String(rev.issueIds.length) +
          ' finding(s)',
      },
    });
    const members = [
      json(PACKAGE_HEADER_FILE, header),
      json('manifest.json', selected.manifest),
      ...selected.members,
      ...extra,
    ];
    const files = members.map((m) => ({ path: m.name, bytes: bytes(m) }));
    if (new Set(files.map((f) => f.path.toLowerCase())).size !== files.length)
      throw Error('Two delivery files have the same name.');
    const token = fingerprint({
      key,
      source: current.source,
      options,
      files,
      omitted,
      missing,
      manifest: selected.manifest,
    });
    return {
      root,
      members,
      files,
      missing,
      omitted,
      token,
      name: saved.attachments[0]?.name.replace(/-Report\.pdf$/i, '') ?? 'Inspection',
    };
  }
  return {
    async list({ projectId }: IpcRequest<'delivery:list'>): Promise<IpcResponse<'delivery:list'>> {
      try {
        const root = rootOf(deps, projectId);
        const records = await history(root);
        const revisions = [];
        for (const saved of records) {
          const rev = { ...saved.revision };
          if (superseded(records, rev)) rev.state = 'superseded';
          else {
            try {
              const now = await snapshot(deps, digest, projectId, rev);
              rev.state = now.source === saved.source ? 'current' : 'stale';
            } catch {
              rev.state = 'stale';
            }
          }
          revisions.push(rev);
        }
        return { ok: true, revisions };
      } catch (e) {
        return failure(e);
      }
    },
    async issue(req: IpcRequest<'delivery:issue'>): Promise<IpcResponse<'delivery:issue'>> {
      try {
        return {
          ok: true,
          revision: await exclusive(req.projectId, () => issueFiles(deps, digest, req)),
        };
      } catch (e) {
        return failure(e);
      }
    },
    async preview(req: IpcRequest<'delivery:preview'>): Promise<IpcResponse<'delivery:preview'>> {
      try {
        const { files, missing, omitted, token } = await plan(req);
        return { ok: true, files, missing, omitted, token };
      } catch (e) {
        return failure(e);
      }
    },
    async export(req: IpcRequest<'delivery:export'>): Promise<IpcResponse<'delivery:export'>> {
      try {
        return await exclusive(req.projectId, async () => {
          if (req.options.encrypted && (!req.passphrase || req.passphrase.length < 8))
            throw Error('Use at least 8 characters for the package passphrase.');
          if (!req.options.encrypted && req.passphrase !== undefined)
            throw Error('Check the package encryption setting.');
          const check = async () => {
            const draft = await plan(req);
            if (draft.token !== req.token)
              throw Error('The delivery has changed. Preview it again.');
            if (draft.missing.length) throw Error(draft.missing.join(' '));
            return draft;
          };
          const preview = await check();
          const path = await deps.choose(preview.name + '.aio', 'aio');
          if (!path) return { ok: true as const, canceled: true };
          const tmp = await output(preview.root, path, 'aio');
          const free = await volumeFreeBytes(dirname(path));
          const required = preview.files.reduce((s, f) => s + f.bytes + 512, 65536);
          if (free !== undefined && free < required)
            throw Error('Not enough disk space for the selected package.');
          const ready = await check();
          try {
            const result = await writeZip(
              tmp,
              ready.members,
              req.passphrase ? { passphrase: req.passphrase } : {},
            );
            await check();
            await rename(tmp, path);
            return { ok: true as const, canceled: false, path, bytes: result.bytes };
          } finally {
            await rm(tmp, { force: true });
          }
        });
      } catch (e) {
        return failure(e);
      }
    },
    async save(req: IpcRequest<'delivery:save'>): Promise<IpcResponse<'delivery:save'>> {
      try {
        const root = rootOf(deps, req.projectId);
        const saved = (await history(root)).find((s) => s.revision.key === req.key);
        const info = saved?.attachments.find((a) => a.name === req.file);
        if (!saved || !info)
          throw Error('The requested attachment does not belong to this revision.');
        const extension = extname(info.name).slice(1);
        const path = await deps.choose(basename(info.name), extension);
        if (!path) return { ok: true, canceled: true };
        const tmp = await output(root, path, extension);
        const file = await storedFile(root, saved, info, digest);
        try {
          await copyFile(file, tmp);
          if ((await digest(tmp)) !== info.hash)
            throw Error('The issued file changed while saving.');
          await rename(tmp, path);
          return { ok: true, canceled: false, path, bytes: (await stat(path)).size };
        } finally {
          await rm(tmp, { force: true });
        }
      } catch (e) {
        return failure(e);
      }
    },
  };
}
