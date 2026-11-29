/**
 * The "Detect antennas" button in the Measure workbench's Telecom family, with its options (the
 * cloud, AI labelling), the "click the tower" hint when the tower is not found (`AntennaTowerHint`,
 * also in the Antennas group), and why a run failed. The inventory is its own section
 * (`telecom/AntennasGroup.tsx`); progress shows in the jobs chip. A cloud in a local frame is
 * listed greyed with the reason in the options, never run on; with only such clouds the button is
 * greyed with the reason.
 */
import { Button, IconButton, Popover, t } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useMemo, useReducer, useRef, useState, type ReactElement } from 'react';
import { useShell } from '../shell';
import { localAntennaClouds } from '../telecom/antennaClouds';
import { useAntennaClouds } from '../telecom/AntennaRunner';
import { AntennaTowerHint } from '../telecom/AntennaTowerHint';
import { useDetectReason } from '../telecom/detectReason';
import { localReason, noMapToolsReason } from '../tools/localFrame';
import {
  getAiLabelPref,
  runDetection,
  setAiLabelPref,
  setCloudLayer,
  useAntennas,
} from '../telecom/antennaStore';

export function DetectAntennas(): ReactElement | null {
  const projectId = useWorkspace((s) => s.project?.id ?? null);
  const s = useAntennas((a) => a);
  const clouds = useAntennaClouds();
  const manifest = useWorkspace((w) => w.project?.manifest ?? null);
  const pkg = useShell((sh) => sh.pkg);
  // the clouds in a local frame: listed greyed, as `useAntennaClouds` none in a package
  const local = useMemo(() => (pkg === null ? localAntennaClouds(manifest) : []), [manifest, pkg]);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [options, setOptions] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const running = useDetectReason();
  // only clouds in a local frame: the button says why, it never starts a run that is refused
  const reason = clouds.length === 0 ? noMapToolsReason() : running;

  if (!projectId || clouds.length + local.length === 0) return null;

  return (
    <>
      <div className="telecom-actions">
        <Button
          data-testid="detect-antennas"
          tip={t('telecom.antennas.detect.tip')}
          {...(reason !== null ? { disabledReason: reason } : {})}
          onClick={() => {
            void runDetection();
          }}
        >
          {t('telecom.antennas.detect')}
        </Button>
        <IconButton
          ref={opener}
          icon="settings"
          label={t('telecom.antennas.options')}
          aria-haspopup="dialog"
          aria-expanded={options}
          onClick={() => {
            setOptions((o) => !o);
          }}
        />
        <Popover
          open={options}
          onClose={() => {
            setOptions(false);
          }}
          opener={opener}
          title={t('telecom.antennas.options')}
        >
          {(clouds.length > 1 || local.length > 0) && (
            <label style={{ display: 'grid', gap: 'var(--sp-2)' }}>
              {t('telecom.antennas.cloud')}
              <select
                value={s.cloudLayer ?? ''}
                onChange={(e) => {
                  setCloudLayer(e.target.value || null);
                }}
              >
                <option value="">{t('telecom.antennas.cloud.auto')}</option>
                {clouds.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
                {local.map((l) => (
                  <option key={l.id} value={l.id} disabled>
                    {l.name} ({localReason()})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label style={{ display: 'flex', gap: 'var(--sp-3)', alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={getAiLabelPref(projectId)}
              onChange={(e) => {
                setAiLabelPref(projectId, e.target.checked);
                bump();
              }}
            />
            {t('telecom.antennas.aiLabel')}
          </label>
          <small>{t('telecom.antennas.aiLabel.tip')}</small>
        </Popover>
      </div>
      <AntennaTowerHint />
      {s.message && (
        <p className="telecom-help" role="status" data-testid="antenna-message">
          {s.message}
        </p>
      )}
    </>
  );
}
