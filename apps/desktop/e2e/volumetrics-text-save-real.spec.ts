/**
 * A refused report write must keep the draft alive after the editor unmounts. Exercise the
 * palette and package routes from outside the editor, then inspect the real delivery files and
 * open the customer package in a separate, empty profile. Only the disposable writer gets a fault.
 */
import { openZip } from '@aio/project/package';
import { MeasurementsFile, ProjectManifest, ReportTextFile } from '@aio/schema';
import type { IpcResponse } from '@aio/schema';
import type { ElectronApplication, Page } from '@playwright/test';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  expect,
  launchApp,
  NetworkGuard,
  PIPELINE_ENV,
  reportWindow,
  test,
  type DataRoot,
} from './fixtures';
import { pdfText } from './pdf';
import { copyRealProjects, hasRealData, realDataPath } from './realData';
import { openDemo } from './surveyJobs';

const draft = 'Survey delivery check';
const fault = 'Volume text write refused by test';
const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));

async function findProject() {
  if (!hasRealData('projects')) return;
  for (const entry of await readdir(realDataPath('projects'), { withFileTypes: true })) {
    if (!entry.isDirectory() || !hasRealData('projects', entry.name, 'survey', 'measurements.json'))
      continue;
    const dir = realDataPath('projects', entry.name);
    const project = ProjectManifest.safeParse(
      await readJson(join(dir, 'manifest.json')).catch(() => null),
    );
    if (
      !project.success ||
      project.data.type !== 'volumetric' ||
      project.data.captures.length !== 1 ||
      !project.data.layers.some((layer) => layer.kind === 'raster' && layer.role === 'dsm')
    )
      continue;
    const file = MeasurementsFile.safeParse(
      await readJson(join(dir, 'survey', 'measurements.json')).catch(() => null),
    );
    if (
      file.success &&
      file.data.measurements.some(
        (m) =>
          m.tool === 'volume' &&
          m.family === 'polygon' &&
          m.series?.some(
            (r) => r.status === 'ok' && !r.carried && r.toCapture === project.data.captures[0]?.id,
          ),
      )
    )
      return { folder: entry.name, id: project.data.id, name: project.data.name };
  }
}

async function session(
  data: DataRoot,
  run: (app: ElectronApplication, win: Page) => Promise<void>,
  args: string[] = [],
) {
  const app = await launchApp(data, PIPELINE_ENV, args);
  try {
    const network = new NetworkGuard();
    await network.attach(app);
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await reportWindow(win);
    try {
      await run(app, win);
    } catch (error) {
      await test.info().attach('failure-screen.png', {
        body: await win.screenshot(),
        contentType: 'image/png',
      });
      await test.info().attach('failure-page.txt', {
        body: await win.locator('body').innerText(),
        contentType: 'text/plain',
      });
      throw error;
    }
    expect(await network.outbound()).toEqual([]);
  } finally {
    await app.close();
  }
}

async function editorOf(win: Page) {
  await win.locator('.sb-nav .nav-item', { hasText: 'Reports' }).first().click();
  await win
    .getByTestId('customer-reports')
    .getByRole('button', { name: 'Open volumetric report' })
    .click({ timeout: 60_000 });
  const editor = win.getByTestId('volumetric-editor');
  const title = editor.getByRole('textbox', { name: 'Title', exact: true });
  await expect(title).toBeVisible({ timeout: 120_000 });
  await expect(editor.getByTestId('volumetric-preview')).toBeVisible({ timeout: 120_000 });
  return { editor, title };
}

async function command(win: Page, query: string, option: RegExp) {
  await win.keyboard.press('Control+k');
  const palette = win.getByRole('dialog', { name: 'Command search' });
  await palette.getByRole('combobox').fill(query);
  await palette.getByRole('option', { name: option }).click();
  await expect(palette).toBeHidden();
}

async function packageDialog(win: Page) {
  await command(win, 'export project package', /Export project package/i);
  const dialog = win.getByTestId('package-export');
  await expect(dialog.getByTestId('pkg-export')).toBeEnabled({ timeout: 60_000 });
  return dialog;
}

async function screenshot(win: Page, name: string) {
  await test.info().attach(name, { body: await win.screenshot(), contentType: 'image/png' });
}

