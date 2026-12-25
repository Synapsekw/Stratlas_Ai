import type { Issue } from '@aio/schema';
import {
  defaultSurveySettings,
  findingLocationState,
  SURVEY_SETTINGS_FILE,
  SurveySettings,
  isLocalSpace,
  MeasurementsFile,
  ProjectManifest,
  spaceOfIssue,
  spaceOfLayer,
  spaceOfMeasurement,
  type AssetRef,
  type Layer,
  type Space,
  type SurveyMeasurement,
} from '@aio/schema';
import { readFile, realpath, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import {
  inspectionEvidence,
  measurementPhoto,
  type InspectionPhoto,
} from '../export/inspectionEvidence';
import { inspectionSubject } from '../export/inspectionReview';
import { fileInside, resolveInside } from '../fs/inside';
import { ISSUES_SCHEMA, validatePackage } from '../import/package';
import { assetPath, PRIVATE } from './customer';
import type { ZipMember } from './writer';

export interface InspectionPackageOptions {
  spaceIds: readonly string[];
  photos: boolean;
  videos: boolean;
  clouds: boolean;
  paths: boolean;
  measurements: boolean;
}

export interface InspectionPackagePlan {
  manifest: ProjectManifest;
  /** Does not include the header, manifest, or separately issued attachments. */
  members: ZipMember[];
  excludedLayers: string[];
  /** Blocking problems. Never write a partial delivery. */
  missing: string[];
  omitted: string[];
}

const measurementPath = 'survey/measurements.json';
function record(name: string, value: unknown): ZipMember {
  return { name, data: Buffer.from(JSON.stringify(value) + '\n') };
}

interface Selection {
  space: Space;
  issues: Issue[];
  flights: Set<string>;
  videos: Set<string>;
  clouds: Set<string>;
  photos: Map<string, Map<string, InspectionPhoto>>;
}

function selection(
  m: ProjectManifest,
  space: Space,
  issues: Issue[],
  missing?: string[],
): Selection {
  if (!issues.length) throw new Error('Choose at least one finding in each selected room.');
  const copies = space.source?.summary?.videos?.copies ?? [];
  const flights = new Set<string>();
  const clouds = new Set<string>();
  const videos = new Set<string>();
  const photos = new Map<string, Map<string, InspectionPhoto>>();
  for (const issue of issues) {
    if (issue.external?.flight) flights.add(issue.external.flight);
    if (issue.external?.video) {
      const id = issue.external.video.layer;
      const copy = copies.find((c) => c.layer === id);
      if (copy && issue.external.flight && copy.flight !== issue.external.flight)
        missing?.push(
          issue.code +
            ' links to a video on a different flight. Correct the link or leave videos out.',
        );
      else videos.add(id);
    }
    for (const sighting of issue.sightings) {
      if (sighting.on === 'pointcloud') clouds.add(sighting.layer);
      if (sighting.on === 'video') videos.add(sighting.layer);
    }
    for (const p of inspectionEvidence(m, issue)) {
      const selected = photos.get(p.layer) ?? new Map<string, InspectionPhoto>();
      selected.set(p.photo, p);
      photos.set(p.layer, selected);
    }
  }
  for (const copy of copies) {
    if (flights.has(copy.flight)) videos.add(copy.layer);
  }
  // Older Inspector imports have no summary. The importer uses the same stable prefix
  // for the main and thermal cameras, and individual scans registered into the room.
  for (const flight of flights) {
    const prefix = space.id + '-' + flight.slice(0, 8);
    for (const suffix of ['-video', '-thermal-video']) {
      const id = prefix + suffix;
      if (m.layers.some((l) => l.id === id && l.space === space.id && l.kind === 'video'))
        videos.add(id);
    }
    clouds.add(prefix + '-cloud');
  }
  // The importer can keep a previous file while its replacement is still pending.
  for (const copy of copies) {
    if (copy.state !== 'ready' && videos.delete(copy.layer))
      missing?.push('Prepare video ' + copy.layer + ' or leave videos out.');
  }
  clouds.add(space.id + '-merged');
  return { space, issues, flights, clouds, videos, photos };
}

/** A scoped package only ever streams the selected media. A path is never permission
 * to include a directory, a report, or an arbitrary JSON record in the project. */
async function media(
  root: string,
  ref: AssetRef,
  space: string,
  kind: 'photos' | 'video' | 'pointcloud' | 'flightline' | 'poster',
) {
  const name = assetPath(ref);
  if (!name || PRIVATE.test(name) || name.includes(':')) return null;
  if ('path' in ref) {
    if (
      !/^(?:imports\/flyability|photos|images|clouds|videos?|flights|poses|posters)\//i.test(name)
    )
      return null;
    const room = /^[^/]+\/flyability\/([^/]+)\//i.exec(name);
    if (room && room[1] !== space) return null;
    if (kind === 'flightline') {
      if (!/^(?:flights|poses|imports\/flyability\/[^/]+\/poses)\/[^/]+\.json$/i.test(name))
        return null;
    } else if (
      kind === 'pointcloud'
        ? !/\.laz$/i.test(name)
        : kind === 'video'
          ? !/\.(?:mp4|mov|webm)$/i.test(name)
          : !/\.(?:jpe?g|png|webp|tiff?)$/i.test(name)
    )
      return null;
  }
  const file = await fileInside(root, name);
  // Exclude links to a different project file as well as links outside the project.
  if (!file || relative(root, file).replaceAll('\\', '/') !== name) return null;
  const s = await stat(file).catch(() => null);
  return s?.isFile() && s.size > 0 ? { name, file, size: s.size, mtimeMs: s.mtimeMs } : null;
}

/** Preserve the units of a saved measurement, without disclosing calibration, materials or
 * other project settings. The angle schema allows extra keys, so take only its display fields. */
async function displaySettings(root: string, missing: string[]): Promise<ZipMember | undefined> {
  const resolved = await resolveInside(root, SURVEY_SETTINGS_FILE);
  if (!resolved.ok && resolved.status === 404) return;
  try {
    if (!resolved.ok || resolved.path !== join(root, SURVEY_SETTINGS_FILE))
      throw new Error('Invalid settings path');
    const raw = await readFile(resolved.path, 'utf8');
    const { units, precision, locale, angles } = SurveySettings.parse(
      JSON.parse(raw.replace(/^\uFEFF/, '')),
    );
    return record(SURVEY_SETTINGS_FILE, {
      ...defaultSurveySettings(),
      units,
      precision,
      locale,
      angles: angles && {
        angle: angles.angle,
        bearing: angles.bearing,
        precision: angles.precision,
      },
    });
  } catch {
    missing.push('Restore the survey settings or leave measurements out of this delivery.');
    return;
  }
}

async function linkedMeasurements(
  root: string,
  manifest: ProjectManifest,
  selections: Selection[],
  missing: string[],
) {
  const wanted = selections.flatMap(({ space, issues }) =>
    issues.flatMap((i) => {
      const id = i.inspectionReview?.measurementId;
      return id ? [{ id, space: space.id, code: i.code }] : [];
    }),
  );
  if (!wanted.length) return [];
  const path = await fileInside(root, measurementPath);
  let source: SurveyMeasurement[];
  try {
    if (!path || path !== join(root, measurementPath)) throw new Error('Missing file');
    source = MeasurementsFile.parse(
      JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')),
    ).measurements;
  } catch {
    missing.push('Restore the saved measurements or leave measurements out of this delivery.');
    return [];
  }
  const rows = new Map<string, SurveyMeasurement>();
  for (const { id, space, code } of wanted) {
    const row = source.find((m) => m.id === id && spaceOfMeasurement(m) === space);
    if (
      !row ||
      (row.source && !manifest.layers.some((l) => l.id === row.source?.layer && l.space === space))
    ) {
      missing.push(
        code +
          ' needs a linked measurement in its own room. Check its measurement or leave measurements out.',
      );
      continue;
    }
    // Measurements are loose records. A site geometry needs no previous comparisons,
    // histories, template fields or source references into another layer.
    const { family, tool, label, scope, points, pickedOn, createdAt, updatedAt, description } = row;
    rows.set(id, {
      id,
      space,
      family,
      tool,
      label,
      scope,
      points,
      pickedOn,
      units: row.units,
      createdAt,
      updatedAt,
      description,
      items: [],
      results: [],
      source: row.source ? { layer: row.source.layer } : undefined,
    });
  }
  return [...rows.values()];
}

function selectedIssue(
  m: ProjectManifest,
  issue: Issue,
  space: string,
  layers: Layer[],
  measurements: SurveyMeasurement[],
  missing: string[],
) {
  const included = (id: string) => layers.find((l) => l.space === space && l.id === id);
  const evidence = inspectionEvidence(m, issue).filter((p) => {
    const layer = included(p.layer);
    return layer?.kind === 'photos' && layer.items.some((i) => i.id === p.photo);
  });
  const sightings = issue.sightings
    .filter((s) => {
      const layer = included(s.layer);
      if (s.on === 'image' && !evidence.some((p) => p.layer === s.layer && p.photo === s.photo))
        return false;
      // Inspector pins and boxes are self-contained. A mask or binary point selection
      // has an extra file dependency that cannot be copied as generic evidence.
      if (
        layer &&
        ((s.on === 'image' && s.geom.type === 'mask') ||
          (s.on === 'pointcloud' && s.geom.type === 'selection'))
      ) {
        missing.push(
          issue.code +
            ' has a file-backed annotation. Replace it with a pin or box, or omit its layer.',
        );
        return false;
      }
      if (s.on === 'image') return true;
      return (s.on === 'pointcloud' || s.on === 'video') && layer?.kind === s.on;
    })
    .map((s) => (s.on === 'pointcloud' ? { ...s, from: undefined } : s));
  if (!sightings.length) {
    missing.push(
      issue.code + ' would have no sighting. Include its photos or a scan with its pin.',
    );
    return;
  }
  const result: Issue = { ...issue, space, sightings, track: undefined, resolvedIn: undefined };
  if (issue.external) {
    const ext = issue.external;
    const snapshots = ext.snapshots.filter((_, i) => evidence.some((p) => p.snapshot === i + 1));
    // A snapshot ID identifies the source observation, not a file to follow.
    result.external = {
      ...ext,
      originalLocation:
        ext.originalLocation && included(ext.originalLocation.layer)?.kind !== 'pointcloud'
          ? undefined
          : ext.originalLocation,
      snapshots: snapshots.length ? snapshots : ext.snapshots.slice(0, 1),
      video: ext.video && included(ext.video.layer)?.kind === 'video' ? ext.video : undefined,
    };
  }
  const review = issue.inspectionReview;
  if (review) {
    const view = review.locator?.view;
    const measurementId = measurements.find(
      (r) => r.id === review.measurementId && r.space === space,
    )?.id;
    result.inspectionReview = {
      ...review,
      photos:
        review.photos && evidence.length
          ? evidence.map(({ layer, photo }) => ({ layer, photo }))
          : undefined,
      measurementId,
      measurementPhoto:
        measurementId && measurementPhoto(m, issue, evidence) ? review.measurementPhoto : undefined,
      locator: review.locator
        ? {
            ...review.locator,
            view: view && included(view.layer)?.kind === 'pointcloud' ? view : undefined,
          }
        : undefined,
    };
    // Decision subjects bind to specific evidence and may contain omitted layer IDs.
    result.inspectionReview.decisions = review.decisions?.filter(
      (d) => d.subject === inspectionSubject(result, d.kind),
    );
  }
  return result;
}

// Keep only the current delivery's counts and flights. In particular the original summary
// contains export-wide counts and copy rows that are unrelated to the selected findings.
function roomSummary(sel: Selection, layers: Layer[], members: Map<string, ZipMember>): Space {
  const { space, flights, issues, photos } = sel;
  const source = space.source;
  const summary = source?.summary;
  if (!source || !summary) return space;
  const room = layers.filter((l) => l.space === space.id);
  const pictures = { original: 0, annotated: 0, thermal: 0 };
  let bytes = 0;
  for (const layer of room) {
    if (layer.kind === 'video') {
      const member = members.get(assetPath(layer.src) ?? '');
      if (member && 'size' in member) bytes += member.size;
    }
    if (layer.kind === 'photos')
      for (const p of layer.items) {
        const kind = photos.get(layer.id)?.get(p.id)?.kind;
        if (kind) pictures[kind === 'marked' ? 'annotated' : kind]++;
      }
  }
  const copies =
    summary.videos?.copies?.filter(
      (c) => flights.has(c.flight) && room.some((l) => l.kind === 'video' && l.id === c.layer),
    ) ?? [];
  const clouds = room.filter((l) => l.kind === 'pointcloud');
  const merged = clouds.filter((l) => l.id === space.id + '-merged').length;
  return {
    ...space,
    source: {
      ...source,
      summary: {
        at: summary.at,
        clouds: { merged, flights: clouds.length - merged },
        flights: summary.flights?.filter((f) => flights.has(f.id)),
        flightLines: room.filter((l) => l.kind === 'flightline').length,
        findings: {
          total: issues.length,
          unrated: issues.filter((i) => i.severity === 'uncertain').length,
          unplaced: issues.filter((i) => findingLocationState(i) === 'unplaced').length,
          differ: issues.filter((i) => findingLocationState(i) === 'conflict').length,
        },
        pictures,
        videos: copies.length
          ? {
              main: copies.filter((c) => c.kind === 'main').length,
              thermal: copies.filter((c) => c.kind === 'thermal').length,
              bytes,
              missing: 0,
              copies,
            }
          : undefined,
        leftOut: {
          poisWithoutSnapshot: 0,
          adjustedPictures: 0,
          cameraFrames: 0,
          thumbnails: 0,
          invalidPoses: 0,
        },
      },
    },
  };
}

/** The same allow-list drives the preview and writer. Input issues are the caller's
 * verified selection, never a fallback to the full contents of issues.json. */
export async function buildInspectionPackage(
  root: string,
  manifest: ProjectManifest,
  issues: readonly Issue[],
  options: InspectionPackageOptions,
): Promise<InspectionPackagePlan> {
  const requested = new Set(options.spaceIds);
  const rooms =
    manifest.spaces?.filter(
      (space) =>
        requested.has(space.id) &&
        space.source?.kind === 'flyability' &&
        !space.source.pending &&
        isLocalSpace(manifest, space.id),
    ) ?? [];
  if (
    !requested.size ||
    requested.size !== options.spaceIds.length ||
    rooms.length !== requested.size
  )
    throw new Error('Check the selected inspection rooms.');
  if (!issues.length || new Set(issues.map((i) => i.id)).size !== issues.length)
    throw new Error('Select distinct findings for delivery.');
  const byRoom = new Map(rooms.map((s) => [s.id, [] as Issue[]]));
  for (const issue of issues) {
    const list = byRoom.get(spaceOfIssue(manifest, issue));
    if (!list) throw new Error(issue.code + ' is outside the selected rooms.');
    list.push(issue);
  }

  const members = new Map<string, ZipMember>();
  const missing: string[] = [];
  const selections = rooms.map((s) =>
    selection(manifest, s, byRoom.get(s.id) ?? [], options.videos ? missing : undefined),
  );
  const omitted: string[] = [];
  const excludedLayers: string[] = [];
  const layers: Layer[] = [];
  const realRoot = await realpath(root);
  const add = (member: ZipMember) => {
    members.set(member.name, member);
  };
  const category = {
    photos: 'photos',
    pointcloud: 'clouds',
    video: 'videos',
    flightline: 'paths',
  } as const;
  const measurements = options.measurements
    ? await linkedMeasurements(realRoot, manifest, selections, missing)
    : [];
  for (const sel of selections) {
    const space = sel.space.id;
    for (const row of measurements) {
      if (row.space === space && row.source) sel.clouds.add(row.source.layer);
    }
    const eligible = manifest.layers.filter(
      (l) => spaceOfLayer(l, manifest) === space && !l.derived?.draft,
    );
    if (options.photos)
      for (const selected of sel.photos.values())
        for (const p of selected.values()) {
          if (!p.item || !eligible.some((l) => l.kind === 'photos' && l.id === p.layer))
            missing.push('Check selected photo ' + p.photo + ' or leave photos out.');
        }
    if (options.videos)
      for (const id of sel.videos) {
        if (!eligible.some((l) => l.kind === 'video' && l.id === id))
          missing.push('Prepare video ' + id + ' or leave videos out.');
      }
    if (options.clouds)
      for (const i of sel.issues)
        for (const s of i.sightings) {
          if (
            s.on === 'pointcloud' &&
            !eligible.some((l) => l.kind === 'pointcloud' && l.id === s.layer)
          )
            missing.push(
              i.code + ' needs a scan in the same room. Check the pin or leave scans out.',
            );
        }
    for (const layer of eligible) {
      if (
        layer.kind !== 'photos' &&
        layer.kind !== 'pointcloud' &&
        layer.kind !== 'video' &&
        layer.kind !== 'flightline'
      )
        continue;
      if (layer.kind === 'photos' && !sel.photos.has(layer.id)) continue;
      if (layer.kind === 'pointcloud' && !sel.clouds.has(layer.id)) continue;
      if (layer.kind === 'flightline' && !sel.flights.has(layer.flight)) continue;
      if (layer.kind === 'video' && !sel.videos.has(layer.id)) continue;
      if (!options[category[layer.kind]]) {
        excludedLayers.push(layer.id);
        continue;
      }
      const read = async (ref: AssetRef, kind: Parameters<typeof media>[3]) => {
        const name = assetPath(ref);
        const member = await media(realRoot, ref, space, kind);
        if (!member)
          missing.push(
            'Restore ' + (name ?? layer.name) + ' or leave ' + category[layer.kind] + ' out.',
          );
        return member;
      };
      if (layer.kind === 'photos') {
        const selected = sel.photos.get(layer.id);
        const counts = new Map<string, number>();
        for (const item of layer.items) counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
        const items = layer.items.filter((i) => {
          if (!selected?.get(i.id)?.item) return false;
          if (counts.get(i.id) !== 1) {
            missing.push('Resolve duplicate photo ' + i.id + ' or leave photos out.');
            return false;
          }
          return true;
        });
        const files = await Promise.all(items.map((i) => read(i.src, 'photos')));
        for (const file of files) if (file) add(file);
        layers.push({ ...layer, items: items.filter((_, i) => files[i]), derived: undefined });
      } else {
        if (layer.kind === 'pointcloud' && layer.format !== 'copc') {
          missing.push('Select an Inspector COPC scan or leave scans out.');
          continue;
        }
        const file = await read(layer.src, layer.kind);
        if (!file) continue;
        if (layer.kind === 'video') {
          const flight = await read(layer.flight.src, 'flightline');
          if (!flight) continue;
          add(flight);
          if (layer.poster) {
            const poster = await read(layer.poster, 'poster');
            if (!poster) continue;
            add(poster);
          }
        }
        add(file);
        if (layer.kind === 'pointcloud') {
          // A delivery starts on the combined scan regardless of editor visibility.
          const merged = eligible.find(
            (l) => l.kind === 'pointcloud' && l.id === space + '-merged',
          );
          layers.push({ ...layer, visible: !merged || layer.id === merged.id, derived: undefined });
        } else layers.push({ ...layer, derived: undefined });
      }
    }
  }
  if (!options.photos) omitted.push('Finding photos are omitted.');
  if (!options.clouds) omitted.push('Point clouds and their 3D pins are omitted.');
  if (!options.videos) omitted.push('Flight videos are omitted.');
  if (!options.paths)
    omitted.push(
      layers.some((l) => l.kind === 'video')
        ? 'Flight lines are hidden. Video playback includes the required flight data.'
        : 'Flight paths are omitted.',
    );
  if (!options.measurements) omitted.push('Linked measurements are omitted.');
  for (const row of measurements) {
    if (row.source && !layers.some((l) => l.id === row.source?.layer && l.space === row.space))
      delete row.source;
  }
  if (measurements.length) {
    add(record(measurementPath, { schema: 'aio.measurements/1', measurements }));
    const display = await displaySettings(realRoot, missing);
    if (display) add(display);
  }
  const filtered = issues.flatMap(
    (i) =>
      selectedIssue(manifest, i, spaceOfIssue(manifest, i), layers, measurements, missing) ?? [],
  );
  const captures = new Set([
    ...layers.map((l) => l.capture),
    ...filtered.map((i) => i.capture),
    ...measurements.map((r) => (r.scope.kind === 'survey' ? r.scope.capture : undefined)),
  ]);
  const classes = new Set(issues.map((i) => i.classId));
  const classCatalogues = manifest.classCatalogues
    .map((c) => ({ ...c, classes: c.classes.filter((k) => classes.has(k.id)) }))
    .filter((c) => c.classes.length);
  const models = new Set([
    ...issues.map((i) => i.severityModelId),
    ...classCatalogues.flatMap((c) => c.classes.map((k) => k.severityModel)),
  ]);
  const { schema, id, name, customer, site, crs, origin, brand, type, purpose, aiPolicy } =
    manifest;
  const scoped = ProjectManifest.parse({
    schema,
    id,
    name,
    customer,
    site,
    crs,
    origin,
    brand,
    type,
    purpose,
    aiPolicy,
    layers,
    spaces: selections.map((sel) => roomSummary(sel, layers, members)),
    captures: manifest.captures
      .filter((c) => captures.has(c.id))
      .map((c) => {
        const lineUp = c.lineUp && captures.has(c.lineUp.with) ? c.lineUp : undefined;
        const accuracy = c.verticalAccuracy;
        return {
          ...c,
          lineUp,
          lineUpTurn: lineUp ? c.lineUpTurn : undefined,
          verticalAccuracy: accuracy
            ? { source: accuracy.source, sigmaM: accuracy.sigmaM }
            : undefined,
        };
      }),
    classCatalogues,
    severityModels: manifest.severityModels.filter((model) => models.has(model.id)),
  });
  // A failed preview must not leave behind a usable partial issues file.
  if (filtered.length === issues.length) {
    const checked = validatePackage(scoped, filtered);
    add(record('issues.json', { schema: ISSUES_SCHEMA, issues: checked.issues }));
  }
  return {
    manifest: scoped,
    members: [...members.values()].sort((a, b) => a.name.localeCompare(b.name)),
    excludedLayers: excludedLayers.sort(),
    missing: [...new Set(missing)].sort(),
    omitted,
  };
}
