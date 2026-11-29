/*
 * Issues read from disk after the project opened (a teammate's merge, a pipeline that wrote
 * `issues.json`): they are as old as the file, not made in this window, so they stay as written.
 * Without this they were taken for new, given the space of their layer and saved back at once
 * (`issueSpaces.ts`, which reads this list). A module of its own, with nothing to load, so a
 * reload can say what it read without loading the follower.
 */

const fromDisk = new Set<string>();

/** Say that `issues` come from disk, before they are put in the workspace. */
export function issuesFromDisk(issues: readonly { id: string }[]): void {
  for (const i of issues) fromDisk.add(i.id);
}

/** The ids said to come from disk since the project opened. */
export function diskIssueIds(): ReadonlySet<string> {
  return fromDisk;
}

/** Another project, or this one opened again: what was read for the last open says nothing. */
export function forgetDiskIssues(): void {
  fromDisk.clear();
}
