import type { Issue } from '@aio/schema';
import { Icon, useT, type MessageKey } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useJobs } from '../shell';
import { copyingVideos, videoMoment, type VideoMoment } from './videoAt';
import { openVideoAt } from './videoOpen';

/** One line for each way a finding can be without its video. */
const LINE: Record<Exclude<VideoMoment['state'], 'ready'>, MessageKey> = {
  preparing: 'fly.video.preparing',
  stopped: 'fly.video.stopped',
  failed: 'fly.video.failed',
  gone: 'fly.video.gone',
  space: 'fly.video.noRoom',
  none: 'fly.video.none',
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
  const copying = useJobs((s) => root !== null && copyingVideos(s.jobs, root));
  if (!manifest) return null;
  const at = videoMoment(manifest, issue, copying);
  if (!at) return null;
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
      role={at.state === 'preparing' ? 'status' : undefined}
      data-testid="fly-video-row"
      data-state={at.state}
      data-tone={warn ? 'warn' : undefined}
    >
      {warn && <Icon name="warn" size={14} />}
      <span>{t(LINE[at.state])}</span>
    </div>
  );
}
