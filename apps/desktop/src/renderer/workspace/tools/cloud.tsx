/** The scan controls shared by the Point cloud workbench, Display, the tree and the tools. */
import { isLocalSpace, layersOfSpace, type Layer } from '@aio/schema';
import { useWorkspace, workspace } from '@aio/workspace';
import { useMemo } from 'react';
import { activeSpaceNow, useActiveSpace } from '../../spaces/activeSpace';

const isCloud = (l: Layer): l is Extract<Layer, { kind: 'pointcloud' }> => l.kind === 'pointcloud';

// SpacesMount remembers which layers are hidden on leaving a room, including a room left
// completely dark. Keep the separate selection behind its Show button until the next open.
let openSeq = -1;
const hiddenSelections = new Map<string, Set<string>>();

/** One write per press. A date folder may cover only some of the room's clouds. */
export function setCloudsVisible(visible: boolean, within?: readonly string[]): void {
  const ws = workspace.getState();
  const manifest = ws.project?.manifest;
  const space = activeSpaceNow();
  if (!manifest || !space) return;
  const clouds = layersOfSpace(manifest, space)
    .filter(isCloud)
    .filter((l) => !within || within.includes(l.id));
  if (!clouds.length) return;
  const ids = clouds.map((l) => l.id);
  if (!isLocalSpace(manifest, space)) {
    ws.setLayersVisible(ids, visible);
    return;
  }
  if (ws.openSeq !== openSeq) {
    openSeq = ws.openSeq;
    hiddenSelections.clear();
  }
  const shown = ids.filter((id) => !ws.hidden[id]);
  if (!visible) {
    if (shown.length > 0) {
      hiddenSelections.set(space, new Set(shown));
      ws.setLayersVisible(shown, false);
    }
    return;
  }
  if (shown.length > 0) return;
  const previous = hiddenSelections.get(space);
  const restore = ids.filter((id) => previous?.has(id));
  // The importer saves just the merged scan as visible when it has one. Honour those
  // defaults even after a rename, or if every member of the saved selection was removed.
  if (!restore.length) restore.push(...clouds.filter((l) => l.visible).map((l) => l.id));
  ws.setLayersVisible(restore.length ? restore : ids.slice(0, 1), true);
}

export function useSpaceLayers() {
  const manifest = useWorkspace((s) => s.project?.manifest);
  const { spaceId } = useActiveSpace();
  return useMemo(() => (manifest ? layersOfSpace(manifest, spaceId) : []), [manifest, spaceId]);
}

export function useCloudLayers() {
  const layers = useSpaceLayers();
  const { mapAvailable } = useActiveSpace();
  const clouds = useMemo(() => layers.filter(isCloud), [layers]);
  const shown = useWorkspace((s) => clouds.some((l) => !s.hidden[l.id]));
  return {
    clouds,
    shown,
    compare: !mapAvailable && clouds.length > 1,
    toggle: () => {
      setCloudsVisible(!shown);
    },
    showAll: () => {
      workspace.getState().setLayersVisible(
        clouds.map((l) => l.id),
        true,
      );
    },
    isolate: (id: string) => {
      workspace.getState().applyVisibility(
        [id],
        clouds.filter((l) => l.id !== id).map((l) => l.id),
      );
    },
  };
}
