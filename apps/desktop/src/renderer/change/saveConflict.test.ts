// @vitest-environment jsdom
import { changeStore, createChangeStore } from '@aio/change';
import { ChangeSet, type AioBridge } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spacesManifest } from '../../../../../packages/project/src/export/spaceFixtures';
import { registerChangeIpc } from '../../main/change';
import { collectHandlers } from '../../main/notYet';
import { diskChanged, reloadFromDisk } from '../diskChanged';

vi.mock('../shell', () => ({
  bridge: {
    call: async (channel: never, request: never) => ({
      ok: true,
      value: await (globalThis as unknown as { aio: AioBridge }).aio.invoke(channel, request),
    }),
  },
}));
vi.mock('../modeller', () => ({
  modeller: { getState: () => ({ refresh: () => Promise.resolve() }) },
}));

const original = ChangeSet.parse({
  schema: 'aio.change/1',
  id: 'd1-d2-raster',
  from: 'd1',
  to: 'd2',
  producer: 'change.raster',
  createdAt: '2026-10-06T08:00:00Z',
  items: [
    {
      kind: 'region',
      id: 'region:0001',
      verdict: 'changed',
      method: 'image',
      score: 0.4,
      outlineLocal: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 0, 2],
      ],
    },
  ],
});
const newer = ChangeSet.parse({
  ...original,
  createdAt: '2026-10-07T08:00:00Z',
  items: [
    {
      ...original.items[0],
      outlineLocal: [
        [20, 0, 20],
        [22, 0, 20],
        [22, 0, 22],
      ],
    },
  ],
});
const review = {
  status: 'dismissed' as const,
  by: 'me',
  at: '2026-10-06T09:00:00Z',
  note: 'Keep this failed edit',
};
const selected = { setId: original.id, itemId: 'region:0001' };
let root: string;
let path: string;
let handlers: ReturnType<typeof collectHandlers>;
let beforeWrite: (() => Promise<void>) | undefined;

beforeEach(async () => {
  diskChanged.setState({ message: null, error: null });
  root = await mkdtemp(join(tmpdir(), 'aio-change-conflict-'));
  path = join(root, 'change', `${original.id}.json`);
  await mkdir(join(root, 'change'));
  await writeFile(path, JSON.stringify(original));
  handlers = collectHandlers((handle) => {
    registerChangeIpc({
      handle,
      registry: {
        root: () => root,
        package: () => undefined,
      },
    });
  });
  beforeWrite = undefined;
  vi.stubGlobal('aio', {
    invoke: async (channel: never, request: never) => {
      if (channel === 'change:write') await beforeWrite?.();
      return channel === 'project:open'
        ? { ok: true, manifest: spacesManifest(), issues: [] }
        : handlers.call(channel, request);
    },
  });
});

