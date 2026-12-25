import { findingPoint } from '@aio/annotate';
import type { Issue, ProjectManifest } from '@aio/schema';
import { Button, useT } from '@aio/ui';
import { useStore } from 'zustand';
import { cancelMovePoint, moveSession, restoreImportedPoint } from './movePoint';
import { openFindingScan, sourceView } from './startPlacement';

export function FindingPosition({
  issue,
  manifest,
  readOnly,
}: {
  issue: Issue;
  manifest: ProjectManifest;
  readOnly: boolean;
}) {
  const t = useT();
  const active = useStore(moveSession, (s) => s.issueId === issue.id);
  const point = findingPoint(issue);
  const ext = issue.external;
  const restore = ext?.locationCheck === 'moved' && ext.originalLocation !== undefined;
  return (
    <>
      {!point && !active && sourceView(manifest, issue) && (
        <Button
          icon="camera"
          data-testid="finding-source-view"
          onClick={() => {
            openFindingScan(issue.id, true);
          }}
        >
          {t('fly.move.fromPhoto')}
        </Button>
      )}
      {!readOnly && (
        <Button
          icon={active ? 'x' : 'target'}
          pressed={active}
          data-testid="finding-place-scan"
          onClick={() => {
            if (active) cancelMovePoint();
            else openFindingScan(issue.id);
          }}
        >
          {t(active ? 'fly.move.cancel' : point ? 'fly.move.action' : 'fly.move.place')}
        </Button>
      )}
      {!readOnly && !active && restore && (
        <Button
          variant="quiet"
          data-testid="finding-restore-scan"
          onClick={() => {
            restoreImportedPoint(issue.id, new Date().toISOString());
          }}
        >
          {t(ext.originalLocation === null ? 'fly.move.remove' : 'fly.move.restore')}
        </Button>
      )}
    </>
  );
}
