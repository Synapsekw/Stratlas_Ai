import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEMO_FOLDER, expect, launchApp, NetworkGuard, test } from './fixtures';
import {
  NO_CHAMBER,
  NORTH,
  SOUTH,
  answerSaveDialogs,
  confirmChamberFinding,
  hasChamber,
  issueRegister,
  issueRowIn,
  issuesOf,
  manifestOf,
  nav,
  openChamber,
  spaceNamed,
} from './confinedSpace';

test.describe('Confined space delivery', () => {
  test.skip(!hasChamber(), NO_CHAMBER);
  test.use({ appEnv: { QUADRION_DEMO: DEMO_FOLDER, QUADRION_E2E_AUTOFOLD: '1' } });

  test('issues one approved finding and opens its scoped package in a clean Player', async ({
    win,
    app,
    dataRoot,
  }) => {
    test.setTimeout(300_000);
    const root = await openChamber(win);
    const project = await manifestOf(root);
    const north = spaceNamed(project, NORTH);
    const south = spaceNamed(project, SOUTH);
    const issues = await issuesOf(root);
    const finding = (code: string) => {
      const issue = issues.find((i) => i.code === code);
      if (!issue) throw new Error('Missing demo finding ' + code);
      return win.getByTestId('delivery-finding-' + issue.id);
    };
    const out = join(dataRoot.base, 'delivery');
    await mkdir(out);
    await answerSaveDialogs(app, out);
    await nav(win, 'Reports').click();
    const prepare = win.getByTestId('prepare-delivery');
    const issue = win.getByTestId('delivery-issue');
    await prepare.click();
    await expect(finding('F01')).toHaveCount(0);
    await expect(issue).toBeDisabled();
    await expect(issue).toBeInViewport({ ratio: 1 });
    await win
      .getByTestId('delivery-panel')
      .getByRole('button', { name: 'Close', exact: true })
      .click();

    const register = await issueRegister(win);
    for (const code of ['F01', 'F02', 'F03']) await confirmChamberFinding(win, register, code);
    await register.getByLabel('Select all shown').check();
    await register.getByLabel('Set status').selectOption('approved');
    await issueRowIn(register, 'F01').click();
    await win.getByTestId('review-kind').selectOption('video');
    const reason = 'No video was recorded for this finding. Use its still photographs.';
    await win.getByTestId('review-reason').fill(reason);
    await win.getByTestId('review-defer').click();
    await expect(win.getByTestId('review-decision')).toContainText(reason);
    await nav(win, 'Reports').click();
    await win.getByTestId('register-scope').selectOption(north.id);
    await prepare.click();
    await expect(win.getByTestId('delivery-room-' + north.id)).toBeChecked();
    await expect(win.getByTestId('delivery-room-' + south.id)).not.toBeChecked();
    await expect(finding('F01')).toBeChecked();
    await expect(finding('F04')).toHaveCount(0);
    await finding('F02').uncheck();
    await finding('F03').uncheck();
    await expect(win.getByTestId('delivery-panel')).toContainText(reason);
    for (const [field, value] of Object.entries({
      reportId: 'Inspection-01',
      preparedBy: 'Demo inspector',
      reviewedBy: 'Demo reviewer',
      approvedBy: 'Demo approver',
      reason: 'Initial issue for North room',
    }))
      await win.getByTestId('delivery-' + field).fill(value);
    await expect(issue).toBeDisabled();
    await win.getByTestId('delivery-confirm-issue').check();
    await issue.click();
    const status = win.getByTestId('delivery-status');
    const error = win.getByTestId('delivery-error');
    await expect(status.or(error)).toHaveText('Revision issued', { timeout: 150_000 });
    await expect(win.getByTestId('delivery-revision').locator('option:checked')).toContainText(
      'Rev 1',
    );
    const preview = win.getByTestId('delivery-preview');
    const deliver = win.getByTestId('delivery-export');
    const files = win.getByTestId('delivery-files');
    await expect(deliver).toBeDisabled();
    await win.getByTestId('delivery-videos').uncheck();
    await preview.click();
    await expect(files.or(error)).toContainText('-Report.pdf', { timeout: 30_000 });
    await expect(files).toContainText('-Register.pdf');
    await expect(files).toContainText('-Findings.csv');
    await expect(files).not.toContainText(south.id);
    await win.getByTestId('delivery-paths').uncheck();
    await expect(files).toHaveCount(0);
    await expect(deliver).toBeDisabled();
    await preview.click();
    await expect(deliver).toBeEnabled({ timeout: 30_000 });
    await expect(deliver).toBeInViewport({ ratio: 1 });
    await deliver.click();
    await expect(status.or(error)).toContainText('.aio', { timeout: 60_000 });
    const archive = (await readdir(out)).find((name) => name.endsWith('.aio'));
    if (!archive) throw new Error('No delivery package saved');

    const customer = {
      ...dataRoot,
      root: join(dataRoot.base, 'player-data'),
      userData: join(dataRoot.base, 'player-profile'),
      projectId: '',
      projectDir: '',
    };
    await mkdir(customer.root);
    const network = new NetworkGuard();
    const player = await launchApp(customer, {}, [join(out, archive)]);
    try {
      await network.attach(player);
      await answerSaveDialogs(player, out);
      const page = await player.firstWindow();
      await expect(page.getByTestId('readonly-chip')).toContainText('Read-only package', {
        timeout: 30_000,
      });
      await nav(page, 'Reports').click();
      await expect(page.getByTestId('prepare-delivery')).toHaveCount(0);
      const panel = page.getByTestId('delivery-player');
      await expect(panel).toContainText('Inspection-01 · Rev 1');
      await expect(page.getByTestId('delivery-player-omitted')).toBeVisible();
      for (const suffix of ['-Report.pdf', '-Register.pdf', '-Findings.csv']) {
        await panel.getByRole('button').filter({ hasText: suffix }).click();
        await expect(panel.getByRole('status')).toContainText(suffix);
        await expect(panel.getByRole('status')).toContainText('Saved to');
      }
      const csv = (await readdir(out)).find((name) => name.endsWith('-Findings.csv'));
      if (!csv) throw new Error('No issued CSV saved');
      const contents = await readFile(join(out, csv), 'utf8');
      expect(contents).toContain('F01');
      expect(contents).not.toMatch(/\bF0[2-6]\b/);
      const deliveredIssues = await issueRegister(page);
      await expect(issueRowIn(deliveredIssues, 'F01')).toBeVisible();
      await expect(deliveredIssues.getByRole('row')).toHaveCount(1);
      await expect(page.getByTestId('review-queue')).toHaveCount(0);
      expect(await network.outbound()).toEqual([]);
    } finally {
      await player.close();
    }
  });
});
