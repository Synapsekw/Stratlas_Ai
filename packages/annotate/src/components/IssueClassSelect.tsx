import { isLocalSpace, spaceOfIssue, type Issue, type IssueClass } from '@aio/schema';
import { t, type MessageKey } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useLayoutEffect, useRef, useState } from 'react';
import { issueEditor, useAnnotateReadOnly } from '../runtime';
import { useTaxonomy } from './common';
import { NEW_CLASS_OPTION, NewClassRow, useNewClass } from './NewClassRow';

const PRESETS: MessageKey[] = [
  'issues.class.cracking',
  'issues.class.spalling',
  'issues.class.corrosion',
  'issues.class.coating',
  'issues.class.leak',
  'issues.class.deposit',
  'issues.class.weld',
];

interface Props {
  issues: readonly Issue[];
  /** Bulk changes share the register's undo notice. A single card edits in place. */
  onAssign?: (cls: IssueClass) => void;
}

export function IssueClassSelect(props: Props) {
  const seq = useWorkspace((s) => s.openSeq);
  const readOnly = useAnnotateReadOnly();
  if (readOnly || !props.issues.length) return null;
  // A request that finishes after a room, project or selection change must not apply.
  const key = JSON.stringify([seq, props.issues.map((i) => [i.id, i.severityModelId])]);
  return <Picker key={key} {...props} />;
}

function Picker({ issues, onAssign }: Props) {
  const manifest = useWorkspace((s) => s.project?.manifest);
  const { classes, classById } = useTaxonomy();
  const { create, disabledReason } = useNewClass();
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const first = issues[0];
  if (!manifest || !first) return null;
  const inspection = issues.some(
    (i) => !!i.external || isLocalSpace(manifest, spaceOfIssue(manifest, i)),
  );
  const scale = first.severityModelId;
  const mixed = inspection && issues.some((i) => i.severityModelId !== scale);
  // A class change takes the class's scale with it. Do not reinterpret a grade on another scale.
  const target =
    inspection && !mixed
      ? manifest.classCatalogues.find(
          (c) =>
            c.assetType === 'confined-space' && c.classes.some((k) => k.severityModel === scale),
        )
      : undefined;
  const choices = inspection
    ? (target?.classes ?? classes).filter((k) => k.severityModel === scale)
    : classes;
  const add =
    target && create
      ? (label: string) => create(label, { catalogueId: target.id, severityModel: scale })
      : !inspection && onAssign
        ? create
        : null;
  const presets =
    target && add
      ? PRESETS.map((key) => t(key)).filter(
          (label) => !classes.some((c) => c.label.toLowerCase() === label.toLowerCase()),
        )
      : [];
  const assign = (cls: IssueClass) => {
    if (!active.current) return;
    setCustom(false);
    setError(null);
    if (onAssign) onAssign(cls);
    else if (cls.id !== first.classId) issueEditor.update(first.id, { classId: cls.id });
  };
  const addPreset = async (label: string) => {
    if (!add || busy) return;
    setBusy(true);
    try {
      assign(await add(label));
    } catch (e) {
      if (active.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (active.current) setBusy(false);
    }
  };
  const select = (
    <select
      className="ann-select"
      aria-label={onAssign ? 'Set class' : inspection ? t('issues.class.finding') : 'Class'}
      value={onAssign ? '' : first.classId}
      disabled={mixed || busy}
      aria-busy={busy}
      title={mixed ? t('issues.class.mixed') : undefined}
      onChange={(e) => {
        const value = e.target.value;
        setError(null);
        setCustom(value === NEW_CLASS_OPTION);
        const cls = classById.get(value);
        if (cls) assign(cls);
        else if (value.startsWith('preset:')) void addPreset(value.slice('preset:'.length));
      }}
    >
      {onAssign && <option value="">Set class</option>}
      {!onAssign && !choices.some((c) => c.id === first.classId) && (
        <option value={first.classId}>
          {classById.get(first.classId)?.label ?? first.classId}
        </option>
      )}
      {choices.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
      {presets.length > 0 && (
        <optgroup label={t('issues.class.add')}>
          {presets.map((label) => (
            <option key={label} value={`preset:${label}`}>
              {label}
            </option>
          ))}
        </optgroup>
      )}
      {add && <option value={NEW_CLASS_OPTION}>+ New class...</option>}
    </select>
  );
  return (
    <>
      {onAssign ? (
        select
      ) : (
        <label className="ann-field">
          <span>Class</span>
          {select}
        </label>
      )}
      {error && (
        <span className="ann-error" role="alert">
          {error}
        </span>
      )}
      {custom && add && (
        <NewClassRow
          startOpen
          onCreate={add}
          disabledReason={disabledReason}
          testId={onAssign ? 'register-new-class' : 'finding-new-class'}
          onCancel={() => {
            setCustom(false);
          }}
          onCreated={assign}
        />
      )}
    </>
  );
}
