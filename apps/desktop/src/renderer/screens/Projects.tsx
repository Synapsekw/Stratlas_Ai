import { isAnnotateReadOnly, useAnnotateReadOnly } from '@aio/annotate';
import { isInspectorUiOn } from '../flyability/flag';
import { brand } from '@aio/brand';
import type { LibraryEntry } from '@aio/schema';
import {
  formatBytes,
  formatCompact,
  formatDate,
  Button,
  Icon,
  t,
  type IconName,
  shortcutHint,
} from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useEffect, useMemo, useState } from 'react';
import { builder } from '../builder/state';
import { build, formatBuildTime } from '../buildStamp';
import { shell, useCall, useShell } from '../shell';
import { BrandLoader } from '../shell/BrandMotion';
import { photoUi } from '../photogrammetry/store';
import { photosWithoutMaps } from '../workspace/LayerPlaceholder';
import { FirstStart, SetupChecklist, SetupStrip, welcomeShape } from './FirstStart';
import {
  DRAG_TYPE,
  folderCounts,
  settlePlace,
  visibleEntries,
  type LibraryPlace,
} from './libraryFolderModel';
import { FolderBack, FolderRow, NewFolderButton } from './LibraryFolders';
import { ProjectMenu, type MenuAt } from './ProjectMenu';
import { samePathText } from './projectMenuModel';
import { PageHeader } from '../shell/PageHeader';

const LAYER_CHIPS: { key: string; icon: IconName; label: string }[] = [
  { key: 'mesh', icon: 'scene', label: 'Models' },
  { key: 'pointcloud', icon: 'cloud', label: 'Point clouds' },
  { key: 'raster', icon: 'raster', label: 'Rasters' },
  { key: 'video', icon: 'video', label: 'Video clips' },
  { key: 'walk', icon: 'pano', label: '360 walks' },
  { key: 'photos', icon: 'photo', label: 'Photos' },
  { key: 'panoramas', icon: 'pano', label: 'Panoramas' },
  { key: 'issues', icon: 'issues', label: 'Issues' },
];

const KIND_LABEL: Record<LibraryEntry['kind'], string> = {
  native: 'Native project',
  aik: 'Inspection kit',
  volumetric: 'Volumetric survey',
  road: 'Road survey',
  twin: 'Digital twin',
};

type Sort = 'recent' | 'name';

function sortEntries(list: readonly LibraryEntry[], sort: Sort): LibraryEntry[] {
  const copy = [...list];
  if (sort === 'name') return copy.sort((a, b) => a.name.localeCompare(b.name));
  const key = (e: LibraryEntry) => e.lastOpened ?? e.captureDate ?? '';
  return copy.sort((a, b) => key(b).localeCompare(key(a)) || a.name.localeCompare(b.name));
}

function Thumb({ entry }: { entry: LibraryEntry }) {
  const [failed, setFailed] = useState(false);
  if (entry.thumbnail && !failed) {
    return (
      <img
        className="pc-img"
        src={entry.thumbnail}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => {
          setFailed(true);
        }}
      />
    );
  }
  return (
    <div className="pc-ph" aria-hidden="true">
      <svg viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path
            key={i}
            d={`M-10 ${String(70 - i * 9)} C 30 ${String(52 - i * 9)}, 60 ${String(80 - i * 10)}, 100 ${String(58 - i * 8)} S 150 ${String(44 - i * 7)}, 175 ${String(54 - i * 8)}`}
          />
        ))}
      </svg>
      <Icon name="layers" size={20} />
    </div>
  );
}

/**
 * Open the project (unless it is open), then Create maps from photos, if it opened as editable: not
 * in a package, not for a reviewer who may only look.
 */
export async function createMapsIn(path: string): Promise<void> {
  const open = workspace.getState().project?.root;
  if (open === undefined || !samePathText(open, path)) await shell.getState().openProject(path);
  const now = workspace.getState().project?.root;
  if (now === undefined || !samePathText(now, path)) return;
  if (shell.getState().pkg || isAnnotateReadOnly()) return;
  photoUi.getState().openWizard();
}

