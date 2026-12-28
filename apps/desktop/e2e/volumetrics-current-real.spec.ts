/**
 * Two controlled edits on separate physical copies of real surveys. Neither is a reference
 * volume. One exercises signed reporting after a real recomputation. The other holds a failed
 * surface read so that the app cannot silently refresh the stale history being examined.
 */
import { MeasurementsFile, ProjectManifest, SurveySettings } from '@aio/schema';
import type { ElectronApplication, Page } from '@playwright/test';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, launchApp, NetworkGuard, PIPELINE_ENV, reportWindow, test } from './fixtures';
import { measureSaved, measureTree, volumesView } from './island';
import { focusPile, pickBase } from './measureCard';
import { selectedPile } from './panel';
import { pdfText } from './pdf';
import { copyRealProjects, hasRealData, realDataPath, type RealDataCopy } from './realData';
import { openDemo, setAutoPrepare } from './surveyJobs';

const read = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
const records = (dir: string) => join(dir, 'survey', 'measurements.json');
const failure = 'Prepared surfaces unavailable for this history check.';
type Scenario = 'level' | 'stale';

async function findSurvey(scenario: Scenario) {
  if (!hasRealData('projects')) return;
  for (const entry of await readdir(realDataPath('projects'), { withFileTypes: true })) {
    if (!entry.isDirectory() || !hasRealData('projects', entry.name, 'survey', 'measurements.json'))
      continue;
    const dir = realDataPath('projects', entry.name);
    const manifest = ProjectManifest.safeParse(
      await read(join(dir, 'manifest.json')).catch(() => null),
    );
    if (!manifest.success) continue;
    const { id, name, type, captures, layers } = manifest.data;
    // An older multi-date project can identify its workflow by the viewer alone. Its native
    // results live in measurements.json even when the DSMs are prepared tiles only.
    const legacy = layers.some((layer) => layer.kind === 'legacy' && layer.viewer === 'volumetric');
    if (
      !(type === 'volumetric' || (scenario === 'stale' && legacy)) ||
      captures.length !== (scenario === 'level' ? 1 : 2) ||
      (scenario === 'level' &&
        !layers.some((layer) => layer.kind === 'raster' && layer.role === 'dsm'))
    )
      continue;
    const file = MeasurementsFile.safeParse(await read(records(dir)).catch(() => null));
    if (!file.success) continue;
    const volumes = file.data.measurements.filter((m) => m.tool === 'volume');
    const settings = hasRealData('projects', entry.name, 'survey', 'settings.json')
      ? SurveySettings.parse(await read(join(dir, 'survey', 'settings.json')))
      : undefined;
    if (
      scenario === 'level' &&
      (volumes.length !== 1 || hasRealData('projects', entry.name, 'report', 'volumetric.json'))
    )
      continue;
    for (const pile of volumes) {
      const item = pile.items[0];
      const stored = pile.results[0];
      const series = pile.series ?? [];
      if (
        pile.family !== 'polygon' ||
        !pile.label ||
        pile.points.length < 3 ||
        (pile.units?.volume ?? settings?.units.volume ?? 'm3') !== 'm3' ||
        (pile.units?.distance ?? settings?.units.distance ?? 'm') !== 'm' ||
        !item ||
        pile.items.length !== 1 ||
        item.to.kind !== 'current' ||
        !stored ||
        pile.results.length !== 1 ||
        stored.status !== 'ok' ||
        stored.carried ||
        stored.item !== item.id ||
        stored.netM3 <= 0 ||
        series.length !== captures.length ||
        !captures.every((c) =>
          series.some(
            (r) =>
              r.toCapture === c.id &&
              r.item === item.id &&
              r.status === 'ok' &&
              !r.carried &&
              r.netM3 > 0,
          ),
        ) ||
        !series.some(
          (r) =>
            r.toCapture === stored.toCapture &&
            r.fingerprint === stored.fingerprint &&
            r.netM3 === stored.netM3,
        )
      )
        continue;
      if (scenario === 'level' && item.from.kind !== 'smart') continue;
      if (scenario === 'stale' && !settings) continue;
      return {
        folder: entry.name,
        id,
        name,
        pile,
        stored,
        series,
        decimals: settings?.precision.volume,
      };
    }
  }
}

type Survey = NonNullable<Awaited<ReturnType<typeof findSurvey>>>;

