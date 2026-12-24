import type { Issue } from '@aio/schema';
import { Icon, useT, type MessageKey } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useInspectionAvailability } from '../inspectionReview/availability';
import { useJobs, useShell } from '../shell';
import { findingInspection, videoMoment, type VideoMoment } from './videoAt';
import { copyStateOf, useVideoLane } from './videoLane';
import { openVideoAt } from './videoOpen';

/** One line for each way a finding can be without its video. */
const LINE: Record<Exclude<VideoMoment['state'], 'ready' | 'nomoment'>, MessageKey> = {
  preparing: 'fly.video.preparing',
  queued: 'fly.video.queued',
  stopped: 'fly.video.stopped',
  failed: 'fly.video.failed',
  gone: 'fly.video.gone',
  space: 'fly.video.noRoom',
  none: 'fly.video.none',
  omitted: 'fly.video.omitted',
  unavailable: 'fly.video.unavailable',
};
/** The states a person has to act on read as a warning; the others are plain. */
const WARN: ReadonlySet<VideoMoment['state']> = new Set(['failed', 'gone', 'space']);

/** m:ss of a moment in a video. */
export function momentClock(tS: number): string {
  const whole = Math.max(0, Math.floor(tS));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * The flight video of an imported finding, under its flight on the card: **Open in video** at
 * the finding's moment once the smaller copy is made, else one line that says where the copy
 * stands. Nothing for any other issue.
 */
export function FindingVideoRow({ issue }: { issue: Issue }) {
  const t = useT();
  const manifest = useWorkspace((s) => s.project?.manifest ?? null);
  const root = useWorkspace((s) => s.project?.root ?? null);
  const excludedLayers = useShell((s) => s.pkg?.header.excludedLayers);
  const videoOmitted = useShell((s) => s.pkg?.header.delivery?.videos === false);
  const lane = useVideoLane(root);
  const files = useInspectionAvailability();
  // where the copies of THIS finding's space stand: another space's job is not this one's
  const inspection = manifest ? findingInspection(manifest, issue) : undefined;
  const line = useJobs((s) => (root === null ? null : copyStateOf(s.jobs, lane, root, inspection)));
  if (!manifest) return null;
  const at: VideoMoment | null =
    videoOmitted && issue.external?.source === 'flyability'
      ? { state: 'omitted' }
      : videoMoment(manifest, issue, line, excludedLayers);
  if (!at) return null;
  if (at.state === 'ready' && files.unavailableVideos.has(issue.id))
    return (
      <div className="ic-loc" data-testid="fly-video-row" data-state="unavailable">
        <span>
          {t(excludedLayers ? 'fly.video.unavailable' : 'reviewEvidence.missingVideoFile')}
        </span>
      </div>
    );
  if (at.state === 'nomoment')
    // the export did not say when the video started: the flight's video opens at its start
    return (
      <div className="ic-loc" data-testid="fly-video-row" data-state="nomoment">
        <span>{t('fly.video.noMoment')}</span>
        <button
          type="button"
          className="btn sm"
          data-testid="fly-video-open"
          onClick={() => {
            openVideoAt(at.layer, 0);
          }}
        >
          <Icon name="play" size={12} />
          {t('fly.video.openStart')}
        </button>
      </div>
    );
  if (at.state === 'ready')
    return (
      <div className="ic-loc" data-testid="fly-video-row" data-state="ready">
        <button
          type="button"
          className="btn sm"
          data-testid="fly-video-open"
          onClick={() => {
            openVideoAt(at.layer, at.t);
          }}
        >
          <Icon name="play" size={12} />
          {t('fly.video.open')}
          <span className="faint mono">{momentClock(at.t)}</span>
        </button>
      </div>
    );
  const warn = WARN.has(at.state);
  return (
    <div
      className="ic-loc"
      role={at.state === 'preparing' || at.state === 'queued' ? 'status' : undefined}
      data-testid="fly-video-row"
      data-state={at.state}
      data-tone={warn ? 'warn' : undefined}
    >
      {warn && <Icon name="warn" size={14} />}
      <span>{t(LINE[at.state])}</span>
    </div>
  );
}
