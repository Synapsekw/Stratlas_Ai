import { useAnnotateReadOnly } from '@aio/annotate';
import { SignOff } from '@aio/collab/ui';
import { defaultIssuePages, houseKind } from '@aio/project/export';
import {
  inspectionScope,
  defaultSurveySettings,
  reportSectionOn,
  type IssuePagesRule,
  type IssueStatus,
  type ReportContentsSettings,
  type PackageHeader,
  type ReportFile,
  type ReportSectionId,
  type SurveyMeasurement,
} from '@aio/schema';
import { Button, formatBytes, formatDate, Icon, SevChip, t } from '@aio/ui';
import { assetUrl, useWorkspace } from '@aio/workspace';
import { useRef, useState } from 'react';
import { useStore } from 'zustand';
import { ReportReview } from '../inspectionReview/ReviewQueue';
import { FocusZone } from '../FocusZone';
import {
  actionAllowed,
  ALL_SPACES,
  exportUnavailable,
  scopeChoice,
  scopeLine,
  scopeUnavailable,
} from '../exports/exportModel';
import { runExportAction } from '../exports/exports';
import { useReportScopes } from '../exports/useReportScopes';
import { AuditScreen } from '../audit/AuditScreen';
import { closeAuditTrail, openAuditTrail, useAuditOpen } from '../audit/auditView';
import { NarrativeEditor } from '../report/NarrativeEditor';
import { PdfViewer } from '../report/PdfViewer';
import {
  closeVolumetricEditor,
  openVolumetricEditor,
  reportPiles,
  volumetricView,
} from '../report/volumetric/editorView';
import { VolumetricEditor } from '../report/volumetric/VolumetricEditor';
import { TemplateNote } from '../report/TemplateNote';
import { ExtractPackage } from '../shell/ExtractPackage';
import { bridge, shell, useCall, useShell } from '../shell';
import { DeliveryDialog } from './DeliveryDialog';
import { deliveryRooms } from './DeliveryScope';
import { NoProject } from './NoProject';
import { offeredSections, sectionsWithData } from './reportSections';
import { useRoad } from '../road/store';
import { PageHeader } from '../shell/PageHeader';

const STATUSES: IssueStatus[] = ['draft', 'reviewed', 'approved', 'closed'];

type Key = Parameters<typeof t>[0];
const tk = (key: string) => t(key as Key);

const PAGE_RULES: { id: IssuePagesRule; label: string }[] = [
  { id: 'all', label: 'reports.house.pages.all' },
  { id: 'above-lowest', label: 'reports.house.pages.above' },
  { id: 'none', label: 'reports.house.pages.none' },
];

function saveContents(next: ReportContentsSettings) {
  void shell.getState().updateSettings({ reportContents: next });
}

