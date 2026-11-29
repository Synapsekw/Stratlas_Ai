import { DEFAULT_SPACE_ID, type Space } from '@aio/schema';
import { Icon, Menu, t, toast, useT, type MenuRow } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useRef, useState, type ReactElement } from 'react';
import { useShell } from '../shell';
import { useActiveSpace } from './activeSpace';
// a new issue records its space: followed from here, as the title bar loads the crumb at start
import './issueSpaces';
import { DeleteSpaceDialog, RenameSpaceDialog } from './SpaceDialogs';
import { spaceEditable } from './spaceModel';
import { switchSpace } from './switchGuard';

/** The name the crumb shows: the space's own, or "Outside the spaces" for the implicit `main`. */
export function spaceLabel(space: Pick<Space, 'id' | 'name'>): string {
  return space.id === DEFAULT_SPACE_ID ? t('fly.space.main') : space.name;
}

/**
 * The Space crumb of the title bar, between the project and the date: the active space's name and
 * a menu of the project's spaces. Picking one scopes the scene, the Layers column, the findings
 * and the measurements; every pick goes through the one switch guard, so the space stays while a
 * tool is open. Under the spaces the menu offers Rename and Delete space for the one on screen
 * (never for `main`, which comes last, and not in a package). Hidden while the project has one
 * space.
 */
export function SpaceSegment(): ReactElement | null {
  useT();
  const project = useWorkspace((s) => s.project);
  const { spaceId, spaces } = useActiveSpace();
  // a package is looked at, never changed: its spaces keep their names
  const readOnly = useShell((s) => s.pkg !== null);
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<{
    kind: 'rename' | 'delete';
    projectId: string;
    space: Pick<Space, 'id' | 'name'>;
  } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  if (!project) return null;
  const projectId = project.id;
  const closeDialog = () => {
    setDialog(null);
  };
  // a dialog outlives the crumb (deleting the second space of two leaves one, and no crumb), so
  // it is drawn beside the crumb, never inside it
  const asked = dialog?.projectId === projectId ? dialog : null;
  const dialogs =
    asked === null ? null : asked.kind === 'rename' ? (
      <RenameSpaceDialog
        projectId={projectId}
        space={asked.space}
        spaces={spaces}
        onClose={closeDialog}
        returnTo={() => button.current}
      />
    ) : (
      <DeleteSpaceDialog
        projectId={projectId}
        space={asked.space}
        onClose={closeDialog}
        returnTo={() => button.current}
      />
    );
  if (spaces.length < 2) return <>{dialogs}</>;
  const active = spaces.find((s) => s.id === spaceId);
  const name = active ? spaceLabel(active) : spaceId;
  const description = active?.description?.trim() ?? '';
  const items: MenuRow[] = spaces.map((s) => ({
    id: s.id,
    label: spaceLabel(s),
    checked: s.id === spaceId,
    radio: true,
    testId: `crumb-space-${s.id}`,
    onSelect: () => {
      if (s.id === spaceId) return;
      // a tool is open in this space: it stays, and the notice says how to go on
      if (!switchSpace(projectId, s.id)) toast(t('fly.space.busy'), { id: 'space-busy' });
    },
  }));
  if (active && !readOnly && spaceEditable(project.manifest, active.id)) {
    const space = { id: active.id, name: active.name };
    items.push({
      group: t('fly.space.actions', { name }),
      items: [
        {
          id: 'space-rename',
          label: t('fly.space.rename'),
          testId: 'crumb-space-rename',
          onSelect: () => {
            setDialog({ kind: 'rename', projectId, space });
          },
        },
        {
          id: 'space-delete',
          label: t('fly.space.delete'),
          icon: 'trash',
          danger: true,
          testId: 'crumb-space-delete',
          onSelect: () => {
            setDialog({ kind: 'delete', projectId, space });
          },
        },
      ],
    });
  }
  return (
    <>
      {dialogs}
      <div className="proj-wrap">
        <button
          ref={button}
          type="button"
          className="proj-switch"
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={
            description
              ? t('fly.space.crumbDescribed', { name, description })
              : t('fly.space.crumb', { name })
          }
          {...(description ? { title: description } : {})}
          data-testid="crumb-space"
          onClick={() => {
            setOpen(!open);
          }}
        >
          <b dir="auto">{name}</b>
          <Icon name="chevdown" size={12} className="faint" />
        </button>
        <Menu
          open={open}
          onClose={() => {
            setOpen(false);
          }}
          opener={button}
          label={t('fly.space.menu')}
          items={items}
        />
      </div>
    </>
  );
}
