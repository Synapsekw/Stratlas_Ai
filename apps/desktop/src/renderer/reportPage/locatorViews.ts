import { elevationColour } from '@aio/pointcloud';
import { inspectionPhotoOptions } from '@aio/project/export';
import {
  spaceOfIssue,
  spaceOfLayer,
  spaceFrame,
  type Issue,
  type ProjectManifest,
  type Vec3,
} from '@aio/schema';
import { interpolatePose, parseFlight, type Flight } from '@aio/video';
import { assetUrl } from '@aio/workspace';
import { Vector3, type Box3, type Camera } from 'three';
import { flightlinePoints, type FlightlineLayer } from '../flyability/flightlineModel';
import {
  detailCamera,
  inspectionPin,
  roomCamera,
  ROOM_FRACTION,
  type InspectionEye,
} from './locatorPose';
import type { Snapshotter, ViewMark } from './snapshots';

interface Track {
  flight: Flight;
  points: Float32Array;
  layer: FlightlineLayer;
}

async function readTrack(projectId: string, layer: FlightlineLayer): Promise<Track | null> {
  try {
    const response = await fetch(assetUrl(projectId, layer.src));
    if (!response.ok) return null;
    // Keep the recorded trajectory. Smoothing for GPS flights is inappropriate in a local scan.
    const flight = parseFlight(await response.json(), { raw: true });
    const points = flightlinePoints(flight.samples);
    return points.length >= 6 ? { flight, points, layer } : null;
  } catch {
    return null;
  }
}

function inspectionEye(
  projectId: string,
  manifest: ProjectManifest,
  issue: Issue,
  track: Track | null,
): InspectionEye | null {
  const ext = issue.external;
  if (!ext) return null;
  const at = ext.capturedAt && Date.parse(ext.capturedAt);
  for (const { item, capturedUtcMs, snapshot } of inspectionPhotoOptions(manifest, issue)) {
    // A hand-pinned picture has lost its imported camera. Another snapshot of this POI
    // may belong to a completely different pass.
    if (!item?.pos || item.pin || snapshot > ext.snapshots.length) continue;
    if (typeof at === 'number' && capturedUtcMs !== null && at !== capturedUtcMs) continue;
    return { pos: item.pos, q: item.q };
  }
  if (!track) return null;
  const { flight, layer } = track;
  const video = manifest.layers.find((l) => l.id === ext.video?.layer);
  // A video with no flight line has a stationary placeholder at the origin. Never read it.
  let t = typeof at === 'number' && flight.startUtcMs > 0 ? at - flight.startUtcMs : NaN;
  if (
    ext.video &&
    video?.kind === 'video' &&
    spaceOfLayer(video, manifest) === spaceOfLayer(layer, manifest) &&
    assetUrl(projectId, video.flight.src) === assetUrl(projectId, layer.src)
  ) {
    t = video.flight.startUtcMs - flight.startUtcMs + video.offsetMs + ext.video.t * 1000;
  }
  if (!(t >= (flight.samples[0]?.t ?? 0) && t <= flight.durationMs)) return null;
  // The line records body positions, not the camera tilt. Look from the logged position
  // to the actual finding, never from a nearest-by-distance point or a clamped timestamp.
  return { pos: interpolatePose(flight.samples, t).pos };
}

interface Size {
  width: number;
  height: number;
  quality: number;
}

function copy(source: HTMLCanvasElement) {
  const image = document.createElement('canvas');
  image.width = source.width;
  image.height = source.height;
  const g = image.getContext('2d');
  if (!g) return null;
  g.drawImage(source, 0, 0);
  return { image, g };
}

function project(camera: Camera, point: Vector3, size: Size) {
  point.project(camera);
  return { x: ((1 + point.x) * size.width) / 2, y: ((1 - point.y) * size.height) / 2 };
}

const ink = '#132c40';
const paper = '#fcfdff';

function stroke(g: CanvasRenderingContext2D, colour: string, width: number) {
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.stroke();
}

/** Paint in image pixels, not metres. The route and pin stay legible at any room scale. */
function drawTrack(g: CanvasRenderingContext2D, camera: Camera, size: Size, points: Float32Array) {
  const v = new Vector3();
  let started = false;
  let drawn = false;
  const unit = size.height / 600;
  g.beginPath();
  for (let i = 0; i < points.length; i += 3) {
    const { x, y } = project(camera, v.fromArray(points, i), size);
    if (!(x >= 0 && x <= size.width && y >= 0 && y <= size.height)) {
      started = false;
      continue;
    }
    if (started) {
      g.lineTo(x, y);
      drawn = true;
    } else g.moveTo(x, y);
    started = true;
  }
  if (!drawn) return false;
  g.lineCap = g.lineJoin = 'round';
  stroke(g, paper, 8 * unit);
  stroke(g, '#0064d7', 4.5 * unit);
  return true;
}

