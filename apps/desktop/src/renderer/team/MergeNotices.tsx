import { Icon, t } from '@aio/ui';
import { useTeamUi } from './store';

/** Persistent explanations for received edits, both after an import and in the Team dialog. */
export function MergeNotices() {
  const status = useTeamUi((s) => s.status);
  const problems = status?.mergeProblems ?? [];
  const history = status?.historyOnly ?? [];
  return (
    <>
      {problems.length > 0 && (
        <section className="notice team-merge" role="status">
          <Icon name="warn" size={14} />
          <div>
            <b>{t('team.status.notApplied')}</b>
            <ul>
              {problems.map((message, i) => (
                <li key={i}>{message}</li>
              ))}
            </ul>
            {t(status?.mode === 'exchange' ? 'team.status.retryImport' : 'team.status.retrySync')}
          </div>
        </section>
      )}
      {history.length > 0 && (
        <section className="notice team-merge">
          <Icon name="clock" size={14} />
          <div>
            <b>{t('team.status.historyOnly', { count: history.length })}</b>
            <ul>
              {history.map((ref) => (
                <li key={JSON.stringify(ref)}>{ref.in ? `${ref.in} / ${ref.id}` : ref.id}</li>
              ))}
            </ul>
            {t('team.status.manifestHelp')}
          </div>
        </section>
      )}
    </>
  );
}
