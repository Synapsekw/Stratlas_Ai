import { ChangeCollab, CommentThread } from '@aio/collab/ui';
import type { ChangeItem, ChangeKind, ChangeSet, ChangeVerdict } from '@aio/schema';
import { Icon, Menu, t, useT, type MenuEntry, type MessageKey } from '@aio/ui';
import { captureIndex, workspace } from '@aio/workspace';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { VERDICT_COLOR } from './overlay';
import {
  changeProducers,
  subscribeChangeProducers,
  type ChangePairContext,
  type ChangeProducer,
} from './producers';
import { heightsDoubt } from './heights';
import { registerRows, verdictCounts, type RegisterRow, type ReviewStatus } from './register';
import { changeSetStale } from './stale';
import { TrackHistory } from './TrackHistory';
import { regionTracks, trackOf } from './tracks';
import {
  areasOfPair,
  changeStore,
  runProducer,
  samePair,
  setsOfPair,
  useChange,
  volumesNote,
} from './store';

/**
 * The Changes panel (FUS-12): the register of the chosen date pair with filters and sort, the
 * "Find changes" run with a menu of the registered producers (C2 to C4) beside it, and a person's
 * review of each item. What a review does to issues is the app's (`actions`): nothing here
 * changes an issue.
 */

export interface ChangeRowActions {
  /** Confirm the item (matched issues get one track). Returns an error or null. */
  confirm(row: RegisterRow): Promise<string | null>;
  /** "Resolved" confirmed by the person: close the issue on the later date. */
  closeResolved(row: RegisterRow): Promise<string | null>;
  makeIssue(row: RegisterRow): Promise<string | null>;
  openIssue(issueId: string): void;
  canMakeIssue(item: ChangeItem): boolean;
  /** Issue code and status by id, for the row text. */
  issueCode(id: string | undefined): { code: string; status: string } | null;
  author(): string;
}

export interface ChangePanelProps {
  /** The project's captures, oldest first, with what the panel calls them. */
  captures: readonly { id: string; label: string }[];
  /** The pair to start on (the dates Compare dates shows). */
  defaultPair?: { from: string; to: string } | null | undefined;
  /** What C2 to C4's producers need to know of the pair; null when unknown. */
  context: (pair: { from: string; to: string }) => ChangePairContext | null;
  actions: ChangeRowActions;
  /** Open Line up dates for the two dates (offered when a run was refused for their gap). */
  onLineUp?: (from: string, to: string) => void;
  /** Run a producer's set again (offered on an out of date set); an error sentence or null. */
  onRerun?: (producer: string, set?: ChangeSet) => Promise<string | null>;
  /** The app's extra actions on a picked item (Label with AI on a region), after the others. */
  itemTools?: (row: RegisterRow) => ReactNode;
  className?: string | undefined;
}

const KINDS: readonly ChangeKind[] = [
  'issue',
  'detection',
  'vector',
  'region',
  'component',
  'frame',
];
const STATUSES: readonly ReviewStatus[] = ['open', 'confirmed', 'dismissed'];

