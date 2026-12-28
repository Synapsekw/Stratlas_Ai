// The sections of the house report, laid out with the Pager. Every string comes from the i18n
// catalogue; data text is escaped and has no em or en dashes.
import {
  fieldTables,
  formatFieldValue,
  noDashes,
  type HouseModel,
  type PlanPoint,
  type ReportBranding,
  type ReportRow,
} from '@aio/project/export';
import {
  DEFAULT_SPACE_ID,
  type InspectionPrintRevision,
  type NarrativeSectionId,
  type ReportSectionId,
} from '@aio/schema';
import { t } from '@aio/ui';
import { flightLine, locationNote } from '../../issueCard/flightLine';
import { listOf, longDate, num, num1 } from '../../report/narrativeTemplate';
import {
  barChart,
  esc,
  inspectionLines,
  inspectionGallery,
  inspectionLocation,
  inspectionText,
  logoUrl,
  spaceGroups,
} from '../layout';
import type { InspectionPrint } from '../reviewPrint';
import { revisionLabel, revisionDetails } from '../delivery';
import { isFlat, planMap, sideView } from './charts';
import type { Pager } from './pager';
import { layoutHaul, layoutHydrology, type SiteRuns } from './runs';
import {
  formats,
  inventoryBlock,
  latestInventory,
  layoutEarthworks,
  layoutLandfill,
  layoutMeasurements,
  layoutStockpiles,
  layoutVolumeOverTime,
  pilePlan,
} from './survey';
import type { ReportSurveyData } from './surveyData';

type Key = Parameters<typeof t>[0];
const tk = (key: string, vars?: Record<string, string | number>) => t(key as Key, vars);

/** Text for the report: escaped, no em or en dashes. */
export const txt = (s: string): string => esc(noDashes(s));

/** Narrative text: escaped, [bracketed] prompts the author still has to replace marked. */
export const narrativeHtml = (s: string): string =>
  txt(s).replace(/\[([^\]\n]{1,300})\]/g, '<mark>[$1]</mark>');

export function el(html: string): HTMLElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  const first = tpl.content.firstElementChild;
  if (!(first instanceof HTMLElement)) throw new Error('Report block is not an element');
  return first;
}

export interface HouseImages {
  rooms?: ReadonlyMap<string, string>;
  /** Project picture (`thumbnail.jpg`). */
  thumbnail?: string;
  /** Overview renders of the 3D model. */
  overview: string[];
}

export interface HouseContext {
  delivery?: InspectionPrintRevision | undefined;
  h: HouseModel;
  text: Record<NarrativeSectionId, string>;
  images: HouseImages;
  product: string;
  /** A report of one section (the run's accuracy report PDF): its name in the frame and cover. */
  only?: { kicker: string };
  /** M11: the survey sections' data (`surveyData.ts`), when any of them prints. */
  survey?: ReportSurveyData | null;
  /** M11: the haul-road and hydrology runs the `haul` and `hydrology` sections print (`runs.ts`). */
  runs?: SiteRuns | null;
}

/** What the frame and the cover call the report. */
const reportKicker = (ctx: HouseContext): string => ctx.only?.kicker ?? kickerOf(ctx.h);

export const kickerOf = (h: HouseModel): string => tk(`house.kicker.${h.kind}`);
export const disclaimerOf = (h: HouseModel, delivery?: InspectionPrintRevision): string =>
  delivery ? t('inspectionPrint.assessment') : tk(`house.disclaimer.${h.kind}`);

export const chip = (color: string, label: string): string =>
  `<span class="sev" style="--c:${esc(color)}"><i></i>${txt(label)}</span>`;

const statusLabel = (s: string) => tk(`house.status.${s}`);

/** Chart widths in CSS pixels: the full page body (182 mm) and half of it. */
const FULL = 688;
const HALF = 333;

/** A height in metres: centimetres below 10 m, decimetres above. */
export const metres = (h: number): string =>
  `${Math.abs(h) < 10 ? (Math.round(h * 100) / 100).toString() : num1(h)} m`;

/* ----------------------------------------------------------------------------------- frames */

/** The small brand mark in a page header: logo, else company name, else nothing. */
function headerBrand(b: ReportBranding): string {
  if (b.logo) return `<img class="pg-logo" src="${esc(logoUrl(b.logo))}" alt="">`;
  if (b.name) return `<span class="pg-co">${txt(b.name)}</span>`;
  return '';
}

/** Header and footer of a content page; the page number is filled in once laid out. */
export function frameHtml(ctx: HouseContext): string {
  const b = ctx.h.base.branding;
  const left = b.name ? txt(b.name) : b.credit ? txt(b.credit) : '';
  return `<header class="pg-h">${headerBrand(b)}<span class="pg-t">${txt(reportKicker(ctx))} · ${txt(ctx.h.base.title)}</span><span class="pg-s">${ctx.delivery ? esc(revisionLabel(ctx.delivery)) : txt(tk('house.state', { date: ctx.h.base.date }))}</span></header><div class="pg-b"></div><footer class="pg-f"><span class="pg-fl">${left}</span><span class="pg-fc">${txt(disclaimerOf(ctx.h, ctx.delivery))}</span>${auditFooter(ctx.h)}<span class="pg-n"></span></footer>`;
}

/** M9: the audit head on every page (short hash, count, verified), when the project has one. */
export function auditFooter(h: HouseModel): string {
  if (!h.audit) return '';
  const line = tk('audit.report.footer', {
    head: h.audit.root.slice(0, 16),
    count: num(h.audit.count),
    verified: tk(h.audit.verified ? 'audit.report.footer.yes' : 'audit.report.footer.no'),
  });
  return `<span class="pg-fa">${txt(line)}</span>`;
}

/* ------------------------------------------------------------------------------------ cover */

