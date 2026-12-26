// @vitest-environment jsdom
import { issueSaver } from '@aio/annotate';
import type { ProjectManifest } from '@aio/schema';
import { defaultSurveySettings, PackageInfo } from '@aio/schema';
import { t } from '@aio/ui';
import { workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { useIssueReview } from '../inspectionReview/ReviewQueue';
import { volumetricView } from '../report/volumetric/editorView';
import { bridge, shell } from '../shell';
import { setActiveSpace } from '../spaces/activeSpace';
import { ReportsScreen } from './Reports';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const manifest: ProjectManifest = {
  schema: 'aio.project/1',
  id: 'tank',
  name: 'Tank farm',
  crs: { epsg: 32639 },
  origin: [0, 0, 0],
  captures: [],
  layers: [],
  severityModels: [],
  classCatalogues: [],
};

const REPLIES: Record<string, unknown> = {
  'report:list': { files: [] },
  'delivery:attachments': { ok: true, files: ['report-issues.csv'] },
  'delivery:save': { ok: true, canceled: false, path: 'copy.csv' },
  'survey:readMeasurements': {
    ok: true,
    file: { version: 1, measurements: [] },
    readOnly: false,
  },
  'survey:readSettings': { ok: true, settings: defaultSurveySettings(), exists: false },
  'survey:readTemplates': { ok: true, project: null, user: { version: 1, templates: [] } },
  'survey:readHaulRuns': { ok: true, runs: [] },
  'survey:readHydroRuns': { ok: true, runs: [] },
};

let host: HTMLDivElement;
let root: Root | undefined;
const original = workspace.getState();

beforeEach(async () => {
  vi.spyOn(bridge, 'call').mockImplementation(((channel: string) =>
    Promise.resolve(
      channel in REPLIES
        ? { ok: true, value: REPLIES[channel] }
        : { ok: false, error: 'not in this test' },
    )) as typeof bridge.call);
  workspace.setState({ project: { id: 'tank', root: 'C:/tank', manifest }, issues: [] } as never);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<ReportsScreen />);
    await Promise.resolve();
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  workspace.setState(original, true);
  shell.setState({ pkg: null });
  volumetricView.setState({ openFor: null, taken: {} });
  REPLIES['survey:readMeasurements'] = NO_MEASUREMENTS;
  vi.restoreAllMocks();
});

const NO_MEASUREMENTS = REPLIES['survey:readMeasurements'];
const stockpile = {
  id: 'm1',
  family: 'polygon',
  tool: 'volume',
  label: 'SP1',
  scope: 'site',
  points: [
    [0, 0, 0],
    [10, 0, 0],
    [10, 10, 0],
  ],
  items: [{ from: { kind: 'lowest' }, to: { kind: 'current' } }],
  results: [],
  createdAt: '2026-10-01T00:00:00.000Z',
};

