/**
 * @realdata Single-date, native stock on a disposable physical copy. An explicit Materials
 * save must survive a cold restart with measurement autosave off. The editor and the palette
 * must agree with the recomputed pile, even when the user never presses Save measurements.
 */
import { formatNumber, fromSI, localeOf, unitLabel } from '@aio/geo';
import { effectiveUnits } from '@aio/survey';
import { MeasurementsFile, ProjectManifest, SurveySettings } from '@aio/schema';
import type { ElectronApplication, Page } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, launchApp, NetworkGuard, PIPELINE_ENV, reportWindow, test } from './fixtures';
import { measureControl, measureSaved, measureTree } from './island';
import { focusPile, pickBase } from './measureCard';
import { pdfText } from './pdf';
import { copyRealProjects, hasRealData, realDataPath, type RealDataCopy } from './realData';
import { openDemo } from './surveyJobs';

const read = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
const records = (dir: string) => join(dir, 'survey', 'measurements.json');
const material = 'Test aggregate';
const density = 1.8;
const savedSettings = async (data: RealDataCopy) =>
  SurveySettings.parse(await read(join(data.projectDir, 'survey', 'settings.json')));

// One pile makes the PDF's single stock figure unambiguous. A carried kit result would not
// exercise the native base picker or its recomputation.
async function findSurvey() {
  if (!hasRealData('projects')) return;
  for (const entry of await readdir(realDataPath('projects'), { withFileTypes: true })) {
    if (
      !entry.isDirectory() ||
      !hasRealData('projects', entry.name, 'manifest.json') ||
      !hasRealData('projects', entry.name, 'survey', 'measurements.json')
    )
      continue;
    const dir = realDataPath('projects', entry.name);
    const parsed = ProjectManifest.safeParse(
      await read(join(dir, 'manifest.json')).catch(() => null),
    );
    if (!parsed.success) continue;
    const m = parsed.data;
    if (
      m.type !== 'volumetric' ||
      m.captures.length !== 1 ||
      !m.layers.some((layer) => layer.kind === 'raster' && layer.role === 'dsm')
    )
      continue;
    const file = MeasurementsFile.safeParse(await read(records(dir)).catch(() => null));
    if (!file.success) continue;
    const volumes = file.data.measurements.filter((x) => x.tool === 'volume');
    const pile = volumes[0];
    const result = pile?.series?.at(0);
    const item = pile?.items.at(0);
    const stored = pile?.results.at(0);
    if (
      volumes.length === 1 &&
      pile?.family === 'polygon' &&
      pile.label &&
      pile.items.length === 1 &&
      item !== undefined &&
      stored?.status === 'ok' &&
      result?.status === 'ok' &&
      stored.fingerprint === result.fingerprint &&
      item.from.kind === 'smart' &&
      !result.carried &&
      result.toCapture === m.captures[0]?.id &&
      result.item === item.id &&
      result.netM3 > 0
    )
      return {
        folder: entry.name,
        name: m.name,
        id: m.id,
        label: pile.label,
        pileId: pile.id,
        result,
      };
  }
}

// Two Electron processes, one protected project copy. The guard is attached to each process.
async function session(
  data: RealDataCopy,
  run: (app: ElectronApplication, win: Page) => Promise<void>,
) {
  const app = await launchApp(data, PIPELINE_ENV);
  try {
    const network = new NetworkGuard();
    await network.attach(app);
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await reportWindow(win);
    await run(app, win);
    expect(await network.outbound()).toEqual([]);
  } finally {
    await app.close();
  }
}

async function autosaveOff(win: Page) {
  const toggle = (await measureSaved(win)).getByTestId('survey-autosave');
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
}