function mark(
  g: CanvasRenderingContext2D,
  camera: Camera,
  size: Size,
  p: Vec3,
  code: string,
  color: string,
) {
  const { x, y } = project(camera, new Vector3(...p), size);
  const unit = size.height / 600;
  const right = x < size.width / 2;
  const left = x + (right ? 1 : -1) * 54 * unit;
  const mid = y + (y < size.height / 2 ? 1 : -1) * 56 * unit;
  g.font = '600 ' + String(32 * unit) + 'px "IBM Plex Sans", sans-serif';
  const w = Math.ceil(g.measureText(code).width + 24 * unit);
  const start = right ? left : left - w;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(left, mid);
  stroke(g, paper, 8 * unit);
  stroke(g, ink, 4 * unit);
  // Keep the point of interest visible inside an open target with a precise centre dot.
  g.beginPath();
  g.arc(x, y, 19 * unit, 0, 2 * Math.PI);
  stroke(g, ink, 11 * unit);
  stroke(g, paper, 8 * unit);
  stroke(g, color, 5 * unit);
  g.beginPath();
  g.arc(x, y, 5 * unit, 0, 2 * Math.PI);
  g.fillStyle = color;
  g.fill();
  stroke(g, paper, 2 * unit);
  g.fillStyle = ink;
  g.fillRect(start, mid - 23 * unit, w, 46 * unit);
  g.strokeStyle = paper;
  g.lineWidth = 2 * unit;
  g.strokeRect(start, mid - 23 * unit, w, 46 * unit);
  g.fillStyle = paper;
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillText(code, start + w / 2, mid);
}

/** Local Z uses the same datum as the position printed below the two views. */
function elevationKey(
  g: CanvasRenderingContext2D,
  size: Size,
  bounds: Box3,
  origin: number,
  pin?: Vec3,
) {
  const { width: w, height: h } = size;
  const y = h * ROOM_FRACTION;
  const mid = (y + h) / 2;
  const low = bounds.min.y;
  const high = bounds.max.y;
  const unit = h / 600;
  g.save();
  g.fillStyle = paper;
  g.fillRect(0, y, w, h - y);
  g.fillStyle = ink;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.font = '600 ' + String(27 * unit) + 'px "IBM Plex Sans", sans-serif';
  g.fillText(pin ? 'Z ' + (origin + pin[1]).toFixed(2) + ' m' : 'Z (m)', 14 * unit, mid, w * 0.27);
  const flat = high <= low;
  const start = w * 0.48;
  const end = w * 0.82;
  g.font = '500 ' + String(25 * unit) + 'px "IBM Plex Sans", sans-serif';
  g.textAlign = 'right';
  const below = pin && pin[1] < low;
  const above = pin && pin[1] > high;
  g.fillText(
    (below ? '\u2264 ' : '') + (low + origin).toFixed(1) + ' m',
    start - 10 * unit,
    mid,
    w * 0.17,
  );
  if (!flat) {
    g.textAlign = 'left';
    g.fillText(
      (above ? '\u2265 ' : '') + (high + origin).toFixed(1) + ' m',
      end + 10 * unit,
      mid,
      w * 0.15,
    );
  }
  const gradient = g.createLinearGradient(start, mid, end, mid);
  for (let i = 0; i <= 16; i++) {
    const rgb = elevationColour(flat ? 0.5 : i / 16).map((c) => Math.round(c * 255));
    gradient.addColorStop(i / 16, 'rgb(' + rgb.join(',') + ')');
  }
  g.fillStyle = gradient;
  g.fillRect(start, mid - 10 * unit, end - start, 20 * unit);
  if (pin && !flat) {
    // Only the colour saturates at the limits. Keep the pin and its printed Z exact.
    const t = Math.max(0, Math.min(1, (pin[1] - low) / (high - low)));
    const x = start + t * (end - start);
    g.fillStyle = paper;
    g.fillRect(x - 5 * unit, mid - 20 * unit, 10 * unit, 40 * unit);
    g.fillStyle = ink;
    g.fillRect(x - 3 * unit, mid - 18 * unit, 6 * unit, 36 * unit);
  }
  g.restore();
}

