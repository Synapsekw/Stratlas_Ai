import { geoJsonRefusal } from '@aio/project/export';
import type { Issue, PackageInfo, ProjectManifest } from '@aio/schema';
import { t } from '@aio/ui';
import { describe, expect, it } from 'vitest';
import { sampleIssues, sampleManifest } from '../../../../../packages/project/src/export/fixtures';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import {
  actionAllowed,
  actionLabel,
  ALL_SPACES,
  createToastStore,
  doneMessage,
  EXPORT_ACTIONS,
  exportUnavailable,
  legendEntries,
  reportScopes,
  scopeChoice,
  scopeLine,
  scopeUnavailable,
  snapshotName,
} from './exportModel';

const manifest = {
  name: 'Demo Yard 710',
  severityModels: [
    {
      id: 'sev',
      name: 'Lining',
      levels: [
        { value: 1, label: 'Low', color: '#5b9bd5', criteria: '' },
        { value: 5, label: 'Severe', color: '#e5484d', criteria: '' },
      ],
      uncertain: { label: 'Uncertain', color: '#b68ef8' },
    },
  ],
} as unknown as ProjectManifest;

const issue = (severity: Issue['severity']) => ({ severityModelId: 'sev', severity }) as Issue;

describe('export actions', () => {
  it('offers every format plus the 3D snapshot', () => {
    expect(EXPORT_ACTIONS.map((a) => a.id)).toEqual([
      'csv',
      'geojson',
      'coco',
      'kit-json',
      'masks-zip',
      'report-pdf',
      'house-pdf',
      'photo-report-pdf',
      'survey-report-pdf',
      'stockpile-csv',
      'measurements-csv',
      'volumetric-pdf',
      'volumetric-html',
      'snapshot',
    ]);
  });

  it('offers the volumetric report as PDF and HTML, under the report-pdf package kind', () => {
    const pdf = EXPORT_ACTIONS.find((a) => a.id === 'volumetric-pdf');
    const html = EXPORT_ACTIONS.find((a) => a.id === 'volumetric-html');
    expect(pdf).toMatchObject({ label: 'Volumetric report (PDF)', hint: 'Customer report' });
    expect(pdf?.title).toBe('Export the volumetric report as PDF');
    expect(html).toMatchObject({ label: 'Volumetric report (HTML)', hint: 'Opens offline' });
    expect(html?.title).toBe('Export the volumetric report as one offline HTML file');
    const pkg = (exports: string[]) => ({ header: { exports } }) as unknown as PackageInfo;
    expect(actionAllowed('volumetric-pdf', pkg(['report-pdf']))).toBe(true);
    expect(actionAllowed('volumetric-html', pkg(['report-pdf']))).toBe(true);
    expect(actionAllowed('volumetric-html', pkg(['issues-csv']))).toBe(false);
    expect(actionAllowed('volumetric-pdf', null)).toBe(true);
  });

  it('reads the survey files from the catalogue, in the words they always had', () => {
    const words = {
      'survey-report-pdf': [
        'reports.action.surveyPdf',
        'Survey report (PDF)',
        'Export the survey report (measurements, stockpiles, earthworks, landfill) as PDF',
        'Stockpiles, earthworks, landfill',
      ],
      'stockpile-csv': [
        'reports.action.stockpileCsv',
        'Stockpile inventory (CSV)',
        'Export the stockpile inventory with materials and tonnes as CSV',
        'Every survey, by material',
      ],
      'measurements-csv': [
        'reports.action.measurementsCsv',
        'Survey measurements (CSV)',
        'Export every survey measurement as CSV, as displayed and in SI units',
        'Every item',
      ],
    } as const;
    for (const [id, [key, label, title, hint]] of Object.entries(words)) {
      const action = EXPORT_ACTIONS.find((a) => a.id === id);
      expect(action).toMatchObject({ label, title, hint });
      expect(t(key)).toBe(label);
      expect(t(`${key}.title`)).toBe(title);
      expect(t(`${key}.hint`)).toBe(hint);
    }
    expect(actionLabel('stockpile-csv')).toBe('Stockpile inventory (CSV)');
  });

  it('builds the legend worst first, with counts, skipping empty levels', () => {
    expect(legendEntries(manifest, [issue(1), issue(5), issue(5), issue('uncertain')])).toEqual([
      { label: 'Severe', color: '#e5484d', count: 2 },
      { label: 'Low', color: '#5b9bd5', count: 1 },
      { label: 'Uncertain', color: '#b68ef8', count: 1 },
    ]);
  });

  it('names snapshots after the project', () => {
    expect(snapshotName('Demo Yard: 710', new Date('2026-10-04T08:09:10Z'))).toBe(
      'Demo-Yard-710-3d-view-20261004-080910.png',
    );
  });

  it('says what was saved', () => {
    expect(doneMessage('csv', { path: 'C:/x/a.csv', count: 701 })).toBe(
      '701 issues saved to C:/x/a.csv',
    );
    expect(doneMessage('masks-zip', { path: 'C:/x/m.zip', count: 12 })).toBe(
      '12 mask files saved to C:/x/m.zip',
    );
    expect(doneMessage('snapshot', { path: 'C:/x/v.png' })).toBe('Saved to C:/x/v.png');
    expect(doneMessage('photo-report-pdf', { path: 'C:/x/a.pdf', count: 3 })).toBe(
      'Saved to C:/x/a.pdf',
    );
  });

  it('counts piles, not issues, for the volumetric report', () => {
    expect(doneMessage('volumetric-pdf', { path: 'C:/x/v.pdf', count: 8 })).toBe(
      '8 piles saved to C:/x/v.pdf',
    );
    expect(doneMessage('volumetric-html', { path: 'C:/x/v.html', count: 1 })).toBe(
      '1 pile saved to C:/x/v.html',
    );
  });
});

