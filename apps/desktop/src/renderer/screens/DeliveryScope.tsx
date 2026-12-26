import { inspectionEvidence, reviewExceptions } from '@aio/project/export';
import {
  isConfirmedFinding,
  InspectionPrintRevision,
  isLocalSpace,
  spaceOfIssue,
  type InspectionDeliveryRevision,
  type Issue,
  type ProjectManifest,
} from '@aio/schema';
import { useT } from '@aio/ui';
import { assetUrl } from '@aio/workspace';
import { useMemo, useState } from 'react';
import { ALL_SPACES } from '../exports/exportModel';
import { useInspectionAvailability } from '../inspectionReview/availability';

export function deliveryRooms(m: ProjectManifest) {
  return (m.spaces ?? []).filter((s) => s.source?.kind === 'flyability' && isLocalSpace(m, s.id));
}

// Report IDs share a revision sequence across case and canonical Unicode spellings.
export const reportSeries = (id: string) => id.trim().normalize('NFC').toLowerCase();

const blank = { reportId: '', preparedBy: '', reviewedBy: '', approvedBy: '', reason: '' };
type Details = typeof blank;
const approved = (i: Issue) =>
  isConfirmedFinding(i) && (i.status === 'approved' || i.status === 'closed');
const fields = ['reportId', 'preparedBy', 'reviewedBy', 'approvedBy'] as const;
function selectable(manifest: ProjectManifest, issues: Issue[]) {
  const rooms = deliveryRooms(manifest);
  const available = issues.filter(
    (i) => i.external?.source === 'flyability' && isConfirmedFinding(i),
  );
  return rooms.map((room) => ({
    ...room,
    findings: available.filter((issue) => spaceOfIssue(manifest, issue) === room.id),
  }));
}

