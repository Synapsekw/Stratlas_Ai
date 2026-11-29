import { useWorkspace } from '@aio/workspace';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { activeSpace } from '../spaces/activeSpace';
import { activeSpaceOf } from '../spaces/spaceModel';
import { reportScopes, type ReportScope } from './exportModel';

/**
 * What the issue register of the open project can be made for, following the space on screen:
 * "This space: [name]" and "All spaces" in a project with several spaces, nothing to choose in
 * any other. Reports and the Export menu both ask here, so they offer the same choice.
 */
export function useReportScopes(): ReportScope[] {
  const project = useWorkspace((s) => s.project);
  const issues = useWorkspace((s) => s.issues);
  const pref = useStore(activeSpace(), (s) => (project ? s.byProject[project.id] : undefined));
  const manifest = project?.manifest;
  return useMemo(
    () => (manifest ? reportScopes(manifest, issues, activeSpaceOf(manifest, pref)) : []),
    [manifest, issues, pref],
  );
}
