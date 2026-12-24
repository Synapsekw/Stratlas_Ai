import type { InspectorImportSummary, ProjectManifest, Space } from '@aio/schema';
import { formatBytes, formatDuration, type t as translate } from '@aio/ui';
import { captureTime } from '../issueCard/flightLine';
import { standingCopies } from './videoAt';

/*
 * What an Inspector import brought into its space, in the words the window shows (confined-space
 * plan, items 50, 54 and 57). The counts are the ones `flyability.import` wrote on the space
 * (`Space.source.summary`); a space without them (an older import, or a summary this build cannot
 * read) gives a view that claims nothing.
 */

type T = typeof translate;

/** The things an import brings, in the order they are listed. */
export type ArrivedKind = 'clouds' | 'flightLines' | 'findings' | 'pictures' | 'videos';

export interface ArrivedRow {
  kind: ArrivedKind;
  count: number;
  /** The count with its words: "7 point clouds". */
  label: string;
  /** The count by kind: "95 original, 95 annotated, 93 thermal". */
  detail: string | null;
  /** Where in the app the thing is; null when no sentence fits what arrived. */
  where: string | null;
  /**
   * What still needs the person: findings without a rating, without a place, and those whose
   * point cloud lies nearer than the drone's reading (`differ`). No note says that a finding was
   * checked and agrees: the import's check leaves most findings unchecked.
   */
  notes: string[];
}

export interface SummaryView {
  /** False: the import recorded nothing, so no count is shown. */
  known: boolean;
  /**
   * The space was made ahead of its import, which is still queued or running: nothing arrived
   * yet, and that is not an import on older processing tools.
   */
  pending: boolean;
  description: string | null;
  rows: ArrivedRow[];
  /** One line per flight read, with its date and duration when the export has them. */
  flights: string[];
  /** What the export holds and the import did not bring, each with its count and reason. */
  leftOut: string[];
  /** Every count of what was left out is zero and the videos came. */
  nothingLeftOut: boolean;
  /** Copies of the flight videos are still to be made, and a copy job is making them. */
  videosPreparing: boolean;
  /** Where the smaller copies of the flight videos stand: one line per state that has any. */
  videoLines: VideoLine[];
  /** A copy is not made and nothing is making it: **Prepare the videos** is offered. */
  videosRetry: boolean;
}

/** One state of the video copies, said in a line; `warn`: the person has to act on it. */
export interface VideoLine {
  state:
    | 'preparing'
    | 'queued'
    | 'stopped'
    | 'failed'
    | 'gone'
    | 'space'
    | 'leftOut'
    | 'omitted'
    | 'unavailable';
  text: string;
  warn: boolean;
}

/**
 * The lines for the copies of a summary's flight videos. `copying`: a copy job of the project is
 * at work, `percent` how far it is. While one is at work the copies that wait read as being
 * prepared, with how many are ready; with none at work they read as stopped. A copy that
 * failed, whose original is gone or that had no room is counted and said, each with its reason.
 * `layers`: the ids of the project's video layers; a caller that has the project passes them.
 */
export function videoLines(
  s: InspectorImportSummary,
  t: T,
  opts: {
    copying?: boolean;
    queued?: boolean;
    percent?: number;
    layers?: ReadonlySet<string>;
  } = {},
): VideoLine[] {
  const written = s.videos?.copies ?? [];
  // against the project's layers a ready copy whose video dataset was deleted is not ready
  const copies = opts.layers ? standingCopies(written, opts.layers) : written;
  const count = (state: (typeof copies)[number]['state']) =>
    copies.filter((c) => c.state === state).length;
  const waiting = count('waiting');
  const lines: VideoLine[] = [];
  // this import left the videos out, and the copies an earlier import made are kept
  if (s.videos?.leftOut === true)
    lines.push({
      state: 'leftOut',
      warn: false,
      text: t('fly.summary.videosLeftOut', { count: copies.length }),
    });
  if (waiting > 0 && opts.copying === true)
    lines.push({
      state: 'preparing',
      warn: false,
      text: t('fly.summary.videosProgress', {
        ready: count('ready'),
        total: copies.length,
        percent: Math.round(Math.min(1, Math.max(0, opts.percent ?? 0)) * 100),
      }),
    });
  // the space's copies wait in the app's line for another space's (review C1)
  else if (waiting > 0 && opts.queued === true)
    lines.push({
      state: 'queued',
      warn: false,
      text: t('fly.summary.videosQueued', { count: waiting }),
    });
  else if (waiting > 0)
    lines.push({
      state: 'stopped',
      warn: true,
      text: t('fly.summary.videosStopped', { count: waiting }),
    });
  const ended = [
    ['failed', 'fly.summary.videosFailed'],
    ['gone', 'fly.summary.videosGone'],
    ['space', 'fly.summary.videosNoRoom'],
  ] as const;
  for (const [state, key] of ended)
    if (count(state) > 0) lines.push({ state, warn: true, text: t(key, { count: count(state) }) });
  return lines;
}