// The only fault is a normal unsuccessful write response on this app's volumetric channel.
// Save dialogs are answered inside the physical copy, even if an export unexpectedly proceeds.
async function refuseWrites(app: ElectronApplication, projectId: string) {
  await app.evaluate(
    ({ ipcMain }, { projectId, error }) => {
      type Handler = (event: unknown, ...args: unknown[]) => unknown;
      const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, Handler> })
        ._invokeHandlers;
      const original = handlers?.get('report:writeText');
      if (!handlers || !original) throw new Error('Missing report:writeText IPC handler');
      const state = {
        attempts: 0,
        restore: () => {
          handlers.set('report:writeText', original);
        },
      };
      Object.assign(globalThis, { __reportWriteFault: state });
      handlers.set('report:writeText', (event, ...args) => {
        const req = args[0] as { projectId?: string; report?: string };
        if (req.projectId !== projectId || req.report !== 'volumetric')
          return original(event, ...args);
        state.attempts++;
        const refusal: IpcResponse<'report:writeText'> = { ok: false, error };
        return refusal;
      });
    },
    { projectId, error: fault },
  );
}

async function chooseFile(app: ElectronApplication, path: string) {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
  }, path);
}

async function exported(win: Page) {
  const toast = win.getByTestId('export-toast-message').last();
  await expect(toast).toContainText(/saved to|no pictures|could not|failed|not |stopped/i, {
    timeout: 600_000,
  });
  await expect(toast).toContainText(/saved to/i);
  await win.getByRole('button', { name: 'Dismiss', exact: true }).last().click();
}

async function refused(win: Page) {
  await expect(win.getByTestId('export-toast-message').last()).toContainText(fault, {
    timeout: 60_000,
  });
  await win.getByRole('button', { name: 'Dismiss', exact: true }).last().click();
}

