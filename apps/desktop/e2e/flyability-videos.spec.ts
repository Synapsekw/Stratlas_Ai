import { ProjectManifest } from '@aio/schema';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import {
  type DataRoot,
  expect,
  hasPdal,
  hasPipelinePython,
  closeProcessing,
  openProcessing,
  PIPELINE_ENV,
  processingChip,
  test,
  tinyManifest,
  VENV_PYTHON,
} from './fixtures';
import {
  atWork,
  cancelRunningJob,
  closeSummary,
  crumb,
  crumbAction,
  jobsOf,
  manifestOf as liteManifest,
  nav,
  showSpace,
  spaceNamed,
  withApp,
} from './confinedSpace';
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
// the cases of the video lane: one room; two rooms in one folder; and one export each for a
// changed video, a re-import without videos and a video whose start is not known
let solo: Synth;
let pair = '';
let one: Synth;
let two: Synth;
let changing: Synth;
let kept: Synth;
let noMoment: Synth;
// a project moved to another folder, and its export moved too (a drive unplugged)
let roam: Synth;
let unplugged: Synth;
const SOLO = 'Solo room';
const ONE = 'Room one';
const TWO = 'Room two';
const CHANGING = 'Changing room';
const KEPT = 'Kept room';
const NO_MOMENT = 'Room without a video start';
const ROAM = 'Moved room';
const UNPLUGGED = 'Unplugged room';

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
  const ENV = {
    ...PIPELINE_ENV,
    QUADRION_VIDEO_ENCODER: 'libx264',
    QUADRION_TEST_VIDEO_HOLD: VIDEO_HOLD,
  };
  test.use({ appEnv: ENV });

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
    solo = synth('solo', '--videos', '--seed', '5101', '--name', SOLO);
    pair = join(scratch, 'pair');
    await mkdir(pair, { recursive: true });
    one = synth(join('pair', ONE), '--videos', '--seed', '5102', '--name', ONE);
    two = synth(join('pair', TWO), '--videos', '--seed', '5103', '--name', TWO);
    changing = synth('changing', '--videos', '--seed', '5104', '--name', CHANGING);
    kept = synth('kept', '--videos', '--seed', '5105', '--name', KEPT);
    roam = synth('roam', '--videos', '--seed', '5107', '--name', ROAM);
    unplugged = synth('unplugged', '--videos', '--seed', '5108', '--name', UNPLUGGED);
    noMoment = synth(
      'no-moment',
      '--videos',
      '--seed',
      '5106',
      '--name',
      NO_MOMENT,
      '--video-offset-us',
      '0',
    );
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

  // ---------------------------------------------------------------------------------------------
  // The video lane (review C1, C2, C9), every case held by the gate file where it watches a copy
  // job at work: a copy job waits before its last copy while VIDEO_HOLD is there, so nothing here
  // races an encode.

  const VIDEOS = 'flyability.videos';
  const IMPORT = 'flyability.import';
  const hold = () => writeFile(VIDEO_HOLD, 'hold');
  const release = () => rm(VIDEO_HOLD, { force: true });
  test.afterEach(async () => {
    await release();
  });

  /** Where the copies of the space of `inspection` stand, in the project file ([] before it is there). */
  const statesOf = async (dir: string, inspection: string) =>
    (
      (await liteManifest(dir)).spaces?.find((x) => x.source?.inspectionId === inspection)?.source
        ?.summary?.videos?.copies ?? []
    ).map((c) => c.state);
  /** The video jobs of the project at work now. */
  const videoJobsAtWork = (win: Page) => atWork(win, VIDEOS);

  /**
   * "Flyability Inspector export..." in the open project, with `folder` picked, and the
   * inspection `id` (imported before, so listed unticked) ticked again, with its videos or not.
   */
  async function pickAgain(
    app: ElectronApplication,
    win: Page,
    folder: string,
    id: string,
    videos: boolean,
  ) {
    await nav(win, 'Scene').click();
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, folder);
    await win.locator('.sb-tree .tree-h .caps').click({ button: 'right' });
    await win.getByTestId('ctx-item-project.addInspector').click();
    await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 30_000 });
    await expect(win.getByTestId(`inspector-imported-${id}`)).toHaveText(
      'Already imported, will merge',
    );
    await win.getByTestId(`inspector-tick-${id}`).check();
    const tick = win.getByTestId(`inspector-videos-${id}`);
    if (videos) await tick.check();
    else await tick.uncheck();
    await expect(tick).toBeChecked({ checked: videos });
  }

  /** The card of the finding of point of interest `poi`; its video line. */
  async function videoLineOf(win: Page, dir: string, poi: string) {
    const finding = (await findingsOf(dir)).find((i) => i.external?.poi === poi);
    if (!finding) throw new Error(`no finding of point of interest ${poi}`);
    await (await issueRow(win, finding.code)).click();
    await expect(win.getByTestId('issue-card')).toHaveAttribute('data-issue', finding.id);
    return win.getByTestId('issue-card').getByTestId('fly-video-row');
  }

  /** The video player popped out for `layer`. */
  const playerOf = (win: Page, layer: string) =>
    win.locator(`[data-video-window="${layer}"] video:visible`).first();

  test('a second start of the copies while they are made starts nothing: Resume in Processing says they are being prepared now, and one copy job stays at work', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(420_000);
    const dir = dataRoot.projectDir;
    await openPicker(app, win, solo.root);
    await hold();
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    // held before its last copy: the first is made, one job at work
    await expect
      .poll(() => statesOf(dir, solo.inspection_id), { timeout: 300_000 })
      .toEqual(['ready', 'waiting']);
    expect(await videoJobsAtWork(win)).toBe(1);
    // cancelled, then started again from What arrived: held again before the copy left
    await cancelRunningJob(win, 'Flight videos');
    await expect.poll(() => videoJobsAtWork(win)).toBe(0);
    await crumbAction(win, 'summary');
    const summary = win.getByTestId('import-summary');
    await summary.getByTestId('import-summary-videos-retry').click();
    await expect.poll(() => videoJobsAtWork(win), { timeout: 60_000 }).toBe(1);
    // while it runs What arrived offers no second start
    await expect(summary.getByTestId('import-summary-videos-retry')).toHaveCount(0);
    await closeSummary(win);

    // the cancelled job resumed in Processing: the lane answers, and nothing more starts
    const drawer = await openProcessing(win);
    const cancelled = drawer
      .getByTestId('proc-finished')
      .locator('.job-row', { hasText: 'Flight videos' });
    await expect(cancelled).toHaveCount(1);
    await expect(cancelled).toContainText('Cancelled');
    await cancelled.click();
    const detail = drawer.locator('.job-detail');
    await detail.getByRole('button', { name: 'Resume' }).click();
    await expect(detail).toContainText('The videos of this space are being prepared now.');
    await closeProcessing(win);
    expect(await videoJobsAtWork(win)).toBe(1);
    // the cancelled one stays cancelled beside the one at work: no third job
    const statuses = (await jobsOf(win, VIDEOS)).map((j) => j.status);
    expect(statuses).toHaveLength(2);
    expect(statuses.filter((x) => x === 'cancelled')).toHaveLength(1);

    // let go: the one job ends with both copies
    await release();
    await expect
      .poll(() => statesOf(dir, solo.inspection_id), { timeout: 300_000 })
      .toEqual(['ready', 'ready']);
    await expect.poll(() => videoJobsAtWork(win), { timeout: 60_000 }).toBe(0);
    expect((await jobsOf(win, VIDEOS)).map((j) => j.status).sort()).toEqual(['cancelled', 'done']);
  });

  test('the videos of a second space wait for the copies of the first: What arrived and its finding say so, and once let go it starts by itself and both end ready', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(600_000);
    const dir = dataRoot.projectDir;
    await openPicker(app, win, pair);
    await expect(win.getByTestId('inspector-summary')).toContainText('2 spaces');
    await hold();
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    // both rooms imported; the first room's copies are held, the second room's wait their turn
    await expect
      .poll(async () => (await jobsOf(win, IMPORT)).map((j) => j.status), { timeout: 420_000 })
      .toEqual(['done', 'done']);
    await expect
      .poll(() => statesOf(dir, one.inspection_id), { timeout: 300_000 })
      .toEqual(['ready', 'waiting']);
    expect(await videoJobsAtWork(win)).toBe(1);
    expect(await statesOf(dir, two.inspection_id)).toEqual(['waiting', 'waiting']);

    // What arrived of the second room: they wait for another space, nothing to start
    await showSpace(win, spaceNamed(await liteManifest(dir), TWO));
    await crumbAction(win, 'summary');
    const summary = win.getByTestId('import-summary');
    await expect(summary.getByTestId('import-summary-videos-queued')).toHaveText(
      '2 videos wait for the videos of another space, then are prepared.',
    );
    await expect(summary.getByTestId('import-summary-videos-preparing')).toHaveCount(0);
    await expect(summary.getByTestId('import-summary-videos-retry')).toHaveCount(0);
    await closeSummary(win);
    // and its finding of the filmed flight
    const line = await videoLineOf(win, dir, two.poi_ids[1] ?? '');
    await expect(line).toHaveAttribute('data-state', 'queued');
    await expect(line).toHaveText(
      'The video of this flight waits for the videos of another space, then is prepared.',
    );
    await expect(win.getByTestId('fly-video-open')).toHaveCount(0);

    // let go: the first ends, the second starts by itself, and both end ready
    await release();
    await expect
      .poll(
        async () => [
          await statesOf(dir, one.inspection_id),
          await statesOf(dir, two.inspection_id),
        ],
        { timeout: 420_000 },
      )
      .toEqual([
        ['ready', 'ready'],
        ['ready', 'ready'],
      ]);
    await expect.poll(() => videoJobsAtWork(win), { timeout: 60_000 }).toBe(0);
    expect((await jobsOf(win, VIDEOS)).map((j) => j.status)).toEqual(['done', 'done']);
    await expect(line).toHaveAttribute('data-state', 'ready');
    await expect(win.getByTestId('fly-video-open')).toBeVisible();
  });

  test('an export imported again after its video changed remakes the copy, and until then its finding offers no video', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(600_000);
    const dir = dataRoot.projectDir;
    await openPicker(app, win, changing.root);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await expect
      .poll(() => statesOf(dir, changing.inspection_id), { timeout: 420_000 })
      .toEqual(['ready', 'ready']);
    await jobsSettled(win);
    const line = await videoLineOf(win, dir, changing.poi_ids[1] ?? '');
    await expect(line).toHaveAttribute('data-state', 'ready');

    // the first file of the main camera recording changes on disk (a later time on it)
    const original = join(changing.root, 'flights', changing.flight_ids[0] ?? '', '000_0001.MOV');
    const later = new Date(Date.now() + 3_600_000);
    await utimes(original, later, later);
    // imported again: the copy of the main video is remade (held), the thermal one is kept
    await hold();
    await pickAgain(app, win, changing.root, changing.inspection_id, true);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await expect
      .poll(async () => (await jobsOf(win, IMPORT)).map((j) => j.status), { timeout: 420_000 })
      .toEqual(['done', 'done']);
    await expect.poll(() => videoJobsAtWork(win), { timeout: 120_000 }).toBe(1);
    const again = await videoLineOf(win, dir, changing.poi_ids[1] ?? '');
    await expect(again).toHaveAttribute('data-state', /^(preparing|stopped)$/);
    await expect(win.getByTestId('fly-video-open')).toHaveCount(0);
    expect(await statesOf(dir, changing.inspection_id)).toContain('waiting');

    // let go: the copy is made again and the finding opens its video
    await release();
    await expect
      .poll(() => statesOf(dir, changing.inspection_id), { timeout: 300_000 })
      .toEqual(['ready', 'ready']);
    await expect(again).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
    await expect(win.getByTestId('fly-video-open')).toHaveCount(1);
  });

  test('copies at work and waiting when the app closes go on by themselves after a restart, and the restart notice says so once', async ({
    dataRoot,
  }) => {
    test.setTimeout(900_000);
    const dir = dataRoot.projectDir;
    const openTiny = async (win: Page) => {
      await win.getByTestId('project-card').filter({ hasText: 'E2E tiny project' }).first().click();
      await expect(win.getByTestId('crumb-project')).toBeVisible({ timeout: 30_000 });
    };
    await withApp(dataRoot, ENV, async (app, win) => {
      await openPicker(app, win, pair);
      await hold();
      await win.getByTestId('inspector-import').click();
      await expect(win.getByTestId('inspector-list')).toBeHidden();
      await expect
        .poll(async () => (await jobsOf(win, IMPORT)).map((j) => j.status), { timeout: 420_000 })
        .toEqual(['done', 'done']);
      // the first room's copies held at work, the second room's waiting, when the app closes
      await expect
        .poll(() => statesOf(dir, one.inspection_id), { timeout: 300_000 })
        .toEqual(['ready', 'waiting']);
      expect(await videoJobsAtWork(win)).toBe(1);
      expect(await statesOf(dir, two.inspection_id)).toEqual(['waiting', 'waiting']);
    });

    await withApp(dataRoot, ENV, async (_app, win) => {
      await openTiny(win);
      const note = win.getByTestId('fly-restart');
      await expect(note).toHaveCount(1, { timeout: 60_000 });
      await expect(note).toContainText(
        `The flight videos of ${ONE}, ${TWO} were being prepared when the app closed; they go on now.`,
      );
      // let go: with no click, the copies go on one space after the other, and both end ready
      await release();
      await expect
        .poll(
          async () => [
            await statesOf(dir, one.inspection_id),
            await statesOf(dir, two.inspection_id),
          ],
          {
            timeout: 420_000,
          },
        )
        .toEqual([
          ['ready', 'ready'],
          ['ready', 'ready'],
        ]);
      await expect.poll(() => videoJobsAtWork(win), { timeout: 60_000 }).toBe(0);
      const done = (await jobsOf(win, VIDEOS)).filter((j) => j.status === 'done');
      expect(done.length).toBeGreaterThanOrEqual(2);
    });

    // the notice is said once
    await withApp(dataRoot, ENV, async (_app, win) => {
      await openTiny(win);
      await expect(crumb(win)).toBeVisible({ timeout: 30_000 });
      await expect(win.getByTestId('fly-restart')).toHaveCount(0);
    });
  });

  test('an export imported again without its flight videos keeps the copies of the earlier import, says so, and its finding still plays', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(600_000);
    const dir = dataRoot.projectDir;
    await openPicker(app, win, kept.root);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await expect
      .poll(() => statesOf(dir, kept.inspection_id), { timeout: 420_000 })
      .toEqual(['ready', 'ready']);
    await jobsSettled(win);

    // imported again with Flight videos unticked
    await pickAgain(app, win, kept.root, kept.inspection_id, false);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await expect
      .poll(async () => (await jobsOf(win, IMPORT)).map((j) => j.status), { timeout: 420_000 })
      .toEqual(['done', 'done']);
    await jobsSettled(win);
    expect(await jobsOf(win, VIDEOS)).toHaveLength(1);
    await crumbAction(win, 'summary');
    const summary = win.getByTestId('import-summary');
    await expect(summary.getByTestId('import-summary-videos-leftOut')).toHaveText(
      'The flight videos were left out of this import; 2 copies from an earlier import are kept.',
    );
    await expect(summary.getByTestId('import-summary-videos-retry')).toHaveCount(0);
    await closeSummary(win);

    // the kept copy still plays at the finding's moment
    const main = (await manifestOf(dir)).layers.find((l) => l.name === 'Flight #1 video');
    if (!main) throw new Error('no main camera video');
    const line = await videoLineOf(win, dir, kept.poi_ids[1] ?? '');
    await expect(line).toHaveAttribute('data-state', 'ready');
    await win.getByTestId('fly-video-open').click();
    const player = playerOf(win, main.id);
    await expect(player).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 60_000 })
      .toBeGreaterThan(38.5);
  });

  test('a finding of a flight whose export does not say when its video started opens the video at its start', async ({
    dataRoot,
    app,
    win,
  }) => {
    test.setTimeout(420_000);
    const dir = dataRoot.projectDir;
    await openPicker(app, win, noMoment.root);
    await win.getByTestId('inspector-import').click();
    await expect(win.getByTestId('inspector-list')).toBeHidden();
    await expect
      .poll(() => statesOf(dir, noMoment.inspection_id), { timeout: 420_000 })
      .toEqual(['ready', 'ready']);
    await jobsSettled(win);
    const finding = (await findingsOf(dir)).find((i) => i.external?.poi === noMoment.poi_ids[1]);
    expect(finding?.external?.video).toBeUndefined();
    const main = (await manifestOf(dir)).layers.find((l) => l.name === 'Flight #1 video');
    if (!main) throw new Error('no main camera video');

    const line = await videoLineOf(win, dir, noMoment.poi_ids[1] ?? '');
    await expect(line).toHaveAttribute('data-state', 'nomoment');
    await expect(line).toContainText('When this finding was taken in the video is not known.');
    const open = line.getByTestId('fly-video-open');
    await expect(open).toHaveText('Open the video at its start');
    await open.click();
    const player = playerOf(win, main.id);
    await expect(player).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 60_000 })
      .toBeGreaterThan(0);
    expect(await player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeLessThan(0.5);
  });

  // ---------------------------------------------------------------------------------------------
  // A project moved, copied or restored from backup (2 Dec 2026): the job records name its old
  // folder, so Prepare the videos finds the export through the record the project keeps.

  /** Import `syn` with its videos, held and cancelled after the first copy; the app closes. */
  async function importThenCancel(dataRoot: DataRoot, syn: Synth): Promise<void> {
    const dir = dataRoot.projectDir;
    await withApp(dataRoot, ENV, async (app, win) => {
      await openPicker(app, win, syn.root);
      await hold();
      await win.getByTestId('inspector-import').click();
      await expect(win.getByTestId('inspector-list')).toBeHidden();
      await expect
        .poll(() => statesOf(dir, syn.inspection_id), { timeout: 420_000 })
        .toEqual(['ready', 'waiting']);
      await cancelRunningJob(win, 'Flight videos');
      await expect.poll(() => videoJobsAtWork(win)).toBe(0);
    });
    await release();
  }

  /** The moved project opened in a new run of the app, on the space of `name`, What arrived open. */
  async function whatArrivedOf(win: Page, dir: string, name: string) {
    await win.getByTestId('project-card').filter({ hasText: 'E2E tiny project' }).first().click();
    await expect(win.getByTestId('crumb-project')).toBeVisible({ timeout: 30_000 });
    await showSpace(win, spaceNamed(await liteManifest(dir), name));
    await crumbAction(win, 'summary');
    const summary = win.getByTestId('import-summary');
    await expect(summary.getByTestId('import-summary-videos-retry')).toBeVisible();
    return summary;
  }

  test('a project moved to another folder prepares its videos from the export it recorded', async ({
    dataRoot,
  }) => {
    test.setTimeout(900_000);
    await importThenCancel(dataRoot, roam);
    // the project folder moves while the app is closed: no job record names its new folder
    const moved = join(dataRoot.root, 'projects', 'moved-tiny-project');
    await rename(dataRoot.projectDir, moved);
    await withApp(dataRoot, ENV, async (app, win) => {
      // a picker would mean the record was not read: the case fails if one opens
      await app.evaluate(({ dialog }) => {
        dialog.showOpenDialog = () => Promise.reject(new Error('no folder picker was expected'));
      });
      const summary = await whatArrivedOf(win, moved, ROAM);
      await summary.getByTestId('import-summary-videos-retry').click();
      await expect
        .poll(() => statesOf(moved, roam.inspection_id), { timeout: 420_000 })
        .toEqual(['ready', 'ready']);
      await expect.poll(() => videoJobsAtWork(win), { timeout: 60_000 }).toBe(0);
      // the copy went into the moved project, not back into its old folder
      const sid = spaceNamed(await liteManifest(moved), ROAM).id;
      const plan = JSON.parse(
        await readFile(join(moved, 'imports', 'flyability', sid, 'videos.json'), 'utf8'),
      ) as { items: { rel: string }[] };
      for (const item of plan.items)
        expect((await stat(join(moved, item.rel))).size).toBeGreaterThan(0);
      await expect(stat(dataRoot.projectDir)).rejects.toThrow();
    });
  });

  test('an export no longer where it was is asked for: another export is refused in plain words, the same one makes the copies', async ({
    dataRoot,
  }) => {
    test.setTimeout(900_000);
    await importThenCancel(dataRoot, unplugged);
    const moved = join(dataRoot.root, 'projects', 'moved-tiny-project');
    await rename(dataRoot.projectDir, moved);
    // the export is no longer where it was (a drive unplugged): found again under another folder
    const found = `${unplugged.root}-found-again`;
    await rename(unplugged.root, found);
    try {
      await withApp(dataRoot, ENV, async (app, win) => {
        const summary = await whatArrivedOf(win, moved, UNPLUGGED);
        // another export picked first: refused in plain words, nothing starts
        await app.evaluate(({ dialog }, path) => {
          dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
        }, kept.root);
        await summary.getByTestId('import-summary-videos-retry').click();
        await expect(win.getByTestId('fly-videos-retry')).toContainText(
          'The videos could not be prepared: This folder holds another export, not the one this space was imported from. Pick the export folder the space came from.',
        );
        expect(await videoJobsAtWork(win)).toBe(0);
        expect(await statesOf(moved, unplugged.inspection_id)).toEqual(['ready', 'waiting']);
        // the same export picked: the copies are made from it, and the project records where
        await app.evaluate(({ dialog }, path) => {
          dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
        }, found);
        await summary.getByTestId('import-summary-videos-retry').click();
        await expect
          .poll(() => statesOf(moved, unplugged.inspection_id), { timeout: 420_000 })
          .toEqual(['ready', 'ready']);
        await expect.poll(() => videoJobsAtWork(win), { timeout: 60_000 }).toBe(0);
        const sid = spaceNamed(await liteManifest(moved), UNPLUGGED).id;
        const plan = JSON.parse(
          await readFile(join(moved, 'imports', 'flyability', sid, 'videos.json'), 'utf8'),
        ) as { export?: { folder: string } };
        expect(plan.export?.folder).toBe(found);
      });
    } finally {
      await rename(found, unplugged.root);
    }
  });
});