/** The house report: which sections it prints, which issues get a page, and the export. */
function ProjectReport(props: {
  allowed: boolean;
  /** The sections this project has something to print in, in report order. */
  sections: readonly ReportSectionId[];
  /** The project has no datasets and no issues yet: there is nothing to report. */
  empty: boolean;
  /** The issue page rule when none is chosen (it follows the project kind). */
  defaultPages: IssuePagesRule;
  /** The volumetric report is offered too: say which of the two reports with piles is for what. */
  besideVolumetric: boolean;
  onText: () => void;
}) {
  const contents = useShell((s) => s.settings.reportContents);
  const pkg = useShell((s) => s.pkg);
  const heading = useRef<HTMLHeadingElement>(null);
  const toggle = (id: ReportSectionId) => {
    const sections = { ...contents?.sections, [id]: !reportSectionOn(contents, id) };
    saveContents({ ...contents, sections });
  };
  return (
    <section className="sblock" data-testid="house-report">
      <h2 ref={heading} tabIndex={-1}>
        {t('reports.house.title')}
      </h2>
      <p className="muted rep-note">{t('reports.house.text')}</p>
      {props.besideVolumetric && <p className="muted rep-note">{t('reports.house.forWhat')}</p>}
      <p className="faint small rep-note">{t('reports.brandingHint')}</p>
      <fieldset className="rep-sections">
        <legend className="caps">{t('reports.house.sections')}</legend>
        {props.sections.map((id) => (
          <label key={id} className="rep-check">
            <input
              type="checkbox"
              checked={reportSectionOn(contents, id)}
              onChange={() => {
                toggle(id);
              }}
            />
            {id === 'contents' ? t('house.contents') : tk(`house.sec.${id}`)}
          </label>
        ))}
      </fieldset>
      <TemplateNote readOnly={Boolean(pkg)} returnTo={() => heading.current} />
      <label className="rep-pages">
        <span className="caps">{t('reports.house.issuePages')}</span>
        <select
          className="input"
          value={contents?.issuePages ?? props.defaultPages}
          onChange={(e) => {
            saveContents({ ...contents, issuePages: e.target.value as IssuePagesRule });
          }}
        >
          {PAGE_RULES.map((r) => (
            <option key={r.id} value={r.id}>
              {tk(r.label)}
            </option>
          ))}
        </select>
      </label>
      <div className="rep-acts">
        <button type="button" className="btn" onClick={props.onText}>
          <Icon name="anno" size={14} />
          {t('reports.text.open')}
        </button>
        {props.allowed ? (
          // nothing to put in it yet: greyed, with the reason in its tooltip
          <Button
            variant="primary"
            size="md"
            icon="download"
            {...(props.empty ? { disabledReason: t('reports.house.noData') } : {})}
            onClick={() => {
              runExportAction('house-pdf');
            }}
          >
            {t('reports.house.export')}
          </Button>
        ) : (
          <p className="faint small">{t('reports.noPdf')}</p>
        )}
      </div>
    </section>
  );
}

/**
 * The issue register report and its export. In a project with several spaces it asks what the
 * report covers: the space on screen, or all spaces (the report then groups the issues by space).
 * It starts on all spaces, so no issue is left out unasked; a project without spaces has no
 * choice and exports every issue, as it always did. A scope that holds no issue is greyed with
 * its reason as its text, as in the Export menu (`scopeUnavailable`), and is never the one in
 * force: the choice goes back to all spaces, and the export is greyed with the same reason when
 * there is no issue at all.
 */
function IssueRegister({
  allowed,
  scopes,
  scope,
  setChosen,
  selectRef,
  delivery,
}: {
  allowed: boolean;
  scopes: ReturnType<typeof useReportScopes>;
  scope: ReturnType<typeof scopeChoice>;
  setChosen: (id: string) => void;
  selectRef: React.RefObject<HTMLSelectElement | null>;
  delivery: boolean;
}) {
  const issues = useWorkspace((s) => s.issues);
  const manifest = useWorkspace((s) => s.project?.manifest);
  const confirmed = scope
    ? scope.confirmed
    : manifest
      ? inspectionScope(manifest, issues).review?.confirmed
      : undefined;
  const empty = scopeUnavailable({ count: scope?.count ?? issues.length });
  return (
    <section className="sblock" data-testid="register-report">
      <h2>
        {t('issues.register')}{' '}
        <span className="sub">
          {confirmed === undefined
            ? t('fly.report.issues', { count: scope?.count ?? issues.length })
            : t('inspection.defects', { count: confirmed })}
        </span>
      </h2>
      <p className="muted rep-note">{t('reports.register.text')}</p>
      <p className="faint small rep-note">{t('reports.brandingHint')}</p>
      {allowed && scope && (
        <p className="muted rep-note">{t(delivery ? 'delivery.scopeNote' : 'reports.scopeNote')}</p>
      )}
      {allowed && scope && (
        <label className="rep-pages">
          <span className="caps">{t('fly.report.scope')}</span>
          <select
            className="input"
            ref={selectRef}
            data-testid="register-scope"
            value={scope.id}
            onChange={(e) => {
              setChosen(e.target.value);
            }}
          >
            {scopes.map((s) => (
              <option key={s.id} value={s.id} disabled={scopeUnavailable(s) !== null}>
                {scopeLine(s)}
              </option>
            ))}
          </select>
        </label>
      )}
      {allowed ? (
        // nothing to report: greyed, with the reason of the greyed scope
        <Button
          variant="primary"
          size="md"
          icon="download"
          {...(empty ? { disabledReason: empty } : {})}
          onClick={() => {
            runExportAction('report-pdf', { issueIds: scope?.issueIds });
          }}
        >
          {t('reports.register.export')}
        </Button>
      ) : (
        <p className="faint small">{t('reports.noPdf')}</p>
      )}
    </section>
  );
}