export function useDeliveryScope(manifest: ProjectManifest, issues: Issue[], initial: string) {
  const t = useT();
  const rooms = useMemo(() => selectable(manifest, issues), [manifest, issues]);
  const [spaces, setSpaces] = useState(() =>
    rooms.filter((s) => initial === ALL_SPACES || s.id === initial).map((s) => s.id),
  );
  const [chosen, setChosen] = useState(
    () =>
      new Set(
        rooms
          .filter((r) => spaces.includes(r.id))
          .flatMap((r) => r.findings.filter(approved).map((i) => i.id)),
      ),
  );
  const [details, setDetails] = useState<Details>(blank);
  const files = useInspectionAvailability();
  const [confirmed, setConfirmed] = useState(false);
  const enabled = useMemo(() => rooms.filter((room) => spaces.includes(room.id)), [rooms, spaces]);
  const selected = useMemo(
    () => enabled.flatMap((r) => r.findings.filter((i) => approved(i) && chosen.has(i.id))),
    [enabled, chosen],
  );
  const ids = selected.map((i) => i.id);
  const checks = useMemo(
    () =>
      selected.flatMap((i) =>
        reviewExceptions(i, files)
          .filter((entry) => {
            // The review queue checks every sighting. Only missing print selections block issue.
            if (entry.kind !== 'missing-photo') return true;
            const printed = inspectionEvidence(manifest, i);
            return (
              !printed.length ||
              printed.some(
                (p) => !p.item || files.missingUrls.has(assetUrl(manifest.id, p.item.src)),
              )
            );
          })
          .map((entry) => ({ ...entry, issue: i })),
      ),
    [selected, files, manifest],
  );
  const unresolved = checks.some(
    (e) => e.kind === 'unrated' || e.kind === 'missing-photo' || !e.decision,
  );
  const invalidId =
    !!details.reportId.trim() &&
    !InspectionPrintRevision.shape.reportId.safeParse(details.reportId).success;
  const blocked = !enabled.length
    ? t('delivery.chooseRooms')
    : enabled.some((room) => !room.findings.some((i) => approved(i) && chosen.has(i.id)))
      ? t('delivery.chooseFindings')
      : files.checking
        ? t('reviewQueue.checking')
        : unresolved
          ? t('delivery.blocked')
          : invalidId
            ? t('delivery.invalidId')
            : !confirmed || Object.values(details).some((value) => !value.trim())
              ? t('delivery.confirmFirst')
              : null;
  const toggleRoom = (room: (typeof rooms)[number]) => {
    const active = spaces.includes(room.id);
    setSpaces(active ? spaces.filter((id) => id !== room.id) : [...spaces, room.id]);
    const next = new Set(chosen);
    for (const i of room.findings.filter(approved)) {
      if (active) next.delete(i.id);
      else next.add(i.id);
    }
    setChosen(next);
  };
  const reset = (prior?: InspectionDeliveryRevision) => {
    const scope =
      prior?.spaceIds ??
      rooms.filter((r) => initial === ALL_SPACES || r.id === initial).map((r) => r.id);
    setSpaces(scope);
    setChosen(
      new Set(
        prior?.issueIds ??
          rooms
            .filter((r) => scope.includes(r.id))
            .flatMap((r) => r.findings.filter(approved).map((i) => i.id)),
      ),
    );
    setDetails(
      prior
        ? {
            reportId: prior.reportId,
            preparedBy: prior.preparedBy,
            reviewedBy: prior.reviewedBy,
            approvedBy: prior.approvedBy,
            reason: '',
          }
        : blank,
    );
    setConfirmed(false);
  };
  const request = {
    reportId: details.reportId.trim(),
    preparedBy: details.preparedBy.trim(),
    reviewedBy: details.reviewedBy.trim(),
    approvedBy: details.approvedBy.trim(),
    reason: details.reason.trim(),
    spaceIds: enabled.map((s) => s.id),
    issueIds: ids,
  };
  return {
    rooms,
    enabled,
    files,
    checks,
    details,
    confirmed,
    setConfirmed,
    setDetails,
    toggleRoom,
    chosen,
    setChosen: (next: Set<string>) => {
      setConfirmed(false);
      setChosen(next);
    },
    request,
    blocked,
    reset,
  };
}
export function DeliveryScope({
  scope,
  history,
}: {
  scope: ReturnType<typeof useDeliveryScope>;
  history: InspectionDeliveryRevision[];
}) {
  const t = useT();
  const {
    rooms,
    enabled,
    toggleRoom,
    chosen,
    setChosen,
    details,
    setDetails,
    checks,
    request,
    files,
    confirmed,
    setConfirmed,
  } = scope;
  const [search, setSearch] = useState('');
  const filter = search.trim().toLowerCase();
  const next =
    1 +
    Math.max(
      0,
      ...history
        .filter((r) => reportSeries(r.reportId) === reportSeries(request.reportId))
        .map((r) => r.revision),
    );
  const shown = enabled.flatMap((room) =>
    room.findings
      .filter((i) => !filter || (i.code + ' ' + i.title).toLowerCase().includes(filter))
      .map((i) => ({ i, room })),
  );
  return (
    <>
      <section className="dv-section">
        <h3>{t('delivery.rooms')}</h3>
        <div className="dv-grid">
          {rooms.map((room) => (
            <label className="dv-check" key={room.id}>
              <input
                type="checkbox"
                data-testid={'delivery-room-' + room.id}
                checked={enabled.includes(room)}
                onChange={() => {
                  toggleRoom(room);
                }}
              />
              {room.name}
              <span className="muted mono">
                {room.findings.filter(approved).length} / {room.findings.length}
              </span>
            </label>
          ))}
        </div>
      </section>
      <section className="dv-section">
        <div className="dv-line">
          <h3>{t('delivery.findings')}</h3>
          <span className="muted" aria-live="polite">
            {t('delivery.selected', { count: request.issueIds.length })}
          </span>
          <div className="dv-actions">
            <button
              type="button"
              className="btn sm ghost"
              data-testid="delivery-select-all"
              onClick={() => {
                setChosen(
                  new Set(enabled.flatMap((r) => r.findings.filter(approved).map((i) => i.id))),
                );
              }}
            >
              {t('delivery.selectAll')}
            </button>
            <button
              type="button"
              className="btn sm ghost"
              data-testid="delivery-clear"
              onClick={() => {
                setChosen(new Set());
              }}
            >
              {t('delivery.clear')}
            </button>
          </div>
        </div>
        <p className="muted">{t('delivery.eligible')}</p>
        <input
          type="search"
          className="input"
          placeholder={t('delivery.filter')}
          aria-label={t('delivery.filter')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
        <div className="dv-scroll">
          {shown.map(({ i, room }) => (
            <label key={i.id} className="dv-row">
              <input
                type="checkbox"
                data-testid={'delivery-finding-' + i.id}
                checked={approved(i) && chosen.has(i.id)}
                disabled={!approved(i)}
                onChange={(e) => {
                  const copy = new Set(chosen);
                  if (e.target.checked) copy.add(i.id);
                  else copy.delete(i.id);
                  setChosen(copy);
                }}
              />
              <b className="mono">{i.code}</b>
              <span>{i.title}</span>
              <span className="muted">{room.name}</span>
              <span>{t(`card.status.${i.status}`)}</span>
            </label>
          ))}
          {!shown.length && (
            <p className="muted">{t(enabled.length ? 'delivery.empty' : 'delivery.chooseRooms')}</p>
          )}
        </div>
      </section>
      {(checks.length > 0 || files.checking) && (
        <section className="dv-section">
          <div className="dv-line">
            <h3>{t('delivery.review')}</h3>
            <button
              type="button"
              className="btn sm ghost"
              disabled={files.checking}
              onClick={() => {
                setConfirmed(false);
                files.refresh();
              }}
            >
              {t('delivery.recheck')}
            </button>
          </div>
          {files.checking ? (
            <p>{t('reviewQueue.checking')}</p>
          ) : (
            <ul className="dv-scroll">
              {checks.map(({ issue, kind, decision }) => (
                <li key={issue.id + kind}>
                  <b>{issue.code}</b> · {t(`reviewQueue.${kind}`)} ·{' '}
                  {decision ? (
                    t(`reviewQueue.${decision.outcome}`) + ' · ' + decision.reason
                  ) : (
                    <span className="warn">{t('reviewQueue.open')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="dv-section">
        <div className="dv-line">
          <h3>{t('delivery.roles')}</h3>
          {request.reportId && (
            <span className="muted">{t('delivery.next', { number: next })}</span>
          )}
        </div>
        <div className="dv-grid">
          {fields.map((field) => (
            <label className="dv-field" key={field}>
              {t(`delivery.${field}`)}
              <input
                className="input"
                data-testid={'delivery-' + field}
                maxLength={field === 'reportId' ? 64 : 100}
                required
                value={details[field]}
                onChange={(e) => {
                  setDetails({ ...details, [field]: e.target.value });
                }}
              />
            </label>
          ))}
        </div>
        <label className="dv-field">
          {t('delivery.reason')}
          <textarea
            className="input"
            data-testid="delivery-reason"
            rows={2}
            maxLength={500}
            required
            value={details.reason}
            onChange={(e) => {
              setDetails({ ...details, reason: e.target.value });
            }}
          />
        </label>
        <p className="muted">{t('delivery.signoff')}</p>
        <label className="dv-check">
          <input
            data-testid="delivery-confirm-issue"
            type="checkbox"
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
            }}
          />
          {t('delivery.attest')}
        </label>
      </section>
    </>
  );
}
