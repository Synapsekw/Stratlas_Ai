import { issueEditor } from '@aio/annotate';
import { describesDefect, type InspectionKind, type Issue, type SeverityModel } from '@aio/schema';
import { useT } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { useState } from 'react';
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
  function save(classification: InspectionKind) {
    const live = workspace.getState().issues.find((i) => i.id === issue.id);
    if (readOnly || live?.updatedAt !== (draft?.revision ?? issue.updatedAt)) {
      setError(t('inspection.changed'));
      return;
    }
    const confirming = classification === 'confirmed';
    if (confirming && (!draft || !level || !describesDefect(draft.description))) return;
    const result = issueEditor.update(live.id, {
      ...(confirming && draft && level
        ? { title: draft.description.trim(), severity: level.value }
        : {}),
      inspectionReview: { ...live.inspectionReview, classification },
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
                disabled={!describesDefect(draft.description) || !level}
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
