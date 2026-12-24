// The issue register report page. Main loads it in an offscreen window, waits for
// `window.__report.state === 'ready'`, then prints it with printToPDF.
import '../zodJitless';
import { loadPhoto } from './photoSource';
import '@aio/ui/fonts.css';
import './report.css';
import './reviewPrint.css';
import { inspectionFiles } from '../inspectionReview/availability';
import { inspectionLoader, loadPrintScope } from './inspectionAssets';
import { revisionLabel, validateIssuedEvidence } from './delivery';
import { brand } from '@aio/brand';
import {
  reportFooter,
  reportModel,
  resolveReportBranding,
  type ReportRow,
} from '@aio/project/export';
import { Issue, parseManifest, type ProjectManifest } from '@aio/schema';
import { assetUrl, dateShiftOf } from '@aio/workspace';
import { z } from 'zod';
import {
  brandingFromQuery,
  cropRect,
  noViewLine,
  pageGroups,
  reportHtml,
  spaceManifest,
  type IssueImages,
} from './layout';
import { createSnapshotter, type Snapshotter } from './snapshots';

interface PageState {
  state: 'loading' | 'ready' | 'error';
  phase: string;
  done: number;
  total: number;
  error?: string;
  count?: number;
  /** Footer line main prints under every page. */
  footer?: string;
}

const w = window as unknown as { __report: PageState };
w.__report = { state: 'loading', phase: 'Reading the project', done: 0, total: 0 };
const set = (patch: Partial<PageState>) => {
  w.__report = { ...w.__report, ...patch };
};

const PHOTO_W = 800;
const PHOTO_H = 600;

async function json(url: string): Promise<unknown> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${String(r.status)}`);
  return (await r.json()) as unknown;
}

/** Decode a project image from its bytes, so drawing it never taints the canvas. */
async function loadImage(url: string): Promise<ImageBitmap> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${String(r.status)}`);
  return createImageBitmap(await r.blob());
}

const blobUrl = (b: Blob | null) => (b ? URL.createObjectURL(b) : undefined);

/** Crop of the issue's best photo with the marked region outlined. */
async function photoCrop(projectId: string, row: ReportRow): Promise<string | undefined> {
  const img = await loadPhoto(row, (path) => loadImage(assetUrl(projectId, { path })));
  const pick = row.photo;
  if (!img || !pick) return undefined;
  const crop = cropRect(pick.box, img.width, img.height);
  const c = document.createElement('canvas');
  c.width = PHOTO_W;
  c.height = Math.round((PHOTO_W * crop.h) / crop.w);
  if (c.height > PHOTO_H * 1.5) c.height = PHOTO_H;
  const g = c.getContext('2d');
  try {
    if (!g) return undefined;
    g.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
  } finally {
    img.close();
  }
  if (pick.box) {
    const k = c.width / crop.w;
    const [bx, by, bw, bh] = pick.box;
    g.strokeStyle = row.severityColor;
    g.lineWidth = 3;
    if (bw > 0 && bh > 0) g.strokeRect((bx - crop.x) * k, (by - crop.y) * k, bw * k, bh * k);
    else {
      g.beginPath();
      g.arc((bx - crop.x) * k, (by - crop.y) * k, 18, 0, Math.PI * 2);
      g.stroke();
    }
  }
  return blobUrl(
    await new Promise<Blob | null>((r) => {
      c.toBlob(r, 'image/jpeg', 0.78);
    }),
  );
}

/**
 * The 3D views of one space of the report, or null when it has nothing to draw. The snapshotter
 * is given that space's layers only: an issue's position is in its space's frame, so the models
 * of another space would stand in the wrong place. `space` is null for a report that does not
 * name spaces (every layer of the project, as before).
 *
 * `createSnapshotter` gets the space's manifest and decides what it can draw: the space's models,
 * or its point clouds when it holds no model and has its own frame (a confined space).
 */
