/**
 * Helpers of `confined-space-finalize.spec.ts`: the Demo chamber (tools/demo/chamber-demo.mjs, built
 * by `pnpm demo:build --quick`) opened as the bundled demo or copied into a data root as a project
 * of its own, the space crumb, the Issues list, the Datasets rows and the files of a project.
 * Synthetic data only.
 */
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  closeProcessing,
  DEMO_FOLDER,
  expect,
  launchApp,
  NetworkGuard,
  openProcessing,
  openProject,
  processingChip,
  type DataRoot,
} from './fixtures';

export const CHAMBER = { id: 'demo-chamber', name: 'Demo chamber' } as const;
export const NORTH = 'North room';
export const SOUTH = 'South room';
export const BUSY = 'A tool is open in this space. Finish or close it, then switch space.';
export const OWN_FRAME = 'This space has its own frame';
export const NEEDS_MAP = 'Needs map coordinates. This space has its own frame.';

export const hasChamber = (): boolean => existsSync(join(DEMO_FOLDER, CHAMBER.id, 'manifest.json'));
export const NO_CHAMBER = `no Demo chamber in ${DEMO_FOLDER}: run pnpm demo:build --quick`;

export interface SpaceLite {
  id: string;
  name: string;
  source?: {
    kind: string;
    inspectionId: string;
    pending?: boolean;
    summary?: {
      clouds: { flights: number; merged: number };
      flightLines: number;
      findings: { total: number };
      videos?: { copies: { layer: string; state: string; kind: string }[] };
    };
  };
}
export interface LayerLite {
  kind: string;
  id: string;
  name: string;
  space?: string;
  visible?: boolean;
  capture?: string;
  src?: { path?: string };
  items?: { id: string; pos?: [number, number, number]; thermal?: boolean }[];
}
export interface ManifestLite {
  id: string;
  name: string;
  purpose?: string;
  type?: string;
  toolSets?: string[];
  captures: { id: string; label: string; date: string }[];
  spaces?: SpaceLite[];
  layers: LayerLite[];
}
export interface FindingLite {
  id: string;
  code: string;
  title: string;
  status: string;
  space?: string;
  sightings: { on: string; layer: string; photo?: string; geom: { type: string; p?: number[] } }[];
  external?: {
    poi: string;
    flight?: string;
    capturedAt?: string;
    locationCheck: string;
    wallDistanceM?: number | null;
    hitDistanceM?: number | null;
    video?: { layer: string; t: number };
  };
}

export async function manifestOf(dir: string): Promise<ManifestLite> {
  return JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as ManifestLite;
}

export async function issuesOf(dir: string): Promise<FindingLite[]> {
  try {
    const raw = JSON.parse(await readFile(join(dir, 'issues.json'), 'utf8')) as
      { issues: FindingLite[] } | FindingLite[];
    return Array.isArray(raw) ? raw : raw.issues;
  } catch {
    return [];
  }
}

export const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

export function spaceNamed(m: ManifestLite, name: string): SpaceLite {
  const s = (m.spaces ?? []).find((x) => x.name === name);
  if (!s) throw new Error(`the project has no space named ${name}`);
  return s;
}

export const layersIn = (m: ManifestLite, space: string, kind: string): LayerLite[] =>
  m.layers.filter((l) => l.kind === kind && l.space === space);

/**
 * The Demo chamber copied into the data root as a project of its own (the bundled folder is never
 * written). `change` edits the manifest before it is saved, e.g. another project type.
 */
export async function copyChamber(
  dataRoot: DataRoot,
  to: { id: string; name: string },
  change: (m: ManifestLite) => void = () => undefined,
): Promise<string> {
  const dir = join(dataRoot.root, 'projects', to.id);
  await mkdir(join(dataRoot.root, 'projects'), { recursive: true });
  await cp(join(DEMO_FOLDER, CHAMBER.id), dir, { recursive: true });
  const m = await manifestOf(dir);
  m.id = to.id;
  m.name = to.name;
  change(m);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  return dir;
}

/** Open a project from the Projects screen by its card; its folder. */
export async function openByCard(win: Page, name: string, id: string): Promise<string> {
  await win.getByTestId('project-card').filter({ hasText: name }).first().click();
  await expect.poll(async () => (await openProject(win)).id, { timeout: 60_000 }).toBe(id);
  await expect(win.getByTestId('crumb-project')).toBeVisible({ timeout: 30_000 });
  return (await openProject(win)).root ?? '';
}

