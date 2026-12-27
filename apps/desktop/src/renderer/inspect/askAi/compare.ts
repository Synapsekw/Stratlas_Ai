/**
 * How good was that find? The photos a find just read go to a second model (a frontier model in
 * the cloud) with the same words, and each photo says how many finds both have, what only the
 * second model found and what only the first one did. Nothing is added to the review until the
 * person asks for the missed ones; they come in as suggestions like any other. The comparison
 * belongs to the run in the strip: another run, or closing it, ends it.
 */
import { ASK_PROMPT_VERSION, askSendMaxPx, compareFinds, sendSize, type AskRoute } from '@aio/ai';
import { aiPassName } from '@aio/annotate/detections';
import type { AskItem, ProjectManifest } from '@aio/schema';
import { t } from '@aio/ui';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { itemKey } from '../../detections/convert';
import { prepareItem } from '../../detections/prepare';
import { dispatch } from '../../detections/store';
import { bridge } from '../../shell';
import { askItemsToDrafts } from './custom';
import { cloudConfirmSkipped } from './prefs';
import { askAiRun, busy, GIVE_UP_AFTER, type AskRun, type FindAnswer } from './runs';
import { sampleItems } from './sample';

/** A comparison is a spot check: at most this many photos, spread over the run. */
export const COMPARE_MAX_PHOTOS = 10;

export type CloudRoute = Extract<AskRoute, { kind: 'cloud' }>;

export interface CompareRow {
  answer: FindAnswer;
  both: number;
  missed: AskItem[];
  extra: AskItem[];
}

export interface Comparison {
  /** The run compared (`AskRun.runIds[0]`). */
  runId: string;
  id: string;
  route: CloudRoute;
  phase: 'running' | 'done' | 'stopped' | 'failed';
  total: number;
  rows: CompareRow[];
  /** Photos whose answer could not be read; the comparison went on without them. */
  unread: number;
  error?: string;
  inputTokens: number;
  outputTokens: number;
  /** Null once an answer had no price. */
  costUsd: number | null;
}

/** What comparisons added to the review, per photo of one find (`FindSoFar.runIds[0]`). */
let added: { find: string; boxes: Map<string, AskItem[]> } = { find: '', boxes: new Map() };

export const comparison: StoreApi<{ value: Comparison | null }> = createStore<{
  value: Comparison | null;
}>(() => ({ value: null }));

export const useComparison = (): Comparison | null => useStore(comparison, (s) => s.value);

/** The photos of a run a comparison sends. */
export const compareItems = (run: AskRun): FindAnswer[] =>
  sampleItems(run.find?.answers ?? [], COMPARE_MAX_PHOTOS);

/** The totals over the photos compared. */
export function compareTotals(c: Comparison): { both: number; missed: number; extra: number } {
  return c.rows.reduce(
    (s, r) => ({
      both: s.both + r.both,
      missed: s.missed + r.missed.length,
      extra: s.extra + r.extra.length,
    }),
    { both: 0, missed: 0, extra: 0 },
  );
}

/** What Add would add for a row: the missed ones no earlier comparison of this find added. */
const missing = (r: CompareRow): AskItem[] =>
  added.find === askAiRun.getState().run?.find?.runIds[0]
    ? compareFinds(added.boxes.get(itemKey(r.answer.item)) ?? [], r.missed).missed
    : r.missed;

/** How many suggestions Add would add. */
export const missingCount = (c: Comparison): number =>
  c.rows.reduce((n, r) => n + missing(r).length, 0);

const patch = (id: string, p: Partial<Comparison>) => {
  const value = comparison.getState().value;
  if (value?.id === id) comparison.setState({ value: { ...value, ...p } });
};
const live = (id: string) => comparison.getState().value?.id === id;
const running = (id: string) => live(id) && comparison.getState().value?.phase === 'running';
let current: string | null = null;

