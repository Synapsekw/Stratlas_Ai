import {
  DEFAULT_SPACE_ID,
  inspectionScope,
  InspectionReviewKind,
  type Issue,
  type Space,
} from '@aio/schema';
import { Icon, Tip, useT } from '@aio/ui';
import { useMemo, useState } from 'react';
import { useWorkspace } from '@aio/workspace';
import { shell } from '../shell';
import { useActiveSpace } from '../spaces/activeSpace';
import {
  filterReview,
  matching,
  showRoom,
  useReviewSession,
  useReviewIndex,
  type ReviewIndex,
  type ReviewRows,
  type ReviewState,
} from './queue';
import './review.css';

function Counts({
  rows,
  index,
  selected,
  choose,
}: {
  rows: ReviewRows;
  index: ReviewIndex;
  selected?: InspectionReviewKind | null;
  choose: (kind: InspectionReviewKind) => void;
}) {
  const t = useT();
  return (
    <>
      <div className="rq-counts">
        {InspectionReviewKind.options.map((kind) => {
          const count = matching(rows, kind).length;
          const label = t(`reviewQueue.${kind}`);
          const pending = index.checking && (kind === 'missing-photo' || kind === 'video');
          return (
            <button
              key={kind}
              type="button"
              data-testid={`review-count-${kind}`}
              aria-pressed={selected === undefined ? undefined : selected === kind}
              aria-label={
                pending
                  ? label + ', ' + t('reviewQueue.checking')
                  : t('reviewQueue.count', { label, number: count })
              }
              disabled={pending || (count === 0 && selected !== kind)}
              onClick={() => {
                choose(kind);
              }}
            >
              <span>{label}</span> <b className="mono">{pending ? '…' : count}</b>
            </button>
          );
        })}
      </div>
      {index.checking && (
        <span className="muted" role="status">
          {t('reviewQueue.checking')}
        </span>
      )}
    </>
  );
}

function Recheck({ index }: { index: ReviewIndex }) {
  const t = useT();
  return (
    <Tip content={t('reviewQueue.recheck')} repeatsName>
      <button
        type="button"
        className="btn sm icon ghost"
        data-testid="review-recheck"
        aria-label={t('reviewQueue.recheck')}
        disabled={index.checking}
        onClick={index.refresh}
      >
        <Icon name="refresh" size={14} />
      </button>
    </Tip>
  );
}

/** The project report scope is independent of the register's search and filters. */
export function ReportReview({
  issues,
  scope,
  acrossSpaces,
  chooseScope,
}: {
  issues: readonly Issue[];
  scope: string;
  acrossSpaces: boolean;
  chooseScope?: () => void;
}) {
  const t = useT();
  const { spaceId } = useActiveSpace();
  const m = useWorkspace((s) => s.project?.manifest);
  const counts = m ? inspectionScope(m, issues).review : undefined;
  const index = useReviewIndex(issues, 'open');
  const { rows } = index;
  if (!rows) return null;
  return (
    <section className="rq-panel" aria-label={t('reviewQueue.report')} data-testid="report-review">
      <div className="rq-line">
        <h2>{t('reviewQueue.report')}</h2>
        <Recheck index={index} />
      </div>
      <div className="rq-line">
        <span className="muted" aria-live="polite">
          {[scope, counts && t('inspection.counts', { ...counts })].filter(Boolean).join(' · ')}
        </span>
        {chooseScope && (
          <button type="button" className="btn sm ghost" onClick={chooseScope}>
            {t('fly.report.chooseScope')}
          </button>
        )}
      </div>
      <Counts
        rows={rows}
        index={index}
        choose={(kind) => {
          const matches = matching(rows, kind);
          const destination = matches.some((r) => r.space === spaceId)
            ? spaceId
            : matches[0]?.space;
          if (destination && acrossSpaces && !showRoom(destination)) return;
          filterReview({ kind, state: 'open', acrossSpaces }, true);
          shell.getState().go('issues');
        }}
      />
    </section>
  );
}

