import {
  DEFAULT_PACKAGE_EXPORTS,
  type InspectionDeliveryOptions,
  type InspectionDeliveryRevision,
  type IpcResponse,
  type ProjectManifest,
  type Issue,
} from '@aio/schema';
import { Icon, formatBytes, formatDate, useT } from '@aio/ui';
import { useEffect, useRef } from 'react';
import { EXPORT_CHOICES } from '../packageModel';

export type InspectionPreview = Extract<IpcResponse<'delivery:preview'>, { ok: true }>;
const documents = ['projectPdf', 'registerPdf', 'issuesCsv', 'measurementsCsv'] as const;
const media = ['photos', 'videos', 'clouds', 'paths', 'measurements'] as const;
export const defaultOptions: InspectionDeliveryOptions = {
  photos: true,
  videos: true,
  clouds: true,
  paths: true,
  measurements: true,
  projectPdf: true,
  registerPdf: true,
  issuesCsv: true,
  measurementsCsv: true,
  exports: [...DEFAULT_PACKAGE_EXPORTS],
  allowAi: false,
  encrypted: false,
};

export function RevisionFiles({
  revision,
  save,
  manifest,
  issues,
}: {
  revision: InspectionDeliveryRevision;
  save: (file: string) => void;
  manifest: ProjectManifest;
  issues: Issue[];
}) {
  const t = useT();
  const labels = new Map(issues.map((i) => [i.id, i.code]));
  const spaces = revision.spaceIds
    .map((id) => manifest.spaces?.find((r) => r.id === id)?.name ?? id)
    .join(', ');
  return (
    <section className="dv-section">
      <h3>{t('delivery.record', { date: formatDate(revision.issuedAt), spaces })}</h3>
      <p>{revision.reason}</p>
      <p className="muted">
        {t('delivery.issuedBy', {
          preparer: revision.preparedBy,
          reviewer: revision.reviewedBy,
          approver: revision.approvedBy,
        })}
      </p>
      <details>
        <summary>
          {t('delivery.issuedFindings')} ({revision.issueIds.length})
        </summary>
        <p className="mono">{revision.issueIds.map((id) => labels.get(id) ?? id).join(', ')}</p>
      </details>
      {revision.exceptions.length > 0 && (
        <details>
          <summary>
            {t('delivery.review')} ({revision.exceptions.length})
          </summary>
          <ul className="dv-scroll">
            {revision.exceptions.map((text, index) => (
              <li key={index}>{text}</li>
            ))}
          </ul>
        </details>
      )}
      {revision.state === 'current' ? (
        <>
          <h3>{t('delivery.attachments')}</h3>
          <div className="dv-grid">
            {revision.files.map((file, i) => (
              <button
                type="button"
                key={file}
                className="btn sm dv-attachment"
                data-testid={'delivery-save-' + String(i)}
                aria-label={t('delivery.save', { name: file })}
                onClick={() => {
                  save(file);
                }}
              >
                <Icon name="download" size={14} />
                <span>{file}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="notice warn" role="status">
          {t('delivery.retired')}
        </p>
      )}
    </section>
  );
}

interface OptionsProps {
  options: InspectionDeliveryOptions;
  setOptions: (options: InspectionDeliveryOptions) => void;
  pass: string;
  again: string;
  setPass: (v: string) => void;
  setAgain: (v: string) => void;
  passError: string | null;
}
export function DeliveryOptions({
  options,
  setOptions,
  pass,
  again,
  setPass,
  setAgain,
  passError,
}: OptionsProps) {
  const t = useT();
  const check = (key: Exclude<keyof InspectionDeliveryOptions, 'exports'>) => (
    <label className="dv-check" key={key}>
      <input
        type="checkbox"
        data-testid={'delivery-' + key}
        checked={options[key]}
        onChange={(e) => {
          setOptions({ ...options, [key]: e.target.checked });
        }}
      />
      {t(`delivery.${key}`)}
    </label>
  );
  return (
    <>
      <section className="dv-section">
        <h3>{t('delivery.media')}</h3>
        <div className="dv-grid">
          <div>{documents.map(check)}</div>
          <div>{media.map(check)}</div>
        </div>
        <p className="muted">{t('delivery.disclosure')}</p>
      </section>
      <section className="dv-section">
        <h3>{t('delivery.access')}</h3>
        <p className="muted">{t('delivery.readOnly')}</p>
        <div className="dv-grid">
          {EXPORT_CHOICES.map(({ kind, label }) => (
            <label key={kind} className="dv-check">
              <input
                type="checkbox"
                data-testid={'delivery-export-' + kind}
                checked={options.exports.includes(kind)}
                onChange={(e) => {
                  setOptions({
                    ...options,
                    exports: e.target.checked
                      ? [...options.exports, kind]
                      : options.exports.filter((k) => k !== kind),
                  });
                }}
              />
              {label}
            </label>
          ))}
          {check('allowAi')}
        </div>
        {check('encrypted')}
        {options.encrypted && (
          <>
            <div className="dv-grid">
              <label className="dv-field">
                {t('delivery.passphrase')}
                <input
                  autoComplete="new-password"
                  className="input"
                  type="password"
                  data-testid="delivery-passphrase"
                  value={pass}
                  onChange={(e) => {
                    setPass(e.target.value);
                  }}
                />
              </label>
              <label className="dv-field">
                {t('delivery.confirm')}
                <input
                  autoComplete="new-password"
                  className="input"
                  type="password"
                  data-testid="delivery-confirm"
                  value={again}
                  onChange={(e) => {
                    setAgain(e.target.value);
                  }}
                />
              </label>
            </div>
            {passError && (
              <p className="warn" role="status">
                {passError}
              </p>
            )}
          </>
        )}
      </section>
    </>
  );
}

export function PreviewFiles({ preview }: { preview: InspectionPreview }) {
  const t = useT();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, [preview]);
  return (
    <section className="dv-section" data-testid="delivery-files">
      <h3 ref={title} tabIndex={-1}>
        {t('delivery.files')} ·{' '}
        {t('delivery.summary', {
          count: preview.files.length,
          size: formatBytes(preview.files.reduce((sum, f) => sum + f.bytes, 0)),
        })}
      </h3>
      {preview.missing.length > 0 && (
        <>
          <p className="warn" role="alert">
            {t('delivery.missing')} · {t('delivery.missingHint')}
          </p>
          <ul className="dv-scroll">
            {preview.missing.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </>
      )}
      {preview.omitted.length > 0 && (
        <>
          <p className="muted">{t('delivery.omitted')}</p>
          <ul className="dv-scroll">
            {preview.omitted.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </>
      )}
      <ul className="dv-scroll" aria-label={t('delivery.files')}>
        {preview.files.map((f) => (
          <li className="dv-file" key={f.path}>
            <span className="mono">{f.path}</span>
            <span className="muted">{formatBytes(f.bytes)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
