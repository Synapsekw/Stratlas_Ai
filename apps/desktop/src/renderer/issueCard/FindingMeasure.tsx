import { isLocalSpace, spaceOfIssue, type Issue } from '@aio/schema';
import { Button, useT } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { measurementBelongs } from '../inspectionReview/measurement';
import { InspectionTasks } from '../survey/InspectionTasks';
import { isDirty, useMeasure } from '../survey/measureStore';
import { requestFindingMeasure, showLinkedMeasurement } from './findingMeasureTool';

/** Use the room scan for geometry. The report photograph identifies the evidence. */
export function FindingMeasure({ issue, readOnly }: { issue: Issue; readOnly: boolean }) {
  const t = useT();
  const project = useWorkspace((s) => s.project);
  const ready = useMeasure((s) => s.projectId === project?.id && s.status === 'ready');
  const blocked = useMeasure((s) => s.readOnly);
  const pending = useMeasure((s) => s.saving || isDirty(s));
  const id = issue.inspectionReview?.measurementId;
  const m = useMeasure((s) => id && s.file.measurements.find((a) => a.id === id));
  if (!project || !ready || !isLocalSpace(project.manifest, spaceOfIssue(project.manifest, issue)))
    return null;
  const show = !!m && measurementBelongs(m, issue, project.manifest);
  return (
    <>
      {show && (
        <Button
          variant="quiet"
          icon="target"
          data-testid="inspection-show-measurement"
          onClick={() => {
            showLinkedMeasurement(issue.id);
          }}
        >
          {t('measureBench.showLinked')}
        </Button>
      )}
      {!readOnly && !blocked && (
        <InspectionTasks
          key={issue.id}
          linked={!!id}
          disabled={pending}
          onStart={(tool) => {
            requestFindingMeasure(issue.id, tool);
          }}
        />
      )}
    </>
  );
}
