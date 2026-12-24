import { isAnnotateReadOnly, issueEditor } from '@aio/annotate';
import { getActiveStage, onActiveScene } from '@aio/engine';
import { spaceOfIssue, type InspectionLocator as Locator, type Issue } from '@aio/schema';
import { Tip, toast, useT } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { inspectionPin, matchingSavedView, savedViewFits } from '../reportPage/locatorPose';
import { activeSpaceNow } from '../spaces/activeSpace';
import { annotateStage, useAnnotateStage } from '../workspace/workbench/benches/annotateStage';
import './inspectionLocator.css';

const fields = ['component', 'landmark', 'station'] as const;
type Field = (typeof fields)[number];
interface Finding {
  seq: number;
  id: string;
}

function current({ seq, id }: Finding) {
  const ws = workspace.getState();
  if (seq !== ws.openSeq || !ws.project) return;
  const issue = ws.issues.find((i) => i.id === id);
  if (issue?.external) return { issue, project: ws.project };
}

/** A field blur and a neighbouring camera or evidence click can share a render. */
function change(ref: Finding, patch: Locator) {
  const live = current(ref);
  if (!live || isAnnotateReadOnly()) return;
  const review = live.issue.inspectionReview;
  const locator = { ...review?.locator, ...patch };
  const result = issueEditor.update(ref.id, {
    inspectionReview: {
      ...review,
      locator: Object.values(locator).some(Boolean) ? locator : undefined,
    },
  });
  if (!result.ok) toast(result.error, { tone: 'error' });
}

function Reference({ seq, id, field, saved }: Finding & { field: Field; saved: string }) {
  const t = useT();
  const draft = useRef<string | undefined>(undefined);
  const save = useCallback(() => {
    const value = draft.current?.trim();
    draft.current = undefined;
    if (value !== undefined && value !== saved)
      change({ seq, id }, { [field]: value || undefined });
  }, [seq, id, field, saved]);
  // Keyboard navigation can replace the card without first blurring its active input.
  useLayoutEffect(() => save, [save]);
  return (
    <label className="ic-locator-field">
      <span>{t(`inspectionLocator.${field}`)}</span>
      <input
        className="input sm"
        data-testid={'inspection-' + field}
        defaultValue={saved}
        maxLength={160}
        placeholder={t(`inspectionLocator.${field}Hint`)}
        onChange={(e) => {
          draft.current = e.currentTarget.value;
        }}
        onBlur={save}
      />
    </label>
  );
}

export function InspectionLocator({
  issue,
  readOnly,
  inScene,
}: {
  issue: Issue;
  readOnly: boolean;
  inScene: boolean;
}) {
  const t = useT();
  const project = useWorkspace((s) => s.project);
  const seq = useWorkspace((s) => s.openSeq);
  const displayedStage = useSyncExternalStore(onActiveScene, getActiveStage, getActiveStage);
  const show3d = useAnnotateStage((s) => s.show3d);
  const [outside, setOutside] = useState(false);
  if (!project || !issue.external) return null;
  const ref = { seq, id: issue.id };
  const locator = issue.inspectionReview?.locator;
  const pin = inspectionPin(project.manifest, issue);
  const view = locator?.view;
  const saved = !!pin && matchingSavedView(view, pin.layer, pin.position);
  if (readOnly && !saved && !fields.some((k) => locator?.[k])) return null;
  const ready = inScene && show3d && displayedStage?.projectId === project.id;

  function camera(action: 'save' | 'show' | 'reset') {
    const now = current(ref);
    const stage = getActiveStage();
    if (!now || !ready || stage !== displayedStage || !annotateStage.getState().show3d) return;
    const { manifest } = now.project;
    const point = inspectionPin(manifest, now.issue);
    if (!point || spaceOfIssue(manifest, now.issue) !== activeSpaceNow()) return;
    setOutside(false);
    const previous = now.issue.inspectionReview?.locator?.view;
    if (action === 'show') {
      if (!matchingSavedView(previous, point.layer, point.position)) return;
      stage.camera.fov = previous.fov ?? 40;
      stage.camera.updateProjectionMatrix();
      stage.restoreView({ position: previous.eye, target: previous.target });
    } else if (action === 'reset') {
      change(ref, { view: undefined });
    } else {
      const { position: eye, target } = stage.saveView();
      const next = { ...point, eye, target, fov: stage.camera.fov };
      if (!savedViewFits(next)) setOutside(true);
      else change(ref, { view: next });
    }
  }

  return (
    <section
      className="ic-locator"
      data-testid="inspection-locator"
      aria-label={t('inspectionLocator.title')}
    >
      <strong>{t('inspectionLocator.title')}</strong>
      {fields.map((field) => {
        const value = locator?.[field] ?? '';
        return readOnly ? (
          value && (
            <div key={field} className="ic-locator-field">
              <span>{t(`inspectionLocator.${field}`)}</span>
              <span>{value}</span>
            </div>
          )
        ) : (
          <Reference
            key={JSON.stringify([seq, field, value])}
            {...ref}
            field={field}
            saved={value}
          />
        );
      })}
      {pin && (saved || !readOnly) && (
        <>
          <span className="ic-locator-hint" role="status">
            {t(
              saved
                ? 'inspectionLocator.saved'
                : view
                  ? 'inspectionLocator.changed'
                  : ready
                    ? 'inspectionLocator.frame'
                    : 'inspectionLocator.scene',
            )}
          </span>
          {ready && (
            <div className="ic-locator-actions">
              {!readOnly && (
                <Tip content={t('inspectionLocator.saveTip')} placement="top">
                  <button
                    type="button"
                    className="btn sm"
                    data-testid="inspection-save-view"
                    onClick={() => {
                      camera('save');
                    }}
                  >
                    {t(saved ? 'inspectionLocator.update' : 'inspectionLocator.save')}
                  </button>
                </Tip>
              )}
              {saved && (
                <Tip content={t('inspectionLocator.showTip')} placement="top">
                  <button
                    type="button"
                    className="btn sm"
                    data-testid="inspection-show-view"
                    onClick={() => {
                      camera('show');
                    }}
                  >
                    {t('inspectionLocator.show')}
                  </button>
                </Tip>
              )}
              {view && !readOnly && (
                <Tip content={t('inspectionLocator.resetTip')} placement="top">
                  <button
                    type="button"
                    className="btn sm ghost"
                    data-testid="inspection-reset-view"
                    onClick={() => {
                      camera('reset');
                    }}
                  >
                    {t('inspectionLocator.reset')}
                  </button>
                </Tip>
              )}
            </div>
          )}
          {ready && outside && (
            <span className="ie-warning" role="alert">
              {t('inspectionLocator.outside')}
            </span>
          )}
        </>
      )}
    </section>
  );
}
