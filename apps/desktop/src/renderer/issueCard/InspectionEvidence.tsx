import { FindingMeasure } from './FindingMeasure';
import { changeReview } from './changeReview';
import {
  inspectionEvidence,
  inspectionPhotoOptions,
  issueFlight,
  videoOffset,
  type InspectionPhoto,
} from '@aio/project/export';
import type { Issue, MeasurementsFile, ProjectManifest } from '@aio/schema';
import { Icon, Tip, toast, useT } from '@aio/ui';
import { assetUrl, useWorkspace } from '@aio/workspace';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentType,
} from 'react';
import { useInspectionAvailability } from '../inspectionReview/availability';
import { measurementBelongs, measurementText } from '../inspectionReview/measurement';
import { loadMeasurements, useMeasure } from '../survey/measureStore';
import { captureTime, flightLine } from './flightLine';
import { issueEvidence, photoEvidence, type PhotoEvidence } from './model';
import { openLightbox } from './state';
import './inspectionEvidence.css';

interface Props {
  issue: Issue;
  readOnly: boolean;
  color: string;
  Preview: ComponentType<{ projectId: string; ev: PhotoEvidence; color: string }>;
}

const keyOf = (p: Pick<InspectionPhoto, 'layer' | 'photo'>) => JSON.stringify([p.layer, p.photo]);

/** Save one undo step on blur, also when keyboard navigation replaces a focused card. */
function Action({ projectId, issue }: { projectId: string; issue: Issue }) {
  const t = useT();
  const draft = useRef<string | undefined>(undefined);
  const saved = issue.inspectionReview?.action ?? '';
  const id = issue.id;
  const save = useCallback(() => {
    const value = draft.current;
    draft.current = undefined;
    if (value !== undefined && value !== saved)
      changeReview(projectId, id, { action: value.trim() ? value : undefined });
  }, [projectId, id, saved]);
  useLayoutEffect(() => save, [save]);
  return (
    <label className="ie-field">
      <span>{t('reviewEvidence.action')}</span>
      <textarea
        className="input sm"
        data-testid="inspection-action"
        defaultValue={saved}
        placeholder={t('reviewEvidence.actionHint')}
        maxLength={2000}
        rows={2}
        onChange={(e) => {
          draft.current = e.currentTarget.value;
        }}
        onBlur={save}
      />
    </label>
  );
}

