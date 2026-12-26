"""flyability.import: a Flyability Inspector export into the open project, one space per inspection.

Steps (data-conventions section 40):

- ``read``: the export (``export.read_export``) and which space each selected inspection lands in:
  the ``spaces`` parameter, else an existing space whose ``source.inspectionId`` is the
  inspection, else ``fly-<first 8 of the inspection id>``.
- ``clouds``: each selected flight's ``*_livemap.las`` and the inspection's merged cloud to COPC
  under ``clouds/flyability/<spaceId>/``, a flight's own ``transform`` applied by PDAL on the way
  (no reprojection: the space has a local frame). A cloud whose COPC is there from the same source
  (its size and matrix, kept in ``imports/flyability/<spaceId>/clouds.json``) is not built again.
- ``paths``: each selected flight's livetraj as a pose file (``aio.flight/1``),
  ``imports/flyability/<spaceId>/poses/<flight 8>.flight.json``, in the scene frame.
- ``photos``: three pictures of each snapshot, the original, the annotated one and the thermal
  original (29 Nov 2026), copied to ``imports/flyability/<spaceId>/photos/`` and placed at the
  transformed ``camera_pose``. The picture as the inspector adjusted it, the extra camera frame
  and the thumbnail repeat the original and stay out; they are counted.
- ``locate``: every snapshot's camera ray cast into the merged cloud (or the union of the
  space's flight clouds) to pin its finding.
- ``findings``: one issue per point of interest (``findings.build_issue``), with the space it is
  in and its thermal pictures as further sightings.
- ``register``: the files committed, then one manifest write (spaces, layers, the severity model
  and class catalogue when absent) and the issues merged into ``issues.json`` keeping every edit;
  both keep their previous file as ``.bak``. A space this job makes gets a name no other listed
  space has (``new_space_name``: the rule of the picker and of the spaces the app makes ahead);
  every space gets the inspection's description and, on
  ``source.summary``, what this import brought and what it left out (``InspectorImportSummary``
  in packages/schema/src/inspectorImport.ts).

Flight logs (``.bag``, ``.mcap``, ``.stn``), raw thermal files, operator e-mails and the launch
location are never read or copied.

The flight videos (decision F4, 29 Nov 2026): the ``videos`` step plans one footage item per
flight for the main camera (its one or two files) and one for the thermal camera, and gives each
finding the second of its flight's video (``video.finding_second``). ``register`` keeps the plan
in ``imports/flyability/<spaceId>/videos.json`` and the state of each copy on the space's
summary. The copies themselves are made afterwards by ``flyability.videos`` (``video.py``), which
the app starts when this job ends: an import never waits for them, and the originals stay in the
export. An inspection whose ``videos`` is false brings none: the copies an earlier import made
that still stand are kept with their layers, and its summary says so (``videos.leftOut``). A layer
of a copy whose original changed goes, with or without the videos, until the copy is made again.
"""

from __future__ import annotations

import contextlib
import copy
import json
import math
import re
import shutil
from collections import Counter
from pathlib import Path
from typing import Any

from .. import pointcloud as pc
from ..params import known_keys, text
from ..runtime import (
    JobError,
    Step,
    StepContext,
    atomic_write_json,
    commit_files,
    manifest_lock,
    now_iso,
    safe_project_path,
)
from ..spaces import space_names, space_of_layer, unique_space_name
from .ids import ID_MAX, cap_id

NAME = "flyability.import"
LENS = {"model": "ftheta", "hfovDeg": 114, "aspect": 1.7778}
LOCAL_CRS = {"local": "flyability"}
ISSUES_SCHEMA = "aio.issues/1"
CLOUD_RECORD = "aio.flyability-clouds/1"
PHOTO_SUFFIXES = {".jpg", ".jpeg", ".png"}
LINE_COLORS = ["#3e8fd0", "#f5a524", "#46a758", "#d6409f", "#8e4ec6", "#12a594", "#e5484d", "#978365"]
# CONFINED_SPACE_TEMPLATE's catalogue (packages/project/src/builder/templates.ts)
CATALOGUE_NAME = "Confined-space findings"
ASSET_TYPE = "confined-space"
DEFAULT_CLASS = {"id": "finding", "label": "Finding", "color": "#95a0ab"}
MAIN_SPACE = "main"
# Space.description in packages/schema/src/manifest.ts: characters, counted as code points there too
DESCRIPTION_MAX = 4000


def _id(v: Any, what: str) -> str:
    if not isinstance(v, str) or not v.strip() or len(v) > ID_MAX:
        raise JobError(f"{what} must be a text of 1 to {ID_MAX} characters.")
    return v


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "flight"


_NO_NAME = {"", "undefined", "null", "none", "unnamed"}


def _flight_stem(name: str | None, flight_id: str) -> str:
    """The cloud file stem of a flight: its name, or ``flight-<id 8>`` when it has none (the
    drone software names such a flight "Undefined"). The id, not the position in the export,
    keeps the name stable."""
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")
    return f"flight-{flight_id[:8]}" if slug in _NO_NAME else _slug(slug)


def _imports(sid: str) -> str:
    return f"imports/flyability/{sid}"


def _cloud_rel(taken: dict[Any, Any], sid: str, stem: str, lid: str, fallback: str) -> str:
    """``clouds/flyability/<sid>/<stem>.copc.laz``, or ``<stem>-<fallback>`` when another layer
    holds that name; the name is then held by ``lid``."""
    rel = f"clouds/flyability/{sid}/{stem}.copc.laz"
    if taken.get(rel, lid) != lid:
        rel = f"clouds/flyability/{sid}/{stem}-{fallback}.copc.laz"
    taken[rel] = lid
    return rel


def _cloud_key(c: dict[str, Any]) -> dict[str, Any]:
    """What a built cloud came from: the source's size and change time (ns) and the matrix."""
    return {"bytes": c["bytes"], "mtimeNs": c["mtimeNs"], "matrix": c["matrix"]}


def _check_severity_model(v: Any) -> dict[str, Any]:
    ok = (
        isinstance(v, dict)
        and isinstance(v.get("id"), str)
        and 0 < len(v["id"]) <= ID_MAX
        and isinstance(v.get("name"), str)
        and bool(v["name"])
        and isinstance(v.get("levels"), list)
        and len(v["levels"]) > 0
        and all(
            isinstance(lv, dict)
            and isinstance(lv.get("value"), int)
            and not isinstance(lv.get("value"), bool)
            and isinstance(lv.get("label"), str)
            and isinstance(lv.get("color"), str)
            for lv in v["levels"]
        )
    )
    if not ok:
        raise JobError("severityModel must be a severity model with an id, a name and its levels.")
    return v


def _check_inspections(v: Any) -> list[dict[str, Any]]:
    if not isinstance(v, list) or not v:
        raise JobError("inspections must list at least one inspection.")
    out: list[dict[str, Any]] = []
    for item in v:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
            raise JobError("Each of inspections needs an id.")
        if any(e["id"] == item["id"] for e in out):
            raise JobError(f"Inspection {item['id']} is listed twice.")
        entry: dict[str, Any] = {"id": item["id"]}
        flights = item.get("flights")
        if flights is not None:
            if not isinstance(flights, list) or not all(isinstance(f, str) for f in flights):
                raise JobError("An inspection's flights must be a list of flight ids.")
            entry["flights"] = list(flights)
        if item.get("videos") is False:  # the person left the flight videos out
            entry["videos"] = False
        out.append(entry)
    return out


