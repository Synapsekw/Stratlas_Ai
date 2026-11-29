import { holdsOutside, type Issue, type ProjectManifest } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { measureStore } from '../survey/measureStore';
import { setOutsideHeld } from './outsideHeld';

/*
 * Keeps `outsideHeld` true to the window: the open project's findings (the workspace) and its
 * saved measurements (the measure store). It follows the stores themselves, not a screen, and is
 * loaded with the crumb at start and with the stage.
 */

/** What is read of a store: its state now, and a call when it changed. */
interface Followed<T> {
  getState: () => T;
  subscribe: (listener: () => void) => () => void;
}
interface Opened {
  project: { id: string; manifest: ProjectManifest } | null;
  issues: readonly Issue[];
}
interface Measured {
  projectId: string | null;
  file: { measurements: readonly { space?: string | undefined }[] };
}

/** Follow the two stores; answers the function to stop. */
export function followOutsideHeld(ws: Followed<Opened>, measured: Followed<Measured>): () => void {
  let last: {
    manifest: ProjectManifest;
    issues: readonly Issue[];
    measurements: Measured['file']['measurements'] | null;
  } | null = null;
  const look = (): void => {
    const s = ws.getState();
    const project = s.project;
    if (!project) {
      last = null;
      setOutsideHeld(null);
      return;
    }
    const m = measured.getState();
    // the measurements of another project (the one open before) say nothing of this one
    const measurements = m.projectId === project.id ? m.file.measurements : null;
    if (
      last?.manifest === project.manifest &&
      last.issues === s.issues &&
      last.measurements === measurements
    )
      return;
    last = { manifest: project.manifest, issues: s.issues, measurements };
    const listed = (project.manifest.spaces ?? []).length > 0;
    setOutsideHeld(
      project.manifest.id,
      listed &&
        holdsOutside(project.manifest, { issues: s.issues, measurements: measurements ?? [] }),
    );
  };
  look();
  const stops = [ws.subscribe(look), measured.subscribe(look)];
  return () => {
    for (const stop of stops) stop();
  };
}

// the window's own stores are followed from the start
followOutsideHeld(workspace, measureStore);
