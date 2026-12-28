import {
  DEFAULT_PACKAGE_EXPORTS,
  type ExportKind,
  type IpcEvent,
  type PackagePlan,
  type RasterPackRef,
} from '@aio/schema';
import { Dialog, formatBytes, Icon, Switch, t } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EXPORT_CHOICES, groupLayers, toggleGroup, validatePassphrase } from '../packageModel';
import { prepareIssueExport } from '../exports/savedIssues';
import {
  captureVolumetricText,
  flushVolumetricText,
  verifyVolumetricText,
} from '../report/volumetric/textOutputs';
import {
  captureProjectData,
  flushProjectData,
  verifyProjectData,
} from '../exports/savedProjectData';
import { bridge, shell, useShell } from '../shell';

type Phase =
  | { kind: 'setup' }
  | { kind: 'running'; jobId: string; progress: IpcEvent<'package:progress'> | null }
  | { kind: 'done'; path: string; bytes: number | undefined }
  | { kind: 'error'; message: string };

const MAP_ZOOMS = [10, 11, 12, 13, 14, 15];
const MAP_MARGINS = [1, 2, 5, 10];

const newJobId = () => `pkg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Export the open project as a `.aio` package (BLD-9): layers, policy, encryption, size. */
export function PackageExportDialog() {
  const projectId = useShell((s) => s.exportFor);
  const project = useWorkspace((s) => s.project);
  if (!projectId || project?.id !== projectId) return null;
  return <ExportForm key={projectId} projectId={projectId} name={project.manifest.name} />;
}

function ExportForm({ projectId, name }: { projectId: string; name: string }) {
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<PackagePlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(true);
  const [allowAi, setAllowAi] = useState(false);
  const [exportsAllowed, setExportsAllowed] = useState<Set<ExportKind>>(
    new Set(DEFAULT_PACKAGE_EXPORTS),
  );
  const [encrypt, setEncrypt] = useState(false);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [message, setMessage] = useState('');
  const [allowEdit, setAllowEdit] = useState(false);
  const [withMap, setWithMap] = useState(false);
  const [mapZoom, setMapZoom] = useState(14);
  const [mapMargin, setMapMargin] = useState(2);
  const [rasters, setRasters] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' });

  const mapPack = withMap ? { maxZoom: mapZoom, marginKm: mapMargin } : undefined;
  const rasterPacks: RasterPackRef[] = [...rasters].sort().map((key) => {
    const [kind = 'imagery', id = ''] = key.split('/');
    return { kind: kind === 'terrain' ? 'terrain' : 'imagery', id };
  });
  const excludeKey = `${[...excluded].sort().join('|')}#${mapPack ? `${String(mapZoom)}/${String(mapMargin)}` : ''}#${[...rasters].sort().join('|')}`;
  useEffect(() => {
    let live = true;
    const request = {
      projectId,
      readOnly,
      exclude: [...excluded],
      ...(mapPack ? { mapPack } : {}),
      rasterPacks,
    };
    void bridge.call('package:plan', request).then((r) => {
      if (!live) return;
      if (!r.ok) setPlanError(r.error);
      else if (!r.value.ok) setPlanError(r.value.error);
      else {
        setPlan(r.value.plan);
        setPlanError(null);
      }
    });
    return () => {
      live = false;
    };
    // excludeKey stands for `excluded`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, excludeKey, readOnly]);

  const running = phase.kind === 'running' ? phase.jobId : null;
  useEffect(() => {
    if (!running) return;
    return window.aio.on('package:progress', (p) => {
      if (p.jobId !== running) return;
      setPhase((cur) => (cur.kind === 'running' ? { ...cur, progress: p } : cur));
    });
  }, [running]);

  // how it ended stands below the whole form, out of sight in a small window: show it
  const outcome = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    outcome.current?.scrollIntoView({ block: 'nearest' });
  }, [phase.kind]);

  const groups = useMemo(() => groupLayers(plan?.layers ?? [], excluded), [plan, excluded]);
  const passError = encrypt ? validatePassphrase(pass, again) : null;
  const tooBig = plan?.freeBytes !== undefined && plan.totalBytes > plan.freeBytes;
  const region = withMap ? plan?.mapPack : undefined;
  const mapBlocked = withMap && region?.ok !== true;
  const close = () => {
    if (phase.kind !== 'running') shell.getState().setExportFor(null);
  };

  const start = async () => {
    if (passError) return;
    const dataToken = captureProjectData(projectId);
    if (!dataToken.ok) {
      setPhase({ kind: 'error', message: dataToken.error });
      return;
    }
    const jobId = newJobId();
    setPhase({ kind: 'running', jobId, progress: null });
    try {
      await flushVolumetricText(projectId);
    } catch (error) {
      setPhase({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
      return;
    }
    const textToken = captureVolumetricText(projectId);
    const text = await bridge.call('report:readText', {
      projectId,
      report: 'volumetric',
      verificationOnly: true,
    });
    if (!text.ok || !text.value.ok || !text.value.revision) {
      setPhase({
        kind: 'error',
        message: !text.ok
          ? text.error
          : !text.value.ok
            ? text.value.error
            : 'The saved report text could not be verified. Try again.',
      });
      return;
    }
    const saved = await prepareIssueExport(projectId);
    if (!saved.ok) {
      setPhase({ kind: 'error', message: saved.error });
      return;
    }
    const chosen = await bridge.call('dialog:savePath', {
      defaultName: `${projectId}.aio`,
      filters: [{ name: 'Quadrion package', extensions: ['aio'] }],
    });
    if (!chosen.ok || chosen.value.error) {
      setPhase({
        kind: 'error',
        message: !chosen.ok ? chosen.error : (chosen.value.error ?? 'Could not choose a file.'),
      });
      return;
    }
    if (!chosen.value.path) {
      setPhase({ kind: 'setup' });
      return;
    }
    const data = await flushProjectData(dataToken.value);
    const changed = verifyProjectData(dataToken.value) ?? verifyVolumetricText(textToken);
    if (!data.ok || changed) {
      setPhase({
        kind: 'error',
        message: !data.ok ? data.error : (changed ?? 'The project changed.'),
      });
      return;
    }
    const welcome = message.trim();
    const r = await bridge.call('package:export', {
      jobId,
      issueRevision: saved.value,
      outPath: chosen.value.path,
      ...data.value,
      textRevision: text.value.revision,
      options: {
        projectId,
        exclude: [...excluded],
        readOnly,
        aiPolicy: allowAi ? 'allow' : 'forbid',
        editPolicy: allowEdit ? 'allow' : 'forbid',
        ...(mapPack ? { mapPack } : {}),
        ...(rasterPacks.length > 0 ? { rasterPacks } : {}),
        exports: EXPORT_CHOICES.map((c) => c.kind).filter((k) => exportsAllowed.has(k)),
        ...(encrypt ? { passphrase: pass } : {}),
        ...(welcome ? { welcome: { message: welcome } } : {}),
      },
    });
    if (!r.ok) setPhase({ kind: 'error', message: r.error });
    else if (!r.value.ok) setPhase({ kind: 'error', message: r.value.error });
    else if (r.value.path === null) setPhase({ kind: 'setup' });
    else setPhase({ kind: 'done', path: r.value.path, bytes: r.value.bytes });
  };

  const progress = phase.kind === 'running' ? phase.progress : null;
  const pct = progress && progress.bytesTotal > 0 ? progress.bytesDone / progress.bytesTotal : 0;

  return (
    <Dialog
      open
      size="lg"
      title="Export package"
      description={name}
      testId="package-export"
      // while it runs, Cancel export in the footer is the way out
      hideClose={phase.kind === 'running'}
      onClose={close}
      footer={
        <>
          <span className="grow faint small">
            {readOnly ? 'Customer package' : 'Working package'} ·{' '}
            {allowAi ? 'cloud AI allowed' : 'cloud AI forbidden'}
            {encrypt ? ' · encrypted' : ''}
          </span>
          {phase.kind === 'running' ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                void bridge.call('package:cancel', { jobId: phase.jobId });
              }}
            >
              Cancel export
            </button>
          ) : (
            <>
              <button type="button" className="btn ghost" onClick={close}>
                {phase.kind === 'done' ? 'Close' : 'Cancel'}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={plan === null || passError !== null || tooBig || mapBlocked}
                onClick={() => void start()}
                data-testid="pkg-export"
              >
                Export
              </button>
            </>
          )}
        </>
      }
    >
      <section className="dlg-sec">
        <h3 className="caps">Layers</h3>
        <p>
          One <code>.aio</code> file, uncompressed so clips and clouds stream straight from it.{' '}
          {readOnly
            ? 'Includes selected layers, findings, reports and project records. Saved AI chats, team history and unrelated files stay private.'
            : 'Working packages can include saved AI chats, team history and extra files in the project folder.'}
        </p>
        {planError && (
          <p className="notice danger" role="alert">
            <Icon name="warn" size={14} />
            {planError}
          </p>
        )}
        <div className="pkg-layers" aria-busy={plan === null}>
          {groups.map((g) => (
            <label key={g.kind} className={`pkg-layer${g.state === 'none' ? ' off' : ''}`}>
              <input
                type="checkbox"
                checked={g.state !== 'none'}
                ref={(el) => {
                  if (el) el.indeterminate = g.state === 'some';
                }}
                disabled={phase.kind === 'running'}
                onChange={() => {
                  setExcluded((ex) => toggleGroup(ex, plan?.layers ?? [], g.kind));
                }}
                data-testid={`pkg-group-${g.kind}`}
              />
              <Icon name={groupIcon(g.kind)} size={14} />
              <span>{g.label}</span>
              <span className="n">
                {g.count} {g.count === 1 ? 'layer' : 'layers'}
              </span>
              <span className="mono">{formatBytes(g.bytes)}</span>
            </label>
          ))}
          {plan && (
            <div className="pkg-layer">
              <span />
              <Icon name="issues" size={14} />
              <span>
                {readOnly
                  ? 'Findings, reports and project records'
                  : 'Project records and other files'}
              </span>
              <span className="n">always</span>
              <span className="mono">{formatBytes(plan.baseBytes)}</span>
            </div>
          )}
        </div>
      </section>

      <section className="dlg-sec" data-testid="pkg-map">
        <div className="pkg-row">
          <span>{t('package.export.mapPack')}</span>
          <Switch checked={withMap} label={t('package.export.mapPack')} onChange={setWithMap} />
        </div>
        <p>{t('package.export.mapHelp')}</p>
        {withMap && (
          <div className="pkg-map">
            <label>
              <span>{t('package.export.mapZoom')}</span>
              <select
                className="input"
                value={mapZoom}
                aria-label={t('package.export.mapZoom')}
                onChange={(e) => {
                  setMapZoom(Number(e.target.value));
                }}
              >
                {MAP_ZOOMS.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t('package.export.mapMargin')}</span>
              <select
                className="input"
                value={mapMargin}
                aria-label={t('package.export.mapMargin')}
                onChange={(e) => {
                  setMapMargin(Number(e.target.value));
                }}
              >
                {MAP_MARGINS.map((km) => (
                  <option key={km} value={km}>
                    {t('package.export.mapMarginKm', { km })}
                  </option>
                ))}
              </select>
            </label>
            {region?.ok ? (
              <span className="mono" data-testid="pkg-map-size">
                {t('package.export.mapFrom', {
                  pack: region.sourceLabel,
                  tiles: region.tiles,
                  size: formatBytes(region.bytes),
                })}
              </span>
            ) : region ? (
              <p className="notice danger" role="alert" data-testid="pkg-map-size">
                <Icon name="warn" size={14} />
                {region.reason}
              </p>
            ) : (
              <span className="faint">...</span>
            )}
          </div>
        )}
      </section>

      <section className="dlg-sec" data-testid="pkg-raster">
        <h3 className="caps">{t('package.export.rasterTitle')}</h3>
        <p>{t('package.export.rasterHelp')}</p>
        {plan?.rasterPacks?.length === 0 && (
          <p className="faint">{t('package.export.rasterNone')}</p>
        )}
        {plan?.rasterPacks && plan.rasterPacks.length > 0 && (
          <div className="pkg-layers">
            {plan.rasterPacks.map((r) => {
              const key = `${r.kind}/${r.id}`;
              const on = rasters.has(key);
              return (
                <div key={key}>
                  <label className={`pkg-layer${r.ok && on ? '' : ' off'}`}>
                    {r.ok ? (
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={phase.kind === 'running'}
                        onChange={() => {
                          setRasters((cur) => {
                            const next = new Set(cur);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          });
                        }}
                        data-testid={`pkg-raster-${r.kind}-${r.id}`}
                      />
                    ) : (
                      <span />
                    )}
                    <Icon name="raster" size={14} />
                    <span>{r.label}</span>
                    <span className="n">{t(`package.export.rasterKind.${r.kind}`)}</span>
                    <span className="mono">
                      {r.ok
                        ? t('package.export.rasterSize', {
                            size: formatBytes(r.bytes),
                            zoom: r.maxZoom,
                          })
                        : ''}
                    </span>
                  </label>
                  {r.ok ? (
                    r.customerLicence && (
                      <p className="faint small" style={{ padding: '0 10px 8px' }}>
                        {t('package.export.rasterCustomer', { licence: r.licence })}
                      </p>
                    )
                  ) : (
                    <p className="notice danger" role="alert">
                      <Icon name="warn" size={14} />
                      {r.reason}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="pkg-size" aria-label="Size report" data-testid="pkg-size">
        <div>
          <b>{plan ? formatBytes(plan.totalBytes) : '...'}</b>
          <span>Package size</span>
        </div>
        <div>
          <b>{plan ? String(plan.totalFiles) : '...'}</b>
          <span>Files</span>
        </div>
        <div className={tooBig ? 'warn' : ''}>
          <b>{plan?.freeBytes !== undefined ? formatBytes(plan.freeBytes) : 'Unknown'}</b>
          <span>{tooBig ? 'Free: not enough on this drive' : 'Free on this drive'}</span>
        </div>
      </section>

      <section className="dlg-sec">
        <h3 className="caps">Customer policy</h3>
        <div className="pkg-row">
          <span>Read-only player: no annotation, no issue edits</span>
          <Switch checked={readOnly} label="Read-only player" onChange={setReadOnly} />
        </div>
        <div className="pkg-row">
          <span>Allow cloud AI with this package (off: never sent to any provider)</span>
          <Switch checked={allowAi} label="Allow cloud AI" onChange={setAllowAi} />
        </div>
        <div className="pkg-row">
          <span>{t('package.export.allowEdit')}</span>
          <Switch
            checked={allowEdit}
            label={t('package.export.allowEdit')}
            onChange={setAllowEdit}
          />
        </div>
        <p style={{ marginTop: 8 }}>The customer may save:</p>
        <div className="pkg-opts">
          {EXPORT_CHOICES.map((c) => (
            <label key={c.kind} className="pkg-check">
              <input
                type="checkbox"
                checked={exportsAllowed.has(c.kind)}
                onChange={() => {
                  setExportsAllowed((cur) => {
                    const next = new Set(cur);
                    if (next.has(c.kind)) next.delete(c.kind);
                    else next.add(c.kind);
                    return next;
                  });
                }}
              />
              {c.label}
            </label>
          ))}
        </div>
      </section>

      <section className="dlg-sec">
        <div className="pkg-row">
          <span>Encrypt with a passphrase (AES-256)</span>
          <Switch checked={encrypt} label="Encrypt" onChange={setEncrypt} />
        </div>
        {encrypt && (
          <>
            <div className="pkg-pass">
              <input
                className="input"
                type="password"
                placeholder="Passphrase"
                aria-label="Passphrase"
                value={pass}
                onChange={(e) => {
                  setPass(e.target.value);
                }}
              />
              <input
                className="input"
                type="password"
                placeholder="Type it again"
                aria-label="Repeat passphrase"
                value={again}
                onChange={(e) => {
                  setAgain(e.target.value);
                }}
              />
            </div>
            <p style={{ marginTop: 6 }}>
              {passError ??
                'Send the passphrase separately. It cannot be recovered from the package.'}
            </p>
          </>
        )}
      </section>

      <section className="dlg-sec">
        <h3 className="caps">Welcome note</h3>
        <textarea
          className="input"
          placeholder="Optional message on the customer's welcome screen"
          maxLength={2000}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
          }}
        />
      </section>

      {phase.kind === 'running' && (
        <section className="pkg-progress" aria-live="polite" data-testid="pkg-progress">
          <div className="track">
            <i style={{ width: `${String(Math.round(pct * 100))}%` }} />
          </div>
          <div className="meta">
            <span className="mono">
              {progress
                ? `${formatBytes(progress.bytesDone)} of ${formatBytes(progress.bytesTotal)} · ${String(progress.filesDone)} of ${String(progress.filesTotal)} files`
                : 'Starting'}
            </span>
            <span className="cur">{progress?.current ?? ''}</span>
          </div>
        </section>
      )}
      {phase.kind === 'done' && (
        <p ref={outcome} className="notice" role="status" data-testid="pkg-done">
          <Icon name="check" size={14} />
          <span>
            <b>Package written.</b> {phase.path}
            {phase.bytes !== undefined ? ` (${formatBytes(phase.bytes)})` : ''}
          </span>
        </p>
      )}
      {phase.kind === 'error' && (
        <p ref={outcome} className="notice danger" role="alert">
          <Icon name="warn" size={14} />
          {phase.message}
        </p>
      )}
    </Dialog>
  );
}

function groupIcon(kind: string) {
  switch (kind) {
    case 'mesh':
      return 'scene' as const;
    case 'pointcloud':
      return 'cloud' as const;
    case 'video':
      return 'video' as const;
    case 'flightline':
      return 'path' as const;
    case 'vector':
      return 'map' as const;
    case 'photos':
      return 'photo' as const;
    case 'walk':
    case 'panoramas':
      return 'pano' as const;
    case 'raster':
    case 'basemap':
      return 'raster' as const;
    default:
      return 'history' as const;
  }
}