/** Whether a space came from an Inspector import, so that "What arrived" can be asked of it. */
export function hasImportSummary(space: Pick<Space, 'source'>): boolean {
  return space.source?.kind === 'flyability';
}

const cloudsOf = (s: InspectorImportSummary) => s.clouds.flights + s.clouds.merged;
const picturesOf = (s: InspectorImportSummary) =>
  s.pictures.original + s.pictures.annotated + s.pictures.thermal;
const videosOf = (s: InspectorImportSummary) => (s.videos ? s.videos.main + s.videos.thermal : 0);

/** The import counts describe the source project. A package may carry only some of those videos. */
function packageVideos(
  s: InspectorImportSummary,
  t: T,
  layers: ReadonlySet<string>,
  excluded: readonly string[],
) {
  const copies = s.videos?.copies ?? [];
  const omitted = copies.filter((c) => !layers.has(c.layer) && excluded.includes(c.layer)).length;
  // Older imports recorded only counts. With no layer ids, an omission cannot be proven.
  const available = copies.length
    ? copies.filter((c) => c.state === 'ready' && layers.has(c.layer)).length
    : Math.min(videosOf(s), layers.size);
  const unavailable = Math.max(copies.length, videosOf(s)) - available - omitted;
  const lines: VideoLine[] = [];
  if (omitted > 0)
    lines.push({
      state: 'omitted',
      warn: false,
      text: t('fly.summary.videosOmitted', { count: omitted }),
    });
  if (unavailable > 0)
    lines.push({
      state: 'unavailable',
      warn: true,
      text: t('fly.summary.videosUnavailable', { count: unavailable }),
    });
  return { available, lines };
}

function flightLine(f: NonNullable<InspectorImportSummary['flights']>[number], t: T): string {
  // the start with its clock, and the duration said as one: "6:23" alone reads as a time of day
  const date = f.startedAt === undefined ? null : captureTime(f.startedAt);
  const duration = f.durationS === undefined ? null : formatDuration(f.durationS * 1000);
  if (date !== null && duration !== null)
    return t('fly.summary.flight', { name: f.name, date, duration });
  if (duration !== null) return t('fly.summary.flightDuration', { name: f.name, duration });
  // the export has the start only, or neither: the line names what it has
  return [f.name, date].filter((x) => x !== null).join(', ');
}

function leftOutLines(s: InspectorImportSummary, t: T): string[] {
  const line = (
    key:
      | 'fly.summary.leftOut.pois'
      | 'fly.summary.leftOut.adjusted'
      | 'fly.summary.leftOut.frames'
      | 'fly.summary.leftOut.thumbnails'
      | 'fly.summary.leftOut.poses'
      | 'fly.summary.leftOut.videos',
    count: number,
  ) => (count > 0 ? [t(key, { count })] : []);
  return [
    ...line('fly.summary.leftOut.pois', s.leftOut.poisWithoutSnapshot),
    ...line('fly.summary.leftOut.adjusted', s.leftOut.adjustedPictures),
    ...line('fly.summary.leftOut.frames', s.leftOut.cameraFrames),
    ...line('fly.summary.leftOut.thumbnails', s.leftOut.thumbnails),
    ...line('fly.summary.leftOut.poses', s.leftOut.invalidPoses),
    ...(s.videos
      ? line('fly.summary.leftOut.videos', s.videos.missing)
      : [t('fly.summary.noVideos')]),
  ];
}

/**
 * The summary of one space as the window lists it. `copying`: a job is making the smaller copies
 * of the project's flight videos, `percent` how far it is (0 to 1); the videos read as "being
 * prepared" only while such a job is at work and a copy of this space still waits.
 */