async function spaceSnapshotter(
  projectId: string,
  manifest: ProjectManifest,
  space: string | null,
): Promise<Snapshotter | null> {
  try {
    return await createSnapshotter(projectId, spaceManifest(manifest, space), space);
  } catch (e) {
    console.warn('Report: no 3D views', e);
    return null;
  }
}

async function run(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const projectId = params.get('project');
  if (!projectId) throw new Error('No project given to the report.');
  const parsed = parseManifest(await json(assetUrl(projectId, { path: 'manifest.json' })));
  if (!parsed.ok) throw new Error(parsed.error);
  const file = z
    .object({ issues: z.array(Issue) })
    .parse(await json(assetUrl(projectId, { path: 'issues.json' })));
  const {
    manifest,
    scene: sceneManifest,
    issues,
    delivery,
    linked: measurements,
  } = await loadPrintScope(projectId, params, parsed.value, file.issues);
  // Branding is the person's own (Settings, Report branding), never the project's client brand.
  const branding = resolveReportBranding(
    brandingFromQuery(params.get('branding')),
    brand.productName,
  );
  // the register writes the lined-up frame, where the app draws each sighting
  const shiftOf = (layerId: string) => dateShiftOf(manifest, layerId);
  const model = reportModel(
    { manifest, issues, shiftOf },
    { branding, ...(delivery ? { now: new Date(delivery.issuedAt) } : {}) },
  );
  document.title = `${model.title} issue register`;

  set({ phase: 'Loading the 3D model', total: model.rows.length });
  const images = new Map<string, IssueImages>();
  const checked = await inspectionFiles(projectId, manifest, issues);
  if (model.inspection) model.inspection.availablePhotos = checked.availablePhotos;
  const inspection = await inspectionLoader(projectId, manifest, issues, measurements, checked);
  let done = 0;
  // one space after the other: each has its own frame, so each gets its own 3D views
  for (const group of pageGroups(model)) {
    const snap = await spaceSnapshotter(projectId, sceneManifest, group.space);
    // a view from the point cloud shows the other issues of the space at their places
    snap?.marks?.(
      group.rows.flatMap((r) =>
        r.position ? [{ position: r.position, color: r.severityColor }] : [],
      ),
    );
    const noView = snap ? undefined : noViewLine(manifest, group.space);
    for (const row of group.rows) {
      const entry: IssueImages = {};
      if (noView) entry.noView = noView;
      const evidence = await inspection(row, snap);
      if (delivery) validateIssuedEvidence(row, evidence);
      if (evidence) entry.inspection = evidence;
      else {
        try {
          const photo = await photoCrop(projectId, row);
          if (photo) entry.photo = photo;
        } catch (e) {
          console.warn(`Report: photo of ${row.code}`, e);
        }
      }
      if (snap && row.position && !evidence?.views) {
        const view = blobUrl(await snap.shoot(row.position, row.normal, row.severityColor));
        if (view) entry.view = view;
        if (view && snap.kind === 'cloud') entry.cloud = true;
      }
      images.set(row.id, entry);
      done++;
      if (done % 5 === 0 || done === model.rows.length)
        set({ phase: 'Drawing issue pages', done, total: model.rows.length });
    }
    snap?.dispose();
  }

  set({ phase: 'Laying out pages' });
  const root = document.getElementById('report');
  if (!root) throw new Error('Missing #report');
  root.innerHTML = reportHtml(model, images, delivery);
  await document.fonts.ready;
  await Promise.all(
    [...root.querySelectorAll('img')].map((img) =>
      delivery ? img.decode() : img.decode().catch(() => undefined),
    ),
  );
  set({
    state: 'ready',
    phase: 'Ready to print',
    count: model.rows.length,
    footer: delivery ? revisionLabel(delivery) + ' · ' + reportFooter(model) : reportFooter(model),
  });
}

run().catch((e: unknown) => {
  set({ state: 'error', error: e instanceof Error ? e.message : String(e) });
});
