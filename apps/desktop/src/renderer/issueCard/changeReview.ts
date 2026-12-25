import { issueEditor } from '@aio/annotate';
import type { InspectionReview } from '@aio/schema';
import { toast } from '@aio/ui';
import { workspace } from '@aio/workspace';

/** Merge into the latest review. A blur and another action can share one render. */
export function changeReview(projectId: string, id: string, patch: InspectionReview): boolean {
  const ws = workspace.getState();
  if (ws.project?.id !== projectId) return false;
  const issue = ws.issues.find((i) => i.id === id);
  if (!issue) return false;
  const inspectionReview = { ...issue.inspectionReview, ...patch };
  if (inspectionReview.measurementId !== issue.inspectionReview?.measurementId)
    inspectionReview.measurementPhoto = patch.measurementPhoto;
  const result = issueEditor.update(id, { inspectionReview });
  if (!result.ok) toast(result.error, { tone: 'error' });
  return result.ok;
}