export function coverHtml(ctx: HouseContext): string {
  const { h } = ctx;
  const b = h.base.branding;
  const inspection = inspectionLines(h.base);
  const first = h.captures[0];
  const last = h.captures.at(-1);
  const captured =
    first && last
      ? first.date === last.date
        ? longDate(first.date)
        : `${longDate(first.date)} ${tk('house.and')} ${longDate(last.date)}`
      : '';
  const counts = (
    ctx.only
      ? []
      : [
          h.base.total > 0 || h.kind === 'inspection'
            ? h.base.review?.confirmed === h.base.total
              ? t('inspection.defects', { count: h.base.total })
              : tk('house.n.issues', { count: h.base.total, n: num(h.base.total) })
            : '',
          inspection.counts ||
            (h.totals.photos > 0
              ? tk('house.n.photos', { count: h.totals.photos, n: num(h.totals.photos) })
              : ''),
        ]
  ).filter(Boolean);
  const mark = b.logo
    ? `<div class="cv-mark"><span class="cv-logo"><img src="${esc(logoUrl(b.logo))}" alt=""></span></div>`
    : b.name
      ? `<div class="cv-mark"><span class="cv-name">${txt(b.name)}</span></div>`
      : '';
  const bg = ctx.images.thumbnail
    ? `<img class="cv-bg" src="${esc(ctx.images.thumbnail)}" alt="">`
    : '';
  const who = [h.base.customer, h.base.site].filter(Boolean).map(txt).join(' · ');
  const bottom = b.name
    ? txt(tk('house.cover.preparedBy', { name: b.name }))
    : txt(tk('house.cover.made', { product: ctx.product }));
  return `${bg}<div class="cv-shade"></div><div class="cv-in${mark ? '' : ' solo'}">${mark}<div class="cv-text">
  <div class="cv-kicker">${ctx.delivery ? esc(revisionLabel(ctx.delivery)) : txt(tk('house.cover.status'))}</div>
  <h1>${txt(h.base.title)}</h1>
  <div class="cv-sub">${txt(reportKicker(ctx))}</div>
  ${who ? `<div class="cv-line">${who}</div>` : ''}
  <div class="cv-line">${[captured ? txt(tk('house.cover.captured', { date: captured })) : '', txt(tk('house.cover.issued', { date: longDate(h.base.date) }))].filter(Boolean).join(' · ')}</div>
  ${!ctx.only && inspection.dates ? `<div class="cv-line">${txt(tk('house.flightDates'))} · ${txt(inspection.dates)}</div>` : ''}
  ${counts.length ? `<div class="cv-line">${txt(counts.join(' · '))}</div>` : ''}
  ${!ctx.only && h.base.review ? `<div class="cv-line">${txt(t('inspection.evidence', { ...h.base.review }))}</div>` : ''}
</div></div><div class="cv-foot">${bottom}</div>`;
}

export function backHtml(ctx: HouseContext): string {
  const b = ctx.h.base.branding;
  const year = ctx.h.base.date.slice(0, 4);
  const text = b.name
    ? tk('house.back.rights', { year, name: b.name })
    : tk('house.back.neutral', { product: ctx.product });
  const mark = b.logo
    ? `<span class="cv-logo"><img src="${esc(logoUrl(b.logo))}" alt=""></span>`
    : '';
  return `<div class="bk-in">${mark}<p>${txt(text)}</p></div>`;
}

/* --------------------------------------------------------------------------------- contents */

export interface ContentsEntry {
  label: string;
  page: number;
  /** Appendix letter or section number. */
  num: string;
  sub?: boolean;
}

export function contentsHtml(entries: readonly ContentsEntry[], kicker: string): string {
  const rows = entries
    .map(
      (e) =>
        `<li class="${e.sub ? 'sub' : ''}"><span class="ct-n">${esc(e.num)}</span><span class="ct-l">${txt(e.label)}</span><span class="ct-d"></span><span class="ct-p">${String(e.page)}</span></li>`,
    )
    .join('');
  return `<div class="kicker">${txt(kicker)}</div><h1>${txt(tk('house.contents'))}</h1><ol class="contents">${rows}</ol>`;
}

/* ---------------------------------------------------------------------------- flow helpers */

export function heading(p: Pager, kicker: string, title: string): void {
  p.add(el(`<div class="kicker">${txt(kicker)}</div>`), true);
  p.add(el(`<h1>${txt(title)}</h1>`), true);
}

export function subheading(p: Pager, title: string): void {
  p.add(el(`<h2>${txt(title)}</h2>`), true);
}

function paragraphs(p: Pager, text: string): void {
  for (const para of text.split(/\n\s*\n/)) {
    const s = para.trim();
    if (s) p.add(el(`<p class="nar">${narrativeHtml(s)}</p>`));
  }
}

export function tableMaker(cls: string, head: readonly string[]) {
  return () => {
    const table = el(
      `<table class="${cls}"><thead><tr>${head.map((x) => `<th>${txt(x)}</th>`).join('')}</tr></thead><tbody></tbody></table>`,
    );
    const tbody = table.querySelector('tbody');
    if (!tbody) throw new Error('tbody');
    return { table, tbody: tbody as HTMLElement };
  };
}

export const row = (cells: readonly string[], cls = '') =>
  el(
    `<table><tbody><tr class="${cls}">${cells.map((c) => `<td>${c}</td>`).join('')}</tr></tbody></table>`,
  ).querySelector('tr') as HTMLElement;

export function tiles(
  items: readonly { value: string; label: string; color?: string }[],
): HTMLElement {
  return el(
    `<div class="tiles">${items
      .map(
        (x) =>
          `<div class="tile"${x.color ? ` style="--c:${esc(x.color)}"` : ''}><b>${esc(x.value)}</b><span>${txt(x.label)}</span></div>`,
      )
      .join('')}</div>`,
  );
}

/* ---------------------------------------------------------------------------------- summary */

/** Imported inspections and dated survey captures are separate records. */
function captureTiles(h: HouseModel) {
  const items = [];
  if (h.inspections.length > 0)
    items.push({ value: num(h.inspections.length), label: tk('house.kpi.inspections') });
  if (h.base.inspection)
    items.push({ value: num(h.base.inspection.flights), label: tk('house.col.flights') });
  if (h.captures.length > 0 || !h.hasLocal)
    items.push({
      value: num(h.captures.length),
      label: tk(h.hasLocal ? 'house.kpi.captures' : 'house.kpi.surveys'),
    });
  return items;
}

