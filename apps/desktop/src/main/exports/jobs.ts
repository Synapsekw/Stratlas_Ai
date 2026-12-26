import {
  isSurfaceSide,
  type IpcEvent,
  type IpcRequest,
  type IpcResponse,
  type SurveyMeasurement,
} from '@aio/schema';
import { isAbsolute, join } from 'node:path';
import type { ReportKind } from './reportWindow';
import {
  defaultExportName,
  EXPORT_FILTERS,
  type ExportJob,
  type ExportProgress,
  type ExportResult,
} from './run';

/**
 * M11 G9: the survey formats are made by the house report page, which computes the survey data
 * with the engine (the PDF's survey sections alone, or the CSV text it publishes).
 */
const SURVEY_KIND = {
  'survey-report-pdf': 'survey',
  'measurements-csv': 'measurements-csv',
  'stockpile-csv': 'stockpile-csv',
  // the volumetric customer report, laid out by the same page (pages A, B, C; one offline HTML)
  'volumetric-pdf': 'volumetric-pdf',
  'volumetric-html': 'volumetric-html',
} as const satisfies Record<string, ReportKind>;

/** Why the volumetric report is refused before the save dialog. */
export const VOLUMETRIC_NONE =
  'This project has no stockpile volume measurements. Measure a stockpile volume first, then make the report.';

/**
 * Does the project have a stockpile volume for the volumetric report: a polygon whose first item
 * is a base to a survey (not a design), as the report page's `stockpileItem` reads it.
 */
export function hasStockpileVolume(measurements: readonly SurveyMeasurement[]): boolean {
  return measurements.some((m) => {
    const it = m.items[0];
    return (
      m.family === 'polygon' &&
      it !== undefined &&
      !isSurfaceSide(it.from) &&
      isSurfaceSide(it.to) &&
      it.to.kind !== 'design'
    );
  });
}

/** A temporary project folder for an export (a package's manifest and issues). */
export interface StagedRoot {
  root: string;
  dispose(): Promise<void>;
}

export interface ExportDeps {
  /** Folder of an open folder project; undefined for packages and unknown ids. */
  projectRoot: (projectId: string) => string | undefined;
  /** Why this format may not be exported from this project (package policy), or null. */
  refuse?: (projectId: string, format: IpcRequest<'export:run'>['format']) => string | null;
  /** Stage an open package for an export; undefined when the id is not an open package. */
  stage?: (projectId: string) => Promise<StagedRoot | undefined>;
  projectName: (root: string) => Promise<string>;
  downloadsDir: string;
  /** Native save dialog; resolves to the chosen path or null. */
  chooseSavePath: (
    defaultPath: string,
    filter: { name: string; extensions: string[] },
  ) => Promise<string | null>;
  /** Write a file export off the UI thread (the export utility process). */
  runFile: (
    job: ExportJob,
    progress: (p: ExportProgress) => void,
    signal: AbortSignal,
  ) => Promise<ExportResult>;
  /**
   * Render and print the issue register report (`report-pdf`), the house report (`house-pdf`)
   * or the latest processing run's accuracy report (`photo-report-pdf`, M10).
   */
  printReport: (
    args: {
      projectId: string;
      root: string;
      outPath: string;
      issueIds?: string[] | undefined;
      issueRevision?: string | undefined;
      measurementRevision?: string | undefined;
      textRevision?: string | undefined;
      kind: ReportKind;
    },
    progress: (p: ExportProgress) => void,
    signal: AbortSignal,
  ) => Promise<ExportResult>;
  emit: (event: IpcEvent<'export:progress'>) => void;
  /** M10: the project's latest finished processing run with an accuracy report, or null. */
  processingRun?: (projectId: string) => Promise<string | null>;
  /** M11: does the project have saved survey measurements (the survey report and CSVs)? */
  hasSurvey?: (projectId: string) => Promise<boolean>;
  /** Does the project have a stockpile volume measurement (the volumetric report)? */
  hasVolumes?: (projectId: string) => Promise<boolean>;
  /** The clock for dated file names; the system clock when absent. */
  now?: () => Date;
  /** M9 T1: `audit-csv` and `audit-json` through the journal's audit export. */
  audit?: (
    projectId: string,
    format: 'audit-csv' | 'audit-json',
  ) => Promise<IpcResponse<'export:run'>>;
}

