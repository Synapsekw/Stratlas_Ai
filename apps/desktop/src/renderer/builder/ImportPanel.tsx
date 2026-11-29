import type { AioBridge, ImportItem, Layer } from '@aio/schema';
import { Icon, useT, type IconName } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useEffect, useState } from 'react';
import { PagesCard } from '../drawings/PagesCard';
import { useDrawings } from '../drawings/store';
import { ArrivedCounts, ImportSummaryHost, useArrivedSpaces } from '../flyability/ImportSummary';
import { InspectorPickerHost } from '../flyability/InspectorPicker';
import { watchInspectorQueue } from '../flyability/queueWatch';
import {
  connectImportSummary,
  dismissArrivals,
  type ArrivedSpace,
} from '../flyability/summaryStore';
import { PhotoProcessLayer } from '../photogrammetry/PhotoProcessLayer';
import { jobs, shell, useShell } from '../shell';
import { CloudDatesCard } from './CloudDates';
import { heightsLine, offsetFromTakeoff, promptChoice, type HeightsPrompt } from './heights';
import { engineeringAction, importDestination, importHeadline } from './importSummary';
import { createEngineeringModel } from '../engineer/ui';
import { TilesetImportCard } from './ImportTileset';
import { ProjectKindTag, ProjectStarter } from './ProjectStarter';
import { builder, panoOfferCopy, useBuilder, type PanoOffer } from './state';
import { rawCameraImported } from './rawCamera';
import { ImportSurveyDate } from './SurveyDate';

const STATUS: Record<ImportItem['status'], { icon: IconName; label: string }> = {
  imported: { icon: 'check', label: 'Imported' },
  skipped: { icon: 'minus', label: 'Skipped' },
  'needs-pipeline': { icon: 'warn', label: 'Needs processing tools' },
  queued: { icon: 'clock', label: 'Queued' },
  error: { icon: 'warn', label: 'Failed' },
};

function droppedPaths(e: DragEvent): string[] {
  const aio = (window as { aio?: AioBridge }).aio;
  const files = [...(e.dataTransfer?.files ?? [])];
  return files.map((f) => aio?.pathForFile?.(f) ?? '').filter(Boolean);
}

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');

/**
 * Drag and drop anywhere on the window imports raw files into the open project; the progress and
 * the per-file outcome show in a panel at the bottom right.
 */
export function ImportLayer() {
  const [over, setOver] = useState(false);
  const projectName = useWorkspace((s) => s.project?.manifest.name ?? null);

  // the chambers of a mission folder that wait their turn report here as they start or leave
  useEffect(() => watchInspectorQueue(), []);
  // an Inspector import that ends is kept, so the card can say what arrived
  useEffect(() => connectImportSummary(jobs), []);

  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const overFn = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const paths = droppedPaths(e);
      // with no project open (the Projects screen) a drop adds to the library, as Add project
      // folder does: a project folder, a package, or an Inspector export or mission folder
      if (!workspace.getState().project) void shell.getState().addFolders(paths);
      else void builder.getState().importFiles(paths);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('drop', drop);
    };
  }, []);

  return (
    <>
      {over && (
        <div className="b-drop" aria-hidden="true">
          <div>
            <Icon name="import" size={20} />
            {projectName ? (
              <>
                <h3>{`Import into ${projectName}`}</h3>
                <p>
                  Photos, video with its SRT, stitched 360 MP4s and 360 camera files (.insv), GLB or
                  OBJ models, GeoTIFF orthos and DSMs, point clouds
                </p>
                <p>Drawings as PDF, PNG or DXF</p>
              </>
            ) : (
              <>
                <h3>Add to the library</h3>
                <p>
                  A project folder or package, or a Flyability Inspector export or mission folder
                </p>
              </>
            )}
          </div>
        </div>
      )}
      <ImportStatus />
      <TilesetImportCard />
      <PhotoProcessLayer />
      <InspectorPickerHost />
      <ImportSummaryHost />
    </>
  );
}

