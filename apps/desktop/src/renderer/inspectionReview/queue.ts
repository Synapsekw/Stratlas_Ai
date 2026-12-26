import { issueView, setIssueView, type IssueViewState } from '@aio/annotate';
import { collabStore } from '@aio/collab/ui';
import { reviewExceptions } from '@aio/project/export';
import {
  inspectionKind,
  isLocalCrs,
  spaceOfIssue,
  type InspectionReviewKind,
  type Issue,
  type ProjectManifest,
} from '@aio/schema';
import { t, toast } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { useShell } from '../shell';
import { activeSpaceNow } from '../spaces/activeSpace';
import { switchSpace } from '../spaces/switchGuard';
import { useInspectionAvailability } from './availability';

export type ReviewState = 'open' | 'deferred' | 'verified';
export interface Filter {
  kind: InspectionReviewKind | null;
  state: ReviewState;
  acrossSpaces: boolean;
}
interface QueueSession {
  project: string;
  openSeq: number;
  filter: Filter;
  previous?: { view: IssueViewState; mine: boolean };
}

const selection = createStore<{ current: QueueSession | null }>()(() => ({ current: null }));

export function useReviewSession() {
  const project = useWorkspace((s) => s.project?.id);
  const seq = useWorkspace((s) => s.openSeq);
  return useStore(selection, (s) =>
    s.current?.project === project && s.current?.openSeq === seq ? s.current : null,
  );
}

export function useReviewFilter() {
  return useReviewSession()?.filter ?? null;
}

/** Keep the room, queue, sort and grouping. */
export function clearRegisterFilters() {
  setIssueView({
    text: '',
    sev: null,
    classId: '',
    status: '',
    dataset: '',
    scope: null,
    location: '',
  });
  collabStore.setState({ mine: false });
}

export function showRoom(id: string) {
  const project = workspace.getState().project;
  if (!project) return false;
  if (activeSpaceNow() === id || switchSpace(project.id, id)) return true;
  toast(t('fly.space.busy'), { tone: 'warn', id: 'review-space-busy' });
  return false;
}

/** A report count opens the whole set, even if the person left a search or Mine active.
 * Keep sort and grouping throughout and restore the previous filters on clearing the queue. */
export function filterReview(filter: Filter | null, fromReports = false) {
  const { project, openSeq } = workspace.getState();
  if (!project) return;
  const old = selection.getState().current;
  const previous =
    old?.openSeq === openSeq && old.project === project.id ? old.previous : undefined;
  if (!filter) {
    selection.setState({ current: null });
    if (previous) {
      const { text, sev, classId, status, dataset, scope, location } = previous.view;
      setIssueView({ text, sev, classId, status, dataset, scope, location });
      collabStore.setState({ mine: previous.mine });
    }
    return;
  }
  // Each link gets a fresh list position, even when following a second count from Reports.
  // Keep the original filters to return to when leaving the temporary queue.
  const saved = fromReports
    ? {
        view: previous?.view ?? issueView.getState(),
        mine: previous?.mine ?? collabStore.getState().mine,
      }
    : previous;
  if (fromReports) clearRegisterFilters();
  selection.setState({
    current: { project: project.id, openSeq, filter, ...(saved ? { previous: saved } : {}) },
  });
}

export function inspectionProject(m: ProjectManifest, issues: readonly Issue[]) {
  return (
    m.purpose === 'confined-space' ||
    isLocalCrs(m.crs) ||
    (m.spaces ?? []).some((s) => isLocalCrs(s.crs)) ||
    issues.some((i) => i.external?.source === 'flyability')
  );
}

export function useReviewIndex(issues: readonly Issue[], state: ReviewState) {
  const { checking, refresh, missingPhotos, unavailableVideos } = useInspectionAvailability();
  const manifest = useWorkspace((s) => s.project?.manifest);
  // Issued packages deliberately drop sightings, pins and videos. The source review queue
  // would classify those omissions as fresh defects in an already approved finding.
  const delivered = useShell((s) => Boolean(s.pkg?.header.readOnly && s.pkg.header.delivery));
  const rows = useMemo(() => {
    if (delivered || !manifest || !inspectionProject(manifest, issues)) return null;
    return issues.map((issue) => ({
      id: issue.id,
      classification: inspectionKind(manifest, issue),
      space: spaceOfIssue(manifest, issue),
      kinds: reviewExceptions(issue, { missingPhotos, unavailableVideos })
        .filter((e) => (e.decision?.outcome ?? 'open') === state)
        .map((e) => e.kind),
    }));
  }, [delivered, manifest, issues, state, missingPhotos, unavailableVideos]);
  return { rows, checking, refresh };
}

export type ReviewIndex = ReturnType<typeof useReviewIndex>;
export type ReviewRows = NonNullable<ReviewIndex['rows']>;
export function matching(rows: ReviewRows, kind: InspectionReviewKind | null) {
  return rows.filter((row) => (kind ? row.kinds.includes(kind) : row.kinds.length > 0));
}
