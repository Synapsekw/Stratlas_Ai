import type { ReportTextFile } from '@aio/schema';
import { describe, expect, it, vi } from 'vitest';
import { editText } from './editorModel';
import { createReportTextSave } from './textSave';

const first = () => editText(null, 'title', 'First title');
const later = (file: ReportTextFile) => editText(file, 'title', 'Later title');
function deferred() {
  let resolve: (error: string | null) => void = () => undefined;
  const promise = new Promise<string | null>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('report text save session', () => {
  it('retires queued edits on reload but waits for the write already issued', async () => {
    const hold = deferred();
    const write = vi.fn(() => hold.promise);
    const save = createReportTextSave(null, { write });
    const file = first();
    save.edit(file);
    const exporting = save.flush();
    await Promise.resolve();
    save.edit(later(file));
    save.discard('Report reloaded.');
    let settled = false;
    const wait = save.settled().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    hold.resolve(null);
    await wait;
    expect(await exporting).toBe('Report reloaded.');
    expect(await save.flush()).toBe('Report reloaded.');
    expect(write).toHaveBeenCalledTimes(1);
    expect(save.snapshot.pending).toBe(false);
  });

  it('waiting for a failed writer never starts a retry', async () => {
    const write = vi.fn().mockResolvedValue('Disk locked.');
    const save = createReportTextSave(null, { write });
    save.edit(first());
    await save.flush();
    await save.settled();
    expect(write).toHaveBeenCalledTimes(1);
    expect(save.snapshot.pending).toBe(true);
  });

  it('makes concurrent flushes wait for the same actual write', async () => {
    const hold = deferred();
    const write = vi.fn(() => hold.promise);
    const save = createReportTextSave(null, { write });
    save.edit(first());
    const a = save.flush();
    let done = false;
    const b = save.flush().then((error) => {
      done = true;
      return error;
    });
    await Promise.resolve();
    expect(write).toHaveBeenCalledTimes(1);
    expect(done).toBe(false);
    expect(save.snapshot.pending).toBe(true);
    hold.resolve(null);
    expect(await a).toBeNull();
    expect(await b).toBeNull();
    expect(save.snapshot).toMatchObject({ state: 'saved', pending: false, error: null });
  });

  it('retains a refused edit and retries it explicitly', async () => {
    const write = vi
      .fn<(_: ReportTextFile) => Promise<string | null>>()
      .mockResolvedValueOnce('The file is locked.')
      .mockResolvedValueOnce(null);
    const save = createReportTextSave(null, { write });
    const file = first();
    save.edit(file);
    expect(await save.flush()).toBe('The file is locked.');
    expect(save.snapshot).toMatchObject({ file, pending: true, state: 'error' });
    expect(await save.flush()).toBeNull();
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]?.[0]).toBe(file);
  });

  it('drains a later edit before either flush resolves', async () => {
    const hold = deferred();
    const write = vi
      .fn<(_: ReportTextFile) => Promise<string | null>>()
      .mockImplementationOnce(() => hold.promise)
      .mockResolvedValueOnce(null);
    const file = first();
    const newer = later(file);
    const save = createReportTextSave(null, { write });
    save.edit(file);
    const a = save.flush();
    await Promise.resolve();
    save.edit(newer);
    const b = save.flush();
    hold.resolve(null);
    expect(await a).toBeNull();
    expect(await b).toBeNull();
    expect(write.mock.calls.map(([saved]) => saved)).toEqual([file, newer]);
    expect(save.snapshot.file).toBe(newer);
    expect(save.snapshot.pending).toBe(false);
  });

  it('keeps the newest file when an older in-flight write fails', async () => {
    const hold = deferred();
    const write = vi
      .fn<(_: ReportTextFile) => Promise<string | null>>()
      .mockImplementationOnce(() => hold.promise)
      .mockResolvedValueOnce(null);
    const save = createReportTextSave(null, { write });
    const file = first();
    save.edit(file);
    const a = save.flush();
    await Promise.resolve();
    const newer = later(file);
    save.edit(newer);
    hold.resolve('Disk full.');
    expect(await a).toBe('Disk full.');
    expect(save.snapshot.file).toBe(newer);
    expect(save.snapshot.pending).toBe(true);
    expect(await save.flush()).toBeNull();
    expect(write.mock.calls[1]?.[0]).toBe(newer);
  });

  it('turns a rejected write into a retryable error', async () => {
    const write = vi
      .fn<(_: ReportTextFile) => Promise<string | null>>()
      .mockRejectedValueOnce(new Error('Disconnected.'))
      .mockResolvedValueOnce(null);
    const save = createReportTextSave(null, { write });
    save.edit(first());
    expect(await save.flush()).toBe('Disconnected.');
    expect(save.snapshot.pending).toBe(true);
    expect(await save.flush()).toBeNull();
  });

  it('publishes normalized generated text only after a successful write', async () => {
    const file = first();
    const normalized = editText(file, 'method', 'Saved method');
    const hold = deferred();
    const save = createReportTextSave(null, {
      write: () => hold.promise,
      prepare: () => normalized,
    });
    save.edit(file);
    const pending = save.flush();
    await Promise.resolve();
    expect(save.snapshot.file).toBe(file);
    hold.resolve(null);
    expect(await pending).toBeNull();
    expect(save.snapshot.file).toBe(normalized);
  });

  it('keeps independent project sessions separate and does not write untouched files', async () => {
    const a = vi.fn<(_: ReportTextFile) => Promise<string | null>>().mockResolvedValue(null);
    const b = vi.fn<(_: ReportTextFile) => Promise<string | null>>().mockResolvedValue(null);
    const saveA = createReportTextSave(null, { write: a });
    const saveB = createReportTextSave(first(), { write: b });
    saveA.edit(first());
    await Promise.all([saveA.flush(), saveB.flush()]);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });
});
