"""Read a Flyability Inspector 5 export folder into plain, privacy-safe records.

Only the live `<name>.json` files are read (the `*.json.<ms>.backup` revisions never match the
exact names). Operator e-mails (`audit`) and the launch location (`flight.location`) are not read
at all. Clouds are located through `maps/*/map.json` (`parent_type` Flight or Inspection, the
`Asset` relocalisation map is ignored) and named by `point_clouds[].file_path`, never guessed.

Of a snapshot's pictures three are located: the original (`picture.original_rbg`), the annotated
one (`picture.result_annotated`) and the thermal original (`picture.original_thermal`). The
picture as the inspector adjusted it (`picture.result`), the extra camera frame (`camera_image`)
and the thumbnail (`thumbnail`) repeat the original; the reader only says whether each is there,
so an import can count what it leaves out. A flight's video files are found by name
(``video.split_videos``: the main camera's files in order and the thermal one) and never opened
here; ``time_sync.video_offset`` says when the video starts on the flight's clock.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from .video import split_videos


@dataclass(frozen=True)
class Snapshot:
    id: str
    flight_id: str
    time_us: int
    camera_pos: np.ndarray
    camera_q: np.ndarray  # x, y, z, w
    drone_pos: np.ndarray
    drone_q: np.ndarray  # x, y, z, w
    camera_pitch: float | None
    criticality: str | None
    comment: str
    tags: list[str]
    wall_distance: float | None
    photo: Path | None
    annotated: Path | None
    points: list[tuple[float, float, str]]
    image_size: tuple[int, int] | None
    folder: Path
    # False when the camera pose has a missing, non-numeric or non-finite value or a zero quaternion
    pose_valid: bool = True
    thermal: Path | None = None  # the thermal original (`picture.original_thermal`)
    # pictures that repeat the original and are never brought; True when the file is there
    adjusted: bool = False  # `picture.result`: the original with brightness and contrast applied
    camera_frame: bool = False  # `camera_image`: the same view from the video
    thumbnail: bool = False
    thermal_points: list[tuple[float, float, str]] = field(default_factory=list)


@dataclass(frozen=True)
class Poi:
    id: str
    name: str
    description: str
    tags: list[str]
    snapshots: list[Snapshot] = field(default_factory=list)


@dataclass(frozen=True)
class Flight:
    id: str
    name: str
    transform: np.ndarray | None  # 4x4 row-major flight -> inspection frame; None = identity
    cloud: Path | None
    trajectory: Path | None
    datetime_utc: int | None
    relocalised: bool
    phase_start_us: int | None = None  # time_sync.phase_start_time, microseconds since boot
    duration_s: float | None = None  # `duration` (microseconds in the export)
    videos: int = 0  # video files in the flight's folder: the main camera's and the thermal one
    main_videos: tuple[Path, ...] = ()  # the main camera's files, in the order they play
    thermal_video: Path | None = None
    video_offset_us: int | None = None  # time_sync.video_offset: the video's start, since boot
    phase_utc_shift_us: int = 0

    @property
    def start_utc(self) -> float | None:
        """Phase start in seconds. Keep the original stamp separately for stable ordering."""
        return None if self.datetime_utc is None else self.datetime_utc - self.phase_utc_shift_us / 1e6


@dataclass(frozen=True)
class Inspection:
    id: str
    name: str
    merged_cloud: Path | None
    flights: list[Flight] = field(default_factory=list)
    pois: list[Poi] = field(default_factory=list)
    description: str = ""
    # points of interest of the EXPORT that no snapshot names: one number for the export, the same
    # on each of its inspections (never to be added up across them)
    pois_without_snapshot: int = 0


@dataclass(frozen=True)
class Export:
    asset_name: str | None
    generation: str  # '2024-bag', '2025-mcap' or 'unknown'
    inspections: list[Inspection] = field(default_factory=list)
    skipped_snapshots: int = 0  # snapshots whose flight is unknown with several inspections


def _load(path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _records(root: Path, folder: str, name: str) -> list[tuple[Path, dict[str, Any]]]:
    out: list[tuple[Path, dict[str, Any]]] = []
    base = root / folder
    if not base.is_dir():
        return out
    for d in sorted(p for p in base.iterdir() if p.is_dir()):
        data = _load(d / name)
        if data is not None:
            out.append((d, data))
    return out


def _id(folder: Path, data: dict[str, Any]) -> str:
    """A record's id: its `id` when that is a non-empty string, else its folder name (as the scan)."""
    v = data.get("id")
    return v if isinstance(v, str) and v else folder.name