function Measurement({
  projectId,
  manifest,
  issue,
  readOnly,
  selected,
  missingUrls,
}: Pick<Props, 'issue' | 'readOnly'> & {
  selected: InspectionPhoto[];
  missingUrls: ReadonlySet<string>;
  projectId: string;
  manifest: ProjectManifest;
}) {
  const t = useT();
  const settings = useMeasure((s) => s.settings);
  const status = useMeasure((s) => (s.projectId === projectId ? s.status : 'idle'));
  const saved = useMeasure((s) =>
    s.projectId === projectId && s.status === 'ready' ? s.savedText : null,
  );
  // Autosave is optional. A new drawing only becomes linkable once it is in the saved file.
  const measurements = useMemo(
    () => (saved ? (JSON.parse(saved) as MeasurementsFile).measurements : []),
    [saved],
  );
  const candidates = measurements.filter((m) => measurementBelongs(m, issue, manifest));
  const counts = new Map<string, number>();
  for (const m of candidates) counts.set(m.id, (counts.get(m.id) ?? 0) + 1);
  const options = candidates.filter((m) => counts.get(m.id) === 1);
  const id = issue.inspectionReview?.measurementId;
  useEffect(() => {
    // Projects opened on Issues or Media may not have mounted the scene's measurement tools.
    if (status === 'idle' && (!readOnly || id)) void loadMeasurements(projectId);
  }, [status, projectId, readOnly, id]);
  const linked = options.find((m) => m.id === id);
  const unavailable =
    status === 'error'
      ? t('reviewEvidence.failed')
      : status === 'ready'
        ? t('reviewEvidence.gone')
        : t('reviewEvidence.loading');
  const ref = issue.inspectionReview?.measurementPhoto;
  const unusable = (p: InspectionPhoto) =>
    !p.item || missingUrls.has(assetUrl(projectId, p.item.src));
  const photoLabel = (p: InspectionPhoto, index: number) => {
    const kind =
      p.kind === 'thermal'
        ? t('fly.card.thermal')
        : t(p.kind === 'marked' ? 'reviewPrint.marked' : 'reviewPrint.original');
    return (
      t('reviewEvidence.photoChoice', { number: index + 1, kind }) +
      (issue.external ? '' : ' · ' + p.photo)
    );
  };
  const bound = ref && selected.find((p) => keyOf(p) === keyOf(ref));
  const stale = !!ref && (!bound || unusable(bound));
  const staleText = t('reviewEvidence.photoGone');
  if (readOnly)
    return id ? (
      <>
        <div className="ie-field" data-finding-measure="">
          <span>{t('reviewEvidence.measurement')}</span>
          <span>{linked ? measurementText(linked, settings) : unavailable}</span>
        </div>
        {ref && (
          <div className="ie-field">
            <span>{t('reviewEvidence.photoLink')}</span>
            <span>{bound && !stale ? photoLabel(bound, selected.indexOf(bound)) : staleText}</span>
          </div>
        )}
      </>
    ) : null;
  return (
    <>
      <label className="ie-field" data-finding-measure="">
        <span>{t('reviewEvidence.measurement')}</span>
        <select
          className="input sm"
          data-testid="inspection-measurement"
          value={id ?? ''}
          disabled={!id && (status !== 'ready' || !options.length)}
          onChange={(e) => {
            changeReview(projectId, issue.id, {
              measurementId: e.currentTarget.value || undefined,
            });
          }}
        >
          <option value="">
            {!id && status !== 'ready'
              ? unavailable
              : !id && !options.length
                ? t('reviewEvidence.empty')
                : t('reviewEvidence.none')}
          </option>
          {id && !linked && (
            <option value={id} disabled>
              {unavailable}
            </option>
          )}
          {options.map((m) => (
            <option key={m.id} value={m.id}>
              {measurementText(m, settings)}
            </option>
          ))}
        </select>
        {id && !linked && status === 'ready' && <span className="ie-warning">{unavailable}</span>}
      </label>
      {id && (ref !== undefined || (linked && selected.length > 0)) && (
        <label className="ie-field">
          <span>{t('reviewEvidence.photoLink')}</span>
          <select
            className="input sm"
            data-testid="inspection-measurement-photo"
            value={ref ? keyOf(ref) : ''}
            onChange={(e) => {
              const value = e.currentTarget.value;
              const pick = selected.find((p) => keyOf(p) === value && !unusable(p));
              if (value && (!pick || !linked)) return;
              changeReview(projectId, issue.id, {
                measurementPhoto: pick ? { layer: pick.layer, photo: pick.photo } : undefined,
              });
            }}
          >
            <option value="">{t('reviewEvidence.photoNone')}</option>
            {ref && !bound && (
              <option value={keyOf(ref)} disabled>
                {staleText}
              </option>
            )}
            {selected.map((p, index) => (
              <option key={keyOf(p)} value={keyOf(p)} disabled={!linked || unusable(p)}>
                {unusable(p)
                  ? p === bound
                    ? staleText
                    : t('reviewEvidence.missing')
                  : photoLabel(p, index)}
              </option>
            ))}
          </select>
          {stale && <span className="ie-warning">{staleText}</span>}
        </label>
      )}
    </>
  );
}

/** Manually drawn findings already have their own picture and video controls. */
export function FindingMeasurementEvidence({ issue, readOnly }: Pick<Props, 'issue' | 'readOnly'>) {
  const project = useWorkspace((s) => s.project);
  const { missingUrls } = useInspectionAvailability();
  if (!project) return null;
  const selected = inspectionEvidence(project.manifest, issue);
  return (
    <div className="ie">
      <Measurement
        projectId={project.id}
        manifest={project.manifest}
        issue={issue}
        readOnly={readOnly}
        selected={selected}
        missingUrls={missingUrls}
      />
      <FindingMeasure issue={issue} readOnly={readOnly} />
    </div>
  );
}

