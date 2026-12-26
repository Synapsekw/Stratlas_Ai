import {
  DEFAULT_SPACE_ID,
  inspectionScope,
  type InspectionCounts,
  isLocalCrs,
  spaceOfIssue,
  spaceOfLayer,
  spacesOf,
  type Crs,
  type FieldValue,
  type Issue,
  type InspectionLocator,
  type ProjectManifest,
  type ReportBrandingSettings,
  type Vec3,
} from '@aio/schema';
import {
  photoCandidates,
  classInfo,
  compareCodes,
  issueFrame,
  issueLocalPlace,
  issueLocation,
  issuePosition,
  issueZone,
  noDashes,
  severityInfo,
  severityModelOf,
  localPlaceText,
  type ExportContext,
  type LocalPlace,
  type PhotoPick,
} from './facts';
import {
  inspectionEvidence,
  inspectionPhotoOptions,
  type InspectionPhoto,
} from './inspectionEvidence';

export interface CountRow {
  label: string;
  color: string;
  count: number;
}

export interface ReportRow {
  id: string;
  code: string;
  title: string;
  classLabel: string;
  classColor: string;
  severity: number | 'uncertain';
  severityLabel: string;
  severityColor: string;
  status: string;
  zone: string;
  /**
   * "E 245724.000, N 3179562.000, H 102.0 (EPSG:32639)", or for a finding of a local frame
   * "X 1.50, Y 2.25, Z 4.00 in the local frame of Tank A", or empty.
   */
  coords: string;
  /** Latitude and longitude, or empty: always empty in a local frame, which has none. */
  wgs84: string;
  note: string;
  locator?: InspectionLocator;
  author: string;
  updatedAt: string;
  sightings: number;
  /** Distinct images referenced by the issue, independent of its spatial and video marks. */
  photoCount?: number;
  photo: PhotoPick | null;
  photoCandidates?: PhotoPick[];
  photoFallback?: boolean;
  /** Selected in display order. Only an automatic selection may fall back to other sightings. */
  inspectionPhotos?: InspectionPhoto[];
  inspectionAlternates?: InspectionPhoto[];
  inspectionAction?: string;
  location?: Pick<
    NonNullable<Issue['external']>,
    'locationCheck' | 'wallDistanceM' | 'hitDistanceM' | 'locationSourceChanged'
  >;
  /** Local frame position for the 3D snapshot. */
  position: Vec3 | null;
  /** Mesh normal at the position when the sighting has one, to look at the surface. */
  normal: Vec3 | null;
  /** Custom values read off the photo (gauge readings and the like), in the order recorded. */
  fields: FieldValue[];
  /** The id of the issue's space (`spaceOfIssue`). */
  space?: string;
  /** The space is still known when a local finding has no 3D position. */
  spaceName?: string;
  /** The place in a local frame, in metres of the space; null with map coordinates or no place. */
  local?: LocalPlace | null;
  /** The flight an imported finding was taken on, and when; null for any other issue. */
  flight?: ReportFlight | null;
  /** Brought in by an import of an inspection export (it carries the export's own rating). */
  imported?: boolean;
}

/** The flight of an imported finding: its name in the project and the capture time (ISO). */
export interface ReportFlight {
  name: string;
  capturedAt: string | null;
}

/** The issues of one space, under its name. */
export interface ReportGroup {
  space: string;
  name: string;
  /** What the space is, in the words of its source (an inspection's description), or empty. */
  description: string;
  /** The project's own frame (issues outside every listed space). */
  main: boolean;
  /** A local frame: its positions are X, Y, Z in metres of the space. */
  local: boolean;
  /** "EPSG:32639" or "project CRS"; empty for a local frame. */
  crs: string;
  /** The space's rows of `ReportModel.rows`, in register order. */
  rows: ReportRow[];
}

/**
 * Branding of a report the app generates. It comes from the person's own Settings (Report
 * branding), never from the project: an imported kit's client brand (`manifest.brand`, the
 * customer) is not a brand the report may carry.
 */
export interface ReportBranding {
  /** Company name on the cover and in the footer, or null for a neutral report. */
  name: string | null;
  /** Logo file name in the app's branding folder (`aio://branding/<logo>`), or null. */
  logo: string | null;
  /** Accent colour `#rrggbb`, or null for the house accent. */
  accent: string | null;
  /** Small credit in the footer of a neutral report ("Made with Quadrion AI"), else null. */
  credit: string | null;
}

/** The report branding for the person's settings: neutral unless they set their own. */
export function resolveReportBranding(
  user: ReportBrandingSettings | undefined,
  productName: string,
): ReportBranding {
  const name = noDashes(user?.companyName?.trim() ?? '') || null;
  const logo = user?.logo ?? null;
  const accent = user?.accent && /^#[0-9a-f]{6}$/i.test(user.accent) ? user.accent : null;
  return { name, logo, accent, credit: name || logo ? null : `Made with ${productName}` };
}