const compact = (text: string) => text.replace(/\s+/g, '').replaceAll('−', '-').toLowerCase();
function printed(m3: number) {
  const digits = Math.abs(m3) >= 100 ? 0 : 1;
  return m3.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

type Survey = NonNullable<Awaited<ReturnType<typeof findSurvey>>>;
async function withSurvey(run: (data: RealDataCopy, survey: Survey) => Promise<void>) {
  test.setTimeout(900_000);
  const survey = await findSurvey();
  test.skip(!survey, 'Needs a single-date native stockpile with a computed smart base');
  if (!survey) return;
  const data = await copyRealProjects([survey.folder], { link: false });
  try {
    expect(data.stats.linked).toBe(0);
    await run(data, survey);
  } finally {
    await data.dispose();
  }
}

async function savedPile(data: RealDataCopy, survey: Survey) {
  const file = MeasurementsFile.parse(await read(records(data.projectDir)));
  const pile = file.measurements.find((m) => m.id === survey.pileId);
  if (!pile) throw new Error('Saved pile missing after write');
  return pile;
}

test(`@realdata Materials Save survives a fresh process with autosave off`, async () => {
  await withSurvey(async (data, survey) => {
    await session(data, async (_app, win) => {
      await openDemo(win, survey.name, survey.id);
      await autosaveOff(win);
      await (await measureControl(win, 'survey-materials-tool')).click();
      const pane = win.getByTestId('materials-pane');
      await pane.getByTestId('survey-mat-add').click();
      await pane.getByTestId('survey-mat-name').fill(material);
      const id = await pane.getByTestId('materials-editor').getAttribute('data-id');
      if (!id) throw new Error('No material selected after Add');
      await pane.getByTestId('materials-new-density').fill(density.toFixed(2));
      await pane.getByTestId('materials-assign').click();
      await pane
        .getByTestId('materials-checklist')
        .getByRole('checkbox', {
          name: survey.label,
          exact: true,
        })
        .check();
      const save = pane.getByTestId('survey-mat-save');
      await save.click();
      await expect(pane.getByTestId('materials-unsaved')).toHaveCount(0, { timeout: 30_000 });
      await expect(save).toBeDisabled();
      await expect.poll(async () => (await savedPile(data, survey)).material).toBe(id);
      const saved = await savedPile(data, survey);
      expect(saved.series?.[0]?.netM3).toBe(survey.result.netM3);
      const settings = await savedSettings(data);
      const assigned = settings.materials.find((m) => m.id === id);
      expect(assigned).toMatchObject({ name: material, densityTPerM3: density });
      await test.info().attach('saved-assignment.json', {
        body: JSON.stringify({
          materialId: saved.material,
          netM3: saved.series?.[0]?.netM3,
          densityTPerM3: assigned?.densityTPerM3,
          tonnes: survey.result.netM3 * density,
          linked: data.stats.linked,
        }),
        contentType: 'application/json',
      });
      await test.info().attach('materials-saved.png', {
        body: await pane.screenshot(),
        contentType: 'image/png',
      });
    });

    await session(data, async (_app, win) => {
      await openDemo(win, survey.name, survey.id);
      await autosaveOff(win);
      await measureTree(win);
      const panel = await focusPile(win, survey.label);
      await panel.getByTestId('pile-tab-overview').click();
      const pile = await savedPile(data, survey);
      const settings = await savedSettings(data);
      const assigned = settings.materials.find((m) => m.id === pile.material);
      expect(assigned).toMatchObject({ name: material, densityTPerM3: density });
      const net = pile.series?.[0]?.netM3;
      if (net === undefined) throw new Error('Saved stockpile has no current volume');
      expect(net).toBe(survey.result.netM3);
      const units = effectiveUnits(settings.units, pile.units);
      const locale = settings.locale ?? localeOf(units.distance);
      const mass = formatNumber(fromSI(net * density * 1000, 'mass', units.mass), 0, locale);
      const tile = panel.getByTestId('pile-kpi-tonnes');
      await expect(tile.locator('b')).toHaveText(mass + ' ' + unitLabel(units.mass), {
        timeout: 120_000,
      });
      await expect(tile.locator('em')).toContainText(formatNumber(density, 2, locale));
      await test.info().attach('tonnes-after-restart.png', {
        body: await tile.screenshot(),
        contentType: 'image/png',
      });
      const more = panel.getByTestId('pile-more');
      if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open)))
        await more.locator('summary').first().click();
      const selected = panel.getByTestId('survey-material');
      await expect(selected.locator('option:checked')).toHaveText(material);
      expect(await selected.inputValue()).toBe(pile.material);
      await selected.scrollIntoViewIfNeeded();
      await test.info().attach('material-after-restart.png', {
        body: await panel.screenshot(),
        contentType: 'image/png',
      });
    });
  });
});