export function layoutSummary(p: Pager, ctx: HouseContext, n: string): void {
  const { h } = ctx;
  heading(p, `${n} · ${kickerOf(h)}`, tk('house.sec.summary'));
  paragraphs(p, ctx.text.summary);
  const items: { value: string; label: string; color?: string }[] = [];
  if (h.base.total > 0 || h.kind === 'inspection')
    items.push({
      value: num(h.base.total),
      label:
        h.base.review?.confirmed === h.base.total
          ? t('inspection.defectsLabel')
          : tk('house.kpi.issues'),
    });
  // graded levels; uncertain items get their own tile below
  const graded = h.uncertain.length > 0 ? h.base.bySeverity.slice(0, -1) : h.base.bySeverity;
  for (const s of graded)
    if (s.count > 0) items.push({ value: num(s.count), label: s.label, color: s.color });
  if (h.uncertain.length > 0)
    items.push({ value: num(h.uncertain.length), label: tk('house.kpi.uncertain') });
  if (h.volumes && h.volumes.dates.length > 0) {
    // the latest total and its change, in the site's units (the Volumes view's figures)
    items.push({ value: h.volumes.text.total, label: tk('house.kpi.volume') });
    if (h.volumes.text.change !== null)
      items.push({ value: h.volumes.text.change, label: tk('house.kpi.change') });
  }
  if (h.road) {
    if (h.road.networkPci !== null)
      items.push({ value: num1(h.road.networkPci), label: tk('house.kpi.pci') });
    items.push({ value: num1(h.road.lengthKm), label: tk('house.kpi.length') });
  }
  const available = h.base.inspection?.availablePhotos;
  if (available !== undefined)
    items.push({ value: num(available), label: tk('house.coverage.availablePhotos') });
  else if (h.totals.photos > 0)
    items.push({ value: num(h.totals.photos), label: tk('house.kpi.photos') });
  items.push(...captureTiles(h));
  if (h.base.inspection) {
    for (let i = 0; i < items.length; i += 6) p.add(tiles(items.slice(i, i + 6)));
    p.add(
      el(
        `<p class="caption">${h.base.byStatus
          .filter((s) => (!ctx.delivery && !h.base.review) || s.count > 0)
          .map((s) => `${txt(tk('house.status.' + s.status))} ${num(s.count)}`)
          .join(' · ')}</p>`,
      ),
    );
    if (h.base.review)
      p.add(el(`<p class="caption">${txt(t('inspection.evidence', { ...h.base.review }))}</p>`));
    if (available !== undefined)
      p.add(el(`<p class="caption">${txt(tk('house.coverage.available'))}</p>`));
  } else p.add(tiles(items.slice(0, 6)));
  const worst = h.base.rows.filter((r) => r.severity !== 'uncertain').slice(0, 8);
  if (worst.length > 0) {
    subheading(p, tk('house.worst'));
    p.table(
      tableMaker('grid worst', [
        tk('house.col.code'),
        tk('house.col.severity'),
        tk('house.col.title'),
        tk('house.col.zone'),
      ]),
      worst.map((r) =>
        row([
          `<b>${esc(r.code)}</b>`,
          chip(r.severityColor, r.severityLabel),
          txt(r.title),
          txt(r.zone),
        ]),
      ),
    );
  } else if (h.base.total > 0) {
    p.add(el(`<p class="empty">${txt(tk('house.noRatings'))}</p>`));
  } else if (h.kind === 'inspection' && !h.base.review) {
    p.add(el(`<p class="empty">${txt(tk('house.noIssues'))}</p>`));
  }
  largestPiles(p, ctx);
}

/** The largest piles on the latest survey date: their current figures and change since. */
function largestPiles(p: Pager, ctx: HouseContext): void {
  const data = ctx.survey;
  if (!data || data.volumes.piles.length === 0) return;
  const { cur, prev } = latestInventory(data);
  if (!cur || cur.parts.length === 0) return;
  const f = formats(data.basis, data.settings);
  const byId = new Map(data.volumes.piles.map((x) => [x.id, x]));
  const before = new Map((prev?.parts ?? []).map((x) => [x.id, x.valueM3]));
  const largest = [...cur.parts].sort((a, b) => b.valueM3 - a.valueM3).slice(0, 8);
  subheading(p, tk('house.volumes.largest'));
  p.table(
    tableMaker('grid num', [
      tk('house.col.pile'),
      tk('house.survey.col.volumeOn', { date: longDate(cur.date) }),
      tk('house.survey.col.change'),
    ]),
    largest.map((x) => {
      const pile = byId.get(x.id);
      const was = before.get(x.id);
      return row(
        [
          `<b>${txt(pile ? `${pile.ref} ${pile.label}` : x.id)}</b>`,
          esc(f.volume(x.valueM3)),
          was === undefined ? '' : esc(f.volume(x.valueM3 - was)),
        ],
        'num',
      );
    }),
  );
}

/* ------------------------------------------------------------------------------------ scope */

export function layoutRevision(
  p: Pager,
  ctx: HouseContext,
  n: string,
  d: InspectionPrintRevision,
): void {
  heading(p, `${n} · ${kickerOf(ctx.h)}`, tk('house.sec.approvals'));
  p.add(el(`<h2 class="revision-value">${esc(revisionLabel(d))}</h2>`), true);
  if (d.previous)
    p.add(
      el(
        `<p class="caption">${txt(t('inspectionPrint.supersedes', { revision: String(d.previous) }))}</p>`,
      ),
    );
  for (const [label, value] of revisionDetails(d, ctx.h.base)) {
    subheading(p, label);
    p.add(el(`<p class="nar revision-value">${esc(value)}</p>`));
  }
  subheading(p, t('inspectionPrint.exceptions'));
  const notes = d.exceptions.length ? d.exceptions : [t('inspectionPrint.noExceptions')];
  for (const note of notes) p.add(el(`<p class="nar revision-value">${esc(note)}</p>`));
}

export function layoutScope(p: Pager, ctx: HouseContext, n: string): void {
  const { h } = ctx;
  heading(p, `${n} · ${kickerOf(h)}`, tk('house.sec.scope'));
  paragraphs(p, ctx.text.method);
  p.add(
    el(`<div class="limits">
  <div><b>01</b><h3>${txt(tk('house.limit.visual'))}</h3><p>${txt(tk(`house.limit.visual.${h.kind}`))}</p></div>
  <div><b>02</b><h3>${txt(ctx.delivery ? t('inspectionPrint.limit') : tk('house.limit.draft'))}</h3><p>${txt(ctx.delivery ? t('inspectionPrint.limitText') : tk('house.limit.draftText'))}</p></div>
  <div><b>03</b><h3>${txt(tk('house.limit.positions'))}</h3><p>${txt(tk(h.hasLocal ? 'house.limit.localPositions' : 'house.limit.positionsText'))}</p></div>
</div>`),
  );
  for (const s of h.scale) {
    subheading(p, h.scale.length > 1 ? `${tk('house.scale')} · ${s.model}` : tk('house.scale'));
    const rows = s.levels.map((l) =>
      row([chip(l.color, `${String(l.value)} · ${l.label}`), txt(l.criteria), txt(l.action)]),
    );
    if (s.uncertain) rows.push(row([chip(s.uncertain.color, s.uncertain.label), '', '']));
    p.table(
      tableMaker('grid scale', [
        tk('house.col.level'),
        tk('house.col.criteria'),
        tk('house.col.action'),
      ]),
      rows,
    );
  }
}

/* ------------------------------------------------------------------------------------- site */

export function layerKindLabel(kind: string, role: string | null): string {
  return role ? tk(`house.role.${role}`) : tk(`house.layer.${kind}`);
}

export function layerAmount(r: { kind: string; count: number | null }): string {
  if (r.count === null) return '';
  if (r.kind === 'pointcloud') return tk('house.n.points', { n: num(r.count) });
  if (r.kind === 'walk') return tk('house.n.walkmin', { n: num(r.count) });
  if (r.kind === 'photos') return tk('house.n.photos', { count: r.count, n: num(r.count) });
  if (r.kind === 'panoramas') return tk('house.n.panoramas', { count: r.count, n: num(r.count) });
  return num(r.count);
}