export function useIssueReview(
  issues: readonly Issue[],
  spaceId: string,
  spaces: readonly Space[],
) {
  const t = useT();
  const session = useReviewSession();
  const filter = session?.filter;
  const state = filter?.state ?? 'open';
  const kind = filter?.kind ?? null;
  const index = useReviewIndex(issues, state);
  const { rows } = index;
  const current = useMemo(
    () => (spaces.length > 1 ? rows?.filter((r) => r.space === spaceId) : rows),
    [rows, spaceId, spaces.length],
  );
  const [selection, setSelection] = useState({ room: spaceId, kind: 'all' });
  const selected = selection.room === spaceId && !filter ? selection.kind : 'all';
  const matches = useMemo(
    () =>
      current && filter
        ? new Set(matching(current, kind).map((r) => r.id))
        : current && selected !== 'all'
          ? new Set(current.filter((r) => r.classification === selected).map((r) => r.id))
          : null,
    [filter, current, kind, selected],
  );
  if (!current || !rows) return { panel: null, matches: null };
  const acrossSpaces = Boolean(filter?.acrossSpaces && spaces.length > 1);
  const all = acrossSpaces ? matching(rows, kind) : [];
  const panel = (
    <section className="rq-panel" data-testid="review-queue" aria-label={t('reviewQueue.title')}>
      <div className="rq-line">
        <h2>{t('reviewQueue.title')}</h2>
        {current.some((r) => r.classification) && (
          <select
            className="input"
            data-testid="record-filter"
            aria-label={t('inspection.records')}
            value={selected}
            onChange={(e) => {
              filterReview(null);
              setSelection({ room: spaceId, kind: e.target.value });
            }}
          >
            <option value="all">
              {t('inspection.records')} ({current.length})
            </option>
            {(['observation', 'reference', 'confirmed'] as const).map((k) => (
              <option key={k} value={k}>
                {t(
                  k === 'confirmed'
                    ? 'inspection.findings'
                    : k === 'reference'
                      ? 'inspection.references'
                      : 'inspection.observations',
                )}{' '}
                ({current.filter((r) => r.classification === k).length})
              </option>
            ))}
          </select>
        )}
        <select
          className="input"
          aria-label={t('reviewQueue.status')}
          data-testid="review-state"
          value={filter ? state : 'all'}
          onChange={(e) => {
            const next = e.target.value as ReviewState | 'all';
            filterReview(next === 'all' ? null : { kind, state: next, acrossSpaces });
          }}
        >
          <option value="all">{t('reviewQueue.all')}</option>
          {(['open', 'deferred', 'verified'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`reviewQueue.${s}`)}
            </option>
          ))}
        </select>
        <Recheck index={index} />
        {filter && (
          <button
            type="button"
            className="btn sm ghost"
            data-testid="review-clear"
            onClick={() => {
              filterReview(null);
            }}
          >
            {t('reviewQueue.clear')}
          </button>
        )}
      </div>
      {acrossSpaces && (
        <div className="rq-line">
          <span className="muted" aria-live="polite">
            {t('reviewQueue.total', { count: all.length })}
          </span>
          <select
            className="input"
            aria-label={t('reviewQueue.room')}
            data-testid="review-room"
            value={spaceId}
            onChange={(e) => {
              showRoom(e.target.value);
            }}
          >
            {spaces.map((space) => (
              <option key={space.id} value={space.id}>
                {t('reviewQueue.roomCount', {
                  name: space.id === DEFAULT_SPACE_ID ? t('fly.space.main') : space.name,
                  number: all.filter((r) => r.space === space.id).length,
                })}
              </option>
            ))}
          </select>
        </div>
      )}
      <Counts
        rows={current}
        index={index}
        selected={kind}
        choose={(next) => {
          if (next !== kind) filterReview({ kind: next, state, acrossSpaces });
          else filterReview(state === 'open' ? null : { kind: null, state, acrossSpaces });
        }}
      />
    </section>
  );
  const nextRoom =
    acrossSpaces && !matches?.size
      ? spaces.find((s) => s.id !== spaceId && all.some((r) => r.space === s.id))
      : undefined;
  const pending = index.checking && (!kind || kind === 'missing-photo' || kind === 'video');
  return {
    panel,
    matches,
    positionScope: session?.previous,
    nextRoom: pending ? undefined : nextRoom,
    emptyMessage: filter
      ? t(pending ? 'reviewQueue.checking' : 'reviewQueue.noMatches')
      : undefined,
  };
}