export function summaryView(
  space: Pick<Space, 'source' | 'description'>,
  t: T,
  opts: {
    copying?: boolean;
    queued?: boolean;
    percent?: number;
    layers?: ReadonlySet<string>;
    /** A delivery can exclude the 3D pins of every finding on purpose. */
    cloudsOmitted?: boolean;
    /** Present only for a package. Its video layers are scoped to this space. */
    excludedLayers?: readonly string[];
  } = {},
): SummaryView {
  const s = space.source?.summary;
  const description = space.description?.trim() ? space.description.trim() : null;
  if (!s)
    return {
      known: false,
      pending: space.source?.pending === true,
      description,
      rows: [],
      flights: [],
      leftOut: [],
      nothingLeftOut: false,
      videosPreparing: false,
      videoLines: [],
      videosRetry: false,
    };
  const note = (
    key: 'fly.summary.unrated' | 'fly.summary.unplaced' | 'fly.summary.differ',
    count: number,
  ) => (count > 0 ? [t(key, { count })] : []);
  const packaged = opts.excludedLayers
    ? packageVideos(s, t, opts.layers ?? new Set(), opts.excludedLayers)
    : null;
  const rows: ArrivedRow[] = [
    {
      kind: 'clouds',
      count: cloudsOf(s),
      label: t('fly.count.clouds', { count: cloudsOf(s) }),
      detail: null,
      // with a merged cloud only that one is shown at first; without one, every flight's
      where:
        s.clouds.merged > 0 ? t('fly.summary.where.clouds') : t('fly.summary.where.cloudsNoMerged'),
      notes: [],
    },
    {
      kind: 'flightLines',
      count: s.flightLines,
      label: t('fly.count.flightLines', { count: s.flightLines }),
      detail: null,
      where: t('fly.summary.where.flightLines'),
      notes: [],
    },
    {
      kind: 'findings',
      count: s.findings.total,
      label: t('fly.count.findings', { count: s.findings.total }),
      detail: null,
      where: t('fly.summary.where.findings'),
      notes: [
        ...note('fly.summary.unrated', s.findings.unrated),
        ...note('fly.summary.unplaced', opts.cloudsOmitted ? 0 : s.findings.unplaced),
        ...note('fly.summary.differ', s.findings.differ),
      ],
    },
    {
      kind: 'pictures',
      count: picturesOf(s),
      label: t('fly.count.pictures', { count: picturesOf(s) }),
      detail: t('fly.count.picturesByKind', { ...s.pictures }),
      where: t('fly.summary.where.pictures'),
      notes: [],
    },
    ...(s.videos
      ? [
          {
            kind: 'videos' as const,
            count: videosOf(s),
            label: t('fly.count.videos', { count: videosOf(s) }),
            detail: t('fly.count.videosByKind', {
              main: s.videos.main,
              thermal: s.videos.thermal,
              size: formatBytes(s.videos.bytes),
            }),
            where: packaged?.available === 0 ? null : t('fly.summary.where.videos'),
            notes: [],
          },
        ]
      : []),
  ];
  const leftOut = leftOutLines(s, t);
  const lines = packaged?.lines ?? videoLines(s, t, opts);
  return {
    known: true,
    pending: false,
    description,
    rows,
    flights: (s.flights ?? []).map((f) => flightLine(f, t)),
    leftOut,
    nothingLeftOut: leftOut.length === 0,
    videosPreparing: lines.some((l) => l.state === 'preparing'),
    videoLines: lines,
    // nothing to prepare while the space's copies are made or wait, or when the only line says
    // the videos were left out
    videosRetry:
      !packaged &&
      opts.copying !== true &&
      opts.queued !== true &&
      lines.some((l) => l.state !== 'leftOut'),
  };
}

/** What arrived in one line, for the import card: only what is there. */
export function countsList(s: InspectorImportSummary, t: T): string {
  const parts: [number, string][] = [
    [cloudsOf(s), t('fly.count.clouds', { count: cloudsOf(s) })],
    [s.flightLines, t('fly.count.flightLines', { count: s.flightLines })],
    [s.findings.total, t('fly.count.findings', { count: s.findings.total })],
    [picturesOf(s), t('fly.count.pictures', { count: picturesOf(s) })],
    [videosOf(s), t('fly.count.videos', { count: videosOf(s) })],
  ];
  return parts
    .filter(([n]) => n > 0)
    .map(([, text]) => text)
    .join(', ');
}

/**
 * The counts of the spaces of ONE export added up (one import job of several inspections); null
 * for none. The points of interest without a snapshot are a count of the export, the same on each
 * of its spaces, so that number is taken once and never added up.
 */