/** Severity colours ranked worst last, so the worst dots are drawn on top. */
function colourRank(h: HouseModel): Map<string, number> {
  const rank = new Map<string, number>();
  [...h.base.bySeverity].reverse().forEach((s, i) => rank.set(s.color, i));
  return rank;
}

/**
 * The findings map, as blocks to lay out: the plan (and the side view of a tall asset) of the
 * placed issues. Every space has its own frame, so a project with issues in several spaces gets
 * one plan per space under the space's name, never the points of two spaces in one drawing.
 */
export function coverageBlocks(h: HouseModel, rooms?: ReadonlyMap<string, string>): string[] {
  const rank = colourRank(h);
  const maps = (points: readonly PlanPoint[], local: boolean, name?: string, room?: string) => {
    const top = local
      ? [name, tk('house.coverage.localPlan')].filter(Boolean).join(' · ')
      : tk('house.coverage.plan');
    const side = tk(local ? 'house.coverage.localSide' : 'house.coverage.side');
    const plan = (w: number, ht: number) =>
      `<figure>${planMap(points, rank, top, { width: w, height: ht }, local)}<figcaption>${txt(top)}</figcaption></figure>`;
    if (local && room)
      return `<div class="maps">${plan(340, 260)}<figure><img style="width:100%;max-height:68mm;object-fit:contain" src="${esc(room)}" alt=""><figcaption>${txt(tk('house.coverage.room'))}</figcaption></figure></div>`;
    return isFlat(points)
      ? `<div class="maps one">${plan(FULL, 330)}</div>`
      : `<div class="maps">${plan(340, 260)}<figure>${sideView(points, rank, side)}<figcaption>${txt(side)}</figcaption></figure></div>`;
  };
  const plans = h.plans ?? [];
  if (plans.length < 2)
    return [
      maps(
        h.plan,
        plans[0]?.local ?? h.hasLocal,
        plans[0]?.name,
        plans[0] ? rooms?.get(plans[0].space) : undefined,
      ),
    ];
  return plans.map((s) => {
    const label = `<p class="caption" data-space="${esc(s.space)}"><b>${txt(
      s.space === DEFAULT_SPACE_ID
        ? tk('fly.space.main')
        : tk('fly.report.group', { name: s.name }),
    )}</b></p>`;
    const plan = maps(s.points, s.local, undefined, rooms?.get(s.space));
    return `<div>${label}${plan}</div>`;
  });
}

export function layoutSite(p: Pager, ctx: HouseContext, n: string): void {
  const { h } = ctx;
  heading(p, `${n} · ${kickerOf(h)}`, tk('house.sec.site'));
  const data = h.totals;
  const items = [
    ...captureTiles(h),
    { value: num(h.layers.length), label: tk('house.kpi.layers') },
  ];
  if (data.photos > 0) items.push({ value: num(data.photos), label: tk('house.layer.photos') });
  if (data.points > 0)
    items.push({ value: num1(data.points / 1e6), label: tk('house.kpi.points') });
  if (data.videos > 0) items.push({ value: num(data.videos), label: tk('house.layer.video') });
  if (data.walks > 0) {
    items.push({ value: num(data.walks), label: tk('house.kpi.walks') });
    items.push({ value: num(data.walkMinutes), label: tk('house.kpi.walkmin') });
  }
  p.add(tiles(items));
  if (h.inspections.length > 0) {
    subheading(p, tk('house.kpi.inspections'));
    p.table(
      tableMaker('grid', [tk('house.col.inspection'), tk('house.col.flights')]),
      h.inspections.map((s) => row([txt(s.name), txt(listOf(s.flights))])),
    );
  }
  if (h.captures.length > 0) {
    subheading(p, tk(h.hasLocal ? 'house.kpi.captures' : 'house.captures'));
    p.table(
      tableMaker('grid', [
        tk('house.col.date'),
        tk(h.hasLocal ? 'house.col.capture' : 'house.col.survey'),
      ]),
      h.captures.map((c) => row([esc(longDate(c.date)), txt(c.label)])),
    );
  }
  const figs: string[] = [];
  if (ctx.images.thumbnail)
    figs.push(
      `<figure><img src="${esc(ctx.images.thumbnail)}" alt=""><figcaption>${txt(tk('house.picture'))}</figcaption></figure>`,
    );
  ctx.images.overview.forEach((src, i) => {
    const caption = h.hasLocal
      ? tk('house.overview')
      : tk(i === 0 ? 'house.overview.sw' : 'house.overview.ne');
    figs.push(
      `<figure><img src="${esc(src)}" alt=""><figcaption>${txt(caption)}</figcaption></figure>`,
    );
  });
  if (figs.length > 0) {
    subheading(p, ctx.images.overview.length > 0 ? tk('house.overview') : tk('house.picture'));
    p.add(
      el(
        `<div class="figs n${String(Math.min(figs.length, 3))}">${figs.slice(0, 3).join('')}</div>`,
      ),
    );
  }
  const piles = pilePlan(ctx.survey, tk('house.pileMap'));
  if (piles) {
    subheading(p, tk('house.pileMap'));
    p.add(el(`<figure class="chartfig">${piles}</figure>`));
    p.add(el(`<p class="caption">${txt(tk('house.pileMap.caption'))}</p>`));
  }
  // a stockpile survey without issues: the pile map stands in for the findings map
  if (!piles || h.plan.length > 0) {
    subheading(p, tk('house.coverage'));
    if (h.plan.length > 0) {
      for (const block of coverageBlocks(h, ctx.images.rooms)) p.add(el(block));
      p.add(el(`<p class="caption">${txt(tk('house.coverage.caption'))}</p>`));
    } else {
      p.add(
        el(
          `<p class="empty">${txt(tk(h.hasLocal ? 'house.coverage.noPosition' : 'house.coverage.none'))}</p>`,
        ),
      );
    }
  }
  subheading(p, tk('house.data'));
  kindTable(p, h);
}

/** The project data by kind: layers and amounts (the full list is in an appendix). */
function kindTable(p: Pager, h: HouseModel): void {
  const groups = new Map<string, { label: string; layers: number; count: number; kind: string }>();
  for (const l of h.layers) {
    const label = layerKindLabel(l.kind, l.role);
    const g = groups.get(label) ?? { label, layers: 0, count: 0, kind: l.kind };
    g.layers++;
    g.count += l.count ?? 0;
    groups.set(label, g);
  }
  p.table(
    tableMaker('grid kinds', [
      tk('house.col.kind'),
      tk('house.col.layers'),
      tk('house.col.amount'),
    ]),
    [...groups.values()].map((g) =>
      row([
        txt(g.label),
        num(g.layers),
        esc(g.count > 0 ? layerAmount({ kind: g.kind, count: g.count }) : ''),
      ]),
    ),
  );
}

