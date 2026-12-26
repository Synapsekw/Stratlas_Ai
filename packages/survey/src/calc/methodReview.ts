// Piles moved from the old stockpile kit's calculation to the app's own (Volumetrics Phase 2,
// founder 26 Dec 2026, option A): the app still moves them on its own, keeps the figures it
// replaced per survey date, and marks the pile until a person accepts the change. Pure: the store
// writes the record, the Volumes view, the reports and the CSV read it through here.
import type { ComparisonResult, MethodReview, SurveyMeasurement } from '@aio/schema';
import { pileSeries } from './bulk';
import { KIT_BASE_LABEL, KIT_CELL_M } from './kitPiles';
import { seriesDate } from './timeline';

type Reviewed = Pick<
  SurveyMeasurement,
  'items' | 'results' | 'series' | 'previousResults' | 'methodReview'
>;

/** How a kit figure kept as "was" is labelled (`previousResults`). */
const KIT_WAS = 'kit, ';

/** One survey date of a moved pile: the figure it had, and the one it has now. */
export interface MethodReviewRow {
  /** Empty when the file does not say which date the old figure was for. */
  capture: string;
  oldM3: number;
  /** The kit base's id (`tin`), named at display; a label this build does not know as it is. */
  oldBase: string;
  oldCellM: number;
  /** The pile's figure on that date now; undefined while there is none. */
  now: ComparisonResult | undefined;
}

export interface MethodReviewView {
  /** Not accepted by a person yet. */
  pending: boolean;
  changedAt: string;
  acceptedAt?: string;
  acceptedBy?: string;
  rows: MethodReviewRow[];
}

/**
 * The record of the kit figures `m` carries, to keep when the app's own calculation replaces
 * them: one row per item and survey date. Undefined when it carries none.
 */
export function methodReviewOfCarried(m: Reviewed, changedAt: string): MethodReview | undefined {
  const rows = new Map<string, MethodReview['rows'][number]>();
  // the headline last: it is the figure shown for its own date
  for (const r of [...(m.series ?? []), ...m.results]) {
    const capture = seriesDate(r);
    if (!r.carried || r.status === 'refused' || capture === '') continue;
    rows.set(`${r.item} ${capture}`, {
      item: r.item,
      capture,
      netM3: r.netM3,
      base: r.carried.base,
      cellM: r.cellM,
    });
  }
  return rows.size > 0 ? { from: 'kit', changedAt, rows: [...rows.values()] } : undefined;
}

/** The kit base's id of a "was" label ("kit, Triangulated" is `tin`), else the label's own words. */
function baseOfWas(label: string): string {
  const name = label.slice(KIT_WAS.length);
  return Object.entries(KIT_BASE_LABEL).find(([, l]) => l === name)?.[0] ?? name;
}

/**
 * The record of a pile moved before the record existed: its last kit figure kept as "was". Its
 * date is that of the figure that replaced it, as long as that figure is still there (worked out
 * at the moment the kit's was replaced); after a newer run or survey the date is not known, and
 * the old figure stands beside none. The file does not say whether the app or a person moved it,
 * so it is listed for review.
 */
function olderReview(m: Reviewed): MethodReview | undefined {
  const was = (m.previousResults ?? []).filter((r) => r.label.startsWith(KIT_WAS)).at(-1);
  const item = m.items[0];
  if (!was || !item) return undefined;
  const then = [...m.results, ...(m.series ?? [])].find(
    (r) => r.item === item.id && r.computedAt === was.replacedAt,
  );
  const capture = then ? seriesDate(then) : '';
  return {
    from: 'kit',
    changedAt: was.replacedAt,
    rows: [
      {
        item: item.id,
        capture,
        netM3: was.netM3,
        base: baseOfWas(was.label),
        cellM: KIT_CELL_M,
      },
    ],
  };
}

const recordOf = (m: Reviewed): MethodReview | undefined => m.methodReview ?? olderReview(m);

/**
 * The change of calculation of a moved pile, each date's old figure beside the pile's figure now
 * (`pileSeries`, the first comparison as everywhere). Null for a pile that was never moved, and
 * for one still showing its kit figures.
 */
export function methodReviewOf(m: Reviewed): MethodReviewView | null {
  const record = recordOf(m);
  const item = m.items[0]?.id;
  if (!record || item === undefined) return null;
  const now = pileSeries(m, item).series;
  if (now.some((r) => r.carried)) return null;
  const rows = record.rows
    .filter((r) => r.item === item)
    .map((r) => ({
      capture: r.capture,
      oldM3: r.netM3,
      oldBase: r.base,
      oldCellM: r.cellM,
      now: r.capture === '' ? undefined : now.find((x) => seriesDate(x) === r.capture),
    }));
  if (rows.length === 0) return null;
  return {
    pending: record.acceptedAt === undefined,
    changedAt: record.changedAt,
    ...(record.acceptedAt !== undefined ? { acceptedAt: record.acceptedAt } : {}),
    ...(record.acceptedBy !== undefined ? { acceptedBy: record.acceptedBy } : {}),
    rows,
  };
}

/** The pile moved to the app's own calculation and nobody accepted that yet. */
export const awaitsMethodReview = (m: Reviewed): boolean => methodReviewOf(m)?.pending === true;

/**
 * `m` with its change of calculation accepted by a person: who, when, and the figure each date
 * had then. The same measurement when there is nothing to accept.
 */
export function acceptMethodReview<M extends Reviewed>(m: M, at: string, by?: string): M {
  const record = recordOf(m);
  if (record?.acceptedAt !== undefined || !record) return m;
  const rows = record.rows.map((r) => {
    if (r.capture === '') return r;
    const now = pileSeries(m, r.item).series.find((x) => seriesDate(x) === r.capture);
    return now && now.status !== 'refused' ? { ...r, acceptedM3: now.netM3 } : r;
  });
  return {
    ...m,
    methodReview: { ...record, rows, acceptedAt: at, ...(by ? { acceptedBy: by } : {}) },
  };
}
