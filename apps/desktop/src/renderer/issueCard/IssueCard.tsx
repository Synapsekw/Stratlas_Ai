/**
 * The issue card: what a picked issue is and the evidence it is seen on. Code, title, severity,
 * status and class up top; the best photo with the issue's box, outline or mask drawn on it (a
 * click opens it full size), the other photos and video frames below; then zone, recommended
 * action, position and note; the edit form folded at the bottom (never in a package).
 * Previous and next walk the issues in code order (or the order the host passes, such as the
 * filtered road defects).
 */
import {
  IssueDetail,
  focusIssue,
  issueCameraTarget,
  openSighting,
  severityColor,
  useAnnotateReadOnly,
} from '@aio/annotate';
import { photoMarkColor } from '@aio/annotate/photo';
import { issueFrame, issueLocalPlace, issueLocation, isThermalPhoto } from '@aio/project/export';
import {
  DEFAULT_SPACE_ID,
  inspectionKind,
  isLocalFrame,
  isLocalSpace,
  spacesOf,
  type Issue,
} from '@aio/schema';
import {
  ariaKeys,
  crsLabel,
  formatDate,
  formatEastNorth,
  formatLocal,
  Icon,
  SevChip,
  shortcutHint,
  Switch,
  useT,
  type MessageKey,
} from '@aio/ui';
import { assetUrl, dateShiftOf, useWorkspace, workspace } from '@aio/workspace';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { frameImage, type FrameImage } from '../detections/prepare';
import { InspectionEvidence, FindingMeasurementEvidence } from './InspectionEvidence';
import { InspectionLocator } from './InspectionLocator';
import { FindingJumps } from './FindingJumps';
import { ReviewDecision } from '../inspectionReview/ReviewDecision';
import { Classification } from '../inspectionReview/Classification';
import { FindingPosition } from '../flyability/FindingPosition';
import { localFinding } from '../flyability/startPlacement';
import { FindingVideoRow } from '../flyability/FindingVideoRow';
import { readyVideoLayer } from '../flyability/videoAt';
import { openVideoAt } from '../flyability/videoOpen';
import { LocationCheckRow } from '../flyability/LocationCheckRow';
import { FieldsList } from '../inspect/FieldsForm';
import { shell } from '../shell';
import { showBench } from '../workspace/workbench/followTool';
import { useActiveSpace } from '../spaces/activeSpace';
import { inSpace as issueInSpace } from '../spaces/spaceModel';
import { issueCameraContext, setEvidenceEnabled, useEvidence } from './evidence';
import { Mark } from './Marks';
import {
  issueEvidence,
  issueFacts,
  issueOrder,
  photoEvidence,
  previewCrop,
  visiblePhotoMarks,
  removedLayersOf,
  stepIssue,
  type Box4,
  type PhotoEvidence,
  type VideoEvidence,
} from './model';
import { beginIssueEdit, openLightbox } from './state';
import { useFindingKeys } from './useFindingKeys';

export type CardPlace = 'scene' | 'issues' | 'media' | 'road';

const safeUrl = (projectId: string, ref: Parameters<typeof assetUrl>[1] | null) => {
  if (!ref) return null;
  try {
    return assetUrl(projectId, ref);
  } catch {
    return null;
  }
};

/** m:ss.s of a clip. */
export function clipTime(tS: number): string {
  const m = Math.floor(tS / 60);
  const s = tS - m * 60;
  return `${String(m)}:${s.toFixed(1).padStart(4, '0')}`;
}

type Loaded = { url: string; w: number; h: number } | { url: string; failed: true };

/** Natural size of an image (decoded off the main thread), or failed. */
function useImageSize(url: string | null): Loaded | null {
  const [state, setState] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    img.decode().then(
      () => {
        if (live) setState({ url, w: img.naturalWidth, h: img.naturalHeight });
      },
      () => {
        if (live) setState({ url, failed: true });
      },
    );
    return () => {
      live = false;
    };
  }, [url]);
  return state?.url === url ? state : null;
}

/**
 * One photo of the issue with its marks: cropped around the marked region (`crop`) or whole.
 * Masks draw as the kit's coloured overlay.
 */
