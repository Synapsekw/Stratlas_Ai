/**
 * The pile panel (volumetrics redesign, spec section 3, boards 2 and 3): what opens in Selection
 * when a pile is picked, from every route (founder, 18 Nov 2026). "Pile 2 of 19" on top, with
 * "Back to inventory" when the pile was opened from Project > Volumes, the pile's name, material
 * and density, three figures (volume, tonnes, the change since the date before), its footprint,
 * height and base, the status of a figure that is not current, then Overview, Profile and History.
 *
 * Every figure is the volume card's own (`pileSeries` and `volumeRows`, the inventory's rule), so
 * the panel, the cards, the inventory and the CSV never differ; nothing is estimated between dates.
 */
import { useAnnotateReadOnly } from '@aio/annotate';
import { localeOf, type NumberLocale } from '@aio/geo';
import type {
  ComparisonResult,
  SiteMaterial,
  SurveyMeasurement,
  SurveySettings,
  SurveyUnits,
} from '@aio/schema';
import {
  effectiveUnits,
  inventoryPiles,
  pileMaterial,
  pileSeries,
  volumeRows,
  type CaptureDateOf,
  type TimeRow,
} from '@aio/survey';
import { Tabs, useT } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { useStore } from 'zustand';
import { volumeStatusLine, type StatusLine } from '../card/VolumeDetail';
import { useSurveyDates } from '../card/slots';
import { isStale, seriesStale, useCompare } from '../compareStore';
import { drawnPoints } from '../measureDates';
import { measureStore, select, stopEditing, useMeasure } from '../measureStore';
import { escapeStage } from '../stageEscape';
import { useSeriesRun } from '../volumes/seriesRun';
import {
  captureDateOf,
  datedCaptures,
  figuresElsewhere,
  weighRows,
  type FiguresElsewhere,
} from '../volumes/surveyDates';
import { pickInVolumesView } from '../volumesPick';
import { useTimeline } from '../../workspace/timeline';
import { PileHeader } from './PileHeader';
import { PileHistory } from './PileHistory';
import { PileOverview } from './PileOverview';
import { askPileFly } from './pileFly';
import { backToInventory, forgetPileOrigin, openedFromInventory, pileOrigin } from './pileOrigin';
import { PileProfile } from './PileProfile';
import { pileFigures, pileView, usePileView, type PileFigures, type PileTab } from './pileView';
import './pile.css';

/** What every part of the panel reads about the pile, worked out once. */
export interface PileData {
  m: SurveyMeasurement;
  settings: SurveySettings;
  units: SurveyUnits;
  locale: NumberLocale;
  readOnly: boolean;
  material: SiteMaterial | null;
  /** One row per survey date, oldest first (`volumeRows`). */
  rows: TimeRow[];
  figures: PileFigures;
  /** The figures are another date's than the one in focus, and what that one has. */
  elsewhere: (FiguresElsewhere & { has: 'none' | 'stale' | 'figure' }) | null;
  /** The first comparison's stored figure. */
  stored: ComparisonResult | undefined;
  /** Its one status line (the volume card's). */
  line: StatusLine;
  /** The project's survey dates (`densityOn` reads a material's density on each). */
  dateOf: CaptureDateOf;
  /** The dated survey a density edit applies from: the date in focus, else the figure's. */
  densityFrom: string | null;
  /** The earliest dated survey (`withDensityFrom` keeps an earlier density from it). */
  earliest: string | null;
}

