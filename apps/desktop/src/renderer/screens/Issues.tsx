import { focusIssue, IssueRegister, type RegisterContext } from '@aio/annotate';
import { DEFAULT_SPACE_ID, type Issue, type Space } from '@aio/schema';
import { Icon, ResizableSplit, useT } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useCallback, useMemo, useState } from 'react';
import { ExportMenu } from '../exports/ExportMenu';
import { FocusZone } from '../FocusZone';
import { useIssueReview } from '../inspectionReview/ReviewQueue';
import { clearRegisterFilters, showRoom } from '../inspectionReview/queue';
import { IssueCard } from '../issueCard/IssueCard';
import { NoProject } from './NoProject';
import { PageHeader } from '../shell/PageHeader';
import { useActiveSpace } from '../spaces/activeSpace';
import { inSpace } from '../spaces/spaceModel';

interface RegisterList extends RegisterContext {
  ids: readonly string[];
}

/** The card stays out of a filtered or folded list. Offer an explicit next step without
 * changing the person's selection while they type or check another room. */
function ReviewStart({
  list,
  selected,
  next,
  nextRoom,
  emptyQueue,
  inQueue,
}: {
  list: RegisterList;
  selected: Issue | undefined;
  next: Issue | undefined;
  nextRoom: Space | undefined;
  emptyQueue: boolean;
  inQueue: boolean;
}) {
  const t = useT();
  const expand = list.selectedCollapsed || (!next && list.matched > 0);
  const reset = !emptyQueue && (!next || (selected && inQueue)) && !expand;
  const message = emptyQueue
    ? t(nextRoom ? 'reviewQueue.otherRoom' : 'reviewQueue.changeReview')
    : selected
      ? t(list.selectedCollapsed ? 'reviewQueue.folded' : 'reviewQueue.outside', {
          code: selected.code,
        })
      : expand
        ? t('reviewQueue.foldedAll')
        : !next
          ? t('reviewQueue.filteredAll')
          : t('reviewQueue.visible', { count: list.ids.length });
  return (
    <div className="side-empty rq-start">
      <Icon name="issues" size={20} />
      <p aria-live="polite">{message}</p>
      {next && (
        <button
          type="button"
          className="btn sm primary"
          data-testid="review-next"
          onClick={() => {
            focusIssue(next);
            list.focus();
          }}
        >
          {t('reviewQueue.next', { code: next.code })}
        </button>
      )}
      {nextRoom && (
        <button
          type="button"
          className="btn sm"
          data-testid="review-next-room"
          onClick={() => {
            showRoom(nextRoom.id);
          }}
        >
          {t('reviewQueue.nextRoom', {
            name: nextRoom.id === DEFAULT_SPACE_ID ? t('fly.space.main') : nextRoom.name,
          })}
        </button>
      )}
      {(expand || reset) && (
        <button
          type="button"
          className="btn sm"
          data-testid={expand ? 'review-expand' : 'review-reset-list'}
          onClick={() => {
            if (expand) list.expand();
            else clearRegisterFilters();
            list.focus();
          }}
        >
          {t(
            list.selectedCollapsed
              ? 'reviewQueue.reveal'
              : expand
                ? 'reviewQueue.expand'
                : 'reviewQueue.clearList',
          )}
        </button>
      )}
    </div>
  );
}

/** The issue list and the card of the picked issue, on the `issues.card` split (420 px card). */
export function IssuesScreen() {
  const t = useT();
  const hasProject = useWorkspace((s) => s.project !== null);
  const manifest = useWorkspace((s) => s.project?.manifest);
  const { spaceId, spaces } = useActiveSpace();
  const issues = useWorkspace((s) => s.issues);
  const { panel, matches, positionScope, nextRoom, emptyMessage } = useIssueReview(
    issues,
    spaceId,
    spaces,
  );
  // the register lists the active space's issues; with one space nothing is filtered
  const within = useMemo(
    () => (manifest && spaces.length > 1 ? inSpace(manifest, spaceId) : () => true),
    [manifest, spaceId, spaces.length],
  );
  const issueFilter = useCallback(
    (issue: Issue) => within(issue) && (!matches || matches.has(issue.id)),
    [within, matches],
  );
  const issueId = useWorkspace((s) => (s.selection?.kind === 'issue' ? s.selection.id : null));
  const openSeq = useWorkspace((s) => s.openSeq);
  const [list, setList] = useState<RegisterList>();
  const onOrderChange = useCallback((ids: readonly string[], context: RegisterContext) => {
    setList({ ...context, ids });
  }, []);
  const order = list?.ids ?? [];
  const showCard = issueId && order.includes(issueId);
  const selected =
    !showCard && issueId ? issues.find((i) => i.id === issueId && within(i)) : undefined;
  const nextId = list?.nextId;
  const next = !showCard && nextId ? issues.find((i) => i.id === nextId && within(i)) : undefined;
  if (!hasProject)
    return (
      <>
        <PageHeader heading="nav.issues" />
        <NoProject view="Issues" />
      </>
    );
  const page = (
    <FocusZone kind="issues" className="screen issues-screen" aria-label="Issues">
      <h1 className="sr-only">{t('nav.issues')}</h1>
      <ResizableSplit
        id="issues.card"
        className="iss-split"
        orientation="horizontal"
        sized="end"
        unit="px"
        defaultSize={420}
        min={320}
        max="60%"
        otherMin={280}
        minShare={0.55}
        label={t('split.issues')}
        start={
          <div className="iss-main">
            {panel}
            {/* one header row: the register's title, count, save state, undo and redo, and Export */}
            <IssueRegister
              key={`${openSeq}:${spaceId}:${positionScope ? 'report' : 'register'}`}
              rememberFor={spaceId}
              positionScope={positionScope}
              emptyMessage={emptyMessage}
              className="fill-col"
              heading={t('issues.register')}
              headingLevel={2}
              actions={<ExportMenu />}
              issueFilter={issueFilter}
              onOrderChange={onOrderChange}
            />
          </div>
        }
        end={
          <aside className="iss-side" aria-label={t('card.title')}>
            {showCard ? (
              <IssueCard issueId={issueId} place="issues" order={order} className="fill-col" />
            ) : panel && list && (matches || issues.some(within)) ? (
              <ReviewStart
                list={list}
                selected={selected}
                next={next}
                nextRoom={nextRoom}
                emptyQueue={matches?.size === 0}
                inQueue={!matches || !!(selected && matches.has(selected.id))}
              />
            ) : (
              <div className="side-empty">
                <Icon name="issues" size={20} />
                <p>{t('card.empty')}</p>
              </div>
            )}
          </aside>
        }
      />
    </FocusZone>
  );
  return (
    <>
      <PageHeader heading="nav.issues" />
      {page}
    </>
  );
}
