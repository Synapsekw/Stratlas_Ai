import { correctedPhoto, photoCorrection } from '@aio/geo';
import {
  isInspectorFrame,
  isLocalFrame,
  layersOfSpace,
  shiftLocal,
  spaceOfLayer,
  type ImageGeom,
  type Sighting,
} from '@aio/schema';
import { assetUrl, issuesOnScreen, useWorkspace, workspace } from '@aio/workspace';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { worldToPixel } from '../crossview/lens';
import {
  ZOOM_STEP,
  fitView,
  zoomAround,
  type Point,
  type Size,
  type ViewTransform,
} from '../image/geometry';
import { photoMarkColor } from '../image/photo';
import {
  annotateUi,
  beginSighting,
  issueEditor,
  rememberImageSize,
  rotatePhoto,
  useAnnotateReadOnly,
  useAnnotateUi,
  type ImageTool,
} from '../runtime';
import { shiftOfManifest } from '../model/dateFrame';
import { bestAnchor, severityColor } from '../tools/mesh';
import { useTaxonomy } from './common';
import { DrawLayer, type ShapeItem } from './DrawLayer';
import { SightingPicker } from './SightingPicker';
import { AnnotateStyles } from './styles';

export const IMAGE_TOOLS: { id: ImageTool; label: string; key: string }[] = [
  { id: 'select', label: 'Select', key: 'v' },
  { id: 'box', label: 'Box', key: 'b' },
  { id: 'rotbox', label: 'Rotated box', key: 'r' },
  { id: 'polygon', label: 'Polygon', key: 'p' },
  { id: 'point', label: 'Point', key: 'o' },
];

/** Overlay PNG next to a kit mask (`p024_mask.png` to `p024_overlay.png`), else the mask. */
export function overlayPathFor(maskPath: string): string {
  return maskPath.replace(/_mask\.png$/i, '_overlay.png');
}

interface Pinch {
  pointers: Map<number, Point>;
  dist: number;
}

/** Fit and zoom from outside (a lightbox's own buttons). */
export interface PhotoViewerHandle {
  fit(): void;
  /** Zoom about the centre by `factor` (above 1 zooms in). */
  zoom(factor: number): void;
}