/** The pile's figures, as the volume card and the inventory work them out. */
function usePileData(m: SurveyMeasurement | null): PileData | null {
  const settings = useMeasure((s) => s.settings);
  const kit = useMeasure((s) => s.kitDensity);
  const fileReadOnly = useMeasure((s) => s.readOnly);
  const lookOnly = useAnnotateReadOnly();
  const captures = useCompare((s) => s.captures);
  const current = useCompare((s) => s.current);
  const running = useCompare((s) => (m ? s.running[m.id] === true : false));
  const manifestCaptures = useWorkspace((s) => s.project?.manifest.captures);
  const focus = useTimeline((s) => s.focus);
  return useMemo(() => {
    if (!m) return null;
    const units = effectiveUnits(settings.units, m.units);
    const locale = settings.locale ?? localeOf(units.distance);
    const material = pileMaterial(m, settings.materials, kit);
    const first = m.items[0];
    const over = pileSeries(m, first?.id);
    const storedRow = over.stored;
    const storedStale =
      storedRow !== undefined &&
      (storedRow.status === 'stale' || isStale({ current }, m, storedRow));
    const surveys = manifestCaptures ?? [];
    const dateOf = captureDateOf(surveys);
    const dated = datedCaptures(surveys);
    // each date's tonnes at the material's density on that date (`densityOn`)
    const rows = first
      ? weighRows(
          volumeRows(over.series, captures, {
            isStale: (r) => (r === storedRow ? storedStale : seriesStale(m, r)),
          }),
          material,
          dateOf,
        )
      : [];
    const figures = pileFigures(rows);
    // the figures stay the latest ones; on another date in focus the head says so
    const other = figuresElsewhere(figures.current?.capture ?? null, focus, surveys);
    const there = rows.find((r) => r.capture === other?.capture);
    const has: 'none' | 'stale' | 'figure' =
      there?.valueM3 == null || there.status === 'refused'
        ? 'none'
        : there.stale || there.status === 'stale'
          ? 'stale'
          : 'figure';
    const stored = first ? m.results.find((r) => r.item === first.id) : undefined;
    const carriedSeries = (m.series ?? []).some((r) => r.carried !== undefined);
    const line = volumeStatusLine(stored, {
      computing: running,
      live: false,
      stale: storedStale,
      absent: !stored && carriedSeries,
    });
    return {
      m,
      settings,
      units,
      locale,
      readOnly: fileReadOnly || lookOnly,
      material,
      rows,
      figures,
      elsewhere: other && { ...other, has },
      stored,
      line,
      dateOf,
      // only a dated survey: an undated one cannot order a density history
      densityFrom:
        [focus, figures.current?.capture, dated.at(-1)?.id].find(
          (c): c is string => c != null && dateOf(c) !== null,
        ) ?? null,
      earliest: dated[0]?.id ?? null,
    };
  }, [
    m,
    settings,
    kit,
    fileReadOnly,
    lookOnly,
    captures,
    current,
    running,
    manifestCaptures,
    focus,
  ]);
}

/**
 * Open a pile from the panel (its arrows): the view's own pick (the Measure tab does not follow
 * it), and the camera frames it.
 */
function openHere(id: string): void {
  pickInVolumesView(id);
  select([id], id);
  askPileFly(id);
}

/** Close the pile (Esc): it is no longer selected. */
function close(): void {
  select([], null);
}