function layerTable(p: Pager, h: HouseModel): void {
  p.table(
    tableMaker('grid layers', [
      tk('house.col.kind'),
      tk('house.col.layer'),
      tk('house.col.amount'),
    ]),
    h.layers.map((l) =>
      row([txt(layerKindLabel(l.kind, l.role)), txt(l.name), esc(layerAmount(l))]),
    ),
  );
}

/* ------------------------------------------------------------------------------- statistics */

export function layoutStatistics(p: Pager, ctx: HouseContext, n: string): void {
  const { h } = ctx;
  const b = h.base;
  heading(p, `${n} · ${kickerOf(h)}`, tk('house.sec.statistics'));
  if (ctx.text.findings) {
    subheading(p, tk('house.findings'));
    paragraphs(p, ctx.text.findings);
  }
  if (b.total > 0) {
    p.add(
      el(
        `<div class="tiles">${b.byStatus
          .filter((s) => (!ctx.delivery && !h.base.review) || s.count > 0)
          .map(
            (s) =>
              `<div class="tile"><b>${num(s.count)}</b><span>${txt(statusLabel(s.status))}</span></div>`,
          )
          .join('')}</div>`,
      ),
    );
    p.add(
      el(
        `<figure class="chartfig"><figcaption>${txt(tk('house.bySeverity'))}</figcaption>${barChart(b.bySeverity, FULL)}</figure>`,
      ),
    );
    const zones = b.byZone
      .slice(0, 14)
      .map((z) => ({ label: z.zone, color: 'var(--acc)', count: z.count }));
    const more =
      b.byZone.length > 14
        ? `<p class="caption">${txt(tk('house.moreZones', { n: num(b.byZone.length - 14) }))}</p>`
        : '';
    p.add(
      el(
        `<div class="charts2"><figure class="chartfig"><figcaption>${txt(tk('house.byClass'))}</figcaption>${barChart(b.byClass.slice(0, 14), HALF)}</figure><figure class="chartfig"><figcaption>${txt(tk('house.byZone'))}</figcaption>${barChart(zones, HALF)}${more}</figure></div>`,
      ),
    );
  } else if (!h.volumes && !h.road) {
    p.add(
      el(
        `<p class="empty">${txt(h.base.review ? t('inspection.zero') : tk('house.noIssues'))}</p>`,
      ),
    );
  }
  if (h.volumes) layoutVolumes(p, ctx);
  if (h.road) layoutRoad(p, h);
}

/** The site inventory over time (the volume measurements' engine results, the Volumes view's rule). */
function layoutVolumes(p: Pager, ctx: HouseContext): void {
  const data = ctx.survey;
  if (!data || data.volumes.inventory.length === 0) return;
  subheading(p, tk('house.volumes'));
  p.add(el(`<p class="caption">${txt(tk('house.volumes.intro'))}</p>`));
  inventoryBlock(p, data);
}

function layoutRoad(p: Pager, h: HouseModel): void {
  const r = h.road;
  if (!r) return;
  subheading(p, tk('house.pci'));
  p.add(
    el(
      `<p class="caption">${txt(
        tk('house.pci.intro', {
          standard: r.standard,
          severity: tk(`house.pci.${r.headline}`),
          units: num(r.units),
          km: num1(r.lengthKm),
          coverage: r.coveragePct === null ? '' : num1(r.coveragePct),
        }),
      )}</p>`,
    ),
  );
  p.add(
    el(
      `<figure class="chartfig"><figcaption>${txt(tk('house.pci.ratings'))}</figcaption>${barChart(
        r.ratings.map((x) => ({ label: x.label, color: x.color, count: x.count })),
        FULL,
      )}</figure>`,
    ),
  );
  subheading(p, tk('house.pci.sections'));
  p.table(
    tableMaker('grid num', [
      tk('house.col.from'),
      tk('house.col.to'),
      tk('house.col.pci'),
      tk('house.col.rating'),
    ]),
    r.sections.map((s) =>
      row(
        [
          km(s.fromKm),
          km(s.toKm),
          s.pci === null ? '' : num1(s.pci),
          s.rating ? chip(s.color, s.rating) : '',
        ],
        'num',
      ),
    ),
  );
  if (r.worst.length > 0) {
    subheading(p, tk('house.pci.worst'));
    p.table(
      tableMaker('grid', [
        tk('house.col.unit'),
        tk('house.col.km'),
        tk('house.col.pci'),
        tk('house.col.rating'),
        tk('house.col.distress'),
      ]),
      r.worst.map((w) =>
        row([esc(w.id), km(w.km), num1(w.pci), chip(w.color, w.rating), txt(w.distress)]),
      ),
    );
  }
}

/* --------------------------------------------------------------------------------- register */

/**
 * Lays out the register; returns each row's `td.page` cell so page numbers can be filled in. In a
 * project that lists spaces the issues are listed space by space, each list under the name of its
 * space (as the issue register report groups them); a project without spaces has the one list.
 */
export function layoutRegister(p: Pager, ctx: HouseContext, n: string): Map<string, HTMLElement> {
  const { h } = ctx;
  const b = h.base;
  p.add(
    el(
      `<div class="kicker">${txt(`${n} · ${b.review?.confirmed === b.total ? t('inspection.defects', { count: b.total }) : tk('house.n.issues', { count: b.total, n: num(b.total) })}`)}</div>`,
    ),
    true,
  );
  p.add(el(`<h1>${txt(tk('house.sec.register'))}</h1>`), true);
  if (b.total === 0) {
    p.add(
      el(
        `<p class="empty">${txt(h.base.review ? t('inspection.zero') : tk('house.noIssues'))}</p>`,
      ),
    );
    return new Map();
  }
  p.add(el(`<p class="caption">${txt(tk('house.register.intro'))}</p>`), true);
  const cells = new Map<string, HTMLElement>();
  const line = (r: ReportRow) => {
    const tr = row(
      [
        `<b>${esc(r.code)}</b>`,
        chip(r.severityColor, r.severityLabel),
        txt(r.classLabel),
        txt(r.title),
        txt(r.zone),
        num(r.photoCount ?? (r.photo ? 1 : 0)),
        txt(tk('house.col.listed')),
      ],
      'reg',
    );
    const last = tr.lastElementChild;
    if (last instanceof HTMLElement) {
      last.className = 'page';
      cells.set(r.id, last);
    }
    return tr;
  };
  const list = (rows: readonly ReportRow[]) => {
    p.table(
      tableMaker('grid register', [
        tk('house.col.code'),
        tk('house.col.severity'),
        tk('house.col.class'),
        tk('house.col.title'),
        tk('house.col.zone'),
        tk('house.col.photos'),
        tk('house.col.page'),
      ]),
      rows.map(line),
    );
  };
  const groups = spaceGroups(b);
  if (groups.length === 0) list(b.rows);
  for (const g of groups) {
    const name = g.main ? tk('fly.space.main') : tk('fly.report.group', { name: g.name });
    // kept with the first rows of its list, as the findings map heads each plan
    p.add(el(`<p class="caption" data-space="${esc(g.space)}"><b>${txt(name)}</b></p>`), true);
    list(g.rows);
  }
  layoutFieldTables(p, b.rows);
  return cells;
}

