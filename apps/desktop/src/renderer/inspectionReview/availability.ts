import {
  spaceOfIssue,
  spaceOfLayer,
  type AssetRef,
  type Issue,
  type ProjectManifest,
} from '@aio/schema';
import { assetUrl, useWorkspace } from '@aio/workspace';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { videoMoment } from '../flyability/videoAt';

function videoUrl(projectId: string, manifest: ProjectManifest, issue: Issue): string | null {
  const moment = videoMoment(manifest, issue, null);
  if (!moment || (moment.state !== 'ready' && moment.state !== 'nomoment')) return null;
  if (spaceOfLayer(moment.layer, manifest) !== spaceOfIssue(manifest, issue)) return null;
  return assetUrl(projectId, moment.layer.src);
}

/** The project protocol handles HEAD on disk and inside a package without streaming media. */
async function available(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return response.ok && response.headers.get('content-length') !== '0';
  } catch {
    return false;
  }
}

export async function probeInspectionVideo(
  projectId: string,
  manifest: ProjectManifest,
  issue: Issue,
): Promise<boolean> {
  const url = videoUrl(projectId, manifest, issue);
  return !!url && available(url);
}

interface Files {
  /** Distinct, readable pictures linked to the selected inspection findings. */
  availablePhotos: number;
  missingUrls: ReadonlySet<string>;
  missingPhotos: ReadonlySet<string>;
  unavailableVideos: ReadonlySet<string>;
}
interface Link {
  id: string;
  photos: (string | null)[];
  video: string | null;
}
function linksFor(projectId: string, manifest: ProjectManifest, issues: readonly Issue[]): Link[] {
  const findings = issues.filter((i) => i.external?.source === 'flyability');
  if (!findings.length) return [];
  const photos = new Map<string, { space: string; items: Map<string, AssetRef> }>();
  for (const layer of manifest.layers) {
    if (layer.kind === 'photos')
      photos.set(layer.id, {
        space: spaceOfLayer(layer, manifest),
        items: new Map(layer.items.map((item) => [item.id, item.src])),
      });
  }
  return findings.map((issue) => {
    const space = spaceOfIssue(manifest, issue);
    const shots = issue.sightings.flatMap((s) => {
      if (s.on !== 'image') return [];
      const layer = photos.get(s.layer);
      const ref = layer?.space === space ? layer.items.get(s.photo) : null;
      return [ref ? assetUrl(projectId, ref) : null];
    });
    if (
      issue.inspectionReview?.photos?.some(
        (p) =>
          !issue.sightings.some(
            (s) => s.on === 'image' && s.layer === p.layer && s.photo === p.photo,
          ),
      )
    )
      shots.push(null);
    return {
      id: issue.id,
      photos: shots,
      video: issue.external?.video ? videoUrl(projectId, manifest, issue) : null,
    };
  });
}

async function check(links: Link[], active: () => boolean): Promise<Files> {
  const urls = [
    ...new Set(
      links
        .flatMap((link) => [...link.photos, link.video])
        .filter((url): url is string => url !== null),
    ),
  ];
  const found = new Set<string>();
  let index = 0;
  async function worker() {
    while (active() && index < urls.length) {
      const url = urls[index++];
      if (url && (await available(url))) found.add(url);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, urls.length) }, worker));
  const missingPhotos = new Set<string>();
  const unavailableVideos = new Set<string>();
  for (const link of links) {
    if (!link.photos.length || link.photos.some((url) => !url || !found.has(url)))
      missingPhotos.add(link.id);
    if (!link.video || !found.has(link.video)) unavailableVideos.add(link.id);
  }
  return {
    availablePhotos: new Set(
      links.flatMap((link) => link.photos.filter((url) => url && found.has(url))),
    ).size,
    missingPhotos,
    unavailableVideos,
    missingUrls: new Set(urls.filter((url) => !found.has(url))),
  };
}

export const inspectionFiles = (
  projectId: string,
  manifest: ProjectManifest,
  issues: readonly Issue[],
) => check(linksFor(projectId, manifest, issues), () => true);

const empty: Files = {
  availablePhotos: 0,
  missingUrls: new Set(),
  missingPhotos: new Set(),
  unavailableVideos: new Set(),
};

/** One inspection per open project across Reports, the register and the card. Editing text or
 * status never starts another file sweep. A recheck supersedes outstanding work. */
function createChecks() {
  let current = { ...empty, checking: false };
  const listeners = new Set<() => void>();
  let generation = 0;
  let key = '';
  let previous: readonly Issue[] | null = null;
  let links: Link[] = [];
  function publish(snapshot: typeof current) {
    current = snapshot;
    for (const listener of listeners) listener();
  }
  const refresh = () => {
    const ticket = ++generation;
    if (!links.length) {
      publish({ ...empty, checking: false });
      return;
    }
    publish({ ...current, checking: true });
    const active = () => generation === ticket;
    void check(links, active).then((files) => {
      if (active()) publish({ ...files, checking: false });
    });
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => current,
    update: (projectId: string, manifest: ProjectManifest, issues: readonly Issue[]) => {
      if (previous === issues) return;
      previous = issues;
      const next = linksFor(projectId, manifest, issues);
      const nextKey = JSON.stringify(next);
      if (nextKey === key) return;
      key = nextKey;
      links = next;
      refresh();
    },
    refresh,
  };
}

const idle = createChecks();
const projects = new WeakMap<
  ProjectManifest,
  { seq: number; store: ReturnType<typeof createChecks> }
>();
function checksFor(manifest: ProjectManifest | undefined, seq: number) {
  if (!manifest) return idle;
  const saved = projects.get(manifest);
  if (saved?.seq === seq) return saved.store;
  const store = createChecks();
  projects.set(manifest, { seq, store });
  return store;
}

export function useInspectionAvailability() {
  const project = useWorkspace((s) => s.project);
  const seq = useWorkspace((s) => s.openSeq);
  const issues = useWorkspace((s) => s.issues);
  const store = checksFor(project?.manifest, seq);
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => {
    if (project) store.update(project.id, project.manifest, issues);
  }, [store, project, issues]);
  return useMemo(() => ({ ...state, refresh: store.refresh }), [state, store]);
}
