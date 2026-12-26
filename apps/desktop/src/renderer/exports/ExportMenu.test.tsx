// @vitest-environment jsdom
/**
 * The rows of the Export menu: in a project with several spaces the issue register opens its
 * scopes (the space on screen, all spaces); a project without spaces keeps its one plain row.
 */
import { t, type MenuItem } from '@aio/ui';
import { spaceOfIssue } from '@aio/schema';
import { describe, expect, it, vi } from 'vitest';
import { sampleIssues, sampleManifest } from '../../../../../packages/project/src/export/fixtures';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { exportMenuItems } from './ExportMenu';
import { EXPORT_ACTIONS, exportUnavailable, reportScopes } from './exportModel';

const item = (rows: ReturnType<typeof exportMenuItems>, id: string): MenuItem => {
  const found = rows.find((r): r is MenuItem => r !== 'separator' && r.id === id);
  if (!found) throw new Error(`no row ${id}`);
  return found;
};
const children = (row: MenuItem) =>
  (row.children ?? []).filter((c): c is MenuItem => c !== 'separator');

describe('the Export menu of a project with spaces', () => {
  const manifest = spacesManifest();
  const issues = spacesIssues();
  const run = vi.fn<(id: string, issueIds?: string[]) => void>();
  const rows = exportMenuItems(
    EXPORT_ACTIONS,
    (id) => exportUnavailable(id, manifest, issues),
    reportScopes(manifest, issues, 'tank-b'),
    run,
  );

  it('offers the issue register for the space on screen or for all spaces', () => {
    const register = item(rows, 'report-pdf');
    expect(register.onSelect).toBeUndefined();
    expect(children(register).map((c) => [c.label, c.hint])).toEqual([
      [t('fly.report.thisSpace', { name: 'Tank B' }), t('inspection.defects', { count: 0 })],
      [t('fly.space.all'), t('inspection.defects', { count: 0 })],
    ]);
  });

  it('runs the report with the issues of the chosen scope', () => {
    const [space, all] = children(item(rows, 'report-pdf'));
    space?.onSelect?.();
    expect(run).toHaveBeenLastCalledWith('report-pdf', ['fly-2']);
    all?.onSelect?.();
    expect(run).toHaveBeenLastCalledWith('report-pdf', undefined);
  });

  it('keeps every other export one plain row, greyed with its reason where it cannot run', () => {
    const csv = item(rows, 'csv');
    expect(csv.children).toBeUndefined();
    csv.onSelect?.();
    expect(run).toHaveBeenLastCalledWith('csv');
    expect(item(rows, 'geojson').disabledReason).toBe(t('fly.local.noMapTools'));
    expect(item(rows, 'house-pdf').children).toBeUndefined();
  });
});

describe('a scope of the issue register that holds no issue', () => {
  const manifest = spacesManifest();
  // every issue lies in tank A: the register of tank B would be an empty report
  const issues = spacesIssues().filter((i) => spaceOfIssue(manifest, i) === 'tank-a');
  const run = vi.fn<(id: string, issueIds?: string[]) => void>();
  const rows = exportMenuItems(
    EXPORT_ACTIONS,
    (id) => exportUnavailable(id, manifest, issues),
    reportScopes(manifest, issues, 'tank-b'),
    run,
  );

  it('is greyed, with the reason as the text of its row', () => {
    const [space, all] = children(item(rows, 'report-pdf'));
    expect(space?.disabledReason).toBe(t('fly.report.scopeEmpty'));
    expect(space?.hint).toBe(t('fly.report.scopeEmpty'));
    expect(all?.disabledReason).toBeUndefined();
    expect(all?.hint).toBe(t('inspection.defects', { count: 0 }));
  });

  it('says the same of all spaces in a project with no issue yet', () => {
    const none = exportMenuItems(
      EXPORT_ACTIONS,
      (id) => exportUnavailable(id, manifest, []),
      reportScopes(manifest, [], 'tank-b'),
      run,
    );
    expect(children(item(none, 'report-pdf')).map((c) => c.disabledReason)).toEqual([
      t('fly.report.scopeEmpty'),
      t('fly.report.scopeEmpty'),
    ]);
  });
});

describe('the Export menu of a project without spaces', () => {
  it('has the issue register as one plain row that exports every issue', () => {
    const manifest = sampleManifest();
    const issues = sampleIssues();
    const run = vi.fn<(id: string, issueIds?: string[]) => void>();
    const rows = exportMenuItems(
      EXPORT_ACTIONS,
      (id) => exportUnavailable(id, manifest, issues),
      reportScopes(manifest, issues, 'main'),
      run,
    );
    const register = item(rows, 'report-pdf');
    expect(register.children).toBeUndefined();
    register.onSelect?.();
    expect(run).toHaveBeenCalledWith('report-pdf');
    expect(rows).toHaveLength(EXPORT_ACTIONS.length);
  });
});
