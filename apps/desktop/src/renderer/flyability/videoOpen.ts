import { spaceOfLayer } from '@aio/schema';
import { t as translate, toast } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { shell } from '../shell';
import { activeSpace } from '../spaces/activeSpace';
import { activeSpaceOf } from '../spaces/spaceModel';
import { switchSpace } from '../spaces/switchGuard';
import { videoDock } from '../workspace/video/videoDockStore';
import { clockAt, type VideoLayer } from './videoAt';

/** How long the scene gets to draw before the docked tile is looked for. */
const SEEN_AFTER_MS = 200;

/**
 * Open a video layer at second `t` in the video player: the space of the video comes on screen
 * (through the one guard: with a tool open it stays, and a notice says why), the scene shows,
 * the clip becomes the one in the player, the clock moves to the moment and playback rests
 * there. A player the person closed comes back as it was; one popped out stays popped out; a
 * docked one whose tile has no room pops out. Says whether it opened.
 */
export function openVideoAt(layer: VideoLayer, t: number): boolean {
  const project = workspace.getState().project;
  if (!project) return false;
  const shown = activeSpaceOf(project.manifest, activeSpace().getState().byProject[project.id]);
  // read against the project: a video whose space is no longer listed is outside the spaces
  const space = spaceOfLayer(layer, project.manifest);
  if (shown !== space && !switchSpace(project.id, space)) {
    toast(translate('fly.space.busy'), {
      tone: 'warn',
      id: 'fly-video-busy',
      testId: 'fly-video-busy',
    });
    return false;
  }
  shell.getState().go('scene');
  const ws = workspace.getState();
  if (ws.playing) ws.pause();
  if (ws.hidden[layer.id]) ws.setLayerVisible(layer.id, true);
  ws.setActiveClip(layer.id);
  ws.setTime(clockAt(layer, t));
  const dock = videoDock.getState();
  if (dock.byProject[project.id] === 'closed') dock.restore(project.id);
  // In a narrow footage strip the docked tile gives way to its Pop out button, and with the
  // strip hidden there is no tile at all: the video then opens popped out, so that Open in
  // video always shows the video. Looked at once the scene has drawn.
  setTimeout(() => {
    if (workspace.getState().project?.id !== project.id) return;
    if (videoDock.getState().byProject[project.id] === 'floating') return;
    const tile = document.querySelector<HTMLElement>('[data-testid="video-tile"]');
    if ((tile?.offsetParent ?? null) === null) videoDock.getState().popOut(project.id);
  }, SEEN_AFTER_MS);
  return true;
}