const fieldWords = () => ({
  yes: tk('report.fields.yes'),
  no: tk('report.fields.no'),
  unknown: tk('report.fields.unknown'),
  none: tk('report.fields.none'),
});

/** The custom values of the register, one table per set of fields, flowing over pages. */
function layoutFieldTables(p: Pager, rows: readonly ReportRow[]): void {
  const tables = fieldTables(rows);
  if (tables.length === 0) return;
  const words = fieldWords();
  subheading(p, tk('house.fields.title'));
  for (const t of tables) {
    p.table(
      tableMaker('grid fields', [
        tk('house.fields.code'),
        tk('house.fields.finding'),
        ...t.columns.map((c) => (c.unit ? `${c.label} (${c.unit})` : c.label)),
      ]),
      t.rows.map((r) =>
        row(
          [
            `<b>${esc(r.code)}</b>`,
            txt(r.title),
            ...r.values.map((v) => txt(formatFieldValue(v, words))),
          ],
          'fld',
        ),
      ),
    );
  }
}

/* ------------------------------------------------------------------------------- issue page */

/** Chainage in km with metres: 0.25, 7.45. */
const km = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

export interface IssueImages {
  inspection?: InspectionPrint;
  /** Where an issue placed on the map only lies, among its neighbours (SVG). */
  locator?: string;
  /** Source photo with the marked area and the close-up frame. */
  photo?: string;
  /** Close-up of the marked area. */
  closeup?: string;
  /** 3D view at the issue. */
  view?: string;
  /** The view was drawn from a point cloud, cut open in front of the issue: its caption says so. */
  cloud?: boolean;
}

export interface IssueExtra {
  photoName: string;
  captured: string;
  action: string;
  /** `action` is the grade's meaning, the level has no action. */
  actionIsCriteria: boolean;
  disclaimer: string;
}

export function issuePageHtml(r: ReportRow, img: IssueImages, extra: IssueExtra): string {
  const count = r.photoCount ?? (r.photo ? 1 : 0);
  const seen = count ? tk('house.n.seen', { count, n: num(count) }) : tk('house.issue.noImages');
  const kicker = tk('house.issue.kicker', { code: r.code, seen, zone: r.spaceName ?? r.zone });
  const height = r.local ? metres(r.local.xyz[2]) : r.position ? metres(r.position[1]) : '';
  const heightLabel = tk(r.local ? 'house.issue.localHeight' : 'house.issue.height');
  const flight = flightLine(r.flight);
  const check = locationNote(r);
  const meta: [string, string][] = [
    ...(flight ? ([[tk('house.issue.flight'), flight]] as [string, string][]) : []),
    [tk('house.issue.class'), r.classLabel],
    [tk('house.issue.status'), statusLabel(r.status)],
    ...(img.inspection?.views && r.locator?.component?.trim()
      ? []
      : [[tk('house.issue.zone'), r.zone] as [string, string]]),
    [tk('house.issue.position'), r.coords || tk('house.issue.notPlaced')],
    ...(check ? ([[tk('house.issue.locationCheck'), check]] as [string, string][]) : []),
    ...(r.wgs84 ? ([[tk('house.issue.wgs84'), r.wgs84]] as [string, string][]) : []),
    ...(extra.photoName && !img.inspection
      ? ([[tk('house.issue.photo'), extra.photoName]] as [string, string][])
      : []),
    ...(extra.captured && !img.inspection && !r.flight?.capturedAt
      ? ([[tk('house.issue.captured'), extra.captured]] as [string, string][])
      : []),
    ...(img.inspection
      ? []
      : r.fields.map((f): [string, string] => [f.label, formatFieldValue(f, fieldWords())])),
    [tk('house.issue.author'), `${r.author}${r.updatedAt ? `, ${r.updatedAt}` : ''}`],
  ];
  const view = img.view
    ? `<img src="${esc(img.view)}" alt=""><figcaption>${txt(tk(img.cloud ? 'fly.report.viewCloud' : 'house.issue.view'))}</figcaption>`
    : img.locator
      ? `<div class="ip-loc">${img.locator}</div><figcaption>${txt(tk('house.issue.locator'))}</figcaption>`
      : `<div class="noimg">${txt(r.position ? tk('house.issue.noView') : tk('house.issue.noPosition'))}</div>`;
  const location = img.inspection?.views
    ? inspectionLocation(r, img.inspection.views, meta)
    : `<div class="ip-top"><figure class="ip-view">${view}</figure><dl class="ip-meta">${meta.map(([k, v]) => `<dt>${txt(k)}</dt><dd>${txt(v)}</dd>`).join('')}</dl></div>`;
  const heading = `<div class="ip-head"><div class="ip-tl"><div class="kicker">${txt(kicker)}</div><h2>${txt(r.title)}</h2></div><div class="ip-sev"><span class="lbl">${txt(tk('house.issue.severity'))}</span>${chip(r.severityColor, r.severityLabel)}</div>${height ? `<div class="ip-ht"><span class="lbl">${txt(heightLabel)}</span><b>${esc(height)}</b></div>` : ''}</div>
${location}`;
  const note = r.note.trim();
  if (img.inspection) {
    const text = inspectionText([
      ...img.inspection.details,
      ...r.fields.map((f): [string, string] => [f.label, formatFieldValue(f, fieldWords())]),
      [tk('house.issue.note'), note || tk('house.issue.noNote')],
      [
        tk(
          !r.inspectionAction && extra.actionIsCriteria
            ? 'house.issue.criteria'
            : 'house.issue.action',
        ),
        r.inspectionAction ?? extra.action,
      ],
    ]);
    return `${heading}${inspectionGallery(img.inspection)}<div class="ip-review">${text}<p class="faint small">${txt(extra.disclaimer)}</p></div>`;
  }
  // the thermal picture of an imported finding says so, as its card does
  const source = [
    r.photoFallback ? tk('reports.photoFallback') : '',
    r.photo?.thermal ? `${tk('fly.card.thermal')}.` : '',
    tk('house.issue.source'),
    img.closeup ? tk('house.issue.framed') : '',
  ]
    .filter(Boolean)
    .join(' ');
  const photo = img.photo
    ? `<div class="ip-photo"><img src="${esc(img.photo)}" alt=""></div><p class="caption">${txt(source)}</p>`
    : `<div class="ip-photo"><div class="noimg">${txt(tk(count ? 'reports.photoUnavailable' : 'house.issue.noPhoto'))}</div></div>`;
  return `${heading}
${photo}
<div class="ip-bottom${img.closeup ? '' : ' wide'}">${img.closeup ? `<figure class="ip-close"><img src="${esc(img.closeup)}" alt=""><figcaption>${txt(tk('house.issue.closeup'))}</figcaption></figure>` : ''}<div class="ip-note"><h3>${txt(tk('house.issue.note'))}</h3><p class="note${extra.action ? '' : ' long'}">${note ? txt(note) : `<span class="faint">${txt(tk('house.issue.noNote'))}</span>`}</p>${extra.action ? `<h3>${txt(tk(extra.actionIsCriteria ? 'house.issue.criteria' : 'house.issue.action'))}</h3><p class="action">${txt(extra.action)}</p>` : ''}<p class="faint small">${txt(extra.disclaimer)}</p></div></div>`;
}

