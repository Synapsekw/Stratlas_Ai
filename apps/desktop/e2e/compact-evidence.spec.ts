import { test, expect, DEMO_FOLDER } from './fixtures';
import { hasChamber, issueRegister, issueRowIn, issuesOf, openChamber, nav } from './confinedSpace';
import { audit } from './a11y';

test.use({ appEnv: { QUADRION_DEMO: DEMO_FOLDER, QUADRION_E2E_AUTOFOLD: '1' } });
test('compact inspection keeps the finding action, evidence and video clock readable', async ({
  win,
}) => {
  test.skip(!hasChamber(), 'Build the synthetic chamber first.');
  test.setTimeout(120000);
  await win.setViewportSize({ width: 1100, height: 720 });
  const root = await openChamber(win);
  const filmed = (await issuesOf(root)).find((i) => i.external?.video?.t === 39);
  if (!filmed) throw new Error('No demo finding at 39 seconds');
  const register = await issueRegister(win);
  await issueRowIn(register, filmed.code).click();
  const open = win.getByTestId('fly-video-open').first();
  await expect.soft(open).toBeInViewport({ ratio: 1, timeout: 2000 });
  const caps = win.locator('.ic-strip .ic-cap');
  await expect(caps.first()).toBeVisible();
  expect
    .soft(
      await caps.evaluateAll((nodes) =>
        nodes.every((n) => n.clientHeight <= 22 && n.scrollWidth <= n.clientWidth),
      ),
    )
    .toBe(true);
  await open.click();
  const tile = win.locator('[data-video-window]').first();
  await expect(tile).toBeVisible();
  const clock = tile.locator('[data-hud="timecode"]');
  await expect(clock).toBeVisible();
  const docked = win.locator('.ic-strip .ic-cap');
  await expect(docked.first()).toBeVisible();
  expect(
    await docked.evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth)),
  ).toBe(true);
  await expect.soft(tile.locator('[data-hud="heading"]')).toBeHidden({ timeout: 2000 });
  expect
    .soft(
      await tile.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const clock = el.querySelector('[data-hud="timecode"]')?.getBoundingClientRect();
        return !!clock && clock.left >= rect.left && clock.right <= rect.right;
      }),
    )
    .toBe(true);
  await expect
    .poll(() =>
      tile
        .locator('video')
        .first()
        .evaluate((v: HTMLVideoElement) => Math.round(v.currentTime)),
    )
    .toBe(39);
  await nav(win, 'Reports').click();
  const preview = win.getByTestId('register-preview');
  await expect(preview).toBeVisible({ timeout: 4000 });
  await expect(preview).toContainText('All spaces');
  await preview.getByRole('button').click();
  await expect(win.getByTestId('register-scope')).toBeFocused();
  expect(await audit(win)).toEqual([]);
});