/** Text printed at the foot of every page of the issue register. */
export function reportFooter(m: Pick<ReportModel, 'branding' | 'title' | 'date'>): string {
  return [m.branding.name, m.title, `Issue register ${m.date}`, m.branding.credit]
    .filter((s): s is string => Boolean(s))
    .join('  |  ');
}

/** Older wizards created an automatic Survey date even when only indoor flights used it.
 * Keep named captures, unassigned captures and dates shared with other datasets. */
export function reportCaptures(m: ProjectManifest): ProjectManifest['captures'] {
  const imports = new Set(
    m.spaces?.filter((s) => s.source?.kind === 'flyability' && !s.source.pending).map((s) => s.id),
  );
  if (!imports.size) return m.captures;
  return m.captures.filter((c) => {
    if (c.label !== 'Survey' || c.id !== 'capture-' + c.date) return true;
    const layers = m.layers.filter((l) => l.capture === c.id);
    return !layers.length || layers.some((l) => !imports.has(spaceOfLayer(l, m)));
  });
}

export interface InspectionCoverage {
  inspections: number;
  flights: number;
  dates: string[];
  /** Filled in by the print process after checking the real files, never inferred from sightings. */
  availablePhotos?: number;
}

/** Flights belong to a space, so two identically named flights in separate rooms both count. */
export function inspectionCoverage(
  m: ProjectManifest,
  scope?: ReadonlySet<string>,
): InspectionCoverage | undefined {
  const rooms = m.spaces?.filter(
    (s) => s.source?.kind === 'flyability' && !s.source.pending && (!scope || scope.has(s.id)),
  );
  if (!rooms?.length) return undefined;
  const dates = new Set<string>();
  let flights = 0;
  for (const room of rooms) {
    const summary = room.source?.summary?.flights;
    if (summary?.length) {
      flights += new Set(summary.map((f) => f.id)).size;
      for (const flight of summary)
        if (flight.startedAt) dates.add(new Date(flight.startedAt).toISOString().slice(0, 10));
    } else {
      flights += new Set(
        m.layers.flatMap((l) => (l.kind === 'flightline' && l.space === room.id ? [l.flight] : [])),
      ).size;
    }
  }
  return { inspections: rooms.length, flights, dates: [...dates].sort() };
}

export interface ReportModel {
  review?: InspectionCounts;
  reviewRooms?: string[];
  inspection?: InspectionCoverage;
  title: string;
  customer: string;
  site: string;
  branding: ReportBranding;
  date: string;
  crs: string;
  captureLabel: string;
  total: number;
  bySeverity: CountRow[];
  byClass: CountRow[];
  byZone: { zone: string; count: number }[];
  byStatus: { status: string; count: number }[];
  rows: ReportRow[];
  /**
   * The rows by space, in the order the project lists its spaces (`main` last); only spaces with
   * an issue in the report. A project without spaces has one group, `main`.
   */
  groups?: ReportGroup[];
}

const rank = (i: Issue) => (i.severity === 'uncertain' ? -1 : i.severity);

function normalOf(issue: Issue): Vec3 | null {
  for (const s of issue.sightings) if (s.on === 'mesh' && s.geom.type === 'spoint') return s.geom.n;
  return null;
}

const crsText = (crs: Crs) => ('epsg' in crs ? `EPSG:${String(crs.epsg)}` : 'project CRS');

/**
 * The name of an Inspector flight in the project: the name the import recorded for it ("Flight
 * #1"), else that of its flight line (which an import names "Flight #1 path"), else the start of
 * its id.
 */
export function flightName(m: ProjectManifest, flight: string, space?: string): string {
  for (const s of m.spaces ?? []) {
    if (space !== undefined && s.id !== space) continue;
    const named = s.source?.summary?.flights?.find((f) => f.id === flight)?.name.trim();
    if (named) return named;
  }
  for (const l of m.layers) {
    if (
      l.kind === 'flightline' &&
      l.flight === flight &&
      (space === undefined || spaceOfLayer(l, m) === space)
    )
      return l.name;
  }
  return flight.slice(0, 8);
}

/** The flight and capture time of an imported finding; null for any other issue. */
export function issueFlight(m: ProjectManifest, issue: Issue): ReportFlight | null {
  const ext = issue.external;
  if (!ext?.flight && !ext?.capturedAt) return null;
  return {
    name: ext.flight ? noDashes(flightName(m, ext.flight, spaceOfIssue(m, issue))) : '',
    capturedAt: ext.capturedAt ?? null,
  };
}

