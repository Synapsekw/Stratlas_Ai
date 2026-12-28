/**
 * The pile panel's History (spec section 3, board 3): "Volume and tonnes over time" with m³ | t |
 * Both, one bar per survey date with its value and the change in %, then the table (newest first:
 * date, volume, density, tonnes, change, "first" on the earliest; a kit figure the standard-base
 * figure replaced shows as "was" under its date), the density note and Add to report. Export CSV
 * sits in the head row beside the switch, in view when the tab opens (founder's test, Nov 2026).
 * A pile with no volume on any date says so in place of an empty chart and table, with the volume
 * card's own Recompute where that can run (for a figure carried from the kit, the card's
 * "Recompute with the standard base"), and why a Recompute could not start or failed, as the card
 * says it.
 */
import { formatNumber, fromSI, unitLabel } from '@aio/geo';
import { volumeSeriesCsv } from '@aio/project/export';
import type { ComparisonResult } from '@aio/schema';
import { densityOn, pileSeries, seriesDate, type TimeRow } from '@aio/survey';
import { Button, useT } from '@aio/ui';
import { useMemo, useState, type ReactElement } from 'react';
import { TimeChart, type TimeValueOf } from '../../charts/TimeChart';
import { addToReport } from '../../report/templateStore';
import { saveMeasuredCsv } from '../../exports/measuredCsv';
import { reviewCell } from '../card/baseNames';
import { recomputeVolume } from '../card/VolumeDetail';
import { recomputeStandard, useCompare } from '../compareStore';
import { fileBase } from '../exportHelpers';
import { HeightsOverTime, heightsText } from '../heightsNote';
import { carriedItem } from '../seriesRule';
import { massParts, volumeParts } from './PileHeader';
import type { PileData } from './PilePanel';
import { minusSigned, usePileView, wasFigure, type HistoryUnit } from './pileView';

const DENSITY_DECIMALS = 2;

