/**
 * The pile panel's Overview (spec section 3): the figure's status and how it was worked out, its
 * fill, cut and net, and a More disclosure with the heat map controls and the calculators (swell,
 * tonnes, weighed tonnage). Nothing else from the volume card shows by default.
 */
import { formatQuantity } from '@aio/geo';
import { baseLevelM } from '@aio/project/export';
import { sideOptions } from '@aio/survey';
import { useT } from '@aio/ui';
import { useMemo, type ReactElement } from 'react';
import { Calculators } from '../Calculators';
import { baseName } from '../card/baseNames';
import { HeatControls } from '../Comparison';
import { useCompare } from '../compareStore';
import { HeightsWarning } from '../heightsNote';
import type { PileData } from './PilePanel';

export function PileOverview({ data }: { data: PileData }): ReactElement {
  const t = useT();
  const { m, settings, units, locale, stored, line } = data;
  const computed = useCompare((s) => s.computed[m.id]);
  const surfaces = useCompare((s) => s.surfaces);
  const captures = useCompare((s) => s.captures);
  const designs = useCompare((s) => s.designs);
  const capture = m.scope.kind === 'survey' ? m.scope.capture : undefined;
  const options = useMemo(
    () =>
      sideOptions({ surfaces, captures, designs, ...(capture !== undefined ? { capture } : {}) }),
    [surfaces, captures, designs, capture],
  );
  // the base by the picker's name, from the item itself (never the result's stored label)
  const item = stored ? m.items.find((it) => it.id === stored.item) : undefined;
  const v = (x: number) => formatQuantity(x, 'volume', units, settings.precision, locale);
  const d = (x: number) => formatQuantity(x, 'distance', units, settings.precision, locale);
  // a base that is one level (Fixed level, Lowest point, Average edge level) reads with the level
  // the figure was computed on, beside its name
  const baseWords = (): string[] => {
    if (!item || !stored) return [];
    const name = baseName(item.from, options, t);
    const z = baseLevelM(item.from, stored.fromLabel);
    return [z === null ? name : t('pile.baseAtLevel', { base: name, level: d(z) })];
  };
  // a figure carried from an earlier version has no method of its own (its status line says
  // "From an earlier version" with the kit's base)
  const method =
    stored && stored.carried === undefined
      ? [
          ...baseWords(),
          ...(stored.usedDeadband ? [`${t('vol.ignoreSmaller')} ${d(stored.deadbandM)}`] : []),
          stored.cellM > 0 ? t('vol.gridCell', { cell: d(stored.cellM) }) : t('vol.highPrecision'),
        ].join(' · ')
      : null;
  const split = stored && stored.status !== 'refused' ? stored : null;
  // a saved figure without the check (a project that cannot be written) takes the run's
  const run = computed?.results.find((r) => r.item === stored?.item);
  const heights =
    split?.heights ?? (run?.fingerprint === split?.fingerprint ? run?.heights : undefined);
  return (
    <div className="pp-overview" data-testid="pile-overview">
      <p
        className="vd-status"
        data-tone={line.tone}
        data-testid="pile-overview-status"
        role="status"
      >
        <span className="vd-dot" aria-hidden="true" />
        {line.text}
      </p>
      {split && <HeightsWarning heights={heights} units={units} locale={locale} />}
      {method && <p className="pp-method">{method}</p>}
      {split && (
        <dl className="pp-split" data-testid="pile-split">
          <div data-key="fill">
            <dt className="pp-cap">{t('vol.detail.fill')}</dt>
            <dd>{v(split.fillM3)}</dd>
          </div>
          <div data-key="cut">
            <dt className="pp-cap">{t('vol.detail.cut')}</dt>
            <dd>{v(split.cutM3)}</dd>
          </div>
          <div data-key="net">
            <dt className="pp-cap">{t('vol.detail.net')}</dt>
            <dd>{v(split.netM3)}</dd>
          </div>
        </dl>
      )}
      <details className="pp-more" data-testid="pile-more">
        <summary>{t('pile.more')}</summary>
        <div className="pp-more-body">
          {m.items.length > 0 && <HeatControls m={m} computed={computed ?? null} />}
          <Calculators m={m} />
        </div>
      </details>
    </div>
  );
}
