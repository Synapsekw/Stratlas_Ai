import { issueEditor } from '@aio/annotate';
import {
  defectMarks,
  hasDefectMark,
  describesDefect,
  type InspectionKind,
  type Issue,
  type SeverityModel,
} from '@aio/schema';
import { useT } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { useState } from 'react';
import { openPhoto, leaveQueue } from '../inspect/inspectUi';
import { shell } from '../shell';
import './review.css';

/** Editing the classification never duplicates the POI or detaches its evidence. */
export function Classification({
  issue,
  kind,
  model,
  readOnly,
}: {
  issue: Issue;
  kind: InspectionKind;
  model: SeverityModel | undefined;
  readOnly: boolean;
}) {
  const t = useT();
  const [draft, setDraft] = useState<{
    description: string;
    severity: string;
    revision: string;
  } | null>(null);
  const [error, setError] = useState('');
  const level = model?.levels.find((l) => String(l.value) === draft?.severity);
  const marks = defectMarks(issue);
  const canConfirm = hasDefectMark(issue);
  const photo = marks[0] ?? issue.sightings.find((s) => s.on === 'image');
  function showPhoto() {
    if (!photo) return;
    leaveQueue();
    openPhoto({ layerId: photo.layer, photoId: photo.photo });
    workspace.getState().select({ kind: 'issue', id: issue.id });
    shell.getState().go('inspect');
  }
  function save(classification: InspectionKind) {
    const live = workspace.getState().issues.find((i) => i.id === issue.id);
    if (readOnly || live?.updatedAt !== (draft?.revision ?? issue.updatedAt)) {
      setError(t('inspection.changed'));
      return;
    }
    const confirming = classification === 'confirmed';
    if (
      confirming &&
      (!hasDefectMark(live) || !draft || !level || !describesDefect(draft.description))
    )
      return;
    const result = issueEditor.update(live.id, {
      ...(confirming && draft && level
        ? { title: draft.description.trim(), severity: level.value }
        : {}),
      inspectionReview: {
        ...live.inspectionReview,
        classification,
        ...(confirming ? { confirmationSource: 'quadrion' as const } : {}),
      },
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError('');
    setDraft(null);
  }
  return (
    <section
      className="rq-decision"
      data-testid="inspection-classification"
      aria-label={t('inspection.records')}
    >
      <span className="muted">{t(`inspection.${kind}Help`)}</span>
      {kind === 'confirmed' && (
        <strong data-testid="confirmed-source">
          {t(
            issue.inspectionReview?.confirmationSource === 'inspector'
              ? 'inspection.byInspector'
              : 'inspection.byQuadrion',
          )}
        </strong>
      )}
      {marks.length > 0 && (
        <button type="button" className="btn sm" data-testid="show-marks" onClick={showPhoto}>
          {t('inspection.showMarks', { count: marks.length })}
        </button>
      )}
      {!readOnly && kind === 'observation' && !canConfirm && (
        <span>
          {photo ? t('inspection.needsMark', { code: issue.code }) : t('inspection.missingPhoto')}
        </span>
      )}
      {!readOnly &&
        (draft ? (
          <>
            <label>
              {t('inspection.describe')}
              <input
                className="input"
                data-testid="defect-description"
                value={draft.description}
                onChange={(e) => {
                  setDraft({ ...draft, description: e.target.value });
                }}
              />
            </label>
            <label>
              {t('inspection.rate')}
              <select
                className="input"
                data-testid="defect-severity"
                value={draft.severity}
                onChange={(e) => {
                  setDraft({ ...draft, severity: e.target.value });
                }}
              >
                <option value="">{t('inspection.rate')}</option>
                {model?.levels.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="rq-line">
              <button
                type="button"
                className="btn sm primary"
                data-testid="save-confirmed"
                disabled={!canConfirm || !describesDefect(draft.description) || !level}
                onClick={() => {
                  save('confirmed');
                }}
              >
                {t('inspection.save')}
              </button>
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => {
                  setError('');
                  setDraft(null);
                }}
              >
                {t('inspection.cancel')}
              </button>
            </div>
          </>
        ) : (
          <div className="rq-line">
            {kind === 'observation' ? (
              <>
                {canConfirm ? (
                  <button
                    type="button"
                    className="btn sm primary"
                    data-testid="confirm-finding"
                    onClick={() => {
                      setDraft({
                        description: describesDefect(issue.title) ? issue.title : '',
                        severity: issue.severity === 'uncertain' ? '' : String(issue.severity),
                        revision: issue.updatedAt,
                      });
                    }}
                  >
                    {t('inspection.confirm')}
                  </button>
                ) : (
                  photo && (
                    <button
                      type="button"
                      className="btn sm primary"
                      data-testid="mark-defect"
                      onClick={showPhoto}
                    >
                      {t('inspection.mark')}
                    </button>
                  )
                )}
                {issue.sightings.some((s) => s.on === 'image') && (
                  <button
                    type="button"
                    className="btn sm"
                    data-testid="keep-reference"
                    onClick={() => {
                      save('reference');
                    }}
                  >
                    {t('inspection.keepPhoto')}
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className="btn sm"
                data-testid="reopen-observation"
                onClick={() => {
                  save('observation');
                }}
              >
                {t('inspection.reopen')}
              </button>
            )}
          </div>
        ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