export interface ExportJobs {
  run(req: IpcRequest<'export:run'>): Promise<IpcResponse<'export:run'>>;
  cancel(jobId: string): boolean;
}

/** `export:run` and `export:cancel`: one save dialog, then a cancellable job per request. */
export function createExportJobs(deps: ExportDeps): ExportJobs {
  const running = new Map<string, AbortController>();
  return {
    async run(req) {
      if (req.outPath && !isAbsolute(req.outPath))
        return { ok: false, error: 'Choose an absolute output path.' };
      const refused = deps.refuse?.(req.projectId, req.format) ?? null;
      if (refused !== null) return { ok: false, error: refused };
      // M9 T1: the audit formats come from the journal (checked by format, never by file name).
      if (req.format === 'audit-csv' || req.format === 'audit-json') {
        return deps.audit
          ? await deps.audit(req.projectId, req.format)
          : { ok: false, error: 'The audit export is not available in this build.' };
      }
      if (running.has(req.jobId)) return { ok: false, error: 'This export is already running.' };
      let root = deps.projectRoot(req.projectId);
      let staged: StagedRoot | undefined;
      if (root === undefined) {
        staged = await deps.stage?.(req.projectId);
        root = staged?.root;
      }
      if (root === undefined) {
        return {
          ok: false,
          error: `Project "${req.projectId}" is not open. Open it, then export again.`,
        };
      }
      try {
        return await runIn(req, root);
      } finally {
        await staged?.dispose();
      }
    },
    cancel(jobId) {
      const ac = running.get(jobId);
      if (!ac) return false;
      ac.abort();
      running.delete(jobId);
      return true;
    },
  };

  async function runIn(
    req: IpcRequest<'export:run'>,
    root: string,
  ): Promise<IpcResponse<'export:run'>> {
    if (
      req.format === 'photo-report-pdf' &&
      ((await deps.processingRun?.(req.projectId)) ?? null) === null
    )
      return {
        ok: false,
        error:
          'This project has no finished processing run with an accuracy report. Create maps from photos first.',
      };
    const survey: ReportKind | undefined =
      req.format in SURVEY_KIND ? SURVEY_KIND[req.format as keyof typeof SURVEY_KIND] : undefined;
    const volumetric = req.format === 'volumetric-pdf' || req.format === 'volumetric-html';
    if (volumetric && deps.hasVolumes && !(await deps.hasVolumes(req.projectId)))
      return { ok: false, error: VOLUMETRIC_NONE };
    if (survey && !volumetric && deps.hasSurvey && !(await deps.hasSurvey(req.projectId)))
      return {
        ok: false,
        error: 'This project has no saved survey measurements. Measure and save them first.',
      };
    const name = defaultExportName(
      await deps.projectName(root),
      req.format,
      deps.now?.() ?? new Date(),
    );
    const outPath =
      req.outPath ??
      (await deps.chooseSavePath(join(deps.downloadsDir, name), EXPORT_FILTERS[req.format]));
    if (outPath === null) return { ok: true, path: null };
    const ac = new AbortController();
    running.set(req.jobId, ac);
    const progress = (p: ExportProgress) => {
      if (!ac.signal.aborted) deps.emit({ jobId: req.jobId, ...p });
    };
    try {
      const r =
        req.format === 'report-pdf' ||
        req.format === 'house-pdf' ||
        req.format === 'photo-report-pdf' ||
        survey
          ? await deps.printReport(
              {
                projectId: req.projectId,
                root,
                outPath,
                issueIds: req.issueIds,
                issueRevision: req.issueRevision,
                measurementRevision: req.measurementRevision,
                textRevision: req.textRevision,
                kind:
                  survey ??
                  (req.format === 'house-pdf'
                    ? 'house'
                    : req.format === 'photo-report-pdf'
                      ? 'processing'
                      : 'register'),
              },
              progress,
              ac.signal,
            )
          : await deps.runFile(
              {
                root,
                format: req.format,
                outPath,
                issueIds: req.issueIds,
                issueRevision: req.issueRevision,
              },
              progress,
              ac.signal,
            );
      return { ok: true, path: outPath, count: r.count, bytes: r.bytes };
    } catch (e) {
      if (ac.signal.aborted) return { ok: true, path: null };
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      running.delete(req.jobId);
    }
  }
}
