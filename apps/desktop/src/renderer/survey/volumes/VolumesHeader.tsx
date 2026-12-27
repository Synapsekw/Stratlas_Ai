/**
 * The Volumes tab's header (volumetrics redesign, spec section 6, board 1): "Stockpile inventory",
 * the date in focus under it, Export on the right (every pile's volume over time as CSV), then
 * three tiles: Volume with the pile count, Tonnes by material, and the change since the previous
 * survey in m³ and %. The piles left out of the figures are named under them with why, so a figure
 * never shows without its status. So are figures of another date than the one in focus, and the
 * counted piles that lie over each other (their ground is in the total twice; the total stays).
 */
import { localeOf } from '@aio/geo';
import { volumeSeriesCsv } from '@aio/project/export';
import type { ComparisonResult, SurveyMeasurement } from '@aio/schema';
import {
  densityOn,
  effectiveUnits,
  oldOutlinesOn,
  outlineOn,
  overlappingPiles,
  pileMaterial,
  pileSeries,
} from '@aio/survey';
import { Button, formatDate, useT } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useMemo, useState, type ReactElement } from 'react';
import { saveMeasuredCsv } from '../../exports/measuredCsv';
import { notCountedList } from '../BulkTotals';
import { datedStale, useCompare } from '../compareStore';
import { fileBase } from '../exportHelpers';
import { heightsText } from '../heightsNote';
import { drawnPoints } from '../measureDates';
import { useMeasure } from '../measureStore';
import { useInventory } from '../useInventory';
import { captureDateOf, figuresElsewhere } from './surveyDates';
import { useTimelapseSurveys } from '../../workspace/dates/timelapse';
import { useTimeline } from '../../workspace/timeline';
import { reviewCell } from '../card/baseNames';
import { massParts, pctText, volumeParts } from '../pile/PileHeader';
import { minusSigned } from '../pile/pileView';
import type { InventoryModel } from './inventory';

export interface VolumesHeaderProps {
  /** The figures on the date in focus; null without a survey date. */
  model: InventoryModel | null;
  /** Every pile (Export writes them all). */
  piles: readonly SurveyMeasurement[];
}

