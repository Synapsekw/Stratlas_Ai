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
   * The copy is made but the export did not say when the video started, so the finding has no
   * moment in it (review C9): the flight's video opens at its start.
   */
  | { state: 'nomoment'; layer: VideoLayer }
  /**
   * No video to open: `preparing` (a copy job of the space is at work), `queued` (its copies
   * wait in the app's line for another space's), `stopped` (the copy is not made and nothing is
   * making it), `failed`, `gone` (the original is no longer where the export was), `space` (the
   * drive had too little free room), `none` (the flight has no video in the import, or the videos
   * were left out). A package distinguishes an explicitly omitted layer from another
   * unavailable copy; the recipient cannot prepare either one.
   */
  | {
      state:
        | 'preparing'
        | 'queued'
        | 'stopped'
        | 'failed'
        | 'gone'
        | 'space'
        | 'none'
        | 'omitted'
        | 'unavailable';
    };

/** Where the copies of a space stand in the app's line (`videoLane.ts`). */
export type CopyLine = 'running' | 'queued' | null;

interface CopyRow {
  flight: string;
  kind: 'main' | 'thermal';
  layer: string;
  state: InspectorVideoState;
  /** The inspection of the space whose summary lists the copy. */
  inspection: string;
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
    (m.spaces ?? []).flatMap((s) =>
      (s.source?.summary?.videos?.copies ?? []).map((c) => ({
        ...c,
        inspection: s.source?.inspectionId ?? '',
      })),
    ),
    videos,
  );
}

/** The clip a frame can open, excluding a copy awaiting replacement after a reimport. */
export function readyVideoLayer(
  m: ProjectManifest,
  id: string,
  copies = copiesOf(m),
): VideoLayer | null {
  const layer = m.layers.find((l) => l.id === id);
  if (layer?.kind !== 'video') return null;
  const row = copies.find((c) => c.layer === id);
  return row === undefined || row.state === 'ready' ? layer : null;
}

/** The copy of the video a finding is in: the one its moment names, else its flight's main one. */
function copyOfFinding(copies: readonly CopyRow[], ext: NonNullable<Issue['external']>) {
  return ext.video
    ? (copies.find((c) => c.layer === ext.video?.layer) ??
        copies.find((c) => c.flight === ext.flight && c.kind === 'main'))
    : copies.find((c) => c.flight === ext.flight && c.kind === 'main');
}

/**
 * The inspection whose space holds the copy of a finding's video (its copy job is that space's);
 * undefined for an issue that is not an imported finding, or whose flight has no planned copy.
 */
export function findingInspection(
  m: ProjectManifest,
  issue: Pick<Issue, 'external'>,
): string | undefined {
  const ext = issue.external;
  if (ext?.source !== 'flyability' || ext.flight === undefined) return undefined;
  return copyOfFinding(copiesOf(m), ext)?.inspection;
}

/**
 * Whether a copy job of this project is starting or at work; with `inspection`, one of that
 * inspection's space only (review C5: another space's job is not this one's).
 */
export function copyingVideos(
  jobs: readonly JobRecord[],
  root: string,
  inspection?: string,
): boolean {
  return jobs.some(
    (j) =>
      j.pipeline === VIDEO_JOB &&
      sameFolder(j.project, root) &&
      (j.status === 'starting' || j.status === 'running') &&
      (inspection === undefined || namesInspection(j, inspection)),
  );
}

/** Whether a job's params name the inspection (as an id, or `{ id }` as an import names it). */
export function namesInspection(j: Pick<JobRecord, 'params'>, inspection: string): boolean {
  const list = j.params.inspections;
  return (
    Array.isArray(list) &&
    list.some((i: unknown) =>
      typeof i === 'string' ? i === inspection : (i as { id?: unknown } | null)?.id === inspection,
    )
  );
}

/**
 * What the card of `issue` can say about its flight's video; null for an issue that is not an
 * imported finding or names no flight. `line`: where the copies of the finding's space stand in
 * the app's line (`true` reads as `running`, for callers that only know a job is at work).
 *
 * The video plays only when its layer is there AND its copy reads as made (review C4): a copy
 * that waits again (a re-import whose original changed) or ended another way never plays, even
 * while a finding still names its layer. A finding without a moment (the export did not say when
 * the video started) opens its flight's video at its start once that copy is made (review C9).
 */
export function videoMoment(
  m: ProjectManifest,
  issue: Pick<Issue, 'external'>,
  line: CopyLine | boolean,
  /** Present only for an opened package, even when the sender excluded no layers. */
  excludedLayers?: readonly string[],
): VideoMoment | null {
  const ext = issue.external;
  if (ext?.source !== 'flyability' || ext.flight === undefined) return null;
  const at: CopyLine = line === true ? 'running' : line === false ? null : line;
  const copies = copiesOf(m);
  const copy = copyOfFinding(copies, ext);
  if (ext.video) {
    const layer = readyVideoLayer(m, ext.video.layer, copies);
    if (layer) return { state: 'ready', layer, t: ext.video.t };
  } else if (copy) {
    const layer = readyVideoLayer(m, copy.layer, copies);
    if (layer) return { state: 'nomoment', layer };
  }
  const layerId = ext.video?.layer ?? copy?.layer;
  if (excludedLayers && layerId)
    return { state: excludedLayers.includes(layerId) ? 'omitted' : 'unavailable' };
  // the flight has no planned copy, or the videos were left out
  if (!copy || copy.state === 'ready') return { state: 'none' };
  if (copy.state === 'waiting')
    return { state: at === 'running' ? 'preparing' : at === 'queued' ? 'queued' : 'stopped' };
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
