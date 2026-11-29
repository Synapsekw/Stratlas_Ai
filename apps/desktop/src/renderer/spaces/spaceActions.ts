import { issueEditor, issueSaver } from '@aio/annotate';
import {
  spaceOfIssue,
  type Issue,
  type ProjectManifest,
  type RemovalPlan,
  type RemoveTarget,
} from '@aio/schema';
import { t, toast } from '@aio/ui';
import { workspace } from '@aio/workspace';
import type { Res } from '../bridge';
import { bridge } from '../shell';
import { removal } from '../shell/removal';
import { dropSpaceMeasurements, measureStore, writesSettled } from '../survey/measureStore';
import { typedSpaceName } from './spaceModel';

/*
 * Rename and delete a space, from the crumb's menu (confined-space plan, D3). Main does both: the
 * rename through `builder:renameSpace`, the delete through the removal plan with a `{ space }`
 * target. What reaches main goes through `SpacePorts`, so the tests run on fakes.
 */

type RenameReply = { ok: true; manifest: ProjectManifest } | { ok: false; error: string };

export interface SpacePorts {
  rename: (projectId: string, spaceId: string, name: string) => Promise<Res<RenameReply>>;
  /** What goes with the targets: the plan (a refused one too), else why none could be made. */
  planOf: (targets: RemoveTarget[]) => Promise<RemovalPlan | string>;
  /** Remove with the plan that was shown: null when done, else why not. */
  removeNow: (targets: RemoveTarget[], shown: RemovalPlan) => Promise<string | null>;
  /** Let the window's own writes of issues and measurements land before main rewrites them. */
  settle: (projectId: string) => Promise<void>;
  /** Undo and Redo of issues forget every step that touches an issue `gone` names. */
  forget: (gone: (issue: Issue) => boolean) => void;
}

const appPorts: SpacePorts = {
  rename: (projectId, spaceId, name) =>
    bridge.call('builder:renameSpace', { projectId, spaceId, name }),
  planOf: (targets) => removal.getState().planOf(targets),
  removeNow: (targets, shown) => removal.getState().removeNow(targets, shown),
  settle: async (projectId) => {
    await issueSaver.flush();
    await writesSettled(projectId);
  },
  forget: (gone) => {
    issueEditor.forget(gone);
  },
};

let ports: SpacePorts = appPorts;

/** Replace what reaches main (tests); null puts the app's own back. */
export function setSpacePorts(p: SpacePorts | null): void {
  ports = p ?? appPorts;
}

const openProjectId = () => workspace.getState().project?.id ?? null;

/**
 * Give a space another name. null when done (the crumb shows it and a notice says so), else why
 * not: main's reason, or nothing more to say than that it failed (an empty string).
 */
export async function renameSpace(
  projectId: string,
  spaceId: string,
  name: string,
): Promise<string | null> {
  const typed = typedSpaceName(name);
  let r: Res<RenameReply>;
  try {
    r = await ports.rename(projectId, spaceId, typed);
  } catch (e) {
    return e instanceof Error ? e.message : '';
  }
  if (!r.ok) return r.error;
  if (!r.value.ok) return r.value.error;
  if (openProjectId() === projectId) workspace.getState().replaceManifest(r.value.manifest);
  const saved = r.value.manifest.spaces?.find((s) => s.id === spaceId)?.name ?? typed;
  toast(t('fly.space.renamed', { name: saved }));
  return null;
}

/**
 * What would go with a space: the plan (a refused one too), else why none could be made. The
 * window's own writes land first (a finding still inside the saver's wait, a save of measurements
 * under way), so main counts the files as they are about to be.
 */
export async function planSpaceDelete(
  spaceId: string,
  projectId: string | null = openProjectId(),
): Promise<RemovalPlan | string> {
  if (projectId !== null) {
    try {
      await ports.settle(projectId);
    } catch {
      // a write that failed has said so where it is shown; the plan counts what is on disk
    }
  }
  return ports.planOf([{ space: spaceId }]);
}

/**
 * The measurements of a space as the window holds them, saved or not: the ones a delete of the
 * space takes away (`dropSpaceMeasurements`). null when the window holds another project's, so
 * the count main made of the file stands.
 */
export function windowMeasurementsIn(projectId: string, spaceId: string): number | null {
  const s = measureStore.getState();
  if (s.projectId !== projectId) return null;
  return s.file.measurements.filter((m) => m.space === spaceId).length;
}

/**
 * Delete a space with everything in it, as the plan the dialog showed listed it. null when done,
 * else why not. The window follows main: the space's findings and measurements leave it too, so a
 * later save of either file never writes them back.
 */
export async function deleteSpace(
  projectId: string,
  space: { id: string; name: string },
  shown: RemovalPlan,
): Promise<string | null> {
  if (openProjectId() !== projectId) return t('remove.projectChanged');
  try {
    await ports.settle(projectId);
  } catch {
    // a write that failed has said so where it is shown; the delete does not depend on it
  }
  // the findings of the space, told while its layers are still in the manifest
  const before = workspace.getState();
  const manifest = before.project?.id === projectId ? before.project.manifest : null;
  const gone = new Set(
    manifest
      ? before.issues.filter((i) => spaceOfIssue(manifest, i) === space.id).map((i) => i.id)
      : [],
  );
  const failed = await ports.removeNow([{ space: space.id }], shown);
  if (failed !== null) return failed;
  // Undo and Redo must not bring a finding of the space back (it would be saved again, outside
  // every space and without its pictures): also one deleted earlier, which is in no list now
  ports.forget(
    (i) => gone.has(i.id) || (manifest !== null && spaceOfIssue(manifest, i) === space.id),
  );
  if (openProjectId() === projectId) {
    const ws = workspace.getState();
    if (gone.size > 0) {
      const sel = ws.selection;
      if (sel?.kind === 'issue' && gone.has(sel.id)) ws.select(null);
      workspace.setState({ issues: ws.issues.filter((i) => !gone.has(i.id)) });
    }
    dropSpaceMeasurements(space.id);
  }
  toast(t('fly.space.deleted', { name: space.name }));
  return null;
}