// Keep the original JSON shape, including any optional fields omitted by the original writer.
async function markStale(data: RealDataCopy, survey: Survey) {
  const path = records(data.projectDir);
  const raw = (await read(path)) as MeasurementsFile;
  MeasurementsFile.parse(raw);
  const pile = raw.measurements.find((m) => m.id === survey.pile.id);
  if (!pile) throw new Error('Missing copied measurement');
  expect(pile.series).toEqual(survey.series);
  for (const r of [...pile.results, ...(pile.series ?? [])]) r.status = 'stale';
  MeasurementsFile.parse(raw);
  await writeFile(path, JSON.stringify(raw));
}

async function withSurvey(
  scenario: Scenario,
  run: (app: ElectronApplication, win: Page, data: RealDataCopy, survey: Survey) => Promise<void>,
) {
  test.setTimeout(900_000);
  const survey = await findSurvey(scenario);
  test.skip(
    !survey,
    scenario === 'level'
      ? 'Needs one native positive smart-base stockpile'
      : 'Needs a native pile measured on two dates',
  );
  if (!survey) return;
  const data = await copyRealProjects([survey.folder], { link: false });
  try {
    expect(data.stats.linked).toBe(0);
    if (scenario === 'stale') await markStale(data, survey);
    const app = await launchApp(data, PIPELINE_ENV);
    try {
      const network = new NetworkGuard();
      await network.attach(app);
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      await reportWindow(win);
      if (scenario === 'stale') {
        await setAutoPrepare(win, false);
        // Series refresh runs in the TypeScript worker even without Python. Fail its first
        // surface read in this process only. Leave all real tiles and numeric records intact.
        await app.evaluate(({ ipcMain }, error) => {
          ipcMain.removeHandler('survey:surfaces');
          ipcMain.handle('survey:surfaces', () => ({ ok: false, error }));
        }, failure);
      }
      await openDemo(win, survey.name, survey.id);
      await run(app, win, data, survey);
      expect(await network.outbound()).toEqual([]);
    } finally {
      await app.close();
    }
  } finally {
    await data.dispose();
  }
}

const compact = (s: string) => s.replace(/\s+/g, '').replaceAll('−', '-').toLowerCase();

test('@realdata a high fixed base keeps negative stock on the preview and PDF cover', async () => {
  await withSurvey('level', async (app, win, data, { pile, stored }) => {
    await (await measureSaved(win)).getByTestId('survey-autosave').uncheck();
    await measureTree(win);
    const panel = await focusPile(win, pile.label);
    const headline = panel.getByTestId('pile-kpi-volume').locator('b');
    await expect(headline).toBeVisible({ timeout: 120_000 });
    const levelM = Math.ceil(Math.max(...pile.points.map((p) => p[2])) + (stored.peakM ?? 0) + 10);
    await pickBase(panel, 'level');
    await panel.getByTestId('survey-ref-level').fill(String(levelM));
    await expect(headline).toHaveText(/^[-−][\d\s,.]+m³$/, { timeout: 120_000 });
    await expect(panel.getByTestId('pile-status')).toHaveCount(0, { timeout: 120_000 });
    const saved = await measureSaved(win);
    await saved.getByTestId('survey-list-save').click();
    await expect(saved).toContainText('Measurements saved.', { timeout: 30_000 });
    const file = MeasurementsFile.parse(await read(records(data.projectDir)));
    const updated = file.measurements.find((m) => m.id === pile.id);
    expect(updated?.items[0]?.from).toMatchObject({ kind: 'reference', mode: 'level', levelM });
    const result = updated?.results[0];
    if (!result) throw new Error('Missing saved comparison');
    expect(result.status).toBe('ok');
    expect(result.fingerprint).not.toBe(stored.fingerprint);
    expect(result.netM3).toBeLessThan(-0.05);
    const digits = Math.abs(result.netM3) >= 100 ? 0 : 1;
    const amount =
      '−' +
      Math.abs(result.netM3).toLocaleString('en-US', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }) +
      ' m³';

    await win.locator('.sb-nav .nav-item', { hasText: 'Reports' }).first().click();
    await win
      .getByTestId('customer-reports')
      .getByRole('button', { name: 'Open volumetric report' })
      .click();
    const editor = win.getByTestId('volumetric-editor');
    const preview = editor.getByTestId('volumetric-preview');
    const stock = preview.locator('.vr-kpi-stock .vr-kpi-figure');
    await expect(stock).toHaveText(amount, { timeout: 120_000 });
    await expect(preview.locator('.vr-short p')).toContainText('Stock on hand is ' + amount);
    await test.info().attach('signed-preview.png', {
      body: await preview.locator('.vre-page').first().screenshot(),
      contentType: 'image/png',
    });

    const pdf = join(data.base, 'signed-stock.pdf');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
    }, pdf);
    await editor.getByRole('button', { name: 'Export PDF', exact: true }).click();
    const toast = win.getByTestId('export-toast-message').last();
    await expect(toast).toContainText(/saved to|no pictures|could not|failed|not |stopped/i, {
      timeout: 600_000,
    });
    await expect(toast).toContainText(/saved to/i);
    const cover = compact((await pdfText(pdf, [1])).text.get(1) ?? '');
    await test.info().attach('signed-stock.pdf', { path: pdf, contentType: 'application/pdf' });
    await test.info().attach('signed-stock.json', {
      body: JSON.stringify({
        originalM3: stored.netM3,
        levelM,
        savedM3: result.netM3,
        amount,
        linked: data.stats.linked,
      }),
      contentType: 'application/json',
    });
    expect(cover).toContain(compact('Stock on hand ' + amount));
    expect(cover).toContain(compact('Stock on hand is ' + amount));
  });
});

