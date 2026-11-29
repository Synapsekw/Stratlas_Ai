import { DEFAULT_SPACE_ID, type Space } from '@aio/schema';
import { Icon, Menu, Tip, t, toast, useT, type MenuItem, type MenuRow } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import { useRef, useState, type ReactElement } from 'react';
import { hasImportSummary } from '../flyability/summaryModel';
import { openImportSummary } from '../flyability/summaryStore';
import { useShell } from '../shell';
import { useActiveSpace } from './activeSpace';
// a new issue records its space: followed from here, as the title bar loads the crumb at start
import './issueSpaces';
// and so is what the project holds outside its spaces, which lists "Outside the spaces"
import './outsideFeed';
// and a picked issue is let go when another space comes on screen
import './selectionScope';
import { DeleteSpaceDialog, RenameSpaceDialog } from './SpaceDialogs';
import { crumbShown, spaceEditable } from './spaceModel';
import { spaceBusy, switchSpace } from './switchGuard';

/** The name the crumb shows: the space's own, or "Outside the spaces" for the implicit `main`. */
export function spaceLabel(space: Pick<Space, 'id' | 'name'>): string {
  return space.id === DEFAULT_SPACE_ID ? t('fly.space.main') : space.name;
}

/**
 * The Space crumb of the title bar, between the project and the date: the active space's name and
 * a menu of the project's spaces. Picking one scopes the scene, the Layers column, the findings
 * and the measurements; every pick goes through the one switch guard, so the space stays while a
 * tool is open. Under the spaces the menu offers, for the one on screen, What arrived (a space an
 * Inspector import made) and Rename and Delete space (never for `main`, which comes last, and not
 * in a package). Shown as soon as the project lists a space, also a single one; a project that
 * lists none has no crumb.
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
  // focus goes back to the crumb; when the only listed space was deleted the crumb is gone, and
  // the project crumb beside it takes focus instead of the page
  const focusBack = () =>
    button.current ?? document.querySelector<HTMLElement>('[data-testid="crumb-project"]');
  // a dialog outlives the crumb (deleting the only listed space leaves none, and no crumb), so it
  // is drawn beside the crumb, never inside it
  const asked = dialog?.projectId === projectId ? dialog : null;
  const dialogs =
    asked === null ? null : asked.kind === 'rename' ? (
      <RenameSpaceDialog
        projectId={projectId}
        space={asked.space}
        spaces={spaces}
        onClose={closeDialog}
        returnTo={focusBack}
      />
    ) : (
      <DeleteSpaceDialog
        projectId={projectId}
        space={asked.space}
        onClose={closeDialog}
        returnTo={focusBack}
      />
    );
  if (!crumbShown(project.manifest)) return <>{dialogs}</>;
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
  if (active) {
    const space = { id: active.id, name: active.name };
    const actions: MenuItem[] = [];
    // what its import brought can be read again at any time, in a package too
    if (hasImportSummary(active))
      actions.push({
        id: 'space-summary',
        label: t('fly.summary.title'),
        testId: 'crumb-space-summary',
        onSelect: () => {
          openImportSummary(space.id);
        },
      });
    if (!readOnly && spaceEditable(project.manifest, active.id))
      actions.push(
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
            // a tool open in this space would go on over another space's frame: it is finished
            // or closed first, as for a switch
            if (spaceBusy() !== null) {
              toast(t('fly.space.busy'), { id: 'space-busy' });
              return;
            }
            setDialog({ kind: 'delete', projectId, space });
          },
        },
      );
    if (actions.length > 0) items.push({ group: t('fly.space.actions', { name }), items: actions });
  }
  const crumb = (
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
      data-testid="crumb-space"
      onClick={() => {
        setOpen(!open);
      }}
    >
      <b dir="auto">{name}</b>
      <Icon name="chevdown" size={12} className="faint" />
    </button>
  );
  return (
    <>
      {dialogs}
      <div className="proj-wrap">
        {/* the description shows as the app's own tip; the button's name already reads it */}
        {description ? (
          <Tip content={description} repeatsName>
            {crumb}
          </Tip>
        ) : (
          crumb
        )}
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