def inspection_ids(root: Path) -> list[str]:
    """The ids of the inspections an export folder holds, as ``read_export`` names them; only the
    inspection records are read."""
    return [_id(d, data) for d, data in _records(root, "inspections", "inspection.json")]


def _text(v: Any) -> str:
    return v if isinstance(v, str) else ""


def _file(folder: Path, entries: Any) -> Path | None:
    """First listed file (`file_path`) that exists beside the map.json."""
    if not isinstance(entries, list):
        return None
    for entry in entries:
        rel = entry.get("file_path") if isinstance(entry, dict) else None
        if isinstance(rel, str) and rel and (folder / rel).is_file():
            return folder / rel
    return None


def _vec(pose: Any, key: str, names: str) -> np.ndarray:
    src = pose.get(key) if isinstance(pose, dict) else None
    src = src if isinstance(src, dict) else {}
    return np.array([_number(src.get(n)) or 0.0 for n in names], dtype=float)


def _quat(pose: Any) -> np.ndarray:
    q = _vec(pose, "orientation", "xyzw")
    if not (isinstance(pose, dict) and isinstance(pose.get("orientation"), dict)):
        q[3] = 1.0
    return q


def _number(v: Any) -> float | None:
    ok = isinstance(v, int | float) and not isinstance(v, bool) and math.isfinite(v)
    return float(v) if ok else None


def _phase_utc_shift_us(f: dict, stamp: float | None, phase: float | None, duration: float | None) -> int:
    """Some exports stamp the end. As in scan.ts, require corroboration by both durations.

    Creation and flight stamps have second precision and can lag recording slightly.
    Leave the legacy start convention alone on short, incomplete or contradictory records.
    """
    audit, sync = f.get("audit"), f.get("time_sync")
    created = _number(audit.get("created_date")) if isinstance(audit, dict) else None
    end = _number(sync.get("phase_end_time")) if isinstance(sync, dict) else None
    if (
        stamp is None
        or created is None
        or created <= 0
        or phase is None
        or phase < 0
        or end is None
        or end <= phase
        or duration is None
        or duration <= 0
    ):
        return 0
    elapsed = int(stamp) - created
    span = end - phase
    if elapsed > 3 and abs(elapsed - span / 1e6) <= 3 and abs(elapsed - duration / 1e6) <= 3:
        return round(span)
    return 0


def _str_list(v: Any) -> list[str]:
    return [str(t) for t in v] if isinstance(v, list) else []


def _pose_valid(pose: Any) -> bool:
    if not isinstance(pose, dict):
        return False
    pos, ori = pose.get("position"), pose.get("orientation")
    if not isinstance(pos, dict) or not isinstance(ori, dict):
        return False
    p = [_number(pos.get(n)) for n in "xyz"]
    q = [_number(ori.get(n)) for n in "xyzw"]
    if any(v is None for v in p + q):
        return False
    return math.sqrt(sum(v * v for v in q if v is not None)) > 1e-6


def _transform(v: Any) -> np.ndarray | None:
    nums = v.get("v") if isinstance(v, dict) else None
    if not isinstance(nums, list) or len(nums) != 16:
        return None
    try:
        m = np.array(nums, dtype=float).reshape(4, 4)
    except (TypeError, ValueError):
        return None
    if not np.all(np.isfinite(m)) or np.allclose(m, np.eye(4)):
        return None
    return m


def _generation(root: Path) -> str:
    flights = root / "flights"
    if flights.is_dir():
        names = [p.suffix.lower() for p in flights.glob("*/*") if p.is_file()]
        if ".mcap" in names:
            return "2025-mcap"
        if ".bag" in names:
            return "2024-bag"
    return "unknown"


def _videos(folder: Path) -> tuple[tuple[Path, ...], Path | None]:
    """The main camera's video files of a flight folder, in order, and its thermal video."""
    try:
        names = [p.name for p in folder.iterdir() if p.is_file()]
    except OSError:
        return (), None
    main, thermal = split_videos(names)
    return tuple(folder / n for n in main), None if thermal is None else folder / thermal