export async function startComparison(o: {
  projectId: string;
  manifest: ProjectManifest;
  route: CloudRoute;
  /** The run the person was shown (`AskRun.runIds[0]`): another one is not compared. */
  runId: string;
  confirmed?: boolean;
}): Promise<void> {
  const run = askAiRun.getState().run;
  const { runId } = o;
  if (!run?.find || run.runIds[0] !== runId || run.projectId !== o.projectId || busy(run)) return;
  if (o.confirmed !== true && !cloudConfirmSkipped(o.projectId))
    throw new Error('A cloud run starts only once the person has confirmed what is sent.');
  stopComparison();
  const { request } = run.find;
  const answers = compareItems(run);
  if (answers.length === 0) return;
  const id = `${runId}-vs-${globalThis.crypto.randomUUID().slice(0, 6)}`;
  comparison.setState({
    value: {
      runId,
      id,
      route: o.route,
      phase: 'running',
      total: answers.length,
      rows: [],
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      unread: 0,
    },
  });
  const maxPx = askSendMaxPx('find', 'cloud');
  let unreadInRow = 0;
  for (const [n, answer] of answers.entries()) {
    try {
      const p = await prepareItem(o.projectId, o.manifest.layers, answer.item, maxPx);
      if (!running(id)) return;
      const [width, height] = sendSize(p.width, p.height, maxPx);
      current = `${id}-${String(n)}`;
      const res = await bridge.call('ai:ask', {
        runId: current,
        projectId: o.projectId,
        backend: o.route,
        kind: 'find',
        prompt: request.prompt,
        fields: request.fields,
        images: [{ key: itemKey(answer.item), dataUrl: p.dataUrl, width, height }],
        ...(request.wholeImage === true ? { wholeImage: true } : {}),
      });
      if (!running(id)) return;
      current = null;
      const got = res.ok ? res.value : { ok: false as const, error: res.error };
      if (!got.ok) {
        if ('code' in got && got.code === 'format' && ++unreadInRow < GIVE_UP_AFTER) {
          patch(id, { unread: (comparison.getState().value?.unread ?? 0) + 1 });
          continue;
        }
        patch(id, { phase: 'failed', error: got.error });
        return;
      }
      unreadInRow = 0;
      const was = comparison.getState().value;
      if (!was) return;
      patch(id, {
        rows: [...was.rows, { answer, ...compareFinds(answer.items, got.items) }],
        inputTokens: was.inputTokens + got.inputTokens,
        outputTokens: was.outputTokens + got.outputTokens,
        costUsd:
          was.costUsd === null || got.costUsd === undefined ? null : was.costUsd + got.costUsd,
      });
    } catch (e) {
      patch(id, { phase: 'failed', error: e instanceof Error ? e.message : String(e) });
      return;
    }
  }
  patch(id, { phase: 'done' });
}

/** Stop a comparison that is going; what arrived stays. */
export function stopComparison(): void {
  const c = comparison.getState().value;
  if (c?.phase !== 'running') return;
  patch(c.id, { phase: 'stopped' });
  if (current !== null) void bridge.call('ai:cancel', { runId: current });
  current = null;
}

/** Add what only the second model found to the review, as its own suggestions. */
export function addMissed(manifest: ProjectManifest): void {
  const c = comparison.getState().value;
  const find = askAiRun.getState().run?.find;
  if (!c || !find || c.phase === 'running') return;
  const pass = aiPassName(c.id);
  const now = new Date().toISOString();
  const add = c.rows.map((r) => ({ r, items: missing(r) }));
  const drafts = add.flatMap(({ r, items }) =>
    askItemsToDrafts({
      items,
      item: r.answer.item,
      size: r.answer.size,
      request: find.request,
      classes: manifest.classCatalogues.flatMap((x) => x.classes),
      runId: c.id,
      pass,
      provider: c.route.provider,
      model: c.route.model,
      now,
      newId: () => globalThis.crypto.randomUUID(),
    }),
  );
  if (drafts.length === 0) return;
  dispatch({
    type: 'add',
    detections: drafts,
    label: t('det.ai.undoLabel'),
    run: {
      id: c.id,
      pass,
      at: now,
      provider: c.route.provider,
      model: c.route.model,
      promptVersion: ASK_PROMPT_VERSION,
      images: c.rows.length,
      detections: drafts.length,
      inputTokens: c.inputTokens,
      outputTokens: c.outputTokens,
      ...(c.costUsd !== null ? { costUsd: c.costUsd } : {}),
    },
  });
  const key = find.runIds[0] ?? '';
  if (added.find !== key) added = { find: key, boxes: new Map() };
  for (const { r, items } of add) {
    const k = itemKey(r.answer.item);
    added.boxes.set(k, [...(added.boxes.get(k) ?? []), ...items]);
  }
  // the same comparison, so what Add offers is counted again
  patch(c.id, {});
}

// a comparison belongs to the run in the strip: another run, or none, ends it
askAiRun.subscribe((s) => {
  const c = comparison.getState().value;
  if (!c || s.run?.runIds[0] === c.runId) return;
  stopComparison();
  comparison.setState({ value: null });
});
