// @vitest-environment jsdom
import { volumetricModel } from '@aio/project/export';
import { emptyMeasurements, ProjectManifest, type ReportTextFile } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { measureStore } from '../../survey/measureStore';
import { flushVolumetricText } from './textOutputs';
import { useVolumetric, type VolumetricEditor, type VolumetricOptions } from './useVolumetric';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { call, disk, reportIfChangedOnDisk } = vi.hoisted(() => ({
  call: vi.fn(),
  disk: { reloads: 0 },
  reportIfChangedOnDisk: vi.fn(),
}));

vi.mock('../../shell', () => ({ bridge: { call } }));
vi.mock('../../author', () => ({ authorName: () => 'Surveyor' }));
vi.mock('../../diskChanged', () => ({
  reportIfChangedOnDisk,
  diskChanged: { getState: () => disk },
  CHANGED_ON_DISK_PHRASE: 'was changed by someone else since you opened it.',
  useDiskChanged: (pick: (s: { reloads: number }) => unknown) => pick(disk),
}));

const priorWorkspace = workspace.getState();
const priorMeasurements = measureStore.getState();
const revision = 'a'.repeat(64);
const model = volumetricModel({
  captures: [{ id: 'date-1', date: '2026-01-01', label: 'Survey' }],
  piles: [],
  project: { name: 'Demo yard', customer: null, site: null, crs: 'EPSG:32639' },
  method: { cellM: 0.1, gsdCm: null, siteDensityTPerM3: null },
  frame: null,
});
interface Write {
  projectId: string;
  file: ReportTextFile;
}
interface Reply {
  ok: boolean;
  error?: string;
}
const writes: Write[] = [];
let write: (value: Write) => Promise<Reply>;
let root: Root | undefined;
let editor: VolumetricEditor;
let sequence = 0;
let options: VolumetricOptions;
let saved: ReportTextFile | null;

function Probe(props: VolumetricOptions) {
  const value = useVolumetric(props);
  useEffect(() => {
    editor = value;
  });
  return null;
}
async function render(opts = options) {
  const id = opts.projectId;
  if (id === null) throw new Error('This fixture needs an open project');
  if (workspace.getState().project?.id !== id) {
    const manifest = ProjectManifest.parse({
      schema: 'aio.project/1',
      id,
      name: 'Demo yard',
      type: 'volumetric',
      crs: { epsg: 32639 },
      origin: [0, 0, 0],
      captures: [{ id: 'date-1', date: '2026-01-01', label: 'Survey' }],
      layers: [],
      severityModels: [],
      classCatalogues: [],
    });
    workspace.setState({ project: { id, root: 'C:/' + id, manifest } });
    const file = emptyMeasurements();
    measureStore.setState({
      projectId: id,
      status: 'ready',
      file,
      savedText: JSON.stringify(file),
      saving: false,
      readOnly: false,
      autosave: false,
      resultsUnwritten: false,
    });
  }
  root ??= createRoot(document.createElement('div'));
  await act(async () => {
    root?.render(<Probe {...opts} />);
    await Promise.resolve();
  });
}
function holdWrite() {
  let resolve: (reply: Reply) => void = () => undefined;
  const promise = new Promise<Reply>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.useFakeTimers();
  disk.reloads = 0;
  saved = null;
  options = {
    projectId: `text-save-${++sequence}`,
    dataKey: 'data',
    customer: null,
    companyName: null,
  };
  writes.length = 0;
  write = () => Promise.resolve({ ok: true });
  call.mockReset();
  call.mockImplementation(async (channel: string, req: Write) => {
    if (channel === 'report:readText')
      return { ok: true, value: { ok: true, file: saved, readOnly: false } };
    if (channel === 'survey:readMeasurements')
      return {
        ok: true,
        value: { ok: true, file: emptyMeasurements(), readOnly: false, revision },
      };
    if (channel === 'report:volumetricModel') return { ok: true, value: { ok: true, model } };
    if (channel === 'report:writeText') {
      writes.push(req);
      return { ok: true, value: await write(req) };
    }
    return { ok: false, error: `unexpected ${channel}` };
  });
});
afterEach(async () => {
  write = () => Promise.resolve({ ok: true });
  await act(async () => {
    root?.unmount();
    await Promise.resolve();
  });
  root = undefined;
  workspace.setState(priorWorkspace, true);
  measureStore.setState(priorMeasurements, true);
  vi.useRealTimers();
});