test('@realdata failed report text blocks delivery until the preserved draft reaches disk', async () => {
  test.setTimeout(1_800_000);
  const project = await findProject();
  test.skip(!project, 'Needs a single-date volumetric project with native measured stock');
  if (!project) return;
  const data = await copyRealProjects([project.folder], { link: false });
  try {
    expect(data.stats.linked).toBe(0);
    const out = join(data.base, 'delivery');
    await mkdir(out);
    const pdf = join(out, 'report.pdf');
    const html = join(out, 'report.html');
    const archive = join(out, 'survey.aio');
    const record = join(data.projectDir, 'report', 'volumetric.json');
    const original = await readFile(record, 'utf8').catch((e: unknown) => {
      if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return null;
      throw e;
    });
    await session(data, async (app, win) => {
      await openDemo(win, project.name, project.id);
      const { editor, title } = await editorOf(win);
      expect(await title.inputValue()).not.toBe(draft);
      await refuseWrites(app, project.id);
      await title.fill(draft);
      await title.blur();
      await expect(editor.locator('.nar-h').getByRole('alert')).toContainText(fault, {
        timeout: 30_000,
      });
      await screenshot(win, 'text-save-refused.png');
      await chooseFile(app, pdf);
      await editor.getByRole('button', { name: 'Export PDF', exact: true }).click();
      await refused(win);
      await chooseFile(app, html);
      await editor.getByRole('button', { name: 'Export HTML', exact: true }).click();
      await refused(win);
      await editor.getByRole('button', { name: 'Back to the reports' }).click();
      await expect(editor).toHaveCount(0);

      await chooseFile(app, pdf);
      await command(win, 'volumetric report', /Export the volumetric report as PDF/i);
      await expect(win.getByTestId('export-toast-message').last()).toContainText(fault);
      await screenshot(win, 'palette-refused.png');
      await refused(win);
      await win.locator('.sb-nav .nav-item', { hasText: 'Issues' }).click();
      for (const [label, path] of [
        ['Volumetric report (PDF)', pdf],
        ['Volumetric report (HTML)', html],
      ] as const) {
        await chooseFile(app, path);
        await win.getByRole('button', { name: 'Export', exact: true }).click();
        await win
          .getByRole('menu', { name: 'Export', exact: true })
          .getByRole('menuitem', { name: label })
          .click();
        await refused(win);
      }
      await chooseFile(app, archive);
      const dialog = await packageDialog(win);
      await dialog.getByTestId('pkg-export').click();
      await expect(dialog.getByRole('alert').filter({ hasText: fault })).toBeInViewport({
        timeout: 60_000,
      });
      await screenshot(win, 'package-refused.png');
      expect(await readdir(out)).toEqual([]);
      if (original === null)
        await expect(readFile(record)).rejects.toMatchObject({ code: 'ENOENT' });
      else expect(await readFile(record, 'utf8')).toBe(original);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toBeHidden();
      const again = await editorOf(win);
      await expect(again.title).toHaveValue(draft);
      await expect(again.editor.getByTestId('volumetric-preview')).toContainText(draft);
      await screenshot(win, 'draft-reopened.png');
      const attempts = await app.evaluate(() => {
        const state = (
          globalThis as unknown as { __reportWriteFault: { attempts: number; restore: () => void } }
        ).__reportWriteFault;
        state.restore();
        return state.attempts;
      });
      expect(attempts).toBeGreaterThan(0);

      await chooseFile(app, pdf);
      await command(win, 'volumetric report', /Export the volumetric report as PDF/i);
      await exported(win);
      const file = ReportTextFile.parse(await readJson(record));
      expect(file.parts.title?.versions.at(-1)).toMatchObject({ text: draft, source: 'user' });
      const cover = (await pdfText(pdf, [1])).text.get(1) ?? '';
      expect(cover.replace(/\s/g, '').toLowerCase()).toContain(
        draft.replace(/\s/g, '').toLowerCase(),
      );
      await chooseFile(app, html);
      await again.editor.getByRole('button', { name: 'Export HTML', exact: true }).click();
      await exported(win);
      const markup = await readFile(html, 'utf8');
      expect(markup).toContain('<div class="vr-print">');
      expect(markup.slice(markup.indexOf('<div class="vr-print">'))).toContain(draft);
      await test
        .info()
        .attach('recovered-report.pdf', { path: pdf, contentType: 'application/pdf' });
      await test.info().attach('recovered-report.html', { path: html, contentType: 'text/html' });
      await test.info().attach('recovery.json', {
        body: JSON.stringify({
          attempts,
          linked: data.stats.linked,
          title: draft,
          blockedOutputs: 0,
          refusedRoutes: [
            'editor PDF',
            'editor HTML',
            'palette PDF',
            'menu PDF',
            'menu HTML',
            'package',
          ],
        }),
        contentType: 'application/json',
      });
    });

    await session(data, async (app, win) => {
      await openDemo(win, project.name, project.id);
      const reopened = await editorOf(win);
      await expect(reopened.title).toHaveValue(draft);
      await expect(reopened.editor.getByTestId('volumetric-preview')).toContainText(draft);
      await screenshot(win, 'saved-after-restart.png');
      await chooseFile(app, archive);
      const dialog = await packageDialog(win);
      await dialog.getByTestId('pkg-export').click();
      await expect(dialog.getByTestId('pkg-done')).toBeVisible({ timeout: 480_000 });
      // the footer's button; the icon in the corner carries the same name
      await dialog.getByText('Close', { exact: true }).click();
    });
    // the package carries exactly the text on disk, and none of its side files
    const zip = await openZip(archive);
    expect((await zip.read('report/volumetric.json')).equals(await readFile(record))).toBe(true);
    const names = [...zip.entries.keys()].sort();
    expect(names.filter((n) => /\.(bak|tmp|part)$|^(journal|jobs)\//.test(n))).toEqual([]);
    await test.info().attach('package-files.json', {
      body: JSON.stringify(names, null, 2),
      contentType: 'application/json',
    });

    const recipient = {
      base: data.base,
      root: join(data.base, 'recipient-data'),
      userData: join(data.base, 'recipient-profile'),
      projectId: '',
      projectDir: '',
    };
    await mkdir(recipient.root);
    await session(
      recipient,
      async (_, win) => {
        await expect(win.getByTestId('readonly-chip')).toHaveText('Read-only package', {
          timeout: 120_000,
        });
        await win.getByTestId('welcome-start').click();
        const delivered = await editorOf(win);
        await expect(delivered.title).toHaveValue(draft);
        await expect(delivered.title).not.toBeEditable();
        await expect(delivered.editor.getByTestId('volumetric-preview')).toContainText(draft);
        await screenshot(win, 'recipient-report.png');
      },
      [archive],
    );
  } finally {
    await data.dispose();
  }
});