export function PhotoPreview({
  projectId,
  ev,
  color,
  crop = true,
}: {
  projectId: string;
  ev: PhotoEvidence;
  color: string;
  crop?: boolean;
}) {
  const t = useT();
  const url = safeUrl(projectId, ev.src);
  const size = useImageSize(url);
  const [badMasks, setBadMasks] = useState<ReadonlySet<string>>(new Set());
  if (!url) return <div className="ic-ph empty">{t('card.photoMissing', { photo: ev.photo })}</div>;
  if (!size) return <div className="ic-ph loading" aria-busy="true" />;
  if ('failed' in size) return <div className="ic-ph empty">{t('card.photoFailed')}</div>;
  const marks = visiblePhotoMarks(ev, size.w, size.h);
  const box: Box4 = crop ? previewCrop(marks.box, size.w, size.h) : [0, 0, size.w, size.h];
  const pointR = Math.max(box[2], box[3]) / 28;
  return (
    <svg
      className="ic-svg"
      viewBox={box.join(' ')}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <image href={url} x={0} y={0} width={size.w} height={size.h} preserveAspectRatio="none" />
      {ev.masks
        .filter((m) => !badMasks.has(m))
        .map((m) => {
          const mu = safeUrl(projectId, { path: m });
          return mu ? (
            <image
              key={m}
              href={mu}
              x={0}
              y={0}
              width={size.w}
              height={size.h}
              preserveAspectRatio="none"
              opacity={0.5}
              onError={() => {
                setBadMasks((cur) => new Set([...cur, m]));
              }}
            />
          ) : null;
        })}
      {marks.shapes.map((g, i) => (
        <Mark key={i} geom={g} color={color} pointR={pointR} />
      ))}
    </svg>
  );
}

/** The frame of a video sighting at its first keyframe, with the box drawn on it. */
function FramePreview({
  projectId,
  ev,
  color,
}: {
  projectId: string;
  ev: VideoEvidence;
  color: string;
}) {
  const url = safeUrl(projectId, ev.src);
  const poster = safeUrl(projectId, ev.poster);
  const [frame, setFrame] = useState<FrameImage | 'failed' | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    frameImage(url, ev.tS).then(
      (f) => {
        if (live) setFrame(f);
      },
      () => {
        if (live) setFrame('failed');
      },
    );
    return () => {
      live = false;
    };
  }, [url, ev.tS]);
  if (frame && frame !== 'failed') {
    return (
      <svg
        className="ic-svg"
        viewBox={`0 0 ${String(frame.width)} ${String(frame.height)}`}
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <image href={frame.dataUrl} width={frame.width} height={frame.height} />
        {ev.geom && (
          <Mark geom={ev.geom} color={color} pointR={Math.max(frame.width, frame.height) / 40} />
        )}
      </svg>
    );
  }
  if (frame === 'failed' && poster) return <img className="ic-img" src={poster} alt="" />;
  return (
    <div className={`ic-ph${frame === 'failed' ? ' empty' : ' loading'}`}>
      {frame === 'failed' && <Icon name="video" size={20} />}
    </div>
  );
}

