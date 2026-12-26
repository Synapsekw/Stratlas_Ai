import { Icon, Menu, t, type MenuEntry } from '@aio/ui';
import { useRef, useState } from 'react';
import { useWorkspace } from '@aio/workspace';
import { useShell } from '../shell';
import {
  allowedActions,
  exportUnavailable,
  scopeUnavailable,
  type ExportAction,
  type ExportActionId,
  type ReportScope,
} from './exportModel';
import { runExportAction } from './exports';
import { useReportScopes } from './useReportScopes';

/**
 * The rows of the Export menu. An export that cannot run is greyed with its reason (as on
 * Reports). In a project with several spaces the issue register opens a submenu with its scopes:
 * the space on screen, or all spaces, and a scope that holds no issue is greyed with its reason as
 * the row's text; a project without spaces keeps the one plain row.
 */
export function exportMenuItems(
  actions: readonly ExportAction[],
  why: (id: ExportActionId) => string | null,
  scopes: readonly ReportScope[],
  run: (id: ExportActionId, issueIds?: string[]) => void,
): MenuEntry[] {
  return actions.map((a) => {
    const reason = why(a.id);
    const base = {
      id: a.id,
      label: a.label,
      icon: a.icon,
      hint: reason ?? a.hint,
      ...(reason ? { disabledReason: reason } : {}),
    };
    if (a.id !== 'report-pdf' || scopes.length === 0)
      return {
        ...base,
        onSelect: () => {
          run(a.id);
        },
      };
    return {
      ...base,
      children: scopes.map((s) => {
        // a scope with no issue is greyed, its reason in place of its count
        const empty = scopeUnavailable(s);
        return {
          id: `${a.id}:${s.id}`,
          label: s.label,
          hint:
            empty ??
            (s.confirmed === undefined
              ? t('fly.report.issues', { count: s.count })
              : t('inspection.defects', { count: s.confirmed })),
          ...(empty ? { disabledReason: empty } : {}),
          testId: `export-scope-${s.id}`,
          onSelect: () => {
            run(a.id, s.issueIds);
          },
        };
      }),
    };
  });
}

/**
 * "Export" button with every export format (Issues screen header); inside a package only the
 * exports its header allows, and no button when it allows none.
 */
export function ExportMenu() {
  const pkg = useShell((s) => s.pkg);
  const actions = allowedActions(pkg);
  const manifest = useWorkspace((s) => s.project?.manifest);
  const issues = useWorkspace((s) => s.issues);
  const scopes = useReportScopes();
  const [open, setOpen] = useState(false);
  const [legend, setLegend] = useState(true);
  const button = useRef<HTMLButtonElement>(null);

  if (!actions.length) return null;
  const items = exportMenuItems(
    actions,
    (id) => (manifest ? exportUnavailable(id, manifest, issues) : null),
    scopes,
    (id, issueIds) => {
      runExportAction(id, { legend, issueIds });
    },
  );
  if (actions.some((a) => a.id === 'snapshot'))
    items.push('separator', {
      id: 'legend',
      label: 'Legend on the 3D snapshot',
      checked: legend,
      keepOpen: true,
      onSelect: () => {
        setLegend((v) => !v);
      },
    });
  return (
    <div className="xmenu">
      <button
        ref={button}
        type="button"
        className="btn sm"
        onClick={() => {
          setOpen(!open);
        }}
      >
        <Icon name="download" size={14} />
        Export
      </button>
      <Menu
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        opener={button}
        label="Export"
        items={items}
        anchor="below"
      />
    </div>
  );
}
