import { MineFilter, useMineIssueIds } from '@aio/collab/ui';
import {
  findingLocationState,
  inspectionKind,
  isLocalSpace,
  spaceOfIssue,
  type FindingLocationState,
  type Issue,
  type IssueStatus,
} from '@aio/schema';
import { Icon, shortcutHint, t } from '@aio/ui';
import { useWorkspace } from '@aio/workspace';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { STATUS_ORDER } from '../model/ops';
import {
  issueDatasets,
  severityCounts,
  sortIssues,
  type DatasetKind,
  type IssueSortKey,
} from '../model/query';
import {
  createSearch,
  flattenGroups,
  groupIssues,
  rowWindow,
  type IssueGroupKey,
  type RegisterContext,
  type RegisterRow,
} from '../model/register';
import { filterInView, setIssueView, useIssueView } from '../model/view';
import {
  focusIssue,
  issueEditor,
  useAnnotateReadOnly,
  useAuthorInitials,
  useIssueEditorState,
  useIssueListActions,
} from '../runtime';
import { severityColor } from '../tools/mesh';
import { SeverityBadge, kindLabel, sevStyle, useTaxonomy } from './common';
import { IssueRowMenu } from './IssueRowMenu';
import { IssueClassSelect } from './IssueClassSelect';
import { AnnotateStyles } from './styles';

const DATASETS: DatasetKind[] = ['mesh', 'image', 'video', 'pointcloud', 'map', 'pano'];
const LOCATIONS: FindingLocationState[] = ['unplaced', 'unchecked', 'conflict', 'moved', 'agrees'];
const GROUPS: { key: IssueGroupKey; label: string }[] = [
  { key: 'none', label: 'No grouping' },
  { key: 'severity', label: 'By severity' },
  { key: 'class', label: 'By class' },
  { key: 'zone', label: 'By zone' },
  { key: 'status', label: 'By status' },
];
const NONE_COLLAPSED: ReadonlySet<string> = new Set();
/** Fixed row heights keep the virtual list exact (see `.ann-row` and `.ann-group`). */
const ROW_H = 48;
const HEAD_H = 30;
/** Height assumed before the list is measured (and in tests without layout). */
const FALLBACK_VIEWPORT = 600;

interface RegisterPosition {
  by: IssueGroupKey;
  keys: ReadonlySet<string>;
  moreFilters: boolean;
  scrollTop: number;
  listedSelection: string | null;
  cursor: { id: string | null; nextId: string | undefined } | undefined;
}
// Separate a temporary register (for example a report drill-down) from the original list.
// Neither a bulk selection nor an issue object belongs in a saved position.
const normalRegister = {};
const positions = new WeakMap<object, { seq: number; rooms: Map<string, RegisterPosition> }>();

/**
 * How many of the filters behind "Filters (n)" are on (the dataset and Mine), so a list cut by
 * one of them never looks whole while they are folded away.
 */
export function hiddenFilterCount(f: { dataset: DatasetKind | ''; mine: boolean }): number {
  return (f.dataset ? 1 : 0) + (f.mine ? 1 : 0);
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y for issue edits, outside text fields. */
function useUndoHotkeys() {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      // defaultPrevented: a stockpile outline being edited takes Ctrl+Z first (VolumetricStage)
      if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        if (issueEditor.undo()) e.preventDefault();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        if (issueEditor.redo()) e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}

export function SaveIndicator() {
  const { save } = useIssueEditorState();
  const text =
    save.state === 'saved'
      ? 'Saved'
      : save.state === 'pending'
        ? 'Unsaved'
        : save.state === 'saving'
          ? 'Saving'
          : 'Not saved';
  return (
    <span className="ann-save" data-state={save.state} title={save.error ?? text} role="status">
      <i />
      {text}
    </span>
  );
}

/** Scroll position and height of the list element, for the virtual row window. */
function useViewport(ref: React.RefObject<HTMLDivElement | null>, initialTop: number) {
  const [scrollTop, setScrollTop] = useState(initialTop);
  const [height, setHeight] = useState(FALLBACK_VIEWPORT);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = initialTop;
    setScrollTop(el.scrollTop);
    let frame = 0;
    const measure = () => {
      setHeight(el.clientHeight || FALLBACK_VIEWPORT);
    };
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setScrollTop(el.scrollTop);
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref, initialTop]);
  return { scrollTop, height, setScrollTop };
}

