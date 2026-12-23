import { issueEditor } from '@aio/annotate';
import {
  canVerifyException,
  inspectionSubject,
  reviewExceptions,
  type InspectionException,
} from '@aio/project/export';
import type { InspectionReviewDecision, InspectionReviewKind, Issue } from '@aio/schema';
import { formatDate, useT } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useState } from 'react';
import { locationLine } from '../flyability/locationCheck';
import { useInspectionAvailability } from './availability';
import { inspectionProject, useReviewFilter } from './queue';
import './review.css';

function DecisionForm({
  issue,
  entry,
  readOnly,
}: {
  issue: Issue;
  entry: InspectionException;
  readOnly: boolean;
}) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const { kind, subject, decision } = entry;
  const prior = decision ?? issue.inspectionReview?.decisions?.find((d) => d.kind === kind);
  const save = (outcome: InspectionReviewDecision['outcome'] | null) => {
    if (
      readOnly ||
      (outcome && !reason.trim()) ||
      (outcome === 'verified' && !canVerifyException(kind))
    )
      return;
    // A neighbouring editor may just have flushed a change on blur. Preserve its fields.
    const live = workspace.getState().issues.find((i) => i.id === issue.id);
    if (!live || inspectionSubject(live, kind) !== subject) {
      setError(t('reviewQueue.earlier'));
      return;
    }
    const decisions = (live.inspectionReview?.decisions ?? []).filter((d) => d.kind !== kind);
    if (outcome)
      decisions.push({
        kind,
        outcome,
        subject,
        reason: reason.trim(),
        at: new Date().toISOString(),
      });
    const result = issueEditor.update(issue.id, {
      inspectionReview: { ...live.inspectionReview, decisions },
    });
    if (!result.ok) setError(result.error);
    else {
      setReason('');
      setError('');
    }
  };
  return (
    <>
      {prior && (
        <div className="rq-reason" role="status">
          {!decision && <p>{t('reviewQueue.earlier')}</p>}
          <strong>{t(`reviewQueue.${prior.outcome}`)}</strong> ·{' '}
          <time dateTime={prior.at}>{formatDate(prior.at)}</time>
          <p>{prior.reason}</p>
        </div>
      )}
      {!readOnly &&
        (decision ? (
          <div className="rq-line">
            <button
              type="button"
              className="btn sm"
              data-testid="review-reopen"
              onClick={() => {
                save(null);
              }}
            >
              {t('reviewQueue.reopen')}
            </button>
          </div>
        ) : (
          <>
            <p className="muted">{t(`reviewQueue.hint.${kind}`)}</p>
            <label>
              {t('reviewQueue.reason')}
              <textarea
                className="input"
                rows={2}
                required
                maxLength={1000}
                data-testid="review-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                }}
              />
            </label>
            <div className="rq-line">
              <button
                type="button"
                className="btn sm"
                data-testid="review-defer"
                disabled={!reason.trim()}
                onClick={() => {
                  save('deferred');
                }}
              >
                {t('reviewQueue.defer')}
              </button>
              {canVerifyException(kind) && (
                <button
                  type="button"
                  className="btn sm"
                  data-testid="review-verify"
                  disabled={!reason.trim()}
                  onClick={() => {
                    save('verified');
                  }}
                >
                  {t('reviewQueue.verify')}
                </button>
              )}
            </div>
            <p className="muted">{t('reviewQueue.note')}</p>
          </>
        ))}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function ReviewDecision({ issue, readOnly }: { issue: Issue; readOnly: boolean }) {
  const t = useT();
  const files = useInspectionAvailability();
  const filter = useReviewFilter();
  const manifest = useWorkspace((s) => s.project?.manifest);
  const [choice, setChoice] = useState<{
    issue: string;
    kind: InspectionReviewKind;
    filter: typeof filter;
  } | null>(null);
  if (!manifest || !inspectionProject(manifest, [issue])) return null;
  const entries = reviewExceptions(issue, files, locationLine);
  if (readOnly) {
    const recorded = entries.flatMap(({ kind, decision }) =>
      decision && !(files.checking && (kind === 'missing-photo' || kind === 'video'))
        ? [decision]
        : [],
    );
    if (!recorded.length) return null;
    return (
      <section
        className="rq-decision"
        aria-label={t('reviewQueue.review')}
        data-testid="review-decision"
      >
        <h3>{t('reviewQueue.review')}</h3>
        {recorded.map((d) => (
          <div key={d.kind} className="rq-reason">
            <strong>
              {t(`reviewQueue.${d.kind}`)} · {t(`reviewQueue.${d.outcome}`)}
            </strong>{' '}
            <time dateTime={d.at}>{formatDate(d.at)}</time>
            <p>{d.reason}</p>
          </div>
        ))}
      </section>
    );
  }
  const kind = choice?.issue === issue.id && choice.filter === filter ? choice.kind : filter?.kind;
  const entry =
    entries.find((e) => e.kind === kind) ??
    entries.find((e) => (e.decision?.outcome ?? 'open') === (filter?.state ?? 'open')) ??
    entries[0];
  if (!entry) return null;
  return (
    <section
      aria-label={t('reviewQueue.review')}
      data-testid="review-decision"
      className="rq-decision"
    >
      <h3>{t('reviewQueue.review')}</h3>
      <label className="rq-line">
        {t('reviewQueue.check')}
        <select
          className="input"
          data-testid="review-kind"
          value={entry.kind}
          onChange={(e) => {
            setChoice({ issue: issue.id, kind: e.target.value as InspectionReviewKind, filter });
          }}
        >
          {entries.map((e) => (
            <option key={e.kind} value={e.kind}>
              {t(`reviewQueue.${e.kind}`)} · {t(`reviewQueue.${e.decision?.outcome ?? 'open'}`)}
            </option>
          ))}
        </select>
      </label>
      {files.checking && (entry.kind === 'missing-photo' || entry.kind === 'video') ? (
        <p role="status">{t('reviewQueue.checking')}</p>
      ) : (
        <DecisionForm key={entry.subject} issue={issue} entry={entry} readOnly={readOnly} />
      )}
    </section>
  );
}
