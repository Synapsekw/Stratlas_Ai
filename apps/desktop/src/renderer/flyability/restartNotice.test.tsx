// @vitest-environment jsdom
import type { InspectorRestartNotice } from '@aio/schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  answers: new Map<string, unknown>(),
  calls: [] as { channel: string; req: unknown }[],
  imports: [] as { paths: readonly string[]; opts: unknown }[],
  drawer: [] as (string | undefined)[],
}));
vi.mock('../shell', () => ({
  bridge: {
    call: (channel: string, req: { projectId: string }) => {
      h.calls.push({ channel, req });
      const notice = h.answers.get(req.projectId) ?? null;
      h.answers.delete(req.projectId);
      return Promise.resolve({ ok: true, value: { notice } });
    },
  },
}));
vi.mock('../builder/state', () => ({
  builder: {
    getState: () => ({
      importFiles: (paths: readonly string[], _alt: unknown, opts: unknown) => {
        h.imports.push({ paths, opts });
        return Promise.resolve();
      },
    }),
  },
}));
vi.mock('../processing/store', () => ({
  processing: {
    getState: () => ({
      openDrawer: (id?: string) => {
        h.drawer.push(id);
      },
    }),
  },
}));
vi.mock('@aio/workspace', async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    workspace: createStore<{ project: { id: string; root: string } | null }>(() => ({
      project: null,
    })),
  };
});

const { workspace } = await import('@aio/workspace');
const { clearToasts, toastQueue } = await import('@aio/ui');
const { connectRestartNotice } = await import('./restartNotice');

const open = (id: string | null) => {
  (workspace as unknown as { setState(s: unknown): void }).setState({
    project: id === null ? null : { id, root: `E:/${id}` },
  });
};
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));

const notice = (over: Partial<InspectorRestartNotice> = {}): InspectorRestartNotice => ({
  project: 'E:/p1',
  interrupted: [{ jobId: 'job-1', name: 'Chamber A' }],
  waiting: [
    {
      src: 'D:/m/B',
      name: 'Chamber B',
      inspections: [{ id: 'i-b', flights: ['f1'], space: 'Chamber B' }],
      missing: false,
    },
    { src: 'D:/m/C', name: 'C', inspections: [{ id: 'i-c', videos: false }], missing: false },
  ],
  ...over,
});

let root: Root | undefined;
let host: HTMLElement | undefined;
let off: (() => void) | undefined;

/** Draw the shown notice's buttons, as the toast host draws its body. */
function drawBody() {
  const t = toastQueue().find((x) => x.testId === 'fly-restart');
  const Body = t?.body;
  if (!Body) throw new Error('no notice body');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<Body />);
  });
}
const button = (testId: string) =>
  host?.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`) ?? null;

beforeEach(() => {
  clearToasts();
  h.answers.clear();
  h.calls.length = 0;
  h.imports.length = 0;
  h.drawer.length = 0;
  open(null);
});
afterEach(() => {
  off?.();
  off = undefined;
  act(() => {
    root?.unmount();
  });
  root = undefined;
  host?.remove();
});

describe('the restart notice', () => {
  it('names the interrupted import and the waiting ones when the project opens', async () => {
    h.answers.set('p1', notice());
    off = connectRestartNotice();
    open('p1');
    await flush();
    const shown = toastQueue().filter((x) => x.testId === 'fly-restart');
    expect(shown).toHaveLength(1);
    expect(shown[0]?.message).toBe(
      'The import of Chamber A stopped when the app closed. Resume it in Processing.',
    );
    expect(shown[0]?.detail).toBe('2 imports that were waiting did not start: Chamber B, C.');
    expect(shown[0]?.ttlMs).toBe(0);
    expect(h.calls).toEqual([{ channel: 'builder:inspectorRestart', req: { projectId: 'p1' } }]);
  });

  it('Open Processing opens the drawer on the interrupted import', async () => {
    h.answers.set('p1', notice());
    open('p1');
    off = connectRestartNotice();
    await flush();
    drawBody();
    act(() => {
      button('fly-restart-processing')?.click();
    });
    expect(h.drawer).toEqual(['job-1']);
    // the waiting ones can still be imported again: the notice stays
    expect(toastQueue().some((x) => x.testId === 'fly-restart')).toBe(true);
  });

  it('Import them again starts the waiting ones with the same choices', async () => {
    h.answers.set('p1', notice());
    open('p1');
    off = connectRestartNotice();
    await flush();
    drawBody();
    expect(button('fly-restart-again')?.textContent).toContain('Import them again');
    act(() => {
      button('fly-restart-again')?.click();
    });
    await flush();
    expect(h.imports).toEqual([
      {
        paths: ['D:/m/B', 'D:/m/C'],
        opts: {
          inspector: {
            inspections: [
              { id: 'i-b', flights: ['f1'], space: 'Chamber B' },
              { id: 'i-c', videos: false },
            ],
          },
        },
      },
    ]);
    expect(toastQueue().some((x) => x.testId === 'fly-restart')).toBe(false);
  });

  it('names an export folder that is gone and does not offer it', async () => {
    h.answers.set(
      'p1',
      notice({
        interrupted: [],
        waiting: [
          { src: 'D:/m/B', name: 'Chamber B', inspections: [{ id: 'i-b' }], missing: true },
        ],
      }),
    );
    open('p1');
    off = connectRestartNotice();
    await flush();
    const t = toastQueue().find((x) => x.testId === 'fly-restart');
    expect(t?.message).toBe('An import that was waiting did not start: Chamber B.');
    expect(t?.detail).toBe(
      'The export folder of Chamber B is no longer there: import it from Flyability Inspector export... once it is back.',
    );
    // nothing to press: no button at all
    expect(t?.body).toBeUndefined();
  });

  it('names the spaces whose flight videos go on by themselves (review C2)', async () => {
    h.answers.set('p1', notice({ waiting: [], videos: ['Tank 1', 'Tank 2'] }));
    open('p1');
    off = connectRestartNotice();
    await flush();
    const t = toastQueue().find((x) => x.testId === 'fly-restart');
    expect(t?.detail).toBe(
      'The flight videos of Tank 1, Tank 2 were being prepared when the app closed; they go on now.',
    );
    // only videos: the sentence is the message, and there is nothing to press
    h.answers.set('p2', notice({ interrupted: [], waiting: [], videos: ['Tank 3'] }));
    open('p2');
    await flush();
    const only = toastQueue().find((x) => x.testId === 'fly-restart');
    expect(only?.message).toBe(
      'The flight videos of Tank 3 were being prepared when the app closed; they go on now.',
    );
    expect(only?.body).toBeUndefined();
  });

  it('shows nothing when nothing was stopped, and asks once per opening', async () => {
    off = connectRestartNotice();
    open('p1');
    await flush();
    expect(toastQueue()).toEqual([]);
    open('p2');
    await flush();
    expect(h.calls.map((c) => c.req)).toEqual([{ projectId: 'p1' }, { projectId: 'p2' }]);
  });

  it("goes when another project opens: it is about the project's own imports", async () => {
    h.answers.set('p1', notice());
    off = connectRestartNotice();
    open('p1');
    await flush();
    expect(toastQueue()).toHaveLength(1);
    open('p2');
    await flush();
    expect(toastQueue()).toEqual([]);
  });
});