/** A stable empty list, so the layers selector does not change on every render. */
const NO_LAYERS: readonly Layer[] = [];

const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));

/**
 * Camera heights before an import whose drones logged relative altitude (height above the
 * take-off point): the take-off height H, proposed from the model under the take-off point, or
 * absolute altitude with a datum offset that becomes the project's (data-conventions section 3a).
 */
function HeightsCard({ p }: { p: HeightsPrompt }) {
  const [source, setSource] = useState<'relative' | 'absolute'>('relative');
  const [takeoff, setTakeoff] = useState(p.takeoffH.toFixed(1));
  const [offset, setOffset] = useState(() => {
    const o = offsetFromTakeoff(p.plan, p.takeoffH);
    return o === null ? '0' : o.toFixed(2);
  });
  const h = num(takeoff);
  const off = num(offset);
  const valid = source === 'relative' ? Number.isFinite(h) : Number.isFinite(off);
  const lowest = p.plan.takeoff?.relAltM ?? 0;
  const abs = p.plan.takeoffAbsAlt;
  return (
    <section className="b-import" aria-label="Camera heights" data-testid="import-heights">
      <header role="none">
        <Icon name="import" size={14} />
        Camera heights for {String(p.plan.files)} {p.plan.files === 1 ? 'file' : 'files'}
      </header>
      <div className="b-heights">
        <p className="small">
          The drone logged its height above the take-off point. Give the take-off point&apos;s
          height in the project, or use its absolute altitude with a datum offset.
        </p>
        <label className="b-heights-opt">
          <input
            type="radio"
            name="heights-source"
            checked={source === 'relative'}
            onChange={() => {
              setSource('relative');
            }}
          />
          <span>Relative altitude + take-off height</span>
        </label>
        {source === 'relative' && (
          <div className="b-heights-field">
            <label>
              Take-off height H (m)
              <input
                type="number"
                step="0.1"
                value={takeoff}
                aria-label="Take-off height"
                onChange={(e) => {
                  setTakeoff(e.target.value);
                }}
              />
            </label>
            {p.takeoffFrom === 'terrain' ? (
              <p className="faint small">
                Model height under the take-off point (y {(p.takeoffH - p.originH).toFixed(1)} m).
              </p>
            ) : (
              <p className="notice warn small" data-testid="takeoff-warning">
                <Icon name="warn" size={14} />
                No model under the take-off point: the project origin height (y 0) is assumed. Check
                it, or heights will be off by the take-off point&apos;s elevation.
              </p>
            )}
            {lowest > 2 && (
              <p className="faint small">
                The logs start {lowest.toFixed(0)} m above the take-off point; its position is taken
                from the lowest logged position.
              </p>
            )}
          </div>
        )}
        {p.plan.absolute > 0 && (
          <label className="b-heights-opt">
            <input
              type="radio"
              name="heights-source"
              checked={source === 'absolute'}
              onChange={() => {
                setSource('absolute');
              }}
            />
            <span>Absolute altitude + datum offset</span>
          </label>
        )}
        {source === 'absolute' && (
          <div className="b-heights-field">
            <label>
              Offset (m)
              <input
                type="number"
                step="0.01"
                value={offset}
                aria-label="Datum offset"
                onChange={(e) => {
                  setOffset(e.target.value);
                }}
              />
            </label>
            <p className="faint small">
              Project height = absolute altitude + offset, saved as the project&apos;s vertical
              datum for later imports.
              {abs !== null &&
                ` The aircraft logged its take-off point at absolute altitude ${abs.toFixed(1)} m.`}
            </p>
          </div>
        )}
        <div className="b-heights-actions">
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              builder.getState().cancelHeights();
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn primary sm"
            disabled={!valid}
            onClick={() => {
              void builder
                .getState()
                .confirmHeights(promptChoice(p, { source, takeoffH: h, offsetM: off }));
            }}
          >
            Import
          </button>
        </div>
      </div>
    </section>
  );
}