test(`@realdata volumetric preview and palette PDF use the edited base with autosave off`, async () => {
  await withSurvey(async (data, survey) => {
    await session(data, async (app, win) => {
      await openDemo(win, survey.name, survey.id);
      await autosaveOff(win);
      await measureTree(win);
      const panel = await focusPile(win, survey.label);
      const volume = panel.getByTestId('pile-kpi-volume').locator('b');
      await expect(volume).toBeVisible({ timeout: 120_000 });
      const before = await volume.innerText();
      await pickBase(panel, 'lowest');
      await expect(volume).not.toHaveText(before, { timeout: 120_000 });
      await expect(panel.getByTestId('pile-status')).toHaveCount(0, { timeout: 120_000 });
      await expect(volume).toBeVisible();
      await expect(volume).not.toHaveText(before);
      await expect(panel.locator('.pp-method')).toContainText('Lowest point');
      expect((await savedPile(data, survey)).items[0]?.from.kind).toBe('smart');

      await win.locator('.sb-nav .nav-item', { hasText: 'Reports' }).first().click();
      await win
        .getByTestId('customer-reports')
        .getByRole('button', { name: 'Open volumetric report' })
        .click();
      const editor = win.getByTestId('volumetric-editor');
      const card = editor.getByTestId('volumetric-preview').locator('.vr-pile');
      const refusal = editor
        .getByRole('alert')
        .filter({ hasText: /sav.*measurement|measurement.*sav/i });
      await expect(card.or(refusal).first()).toBeVisible({ timeout: 120_000 });
      if (await card.isVisible()) {
        await expect(card.locator('[data-stat="base"] dd')).toHaveText('Lowest point');
        expect((await savedPile(data, survey)).items[0]?.from).toEqual({
          kind: 'reference',
          mode: 'perimeter-min',
        });
      } else {
        await expect(refusal).toBeVisible();
      }

      const pdf = join(data.base, 'volume.pdf');
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
      }, pdf);
      await win.keyboard.press('Control+k');
      const palette = win.getByRole('dialog', { name: 'Command search' });
      await palette.getByRole('combobox').fill('volumetric report');
      await palette.getByRole('option', { name: /Export the volumetric report as PDF/i }).click();
      const toast = win.getByTestId('export-toast-message').last();
      await expect(toast).toContainText(/saved to|not |could not|failed/i, { timeout: 480_000 });
      await expect(toast).toContainText(/saved to/i);

      const pile = await savedPile(data, survey);
      expect(pile.items[0]?.from).toEqual({ kind: 'reference', mode: 'perimeter-min' });
      const current = pile.series?.[0];
      if (!current) throw new Error('No saved stock figure after export');
      expect(current.status).toBe('ok');
      expect(current.fingerprint).not.toBe(survey.result.fingerprint);
      expect(current.netM3).toBe(pile.results[0]?.netM3);
      const quantity = printed(current.netM3) + ' m³';
      expect(printed(current.netM3)).not.toBe(printed(survey.result.netM3));
      await expect(card.locator('.vr-pile-volume')).toHaveText(quantity, { timeout: 120_000 });
      await expect(card.locator('[data-stat="base"] dd')).toHaveText('Lowest point');
      const pages = await pdfText(pdf, [3]);
      const page = [...pages.text.values()]
        .map(compact)
        .find((text) => text.includes(compact(survey.label)) && text.includes('lowestpoint'));
      expect(page, 'the exported pile card and its saved volume').toContain(compact(quantity));
      await test.info().attach('edited-base.pdf', { path: pdf, contentType: 'application/pdf' });
      await test.info().attach('edited-base-preview.png', {
        body: await card.screenshot(),
        contentType: 'image/png',
      });
      await test.info().attach('edited-base.json', {
        body: JSON.stringify({
          originalBase: 'smart',
          originalVolume: survey.result.netM3,
          savedBase: pile.items[0]?.from,
          savedVolume: current.netM3,
          printedVolume: quantity,
          linked: data.stats.linked,
        }),
        contentType: 'application/json',
      });
    });
    const saved = await savedPile(data, survey);
    await session(data, async (_, win) => {
      await openDemo(win, survey.name, survey.id);
      await measureTree(win);
      const panel = await focusPile(win, survey.label);
      await expect(panel.locator('.pp-method')).toContainText('Lowest point');
      await expect(panel.getByTestId('pile-status')).toHaveCount(0, { timeout: 120_000 });
      const reopened = await savedPile(data, survey);
      expect(reopened.items[0]?.from).toEqual({ kind: 'reference', mode: 'perimeter-min' });
      expect(reopened.series?.[0]?.netM3).toBe(saved.series?.[0]?.netM3);
      await test.info().attach('edited-base-after-restart.png', {
        body: await panel.screenshot(),
        contentType: 'image/png',
      });
    });
  });
});
