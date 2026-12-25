import { getActiveStage, onActiveScene } from '@aio/engine';
import { Button, IconButton, useT } from '@aio/ui';
import { stepVideoFrame } from '@aio/video';
import { useWorkspace, workspace } from '@aio/workspace';
import { useSyncExternalStore, type ReactElement } from 'react';
import { switchCameraClip } from '../pickClip';
import { useCameraModes } from '../tools/video';
import { pairedCamera } from './pairedCamera';

function PlayPause(): ReactElement {
  const t = useT();
  const playing = useWorkspace((s) => s.playing);
  return (
    <IconButton
      icon={playing ? 'pause' : 'play'}
      size="sm"
      label={playing ? t('stage.video.pause') : t('stage.video.play')}
      onClick={() => {
        const ws = workspace.getState();
        if (ws.playing) ws.pause();
        else ws.play();
      }}
    />
  );
}

function FollowDrone() {
  const stage = useSyncExternalStore(onActiveScene, getActiveStage, getActiveStage);
  const modes = useCameraModes(stage);
  const follow = modes.find((m) => m.mode === 'follow');
  const free = modes.find((m) => m.mode === 'free');
  const t = useT();
  if (!follow || !free) return null;
  return (
    <IconButton
      icon="follow"
      pressed={follow.pressed}
      disabled={follow.disabled}
      label={follow.pressed ? t('stage.video.free') : t('stage.video.follow')}
      data-testid="video-follow"
      onClick={follow.pressed ? free.choose : follow.choose}
    />
  );
}

/** Shared transport for an inspection flight. Keep controls outside the annotation canvas. */
export function FlightControls({ layerId, docked = false }: { layerId: string; docked?: boolean }) {
  const t = useT();
  const manifest = useWorkspace((s) => s.project?.manifest);
  const layer = manifest?.layers.find((l) => l.id === layerId);
  const source = manifest?.spaces?.find((s) => s.id === layer?.space)?.source;
  if (!manifest || layer?.kind !== 'video' || source?.kind !== 'flyability')
    return docked ? <PlayPause /> : null;
  const pair = pairedCamera(manifest, layerId);
  const thermal = pair?.kind === 'thermal';
  const switchLabel = thermal ? t('stage.video.toThermal') : t('stage.video.toMain');
  return (
    <>
      {pair && (
        <Button
          variant="secondary"
          className="flight-camera"
          aria-label={switchLabel}
          tip={switchLabel}
          data-testid="video-switch-camera"
          onClick={() => {
            switchCameraClip(pair.id);
          }}
        >
          {thermal ? t('stage.video.thermal') : t('stage.video.main')}
        </Button>
      )}
      <IconButton
        icon="back"
        label={t('stage.video.previousFrame')}
        data-testid="video-frame-back"
        onClick={() => {
          stepVideoFrame(layerId, -1);
        }}
      />
      <PlayPause />
      <IconButton
        icon="fwd"
        label={t('stage.video.nextFrame')}
        data-testid="video-frame-forward"
        onClick={() => {
          stepVideoFrame(layerId, 1);
        }}
      />
      <FollowDrone />
    </>
  );
}