/**
 * Issue register for thousands of issues: a virtual list (only rows in view exist), indexed
 * search, filters, sort with direction, grouping by severity, class, zone or status, and bulk
 * actions on checked issues (status, class, merge duplicates), each one undo step. Selecting
 * an issue selects it in every view. In a read-only package (player mode) the register only
 * browses: no checkboxes, bulk actions, undo or save state. Owner: stream S7.
 */
/**
 * The issue list with its filters. `heading` names it in its header row (a screen that shows only the
 * register passes its own heading and `actions`, so the screen has one heading and one header row).
 */
export function IssueRegister({
  className,
  heading = 'Issues',
  headingLevel = 3,
  actions,
  issueFilter,
  onOrderChange,
  rememberFor,
  positionScope = normalRegister,
  emptyMessage,
}: {
  className?: string;
  heading?: string;
  /** The level of the heading: 2 where the register is a screen's main content. */
  headingLevel?: 2 | 3;
  actions?: ReactNode;
  /** Leaves out the issues it returns false for, before the filters and the view apply. */
  issueFilter?: (issue: Issue) => boolean;
  /** The expanded rows in navigation order, including those beyond the scroll window. */
  onOrderChange?: (ids: readonly string[], context: RegisterContext) => void;
  /** An opt-in, per-open room key. Remount when the room or temporary scope changes. */
  rememberFor?: string;
  positionScope?: object | undefined;
  /** When the host's scope itself contains no issues, before any register filters. */
  emptyMessage?: string | undefined;
}) {
  const Title = headingLevel === 2 ? 'h2' : 'h3';
  useUndoHotkeys();
  const allIssues = useWorkspace((s) => s.issues);
  const manifest = useWorkspace((s) => s.project?.manifest);
  const issues = useMemo(
    () => (issueFilter ? allIssues.filter(issueFilter) : allIssues),
    [allIssues, issueFilter],
  );
  const selection = useWorkspace((s) => s.selection);
  const { classById, modelById, classes } = useTaxonomy();
  const editor = useIssueEditorState();
  const readOnly = useAnnotateReadOnly();
  const initialsOf = useAuthorInitials();
  // the filters live in a store so the agent can open this screen with one set
  const text = useIssueView((s) => s.text);
  const query = useDeferredValue(text);
  const sev = useIssueView((s) => s.sev);
  const classId = useIssueView((s) => s.classId);
  const status = useIssueView((s) => s.status);
  const dataset = useIssueView((s) => s.dataset);
  const location = useIssueView((s) => s.location);
  const mine = useMineIssueIds();
  const sort = useIssueView((s) => s.sort);
  const dir = useIssueView((s) => s.dir);
  const groupBy = useIssueView((s) => s.groupBy);
  const scope = useIssueView((s) => s.scope);
  const openSeq = useWorkspace((s) => s.openSeq);
  const [saved] = useState(() => {
    const store = positions.get(positionScope);
    return rememberFor && store?.seq === openSeq ? store.rooms.get(rememberFor) : undefined;
  });
  // collapsed group keys belong to one grouping: a grouping set from outside this register
  // (the store is shared) starts with every group open, as a change made here does
  const [collapsedIn, setCollapsedIn] = useState<{
    by: IssueGroupKey;
    keys: ReadonlySet<string>;
  }>({ by: groupBy, keys: saved?.by === groupBy ? saved.keys : NONE_COLLAPSED });
  if (collapsedIn.by !== groupBy) setCollapsedIn({ by: groupBy, keys: new Set() });
  const collapsed = collapsedIn.by === groupBy ? collapsedIn.keys : NONE_COLLAPSED;
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const listActions = useIssueListActions();
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  const closeMenu = useCallback(() => {
    setMenu(null);
  }, []);
  const [notice, setNotice] = useState<string | null>(null);
  const [moreFilters, setMoreFilters] = useState(saved?.moreFilters ?? false);
  const moreId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  // row ids for aria-activedescendant: unique per register, as two may be open at once
  const rowIdBase = useId();
  const rowId = (id: string) => `${rowIdBase}-row-${id}`;
  const view = useViewport(listRef, saved?.scrollTop ?? 0);
  const lastListed = useRef(saved?.listedSelection ?? null);
  const cursor = useRef(saved?.cursor);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!rememberFor || !list) return;
    return () => {
      const previous = positions.get(positionScope);
      const rooms =
        previous?.seq === openSeq ? previous.rooms : new Map<string, RegisterPosition>();
      rooms.set(rememberFor, {
        ...collapsedIn,
        moreFilters,
        scrollTop: list.scrollTop,
        listedSelection: lastListed.current,
        cursor: cursor.current,
      });
      positions.set(positionScope, { seq: openSeq, rooms });
    };
  }, [rememberFor, positionScope, openSeq, collapsedIn, moreFilters]);

  const hidden = hiddenFilterCount({ dataset, mine: mine !== null });
  const selectedId = selection?.kind === 'issue' ? selection.id : null;
  const label = (id: string) => classById.get(id)?.label ?? id;

  const counts = useMemo(() => severityCounts(issues), [issues]);
  const sevKeys = useMemo(
    () =>
      [...counts.keys()].sort((a, b) => (a === 'uncertain' ? 1 : b === 'uncertain' ? -1 : b - a)),
    [counts],
  );
  const firstModel = issues[0] ? modelById.get(issues[0].severityModelId) : undefined;

  const search = useMemo(() => createSearch((id) => classById.get(id)?.label ?? id), [classById]);
  // A local video draft can have no import record or point. Ordinary survey issues have
  // no inspection location state, even when their project also contains inspection rooms.
  const placements = useMemo(() => {
    const states = new Map<string, FindingLocationState>();
    for (const i of issues) {
      if (i.external || (manifest && isLocalSpace(manifest, spaceOfIssue(manifest, i)))) {
        states.set(i.id, findingLocationState(i));
      }
    }
    return states;
  }, [issues, manifest]);
  const withLocations = placements.size > 0 || !!location || groupBy === 'location';
  const filterClasses = useMemo(() => {
    if (!placements.size) return classes;
    // A room may share a project with other asset types. Keep a now-empty active choice
    // visible so a reviewer can clear it after assigning the last finding to another class.
    const ids = new Set(issues.map((i) => i.classId));
    if (classId) ids.add(classId);
    return [...ids]
      .map((id) => ({ id, label: classById.get(id)?.label ?? id }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [placements, issues, classId, classes, classById]);
  const matching = useMemo(
    () =>
      search(
        filterInView(mine ? issues.filter((i) => mine.has(i.id)) : issues, {
          sev,
          classId,
          status,
          dataset,
          location: '',
          scope,
        }),
        query,
      ),
    [issues, mine, search, query, sev, classId, status, dataset, scope],
  );
  const locationCounts = useMemo(() => {
    const totals = new Map<FindingLocationState, number>();
    for (const i of matching) {
      const state = placements.get(i.id);
      if (state) totals.set(state, (totals.get(state) ?? 0) + 1);
    }
    return totals;
  }, [matching, placements]);
  const shown = useMemo(
    () =>
      sortIssues(
        location ? matching.filter((i) => placements.get(i.id) === location) : matching,
        sort,
        dir,
      ),
    [matching, location, placements, sort, dir],
  );
  const groups = useMemo(
    () =>
      groupIssues(
        shown,
        groupBy,
        (id) => classById.get(id)?.label ?? id,
        (i) => t(`issues.location.${placements.get(i.id) ?? 'other'}`),
      ),
    [shown, groupBy, classById, placements],
  );
  const rows = useMemo(() => flattenGroups(groups, collapsed), [groups, collapsed]);
  const win = rowWindow(rows, {
    scrollTop: view.scrollTop,
    viewport: view.height,
    rowH: ROW_H,
    headH: HEAD_H,
  });

  // The same rows drive the grid, range selection, bulk actions and the host's card.
  const visible = useMemo(() => rows.flatMap((r) => (r.kind === 'issue' ? [r.issue] : [])), [rows]);
  const shownIds = useMemo(() => visible.map((i) => i.id), [visible]);
  const visibleIds = useMemo(() => new Set(shownIds), [shownIds]);
  useLayoutEffect(() => {
    if (!onOrderChange) return;
    // A review can remove the current finding here or while looking at it in Scene.
    // Keep its successor only while it still belongs to this expanded list.
    const at = selectedId ? shownIds.indexOf(selectedId) : -1;
    const successor =
      at >= 0
        ? shownIds[at + 1]
        : cursor.current?.id === selectedId
          ? cursor.current.nextId
          : undefined;
    const nextId = successor && visibleIds.has(successor) ? successor : shownIds[0];
    cursor.current = { id: selectedId, nextId };
    const folded =
      selectedId && !visibleIds.has(selectedId)
        ? groups.find((g) => collapsed.has(g.key) && g.issues.some((i) => i.id === selectedId))
        : undefined;
    onOrderChange(shownIds, {
      matched: shown.length,
      nextId,
      selectedCollapsed: !!folded,
      expand: () => {
        const keys = new Set(folded ? collapsed : NONE_COLLAPSED);
        if (folded) keys.delete(folded.key);
        setCollapsedIn({ by: groupBy, keys });
      },
      focus: () => listRef.current?.focus({ preventScroll: true }),
    });
  }, [onOrderChange, shownIds, shown, visibleIds, selectedId, groupBy, groups, collapsed]);

  // Forget hidden checks, even if a filter is later cleared or a deleted issue is restored.
  const live = useMemo(() => {
    if (!checked.size) return checked;
    if (readOnly) return new Set<string>();
    const next = new Set([...checked].filter((id) => visibleIds.has(id)));
    return next.size === checked.size ? checked : next;
  }, [checked, visibleIds, readOnly]);
  if (checked !== live) setChecked(live);
  if (anchor && (readOnly || !visibleIds.has(anchor))) setAnchor(null);
  if (menu && (readOnly || menu.ids.some((id) => !visibleIds.has(id)))) setMenu(null);
  // A finding picked in another view can return to the list when a filter or group opens.
  const listedSelection = selectedId && visibleIds.has(selectedId) ? selectedId : null;
  useLayoutEffect(() => {
    // Leave the restored scroll position alone if the selection stayed where it was.
    if (lastListed.current === listedSelection) return;
    lastListed.current = listedSelection;
    const el = listRef.current;
    if (!listedSelection || !el) return;
    const k = rows.findIndex((r) => r.kind === 'issue' && r.issue.id === listedSelection);
    if (k < 0) return;
    const top = win.offsetOf(k);
    const h = el.clientHeight || FALLBACK_VIEWPORT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + h) el.scrollTop = top + ROW_H - h;
    view.setScrollTop(el.scrollTop);
    // only when the selection changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedSelection]);

  const allChecked = shownIds.length > 0 && shownIds.every((id) => live.has(id));

  const toggle = (id: string, e: Pick<MouseEvent, 'shiftKey'>) => {
    if (readOnly) return;
    setChecked((cur) => {
      const next = new Set(cur);
      if (e.shiftKey && anchor) {
        const a = shownIds.indexOf(anchor);
        const b = shownIds.indexOf(id);
        if (a >= 0 && b >= 0) {
          for (const x of shownIds.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x);
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setAnchor(id);
  };

  const report = (what: string, r: { changed: number; skipped: { code: string }[] }) => {
    const skipped = r.skipped.length
      ? `; ${r.skipped.length} left as they were (${r.skipped
          .slice(0, 4)
          .map((s) => s.code)
          .join(', ')}${r.skipped.length > 4 ? ', ...' : ''})`
      : '';
    setNotice(
      `${what} ${r.changed} issue${r.changed === 1 ? '' : 's'}${skipped}. ${shortcutHint('issues.undo')} undoes.`,
    );
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!visible.length || e.defaultPrevented || e.nativeEvent.isComposing) return;
    // Leave commands (Ctrl+J and Ctrl+K), group buttons and editors to their own handlers.
    // Shift+Space still extends a range, and the selected row's tick still passes arrows on.
    if (e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && e.key !== ' ')) return;
    if (
      e.target !== e.currentTarget &&
      !(e.target instanceof Element && e.target.matches('.ann-tick'))
    )
      return;
    if (document.querySelector('[aria-modal="true"], dialog[open], [role="menu"], .surface-pop'))
      return;
    const i = selectedId ? shownIds.indexOf(selectedId) : -1;
    let next: Issue | undefined;
    if (e.key === 'ArrowDown' || e.key === 'j') next = visible[Math.min(visible.length - 1, i + 1)];
    else if (e.key === 'ArrowUp' || e.key === 'k') next = visible[Math.max(0, i - 1)];
    else if (e.key === 'Home') next = visible[0];
    else if (e.key === 'End') next = visible[visible.length - 1];
    else if (e.key === 'Enter' && i >= 0) next = visible[i];
    else if (e.key === ' ' && selectedId && i >= 0 && !readOnly) {
      e.preventDefault();
      toggle(selectedId, e);
      return;
    }
    if (next) {
      e.preventDefault();
      // from a row's tick the keys step the list: focus goes back to the list, or it would stay
      // on a tick that is no longer the selected row's (and leave with it when it scrolls away)
      if (e.target !== e.currentTarget) listRef.current?.focus({ preventScroll: true });
      focusIssue(next);
    }
  };

  // the selected row while it is drawn (the list is virtual): the grid's active descendant
  const selectedInView = rows
    .slice(win.start, win.end)
    .some((r) => r.kind === 'issue' && r.issue.id === selectedId)
    ? selectedId
    : null;

  const renderRow = (r: RegisterRow, index: number) => {
    if (r.kind === 'group') {
      const open = !collapsed.has(r.key);
      // a grid row of its own, one cell wide, so the grid holds only rows
      return (
        <div key={`g:${r.key}`} role="row" aria-rowindex={index + 1} className="ann-grow">
          <span role="gridcell" className="ann-cell">
            <button
              type="button"
              className="ann-group"
              aria-expanded={open}
              onClick={() => {
                setCollapsedIn((cur) => {
                  const next = new Set(cur.by === groupBy ? cur.keys : NONE_COLLAPSED);
                  if (next.has(r.key)) next.delete(r.key);
                  else next.add(r.key);
                  return { by: groupBy, keys: next };
                });
              }}
            >
              <span className="car" aria-hidden>
                {open ? '▾' : '▸'}
              </span>
              <span className="ann-dot" style={sevStyle(severityColor(firstModel, r.top))} />
              <span className="gl">{r.label}</span>
              <span className="gc">{r.count}</span>
            </button>
          </span>
        </div>
      );
    }
    const i = r.issue;
    const on = live.has(i.id);
    const state = placements.get(i.id);
    const kind = manifest && inspectionKind(manifest, i);
    return (
      <div
        key={i.id}
        data-id={i.id}
        id={rowId(i.id)}
        role="row"
        aria-rowindex={index + 1}
        aria-selected={i.id === selectedId}
        className={`ann-row${i.status === 'draft' ? ' draft' : ''}${on ? ' checked' : ''}${readOnly ? ' ro' : ''}`}
        onContextMenu={(e) => {
          if (readOnly || !(listActions.issueMenu || listActions.placeOnModel)) return;
          e.preventDefault();
          const ids = live.has(i.id) ? [...live] : [i.id];
          if (listActions.issueMenu)
            listActions.issueMenu({ x: e.clientX, y: e.clientY }, ids, i.id);
          else setMenu({ x: e.clientX, y: e.clientY, ids });
        }}
        onClick={(e) => {
          if (!readOnly && (e.ctrlKey || e.metaKey)) {
            toggle(i.id, e);
            return;
          }
          focusIssue(i);
        }}
      >
        {/* The tick is a checkbox in a cell of its own (a grid row may hold controls, a listbox
            option may not). Only the selected row's tick is in the Tab order; a click keeps the
            focus on the list, so the arrows still step through it. Space on the list ticks the
            selected row as before. */}
        {!readOnly && (
          <span role="gridcell" className="ann-cell">
            <button
              type="button"
              role="checkbox"
              aria-checked={on}
              aria-label={`Select ${i.code}`}
              className="ann-tick"
              data-tick={i.code}
              data-on={on}
              title={`Select ${i.code}`}
              tabIndex={i.id === selectedId ? 0 : -1}
              onMouseDown={(e) => {
                // the tick takes no focus (the list keeps the arrows) and the list does not
                // scroll to it; focus goes to the list, wherever it was before
                e.preventDefault();
                listRef.current?.focus({ preventScroll: true });
              }}
              onClick={(e) => {
                e.stopPropagation();
                toggle(i.id, e);
              }}
              onKeyDown={(e) => {
                // Space ticks it (Enter too, as on any button) and the list does not see the key
                if (e.key !== ' ' && e.key !== 'Enter') return;
                e.preventDefault();
                e.stopPropagation();
                toggle(i.id, e);
              }}
            />
          </span>
        )}
        <span role="gridcell" className="ann-cell">
          <span className="iid">{i.code}</span>
          <span className="it">{i.title}</span>
          <SeverityBadge model={modelById.get(i.severityModelId)} severity={i.severity} />
          <span className="im">
            {kind && <>{t(`inspection.${kind}`)} · </>}
            {(!kind || i.classId !== 'finding') && <>{label(i.classId)} · </>}
            {state && <>{t(`issues.location.${state}`)} · </>}
            {issueDatasets(i).map(kindLabel).join(', ')} · <span className="st">{i.status}</span> ·{' '}
            <span className="ann-ini" title={i.author} data-testid="issue-initials">
              {initialsOf(i.author)}
            </span>
          </span>
        </span>
      </div>
    );
  };

  return (
    <div className={`ann-panel ${className ?? ''}`} data-testid="issue-register">
      <AnnotateStyles />
      <div className="ann-h">
        <Title>{heading}</Title>
        <span className="sub">
          {shown.length === issues.length ? issues.length : `${shown.length} of ${issues.length}`}
        </span>
        <div className="acts">
          {readOnly ? (
            <span className="ann-tag" title="Opened from a read-only package">
              Read-only
            </span>
          ) : (
            <>
              <SaveIndicator />
              <button
                type="button"
                className="ann-btn ghost"
                disabled={!editor.canUndo}
                title={`Undo${editor.undoLabel ? ` ${editor.undoLabel}` : ''} (${shortcutHint('issues.undo')})`}
                onClick={() => issueEditor.undo()}
              >
                Undo
              </button>
              <button
                type="button"
                className="ann-btn ghost"
                disabled={!editor.canRedo}
                title={`Redo${editor.redoLabel ? ` ${editor.redoLabel}` : ''} (${shortcutHint('issues.redo')})`}
                onClick={() => issueEditor.redo()}
              >
                Redo
              </button>
            </>
          )}
          {actions}
        </div>
      </div>
      {scope && (
        <div className="ann-filter">
          <span className="scope-chip" data-testid="issue-scope-chip">
            {scope.label}
            <button
              type="button"
              aria-label={`Clear the filter ${scope.label}`}
              onClick={() => {
                setIssueView({ scope: null });
              }}
            >
              <Icon name="x" size={12} />
            </button>
          </span>
        </div>
      )}
      <div className="ann-filter">
        <div className="ann-seg" role="group" aria-label="Severity filter">
          <button
            type="button"
            aria-pressed={sev === null}
            onClick={() => {
              setIssueView({ sev: null });
            }}
          >
            All
          </button>
          {sevKeys.map((k) => (
            <button
              key={String(k)}
              type="button"
              aria-pressed={sev === k}
              title={k === 'uncertain' ? 'Uncertain' : `Severity ${k}`}
              onClick={() => {
                setIssueView({ sev: sev === k ? null : k });
              }}
            >
              <span className="ann-dot" style={sevStyle(severityColor(firstModel, k))} />
              {counts.get(k)}
            </button>
          ))}
        </div>
        <input
          className="ann-input grow"
          type="search"
          placeholder={withLocations ? t('issues.location.search') : 'Search code, title, note'}
          aria-label="Search issues"
          value={text}
          onChange={(e) => {
            setIssueView({ text: e.target.value });
          }}
        />
        {withLocations && (
          <select
            className="ann-select"
            aria-label={t('issues.location.filter')}
            value={location}
            onChange={(e) => {
              setIssueView({ location: e.target.value as FindingLocationState | '' });
            }}
          >
            <option value="">{t('issues.location.all')}</option>
            {LOCATIONS.map((state) => (
              <option key={state} value={state}>
                {t(`issues.location.${state}`)} ({locationCounts.get(state) ?? 0})
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="ann-filter">
        <select
          className="ann-select"
          aria-label="Class"
          value={classId}
          onChange={(e) => {
            setIssueView({ classId: e.target.value });
          }}
        >
          <option value="">All classes</option>
          {filterClasses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          className="ann-select"
          aria-label="Status"
          value={status}
          onChange={(e) => {
            setIssueView({ status: e.target.value as IssueStatus | '' });
          }}
        >
          <option value="">Any status</option>
          {STATUS_ORDER.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`ann-btn${hidden > 0 ? ' on' : ''}`}
          data-testid="issue-filters"
          aria-expanded={moreFilters}
          aria-controls={moreFilters ? moreId : undefined}
          title={t('issues.filters.tip')}
          onClick={() => {
            setMoreFilters((o) => !o);
          }}
        >
          {hidden > 0 ? t('issues.filters.on', { n: String(hidden) }) : t('issues.filters')}
        </button>
        <select
          className="ann-select"
          aria-label="Sort"
          value={sort}
          onChange={(e) => {
            setIssueView({ sort: e.target.value as IssueSortKey });
          }}
        >
          <option value="code">Code</option>
          <option value="severity">Severity</option>
          <option value="status">Status</option>
          <option value="updated">Last change</option>
          <option value="class">Class</option>
        </select>
        <button
          type="button"
          className="ann-btn ghost ann-dir"
          aria-label={dir === 'asc' ? 'Reverse the sort order' : 'Natural sort order'}
          title={dir === 'asc' ? 'Reverse the sort order' : 'Natural sort order'}
          aria-pressed={dir === 'desc'}
          onClick={() => {
            setIssueView({ dir: dir === 'asc' ? 'desc' : 'asc' });
          }}
        >
          {dir === 'asc' ? '↓' : '↑'}
        </button>
        <select
          className="ann-select"
          aria-label="Group"
          value={groupBy}
          onChange={(e) => {
            const by = e.target.value as IssueGroupKey;
            setIssueView({ groupBy: by });
            setCollapsedIn({ by, keys: new Set() });
          }}
        >
          {GROUPS.map((g) => (
            <option key={g.key} value={g.key}>
              {g.label}
            </option>
          ))}
          {withLocations && <option value="location">{t('issues.location.group')}</option>}
        </select>
      </div>
      {moreFilters && (
        <div className="ann-filter" id={moreId} data-testid="issue-more-filters">
          <select
            className="ann-select"
            aria-label="Dataset"
            value={dataset}
            onChange={(e) => {
              setIssueView({ dataset: e.target.value as DatasetKind | '' });
            }}
          >
            <option value="">Any dataset</option>
            {DATASETS.map((d) => (
              <option key={d} value={d}>
                {kindLabel(d)}
              </option>
            ))}
          </select>
          <MineFilter headingLevel={headingLevel === 2 ? 3 : 4} />
        </div>
      )}
      {!readOnly && (
        <div className="ann-bulk" data-active={live.size > 0}>
          <input
            type="checkbox"
            className="ann-tick"
            aria-label="Select all shown"
            title="Select every issue the filters show"
            checked={allChecked}
            disabled={!shownIds.length}
            onChange={() => {
              setChecked(allChecked ? new Set() : new Set(shownIds));
              setAnchor(null);
              setNotice(null);
            }}
          />
          {live.size > 0 ? (
            <>
              <span className="cnt">{live.size} selected</span>
              <select
                className="ann-select"
                aria-label="Set status"
                value=""
                onChange={(e) => {
                  const to = e.target.value as IssueStatus | '';
                  if (!to) return;
                  report(`Set to ${to}:`, issueEditor.setStatusMany([...live], to));
                }}
              >
                <option value="">Set status</option>
                {STATUS_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <IssueClassSelect
                issues={visible.filter((i) => live.has(i.id))}
                onAssign={(cls) => {
                  report(`Set to ${cls.label}:`, issueEditor.setClassMany([...live], cls.id));
                }}
              />
              <button
                type="button"
                className="ann-btn"
                aria-label="Merge selected"
                title="Merge the selected issues into the most severe one (their sightings join it)"
                disabled={live.size < 2}
                onClick={() => {
                  const r = issueEditor.mergeMany([...live]);
                  if (r.ok) {
                    setChecked(new Set([r.value.id]));
                    setAnchor(null);
                    setNotice(
                      `Merged into ${r.value.code}. ${shortcutHint('issues.undo')} undoes.`,
                    );
                  } else setNotice(r.error);
                }}
              >
                Merge
              </button>
              <button
                type="button"
                className="ann-btn ghost"
                onClick={() => {
                  setChecked(new Set());
                  setAnchor(null);
                  setNotice(null);
                }}
              >
                Clear
              </button>
            </>
          ) : (
            <span className="ann-faint">
              {notice ?? 'Check issues (Shift for a range) for bulk status, class or merge.'}
            </span>
          )}
        </div>
      )}
      {live.size > 0 && notice && <div className="ann-notice">{notice}</div>}
      <div
        ref={listRef}
        className="ann-list"
        data-issue-list
        role="grid"
        aria-label="Issues"
        aria-rowcount={rows.length}
        aria-activedescendant={selectedInView ? rowId(selectedInView) : undefined}
        aria-multiselectable={!readOnly}
        tabIndex={0}
        onKeyDown={onKey}
      >
        {shown.length === 0 && (
          <div className="ann-empty">
            {issues.length > 0
              ? 'No issue matches the filters.'
              : (emptyMessage ??
                (readOnly
                  ? 'This package has no issues.'
                  : 'No issues yet. Draw on a photo, a video frame or the model to add one.'))}
          </div>
        )}
        {rows.length > 0 && (
          <div style={{ height: win.total, position: 'relative' }}>
            <div style={{ transform: `translateY(${win.padTop}px)` }}>
              {rows.slice(win.start, win.end).map((r, k) => renderRow(r, win.start + k))}
            </div>
          </div>
        )}
      </div>
      {menu && listActions.placeOnModel && (
        <IssueRowMenu
          x={menu.x}
          y={menu.y}
          count={menu.ids.length}
          onPlace={() => {
            listActions.placeOnModel?.(menu.ids);
          }}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}