/** Customer reports: the volumetric report, offered when the project has stockpile volumes. */
function CustomerReports(props: { open: boolean; onOpen: () => void }) {
  return (
    <section className="sblock" data-testid="customer-reports">
      <h2>{t('vreport.block')}</h2>
      <h3 className="caps rep-sub">{t('vreport.title')}</h3>
      <p className="muted rep-note">{t('vreport.text')}</p>
      <div className="rep-acts">
        <button
          type="button"
          className="btn"
          aria-pressed={props.open}
          data-testid="open-volumetric-report"
          onClick={props.onOpen}
        >
          <Icon name="report" size={14} />
          {t('vreport.open')}
        </button>
      </div>
    </section>
  );
}

function ReportList(props: {
  files: ReportFile[] | null;
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  if (props.files === null)
    return <p className="muted rep-note">{t('reports.delivered.looking')}</p>;
  if (props.files.length === 0)
    return <p className="muted rep-note">{t('reports.delivered.none')}</p>;
  return (
    <ul className="rep-files" aria-label={t('reports.delivered.label')}>
      {props.files.map((f) => (
        <li key={f.path}>
          <button
            type="button"
            className={`rep-file${props.selected === f.path ? ' on' : ''}`}
            aria-current={props.selected === f.path ? 'true' : undefined}
            onClick={() => {
              props.onSelect(f.path);
            }}
          >
            <Icon name="report" size={16} />
            <span className="rep-file-name">{f.name.replace(/\.pdf$/i, '')}</span>
            <span className="mono muted">{formatBytes(f.sizeBytes)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The survey and run sections the open project has data for (null while they are read), so the
 * Reports screen offers no landfill, haul-road or hydrology section to a project without any; and
 * the project's survey measurements (for the customer reports).
 */
function useSurveyData(projectId: string | null): {
  sections: ReportSectionId[] | null;
  measurements: SurveyMeasurement[];
} {
  const req = { projectId: projectId ?? '' };
  const measurements = useCall(
    'survey:readMeasurements',
    { ...req, verificationOnly: true },
    projectId,
  );
  const settings = useCall('survey:readSettings', req, projectId);
  const templates = useCall('survey:readTemplates', req, projectId);
  const haul = useCall('survey:readHaulRuns', req, projectId);
  const hydro = useCall('survey:readHydroRuns', req, projectId);
  const ok = <T,>(r: { ok: true; value: T } | { ok: false }) => (r.ok ? r.value : null);
  const read = measurements ? ok(measurements) : null;
  const list = read?.ok ? read.file.measurements : [];
  if (!measurements || !settings || !templates || !haul || !hydro)
    return { sections: null, measurements: list };
  const s = ok(settings);
  const tpl = ok(templates);
  const h = ok(haul);
  const y = ok(hydro);
  const sections = sectionsWithData({
    measurements: list,
    settings: s?.ok ? s.settings : defaultSurveySettings(),
    templates: tpl?.ok ? tpl.project : null,
    haulRuns: h?.ok ? h.runs.length : 0,
    hydroRuns: y?.ok ? y.runs.length : 0,
  });
  return { sections, measurements: list };
}

function DeliveredInspection({
  projectId,
  delivery,
}: {
  projectId: string;
  delivery: NonNullable<PackageHeader['delivery']>;
}) {
  const attachments = useCall('delivery:attachments', { projectId }, projectId);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const result = attachments?.ok ? attachments.value : attachments;
  const save = async (file: string) => {
    setSaving(true);
    setStatus('');
    setError('');
    const response = await bridge.call('delivery:save', {
      projectId,
      key: '00000000-0000-4000-8000-000000000000',
      file,
    });
    setSaving(false);
    if (!response.ok) setError(response.error);
    else if (!response.value.ok) setError(response.value.error);
    else
      setStatus(
        response.value.canceled
          ? t('delivery.cancelled')
          : t('delivery.saved', { path: response.value.path ?? '' }),
      );
  };
  return (
    <section className="sblock dv-player" data-testid="delivery-player">
      <h2>{t('delivery.revision', { reportId: delivery.reportId, number: delivery.revision })}</h2>
      <p className="muted rep-note">
        {t('delivery.playerIssued', { date: formatDate(delivery.issuedAt) })}
      </p>
      {delivery.omitted.length > 0 && (
        <details data-testid="delivery-player-omitted">
          <summary>
            {t('delivery.omitted')} ({delivery.omitted.length})
          </summary>
          <ul className="dv-scroll">
            {delivery.omitted.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </details>
      )}
      {result?.ok &&
        result.files.map((file, index) => (
          <button
            type="button"
            className="btn sm dv-attachment"
            key={file}
            disabled={saving}
            data-testid={'delivery-player-save-' + String(index)}
            aria-label={t('delivery.save', { name: file })}
            onClick={() => {
              void save(file);
            }}
          >
            <Icon name="download" size={14} />
            <span>{file}</span>
          </button>
        ))}
      {result && !result.ok && (
        <p className="warn" role="alert">
          {result.error}
        </p>
      )}
      {error && (
        <p className="warn" role="alert">
          {error}
        </p>
      )}
      {(saving || status) && (
        <p className="muted rep-note" role="status">
          {saving ? t('delivery.saving') : status}
        </p>
      )}
    </section>
  );
}

export function ReportsScreen() {
  const project = useWorkspace((s) => s.project);
  const issues = useWorkspace((s) => s.issues);
  const pkg = useShell((s) => s.pkg);
  const roadOpen = useRoad((s) => s.status === 'ready' || s.status === 'setup');
  const listed = useCall('report:list', { projectId: project?.id ?? '' }, project?.id ?? null);
  const survey = useSurveyData(project?.id ?? null);
  const withData = survey.sections;
  const companyName = useShell((s) => s.settings.reportBranding?.companyName);
  const volumetricFor = useStore(volumetricView, (s) => s.openFor);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [textOpen, setTextOpen] = useState(false);
  const [deliveryFor, setDeliveryFor] = useState<string | null>(null);
  const readOnly = useAnnotateReadOnly();
  const auditOpen = useAuditOpen();
  const scopes = useReportScopes();
  const selectRef = useRef<HTMLSelectElement>(null);
  const [choice, setChoice] = useState<{ project: string; id: string } | null>(null);
  const registerScope = scopeChoice(
    scopes,
    choice?.project === project?.id ? choice?.id : ALL_SPACES,
  );
  if (!project)
    return (
      <>
        <PageHeader heading="nav.reports" />
        <NoProject view={t('nav.reports')} />
      </>
    );
  const files = listed === null ? null : listed.ok ? listed.value.files : [];
  const selected = picked[project.id] ?? files?.[0]?.path ?? null;
  const file = files?.find((f) => f.path === selected) ?? null;
  const models = project.manifest.severityModels;
  const allowRegister = actionAllowed('report-pdf', pkg);
  const delivered = pkg?.header.readOnly ? pkg.header.delivery : undefined;
  const delivery =
    !pkg && !readOnly && !!project.root && deliveryRooms(project.manifest).length > 0;
  const selectedIds = registerScope?.issueIds ? new Set(registerScope.issueIds) : null;
  const included = selectedIds ? issues.filter((issue) => selectedIds.has(issue.id)) : issues;
  const { reportable, review } = inspectionScope(project.manifest, included);
  // the volumetric report: offered for stockpile volumes; its editor stays open across screens
  const volumetricOffered = reportPiles(survey.measurements).length > 0;
  const volumetricOpen = volumetricOffered && volumetricFor === project.id;

  const page = (
    <FocusZone kind="report" className="screen reports" aria-label={t('nav.reports')}>
      <h1 className="sr-only">{t('nav.reports')}</h1>
      <aside className="rep-side" aria-label={t('reports.files.label')}>
        <div className="panel-h">
          <h2>
            <Icon name="report" size={14} />
            {t('nav.reports')}
          </h2>
          <span className="sub">{project.manifest.name}</span>
        </div>
        <ReportReview
          issues={included}
          scope={
            registerScope?.label ??
            (review ? '' : t('fly.report.issues', { count: included.length }))
          }
          acrossSpaces={registerScope?.id === ALL_SPACES}
          {...(allowRegister && registerScope
            ? { chooseScope: () => selectRef.current?.focus() }
            : {})}
        />
        <div className="rep-side-in">
          {pkg && delivered && (
            <DeliveredInspection key={pkg.file} projectId={project.id} delivery={delivered} />
          )}
          {delivery && (
            <section className="sblock">
              <button
                type="button"
                className="btn primary"
                data-testid="prepare-delivery"
                onClick={() => {
                  setDeliveryFor(project.id);
                }}
              >
                <Icon name="box" size={14} />
                {t('delivery.title')}
              </button>
              <p className="muted rep-note">{t('delivery.start')}</p>
            </section>
          )}
          <section className="sblock">
            <h2>{t('reports.delivered')}</h2>
            <ReportList
              files={files}
              selected={selected}
              onSelect={(path) => {
                setPicked({ ...picked, [project.id]: path });
              }}
            />
          </section>
          <ProjectReport
            allowed={actionAllowed('house-pdf', pkg)}
            sections={offeredSections(withData)}
            empty={exportUnavailable('house-pdf', project.manifest, issues) !== null}
            defaultPages={defaultIssuePages(
              houseKind(project.manifest, issues, roadOpen ? { road: true } : {}),
            )}
            besideVolumetric={volumetricOffered}
            onText={() => {
              closeAuditTrail();
              closeVolumetricEditor();
              setTextOpen(true);
            }}
          />
          {volumetricOffered && (
            <CustomerReports
              open={volumetricOpen}
              onOpen={() => {
                closeAuditTrail();
                setTextOpen(false);
                openVolumetricEditor(project.id);
              }}
            />
          )}
          <section className="sblock" data-testid="audit-trail-section">
            <h2>{t('audit.title')}</h2>
            <p className="muted rep-note">{t('audit.reports.text')}</p>
            <button
              type="button"
              className="btn"
              aria-pressed={auditOpen}
              data-testid="open-audit-trail"
              onClick={() => {
                setTextOpen(false);
                closeVolumetricEditor();
                openAuditTrail();
              }}
            >
              <Icon name="history" size={14} />
              {t('audit.open')}
            </button>
          </section>
          <SignOff readOnly={Boolean(pkg)} />
          <IssueRegister
            allowed={allowRegister}
            delivery={delivery}
            scopes={scopes}
            scope={registerScope}
            selectRef={selectRef}
            setChosen={(id) => {
              setChoice({ project: project.id, id });
            }}
          />
          {!pkg && (
            <section className="sblock">
              <h2>{t('reports.package.title')}</h2>
              <p className="muted rep-note">{t('reports.package.text')}</p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  shell.getState().setExportFor(project.id);
                }}
                data-testid="export-package"
              >
                <Icon name="download" size={14} />
                {t('library.menu.export')}
              </button>
            </section>
          )}
          {pkg && (
            <section className="sblock">
              <h2>{t('package.extract.title')}</h2>
              <p className="muted rep-note">{t('package.extract.text')}</p>
              <ExtractPackage projectId={project.id} pkg={pkg} />
            </section>
          )}
          <section className="sblock">
            <h2>
              {review?.confirmed === reportable.length
                ? t('inspection.defectsLabel')
                : t('reports.byStatus')}
            </h2>
            <div className="stat-row">
              {STATUSES.map((s) => (
                <div key={s} className="stat">
                  <span className="v mono">{reportable.filter((i) => i.status === s).length}</span>
                  <span className="k">{tk(`card.status.${s}`)}</span>
                </div>
              ))}
            </div>
          </section>
          {models.map((m) => {
            const assigned = reportable.filter((i) => i.severityModelId === m.id);
            const graded = assigned.filter((i) => i.severity !== 'uncertain');
            const unrated = assigned.length - graded.length;
            const max = Math.max(
              1,
              ...m.levels.map((l) => graded.filter((i) => i.severity === l.value).length),
            );
            return (
              <section key={m.id} className="sblock">
                <h2>
                  {m.name}{' '}
                  <span className="sub">
                    {t('reports.graded', { count: graded.length })}
                    {unrated > 0 && ' · ' + t('fly.report.reviewUnrated', { number: unrated })}
                  </span>
                </h2>
                <div className="sev-dist">
                  {[...m.levels].reverse().map((l) => {
                    const n = graded.filter((i) => i.severity === l.value).length;
                    return (
                      <div key={l.value} className="sd-row">
                        <SevChip color={l.color}>
                          {l.value} {l.label}
                        </SevChip>
                        <span className="bar">
                          <i
                            style={{ width: `${String((n / max) * 100)}%`, background: l.color }}
                          />
                        </span>
                        <span className="mono">{n}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </aside>
      <section className="rep-view" aria-label={t('reports.viewer.label')}>
        {auditOpen ? (
          <AuditScreen key={project.id} projectId={project.id} onClose={closeAuditTrail} />
        ) : volumetricOpen ? (
          <VolumetricEditor
            key={project.id}
            projectId={project.id}
            customer={project.manifest.customer}
            companyName={companyName}
            measurements={survey.measurements}
            exportsAllowed={actionAllowed('volumetric-pdf', pkg)}
            onClose={closeVolumetricEditor}
          />
        ) : textOpen ? (
          <NarrativeEditor
            key={project.id}
            onClose={() => {
              setTextOpen(false);
            }}
          />
        ) : file ? (
          <PdfViewer
            key={file.path}
            url={assetUrl(project.id, { path: file.path })}
            title={file.name}
          />
        ) : (
          <div className="side-empty">
            <Icon name="report" size={20} />
            <p>
              {files?.length === 0
                ? t(delivered ? 'delivery.noPdf' : 'reports.viewer.none')
                : t('reports.viewer.pick')}
            </p>
            {!delivered && allowRegister && registerScope && files?.length === 0 && (
              <div className="rep-preview" data-testid="register-preview">
                <h2>{t('issues.register')}</h2>
                <p aria-live="polite">{scopeLine(registerScope)}</p>
                <p className="muted">
                  {review ? (
                    t('inspection.evidence', { ...review })
                  ) : (
                    <>
                      {t('fly.report.reviewDrafts', {
                        count: included.filter((i) => i.status === 'draft').length,
                      })}
                      {' · '}
                      {t('fly.report.reviewUnrated', {
                        number: included.filter((i) => i.severity === 'uncertain').length,
                      })}
                    </>
                  )}
                </p>
                <button type="button" className="btn sm" onClick={() => selectRef.current?.focus()}>
                  {t('fly.report.chooseScope')}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </FocusZone>
  );
  return (
    <>
      <PageHeader heading="nav.reports" />
      {page}
      {delivery && deliveryFor === project.id && (
        <DeliveryDialog
          key={project.id}
          projectId={project.id}
          manifest={project.manifest}
          issues={issues}
          scope={registerScope?.id ?? ALL_SPACES}
          onClose={() => {
            setDeliveryFor(null);
          }}
        />
      )}
    </>
  );
}
