/**
 * What a `find` run does with its answers besides reading them: the second look (one yes or no
 * question per find, on a crop around it) and the comparison of two models on the same photo.
 * Pure functions: the desktop app makes the crops and sends each question as an ordinary `ask`.
 */
import type { AskItem } from '@aio/schema';

type Box = AskItem['box'];
interface Size {
  width: number;
  height: number;
}

/** A part of a photo, in the photo's own pixels. */
export interface AskView extends Size {
  x: number;
  y: number;
}

/** Longest side of a crop as sent for the second look. */
export const CHECK_SEND_MAX_PX = 768;
/** Space kept around a find in its crop, as a share of its longer side. */
const CHECK_PAD = 0.35;
/** A crop is never smaller than this many photo pixels a side: a tiny find needs its surroundings. */
const CHECK_MIN_PX = 200;

/** The crop around a find for the second look, inside the photo. */
export function checkView(box: Box, photo: Size): AskView {
  const w = (box[2] - box[0]) * photo.width;
  const h = (box[3] - box[1]) * photo.height;
  const pad = Math.max(w, h) * CHECK_PAD;
  const side = (len: number, start: number, full: number): [number, number] => {
    const size = Math.min(full, Math.max(CHECK_MIN_PX, len + 2 * pad));
    const from = Math.min(full - size, Math.max(0, start + len / 2 - size / 2));
    return [Math.round(from), Math.max(1, Math.round(size))];
  };
  const [x, width] = side(w, box[0] * photo.width, photo.width);
  const [y, height] = side(h, box[1] * photo.height, photo.height);
  return { x, y, width, height };
}

/** The question of the second look, sent as an `ask` with the crop; a long request is shortened,
 * so the question itself always fits the 2000 characters of an ask. */
export function checkQuestion(request: string, label: string): string {
  return `This is a crop of a larger photo. Someone was asked: "${request.trim().slice(0, 1500)}" and marked the object in the middle of this crop as "${label.trim().slice(0, 100)}". Is the object in the middle really something the request asks for? Start your answer with one word, yes or no.`;
}

/** The answer of the second look; null when it says neither, which keeps the find. */
export function readCheck(text: string): boolean | null {
  const word = /[a-z]+/i.exec(text.replace(/<think>[\s\S]*?(<\/think>|$)/g, ''))?.[0].toLowerCase();
  return word === 'yes' ? true : word === 'no' ? false : null;
}

/** Two boxes that share at least this much of their union show the same object. */
const SAME_OBJECT = 0.3;

function iou(a: Box, b: Box): number {
  const area = (x: Box) => (x[2] - x[0]) * (x[3] - x[1]);
  const shared =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return shared / Math.max(1e-12, area(a) + area(b) - shared);
}

/**
 * Two answers for the same photo: how many finds they share, what only the reference found
 * (`missed`) and what only the first answer has (`extra`). Best pairs first, each find used once.
 */
export function compareFinds(
  own: readonly AskItem[],
  reference: readonly AskItem[],
): { both: number; missed: AskItem[]; extra: AskItem[] } {
  const pairs = own
    .flatMap((a, i) => reference.map((b, j) => ({ i, j, v: iou(a.box, b.box) })))
    .filter((p) => p.v >= SAME_OBJECT)
    .sort((p, q) => q.v - p.v);
  const usedOwn = new Set<number>();
  const usedRef = new Set<number>();
  for (const p of pairs) {
    if (usedOwn.has(p.i) || usedRef.has(p.j)) continue;
    usedOwn.add(p.i);
    usedRef.add(p.j);
  }
  return {
    both: usedOwn.size,
    missed: reference.filter((_, j) => !usedRef.has(j)),
    extra: own.filter((_, i) => !usedOwn.has(i)),
  };
}
