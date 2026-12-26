import { issueFrame } from '@aio/project/export';
import {
  DEFAULT_SPACE_ID,
  EXPORT_FORMAT_KIND,
  inspectionScope,
  isLocalCrs,
  spaceOfIssue,
  spacesOf,
  type Crs,
  type ExportFormat,
  type Issue,
  type PackageInfo,
  type ProjectManifest,
  type Space,
} from '@aio/schema';
import { t, type IconName } from '@aio/ui';
import { createStore } from 'zustand/vanilla';

export type ExportActionId = ExportFormat | 'snapshot';

export interface ExportAction {
  id: ExportActionId;
  /** Menu label. */
  label: string;
  /** Command palette title. */
  title: string;
  hint: string;
  icon: IconName;
}

export const EXPORT_ACTIONS: readonly ExportAction[] = [
  {
    id: 'csv',
    label: 'Issues CSV',
    title: 'Export issues as CSV',
    hint: 'Spreadsheet',
    icon: 'download',
  },
  {
    id: 'geojson',
    label: 'GeoJSON',
    title: 'Export issues as GeoJSON',
    hint: 'GIS, WGS84',
    icon: 'map',
  },
  {
    id: 'coco',
    label: 'COCO JSON',
    title: 'Export photo annotations as COCO',
    hint: 'Detection dataset',
    icon: 'photo',
  },
  {
    id: 'kit-json',
    label: 'Kit JSON',
    title: 'Export issues as kit assessment JSON',
    hint: 'Asset Inspection Kit',
    icon: 'download',
  },
  {
    id: 'masks-zip',
    label: 'Masks ZIP',
    title: 'Export photo masks and overlays as ZIP',
    hint: 'PNG masks',
    icon: 'layers',
  },
  {
    id: 'report-pdf',
    label: 'Issue register report (PDF)',
    title: 'Export the issue register report as PDF',
    hint: 'Branded PDF',
    icon: 'report',
  },
  {
    id: 'house-pdf',
    label: 'Project report (PDF)',
    title: 'Export the project report in the house format as PDF',
    hint: 'Cover to appendices',
    icon: 'report',
  },
  {
    id: 'photo-report-pdf',
    label: 'Processing accuracy report (PDF)',
    title: 'Export the accuracy report of the latest photo processing run as PDF',
    hint: 'Control and checkpoints',
    icon: 'report',
  },
  // M11 G9: survey reports, computed with the survey engine as the measurement panel computes
  {
    id: 'survey-report-pdf',
    label: t('reports.action.surveyPdf'),
    title: t('reports.action.surveyPdf.title'),
    hint: t('reports.action.surveyPdf.hint'),
    icon: 'report',
  },
  {
    id: 'stockpile-csv',
    label: t('reports.action.stockpileCsv'),
    title: t('reports.action.stockpileCsv.title'),
    hint: t('reports.action.stockpileCsv.hint'),
    icon: 'download',
  },
  {
    id: 'measurements-csv',
    label: t('reports.action.measurementsCsv'),
    title: t('reports.action.measurementsCsv.title'),
    hint: t('reports.action.measurementsCsv.hint'),
    icon: 'download',
  },
  // the volumetric customer report (Reports, Customer reports), under the package kind report-pdf
  {
    id: 'volumetric-pdf',
    label: t('vreport.action.pdf'),
    title: t('vreport.action.pdf.title'),
    hint: t('vreport.action.pdf.hint'),
    icon: 'report',
  },
  {
    id: 'volumetric-html',
    label: t('vreport.action.html'),
    title: t('vreport.action.html.title'),
    hint: t('vreport.action.html.hint'),
    icon: 'report',
  },
  {
    id: 'snapshot',
    label: '3D view snapshot (PNG)',
    title: 'Save a snapshot of the 3D view',
    hint: 'Current camera',
    icon: 'camera',
  },
];

/** Formats that read the photo files of a project folder; a package serves them only in place. */
const NEEDS_FOLDER: readonly ExportActionId[] = ['coco', 'masks-zip'];

/**
 * May this export run with the open project: always for a folder project; inside a package only
 * the kinds its header allows (main checks again), and not the formats that need the folder.
 */
export function actionAllowed(id: ExportActionId, pkg: PackageInfo | null): boolean {
  if (pkg === null) return true;
  if (NEEDS_FOLDER.includes(id)) return false;
  const kind = id === 'snapshot' ? 'snapshot' : EXPORT_FORMAT_KIND[id];
  return pkg.header.exports.includes(kind);
}

