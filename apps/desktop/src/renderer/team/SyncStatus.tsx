import { Button, t, useT } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useEffect, useState } from 'react';
import { bridge, useShell } from '../shell';
import { ExchangeExportDialog, ExchangeImportDialog } from './Exchange';
import { TeamDialog } from './Share';
import { agoMinutes, teamUi, useTeamUi } from './store';
import './team.css';

/** Ask main for the open project's sharing status. */
export async function refreshTeamStatus(projectId: string): Promise<void> {
  const r = await bridge.call('team:status', { projectId });
  if (workspace.getState().project?.id !== projectId) return;
  teamUi.getState().setStatus(r.ok && r.value.ok ? r.value.status : null);
}

/** Sync the open project through its shared folder now. */
export async function syncNow(
  projectId: string,
): Promise<{ pulled: number; pushed: number } | null> {
  const ui = teamUi.getState();
  ui.setSyncing(true, null);
  const r = await bridge.call('sync:now', { projectId });
  const error = !r.ok ? r.error : !r.value.ok ? r.value.error : null;
  teamUi.getState().setSyncing(false, error);
  await refreshTeamStatus(projectId);
  return r.ok && r.value.ok ? { pulled: r.value.pulled, pushed: r.value.pushed } : null;
}

/**
 * What a folder project's sharing runs in the background, wherever its chip is shown or not: the
 * status refresh, the auto-sync after saves and the Team and exchange dialogs. App.tsx mounts it
 * once; the chip (SyncStatus) sits in the right sidebar's header or a page header.
 */
export function SyncHost() {
  const project = useWorkspace((s) => s.project);
  const issues = useWorkspace((s) => s.issues);
  const pkg = useShell((s) => s.pkg);
  const team = useShell((s) => s.settings.team);
  const status = useTeamUi((s) => s.status);
  const dialog = useTeamUi((s) => s.dialog);
  const projectId = pkg ? null : (project?.id ?? null);
  const root = project?.root ?? null;

  useEffect(() => {
    teamUi.getState().setStatus(null);
    teamUi.getState().setSyncing(false, null);
    if (projectId) void refreshTeamStatus(projectId);
  }, [projectId]);

  // a status refresh now and then
  useEffect(() => {
    const id = setInterval(() => {
      if (projectId) void refreshTeamStatus(projectId);
    }, 30_000);
    return () => {
      clearInterval(id);
    };
  }, [projectId]);

  // a sync ended: refresh the chip (records reload on journal:changed, team/reload.ts)
  useEffect(() => {
    if (!projectId || !root) return;
    return window.aio.on('sync:progress', (e) => {
      if (e.projectId !== projectId) return;
      if (e.phase === 'done' || e.phase === 'offline') void refreshTeamStatus(projectId);
    });
  }, [projectId, root]);

  // auto-sync: 10 s after the last saved change, when the person turned it on
  const autoHub = (status?.mode === 'hub' || status?.mode === 'server') && team?.autoSync === true;
  useEffect(() => {
    if (!autoHub || !projectId) return;
    const id = setTimeout(() => void syncNow(projectId), 10_000);
    return () => {
      clearTimeout(id);
    };
  }, [issues, autoHub, projectId]);

  if (!projectId) return null;
  return (
    <>
      {dialog === 'team' && <TeamDialog projectId={projectId} />}
      {dialog === 'export' && <ExchangeExportDialog projectId={projectId} />}
      {dialog === 'import' && <ExchangeImportDialog projectId={projectId} />}
    </>
  );
}

/**
 * The chip of a folder project: Share when the project is private, else how it syncs (exchange
 * files, or a shared folder with its last sync, things to send and conflicts). It opens the Team
 * dialog (SyncHost).
 */
export function SyncStatus() {
  useT();
  const project = useWorkspace((s) => s.project);
  const pkg = useShell((s) => s.pkg);
  const status = useTeamUi((s) => s.status);
  const syncing = useTeamUi((s) => s.syncing);
  const syncError = useTeamUi((s) => s.syncError);
  const [now, setNow] = useState(() => Date.now());
  const projectId = pkg ? null : (project?.id ?? null);

  // the minutes since the last sync
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => {
      clearInterval(id);
    };
  }, []);

  if (!projectId) return null;
  const mode = status?.mode ?? 'off';
  const synced = mode === 'hub' || mode === 'server';
  const offline = synced && (status?.reachable === false || syncError !== null);
  const ago = agoMinutes(status?.lastSync, now);
  const normalLabel =
    mode === 'off'
      ? t('team.chip.share')
      : mode === 'exchange'
        ? t('team.chip.exchange')
        : syncing
          ? t('team.chip.syncing')
          : offline
            ? t('team.chip.offline')
            : ago === null
              ? t('team.chip.notYet')
              : ago === 0
                ? t('team.chip.justNow')
                : t('team.chip.syncedAgo', { count: ago });
  const problems = !!status?.mergeProblems?.length;
  const history = status?.historyOnly?.length ?? 0;
  const showResult = mode !== 'off' && !syncing && !offline;
  const label =
    showResult && problems
      ? t('team.chip.notApplied')
      : showResult && history
        ? t('team.chip.historyOnly', { count: history })
        : normalLabel;
  const tip =
    mode === 'off'
      ? t('team.chip.shareTip')
      : mode === 'exchange'
        ? t('team.chip.exchangeTip')
        : offline
          ? (syncError ?? t('team.chip.offlineTip'))
          : t('team.chip.hubTip');
  const state =
    mode === 'off'
      ? 'off'
      : syncing
        ? 'syncing'
        : offline
          ? 'offline'
          : problems
            ? 'warning'
            : 'ok';

  return (
    <Button
      variant="quiet"
      className={`team-chip ${state}`}
      icon={
        mode === 'off'
          ? 'link'
          : offline
            ? 'offline'
            : showResult && problems
              ? 'warn'
              : synced
                ? 'refresh'
                : 'send'
      }
      tip={showResult && (problems || history) ? t('team.chip.mergeTip') : tip}
      data-testid="sync-chip"
      data-mode={mode}
      data-state={state}
      onClick={() => {
        teamUi.getState().open('team');
      }}
    >
      <span>{label}</span>
      {status && status.pending > 0 && (
        <span className="team-badge" data-testid="sync-pending">
          {t('team.chip.pending', { count: status.pending })}
        </span>
      )}
      {status && status.conflicts > 0 && (
        <span className="team-badge warn" data-testid="sync-conflicts">
          {t('team.chip.conflicts', { count: status.conflicts })}
        </span>
      )}
      {status?.online && status.online.length > 0 && (
        <span
          className="team-badge"
          data-testid="sync-online"
          title={status.online.map((p) => p.name).join(', ')}
        >
          {status.online.map((p) => p.initials).join(' ')}
        </span>
      )}
    </Button>
  );
}