describe('toast store', () => {
  it('tracks a job from progress to done and dismiss', () => {
    const s = createToastStore();
    s.getState().start('j1', 'Issues CSV');
    s.getState().progress('j1', 'Writing', 3, 4);
    expect(s.getState().toasts[0]).toMatchObject({ state: 'running', phase: 'Writing', done: 3 });
    s.getState().finish('j1', 'done', 'Saved');
    expect(s.getState().toasts[0]).toMatchObject({ state: 'done', message: 'Saved' });
    s.getState().dismiss('j1');
    expect(s.getState().toasts).toEqual([]);
  });

  it('ignores progress for unknown or finished jobs', () => {
    const s = createToastStore();
    s.getState().progress('nope', 'x', 1, 1);
    s.getState().start('j1', 'CSV');
    s.getState().finish('j1', 'error', 'Disk full');
    s.getState().progress('j1', 'late', 1, 2);
    expect(s.getState().toasts[0]).toMatchObject({ state: 'error', phase: '' });
  });
});

describe('exports that need data', () => {
  const empty = { layers: [] } as unknown as ProjectManifest;
  const withLayer = { layers: [{ kind: 'mesh', id: 'm' }] } as unknown as ProjectManifest;

  it('greys the project report of a project with no datasets and no issues, with the reason', () => {
    expect(exportUnavailable('house-pdf', empty, [])).toBe('Add data to the project first.');
    expect(exportUnavailable('house-pdf', withLayer, [])).toBeNull();
    expect(exportUnavailable('house-pdf', empty, [{ id: 'i' } as Issue])).toBeNull();
    expect(exportUnavailable('csv', empty, [])).toBeNull();
  });
});

describe('exports of a project with local frames', () => {
  it('refuses GeoJSON with the reason: a local frame has no latitude and longitude', () => {
    const why = exportUnavailable('geojson', spacesManifest(), spacesIssues());
    expect(why).toBe(t('fly.local.noMapTools'));
    // also before the first finding, in a project that is local throughout
    expect(exportUnavailable('geojson', spacesManifest({ local: 'flyability' }), [])).toBe(why);
  });

  it('keeps the exports that write no map position', () => {
    for (const id of ['csv', 'coco', 'kit-json', 'masks-zip', 'report-pdf', 'house-pdf'] as const)
      expect(exportUnavailable(id, spacesManifest(), spacesIssues())).toBeNull();
  });

  it('keeps GeoJSON for a project with map coordinates', () => {
    expect(exportUnavailable('geojson', sampleManifest(), sampleIssues())).toBeNull();
    expect(exportUnavailable('geojson', sampleManifest(), [])).toBeNull();
    // a project made by the wizard, before any import: its own frame has map coordinates
    const before = { ...spacesManifest(), layers: [] };
    delete before.spaces;
    expect(exportUnavailable('geojson', before, [])).toBeNull();
  });
});

