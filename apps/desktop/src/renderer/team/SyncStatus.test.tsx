// @vitest-environment jsdom
import { ProjectManifest, type TeamStatus } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamDialog } from './Share';
import { SyncStatus } from './SyncStatus';
import { teamUi } from './store';

vi.mock('./Members', () => ({ Members: () => null }));
vi.mock('./TeamConflicts', () => ({ TeamConflicts: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status: TeamStatus = {
  mode: 'hub',
  lastSync: '2026-12-01T11:00:00Z',
  pending: 2,
  conflicts: 1,
  quarantined: 0,
  unread: 0,
  mergeProblems: ['detections/second.json is missing.'],
  historyOnly: [{ rec: 'manifest', id: 'dem', in: 'layers' }],
};
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  const manifest = ProjectManifest.parse({
    schema: 'aio.project/1',
    id: 'demo',
    name: 'Demo',
    crs: { epsg: 32639 },
    origin: [0, 0, 0],
    captures: [],
    layers: [],
    severityModels: [],
    classCatalogues: [],
  });
  workspace.setState({ project: { id: 'p', root: '/p', manifest } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  teamUi.getState().setStatus(status);
  act(() => {
    root.render(
      <>
        <SyncStatus />
        <TeamDialog projectId="p" />
      </>,
    );
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  teamUi.getState().setStatus(null);
  workspace.setState({ project: null });
});

const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent;

it('separates incoming problems and history from unsent edits and conflicts', () => {
  expect(text('sync-chip')).toMatch(/not applied/i);
  expect(text('team-pending')).toBe('2');
  expect(text('team-conflicts')).toBe('1');
  expect(text('team-status')).toContain('detections/second.json');
  expect(text('team-status')).toContain('dem');
  expect(text('team-status')).toMatch(/history only/i);
  act(() => {
    teamUi.getState().setStatus({ ...status, mergeProblems: [] });
  });
  expect(text('sync-chip')).toMatch(/history only/i);
  expect(text('team-status')).not.toContain('detections/second.json');
  act(() => {
    teamUi.getState().setStatus({ ...status, mergeProblems: [], historyOnly: [] });
  });
  expect(text('sync-chip')).toMatch(/synced/i);
  expect(text('team-status')).not.toMatch(/history only/i);
});
