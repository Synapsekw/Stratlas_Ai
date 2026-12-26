import {
  reviewExceptions,
  measurementPhoto,
  videoOffset,
  type InspectionPhoto,
  type ReportRow,
} from '@aio/project/export';
import type { Issue, ProjectManifest } from '@aio/schema';
import { t } from '@aio/ui';
import { videoMoment } from '../flyability/videoAt';
import { captureTime } from '../issueCard/flightLine';
import type { LocatorImages } from './snapshots';

export interface InspectionViews {
  overview: string | null;
  detail: string | null;
  mode: LocatorImages['mode'];
  path: boolean;
  unavailable?: string;
}

export interface InspectionPrint {
  photos: { src: string | null; caption: string }[];
  details: [string, string][];
  views?: InspectionViews;
}

export interface PrintSources {
  photo: (pick: InspectionPhoto) => Promise<string | null>;
  videoAvailable: boolean;
  measurement: string | null;
  missingPhotos?: boolean;
}

/** A POI can span flights. The recorded flight belongs to the source snapshot alone. */
function photoFlight(
  manifest: ProjectManifest,
  issue: Issue,
  row: ReportRow,
  pick: InspectionPhoto,
) {
  if (!pick.item) return;
  const source = issue.external;
  if (!source) {
    const layer = manifest.layers.find((l) => l.id === pick.layer);
    return manifest.captures.find((c) => c.id === layer?.capture)?.label;
  }
  if (pick.snapshot < 1 || pick.snapshot > source.snapshots.length) return;
  const same =
    source.capturedAt && pick.capturedUtcMs !== null
      ? Date.parse(source.capturedAt) === pick.capturedUtcMs
      : source.snapshots.length === 1;
  return same ? row.flight?.name : undefined;
}

function caption(pick: InspectionPhoto, flight: string | undefined): string {
  const name = pick.src?.split(/[\\/]/).pop() ?? pick.photo;
  const kind = pick.kind === 'thermal' ? t('fly.card.thermal') : t(`reviewPrint.${pick.kind}`);
  return [kind, name, flight, pick.item?.takenAt ? captureTime(pick.item.takenAt) : '']
    .filter(Boolean)
    .join(' · ');
}

/** Decode in series so a finding with many photos never holds all full-size bitmaps at once. */
export async function prepareInspection(
  manifest: ProjectManifest,
  issue: Issue,
  row: ReportRow,
  sources: PrintSources,
): Promise<InspectionPrint> {
  const selected = row.inspectionPhotos ?? [];
  const photos: InspectionPrint['photos'] = [];
  const paired = measurementPhoto(manifest, issue, selected);
  let contextPhoto: InspectionPrint['photos'][number] | undefined;
  const details: InspectionPrint['details'] = [];
  if (issue.inspectionReview?.classification === 'confirmed') {
    details.push([
      t('inspection.source'),
      t(
        issue.inspectionReview.confirmationSource === 'inspector'
          ? 'inspection.byInspector'
          : 'inspection.byQuadrion',
      ),
    ]);
  }
  const represented = new Set<string>();
  const key = (p: Pick<InspectionPhoto, 'layer' | 'photo'>) => JSON.stringify([p.layer, p.photo]);
  for (const choice of [...selected, ...(row.inspectionAlternates ?? [])]) {
    const fallback = photos.length >= selected.length;
    if (fallback && photos.some((p) => p.src)) break;
    const src = choice.item ? await sources.photo(choice).catch(() => null) : null;
    if (fallback && !src) continue;
    const photo = { src, caption: caption(choice, photoFlight(manifest, issue, row, choice)) };
    if (src && !fallback && sources.measurement && paired === choice) {
      contextPhoto = photo;
      photo.caption = t('reviewPrint.measurement') + ' · ' + photo.caption;
    }
    photos.push(photo);
    represented.add(key(choice));
  }
  const lead = photos.findIndex((p) => p.src);
  if (lead > 0) {
    photos.unshift(...photos.splice(lead, 1));
    details.push([t('reviewPrint.photos'), t('reports.photoFallback')]);
  }
  const omitted = new Set(
    issue.sightings.flatMap((s) => (s.on === 'image' && !represented.has(key(s)) ? [key(s)] : [])),
  );
  if (omitted.size)
    details.push([t('reviewPrint.photos'), t('reviewPrint.omitted', { count: omitted.size })]);
  if (sources.missingPhotos && photos.length && photos.every((p) => p.src)) {
    details.push([t('reviewPrint.photos'), t('reviewPrint.missing')]);
  }

  if (issue.external) {
    const moment = issue.external.video;
    const available = t(
      sources.videoAvailable ? 'reviewPrint.available' : 'reviewPrint.unavailable',
    );
    const video = moment
      ? `${videoOffset(moment.t)} · ${available}`
      : videoMoment(manifest, issue, null)?.state === 'nomoment'
        ? `${t('reviewPrint.noMoment')} · ${available}`
        : t('reviewPrint.noLink');
    details.push([t('reviewPrint.video'), video]);
  }
  if (issue.inspectionReview?.measurementId) {
    const reference =
      issue.inspectionReview.measurementPhoto && sources.measurement
        ? contextPhoto
          ? t('reviewPrint.measurementPicture', { number: photos.indexOf(contextPhoto) + 1 })
          : t('reviewPrint.missingMeasurementPicture')
        : '';
    details.push([
      t('reviewPrint.measurement'),
      [sources.measurement ?? t('reviewPrint.staleMeasurement'), reference]
        .filter(Boolean)
        .join(' · '),
    ]);
  }
  const files = {
    missingPhotos: new Set(sources.missingPhotos || photos.some((p) => !p.src) ? [issue.id] : []),
    unavailableVideos: new Set(sources.videoAvailable ? [] : [issue.id]),
  };
  for (const { kind, decision } of reviewExceptions(issue, files)) {
    if (!decision) continue;
    const heading = `${t(`reviewPrint.check.${kind}`)} · ${t(`reviewPrint.${decision.outcome}`)}`;
    details.push([heading, decision.reason]);
  }
  return { photos, details };
}