describe('the scope of the issue register', () => {
  it('offers the space on screen and all spaces, with the issues of each', () => {
    const scopes = reportScopes(spacesManifest(), spacesIssues(), 'tank-a');
    expect(scopes).toEqual([
      {
        id: 'tank-a',
        label: t('fly.report.thisSpace', { name: 'Tank A' }),
        count: 2,
        confirmed: 0,
        issueIds: ['fly-1', 'fly-3'],
      },
      { id: 'all', label: t('fly.space.all'), count: 3, confirmed: 0, issueIds: undefined },
    ]);
    expect(reportScopes(spacesManifest(), spacesIssues(), 'tank-b')[0]).toMatchObject({
      count: 1,
      issueIds: ['fly-2'],
    });
  });

  it('has nothing to choose in a project with one space', () => {
    expect(reportScopes(sampleManifest(), sampleIssues(), 'main')).toEqual([]);
  });

  it('falls back to all spaces for a space the project does not have', () => {
    expect(reportScopes(spacesManifest(), spacesIssues(), 'gone').map((x) => x.id)).toEqual([
      'all',
    ]);
  });

  it('starts on all spaces and keeps a chosen space while it is offered', () => {
    const scopes = reportScopes(spacesManifest(), spacesIssues(), 'tank-a');
    expect(scopeChoice(scopes, undefined)?.id).toBe(ALL_SPACES);
    expect(scopeChoice(scopes, ALL_SPACES)?.issueIds).toBeUndefined();
    expect(scopeChoice(scopes, 'tank-a')?.issueIds).toEqual(['fly-1', 'fly-3']);
    // the space on screen changed since the choice: back to all spaces, never another space unasked
    const moved = reportScopes(spacesManifest(), spacesIssues(), 'tank-b');
    expect(scopeChoice(moved, 'tank-a')?.id).toBe(ALL_SPACES);
    // nothing to choose in a project without spaces
    expect(
      scopeChoice(reportScopes(sampleManifest(), sampleIssues(), 'main'), 'tank-a'),
    ).toBeNull();
  });

  it('leaves a chosen scope that holds no issue for all spaces', () => {
    const manifest = spacesManifest();
    // every issue lies in tank A: the register of tank B would be an empty report
    const inA = spacesIssues().filter((i) => i.space === 'tank-a');
    const scopes = reportScopes(manifest, inA, 'tank-b');
    expect(scopes.map((s) => scopeUnavailable(s))).toEqual([t('fly.report.scopeEmpty'), null]);
    expect(scopeChoice(scopes, 'tank-b')?.id).toBe(ALL_SPACES);
    // no issue anywhere: all spaces stays in force, greyed by the same reason
    const none = reportScopes(manifest, [], 'tank-b');
    expect(scopeChoice(none, 'tank-b')?.id).toBe(ALL_SPACES);
    expect(scopeUnavailable(scopeChoice(none, 'tank-b') ?? { count: 1 })).toBe(
      t('fly.report.scopeEmpty'),
    );
  });

  it('writes a scope as one line: its count, or the reason in its place', () => {
    const manifest = spacesManifest();
    const inA = spacesIssues().filter((i) => i.space === 'tank-a');
    expect(reportScopes(manifest, inA, 'tank-b').map(scopeLine)).toEqual([
      'This space: Tank B. No issues to report here',
      'All spaces · 0 confirmed defects',
    ]);
  });

  it('offers Outside the spaces for an issue that no listed space holds', () => {
    // its layer was deleted and it names no space: every layer of the project is in a space
    const [f1, ...rest] = spacesIssues();
    if (!f1) throw new Error('fixture');
    const lost: Issue = { ...f1, id: 'lost', code: 'F09', sightings: [] };
    delete lost.space;
    const issues = [f1, ...rest, lost];
    const [mine, all] = reportScopes(spacesManifest(), issues, 'main');
    expect(mine).toEqual({
      id: 'main',
      label: t('fly.report.thisSpace', { name: t('fly.space.main') }),
      count: 1,
      confirmed: 0,
      issueIds: ['lost'],
    });
    expect(all).toMatchObject({ id: ALL_SPACES, count: 4 });
    // a finding whose layer was deleted keeps the space it names
    const kept: Issue = { ...f1, id: 'kept', sightings: [] };
    expect(reportScopes(spacesManifest(), [kept], 'tank-a')[0]?.issueIds).toEqual(['kept']);
  });
});

describe('the main process and the window on GeoJSON of a local frame', () => {
  const [f1, f2] = spacesIssues();
  const cases: [string, ProjectManifest, Issue[]][] = [
    ['two local spaces', spacesManifest(), spacesIssues()],
    ['one local space', spacesManifest(), f2 ? [f2] : []],
    ['no finding yet, every space local', spacesManifest(), []],
    ['a project that is local itself', spacesManifest({ local: 'flyability' }), f1 ? [f1] : []],
    ['map coordinates', sampleManifest(), sampleIssues()],
    ['map coordinates, no issue', sampleManifest(), []],
  ];
  it.each(cases)('refuse the same exports, for the same reason: %s', (_name, manifest, issues) => {
    const window = exportUnavailable('geojson', manifest, issues);
    const main = geoJsonRefusal({ manifest, issues });
    expect(main === null).toBe(window === null);
    // main says the window's reason and names the spaces, which it cannot point at
    const [reason] = t('fly.local.noMapTools').split('. ');
    if (main !== null) expect(main.startsWith(`${reason ?? ''}. `)).toBe(true);
  });
});