function ProjectCard({
  entry,
  opening,
  current,
  folderName,
  onDrag,
}: {
  entry: LibraryEntry;
  opening: boolean;
  current: boolean;
  /** The card's folder, shown while a search spans every folder. */
  folderName?: string | undefined;
  /** A drag of this card starts (true) or ends (false). */
  onDrag?: (on: boolean) => void;
}) {
  const counts = entry.layerCounts ?? {};
  const chips = LAYER_CHIPS.filter((c) => (counts[c.key] ?? 0) > 0);
  // the open project to a reviewer who may only look: nothing to make there
  const lookOnly = useAnnotateReadOnly();
  const offerMaps = !entry.package && photosWithoutMaps(counts) && !(current && lookOnly);
  const where = [entry.customer, entry.site].filter(Boolean).join(' · ');
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [dragged, setDragged] = useState(false);
  return (
    // the card and its three dots are two buttons side by side: a click on the card opens the
    // project, the dots (or a right-click anywhere on the card) open the project's menu; the card
    // drags onto a folder tile
    <div
      className={`pcard-wrap${dragged ? ' dragged' : ''}`}
      draggable
      data-project-id={entry.id}
      onDragStart={(e) => {
        // not a drag that started inside a dialog of the menu (portals bubble here through React)
        if (!e.currentTarget.contains(e.target as Node)) return;
        e.dataTransfer.setData(DRAG_TYPE, entry.id);
        e.dataTransfer.effectAllowed = 'move';
        setDragged(true);
        onDrag?.(true);
      }}
      onDragEnd={() => {
        setDragged(false);
        onDrag?.(false);
      }}
      onContextMenu={(e) => {
        // not a right-click inside a dialog of the menu (portals bubble here through React)
        if (!e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        // the menu key and Shift+F10 report no pointer: open under the card instead
        const r = e.currentTarget.getBoundingClientRect();
        const keyboard = e.clientX === 0 && e.clientY === 0;
        setMenu(keyboard ? { x: r.left, y: r.bottom + 4 } : { x: e.clientX, y: e.clientY });
      }}
    >
      <button
        type="button"
        className={`pcard${opening ? ' opening' : ''}${current ? ' current' : ''}`}
        onClick={() => {
          if (!opening) void shell.getState().openProject(entry.path);
        }}
        aria-busy={opening}
        title={entry.path}
        data-testid="project-card"
      >
        <div className="pc-media">
          <Thumb entry={entry} />
          <span className="pc-kind">
            {entry.package ? (
              <>
                <Icon name={entry.package.encrypted ? 'key' : 'lock'} size={12} />
                {entry.package.encrypted ? 'Encrypted package' : 'Package'}
              </>
            ) : entry.demo ? (
              `Demo · ${KIND_LABEL[entry.kind]}`
            ) : (
              KIND_LABEL[entry.kind]
            )}
          </span>
          {current && <span className="pc-open">Open</span>}
          {opening && (
            <span className="pc-busy" data-surface="dark">
              <BrandLoader className="pc-loader" />
              Opening
            </span>
          )}
        </div>
        <div className="pc-body">
          <div className="pc-row">
            <b className="pc-name">{entry.name}</b>
            {entry.captureDate && <span className="pc-date">{formatDate(entry.captureDate)}</span>}
          </div>
          <div className="pc-row">
            <span className="pc-where">{where || entry.path}</span>
            {entry.sizeBytes !== undefined && (
              <span className="pc-size mono">
                {entry.sizeState === 'partial' ? '≥ ' : ''}
                {formatBytes(entry.sizeBytes)}
              </span>
            )}
          </div>
          {folderName !== undefined && (
            <div className="pc-row">
              <span className="pc-folder lchip" data-testid="card-folder">
                <Icon name="folder" size={12} />
                <span dir="auto">{folderName}</span>
              </span>
            </div>
          )}
          {chips.length > 0 && (
            <div className="pc-chips">
              {chips.map((c) => (
                <span key={c.key} className="lchip" title={c.label}>
                  <Icon name={c.icon} size={12} />
                  {formatCompact(counts[c.key] ?? 0)}
                </span>
              ))}
            </div>
          )}
        </div>
      </button>
      {/* photos and no maps yet: the app's main job, one click from the card (it opens the
          project, then the dialog) */}
      {offerMaps && (
        // secondary: New project stays the one teal action of the library
        <Button
          icon="photo"
          className="pc-act"
          data-testid="card-create-maps"
          disabled={opening}
          onClick={() => void createMapsIn(entry.path)}
        >
          {t('processing.createMaps')}
        </Button>
      )}
      <ProjectMenu entry={entry} current={current} opening={opening} at={menu} onAt={setMenu} />
    </div>
  );
}

/** The folder separator of the platform, read from a path main gave us (`/` on macOS). */
function separatorOf(path: string): string {
  return path.includes('/') && !path.includes('\\') ? '/' : '\\';
}

function PackageDiagram({ sep }: { sep: string }) {
  const rows: [string, string][] = [
    [`projects${sep}`, ''],
    [`  <project>${sep}`, ''],
    ['    manifest.json', 'layers, CRS, severity models'],
    ['    issues.json', 'issue register'],
    ['    thumbnail.jpg', 'library poster'],
    [`    models${sep}  video${sep}  clouds${sep}`, ''],
    [`    rasters${sep}  photos${sep}  panoramas${sep}`, ''],
    [`packs${sep}`, 'offline map packs'],
  ];
  return (
    <pre className="pkg-tree" aria-label="Project folder layout">
      {rows.map(([a, b]) => (
        <span key={a}>
          {a}
          {b && <i>{b}</i>}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

function EmptyLibrary({ dataRoot, error }: { dataRoot: string; error: string | null }) {
  const sep = separatorOf(dataRoot);
  return (
    <div className="lib-empty">
      <div className="le-text">
        <span className="le-ic">
          <Icon name="projects" size={20} />
        </span>
        <h2>No projects in the library yet</h2>
        <p>
          Projects live as folders inside your data folder. Each one holds a{' '}
          <code>manifest.json</code> with its models, clips, maps and issues. Imported projects
          appear here as soon as their folder is in place.
        </p>
        <ol className="le-steps" aria-label="Getting started">
          <li>
            <b>Pick the data folder</b> where projects and offline map packs live on this
            workstation.
          </li>
          <li>
            <b>Add a project:</b> copy its folder into <code>projects</code>, or add a folder from
            anywhere with Add project folder.
          </li>
          <li>
            <b>Add maps:</b> in Settings, Offline maps, import a map pack file or download a region.
          </li>
        </ol>
        <dl className="kv le-kv">
          <dt>Data folder</dt>
          <dd className="mono">{dataRoot || 'Not set yet'}</dd>
          <dt>Projects in</dt>
          <dd className="mono">
            {dataRoot ? `${dataRoot}${sep}projects` : 'Set a data folder first'}
          </dd>
        </dl>
        <div className="le-acts">
          <Button
            size="md"
            icon="import"
            title={isInspectorUiOn() ? t('fly.library.tip') : undefined}
            onClick={() => void shell.getState().addProjectFolder()}
          >
            Add project folder
          </Button>
          <Button
            size="md"
            variant="primary"
            icon="plus"
            onClick={() => {
              builder.getState().openWizard();
            }}
            data-testid="new-project"
          >
            New project
          </Button>
          <Button
            size="md"
            variant="quiet"
            icon="import"
            onClick={() => void shell.getState().chooseDataRoot()}
          >
            Change data folder
          </Button>
        </div>
        {error && (
          <p className="notice warn" role="status">
            <Icon name="warn" size={14} />
            {error}
          </p>
        )}
        <h3 className="caps le-setup">This workstation</h3>
        <SetupChecklist />
      </div>
      <PackageDiagram sep={sep} />
    </div>
  );
}

function Workstation() {
  const dataRoot = useShell((s) => s.settings.dataRoot);
  const packs = useCall('packs:list', {}, dataRoot);
  return (
    <aside className="home-side" aria-label="Workstation">
      <section className="hs-sec">
        <h2 className="caps">Data folder</h2>
        <div className="hs-path mono">{dataRoot || 'Not set'}</div>
        <Button onClick={() => void shell.getState().chooseDataRoot()}>Change</Button>
      </section>
      <section className="hs-sec">
        <h2 className="caps">
          Offline map packs
          <button
            type="button"
            className="link"
            onClick={() => {
              shell.getState().go('settings');
            }}
          >
            Manage
          </button>
        </h2>
        {packs === null && <div className="skel-line" />}
        {packs && !packs.ok && <p className="faint small">{packs.error}</p>}
        {packs?.ok && packs.value.length === 0 && (
          <p className="faint small">No packs installed. Maps show project rasters only.</p>
        )}
        {packs?.ok &&
          packs.value.map((p) => (
            <div key={p.id} className="pack">
              <span className="hi">{p.label}</span>
              <span className="mono">{formatBytes(p.sizeBytes)}</span>
              <span className="state ok">
                <i />z{p.maxZoom}
              </span>
            </div>
          ))}
      </section>
      <section className="hs-sec">
        <h2 className="caps">Keyboard</h2>
        <div className="keys">
          <span>Search everything</span>
          <span className="kbd">{shortcutHint('global.palette')}</span>
          <span>Collapse sidebar</span>
          <span className="kbd">{shortcutHint('global.sidebar')}</span>
          <span>Play or pause</span>
          <span className="kbd">Space</span>
        </div>
      </section>
      {build.time && (
        <footer
          className="hs-sec hs-build faint"
          data-testid="build-stamp"
          title={`${build.time} (${build.commit})`}
        >
          {t('library.build', {
            product: brand.productName,
            version: build.version,
            date: formatBuildTime(build.time, { year: false }),
          })}
        </footer>
      )}
    </aside>
  );
}

export function ProjectsScreen() {
  const library = useShell((s) => s.library);
  const libraryError = useShell((s) => s.libraryError);
  const opening = useShell((s) => s.opening);
  const openError = useShell((s) => s.openError);
  const dataRoot = useShell((s) => s.settings.dataRoot);
  const currentRoot = useWorkspace((s) => s.project?.root);
  const folders = useShell((s) => s.folders);
  const libraryNotice = useShell((s) => s.libraryNotice);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [chosen, setChosen] = useState<LibraryPlace>({ kind: 'all' });
  const [dragging, setDragging] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  // a folder deleted while it is open (or by another window) falls back to All
  const place = useMemo(() => settlePlace(chosen, folders), [chosen, folders]);
  const searching = query.trim() !== '';
  const openFolder = place.kind === 'folder' ? folders.find((f) => f.id === place.id) : undefined;

  // read the data folder again whenever the library is shown or the window comes back, so a
  // project copied into it while the app runs appears without a restart
  useEffect(() => {
    const reload = () => {
      void shell.getState().loadLibrary();
    };
    reload();
    window.addEventListener('focus', reload);
    return () => {
      window.removeEventListener('focus', reload);
    };
  }, []);

  const shown = useMemo(
    () => sortEntries(visibleEntries(library ?? [], place, query, folders), sort),
    [library, place, query, folders, sort],
  );
  const counts = useMemo(() => folderCounts(library ?? []), [library]);
  const folderNames = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders]);

  /** A card dropped on a tile (a folder id) or on the way back to All (null). */
  const dropCard = (projectId: string, folderId: string | null) => {
    const entry = (library ?? []).find((e) => e.id === projectId);
    if (!entry) return;
    const from =
      entry.folderId !== undefined && folderNames.has(entry.folderId) ? entry.folderId : null;
    if (from === folderId) return;
    setMoveError(null);
    void shell
      .getState()
      .moveToFolder(entry, folderId)
      .then((failed) => {
        if (failed !== null) setMoveError(failed);
      });
  };

  const total = (library ?? []).reduce((n, e) => n + (e.sizeBytes ?? 0), 0);
  const sizing = library?.some((e) => e.sizeState === 'pending');
  const incomplete = library?.some(
    (e) => e.sizeState === 'partial' || e.sizeState === 'unavailable',
  );
  const empty = library !== null && library.length === 0;
  // only the bundled demo projects so far and nothing open: the first-start welcome; once a
  // project is open or of your own, the welcome folds to one setup line
  const demos = (library ?? []).filter((e) => e.demo);
  const welcome = welcomeShape(library, currentRoot !== undefined);

  const page = (
    <section className="screen home" aria-label="Projects">
      <div className="home-main">
        <header className="home-h">
          <div>
            {openFolder && (
              <FolderBack
                dragging={dragging}
                onBack={() => {
                  setChosen({ kind: 'all' });
                }}
                onCard={(id) => {
                  dropCard(id, null);
                }}
              />
            )}
            <h1 dir="auto" data-testid="library-place">
              {openFolder ? openFolder.name : 'Project library'}
            </h1>
            <p className="muted">
              {library === null
                ? 'Reading the library'
                : `${String(library.length)} ${library.length === 1 ? 'project' : 'projects'}${total && !sizing ? ` · ${incomplete ? 'at least ' : ''}${formatBytes(total)} on this workstation` : ''}`}
            </p>
          </div>
          <div className="home-acts">
            {!empty && (
              <>
                <input
                  className="input lib-filter"
                  type="search"
                  placeholder="Filter by name, client or site"
                  aria-label="Filter projects"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                  }}
                />
                <div className="seg" role="group" aria-label="Sort">
                  <button
                    type="button"
                    aria-pressed={sort === 'recent'}
                    onClick={() => {
                      setSort('recent');
                    }}
                  >
                    Recent
                  </button>
                  <button
                    type="button"
                    aria-pressed={sort === 'name'}
                    onClick={() => {
                      setSort('name');
                    }}
                  >
                    Name
                  </button>
                </div>
                <NewFolderButton />
              </>
            )}
            <Button
              size="md"
              icon="lock"
              onClick={() => void shell.getState().openPackageFile()}
              data-testid="open-package"
            >
              Open package
            </Button>
            <Button
              size="md"
              icon="import"
              title={isInspectorUiOn() ? t('fly.library.tip') : undefined}
              onClick={() => void shell.getState().addProjectFolder()}
            >
              Add project folder
            </Button>
            <Button
              size="md"
              variant="primary"
              icon="plus"
              onClick={() => {
                builder.getState().openWizard();
              }}
              data-testid="new-project"
            >
              New project
            </Button>
          </div>
        </header>
        {openError && (
          <div className="notice danger" role="alert">
            <Icon name="warn" size={14} />
            <span>
              <b>The project did not open.</b> {openError}
            </span>
            <Button variant="quiet" onClick={shell.getState().dismissOpenError}>
              Dismiss
            </Button>
          </div>
        )}
        {libraryNotice && (
          <div className="notice" role="status" data-testid="library-notice">
            <Icon name="check" size={14} />
            <span>{libraryNotice}</span>
            <Button variant="quiet" onClick={shell.getState().dismissLibraryNotice}>
              {t('library.dismiss')}
            </Button>
          </div>
        )}
        {library === null && (
          <div className="pgrid" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="pcard skel" />
            ))}
          </div>
        )}
        {empty && <EmptyLibrary dataRoot={dataRoot} error={libraryError} />}
        {welcome === 'card' && <FirstStart demos={demos} />}
        {welcome === 'strip' && <SetupStrip />}
        {library !== null && !empty && (
          <>
            {libraryError && (
              <p className="notice warn" role="status">
                <Icon name="warn" size={14} />
                {libraryError}
              </p>
            )}
            {moveError && (
              <div className="notice danger" role="alert">
                <Icon name="warn" size={14} />
                <span>{moveError}</span>
                <Button
                  variant="quiet"
                  onClick={() => {
                    setMoveError(null);
                  }}
                >
                  {t('library.dismiss')}
                </Button>
              </div>
            )}
            {!searching && place.kind === 'all' && (
              <FolderRow
                folders={folders}
                counts={counts}
                dragging={dragging}
                onOpen={(id) => {
                  setChosen({ kind: 'folder', id });
                }}
                onCard={dropCard}
              />
            )}
            {shown.length === 0 ? (
              searching ? (
                <p className="faint no-match">No project matches “{query}”.</p>
              ) : place.kind === 'folder' ? (
                <p className="faint folder-empty" data-testid="folder-empty">
                  {t('library.folders.empty')}
                </p>
              ) : null
            ) : (
              <div className="pgrid">
                {shown.map((e) => (
                  <ProjectCard
                    key={e.id}
                    entry={e}
                    opening={opening === e.path}
                    current={currentRoot !== undefined && samePathText(currentRoot, e.path)}
                    folderName={
                      searching && e.folderId !== undefined
                        ? folderNames.get(e.folderId)
                        : undefined
                    }
                    onDrag={setDragging}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <Workstation />
    </section>
  );
  return (
    <>
      <PageHeader heading="nav.projects" />
      {page}
    </>
  );
}
