/**
 * The Measure group's actions: the one Distance tool (M, "Measure a distance", D19) and the
 * section plane (X). The full set is the Measure workbench (workbench/benches/MeasureBench).
 */
import { bestAnchor, shiftOfManifest } from '@aio/annotate';
import {
  DEFAULT_SECTION,
  sectionDirection,
  sectionRange,
  type EngineStage,
  type SectionState,
} from '@aio/engine';
import { isLocalSpace, layersOfSpace, spaceOfIssue } from '@aio/schema';
import { Tip, useT } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useMemo } from 'react';
import { Vector3 } from 'three';
import { shell } from '../../shell';
import { useActiveSpace } from '../../spaces/activeSpace';
import { measureStore, startTool, stopTool } from '../../survey/measureStore';

/** Compass bearing from the orbit target toward the camera: the half a viewer wants removed. */
function cameraBearing(stage: EngineStage): number {
  const v = stage.camera.position.clone().sub(stage.controls.target);
  return Math.round((Math.atan2(v.x, -v.z) * 180) / Math.PI + 360) % 360;
}

/** The Distance tool is on (the plain tool, not a template built on it). */
function distanceOn(): boolean {
  const tool = measureStore.getState().tool;
  return tool?.tool === 'distance' && !tool.template;
}

/**
 * The survey Distance on (M, "Measure a distance"), or off again. A read-only project or a
 * package measures without saving (D6, D19). The view's own measure tool is not used any more:
 * the view goes back to selecting, so its picks reach the drawing.
 */
export function toggleMeasure(stage: EngineStage | null): void {
  if (distanceOn()) {
    stopTool();
    return;
  }
  if (stage && stage.tool !== 'select') stage.setTool('select');
  const transient = measureStore.getState().readOnly || shell.getState().pkg !== null;
  startTool('distance', { transient });
}

/** Turn the section on toward the camera, or off. */
export function toggleSection(stage: EngineStage): void {
  const s = stage.section;
  stage.setSection(
    s.enabled
      ? { enabled: false }
      : s.mode === 'vertical'
        ? { enabled: true, bearingDeg: cameraBearing(stage) }
        : { enabled: true },
  );
}

export function resetSection(stage: EngineStage): void {
  stage.setSection(DEFAULT_SECTION);
}

/** Anchors in the same room and date frame as the pins, including those beyond the current cut. */
function useSectionFindings() {
  const { spaceId } = useActiveSpace();
  const manifest = useWorkspace((s) => s.project?.manifest);
  const issues = useWorkspace((s) => s.issues);
  const selectedId = useWorkspace((s) => (s.selection?.kind === 'issue' ? s.selection.id : null));
  const anchors = useMemo(() => {
    const points = new Map<string, Vector3>();
    if (!manifest) return points;
    const shift = shiftOfManifest(manifest);
    // As in issueCameraTarget, scope before ranking mesh and cloud anchors. A finding
    // assigned to this room may also have sightings in another coordinate frame.
    const layers =
      isLocalSpace(manifest, spaceId) || manifest.spaces?.length
        ? new Set(layersOfSpace(manifest, spaceId).map((layer) => layer.id))
        : null;
    for (const issue of issues) {
      if (spaceOfIssue(manifest, issue) !== spaceId) continue;
      const scoped = layers
        ? { ...issue, sightings: issue.sightings.filter((s) => layers.has(s.layer)) }
        : issue;
      const point = bestAnchor(scoped, shift);
      if (point) points.set(issue.id, new Vector3(...point));
    }
    return points;
  }, [issues, manifest, spaceId]);
  const selected = selectedId ? anchors.get(selectedId) : undefined;
  const code = selected ? issues.find((i) => i.id === selectedId)?.code : undefined;
  return { anchors, selected, code };
}

/** The Measure panel and the point-cloud Cutaway panel operate the same plane. */
export function SectionPanel({ stage }: { stage: EngineStage }) {
  const t = useT();
  return (
    <div className="pop-form">
      <label className="pop-row">
        <span>{t('stage.section.label')}</span>
        <input
          type="checkbox"
          checked={stage.section.enabled}
          onChange={() => {
            toggleSection(stage);
          }}
        />
      </label>
      <SectionSettings stage={stage} />
    </div>
  );
}

export function SectionSettings({ stage }: { stage: EngineStage }) {
  const t = useT();
  const s = stage.section;
  const { anchors, selected, code } = useSectionFindings();
  const origin = stage.sectionOrigin();
  const range = sectionRange(s, origin, stage.contentBounds(), anchors.values());
  // Round outwards and allow a further 5 cm so either half can fully clear even a boundary pin.
  const min = (Math.floor(range.min * 20) - 1) / 20;
  const max = (Math.ceil(range.max * 20) + 1) / 20;
  const offsetText = `${s.offset.toFixed(2)} m`;
  const set = (patch: Partial<SectionState>) => {
    stage.setSection(patch);
  };
  const cutButton = (
    <button
      type="button"
      className="btn sm"
      data-testid="section-through-finding"
      disabled={!selected}
      onClick={() => {
        if (selected)
          set({
            enabled: true,
            offset: selected
              .clone()
              .sub(stage.sectionOrigin())
              .dot(sectionDirection(stage.section)),
          });
      }}
    >
      {code ? t('stage.section.through', { code }) : t('stage.section.throughSelected')}
    </button>
  );
  return (
    <>
      <div className="seg" role="group" aria-label={t('stage.section.direction')}>
        {(['vertical', 'horizontal'] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={s.mode === m}
            onClick={() => {
              set({ mode: m, enabled: true });
            }}
          >
            {t(m === 'vertical' ? 'stage.section.vertical' : 'stage.section.horizontal')}
          </button>
        ))}
      </div>
      {s.mode === 'vertical' && (
        <label className="pop-row">
          <span>{t('stage.section.bearing')}</span>
          <input
            data-testid="section-bearing"
            aria-label={t('stage.section.bearing')}
            aria-valuetext={`${String(s.bearingDeg)}°`}
            type="range"
            min={0}
            max={359}
            value={s.bearingDeg}
            onChange={(e) => {
              set({ bearingDeg: Number(e.target.value), enabled: true });
            }}
          />
          <span className="mono">{String(s.bearingDeg).padStart(3, '0')}°</span>
        </label>
      )}
      <label className="pop-row">
        <span>{t('stage.section.offset')}</span>
        <input
          data-testid="section-offset"
          aria-label={t('stage.section.offset')}
          aria-valuetext={offsetText}
          type="range"
          min={Math.min(s.offset, min)}
          max={Math.max(s.offset, max)}
          step="any"
          value={s.offset}
          onChange={(e) => {
            set({ offset: Number(e.target.value), enabled: true });
          }}
        />
        <span className="mono">{offsetText}</span>
      </label>
      <label className="pop-row">
        <span>{t('stage.section.flip')}</span>
        <input
          data-testid="section-flip"
          type="checkbox"
          checked={s.flip}
          onChange={(e) => {
            set({ flip: e.target.checked });
          }}
        />
      </label>
      {selected ? cutButton : <Tip content={t('stage.section.selectFinding')}>{cutButton}</Tip>}
    </>
  );
}