function encode(image: HTMLCanvasElement, quality: number) {
  return new Promise<Blob | null>((resolve) => {
    image.toBlob(resolve, 'image/jpeg', Math.max(quality, 0.9));
  });
}

export function createLocator(
  projectId: string,
  manifest: ProjectManifest,
  space: string,
  box: Box3,
  size: Size,
  draw: (
    camera: Camera,
    point: Vec3 | null,
  ) => HTMLCanvasElement | null | Promise<HTMLCanvasElement | null>,
) {
  const flights = new Map<string, Promise<Track | null>>();
  const lines = manifest.layers.filter(
    (l): l is FlightlineLayer => l.kind === 'flightline' && spaceOfLayer(l, manifest) === space,
  );
  function load(line: FlightlineLayer) {
    const pending = flights.get(line.id) ?? readTrack(projectId, line);
    flights.set(line.id, pending);
    return pending;
  }
  const aspect = size.width / size.height;
  const overview = roomCamera(box, aspect);
  const origin = spaceFrame(manifest, space)?.origin[2] ?? 0;
  let background: HTMLCanvasElement | null = null;
  async function baseImage(camera: Camera) {
    if (camera !== overview) {
      const scene = await draw(camera, null);
      return scene && copy(scene);
    }
    if (!background) {
      const scene = await draw(camera, null);
      if (scene) background = copy(scene)?.image ?? null;
    }
    return background && copy(background);
  }
  async function room(marks: readonly ViewMark[]) {
    if (!overview) return null;
    const image = await baseImage(overview);
    if (!image) return null;
    const { g } = image;
    for (const line of lines) {
      const track = await load(line);
      if (track) drawTrack(g, overview, size, track.points);
    }
    const unit = size.height / 600;
    for (const { position, color } of marks) {
      if (!position.every(Number.isFinite)) continue;
      const { x, y } = project(overview, new Vector3(...position), size);
      g.beginPath();
      g.arc(x, y, 8 * unit, 0, 2 * Math.PI);
      g.fillStyle = color;
      g.fill();
      stroke(g, ink, 4 * unit);
      stroke(g, paper, 2 * unit);
    }
    elevationKey(g, size, box, origin);
    return encode(image.image, size.quality);
  }
  const locate: NonNullable<Snapshotter['locate']> = async (issue, position, color) => {
    const empty = { overview: null, detail: null, path: false, mode: 'none' as const };
    if (!overview || !issue.external || spaceOfIssue(manifest, issue) !== space) return empty;
    const line = lines.find((l) => l.flight === issue.external?.flight);
    const track = line ? await load(line) : null;

    const finding = inspectionPin(manifest, issue, position);
    const pin = finding?.position;
    // Only a pin beyond the robust bounds needs a wider crop. Never clamp a finding
    // to an edge or move it to the room centre.
    const projected = pin && new Vector3(...pin).project(overview);
    const camera =
      pin &&
      projected &&
      (Math.abs(projected.x) > 0.9 ||
        projected.y > 0.9 ||
        projected.y < 1 - 2 * ROOM_FRACTION + 0.1)
        ? roomCamera(box.clone().expandByPoint(new Vector3(...pin)), aspect)
        : overview;
    if (!camera) return empty;
    const overviewImage = await baseImage(camera);
    const path = !!(
      overviewImage &&
      track &&
      drawTrack(overviewImage.g, camera, size, track.points)
    );
    if (pin && overviewImage) mark(overviewImage.g, camera, size, pin, issue.code, color);
    if (overviewImage) elevationKey(overviewImage.g, size, box, origin, pin);
    const wide = overviewImage && (await encode(overviewImage.image, size.quality));
    const result = { ...empty, overview: wide, path: !!wide && path };
    if (!pin) return result;
    let detail = detailCamera(
      box,
      aspect,
      pin,
      finding.layer,
      issue.inspectionReview?.locator?.view,
      inspectionEye(projectId, manifest, issue, track),
    );
    let scene = await draw(detail.camera, pin);
    if (!scene && detail.mode !== 'cutaway') {
      detail = detailCamera(box, aspect, pin, finding.layer, undefined, null);
      scene = await draw(detail.camera, pin);
    }
    const image = scene && copy(scene);
    if (!image) return result;
    mark(image.g, detail.camera, size, pin, issue.code, color);
    const close = await encode(image.image, size.quality);
    return { ...result, detail: close, mode: close ? detail.mode : 'none' };
  };
  return { locate, room };
}
