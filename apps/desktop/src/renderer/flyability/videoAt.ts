/**
 * A finding of an Inspector import in its flight's video (decision D14 and F4, 29 Nov 2026).
 *
 * The import gives a finding the layer of its flight's main camera video and the second it was
 * taken at (`external.video`). The video itself is a smaller copy made after the import, so the
 * layer is in the project only once that copy is made; until then the space's summary says
 * where the copy stands (`summary.videos.copies`). `videoMoment` reads both and says what the
 * issue card can offer: the video at its moment, or one honest line why not. `openVideoAt`
 * (videoOpen.ts) is the click.
 */
import type { InspectorVideoState, Issue, JobRecord, Layer, ProjectManifest } from '@aio/schema';

export type VideoLayer = Extract<Layer, { kind: 'video' }>;

/** A project folder as a key (`folderKey` of ../jobs, which this model must not load). */
const folderKey = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const sameFolder = (a: string, b: string): boolean => folderKey(a) === folderKey(b);

export const VIDEO_JOB = 'flyability.videos';

export type VideoMoment =
  /** The copy is made: the video opens at second `t`. */
  | { state: 'ready'; layer: VideoLayer; t: number }
  /**
   * No video to open: `preparing` (a copy job is at work), `stopped` (the copy is not made and
   * nothing is making it), `failed`, `gone` (the original is no longer where the export was),
   * `space` (the drive had too little free room), `none` (the flight has no video in the
   * import, or the videos were left out).
   */
  | { state: 'preparing' | 'stopped' | 'failed' | 'gone' | 'space' | 'none' };

interface CopyRow {
  flight: string;
  kind: 'main' | 'thermal';
  layer: string;
  state: InspectorVideoState;
}

/**
 * The copies as they stand in a project that holds the video layers `layers`: a copy written as
 * `ready` whose layer is no longer there (the person deleted that video dataset) is not ready. It
 * reads as waiting, so the summary and the issue card say it is not prepared, and **Prepare the
 * videos** makes it again.
 */
export function standingCopies<C extends { layer: string; state: InspectorVideoState }>(
  copies: readonly C[],
  layers: ReadonlySet<string>,
): C[] {
  return copies.map((c) =>
    c.state === 'ready' && !layers.has(c.layer) ? { ...c, state: 'waiting' } : c,
  );
}

/** The copies an import planned, of every space of the project, as they stand. */
function copiesOf(m: ProjectManifest): CopyRow[] {
  const videos = new Set(m.layers.flatMap((l) => (l.kind === 'video' ? [l.id] : [])));
  return standingCopies(
    (m.spaces ?? []).flatMap((s) => s.source?.summary?.videos?.copies ?? []),
    videos,
  );
}

/** Whether a copy job of this project is waiting to start or at work. */
export function copyingVideos(jobs: readonly JobRecord[], root: string): boolean {
  return jobs.some(
    (j) =>
      j.pipeline === VIDEO_JOB &&
      sameFolder(j.project, root) &&
      (j.status === 'starting' || j.status === 'running'),
  );
}

/**
 * What the card of `issue` can say about its flight's video; null for an issue that is not an
 * imported finding or names no flight. `copying`: a copy job of the project is at work.
 */
export function videoMoment(
  m: ProjectManifest,
  issue: Pick<Issue, 'external'>,
  copying: boolean,
): VideoMoment | null {
  const ext = issue.external;
  if (ext?.source !== 'flyability' || ext.flight === undefined) return null;
  const copies = copiesOf(m);
  const copy = ext.video
    ? copies.find((c) => c.layer === ext.video?.layer)
    : copies.find((c) => c.flight === ext.flight && c.kind === 'main');
  if (ext.video) {
    const layer = m.layers.find((l) => l.id === ext.video?.layer);
    if (layer?.kind === 'video') return { state: 'ready', layer, t: ext.video.t };
  }
  // no moment on the finding (the export did not say when the video started), or no layer yet
  if (!copy || copy.state === 'ready') return { state: 'none' };
  if (copy.state === 'waiting') return { state: copying ? 'preparing' : 'stopped' };
  return { state: copy.state };
}

/** The time on the project's clock (UTC ms) at second `t` of a video layer. */
export const clockAt = (layer: VideoLayer, t: number): number =>
  layer.flight.startUtcMs + layer.offsetMs + t * 1000;

/**
 * Whether a copy of the project's flight videos has just ended inside a copy job that goes on:
 * the job counts the copies it has dealt with (`live.detail.done`) and lists each finished one,
 * and the manifest holds the new layer and state by then. The window reads the manifest again,
 * so a video plays as soon as its copy is made, not only when the whole job ends.
 */
export function copyEnded(
  prev: readonly JobRecord[],
  next: readonly JobRecord[],
  root: string,
): boolean {
  const mark = (j: JobRecord | undefined): number =>
    j ? (j.live?.detail?.done ?? 0) + j.artifacts.length : 0;
  return next.some(
    (j) =>
      j.pipeline === VIDEO_JOB &&
      sameFolder(j.project, root) &&
      mark(j) > mark(prev.find((p) => p.id === j.id)),
  );
}