export function PilePanel({
  id,
  order,
}: {
  id: string;
  order?: readonly string[];
}): ReactElement | null {
  const t = useT();
  const prefix = `pile-${useId().replace(/[^\w-]/g, '')}`;
  const m = useMeasure((s) => s.file.measurements.find((x) => x.id === id) ?? null);
  const file = useMeasure((s) => s.file);
  // opened from the inventory (Project > Volumes): its order for the arrows
  const fromInventory = useStore(pileOrigin, (s) => s.id === id);
  const listed = useStore(pileOrigin, (s) => (s.id === id ? s.order : null));
  // the inventory's order: the view's (its folder) when it says, else every pile
  const ids = useMemo(
    () => order ?? listed ?? inventoryPiles(file.measurements).map((x) => x.id),
    [order, listed, file],
  );
  // closed any other way (Esc, a click on empty ground, something else picked): the note of the
  // inventory's order goes with it. A step with the arrows has moved the note on already, and a change of tab
  // leaves the pile open.
  useEffect(
    () => () => {
      if (pileOrigin.getState().id === id && measureStore.getState().focus !== id)
        forgetPileOrigin();
    },
    [id],
  );
  const editing = useMeasure((s) => s.editing !== null && s.focus === id);
  const tab = usePileView((s) => s.tab);
  const setTab = usePileView((s) => s.setTab);
  // A tab just picked shows its first row (Profile's actions, History's switch and Export CSV,
  // marked `data-pile-lead`): the panel's head is tall enough to leave that row at the fold in a
  // small window, so the panel moves by the least that brings it into view. Only on a pick: a
  // pile opened on the tab it was left on stays where the person scrolled it.
  const body = useRef<HTMLDivElement>(null);
  const tabShown = useRef(tab);
  useEffect(() => {
    if (tabShown.current === tab) return;
    tabShown.current = tab;
    const lead = body.current?.querySelector<HTMLElement>('[data-pile-lead]');
    // absent where nothing is laid out (the unit tests' DOM)
    if (lead && typeof lead.scrollIntoView === 'function')
      lead.scrollIntoView({ block: 'nearest' });
  }, [tab]);
  // the panel takes over the scroll box of the list it was opened from: it opens at its own top, not
  // as far down as the list was scrolled. A step with the arrows keeps the panel and its place.
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const box = panel.current?.closest('.wb-panel-scroll');
    if (box) box.scrollTop = 0;
  }, []);
  // the pile's figures on the other dates follow its edits with the panel alone on screen too
  useSeriesRun(useMemo(() => (m ? [m] : []), [m]));
  const data = usePileData(m);
  const dates = useSurveyDates();
  // a line moved or turned for the pile is fitted again once its outline is edited
  const manifest = useWorkspace((s) => s.project?.manifest ?? null);
  const pts = useMemo(() => (m ? drawnPoints(m, manifest) : null), [m, manifest]);
  useEffect(() => {
    if (pts) pileView.getState().fitAxisTo(id, JSON.stringify(pts), pts);
  }, [id, pts]);
  if (!data || !pts) return null;

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // the stage's order: a pinned point first, then the pile
    if (
      escapeStage(() => {
        close();
        return true;
      })
    )
      e.preventDefault();
  };
  const tabs: { id: PileTab; label: string; testId: string }[] = [
    { id: 'overview', label: t('pile.tab.overview'), testId: 'pile-tab-overview' },
    { id: 'profile', label: t('pile.tab.profile'), testId: 'pile-tab-profile' },
    { id: 'history', label: t('pile.tab.history'), testId: 'pile-tab-history' },
  ];
  return (
    <section
      ref={panel}
      className="pp"
      data-testid="pile-panel"
      data-id={data.m.id}
      aria-label={data.m.label}
      onKeyDown={onKey}
    >
      <PileHeader
        data={data}
        points={pts}
        order={ids}
        dates={dates}
        onOpen={(next) => {
          // stepping from a pile the inventory opened stays a visit from the inventory
          if (fromInventory) openedFromInventory(next, listed);
          openHere(next);
        }}
        onBack={backToInventory}
      />
      {editing && (
        <div className="pp-editing" role="status" data-testid="pile-editing">
          <p>{t('pile.edit.note')}</p>
          <button
            type="button"
            className="btn sm"
            data-testid="pile-edit-done"
            onClick={() => {
              stopEditing();
            }}
          >
            {t('pile.edit.done')}
          </button>
        </div>
      )}
      <Tabs items={tabs} value={tab} onChange={setTab} label={data.m.label} idPrefix={prefix} />
      <div
        ref={body}
        className="pp-body"
        role="tabpanel"
        id={`${prefix}-panel-${tab}`}
        aria-labelledby={`${prefix}-tab-${tab}`}
      >
        {tab === 'overview' && <PileOverview data={data} />}
        {tab === 'profile' && <PileProfile key={data.m.id} m={data.m} />}
        {tab === 'history' && <PileHistory data={data} />}
      </div>
    </section>
  );
}