/** Open the bundled Demo chamber (the app runs with QUADRION_DEMO); its working copy's folder. */
export async function openChamber(win: Page): Promise<string> {
  const root = await openByCard(win, CHAMBER.name, CHAMBER.id);
  await expect(win.locator('[data-scene-view] canvas').first()).toBeVisible({ timeout: 60_000 });
  return root;
}

export const nav = (win: Page, screen: string): Locator =>
  win.locator('.sb-nav .nav-item', { hasText: screen }).first();

export const crumb = (win: Page): Locator => win.getByTestId('crumb-space');

/** Pick a space in the crumb and wait until the crumb names it. */
export async function showSpace(win: Page, space: { id: string; name: string }): Promise<void> {
  await crumb(win).click();
  await win.getByTestId(`crumb-space-${space.id}`).click();
  await expect(crumb(win)).toHaveText(space.name);
}

/** An entry of the crumb menu's actions for the space on screen (What arrived, Rename, Delete). */
export async function crumbAction(win: Page, action: 'summary' | 'rename' | 'delete') {
  await crumb(win).click();
  await win.getByTestId(`crumb-space-${action}`).click();
}

/** The names the crumb's menu lists, in order (the menu is left closed). */
export async function crumbSpaces(win: Page): Promise<string[]> {
  await crumb(win).click();
  const rows = win.locator('[data-testid^="crumb-space-fly-"], [data-testid="crumb-space-main"]');
  await expect(rows.first()).toBeVisible();
  const names = await rows.locator('.row-label').allTextContents();
  await win.keyboard.press('Escape');
  await expect(rows).toHaveCount(0);
  return names.map((n) => n.trim());
}

/** A notice by its text (the ones without a test id of their own). */
export const notice = (win: Page, text: string | RegExp): Locator =>
  win.locator('.q-toast', { hasText: text });

/** The Issues screen's list; a row by its code. */
export async function issueRegister(win: Page): Promise<Locator> {
  await nav(win, 'Issues').click();
  const register = win.getByTestId('issue-register');
  await expect(register).toBeVisible();
  return register;
}
/** Only the report tests that need defect pages confirm the demo observations. */
export async function confirmChamberFinding(win: Page, register: Locator, code: string) {
  await issueRowIn(register, code).click();
  await expect(win.getByTestId('record-kind')).toHaveText('Observation');
  const mark = win.getByTestId('mark-defect');
  if (await mark.isVisible()) {
    await expect(win.getByTestId('confirm-finding')).toHaveCount(0);
    await mark.click();
    const viewer = win.getByTestId('photo-viewer').filter({ visible: true }).last();
    const picture = viewer.locator('img.ann-img');
    await expect(picture).toBeVisible();
    await picture.evaluate(async (el) => {
      if (el instanceof HTMLImageElement) await el.decode();
    });
    await viewer.getByRole('button', { name: 'Point', exact: true }).click();
    const area = await picture.boundingBox();
    if (!area) throw new Error('Missing photo for ' + code);
    await win.mouse.click(area.x + area.width * 0.46, area.y + area.height * 0.55);
    await win.getByRole('button', { name: 'Add to ' + code, exact: true }).click();
    await issueRegister(win);
    await issueRowIn(register, code).click();
  }
  await win.getByTestId('confirm-finding').click();
  await win.getByTestId('defect-description').fill('Corrosion on wall ' + code);
  await win.getByTestId('defect-severity').selectOption({ index: 1 });
  await win.getByTestId('save-confirmed').click();
  await expect(win.getByTestId('record-kind')).toHaveText('Confirmed finding');
}

export const issueRowIn = (register: Locator, code: string): Locator =>
  register.getByRole('row', { name: new RegExp(`^(Select ${code} )?${code} `) });

/** Unfold every folded group of the Datasets list, so each row of the space on screen is drawn. */
export async function unfoldDatasets(win: Page): Promise<void> {
  await nav(win, 'Scene').click();
  const folded = win.locator('[data-testid^="tree-group-toggle-"][aria-expanded="false"]');
  await expect(win.locator('[data-testid^="tree-group-toggle-"]').first()).toBeVisible({
    timeout: 30_000,
  });
  while ((await folded.count()) > 0) await folded.first().click();
}

export const treeRow = (win: Page, layerId: string): Locator =>
  win.getByTestId(`tree-row-${layerId}`);

