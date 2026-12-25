import {
  clipWindow,
  clockForVideoTime,
  syncDecision,
  type ClipTiming,
  type SyncAction,
} from './clock';
import { clockOf, nowOf } from '@aio/workspace';
import { loadFrameIndex, stepTimeMs } from './frameIndex';
import { findVideoLayer, resolveAsset, videoStore, type VideoLayer } from './runtime';

export type PlayerStatus = 'loading' | 'ready' | 'no-footage' | 'error';

/**
 * One `<video>` element for one video layer, kept in sync with the project clock by the rules in
 * `clock.ts`. Shared by every consumer of the clip (video windows, the 3D projector) through
 * `acquirePlayer` / `releasePlayer`, so a clip is decoded once.
 */
export class ClipPlayer {
  readonly video: HTMLVideoElement;
  readonly layer: VideoLayer;
  status: PlayerStatus = 'loading';
  error: string | null = null;
  /** The video's mean frame rate, estimated from presented frames without an index. */
  fps = 30;
  private readonly lifetime = new AbortController();
  private indexing = false;
  private frameTimes: number[] | null | undefined;
  private pendingSteps: (1 | -1)[] = [];
  private lastAction: SyncAction | null = null;
  private lastWrittenMs: number | null = null;
  private lastMediaTime = -1;
  private readonly listeners = new Set<() => void>();
  private readonly frameListeners = new Set<() => void>();
  private readonly unsub: () => void;
  private disposed = false;
  private rvfcId = 0;

  constructor(layer: VideoLayer) {
    this.layer = layer;
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    // aio:// must answer with CORS headers so WebGL and canvas can read the frames.
    v.crossOrigin = 'anonymous';
    v.disablePictureInPicture = true;
    v.src = resolveAsset(layer.src);
    this.video = v;
    const { signal } = this.lifetime;
    v.addEventListener('loadedmetadata', this.onMeta, { signal });
    v.addEventListener('ended', this.onEnded, { signal });
    v.addEventListener('error', this.onError, { signal });
    v.addEventListener('seeked', this.onSeeked, { signal });
    v.addEventListener('play', this.emit, { signal });
    v.addEventListener('pause', this.onPause, { signal });
    // the clock moves every frame; of the rest of the workspace only these steer the sync
    const offClock = clockOf(videoStore()).subscribe(() => {
      this.pendingSteps.length = 0;
      this.apply();
    });
    const offWs = videoStore().subscribe((s, p) => {
      if (s.playing || s.activeClip !== p.activeClip || s.openSeq !== p.openSeq)
        this.pendingSteps.length = 0;
      if (s.playing !== p.playing || s.rate !== p.rate || s.activeClip !== p.activeClip)
        this.apply();
    });
    this.unsub = () => {
      offClock();
      offWs();
    };
    this.scheduleFrame();
    this.apply();
  }

  get timing(): ClipTiming {
    return {
      startUtcMs: this.layer.flight.startUtcMs,
      offsetMs: this.layer.offsetMs,
      durationS: this.video.duration,
    };
  }

  /** Clip extent on the project clock (end is the start until metadata is loaded). */
  get window(): { startMs: number; endMs: number } {
    return clipWindow(this.timing);
  }

  get playing(): boolean {
    return !this.video.paused && !this.video.ended;
  }

  /** Keep successive steps in order while reading the index. A seek or clip change cancels them. */
  stepFrame(dir: 1 | -1) {
    if (this.disposed) return;
    videoStore().getState().pause();
    if (this.frameTimes === undefined) {
      this.pendingSteps.push(dir);
      void this.loadIndex();
    } else this.seekFrames([dir]);
  }

  private async loadIndex() {
    if (this.indexing || this.frameTimes !== undefined || this.disposed) return;
    this.indexing = true;
    // Other containers and sources without range support keep the estimated-rate fallback.
    const index = await loadFrameIndex(this.video.src, this.lifetime.signal).catch(() => null);
    if (this.lifetime.signal.aborted) return;
    this.indexing = false;
    this.frameTimes =
      index?.frameTimesMs.length && Number.isFinite(index.fps) && index.fps > 0
        ? index.frameTimesMs
        : null;
    if (this.frameTimes && index) this.fps = index.fps;
    if (this.pendingSteps.length) this.seekFrames(this.pendingSteps.splice(0));
    this.emit();
  }