export function PileHistory({ data }: { data: PileData }): ReactElement {
  const t = useT();
  const { m, settings, units, locale, readOnly, material, rows } = data;
  const unit = usePileView((s) => s.historyUnit);
  const setUnit = usePileView((s) => s.setHistoryUnit);
  const captures = useCompare((s) => s.captures);
  // Recompute as the volume card offers it: a project that can be written, with a prepared surface
  const haveSurfaces = useCompare((s) => s.surfaces.length > 0);
  const running = useCompare((s) => s.running[m.id] === true);
  /** No volume on any date: nothing to chart, list or export. */
  const none = rows.length === 0;
  // the card's rule: a figure carried from the kit is replaced by "Recompute with the standard
  // base" (kept as "was"), never by a plain Recompute
  const first = m.items[0];
  const carriedFirst = first !== undefined && carriedItem(m, first.id);
  // why the last Recompute could not start, the engine's own trouble, or why this pile's last run
  // failed: the reasons the volume card puts in its status line, in its order
  const [why, setWhy] = useState<string | null>(null);
  const engineError = useCompare((s) => s.error);
  const engineProblem = useCompare((s) => s.problems[m.id]);
  const problem = why ?? engineError ?? engineProblem ?? null;
  const [done, setDone] = useState<{ text: string; warn: boolean } | null>(null);
  const decimals = settings.precision.volume;
  const vol = (x: number) => volumeParts(x, units, decimals, locale).num;
  const mass = (x: number) => massParts(x, units, locale).num;
  const density = material?.densityTPerM3;
  // each date's density (`densityOn`: an edit from a later date leaves earlier dates alone)
  const densityAt = (capture: string) =>
    material ? (densityOn(material, capture, data.dateOf) ?? undefined) : undefined;
  const was = wasFigure(m);
  const firstWithValue = rows.find((r) => r.valueM3 !== null);
  const shownRows = [...rows].reverse();

  const tonnes: TimeValueOf = useMemo(
    () => ({
      // tonnes in the site's mass unit (the formatter's mass is SI kilograms)
      value: (r: TimeRow) =>
        r.tonnes === null ? null : fromSI(r.tonnes * 1000, 'mass', units.mass),
      format: (x: number) => formatNumber(x, 0, locale),
    }),
    [units.mass, locale],
  );
  const axisTitle = (label: string, u: string) => t('chart.axisTitle', { label, unit: u });
  const volumeChart = (
    <TimeChart
      data={{ kind: 'volume', rows }}
      bars
      yTitle={axisTitle(t('chart.volume'), unitLabel(units.volume))}
      units={units}
      precision={settings.precision}
      locale={locale}
      height={196}
      testId="pile-history-chart"
    />
  );
  const tonnesChart =
    density !== undefined ? (
      <TimeChart
        data={{ kind: 'volume', rows }}
        bars
        values={tonnes}
        yTitle={axisTitle(t('pile.tonnes'), unitLabel(units.mass))}
        units={units}
        precision={settings.precision}
        locale={locale}
        height={196}
        testId="pile-history-chart"
      />
    ) : (
      <p className="small faint">{t('pile.pickMaterial')}</p>
    );

  const exportCsv = async () => {
    setDone(null);
    const over = pileSeries(m);
    const staleOf = new Map(rows.map((r) => [r.capture, r.stale]));
    const csv = volumeSeriesCsv(
      [{ ...m, series: over.series }],
      captures,
      units,
      settings.precision,
      {
        review: reviewCell,
        noteOf: (r) => heightsText(r, units),
        densityOf: (_m, capture) => densityAt(capture) ?? null,
        isStale: (_m, r: ComparisonResult) =>
          r.status === 'stale' || staleOf.get(seriesDate(r)) === true,
      },
    );
    try {
      // the pile and what the file holds
      await saveMeasuredCsv(`${fileBase(`${m.label} ${t('vol.overTime')}`)}.csv`, csv);
    } catch (e) {
      setDone({ text: e instanceof Error ? e.message : String(e), warn: true });
    }
  };
  const report = () => {
    setDone(null);
    addToReport(m.id).then(
      (r) => {
        setDone({ text: t(r === 'added' ? 'report.added' : 'report.already'), warn: false });
      },
      (e: unknown) => {
        setDone({ text: e instanceof Error ? e.message : String(e), warn: true });
      },
    );
  };

  const recompute = () => {
    setWhy(recomputeVolume(m));
  };
  const recomputeWithStandard = () => {
    setWhy(null);
    void recomputeStandard(m.id).then(setWhy);
  };

  const units3: { id: HistoryUnit; label: string }[] = [
    { id: 'm3', label: unitLabel(units.volume) },
    { id: 't', label: unitLabel(units.mass) },
    { id: 'both', label: t('pile.history.both') },
  ];

  return (
    <div className="pp-history" data-testid="pile-history">
      <div className="pp-row pp-history-head" data-pile-lead="">
        <h3 className="pp-sub" data-testid="pile-history-title">
          {t('pile.history.title')}
        </h3>
        {/* the switch and Export CSV as one group: they keep the row's first line together */}
        <div className="pp-history-tools">
          <div
            className="seg"
            role="group"
            aria-label={t('pile.history.title')}
            data-testid="pile-history-unit"
          >
            {units3.map((u) => (
              <button
                key={u.id}
                type="button"
                aria-pressed={unit === u.id}
                onClick={() => {
                  setUnit(u.id);
                }}
              >
                {u.label}
              </button>
            ))}
          </div>
          <Button
            icon="download"
            data-testid="pile-history-csv"
            disabled={none}
            onClick={() => {
              void exportCsv();
            }}
          >
            {`${t('chart.export')} ${t('chart.csv')}`}
          </Button>
        </div>
      </div>

      {none && (
        <div className="pp-row">
          <p className="pp-note" role="status" data-testid="pile-history-none">
            {t('pile.history.none')}
          </p>
          {!readOnly &&
            haveSurfaces &&
            (carriedFirst ? (
              <Button
                variant="quiet"
                icon="refresh"
                busy={running}
                data-testid="pile-history-recompute-standard"
                onClick={recomputeWithStandard}
              >
                {t('mcard.recomputeStandard')}
              </Button>
            ) : (
              <Button
                variant="quiet"
                icon="refresh"
                busy={running}
                data-testid="pile-history-recompute"
                onClick={recompute}
              >
                {t('vol.card.recompute')}
              </Button>
            ))}
        </div>
      )}
      {problem !== null && (
        <p className="notice warn small" role="alert" data-testid="pile-history-problem">
          {problem}
        </p>
      )}
      {!none && unit !== 't' && volumeChart}
      {!none && unit !== 'm3' && tonnesChart}
      {!none && (
        <table className="pp-table" data-testid="pile-history-table">
          <caption className="sr-only">{t('pile.history.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('chart.date')}</th>
              <th scope="col">{`${t('chart.volume')} ${unitLabel(units.volume)}`}</th>
              <th scope="col">{t('pile.density')}</th>
              <th scope="col">{t('pile.tonnes')}</th>
              <th scope="col">{t('vol.change')}</th>
            </tr>
          </thead>
          <tbody>
            {shownRows.map((r) => (
              <tr
                key={r.capture}
                data-capture={r.capture}
                data-latest={r.latest ? '' : undefined}
                data-stale={r.stale ? '' : undefined}
                aria-current={r.latest ? 'date' : undefined}
              >
                <th scope="row">{r.label}</th>
                <td>
                  {r.valueM3 !== null ? vol(r.valueM3) : t('mcard.notMeasured')}
                  {was?.capture === r.capture && (
                    <span className="pp-was" data-testid="pile-history-was">
                      {t('pile.history.was', { value: vol(was.netM3) })}
                    </span>
                  )}
                </td>
                <td>
                  {densityAt(r.capture) !== undefined && r.valueM3 !== null
                    ? formatNumber(densityAt(r.capture) ?? 0, DENSITY_DECIMALS, locale)
                    : ''}
                </td>
                <td>{r.tonnes !== null ? mass(r.tonnes) : ''}</td>
                <td data-sign={r.changeM3 === null ? undefined : r.changeM3 < 0 ? 'loss' : 'gain'}>
                  {r === firstWithValue
                    ? t('pile.history.first')
                    : r.changeM3 !== null
                      ? minusSigned(vol(r.changeM3), r.changeM3)
                      : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <HeightsOverTime rows={rows} dateOf={(r) => r.label} />

      {material && firstWithValue && densityAt(firstWithValue.capture) !== undefined && (
        <p className="pp-note" data-testid="pile-history-note">
          {t('pile.history.note', {
            density: formatNumber(densityAt(firstWithValue.capture) ?? 0, DENSITY_DECIMALS, locale),
            material: material.name,
            date: firstWithValue.label,
          })}
        </p>
      )}

      <div className="pp-actions">
        <Button variant="primary" icon="report" data-testid="pile-history-report" onClick={report}>
          {t('chart.addToReport')}
        </Button>
      </div>
      {done && (
        <p
          className={done.warn ? 'notice warn small' : 'small faint'}
          role={done.warn ? 'alert' : 'status'}
          data-testid="pile-history-done"
        >
          {done.text}
        </p>
      )}
    </div>
  );
}