function Evidence({ issue, color }: { issue: Issue; color: string }) {
  const t = useT();
  const project = useWorkspace((s) => s.project);
  const { spaceId } = useActiveSpace();
  const evidence = useMemo(
    () => (project ? issueEvidence(project.manifest, issue, spaceId) : []),
    [project, issue, spaceId],
  );
  if (!project) return null;
  // Imported pictures already have their own review panel. A user can still attach frames.
  const photos = issue.external ? [] : photoEvidence(evidence);
  const videos = evidence.filter((e): e is VideoEvidence => e.kind === 'video');
  if (issue.external && !videos.length) return null;
  const [first, ...rest] = photos;
  // Imported picture pairs share a base ID. Only label an original when the pair exists.
  // Preserve ordinary short filenames and keep the complete identifier on the button.
  const ids = new Set(photos.map((ev) => ev.layer + '/' + ev.photo));
  const pairs = new Map<string, number>();
  const captions = photos.map((ev, index) => {
    if (isThermalPhoto(project.manifest, ev.layer, ev.photo)) return t('fly.card.thermal');
    if (ev.photo.length <= 16) return ev.photo;
    const base = ev.layer + '/' + ev.photo.replace(/-annotated$/, '');
    if (!ids.has(base) || !ids.has(base + '-annotated'))
      return t('fly.card.photo', { number: index + 1 });
    const number = pairs.get(base) ?? pairs.size + 1;
    pairs.set(base, number);
    return t(ev.photo.endsWith('-annotated') ? 'fly.card.marked' : 'fly.card.original', { number });
  });
  const openLabel = (ev: PhotoEvidence, index: number) =>
    t('card.openPhoto', { photo: ev.photo.length > 16 ? (captions[index] ?? ev.photo) : ev.photo });
  if (!first && videos.length === 0) {
    return removedLayersOf(project.manifest, issue).length > 0 ? (
      <p
        className="ic-none faint small"
        data-testid="issue-card-removed"
        title={t('card.datasetRemoved.tip')}
      >
        {t('card.datasetRemoved')}
      </p>
    ) : (
      <p className="ic-none faint small">{t('card.noPhoto')}</p>
    );
  }
  return (
    <section className="ic-ev" aria-label={t('card.evidence')}>
      {first && (
        <button
          type="button"
          className="ic-photo lead"
          data-testid="issue-card-photo"
          aria-label={openLabel(first, 0)}
          title={t('card.openPhoto', { photo: first.photo })}
          onClick={() => {
            openLightbox(issue.id, 0);
          }}
        >
          <PhotoPreview projectId={project.id} ev={first} color={color} />
          <span className="ic-cap mono">
            {captions[0]}
            {photos.length > 1 ? ` · 1/${String(photos.length)}` : ''}
          </span>
          <span className="ic-zoom" aria-hidden="true">
            <Icon name="maximize" size={14} />
          </span>
        </button>
      )}
      {rest.length > 0 && (
        <div className="ic-strip">
          {rest.map((ev, i) => (
            <button
              key={ev.key}
              type="button"
              className="ic-photo"
              aria-label={openLabel(ev, i + 1)}
              title={t('card.openPhoto', { photo: ev.photo })}
              onClick={() => {
                openLightbox(issue.id, i + 1);
              }}
            >
              <PhotoPreview projectId={project.id} ev={ev} color={color} />
              <span className="ic-cap mono">{captions[i + 1]}</span>
            </button>
          ))}
        </div>
      )}
      {videos.map((ev) => {
        const layer = readyVideoLayer(project.manifest, ev.layer);
        if (!layer)
          return (
            <span className="faint small" key={ev.key}>
              {t('reviewEvidence.missingVideoFile')}
            </span>
          );
        return (
          <div key={ev.key} className="ic-video">
            <div className="ic-photo frame">
              <FramePreview projectId={project.id} ev={ev} color={color} />
              <span className="ic-cap mono">{t('card.frameAt', { time: clipTime(ev.tS) })}</span>
            </div>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                if (isLocalFrame(project.manifest, layer)) {
                  workspace.getState().select({ kind: 'issue', id: issue.id });
                  openVideoAt(layer, ev.tS);
                  return;
                }
                const s = issue.sightings.find(
                  (x) => x.on === 'video' && x.layer === ev.layer && (x.track[0]?.t ?? 0) === ev.tS,
                );
                if (s) openSighting(issue, s, project.manifest.layers);
                shell.getState().go('scene');
              }}
            >
              <Icon name="play" size={12} />
              {t('card.jumpTo', { time: clipTime(ev.tS) })}
              <span className="faint">{ev.name}</span>
            </button>
          </div>
        );
      })}
    </section>
  );
}

const STATUS_KEYS: Record<Issue['status'], MessageKey> = {
  draft: 'card.status.draft',
  reviewed: 'card.status.reviewed',
  approved: 'card.status.approved',
  closed: 'card.status.closed',
};
const KIND_KEYS = {
  mesh: 'card.kind.mesh',
  pointcloud: 'card.kind.pointcloud',
  map: 'card.kind.map',
  pano: 'card.kind.pano',
} as const satisfies Record<string, MessageKey>;