/** Right-click a dataset's row; the menu. */
export async function rowMenu(win: Page, layerId: string): Promise<Locator> {
  await treeRow(win, layerId).click({ button: 'right' });
  const menu = win.locator('[role="menu"]').filter({ has: win.locator('.dmenu-item') });
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * A greyed row of the right-click menu says why as a line of text in the row, named for a screen
 * reader, never as a native tooltip.
 */
export async function expectGreyedRow(row: Locator, reason: string): Promise<void> {
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('aria-disabled', 'true');
  const note = row.locator('.dmenu-note');
  await expect(note).toHaveText(reason);
  await expect(note).toBeVisible();
  const noteId = await note.getAttribute('id');
  expect(noteId).toBeTruthy();
  await expect(row).toHaveAttribute('aria-describedby', noteId ?? '');
  await expect(row).not.toHaveAttribute('title');
}

/** Every open dialog answers with these paths from now on. */
export async function answerOpenDialogs(
  app: ElectronApplication,
  paths: readonly string[],
): Promise<void> {
  await app.evaluate(({ dialog }, list) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [...list] });
  }, paths);
}

/** Every save dialog answers with `<dir>/<the name offered>`. */
export async function answerSaveDialogs(app: ElectronApplication, dir: string): Promise<void> {
  await app.evaluate(
    ({ dialog }, folder) => {
      dialog.showSaveDialog = (...args: unknown[]) => {
        const opts = (args.length > 1 ? args[1] : args[0]) as { defaultPath?: string };
        const name = String(opts.defaultPath).split(/[\\/]/).pop() ?? 'export';
        return Promise.resolve({ canceled: false, filePath: `${folder}/${name}` });
      };
    },
    dir.replace(/\\/g, '/'),
  );
}

const AT_WORK = ['one', 'many'];

/** Whether a job of the open project is at work, as the title bar's chip says. */
export async function jobAtWork(win: Page): Promise<boolean> {
  if ((await processingChip(win).count()) === 0) return false;
  return AT_WORK.includes((await processingChip(win).getAttribute('data-state')) ?? '');
}

/** No job of the open project runs any more. */
export async function jobsSettled(win: Page, timeout = 240_000): Promise<void> {
  await expect.poll(() => jobAtWork(win), { timeout }).toBe(false);
}

interface StratlasProbe {
  __stratlas: {
    workspace: {
      getState(): {
        activeClip: string | null;
        selection: unknown;
        select(s: unknown): void;
      };
    };
    measurements(): { measurements: { id: string; label?: string; space?: string }[] };
    stage(): {
      scene: { traverse(fn: (o: { userData: Record<string, unknown> }) => void): void };
    } | null;
    jobs: {
      getState(): { jobs: { id: string; pipeline: string; status: string; project: string }[] };
    };
  };
}

/** The ids of the findings the 3D view draws a pin for (alone or in a count badge). */
export function pinnedFindings(win: Page): Promise<string[]> {
  return win.evaluate(() => {
    const stage = (window as unknown as StratlasProbe).__stratlas.stage();
    let ids: string[] = [];
    stage?.scene.traverse((o) => {
      const layout = o.userData.layout as
        { items?: { members: { issueId: string }[] }[] } | undefined;
      if (layout?.items) ids = layout.items.flatMap((i) => i.members.map((m) => m.issueId));
    });
    return ids.sort();
  });
}

/** The measurements the window holds, saved or not. */
export function windowMeasurements(win: Page): Promise<{ id: string; space?: string }[]> {
  return win.evaluate(() =>
    (window as unknown as StratlasProbe).__stratlas
      .measurements()
      .measurements.map((m) => ({ id: m.id, ...(m.space ? { space: m.space } : {}) })),
  );
}

export const activeClip = (win: Page): Promise<string | null> =>
  win.evaluate(
    () => (window as unknown as StratlasProbe).__stratlas.workspace.getState().activeClip,
  );

export async function selectInWorkspace(win: Page, selection: unknown): Promise<void> {
  await win.evaluate((s) => {
    (window as unknown as StratlasProbe).__stratlas.workspace.getState().select(s);
  }, selection);
}

/** The jobs of a pipeline the window knows, with their state. */
export function jobsOf(win: Page, pipeline: string): Promise<{ id: string; status: string }[]> {
  return win.evaluate(
    (name) =>
      (window as unknown as StratlasProbe).__stratlas.jobs
        .getState()
        .jobs.filter((j) => j.pipeline === name)
        .map((j) => ({ id: j.id, status: j.status })),
    pipeline,
  );
}

