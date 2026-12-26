import type { ExportFormat } from '@aio/schema';

const SUFFIX: Record<ExportFormat, string> = {
  csv: '-issues.csv',
  geojson: '-issues.geojson',
  coco: '-issues-coco.json',
  'kit-json': '-assessment.json',
  'masks-zip': '-masks.zip',
  'report-pdf': '-issue-register.pdf',
  'house-pdf': '-report.pdf',
  'audit-csv': '-audit.csv',
  'audit-json': '-audit.json',
  'photo-report-pdf': '-accuracy-report.pdf',
  'measurements-csv': '-measurements.csv',
  'stockpile-csv': '-stockpile-inventory.csv',
  'survey-report-pdf': '-survey-report.pdf',
  'volumetric-pdf': '-volumetric-report.pdf',
  'volumetric-html': '-volumetric-report.html',
};

/** Save dialog filter per format. */
export const EXPORT_FILTERS: Record<ExportFormat, { name: string; extensions: string[] }> = {
  csv: { name: 'CSV', extensions: ['csv'] },
  geojson: { name: 'GeoJSON', extensions: ['geojson', 'json'] },
  coco: { name: 'COCO JSON', extensions: ['json'] },
  'kit-json': { name: 'Kit assessment JSON', extensions: ['json'] },
  'masks-zip': { name: 'ZIP', extensions: ['zip'] },
  'report-pdf': { name: 'PDF', extensions: ['pdf'] },
  'house-pdf': { name: 'PDF', extensions: ['pdf'] },
  'audit-csv': { name: 'CSV', extensions: ['csv'] },
  'audit-json': { name: 'Signed audit JSON', extensions: ['json'] },
  'photo-report-pdf': { name: 'PDF', extensions: ['pdf'] },
  'measurements-csv': { name: 'CSV', extensions: ['csv'] },
  'stockpile-csv': { name: 'CSV', extensions: ['csv'] },
  'survey-report-pdf': { name: 'PDF', extensions: ['pdf'] },
  'volumetric-pdf': { name: 'PDF', extensions: ['pdf'] },
  'volumetric-html': { name: 'HTML', extensions: ['html'] },
};

/** Formats whose file name carries the day of the export (a customer report per survey). */
const DATED: ReadonlySet<ExportFormat> = new Set(['volumetric-pdf', 'volumetric-html']);

/** The local day as YYYY-MM-DD. */
const localDay = (d: Date) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * File name offered in the save dialog: the project name made file safe, plus the format; the
 * volumetric report also carries the day of the export (`<project>-volumetric-report-<day>.pdf`).
 */
export function defaultExportName(
  projectName: string,
  format: ExportFormat,
  today: Date = new Date(),
): string {
  const base =
    projectName
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'project';
  const suffix = SUFFIX[format];
  if (!DATED.has(format)) return `${base}${suffix}`;
  const dot = suffix.lastIndexOf('.');
  return `${base}${suffix.slice(0, dot)}-${localDay(today)}${suffix.slice(dot)}`;
}
