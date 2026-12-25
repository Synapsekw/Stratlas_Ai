/**
 * The Display workbench: labels, photo cameras, issue pins, layers by kind and the street map.
 * The 3D camera eye is independent of the Photos layer eye and the issue pin filters.
 */
import { PinControls, pinDisplay, usePinDisplay } from '@aio/annotate';
import { Button, EmptyState, IconButton, Row, useT } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { CoverageGroup } from '../../../rf/CoverageGroup';
import { shell, useShell } from '../../../shell';
import { useStreetMapButton } from '../../StreetMapTool';
import { KINDS, LABEL_MODES, useKindLayers } from '../../tools/display';
import { Section } from '../Section';
import './benches.css';

const BENCH = 'display';

/** A layer kind's row: its icon, name and count, and one eye for every layer of the kind. */
function KindEye({ kinds, label, icon }: (typeof KINDS)[number]) {
  const t = useT();
  const { ids, visible, toggle } = useKindLayers(kinds);
  if (ids.length === 0) return null;
  const name = t('bench.display.eye', { kind: label });
  return (
    <Row
      kind="tree"
      className="wb-eye-row"
      data-testid={`display-kind-${kinds[0] ?? label}`}
      icon={icon}
      label={label}
      count={ids.length}
      actions={
        <IconButton
          icon={visible ? 'eye' : 'eye-off'}
          label={name}
          pressed={visible}
          onClick={toggle}
        />
      }
    />
  );
}

function Labels() {
  const t = useT();
  const mode = useShell((s) => s.labelMode);
  const hint = LABEL_MODES.find((m) => m.mode === mode)?.hint ?? '';
  return (
    <div className="wb-controls">
      <div className="seg" role="group" aria-label={t('bench.display.labelsGroup')}>
        {LABEL_MODES.map((m) => (
          <button
            key={m.mode}
            type="button"
            aria-pressed={mode === m.mode}
            onClick={() => {
              shell.getState().setLabelMode(m.mode);
            }}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="wb-note">{t('bench.display.labelsNote', { hint })}</p>
    </div>
  );
}

function PhotoCameras() {
  const t = useT();
  const layers = useWorkspace((s) => s.project?.manifest.layers);
  const visible = useWorkspace((s) => s.photoCamerasVisible);
  if (!layers?.some((l) => l.kind === 'photos' && l.items.some((p) => p.pos))) return null;
  return (
    <Section
      id="display-photo-cameras"
      bench={BENCH}
      title={t('bench.display.cameras')}
      defaultOpen
      actions={
        <IconButton
          icon={visible ? 'eye' : 'eye-off'}
          label={visible ? t('bench.display.hideCameras') : t('bench.display.showCameras')}
          pressed={visible}
          data-testid="display-photo-cameras-toggle"
          onClick={() => {
            workspace.getState().setPhotoCamerasVisible(!visible);
          }}
        />
      }
    >
      <div className="wb-controls">
        <p className="wb-note">{t('bench.display.camerasNote')}</p>
      </div>
    </Section>
  );
}

function Pins() {
  const t = useT();
  const on = usePinDisplay((s) => s.filter !== 'off');
  return (
    <div className="wb-controls">
      <Button
        icon="pin"
        pressed={on}
        shortcut="scene.pins"
        data-testid="display-pins-toggle"
        onClick={() => {
          pinDisplay.getState().togglePins();
        }}
      >
        {on ? t('stage.pins.hide') : t('stage.pins.show')}
      </Button>
      <PinControls />
    </div>
  );
}

/** How many of the project's layers the kind rows cover. */
function useLayerCount(): number {
  return useWorkspace(
    (s) =>
      (s.project?.manifest.layers ?? []).filter((l) => KINDS.some((k) => k.kinds.includes(l.kind)))
        .length,
  );
}

function Layers({ count }: { count: number }) {
  const t = useT();
  if (count === 0)
    return (
      <EmptyState
        icon="layers"
        title={t('bench.display.layersEmpty')}
        body={t('bench.display.layersEmptyBody')}
      />
    );
  return (
    <>
      {KINDS.map((k) => (
        <KindEye key={k.label} {...k} />
      ))}
    </>
  );
}

function StreetMap() {
  const t = useT();
  const tool = useStreetMapButton();
  if (!tool) return null;
  return (
    <Section id="display-streetmap" bench={BENCH} title={t('bench.display.streetMap')}>
      <div className="wb-controls">
        <Button
          icon="map"
          pressed={tool.pressed}
          disabled={tool.disabled}
          data-testid="street-map-3d"
          onClick={tool.toggle}
        >
          {t(tool.label)}
        </Button>
      </div>
    </Section>
  );
}

export function DisplayBench() {
  const t = useT();
  // the callout labels are the 3D view's; the map has none
  const map = useShell((s) => s.stageMode === 'map');
  const layers = useLayerCount();
  return (
    <div className="wb-bench wb-scroll" data-testid="display-bench">
      {!map && (
        <Section id="display-labels" bench={BENCH} title={t('bench.display.labels')} defaultOpen>
          <Labels />
        </Section>
      )}
      {!map && <PhotoCameras />}
      <Section id="display-pins" bench={BENCH} title={t('bench.display.pins')} defaultOpen>
        <Pins />
      </Section>
      <Section id="display-layers" bench={BENCH} title={t('bench.display.layers')} count={layers}>
        <Layers count={layers} />
      </Section>
      {/* RF coverage (rf-coverage T10, ruling R3): the Coverage group, from the RF store */}
      <CoverageGroup bench={BENCH} />
      {!map && <StreetMap />}
    </div>
  );
}
