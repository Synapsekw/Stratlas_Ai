import type { InspectionDeliveryRevision, IpcResponse, Issue, ProjectManifest } from '@aio/schema';
import { Dialog, Icon, useT } from '@aio/ui';
import { useEffect, useRef, useState } from 'react';
import { readableError, type Res } from '../bridge';
import { prepareIssueExport } from '../exports/savedIssues';
import { validatePassphrase } from '../packageModel';
import { bridge } from '../shell';
import {
  defaultOptions,
  DeliveryOptions,
  PreviewFiles,
  RevisionFiles,
  type InspectionPreview,
} from './DeliveryOptions';
import { DeliveryScope, reportSeries, useDeliveryScope } from './DeliveryScope';
import './delivery.css';

type Pending = 'issuing' | 'previewing' | 'exporting' | 'saving' | 'loading';
interface Props {
  projectId: string;
  manifest: ProjectManifest;
  issues: Issue[];
  scope: string;
  onClose: () => void;
}

function checked<T extends { ok: true }>(result: Res<T | { ok: false; error: string }>): T {
  if (!result.ok) throw new Error(result.error);
  if (!result.value.ok) throw new Error(result.value.error);
  return result.value;
}

export function DeliveryDialog({ projectId, manifest, issues, scope, onClose }: Props) {
  const t = useT();
  const draft = useDeliveryScope(manifest, issues, scope);
  const [history, setHistory] = useState<InspectionDeliveryRevision[]>([]);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<Pending | null>('loading');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [options, setOptions] = useState(defaultOptions);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [preview, setPreview] = useState<InspectionPreview | null>(null);
  const [refresh, setRefresh] = useState(0);
  const choice = useRef<HTMLSelectElement>(null);
  const record = history.find((r) => r.key === key);
  useEffect(() => {
    if (key) choice.current?.focus();
  }, [key]);
  const current = record?.state === 'current';
  const passError = options.encrypted ? validatePassphrase(pass, again) : null;

  useEffect(() => {
    let active = true;
    void bridge.call('delivery:list', { projectId }).then((result) => {
      if (!active) return;
      setBusy(null);
      if (!result.ok) setError(result.error);
      else if (!result.value.ok) setError(result.value.error);
      else setHistory(result.value.revisions);
    });
    return () => {
      active = false;
    };
  }, [projectId, refresh]);

  function clear() {
    setPreview(null);
    setStatus('');
    setError('');
  }
  function change(next: string) {
    clear();
    setKey(next);
    setOptions(defaultOptions);
    setPass('');
    setAgain('');
    draft.setConfirmed(false);
    choice.current?.focus();
  }
  async function perform(phase: Pending, action: () => Promise<void>) {
    if (busy) return;
    setBusy(phase);
    setStatus('');
    setError('');
    try {
      await action();
    } catch (e) {
      setError(readableError(e));
      setPreview(null);
    } finally {
      setBusy(null);
    }
  }
  async function saved(ids: string[]) {
    const result = await prepareIssueExport(projectId, ids);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  }
  const issue = () =>
    perform('issuing', async () => {
      if (draft.blocked) return;
      const request = draft.request;
      const issueRevision = await saved(request.issueIds);
      const { revision } = checked(
        await bridge.call('delivery:issue', { projectId, ...request, issueRevision }),
      );
      setHistory([
        revision,
        ...history.map((r) =>
          reportSeries(r.reportId) === reportSeries(revision.reportId)
            ? { ...r, state: 'superseded' as const }
            : r,
        ),
      ]);
      change(revision.key);
      setStatus(t('delivery.issued'));
    });
  const savedPath = (result: Res<IpcResponse<'delivery:save'>>) => {
    const reply = checked(result);
    setStatus(
      reply.canceled ? t('delivery.cancelled') : t('delivery.saved', { path: reply.path ?? '' }),
    );
    return !reply.canceled;
  };
  const save = (file: string) =>
    perform('saving', async () => {
      savedPath(await bridge.call('delivery:save', { projectId, key, file }));
    });
  const inspect = () =>
    perform('previewing', async () => {
      if (!record || !current) return;
      const issueRevision = await saved(record.issueIds);
      setPreview(
        checked(await bridge.call('delivery:preview', { projectId, key, issueRevision, options })),
      );
    });
  const deliver = () =>
    perform('exporting', async () => {
      if (!record || !current || !preview || preview.missing.length || passError) return;
      const issueRevision = await saved(record.issueIds);
      const result = await bridge.call('delivery:export', {
        projectId,
        key,
        issueRevision,
        options,
        token: preview.token,
        ...(options.encrypted ? { passphrase: pass } : {}),
      });
      if (savedPath(result)) {
        setPass('');
        setAgain('');
      }
    });
  const note = busy
    ? t(`delivery.${busy}`)
    : error ||
      status ||
      (record ? (current && !preview ? t('delivery.previewRequired') : '') : draft.blocked);

  return (
    <Dialog
      open
      size="lg"
      className="dv-dialog"
      testId="delivery-panel"
      title={t('delivery.title')}
      description={manifest.name}
      hideClose={!!busy && busy !== 'loading'}
      dismissable={false}
      onClose={() => {
        if (!busy || busy === 'loading') onClose();
      }}
      footer={
        <>
          <span
            className={'grow dv-status ' + (error ? 'danger' : 'muted')}
            role={error ? 'alert' : 'status'}
            data-testid={error ? 'delivery-error' : 'delivery-status'}
          >
            {note}
          </span>
          {error && (
            <button
              type="button"
              className="btn ghost"
              data-testid="delivery-refresh"
              onClick={() => {
                clear();
                setBusy('loading');
                setRefresh((n) => n + 1);
              }}
            >
              {t('delivery.refresh')}
            </button>
          )}
          {!record ? (
            <button
              type="button"
              className="btn primary"
              data-testid="delivery-issue"
              disabled={!!busy || !!draft.blocked}
              onClick={() => void issue()}
            >
              {t('delivery.issue')}
            </button>
          ) : (
            current && (
              <>
                <button
                  type="button"
                  className={preview ? 'btn' : 'btn primary'}
                  data-testid="delivery-preview"
                  disabled={!!busy}
                  onClick={() => void inspect()}
                >
                  {t('delivery.preview')}
                </button>
                <button
                  type="button"
                  className={preview ? 'btn primary' : 'btn'}
                  data-testid="delivery-export"
                  disabled={!!busy || !!passError || !preview || !!preview.missing.length}
                  onClick={() => void deliver()}
                >
                  <Icon name="download" size={14} />
                  {t('delivery.export')}
                </button>
              </>
            )
          )}
        </>
      }
    >
      <fieldset className="dv-form" disabled={!!busy} aria-busy={!!busy}>
        <div className="dv-line">
          <label className="dv-field dv-history">
            {t('delivery.history')}
            <select
              ref={choice}
              className="input"
              data-testid="delivery-revision"
              value={record?.key ?? ''}
              onChange={(e) => {
                change(e.target.value);
              }}
            >
              <option value="">{t('delivery.new')}</option>
              {history.map((r) => (
                <option key={r.key} value={r.key}>
                  {t('delivery.revision', { reportId: r.reportId, number: r.revision })} ·{' '}
                  {t(`delivery.${r.state}`)}
                </option>
              ))}
            </select>
          </label>
          {record && (
            <button
              type="button"
              className="btn"
              data-testid="delivery-new"
              onClick={() => {
                draft.reset(record);
                change('');
              }}
            >
              {t('delivery.revise')}
            </button>
          )}
        </div>
        {record ? (
          <>
            <RevisionFiles
              revision={record}
              manifest={manifest}
              issues={issues}
              save={(file) => void save(file)}
            />
            {current && (
              <>
                <DeliveryOptions
                  options={options}
                  setOptions={(next) => {
                    clear();
                    setOptions(next);
                    if (!next.encrypted) {
                      setPass('');
                      setAgain('');
                    }
                  }}
                  pass={pass}
                  setPass={setPass}
                  again={again}
                  setAgain={setAgain}
                  passError={passError}
                />
                {preview && <PreviewFiles preview={preview} />}
              </>
            )}
          </>
        ) : (
          <div
            className="dv-form"
            onChangeCapture={() => {
              draft.setConfirmed(false);
              setError('');
              setStatus('');
            }}
          >
            <DeliveryScope scope={draft} history={history} />
          </div>
        )}
      </fieldset>
    </Dialog>
  );
}
