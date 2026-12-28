import type { InspectorMission, InspectorScan } from '@aio/schema';
import { Button, Dialog, formatBytes, formatDuration, useT } from '@aio/ui';
import { captureTime } from '../issueCard/flightLine';
import {
  arrivals,
  chamberTick,
  hasVideos,
  importable,
  inspectionLabel,
  leftOutPois,
  missionRequest,
  missionTotals,
  spaceNames,
  videosOn,
  type Choice,
  type PickerMission,
  type SpacePlan,
} from './pickerModel';
import {
  closeInspectorPicker,
  confirmInspectorPicker,
  pickerMission,
  toggleChamberTick,
  toggleFlightTick,
  toggleInspectionTick,
  toggleVideosTick,
  usePicker,
} from './pickerStore';
import './flyability.css';

const ALIGNED = {
  relocalised: 'fly.picker.aligned.relocalised',
  transform: 'fly.picker.aligned.transform',
  reference: 'fly.picker.aligned.reference',
} as const;

type Inspection = InspectorScan['inspections'][number];
type Flight = Inspection['flights'][number];
type T = ReturnType<typeof useT>;

/** A flight's name with when it was flown and how long, as far as the export says. */
function flightLabel(t: T, f: Flight): string {
  if (f.startedAt === undefined) return f.name;
  // the start with its clock, and the duration said as one ("flown for 6:23", not a time of day)
  const date = captureTime(f.startedAt);
  return f.durationS === undefined
    ? t('fly.picker.flightDate', { name: f.name, date })
    : t('fly.summary.flight', { name: f.name, date, duration: formatDuration(f.durationS * 1000) });
}

/**
 * What ticking the inspection brings, one line per kind, in the words and numbers the summary
 * uses after the import. An unticked inspection lists what it would bring with every flight.
 */
function arrivalLines(t: T, i: Inspection, choice: Choice): { key: string; text: string }[] {
  const c = choice.inspections[i.id];
  const flights = c?.on ? c.flights : i.flights.filter(importable).map((f) => f.id);
  // the videos come as smaller copies made after the import, unless their tick is taken off
  const a = arrivals(i, { flights }, videosOn(choice, i.id));
  const lines = [
    { key: 'clouds', text: t('fly.count.clouds', { count: a.clouds }) },
    { key: 'lines', text: t('fly.count.flightLines', { count: a.flightLines }) },
    { key: 'findings', text: t('fly.count.findings', { count: a.findings }) },
    {
      key: 'pictures',
      text: `${t('fly.count.pictures', { count: a.pictures.total })}: ${t(
        'fly.count.picturesByKind',
        {
          original: a.pictures.original,
          annotated: a.pictures.annotated,
          thermal: a.pictures.thermal,
        },
      )}`,
    },
  ];
  if (a.videos) {
    const { count, main, thermal, bytes } = a.videos;
    const kinds =
      main !== undefined && thermal !== undefined && bytes !== undefined
        ? `: ${t('fly.count.videosByKind', { main, thermal, size: formatBytes(bytes) })}`
        : '';
    lines.push({ key: 'videos', text: `${t('fly.count.videos', { count })}${kinds}` });
  } else if (i.videos && !hasVideos(i)) {
    lines.push({ key: 'no-videos', text: t('fly.picker.noVideos') });
  }
  return lines;
}