def _snapshot(folder: Path, data: dict[str, Any]) -> Snapshot:
    pic = data.get("picture") if isinstance(data.get("picture"), dict) else {}

    def image(key: str) -> Path | None:
        name = pic.get(key)
        return folder / name if isinstance(name, str) and name and (folder / name).is_file() else None

    def there(name: Any, usual: str | None = None) -> bool:
        """Whether a picture the import leaves out is in the folder: the file the record names,
        else the usual file name (a record of an older export may not name it)."""
        if isinstance(name, str) and name:
            return (folder / name).is_file()
        return usual is not None and (folder / usual).is_file()

    ann = pic.get("annotations")
    raw_points = ann.get("points") if isinstance(ann, dict) else None
    points: list[tuple[float, float, str]] = []
    thermal_points: list[tuple[float, float, str]] = []
    for entry in raw_points if isinstance(raw_points, list) else []:
        if not isinstance(entry, dict):
            continue
        # Inspector wraps normalised coordinates in "point". Older exports store x/y directly.
        position = entry.get("point", entry)
        if not isinstance(position, dict):
            continue
        x, y = _number(position.get("x")), _number(position.get("y"))
        if x is None or y is None or not (0 <= x <= 1 and 0 <= y <= 1):
            continue
        label = entry.get("text")
        target = thermal_points if entry.get("thermal") is True else points
        target.append((x, y, label.strip() if isinstance(label, str) else ""))
    props = pic.get("properties")
    size = props.get("image_size") if isinstance(props, dict) else None
    image_size = None
    if isinstance(size, dict) and _number(size.get("x")) and _number(size.get("y")):
        image_size = (int(size["x"]), int(size["y"]))
    cam, drone = data.get("camera_pose"), data.get("drone_pose")
    return Snapshot(
        id=_id(folder, data),
        flight_id=_text(data.get("flight_id")),
        time_us=int(_number(data.get("time")) or 0),
        camera_pos=_vec(cam, "position", "xyz"),
        camera_q=_quat(cam),
        drone_pos=_vec(drone, "position", "xyz"),
        drone_q=_quat(drone),
        camera_pitch=_number(data.get("camera_pitch")),
        criticality=data["criticality"] if isinstance(data.get("criticality"), str) else None,
        comment=str(data.get("comment") or ""),
        tags=_str_list(data.get("tags")),
        wall_distance=_number(data.get("wall_distance")),
        photo=image("original_rbg"),
        annotated=image("result_annotated"),
        points=points,
        thermal_points=thermal_points,
        image_size=image_size,
        folder=folder,
        pose_valid=_pose_valid(cam),
        thermal=image("original_thermal"),
        adjusted=there(pic.get("result"), "result.jpg"),
        camera_frame=there(data.get("camera_image")),
        thumbnail=there(data.get("thumbnail"), "thumbnail.jpg"),
    )


