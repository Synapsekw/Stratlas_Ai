import type { InspectorRestartNotice } from '@aio/schema';
import { dismissToast, t, toast } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { builder } from '../builder/state';
import { processing } from '../processing/store';
import { bridge } from '../shell';

/*
 * After a restart, what the app's closing stopped in the open project's Inspector import line
 * (30 Nov 2026): ONE notice that names the import that was running (now Interrupted in
 * Processing, resumed there) and the imports that waited their turn and never started. Main keeps
 * the line on disk (`inspectorLane.ts`) and hands the notice over once, when the project opens
 * (`builder:inspectorRestart`). "Open Processing" opens the drawer on the interrupted import;
 * "Import them again" starts the waiting ones again with the choices they were made with (export
 * folder, inspections, flights, videos, space names). A waiting import whose export folder is
 * gone is named and not offered.
 */

const ID = 'fly-restart';

const names = (list: readonly { name: string }[]) => list.map((x) => x.name).join(', ');

/** The waiting imports that can be started again: their export folder is still there. */
const startable = (n: InspectorRestartNotice) => n.waiting.filter((w) => !w.missing);

/** The notice's sentences: the first is its message, the others its detail. */
export function restartLines(n: InspectorRestartNotice): string[] {
  const lines: string[] = [];
  if (n.interrupted.length > 0)
    lines.push(
      t('fly.restart.stopped', { count: n.interrupted.length, names: names(n.interrupted) }),
    );
  if (n.waiting.length > 0)
    lines.push(t('fly.restart.waited', { count: n.waiting.length, names: names(n.waiting) }));
  const gone = n.waiting.filter((w) => w.missing);
  if (gone.length > 0)
    lines.push(t('fly.restart.missing', { count: gone.length, names: names(gone) }));
  // the copies of flight videos the closing stopped go on by themselves (review C2)
  if (n.videos && n.videos.length > 0)
    lines.push(t('fly.restart.videos', { names: n.videos.join(', ') }));
  return lines;
}

/** Start the waiting imports again in the project they waited in, as the picker would. */
async function importAgain(projectId: string, n: InspectorRestartNotice): Promise<void> {
  dismissToast(ID);
  if (workspace.getState().project?.id !== projectId) return;
  const list = startable(n);
  if (list.length === 0) return;
  try {
    await builder.getState().importFiles(
      list.map((w) => w.src),
      undefined,
      { inspector: { inspections: list.flatMap((w) => w.inspections) } },
    );
  } catch (e) {
    toast(t('fly.picker.importFailed'), {
      tone: 'error',
      detail: e instanceof Error ? e.message : String(e),
      testId: 'inspector-import-failed',
    });
  }
}

function show(projectId: string, n: InspectorRestartNotice): void {
  const [message, ...rest] = restartLines(n);
  if (message === undefined) return;
  const again = startable(n);
  const first = n.interrupted[0];
  function RestartBody() {
    return (
      <div className="q-toast-acts">
        {first && (
          <button
            type="button"
            className="btn sm"
            data-testid="fly-restart-processing"
            onClick={() => {
              processing.getState().openDrawer(first.jobId);
              // nothing else to offer: the notice has done its work
              if (again.length === 0) dismissToast(ID);
            }}
          >
            {t('fly.restart.processing')}
          </button>
        )}
        {again.length > 0 && (
          <button
            type="button"
            className="btn sm"
            data-testid="fly-restart-again"
            onClick={() => {
              void importAgain(projectId, n);
            }}
          >
            {t('fly.restart.again', { count: again.length })}
          </button>
        )}
      </div>
    );
  }
  toast(message, {
    id: ID,
    tone: 'warn',
    // it waits until the person has read it and chosen
    ttlMs: 0,
    testId: ID,
    ...(rest.length > 0 ? { detail: rest.join(' ') } : {}),
    ...(first || again.length > 0 ? { body: RestartBody } : {}),
  });
}

/**
 * Ask main, when a project opens, whether the app's closing stopped any of its Inspector imports,
 * and show the notice once. Another project opening takes the notice away: it is about the
 * imports of the project it came up in. A notice that comes back after its project was left is
 * kept and shown when that project is open again.
 */
export function connectRestartNotice(): () => void {
  const kept = new Map<string, InspectorRestartNotice>();
  const asked = new Set<string>();
  let stopped = false;
  const check = (projectId: string | undefined) => {
    if (projectId === undefined) return;
    const waiting = kept.get(projectId);
    if (waiting) {
      kept.delete(projectId);
      show(projectId, waiting);
      return;
    }
    if (asked.has(projectId)) return;
    asked.add(projectId);
    void bridge
      .call('builder:inspectorRestart', { projectId })
      .then((r) => {
        if (stopped || !r.ok || !r.value.notice) return;
        if (workspace.getState().project?.id === projectId) show(projectId, r.value.notice);
        else kept.set(projectId, r.value.notice);
      })
      .catch(() => undefined);
  };
  check(workspace.getState().project?.id);
  const off = workspace.subscribe((s, prev) => {
    if (s.project?.id === prev.project?.id) return;
    dismissToast(ID);
    check(s.project?.id);
  });
  return () => {
    stopped = true;
    off();
  };
}