/** The rows by space, in the order the project lists its spaces. */
function groupsOf(m: ProjectManifest, issues: readonly Issue[], rows: ReportRow[]): ReportGroup[] {
  const frames = new Map(issues.map((i) => [i.id, issueFrame(m, i)]));
  const groups = new Map<string, ReportGroup>();
  for (const r of rows) {
    const f = frames.get(r.id);
    if (!f) continue;
    let g = groups.get(f.space);
    if (!g) {
      g = {
        space: f.space,
        name: noDashes(f.name),
        description: noDashes(f.description),
        main: f.space === DEFAULT_SPACE_ID,
        local: f.local,
        crs: f.local ? '' : crsText(f.crs),
        rows: [],
      };
      groups.set(f.space, g);
    }
    g.rows.push(r);
  }
  const order = spacesOf(m).map((s) => s.id);
  const at = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return [...groups.values()].sort((a, b) => at(a.space) - at(b.space));
}

/**
 * Everything the issue register report shows, ready to lay out. Text has no em or en dashes.
 * The issues given are the report's scope: pass those of one space for a report of that space.
 */
export function reportModel(
  source: ExportContext,
  opts: { branding: ReportBranding; now?: Date },
): ReportModel {
  const { reportable, review } = inspectionScope(source.manifest, source.issues);
  const ctx = { ...source, issues: reportable };
  const m = ctx.manifest;
  const now = opts.now ?? new Date();
  const crs = crsText(m.crs);
  const issues = [...ctx.issues].sort((a, b) => rank(b) - rank(a) || compareCodes(a.code, b.code));

  const bySeverity: CountRow[] = [];
  const models = m.severityModels.filter((s) => ctx.issues.some((i) => i.severityModelId === s.id));
  for (const model of models) {
    for (const l of [...model.levels].reverse()) {
      bySeverity.push({
        label: models.length > 1 ? `${l.label} (${model.name})` : l.label,
        color: l.color,
        count: ctx.issues.filter((i) => i.severityModelId === model.id && i.severity === l.value)
          .length,
      });
    }
  }
  const uncertain = ctx.issues.filter((i) => i.severity === 'uncertain');
  if (uncertain.length > 0) {
    const first = uncertain[0];
    const u = first ? severityModelOf(m, first)?.uncertain : undefined;
    bySeverity.push({
      label: u?.label ?? 'Uncertain',
      color: u?.color ?? '#b68ef8',
      count: uncertain.length,
    });
  }

  const classCounts = new Map<string, number>();
  for (const i of ctx.issues) classCounts.set(i.classId, (classCounts.get(i.classId) ?? 0) + 1);
  const byClass = [...classCounts]
    .map(([id, count]) => ({ ...classInfo(m, id), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const zoneCounts = new Map<string, number>();
  for (const i of ctx.issues) {
    const z = noDashes(issueZone(i));
    zoneCounts.set(z, (zoneCounts.get(z) ?? 0) + 1);
  }
  const byZone = [...zoneCounts]
    .map(([zone, count]) => ({ zone, count }))
    .sort((a, b) => b.count - a.count || compareCodes(a.zone, b.zone));

  const byStatus = (['draft', 'reviewed', 'approved', 'closed'] as const).map((status) => ({
    status,
    count: ctx.issues.filter((i) => i.status === status).length,
  }));

  const rows: ReportRow[] = issues.map((issue) => {
    const frame = issueFrame(m, issue);
    // A hand-drawn room finding also needs exact geometry, not the generic report's bounding crop.
    const roomPhoto =
      isLocalCrs(frame.crs) &&
      issue.sightings.some((s) => s.on === 'image' && s.geom.type !== 'mask');
    const options =
      issue.external || issue.inspectionReview || roomPhoto
        ? inspectionPhotoOptions(m, issue)
        : undefined;
    const selected = options ? inspectionEvidence(m, issue, options) : undefined;
    const photos = options ?? photoCandidates(m, issue);
    const alternates =
      options && !issue.inspectionReview?.photos
        ? options.filter((p) => !selected?.includes(p))
        : [];
    const candidates = selected ? [...selected, ...alternates] : photos;
    const sev = severityInfo(m, issue);
    const cls = classInfo(m, issue.classId);
    // a finding of a local frame has no grid coordinates and no latitude and longitude
    const local = issueLocalPlace(m, issue, ctx.shiftOf);
    const loc = issueLocation(m, issue, ctx.shiftOf);
    const coords = loc
      ? `E ${loc.project[0].toFixed(2)}, N ${loc.project[1].toFixed(2)}${
          loc.project[2] === null ? '' : `, H ${loc.project[2].toFixed(2)}`
        } (${crsText(frame.crs)})`
      : local
        ? noDashes(localPlaceText(local))
        : '';
    const wgs84 = loc?.wgs84
      ? `${loc.wgs84[1].toFixed(7)}, ${loc.wgs84[0].toFixed(7)} (WGS84)`
      : '';
    return {
      id: issue.id,
      code: issue.code,
      title: noDashes(issue.title),
      classLabel: noDashes(cls.label),
      classColor: cls.color,
      severity: issue.severity,
      severityLabel: noDashes(sev.label),
      severityColor: sev.color,
      status: issue.status,
      zone: noDashes(issueZone(issue)),
      coords,
      wgs84,
      note: noDashes(issue.note),
      ...(issue.inspectionReview?.locator ? { locator: issue.inspectionReview.locator } : {}),
      author: noDashes(issue.author),
      updatedAt: issue.updatedAt.slice(0, 10),
      sightings: issue.sightings.length,
      photoCount: new Set(photos.map((p) => JSON.stringify([p.layer, p.photo]))).size,
      photo: candidates[0] ?? null,
      photoCandidates: candidates,
      ...(selected ? { inspectionPhotos: selected, inspectionAlternates: alternates } : {}),
      ...(issue.inspectionReview?.action
        ? { inspectionAction: noDashes(issue.inspectionReview.action) }
        : {}),
      ...(issue.external
        ? {
            location: {
              locationCheck: issue.external.locationCheck,
              locationSourceChanged: issue.external.locationSourceChanged,
              wallDistanceM: issue.external.wallDistanceM,
              // The printed note labels this reading as original on manual placements.
              hitDistanceM:
                issue.external.locationCheck === 'moved' && issue.external.originalLocation
                  ? issue.external.originalLocation.hitDistanceM
                  : issue.external.hitDistanceM,
            },
          }
        : {}),
      position: issuePosition(issue, ctx.shiftOf),
      normal: normalOf(issue),
      fields: issue.fields ?? [],
      space: frame.space,
      ...(frame.local || frame.space !== DEFAULT_SPACE_ID
        ? { spaceName: noDashes(frame.name) }
        : {}),
      local,
      flight: issueFlight(m, issue),
      imported: issue.external !== undefined,
    };
  });

  const groups = groupsOf(m, ctx.issues, rows);
  const inspection = inspectionCoverage(m, new Set(source.issues.map((i) => spaceOfIssue(m, i))));
  const capture = reportCaptures(m).at(-1);
  return {
    title: noDashes(m.name),
    customer: noDashes(m.customer ?? ''),
    site: noDashes(m.site ?? ''),
    branding: opts.branding,
    date: now.toISOString().slice(0, 10),
    crs,
    captureLabel: capture ? noDashes(`${capture.label}, ${capture.date}`) : '',
    total: ctx.issues.length,
    ...(review
      ? {
          review,
          reviewRooms: [
            ...new Set(
              source.issues
                .map((i) => issueFrame(m, i))
                .filter((f) => f.local)
                .map((f) => noDashes(f.name)),
            ),
          ],
        }
      : {}),
    bySeverity,
    byClass: byClass.map((c) => ({ ...c, label: noDashes(c.label) })),
    byZone,
    byStatus,
    rows,
    groups,
    ...(inspection ? { inspection } : {}),
  };
}

export interface FieldTable {
  columns: { key: string; label: string; unit?: string }[];
  rows: { code: string; title: string; values: FieldValue[] }[];
}

/**
 * The custom values of the register as tables: one table per distinct ordered key list, in
 * register order. Issues without fields have no table. `values` lines up with `columns`.
 */
export function fieldTables(rows: readonly ReportRow[]): FieldTable[] {
  const tables = new Map<string, FieldTable>();
  for (const r of rows) {
    if (r.fields.length === 0) continue;
    const id = r.fields.map((f) => f.key).join('|');
    let t = tables.get(id);
    if (!t) {
      t = {
        columns: r.fields.map((f) => ({
          key: f.key,
          label: f.label,
          ...(f.unit ? { unit: f.unit } : {}),
        })),
        rows: [],
      };
      tables.set(id, t);
    }
    t.rows.push({ code: r.code, title: r.title, values: r.fields });
  }
  return [...tables.values()];
}

/** A recorded value as printed: `4.2 bar`, Yes / No / Unknown, a null as `none`. No dashes. */
export function formatFieldValue(
  v: FieldValue,
  words: { yes: string; no: string; unknown: string; none: string },
): string {
  if (v.value === null) return noDashes(words.none);
  if (typeof v.value === 'number') {
    const n = String(Math.round(v.value * 1000) / 1000);
    return noDashes(v.unit ? `${n} ${v.unit}` : n);
  }
  if (v.type === 'yesno') {
    return noDashes(v.value === 'yes' ? words.yes : v.value === 'no' ? words.no : words.unknown);
  }
  return noDashes(v.value);
}