  private seekFrames(steps: readonly (1 | -1)[]) {
    const { startMs, endMs } = this.window;
    let t = nowOf(videoStore()) - startMs;
    for (const dir of steps) {
      t = this.frameTimes ? stepTimeMs(this.frameTimes, t, dir) : t + (dir * 1000) / this.fps;
      t = Math.max(0, t);
      if (Number.isFinite(this.video.duration)) t = Math.min(endMs - startMs, t);
    }
    videoStore()
      .getState()
      .setTime(startMs + t);
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  /**
   * Called once per frame the video presents (requestVideoFrameCallback; each animation frame
   * without it), e.g. to draw a view that shows the video once per new frame.
   */
  onVideoFrame(cb: () => void): () => void {
    this.frameListeners.add(cb);
    return () => {
      this.frameListeners.delete(cb);
    };
  }

  /** Resolves once the frame for the current clock time is decoded. */
  async ready(): Promise<void> {
    if (this.disposed) throw new Error('Video closed');
    if (this.error) throw new Error(this.error);
    const v = this.video;
    if (v.readyState < 2 || v.seeking) {
      await new Promise<void>((resolve, reject) => {
        const done = () => {
          if (v.readyState >= 2 && !v.seeking) {
            cleanup();
            resolve();
          }
        };
        const fail = () => {
          cleanup();
          reject(
            new Error(this.disposed ? 'Video closed' : (this.error ?? 'Video failed to load')),
          );
        };
        const cleanup = () => {
          v.removeEventListener('loadeddata', done);
          v.removeEventListener('seeked', done);
          v.removeEventListener('error', fail);
          this.lifetime.signal.removeEventListener('abort', fail);
        };
        v.addEventListener('loadeddata', done);
        v.addEventListener('seeked', done);
        v.addEventListener('error', fail);
        this.lifetime.signal.addEventListener('abort', fail);
      });
    }
  }

  private readonly emit = () => {
    for (const l of this.listeners) l();
  };

  private readonly onMeta = () => {
    void this.loadIndex();
    this.apply();
    this.emit();
  };

  private readonly onSeeked = () => {
    const kind = this.lastAction?.kind;
    if (this.video.paused && (kind === 'drive' || kind === 'follow')) this.apply();
    this.emit();
  };

  private readonly onEnded = () => {
    const s = videoStore().getState();
    if (s.playing && s.activeClip === this.layer.id) {
      s.pause();
      s.setTime(this.window.endMs);
    }
  };

  private readonly onError = () => {
    this.status = 'error';
    this.error = `Could not play ${this.layer.name}`;
    this.emit();
  };

  private scheduleFrame() {
    if (this.disposed) return;
    const v = this.video;
    if ('requestVideoFrameCallback' in v) {
      this.rvfcId = v.requestVideoFrameCallback((_now, meta) => {
        this.onFrame(meta.mediaTime);
        this.scheduleFrame();
      });
    } else {
      requestAnimationFrame(() => {
        if (this.disposed) return;
        this.onFrame((v as HTMLVideoElement).currentTime);
        this.scheduleFrame();
      });
    }
  }

  /** A new frame is on screen: the master writes the clock from it (frame accurate). */
  private onFrame(mediaTime: number) {
    if (this.disposed || this.video.seeking) return;
    const fresh = mediaTime !== this.lastMediaTime;
    const dt = mediaTime - this.lastMediaTime;
    if (!this.frameTimes && dt > 0.005 && dt < 0.1 && this.playing) {
      const est = 1 / dt;
      const snapped = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60].reduce((a, b) =>
        Math.abs(b - est) < Math.abs(a - est) ? b : a,
      );
      if (Math.abs(snapped - est) < 2) this.fps = snapped;
    }
    this.lastMediaTime = mediaTime;
    if (this.lastAction?.kind === 'drive' && this.playing) {
      const t = clockForVideoTime(this.timing, mediaTime);
      this.lastWrittenMs = t;
      videoStore().getState().tick(t);
    }
    if (fresh) for (const l of this.frameListeners) l();
  }