/** "26 Nov 2024, 05:48:30 UTC": a time as the issue card prints it. */
export function cardTime(iso: string): string {
  const d = new Date(iso);
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    `${String(d.getUTCDate())} ${months[d.getUTCMonth()] ?? ''} ${String(d.getUTCFullYear())}, ` +
    `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} UTC`
  );
}

/**
 * Set points of the armed measuring tool by clicking the 3D view until the live card counts
 * `points` of them: a click that meets no point cloud sets nothing, so the next spot is tried.
 */
export async function setToolPoints(win: Page, points: number, from = 0): Promise<void> {
  const canvas = win.locator('[data-scene-view] canvas').first();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('no 3D view');
  const spots = [
    [0.5, 0.5],
    [0.42, 0.56],
    [0.58, 0.44],
    [0.46, 0.4],
    [0.56, 0.6],
    [0.38, 0.48],
    [0.62, 0.52],
    [0.5, 0.36],
    [0.5, 0.64],
  ] as const;
  const bar = win.getByTestId('survey-drawbar');
  const says = (n: number) => `${String(n)} point${n === 1 ? '' : 's'}`;
  let have = from;
  for (const [fx, fy] of spots.slice(from)) {
    if (have >= points) break;
    await win.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    const next = says(have + 1);
    const took = await expect(bar)
      .toContainText(next, { timeout: 1500 })
      .then(
        () => true,
        () => false,
      );
    if (took) have += 1;
  }
  expect(have, 'clicks on the point cloud set the points of the measurement').toBe(points);
  await expect(bar).toContainText(says(points));
}

/** How a test wants the Demo chamber copied into its data root (`chamber`). */
export interface ChamberCopyOptions {
  id: string;
  name: string;
  /** Another project type than Confined space inspection, e.g. `survey`. */
  purpose?: string;
  /** The flight clouds become the clouds of two survey dates (the merged ones stay undated). */
  datedClouds?: boolean;
  /** The space of this name keeps its datasets and loses its findings. */
  noFindingsIn?: string;
}

export interface ChamberCopy {
  id: string;
  name: string;
  dir: string;
}

/** The second survey date of a copy made with `datedClouds`. */
export const SECOND_DATE = 'capture-2026-05-15';

/** The fixtures the spec adds to the suite's (`makeChamber`). */
export interface ChamberFixtures {
  copyAs: ChamberCopyOptions | null;
  chamber: ChamberCopy;
}

/**
 * The Demo chamber copied into the data root as the project `copyAs` describes. The spec's
 * `chamber` fixture calls it before the app starts (the library is read once): list `chamber`
 * before `win`.
 */
export async function makeChamber(
  dataRoot: DataRoot,
  copyAs: ChamberCopyOptions | null,
): Promise<ChamberCopy> {
  if (!copyAs) throw new Error('say how to copy the Demo chamber: test.use({ copyAs: ... })');
  const dir = await copyChamber(dataRoot, copyAs, (m) => {
    if (copyAs.purpose !== undefined) m.purpose = copyAs.purpose;
    if (copyAs.datedClouds === true) {
      const first = m.captures[0]?.id ?? '';
      m.captures = [...m.captures, { id: SECOND_DATE, label: 'Survey', date: '2026-05-15' }];
      for (const l of m.layers) {
        if (l.kind !== 'pointcloud') continue;
        if (l.name === 'Flight #1 cloud') l.capture = first;
        if (l.name === 'Flight #2 cloud') l.capture = SECOND_DATE;
      }
    }
  });
  if (copyAs.noFindingsIn !== undefined) {
    const gone = spaceNamed(await manifestOf(dir), copyAs.noFindingsIn).id;
    const kept = (await issuesOf(dir)).filter((i) => i.space !== gone);
    await writeFile(
      join(dir, 'issues.json'),
      JSON.stringify({ schema: 'aio.issues/1', issues: kept }, null, 2),
    );
  }
  return { id: copyAs.id, name: copyAs.name, dir };
}

/** Close a notice with its own button, and wait until it is gone. */
export async function closeNotice(win: Page, text: string | RegExp): Promise<void> {
  const card = notice(win, text);
  await card.getByRole('button', { name: 'Close' }).click();
  await expect(card).toHaveCount(0);
}

/**
 * Folders dropped on the window together, as the system drops them (a Chromium drag that carries
 * the paths); `says` is the heading the drop target shows.
 */