/** Photo viewer with pan, zoom, mask overlay and annotation tools. */
export function PhotoViewer({
  layerId,
  photoId,
  className,
  editOutlines = true,
  viewOnly = false,
  marks = true,
  projected = true,
  handle,
  extraShapes,
  onExtraSelect,
  onExtraEdit,
  overlay,
  toolbarExtra,
  look = 'plain',
}: {
  layerId: string;
  photoId: string;
  className?: string;
  /** The selected issue's outline shows vertex handles to edit it (default true). */
  editOutlines?: boolean;
  /**
   * Look only: no annotation tools, a click never changes the selection, and the
   * F, +, - and M keys are left to the host (which drives the view through `handle`).
   * Rotate stays, unless the project is read only.
   */
  viewOnly?: boolean;
  /** Issue shapes and mask overlays drawn (default true). */
  marks?: boolean;
  /** Allow same-space 3D projections on posed map photos (default true). */
  projected?: boolean;
  handle?: Ref<PhotoViewerHandle>;
  /**
   * More shapes, in photo pixels of the loaded photo (`natural`), drawn after the issue shapes
   * (Inspect: the AI's suggestions, `dashed`). Their keys are the caller's and must not look like
   * an issue shape's (`<issueId>:<n>`, `proj:<issueId>`).
   */
  extraShapes?: (natural: { width: number; height: number }) => readonly ShapeItem[];
  /** A click on an extra shape (its key); the issue selection is left alone. */
  onExtraSelect?: (key: string) => void;
  /** Handle edits of an extra shape marked editable (Fix: redraw), in photo pixels. */
  onExtraEdit?: (key: string, geom: ImageGeom) => void;
  /** HTML over the photo, placed with image pixel to stage pixel coordinates. */
  overlay?: (toStage: (p: { x: number; y: number }) => { x: number; y: number }) => ReactNode;
  /** Controls at the end of the floating toolbar. */
  toolbarExtra?: ReactNode;
  /** The drawing layer's look (default `plain`; see `DrawLayer`). */
  look?: 'plain' | 'detections';
}) {
  const project = useWorkspace((s) => s.project);
  const openSeq = useWorkspace((s) => s.openSeq);
  const allIssues = useWorkspace((s) => s.issues);
  const dates = useWorkspace((s) => s.dates);
  const hidden = useWorkspace((s) => s.hidden);
  // the photo is on screen here, so its survey date is: the issues of a date that is not on
  // screen (hidden layers) are left out, on the photo and where it sees them in 3D
  const issues = useMemo(
    () => issuesOnScreen(allIssues, dates, hidden, [layerId]),
    [allIssues, dates, hidden, layerId],
  );
  const selection = useWorkspace((s) => s.selection);
  const readOnly = useAnnotateReadOnly();
  const pickedTool = useAnnotateUi((s) => s.imageTool);
  // A read-only package only selects: no drawing, no handle editing.
  const tool: ImageTool = readOnly || viewOnly ? 'select' : pickedTool;
  const { modelById } = useTaxonomy();
  const stageRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<{ url: string; size: Size | null } | null>(null);
  const [view, setView] = useState<ViewTransform>({ scale: 1, x: 0, y: 0 });
  const [opacity, setOpacity] = useState(0.6);
  const [showOverlay, setShowOverlay] = useState(true);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [spin, setSpin] = useState<{ id: string; turn: number; note: string | null }>({
    id: '',
    turn: 0,
    note: null,
  });
  const pinch = useRef<Pinch>({ pointers: new Map(), dist: 0 });

  const layer = project?.manifest.layers.find((l) => l.id === layerId);
  const found = layer?.kind === 'photos' ? layer.items.find((p) => p.id === photoId) : undefined;
  // the photo's camera with its hand correction (Align photo to map)
  const orientation = useWorkspace((s) => s.orientation);
  const photo = found
    ? correctedPhoto(found, photoCorrection(orientation, layerId, found.id))
    : undefined;
  const url = project && photo ? assetUrl(project.id, photo.src) : null;
  const spinId = `${String(openSeq)}/${layerId}/${photoId}`;
  const rotating = rotatingId === spinId;
  const turn = spin.id === spinId ? spin.turn : 0;
  const rotateNote = spin.id === spinId ? spin.note : null;
  const shown = url && turn > 0 ? `${url}?v=${String(turn)}` : url;
  const natural = loaded?.url === shown ? loaded.size : null;
  const failed = loaded !== null && loaded.url === shown && loaded.size === null;
  const selectedIssueId = selection?.kind === 'issue' ? selection.id : null;

  const onRotate = useCallback(() => {
    if (readOnly || rotating) return;
    setRotatingId(spinId);
    setSpin((s) => ({ id: spinId, turn: s.id === spinId ? s.turn : 0, note: null }));
    void rotatePhoto(layerId, photoId)
      .then((r) => {
        if (workspace.getState().openSeq !== openSeq || !workspace.getState().project) return;
        if (!r.ok) {
          setSpin((s) => ({
            id: spinId,
            turn: s.id === spinId ? s.turn : 0,
            note: r.error,
          }));
          return;
        }
        setSpin((s) => ({
          id: spinId,
          turn: (s.id === spinId ? s.turn : 0) + 1,
          note: null,
        }));
      })
      .catch((e: unknown) => {
        if (workspace.getState().openSeq !== openSeq || !workspace.getState().project) return;
        setSpin((s) => ({
          id: spinId,
          turn: s.id === spinId ? s.turn : 0,
          note: e instanceof Error ? e.message : String(e),
        }));
      })
      .finally(() => {
        setRotatingId((current) => (current === spinId ? null : current));
      });
  }, [layerId, photoId, readOnly, rotating, spinId, openSeq]);

  const fit = useCallback(() => {
    const el = stageRef.current;
    if (!el || !natural) return;
    setView(fitView(natural, { width: el.clientWidth, height: el.clientHeight }));
  }, [natural]);

  useEffect(() => {
    fit();
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      fit();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [fit]);

  // Wheel zoom (also trackpad pinch, which arrives as ctrl+wheel). Passive listeners cannot cancel.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const factor = Math.pow(ZOOM_STEP, -e.deltaY / (e.ctrlKey ? 20 : 100));
      setView((v) => zoomAround(v, { x: e.clientX - r.left, y: e.clientY - r.top }, factor));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  const shiftOf = useMemo(() => shiftOfManifest(project?.manifest), [project]);
  // A room pin falling inside the camera frustum is not evidence on this inspection
  // photo. Keep exact image sightings below, including their original edit indices.
  const projectionLayers = useMemo(() => {
    if (!projected || !project || !layer || isLocalFrame(project.manifest, layer)) return null;
    const m = project.manifest;
    return new Set(layersOfSpace(m, spaceOfLayer(layer, m)).map((l) => l.id));
  }, [projected, project, layer]);
  const shapes = useMemo<ShapeItem[]>(() => {
    const out: ShapeItem[] = [];
    for (const issue of issues) {
      const color = severityColor(modelById.get(issue.severityModelId), issue.severity);
      const selected = issue.id === selectedIssueId;
      let onPhoto = false;
      for (const [i, s] of issue.sightings.entries()) {
        if (s.on !== 'image' || s.layer !== layerId || s.photo !== photoId) continue;
        onPhoto = true;
        if (s.geom.type === 'mask' || s.evidenceOnly) continue;
        if (issue.external && natural && isInspectorFrame(s.geom, natural.width, natural.height))
          continue;
        out.push({
          key: `${issue.id}:${i}`,
          geom: s.geom,
          color: photoMarkColor(issue.severity, color),
          label: issue.code,
          selected,
          editable: selected && editOutlines && !readOnly,
        });
      }
      // ANN-9: restrict anchors to the camera's frame before choosing the best one.
      if (projectionLayers && !onPhoto && natural && photo?.pos && photo.q && photo.lens) {
        const local = issue.sightings.every((s) => projectionLayers.has(s.layer))
          ? issue
          : { ...issue, sightings: issue.sightings.filter((s) => projectionLayers.has(s.layer)) };
        const p = bestAnchor(local, shiftOf);
        const pos = shiftLocal(photo.pos, shiftOf(layerId));
        const px = p
          ? worldToPixel({ pos, q: photo.q }, photo.lens, p, [natural.width, natural.height])
          : null;
        if (px) {
          out.push({
            key: `proj:${issue.id}`,
            geom: { type: 'point', x: px[0], y: px[1] },
            color,
            label: `${issue.code} (3D)`,
            selected,
          });
        }
      }
    }
    return out;
  }, [
    issues,
    modelById,
    selectedIssueId,
    layerId,
    photoId,
    natural,
    photo,
    readOnly,
    editOutlines,
    projectionLayers,
    shiftOf,
  ]);

  const masks = useMemo(() => {
    const out: string[] = [];
    for (const issue of issues) {
      for (const s of issue.sightings) {
        if (
          s.on === 'image' &&
          s.layer === layerId &&
          s.photo === photoId &&
          s.geom.type === 'mask'
        ) {
          if ('path' in s.geom.src) out.push(overlayPathFor(s.geom.src.path));
        }
      }
    }
    return [...new Set(out)];
  }, [issues, layerId, photoId]);

  const [frameWarning, setFrameWarning] = useState(false);
  function rejectFrame(geom: ImageGeom, id: string | null) {
    const reject = !!(
      natural &&
      issues.some((i) => i.id === id && i.external) &&
      isInspectorFrame(geom, natural.width, natural.height)
    );
    setFrameWarning(reject);
    return reject;
  }
  const onCreate = (geom: ImageGeom, at: Point) => {
    if (rejectFrame(geom, selectedIssueId)) return;
    const s: Sighting = { on: 'image', layer: layerId, photo: photoId, geom };
    beginSighting(s, at);
  };

  const extras = useMemo(
    () => (natural && extraShapes ? extraShapes(natural) : []),
    [natural, extraShapes],
  );
  const extraKeys = useMemo(() => new Set(extras.map((s) => s.key)), [extras]);
  const drawn = useMemo(() => [...(marks ? shapes : []), ...extras], [extras, marks, shapes]);
  const toStage = useCallback(
    (p: { x: number; y: number }) => ({
      x: p.x * view.scale + view.x,
      y: p.y * view.scale + view.y,
    }),
    [view],
  );

  const onEdit = (key: string, geom: ImageGeom) => {
    if (extraKeys.has(key)) {
      onExtraEdit?.(key, geom);
      return;
    }
    const [issueId, idx] = key.split(':');
    if (!issueId || idx === undefined || rejectFrame(geom, issueId)) return;
    issueEditor.replaceSighting(issueId, Number(idx), {
      on: 'image',
      layer: layerId,
      photo: photoId,
      geom,
    });
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (viewOnly) return;
    if (e.ctrlKey || e.metaKey || e.altKey || annotateUi.getState().pending) return;
    const k = e.key.toLowerCase();
    const t = IMAGE_TOOLS.find((x) => x.key === k);
    if (t && !readOnly) annotateUi.setState({ imageTool: t.id });
    else if (k === 'f') fit();
    else if (k === '+' || k === '=') setView((v) => zoomAround(v, center(), ZOOM_STEP));
    else if (k === '-') setView((v) => zoomAround(v, center(), 1 / ZOOM_STEP));
    else if (k === 'm') setShowOverlay((x) => !x);
    else return;
    e.preventDefault();
  };
  const center = (): Point => ({
    x: (stageRef.current?.clientWidth ?? 0) / 2,
    y: (stageRef.current?.clientHeight ?? 0) / 2,
  });
  useImperativeHandle(
    handle,
    () => ({
      fit,
      zoom: (factor: number) => {
        const el = stageRef.current;
        const at = { x: (el?.clientWidth ?? 0) / 2, y: (el?.clientHeight ?? 0) / 2 };
        setView((v) => zoomAround(v, at, factor));
      },
    }),
    [fit],
  );

  // Two-finger pinch on touch screens.
  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    pinch.current.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pinch.current.pointers.values()];
    if (pts.length === 2 && pts[0] && pts[1]) {
      pinch.current.dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  };
  const onPointerMoveCapture = (e: React.PointerEvent) => {
    const p = pinch.current;
    if (e.pointerType !== 'touch' || !p.pointers.has(e.pointerId)) return;
    p.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...p.pointers.values()];
    if (pts.length !== 2 || !pts[0] || !pts[1] || !p.dist) return;
    e.stopPropagation();
    const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const r = stageRef.current?.getBoundingClientRect();
    const mid = {
      x: (pts[0].x + pts[1].x) / 2 - (r?.left ?? 0),
      y: (pts[0].y + pts[1].y) / 2 - (r?.top ?? 0),
    };
    setView((v) => zoomAround(v, mid, d / p.dist));
    p.dist = d;
  };
  const onPointerUpCapture = (e: React.PointerEvent) => {
    pinch.current.pointers.delete(e.pointerId);
    if (pinch.current.pointers.size < 2) pinch.current.dist = 0;
  };

  const imgStyle = {
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
    ...(natural ? { width: natural.width, height: natural.height, maxWidth: 'none' } : {}),
  };

  return (
    <div
      ref={stageRef}
      className={`ann-stage ${className ?? ''}`}
      data-testid="photo-viewer"
      tabIndex={0}
      onKeyDown={onKey}
      onPointerEnter={(e) => {
        e.currentTarget.focus({ preventScroll: true });
      }}
      onPointerDownCapture={onPointerDownCapture}
      onPointerMoveCapture={onPointerMoveCapture}
      onPointerUpCapture={onPointerUpCapture}
      onPointerCancelCapture={onPointerUpCapture}
      aria-label={`Photo ${photoId}`}
    >
      <AnnotateStyles />
      {!url && (
        <div className="ann-empty">
          Photo {photoId} is not in layer {layerId}.
        </div>
      )}
      {failed && <div className="ann-empty">The photo could not be loaded.</div>}
      {shown && (
        <img
          className="ann-img"
          src={shown}
          alt=""
          draggable={false}
          style={imgStyle}
          onLoad={(e) => {
            const im = e.currentTarget;
            const size = { width: im.naturalWidth, height: im.naturalHeight };
            setLoaded({ url: shown, size });
            rememberImageSize(layerId, photoId, [size.width, size.height]);
          }}
          onError={() => {
            setLoaded({ url: shown, size: null });
          }}
        />
      )}
      {project &&
        showOverlay &&
        marks &&
        natural &&
        masks.map((m) => (
          <img
            key={m}
            className="ann-img"
            src={assetUrl(project.id, { path: m })}
            alt=""
            draggable={false}
            style={{ ...imgStyle, opacity }}
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
        ))}
      {natural && (
        <DrawLayer
          view={view}
          size={natural}
          tool={tool}
          shapes={drawn}
          look={look}
          outline
          onCreate={onCreate}
          onEdit={onEdit}
          onSelect={(key) => {
            if (key !== null && extraKeys.has(key)) {
              onExtraSelect?.(key);
              return;
            }
            if (viewOnly) return;
            const id = key?.replace(/^proj:/, '').split(':')[0];
            workspace.getState().select(id ? { kind: 'issue', id } : null);
          }}
          onPan={(dx, dy) => {
            setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
          }}
        />
      )}
      {natural && overlay?.(toStage)}
      {frameWarning && (
        <button
          type="button"
          className="ann-btn ann-toolbar"
          style={{ top: 54 }}
          onClick={() => {
            setFrameWarning(false);
          }}
        >
          Mark just the defect, not the whole photo. ×
        </button>
      )}
      {(!viewOnly || !readOnly || toolbarExtra) && (
        <div className="ann-toolbar" role="toolbar" aria-label="Photo annotation tools">
          {!viewOnly &&
            !readOnly &&
            IMAGE_TOOLS.map((t) => (
              <button
                key={t.id}
                type="button"
                className="ann-btn ghost"
                aria-pressed={tool === t.id}
                title={`${t.label} (${t.key.toUpperCase()})`}
                onClick={() => {
                  annotateUi.setState({ imageTool: t.id });
                }}
              >
                {t.label}
              </button>
            ))}
          {!viewOnly && masks.length > 0 && (
            <>
              <span className="sep" />
              <button
                type="button"
                className="ann-btn ghost"
                aria-pressed={showOverlay}
                title="Mask overlay (M)"
                onClick={() => {
                  setShowOverlay((x) => !x);
                }}
              >
                Mask
              </button>
              <label>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={opacity}
                  aria-label="Mask opacity"
                  onChange={(e) => {
                    setOpacity(Number(e.target.value));
                  }}
                />
                {Math.round(opacity * 100)}%
              </label>
            </>
          )}
          {!viewOnly && <span className="sep" />}
          {!viewOnly && (
            <button type="button" className="ann-btn ghost" title="Fit (F)" onClick={fit}>
              Fit
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              className="ann-btn ghost"
              title="Turn 90 degrees clockwise"
              disabled={rotating}
              onClick={onRotate}
            >
              {rotating ? 'Turning' : 'Rotate'}
            </button>
          )}
          {rotateNote && <span>{rotateNote}</span>}
          {toolbarExtra && (!viewOnly || !readOnly) && <span className="sep" />}
          {toolbarExtra}
        </div>
      )}
      <div className="ann-zoom">{Math.round(view.scale * 100)}%</div>
      {!readOnly && !viewOnly && <SightingPicker kinds={['image']} />}
    </div>
  );
}
