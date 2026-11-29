import { csvText } from '@aio/schema';
import {
  classInfo,
  issueFrame,
  issueLocalPlace,
  issueLocation,
  issueZone,
  localFrameLabel,
  severityInfo,
  sortByCode,
  type ExportContext,
  type IssueFrame,
} from './facts';

/** The issues CSV columns. Stable: new columns are only ever appended. */
export const CSV_COLUMNS = [
  'code',
  'id',
  'title',
  'class_id',
  'class',
  'severity',
  'severity_label',
  'severity_model',
  'status',
  'zone',
  'sightings',
  'datasets',
  'photos',
  'crs',
  'easting',
  'northing',
  'height',
  'lon',
  'lat',
  'author',
  'created_at',
  'updated_at',
  'source',
  'note',
] as const;

/**
 * The columns appended when an issue of the file lies in a local frame (a confined space): its X,
 * Y, Z in metres of that space, Z up, as the space's point cloud reads. Such an issue has no
 * easting, northing, latitude or longitude, and its `crs` cell names the frame ("Local frame of
 * Tank A"). A file with no such issue does not have these columns.
 */
export const LOCAL_CSV_COLUMNS = ['local_x', 'local_y', 'local_z'] as const;

type Column = (typeof CSV_COLUMNS)[number] | (typeof LOCAL_CSV_COLUMNS)[number];

const BOM = String.fromCharCode(0xfeff);

/** Columns written as numbers: never formula-guarded, so a negative coordinate stays a number. */
const NUMERIC: ReadonlySet<Column> = new Set<Column>([
  'severity',
  'sightings',
  'easting',
  'northing',
  'height',
  'lon',
  'lat',
  ...LOCAL_CSV_COLUMNS,
]);

/** The `crs` cell of an issue: the frame its position is written in. */
function crsCell(frame: IssueFrame): string {
  if ('epsg' in frame.crs) return `EPSG:${String(frame.crs.epsg)}`;
  return frame.local ? localFrameLabel(frame.name) : 'WKT';
}

const fixed = (v: number | null | undefined, digits: number) =>
  v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(digits);

function cell(v: string): string {
  return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** RFC 4180 CSV (CRLF rows, UTF-8 with a byte order mark so spreadsheets read Arabic text). */
export function issuesCsv(ctx: ExportContext): string {
  const m = ctx.manifest;
  const frames = new Map(ctx.issues.map((i) => [i.id, issueFrame(m, i)]));
  // the local columns only where an issue needs them: any other file stays as it always was
  const columns: readonly Column[] = [...frames.values()].some((f) => f.local)
    ? [...CSV_COLUMNS, ...LOCAL_CSV_COLUMNS]
    : CSV_COLUMNS;
  const lines = [columns.join(',')];
  for (const issue of sortByCode(ctx.issues)) {
    const sev = severityInfo(m, issue);
    // each issue in the frame of its own space: a grid position, or X, Y, Z of a local frame
    const frame = frames.get(issue.id) ?? issueFrame(m, issue);
    const loc = issueLocation(m, issue, ctx.shiftOf);
    const local = issueLocalPlace(m, issue, ctx.shiftOf);
    const photos = [
      ...new Set(issue.sightings.flatMap((s) => (s.on === 'image' ? [s.photo] : []))),
    ];
    const datasets = [...new Set(issue.sightings.map((s) => s.on))];
    const row: Record<Column, string> = {
      code: issue.code,
      id: issue.id,
      title: issue.title,
      class_id: issue.classId,
      class: classInfo(m, issue.classId).label,
      severity: String(issue.severity),
      severity_label: sev.label,
      severity_model: sev.model,
      status: issue.status,
      zone: issueZone(issue),
      sightings: String(issue.sightings.length),
      datasets: datasets.join(' '),
      photos: photos.join(' '),
      crs: crsCell(frame),
      easting: fixed(loc?.project[0], 3),
      northing: fixed(loc?.project[1], 3),
      height: fixed(loc?.project[2], 3),
      lon: fixed(loc?.wgs84?.[0], 8),
      lat: fixed(loc?.wgs84?.[1], 8),
      author: issue.author,
      created_at: issue.createdAt,
      updated_at: issue.updatedAt,
      source: issue.source,
      note: issue.note,
      local_x: fixed(local?.xyz[0], 3),
      local_y: fixed(local?.xyz[1], 3),
      local_z: fixed(local?.xyz[2], 3),
    };
    lines.push(columns.map((c) => cell(NUMERIC.has(c) ? row[c] : csvText(row[c]))).join(','));
  }
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** Parse RFC 4180 CSV (quoted fields, CRLF or LF rows, optional BOM). */
export function parseCsv(text: string): string[][] {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src.charAt(i);
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