export function VolumesHeader({ model, piles }: VolumesHeaderProps): ReactElement {
  const t = useT();
  const settings = useMeasure((s) => s.settings);
  const kitDensityOf = useMeasure((s) => s.kitDensity);
  const captures = useCompare((s) => s.captures);
  const [csvError, setCsvError] = useState<string | null>(null);
  // playing through the dates: the figures are the last survey passed's, never between surveys
  const playing = useTimelapseSurveys();
  const rows = useInventory(piles);
  const units = effectiveUnits(settings.units);
  const locale = settings.locale ?? localeOf(units.distance);
  const vol = (m3: number) => volumeParts(m3, units, settings.precision.volume, locale);

  const exportCsv = async () => {
    setCsvError(null);
    // the stored result stands for its own date, as on the cards and in the chart
    const stored = new Map<string, ComparisonResult | undefined>();
    const ms = piles.map((m) => {
      const over = pileSeries(m);
      stored.set(m.id, over.stored);
      return { ...m, series: over.series };
    });
    // each date at the density its material had then
    const dateOf = captureDateOf(captures);
    const density = (m: SurveyMeasurement, capture: string) => {
      const material = pileMaterial(m, settings.materials, kitDensityOf);
      return material ? densityOn(material, capture, dateOf) : null;
    };
    // the card's stale rule: the stored figure by the fingerprints, a dated one by the series
    const staleRow = (m: SurveyMeasurement, r: ComparisonResult) =>
      r.status === 'stale' || datedStale(m, r, r === stored.get(m.id));
    const data = volumeSeriesCsv(ms, captures, units, settings.precision, {
      densityOf: density,
      isStale: staleRow,
      review: reviewCell,
      noteOf: (r) => heightsText(r, units),
    });
    try {
      // named after what it holds ("Stockpile inventory (CSV)" is another file, on Exports)
      await saveMeasuredCsv(`${fileBase(t('vol.overTime'))}.csv`, data);
    } catch (e) {
      setCsvError(e instanceof Error ? e.message : String(e));
    }
  };

  const on = model?.on;
  const capture = captures.find((c) => c.id === on?.capture);
  const day = on ? formatDate(on.date) : '';
  // the date's own name when it has one ("drone survey"), after the date; never the date again
  const source =
    capture && !day.startsWith(capture.label) && !capture.label.startsWith(day)
      ? capture.label
      : null;

  // nothing counted on the date: no figure, never a zero (the status line says why)
  const volume = model && model.piles > 0 ? vol(model.volumeM3) : null;
  const tonnes = model?.tonnes != null ? massParts(model.tonnes, units, locale) : null;
  const change = model?.change ?? null;
  const changeParts = change ? vol(change.m3) : null;
  const sign = change && change.m3 < 0 ? 'loss' : change && change.m3 > 0 ? 'gain' : undefined;

  // the Next survey tile while playing: the change the next survey brings, by the inventory's
  // rule (since the nearest earlier date with counted piles, over the piles counted on both)
  const nextDay = playing?.next ?? null;
  const nextChange = nextDay
    ? (rows.find((r) => r.capture === nextDay.capture)?.change?.m3 ?? null)
    : null;
  const nextParts = nextChange !== null ? vol(nextChange) : null;
  const nextSign =
    nextChange !== null && nextChange < 0
      ? 'loss'
      : nextChange && nextChange > 0
        ? 'gain'
        : undefined;

  const names = new Map(piles.map((m) => [m.id, m.label]));
  const left = model?.notCounted ?? [];
  const partial = model?.partial ?? [];

  // the figures of another date than the one in focus say so (playing through the dates, the
  // line under the title already names the survey they are of)
  const manifest = useWorkspace((s) => s.project?.manifest ?? null);
  const focus = useTimeline((s) => s.focus);
  const elsewhere =
    model && model.piles > 0 && !playing
      ? figuresElsewhere(model.on.capture, focus, manifest?.captures ?? captures)
      : null;

  // the counted piles over each other on the date shown
  const overlaps = useMemo(() => {
    if (!model) return [];
    const counted = new Set(model.groups.flatMap((g) => g.piles.map((p) => p.id)));
    const { capture: shown } = model.on;
    return overlappingPiles(
      piles
        .filter((m) => counted.has(m.id))
        .map((m) => ({
          id: m.id,
          // where each is drawn: one filed under a survey date moves with that date's line-up
          ring: drawnPoints({ scope: m.scope, points: [...outlineOn(m, shown)] }, manifest).map(
            (q): [number, number] => [q[0], q[1]],
          ),
        })),
    );
  }, [model, piles, manifest]);
  // counted piles measured with another date's outline: a survey added after they were traced
  const old = useMemo(() => {
    if (!model) return [];
    const counted = new Set(model.groups.flatMap((g) => g.piles.map((p) => p.id)));
    return oldOutlinesOn(
      piles.filter((m) => counted.has(m.id)),
      model.on.capture,
    );
  }, [model, piles]);
  const dayOf = (id: string) => {
    const date = captures.find((c) => c.id === id)?.date;
    return date ? formatDate(date) : id;
  };
  const pairs = overlaps.map((o) =>
    t('vol.view.overlapPair', { a: names.get(o.a) ?? o.a, b: names.get(o.b) ?? o.b }),
  );

  return (
    <header className="vh-head" data-testid="volumes-header">
      <div className="vh-top">
        <div className="vh-titles">
          <h3 className="vh-cap">{t('volumes.title')}</h3>
          {on && (
            <p className="vh-date" data-testid="volumes-date">
              {playing ? (
                t('timelapse.lastPassed', { date: day })
              ) : source ? (
                <>
                  {day} <span className="vh-src">· {source}</span>
                </>
              ) : (
                day
              )}
            </p>
          )}
        </div>
        <Button
          icon="download"
          disabled={captures.length === 0 || piles.length === 0}
          data-testid="volumes-csv"
          onClick={() => {
            void exportCsv();
          }}
        >
          {t('volumes.export')}
        </Button>
      </div>
      {csvError && (
        <p className="notice warn small" role="alert">
          {csvError}
        </p>
      )}

      {model && (
        <dl className="vh-kpi" data-testid="volumes-kpi">
          <div className="vh-tile">
            <dt className="vh-tcap">{t('volumes.kpi.volume')}</dt>
            <dd>
              <b data-testid="volumes-kpi-volume">
                {volume ? (
                  <>
                    {volume.num} <small>{volume.unit}</small>
                  </>
                ) : (
                  '-'
                )}
              </b>
              <em>{t('volumes.piles', { count: model.piles })}</em>
            </dd>
          </div>
          <div className="vh-tile">
            <dt className="vh-tcap">{t('volumes.kpi.tonnes')}</dt>
            <dd>
              <b data-testid="volumes-kpi-tonnes">
                {tonnes ? (
                  <>
                    {tonnes.num} <small>{tonnes.unit}</small>
                  </>
                ) : (
                  '-'
                )}
              </b>
              <em>{t('volumes.byMaterial')}</em>
            </dd>
          </div>
          {nextDay ? (
            <div className="vh-tile" data-testid="volumes-kpi-next">
              <dt className="vh-tcap">{t('strip.next')}</dt>
              <dd data-sign={nextSign}>
                <b>
                  {nextChange !== null && nextParts ? minusSigned(nextParts.num, nextChange) : '-'}
                </b>
                <em>{[...(nextParts ? [nextParts.unit] : []), nextDay.short].join(' · ')}</em>
              </dd>
            </div>
          ) : (
            <div className="vh-tile">
              <dt className="vh-tcap">
                {model.previous
                  ? t('volumes.vs', { date: formatDate(model.previous.date, { year: false }) })
                  : t('vol.change')}
              </dt>
              <dd data-sign={sign}>
                <b data-testid="volumes-kpi-change">
                  {change && changeParts ? minusSigned(changeParts.num, change.m3) : '-'}
                </b>
                <em>
                  {change && changeParts
                    ? [
                        changeParts.unit,
                        ...(change.pct !== null ? [pctText(change.pct, locale)] : []),
                      ].join(' · ')
                    : model.previous
                      ? ''
                      : t('pile.first')}
                </em>
              </dd>
            </div>
          )}
        </dl>
      )}

      {(elsewhere !== null ||
        old.length > 0 ||
        pairs.length > 0 ||
        left.length > 0 ||
        partial.length > 0) && (
        <div className="vh-status" role="status" data-testid="volumes-status">
          {elsewhere && (
            <p data-testid="volumes-other-date">
              {t('vol.elsewhere.none', { figures: elsewhere.figures, focus: elsewhere.focus })}
            </p>
          )}
          {old.map((g) => (
            <p key={g.from} data-testid="volumes-old-outlines">
              {t('vol.view.oldOutlines', { count: g.piles.length, from: dayOf(g.from) })}
            </p>
          ))}
          {pairs.length > 0 && (
            <p data-testid="volumes-overlap">
              {pairs.length === 1
                ? t('vol.view.overlap', { pair: pairs[0] ?? '' })
                : t('vol.view.overlapMany', { pairs: pairs.join(', ') })}
            </p>
          )}
          {left.length > 0 && (
            <p>
              <b>{t('vol.view.notCountedOn', { count: left.length })}</b>:{' '}
              {notCountedList(left, names)}
            </p>
          )}
          {partial.length > 0 && (
            <p>
              {t('vol.view.partial', {
                names: partial.map((id) => names.get(id) ?? id).join(', '),
              })}
            </p>
          )}
        </div>
      )}
    </header>
  );
}
