import { mkdir, readdir, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, DEMO_FOLDER } from './fixtures';
import {
  answerSaveDialogs,
  confirmChamberFinding,
  hasChamber,
  NO_CHAMBER,
  openChamber,
  nav,
  issuesOf,
  issueRegister,
  issueRowIn,
  manifestOf,
  spaceNamed,
  NORTH,
  showSpace,
  SOUTH,
} from './confinedSpace';
import { pdfText } from './pdf';
import { openSection } from './panel';

test.describe('Confined space review integrity', () => {
  test.skip(!hasChamber(), NO_CHAMBER);
  test.use({ appEnv: { QUADRION_DEMO: DEMO_FOLDER, QUADRION_E2E_AUTOFOLD: '1' } });
  test('switching rooms closes the picked photo and restores the 3D view in either direction', async ({
    win,
  }) => {
    const root = await openChamber(win);
    const m = await manifestOf(root);
    const issues = await issuesOf(root);
    const north = spaceNamed(m, NORTH);
    const south = spaceNamed(m, SOUTH);
    const stage = win.locator('.stage');
    const photo = win.getByTestId('evidence-photo');
    const card = win.getByTestId('issue-card');
    for (const [from, to] of [
      [north, south],
      [south, north],
    ] as const) {
      // Pin labels pass pointer events through to the 3D canvas.
      const label = win.locator('.ann-pin-labels > div[data-kind="code"]:visible').first();
      await expect(label).toBeVisible();
      const code = await label.textContent();
      const issue = issues.find((i) => i.code === code && i.space === from.id);
      if (!issue) throw new Error('Expected a finding in the current room');
      const rect = await label.boundingBox();
      if (!rect) throw new Error('Missing finding label');
      await win.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await expect(photo).toHaveAttribute('data-issue', issue.id);
      await expect(card).toHaveAttribute('data-issue', issue.id);
      // A UUID must not push actions under the workbench at the smallest desktop size.
      const actions = photo.locator('.photo-actions button');
      await expect(actions).toHaveCount(4);
      await expect
        .poll(() =>
          actions.evaluateAll((buttons) =>
            buttons.every((button) => {
              const r = button.getBoundingClientRect();
              return button.contains(
                document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
              );
            }),
          ),
        )
        .toBe(true);
      const id = photo.getByTestId('evidence-photo-id');
      await id.focus();
      expect(await win.evaluate(() => window.getSelection()?.toString())).toBe(
        await id.textContent(),
      );
      await showSpace(win, to);
      await expect(photo).toHaveCount(0);
      await expect(card).toHaveCount(0);
      await expect(stage).toHaveAttribute('data-mode', '3d');
    }
  });

  test('cuts the scan through the finding, restores the room cut and returns to an overview', async ({
    win,
  }) => {
    const rootOfChamber = await openChamber(win);
    const m = await manifestOf(rootOfChamber);
    const reg = await issueRegister(win);
    await issueRowIn(reg, 'F01').click();
    const card = win.getByTestId('issue-card');
    await card.getByRole('button', { name: 'Show in the scene' }).click();
    const overview = win.getByTestId('inspection-overview');
    await expect(overview).toBeVisible();
    const legend = win.locator('[data-component="elevation-legend"]');
    await expect(legend).toContainText('Finding ±3 m');
    const scale = win.getByTestId('elevation-scope');
    await scale.click();
    await expect(legend).toContainText('Whole room');
    await scale.click();
    await expect(legend).toContainText('Finding ±3 m');
    // The requested camera must win over the overview saved on leaving Scene.
    const cloud = (await issuesOf(rootOfChamber))
      .find((i) => i.code === 'F01')
      ?.sightings.find((s) => s.on === 'pointcloud');
    if (!cloud?.geom.p) throw new Error('Expected a placed finding');
    const target = cloud.geom.p;
    await expect
      .poll(() =>
        win.evaluate((expected) => {
          const api = (
            window as unknown as { __stratlas: { stage(): { saveView(): { target: number[] } } } }
          ).__stratlas;
          const at = api.stage().saveView().target;
          return Math.hypot(...expected.map((x, n) => x - (at[n] ?? Infinity)));
        }, target),
      )
      .toBeLessThan(0.005);
    const section = await openSection(win, 'layers', 'layers.cutaway');
    await expect(section.getByRole('button', { name: 'Transparent', exact: true })).toHaveCount(0);
    await section.getByRole('button', { name: 'Cut', exact: true }).click();
    await section.getByRole('button', { name: 'Horizontal', exact: true }).click();
    const through = section.getByTestId('section-through-finding');
    await expect(through).toContainText('F01');
    await through.click();
    const offset = section.getByTestId('section-offset');
    const value = await offset.inputValue();
    const clear = win.getByTestId('clear-section');
    await expect(clear).toBeVisible();
    await showSpace(win, spaceNamed(m, SOUTH));
    await expect(clear).toHaveCount(0);
    await expect(overview).toHaveCount(0);
    await expect(win.locator('.ann-pin-labels [data-kind="code"]').first()).toBeVisible();
    await showSpace(win, spaceNamed(m, NORTH));
    await expect(clear).toBeVisible();
    await openSection(win, 'layers', 'layers.cutaway');
    await expect(offset).toHaveValue(value);
    await clear.click();
    await expect(clear).toHaveCount(0);
    await issueRowIn(await issueRegister(win), 'F02').click();
    await card.getByRole('button', { name: 'Show in the scene' }).click();
    await overview.click();
    await expect(overview).toHaveCount(0);
  });

  test('keeps the selected photo section in view while stepping and restores the scan layout', async ({
    win,
  }) => {
    await openChamber(win);
    const reg = await issueRegister(win);
    const card = win.getByTestId('issue-card');
    const photo = card.getByTestId('issue-card-photo');
    const heading = card.locator('.ic-h h2');
    await win.getByTestId('review-next').click();
    await expect(heading).toHaveText('F01');
    await card.getByTestId('finding-jump-photos').click();
    await expect(photo).toBeInViewport();
    await win.keyboard.press('j');
    await expect(heading).toHaveText('F02');
    await expect(card.locator('.ic-ev').first()).toBeFocused();
    await expect(photo).toBeInViewport();
    // The button owns the click even when decoding replaces the preview mid-press.
    await expect
      .poll(() =>
        photo.evaluate((el) => {
          const b = el.getBoundingClientRect();
          return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === el;
        }),
      )
      .toBe(true);
    await photo.click();
    await expect(win.getByTestId('lightbox')).toBeVisible();
    await win.keyboard.press('Escape');
    await card.getByTestId('finding-jump-photos').click();
    await win.keyboard.press('k');
    await expect(heading).toHaveText('F01');
    await card.getByTestId('finding-jump-measure').click();
    await expect(card.getByTestId('inspection-measurement')).toBeInViewport();
    await card.getByTestId('finding-jump-location').click();
    await expect(card.getByTestId('inspection-component')).toBeInViewport();
    await card.getByTestId('finding-jump-edit').click();
    const title = card.locator('.ic-edit input').first();
    await expect(title).toBeInViewport();
    await title.press('End');
    await title.press('j');
    await title.press('k');
    await expect(heading).toHaveText('F01');
    await title.press('Backspace');
    await title.press('Backspace');
    await card.locator('.ic-edit summary').click();
    await card.getByTestId('finding-jump-review').click();
    await card.getByRole('button', { name: 'Show in the scene' }).click();
    const strip = win.getByTestId('bottom-strip');
    const focus = win.getByTestId('focus-scan');
    await expect(strip).toBeVisible();
    await focus.click();
    await expect(focus).toHaveAttribute('aria-pressed', 'true');
    await expect(strip).toBeHidden();
    await win.keyboard.press('Shift+f');
    await expect(focus).toHaveAttribute('aria-pressed', 'false');
    await expect(strip).toBeVisible();
    await expect(heading).toHaveText('F01');
    await nav(win, 'Issues').click();
    await expect(reg).toBeVisible();
    await expect(heading).toHaveText('F01');
  });

  test('card navigation wraps in the room and checks cannot carry into another room', async ({
    win,
  }) => {
    const root = await openChamber(win);
    const m = await manifestOf(root);
    const south = spaceNamed(m, SOUTH);
    const reg = await issueRegister(win);
    const issues = await issuesOf(root);
    const card = win.getByTestId('issue-card');
    await issueRowIn(reg, 'F03').click();
    await expect(card.getByTestId('issue-card-pos')).toHaveText('3 of 3');
    await card.getByRole('button', { name: 'Next issue' }).click();
    await expect(card).toHaveAttribute(
      'data-issue',
      issues.find((i) => i.code === 'F01')?.id ?? 'missing',
    );
    await reg.getByLabel('Select all shown').check();
    await showSpace(win, south);
    await expect(issueRowIn(reg, 'F04')).toBeVisible();
    await expect(reg.getByLabel('Set status')).toBeHidden();
    await reg.getByLabel('Select all shown').check();
    await reg.getByLabel('Set status').selectOption('approved');
    await expect
      .poll(async () => (await issuesOf(root)).map((i) => [i.id, i.status]))
      .toEqual(issues.map((i) => [i.id, i.space === south.id ? 'approved' : i.status]));
    await reg.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect
      .poll(async () => (await issuesOf(root)).map((i) => i.status))
      .toEqual(issues.map((i) => i.status));
  });

  test('a failed backup stops both PDFs, CSV and packages, then the same edits can be saved and printed', async ({
    app,
    win,
    dataRoot,
  }) => {
    test.setTimeout(180000);
    const root = await openChamber(win);
    const north = spaceNamed(await manifestOf(root), NORTH);
    const reg = await issueRegister(win);
    const out = join(dataRoot.base, 'exports');
    await mkdir(out);
    await answerSaveDialogs(app, out);
    // On the disposable demo copy only, make the first backup unwritable.
    const backup = join(root, 'issues.json.bak');
    await mkdir(backup);
    for (const code of ['F01', 'F02', 'F03']) await confirmChamberFinding(win, reg, code);
    await reg.getByLabel('Select all shown').check();
    await reg.getByLabel('Set status').selectOption('approved');
    await expect(reg.locator('.ann-save')).toHaveText('Not saved', { timeout: 20000 });
    const failed = async () => {
      await expect(win.getByTestId('export-toast-message').last()).toContainText('Export stopped', {
        timeout: 20000,
      });
      await win.getByRole('button', { name: 'Dismiss' }).last().click();
      await expect(win.getByTestId('export-toast-message')).toHaveCount(0);
    };
    await win.getByRole('button', { name: 'Export', exact: true }).click();
    await win.getByRole('menuitem', { name: /Issues CSV/ }).click();
    await failed();
    await nav(win, 'Reports').click();
    const report = win.getByTestId('register-report');
    await report.getByTestId('register-scope').selectOption(north.id);
    const registerPdf = report.getByRole('button', { name: 'Export issue register PDF' });
    await registerPdf.click();
    await failed();
    await win.getByRole('button', { name: 'Export project report PDF' }).click();
    await failed();
    await win.getByTestId('export-package').click();
    const dialog = win.getByTestId('package-export');
    await dialog.getByTestId('pkg-export').click();
    await expect(dialog.getByRole('alert').filter({ hasText: 'Export stopped' })).toBeVisible({
      timeout: 20000,
    });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await readdir(out)).toEqual([]);
    expect((await issuesOf(root)).every((i) => i.status === 'draft')).toBe(true);
    await rmdir(backup);
    await registerPdf.click();
    await expect(win.getByTestId('export-toast-message').last()).toContainText(
      '3 issues saved to',
      { timeout: 120000 },
    );
    const updated = await issuesOf(root);
    expect(
      updated
        .filter((i) => i.status === 'approved')
        .map((i) => i.code)
        .sort(),
    ).toEqual(['F01', 'F02', 'F03']);
    const pdf = await pdfText(join(out, 'Demo-chamber-issue-register.pdf'), [4, 5, 6, 7]);
    const details = [...pdf.text.values()].join('').replace(/\s+/g, '').toLowerCase();
    expect(details).toContain('statusapproved');
    expect(details).not.toContain('statusdraft');
    expect(details).not.toContain('f04');
  });
});