def read_export(root: Path) -> Export:
    """Read an export folder.

    Rules for gaps: a snapshot with an empty or unknown `poi_id` gets one synthetic POI of its own
    (id = snapshot id, name `Snapshot <first 8 of id>`); a snapshot whose flight is unknown is put
    in the sole inspection, or skipped (counted in `skipped_snapshots`) when there are several;
    POIs without snapshots are left out (nothing to place or show) and counted
    (`Inspection.pois_without_snapshot`). A point of interest names its asset, not an inspection,
    so that count belongs to the export: every inspection carries the same number, the picker
    (packages/project/src/builder/flyability/scan.ts) counts it the same way and shows it once
    per export, and nothing adds it up across the inspections of one export.
    """
    root = Path(root)
    assets = _records(root, "assets", "asset.json")
    names = [a.get("name") for _, a in assets if isinstance(a.get("name"), str)]
    asset_name = names[0] if names else None

    # maps by (parent type, parent id)
    flight_maps: dict[str, tuple[Path | None, Path | None]] = {}
    inspection_maps: dict[str, Path] = {}
    for mdir, m in _records(root, "maps", "map.json"):
        pid = str(m.get("parent_id") or "")
        if m.get("parent_type") == "Flight":
            found = (_file(mdir, m.get("point_clouds")), _file(mdir, m.get("trajectories")))
            flight_maps.setdefault(pid, found)
        elif m.get("parent_type") == "Inspection":
            cloud = _file(mdir, m.get("point_clouds"))
            if cloud is not None:
                inspection_maps.setdefault(pid, cloud)

    flights_by_insp: dict[str, list[Flight]] = {}
    flight_insp: dict[str, str] = {}
    for fdir, f in _records(root, "flights", "flight.json"):
        fid, iid = _id(fdir, f), _text(f.get("inspection_id"))
        cloud, traj = flight_maps.get(fid, (None, None))
        stamp = _number(f.get("datetime_utc"))
        sync = f.get("time_sync")
        phase = _number(sync.get("phase_start_time")) if isinstance(sync, dict) else None
        duration = _number(f.get("duration"))
        offset = _number(sync.get("video_offset")) if isinstance(sync, dict) else None
        main_videos, thermal_video = _videos(fdir)
        flights_by_insp.setdefault(iid, []).append(
            Flight(
                id=fid,
                name=_text(f.get("name")),
                transform=_transform(f.get("transform")),
                cloud=cloud,
                trajectory=traj,
                datetime_utc=None if stamp is None else int(stamp),
                relocalised=bool(f.get("relocalized")),
                phase_start_us=None if phase is None else int(phase),
                duration_s=None if duration is None or duration < 0 else duration / 1e6,
                videos=len(main_videos) + (0 if thermal_video is None else 1),
                main_videos=main_videos,
                thermal_video=thermal_video,
                video_offset_us=None if offset is None else int(offset),
                phase_utc_shift_us=_phase_utc_shift_us(f, stamp, phase, duration),
            )
        )
        flight_insp[fid] = iid
    # The scan's order: datetime_utc (whole seconds, none = 0), then name, then id, by code point.
    for fl in flights_by_insp.values():
        fl.sort(key=lambda f: (f.datetime_utc if f.datetime_utc is not None else 0, f.name, f.id))

    inspections = _records(root, "inspections", "inspection.json")
    insp_ids = [_id(p, d) for p, d in inspections]

    poi_records = {_id(p, d): d for p, d in _records(root, "pois", "poi.json")}
    pois_by_insp: dict[str, dict[str, list[Snapshot]]] = {i: {} for i in insp_ids}
    skipped = 0
    named: set[str] = set()  # every point of interest a snapshot names, also a skipped one's
    for sdir, s in _records(root, "snapshots", "snapshot.json"):
        named.add(_text(s.get("poi_id")))
        snap = _snapshot(sdir, s)
        iid = flight_insp.get(snap.flight_id)
        if iid not in pois_by_insp:
            if len(insp_ids) != 1:
                skipped += 1
                continue
            iid = insp_ids[0]
        poi_id = _text(s.get("poi_id"))
        key = poi_id if poi_id in poi_records else f"orphan:{snap.id}"
        pois_by_insp[iid].setdefault(key, []).append(snap)

    # points of interest no snapshot names: a count of the export, not of one inspection
    without = sum(1 for poi_id in poi_records if poi_id not in named)

    out: list[Inspection] = []
    for iid, (_, idata) in zip(insp_ids, inspections, strict=True):
        pois: list[Poi] = []
        for poi_id, snaps in pois_by_insp[iid].items():
            snaps.sort(key=lambda s: (s.time_us, s.id))
            rec = poi_records.get(poi_id)
            if rec is None:
                pois.append(Poi(snaps[0].id, f"Snapshot {snaps[0].id[:8]}", "", [], snaps))
            else:
                pois.append(
                    Poi(
                        poi_id,
                        str(rec.get("name") or ""),
                        str(rec.get("description") or ""),
                        _str_list(rec.get("tags")),
                        snaps,
                    )
                )
        pois.sort(key=lambda p: (p.name, p.id))
        out.append(
            Inspection(
                id=iid,
                # a name that is no text is no name, as the picker's scan reads it (scan.ts)
                name=_text(idata.get("name")),
                merged_cloud=inspection_maps.get(iid),
                flights=flights_by_insp.get(iid, []),
                pois=pois,
                description=_text(idata.get("description")).strip(),
                pois_without_snapshot=without,
            )
        )
    return Export(asset_name, _generation(root), out, skipped)


def read_trajectory(path: Path) -> np.ndarray:
    """N x 8 (t, x, y, z, qx, qy, qz, qw) sorted by t; the `quality` column is dropped."""
    rows: list[list[float]] = []
    for line in Path(path).read_text(encoding="utf-8-sig").splitlines():
        parts = line.split()
        if len(parts) < 8:
            continue
        try:
            rows.append([float(v) for v in parts[:8]])
        except ValueError:
            continue  # header
    if not rows:
        return np.zeros((0, 8))
    arr = np.array(rows, dtype=float)
    return arr[np.argsort(arr[:, 0], kind="stable")]