export async function dropFolders(
  win: Page,
  folders: readonly string[],
  says: string,
): Promise<void> {
  const cdp = await win.context().newCDPSession(win);
  const box = await win.locator('body').boundingBox();
  const x = Math.round((box?.width ?? 800) / 2);
  const y = Math.round((box?.height ?? 600) / 2);
  const data = { items: [], files: [...folders], dragOperationsMask: 1 };
  await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data });
  await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data });
  await expect(win.locator('.b-drop')).toContainText(says);
  await cdp.send('Input.dispatchDragEvent', { type: 'drop', x, y, data });
  await cdp.detach();
}

/** The Datasets heading's right-click menu: an entry of it by its action id. */
export async function projectMenuItem(win: Page, action: string): Promise<void> {
  await win.locator('.sb-tree .tree-h .caps').click({ button: 'right' });
  await win.getByTestId(`ctx-item-${action}`).click();
}

/** "Flyability Inspector export..." with `folders` picked: the picker, with its list read. */
export async function openPicker(
  app: ElectronApplication,
  win: Page,
  folders: readonly string[],
): Promise<void> {
  await answerOpenDialogs(app, folders);
  await projectMenuItem(win, 'project.addInspector');
  await expect(win.getByTestId('inspector-list')).toBeVisible({ timeout: 60_000 });
}

/** Start the import the picker shows, without the flight videos unless `videos`. */
export async function startImport(win: Page, videos = false): Promise<void> {
  if (!videos)
    for (const tick of await win.locator('[data-testid^="inspector-videos-"]').all())
      await tick.uncheck();
  await win.getByTestId('inspector-import').click();
  await expect(win.getByTestId('inspector-list')).toBeHidden();
}

/** Cancel the running job of this title in the Processing drawer. */
export async function cancelRunningJob(win: Page, title: string): Promise<void> {
  const drawer = await openProcessing(win);
  await drawer.getByTestId('proc-running').locator('.job-row', { hasText: title }).click();
  const detail = drawer.locator('.job-detail');
  await detail.getByRole('button', { name: 'Cancel' }).click();
  await expect(detail.locator('.jd-h .job-state')).toHaveText('Cancelled', { timeout: 30_000 });
  await closeProcessing(win);
}

/** How many jobs of a pipeline are at work now. */
export async function atWork(win: Page, pipeline: string): Promise<number> {
  const active = ['queued', 'starting', 'running', 'cancelling'];
  return (await jobsOf(win, pipeline)).filter((j) => active.includes(j.status)).length;
}

/**
 * An app of the test's own on its data root (for a case that closes the app and opens it again),
 * with the zero-network guard; closed after `body`.
 */
export async function withApp(
  dataRoot: DataRoot,
  env: Record<string, string>,
  body: (app: ElectronApplication, win: Page) => Promise<void>,
): Promise<void> {
  const app = await launchApp(dataRoot, env);
  const network = new NetworkGuard();
  try {
    await network.attach(app);
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await body(app, win);
    expect(await network.outbound(), 'the app made network requests').toEqual([]);
  } finally {
    await app.close();
  }
}

/** Keep every text the notice of an imported space shows from now on (`spaceNotices`). */
export async function recordSpaceNotices(win: Page): Promise<void> {
  await win.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { spaceNotices: string[] }).spaceNotices = seen;
    let last: string | null = null;
    const look = () => {
      const said =
        document.querySelector('[data-testid="fly-import-space"] .q-toast-msg')?.textContent ??
        null;
      if (said !== null && said !== last) seen.push(said);
      last = said;
    };
    new MutationObserver(look).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    look();
  });
}
export const spaceNotices = (win: Page): Promise<string[]> =>
  win.evaluate(() => (window as unknown as { spaceNotices: string[] }).spaceNotices);

/** Close the What arrived dialog with its own button, and wait until it is gone. */
export async function closeSummary(win: Page): Promise<void> {
  const summary = win.getByTestId('import-summary');
  await summary.getByRole('button', { name: 'Close' }).click();
  await expect(summary).toHaveCount(0);
}

/** Whether a dataset is switched off in the window. */
export function isHidden(win: Page, layerId: string): Promise<boolean> {
  return win.evaluate(
    (id) =>
      (
        window as unknown as {
          __stratlas: { workspace: { getState(): { hidden: Record<string, boolean> } } };
        }
      ).__stratlas.workspace.getState().hidden[id] === true,
    layerId,
  );
}

/**
 * A picture of the window for a person to look at, only when AIO_EVIDENCE_DIR names a folder
 * (never on CI).
 */
export async function evidence(win: Page, name: string): Promise<void> {
  const dir = process.env.AIO_EVIDENCE_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await win.screenshot({ path: join(dir, `${name}.png`) });
}
