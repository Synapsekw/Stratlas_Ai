/**
 * Compare a finished find with another model: pick a cloud model, Compare (it asks first, as every
 * cloud run does), then how many finds both have, what each has alone, the missed ones per photo,
 * and a button that adds those as suggestions. Shown under Run once a find has answers.
 */
import { ASK_MODELS, modelLabel } from '@aio/ai';
import type { AskCloudModel, ProjectManifest } from '@aio/schema';
import { useT } from '@aio/ui';
import { useState, type ReactElement } from 'react';
import type { CloudConfirm } from './backend';
import {
  addMissed,
  compareItems,
  compareTotals,
  missingCount,
  startComparison,
  stopComparison,
  useComparison,
  type CloudRoute,
} from './compare';
import { askConfirmInfo } from './custom';
import { cloudConfirmSkipped } from './prefs';
import type { AskRun } from './runs';

const key = (m: { provider: string; model: string }) => `${m.provider}:${m.model}`;

export function CompareModels({
  projectId,
  manifest,
  run,
  readOnly,
  whyOff,
  onConfirm,
}: {
  projectId: string;
  manifest: ProjectManifest;
  run: AskRun;
  readOnly: boolean;
  /** Why a cloud model cannot be used now; null when it can. */
  whyOff: (m: AskCloudModel) => string | null;
  /** Show the cloud confirm; `go` starts the comparison. */
  onConfirm: (info: CloudConfirm, go: () => void) => void;
}): ReactElement | null {
  const t = useT();
  const c = useComparison();
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const find = run.find;
  if (!find || find.answers.length === 0) return null;
  const ran = find.route;
  // strongest first; the model that just ran is no benchmark for itself
  const models = ASK_MODELS.filter((m) => ran.kind === 'local' || key(m) !== key(ran)).toSorted(
    (a, b) => Number(b.best === true) - Number(a.best === true),
  );
  const usable = models.filter((m) => whyOff(m) === null);
  const model = usable.find((m) => key(m) === picked) ?? usable[0];
  const first = models[0];
  const photos = compareItems(run);
  const going = c?.phase === 'running';
  const totals = c ? compareTotals(c) : null;
  const toAdd = c ? missingCount(c) : 0;
  const runId = run.runIds[0] ?? '';

  const start = () => {
    if (!model) return;
    setError(null);
    const route: CloudRoute = { kind: 'cloud', provider: model.provider, model: model.model };
    const go = (confirmed: boolean) => {
      startComparison({ projectId, manifest, route, runId, confirmed }).catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
      });
    };
    if (cloudConfirmSkipped(projectId)) go(false);
    else
      onConfirm(
        askConfirmInfo({
          route,
          items: photos.map((a) => a.item),
          request: find.request,
          requests: photos.length,
        }),
        () => {
          go(true);
        },
      );
  };

  return (
    <section className="askp-compare" data-testid="ask-compare" aria-label={t('askPanel.compare')}>
      <span className="askp-label">{t('askPanel.compare')}</span>
      {model ? (
        <div className="askp-model">
          <select
            className="input askp-model-pick"
            data-testid="ask-compare-model"
            aria-label={t('askPanel.compare.model')}
            value={key(model)}
            disabled={going}
            onChange={(e) => {
              setPicked(e.target.value);
            }}
          >
            {usable.map((m) => (
              <option key={key(m)} value={key(m)}>
                {modelLabel(m.model)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn sm"
            data-testid={going ? 'ask-compare-stop' : 'ask-compare-run'}
            onClick={going ? stopComparison : start}
          >
            {going
              ? t('askPanel.compare.stop')
              : t('askPanel.compare.run', { count: photos.length })}
          </button>
        </div>
      ) : (
        <p className="askp-note" data-testid="ask-compare-off">
          {t('askPanel.compare.off', { why: first ? (whyOff(first) ?? '') : '' })}
        </p>
      )}
      {error !== null && (
        <p className="askp-note err" role="alert">
          {t('askPanel.run.failed', { error })}
        </p>
      )}
      {c && totals && (
        <div className="askp-compare-result" role="status" data-testid="ask-compare-result">
          {going && (
            <p className="askp-note">
              {t('askPanel.compare.going', { done: c.rows.length, total: c.total })}
            </p>
          )}
          {c.phase === 'failed' && (
            <p className="askp-note err">
              {t('askPanel.compare.failed', { error: c.error ?? '' })}
            </p>
          )}
          {c.unread > 0 && (
            <p className="askp-note">{t('askPanel.compare.unread', { count: c.unread })}</p>
          )}
          {c.rows.length > 0 && (
            <>
              <dl className="askp-counts">
                <dt>{t('askPanel.compare.both')}</dt>
                <dd data-testid="ask-compare-both">{totals.both}</dd>
                <dt>{t('askPanel.compare.missed', { model: modelLabel(c.route.model) })}</dt>
                <dd data-testid="ask-compare-missed">{totals.missed}</dd>
                <dt>{t('askPanel.compare.extra')}</dt>
                <dd data-testid="ask-compare-extra">{totals.extra}</dd>
              </dl>
              {totals.missed > 0 && (
                <ul className="askp-missed">
                  {c.rows
                    .filter((r) => r.missed.length > 0)
                    .map((r, n) => (
                      <li key={n}>
                        {t('askPanel.compare.missedOn', {
                          photo:
                            r.answer.item.kind === 'photo' ? r.answer.item.photo : String(n + 1),
                          what: r.missed.map((x) => x.label).join(', '),
                        })}
                      </li>
                    ))}
                </ul>
              )}
              <p className="askp-note faint">{t('askPanel.compare.caution')}</p>
              {totals.missed > 0 && !going && !readOnly && (
                <button
                  type="button"
                  className="btn sm"
                  data-testid="ask-compare-add"
                  disabled={toAdd === 0}
                  onClick={() => {
                    addMissed(manifest);
                  }}
                >
                  {toAdd === 0
                    ? t('askPanel.compare.added')
                    : t('askPanel.compare.add', { count: toAdd })}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