/** A frame that is known to be local; a manifest still being made may carry no frame yet. */
const localFrame = (crs: Crs | undefined) => crs !== undefined && isLocalCrs(crs);

/**
 * Whether the issues to export have no map position to give: one of them lies in a local frame
 * (a confined space), or there is none yet and every space of the project is local. A local frame
 * has metres from its own origin and no latitude and longitude.
 */
export function needsMapCoordinates(manifest: ProjectManifest, issues: readonly Issue[]): boolean {
  if (issues.length === 0) return spacesOf(manifest).every((s) => localFrame(s.crs));
  return issues.some((i) => issueFrame(manifest, i).local);
}

/**
 * Why an export cannot run on this project yet, or null. The project report of a project with no
 * datasets and no issues has nothing to report. GeoJSON is latitude and longitude by its
 * standard, so it is refused for issues of a local frame instead of writing a made-up place; the
 * other issue files write no map position for such an issue and stay available. Reports, the
 * Export menu, the project menu and the palette all ask here.
 */
export function exportUnavailable(
  id: ExportActionId,
  manifest: ProjectManifest,
  issues: readonly Issue[],
): string | null {
  if (id === 'house-pdf' && manifest.layers.length === 0 && issues.length === 0)
    return t('reports.house.noData');
  if (id === 'geojson' && needsMapCoordinates(manifest, issues)) return t('fly.local.noMapTools');
  return null;
}

/** One choice of what the issue register report covers. */
export interface ReportScope {
  /** A space id, or `all`. */
  id: string;
  label: string;
  /** The record count keeps zero-defect review reports available. */
  confirmed?: number;
  count: number;
  /** The issues to pass to the export (`export:run` `issueIds`); undefined for every issue. */
  issueIds: string[] | undefined;
}

/**
 * What the issue register can be made for in a project with several spaces: the space on screen,
 * or all spaces (the report then groups the issues by space). Empty when the project has one
 * space only: there is nothing to choose and the report covers every issue. An issue held outside
 * the listed spaces makes "Outside the spaces" one of them, as the report groups it.
 */
export function reportScopes(
  manifest: ProjectManifest,
  issues: readonly Issue[],
  activeSpace: string,
): ReportScope[] {
  const listed = spacesOf(manifest);
  const outside =
    !listed.some((s) => s.id === DEFAULT_SPACE_ID) &&
    issues.some((i) => spaceOfIssue(manifest, i) === DEFAULT_SPACE_ID);
  const spaces: Pick<Space, 'id' | 'name'>[] = outside
    ? [...listed, { id: DEFAULT_SPACE_ID, name: manifest.name }]
    : listed;
  if (spaces.length < 2) return [];
  const totals = (records: readonly Issue[]) => {
    const { review, reportable } = inspectionScope(manifest, records);
    return review?.confirmed === reportable.length ? { confirmed: review.confirmed } : {};
  };
  const all: ReportScope = {
    ...totals(issues),
    id: ALL_SPACES,
    label: t('fly.space.all'),
    count: issues.length,
    issueIds: undefined,
  };
  const space = spaces.find((s) => s.id === activeSpace);
  if (!space) return [all];
  const mine = issues.filter((i) => spaceOfIssue(manifest, i) === space.id);
  const name = space.id === DEFAULT_SPACE_ID ? t('fly.space.main') : space.name;
  return [
    {
      id: space.id,
      label: t('fly.report.thisSpace', { name }),
      count: mine.length,
      ...totals(mine),
      issueIds: mine.map((i) => i.id),
    },
    all,
  ];
}

/**
 * Why the report of a scope cannot be made, or null: a scope that holds no issue would be an empty
 * report. The Export menu and the Reports screen grey such a scope and show this as its text.
 */
export function scopeUnavailable(scope: Pick<ReportScope, 'count'>): string | null {
  return scope.count === 0 ? t('fly.report.scopeEmpty') : null;
}

/**
 * A scope as one line of a picker (Reports): its label with its count, or with the reason in
 * place of the count when it cannot be reported (`scopeUnavailable`).
 */
export function scopeLine(scope: Pick<ReportScope, 'label' | 'count' | 'confirmed'>): string {
  const reason = scopeUnavailable(scope);
  if (!reason && scope.confirmed !== undefined)
    return scope.label + ' · ' + t('inspection.defects', { count: scope.confirmed });
  return reason === null
    ? t('fly.report.scopeCount', { label: scope.label, count: scope.count })
    : t('fly.report.scopeOff', { label: scope.label, reason });
}

/** The scope a report is made for when none is chosen: all spaces, so no issue is left out unasked. */
export const ALL_SPACES = 'all';

