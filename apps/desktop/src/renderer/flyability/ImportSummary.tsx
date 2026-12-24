import type { Layer, PackageHeader, Space } from '@aio/schema';
import { Button, Dialog, Icon, useT } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useShell } from '../shell';
import { showArrived } from './summaryGo';
import {
  countsList,
  splitCount,
  summaryView,
  sumSummaries,
  type ArrivedKind,
  type ArrivedRow,
} from './summaryModel';
import {
  arrivedSpaces,
  closeImportSummary,
  openImportSummary,
  useImportSummary,
  type ArrivedSpace,
} from './summaryStore';
import { retryVideos, useVideoCopying } from './videoRetry';
import './importSummary.css';

/*
 * "What arrived" (confined-space plan, items 50, 54 and 57): after an Inspector import, per space,
 * the point clouds, flight lines, findings, pictures and videos with their counts, where each is
 * in the app (Show leads there) and what was left out and why. The numbers are the ones the import
 * wrote on the space, so they can be held against Inspector at any time; a space without them says
 * only that nothing was recorded.
 *
 * Ways in: the import card right after an import (`ArrivedCounts`, `useArrivedSpaces`), and
 * `openImportSummary(spaceId)` (summaryStore.ts) from the space itself at any later time.
 */

const NO_SPACES: readonly Space[] = [];
const NO_LAYERS: readonly Layer[] = [];

function Row({ row, onShow }: { row: ArrivedRow; onShow: (kind: ArrivedKind) => void }) {
  const t = useT();
  const { number, words } = splitCount(row.label, row.count);
  return (
    <tr data-testid={`import-summary-row-${row.kind}`}>
      <td className="fly-arrived-n">{number}</td>
      <th scope="row">
        <span className="fly-arrived-words">{words}</span>
        {row.detail !== null && <span className="fly-arrived-detail">{row.detail}</span>}
        {row.where !== null && row.count > 0 && <p className="fly-arrived-where">{row.where}</p>}
        {row.notes.map((n) => (
          <p key={n} className="fly-arrived-note">
            {n}
          </p>
        ))}
      </th>
      <td className="fly-arrived-go">
        {row.count > 0 && row.where !== null && (
          <Button
            size="sm"
            aria-label={`${t('fly.summary.show')}: ${row.label}`}
            data-testid={`import-summary-show-${row.kind}`}
            onClick={() => {
              onShow(row.kind);
            }}
          >
            {t('fly.summary.show')}
          </Button>
        )}
      </td>
    </tr>
  );
}

/**
 * The summary of one space. `copying`: the smaller copies of the project's flight videos are being
 * made now, `percent` how far that job is. `onShow` leads to where a line's things are, `onRetry`
 * prepares the videos again. `named`: the space's name heads it (several spaces are listed
 * together). `layers`: the ids of the project's video layers, so that a copy whose video dataset
 * was deleted is not said to be ready.
 */
