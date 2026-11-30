import { ProjectManifest } from '@aio/schema';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import {
  expect,
  hasPdal,
  hasPipelinePython,
  PIPELINE_ENV,
  processingChip,
  test,
  tinyManifest,
  VENV_PYTHON,
} from './fixtures';
import { ffmpegReady } from './walkFixture';

/**
 * The flight videos of a Flyability Inspector import (confined-space plan, item 49, decisions D14
 * and F4), on the synthetic export with its test-pattern videos (python/tests/flyability_synth.py
 * `--videos`; nothing filmed): flight A has a main camera recording split in two files and a
 * thermal video, flight B has none.
 *
 * - The picker offers the videos with their size; the import ends without waiting for a copy;
 *   **What arrived** says the videos are being prepared, with how many are ready, then says
 *   nothing more once each has its copy; the copies are video layers of the space.
 * - A finding opens its flight's video at its moment in the video player, also the finding whose
 *   moment lies in the second file of the recording.
 * - A copy that cannot be made (the export's video file is empty) is said so, in **What arrived**
 *   and on the finding's card, and nothing is offered to open.
 *
 * Needs the pipeline Python, PDAL (the import's clouds) and ffmpeg; skips with the reason
 * otherwise. Run it the CI way (CONTRIBUTING.md, "End to end the way CI runs it").
 */
const SYNTH = join(import.meta.dirname, '..', '..', '..', 'python', 'tests', 'flyability_synth.py');
const REPO = join(import.meta.dirname, '..', '..', '..');

interface Synth {
  root: string;
  inspection_id: string;
  flight_ids: string[];
  poi_ids: string[];
  snapshot_ids: string[];
  video_second: Record<string, number>;
}
interface IssueLite {
  id: string;
  code: string;
  external?: { poi: string; flight?: string; video?: { layer: string; t: number } };
}

let scratch = '';
let filmed: Synth;
let plain: Synth;

/**
 * The gate of the video copies (QUADRION_TEST_VIDEO_HOLD, CONTRIBUTING.md): while this file is
 * there a copy job waits before its last copy, so the case sees the copies at work without racing.
 */
const VIDEO_HOLD = join(tmpdir(), `fly-video-hold-${String(process.pid)}`);