function PanoCardShell({ children }: { children: React.ReactNode }) {
  const t = useT();
  return (
    <section className="b-import" aria-label={t('pano.add')} data-testid="pano-offer">
      <header role="none">
        <Icon name="pano" size={14} />
        {t('pano.add')}
      </header>
      {children}
    </section>
  );
}

/** The queue's note in a panorama card: a drop made while it waits is imported after it. */
function PanoNote() {
  const note = useBuilder((s) => s.importNotice);
  return note ? (
    <p className="faint small" role="status" data-testid="pano-offer-note">
      {note}
    </p>
  ) : null;
}

function PanoOfferCard({ o }: { o: PanoOffer }) {
  const t = useT();
  const copy = panoOfferCopy(o);
  return (
    <PanoCardShell>
      <p className="small">{copy.body}</p>
      {copy.extra ? <p className="small">{copy.extra}</p> : null}
      {copy.unplaced ? (
        <p className="small" data-testid="pano-offer-unplaced">
          {copy.unplaced}
        </p>
      ) : null}
      {copy.fisheye ? (
        <p className="small faint" data-testid="pano-offer-fisheye">
          {copy.fisheye}
        </p>
      ) : null}
      <PanoNote />
      <div className="b-heights-actions">
        <button
          type="button"
          className="btn ghost sm"
          data-testid="pano-offer-cancel"
          onClick={() => {
            builder.getState().dismissPanoOffer();
          }}
        >
          {t('pano.offer.cancel')}
        </button>
        <button
          type="button"
          className="btn ghost sm"
          data-testid="pano-offer-no"
          onClick={() => void builder.getState().declinePanoOffer()}
        >
          {copy.skip}
        </button>
        <button
          type="button"
          className="btn primary sm"
          data-testid="pano-offer-yes"
          onClick={() => void builder.getState().acceptPanoOffer()}
        >
          {t('pano.offer.yes')}
        </button>
      </div>
    </PanoCardShell>
  );
}

function PanoFailedCard() {
  const t = useT();
  return (
    <PanoCardShell>
      <p className="small" data-testid="pano-offer-failed">
        {t('pano.offer.failed')}
      </p>
      <PanoNote />
      <div className="b-heights-actions">
        <button
          type="button"
          className="btn ghost sm"
          data-testid="pano-offer-cancel"
          onClick={() => {
            builder.getState().dismissPanoOffer();
          }}
        >
          {t('pano.offer.cancel')}
        </button>
        <button
          type="button"
          className="btn primary sm"
          data-testid="pano-offer-anyway"
          onClick={() => void builder.getState().importAnyway()}
        >
          {t('pano.offer.anyway')}
        </button>
      </div>
    </PanoCardShell>
  );
}

function PanoCheckingCard() {
  const t = useT();
  return (
    <PanoCardShell>
      <p className="small" role="status" data-testid="pano-offer-checking">
        {t('pano.offer.checking')}
      </p>
      <PanoNote />
    </PanoCardShell>
  );
}

/** A model the import could not place for sure (no georeference, or a first guess). */
export function needsPlacing(layerId: string | undefined, layers: readonly Layer[]): boolean {
  const l = layers.find((x) => x.id === layerId);
  return l?.kind === 'mesh' && (l.placement === 'needed' || l.placement === 'provisional');
}

/**
 * What the Inspector imports that have just ended brought, per space, once the import card itself
 * is gone (it closes when every row is imported): the counts, and the way to the full summary.
 */