def _check_spaces(v: Any) -> dict[str, str] | None:
    if v is None:
        return None
    if not isinstance(v, dict):
        raise JobError("spaces must map inspection ids to space ids.")
    out: dict[str, str] = {}
    for k, sid in v.items():
        out[str(k)] = _id(sid, "A space id")
        if sid == MAIN_SPACE:
            raise JobError(f'The space id "{MAIN_SPACE}" is the project\'s own space; pick another one.')
    return out


def _export(params: dict[str, Any]):
    from .export import read_export

    return read_export(Path(params["src"]))


def _inspection(export, iid: str):
    for insp in export.inspections:
        if insp.id == iid:
            return insp
    raise JobError(f"The export has no inspection {iid}.")


def _read_manifest(project: Path) -> dict[str, Any]:
    return json.loads(safe_project_path(project, "manifest.json").read_text("utf-8"))


def _matrix(m) -> list[float] | None:
    return None if m is None else [float(v) for v in m.reshape(-1)]


def _las_count(ctx: StepContext, pdal: str | None, src: Path) -> int:
    from ..volumetric.cloud import LasHeader

    try:
        return LasHeader(src).count
    except JobError:
        if not pdal:
            raise
        return int(pc.read_summary(ctx, pdal, src).get("num_points") or 0)


def _points(ctx: StepContext, src: Path, matrix=None):
    """The finite points of an Inspector cloud (an uncompressed LAS), moved by ``matrix``; a large
    cloud is thinned to a 1 cm grid chunk by chunk, as the ray cast would thin it anyway."""
    import numpy as np

    from ..volumetric.cloud import LasHeader, read_las_chunks
    from .frames import _GRID_ABOVE, _grid_subsample, apply

    big = LasHeader(src).count > _GRID_ABOVE
    parts = []
    for x, y, z, _ in read_las_chunks(src, ctx.check):
        xyz = np.column_stack([x, y, z])
        xyz = xyz[np.isfinite(xyz).all(axis=1)]
        if len(xyz) and big:
            xyz = _grid_subsample(xyz)
        parts.append(apply(matrix, xyz))
    return np.concatenate(parts) if parts else np.zeros((0, 3))


