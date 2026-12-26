/**
 * The piles the app moved from the old stockpile kit's calculation to its own (Volumetrics
 * Phase 2, option A): one line on the Volumes tab until a person accepts them. Review opens the
 * list, in place: each pile's old and new figure on each survey date with the difference, when it
 * moved, and the base and grid of both. Accept takes one pile, Accept all every pile with a new
 * figure. A read-only project shows the list and offers no Accept.
 */
import { useAnnotateReadOnly } from '@aio/annotate';
import { formatNumber, formatQuantity, localeOf } from '@aio/geo';
import type { ComparisonResult, SurveyMeasurement } from '@aio/schema';
import { effectiveUnits, methodReviewOf, type MethodReviewView } from '@aio/survey';
import { Button, formatDate, useT } from '@aio/ui';
import { useId, useState, type ReactElement } from 'react';
import { baseName, kitBaseName } from '../card/baseNames';
import { useCompare } from '../compareStore';
import { useMeasure } from '../measureStore';
import { acceptMethod, canAcceptMethod, newFigure } from '../methodAccept';
import { volumeParts } from '../pile/PileHeader';
import { minusSigned } from '../pile/pileView';

export interface MethodReviewProps {
  piles: readonly SurveyMeasurement[];
  onPile: (id: string) => void;
}

export function MethodReview({ piles, onPile }: MethodReviewProps): ReactElement | null {
  const t = useT();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const fileReadOnly = useMeasure((s) => s.readOnly);
  const lookOnly = useAnnotateReadOnly();
  const settings = useMeasure((s) => s.settings);
  const captures = useCompare((s) => s.captures);
  // which figures are current: the list follows the runs as they come in
  useCompare((s) => s.current);
  useCompare((s) => s.seriesCurrent);
  const readOnly = fileReadOnly || lookOnly;
  const waiting = piles.flatMap((m) => {
    const review = methodReviewOf(m);
    return review?.pending ? [{ m, review }] : [];
  });
  if (waiting.length === 0) return null;

  const units = effectiveUnits(settings.units);
  const locale = settings.locale ?? localeOf(units.distance);
  const vol = (m3: number) => volumeParts(m3, units, settings.precision.volume, locale).num;
  const unit = volumeParts(0, units, 0, locale).unit;
  const ready = waiting.filter((x) => canAcceptMethod(x.m)).map((x) => x.m);
  const order = new Map(captures.map((c, k) => [c.id, k]));
  const dateOf = (capture: string) => captures.find((c) => c.id === capture)?.date;

  const method = (base: string, cellM: number) =>
    cellM > 0
      ? t('vol.method.grid', {
          base,
          cell: formatQuantity(cellM, 'distance', units, settings.precision, locale),
        })
      : t('vol.method.exact', { base });
  const oldMethod = (r: MethodReviewView['rows'][number]) =>
    method(kitBaseName(r.oldBase, t), r.oldCellM);
  const newMethod = (m: SurveyMeasurement, r: ComparisonResult) => {
    const from = m.items[0]?.from;
    return method(from ? baseName(from, [], t, () => r.fromLabel) : r.fromLabel, r.cellM);
  };

  return (
    <section className="vm" data-testid="volumes-method">
      <div className="vm-head">
        <p>{t('vol.method.notice', { count: waiting.length })}</p>
        <Button
          variant="quiet"
          aria-expanded={open}
          aria-controls={listId}
          data-testid="volumes-method-review"
          onClick={() => {
            setOpen(!open);
          }}
        >
          {t(open ? 'vol.method.hide' : 'vol.method.review')}
        </Button>
      </div>
      {open && (
        <div id={listId} className="vm-list">
          <p className="vm-why">{t('vol.method.why')}</p>
          {waiting.map(({ m, review }) => {
            const rows = [...review.rows].sort(
              (a, b) => (order.get(b.capture) ?? -1) - (order.get(a.capture) ?? -1),
            );
            const olds = [...new Set(rows.map(oldMethod))].join('; ');
            const news = [...new Set(rows.flatMap((r) => (r.now ? [newMethod(m, r.now)] : [])))];
            const can = canAcceptMethod(m);
            return (
              <article key={m.id} className="vm-pile" data-testid="volumes-method-pile">
                <div className="vm-head">
                  <button
                    type="button"
                    className="vm-name"
                    onClick={() => {
                      onPile(m.id);
                    }}
                  >
                    {m.label}
                  </button>
                  {!readOnly && (
                    <Button
                      variant="secondary"
                      aria-label={t('vol.method.acceptPile', { name: m.label })}
                      disabledReason={can ? undefined : t('vol.method.noFigure')}
                      data-testid="volumes-method-accept"
                      onClick={() => {
                        acceptMethod([m]);
                      }}
                    >
                      {t('vol.method.accept')}
                    </Button>
                  )}
                </div>
                <table className="vi-table">
                  <caption className="sr-only">{m.label}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('chart.date')}</th>
                      <th scope="col">{t('vol.method.old', { unit })}</th>
                      <th scope="col">{t('vol.method.new', { unit })}</th>
                      <th scope="col">{t('vol.method.diff')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const now = newFigure(m, r.now);
                      const diff = now === null ? null : now - r.oldM3;
                      const date = dateOf(r.capture);
                      return (
                        <tr key={r.capture} data-capture={r.capture}>
                          <th scope="row">
                            {date ? formatDate(date) : r.capture || t('vol.method.noDate')}
                          </th>
                          <td>{vol(r.oldM3)}</td>
                          {now === null || diff === null ? (
                            <td colSpan={2} className="vi-why">
                              {t(
                                r.capture === ''
                                  ? 'vol.method.notCompared'
                                  : r.now?.status === 'refused'
                                    ? 'vol.status.refused'
                                    : r.now
                                      ? 'vol.status.stale'
                                      : 'vol.status.notComputed',
                              )}
                            </td>
                          ) : (
                            <>
                              <td>{vol(now)}</td>
                              <td>
                                {minusSigned(vol(diff), diff)}
                                {r.oldM3 !== 0 && (
                                  <small>
                                    {' '}
                                    {minusSigned(
                                      `${formatNumber((diff / Math.abs(r.oldM3)) * 100, 1, locale)}%`,
                                      diff,
                                    )}
                                  </small>
                                )}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="vm-how">
                  {t('vol.method.from', { method: olds })}
                  <br />
                  {news.length > 0 && (
                    <>
                      {t('vol.method.to', { method: news.join('; ') })}
                      <br />
                    </>
                  )}
                  {t('vol.method.moved', { date: formatDate(review.changedAt) })}
                </p>
              </article>
            );
          })}
          {!readOnly && waiting.length > 1 && (
            <Button
              disabledReason={ready.length > 0 ? undefined : t('vol.method.noFigure')}
              data-testid="volumes-method-accept-all"
              onClick={() => {
                acceptMethod(ready);
              }}
            >
              {t('vol.method.acceptAll', { count: ready.length })}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