/**
 * The scope in force: the chosen one while it is still offered (the space on screen may have
 * changed since) and holds an issue (a greyed scope is never in force), else all spaces, which is
 * itself greyed in a project with no issue. Null when there is nothing to choose (`reportScopes`
 * is empty): the report then covers every issue, as in a project without spaces.
 */
export function scopeChoice(
  scopes: readonly ReportScope[],
  chosen: string | undefined,
): ReportScope | null {
  const mine = scopes.find((s) => s.id === chosen);
  if (mine && scopeUnavailable(mine) === null) return mine;
  return scopes.find((s) => s.id === ALL_SPACES) ?? mine ?? null;
}

/** The export actions offered for the open project (menu, palette). */
export function allowedActions(pkg: PackageInfo | null): readonly ExportAction[] {
  return EXPORT_ACTIONS.filter((a) => actionAllowed(a.id, pkg));
}

export function actionLabel(id: ExportActionId): string {
  return EXPORT_ACTIONS.find((a) => a.id === id)?.label ?? id;
}

export interface LegendEntry {
  label: string;
  color: string;
  count: number;
}

/** Severity legend of a snapshot: levels with issues, worst first, then uncertain. */
export function legendEntries(m: ProjectManifest, issues: readonly Issue[]): LegendEntry[] {
  const out: LegendEntry[] = [];
  let uncertain: LegendEntry | null = null;
  for (const model of m.severityModels) {
    const mine = issues.filter((i) => i.severityModelId === model.id);
    for (const l of [...model.levels].reverse()) {
      const count = mine.filter((i) => i.severity === l.value).length;
      if (count > 0) out.push({ label: l.label, color: l.color, count });
    }
    const u = mine.filter((i) => i.severity === 'uncertain').length;
    if (u > 0) {
      uncertain ??= {
        label: model.uncertain?.label ?? 'Uncertain',
        color: model.uncertain?.color ?? '#b68ef8',
        count: 0,
      };
      uncertain.count += u;
    }
  }
  return uncertain ? [...out, uncertain] : out;
}

const two = (n: number) => String(n).padStart(2, '0');

/** `<project>-3d-view-YYYYMMDD-HHMMSS.png` (UTC). */
export function snapshotName(projectName: string, now: Date): string {
  const base =
    projectName
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'project';
  const d = `${String(now.getUTCFullYear())}${two(now.getUTCMonth() + 1)}${two(now.getUTCDate())}`;
  const t = `${two(now.getUTCHours())}${two(now.getUTCMinutes())}${two(now.getUTCSeconds())}`;
  return `${base}-3d-view-${d}-${t}.png`;
}

export function doneMessage(id: ExportActionId, r: { path: string; count?: number }): string {
  if (r.count === undefined || id === 'snapshot' || id === 'photo-report-pdf')
    return `Saved to ${r.path}`;
  const one = r.count === 1;
  const what =
    id === 'masks-zip'
      ? 'mask files'
      : id === 'volumetric-pdf' || id === 'volumetric-html'
        ? one
          ? 'pile'
          : 'piles'
        : one
          ? 'issue'
          : 'issues';
  return `${String(r.count)} ${what} saved to ${r.path}`;
}

export type ToastState = 'running' | 'done' | 'error';

export interface Toast {
  id: string;
  title: string;
  state: ToastState;
  phase: string;
  done: number;
  total: number;
  message: string;
}

export interface ToastStore {
  toasts: Toast[];
  start: (id: string, title: string) => void;
  progress: (id: string, phase: string, done: number, total: number) => void;
  finish: (id: string, state: 'done' | 'error', message: string) => void;
  dismiss: (id: string) => void;
}

/** Progress toasts of running and finished exports. */
export function createToastStore() {
  return createStore<ToastStore>()((set) => ({
    toasts: [],
    start: (id, title) => {
      set((s) => ({
        toasts: [
          ...s.toasts.filter((t) => t.id !== id),
          { id, title, state: 'running', phase: 'Starting', done: 0, total: 0, message: '' },
        ],
      }));
    },
    progress: (id, phase, done, total) => {
      set((s) => ({
        toasts: s.toasts.map((t) =>
          t.id === id && t.state === 'running' ? { ...t, phase, done, total } : t,
        ),
      }));
    },
    finish: (id, state, message) => {
      set((s) => ({
        toasts: s.toasts.map((t) => (t.id === id ? { ...t, state, message, phase: '' } : t)),
      }));
    },
    dismiss: (id) => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
  }));
}
