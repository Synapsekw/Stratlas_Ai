// @vitest-environment jsdom
import type { ReportTextFile } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spacesManifest } from '../../../../../../packages/project/src/export/spaceFixtures';
import { diskChanged, reloadFromDisk } from '../../diskChanged';
import { flushVolumetricText } from './textOutputs';
import { useVolumetric, type VolumetricEditor } from './useVolumetric';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../../shell', () => ({ bridge: { call } }));
vi.mock('../../author', () => ({ authorName: () => 'Surveyor' }));
vi.mock('./savedModel', () => ({
  savedVolumetricModel: () => Promise.resolve({ ok: false, error: 'No figures here' }),
}));
vi.mock('../../modeller', () => ({
  modeller: { getState: () => ({ refresh: () => Promise.resolve(), model: null }) },
}));

const CONFLICT = 'report/volumetric.json was changed by someone else since you opened it.';
interface Reply {
  ok: boolean;
  error?: string;
}
let editor: VolumetricEditor;
let root: Root | undefined;
let write: (projectId: string) => Promise<Reply>;
let writes: string[] = [];
let openFails = false;
let sequence = 0;
let id = '';

const open = (projectId: string) => {
  workspace.setState({
    project: { id: projectId, root: `C:/${projectId}`, manifest: spacesManifest() },
  } as never);
};
function Probe({ projectId }: { projectId: string }) {
  const value = useVolumetric({ projectId, dataKey: '', customer: null, companyName: null });
  useEffect(() => {
    editor = value;
  });
  return null;
}
const mount = async (projectId: string) => {
  open(projectId);
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root?.render(<Probe projectId={projectId} />);
    await Promise.resolve();
  });
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    // the edits are read (this fixture has no figures, so the editor itself is never ready)
    expect(call.mock.calls.some(([c]) => c === 'report:readText')).toBe(true);
  });
};
const unmount = async () => {
  await act(async () => {
    root?.unmount();
    await Promise.resolve();
  });
  root = undefined;
};
/** Leave the editor with a draft whose write is then refused. */
const closeWithFailure = async (projectId: string) => {
  await mount(projectId);
  act(() => {
    editor.setText('title', 'Local draft');
  });
  write = () => Promise.resolve({ ok: false, error: CONFLICT });
  await unmount();
  await expect(flushVolumetricText(projectId)).rejects.toThrow(CONFLICT);
};

beforeEach(() => {
  id = `text-reload-${String(++sequence)}`;
  writes = [];
  openFails = false;
  write = () => Promise.resolve({ ok: true });
  call.mockImplementation(
    async (channel: string, req: { projectId: string; file: ReportTextFile }) => {
      if (channel === 'report:readText')
        return { ok: true, value: { ok: true, file: null, readOnly: false } };
      if (channel === 'report:writeText') {
        writes.push(req.projectId);
        return { ok: true, value: await write(req.projectId) };
      }
      if (channel === 'project:open')
        return {
          ok: true,
          value: openFails
            ? { ok: false, error: 'Folder offline' }
            : { ok: true, manifest: spacesManifest(), issues: [] },
        };
      return { ok: false, error: `unexpected ${channel}` };
    },
  );
});
afterEach(async () => {
  if (root) await unmount();
  diskChanged.getState().dismiss();
});

it('Reload with the editor closed drops the refused draft: output and reopening use the disk', async () => {
  await closeWithFailure(id);
  await reloadFromDisk();
  expect(diskChanged.getState().error).toBeNull();
  const attempts = writes.length;
  await expect(flushVolumetricText(id)).resolves.toBeUndefined();
  expect(writes).toHaveLength(attempts);
  await mount(id);
  expect(editor.texts.title.text).not.toBe('Local draft');
  expect(editor.saveError).toBeNull();
});

it('a failed Reload keeps the draft', async () => {
  await closeWithFailure(id);
  openFails = true;
  await reloadFromDisk();
  expect(diskChanged.getState().error).toBe('Folder offline');
  await mount(id);
  expect(editor.texts.title.text).toBe('Local draft');
});

it('Reload leaves the refused draft of another project alone', async () => {
  const other = `${id}-other`;
  await closeWithFailure(other);
  await closeWithFailure(id);
  await reloadFromDisk();
  await mount(other);
  expect(editor.texts.title.text).toBe('Local draft');
});

it('Reload waits for a write already issued and starts no other', async () => {
  await mount(id);
  let release: (r: Reply) => void = () => undefined;
  write = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  act(() => {
    editor.setText('title', 'Issued');
  });
  await unmount();
  await vi.waitFor(() => {
    expect(writes).toHaveLength(1);
  });
  const reloads = diskChanged.getState().reloads;
  const reloading = reloadFromDisk();
  await new Promise((r) => setTimeout(r, 20));
  expect(diskChanged.getState().reloads).toBe(reloads);
  release({ ok: false, error: CONFLICT });
  await reloading;
  expect(diskChanged.getState().reloads).toBe(reloads + 1);
  expect(diskChanged.getState().message).toBeNull();
  expect(writes).toHaveLength(1);
});