/** On: an issue picked in 3D opens its photo beside the 3D view (remembered on this machine). */
function SplitSwitch() {
  const t = useT();
  const on = useEvidence((s) => s.enabled);
  return (
    <label className="ic-switch" title={t('evidence.toggleTip')}>
      <Switch
        checked={on}
        label={t('evidence.toggle')}
        onChange={(v) => {
          setEvidenceEnabled(v);
        }}
      />
      <span>{t('evidence.toggle')}</span>
    </label>
  );
}

export function IssueCard({
  issueId,
  place,
  order,
  onStep,
  className,
}: {
  issueId: string;
  place: CardPlace;
  /** Issue ids in the order previous and next walk (default: code order). */
  order?: readonly string[];
  /** Go to another issue (default: select it and fly the 3D view to it). */
  onStep?: (id: string) => void;
  className?: string;
}) {
  const t = useT();
  const issue = useWorkspace((s) => s.issues.find((i) => i.id === issueId));
  const issues = useWorkspace((s) => s.issues);
  const project = useWorkspace((s) => s.project);
  const orientation = useWorkspace((s) => s.orientation);
  const open = useEvidence((s) => s.open);
  const readOnly = useAnnotateReadOnly();
  const [edit, setEdit] = useState(false);
  // A section jump folds the editor without discarding a comment draft on this finding.
  const [foldedEditor, setFoldedEditor] = useState<string | null>(null);
  const { spaceId, spaces } = useActiveSpace();
  const belongs = useMemo(
    () => (project && spaces.length > 1 ? issueInSpace(project.manifest, spaceId) : null),
    [project, spaces.length, spaceId],
  );
  const offSpace = !!(issue && belongs && !belongs(issue));
  const ownOrder = useMemo(() => {
    if (!belongs) return order ?? issueOrder(issues);
    const scoped = issues.filter(belongs);
    if (!order) return issueOrder(scoped);
    const ids = new Set(scoped.map((i) => i.id));
    return order.filter((id) => ids.has(id));
  }, [order, issues, belongs]);
  const body = useRef<HTMLDivElement>(null);
  const instance = useId();
  // report the open edit form so the workbench never takes the front from an issue being edited
  const editing = edit && !readOnly && issue !== undefined && !offSpace;
  useEffect(() => {
    if (!editing) return;
    return beginIssueEdit(`${instance}:${issueId}`);
  }, [editing, issueId, instance]);
  const jumps = !!(project && issue && place !== 'road' && localFinding(project.manifest, issue));
  useEffect(() => {
    if (!jumps) body.current?.scrollTo({ top: 0 });
  }, [issueId, jumps]);

  const at = ownOrder.indexOf(issueId);
  const step = (dir: 1 | -1) => {
    const id = stepIssue(ownOrder, issueId, dir);
    if (!id || id === issueId) return;
    if (onStep) onStep(id);
    else {
      const next = workspace.getState().issues.find((i) => i.id === id);
      if (next) focusIssue(next);
    }
  };
  const findingKeys =
    (place === 'scene' || place === 'issues') &&
    !!project &&
    !!issue &&
    !offSpace &&
    isLocalSpace(project.manifest, spaceId) &&
    at >= 0 &&
    ownOrder.length > 1;
  useFindingKeys(place, issueId, body, findingKeys ? step : null);

  if (!project || offSpace) return null;
  if (!issue) {
    return (
      <section className={`ic ${className ?? ''}`} data-testid="issue-card">
        <p className="ic-none faint small">{t('card.missing', { id: issueId })}</p>
      </section>
    );
  }
  const m = project.manifest;
  const localScene = place === 'scene' && isLocalSpace(m, spaceId);
  const camera = localScene
    ? issueCameraTarget(m, issue, orientation, issueCameraContext(project, issue, spaceId, open))
    : null;
  const unplaced = localScene && !camera;
  const facts = issueFacts(m, issue);
  const kind = inspectionKind(m, issue);
  const model = m.severityModels.find((s) => s.id === issue.severityModelId);
  const color = severityColor(model, issue.severity);
  const markColor = photoMarkColor(issue.severity, color);
  // where its pin is drawn: the sighting's date shift added (line up dates). The place is read in
  // the frame of the issue's own space: a grid position there, or plain metres in a local frame
  // (which has no grid position and no latitude and longitude).
  const shiftOf = (layerId: string) => dateShiftOf(m, layerId);
  const frame = issueFrame(m, issue);
  const loc = issueLocation(m, issue, shiftOf);
  const local = issueLocalPlace(m, issue, shiftOf);
  // the space is named once the project has more than one place an issue can be in
  const inSpace = frame.space !== DEFAULT_SPACE_ID || spacesOf(m).length > 1;
  const sevText =
    issue.severity === 'uncertain'
      ? facts.severityLabel
      : `${String(issue.severity)} ${facts.severityLabel}`;

  return (
    <section
      className={`ic ${className ?? ''}`}
      data-testid="issue-card"
      data-issue={issue.id}
      aria-label={t('card.label', { code: issue.code })}
    >
      <div className="panel-h ic-h">
        <h2>{jumps ? issue.code : t('card.title')}</h2>
        <span className="sub mono" data-testid="issue-card-pos">
          {at >= 0 ? t('card.position', { index: at + 1, total: ownOrder.length }) : ''}
        </span>
        <div className="acts">
          <button
            type="button"
            className="btn icon sm ghost"
            aria-label={t('card.prev')}
            aria-keyshortcuts={findingKeys ? ariaKeys('finding.prev') : undefined}
            title={
              findingKeys ? `${t('card.prev')} (${shortcutHint('finding.prev')})` : t('card.prev')
            }
            disabled={ownOrder.length < 2}
            onClick={() => {
              step(-1);
            }}
          >
            <Icon name="back" size={14} />
          </button>
          <button
            type="button"
            className="btn icon sm ghost"
            aria-label={t('card.next')}
            aria-keyshortcuts={findingKeys ? ariaKeys('finding.next') : undefined}
            title={
              findingKeys ? `${t('card.next')} (${shortcutHint('finding.next')})` : t('card.next')
            }
            disabled={ownOrder.length < 2}
            onClick={() => {
              step(1);
            }}
          >
            <Icon name="fwd" size={14} />
          </button>
          <button
            type="button"
            className="btn icon sm ghost"
            aria-label={place === 'scene' ? t('card.flyTo') : t('card.showInScene')}
            title={
              unplaced
                ? t('card.unplaced')
                : place === 'scene'
                  ? t('card.flyTo')
                  : t('card.showInScene')
            }
            disabled={unplaced}
            onClick={() => {
              focusIssue(issue);
              if (place !== 'scene' && place !== 'road') {
                shell.getState().go('scene');
                // The issue was already selected in the register. No new selection
                // event will bring the card forward when the scene remounts.
                if (jumps) showBench('selection');
              }
            }}
          >
            <Icon name="target" size={14} />
          </button>
          <button
            type="button"
            className="btn icon sm ghost"
            aria-label={t('card.close')}
            title={t('card.close')}
            onClick={() => {
              workspace.getState().select(null);
            }}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
      {jumps && (
        <FindingJumps
          key={JSON.stringify([project.id, spaceId])}
          body={body}
          issue={issue}
          edit={edit}
          setEdit={(active) => {
            setFoldedEditor(active ? null : issue.id);
            setEdit(active);
          }}
          readOnly={readOnly}
        />
      )}
      <div className="ic-body" ref={body} tabIndex={jumps ? -1 : undefined}>
        <div className="ic-id" style={{ ['--sev' as string]: color }}>
          <i className="ic-bar" aria-hidden="true" />
          <div className="ic-t">
            {!jumps && <b className="mono">{issue.code}</b>}
            <h3>{issue.title}</h3>
          </div>
        </div>
        <div className="ic-chips">
          {kind && <strong data-testid="record-kind">{t(`inspection.${kind}`)}</strong>}
          {kind !== 'reference' && <SevChip color={color}>{sevText}</SevChip>}
          <span className={`ic-tag${issue.status === 'draft' ? ' acc' : ''}`}>
            {t(STATUS_KEYS[issue.status])}
          </span>
          {(!kind || issue.classId !== 'finding') && (
            <span className="ic-tag">
              <i className="ic-dot" style={{ background: facts.classColor }} />
              {facts.classLabel}
            </span>
          )}
        </div>
        {kind && (
          <Classification
            key={'classification-' + issue.id}
            issue={issue}
            kind={kind}
            model={model}
            readOnly={readOnly}
          />
        )}

        {camera?.inspection && (
          <button
            type="button"
            className="btn sm"
            data-testid="issue-photo-position"
            onClick={() => {
              focusIssue(issue);
            }}
          >
            <Icon name="camera" size={14} />
            {t('card.photoPosition')}
          </button>
        )}
        {unplaced && <span className="faint small">{t('card.unplaced')}</span>}
        <FindingVideoRow issue={issue} />
        <LocationCheckRow issue={issue} />
        {localFinding(m, issue) && (
          <FindingPosition issue={issue} manifest={m} readOnly={readOnly} />
        )}
        <ReviewDecision key={'review-' + issue.id} issue={issue} readOnly={readOnly} />
        {issue.external && (
          <InspectionEvidence
            key={'evidence-' + issue.id}
            issue={issue}
            readOnly={readOnly}
            Preview={PhotoPreview}
            color={markColor}
          />
        )}
        {(!issue.external || issue.sightings.some((s) => s.on === 'video')) && (
          <Evidence issue={issue} color={markColor} />
        )}
        {!issue.external && localFinding(m, issue) && (
          <FindingMeasurementEvidence
            key={'measurement-' + issue.id}
            issue={issue}
            readOnly={readOnly}
          />
        )}
        {issue.external && (
          <InspectionLocator
            key={'locator-' + issue.id}
            issue={issue}
            readOnly={readOnly}
            inScene={place === 'scene'}
          />
        )}
        {place === 'scene' && <SplitSwitch />}

        <dl className="kv ic-kv">
          {facts.zone && facts.zone !== issue.inspectionReview?.locator?.component?.trim() && (
            <div className="kv-row">
              <dt>{t('card.zone')}</dt>
              <dd>{facts.zone}</dd>
            </div>
          )}
          {inSpace && (
            <div className="kv-row" data-testid="issue-card-space">
              <dt>{t('fly.space.menu')}</dt>
              <dd>{frame.space === DEFAULT_SPACE_ID ? t('fly.space.main') : frame.name}</dd>
            </div>
          )}
          {local && (
            <div className="kv-row" data-testid="issue-card-place">
              <dt>{t('fly.local.frameOf', { space: local.name })}</dt>
              <dd className="mono">{formatLocal(local.xyz)}</dd>
            </div>
          )}
          {loc && (
            <div className="kv-row" data-testid="issue-card-place">
              <dt>{crsLabel(frame.crs).split(' · ')[0]}</dt>
              <dd className="mono">
                {formatEastNorth(loc.project[0], loc.project[1])}
                {loc.project[2] !== null && (
                  <>
                    <br />
                    EL {loc.project[2].toFixed(2)} m
                  </>
                )}
              </dd>
            </div>
          )}
          {facts.elsewhere.length > 0 && (
            <div className="kv-row">
              <dt>{t('card.seenOn')}</dt>
              <dd>
                {facts.elsewhere
                  .map(
                    (e) => `${t(KIND_KEYS[e.kind])}${e.count > 1 ? ` (${String(e.count)})` : ''}`,
                  )
                  .join(', ')}
              </dd>
            </div>
          )}
          <div className="kv-row">
            <dt>{t('card.author')}</dt>
            <dd>
              {issue.author} · {formatDate(issue.updatedAt)}
            </dd>
          </div>
        </dl>
        {issue.fields && issue.fields.length > 0 && (
          <div className="ic-block">
            <h4>{t('fields.title')}</h4>
            <FieldsList fields={issue.fields} />
          </div>
        )}
        {facts.action && !issue.inspectionReview?.action?.trim() && (
          <div className="ic-block">
            <h4>{t('card.action')}</h4>
            <p>{facts.action}</p>
          </div>
        )}
        {issue.note && (
          <div className="ic-block">
            <h4>{t('card.note')}</h4>
            <p className="ic-note">{issue.note}</p>
          </div>
        )}
        {!readOnly && (
          <details
            className="ic-edit"
            open={edit}
            onToggle={(e) => {
              setEdit(e.currentTarget.open);
            }}
          >
            <summary>{t('card.edit')}</summary>
            {(edit || (jumps && foldedEditor === issue.id)) && (
              <IssueDetail key={issue.id} issueId={issue.id} embedded />
            )}
          </details>
        )}
      </div>
    </section>
  );
}