test('@realdata stale figures stay in history without a current headline after a surface read failure', async () => {
  await withSurvey('stale', async (_app, win, data, { pile, series, decimals }) => {
    const inventory = await volumesView(win);
    const row = inventory.locator(`[data-testid="volumes-pile"][data-id="${pile.id}"]`);
    await expect(row.locator('.vi-why')).toContainText(/stale/i, { timeout: 120_000 });
    await row.click();
    const panel = selectedPile(win);
    await expect(panel).toHaveAttribute('data-id', pile.id);
    await panel.getByTestId('pile-tab-history').click();
    await expect(panel.getByTestId('pile-history-problem')).toHaveText(failure);
    await expect(panel.getByTestId('pile-status')).toHaveText('Stale, recompute');
    const chart = panel.getByTestId('pile-history-chart');
    await expect(chart.locator('rect[data-bar][data-stale]')).toHaveCount(series.length);
    await expect(chart.locator('[data-bar-change], [data-latest]')).toHaveCount(0);
    await expect(chart).not.toContainText('%');
    const history = panel.getByTestId('pile-history-table');
    await expect(history.locator('tbody tr[data-stale]')).toHaveCount(series.length);
    for (const figure of series) {
      const date = history.locator(`tr[data-capture="${figure.toCapture}"]`);
      const value = date.locator('td').first();
      await expect(value).toBeVisible();
      expect((await value.innerText()).replace(/[\s,]/g, '')).toBe(figure.netM3.toFixed(decimals));
    }
    await expect(history.locator('tr[data-latest], tr[aria-current], td[data-sign]')).toHaveCount(
      0,
    );
    await expect(panel.getByTestId('pile-kpi-volume')).toContainText('Stale, recompute');
    await expect(panel.getByTestId('pile-kpi').locator('b')).toHaveCount(0);
    await test.info().attach('stale-history.json', {
      body: JSON.stringify({
        controlledFailure: failure,
        savedM3: series.map((r) => r.netM3),
        chartLabels: await chart.locator('[data-bar-value], [data-bar-change]').allTextContents(),
        history: await history.locator('tbody tr').allInnerTexts(),
        headline: await panel.getByTestId('pile-kpi').innerText(),
        linked: data.stats.linked,
      }),
      contentType: 'application/json',
    });
    // The entire pile panel is taller than the viewport. Widen the sidebar with its own
    // keyboard control and bring each piece of evidence into view independently.
    const resize = win.getByRole('separator', { name: 'Resize right sidebar' });
    await resize.press('Shift+ArrowLeft');
    await resize.press('Shift+ArrowLeft');
    for (const [name, part] of [
      ['headline', panel.getByTestId('pile-kpi')],
      ['history', chart],
      ['rows', history],
    ] as const) {
      await part.scrollIntoViewIfNeeded();
      await test.info().attach(`stale-${name}.png`, {
        body: await part.screenshot(),
        contentType: 'image/png',
      });
    }
  });
});