def _captured_at(flight, time_us: int) -> str | None:
    from datetime import UTC, datetime

    if flight is None or flight.start_utc is None or flight.phase_start_us is None:
        return None
    seconds = flight.start_utc + (time_us - flight.phase_start_us) / 1e6
    return datetime.fromtimestamp(seconds, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _picture_size(path: Path) -> tuple[int, int] | None:
    """Pixel size of a picture from its header (the pixels are not read); None when unreadable."""
    from PIL import Image

    try:
        with Image.open(path) as im:
            return im.size
    except (OSError, ValueError):
        return None


def _photo_lens(image: Path) -> dict[str, Any]:
    """The main camera saves both 4:3 and widescreen stills. Its video aspect is only a fallback."""
    size = _picture_size(image)
    if size and min(size) > 0:
        return {**LENS, "aspect": round(size[0] / size[1], 4)}
    return dict(LENS)


def new_space_name(manifest: dict[str, Any], name: str, folder: str | None) -> str:
    """The name a space this job makes gets: ``name``, made distinct from the names of the
    project's listed spaces (``spaces.space_names``; a space the job made a moment ago is listed
    by then) with the export folder's name, then a number. The picker
    (apps/desktop/src/renderer/flyability/pickerModel.ts, ``spaceNames``) and the app's spaces
    made ahead (packages/project/src/builder/raw.ts) hold the same rule, so the name shown before
    an import is the name made; the shared cases are in
    packages/project/src/builder/flyability/__fixtures__/space-names.json."""
    return unique_space_name(name, space_names(manifest), folder)


def _started_at(seconds: float | None) -> str | None:
    """When a flight started, as the summary lists it, or None when the export has no start: the
    rule of the picker (``flightTimes`` in packages/project/src/builder/flyability/scan.ts), which
    takes a time above zero only (some exports write 0 for none). A number no calendar holds is no
    start either, and never stops the import."""
    from datetime import UTC, datetime

    if seconds is None or not seconds > 0:
        return None
    try:
        return datetime.fromtimestamp(int(seconds), UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (OverflowError, OSError, ValueError):
        return None


def _thermal_id(snapshot_id: str) -> str:
    return cap_id(f"{snapshot_id}-thermal")


def _disagrees(issue: dict[str, Any]) -> bool:
    """A finding the card marks as not matching the point cloud, by the card's own test
    (``locationLine`` in apps/desktop/src/renderer/flyability/locationCheck.ts): the check says
    "disagrees" and the cloud lies nearer than the drone's reading, or a distance is missing. One
    marked by the rule of an older import with the cloud farther away reads plain on the card and
    is not counted."""
    ext = issue.get("external")
    if (
        not isinstance(ext, dict)
        or ext.get("locationSourceChanged")
        or ext.get("locationCheck") != "disagrees"
    ):
        return False
    wall, hit = ext.get("wallDistanceM"), ext.get("hitDistanceM")
    if not isinstance(wall, (int, float)) or not isinstance(hit, (int, float)):
        return True
    return hit < wall


def _is_finding(issue: dict[str, Any]) -> bool:
    ext = issue.get("external")
    return (
        str(issue.get("id", "")).startswith("fly-")
        and isinstance(ext, dict)
        and ext.get("source") == "flyability"
    )


def _summary(
    insp,
    flights: list[Any],
    clouds: list[dict[str, Any]],
    lines: int,
    photos: dict[str, Any],
    held: list[Any],
    videos: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """``InspectorImportSummary`` (packages/schema/src/inspectorImport.ts) of one inspection: what
    this import brought into its space, the findings the space holds now and what was left out.
    ``leftOut.poisWithoutSnapshot`` is the export's count, the same on every space of the export
    (a point of interest names its asset, not an inspection): shown once, never added up.
    ``findings.differ`` counts the findings whose check says "disagrees": the point cloud lies
    nearer than the drone's distance reading. Most findings are "unchecked" (a shorter or missing
    reading proves nothing), so a zero here does not say the others were checked and agree."""
    listed = []
    for f in flights[:1000]:
        entry: dict[str, Any] = {"id": f.id, "name": f.name}
        started = _started_at(f.start_utc)
        if started is not None:
            entry["startedAt"] = started
        if f.duration_s is not None and f.duration_s > 0:
            entry["durationS"] = f.duration_s
        listed.append(entry)
    snaps = [s for poi in insp.pois for s in poi.snapshots]
    counts = photos.get("counts") or {}
    return {
        "at": now_iso(),
        "clouds": {
            "flights": sum(1 for c in clouds if c["flight"]),
            "merged": 1 if any(c["flight"] is None for c in clouds) else 0,
        },
        "flightLines": lines,
        "flights": listed,
        "findings": {
            "total": len(held),
            "unrated": sum(1 for i in held if i.get("severity") == "uncertain"),
            "unplaced": sum(
                1
                for i in held
                if not any(
                    isinstance(s, dict) and s.get("on") == "pointcloud" for s in i.get("sightings") or []
                )
            ),
            "differ": sum(1 for i in held if _disagrees(i)),
        },
        "pictures": {k: int(counts.get(k) or 0) for k in ("original", "annotated", "thermal")},
        "leftOut": {
            "poisWithoutSnapshot": insp.pois_without_snapshot,
            "adjustedPictures": sum(1 for s in snaps if s.adjusted),
            "cameraFrames": sum(1 for s in snaps if s.camera_frame),
            "thumbnails": sum(1 for s in snaps if s.thumbnail),
            "invalidPoses": sum(1 for s in snaps if not s.pose_valid),
        },
        # the flight videos planned and the state of each copy; absent when they were left out
        # and no earlier copy stands (with ``leftOut`` when they were left out but some do)
        **({"videos": videos} if videos is not None else {}),
    }


def _catalogue(manifest: dict[str, Any], cid: str, model_id: str) -> dict[str, Any]:
    """The manifest's catalogue ``cid`` (made when absent), with the untagged ``finding`` class."""
    cats = manifest.setdefault("classCatalogues", [])
    cat = next((c for c in cats if isinstance(c, dict) and c.get("id") == cid), None)
    if cat is None:
        cat = {"id": cid, "name": CATALOGUE_NAME, "assetType": ASSET_TYPE, "classes": []}
        cats.append(cat)
    classes = cat.setdefault("classes", [])
    if not any(isinstance(c, dict) and c.get("id") == DEFAULT_CLASS["id"] for c in classes):
        classes.insert(0, {**DEFAULT_CLASS, "severityModel": model_id})
    return cat


class FlyabilityImport:
    name = NAME
    title = "Flyability Inspector import"
    description = "Clouds, flight lines and findings from an Inspector export, one space per inspection."

    def validate(self, params: dict[str, Any]) -> dict[str, Any]:
        known_keys(params, {"src", "inspections", "severityModel", "catalogueId", "spaces"}, self.name)
        out: dict[str, Any] = {
            "src": text(params, "src", required=True),
            "inspections": _check_inspections(params.get("inspections")),
            "severityModel": _check_severity_model(params.get("severityModel")),
            "catalogueId": _id(params.get("catalogueId"), "catalogueId"),
        }
        spaces = _check_spaces(params.get("spaces"))
        if spaces is not None:
            out["spaces"] = spaces
        return out

    def inputs(self, params: dict[str, Any]) -> list[str]:
        return [params["src"]]

    def plan(self, params: dict[str, Any]) -> list[Step]:
        model_id = params["severityModel"]["id"]

        def selection(ctx: StepContext, export) -> list[tuple[dict[str, Any], Any, list[Any]]]:
            """(space record, inspection, selected flights) per selected inspection."""
            out = []
            for sp in ctx.outputs("read")["spaces"]:
                insp = _inspection(export, sp["inspection"])
                wanted = set(sp["flights"])
                out.append((sp, insp, [f for f in insp.flights if f.id in wanted]))
            return out

        # ---------------------------------------------------------------------------------- read
        def read(ctx: StepContext) -> dict[str, Any]:
            export = _export(params)
            manifest = _read_manifest(ctx.project)
            existing = [s for s in manifest.get("spaces") or [] if isinstance(s, dict)]
            by_source = {
                (s.get("source") or {}).get("inspectionId"): s["id"]
                for s in existing
                if isinstance(s.get("source"), dict) and isinstance(s.get("id"), str)
            }
            source_of = {
                s.get("id"): (s.get("source") or {}).get("inspectionId")
                for s in existing
                if isinstance(s.get("source"), dict)
            }
            mapping = params.get("spaces") or {}
            spaces: list[dict[str, Any]] = []
            claimed: dict[str, str] = {}  # space id -> the inspection this job puts in it
            for sel in params["inspections"]:
                insp = _inspection(export, sel["id"])
                sid = mapping.get(insp.id) or by_source.get(insp.id) or f"fly-{insp.id[:8]}"
                owner = source_of.get(sid)
                if owner and owner != insp.id:
                    raise JobError(
                        f"Space {sid} holds another Flyability inspection ({owner}); one space takes one "
                        f"inspection. Import inspection {insp.id} into a space of its own."
                    )
                if claimed.setdefault(sid, insp.id) != insp.id:
                    raise JobError(
                        f"Two inspections ({claimed[sid]} and {insp.id}) would go into space {sid}; "
                        "one space takes one inspection."
                    )
                known = {f.id for f in insp.flights}
                wanted = sel.get("flights")
                flights = [f.id for f in insp.flights if wanted is None or f.id in wanted]
                for fid in wanted or []:
                    if fid not in known:
                        ctx.log(f"The export has no flight {fid} in this inspection; it is skipped.", "warn")
                spaces.append(
                    {
                        "id": sid,
                        "name": insp.name.strip() or f"Inspection {insp.id[:8]}",
                        "inspection": insp.id,
                        "flights": flights,
                        "videos": sel.get("videos") is not False,
                    }
                )
                ctx.log(
                    f"Inspection {insp.name or insp.id}: {len(flights)} of {len(insp.flights)} flights, "
                    f"{len(insp.pois)} points of interest, into space {sid}."
                )
                videos = sum(f.videos for f in insp.flights if f.id in flights)
                if videos and sel.get("videos") is False:
                    ctx.log(f"{videos} flight video files are in the export; they were left out.")
                elif videos:
                    ctx.log(
                        f"{videos} flight video files are in the export; a smaller copy of each video is "
                        "made in the background after this import."
                    )
            # a point of interest names its asset, not an inspection: one count for the export
            lone = max((i.pois_without_snapshot for i in export.inspections), default=0)
            if lone:
                ctx.log(f"{lone} points of interest of the export have no snapshot and are left out.")
            if export.skipped_snapshots:
                ctx.log(f"{export.skipped_snapshots} snapshots name no known flight and are skipped.", "warn")
            return {"generation": export.generation, "skipped": export.skipped_snapshots, "spaces": spaces}

        # -------------------------------------------------------------------------------- clouds
        def clouds(ctx: StepContext) -> dict[str, Any]:
            export = _export(params)
            manifest = _read_manifest(ctx.project)
            todo: list[dict[str, Any]] = []
            # file name -> layer: a name another layer holds goes to a layer only when it is that one
            taken = {
                (layer.get("src") or {}).get("path"): layer.get("id")
                for layer in manifest.get("layers") or []
                if isinstance(layer, dict) and isinstance(layer.get("src"), dict)
            }
            # a layer that already exists keeps the file it has (a phase-1 project may hold
            # undefined.copc.laz), so a re-import neither converts it again nor orphans it
            current = {lid: path for path, lid in taken.items() if path and lid}
            for sp, insp, flights in selection(ctx, export):
                sid = sp["id"]
                order = {f.id: i + 1 for i, f in enumerate(insp.flights)}
                for f in flights:
                    if f.cloud is None:
                        ctx.log(f"{f.name or f.id} has no point cloud in the export.", "warn")
                        continue
                    lid = cap_id(f"{sid}-{f.id[:8]}-cloud")
                    n = order[f.id]
                    todo.append(
                        {
                            "space": sid,
                            "flight": f.id,
                            "src": str(f.cloud),
                            "matrix": _matrix(f.transform),
                            "layer": lid,
                            "name": f"Flight #{n} cloud",
                            "rel": current.get(lid)
                            or _cloud_rel(taken, sid, _flight_stem(f.name, f.id), lid, f.id[:8]),
                        }
                    )
                if insp.merged_cloud is not None:
                    lid = cap_id(f"{sid}-merged")
                    todo.append(
                        {
                            "space": sid,
                            "flight": None,
                            "src": str(insp.merged_cloud),
                            "matrix": None,
                            "layer": lid,
                            "name": "Merged cloud",
                            "rel": current.get(lid) or _cloud_rel(taken, sid, "merged", lid, insp.id[:8]),
                        }
                    )
            if not todo:
                return {"clouds": []}
            pdal = pc.find_pdal()
            if not pdal:
                raise JobError(pc.PDAL_MISSING)
            records: dict[str, dict[str, Any]] = {}
            for i, c in enumerate(todo):
                ctx.check()
                lo, hi = i / len(todo), (i + 1) / len(todo)
                src = Path(c["src"])
                st = src.stat()
                c["bytes"], c["mtimeNs"] = st.st_size, st.st_mtime_ns
                c["points"] = _las_count(ctx, pdal, src)
                sid = c["space"]
                if sid not in records:
                    path = safe_project_path(ctx.project, f"{_imports(sid)}/clouds.json")
                    try:
                        doc = json.loads(path.read_text("utf-8")) if path.is_file() else {}
                    except ValueError:
                        doc = {}
                    records[sid] = doc.get("clouds") if isinstance(doc.get("clouds"), dict) else {}
                was = records[sid].get(c["rel"])
                if ctx.out(c["rel"]).is_file() and was == _cloud_key(c):
                    c["staged"] = None
                    ctx.log(f"{c['name']}: unchanged since the last import, kept as it is.")
                    continue
                c["staged"] = f"clouds/{sid}/{Path(c['rel']).name}"
                staged = ctx.stage(c["staged"])
                ctx.progress(lo, f"{c['name']}: {c['points']:,} points")
                needs_las = c["matrix"] is not None or src.suffix.lower() not in pc.LAS_EXTENSIONS
                record = (pc.las_record_length(src) or pc.DEFAULT_RECORD) if needs_las else None
                pc.check_space(ctx.staging, pc.disk_needed(c["points"], record))
                prepared: Path | None = None
                las, start = src, lo
                try:
                    if needs_las:
                        prepared = ctx.stage("source.las")
                        mid = lo + (hi - lo) * 0.3
                        pc.prepare_las(
                            ctx, pdal, src, prepared, None, c["points"], (lo, mid), matrix=c["matrix"]
                        )
                        las, start = prepared, mid
                    writer = pc.build_copc(ctx, las, staged, c["points"], None, start)
                finally:
                    if prepared is not None:
                        prepared.unlink(missing_ok=True)
                ctx.log(
                    f"{c['name']}: built with {writer}"
                    + (", aligned by its flight's transform." if c["matrix"] else ".")
                )
            return {"clouds": todo}

        # --------------------------------------------------------------------------------- paths
        def paths(ctx: StepContext) -> dict[str, Any]:
            import numpy as np

            from .export import read_trajectory
            from .frames import apply_pose, camera_from_body, three_camera_q, to_scene

            export = _export(params)
            out: list[dict[str, Any]] = []
            for sp, insp, flights in selection(ctx, export):
                sid = sp["id"]
                order = {f.id: i + 1 for i, f in enumerate(insp.flights)}
                for f in flights:
                    ctx.check()
                    if f.trajectory is None:
                        ctx.log(f"{f.name or f.id} has no trajectory in the export.", "warn")
                        continue
                    rows = read_trajectory(f.trajectory)
                    rows = rows[np.isfinite(rows).all(axis=1)]
                    rows = rows[np.linalg.norm(rows[:, 4:8], axis=1) > 1e-6] if len(rows) else rows
                    if not len(rows):
                        ctx.log(f"{f.name or f.id}: the trajectory has no usable sample.", "warn")
                        continue
                    rows = rows[rows[:, 0] >= 0]  # seconds since boot; nothing before it
                    if not len(rows):
                        ctx.log(f"{f.name or f.id}: the trajectory has no usable sample.", "warn")
                        continue
                    t0 = float(rows[0, 0])
                    samples = []
                    for row in rows:
                        pos, q = apply_pose(f.transform, row[1:4], row[4:8])
                        _, cam_q = camera_from_body(pos, q, 0.0)
                        samples.append(
                            {
                                "t": round((float(row[0]) - t0) * 1000, 3),
                                "pos": [round(float(v), 5) for v in to_scene(pos)],
                                "q": [round(v, 7) for v in three_camera_q(cam_q)],
                            }
                        )
                    start_ms = 0
                    if f.start_utc is not None:
                        shift = 0.0 if f.phase_start_us is None else t0 - f.phase_start_us / 1e6
                        start_ms = round((f.start_utc + shift) * 1000)
                    f8 = f.id[:8]
                    staged = f"poses/{sid}/{f8}.flight.json"
                    atomic_write_json(
                        ctx.stage(staged),
                        {"schema": "aio.flight/1", "startUtcMs": start_ms, "lens": LENS, "samples": samples},
                    )
                    n = order[f.id]
                    out.append(
                        {
                            "space": sid,
                            "flight": f.id,
                            "staged": staged,
                            "rel": f"{_imports(sid)}/poses/{f8}.flight.json",
                            "layer": cap_id(f"{sid}-{f8}-path"),
                            "name": f"Flight #{n} path",
                            "bootStartS": t0,
                            "startUtcMs": start_ms,
                            "color": LINE_COLORS[(n - 1) % len(LINE_COLORS)],
                            "samples": len(samples),
                        }
                    )
            return {"paths": out}

        # -------------------------------------------------------------------------------- photos
        def photos(ctx: StepContext) -> dict[str, Any]:
            from .frames import apply_pose, three_camera_q, to_scene

            export = _export(params)
            layers: dict[str, dict[str, Any]] = {}
            for sp, insp, _ in selection(ctx, export):
                sid = sp["id"]
                by_id = {f.id: f for f in insp.flights}
                layer = layers.setdefault(
                    sid,
                    {
                        "space": sid,
                        "layer": cap_id(f"{sid}-photos"),
                        "items": [],
                        "files": [],
                        "counts": {"original": 0, "annotated": 0, "thermal": 0},
                    },
                )
                for poi in insp.pois:
                    for s in poi.snapshots:
                        ctx.check()
                        flight = by_id.get(s.flight_id)
                        pose: dict[str, Any] = {}
                        if s.pose_valid:
                            pos, q = apply_pose(
                                flight.transform if flight else None, s.camera_pos, s.camera_q
                            )
                            pose = {
                                "pos": [round(float(v), 5) for v in to_scene(pos)],
                                "q": [round(v, 7) for v in three_camera_q(q)],
                            }
                        taken = _captured_at(flight, s.time_us)
                        # the adjusted picture, the camera frame and the thumbnail repeat the
                        # original and stay out (the summary counts them)
                        for kind, image, pid in (
                            ("original", s.photo, cap_id(s.id)),
                            ("annotated", s.annotated, cap_id(f"{s.id}-annotated")),
                            ("thermal", s.thermal, _thermal_id(s.id)),
                        ):
                            if image is None or image.suffix.lower() not in PHOTO_SUFFIXES:
                                continue
                            name = f"{pid}{image.suffix.lower()}"
                            staged = f"photos/{sid}/{name}"
                            shutil.copyfile(image, ctx.stage(staged))
                            rel = f"{_imports(sid)}/photos/{name}"
                            layer["files"].append([staged, rel])
                            layer["counts"][kind] += 1
                            layer["items"].append(
                                {
                                    "id": pid,
                                    "src": {"path": rel},
                                    **({"takenAt": taken} if taken else {}),
                                    **pose,
                                    # LENS is the main camera's: the thermal camera has its own.
                                    # The record says it is the thermal picture (`thermal` on a
                                    # PhotoRef in @aio/schema), since a long id is shortened and
                                    # then no longer ends in "-thermal"; the caption reads this.
                                    **(
                                        {"thermal": True}
                                        if kind == "thermal"
                                        else {"lens": _photo_lens(image)}
                                    ),
                                }
                            )
            return {"photos": list(layers.values())}

        # -------------------------------------------------------------------------------- videos
        def videos(ctx: StepContext) -> dict[str, Any]:
            """Plan the footage of each flight; no video is opened or copied here."""
            from . import video as fv

            export = _export(params)
            root = Path(params["src"])
            lines = {(p["space"], p["flight"]): p for p in ctx.outputs("paths")["paths"]}
            out: dict[str, Any] = {}
            poses: list[list[str]] = []
            retained_clocks: dict[str, int] = {}
            for sp, insp, flights in selection(ctx, export):
                sid = sp["id"]
                if sid in out:
                    continue
                # A retained copy must follow its refreshed pose clock even when the operator
                # opted out of preparing videos. Never queue another copy in that case.
                prepare = sp.get("videos", True)
                retained = (
                    set() if prepare else {i["flight"] for i in fv.read_plan(ctx.project, sid) if "done" in i}
                )
                order = {f.id: i + 1 for i, f in enumerate(insp.flights)}
                items: list[dict[str, Any]] = []
                with_main = 0
                for f in flights:
                    ctx.check()
                    if not prepare and f.id not in retained:
                        continue
                    if not f.main_videos:
                        ctx.log(f"{f.name or f.id} has no main camera video in the export.", "warn")
                    if not f.main_videos and f.thermal_video is None:
                        continue
                    with_main += 1 if f.main_videos else 0
                    line = lines.get((sid, f.id))
                    if line is not None:
                        rel, start_ms, boot_s = (
                            line["rel"],
                            int(line["startUtcMs"]),
                            float(line["bootStartS"]),
                        )
                    else:
                        # no flight line: the video stands still at the space's origin, on the
                        # flight's clock, so it still plays and a finding still opens its moment
                        boot_us = f.phase_start_us if f.phase_start_us is not None else f.video_offset_us
                        boot_s = (boot_us or 0) / 1e6
                        start_ms = 0 if f.start_utc is None else round(f.start_utc * 1000)
                        staged = f"poses/{sid}/{f.id[:8]}.video.flight.json"
                        rel = f"{_imports(sid)}/poses/{f.id[:8]}.video.flight.json"
                        atomic_write_json(
                            ctx.stage(staged),
                            {
                                "schema": "aio.flight/1",
                                "startUtcMs": start_ms,
                                "lens": LENS,
                                "samples": [{"t": 0, "pos": [0, 0, 0], "q": [0, 0, 0, 1]}],
                            },
                        )
                        poses.append([staged, rel])
                    if not prepare:
                        retained_clocks[rel] = start_ms
                        continue
                    items += fv.plan_items(root, sid, f, order[f.id], rel, start_ms, boot_s)
                if not prepare:
                    continue
                out[sid] = {"items": items, "flights": len(flights), "withMain": with_main}
                ctx.log(
                    f"Space {sid}: {len(items)} flight videos planned from {len(flights)} flights; "
                    "their smaller copies are made after the import."
                )
            return {"spaces": out, "poses": poses, "retainedClocks": retained_clocks}

        # -------------------------------------------------------------------------------- locate
        def locate(ctx: StepContext) -> dict[str, Any]:
            import numpy as np

            from .frames import apply_pose, cast, to_scene, view_axis

            export = _export(params)
            built = ctx.outputs("clouds")["clouds"]
            out: dict[str, Any] = {}
            invalid = 0
            for sp, insp, flights in selection(ctx, export):
                sid = sp["id"]
                by_id = {f.id: f for f in insp.flights}
                flight_layer = {c["flight"]: c["layer"] for c in built if c["space"] == sid and c["flight"]}
                merged_layer = next(
                    (
                        c["layer"]
                        for c in built
                        if c["space"] == sid and c["flight"] is None and c["src"] == str(insp.merged_cloud)
                    ),
                    None,
                )
                if insp.merged_cloud is not None:
                    pts = _points(ctx, insp.merged_cloud)
                else:
                    parts = [_points(ctx, f.cloud, f.transform) for f in flights if f.cloud is not None]
                    pts = np.concatenate(parts) if parts else np.zeros((0, 3))
                snaps = [s for poi in insp.pois for s in poi.snapshots]
                invalid += sum(1 for s in snaps if not s.pose_valid)
                placed = [s for s in snaps if s.pose_valid]
                origins, dirs = [], []
                for s in placed:
                    f = by_id.get(s.flight_id)
                    pos, q = apply_pose(f.transform if f else None, s.camera_pos, s.camera_q)
                    origins.append(pos)
                    dirs.append(view_axis(q))
                # A sensor return can indicate an obstruction missing from the scan. Never
                # extend a missed cast to a distant surface past such a reading.
                hits = cast(
                    pts,
                    np.array(origins).reshape(-1, 3),
                    np.array(dirs).reshape(-1, 3),
                    allow_distant=[s.wall_distance is None for s in placed],
                )
                hit_m: dict[str, float | None] = {}
                scene: dict[str, list[float] | None] = {}
                hit_layer: dict[str, str] = {}
                for s, o, d, h in zip(placed, origins, dirs, hits, strict=True):
                    ok = math.isfinite(float(h))
                    hit_m[s.id] = float(h) if ok else None
                    scene[s.id] = [round(float(v), 5) for v in to_scene(o + h * d)] if ok else None
                    lid = merged_layer or flight_layer.get(s.flight_id)
                    if lid:
                        hit_layer[s.id] = lid
                found = sum(1 for v in hit_m.values() if v is not None)
                ctx.log(
                    f"Space {sid}: {found} of {len(placed)} snapshots meet the cloud, {len(pts):,} points cast into."
                )
                out[insp.id] = {"hit_m": hit_m, "scene_point": scene, "hit_layer": hit_layer}
            return {"spaces": out, "invalid_pose": invalid}

        # ------------------------------------------------------------------------------ findings
        def findings(ctx: StepContext) -> dict[str, Any]:
            from .findings import FindingContext, build_issue, category_classes, photo_points

            export = _export(params)
            manifest = _read_manifest(ctx.project)
            existing = _read_issues(ctx.project)[1]
            codes = {
                i["id"]: i["code"]
                for i in existing
                if isinstance(i, dict) and isinstance(i.get("id"), str) and isinstance(i.get("code"), str)
            }
            sel = selection(ctx, export)
            cat = _catalogue(copy.deepcopy(manifest), params["catalogueId"], model_id)
            located = ctx.outputs("locate")["spaces"]
            now = now_iso()
            imported: list[dict[str, Any]] = []
            thermal: list[str] = []
            skipped = int(ctx.outputs("read").get("skipped") or 0)
            planned = ctx.outputs("videos")["spaces"]
            for sp, insp, _ in sel:
                # Snapshot tags can differ between inspections of the same asset POI.
                _, class_of = category_classes(insp.pois, cat, model_id)
                loc = located.get(insp.id, {})
                offsets = {f.id: f.video_offset_us for f in insp.flights}
                films = {
                    i["flight"]: (i["layer"], offsets[i["flight"]])
                    for i in (planned.get(sp["id"]) or {}).get("items") or []
                    if i["kind"] == "main" and offsets.get(i["flight"]) is not None
                }
                fctx = FindingContext(
                    inspection_id=insp.id,
                    hit_layer=dict(loc.get("hit_layer") or {}),
                    hit_m={k: (math.nan if v is None else v) for k, v in (loc.get("hit_m") or {}).items()},
                    scene_point=dict(loc.get("scene_point") or {}),
                    photos_layer=cap_id(f"{sp['id']}-photos"),
                    severity_model_id=model_id,
                    now=now,
                    existing_codes=codes,
                    class_of=class_of,
                    flight_datetime={f.id: f.start_utc for f in insp.flights if f.start_utc is not None},
                    phase_start_us={
                        f.id: f.phase_start_us for f in insp.flights if f.phase_start_us is not None
                    },
                    video=films,
                )
                for poi in insp.pois:
                    issue = build_issue(poi, fctx)
                    if issue is None:
                        skipped += 1
                        continue
                    # the space it is in, kept when the layer it was seen on is deleted
                    issue["space"] = sp["id"]
                    # the thermal original: the third picture of each snapshot (D16)
                    for s in poi.snapshots:
                        ok = s.thermal is not None and s.thermal.suffix.lower() in PHOTO_SUFFIXES
                        size = _picture_size(s.thermal) if ok else None
                        if size is None:
                            continue
                        if s.thermal_points:
                            issue["sightings"].extend(
                                photo_points(s.thermal_points, size, fctx.photos_layer, _thermal_id(s.id))
                            )
                            thermal.append(_thermal_id(s.id))
                            continue
                        issue["sightings"].append(
                            {
                                "on": "image",
                                "layer": fctx.photos_layer,
                                "photo": _thermal_id(s.id),
                                "evidenceOnly": True,
                                "geom": {"type": "box", "x": 0, "y": 0, "w": size[0], "h": size[1]},
                            }
                        )
                        thermal.append(_thermal_id(s.id))
                    imported.append(issue)
            # the thermal pictures by photo id: a finding kept with a person's edits gets them too
            atomic_write_json(ctx.stage("issues-imported.json"), {"issues": imported, "thermal": thermal})
            checks = [i["external"]["locationCheck"] for i in imported]
            return {
                "imported": len(imported),
                "skipped": skipped,
                "disagree": sum(1 for i in imported if _disagrees(i)),
                "no_hit": checks.count("no-hit"),
            }

        # ------------------------------------------------------------------------------ register
        def register(ctx: StepContext) -> dict[str, Any]:
            from . import video as fv
            from .findings import category_classes, keep_location, merge_issues

            export = _export(params)
            root = Path(params["src"])
            video_out = ctx.outputs("videos")
            spaces = ctx.outputs("read")["spaces"]
            cloud_out = ctx.outputs("clouds")["clouds"]
            path_out = ctx.outputs("paths")["paths"]
            photo_out = ctx.outputs("photos")["photos"]
            moves = [(c["staged"], c["rel"]) for c in cloud_out if c.get("staged")]
            moves += [(p["staged"], p["rel"]) for p in path_out]
            moves += [(a, b) for layer in photo_out for a, b in layer["files"]]
            moves += [(a, b) for a, b in video_out.get("poses") or []]
            with manifest_lock(ctx.project):
                commit_files(ctx, moves, announce=False)
                mpath = safe_project_path(ctx.project, "manifest.json")
                manifest = json.loads(mpath.read_text("utf-8"))
                # spaces
                listed = manifest.setdefault("spaces", [])
                have = {s.get("id") for s in listed if isinstance(s, dict)}
                folder = Path(params["src"]).name

                def source_of(insp) -> dict[str, Any]:
                    source: dict[str, Any] = {"kind": "flyability", "inspectionId": insp.id}
                    if export.asset_name:
                        source["assetName"] = export.asset_name
                    return source

                for sp in spaces:
                    if sp["id"] in have:
                        continue  # an existing space keeps its name and frame
                    insp = _inspection(export, sp["inspection"])
                    listed.append(
                        {
                            "id": sp["id"],
                            # a name no other space has, by the rule the picker shows it with
                            "name": new_space_name(manifest, sp["name"], folder),
                            "crs": dict(LOCAL_CRS),
                            "origin": [0, 0, 0],
                            "source": source_of(insp),
                        }
                    )
                    have.add(sp["id"])
                # layers
                layers = manifest.setdefault("layers", [])
                index = {layer.get("id"): i for i, layer in enumerate(layers) if isinstance(layer, dict)}
                made: dict[str, list[str]] = {sp["id"]: [] for sp in spaces}

                def put(layer: dict[str, Any], merge_items: bool = False) -> None:
                    lid = layer["id"]
                    made.setdefault(layer["space"], []).append(lid)
                    if lid not in index:
                        index[lid] = len(layers)
                        layers.append(layer)
                        return
                    old = layers[index[lid]]
                    keep = {k: old[k] for k in ("name", "visible", "capture") if k in old}
                    if merge_items:  # photos of another inspection in the same space stay
                        ids = {it["id"] for it in layer["items"]}
                        layer["items"] += [it for it in old.get("items") or [] if it.get("id") not in ids]
                    layers[index[lid]] = {**layer, **keep}

                merged_spaces = {c["space"]: True for c in cloud_out if c["flight"] is None}
                for c in cloud_out:
                    if not c.get("staged") and c["layer"] in index:
                        made.setdefault(c["space"], []).append(c["layer"])
                        continue  # unchanged: the layer stays as it is
                    put(
                        {
                            "kind": "pointcloud",
                            "id": c["layer"],
                            "name": c["name"],
                            # six overlapping flight clouds are too much at first: with a
                            # merged cloud in the space only that one shows
                            "visible": c["flight"] is None or not merged_spaces.get(c["space"]),
                            "src": {"path": c["rel"]},
                            "format": "copc",
                            **({"pointCount": c["points"]} if c["points"] else {}),
                            "space": c["space"],
                        }
                    )
                for p in path_out:
                    put(
                        {
                            "kind": "flightline",
                            "id": p["layer"],
                            "name": p["name"],
                            "visible": True,
                            "src": {"path": p["rel"]},
                            "flight": p["flight"],
                            "bootStartS": p["bootStartS"],
                            "color": p["color"],
                            "space": p["space"],
                        }
                    )
                for ph in photo_out:
                    if ph["items"]:
                        put(
                            {
                                "kind": "photos",
                                "id": ph["layer"],
                                "name": "Finding photos",
                                "visible": True,
                                "items": ph["items"],
                                "space": ph["space"],
                            },
                            merge_items=True,
                        )

                def drop_video_layer(lid: str) -> None:
                    """A video layer whose copy is not (or no longer) a copy of the original: it
                    must not play as if it were ready."""
                    at = index.get(lid)
                    if at is None or not isinstance(layers[at], dict) or layers[at].get("kind") != "video":
                        return
                    del layers[at]
                    index.clear()
                    index.update({x.get("id"): n for n, x in enumerate(layers) if isinstance(x, dict)})

                # the flight videos: the plan, with the copies an earlier import's plan records.
                # A copy that is there keeps its layer; the others get theirs when they are made,
                # and a layer of an earlier copy that no longer stands (its original changed) goes.
                planned = video_out.get("spaces") or {}
                retained_clocks = video_out.get("retainedClocks") or {}
                video_summary: dict[str, dict[str, Any]] = {}
                # where the export is, kept inside the project: a project moved, copied or restored
                # from backup still finds it for Prepare the videos (2 Dec 2026)
                exported = fv.source_record(root, (i.id for i in export.inspections))
                kept_videos: set[str] = set()
                unlocated: set[tuple[str, str]] = set()
                summary_flights: dict[str, list[Any]] = {}
                for sp in spaces:
                    sid = sp["id"]
                    insp = _inspection(export, sp["inspection"])
                    space = next(s for s in listed if isinstance(s, dict) and s.get("id") == sid)
                    previous = (space.get("source") or {}).get("summary") or {}
                    wanted = set(sp["flights"])
                    order = {f.id: n for n, f in enumerate(insp.flights)}
                    unselected = order.keys() - wanted
                    if insp.merged_cloud is None:
                        unlocated.update((sid, fid) for fid in unselected)
                    plan = planned.get(sid)
                    earlier = fv.read_plan(ctx.project, sid)
                    # The summary also supplies flight names for findings and the register.
                    # Keep previously imported flights in export order, even those without video.
                    known = wanted | {f["id"] for f in previous.get("flights") or []}
                    known.update(i["flight"] for i in earlier)
                    summary_flights[sid] = [f for f in insp.flights if f.id in known]
                    if plan is None and not earlier:
                        continue
                    # A partial import has no new evidence about the other flights. Keep their
                    # plans, layers and copy states, even if the selected flight has no video.
                    kept = [i for i in earlier if i["flight"] in unselected]
                    kept_layers = {i["layer"] for i in kept}
                    kept_videos.update(kept_layers)
                    states = {
                        c["layer"]: c["state"]
                        for c in (previous.get("videos") or {}).get("copies") or []
                        if c["layer"] in kept_layers
                    }
                    for lid in kept_layers:
                        if states.get(lid) == "ready" and lid not in index:
                            states[lid] = "waiting"

                    old = [i for i in earlier if i["flight"] not in unselected]
                    # With videos left out, only finished copies that still stand are kept
                    # for the selected flights. Otherwise replace their plan, including when
                    # an original disappeared and the new plan has no item for its layer.
                    fresh_items = fv.carry_done(plan["items"], old) if plan is not None else old
                    items = list(kept)
                    for item in fresh_items:
                        lid = item["layer"]
                        if fv.copy_done(ctx.project, root, item):
                            if plan is None and item["pose"] in retained_clocks:
                                item["startUtcMs"] = retained_clocks[item["pose"]]
                            states[lid] = "ready"
                            put(fv.video_layer(sid, item))
                            if plan is None:
                                kept_videos.add(lid)
                            items.append(item)
                        elif plan is not None:
                            item.pop("done", None)
                            items.append(item)
                        elif "done" in item:
                            with contextlib.suppress(OSError, JobError):
                                safe_project_path(ctx.project, item["rel"]).unlink(missing_ok=True)
                    for lid in {i["layer"] for i in old + fresh_items}:
                        if states.get(lid) != "ready":
                            drop_video_layer(lid)
                    items.sort(key=lambda i: order.get(i["flight"], len(order)))
                    fv.write_plan(ctx.project, sid, items, exported)
                    if plan is not None or items:
                        flights = summary_flights[sid]
                        main = {i["flight"] for i in items if i["kind"] == "main"}
                        with_main = sum(1 for f in flights if f.main_videos or f.id in main)
                        summary = fv.summary_videos(items, states, len(flights), with_main)
                        if plan is None and all(c["state"] == "ready" for c in summary["copies"]):
                            summary["leftOut"] = True
                        video_summary[sid] = summary
                # severity model and class catalogue
                models = manifest.setdefault("severityModels", [])
                if not any(isinstance(m, dict) and m.get("id") == model_id for m in models):
                    model = copy.deepcopy(params["severityModel"])
                    for level in model.get("levels") or []:
                        if isinstance(level, dict):
                            level.setdefault("criteria", "")  # the schema requires it
                    models.append(model)
                cat = _catalogue(manifest, params["catalogueId"], model_id)
                pois = [p for sp in spaces for p in _inspection(export, sp["inspection"]).pois]
                category_classes(pois, cat, model_id)
                # what each cloud was built from, so an unchanged one is kept next time
                for sid in {c["space"] for c in cloud_out}:
                    rpath = safe_project_path(ctx.project, f"{_imports(sid)}/clouds.json")
                    try:
                        doc = json.loads(rpath.read_text("utf-8")) if rpath.is_file() else {}
                    except ValueError:
                        doc = {}
                    recs = doc.get("clouds") if isinstance(doc.get("clouds"), dict) else {}
                    for c in cloud_out:
                        if c["space"] == sid:
                            recs[c["rel"]] = _cloud_key(c)
                    atomic_write_json(rpath, {"schema": CLOUD_RECORD, "clouds": recs}, indent=2)
                # issues: every edit and every issue the import does not make are kept
                ipath, current, doc = _read_issues(ctx.project, with_doc=True)
                staged = json.loads(ctx.stage("issues-imported.json").read_text("utf-8"))
                imported = staged["issues"]
                layer_space = {
                    layer.get("id"): space_of_layer(layer, manifest)
                    for layer in manifest["layers"]
                    if isinstance(layer, dict)
                }
                owners = {
                    s["id"]: (s.get("source") or {}).get("inspectionId")
                    for s in listed
                    if isinstance(s, dict) and "id" in s
                }
                owners.update({sp["id"]: sp["inspection"] for sp in spaces})
                _reconcile_finding_ids(current, imported, export, owners, layer_space)
                fresh_ids = {i["id"] for i in imported}
                _settle_codes(current, imported)
                prior = {i["id"]: i for i in current if _is_finding(i)}
                for i in imported:
                    saved = prior.get(i["id"])
                    flight = i["external"].get("flight")
                    if (
                        saved is not None
                        and (i["space"], flight) in unlocated
                        and saved["external"].get("flight") == flight
                        and not any(s["on"] == "pointcloud" for s in i["sightings"])
                    ):
                        keep_location(saved, i)
                issues, counts = merge_issues(current, imported, set(staged.get("thermal") or []))
                # a finding a person edited is kept as saved: it still learns its video moment, and
                # loses one the export no longer gives (it no longer says when the video started).
                # A moment in an unselected flight or a standing copy left out this time stays.
                moments = {i["id"]: i["external"]["video"] for i in imported if "video" in i["external"]}
                for i in issues:
                    ext = i.get("external")
                    if (
                        i.get("id") not in fresh_ids
                        or not isinstance(ext, dict)
                        or ext.get("locationSourceChanged")
                    ):
                        continue
                    was = prior.get(i["id"], {}).get("external", {}).get("video") or {}
                    if i["id"] in moments:
                        ext["video"] = moments[i["id"]]
                    elif was.get("layer") in kept_videos:
                        ext["video"] = was
                    else:
                        ext.pop("video", None)
                # earlier findings of this inspection the export no longer has (never other issues)
                mine = {
                    layer.get("id")
                    for layer in manifest["layers"]
                    if isinstance(layer, dict) and layer.get("space") in made
                }
                counts["kept_missing"] = sum(1 for i in issues if i["id"] not in fresh_ids and _ours(i, mine))
                # what this import brought and left out, kept on each space with its description
                summaries: dict[str, dict[str, Any]] = {}
                for sp in spaces:
                    sid = sp["id"]
                    if sid in summaries:
                        continue
                    insp = _inspection(export, sp["inspection"])
                    held = [i for i in issues if _is_finding(i) and _issue_space(i, layer_space, have) == sid]
                    for i in held:
                        i["space"] = sid  # also on a finding kept from a build that did not record it
                    summaries[sid] = _summary(
                        insp,
                        summary_flights[sid],
                        [c for c in cloud_out if c["space"] == sid],
                        sum(1 for p in path_out if p["space"] == sid),
                        next((ph for ph in photo_out if ph["space"] == sid), {}),
                        held,
                        video_summary.get(sid),
                    )
                    space = next(s for s in listed if isinstance(s, dict) and s.get("id") == sid)
                    if not isinstance(space.get("source"), dict):
                        space["source"] = source_of(insp)
                    space["source"]["summary"] = summaries[sid]
                    if insp.description:
                        space["description"] = insp.description[:DESCRIPTION_MAX]
                shutil.copyfile(mpath, mpath.with_name("manifest.json.bak"))
                atomic_write_json(mpath, manifest, indent=2)
                if ipath.exists():
                    shutil.copyfile(ipath, ipath.with_name("issues.json.bak"))
                atomic_write_json(ipath, {**doc, "schema": ISSUES_SCHEMA, "issues": issues}, indent=2)
            ctx.artifact("issues.json")
            found = ctx.outputs("findings")
            counts.update(
                {
                    "disagree": int(found.get("disagree") or 0),
                    "no_hit": int(found.get("no_hit") or 0),
                    "skipped": int(found.get("skipped") or 0),
                    "invalid_pose": int(ctx.outputs("locate").get("invalid_pose") or 0),
                }
            )
            ctx.log(
                f"Findings: {counts['added']} new, {counts['refreshed']} refreshed, "
                f"{counts['kept_edited']} edited by a person and kept, {counts['kept_missing']} earlier ones kept; "
                f"for {counts['disagree']} the cloud lies nearer than the drone's wall distance (the others "
                f"are not thereby checked), {counts['no_hit']} meet no cloud, "
                f"{counts['skipped']} skipped, {counts['invalid_pose']} snapshots without a valid pose."
            )
            seen: list[str] = []
            out_spaces = []
            for sp in spaces:
                if sp["id"] in seen:
                    continue
                seen.append(sp["id"])
                name = next(
                    (s.get("name") for s in manifest["spaces"] if s.get("id") == sp["id"]), sp["name"]
                )
                summary = summaries[sp["id"]]
                out_spaces.append(
                    {
                        "id": sp["id"],
                        "name": name,
                        "layers": sorted(set(made.get(sp["id"], []))),
                        "summary": summary,
                    }
                )
                c, f, p, left = (summary[k] for k in ("clouds", "findings", "pictures", "leftOut"))
                ctx.log(
                    f"{name}: {c['flights']} flight clouds and {c['merged']} merged, "
                    f"{summary['flightLines']} flight lines, {f['total']} findings ({f['unrated']} not rated, "
                    f"{f['unplaced']} without a place), {p['original']} original, {p['annotated']} annotated "
                    f"and {p['thermal']} thermal pictures. Left out: {left['adjustedPictures']} adjusted "
                    f"pictures, {left['cameraFrames']} camera frames, {left['thumbnails']} thumbnails, and "
                    f"of the whole export {left['poisWithoutSnapshot']} points of interest without a "
                    "snapshot."
                )
                v = summary.get("videos")
                if v is None:
                    ctx.log(f"{name}: the flight videos were left out.")
                elif v.get("leftOut"):
                    ctx.log(
                        f"{name}: the flight videos were left out; the {len(v['copies'])} copies an "
                        "earlier import made are kept."
                    )
                else:
                    ready = sum(1 for c in v["copies"] if c["state"] == "ready")
                    ctx.log(
                        f"{name}: {v['main']} main camera and {v['thermal']} thermal videos; {ready} copies "
                        f"are there, the others are made in the background. {v['missing']} flights have no "
                        "main camera video."
                    )
            return {"spaces": out_spaces, "findings": counts}

        return [
            Step("read", "Read the export", read, weight=0.2),
            Step("clouds", "Convert the point clouds", clouds, weight=10),
            Step("paths", "Write the flight lines", paths, weight=0.5),
            Step("photos", "Copy the finding photos", photos, weight=0.5),
            Step("videos", "List the flight videos", videos, weight=0.1),
            Step("locate", "Place the findings on the cloud", locate, weight=2),
            Step("findings", "Make the findings", findings, weight=0.3),
            Step("register", "Add everything to the project", register, weight=0.3),
        ]


def _reconcile_finding_ids(
    current: list[dict[str, Any]],
    imported: list[dict[str, Any]],
    export,
    owners: dict[str, Any],
    layer_space: dict[Any, str],
) -> None:
    """Choose ids under the manifest lock, before merging edits or settling codes.

    A POI belongs to the asset. Count every inspection, even those outside this job, so
    selecting them separately or in reverse order gives the same ids. Only an old finding's
    own inspection can reuse its unqualified id. An earlier combined import could even write
    that id twice: keep the first link and give the other record its own id before the merge
    indexes them, so neither person's edits are lost.
    """
    from .findings import _next_code, finding_id

    occurrences = Counter(p.id for insp in export.inspections for p in insp.pois)
    flight_owner = {f.id: insp.id for insp in export.inspections for f in insp.flights}
    listed = set(owners)
    legacy_owner: dict[str, str] = {}
    occupied = {i["id"] for i in current if isinstance(i.get("id"), str)}
    codes = Counter(i["code"] for i in current if isinstance(i.get("code"), str))
    for issue in current:
        if not _is_finding(issue) or not isinstance(issue.get("code"), str):
            continue
        ext = issue["external"]
        poi = ext.get("poi")
        if not isinstance(poi, str) or issue["id"] != finding_id(poi):
            continue
        sid = _issue_space(issue, layer_space, listed)
        owner = owners.get(sid) or flight_owner.get(ext.get("flight"))
        if not owner or legacy_owner.setdefault(poi, owner) == owner:
            continue
        issue["id"] = finding_id(poi, owner)
        occupied.add(issue["id"])
        if codes[issue["code"]] > 1:
            codes[issue["code"]] -= 1
            issue["code"] = _next_code(codes)
            codes[issue["code"]] += 1

    for issue in imported:
        poi = issue["external"]["poi"]
        owner = owners[issue["space"]]
        legacy, scoped = finding_id(poi), finding_id(poi, owner)
        use_legacy = legacy_owner.get(poi) == owner or (
            occurrences[poi] == 1 and legacy not in occupied and scoped not in occupied
        )
        issue["id"] = legacy if use_legacy else scoped


def _settle_codes(current: list[dict[str, Any]], imported: list[dict[str, Any]]) -> None:
    """Codes against ``issues.json`` as it is now (read under the manifest lock): an issue already
    there keeps its code, and a new one whose code another issue took meanwhile gets the next free
    one. In place."""
    from .findings import _next_code

    now = {
        i["id"]: i["code"] for i in current if isinstance(i.get("id"), str) and isinstance(i.get("code"), str)
    }
    pool = {**{i["id"]: i["code"] for i in imported}, **now}
    for i in imported:
        if i["id"] in now:
            i["code"] = now[i["id"]]
            continue
        if any(code == i["code"] and iid != i["id"] for iid, code in pool.items()):
            i["code"] = _next_code(pool.values())
            pool[i["id"]] = i["code"]


def _ours(issue: dict[str, Any], layers: set[Any]) -> bool:
    """A Flyability finding with a sighting on one of ``layers`` (this import's space)."""
    ext = issue.get("external")
    return (
        str(issue.get("id", "")).startswith("fly-")
        and isinstance(ext, dict)
        and ext.get("source") == "flyability"
        and any(isinstance(s, dict) and s.get("layer") in layers for s in issue.get("sightings") or [])
    )


def _issue_space(issue: dict[str, Any], layer_space: dict[Any, str], listed: set[Any]) -> str:
    """The space of an issue, as ``spaceOfIssue`` in packages/schema/src/spaces.ts: that of the
    first sighting whose layer the project still has, else the space recorded on the issue while
    the project lists it, else ``main``."""
    for s in issue.get("sightings") or []:
        if isinstance(s, dict) and s.get("layer") in layer_space:
            return layer_space[s.get("layer")]
    kept = issue.get("space")
    return kept if isinstance(kept, str) and kept in listed else MAIN_SPACE


def _read_issues(project: Path, with_doc: bool = False):
    """(path, issues, document) of ``issues.json``; an unreadable file stops the job."""
    path = safe_project_path(project, "issues.json")
    doc: dict[str, Any] = {}
    if path.exists():
        try:
            raw = json.loads(path.read_text("utf-8"))
        except ValueError as e:
            raise JobError(f"issues.json cannot be read ({e}); fix or restore it, then import again.") from e
        doc = raw if isinstance(raw, dict) else {}
    issues = [i for i in doc.get("issues") or [] if isinstance(i, dict)]
    return (path, issues, doc) if with_doc else (path, issues)