test.describe('Flyability Inspector import, the flight videos', () => {
  test.skip(!hasPipelinePython(), `no Python with aio_pipelines at ${VENV_PYTHON}`);
  test.skip(!hasPdal(), 'the clouds need PDAL (AIO_PDAL)');
  test.skip(!ffmpegReady(), 'the videos need ffmpeg with libx264 on the PATH');
  // the copies are made on the CPU, as on a computer without a graphics card
  test.use({
    appEnv: {
      ...PIPELINE_ENV,
      QUADRION_VIDEO_ENCODER: 'libx264',
      QUADRION_TEST_VIDEO_HOLD: VIDEO_HOLD,
    },
  });

  test.beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'aio-fly-video-'));
    const synth = (dir: string, ...more: string[]): Synth =>
      JSON.parse(
        execFileSync(VENV_PYTHON, ['-I', SYNTH, join(scratch, dir), '--points', '400', ...more], {
          cwd: REPO,
          encoding: 'utf8',
        }).trim(),
      ) as Synth;
    // a picture large enough that the copy takes a few seconds: it is watched being made
    filmed = synth('filmed', '--videos', '--video-size', '1280x720', '--video-rate', '30');
    plain = synth('plain');
  });

  test.afterAll(async () => {
    await rm(VIDEO_HOLD, { force: true });
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  test.beforeEach(async ({ dataRoot }) => {
    const m = ProjectManifest.parse({ ...tinyManifest(), layers: [] });
    await writeFile(join(dataRoot.projectDir, 'manifest.json'), JSON.stringify(m, null, 2));
  });

  const manifestOf = async (dir: string) =>
    ProjectManifest.parse(JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')));
  const findingsOf = async (dir: string): Promise<IssueLite[]> => {
    try {
      const raw = JSON.parse(await readFile(join(dir, 'issues.json'), 'utf8')) as {
        issues: IssueLite[];
      };
      return raw.issues.filter((i) => i.external);
    } catch {
      return [];
    }
  };
  const copiesOf = async (dir: string) =>
    (await manifestOf(dir)).spaces?.[0]?.source?.summary?.videos?.copies ?? [];

  async function openPicker(app: ElectronApplication, win: Page, folder: string): Promise<void> {
    await win.getByTestId('project-card').filter({ hasText: 'E2E tiny project' }).first().click();
    await expect(win.getByTestId('crumb-project')).toBeVisible({ timeout: 30_000 });
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, folder);
    await win.locator('.sb-tree .tree-h .caps').click({ button: 'right' });
    await win.getByTestId('ctx-item-project.addInspector').click();
    await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 30_000 });
  }

  /** No job of the project runs any more. */
  async function jobsSettled(win: Page): Promise<void> {
    const running = ['one', 'many'];
    await expect
      .poll(
        async () => {
          if ((await processingChip(win).count()) === 0) return true;
          return !running.includes((await processingChip(win).getAttribute('data-state')) ?? '');
        },
        { timeout: 180_000 },
      )
      .toBe(true);
  }

  /** Keep every text the videos' "being prepared" line shows from now on. */
  async function watchPreparing(win: Page): Promise<void> {
    await win.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { videoLines: string[] }).videoLines = seen;
      const look = () => {
        const text = document.querySelector(
          '[data-testid="import-summary-videos-preparing"]',
        )?.textContent;
        if (text && !seen.includes(text)) seen.push(text);
      };
      new MutationObserver(look).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      look();
    });
  }
  const preparingSeen = (win: Page): Promise<string[]> =>
    win.evaluate(() => (window as unknown as { videoLines: string[] }).videoLines);

  /** The Issues screen's register filtered to one code; its row. */
  async function issueRow(win: Page, code: string) {
    await win.locator('.sb-nav .nav-item', { hasText: 'Issues' }).first().click();
    const register = win.getByTestId('issue-register');
    await register.getByRole('searchbox', { name: 'Search issues' }).fill(code);
    return register.getByRole('row', { name: new RegExp(`^(Select ${code} )?${code} `) });
  }

  test('the videos are prepared after the import, then a finding opens its video at its moment', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(420_000);
    await openPicker(app, win, filmed.root);
    // the picker offers the videos with their size and says how they come
    const tick = win.getByTestId(`inspector-videos-${filmed.inspection_id}`);
    await expect(tick).toBeChecked();
    const row = win.getByTestId(`inspector-row-${filmed.inspection_id}`);
    await expect(row).toContainText(/Flight videos, [\d.]+ [KMGT]?B/);
    await expect(row).toContainText(
      'The app makes a smaller copy of each video in the background.',
    );
    const lines = await win
      .getByTestId(`inspector-arrive-${filmed.inspection_id}`)
      .locator('li')
      .allTextContents();
    expect(lines.at(-1)).toMatch(/^2 videos: 1 main camera, 1 thermal, [\d.]+ [KMGT]?B$/);
    await expect(win.getByTestId('inspector-summary')).toContainText('2 videos');

    await watchPreparing(win);
    // the copies wait before the last one until the summary has been seen saying so
    await writeFile(VIDEO_HOLD, 'hold');
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();

    // the import ends with its findings and without a copy: the card names what arrived
    const card = win.getByTestId('import-arrived');
    await expect(card).toBeVisible({ timeout: 240_000 });
    await expect(card.getByTestId('import-counts')).toContainText('2 videos');
    await card.getByTestId('import-what-arrived').click();
    const summary = win.getByTestId('import-summary');
    await expect(summary).toBeVisible();
    await expect(summary.getByTestId('import-summary-row-videos').locator('td').first()).toHaveText(
      '2',
    );
    // while the copies are made the summary says so, with how many are ready
    await expect
      .poll(async () => (await preparingSeen(win)).length, { timeout: 120_000 })
      .toBeGreaterThan(0);
    await rm(VIDEO_HOLD, { force: true });
    for (const text of await preparingSeen(win))
      expect(text).toMatch(
        /^[01] of 2 videos are ready, and the copies are \d+ % made\. Each video plays once its copy is made\.$/,
      );
    // then each video has its copy: nothing more is said, and nothing is offered to prepare
    await expect
      .poll(async () => (await copiesOf(dataRoot.projectDir)).map((c) => c.state), {
        timeout: 180_000,
      })
      .toEqual(['ready', 'ready']);
    await jobsSettled(win);
    await expect(summary.getByTestId('import-summary-videos')).toHaveCount(0);
    await expect(summary.getByTestId('import-summary-videos-retry')).toHaveCount(0);

    // the copies are video layers of the space, smaller than the originals, and nothing is half made
    const m = await manifestOf(dataRoot.projectDir);
    const videos = m.layers.filter((l) => l.kind === 'video');
    expect(videos.map((v) => v.name).sort()).toEqual([
      'Flight #1 thermal video',
      'Flight #1 video',
    ]);
    for (const v of videos) {
      expect(v.space).toBe(m.spaces?.[0]?.id);
      const rel = 'path' in v.src ? v.src.path : '';
      expect(rel.startsWith('video/flyability/')).toBe(true);
      expect((await stat(join(dataRoot.projectDir, rel))).size).toBeGreaterThan(0);
      await expect(stat(join(dataRoot.projectDir, `${rel}.part`))).rejects.toThrow();
    }
    // the originals are still in the export
    await expect(
      stat(join(filmed.root, 'flights', filmed.flight_ids[0] ?? '', '000_0001.MOV')),
    ).resolves.toBeTruthy();

    // the line Show leads to the footage strip
    await summary.getByTestId('import-summary-show-videos').click();
    await expect(summary).toBeHidden();
    await card.getByTestId('import-arrived-close').click();

    // a finding of flight A opens the video at its moment: P2 at 0:39, P3 at 0:49 (second file)
    const main = videos.find((v) => v.name === 'Flight #1 video');
    const findings = await findingsOf(dataRoot.projectDir);
    for (const [poi, second] of [
      [filmed.poi_ids[1], 39],
      [filmed.poi_ids[2], 49],
    ] as const) {
      const finding = findings.find((i) => i.external?.poi === poi);
      if (!finding) throw new Error(`no finding of point of interest ${String(poi)}`);
      expect(finding.external?.video).toEqual({ layer: main?.id, t: second });
      await (await issueRow(win, finding.code)).click();
      const open = win.getByTestId('fly-video-open').first();
      await expect(open).toHaveText(`Open in video0:${String(second)}`);
      await open.click();
      // in the CI window the footage strip is too narrow for the docked tile: the video pops out
      const player = win.locator(`[data-video-window="${main?.id ?? ''}"] video:visible`).first();
      await expect(player).toBeVisible({ timeout: 60_000 });
      await expect
        .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 60_000 })
        .toBeGreaterThan(second - 0.5);
      const at = await player.evaluate((v: HTMLVideoElement) => v.currentTime);
      expect(Math.abs(at - second), `the player rests at ${String(at)} s`).toBeLessThan(0.5);
      expect(await player.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
    }
    // a finding of flight B, which has no video, says so and offers nothing to open
    const none = findings.find((i) => i.external?.poi === filmed.poi_ids[0]);
    if (!none) throw new Error('no finding of flight B');
    await (await issueRow(win, none.code)).click();
    await expect(win.getByTestId('fly-video-row').first()).toHaveText(
      'No video of this flight was imported.',
    );
    await expect(win.getByTestId('fly-video-open')).toHaveCount(0);
  });

  test('a copy that cannot be made is said so, in What arrived and on the finding', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(300_000);
    // flight A's one video file is empty: no player and no ffmpeg can read it
    await openPicker(app, win, plain.root);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    const card = win.getByTestId('import-arrived');
    await expect(card).toBeVisible({ timeout: 240_000 });
    await expect
      .poll(async () => (await copiesOf(dataRoot.projectDir)).map((c) => c.state), {
        timeout: 180_000,
      })
      .toEqual(['failed']);
    await jobsSettled(win);
    const m = await manifestOf(dataRoot.projectDir);
    expect(m.layers.filter((l) => l.kind === 'video')).toHaveLength(0);

    await card.getByTestId('import-what-arrived').click();
    const summary = win.getByTestId('import-summary');
    const failed = summary.getByTestId('import-summary-videos-failed');
    await expect(failed).toHaveText(
      'The copy of 1 video could not be made. The original stays in the export.',
    );
    await expect(failed).toHaveAttribute('data-tone', 'warn');
    await expect(summary.getByTestId('import-summary-videos-preparing')).toHaveCount(0);
    await expect(summary.getByTestId('import-summary-videos-retry')).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(summary).toBeHidden();
    await card.getByTestId('import-arrived-close').click();

    // the finding of that flight says the same and offers nothing to open
    const finding = (await findingsOf(dataRoot.projectDir)).find(
      (i) => i.external?.flight === plain.flight_ids[0],
    );
    if (!finding) throw new Error('no finding of flight A');
    await (await issueRow(win, finding.code)).click();
    const state = win.getByTestId('fly-video-row').first();
    await expect(state).toHaveText('The copy of the video of this flight could not be made.');
    await expect(state).toHaveAttribute('data-state', 'failed');
    await expect(win.getByTestId('fly-video-open')).toHaveCount(0);
  });
});