export function sumSummaries(
  list: readonly InspectorImportSummary[],
): InspectorImportSummary | null {
  const [first, ...rest] = list;
  if (!first) return null;
  return rest.reduce<InspectorImportSummary>((a, b) => {
    const videos =
      a.videos || b.videos
        ? {
            main: (a.videos?.main ?? 0) + (b.videos?.main ?? 0),
            thermal: (a.videos?.thermal ?? 0) + (b.videos?.thermal ?? 0),
            bytes: (a.videos?.bytes ?? 0) + (b.videos?.bytes ?? 0),
            missing: (a.videos?.missing ?? 0) + (b.videos?.missing ?? 0),
          }
        : undefined;
    return {
      at: a.at > b.at ? a.at : b.at,
      clouds: {
        flights: a.clouds.flights + b.clouds.flights,
        merged: a.clouds.merged + b.clouds.merged,
      },
      flightLines: a.flightLines + b.flightLines,
      findings: {
        total: a.findings.total + b.findings.total,
        unrated: a.findings.unrated + b.findings.unrated,
        unplaced: a.findings.unplaced + b.findings.unplaced,
        differ: a.findings.differ + b.findings.differ,
      },
      pictures: {
        original: a.pictures.original + b.pictures.original,
        annotated: a.pictures.annotated + b.pictures.annotated,
        thermal: a.pictures.thermal + b.pictures.thermal,
      },
      ...(videos ? { videos } : {}),
      leftOut: {
        poisWithoutSnapshot: Math.max(a.leftOut.poisWithoutSnapshot, b.leftOut.poisWithoutSnapshot),
        adjustedPictures: a.leftOut.adjustedPictures + b.leftOut.adjustedPictures,
        cameraFrames: a.leftOut.cameraFrames + b.leftOut.cameraFrames,
        thumbnails: a.leftOut.thumbnails + b.leftOut.thumbnails,
        invalidPoses: a.leftOut.invalidPoses + b.leftOut.invalidPoses,
      },
    };
  }, first);
}

/**
 * A count's sentence parted into its number and its words ("7", "point clouds"), so the numbers
 * of a list sit in one column. A sentence that does not lead with the number stays whole.
 */
export function splitCount(label: string, count: number): { number: string; words: string } {
  const lead = `${String(count)} `;
  return label.startsWith(lead)
    ? { number: String(count), words: label.slice(lead.length) }
    : { number: '', words: label };
}

/**
 * The spaces an import job filled, in the order of its inspections: the space each was sent to
 * (`params.spaces`), else the one that came from that inspection.
 */
export function spacesOfImport(m: ProjectManifest, params: Record<string, unknown>): string[] {
  const list = Array.isArray(params.inspections) ? params.inspections : [];
  const sent = (params.spaces ?? {}) as Record<string, unknown>;
  const spaces = m.spaces ?? [];
  const out: string[] = [];
  for (const i of list) {
    const id = (i as { id?: unknown } | null)?.id;
    if (typeof id !== 'string') continue;
    const space =
      spaces.find((s) => s.id === sent[id]) ?? spaces.find((s) => s.source?.inspectionId === id);
    if (space && !out.includes(space.id)) out.push(space.id);
  }
  return out;
}

/**
 * What can be said of a space right after an import job of it ended. `fresh`: the space carries
 * the counts of this import (written after the job started). `waiting`: it does not yet, and the
 * project has not been read again since the job ended. `unknown`: read again, and still no counts
 * of this import (it ran on processing tools that record none).
 *
 * The import stamps its summary when it ENDS, in whole seconds (`summary.at`); the job's start is
 * in milliseconds. So the start is taken down to its second: an import that ends within the
 * second it started in is still this run's, and the summary of an earlier import of the same
 * space (stamped before this job started) never is.
 */
export function arrivalState(
  space: Pick<Space, 'source'>,
  jobStartedAt: string | undefined,
  reread: boolean,
): 'fresh' | 'waiting' | 'unknown' {
  const at = space.source?.summary?.at;
  const ms = jobStartedAt === undefined ? Number.NaN : Date.parse(jobStartedAt);
  const started = Math.floor(ms / 1000) * 1000;
  if (at !== undefined && (Number.isNaN(started) || Date.parse(at) >= started)) return 'fresh';
  return reread ? 'unknown' : 'waiting';
}