async function remount() {
  act(() => root?.unmount());
  root = createRoot(host);
  await act(async () => {
    root?.render(<ReportsScreen />);
    await Promise.resolve();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe('Reports screen', () => {
  it('says what to export when there is no report to read yet', () => {
    const viewer = host.querySelector('[aria-label="Report viewer"]');
    expect(viewer?.textContent).toBe(
      'No PDF report to read yet. Export the project report or the issue register to make one.',
    );
  });

  it('offers no survey or run section to a project without that data', () => {
    const sections = [...host.querySelectorAll('[data-testid="house-report"] .rep-check')].map(
      (l) => l.textContent,
    );
    expect(sections).toContain('Executive summary');
    for (const name of ['Landfill airspace and compaction', 'Haul-road compliance', 'Hydrology'])
      expect(sections).not.toContain(name);
  });

  it('greys the project report export of a project with no data yet, and says why', () => {
    const exportBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent.startsWith('Export project report PDF'),
    );
    // greyed but focusable, so its reason reaches the tooltip and the screen reader
    expect(exportBtn?.getAttribute('aria-disabled')).toBe('true');
    const reason = exportBtn?.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(reason)?.textContent).toBe('Add data to the project first.');
  });

  it('offers no customer report to a project without stockpile volumes', () => {
    expect(host.querySelector('[data-testid="customer-reports"]')).toBeNull();
  });

  it('offers the volumetric report for stockpile volumes and opens its editor', async () => {
    REPLIES['survey:readMeasurements'] = {
      ok: true,
      file: { version: 1, measurements: [stockpile] },
      readOnly: false,
    };
    await remount();
    const block = host.querySelector('[data-testid="customer-reports"]');
    expect(block?.textContent).toContain('Customer reports');
    expect(block?.textContent).toContain('Volumetric report');
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="open-volumetric-report"]')?.click();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-testid="volumetric-editor"]')).not.toBeNull();
    expect(volumetricView.getState().openFor).toBe('tank');
  });

  it('says which of the two reports with piles is for what', async () => {
    const house = () => host.querySelector('[data-testid="house-report"]')?.textContent ?? '';
    // no stockpile volumes: one report, nothing to tell apart
    expect(house()).not.toContain('The full survey record');
    REPLIES['survey:readMeasurements'] = {
      ok: true,
      file: { version: 1, measurements: [stockpile] },
      readOnly: false,
    };
    await remount();
    expect(house()).toContain(
      'The full survey record: every survey measurement and the processing accuracy, with Stockpile inventory and Volume over time inside. To hand the piles over to a customer, use the Volumetric report below.',
    );
    expect(host.querySelector('[data-testid="customer-reports"]')?.textContent).toContain(
      'The hand-over for a customer: the piles with their figures and pictures, and texts you can edit. Export it as a PDF or as one HTML file that opens offline. The full survey record is the Project report above.',
    );
  });
});

