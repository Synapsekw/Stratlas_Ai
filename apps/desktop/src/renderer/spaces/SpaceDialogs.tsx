import { SPACE_NAME_MAX, type RemovalPlan, type Space } from '@aio/schema';
import { Dialog, Icon, formatBytes, useT } from '@aio/ui';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import '../builder/builder.css';
import '../shell/removal.css';
import { deleteSpace, planSpaceDelete, renameSpace, windowMeasurementsIn } from './spaceActions';
import { renameProblem } from './spaceModel';

/*
 * The two dialogs of the space crumb's menu: Rename space and Delete space. Delete wears the
 * removal dialog's look (`.rm-dlg`): what goes, the disk space, Cancel first. Rename uses the
 * builder's field (`.b-field`).
 */

interface SpaceDialogProps {
  projectId: string;
  space: Pick<Space, 'id' | 'name'>;
  onClose: () => void;
  /** Where focus goes back (the crumb). */
  returnTo?: () => HTMLElement | null;
}

/** "Rename space": one field with the name it has, checked against the project's other spaces. */
export function RenameSpaceDialog({
  projectId,
  space,
  spaces,
  onClose,
  returnTo,
}: SpaceDialogProps & { spaces: readonly Pick<Space, 'id' | 'name'>[] }): ReactElement {
  const t = useT();
  const [name, setName] = useState(space.name);
  const [busy, setBusy] = useState(false);
  /** Why main did not rename: its reason, or an empty string when it gave none. */
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const formId = useId();
  const takenId = useId();
  const problem = renameProblem(spaces, space.id, name);
  const cancel = () => {
    if (!busy) onClose();
  };
  const save = () => {
    if (busy || problem === 'empty' || problem === 'taken') return;
    // the name it has: nothing to do
    if (problem === 'same') {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    void renameSpace(projectId, space.id, name).then((failed) => {
      setBusy(false);
      if (failed === null) onClose();
      else setError(failed);
    });
  };
  useEffect(() => {
    input.current?.select();
  }, []);
  return (
    <Dialog
      open
      title={t('fly.space.rename.title')}
      size="sm"
      testId="space-rename-dialog"
      initialFocus={input}
      {...(returnTo ? { returnFocus: returnTo } : {})}
      onClose={cancel}
      footer={
        <>
          <button
            type="button"
            className="btn ghost"
            onClick={cancel}
            disabled={busy}
            data-testid="space-rename-cancel"
          >
            {t('remove.cancel')}
          </button>
          <button
            type="submit"
            form={formId}
            className="btn primary"
            disabled={busy || problem === 'empty' || problem === 'taken'}
            data-testid="space-rename-save"
          >
            {t('fly.space.rename.save')}
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="b-field">
          <span>{t('fly.space.rename.label')}</span>
          <input
            ref={input}
            className="input"
            type="text"
            dir="auto"
            value={name}
            maxLength={SPACE_NAME_MAX}
            aria-invalid={problem === 'taken'}
            {...(problem === 'taken' ? { 'aria-describedby': takenId } : {})}
            data-testid="space-rename-input"
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
          />
          {problem === 'taken' && (
            <span id={takenId} className="bad" role="alert" data-testid="space-rename-taken">
              {t('fly.space.rename.taken')}
            </span>
          )}
        </label>
      </form>
      {error !== null && (
        <p className="notice danger" role="alert" data-testid="space-rename-error">
          <Icon name="warn" size={14} />
          <span>
            <b>{t('fly.space.rename.failed')}</b> {error}
          </span>
        </p>
      )}
    </Dialog>
  );
}

/**
 * The lines of what goes with a space, as the plan counts them; a count of none has no line.
 * `measurements`: the count the window holds, saved or not, which is what leaves it; without it
 * the plan's count of the file stands.
 */
export function spaceDeleteLines(
  plan: RemovalPlan,
  t: ReturnType<typeof useT>,
  measurements: number | null = null,
): string[] {
  const counts = [
    ['fly.space.delete.layers', plan.layers.length],
    ['fly.space.delete.records', plan.touches.issues],
    ['fly.space.delete.measurements', measurements ?? plan.touches.measurements ?? 0],
  ] as const;
  return counts.flatMap(([key, count]) => (count > 0 ? [t(key, { count })] : []));
}

/**
 * "Delete [space]?": asks main what goes with the space, lists it (datasets, inspection records,
 * measurements) and deletes on confirm. A refused plan shows its reason and only Close.
 */
export function DeleteSpaceDialog({
  projectId,
  space,
  onClose,
  returnTo,
}: SpaceDialogProps): ReactElement {
  const t = useT();
  const [plan, setPlan] = useState<RemovalPlan | null>(null);
  /** The space's measurements in the window when the plan came, the unsaved ones too. */
  const [measured, setMeasured] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const spaceId = space.id;
  useEffect(() => {
    let live = true;
    void planSpaceDelete(spaceId, projectId).then(
      (r) => {
        if (!live) return;
        if (typeof r === 'string') setError(r);
        else {
          setMeasured(windowMeasurementsIn(projectId, spaceId));
          setPlan(r);
        }
      },
      (e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : '');
      },
    );
    return () => {
      live = false;
    };
  }, [spaceId, projectId]);
  const refused = plan?.refused ?? null;
  /** The plan could not be worked out: the error and Close, nothing to confirm. */
  const unplanned = plan === null && error !== null;
  const closeOnly = refused !== null || unplanned;
  const cancel = () => {
    if (!busy) onClose();
  };
  const confirm = () => {
    if (busy || plan === null || refused !== null) return;
    setBusy(true);
    setError(null);
    void deleteSpace(projectId, space, plan).then((failed) => {
      setBusy(false);
      if (failed === null) onClose();
      else setError(failed);
    });
  };
  // focus back on the button that is left when Close replaces Cancel or a Delete ends
  useEffect(() => {
    const root = cancelRef.current?.closest('[role="alertdialog"]');
    const active = document.activeElement;
    if (busy || !root) return;
    if (active === null || !root.contains(active) || active.matches(':disabled'))
      cancelRef.current?.focus();
  }, [closeOnly, busy]);
  const lines = plan && refused === null ? spaceDeleteLines(plan, t, measured) : [];
  return (
    <Dialog
      open
      role="alertdialog"
      className="rm-dlg"
      testId="space-delete-dialog"
      title={
        <span data-testid="space-delete-title" dir="auto">
          {unplanned
            ? t('remove.refusedTitle')
            : plan
              ? t('fly.space.delete.title', { name: space.name })
              : t('remove.loading')}
        </span>
      }
      {...(plan && refused === null ? { describedBy: 'space-delete-body' } : {})}
      hideClose
      initialFocus={cancelRef}
      {...(returnTo ? { returnFocus: returnTo } : {})}
      onClose={cancel}
      footer={
        closeOnly ? (
          <button
            ref={cancelRef}
            type="button"
            className="btn"
            onClick={onClose}
            data-testid="space-delete-close"
          >
            {t('remove.close')}
          </button>
        ) : (
          <>
            <button
              ref={cancelRef}
              type="button"
              className="btn ghost"
              onClick={cancel}
              disabled={busy}
              data-testid="space-delete-cancel"
            >
              {t('remove.cancel')}
            </button>
            {plan && (
              <button
                type="button"
                className="btn danger"
                onClick={confirm}
                disabled={busy}
                data-testid="space-delete-confirm"
              >
                <Icon name="trash" size={14} />
                {busy ? t('remove.busy') : t('fly.space.delete.confirm')}
              </button>
            )}
          </>
        )
      }
    >
      {refused !== null && (
        <p className="notice danger" role="alert" data-testid="space-delete-refused">
          <Icon name="warn" size={14} />
          <span>
            <b>{t('remove.refusedTitle')}</b> {refused}
          </span>
        </p>
      )}
      {plan && refused === null && (
        <>
          {/* the dialog is described by the sentence and by the counts of what goes */}
          <div id="space-delete-body">
            <p className="help" style={{ marginTop: 0 }}>
              {t('fly.space.delete.body')}
            </p>
            {lines.length > 0 && (
              <ul className="rm-list" data-testid="space-delete-lines">
                {lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
          {plan.files.length > 0 && plan.bytes > 0 && (
            <p className="mono small" data-testid="space-delete-space">
              {t('remove.space', { size: formatBytes(plan.bytes) })}
            </p>
          )}
        </>
      )}
      {error !== null && (
        <p className="notice danger" role="alert" data-testid="space-delete-error">
          <Icon name="warn" size={14} />
          <span>
            <b>{unplanned ? t('remove.failed') : t('fly.space.delete.failed')}</b> {error}
          </span>
        </p>
      )}
    </Dialog>
  );
}