export function InspectionEvidence({ issue, readOnly, color, Preview }: Props) {
  const t = useT();
  const project = useWorkspace((s) => s.project);
  const files = useInspectionAvailability();
  const leadButton = useRef<HTMLButtonElement>(null);
  const promoting = useRef(false);
  const pictures = useMemo(() => {
    if (!project) return null;
    const m = project.manifest;
    const options = inspectionPhotoOptions(m, issue);
    const selected = inspectionEvidence(m, issue, options);
    const views = photoEvidence(issueEvidence(m, issue));
    const ordered = [...selected, ...options.filter((p) => !selected.includes(p))];
    return { selected, views, ordered };
  }, [project, issue]);
  useLayoutEffect(() => {
    if (promoting.current) {
      promoting.current = false;
      leadButton.current?.focus();
    }
  }, [pictures]);
  if (!project || !issue.external || !pictures) return null;
  const { selected, views, ordered } = pictures;
  const { id: projectId, manifest } = project;
  const { video } = issue.external;
  const flight = flightLine(issueFlight(manifest, issue));
  // Match print fallback order without changing the saved selection. Retain the missing
  // entry in the strip so the inspector can remove it or restore the file and recheck.
  const unavailable = (p: InspectionPhoto) =>
    !p.item || files.missingUrls.has(assetUrl(projectId, p.item.src));
  const lead = ordered.find((p) => !unavailable(p)) ?? ordered[0];
  const fallback = lead !== ordered[0];
  const rest = ordered.filter((p) => p !== lead);
  const action = issue.inspectionReview?.action;
  const changePictures = (photos?: InspectionPhoto[]) => {
    const paired = issue.inspectionReview?.measurementPhoto;
    const updated =
      photos ?? inspectionEvidence(manifest, { ...issue, inspectionReview: undefined });
    const unlink = paired && !updated.some((p) => keyOf(p) === keyOf(paired));
    const ok = changeReview(projectId, issue.id, {
      photos: photos?.map(({ layer, photo }) => ({ layer, photo })),
      ...(unlink ? { measurementPhoto: undefined } : {}),
    });
    if (ok && unlink) toast(t('reviewEvidence.photoRemoved'), { tone: 'warn' });
  };
  const full = selected.length >= 12;

  const picture = (p: InspectionPhoto, index: number) => {
    const viewIndex = views.findIndex((v) => v.layer === p.layer && v.photo === p.photo);
    const ev = views[viewIndex];
    const first = index === 0;
    const rank = selected.indexOf(p);
    const included = rank >= 0;
    const label =
      p.kind === 'thermal'
        ? t('fly.card.thermal')
        : t(p.kind === 'marked' ? 'fly.card.marked' : 'fly.card.original', { number: p.snapshot });
    const caption = p.photo.length <= 16 && p.kind !== 'thermal' ? p.photo : label;
    const paired = issue.inspectionReview?.measurementPhoto;
    const bound = paired && included && keyOf(paired) === keyOf(p);
    const description = label + (p.kind === 'thermal' ? ' ' + String(p.snapshot) : '');
    const missing = !ev || unavailable(p);
    const blocked = !included && (full || missing);
    return (
      <div
        key={keyOf(p)}
        className="ie-picture"
        data-layer={p.layer}
        data-photo={p.photo}
        data-included={included}
      >
        <Tip
          content={
            missing
              ? t('reviewEvidence.missing')
              : [
                  t('card.openPhoto', { photo: p.photo }),
                  p.item?.takenAt ? captureTime(p.item.takenAt) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
          }
          placement="top"
        >
          <button
            ref={first ? leadButton : undefined}
            type="button"
            className={first ? 'ic-photo lead' : 'ic-photo'}
            disabled={missing}
            data-testid={first ? 'issue-card-photo' : undefined}
            aria-label={
              missing
                ? t('reviewEvidence.missing')
                : t('card.openPhoto', { photo: p.photo.length <= 16 ? p.photo : caption })
            }
            aria-description={
              included ? t('reviewEvidence.number', { number: rank + 1 }) : undefined
            }
            onClick={() => {
              openLightbox(issue.id, viewIndex);
            }}
          >
            {missing ? (
              <span className="ic-ph empty">{t('reviewEvidence.missing')}</span>
            ) : (
              <Preview projectId={projectId} ev={ev} color={color} />
            )}
            {!missing && (
              <span className="ic-cap mono">
                {bound && t('reviewEvidence.photoLinked') + ' · '}
                {caption}
                {first && ordered.length > 1 ? ' · 1/' + String(ordered.length) : ''}
              </span>
            )}
            {first ? (
              <span className="ic-zoom" aria-hidden="true">
                <Icon name="maximize" size={14} />
              </span>
            ) : (
              included && (
                <span className="ie-rank mono" aria-hidden="true">
                  {rank + 1}
                </span>
              )
            )}
          </button>
        </Tip>
        {(!first || fallback) && !readOnly && (
          <div className="ie-controls">
            <label>
              <input
                type="checkbox"
                data-testid="inspection-include"
                checked={included}
                disabled={blocked || (included && selected.length === 1)}
                aria-label={t('reviewEvidence.include', { picture: description })}
                onChange={() => {
                  changePictures(included ? selected.filter((q) => q !== p) : [...selected, p]);
                }}
              />
            </label>
            <button
              type="button"
              className="btn sm ghost"
              data-testid="inspection-lead"
              disabled={missing || blocked}
              aria-label={t('reviewEvidence.leadOf', { picture: description })}
              onClick={() => {
                promoting.current = true;
                changePictures([p, ...selected.filter((q) => q !== p)]);
              }}
            >
              {t('reviewEvidence.makeLead')}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="ie" data-testid="inspection-evidence" aria-label={t('card.evidence')}>
      {(flight ?? video) && (
        <div className="ie-source">
          {flight && <span data-testid="issue-card-flight">{flight}</span>}
          {video && (
            <span className="mono" data-testid="inspection-video-time">
              {t(
                files.unavailableVideos.has(issue.id)
                  ? 'reviewEvidence.videoMissing'
                  : 'reviewEvidence.video',
                { time: videoOffset(video.t) },
              )}
            </span>
          )}
        </div>
      )}
      <div className="ic-ev">
        <div className="ie-head">
          <strong>
            {t('reviewEvidence.title')} <span className="mono">{selected.length}</span>
          </strong>
          {!readOnly && issue.inspectionReview?.photos && (
            <button
              type="button"
              data-testid="inspection-defaults"
              className="btn sm ghost"
              onClick={() => {
                promoting.current = true;
                changePictures();
              }}
            >
              {t('reviewEvidence.restore')}
            </button>
          )}
        </div>
        {lead ? (
          <>
            {picture(lead, 0)}
            <span className="ie-lead">
              {t(fallback ? 'reviewEvidence.fallback' : 'reviewEvidence.lead')}
              {lead.item?.takenAt && ' · ' + captureTime(lead.item.takenAt)}
            </span>
            {rest.length > 0 && (
              <div className="ic-strip">{rest.map((p, i) => picture(p, i + 1))}</div>
            )}
            {full && !readOnly && (
              <span className="ie-warning" role="status">
                {t('reviewEvidence.limit')}
              </span>
            )}
            {files.missingPhotos.has(issue.id) && (
              <span className="ie-warning" role="status">
                {t('reviewEvidence.missingFile')}
              </span>
            )}
          </>
        ) : (
          <span className="faint small">{t('reviewEvidence.noPictures')}</span>
        )}
      </div>
      {readOnly ? (
        action && (
          <div className="ie-field">
            <span>{t('reviewEvidence.action')}</span>
            <span className="ic-note">{action}</span>
          </div>
        )
      ) : (
        <Action
          key={JSON.stringify([projectId, issue.id, action])}
          issue={issue}
          projectId={projectId}
        />
      )}
      <Measurement
        projectId={projectId}
        manifest={manifest}
        issue={issue}
        readOnly={readOnly}
        selected={selected}
        missingUrls={files.missingUrls}
      />
      <FindingMeasure issue={issue} readOnly={readOnly} />
    </section>
  );
}
