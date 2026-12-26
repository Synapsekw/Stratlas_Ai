import { geomOutline, type Point } from '@aio/annotate/photo';
import { isInspectorFrame, type Issue } from '@aio/schema';

export function inspectionOutlines(
  issue: Pick<Issue, 'sightings' | 'external'>,
  pick: { layer: string; photo: string },
  width: number,
  height: number,
): Point[][] {
  const outlines: Point[][] = [];
  for (const s of issue.sightings) {
    if (s.on !== 'image' || s.layer !== pick.layer || s.photo !== pick.photo || s.evidenceOnly)
      continue;
    if (issue.external && isInspectorFrame(s.geom, width, height)) continue;
    const points = geomOutline(s.geom);
    if (points.length) outlines.push(points);
  }
  return outlines;
}

/** Both PDFs use the same exact shapes, in the original photo's pixel grid.
 * A bare outline leaves the surface visible. The dark edge keeps it legible on bright walls. */
export function drawInspectionMarks(
  g: CanvasRenderingContext2D,
  outlines: readonly Point[][],
  width: number,
  height: number,
  color: string,
) {
  if (!outlines.length) return;
  const sx = g.canvas.width / width;
  const sy = g.canvas.height / height;
  const unit = Math.max(0.35, Math.max(g.canvas.width, g.canvas.height) / 1100);
  g.save();
  g.lineJoin = 'round';
  for (const points of outlines) {
    const first = points[0];
    if (!first) continue;
    g.beginPath();
    if (points.length === 1) {
      g.arc(first.x * sx, first.y * sy, 13 * unit, 0, Math.PI * 2);
    } else {
      g.moveTo(first.x * sx, first.y * sy);
      for (const p of points.slice(1)) g.lineTo(p.x * sx, p.y * sy);
      g.closePath();
    }
    g.strokeStyle = '#15202a';
    g.lineWidth = 9 * unit;
    g.stroke();
    g.strokeStyle = /^#[0-9a-f]{6}$/i.test(color) ? color : '#ff7a2d';
    g.lineWidth = 5 * unit;
    g.stroke();
  }
  g.restore();
}