/** The register links to the first page even if photos and notes continue on later pages. */
export function layoutIssuePage(
  pager: Pager,
  row: ReportRow,
  images: IssueImages,
  extra: IssueExtra,
): number {
  const html = issuePageHtml(row, images, extra);
  if (!images.inspection) {
    pager.fixed('issue', html);
    return pager.pages.length;
  }
  const first = pager.start('issue');
  const content = document.createElement('template');
  content.innerHTML = html;
  for (const block of [...content.content.children]) {
    if (block instanceof HTMLElement) {
      if (block.matches('.ip-head, .ip-top')) block.classList.add('inspection');
      if (block.matches('.ip-review')) {
        // Short decisions fit beside their labels. Keep the normal paragraph
        // breaks (including very long notes) when the group needs more room.
        if (!pager.addIfFits(block)) {
          // Try a slightly shorter photo strip before splitting a short note
          // onto a continuation page. Restore the full size for long assessments.
          const gallery = pager.pages.at(-1)?.querySelector('.review-gallery');
          if (gallery) {
            gallery.classList.add('compact');
            if (pager.addIfFits(block)) continue;
            gallery.classList.remove('compact');
          }
          for (const child of [...block.children]) {
            if (child instanceof HTMLElement) pager.add(child, child.tagName === 'H3');
          }
        }
      } else {
        pager.add(block);
      }
    }
  }
  for (let i = first; i < pager.pages.length; i++) {
    const title = pager.pages[i]?.querySelector('.pg-t');
    if (title) title.textContent = `${row.code} · ${title.textContent}`;
  }
  return first;
}

/* ------------------------------------------------------------------------------- appendices */

export function layoutAppendices(
  p: Pager,
  ctx: HouseContext,
  start: (title: string, letter: string) => void,
): void {
  const { h } = ctx;
  const letters = 'ABCDEFG';
  let i = 0;
  const next = (title: string) => {
    const letter = letters[i++] ?? '';
    start(title, letter);
    p.add(el(`<div class="kicker">${txt(tk('house.appendix', { letter }))}</div>`), true);
    p.add(el(`<h1>${txt(title)}</h1>`), true);
  };
  if (h.uncertain.length > 0) {
    next(tk('house.app.uncertain'));
    p.add(el(`<p class="caption">${txt(tk('house.app.uncertain.intro'))}</p>`), true);
    p.table(
      tableMaker('grid uncertain', [
        tk('house.col.code'),
        tk('house.col.title'),
        tk('house.col.zone'),
        tk('house.col.note'),
      ]),
      h.uncertain.map((r) =>
        row([`<b>${esc(r.code)}</b>`, txt(r.title), txt(r.zone), txt(firstLine(r.note))]),
      ),
    );
  }
  next(tk('house.app.data'));
  p.add(el(`<p class="caption">${txt(tk('house.app.data.intro'))}</p>`), true);
  layerTable(p, h);
  next(tk('house.app.conventions'));
  const grids = new Set(
    (h.base.groups ?? []).filter((g) => !g.local && g.rows.some((r) => r.coords)).map((g) => g.crs),
  );
  if (!h.hasLocal && grids.size === 0) grids.add(h.base.crs);
  for (const s of [
    ...(h.hasLocal ? [tk('house.conv.local')] : []),
    ...[...grids].map((crs) => tk('house.conv.crs', { crs })),
    ...(!h.hasLocal ? [tk('house.conv.positions')] : []),
    tk('house.conv.codes'),
    h.base.branding.name
      ? tk('house.conv.generatedFor', { date: longDate(h.base.date) })
      : tk('house.conv.generated', { date: longDate(h.base.date), product: ctx.product }),
  ])
    p.add(el(`<p class="nar">${txt(s)}</p>`));
}

const firstLine = (s: string) => s.split('\n')[0] ?? '';

/* ------------------------------------------------------------------------------- audit (M9) */

/** The audit section: the head in full, count and verified, then the changes per issue. */
export function layoutAudit(p: Pager, ctx: HouseContext, n: string): void {
  const a = ctx.h.audit;
  if (!a) return;
  heading(p, `${n} · ${tk('audit.report.kicker')}`, tk('house.sec.audit'));
  p.add(el(`<p class="nar">${txt(tk('audit.report.intro'))}</p>`));
  p.table(
    tableMaker('grid audit-head', [
      tk('audit.report.head'),
      tk('audit.report.count'),
      tk('audit.report.verified'),
    ]),
    [
      row([
        `<code class="audit-root">${esc(a.root)}</code>`,
        esc(num(a.count)),
        txt(tk(a.verified ? 'audit.report.yes' : 'audit.report.no')),
      ]),
    ],
  );
  subheading(p, tk('audit.report.changes'));
  if (a.rows.length === 0) {
    p.add(el(`<p class="caption">${txt(tk('audit.report.none'))}</p>`));
    return;
  }
  const byCode = [...a.rows].sort((x, y) =>
    x.code === y.code ? (x.at < y.at ? 1 : -1) : x.code < y.code ? -1 : 1,
  );
  p.table(
    tableMaker('grid audit', [
      tk('audit.report.col.code'),
      tk('audit.report.col.when'),
      tk('audit.report.col.who'),
      tk('audit.report.col.change'),
    ]),
    byCode.map((r) => row([`<b>${esc(r.code)}</b>`, esc(r.at), txt(r.who), txt(r.change)])),
  );
  if (a.more > 0) {
    p.add(el(`<p class="caption">${txt(tk('audit.report.more', { n: num(a.more) }))}</p>`));
  }
}

/* ------------------------------------------------------------------------- processing (M10) */