const css = `
.chg-panel { display: flex; flex-direction: column; min-height: 0; height: 100%; overflow-y: auto; background: var(--bg-1); color: var(--fg-1); font: 400 var(--t-13)/1.4 var(--f-ui); }
.chg-h { display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 12px; border-bottom: 1px solid var(--line); flex: none; }
.chg-h h2 { margin: 0; font: 600 var(--t-12)/1 var(--f-ui); letter-spacing: .06em; text-transform: uppercase; color: var(--fg-2); }
.chg-h .sub { font: 400 var(--t-11)/1 var(--f-mono); color: var(--fg-3); }
.chg-h .acts { margin-left: auto; display: flex; gap: 4px; align-items: center; }
.chg-bar { display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 12px; border-bottom: 1px solid var(--line-soft); align-items: center; flex: none; }
.chg-bar label { display: inline-flex; align-items: center; gap: 4px; font: 400 var(--t-11)/1 var(--f-ui); color: var(--fg-3); }
.chg-btn { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px; border: 1px solid var(--line); border-radius: var(--r-4); background: var(--bg-2); color: var(--fg-1); font: 500 var(--t-12)/1 var(--f-ui); cursor: pointer; }
.chg-btn:hover:not(:disabled) { background: var(--bg-3); border-color: var(--line-strong); }
.chg-btn:disabled { opacity: .45; cursor: default; }
.chg-btn.primary, .chg-btn.primary:hover:not(:disabled) { background: var(--acc); border-color: var(--acc); color: var(--acc-ink); }
.chg-btn.primary:hover:not(:disabled) { filter: brightness(1.08); }
.chg-btn.ghost { background: transparent; border-color: transparent; }
/* Find changes and its menu of the other comparisons: one control, two halves */
.chg-split { display: inline-flex; }
.chg-split > .chg-btn:first-child { border-start-end-radius: 0; border-end-end-radius: 0; }
.chg-split > .chg-more { padding: 0 4px; border-start-start-radius: 0; border-end-start-radius: 0; border-inline-start-color: var(--acc-ink); }
.chg-btn:focus-visible, .chg-row:focus-visible, .chg-input:focus-visible { outline: 2px solid var(--acc); outline-offset: -2px; }
.chg-input { height: 24px; padding: 0 8px; border: 1px solid var(--line); border-radius: var(--r-4); background: var(--bg-2); color: var(--fg-0); font: 400 var(--t-12)/1 var(--f-ui); min-width: 0; }
.chg-input.grow { flex: 1; }
textarea.chg-input { height: auto; min-height: 48px; padding: 6px 8px; line-height: 1.45; resize: vertical; width: 100%; box-sizing: border-box; }
.chg-chips { display: flex; flex-wrap: wrap; gap: 4px 10px; padding: 6px 12px; border-bottom: 1px solid var(--line-soft); font: 400 var(--t-11)/1.3 var(--f-mono); color: var(--fg-2); flex: none; }
.chg-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; display: inline-block; }
.chg-dot.ghost { background: transparent !important; border: 1.5px solid var(--fg-3); box-sizing: border-box; }
/* in a short pane the list keeps room for a row and the whole panel scrolls, never drawing over its neighbours */
.chg-list { flex: 1 1 0; min-height: 96px; overflow-y: auto; }
.chg-row { display: grid; grid-template-columns: 10px 84px minmax(0, 1fr) auto; gap: 2px 8px; padding: 7px 12px; border-bottom: 1px solid var(--line-soft); cursor: pointer; align-items: center; }
.chg-row:hover { background: var(--bg-2); }
.chg-row[aria-selected='true'] { background: var(--acc-a12, var(--bg-2)); }
.chg-row .v { font: 600 var(--t-11)/1 var(--f-ui); text-transform: uppercase; letter-spacing: .04em; color: var(--fg-2); }
.chg-row .l { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chg-row .st { font: 400 var(--t-11)/1 var(--f-mono); color: var(--fg-3); }
.chg-row .m { grid-column: 3 / 5; font: 400 var(--t-11)/1.3 var(--f-mono); color: var(--fg-3); }
.chg-row[data-status='dismissed'] .l { text-decoration: line-through; color: var(--fg-3); }
.chg-detail { padding: 8px 12px 10px; border-bottom: 1px solid var(--line); background: var(--bg-2); display: flex; flex-direction: column; gap: 6px; }
.chg-detail .acts { display: flex; flex-wrap: wrap; gap: 4px; }
.chg-note { font: 400 var(--t-12)/1.4 var(--f-ui); color: var(--fg-2); }
.chg-msg { padding: 8px 12px; font: 400 var(--t-12)/1.4 var(--f-ui); color: var(--fg-3); }
.chg-err { padding: 6px 12px; font: 400 var(--t-12)/1.4 var(--f-ui); color: var(--danger); }
.chg-ok { padding: 6px 12px; font: 400 var(--t-12)/1.4 var(--f-ui); color: var(--ok); }
.chg-ask { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font: 500 var(--t-12)/1.4 var(--f-ui); }
.chg-tag { font: 500 var(--t-11)/1 var(--f-ui); color: var(--fg-3); border: 1px solid var(--line); border-radius: var(--r-4); padding: 3px 6px; }
`;

export function ChangeStyles() {
  return (
    <style href="aio-change" precedence="default">
      {css}
    </style>
  );
}

const vKey = (v: ChangeVerdict) => `change.verdict.${v}` as MessageKey;
const kKey = (k: ChangeKind) => `change.kind.${k}` as MessageKey;
const sKey = (s: ReviewStatus) => `change.status.${s}` as MessageKey;

