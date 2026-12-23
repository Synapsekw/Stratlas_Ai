import { isAnnotateReadOnly, issueSaver } from '@aio/annotate';
import { issueRevision, verifiedIssues } from '@aio/project/export';
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { readableError, type Res } from '../bridge';

/** A failed write has left the queue. Retry the live list once, without dropping the edit. */
export async function saveOpenIssues(): Promise<string | null> {
  if (issueSaver.status.state === 'error') {
    const ws = workspace.getState();
    if (!ws.project || isAnnotateReadOnly()) return null;
    issueSaver.schedule(ws.project.id, ws.issues);
  }
  await issueSaver.flush();
  const { state, error } = issueSaver.status;
  return state === 'saved' ? null : (error ?? t('reports.savePending'));
}

/** Exports bind to exactly what the operator saw when they requested the file. */
export async function prepareIssueExport(
  projectId: string,
  ids?: readonly string[],
): Promise<Res<string>> {
  try {
    const before = workspace.getState();
    if (before.project?.id !== projectId) return { ok: false, error: t('reports.changed') };
    const failure = await saveOpenIssues();
    if (failure !== null) return { ok: false, error: t('reports.unsaved', { error: failure }) };
    await verifiedIssues(before.issues, ids ? new Set(ids) : null);
    const value = await issueRevision(before.issues);
    const current = workspace.getState();
    if (current.project?.id !== projectId || current.issues !== before.issues)
      return { ok: false, error: t('reports.changed') };
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: readableError(e) };
  }
}