function InspectionRow({
  i,
  choice,
  plan,
  titled,
}: {
  i: Inspection;
  choice: Choice;
  /** The space this inspection gets; undefined when it is a space already. */
  plan: SpacePlan | undefined;
  /** The row's title is the space's name (not so under an export named for its one inspection). */
  titled: boolean;
}) {
  const t = useT();
  const c = choice.inspections[i.id] ?? { on: false, flights: [] };
  const usable = i.flights.filter(importable);
  const all = usable.length > 0 && usable.every((f) => c.flights.includes(f.id));
  const lines = arrivalLines(t, i, choice);
  const noCloud =
    c.on && !i.mergedCloud && !usable.some((f) => f.cloud && c.flights.includes(f.id));
  const described = [
    ...(i.importedAs !== null ? [`inspector-merge-${i.id}`] : []),
    ...(plan?.renamed ? [`inspector-renamed-${i.id}`] : []),
    ...(noCloud ? [`inspector-nocloud-${i.id}`] : []),
  ];
  return (
    <section className="fly-insp" data-testid={`inspector-row-${i.id}`}>
      <label className="fly-insp-head">
        <input
          type="checkbox"
          checked={all || (c.on && usable.length === 0)}
          ref={(el) => {
            if (el) el.indeterminate = c.on && !all && usable.length > 0;
          }}
          onChange={() => {
            toggleInspectionTick(i.id);
          }}
          aria-describedby={described.length > 0 ? described.join(' ') : undefined}
          data-testid={`inspector-tick-${i.id}`}
        />
        <span className="fly-insp-name">{titled && plan ? plan.name : inspectionLabel(i)}</span>
      </label>
      <div className="fly-insp-meta">
        <span>{i.mergedCloud ? t('fly.picker.merged') : t('fly.picker.noMerged')}</span>
        {i.importedAs !== null && (
          <span
            id={`inspector-merge-${i.id}`}
            className="fly-insp-merge"
            data-testid={`inspector-imported-${i.id}`}
          >
            {t('fly.picker.imported')}
          </span>
        )}
      </div>
      {plan?.renamed && (
        <p
          className="fly-insp-note"
          id={`inspector-renamed-${i.id}`}
          data-testid={`inspector-renamed-${i.id}`}
        >
          {t('fly.picker.renamed', { name: plan.name })}
        </p>
      )}
      {i.description !== undefined && (
        <p className="fly-insp-desc" data-testid={`inspector-description-${i.id}`}>
          <span className="fly-insp-desc-label">{t('fly.picker.description.label')}: </span>
          {i.description}
        </p>
      )}
      <div className="fly-arrive" data-off={!c.on}>
        <span className="fly-arrive-label" id={`inspector-arrive-label-${i.id}`}>
          {t('fly.picker.willArrive')}
        </span>
        <ul
          className="fly-arrive-list"
          aria-labelledby={`inspector-arrive-label-${i.id}`}
          data-testid={`inspector-arrive-${i.id}`}
        >
          {lines.map((l) => (
            <li key={l.key} data-kind={l.key}>
              {l.text}
            </li>
          ))}
        </ul>
      </div>
      {noCloud && (
        <p
          className="fly-insp-warn"
          role="note"
          id={`inspector-nocloud-${i.id}`}
          data-testid={`inspector-nocloud-${i.id}`}
        >
          {t('fly.picker.noCloud')}
        </p>
      )}
      {i.videos && hasVideos(i) && (
        <div className="fly-videos">
          <label className="fly-videos-label">
            <input
              type="checkbox"
              checked={videosOn(choice, i.id)}
              onChange={() => {
                toggleVideosTick(i.id);
              }}
              aria-describedby={`inspector-videos-hint-${i.id}`}
              data-testid={`inspector-videos-${i.id}`}
            />
            <span>{t('fly.picker.videos', { size: formatBytes(i.videos.bytes) })}</span>
          </label>
          <span className="fly-videos-hint" id={`inspector-videos-hint-${i.id}`}>
            {t('fly.picker.videosHint')}
          </span>
        </div>
      )}
      {i.flights.length > 0 && (
        <ul className="fly-flights" aria-label={t('fly.picker.flights')}>
          {i.flights.map((f) => (
            <li key={f.id} className="fly-flight" data-empty={!importable(f)}>
              <label className="fly-flight-label">
                <input
                  type="checkbox"
                  disabled={!importable(f)}
                  aria-describedby={`inspector-note-${f.id}`}
                  checked={c.flights.includes(f.id)}
                  onChange={() => {
                    toggleFlightTick(i.id, f.id);
                  }}
                  data-testid={`inspector-flight-${f.id}`}
                />
                <span>{flightLabel(t, f)}</span>
              </label>
              <span
                className="fly-flight-note"
                id={`inspector-note-${f.id}`}
                data-testid={`inspector-note-${f.id}`}
              >
                {importable(f) ? t(ALIGNED[f.aligned]) : t('fly.picker.noData')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * What the import leaves out of one export, with its count; nothing when nothing is. The count is
 * the export's (a point of interest names its asset, not an inspection), so it is said once here,
 * under the export, and not per space.
 */
function LeftOut({ index, scan }: { index: number; scan: InspectorScan }) {
  const t = useT();
  const pois = leftOutPois(scan);
  if (pois === 0) return null;
  return (
    <p className="fly-leftout" data-testid={`inspector-leftout-${String(index)}`}>
      <span className="fly-leftout-label">{t('fly.summary.leftOut')}: </span>
      {t('fly.summary.leftOut.pois', { count: pois })}
    </p>
  );
}

/** One export of several: its tick, what it holds, then its inspections. */
function ChamberBlock({
  index,
  chamber,
  choice,
  shown,
  names,
}: {
  index: number;
  chamber: InspectorMission['exports'][number];
  choice: Choice;
  shown: ReadonlySet<string>;
  names: ReadonlyMap<string, SpacePlan>;
}) {
  const t = useT();
  const tick = chamberTick(choice, chamber.scan);
  const insp = chamber.scan.inspections;
  const flights = insp.reduce((n, i) => n + i.flights.length, 0);
  // an export of one inspection is one space: the heading is the name that space gets
  const sole = insp.length === 1 ? insp[0] : undefined;
  const name = (sole ? names.get(sole.id)?.name : undefined) ?? chamber.name;
  return (
    <section
      className="fly-chamber"
      aria-labelledby={`inspector-chamber-name-${String(index)}`}
      data-testid={`inspector-chamber-${String(index)}`}
    >
      <label className="fly-chamber-head">
        <input
          type="checkbox"
          checked={tick === 'all'}
          ref={(el) => {
            if (el) el.indeterminate = tick === 'some';
          }}
          onChange={() => {
            toggleChamberTick(chamber.path);
          }}
          aria-label={t('fly.picker.space', { name })}
          data-testid={`inspector-chamber-tick-${String(index)}`}
        />
        <span className="fly-chamber-name" id={`inspector-chamber-name-${String(index)}`}>
          {name}
        </span>
      </label>
      <p className="fly-chamber-meta">
        {[
          t('fly.picker.inspections', { count: insp.length }),
          t('fly.picker.flightCount', { count: flights }),
        ].join(' · ')}
      </p>
      <div className="fly-chamber-list">
        {insp
          .filter((i) => shown.has(i.id))
          .map((i) => (
            <InspectionRow
              key={i.id}
              i={i}
              choice={choice}
              plan={names.get(i.id)}
              titled={sole === undefined}
            />
          ))}
        <LeftOut index={index} scan={chamber.scan} />
      </div>
    </section>
  );
}

/** What was found, what is never read and what was left out, above the list. */
function MissionSummary({ mission, choice }: { mission: PickerMission; choice: Choice }) {
  const t = useT();
  const totals = missionTotals(mission, choice);
  const { folders, files } = mission.skipped;
  const left = [
    ...(folders.length > 0 ? [t('fly.picker.skippedFolders', { count: folders.length })] : []),
    ...(files > 0 ? [t('fly.picker.skippedFiles', { count: files })] : []),
  ];
  return (
    <div className="fly-summary">
      <p className="fly-summary-found" data-testid="inspector-summary">
        {[
          t('fly.picker.spaces', { count: totals.spaces }),
          t('fly.count.clouds', { count: totals.clouds }),
          t('fly.count.flightLines', { count: totals.flightLines }),
          t('fly.count.findings', { count: totals.findings }),
          t('fly.count.pictures', { count: totals.pictures }),
          ...(totals.videos > 0 ? [t('fly.count.videos', { count: totals.videos })] : []),
        ].join(', ')}
      </p>
      {mission.exportAbove !== undefined && (
        <p className="fly-read-from" data-testid="inspector-read-from">
          {t('fly.picker.readFrom', { folder: mission.exportAbove })}
        </p>
      )}
      {mission.sameExport?.map((s, k) => (
        <p
          key={`${s.folder}-${String(k)}`}
          className="fly-read-from"
          data-testid={`inspector-same-export-${String(k)}`}
        >
          {t('fly.picker.sameExport', { folder: s.folder, export: s.as })}
        </p>
      ))}
      <p className="fly-never" data-testid="inspector-never-read">
        {t('fly.picker.neverRead')}
      </p>
      {left.length > 0 &&
        (folders.length > 0 ? (
          <details className="fly-skipped" data-testid="inspector-skipped">
            <summary>{left.join(', ')}</summary>
            <p className="fly-skipped-note">{t('fly.picker.skippedList')}</p>
            <ul className="fly-skipped-list">
              {folders.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </details>
        ) : (
          <p className="fly-skipped" data-testid="inspector-skipped">
            {left.join(', ')}
          </p>
        ))}
      {mission.capped && (
        <p className="fly-capped" role="status" data-testid="inspector-capped">
          {t('fly.picker.capped')}
        </p>
      )}
    </div>
  );
}

/**
 * The dialog that asks which exports, inspections and flights of a Flyability Inspector export (a
 * folder of exports, or several folders dropped together) to bring in. It opens at once and says
 * it is reading. Then each inspection lists what will arrive, in the words and numbers the summary
 * uses after the import, under the name its space will get; one line says what is never read.
 * Several exports are listed each with its tick; one export lists its inspections directly. A
 * folder with no export says so with a hint.
 */
export function InspectorPickerHost() {
  const t = useT();
  const path = usePicker((s) => s.path);
  const reading = usePicker((s) => s.reading);
  const bare = usePicker((s) => s.mission ?? null);
  const scan = usePicker((s) => s.scan);
  const choice = usePicker((s) => s.choice);
  const taken = usePicker((s) => s.taken);
  const mission = reading ? null : pickerMission({ path, mission: bare, scan });
  if (path === null || (!reading && (!mission || !choice))) return null;
  const ready = mission && choice ? missionRequest(choice, mission, taken) !== null : false;
  const names: ReadonlyMap<string, SpacePlan> =
    mission && choice ? spaceNames(choice, mission, taken) : new Map<string, SpacePlan>();
  // an inspection listed under an earlier export is not shown twice
  const seen = new Set<string>();
  const shownBy = (mission?.exports ?? []).map((e) => {
    const mine = new Set<string>();
    for (const i of e.scan.inspections)
      if (!seen.has(i.id)) {
        seen.add(i.id);
        mine.add(i.id);
      }
    return mine;
  });
  const only = mission?.exports.length === 1 ? mission.exports[0] : undefined;
  return (
    <Dialog
      open
      size="lg"
      testId="inspector-picker"
      title={t('fly.picker.title')}
      description={t('fly.picker.description')}
      onClose={closeInspectorPicker}
      footer={
        <>
          <Button variant="quiet" onClick={closeInspectorPicker} data-testid="inspector-cancel">
            {t('fly.picker.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!ready}
            onClick={() => void confirmInspectorPicker()}
            data-testid="inspector-import"
          >
            {t('fly.picker.import')}
          </Button>
        </>
      }
    >
      <div className="fly-picker" aria-busy={reading}>
        {!mission || !choice ? (
          <p className="fly-reading" role="status" data-testid="inspector-reading">
            {t('fly.picker.scanning')}
          </p>
        ) : mission.exports.length === 0 ? (
          <div className="fly-none" data-testid="inspector-none-found">
            <p className="fly-none-title">{t('fly.picker.noneFound')}</p>
            <p className="fly-none-hint">{t('fly.picker.noneHint')}</p>
            {mission.capped && (
              <p className="fly-capped" role="status" data-testid="inspector-capped">
                {t('fly.picker.capped')}
              </p>
            )}
          </div>
        ) : (
          <>
            <MissionSummary mission={mission} choice={choice} />
            <div className="fly-picker-list" data-testid="inspector-list">
              {only ? (
                <>
                  {only.scan.inspections.map((i) => (
                    <InspectionRow key={i.id} i={i} choice={choice} plan={names.get(i.id)} titled />
                  ))}
                  <LeftOut index={0} scan={only.scan} />
                </>
              ) : (
                mission.exports.map((e, k) => (
                  <ChamberBlock
                    key={e.path}
                    index={k}
                    chamber={e}
                    choice={choice}
                    shown={shownBy[k] ?? new Set()}
                    names={names}
                  />
                ))
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
