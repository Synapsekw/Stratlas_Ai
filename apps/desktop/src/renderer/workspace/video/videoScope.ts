/**
 * The videos of the space on screen (29 Nov 2026). One space on screen means one space
 * everywhere, the video too: the footage strip lists the videos of that space, the video tile
 * never shows one of another space, and the clip that plays is one of the space on screen. The
 * flight of a space with its own frame is metres of that space, so its video has nothing to say
 * in another space or on the map.
 *
 * The rule is the Layers column's (`scopedManifest`): a project that shows one space is not
 * scoped, and everything here answers as it did before spaces.
 */
import type { Layer, ProjectManifest } from '@aio/schema';
import { clipStartMs, workspace, type Workspace } from '@aio/workspace';
import type { StoreApi } from 'zustand/vanilla';
import { activeSpace, type ActiveSpaceState } from '../../spaces/activeSpace';
import { activeSpaceOf, scopedManifest, switcherShown } from '../../spaces/spaceModel';

export type VideoLayer = Extract<Layer, { kind: 'video' }>;

/** The layers the window lists while `spaceId` is on screen: all of them in an unscoped project. */
export function layersOnScreen(
  m: ProjectManifest,
  spaceId: string,
  outside?: boolean,
): readonly Layer[] {
  return scopedManifest(m, spaceId, outside).layers;
}

/** The video layers of the space on screen, in manifest order. */
export function videosOnScreen(
  m: ProjectManifest,
  spaceId: string,
  outside?: boolean,
): VideoLayer[] {
  return layersOnScreen(m, spaceId, outside).filter((l): l is VideoLayer => l.kind === 'video');
}

/**
 * Whether the footage strip has a video to list while `spaceId` is on screen. `scoped`: the strip
 * lists one space (`useTimelineBinding`'s rule: the project shows several). A space without a
 * video then has no footage strip, also when another space of the project holds videos: an empty
 * strip would promise footage the space does not have.
 */
export function videoOnStrip(m: ProjectManifest, spaceId: string, scoped: boolean): boolean {
  return (scoped ? scopedManifest(m, spaceId, true) : m).layers.some((l) => l.kind === 'video');
}

/**
 * The clip a command that names none acts on: the active one while it is on screen, else the
 * first video of the space on screen, else none.
 */
export function clipOnScreen(
  m: ProjectManifest,
  spaceId: string,
  activeClip: string | null,
  outside?: boolean,
): VideoLayer | null {
  const videos = videosOnScreen(m, spaceId, outside);
  return videos.find((l) => l.id === activeClip) ?? videos[0] ?? null;
}

/**
 * Keep the active clip in the space on screen. Follows the workspace and the space on screen;
 * answers the function to stop.
 *
 * The workspace knows no spaces: opening a project (and a manifest edit while no clip is active)
 * takes the project's first video, whatever space it is in. Here that pick is put right: a clip
 * that is not of the space on screen gives way to the first video of that space, at its start
 * and not playing, or to no clip when the space has none. Looked at when the project opens or
 * changes and when another space comes on screen, never on a mere change of clip, so a caller
 * that shows a video of another space switches the space first and then sets its clip
 * (`openVideoAt`). A project that shows one space is left to the workspace.
 */
export function followClipScope(
  store: StoreApi<Workspace>,
  spaces: StoreApi<ActiveSpaceState>,
): () => void {
  let seen: { key: string; space: string } | null = null;
  const look = (before?: Pick<Workspace, 'activeClip' | 'nowMs'>): void => {
    const s = store.getState();
    const project = s.project;
    if (!project) {
      seen = null;
      return;
    }
    const m = project.manifest;
    const space = activeSpaceOf(m, spaces.getState().byProject[project.id]);
    const key = `${project.id}:${String(s.openSeq)}`;
    const moved = seen?.key !== key || seen.space !== space;
    seen = { key, space };
    if (!switcherShown(m)) return;
    const videos = videosOnScreen(m, space);
    const active = s.activeClip;
    // no clip by choice (a date without footage) stays so until the space or the project changes
    if (active === null ? !moved : videos.some((l) => l.id === active)) return;
    const next = videos[0];
    if (!next) {
      if (active === null) return;
      if (s.playing) s.pause();
      s.setActiveClip(null);
      // a manifest edit made the workspace take another space's video: the clock stays as it was
      if (before?.activeClip === null) s.setTime(before.nowMs);
      return;
    }
    if (s.playing) s.pause();
    s.setActiveClip(next.id);
    s.setTime(clipStartMs(next));
  };
  look();
  const offStore = store.subscribe((s, prev) => {
    if (s.project !== prev.project) look(prev);
  });
  const offSpaces = spaces.subscribe(() => {
    look();
  });
  return () => {
    offStore();
    offSpaces();
  };
}

// the window's own stores are followed from the start (the video dock loads this with the tile)
followClipScope(workspace, activeSpace());