describe('the issue register on the Reports screen', () => {
  const register = () => host.querySelector('[data-testid="register-report"]');
  const scope = () => host.querySelector<HTMLSelectElement>('[data-testid="register-scope"]');
  const exportButton = () =>
    [...(register()?.querySelectorAll('button') ?? [])].find((b) =>
      b.textContent.includes('Export issue register PDF'),
    );
  /** The `export:run` requests sent so far. */
  const runs = () =>
    vi
      // eslint-disable-next-line @typescript-eslint/unbound-method
      .mocked(bridge.call)
      .mock.calls.filter(([channel]) => channel === 'export:run')
      .map(([, req]) => req as { format: string; issueIds?: string[] });
  const press = async () => {
    await act(async () => {
      const button = exportButton();
      if (!button) throw new Error('Missing register export');
      button.click();
      // The saved revision is computed asynchronously before the export request is sent.
      if (button.getAttribute('aria-disabled') !== 'true') {
        await vi.waitFor(() => {
          expect(runs()).toHaveLength(1);
        });
      }
    });
  };
  const tanks = async (space: string) => {
    vi.spyOn(issueSaver, 'flush').mockResolvedValue(undefined);
    act(() => {
      setActiveSpace('tanks', space);
      workspace.setState({
        project: { id: 'tanks', root: 'C:/tanks', manifest: spacesManifest() },
        issues: spacesIssues(),
      } as never);
    });
    await remount();
  };

  it('shows the issued revision, omissions and permitted CSV attachments in Player', async () => {
    await tanks('tank-a');
    const issuedAt = '2026-04-05T08:00:00Z';
    const pkg = PackageInfo.parse({
      file: 'delivery.aio',
      encrypted: false,
      sizeBytes: 123,
      header: {
        schema: 'aio.package/1',
        projectId: 'tanks',
        createdAt: issuedAt,
        delivery: {
          reportId: 'INV-1',
          revision: 2,
          issuedAt,
          photos: true,
          videos: false,
          paths: false,
          measurements: false,
          clouds: true,
          omitted: ['Video excluded'],
        },
      },
    });
    await act(async () => {
      shell.setState({ pkg });
      await Promise.resolve();
    });
    const panel = host.querySelector('[data-testid="delivery-player"]');
    expect(panel?.textContent).toContain('INV-1 · Rev 2');
    expect(panel?.textContent).toContain('Video excluded');
    expect(host.querySelector('[data-testid="report-review"]')).toBeNull();
    expect(host.querySelector('[data-testid="prepare-delivery"]')).toBeNull();
    await act(async () => {
      panel?.querySelector<HTMLButtonElement>('[data-testid="delivery-player-save-0"]')?.click();
      await Promise.resolve();
    });
    // eslint-disable-next-line @typescript-eslint/unbound-method
    expect(bridge.call).toHaveBeenCalledWith('delivery:save', {
      projectId: 'tanks',
      key: '00000000-0000-4000-8000-000000000000',
      file: 'report-issues.csv',
    });
    expect(panel?.textContent).toContain('copy.csv');
    expect(host.querySelector('[aria-label="Report viewer"]')?.textContent).toContain(
      'No PDF was included in this delivery.',
    );
    function Queue() {
      return useIssueReview(spacesIssues(), 'tank-a', spacesManifest().spaces ?? []).panel;
    }
    act(() => {
      root?.render(<Queue />);
    });
    expect(host.querySelector('[data-testid="review-queue"]')).toBeNull();
    act(() => {
      shell.setState({ pkg: null });
    });
    expect(host.querySelector('[data-testid="review-queue"]')).not.toBeNull();
  });

  it('offers delivery only on inspection projects and carries the selected space into the dialog', async () => {
    expect(host.querySelector('[data-testid="prepare-delivery"]')).toBeNull();
    await tanks('tank-b');
    const choice = scope();
    if (!choice) throw new Error('scope missing');
    act(() => {
      choice.value = 'tank-b';
      choice.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="prepare-delivery"]')?.click();
      await Promise.resolve();
    });
    expect(
      document.querySelector<HTMLInputElement>('[data-testid="delivery-room-tank-a"]')?.checked,
    ).toBe(false);
    expect(
      document.querySelector<HTMLInputElement>('[data-testid="delivery-room-tank-b"]')?.checked,
    ).toBe(true);
  });

  it('has no choice of scope in a project without spaces, and exports every issue', async () => {
    vi.spyOn(issueSaver, 'flush').mockResolvedValue(undefined);
    act(() => {
      workspace.setState({ issues: spacesIssues() } as never);
    });
    await remount();
    expect(scope()).toBeNull();
    expect(register()?.textContent).not.toContain(t('fly.report.scope'));
    await press();
    expect(runs()).toHaveLength(1);
    expect(runs()[0]?.format).toBe('report-pdf');
    expect(Object.keys(runs()[0] ?? {})).not.toContain('issueIds');
  });

  it('does not count ungraded findings as graded in the summary', async () => {
    await tanks('tank-a');
    act(() => {
      workspace.setState({
        issues: spacesIssues().map((i) => ({ ...i, severity: 'uncertain' as const })),
      });
    });
    expect(host.textContent).toContain('0 graded');
    expect(host.textContent).toContain('Observations 3');
    expect(host.textContent).not.toContain('3 graded');
  });

  it('offers the space on screen and all spaces, and starts on all spaces', async () => {
    await tanks('tank-a');
    expect(register()?.textContent).toContain(t('fly.report.scope'));
    expect([...(scope()?.options ?? [])].map((o) => o.textContent)).toEqual([
      'This space: Tank A · 0 confirmed defects',
      'All spaces · 0 confirmed defects',
    ]);
    expect(scope()?.value).toBe('all');
    await press();
    expect(Object.keys(runs()[0] ?? {})).not.toContain('issueIds');
  });

  it('previews the actual register scope and takes the user to the scope control', async () => {
    await tanks('tank-a');
    const preview = () => host.querySelector('[data-testid="register-preview"]');
    expect(preview()?.textContent).toContain('All spaces · 0 confirmed defects');
    expect(preview()?.textContent).toContain('Observations 3');
    act(() => preview()?.querySelector('button')?.click());
    expect(document.activeElement).toBe(scope());
    const select = scope();
    if (!select) throw new Error('no scope');
    act(() => {
      select.value = 'tank-a';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(preview()?.textContent).toContain('This space: Tank A · 0 confirmed defects');
    expect(preview()?.textContent).toContain('Observations 2');
    expect(preview()?.textContent).toContain('Reference records 0');
  });

  it('exports the issues of the chosen space', async () => {
    await tanks('tank-a');
    const select = scope();
    if (!select) throw new Error('no scope choice');
    act(() => {
      select.value = 'tank-a';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(scope()?.value).toBe('tank-a');
    await press();
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({ format: 'report-pdf', issueIds: ['fly-1', 'fly-3'] });
  });

  /** The reason the export button is greyed by, as its description reads. */
  const why = () =>
    document.getElementById(exportButton()?.getAttribute('aria-describedby') ?? '')?.textContent;
  /** Every issue lies in tank A: the register of tank B would be an empty report. */
  const onlyTankA = async () => {
    await act(async () => {
      workspace.setState({ issues: spacesIssues().filter((i) => i.space === 'tank-a') } as never);
      await Promise.resolve();
    });
  };

  it('greys a scope that holds no issue, with the reason of the Export menu', async () => {
    await tanks('tank-b');
    await onlyTankA();
    const [space, all] = [...(scope()?.options ?? [])];
    expect(space?.disabled).toBe(true);
    expect(space?.textContent).toBe(`This space: Tank B. ${t('fly.report.scopeEmpty')}`);
    expect(all?.disabled).toBe(false);
    expect(all?.textContent).toBe('All spaces · 0 confirmed defects');
    expect(scope()?.value).toBe('all');
    expect(exportButton()?.getAttribute('aria-disabled')).toBeNull();
  });

  it('goes back to all spaces when the chosen space has no issue left', async () => {
    await tanks('tank-b');
    const select = scope();
    if (!select) throw new Error('no scope choice');
    act(() => {
      select.value = 'tank-b';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(scope()?.value).toBe('tank-b');
    await onlyTankA();
    expect(scope()?.value).toBe('all');
    await press();
    expect(runs()).toHaveLength(1);
    expect(Object.keys(runs()[0] ?? {})).not.toContain('issueIds');
  });

  it('greys the export with the reason when no scope holds an issue', async () => {
    await tanks('tank-b');
    await act(async () => {
      workspace.setState({ issues: [] } as never);
      await Promise.resolve();
    });
    expect([...(scope()?.options ?? [])].map((o) => o.disabled)).toEqual([true, true]);
    // greyed but focusable, so its reason reaches the screen reader
    expect(exportButton()?.getAttribute('aria-disabled')).toBe('true');
    expect(why()).toBe(t('fly.report.scopeEmpty'));
    await press();
    expect(runs()).toHaveLength(0);
  });

  it('greys the export of a project without spaces and without issues the same way', async () => {
    // the project of this file's set-up: no spaces, no issues
    expect(scope()).toBeNull();
    expect(exportButton()?.getAttribute('aria-disabled')).toBe('true');
    expect(why()).toBe(t('fly.report.scopeEmpty'));
    await press();
    expect(runs()).toHaveLength(0);
  });

  it('counts the issues in the heading in the words of the catalogue', async () => {
    const heading = () => register()?.querySelector('h2')?.textContent;
    expect(heading()).toBe('Issue register 0 issues');
    await tanks('tank-a');
    expect(heading()).toBe('Issue register 0 confirmed defects');
    await act(async () => {
      workspace.setState({ issues: spacesIssues().slice(0, 1) } as never);
      await Promise.resolve();
    });
    expect(heading()).toBe('Issue register 0 confirmed defects');
  });

  it('follows the space on screen: the other space, with its own issues', async () => {
    await tanks('tank-b');
    expect(scope()?.options[0]?.textContent).toBe('This space: Tank B · 0 confirmed defects');
    expect(scope()?.options[0]?.value).toBe('tank-b');
  });
});