describe('volumetric report persistence', () => {
  it('gives an explicit failure when a write refusal has no detailed message', async () => {
    await render();
    write = () => Promise.resolve({ ok: false });
    act(() => {
      editor.setText('title', 'Retain this draft');
    });
    await act(async () => {
      await expect(editor.flush()).rejects.toThrow('The report edits were not saved.');
    });
  });
  it('joins the write already in progress before export can continue', async () => {
    await render();
    const hold = holdWrite();
    write = () => hold.promise;
    let first = Promise.resolve();
    let second = Promise.resolve();
    let secondDone = false;
    await act(async () => {
      editor.setText('title', 'Await the accepted title');
      first = editor.flush();
      second = editor.flush().then(() => {
        secondDone = true;
      });
      await Promise.resolve();
    });
    const completedBeforeDisk = secondDone;
    await act(async () => {
      hold.resolve({ ok: true });
      await Promise.all([first, second]);
    });
    expect(completedBeforeDisk).toBe(false);
    expect(writes).toHaveLength(1);
  });

  it('rejects a failed flush and retries the retained text', async () => {
    await render();
    write = () => Promise.resolve({ ok: false, error: 'Disk is locked.' });
    act(() => {
      editor.setText('intro', 'Keep this edit');
    });
    let failure: unknown;
    await act(async () => {
      try {
        await editor.flush();
      } catch (e) {
        failure = e;
      }
    });
    expect(editor.saveState).toBe('error');
    write = () => Promise.resolve({ ok: true });
    await act(async () => editor.flush());
    expect(failure).toBeInstanceOf(Error);
    expect(writes).toHaveLength(2);
    expect(writes[1]?.file.parts.intro?.versions.at(-1)?.text).toBe('Keep this edit');
    expect(editor.saveState).toBe('saved');
  });

  it('saves a later edit before a pending export flush resolves', async () => {
    await render();
    const hold = holdWrite();
    write = () => (writes.length === 1 ? hold.promise : Promise.resolve({ ok: true }));
    let pending = Promise.resolve();
    await act(async () => {
      editor.setText('title', 'First');
      pending = editor.flush();
      await Promise.resolve();
    });
    act(() => {
      editor.setText('title', 'Later');
    });
    await act(async () => {
      hold.resolve({ ok: true });
      await pending;
    });
    const atFlush = writes.map((w) => w.file.parts.title?.versions.at(-1)?.text);
    expect(atFlush).toEqual(['First', 'Later']);
    expect(editor.saveState).toBe('saved');
  });

  it('writes the old project before switching and never sends its text to the new project', async () => {
    await render();
    act(() => {
      editor.setText('intro', 'First project draft');
    });
    await render({ ...options, projectId: `${options.projectId}-other` });
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(writes).toHaveLength(1);
    expect(writes[0]?.projectId).toBe(options.projectId);
    expect(editor.texts.intro.text).toBe('');
  });

  it('does not hold the next project behind a delayed write for the previous project', async () => {
    await render();
    const hold = holdWrite();
    write = () => hold.promise;
    act(() => {
      editor.setText('title', 'Old project');
    });
    await render({ ...options, projectId: `${options.projectId}-other` });
    const nextReady = editor.ready;
    expect(call).toHaveBeenCalledWith('report:volumetricModel', {
      projectId: `${options.projectId}-other`,
      measurementRevision: revision,
    });
    await act(async () => {
      hold.resolve({ ok: true });
      await Promise.resolve();
    });
    expect(nextReady).toBe(true);
    expect(editor.texts.title.text).not.toBe('Old project');
  });

  it('retains a failed draft when the editor closes and reopens', async () => {
    await render();
    write = () => Promise.resolve({ ok: false, error: 'Disk is locked.' });
    act(() => {
      editor.setText('closing', 'Retry after reopening');
    });
    await act(async () => {
      await editor.flush().catch(() => undefined);
    });
    await act(async () => {
      root?.unmount();
      await Promise.resolve();
    });
    root = undefined;
    await render();
    const recovered = editor.texts.closing.text;
    write = () => Promise.resolve({ ok: true });
    await act(async () => editor.flush());
    expect(recovered).toBe('Retry after reopening');
    expect(writes.at(-1)?.file.parts.closing?.versions.at(-1)?.text).toBe('Retry after reopening');
  });

  it('explicit reload discards failed local edits without retrying over the disk version', async () => {
    await render();
    act(() => {
      editor.setText('title', 'External title');
    });
    saved = editor.file;
    act(() => {
      editor.setText('title', 'Local unsaved title');
    });
    write = () => Promise.resolve({ ok: false, error: 'Changed on disk.' });
    await act(async () => editor.flush().catch(() => undefined));
    const attempts = writes.length;
    disk.reloads++;
    await render();
    expect(editor.texts.title.text).toBe('External title');
    expect(writes).toHaveLength(attempts);
  });

  it('reopening a failed draft does not acknowledge an external revision for writing', async () => {
    await render();
    act(() => {
      editor.setText('title', 'External title');
    });
    const external = editor.file;
    act(() => {
      editor.setText('title', 'Local draft');
    });
    write = () => Promise.resolve({ ok: false, error: 'Disk locked.' });
    await act(async () => editor.flush().catch(() => undefined));
    await act(async () => {
      root?.unmount();
      await Promise.resolve();
    });
    root = undefined;
    saved = external;
    await render();
    const attempts = writes.length;
    write = () => Promise.resolve({ ok: true });
    await act(async () => {
      await expect(editor.flush()).rejects.toThrow(/changed by someone else/);
    });
    expect(writes).toHaveLength(attempts);
    expect(editor.texts.title.text).toBe('Local draft');
  });

  it('waits for an issued write before reading the reopened editor', async () => {
    await render();
    const hold = holdWrite();
    write = async (req) => {
      const reply = await hold.promise;
      if (reply.ok) saved = req.file;
      return reply;
    };
    act(() => {
      editor.setText('title', 'Accepted while closed');
    });
    await act(async () => {
      root?.unmount();
      await Promise.resolve();
    });
    root = undefined;
    const reads = call.mock.calls.filter(([channel]) => channel === 'report:readText').length;
    await render();
    expect(call.mock.calls.filter(([channel]) => channel === 'report:readText')).toHaveLength(
      reads,
    );
    await act(async () => {
      hold.resolve({ ok: true });
      await Promise.resolve();
    });
    expect(editor.texts.title.text).toBe('Accepted while closed');
  });

  it('keeps a late conflict with its draft instead of offering to reload a different project', async () => {
    await render();
    const hold = holdWrite();
    write = () => hold.promise;
    act(() => {
      editor.setText('title', 'Keep the first project draft');
    });
    await render({ ...options, projectId: 'other-project' });
    expect(writes).toHaveLength(1);
    const error = 'Report text was changed by someone else since you opened it.';
    reportIfChangedOnDisk.mockClear();
    hold.resolve({ ok: false, error });
    await vi.advanceTimersByTimeAsync(0);
    expect(reportIfChangedOnDisk).not.toHaveBeenCalled();
    expect(editor.saveError).toBeNull();
    expect(editor.texts.title.text).not.toBe('Keep the first project draft');

    await render();
    expect(editor.texts.title.text).toBe('Keep the first project draft');
    expect(editor.saveError).toBe(error);
    expect(reportIfChangedOnDisk).toHaveBeenCalledWith(error);
  });
  it('reports a disk conflict when a write finishes after the editor unmounts', async () => {
    await render();
    const hold = holdWrite();
    write = () => hold.promise;
    act(() => {
      editor.setText('title', 'Pending title');
    });
    await act(async () => {
      root?.unmount();
      await Promise.resolve();
    });
    root = undefined;
    expect(writes).toHaveLength(1);
    const error = 'Report text was changed by someone else since you opened it.';
    reportIfChangedOnDisk.mockClear();
    hold.resolve({ ok: false, error });
    await vi.advanceTimersByTimeAsync(0);
    expect(reportIfChangedOnDisk).toHaveBeenCalledWith(error);
  });
  it('non-editor output flush rejects a retained failure and retries before export', async () => {
    await render();
    act(() => {
      editor.setText('title', 'Do not export the old title');
    });
    write = () => Promise.resolve({ ok: false, error: 'Disk locked.' });
    await act(async () => {
      root?.unmount();
      await Promise.resolve();
    });
    root = undefined;
    const projectId = options.projectId ?? '';
    await expect(flushVolumetricText(projectId)).rejects.toThrow('Disk locked.');
    write = () => Promise.resolve({ ok: true });
    await flushVolumetricText(projectId);
    expect(writes.at(-1)?.file.parts.title?.versions.at(-1)?.text).toBe(
      'Do not export the old title',
    );
  });
});
