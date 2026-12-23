import { DEMO_FOLDER, expect, test } from './fixtures';
import {
  NO_CHAMBER,
  SOUTH,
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
    const action = win.getByTestId('inspection-action');
    await action.fill('Inspect the seam during the next visit.');
    await issueRowIn(register, 'F01').click();
    await expect(action).toHaveValue('');
    await issueRowIn(register, 'F02').click();
    await expect(action).toHaveValue('Inspect the seam during the next visit.');
    await expect(added.getByTestId('issue-card-photo')).toBeVisible();
    await win.getByTestId('inspection-defaults').click();
    await expect(selected).toHaveCount(3);
    await expect(action).toHaveValue('Inspect the seam during the next visit.');
  });
});