afterEach(async () => {
  await changeStore.getState().load(null);
  workspace.setState({ project: null });
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

describe('review conflicts through real main change handlers', () => {
  it('cannot retry over a replacement after a background list/reload', async () => {
    const store = createChangeStore();
    await store.getState().load('p');
    const bytes = JSON.stringify(newer);
    await writeFile(path, bytes); // An external writer must not update main's SeenFiles.
    expect(await store.getState().review(selected, review)).toBe(false);
    await store.getState().load('p');
    const token = store.getState().captureSaveRevision('p');
    if (!token.ok) throw new Error(token.error);
    expect((await store.getState().flushSaves(token.value)).ok).toBe(false);
    expect(await readFile(path, 'utf8')).toBe(bytes);
    expect(store.getState().sets[original.id]?.items[0]?.review).toEqual(review);
    expect(store.getState().unsaved).toBe(true);
  });

  it.each(['change:list', 'change:read'] as const)(
    'does not authorize an old local edit through unrelated %s',
    async (channel) => {
      const store = createChangeStore();
      await store.getState().load('p');
      const bytes = JSON.stringify(newer);
      await writeFile(path, bytes);
      if (channel === 'change:list') await handlers.call(channel, { projectId: 'p' });
      else await handlers.call(channel, { projectId: 'p', id: original.id });
      expect(await store.getState().review(selected, review)).toBe(false);
      expect(await readFile(path, 'utf8')).toBe(bytes);
    },
  );

  it('explicit conflict Reload reads the newer generation and clears the failed edit', async () => {
    await changeStore.getState().load('reload-project');
    workspace.setState({ project: { id: 'reload-project', root, manifest: spacesManifest() } });
    await writeFile(path, JSON.stringify(newer));
    expect(await changeStore.getState().review(selected, review)).toBe(false);
    await reloadFromDisk();
    expect(changeStore.getState().sets[original.id]).toEqual(newer);
    expect(changeStore.getState().unsaved).toBe(false);
    expect(changeStore.getState().error).toBeNull();
    expect(diskChanged.getState().error).toBeNull();
  });

  it('keeps failed edits when an explicit reload cannot parse the replacement', async () => {
    const store = createChangeStore();
    await store.getState().load('p');
    await writeFile(path, JSON.stringify(newer));
    expect(await store.getState().review(selected, review)).toBe(false);
    await writeFile(path, '{bad JSON');
    await store.getState().load('p', { discardUnsaved: true });
    expect(store.getState().sets[original.id]?.items[0]?.review).toEqual(review);
    expect(store.getState().unsaved).toBe(true);
    expect(store.getState().error).toContain('could not be read');
    expect(await readFile(path, 'utf8')).toBe('{bad JSON');
  });

  it('advances the original basis through its own queued writes', async () => {
    const store = createChangeStore();
    await store.getState().load('p');
    const first = store.getState().review(selected, review);
    const last = { ...review, note: 'Latest queued note' };
    const second = store.getState().review(selected, last);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(ChangeSet.parse(JSON.parse(await readFile(path, 'utf8'))).items[0]?.review).toEqual(
      last,
    );
    expect(store.getState().unsaved).toBe(false);
  });

  it('retries a transient failure when the saved bytes are still the loaded version', async () => {
    const store = createChangeStore();
    await store.getState().load('p');
    beforeWrite = () => Promise.reject(new Error('Temporary disk failure'));
    expect(await store.getState().review(selected, review)).toBe(false);
    expect(await readFile(path, 'utf8')).toBe(JSON.stringify(original));
    beforeWrite = undefined;
    const token = store.getState().captureSaveRevision('p');
    if (!token.ok) throw new Error(token.error);
    expect((await store.getState().flushSaves(token.value)).ok).toBe(true);
    expect(ChangeSet.parse(JSON.parse(await readFile(path, 'utf8'))).items[0]?.review).toEqual(
      review,
    );
  });

  it('finishes the old queue before explicitly loading the newer generation', async () => {
    const store = createChangeStore();
    await store.getState().load('p');
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    beforeWrite = () => gate;
    const saving = store.getState().review(selected, review);
    const bytes = JSON.stringify(newer);
    await writeFile(path, bytes);
    const loading = store.getState().load('p', { discardUnsaved: true });
    expect(store.getState().unsaved).toBe(true);
    release();
    expect(await saving).toBe(false);
    await loading;
    expect(store.getState().sets[original.id]).toEqual(newer);
    expect(store.getState().unsaved).toBe(false);
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });

  it('refuses an external replacement between its queued writes despite another read', async () => {
    const store = createChangeStore();
    await store.getState().load('p');
    let count = 0;
    const bytes = JSON.stringify(newer);
    beforeWrite = async () => {
      if (++count === 2) {
        await writeFile(path, bytes);
        await handlers.call('change:read', { projectId: 'p', id: original.id });
      }
    };
    const first = store.getState().review(selected, review);
    const last = { ...review, note: 'Latest queued note' };
    const second = store.getState().review(selected, last);
    expect(await Promise.all([first, second])).toEqual([true, false]);
    expect(await readFile(path, 'utf8')).toBe(bytes);
    expect(store.getState().sets[original.id]?.items[0]?.review).toEqual(last);
    expect(store.getState().unsaved).toBe(true);
  });

  it('returns actual saved-byte revisions before and after saving an inferred legacy scope', async () => {
    const scoped = { ...original, id: 'd1-d2-raster-area-pad' };
    const scopedPath = join(root, 'change', `${scoped.id}.json`);
    const bytes = JSON.stringify(scoped);
    await writeFile(scopedPath, bytes);
    const store = createChangeStore();
    await store.getState().load('p');
    expect(store.getState().sets[scoped.id]?.scope?.id).toBe('pad');
    const first = store.getState().captureSaveRevision('p');
    if (!first.ok) throw new Error(first.error);
    const flushed = await store.getState().flushSaves(first.value);
    if (!flushed.ok) throw new Error(flushed.error);
    expect(flushed.revisions.find((r) => r.path === `change/${scoped.id}.json`)?.revision).toBe(
      createHash('sha256').update(bytes).digest('hex'),
    );
    const saving = store.getState().review({ ...selected, setId: scoped.id }, review);
    const second = store.getState().captureSaveRevision('p');
    if (!second.ok) throw new Error(second.error);
    const saved = await store.getState().flushSaves(second.value);
    expect(await saving).toBe(true);
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.revisions.find((r) => r.path === `change/${scoped.id}.json`)?.revision).toBe(
      createHash('sha256')
        .update(await readFile(scopedPath))
        .digest('hex'),
    );
    expect(store.getState().verifySaved(second.value)).toEqual({ ok: true });
  });
});
