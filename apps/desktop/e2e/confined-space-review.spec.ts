import { DEMO_FOLDER, expect, test } from './fixtures';
import {
  NO_CHAMBER,
  SOUTH,
  confirmChamberFinding,
  hasChamber,
  issueRegister,
  issueRowIn,
  manifestOf,
  nav,
  openChamber,
  spaceNamed,
} from './confinedSpace';

test.describe('Confined space evidence and decisions', () => {
  test.skip(!hasChamber(), NO_CHAMBER);
  test.use({ appEnv: { QUADRION_DEMO: DEMO_FOLDER, QUADRION_E2E_AUTOFOLD: '1' } });

  test('only explicit confirmations enter the defect count and can be reversed', async ({
    win,
  }) => {
    await openChamber(win);
    const register = await issueRegister(win);
    const filter = win.getByTestId('record-filter');
    await issueRowIn(register, 'F02').click();
    await win.getByTestId('keep-reference').click();
    await expect(win.getByTestId('record-kind')).toHaveText('Reference photo');
    await confirmChamberFinding(win, register, 'F01');
    await filter.selectOption('confirmed');
    await expect(issueRowIn(register, 'F01')).toBeVisible();
    await expect(issueRowIn(register, 'F02')).toHaveCount(0);
    await filter.selectOption('reference');
    await expect(issueRowIn(register, 'F02')).toBeVisible();
    await expect(issueRowIn(register, 'F01')).toHaveCount(0);
    await filter.selectOption('all');
    await nav(win, 'Reports').click();
    const review = win.getByTestId('report-review');
    await expect(review).toContainText('Observations 4 · References 1 · Confirmed defects 1');
    await issueRowIn(await issueRegister(win), 'F01').click();
    await win.getByTestId('reopen-observation').click();
    await expect(win.getByTestId('record-kind')).toHaveText('Observation');
    await nav(win, 'Reports').click();
    await expect(review).toContainText('Observations 5 · References 1 · Confirmed defects 0');
  });

  test('a report count opens the right records and a decision stays in its room', async ({
    win,
  }) => {
    const root = await openChamber(win);
    const south = spaceNamed(await manifestOf(root), SOUTH);
    const register = await issueRegister(win);
    const search = register.getByRole('searchbox');
    await search.fill('F01');
    await nav(win, 'Reports').click();
    const unplaced = win.getByTestId('review-count-unplaced');
    await expect(unplaced.locator('b')).toHaveText('2');
    await unplaced.click();
    await expect(issueRowIn(register, 'F03')).toBeVisible();
    await win.getByTestId('review-room').selectOption(south.id);
    await expect(register.getByRole('row')).toHaveCount(1);
    await issueRowIn(register, 'F06').click();
    await expect(win.getByTestId('review-kind')).toHaveValue('unplaced');
    const defer = win.getByTestId('review-defer');
    await expect(defer).toBeDisabled();
    const reason = 'Awaiting confirmation of the wall position.';
    await win.getByTestId('review-reason').fill(reason);
    await defer.click();
    await expect(unplaced.locator('b')).toHaveText('0');
    await win.getByTestId('review-state').selectOption('deferred');
    await issueRowIn(register, 'F06').click();
    await expect(win.getByTestId('review-decision')).toContainText(reason);
    await nav(win, 'Reports').click();
    await expect(unplaced.locator('b')).toHaveText('1');
    await expect(win.getByTestId('review-count-draft').locator('b')).toHaveText('6');
  });

  test('save, recall and clear a camera without losing the physical reference', async ({ win }) => {
    await openChamber(win);
    const register = await issueRegister(win);
    await issueRowIn(register, 'F02').click();
    const component = win.getByTestId('inspection-component');
    await component.fill('Inlet pipe');
    await win.getByTestId('inspection-landmark').fill('Access ladder');
    await win.getByTestId('inspection-station').fill('2 m above floor');
    await issueRowIn(register, 'F03').click();
    await expect(component).toHaveValue('');
    await expect(win.getByTestId('inspection-save-view')).toHaveCount(0);
    await issueRowIn(register, 'F02').click();
    await expect(component).toHaveValue('Inlet pipe');
    await win.getByRole('button', { name: 'Show in the scene', exact: true }).click();
    const save = win.getByTestId('inspection-save-view');
    const show = win.getByTestId('inspection-show-view');
    await expect(save).toBeVisible();
    await win.getByRole('button', { name: 'Fly to the issue', exact: true }).click();
    // Scene loading and the camera flight may still be in progress on a software GPU.
    await expect(async () => {
      await save.click();
      await expect(show).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20000 });
    await show.click();
    await win.getByTestId('inspection-reset-view').click();
    await expect(show).toHaveCount(0);
    await expect(win.getByTestId('inspection-landmark')).toHaveValue('Access ladder');
    await expect(win.getByTestId('inspection-station')).toHaveValue('2 m above floor');
  });

  test('add a second snapshot, change the lead and keep the inspector action across cards', async ({
    win,
  }) => {
    await openChamber(win);
    const register = await issueRegister(win);
    await issueRowIn(register, 'F02').click();
    const evidence = win.getByTestId('inspection-evidence');
    const selected = evidence.locator('[data-included="true"]');
    await expect(selected).toHaveCount(3);
    const other = evidence.locator('[data-included="false"]').first();
    const id = await other.getAttribute('data-photo');
    if (!id) throw new Error('No second snapshot');
    await other.getByTestId('inspection-include').check();
    await expect(selected).toHaveCount(4);
    const added = evidence.locator(`[data-photo="${id}"]`);
    await added.getByTestId('inspection-lead').click();
    await expect(added.getByTestId('issue-card-photo')).toBeVisible();
    const action = win.getByRole('region', { name: 'Issue F02' }).getByTestId('inspection-action');
    await action.fill('Inspect the seam during the next visit.');
    await issueRowIn(register, 'F01').click();
    await expect(
      win.getByRole('region', { name: 'Issue F01' }).getByTestId('inspection-action'),
    ).toHaveValue('');
    await issueRowIn(register, 'F02').click();
    await expect(action).toHaveValue('Inspect the seam during the next visit.');
    await expect(added.getByTestId('issue-card-photo')).toBeVisible();
    await win.getByTestId('inspection-defaults').click();
    await expect(selected).toHaveCount(3);
    await expect(action).toHaveValue('Inspect the seam during the next visit.');
  });
});