function ArrivedCard({ arrived }: { arrived: readonly ArrivedSpace[] }) {
  const t = useT();
  return (
    <section className="b-import" aria-label={t('fly.queue.summary')} data-testid="import-arrived">
      <header role="none">
        <Icon name="import" size={14} />
        {t('fly.queue.summary')}
        <button
          type="button"
          className="btn ghost sm"
          data-testid="import-arrived-close"
          onClick={() => {
            dismissArrivals();
          }}
        >
          {t('dialog.close')}
        </button>
      </header>
      <ul>
        {arrived.map((a) => (
          <li key={a.space.id} className="imported" data-testid="import-arrived-row">
            <Icon name={STATUS.imported.icon} size={14} />
            <span>{a.space.name}</span>
            <span className="st">{STATUS.imported.label}</span>
            <ArrivedCounts spaces={[a]} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ImportStatus() {
  const t = useT();
  const importing = useBuilder((s) => s.importing);
  const cancellable = useBuilder((s) => s.cancellable);
  const cancelling = useBuilder((s) => s.cancelling);
  const result = useBuilder((s) => s.importResult);
  const prompt = useBuilder((s) => s.heightsPrompt);
  const cloudDates = useBuilder((s) => s.cloudDatesPrompt);
  const offer = useBuilder((s) => s.panoOffer);
  const importNotice = useBuilder((s) => s.importNotice);
  const layers = useWorkspace((s) => s.project?.manifest.layers ?? NO_LAYERS);
  const pages = useDrawings((s) => s.pagePrompt);
  const failed = useBuilder((s) => s.panoFailed);
  const scanning = useBuilder((s) => s.panoScanning);
  const pkg = useShell((s) => s.pkg);
  const arrived = useArrivedSpaces();
  if (scanning) return <PanoCheckingCard />;
  if (failed && !importing) return <PanoFailedCard />;
  if (offer && !importing) return <PanoOfferCard o={offer} />;
  if (prompt && !importing) return <HeightsCard p={prompt} />;
  if (cloudDates && !importing)
    return <CloudDatesCard key={cloudDates.paths.join('\n')} p={cloudDates} />;
  // asked in the middle of an import, which stays busy until its drawings are in
  if (pages) return <PagesCard key={pages.name} p={pages} />;
  // a notice alone (files that waited for a closed project) still shows, until Close
  if (!importing && !result && !importNotice)
    return arrived.length > 0 ? <ArrivedCard arrived={arrived} /> : null;
  const heights = result?.heights ? heightsLine(result.heights) : null;
  return (
    <section className="b-import" aria-label="Import" data-testid="import-panel">
      <header role="none">
        <Icon name="import" size={14} />
        {importing
          ? cancelling
            ? 'Cancelling the import'
            : `Importing ${String(importing.done)} of ${String(importing.total)}`
          : result?.error
            ? 'Import failed'
            : result
              ? importHeadline(result.items)
              : 'Import'}
        {importing ? (
          // while main imports the files; drawing pages finished afterwards have their own way out
          cancellable && (
            <button
              type="button"
              className="btn ghost sm"
              data-testid="import-cancel"
              disabled={cancelling}
              title="Stop this import. Files already imported stay in the project."
              onClick={() => {
                void builder.getState().cancelImport();
              }}
            >
              Cancel
            </button>
          )
        ) : (
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              // what its rows said of their imports goes with the card
              dismissArrivals(result?.items.flatMap((i) => (i.jobId ? [i.jobId] : [])) ?? []);
              builder.getState().dismissImport();
            }}
          >
            Close
          </button>
        )}
      </header>
      {importNotice && (
        <p className="notice small" style={{ margin: '0 12px 10px' }} data-testid="import-queued">
          {importNotice}
        </p>
      )}
      {importing && (
        <>
          <div className="b-progress">
            <i
              style={{
                // a long file (a 360 video playback copy) moves the bar while it is made
                width: `${String(Math.min(100, ((importing.done + (importing.part ?? 0)) / Math.max(1, importing.total)) * 100))}%`,
              }}
            />
          </div>
          {importing.file && (
            <p className="faint small" style={{ margin: '0 12px 10px' }}>
              {importing.file}
            </p>
          )}
        </>
      )}
      {result?.error && (
        <p className="notice danger" style={{ margin: 12 }}>
          <Icon name="warn" size={14} />
          {result.error}
        </p>
      )}
      {heights && (
        <p
          className={
            heights.warn ? 'notice warn small b-heights-line' : 'faint small b-heights-line'
          }
          data-testid="import-heights-line"
        >
          {heights.warn && <Icon name="warn" size={14} />}
          {heights.text}
        </p>
      )}
      {result && rawCameraImported(result.items) && (
        <p
          className="notice small"
          style={{ margin: '0 12px 10px' }}
          data-testid="import-raw-360-hint"
        >
          {t('walk.rawHint')}
        </p>
      )}
      {result && result.items.length > 0 && <ImportSurveyDate items={result.items} />}
      {result && result.items.length > 0 && (
        <ul>
          {result.items.map((it, i) => (
            <li key={`${it.file}-${String(i)}`} className={it.status} data-testid="import-row">
              <Icon name={STATUS[it.status].icon} size={14} />
              <span>{it.file}</span>
              <span className="st">
                {/* a chamber whose Inspector import has its job is running, not waiting */}
                {it.kind === 'flyability' && it.status === 'queued' && it.jobId
                  ? t('fly.queue.runningLabel')
                  : STATUS[it.status].label}
              </span>
              <p data-testid="import-where">{importDestination(it, layers)}</p>
              {/* a skipped or failed row says why in its destination line already */}
              {it.message && it.status !== 'skipped' && it.status !== 'error' && (
                <p>{it.message}</p>
              )}
              {/* an Inspector import that ended: what it brought, and the way to the summary */}
              {it.kind === 'flyability' && it.status === 'imported' && it.jobId && (
                <ArrivedCounts spaces={arrived.filter((a) => a.jobId === it.jobId)} />
              )}
              {needsPlacing(it.layerId, layers) && it.layerId && (
                <button
                  type="button"
                  className="btn sm"
                  data-testid="import-place-model"
                  onClick={() => {
                    if (it.layerId)
                      builder.getState().startAlign({ kind: 'place', layerId: it.layerId });
                  }}
                >
                  <Icon name="target" size={12} />
                  {t('place.import')}
                </button>
              )}
              {!pkg &&
                ((action) =>
                  action && (
                    <button
                      type="button"
                      className="btn sm"
                      data-testid="import-create-engineering"
                      onClick={() => {
                        createEngineeringModel([action.layerId]);
                      }}
                    >
                      <Icon name="box" size={12} />
                      {t('eng.entry.import')}
                    </button>
                  ))(engineeringAction(it, layers))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Shown on the stage of a project with no layers yet. */
export function EmptyProjectHint() {
  const project = useWorkspace((s) => s.project);
  const screen = useShell((s) => s.screen);
  const importing = useBuilder((s) => s.importing);
  if (!project || project.manifest.layers.length > 0 || screen !== 'scene' || importing)
    return null;
  return (
    <div className="b-empty" data-testid="empty-project">
      <div>
        <Icon name="import" size={20} />
        <ProjectKindTag manifest={project.manifest} />
        <h3>Add raw data to {project.manifest.name}</h3>
        <p>
          Drop files anywhere on the window, or pick them. Photos are placed by their GPS and gimbal
          angles, video by its DJI SRT telemetry, models and orthos where you align them.
        </p>
        <ProjectStarter manifest={project.manifest} />
        <button
          type="button"
          className="btn primary"
          onClick={() => void builder.getState().pickAndImport()}
        >
          <Icon name="plus" size={14} />
          Import files
        </button>
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => void builder.getState().pickAndAddDrawing()}
        >
          <Icon name="drawing" size={14} />
          Add drawing
        </button>
      </div>
    </div>
  );
}