export function ImportSummary({
  space,
  copying = false,
  queued = false,
  percent = 0,
  named = false,
  layers,
  excludedLayers,
  delivery,
  onShow,
  onRetry,
}: {
  space: Space;
  copying?: boolean;
  /** The space's copies wait in the app's line for another space's (review C1). */
  queued?: boolean;
  percent?: number;
  named?: boolean;
  layers?: ReadonlySet<string>;
  excludedLayers?: readonly string[];
  delivery?: PackageHeader['delivery'];
  onShow: (kind: ArrivedKind) => void;
  onRetry?: () => void;
}) {
  const t = useT();
  const GroupHeading = named ? 'h4' : 'h3';
  const v = summaryView(space, t, {
    copying,
    queued,
    percent,
    ...(layers ? { layers } : {}),
    ...(excludedLayers ? { excludedLayers } : {}),
    cloudsOmitted: delivery?.clouds === false,
  });
  return (
    <section className="fly-arrived" data-testid="import-summary-space" data-space={space.id}>
      {named && (
        <h3 className="fly-arrived-name">{t('fly.summary.titleSpace', { name: space.name })}</h3>
      )}
      {v.description !== null && (
        <p className="fly-arrived-desc" data-testid="import-summary-description">
          <b>{t('fly.summary.description')}</b>
          {v.description}
        </p>
      )}
      {!v.known ? (
        v.pending ? (
          <p className="fly-arrived-quiet" role="status" data-testid="import-summary-pending">
            {t('fly.summary.pending')}
          </p>
        ) : (
          <p className="fly-arrived-quiet" data-testid="import-summary-unknown">
            {t('fly.summary.unknown')}
          </p>
        )
      ) : (
        <>
          <table className="fly-arrived-rows">
            <tbody>
              {v.rows.map((r) => (
                <Row key={r.kind} row={r} onShow={onShow} />
              ))}
            </tbody>
          </table>
          {v.videoLines.length > 0 && (
            <div className="fly-arrived-videos" data-testid="import-summary-videos">
              {v.videoLines.map((l) => (
                <p
                  key={l.state}
                  className="fly-arrived-video"
                  role={l.state === 'preparing' || l.state === 'queued' ? 'status' : undefined}
                  data-tone={l.warn ? 'warn' : undefined}
                  data-testid={`import-summary-videos-${l.state}`}
                >
                  {l.warn && <Icon name="warn" size={14} />}
                  <span>{l.text}</span>
                </p>
              ))}
              {v.videosRetry && onRetry && (
                <Button size="sm" data-testid="import-summary-videos-retry" onClick={onRetry}>
                  {t('fly.summary.videosRetry')}
                </Button>
              )}
            </div>
          )}
          {v.flights.length > 0 && (
            <div className="fly-arrived-block" data-testid="import-summary-flights">
              <GroupHeading className="fly-arrived-head">{t('fly.summary.flights')}</GroupHeading>
              <ul className="fly-arrived-lines">
                {v.flights.map((f, i) => (
                  <li key={`${String(i)}-${f}`}>{f}</li>
                ))}
              </ul>
            </div>
          )}
          {!delivery && (
            <div className="fly-arrived-block" data-testid="import-summary-leftout">
              <GroupHeading className="fly-arrived-head">{t('fly.summary.leftOut')}</GroupHeading>
              {v.nothingLeftOut ? (
                <p className="fly-arrived-quiet">{t('fly.summary.leftOut.none')}</p>
              ) : (
                <ul className="fly-arrived-lines">
                  {v.leftOut.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              )}
              <p className="fly-arrived-quiet">{t('fly.summary.neverRead')}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** The dialog with the summary of the spaces asked for (`openImportSummary`). */
export function ImportSummaryHost() {
  const t = useT();
  const open = useImportSummary((s) => s.open);
  const projectId = useWorkspace((s) => s.project?.id ?? null);
  const spaces = useWorkspace((s) => s.project?.manifest.spaces ?? NO_SPACES);
  const layerList = useWorkspace((s) => s.project?.manifest.layers ?? NO_LAYERS);
  const pkg = useShell((s) => s.pkg);
  // where each space's own copies stand (review C5: another space's job is not this one's)
  const copiesOf = useVideoCopying();
  if (!open) return null;
  if (open.projectId !== projectId) return null;
  const shown = open.spaceIds.flatMap((id) => spaces.filter((s) => s.id === id));
  // a space deleted meanwhile is gone from the list; with none left there is nothing to show
  if (shown.length === 0) return null;
  const [only] = shown;
  const delivery = pkg?.header.delivery;
  return (
    <Dialog
      open
      size="md"
      testId="import-summary"
      title={
        shown.length === 1 && only
          ? t('fly.summary.titleSpace', { name: only.name })
          : t('fly.summary.title')
      }
      onClose={closeImportSummary}
    >
      <div className="fly-arrived-list">
        {delivery && (
          <section className="fly-arrived" data-testid="import-summary-delivery">
            <h3 className="fly-arrived-name">
              {t('delivery.revision', { reportId: delivery.reportId, number: delivery.revision })}
            </h3>
            <p className="fly-arrived-quiet">{t('delivery.packageScope')}</p>
            {delivery.omitted.length > 0 && (
              <details>
                <summary>
                  {t('delivery.omitted')} ({delivery.omitted.length})
                </summary>
                <ul className="fly-arrived-lines">
                  {delivery.omitted.map((text, index) => (
                    <li key={index}>{text}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
        {shown.map((space) => (
          <ImportSummary
            key={space.id}
            space={space}
            named={shown.length > 1}
            delivery={delivery}
            layers={
              new Set(
                layerList.flatMap((l) =>
                  l.kind === 'video' && (!pkg || l.space === space.id) ? [l.id] : [],
                ),
              )
            }
            {...(pkg
              ? { excludedLayers: pkg.header.excludedLayers }
              : {
                  ...copiesOf(space.source?.inspectionId),
                  onRetry: () => {
                    void retryVideos(space);
                  },
                })}
            onShow={(kind) => {
              if (showArrived(kind, space.id)) closeImportSummary();
            }}
          />
        ))}
      </div>
    </Dialog>
  );
}

/** The spaces the imports that have just ended filled, as the open project stands now. */
export function useArrivedSpaces(): ArrivedSpace[] {
  const arrivals = useImportSummary((s) => s.arrivals);
  const project = useWorkspace((s) => s.project);
  return project ? arrivedSpaces(arrivals, project.id, project.manifest) : [];
}

/**
 * What an import brought, in one line of the import card, with the way to the full summary:
 * "Imported: 7 point clouds, 6 flight lines, ..." and **What arrived**. The counts of several
 * spaces are added up. Spaces whose import recorded none say so instead; nothing is drawn while
 * no space has anything to say.
 */
export function ArrivedCounts({ spaces }: { spaces: readonly ArrivedSpace[] }) {
  const t = useT();
  if (spaces.length === 0) return null;
  const sum = sumSummaries(
    spaces.flatMap((a) =>
      a.state === 'fresh' && a.space.source?.summary ? [a.space.source.summary] : [],
    ),
  );
  const list = sum ? countsList(sum, t) : '';
  return (
    <>
      {/* an import that brought nothing at all has no counts to name: the way in still shows */}
      {(!sum || list) && (
        <p data-testid="import-counts">
          {sum ? t('fly.queue.doneCounts', { list }) : t('fly.summary.unknown')}
        </p>
      )}
      {sum && (
        <button
          type="button"
          className="btn sm"
          data-testid="import-what-arrived"
          onClick={() => {
            openImportSummary(spaces.map((a) => a.space.id));
          }}
        >
          {t('fly.queue.summary')}
        </button>
      )}
    </>
  );
}
