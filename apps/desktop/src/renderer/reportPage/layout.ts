// Issue register report layout: pure HTML building blocks, printed to PDF by main.
import {
  fieldTables,
  formatFieldValue,
  noDashes,
  type CountRow,
  type ReportBranding,
  type ReportGroup,
  type ReportModel,
  type ReportRow,
} from '@aio/project/export';
import {
  isLocalSpace,
  layersOfSpace,
  ReportBrandingSettings,
  spaceFrame,
  spacesOf,
  type FieldValue,
  type InspectionPrintRevision,
  type ProjectManifest,
  type Vec3,
} from '@aio/schema';
import { t } from '@aio/ui';
import { flightLine, locationNote } from '../issueCard/flightLine';
import { viewLayers } from './cloudView';
import { revisionDetails, revisionLabel } from './delivery';
import type { InspectionPrint, InspectionViews } from './reviewPrint';

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Text for the report: escaped, no em or en dashes, line breaks kept. */
const txt = (s: string) => esc(noDashes(s)).replace(/\n/g, '<br>');

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Crop of a photo around a marked box [x, y, w, h]: twice the box with context, at least 30 %
 * of the photo width, at `aspect`, kept inside the image. The whole photo without a box.
 */
export function cropRect(
  box: readonly [number, number, number, number] | null,
  imgW: number,
  imgH: number,
  aspect = 4 / 3,
): Rect {
  if (!box) return { x: 0, y: 0, w: imgW, h: imgH };
  const [bx, by, bw, bh] = box;
  let w = Math.max(bw * 2, bh * 2 * aspect, imgW * 0.3);
  let h = w / aspect;
  if (h > imgH) {
    h = imgH;
    w = h * aspect;
  }
  if (w > imgW) {
    w = imgW;
    h = w / aspect;
  }
  const cx = bx + bw / 2;
  const cy = by + bh / 2;
  const x = Math.min(Math.max(0, cx - w / 2), imgW - w);
  const y = Math.min(Math.max(0, cy - h / 2), imgH - h);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/**
 * Camera for an issue's 3D snapshot: in front of the surface along its normal, or from outside
 * the model (away from its vertical axis, a little above), at a distance scaled to the model.
 */
export function snapshotPose(
  p: Vec3,
  normal: Vec3 | null,
  center: Vec3,
  radius: number,
): { eye: Vec3; target: Vec3 } {
  const dist = Math.min(25, Math.max(3, radius * 0.25));
  let dir: Vec3;
  if (normal && Math.hypot(...normal) > 1e-6) dir = norm(normal);
  else {
    const h: Vec3 = [p[0] - center[0], 0, p[2] - center[2]];
    const flat: Vec3 = Math.hypot(h[0], h[2]) < 1e-6 ? [0, 0, 1] : norm(h);
    dir = norm([flat[0], 0.35, flat[2]]);
  }
  return { eye: [p[0] + dir[0] * dist, p[1] + dir[1] * dist, p[2] + dir[2] * dist], target: p };
}

/**
 * Camera outside a hollow asset (a finding on the inside of a tank): out from the vertical axis
 * through the finding, above it, aimed between the finding and the centre so the whole asset
 * shows (drawn see-through).
 */
export function exteriorPose(p: Vec3, center: Vec3, radius: number): { eye: Vec3; target: Vec3 } {
  const h: Vec3 = [p[0] - center[0], 0, p[2] - center[2]];
  const flat: Vec3 = Math.hypot(h[0], h[2]) < 1e-6 ? [0, 0, 1] : norm(h);
  const dir = norm([flat[0], 0.7, flat[2]]);
  const dist = radius * 2.3;
  const k = 0.6;
  return {
    eye: [center[0] + dir[0] * dist, center[1] + dir[1] * dist, center[2] + dir[2] * dist],
    target: [
      p[0] + (center[0] - p[0]) * k,
      p[1] + (center[1] - p[1]) * k,
      p[2] + (center[2] - p[2]) * k,
    ],
  };
}

/** Horizontal bar chart as inline SVG. */
export function barChart(rows: readonly CountRow[], width = 520): string {
  const rowH = 22;
  const labelW = Math.round(width * 0.4);
  const countW = 44;
  const barW = width - labelW - countW;
  const max = Math.max(1, ...rows.map((r) => r.count));
  const h = rows.length * rowH + 4;
  const bars = rows
    .map((r, i) => {
      const y = i * rowH + 4;
      const w = (r.count / max) * barW;
      return `<text x="0" y="${String(y + 11)}" class="cl">${txt(r.label)}</text><rect x="${String(labelW)}" y="${String(y + 2)}" width="${w.toFixed(1)}" height="12" rx="2" fill="${esc(r.color)}"/><text x="${String(width)}" y="${String(y + 11)}" class="cn" text-anchor="end">${String(r.count)}</text>`;
    })
    .join('');
  return `<svg class="chart" viewBox="0 0 ${String(width)} ${String(h)}" width="100%" role="img">${bars}</svg>`;
}

export interface IssueImages {
  inspection?: InspectionPrint;
  photo?: string;
  view?: string;
  /** The view was drawn from a point cloud (a cutaway), not from a model: its caption says so. */
  cloud?: boolean;
  /** Why an issue with a position has no view, when the page knows it (`noViewLine`). */
  noView?: string;
}

/**
 * The line an issue page prints in place of the 3D view of a space with its own frame that could
 * not be drawn: the space has no point cloud, or it has one that could not be read. Undefined for
 * a space with map coordinates, whose page keeps its usual words.
 */
export function noViewLine(m: ProjectManifest, space: string | null): string | undefined {
  if (space === null || !isLocalSpace(m, space)) return undefined;
  const name = spacesOf(m).find((s) => s.id === space)?.name ?? m.name;
  const has = viewLayers(spaceManifest(m, space)).clouds.length > 0;
  return t(has ? 'fly.report.viewUnread' : 'fly.report.viewNoCloud', { space: name });
}

const FIELD_WORDS = { yes: 'Yes', no: 'No', unknown: 'Unknown', none: 'Not read' };
const fieldText = (v: FieldValue) => formatFieldValue(v, FIELD_WORDS);

const chip = (color: string, label: string) =>
  `<span class="chip"><i style="background:${esc(color)}"></i>${txt(label)}</span>`;

/**
 * The issues a report page was asked for (main's `reportQuery`): null for every issue of the
 * project (no list given), else the listed ones. A list that is given but empty asks for none,
 * and so does `none`: the register of a space without issues is never the whole project's.
 */
export function wantedIds(params: URLSearchParams): Set<string> | null {
  const ids = params.get('ids');
  if (params.get('none') === '1') return new Set();
  return ids === null ? null : new Set(ids.split(',').filter(Boolean));
}

/** The person's branding main passed in the page query (`branding`), when it is valid. */
export function brandingFromQuery(raw: string | null): ReportBrandingSettings | undefined {
  if (!raw) return undefined;
  try {
    const r = ReportBrandingSettings.safeParse(JSON.parse(raw));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
}

/** URL of the person's logo, served by main from userData. */
export const logoUrl = (file: string) => `aio://branding/${encodeURIComponent(file)}`;

/** Accent colour overrides for a report with the person's own accent. */
function brandStyle(b: ReportBranding): string {
  if (!b.accent || !/^#[0-9a-f]{6}$/i.test(b.accent)) return '';
  const a = b.accent;
  return `<style>:root{--acc:${a};--acc-dark:color-mix(in srgb, ${a} 38%, #0b141a);--acc-light:color-mix(in srgb, ${a} 55%, #ffffff)}</style>`;
}

/** Cover header: the person's logo and company name, or nothing for a neutral report. */
function brandMark(b: ReportBranding): string {
  const logo = b.logo ? `<span class="logo"><img src="${esc(logoUrl(b.logo))}" alt=""></span>` : '';
  const name = b.name ? `<span class="brand-name">${txt(b.name)}</span>` : '';
  return `<div class="brand">${logo}${name}</div>`;
}

/**
 * The groups of a report that names its spaces: every group once the project lists a space, none
 * for a project without spaces (its register is one list, as it always was).
 */
export function spaceGroups(m: ReportModel): ReportGroup[] {
  const groups = m.groups ?? [];
  return groups.some((g) => !g.main) ? groups : [];
}

/** A group's name: the space's, or "Outside the spaces" for what no listed space holds. */
const groupName = (g: ReportGroup) => (g.main ? t('fly.space.main') : g.name);

/**
 * The frames the report's positions are in. A local frame is named as one, never as a map grid;
 * a report with no local frame keeps the project's coordinate system line.
 */
function frames(m: ReportModel): string {
  const groups = m.groups ?? [];
  if (!groups.length && m.reviewRooms?.length)
    return m.reviewRooms.map((space) => txt(t('fly.local.frameOf', { space }))).join('<br>');
  if (!groups.some((g) => g.local)) return esc(m.crs);
  const lines = groups.map((g) => (g.local ? t('fly.local.frameOf', { space: g.name }) : g.crs));
  return [...new Set(lines)].map(txt).join('<br>');
}

/**
 * Draw one room at a time, including room-only views for unplaced findings. A project
 * report can request fewer detail pages than the register and still print in its own order.
 */
export function pageGroups(
  m: ReportModel,
  pages?: readonly ReportRow[],
): { space: string | null; rows: ReportRow[] }[] {
  const groups = spaceGroups(m);
  const all =
    groups.length > 0
      ? groups.map((g) => ({ space: g.space, rows: g.rows }))
      : [{ space: m.groups?.[0]?.space ?? null, rows: m.rows }];
  if (!pages) return all;
  const wanted = new Set(pages.map((r) => r.id));
  return all
    .map(({ space, rows }) => ({ space, rows: rows.filter((r) => wanted.has(r.id)) }))
    .filter((group) => group.rows.length > 0);
}

/**
 * The space whose layers and frame the 3D view and the locator of an issue are drawn from: the
 * issue's own (`main` is the whole project in a project without spaces), `null` for a row that
 * names none. Use this same frame when collecting neighbouring marks.
 */
export function viewSpace(r: ReportRow): string | null {
  return r.space ?? null;
}

/**
 * The project as one space alone: that space's layers, in that space's frame. The 3D views of a
 * space are drawn from this, so a model or point cloud of another space never stands in them and
 * positions are read against the right origin. `null` gives the project as it is.
 */
export function spaceManifest(m: ProjectManifest, space: string | null): ProjectManifest {
  if (space === null) return m;
  const frame = spaceFrame(m, space);
  return {
    ...m,
    layers: layersOfSpace(m, space),
    ...(frame ? { crs: frame.crs, origin: frame.origin } : {}),
  };
}

/** Common to the register and the project report. Dates stay in UTC, like the flight line. */
export function inspectionLines(m: ReportModel) {
  const summary = m.inspection;
  if (!summary) return { counts: '', dates: '' };
  const { inspections, flights, availablePhotos, dates } = summary;
  return {
    counts: [
      t('house.n.inspection', { count: inspections, n: String(inspections) }),
      t('house.n.flight', { count: flights, n: String(flights) }),
      availablePhotos !== undefined
        ? t('house.n.available', { count: availablePhotos, n: String(availablePhotos) })
        : '',
    ]
      .filter(Boolean)
      .join(' · '),
    dates: dates.length > 2 ? [dates[0], dates.at(-1)].join(' to ') : dates.join(', '),
  };
}

function cover(m: ReportModel, delivery?: InspectionPrintRevision): string {
  const inspection = inspectionLines(m);
  const worst = m.bySeverity
    .filter((s) => s.count > 0)
    .map((s) => `${chip(s.color, s.label)}<b>${String(s.count)}</b>`)
    .join('');
  const scope = (m.reviewRooms ?? spaceGroups(m).map(groupName)).join(', ');
  return `<section class="cover">
  ${brandMark(m.branding)}
  <div class="cover-main">
    <div class="kicker">Issue register</div>
    ${delivery ? `<div class="kicker issued">${esc(revisionLabel(delivery))}</div>` : m.inspection ? `<div class="kicker">${txt(t('house.cover.status'))}</div>` : ''}
    <h1>${txt(m.title)}</h1>
    <div class="who">${[m.customer, m.site].filter(Boolean).map(txt).join('<br>')}</div>
    <div class="tally"><span class="big">${String(m.total)}</span> ${m.review?.confirmed === m.total ? txt(t('inspection.defectsLabel')) : m.total === 1 ? 'issue' : 'issues'}</div>
    ${m.review ? `<p>${txt(t('inspection.evidence', { ...m.review }))}</p>` : ''}
    <div class="sevrow">${worst}</div>
  </div>
  <dl class="cover-meta">
    <dt>Report date</dt><dd>${esc(m.date)}</dd>
    ${inspection.counts ? `<dt>${txt(t('house.coverage.inspection'))}</dt><dd>${txt(inspection.counts)}</dd>` : ''}
    ${inspection.dates ? `<dt>${txt(t('house.flightDates'))}</dt><dd>${txt(inspection.dates)}</dd>` : ''}
    ${m.captureLabel ? `<dt>Capture</dt><dd>${txt(m.captureLabel)}</dd>` : ''}
    ${scope ? `<dt>${txt(t('fly.report.scope'))}</dt><dd>${txt(scope)}</dd>` : ''}<dt>Coordinates</dt><dd>${frames(m)}</dd>
  </dl>
</section>`;
}

function registerApproval(m: ReportModel, d: InspectionPrintRevision) {
  const facts = revisionDetails(d, m)
    .map(([label, text]) => `<tr><th scope="row">${txt(label)}</th><td>${esc(text)}</td></tr>`)
    .join('');
  const exceptions = d.exceptions.length ? d.exceptions : [t('inspectionPrint.noExceptions')];
  return `<section class="revision">
    <h2>${txt(t('house.sec.approvals'))}</h2>
    <h3>${esc(revisionLabel(d))}</h3>
    ${d.previous ? `<p>${txt(t('inspectionPrint.supersedes', { revision: String(d.previous) }))}</p>` : ''}
    <table><tbody>${facts}</tbody></table>
    <h3>${txt(t('inspectionPrint.exceptions'))}</h3>
    ${exceptions.map((note) => `<p>${esc(note)}</p>`).join('')}
  </section>`;
}

function summary(m: ReportModel, delivery?: InspectionPrintRevision): string {
  if (m.review && !m.total) {
    const { photos, observations, references } = m.review;
    const tiles = [
      [t('inspection.defectsLabel'), 0],
      [t('inspection.observations'), observations],
      [t('inspection.referencesLabel'), references],
      [t('inspection.linkedPhotos'), photos],
    ] as const;
    return `<section class="summary">
      <h2>${txt(t('reviewQueue.report'))}</h2>
      <div class="tiles">${tiles.map(([label, value], index) => `<div class="tile${index ? '' : ' total'}"><b>${String(value)}</b><span>${txt(label)}</span></div>`).join('')}</div>
      <p>${txt(t('inspection.zero'))}</p>
    </section>`;
  }
  const statuses = m.byStatus
    .filter((s) => !delivery || s.count > 0)
    .map((s) => `<div class="tile"><b>${String(s.count)}</b><span>${esc(s.status)}</span></div>`)
    .join('');
  const zones = m.byZone
    .slice(0, 16)
    .map((z) => ({ label: z.zone, color: '#3fb8a0', count: z.count }));
  const more =
    m.byZone.length > 16
      ? `<p class="small">${String(m.byZone.length - 16)} more zones in the register.</p>`
      : '';
  return `<section class="summary">
  <h2>Summary</h2>
  <div class="tiles"><div class="tile total"><b>${String(m.total)}</b><span>${m.review?.confirmed === m.total ? txt(t('inspection.defectsLabel')) : m.total === 1 ? 'issue' : 'issues'}</span></div>${statuses}</div>
  <div class="charts">
    <figure><figcaption>By severity</figcaption>${barChart(m.bySeverity)}</figure>
  </div>
  <div class="charts two">
    <figure><figcaption>By class</figcaption>${barChart(m.byClass.slice(0, 16), 380)}</figure>
    <figure><figcaption>By zone</figcaption>${barChart(zones, 380)}${more}</figure>
  </div>
</section>`;
}

const REGISTER_HEAD =
  '<thead><tr><th>Code</th><th>Title</th><th>Class</th><th>Severity</th><th>Status</th><th>Zone</th></tr></thead>';

const registerRows = (rows: readonly ReportRow[]) =>
  rows
    .map(
      (r) =>
        `<tr><td class="code">${esc(r.code)}</td><td>${txt(r.title)}</td><td>${txt(r.classLabel)}</td><td>${chip(r.severityColor, r.severityLabel)}</td><td>${esc(r.status)}</td><td>${txt(r.zone)}</td></tr>`,
    )
    .join('');

/** An imported finding with no 3D position: the import found no point on the point cloud for it. */
const noPoint = (r: ReportRow) => r.imported === true && r.position === null;

/**
 * What a reader of an imported inspection would otherwise wonder about: why findings carry no
 * rating, and why some have no position. Nothing for a register without such findings.
 */
function importNotes(rows: readonly ReportRow[]): string {
  const notes: string[] = [];
  const unrated = rows.filter((r) => r.imported === true && r.severity === 'uncertain');
  const label = unrated[0]?.severityLabel;
  if (label !== undefined) notes.push(t('fly.report.unrated', { count: unrated.length, label }));
  const unplaced = rows.filter(noPoint).length;
  if (unplaced > 0) notes.push(t('inspectionPrint.noPins', { count: unplaced }));
  return notes.map((n) => `<p class="small">${txt(n)}</p>`).join('');
}

/** The register of one space under its name: its description, its issues, its notes. */
function groupRegister(g: ReportGroup, first: boolean): string {
  const title = g.main ? t('fly.space.main') : t('fly.report.group', { name: g.name });
  return `<div class="space" data-space="${esc(g.space)}">
  <h3 style="margin:${first ? '0' : '7mm'} 0 2mm;break-after:avoid">${txt(title)}</h3>
  ${g.description ? `<p class="small" style="margin:0 0 2mm">${txt(g.description)}</p>` : ''}
  <table>${REGISTER_HEAD}<tbody>${registerRows(g.rows)}</tbody></table>
  ${importNotes(g.rows)}
</div>`;
}

function register(m: ReportModel): string {
  const groups = spaceGroups(m);
  const body =
    groups.length > 0
      ? groups.map((g, i) => groupRegister(g, i === 0)).join('\n')
      : `<table>${REGISTER_HEAD}<tbody>${registerRows(m.rows)}</tbody></table>${importNotes(m.rows)}`;
  const tables = fieldTables(m.rows)
    .map((t) => {
      const head = t.columns
        .map((c) => `<th>${txt(c.unit ? `${c.label} (${c.unit})` : c.label)}</th>`)
        .join('');
      const body = t.rows
        .map(
          (r) =>
            `<tr><td class="code">${esc(r.code)}</td><td>${txt(r.title)}</td>${r.values.map((v) => `<td class="val">${txt(fieldText(v))}</td>`).join('')}</tr>`,
        )
        .join('');
      return `<table class="fields"><thead><tr><th>Code</th><th>Title</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
    })
    .join('');
  return `<section class="register">
  <h2>${m.review?.confirmed === m.total ? txt(t('inspection.defectsLabel')) : 'Issue register'}</h2>
  ${body}
  ${tables ? `<h2 class="fields-title">Recorded values</h2>${tables}` : ''}
</section>`;
}

/** Where an issue is, as its page prints it: a local place in the catalogue's words. */
function positionText(r: ReportRow): string {
  if (r.local) {
    const [x, y, z] = r.local.xyz;
    return t('fly.local.place', {
      x: x.toFixed(2),
      y: y.toFixed(2),
      z: z.toFixed(2),
      space: r.local.name,
    });
  }
  return r.coords || (noPoint(r) ? t('fly.report.noPoint') : 'Not placed');
}

/**
 * The caption of an issue's photo: its name, or "Thermal" for the thermal picture of an imported
 * finding, which the card captions the same.
 */
export function photoCaption(r: ReportRow): string {
  if (!r.photo) return 'Photo';
  return r.photo.thermal ? t('fly.card.thermal') : `Photo ${r.photo.photo}`;
}

/** Both location views print at the same size. Only the close-up has a camera choice. */
export function inspectionLocation(
  r: ReportRow,
  views: InspectionViews,
  meta: [string, string][],
): string {
  const { overview, detail, mode, path, unavailable } = views;
  const figure = (src: string, label: string, caption: string) =>
    `<figure><img src="${esc(src)}" alt=""><figcaption><strong>${txt(label)}</strong> · ${txt(caption)}</figcaption></figure>`;
  const missing = (line: string) => `<p class="review-missing">${txt(line)}</p>`;
  const room = overview
    ? figure(
        overview,
        t('inspectionPrint.overview'),
        t(path ? 'inspectionPrint.path' : 'inspectionPrint.noPath'),
      )
    : missing(t('inspectionPrint.noOverview'));
  const close =
    r.position && detail && mode !== 'none'
      ? figure(detail, t('inspectionPrint.detail'), t(`inspectionPrint.${mode}`))
      : missing(t(r.position ? 'inspectionPrint.noDetail' : 'inspectionPrint.unplaced'));
  const pictures =
    overview || (r.position && detail)
      ? `<div class="review-views">${room}${close}</div>`
      : missing(
          [
            unavailable ?? t('inspectionPrint.noViews'),
            r.position ? '' : t('inspectionPrint.unplaced'),
          ]
            .filter(Boolean)
            .join(' '),
        );

  const reference = (['component', 'landmark', 'station'] as const)
    .map((key) => {
      const value = r.locator?.[key]?.trim().replace(/\s+/g, ' ');
      return value
        ? `<div><dt>${txt(t(`inspectionPrint.${key}`))}</dt><dd>${txt(value)}</dd></div>`
        : '';
    })
    .join('');
  const facts: string[] = [];
  for (let i = 0; i < meta.length; i += 2) {
    const cells = meta
      .slice(i, i + 2)
      .map(([label, value]) => `<dt>${txt(label)}</dt><dd>${txt(value)}</dd>`)
      .join('');
    facts.push(`<dl class="review-facts">${cells}</dl>`);
  }
  return (
    pictures + (reference ? `<dl class="review-reference">${reference}</dl>` : '') + facts.join('')
  );
}

/** The lead and the two related views fit together. Further pairs can break onto another page. */
export function inspectionGallery(inspection: InspectionPrint): string {
  const figure = (p: InspectionPrint['photos'][number]) =>
    `<figure>${p.src ? `<img src="${esc(p.src)}" alt="">` : `<div class="noimg">${txt(t('reports.photoUnavailable'))}</div>`}<figcaption>${txt(p.caption)}</figcaption></figure>`;
  const [lead, ...rest] = inspection.photos;
  if (!lead) return `<p class="review-empty">${txt(t('house.issue.noPhoto'))}</p>`;
  const side = rest.splice(0, 2);
  const blocks = [
    `<div class="review-gallery pictures-${String(side.length + 1)}">${figure(lead)}${side.length ? `<div>${side.map(figure).join('')}</div>` : ''}</div>`,
  ];
  for (let n = 0; n < rest.length; n += 2) {
    blocks.push(
      `<div class="review-gallery review-pair">${rest
        .slice(n, n + 2)
        .map(figure)
        .join('')}</div>`,
    );
  }
  return blocks.join('');
}

/** Each label and paragraph can flow separately through either template's page layout. */
export function inspectionText(entries: [string, string][], rows = false): string {
  return entries
    .filter(([, value]) => value.trim())
    .map(([label, value]) => {
      const pair = `<h3 class="review-label">${txt(label)}</h3><p class="review-text">${esc(noDashes(value))}</p>`;
      return rows ? `<div class="review-row">${pair}</div>` : pair;
    })
    .join('');
}

function issuePage(r: ReportRow, img: IssueImages | undefined, space: string | null): string {
  const fig = (src: string | undefined, caption: string, empty: string) =>
    `<figure>${src ? `<img src="${esc(src)}" alt="">` : `<div class="noimg">${esc(empty)}</div>`}<figcaption>${esc(caption)}</figcaption></figure>`;
  const flight = flightLine(r.flight);
  const caveat = locationNote(r);
  const meta: [string, string][] = [
    ...(space === null ? [] : ([[t('fly.space.menu'), space]] as [string, string][])),
    ['Class', r.classLabel],
    ['Status', r.status],
    ...(img?.inspection?.views && r.locator?.component?.trim()
      ? []
      : [['Zone', r.zone] as [string, string]]),
    ['Position', positionText(r)],
    ...(caveat ? [['Location check', caveat] as [string, string]] : []),
    ...(r.wgs84 ? ([['WGS84', r.wgs84]] as [string, string][]) : []),
    ...(img?.inspection?.views
      ? []
      : r.fields.map((f): [string, string] => [f.label, fieldText(f)])),
    img?.inspection && r.photoCount !== undefined
      ? [t('house.coverage.linkedPhotos'), String(r.photoCount)]
      : ['Sightings', String(r.sightings)],
    ['Author', r.author],
    ['Updated', r.updatedAt],
  ];
  const view = fig(
    img?.view,
    img?.view && img.cloud ? t('fly.report.viewCloud') : '3D view',
    r.position
      ? (img?.noView ?? '3D view not available')
      : noPoint(r)
        ? t('fly.report.noPoint')
        : 'No 3D position',
  );
  const facts = `<dl class="meta">${meta.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${txt(v)}</dd>`).join('')}</dl>`;
  const header = `<header class="ih"><span class="code">${esc(r.code)}</span><h3>${txt(r.title)}</h3>${chip(r.severityColor, r.severityLabel)}</header>${flight ? `<p class="small flight" style="margin:-2mm 0 3mm">${img?.inspection ? txt(t('house.issue.flight')) + ' · ' : ''}${txt(flight)}</p>` : ''}`;
  if (img?.inspection) {
    const location = img.inspection.views
      ? inspectionLocation(r, img.inspection.views, meta)
      : `<div class="figs review-overview">${view}${facts}</div>`;
    const fields = img.inspection.views
      ? r.fields.map((f): [string, string] => [f.label, fieldText(f)])
      : [];
    // Chromium repeats a table header on continuation sheets, including a long assessment.
    return `<section class="issue-page" data-inspection>
      <table class="review-pages" role="presentation"><thead><tr><td>${header}</td></tr></thead><tbody><tr><td>
      ${location}
      ${inspectionGallery(img.inspection)}
      ${inspectionText([...img.inspection.details, ...fields, [t('house.issue.note'), r.note], [t('house.issue.action'), r.inspectionAction ?? '']], true)}
      </td></tr></tbody></table>
    </section>`;
  }
  return `<section class="issue-page">
  ${header}
  <div class="figs">
    ${fig(img?.photo, r.photoFallback ? photoCaption(r) + ' · ' + t('reports.photoFallback') : photoCaption(r), r.photo ? t('reports.photoUnavailable') : 'No photo')}
    ${view}
  </div>
  ${facts}
  ${r.note ? `<div class="note">${txt(r.note)}</div>` : ''}
</section>`;
}

/** The whole report body. */
export function reportHtml(
  m: ReportModel,
  images: ReadonlyMap<string, IssueImages>,
  delivery?: InspectionPrintRevision,
): string {
  const groups = spaceGroups(m);
  return [
    brandStyle(m.branding),
    cover(m, delivery),
    ...(delivery ? [registerApproval(m, delivery)] : []),
    summary(m, delivery),
    ...(m.review && !m.total ? [] : [register(m)]),
    ...(groups.length > 0
      ? groups.flatMap((g) => g.rows.map((r) => issuePage(r, images.get(r.id), groupName(g))))
      : m.rows.map((r) => issuePage(r, images.get(r.id), null))),
  ].join('\n');
}