function fmt(n: number | undefined): string {
  if (n === undefined) return '-';
  return Math.abs(n) >= 100 ? n.toFixed(0) : String(Math.round(n * 100) / 100);
}

/** One short line of what changed: sizes, counts, distances, how the dates were matched. */
function detailText(item: ChangeItem, t: ReturnType<typeof useT>): string {
  const parts: string[] = [];
  if (item.kind === 'issue') {
    if (item.size)
      parts.push(
        t('change.size', {
          from: fmt(item.size.from),
          to: fmt(item.size.to),
          unit: item.size.unit === 'm2' ? 'm²' : 'm',
        }),
      );
    if (item.severity && item.severity.from !== item.severity.to)
      parts.push(
        t('change.severity', { from: fmt(item.severity.from), to: fmt(item.severity.to) }),
      );
  } else if (item.kind === 'detection' && item.count) {
    parts.push(t('change.counts', { from: fmt(item.count.from), to: fmt(item.count.to) }));
  } else if (item.kind === 'region' && item.volume) {
    parts.push(`cut ${fmt(item.volume.cutM3)} m³, fill ${fmt(item.volume.fillM3)} m³`);
  }
  if (item.method) parts.push(t('change.method', { method: item.method }));
  return parts.join(' · ');
}

/**
 * The Find changes menu: one item per registered producer, greyed with what the dates lack when
 * it cannot run for them, said as a line under the label.
 */
export function producerItems(
  producers: readonly ChangeProducer[],
  ctx: ChangePairContext | null,
  run: (p: ChangeProducer) => void,
): MenuEntry[] {
  return producers.map((p) => {
    const ok = ctx ? p.available(ctx) : t('change.producerNoDates');
    const why = ok !== true ? t('change.producerMissing', { why: ok }) : null;
    return {
      id: p.id,
      label: p.menuLabel ?? p.label,
      testId: `change-producer-${p.id}`,
      // greyed with the reason on screen too (a muted line under the label), not only for a
      // screen reader: a cloud of a space with its own frame says so here
      ...(why !== null ? { disabledReason: why, note: why } : {}),
      onSelect: () => {
        run(p);
      },
    };
  });
}

