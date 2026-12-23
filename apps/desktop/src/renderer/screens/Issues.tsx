import { IssueRegister } from '@aio/annotate';
import { Icon, ResizableSplit, useT } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useMemo, useState } from 'react';
import { ExportMenu } from '../exports/ExportMenu';
import { FocusZone } from '../FocusZone';
import { useIssueReview } from '../inspectionReview/ReviewQueue';
import { IssueCard } from '../issueCard/IssueCard';
import { NoProject } from './NoProject';
import { PageHeader } from '../shell/PageHeader';
import { useActiveSpace } from '../spaces/activeSpace';
import { inSpace } from '../spaces/spaceModel';

/** The issue list and the card of the picked issue, on the `issues.card` split (420 px card). */
export function IssuesScreen() {
  const t = useT();
  const hasProject = useWorkspace((s) => s.project !== null);
  const manifest = useWorkspace((s) => s.project?.manifest);
  const { spaceId, spaces } = useActiveSpace();
  const issues = useWorkspace((s) => s.issues);
  const { panel, matches } = useIssueReview(issues, spaceId, spaces);
  // the register lists the active space's issues; with one space nothing is filtered
  const issueFilter = useMemo(() => {
    const within = manifest && spaces.length > 1 ? inSpace(manifest, spaceId) : () => true;
    return (issue: (typeof issues)[number]) => within(issue) && (!matches || matches.has(issue.id));
  }, [manifest, spaceId, spaces.length, matches]);
  const issueId = useWorkspace((s) => (s.selection?.kind === 'issue' ? s.selection.id : null));
  const openSeq = useWorkspace((s) => s.openSeq);
  const [order, setOrder] = useState<readonly string[]>([]);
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
              key={`${openSeq}:${spaceId}`}
              className="fill-col"
              heading={t('issues.register')}
              headingLevel={2}
              actions={<ExportMenu />}
              issueFilter={issueFilter}
              onOrderChange={setOrder}
            />
          </div>
        }
        end={
          <aside className="iss-side" aria-label={t('card.title')}>
            {issueId && order.includes(issueId) ? (
              <IssueCard issueId={issueId} place="issues" order={order} className="fill-col" />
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