/** A residual: centimetres with one decimal below a metre, metres above; never "-0.0 cm". */
export function residual(m: number): string {
  if (!Number.isFinite(m)) return tk('house.proc.na');
  if (Math.abs(m) >= 1) return `${m.toFixed(2)} m`;
  const cm = (m * 100).toFixed(1);
  return `${cm === '-0.0' ? '0.0' : cm} cm`;
}

/** The overlap map: each photo's ground footprint drawn faintly, darker where more overlap. */
export function overlapSvg(feet: readonly { x: number; z: number; r: number }[]): string {
  if (!feet.length) return '';
  const minX = Math.min(...feet.map((f) => f.x - f.r));
  const maxX = Math.max(...feet.map((f) => f.x + f.r));
  const minZ = Math.min(...feet.map((f) => f.z - f.r));
  const maxZ = Math.max(...feet.map((f) => f.z + f.r));
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxZ - minZ);
  const r2 = (v: number) => String(Math.round(v * 100) / 100);
  const circles = feet
    .map((f) => `<circle cx="${r2(f.x)}" cy="${r2(f.z)}" r="${r2(f.r)}"/>`)
    .join('');
  return `<svg class="overlap" viewBox="${r2(minX)} ${r2(minZ)} ${r2(w)} ${r2(h)}" width="${String(HALF)}" height="${String(Math.round((HALF * h) / w))}" role="img" aria-label="${txt(tk('house.proc.overlap'))}"><g fill="var(--acc)" fill-opacity="0.08">${circles}</g></svg>`;
}

/**
 * The processing section (M10): what the accuracy rests on, RMSE by role against the plan's
 * targets, every control and check point's residuals, camera residuals, warnings and the overlap
 * map. The same pages make the run's accuracy report PDF (`photo-report-pdf`).
 */
export function layoutProcessing(p: Pager, ctx: HouseContext, n: string): void {
  const s = ctx.h.processing;
  if (!s) return;
  heading(p, `${n} · ${tk('house.proc.kicker')}`, tk('house.sec.processing'));
  const facts = {
    run: s.run,
    date: longDate(s.createdAt.slice(0, 10)),
    registered: num(s.images.registered),
    total: num(s.images.total),
  };
  p.add(el(`<p class="nar">${txt(tk(`house.proc.intro.${s.basis}`, facts))}</p>`));
  const items = [
    {
      value: `${num(s.images.registered)} / ${num(s.images.total)}`,
      label: tk('house.proc.kpi.photos'),
    },
    { value: `${s.meanReprojPx.toFixed(2)} px`, label: tk('house.proc.kpi.reproj') },
  ];
  if (s.gsdCm !== null)
    items.push({ value: `${s.gsdCm.toFixed(1)} cm`, label: tk('house.proc.kpi.gsd') });
  const check = s.rmse.find((r) => r.role === 'check');
  if (check) items.push({ value: residual(check.horizontalM), label: tk('house.proc.kpi.check') });
  p.add(tiles(items));
  if (s.rmse.length) {
    subheading(p, tk('house.proc.rmse'));
    p.table(
      tableMaker('grid proc-rmse', [
        tk('house.proc.col.points'),
        tk('house.proc.col.n'),
        tk('house.proc.col.h'),
        tk('house.proc.col.v'),
        tk('house.proc.col.target'),
      ]),
      s.rmse.map((r) =>
        row([
          txt(tk(`house.proc.role.${r.role}`)),
          esc(num(r.n)),
          esc(residual(r.horizontalM)),
          esc(residual(r.verticalM)),
          txt(
            r.verdict && r.targetHorizontalM !== null && r.targetVerticalM !== null
              ? tk(r.verdict === 'within' ? 'house.proc.within' : 'house.proc.over', {
                  h: residual(r.targetHorizontalM),
                  v: residual(r.targetVerticalM),
                })
              : tk('house.proc.noTarget'),
          ),
        ]),
      ),
    );
  }
  if (s.points.length) {
    subheading(p, tk('house.proc.points'));
    p.table(
      tableMaker('grid proc-points', [
        tk('house.proc.col.point'),
        tk('house.proc.col.role'),
        tk('house.proc.col.dx'),
        tk('house.proc.col.dy'),
        tk('house.proc.col.dz'),
        tk('house.proc.col.horiz'),
        tk('house.proc.col.reproj'),
        tk('house.proc.col.marks'),
      ]),
      s.points.map((x) =>
        row(
          [
            `<b>${esc(x.id)}</b>`,
            txt(
              tk(
                x.role === 'control' && x.usedInAdjustment === false
                  ? 'house.proc.short.left'
                  : `house.proc.short.${x.role}`,
              ),
            ),
            esc(residual(x.dxM)),
            esc(residual(x.dyM)),
            esc(residual(x.dzM)),
            esc(residual(x.horizontalM)),
            esc(`${x.reprojPx.toFixed(2)} px`),
            esc(num(x.marks)),
          ],
          x.flagged ? 'flag' : '',
        ),
      ),
    );
  }
  if (s.cameraResiduals) {
    const c = s.cameraResiduals;
    p.add(
      el(
        `<p class="caption">${txt(
          tk('house.proc.cameras', {
            median: residual(c.medianM),
            max: residual(c.maxM),
            h: residual(c.rmseHorizontalM),
            v: residual(c.rmseVerticalM),
          }),
        )}</p>`,
      ),
    );
  }
  if (s.warnings.length) {
    subheading(p, tk('house.proc.warnings'));
    for (const w of s.warnings) p.add(el(`<p class="nar warnline">${txt(w)}</p>`));
  }
  const map = overlapSvg(s.footprints);
  if (map) {
    subheading(p, tk('house.proc.overlapTitle'));
    p.add(el(`<figure class="chartfig">${map}</figure>`));
    p.add(el(`<p class="caption">${txt(tk('house.proc.overlap'))}</p>`));
  }
}

/**
 * Sections laid out by a module of their own, one line each (M11 G9's survey sections in
 * `survey.ts`; a later stream adds its section here the same way).
 */
export const SECTION_LAYOUTS: Partial<
  Record<ReportSectionId, (p: Pager, ctx: HouseContext, n: string) => void>
> = {
  measurements: layoutMeasurements,
  earthworks: layoutEarthworks,
  stockpiles: layoutStockpiles,
  landfill: layoutLandfill,
  'volume-over-time': layoutVolumeOverTime,
  haul: layoutHaul,
  hydrology: layoutHydrology,
};

/** Section titles for the contents. */
export const sectionTitle = (id: ReportSectionId, survey?: ReportSurveyData | null): string =>
  id === 'measurements' && survey?.measurements.some((m) => m.frame)
    ? tk('house.local.measurements')
    : tk(`house.sec.${id}`);

export { listOf };
