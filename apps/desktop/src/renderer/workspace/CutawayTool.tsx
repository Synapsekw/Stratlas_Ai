import type { EngineStage } from '@aio/engine';
import { layersOfSpace } from '@aio/schema';
import { EmptyState, Icon, useT, type MessageKey } from '@aio/ui';
import { cameraModeOf, setCameraMode } from '@aio/video';
import { useWorkspace } from '@aio/workspace';
import { useActiveSpace } from '../spaces/activeSpace';
import { useEngineStage } from './StageTools';
import { SectionSettings, toggleSection } from './tools/measure';
import { CUTAWAY_MODES, MAX_OPACITY, MIN_OPACITY, type CutawayMode } from './cutaway';
import {
  insideView,
  setCutawayMode,
  setCutawayOpacity,
  useCutawayPref,
  useCutawayState,
} from './useCutaway';

const LABEL: Record<CutawayMode, MessageKey> = {
  off: 'stage.cutaway.off',
  cut: 'stage.cutaway.cut',
  transparent: 'stage.cutaway.transparent',
};

const HINT: Record<CutawayMode, MessageKey> = {
  off: 'stage.cutaway.offHint',
  cut: 'stage.cutaway.cutHint',
  transparent: 'stage.cutaway.transparentHint',
};

/** The Cutaway tab's panel: Off, Cut or Transparent, opacity and Inside view. */
export function CutawayPanel({ stage }: { stage: EngineStage | null }) {
  const t = useT();
  const { mode, opacity } = useCutawayPref();
  const inside = useCutawayState((s) => s.inside);
  const manifest = useWorkspace((s) => s.project?.manifest);
  const { spaceId } = useActiveSpace();
  const layers = manifest ? layersOfSpace(manifest, spaceId) : [];
  if (
    stage &&
    layers.some((l) => l.kind === 'pointcloud') &&
    !layers.some((l) => l.kind === 'mesh')
  ) {
    const on = stage.section.enabled;
    return (
      <div className="pop-form wb-pop-form" data-testid="cutaway-panel">
        <span className="pop-title">{t('stage.section.title')}</span>
        <div className="seg pop-seg" role="group" aria-label={t('stage.cutaway.modes')}>
          {[false, true].map((enabled) => (
            <button
              key={String(enabled)}
              type="button"
              aria-pressed={on === enabled}
              onClick={() => {
                if (stage.section.enabled !== enabled) toggleSection(stage);
              }}
            >
              {t(enabled ? 'stage.cutaway.cut' : 'stage.cutaway.off')}
            </button>
          ))}
        </div>
        {on && <SectionSettings stage={stage} />}
        <p className="pop-note">{t('stage.cutaway.cloudHint')}</p>
      </div>
    );
  }
  return (
    <div className="pop-form wb-pop-form" data-testid="cutaway-panel">
      <span className="pop-title">{t('stage.cutaway.title')}</span>
      <div className="seg pop-seg" role="group" aria-label={t('stage.cutaway.modes')}>
        {CUTAWAY_MODES.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => {
              setCutawayMode(m);
            }}
          >
            {t(LABEL[m])}
          </button>
        ))}
      </div>
      {mode === 'transparent' && (
        <label className="pop-row">
          <span>{t('stage.cutaway.opacity')}</span>
          <input
            type="range"
            min={MIN_OPACITY}
            max={MAX_OPACITY}
            step={0.05}
            value={opacity}
            aria-label={t('stage.cutaway.opacity')}
            onChange={(e) => {
              setCutawayOpacity(Number(e.target.value));
            }}
          />
          <span className="mono">{Math.round(opacity * 100)} %</span>
        </label>
      )}
      <p className="pop-note">{t(HINT[mode])}</p>
      <button
        type="button"
        className="btn sm"
        disabled={!stage || !inside}
        title={inside ? t('stage.cutaway.insideViewTip') : t('stage.cutaway.droneOutside')}
        onClick={() => {
          if (!stage) return;
          if (cameraModeOf(stage) === 'drone') setCameraMode(stage, 'free');
          insideView(stage);
        }}
      >
        <Icon name="cutaway" size={14} />
        {t('stage.cutaway.insideView')} <span className="kbd">C</span>
      </button>
    </div>
  );
}

/** The Cutaway panel tab's body: the panel on the live 3D stage (the map has no cut-away). */
export function CutawayTab() {
  const t = useT();
  const stage = useEngineStage();
  const manifest = useWorkspace((s) => s.project?.manifest ?? null);
  if (!stage || !manifest) {
    return (
      <EmptyState
        icon="cutaway"
        title={t('stage.cutaway.title')}
        body={t(manifest ? 'stage.cutaway.needs3d' : 'stage.cutaway.noProject')}
      />
    );
  }
  return (
    <div className="wb-scroll">
      <CutawayPanel stage={stage} />
    </div>
  );
}
