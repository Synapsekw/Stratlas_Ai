/**
 * The second look of a find: each find is cut out of the photo with some room around it and the
 * same model is asked whether it really is what the request wants. A "no" drops the find; an
 * answer that is neither yes nor no keeps it. Measured on labelled site photos it removes most
 * false finds and also a few real ones, so it is the person's choice, off by default.
 */
import { CHECK_SEND_MAX_PX, checkQuestion, checkView, readCheck } from '@aio/ai';
import type { AskItem, IpcRequest, IpcResponse, Layer } from '@aio/schema';
import { itemKey, type DetectItem } from '../../detections/convert';
import { openPhoto } from '../../detections/prepare';

export type SecondLook =
  { ok: true; items: AskItem[] } | { ok: false; error: string; stopped?: boolean };

export async function secondLook(o: {
  projectId: string;
  layers: readonly Layer[];
  item: DetectItem & { kind: 'photo' };
  items: readonly AskItem[];
  prompt: string;
  ask: (
    k: number,
    req: Omit<IpcRequest<'ai:ask'>, 'runId' | 'projectId' | 'backend'>,
  ) => Promise<IpcResponse<'ai:ask'>>;
  isStopped: () => boolean;
}): Promise<SecondLook> {
  if (o.items.length === 0) return { ok: true, items: [] };
  const kept: AskItem[] = [];
  try {
    const photo = await openPhoto(o.projectId, o.layers, o.item);
    for (const [k, item] of o.items.entries()) {
      if (o.isStopped()) return { ok: false, error: 'Stopped.', stopped: true };
      const crop = photo.part(checkView(item.box, photo), CHECK_SEND_MAX_PX);
      const answer = await o.ask(k, {
        kind: 'ask',
        prompt: checkQuestion(o.prompt, item.label).slice(0, 2000),
        fields: [],
        images: [{ key: itemKey(o.item), ...crop }],
      });
      if (!answer.ok)
        return {
          ok: false,
          error: answer.error,
          ...(answer.stopped === true ? { stopped: true } : {}),
        };
      if (readCheck(answer.text ?? '') !== false) kept.push(item);
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, items: kept };
}