  /**
   * The video paused without being asked to: taking it out of the page pauses it (the video
   * window closes, or the Scene screen is left while the 3D view that shows the clip is kept,
   * stage/parking.ts). While the workspace still plays, this video is the clock (the app's own
   * loop stands back for it), so without playing on, the clock would stop until the next seek.
   */
  private readonly onPause = () => {
    this.emit();
    const kind = this.lastAction?.kind;
    if (!this.video.ended && (kind === 'drive' || kind === 'follow')) this.apply();
  };

  /** Applies the sync decision for the current workspace state. */
  readonly apply = () => {
    if (this.disposed) return;
    const s = videoStore().getState();
    const v = this.video;
    const master = s.activeClip === this.layer.id;
    const action = syncDecision({
      timing: this.timing,
      nowMs: nowOf(videoStore()),
      playing: s.playing,
      master,
      videoTimeS: v.currentTime,
      videoPaused: v.paused,
      lastWrittenMs: this.lastAction?.kind === 'drive' ? this.lastWrittenMs : null,
    });
    this.lastAction = action;
    if (action.kind !== 'drive') this.lastWrittenMs = null;
    const prevStatus = this.status;
    if (this.status !== 'error') {
      this.status =
        action.kind === 'no-footage' ? 'no-footage' : v.readyState >= 1 ? 'ready' : 'loading';
    }
    switch (action.kind) {
      case 'ended':
        s.pause();
        s.setTime(this.window.endMs);
        break;
      case 'no-footage':
        if (!v.paused) v.pause();
        break;
      case 'hold':
        if (!v.paused) v.pause();
        if (action.seekTo !== undefined && v.readyState >= 1) v.currentTime = action.seekTo;
        break;
      case 'drive':
      case 'follow':
        if (action.seekTo !== undefined && v.readyState >= 1) {
          v.currentTime = action.seekTo;
          if (action.kind === 'drive')
            this.lastWrittenMs = clockForVideoTime(this.timing, action.seekTo);
        }
        if (v.playbackRate !== s.rate) v.playbackRate = s.rate;
        // A fresh camera can present frame zero before loadedmetadata delivers the initial
        // seek. Keep it paused until it has the shared playhead or it can rewind every view.
        if (v.paused && v.readyState >= 1 && !v.seeking) v.play().catch(() => undefined);
        break;
    }
    if (prevStatus !== this.status) this.emit();
  };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.lifetime.abort();
    this.unsub();
    const v = this.video;
    if ('cancelVideoFrameCallback' in v && this.rvfcId) v.cancelVideoFrameCallback(this.rvfcId);
    v.pause();
    v.removeAttribute('src');
    v.load();
    v.remove();
    this.listeners.clear();
    this.frameListeners.clear();
  }
}

const players = new Map<string, { player: ClipPlayer; refs: number }>();

/** Shared player for a video layer; call `releasePlayer` when done. */
export function acquirePlayer(layerId: string): ClipPlayer {
  const hit = players.get(layerId);
  if (hit) {
    hit.refs += 1;
    return hit.player;
  }
  const layer = findVideoLayer(layerId);
  if (!layer) throw new Error(`No video layer "${layerId}" in the open project`);
  const player = new ClipPlayer(layer);
  players.set(layerId, { player, refs: 1 });
  return player;
}

export function releasePlayer(layerId: string): void {
  const hit = players.get(layerId);
  if (!hit) return;
  hit.refs -= 1;
  if (hit.refs <= 0) {
    players.delete(layerId);
    hit.player.dispose();
  }
}

export function getPlayer(layerId: string): ClipPlayer | undefined {
  return players.get(layerId)?.player;
}

/** Pause and step the open video one frame in the requested direction. */
export function stepVideoFrame(layerId: string, dir: 1 | -1): void {
  getPlayer(layerId)?.stepFrame(dir);
}

/**
 * The current frame of a video layer as a JPEG data URL (for the AI stream). Uses the open player
 * when there is one, otherwise loads the clip at the project clock time.
 */
export async function captureFrame(layerId: string, quality = 0.9): Promise<string> {
  const player = acquirePlayer(layerId);
  try {
    await player.ready();
    const v = player.video;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const g = c.getContext('2d');
    if (!g || !c.width) throw new Error('No video frame to capture');
    g.drawImage(v, 0, 0);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    releasePlayer(layerId);
  }
}