export function ChangePanel({
  captures,
  defaultPair,
  context,
  actions,
  onLineUp,
  onRerun,
  itemTools,
  className,
}: ChangePanelProps) {
  const t = useT();
  const manifest = useStore(workspace, (w) => w.project?.manifest ?? null);
  const s = useChange((x) => x);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  // start on the dates Compare dates shows, else the first and last survey
  const first = captures[0]?.id;
  const last = captures.at(-1)?.id;
  const wantPair =
    defaultPair ?? (first && last && first !== last ? { from: first, to: last } : null);
  useEffect(() => {
    const cur = changeStore.getState().pair;
    const known = (id: string | undefined) => captures.some((c) => c.id === id);
    if (wantPair && (!cur || !known(cur.from) || !known(cur.to) || defaultPair))
      if (cur?.from !== wantPair.from || cur.to !== wantPair.to)
        changeStore.getState().setPair(wantPair);
    // only when the wanted pair changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantPair?.from, wantPair?.to]);

  const pairSets = useMemo(() => setsOfPair(s.sets, s.pair, s.area), [s.sets, s.pair, s.area]);
  const areas = useMemo(() => areasOfPair(s.sets, s.pair), [s.sets, s.pair]);
  const volumesWhy = useMemo(() => (s.area ? volumesNote(pairSets) : null), [s.area, pairSets]);
  // an area that had sets and lost them (a reload) falls back to the whole map; a fresh area
  // whose first run is still going has none yet and stays chosen
  const seenAreas = useRef({ key: '', ids: new Set<string>() });
  useEffect(() => {
    const key = s.pair ? `${s.pair.from}>${s.pair.to}` : '';
    if (seenAreas.current.key !== key) seenAreas.current = { key, ids: new Set() };
    for (const a of areas) seenAreas.current.ids.add(a.id);
    if (s.area && seenAreas.current.ids.has(s.area) && !areas.some((a) => a.id === s.area))
      changeStore.getState().setArea(null);
  }, [s.area, s.pair, areas]);
  // change regions linked across consecutive pairs (Wave 3 M2), on the capture index and stale
  // rule the site digest uses, so both read the same tracks
  const regions = useMemo(
    () =>
      manifest && Object.values(s.sets).some((x) => x.items.some((i) => i.kind === 'region'))
        ? regionTracks(
            Object.values(s.sets),
            captureIndex(manifest).captures.map((c) => ({ id: c.id, date: c.date })),
            (x) => changeSetStale(x, manifest),
          )
        : [],
    [s.sets, manifest],
  );
  const rows = useMemo(
    () => registerRows(pairSets, s.filter, s.sort),
    [pairSets, s.filter, s.sort],
  );
  const all = useMemo(() => registerRows(pairSets), [pairSets]);
  const stale = useMemo(
    () => (manifest ? pairSets.filter((x) => changeSetStale(x, manifest)) : []),
    [pairSets, manifest],
  );
  // volumes whose dates were never found to agree in height; an out of date set says so already
  const doubtful = pairSets.flatMap((x) => {
    const why = stale.includes(x) ? null : heightsDoubt(x);
    return why ? [{ set: x, why }] : [];
  });
  const counts = useMemo(() => verdictCounts(all), [all]);
  const open = all.filter((r) => r.status === 'open').length;
  const selectedRow = rows.find(
    (r) => r.setId === s.selected?.setId && r.item.id === s.selected.itemId,
  );
  // a newly picked item starts with its own note and no question open
  const rowKey = `${selectedRow?.setId ?? ''}/${selectedRow?.item.id ?? ''}/${selectedRow?.item.review?.note ?? ''}`;
  const [seenKey, setSeenKey] = useState(rowKey);
  if (seenKey !== rowKey) {
    setSeenKey(rowKey);
    setNote(selectedRow?.item.review?.note ?? '');
    setAsking(false);
  }

  // producers registered after mount (C2 to C4) show up
  const producers = useSyncExternalStore(subscribeChangeProducers, changeProducers);
  const more = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  if (captures.length < 2)
    return (
      <div className={`chg-panel ${className ?? ''}`} data-testid="change-panel">
        <ChangeStyles />
        <p className="chg-msg">{t('change.needTwo')}</p>
      </div>
    );

  // a run or an area takes the menu away; it does not come back by itself afterwards
  if (menuOpen && (s.run || s.area)) setMenuOpen(false);
  const pair = s.pair;
  // a kept refusal belongs to its pair and to its area (a scoped run keeps the area in its params)
  const refusedArea = (s.misaligned?.params?.scope as { id?: unknown } | undefined)?.id ?? null;
  const refused =
    pair &&
    s.misaligned?.from === pair.from &&
    s.misaligned.to === pair.to &&
    refusedArea === s.area
      ? s.misaligned
      : null;
  // the runs here are whole-map runs: their result is not what an area's view shows
  const areaRunWhy = s.area ? t('change.area.runWholeMap') : null;
  const ctx = pair ? context(pair) : null;
  const label = (id: string) => captures.find((c) => c.id === id)?.label ?? id;

  const act = async (fn: () => Promise<string | null>, ok?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const err = await fn();
      setNotice(err ? { ok: false, text: err } : ok ? { ok: true, text: ok } : null);
    } finally {
      setBusy(false);
    }
  };
  const review = (row: RegisterRow, status: ReviewStatus | null, extra: { note?: string } = {}) =>
    changeStore.getState().review(
      { setId: row.setId, itemId: row.item.id },
      status === null
        ? null
        : {
            ...row.item.review,
            status,
            by: actions.author(),
            at: new Date().toISOString(),
            ...extra,
          },
    );

  return (
    <div className={`chg-panel ${className ?? ''}`} data-testid="change-panel">
      <ChangeStyles />
      <div className="chg-h">
        <h2>{t('change.title')}</h2>
        <span className="sub" data-testid="change-summary">
          {t('change.count', { count: all.length })} · {t('change.open', { count: open })}
        </span>
        <span className="acts">
          {s.readOnly && (
            <span className="chg-tag" title={t('change.readOnlyTip')}>
              {t('change.readOnly')}
            </span>
          )}
        </span>
      </div>
      <div className="chg-bar">
        <label>
          {t('change.from')}
          <select
            className="chg-input"
            data-testid="change-from"
            value={pair?.from ?? ''}
            onChange={(e) => {
              const to = pair?.to ?? last ?? '';
              s.setPair({ from: e.target.value, to });
            }}
          >
            {captures.slice(0, -1).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('change.to')}
          <select
            className="chg-input"
            data-testid="change-to"
            value={pair?.to ?? ''}
            onChange={(e) => {
              s.setPair({ from: pair?.from ?? first ?? '', to: e.target.value });
            }}
          >
            {captures
              .filter(
                (c) =>
                  captures.findIndex((x) => x.id === c.id) >
                  captures.findIndex((x) => x.id === pair?.from),
              )
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
          </select>
        </label>
      </div>
      {!s.readOnly && (
        <div className="chg-bar">
          {s.run ? (
            <>
              {/* a run of another pair (the checks after a new date) is named as such */}
              <span className="sub" role="status" data-testid="change-running">
                {samePair(s.run.pair, pair)
                  ? t('change.running', { phase: s.run.phase })
                  : t('change.runningOther')}
              </span>
              <button type="button" className="chg-btn ghost" onClick={() => void s.cancel()}>
                {t('change.cancel')}
              </button>
            </>
          ) : (
            <span className="chg-split" role="group" aria-label={t('change.runShort')}>
              <button
                type="button"
                className="chg-btn primary"
                data-testid="change-run"
                title={areaRunWhy ?? t('change.run')}
                disabled={!pair || !!s.area}
                onClick={() => void s.compute()}
              >
                {t('change.runShort')}
              </button>
              <button
                ref={more}
                type="button"
                className="chg-btn primary chg-more"
                data-testid="change-run-more"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={t('change.runMore')}
                title={areaRunWhy ?? t('change.runMore')}
                disabled={!pair || !!s.area || producers.length === 0}
                onClick={() => {
                  setMenuOpen((o) => !o);
                }}
              >
                <Icon name="chev-d" size={12} />
              </button>
            </span>
          )}
          <Menu
            open={menuOpen}
            onClose={() => {
              setMenuOpen(false);
            }}
            opener={more}
            label={t('change.runMore')}
            testId="change-run-menu"
            items={producerItems(producers, ctx, (p) => {
              if (ctx) void act(() => runProducer(p, ctx));
            })}
          />
        </div>
      )}
      {(areas.length > 0 || s.area) && (
        <div className="chg-bar">
          <select
            className="chg-input"
            aria-label={t('change.area.picker')}
            data-testid="change-area"
            value={s.area ?? ''}
            onChange={(e) => {
              s.setArea(e.target.value || null);
            }}
          >
            <option value="">{t('change.area.wholeMap')}</option>
            {/* a chosen area with no sets yet (its first run is going, or failed) */}
            {s.area && !areas.some((a) => a.id === s.area) && (
              <option value={s.area}>{t('change.area.noSets')}</option>
            )}
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {volumesWhy && (
        <p className="chg-note" role="note" data-testid="change-area-volumes-missing">
          {t('change.area.volumesMissing', { why: volumesWhy })}
        </p>
      )}
      <div className="chg-bar">
        <select
          className="chg-input"
          aria-label={t('change.filter.kind')}
          data-testid="change-filter-kind"
          value={s.filter.kinds?.[0] ?? ''}
          onChange={(e) => {
            s.setFilter({ kinds: e.target.value ? [e.target.value as ChangeKind] : [] });
          }}
        >
          <option value="">
            {t('change.filter.kind')}: {t('change.filter.all')}
          </option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(kKey(k))}
            </option>
          ))}
        </select>
        <select
          className="chg-input"
          aria-label={t('change.filter.verdict')}
          data-testid="change-filter-verdict"
          value={s.filter.verdicts?.[0] ?? ''}
          onChange={(e) => {
            s.setFilter({ verdicts: e.target.value ? [e.target.value as ChangeVerdict] : [] });
          }}
        >
          <option value="">
            {t('change.filter.verdict')}: {t('change.filter.all')}
          </option>
          {(Object.keys(counts) as ChangeVerdict[]).map((v) => (
            <option key={v} value={v}>
              {t(vKey(v))}
            </option>
          ))}
        </select>
        <select
          className="chg-input"
          aria-label={t('change.filter.status')}
          value={s.filter.status?.[0] ?? ''}
          onChange={(e) => {
            s.setFilter({ status: e.target.value ? [e.target.value as ReviewStatus] : [] });
          }}
        >
          <option value="">
            {t('change.filter.status')}: {t('change.filter.all')}
          </option>
          {STATUSES.map((x) => (
            <option key={x} value={x}>
              {t(sKey(x))}
            </option>
          ))}
        </select>
        <select
          className="chg-input"
          aria-label={t('change.sort')}
          value={s.sort}
          onChange={(e) => {
            s.setSort(e.target.value as typeof s.sort);
          }}
        >
          {(['verdict', 'kind', 'score', 'label'] as const).map((x) => (
            <option key={x} value={x}>
              {t(`change.sort.${x}`)}
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={s.filter.hideUnchanged === true}
            onChange={(e) => {
              s.setFilter({ hideUnchanged: e.target.checked });
            }}
          />
          {t('change.filter.hideUnchanged')}
        </label>
        <input
          className="chg-input grow"
          type="search"
          aria-label={t('change.filter.search')}
          placeholder={t('change.filter.search')}
          value={s.filter.text ?? ''}
          onChange={(e) => {
            s.setFilter({ text: e.target.value });
          }}
        />
      </div>
      {all.length > 0 && (
        <div className="chg-chips" data-testid="change-counts">
          {(Object.entries(counts) as [ChangeVerdict, number][]).map(([v, n]) => (
            <span key={v} data-verdict={v}>
              <span className="chg-dot" style={{ background: VERDICT_COLOR[v] }} /> {n} {t(vKey(v))}
            </span>
          ))}
        </div>
      )}
      {s.error && (
        <p className="chg-err" role="alert">
          {s.error}
          {s.unsaved && !s.saving && s.projectId && (
            <button
              type="button"
              className="chg-btn ghost"
              onClick={() =>
                void act(async () => {
                  const token = s.captureSaveRevision(s.projectId ?? '');
                  if (!token.ok) return token.error;
                  const saved = await s.flushSaves(token.value);
                  return saved.ok ? null : saved.error;
                })
              }
            >
              {t('change.retrySave')}
            </button>
          )}
        </p>
      )}
      {refused && pair && (
        <div className="chg-bar" data-testid="chg-misaligned">
          <span className="chg-note">
            {t('change.misaligned', { distance: `${refused.shiftM.toFixed(2)} m` })}
          </span>
          {onLineUp && !s.readOnly && (
            <button
              type="button"
              className="chg-btn primary"
              data-testid="chg-lineup"
              onClick={() => {
                onLineUp(pair.from, pair.to);
              }}
            >
              {t('lineUp.action')}
            </button>
          )}
        </div>
      )}
      {stale.map((x) => (
        <div className="chg-bar" key={x.id} data-testid="chg-stale">
          <span className="chg-note">{t('change.stale')}</span>
          {onRerun && !s.readOnly && !s.run && (
            <button
              type="button"
              className="chg-btn"
              data-testid="chg-rerun"
              onClick={() => {
                void act(async () => (await onRerun(x.producer, x)) ?? null);
              }}
            >
              {t('change.rerun')}
            </button>
          )}
        </div>
      ))}
      {doubtful.map(({ set: x, why }) => (
        <div className="chg-bar" key={x.id} role="note" data-testid="chg-heights" data-why={why}>
          <span className="chg-note">{t(`change.heights.${why}`)}</span>
          {why === 'old' && onRerun && !s.readOnly && !s.run && (
            <button
              type="button"
              className="chg-btn"
              data-testid="chg-heights-rerun"
              onClick={() => {
                void act(async () => (await onRerun(x.producer, x)) ?? null);
              }}
            >
              {t('change.rerun')}
            </button>
          )}
        </div>
      ))}
      {notice && (
        <p className={notice.ok ? 'chg-ok' : 'chg-err'} role="status" data-testid="change-notice">
          {notice.text}
        </p>
      )}
      {s.problems.length > 0 && (
        <p className="chg-msg" title={s.problems.map((p) => `${p.name}: ${p.error}`).join('\n')}>
          {t('change.problems', { count: s.problems.length })}
        </p>
      )}
      {/* a listbox only while it holds options: an empty one with a note in it is not one */}
      <div
        className="chg-list"
        role={rows.length > 0 ? 'listbox' : undefined}
        aria-label={rows.length > 0 ? t('change.title') : undefined}
      >
        {all.length === 0 && <p className="chg-msg">{t('change.none')}</p>}
        {all.length > 0 && rows.length === 0 && <p className="chg-msg">{t('change.noMatch')}</p>}
        {rows.map((row) => {
          const on = row === selectedRow;
          const { item } = row;
          const text = detailText(item, t);
          const ai = item.kind === 'region' ? item.aiLabel : undefined;
          const prior = item.kind === 'region' ? item.previousEvidence : undefined;
          const previousDiscussionId =
            item.kind === 'region'
              ? (item.previousDiscussionId ??
                (prior?.item.id !== item.id ? prior?.item.id : undefined))
              : undefined;
          const fromIssue = item.kind === 'issue' ? actions.issueCode(item.from) : null;
          const toIssue = item.kind === 'issue' ? actions.issueCode(item.to) : null;
          const codes =
            fromIssue || toIssue
              ? `${fromIssue?.code ?? '-'} (${label(pairSets.find((x) => x.id === row.setId)?.from ?? '')}) → ${toIssue?.code ?? '-'}`
              : '';
          return (
            <div key={`${row.setId}/${item.id}`}>
              <div
                className="chg-row"
                role="option"
                tabIndex={0}
                aria-selected={on}
                data-testid="change-row"
                data-id={item.id}
                data-kind={item.kind}
                data-verdict={item.verdict}
                data-status={row.status}
                onClick={() => {
                  s.select(on ? null : { setId: row.setId, itemId: item.id });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    s.select(on ? null : { setId: row.setId, itemId: item.id });
                  }
                }}
              >
                <span className="chg-dot" style={{ background: VERDICT_COLOR[item.verdict] }} />
                <span className="v">{t(vKey(item.verdict))}</span>
                <span className="l" title={item.label ?? item.id}>
                  {item.label ?? item.id}
                </span>
                <span className="st">{t(sKey(row.status))}</span>
                {(text || codes || ai) && (
                  <span className="m">
                    {[codes, text].filter(Boolean).join(' · ')}
                    {ai && (
                      <span data-testid="change-ai-label" data-kind={ai.kind}>
                        {codes || text ? ' · ' : ''}
                        {t('change.aiLabel.chip', {
                          kind: t(`change.aiLabel.kind.${ai.kind}` as MessageKey),
                        })}
                      </span>
                    )}
                  </span>
                )}
              </div>
              {on && (
                <div className="chg-detail" data-testid="change-detail">
                  {item.verdict === 'not-seen' && (
                    <p className="chg-note">{t('change.notSeenTip')}</p>
                  )}
                  {item.review?.note && <p className="chg-note">{item.review.note}</p>}
                  {previousDiscussionId && previousDiscussionId !== item.id && (
                    <details data-testid="change-previous-discussion">
                      <summary>{t('change.previousDiscussion')}</summary>
                      <CommentThread
                        key={`${row.setId}/${previousDiscussionId}`}
                        target={{ kind: 'change-item', id: previousDiscussionId, in: row.setId }}
                        readOnly
                      />
                    </details>
                  )}
                  {prior && (
                    <div data-testid="change-previous-evidence">
                      {row.status === 'open' && (
                        <p className="chg-note">{t(`change.previousEvidence.${prior.reason}`)}</p>
                      )}
                      <details>
                        <summary>{t('change.previousEvidence.title')}</summary>
                        {prior.item.review && (
                          <p className="chg-note">
                            {t(sKey(prior.item.review.status))} · {prior.item.review.by} ·{' '}
                            {prior.item.review.at}
                          </p>
                        )}
                        {prior.item.review?.note && (
                          <p className="chg-note">{prior.item.review.note}</p>
                        )}
                        {prior.item.aiLabel && (
                          <p className="chg-note">
                            {t(`change.aiLabel.kind.${prior.item.aiLabel.kind}` as MessageKey)}
                            {prior.item.aiLabel.what ? `: ${prior.item.aiLabel.what}` : ''}
                          </p>
                        )}
                        {prior.item.review?.issueId && (
                          <button
                            type="button"
                            className="chg-btn ghost"
                            data-testid="change-previous-issue"
                            onClick={() => {
                              const id = prior.item.review?.issueId;
                              if (id) actions.openIssue(id);
                            }}
                          >
                            {t('change.previousEvidence.issue')}
                          </button>
                        )}
                      </details>
                    </div>
                  )}
                  {item.kind === 'region' && (
                    <TrackHistory
                      track={trackOf(regions, `${row.setId}/${item.id}`)}
                      current={`${row.setId}/${item.id}`}
                      dateLabel={label}
                      testId="change-track"
                    />
                  )}
                  {!s.readOnly && (
                    <div className="acts">
                      {row.status !== 'confirmed' && item.verdict !== 'resolved' && (
                        <button
                          type="button"
                          className="chg-btn"
                          data-testid="change-confirm"
                          title={t('change.confirmTip')}
                          disabled={busy}
                          onClick={() => void act(() => actions.confirm(row))}
                        >
                          {t('change.confirm')}
                        </button>
                      )}
                      {item.kind === 'issue' &&
                        item.verdict === 'resolved' &&
                        row.status !== 'confirmed' &&
                        (asking ? (
                          <span className="chg-ask">
                            {t('change.closeResolvedAsk', {
                              code: fromIssue?.code ?? item.id,
                              date: label(pairSets.find((x) => x.id === row.setId)?.to ?? ''),
                            })}
                            <button
                              type="button"
                              className="chg-btn primary"
                              data-testid="change-close-yes"
                              disabled={busy}
                              onClick={() => void act(() => actions.closeResolved(row))}
                            >
                              {t('change.closeResolvedYes')}
                            </button>
                            <button
                              type="button"
                              className="chg-btn ghost"
                              onClick={() => {
                                setAsking(false);
                              }}
                            >
                              {t('change.cancel')}
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="chg-btn"
                            data-testid="change-close-resolved"
                            title={t('change.closeResolvedTip')}
                            onClick={() => {
                              setAsking(true);
                            }}
                          >
                            {t('change.closeResolved')}
                          </button>
                        ))}
                      {actions.canMakeIssue(item) && (
                        <button
                          type="button"
                          className="chg-btn"
                          data-testid="change-make-issue"
                          title={t('change.makeIssueTip')}
                          disabled={busy}
                          onClick={() => void act(() => actions.makeIssue(row))}
                        >
                          {t('change.makeIssue')}
                        </button>
                      )}
                      {row.status === 'open' ? (
                        <button
                          type="button"
                          className="chg-btn ghost"
                          data-testid="change-dismiss"
                          disabled={busy}
                          onClick={() =>
                            void act(async () =>
                              (await review(row, 'dismissed'))
                                ? null
                                : changeStore.getState().error,
                            )
                          }
                        >
                          {t('change.dismiss')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="chg-btn ghost"
                          data-testid="change-reopen"
                          disabled={busy}
                          onClick={() =>
                            void act(async () =>
                              (await review(row, null)) ? null : changeStore.getState().error,
                            )
                          }
                        >
                          {t('change.reopen')}
                        </button>
                      )}
                      {(item.review?.issueId ??
                        (item.kind === 'issue' ? (item.to ?? item.from) : undefined)) && (
                        <button
                          type="button"
                          className="chg-btn ghost"
                          data-testid="change-open-issue"
                          onClick={() => {
                            const id =
                              item.review?.issueId ??
                              (item.kind === 'issue' ? (item.to ?? item.from) : undefined);
                            if (id) actions.openIssue(id);
                          }}
                        >
                          {t('change.openIssue')}
                        </button>
                      )}
                      {itemTools?.(row)}
                    </div>
                  )}
                  {!s.readOnly && (
                    <>
                      <textarea
                        className="chg-input"
                        aria-label={t('change.note')}
                        placeholder={t('change.notePlaceholder')}
                        value={note}
                        onChange={(e) => {
                          setNote(e.target.value);
                        }}
                      />
                      <div className="acts">
                        <button
                          type="button"
                          className="chg-btn ghost"
                          disabled={busy || note === (item.review?.note ?? '')}
                          onClick={() =>
                            void act(async () =>
                              (await review(row, row.status, note ? { note } : {}))
                                ? null
                                : changeStore.getState().error,
                            )
                          }
                        >
                          {t('change.saveNote')}
                        </button>
                      </div>
                    </>
                  )}
                  <ChangeCollab setId={row.setId} itemId={item.id} readOnly={s.readOnly} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
