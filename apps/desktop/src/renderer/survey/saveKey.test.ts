// @vitest-environment jsdom
import { setAnnotateReadOnly } from '@aio/annotate';
import { emptyMeasurements } from '@aio/schema';
import { clearToasts, toastQueue } from '@aio/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forgetMeasureWrites, measureStore } from './measureStore';
import { onSaveKey } from './saveKey';

const io = vi.hoisted((): { writes: unknown[]; error: string | null } => ({
  writes: [],
  error: null,
}));
vi.mock('../shell', () => ({
  bridge: {
    call: (channel: string, req: { file?: unknown }) => {
      if (channel !== 'survey:writeMeasurements')
        return Promise.resolve({ ok: false, error: `unexpected ${channel}` });
      io.writes.push(req.file);
      return Promise.resolve({
        ok: true,
        value: io.error === null ? { ok: true } : { ok: false, error: io.error },
      });
    },
  },
  jobs: { getState: () => ({}) },
}));

const clean = emptyMeasurements();
const edited = { ...clean, folders: ['Pads'] } as typeof clean;

beforeEach(() => {
  forgetMeasureWrites();
  io.writes.length = 0;
  io.error = null;
  measureStore.setState({
    projectId: 'p',
    status: 'ready',
    readOnly: false,
    file: clean,
    savedText: JSON.stringify(clean),
    saving: false,
    autosave: false,
    resultsUnwritten: false,
  });
});
afterEach(() => {
  setAnnotateReadOnly(false);
  clearToasts();
  document.body.replaceChildren();
});

const press = async (target: EventTarget = document.body) => {
  const e = new KeyboardEvent('keydown', {
    key: 's',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.addEventListener(
    'keydown',
    (x) => {
      onSaveKey(x as KeyboardEvent);
    },
    { once: true },
  );
  target.dispatchEvent(e);
  await new Promise((r) => setTimeout(r, 0));
  return e;
};

it('saves unsaved edits, from a text field too, and keeps the browser out of it', async () => {
  measureStore.setState({ file: edited });
  const field = document.createElement('input');
  document.body.append(field);
  expect((await press(field)).defaultPrevented).toBe(true);
  expect(io.writes).toEqual([edited]);
  expect(measureStore.getState().savedText).toBe(JSON.stringify(edited));
});

it('saves figures the app worked out', async () => {
  measureStore.setState({ resultsUnwritten: true });
  await press();
  expect(io.writes).toHaveLength(1);
});

it('writes nothing when all is saved, but still takes the key', async () => {
  expect((await press()).defaultPrevented).toBe(true);
  expect(io.writes).toHaveLength(0);
});

it('writes nothing in a read-only project, for a look-only reviewer or under a modal dialog', async () => {
  measureStore.setState({ file: edited, readOnly: true });
  await press();
  measureStore.setState({ readOnly: false });
  setAnnotateReadOnly(true);
  await press();
  setAnnotateReadOnly(false);
  const dialog = document.createElement('div');
  dialog.setAttribute('aria-modal', 'true');
  document.body.append(dialog);
  expect((await press()).defaultPrevented).toBe(true);
  expect(io.writes).toHaveLength(0);
});

it('says so when the save is refused: the status line may be on another screen', async () => {
  io.error = 'Disk full';
  measureStore.setState({ file: edited });
  await press();
  expect(toastQueue().at(-1)?.message).toContain('Disk full');
});
