"""The flight videos of a Flyability Inspector export: which files they are, the moment of a
finding in them, and ``flyability.videos``, the job that makes the smaller copies a project plays.

Decision F4 (founder, 29 Nov 2026): the originals stay in the export, untouched; the project
holds a smaller copy of each, made in the background after the import.

- ``split_videos``: the one rule for a flight folder's files (the picker's scan holds the same
  one; the shared cases are in
  packages/project/src/builder/flyability/__fixtures__/video-files.json).
- ``finding_second``: a snapshot's ``time`` and the flight's ``time_sync.video_offset`` are both
  microseconds since the drone booted, so a finding lies ``(time - video_offset) / 1e6`` seconds
  into the flight's video. The files of a split recording play as one, and the thermal video
  starts with the main camera's.
- ``plan_items``: what ``flyability.import`` plans per flight: one item for the main camera (its
  one or two files joined) and one for the thermal camera, kept in
  ``imports/flyability/<spaceId>/videos.json`` (``aio.flyability-videos/1``) with the record of
  where the export is (``export``: its folder and inspections), inside the project, so a project
  moved or copied still finds it (``read_source``). The import does not wait for a copy.
- ``FlyabilityVideos`` (``flyability.videos``): for each planned item an H.264 MP4 under
  ``video/flyability/<spaceId>/``, at most 1920 px wide and 30 frames a second, a keyframe every
  half second (a jump to a finding's moment lands at once), no sound, the index first. It is
  written beside its place as ``<copy>.<jobId>.part`` and renamed when ffmpeg ended well, so half
  a file is never taken for a copy; a copy is done only when the plan records it with the size
  and time of the files it was made from. One job at a time makes a copy: it holds an operating
  system lock on ``<copy>.lock`` while it does (``take_lock``), a second job leaves that copy to
  it, and the half files a job sweeps are only those of copies no live job holds. Each finished
  copy becomes a ``video`` layer of the space and its state is written to the space's summary
  (``summary.videos.copies``): ``ready``,
  ``failed`` (ffmpeg could not make it), ``gone`` (the original is no longer where the export
  was) or ``space`` (not enough free room on the project's drive; the copy is refused).
  A space a person deleted since the job began gets nothing: the project is asked before each
  copy and again after it, and a copy made meanwhile is taken back (``discard``), so no file,
  folder or layer of a deleted space comes back. The app refuses to delete a space while its
  copies are being made; this holds for a job that started in between.

ffmpeg is the pipeline pack's (``walk.ffmpeg.find_ffmpeg``), as for 360 video.
"""

from __future__ import annotations

import contextlib
import json
import os
import subprocess
import time
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any

from ..params import known_keys, text
from ..runtime import (
    Cancelled,
    JobError,
    Step,
    StepContext,
    _try_lock,
    _unlock,
    atomic_write_json,
    manifest_lock,
    replace_over,
    safe_project_path,
)
from .ids import cap_id

NAME = "flyability.videos"
PLAN_SCHEMA = "aio.flyability-videos/1"
VIDEO_SUFFIXES = (".mov", ".mp4")
STATES = ("waiting", "ready", "failed", "gone", "space")

# the copy (see the module docstring); the thermal camera's picture is 160 px wide and stays so
WIDTH = 1920
MAX_FPS = 30.0
KEYFRAME_S = 0.5
QUALITY = 24
MAX_KBPS = {"main": 8_000, "thermal": 1_000}
ENCODERS = ("h264_nvenc", "h264_qsv", "libx264")
SPACE_MARGIN = 200 * 1024**2  # kept free beside the copy

# Tests only: a job started with this set to a file's path waits before its last copy while
# that file is there (``hold_for_test``); unset, as in every real run, it does nothing.
HOLD_ENV = "QUADRION_TEST_VIDEO_HOLD"
HOLD_MAX_S = 900.0  # a gate a test forgot does not hold a job for ever
LOCK_WAIT_S = 2.0  # how long a job tries for a copy another job may be about to let go

MAIN_LENS = {"model": "ftheta", "hfovDeg": 114, "aspect": 1.7778}
THERMAL_LENS = {"model": "pinhole", "hfovDeg": 57, "aspect": 1.3333}

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


# ------------------------------------------------------------------------------------ the files


def is_video_name(name: str) -> bool:
    """A flight's video file by its name: ``.mov`` or ``.mp4``, and no dot in front."""
    return not name.startswith(".") and name.lower().endswith(VIDEO_SUFFIXES)


def split_videos(names: Iterable[str]) -> tuple[list[str], str | None]:
    """The main camera's files in the order they play, and the thermal camera's file."""
    videos = sorted((n for n in names if is_video_name(n)), key=lambda n: (n.lower(), n))
    thermal = [n for n in videos if "thermal" in n.lower()]
    return [n for n in videos if "thermal" not in n.lower()], thermal[0] if thermal else None


def video_start_known(offset_us: int | None) -> bool:
    """Whether the export says when the flight's video started: it writes 0 for none, as for a
    flight's start, so only a time above zero is one."""
    return offset_us is not None and offset_us > 0


def finding_second(time_us: int | None, offset_us: int | None) -> float | None:
    """The second of the flight's video a snapshot was taken at; None when the export does not
    say when the video started (``video_start_known``), or the snapshot was taken before it did.
    A finding with None has no moment in the video (no ``external.video``); its flight's video
    still plays, from its start."""
    if time_us is None or not video_start_known(offset_us):
        return None
    t = (time_us - offset_us) / 1e6
    return round(t, 3) if t >= 0 else None


# ------------------------------------------------------------------------------------- the plan


def plan_rel(sid: str) -> str:
    return f"imports/flyability/{sid}/videos.json"


def layer_id(sid: str, flight_id: str, kind: str) -> str:
    return cap_id(f"{sid}-{flight_id[:8]}-{'video' if kind == 'main' else 'thermal-video'}")


def _signature(files: Sequence[Path]) -> list[list[int]] | None:
    """Size and time of each file, or None when one is not there."""
    out = []
    for f in files:
        try:
            st = f.stat()
        except OSError:
            return None
        if not f.is_file():
            return None
        out.append([st.st_size, st.st_mtime_ns])
    return out


def plan_items(
    root: Path,
    sid: str,
    flight: Any,
    number: int,
    pose_rel: str,
    start_utc_ms: int,
    boot_start_s: float,
) -> list[dict[str, Any]]:
    """The copies to make of one flight (``export.Flight``): the main camera's files as one item
    and the thermal video as another. ``pose_rel`` is the flight's pose file, ``start_utc_ms``
    its first sample and ``boot_start_s`` that sample's time since boot, so the video is laid on
    the flight's clock: its second 0 is ``offsetMs`` after the first sample. When the export does
    not say when the video started, its second 0 is laid on the first sample."""
    offset_ms = 0.0
    if video_start_known(flight.video_offset_us):
        offset_ms = round(flight.video_offset_us / 1000 - boot_start_s * 1000, 3)
    f8 = flight.id[:8]
    out: list[dict[str, Any]] = []
    for kind, files in (
        ("main", list(flight.main_videos)),
        ("thermal", [] if flight.thermal_video is None else [flight.thermal_video]),
    ):
        if not files:
            continue
        size = 0
        for f in files:
            with contextlib.suppress(OSError):
                size += f.stat().st_size
        out.append(
            {
                "flight": flight.id,
                "kind": kind,
                "layer": layer_id(sid, flight.id, kind),
                "name": f"Flight #{number} video" if kind == "main" else f"Flight #{number} thermal video",
                "files": [f.relative_to(root).as_posix() for f in files],
                "bytes": size,
                "rel": f"video/flyability/{sid}/{f8}{'' if kind == 'main' else '-thermal'}.mp4",
                "pose": pose_rel,
                "startUtcMs": start_utc_ms,
                "offsetMs": offset_ms,
                "lens": dict(MAIN_LENS if kind == "main" else THERMAL_LENS),
            }
        )
    return out


def _read_doc(project: Path, sid: str) -> dict[str, Any] | None:
    path = safe_project_path(project, plan_rel(sid))
    try:
        doc = json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return None
    return doc if isinstance(doc, dict) and doc.get("schema") == PLAN_SCHEMA else None


def read_plan(project: Path, sid: str) -> list[dict[str, Any]]:
    doc = _read_doc(project, sid)
    items = doc.get("items") if doc is not None else None
    return [i for i in items or [] if isinstance(i, dict) and isinstance(i.get("layer"), str)]


def read_source(project: Path, sid: str) -> dict[str, Any] | None:
    """Where the export of the plan was last found (``export``: its absolute ``folder`` and the
    ``inspections`` it holds), or None for a plan an older import wrote. Kept inside the project, so
    a project moved, copied or restored from backup still knows it (2 Dec 2026)."""
    doc = _read_doc(project, sid)
    rec = doc.get("export") if doc is not None else None
    if not isinstance(rec, dict) or not isinstance(rec.get("folder"), str) or not rec["folder"]:
        return None
    ids = rec.get("inspections")
    return {
        "folder": rec["folder"],
        "inspections": [i for i in ids if isinstance(i, str)] if isinstance(ids, list) else [],
    }


def source_record(root: Path, inspections: Iterable[str]) -> dict[str, Any]:
    """The plan's ``export`` record: the export's folder as given and the inspections it holds."""
    return {"folder": str(root), "inspections": list(dict.fromkeys(inspections))}


def write_plan(
    project: Path, sid: str, items: list[dict[str, Any]], source: dict[str, Any] | None = None
) -> None:
    """Write the plan; without ``source`` the record of the export the plan holds stays as it is."""
    path = safe_project_path(project, plan_rel(sid))
    path.parent.mkdir(parents=True, exist_ok=True)
    if source is None:
        source = read_source(project, sid)
    doc: dict[str, Any] = {"schema": PLAN_SCHEMA}
    if source is not None:
        doc["export"] = source
    doc["items"] = items
    atomic_write_json(path, doc, indent=2)


def note_source(project: Path, sid: str, root: Path) -> None:
    """A copy job found the export at ``root``: the plan records that folder, so the next
    **Prepare the videos** looks there first. The inspections recorded stay; a plan of an older
    import gains them from the export. Under the manifest lock, as every write of the plan."""
    with manifest_lock(project):
        if not read_plan(project, sid):
            return
        was = read_source(project, sid)
        if was is not None and was["folder"] == str(root):
            return
        if was is not None and was["inspections"]:
            ids = was["inspections"]
        else:
            from .export import inspection_ids

            ids = inspection_ids(root)
        write_plan(project, sid, read_plan(project, sid), source_record(root, ids))


def copy_done(project: Path, root: Path, item: dict[str, Any]) -> bool:
    """Whether the item's copy is in the project and was made from the files the export holds
    now. A file the plan does not record as done is never a copy, whatever its name. With the
    originals out of reach there is nothing newer to compare with, and the copy stands."""
    done = item.get("done")
    if not isinstance(done, dict):
        return False
    try:
        out = safe_project_path(project, item["rel"])
        size = out.stat().st_size if out.is_file() else -1
    except (OSError, JobError):
        return False
    if size <= 0 or size != done.get("bytes"):
        return False
    now = _signature([root / f for f in item["files"]])
    return now is None or now == done.get("source")


def carry_done(items: list[dict[str, Any]], before: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """``items`` with the record of each copy an earlier plan holds for the same files."""
    old = {i["layer"]: i for i in before}
    for item in items:
        prev = old.get(item["layer"])
        if prev and prev.get("files") == item["files"] and prev.get("rel") == item["rel"] and "done" in prev:
            item["done"] = prev["done"]
    return items


def video_layer(sid: str, item: dict[str, Any]) -> dict[str, Any]:
    """The ``video`` layer of a finished copy: on the flight's pose file, in the space."""
    return {
        "kind": "video",
        "id": item["layer"],
        "name": item["name"],
        "visible": True,
        "src": {"path": item["rel"]},
        "flight": {"src": {"path": item["pose"]}, "startUtcMs": int(item["startUtcMs"])},
        "lens": item["lens"],
        "offsetMs": item["offsetMs"],
        "space": sid,
    }


def summary_videos(
    items: list[dict[str, Any]], states: dict[str, str], flights: int, with_main: int
) -> dict[str, Any]:
    """``InspectorImportSummary.videos``: the items by kind, the size of the originals, the
    flights without a main camera video, and the state of each copy."""
    return {
        "main": sum(1 for i in items if i["kind"] == "main"),
        "thermal": sum(1 for i in items if i["kind"] == "thermal"),
        "bytes": sum(int(i.get("bytes") or 0) for i in items),
        "missing": max(0, flights - with_main),
        "copies": [
            {
                "flight": i["flight"],
                "kind": i["kind"],
                "layer": i["layer"],
                "state": states.get(i["layer"], "waiting"),
            }
            for i in items
        ],
    }


# ------------------------------------------------------------------------------------- ffmpeg


def out_fps(src_fps: float | None) -> tuple[float | None, float]:
    """(the rate to convert to, or None to keep the source's; the rate the copy has)."""
    if not src_fps or src_fps <= 0:
        return None, MAX_FPS
    fps = src_fps
    while fps > MAX_FPS + 0.01:
        fps /= 2
    return (fps if fps < src_fps - 0.01 else None), fps


def _encoder_args(encoder: str, max_kbps: int, gop: int) -> list[str]:
    rate = ["-maxrate", f"{max_kbps}k", "-bufsize", f"{max_kbps * 2}k"]
    q, g = str(QUALITY), str(gop)
    if encoder == "h264_nvenc":
        return [
            "-c:v", "h264_nvenc", "-preset", "p5", "-tune", "hq", "-profile:v", "high", "-rc", "vbr",
            "-cq", q, "-b:v", "0", *rate, "-spatial-aq", "1", "-bf", "2", "-g", g, "-no-scenecut", "1",
        ]  # fmt: skip
    if encoder == "h264_qsv":
        return [
            "-c:v", "h264_qsv", "-preset", "medium", "-profile:v", "high", "-global_quality", q,
            *rate, "-bf", "2", "-g", g,
        ]  # fmt: skip
    return [
        "-c:v", "libx264", "-preset", "faster", "-profile:v", "high", "-crf", q, *rate,
        "-g", g, "-keyint_min", g, "-sc_threshold", "0",
    ]  # fmt: skip


def copy_args(
    inputs: Sequence[str],
    out: str,
    kind: str,
    src_fps: float | None,
    encoder: str = "libx264",
    hw_decode: bool = False,
) -> list[str]:
    """ffmpeg arguments (without the program) for one copy: the inputs joined without a gap, at
    most ``WIDTH`` px wide (never enlarged; even sides), H.264 ``yuv420p``, a keyframe every
    ``KEYFRAME_S``, no sound, the index first, and its progress on stdout. The same settings as the review copy
    of a drone clip (packages/project/src/import/proxy.ts), with keyframes twice as often."""
    if not inputs:
        raise ValueError("A copy needs at least one input.")
    convert, fps = out_fps(src_fps)
    gop = max(1, round(fps * KEYFRAME_S))
    decode: list[str] = []
    if hw_decode and encoder != "libx264":
        decode = ["-hwaccel", "cuda" if encoder == "h264_nvenc" else "auto"]
    args = ["-hide_banner", "-nostdin", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-y"]
    for f in inputs:
        args += [*decode, "-i", f]
    join = (
        "".join(f"[{i}:v:0]" for i in range(len(inputs))) + f"concat=n={len(inputs)}:v=1:a=0,"
        if len(inputs) > 1
        else "[0:v:0]"
    )
    steps = [
        *([f"fps={convert:.6f}".rstrip("0").rstrip(".")] if convert else []),
        # H.264 in 4:2:0 needs an even width and height: an odd source width is rounded down to
        # even, and -2 keeps the aspect with an even height
        f"scale='trunc(min({WIDTH},iw)/2)*2':-2:flags=lanczos:out_range=tv",
        "format=yuv420p",
    ]
    args += ["-filter_complex", f"{join}{','.join(steps)}[v]", "-map", "[v]"]
    args += ["-an", "-sn", "-dn", "-map_metadata", "-1"]
    args += _encoder_args(encoder, MAX_KBPS[kind], gop)
    args += ["-force_key_frames", f"expr:gte(t,n_forced*{KEYFRAME_S})"]
    args += ["-pix_fmt", "yuv420p", "-color_range", "tv", "-movflags", "+faststart", "-f", "mp4", out]
    return args


def progress_seconds(line: str) -> float | None:
    """The seconds written so far, from a line of ffmpeg's ``-progress`` output."""
    key, _, value = line.strip().partition("=")
    if key not in ("out_time_us", "out_time_ms"):  # both are microseconds
        return None
    try:
        return max(0.0, int(value) / 1e6)
    except ValueError:
        return None


_encoders: dict[str, str] = {}


def pick_encoder(exe: str) -> str:
    """A hardware H.264 encoder when this computer really has one (a listed encoder can still
    fail), else libx264; asked once per program. ``QUADRION_VIDEO_ENCODER`` names one outright."""
    forced = os.environ.get("QUADRION_VIDEO_ENCODER")
    if forced in ENCODERS:
        return forced
    if exe in _encoders:
        return _encoders[exe]
    found = "libx264"
    try:
        listed = subprocess.run(
            [exe, "-hide_banner", "-encoders"],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=30,
            creationflags=_NO_WINDOW,
        ).stdout.decode("utf-8", "replace")
        for enc in ENCODERS[:-1]:
            if f" {enc} " not in listed:
                continue
            trial = subprocess.run(
                [exe, "-hide_banner", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
                 "color=c=black:s=1280x720:r=30:d=0.5", "-c:v", enc, "-f", "null", "-"],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                timeout=30,
                creationflags=_NO_WINDOW,
            )  # fmt: skip
            if trial.returncode == 0:
                found = enc
                break
    except (OSError, subprocess.SubprocessError):
        found = "libx264"
    _encoders[exe] = found
    return found


def needed_bytes(kind: str, duration_s: float) -> int:
    """The room a copy may take: its capped bit rate over its length, and a margin."""
    return int(duration_s * MAX_KBPS[kind] * 125) + SPACE_MARGIN


class _Progress:
    """The step's context as ``run_tool`` uses it, with the count of copies on every tick."""

    def __init__(self, ctx: StepContext, live: dict[str, Any]):
        self._ctx, self._live = ctx, live

    def __getattr__(self, name: str) -> Any:
        return getattr(self._ctx, name)

    def progress(self, fraction: float, message: str | None = None, **_: Any) -> None:
        self._ctx.progress(fraction, message, live=self._live)


# --------------------------------------------------------------------------------------- the job


def _check_ids(v: Any) -> list[str]:
    if not isinstance(v, list) or not v or not all(isinstance(i, str) and i for i in v):
        raise JobError("inspections must list at least one inspection id.")
    return list(dict.fromkeys(v))


def _spaces_of(manifest: dict[str, Any], inspections: list[str]) -> list[str]:
    """The spaces the inspections are in, in the manifest's order."""
    out = []
    for s in manifest.get("spaces") or []:
        src = s.get("source") if isinstance(s, dict) else None
        if isinstance(src, dict) and src.get("inspectionId") in inspections and isinstance(s.get("id"), str):
            out.append(s["id"])
    return out


def space_listed(project: Path, sid: str) -> bool:
    """Whether the project still lists the space: a person can delete it while its copies wait
    or one is being made."""
    with manifest_lock(project):
        manifest = json.loads(safe_project_path(project, "manifest.json").read_text("utf-8"))
    return any(isinstance(s, dict) and s.get("id") == sid for s in manifest.get("spaces") or [])


def discard(project: Path, sid: str, item: dict[str, Any]) -> None:
    """Take back what this job wrote for a space that was deleted meanwhile: the copy, half a
    copy, its lock file, the plan file, and the space's two folders when nothing else is in them.
    Nothing of a deleted space comes back; what the removal moved to the project trash is not
    touched."""
    with contextlib.suppress(OSError, JobError):
        out = safe_project_path(project, item["rel"])
        for half in out.parent.glob(f"{out.name}.*part"):
            with contextlib.suppress(OSError):
                half.unlink(missing_ok=True)
    for rel in (item["rel"], item["rel"] + ".lock", plan_rel(sid)):
        with contextlib.suppress(OSError, JobError):
            safe_project_path(project, rel).unlink(missing_ok=True)
    for rel in (f"video/flyability/{sid}", f"imports/flyability/{sid}"):
        with contextlib.suppress(OSError, JobError):
            safe_project_path(project, rel).rmdir()  # only an empty folder goes


def set_state(project: Path, sid: str, item: dict[str, Any], state: str, layer: bool) -> bool:
    """Write a copy's state to the space's summary and, for a finished copy, its layer; under the
    manifest lock, one write. A layer that is there keeps its name, visibility and date. False
    when the project no longer lists the space: nothing was written."""
    with manifest_lock(project):
        mpath = safe_project_path(project, "manifest.json")
        manifest = json.loads(mpath.read_text("utf-8"))
        space = next(
            (s for s in manifest.get("spaces") or [] if isinstance(s, dict) and s.get("id") == sid), None
        )
        if space is None:
            return False  # the space was deleted meanwhile: nothing to say
        summary = (space.get("source") or {}).get("summary")
        videos = summary.get("videos") if isinstance(summary, dict) else None
        if isinstance(videos, dict):
            copies = [c for c in videos.get("copies") or [] if isinstance(c, dict)]
            entry = next((c for c in copies if c.get("layer") == item["layer"]), None)
            if entry is None:
                entry = {"flight": item["flight"], "kind": item["kind"], "layer": item["layer"]}
                copies.append(entry)
            entry["state"] = state
            videos["copies"] = copies
        if layer:
            new = video_layer(sid, item)
            layers = manifest.setdefault("layers", [])
            at = next(
                (n for n, x in enumerate(layers) if isinstance(x, dict) and x.get("id") == new["id"]), None
            )
            if at is None:
                layers.append(new)
            else:
                keep = {k: layers[at][k] for k in ("name", "visible", "capture") if k in layers[at]}
                layers[at] = {**new, **keep}
        atomic_write_json(mpath, manifest, indent=2)
    return True


class ItemLock:
    """One job's hold on one copy (``take_lock``)."""

    def __init__(self, path: Path, fd: int):
        self.path, self._fd = path, fd

    def release(self) -> None:
        if self._fd < 0:
            return
        with contextlib.suppress(OSError):
            _unlock(self._fd)
        os.close(self._fd)
        self._fd = -1
        # on Windows a lock file another job has open cannot be deleted, so this never takes a
        # live lock away; elsewhere the file stays (a deleted one would split the lock in two)
        if os.name == "nt":
            with contextlib.suppress(OSError):
                self.path.unlink(missing_ok=True)


def take_lock(out: Path, job_id: str, wait_s: float = LOCK_WAIT_S) -> ItemLock | None:
    """Hold the copy at ``out`` for the job ``job_id``: an operating system lock on
    ``<copy>.lock``, as the manifest's (it goes with a process that dies). None when another live
    job holds it."""
    path = out.with_name(out.name + ".lock")
    deadline = time.monotonic() + wait_s
    while True:
        fd = -1
        with contextlib.suppress(OSError):
            fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
        if fd >= 0:
            if _try_lock(fd):
                return ItemLock(path, fd)
            os.close(fd)
        if time.monotonic() >= deadline:
            return None
        time.sleep(0.05)


def lock_held(out: Path) -> bool:
    """Whether a live job holds the copy at ``out`` now."""
    lock = take_lock(out, "check", wait_s=0)
    if lock is None:
        return True
    lock.release()
    return False


def sweep_parts(folder: Path) -> None:
    """Delete the half files earlier runs left in a space's video folder: those of copies no live
    job holds. A file that cannot be deleted (one still open) is passed by."""
    for half in folder.glob("*.part"):
        copy = half.name.split(".mp4", 1)[0] + ".mp4"
        if lock_held(folder / copy):
            continue  # another job is making that copy: its half file is its own
        with contextlib.suppress(OSError):
            half.unlink(missing_ok=True)


def hold_for_test(ctx: StepContext) -> None:
    """Tests only (``QUADRION_TEST_VIDEO_HOLD``): while the file the variable names is there, wait
    here, so a test can see the job at work with its last copy still waiting, as long as it likes;
    deleting the file lets the job go on. A cancel still ends the job. Without the variable, or
    with no such file, it returns at once."""
    gate = os.environ.get(HOLD_ENV)
    if not gate or not Path(gate).exists():
        return
    ctx.log("Held before the last copy until a test lets it go.")
    deadline = time.monotonic() + HOLD_MAX_S
    while Path(gate).exists() and time.monotonic() < deadline:
        ctx.check()
        time.sleep(0.1)
    ctx.check()


def _job_id(ctx: StepContext) -> str:
    job = getattr(ctx, "job", None)
    jid = getattr(job, "job_id", None)
    return jid if isinstance(jid, str) and jid else f"p{os.getpid()}"


def _last_line(lines: list[str]) -> str:
    return lines[-1].strip() if lines else "ffmpeg gave no reason"


def make_copy(ctx: StepContext, exe: str, root: Path, item: dict[str, Any], span: tuple[float, float], live):
    """Make one copy. Returns ``(state, done record or None)``; never leaves half a file."""
    from ..photo.native import _gb, run_tool
    from ..walk import ffmpeg as ff

    name = item["name"]
    sources = [root / f for f in item["files"]]
    signature = _signature(sources)
    if signature is None:
        ctx.log(f"{name}: the original is no longer in the export folder; no copy was made.", "warn")
        return "gone", None
    out = safe_project_path(ctx.project, item["rel"])
    out.parent.mkdir(parents=True, exist_ok=True)
    # this job's own half file: two jobs never write one (and the copy is this job's, take_lock)
    part = out.with_name(f"{out.name}.{_job_id(ctx)}.part")

    def drop_part() -> None:
        with contextlib.suppress(OSError):
            part.unlink(missing_ok=True)

    drop_part()
    try:
        probes = [ff.probe(str(s)) for s in sources]
    except (RuntimeError, OSError, subprocess.SubprocessError, ValueError) as e:
        ctx.log(f"{name}: the original could not be read ({e}); no copy was made.", "warn")
        return "failed", None
    duration = sum(float(p.get("duration") or 0) for p in probes)
    if duration <= 0 or not all(p.get("video_streams") for p in probes):
        ctx.log(f"{name}: the original holds no video; no copy was made.", "warn")
        return "failed", None
    import shutil

    need = needed_bytes(item["kind"], duration)
    free = shutil.disk_usage(out.parent).free
    if free < need:
        drive = out.resolve().anchor.rstrip("\\/") or str(out.parent)
        ctx.log(
            f"{name}: the copy needs up to {_gb(need)} free on {drive}, which has {_gb(free)}; "
            "no copy was made. Free some room and prepare the videos again.",
            "warn",
        )
        return "space", None

    def told(line: str) -> float | None:
        s = progress_seconds(line)
        return None if s is None else s / duration

    def fail(code: int, lines: list[str]) -> JobError:
        return JobError(_last_line([ln for ln in lines if "=" not in ln or " " in ln]) or f"exit {code}")

    encoder = pick_encoder(exe)
    attempts = [(encoder, encoder != "libx264")]
    if encoder != "libx264":
        attempts.append(("libx264", False))
    reason = ""
    shim = _Progress(ctx, live)
    for enc, hw in attempts:
        args = copy_args([str(s) for s in sources], str(part), item["kind"], probes[0].get("fps"), enc, hw)
        try:
            run_tool(
                shim,  # type: ignore[arg-type]
                [exe, *args],
                name,
                ctx.stage("ffmpeg"),
                expected_s=max(30.0, duration),
                progress=span,
                on_output=told,
                fail=fail,
                log_name=item["layer"][-60:],
            )
        except Cancelled:
            drop_part()
            raise
        except JobError as e:
            drop_part()
            reason = str(e)
            continue
        except BaseException:
            drop_part()
            raise
        if not part.is_file() or part.stat().st_size <= 0:
            drop_part()
            reason = "ffmpeg wrote nothing"
            continue
        # the originals as they were when the copy began: a change since then makes it stale
        if _signature(sources) != signature:
            drop_part()
            reason = "the original changed while it was read"
            continue
        try:
            replace_over(part, out)
        except OSError as e:  # the copy is open elsewhere (a player): this one is not kept
            drop_part()
            reason = f"the copy could not be put in place ({e})"
            break
        return "ready", {"source": signature, "bytes": out.stat().st_size, "encoder": enc}
    ctx.log(f"{name}: the copy could not be made ({reason}).", "warn")
    return "failed", None


class FlyabilityVideos:
    name = NAME
    title = "Flight videos"
    description = "A smaller copy of each flight video of an Inspector import, made in the background."

    def validate(self, params: dict[str, Any]) -> dict[str, Any]:
        known_keys(params, {"src", "inspections"}, self.name)
        return {
            "src": text(params, "src", required=True),
            "inspections": _check_ids(params.get("inspections")),
        }

    def plan(self, params: dict[str, Any]) -> list[Step]:
        def copies(ctx: StepContext) -> dict[str, Any]:
            from ..walk import ffmpeg as ff

            root = Path(params["src"])
            manifest = json.loads(safe_project_path(ctx.project, "manifest.json").read_text("utf-8"))
            todo: list[tuple[str, dict[str, Any]]] = []
            for sid in _spaces_of(manifest, params["inspections"]):
                folder = safe_project_path(ctx.project, f"video/flyability/{sid}")
                if folder.is_dir():
                    sweep_parts(folder)  # copies earlier runs did not finish
                todo += [(sid, item) for item in read_plan(ctx.project, sid)]
                if root.is_dir():
                    note_source(ctx.project, sid, root)  # where the export was found this time
            counts = dict.fromkeys(STATES, 0)
            if not todo:
                ctx.log("No flight video is planned for these inspections.")
                return {"copies": counts}
            exe = ff.find_ffmpeg()
            total = sum(max(1, int(i.get("bytes") or 0)) for _, i in todo)
            before = 0
            busy = 0
            deleted: set[str] = set()
            for n, (sid, item) in enumerate(todo):
                ctx.check()
                weight = max(1, int(item.get("bytes") or 0))
                span = (before / total, (before + weight) / total)
                before += weight
                live = {"detail": {"label": item["name"], "done": n, "total": len(todo), "unit": "videos"}}
                ctx.progress(span[0], item["name"], live=live)
                # the space was deleted since the job began (its files are in the project trash):
                # nothing is made for it, and nothing of it is written back
                if sid in deleted or not space_listed(ctx.project, sid):
                    deleted.add(sid)
                    continue
                if n == len(todo) - 1:
                    hold_for_test(ctx)  # tests only; nothing without QUADRION_TEST_VIDEO_HOLD
                out = safe_project_path(ctx.project, item["rel"])
                out.parent.mkdir(parents=True, exist_ok=True)
                lock = take_lock(out, _job_id(ctx))
                if lock is None:
                    # another run of this job is making it: that run writes its state
                    busy += 1
                    ctx.log(f"{item['name']}: another run is making this copy; it is left to that run.")
                    continue
                gone = False
                try:
                    # another run may have finished it while this one waited
                    item = next((i for i in read_plan(ctx.project, sid) if i["layer"] == item["layer"]), item)
                    if copy_done(ctx.project, root, item):
                        state, done = "ready", item["done"]
                    elif exe is None:
                        ctx.log(f"{item['name']}: {ff.FFMPEG_MISSING}", "warn")
                        state, done = "failed", None
                    else:
                        state, done = make_copy(ctx, exe, root, item, span, live)
                    # deleted while the copy was made: the copy goes, the plan is not written again
                    gone = not space_listed(ctx.project, sid)
                    if not gone:
                        # the plan first: a copy the plan records is done, also when the app closes
                        # now; under the manifest lock, so two runs never write it over each other
                        with manifest_lock(ctx.project):
                            items = read_plan(ctx.project, sid)
                            for other in items:
                                if other["layer"] == item["layer"]:
                                    other.pop("done", None)
                                    if done is not None:
                                        other["done"] = done
                            write_plan(ctx.project, sid, items)
                        gone = not set_state(ctx.project, sid, item, state, layer=state == "ready")
                finally:
                    lock.release()
                if gone:
                    deleted.add(sid)
                    discard(ctx.project, sid, item)
                    continue
                counts[state] += 1
                if state == "ready":
                    ctx.artifact(item["rel"])
            if deleted:
                ctx.log(
                    f"{len(deleted)} of the spaces were deleted while their flight videos were prepared; "
                    "no copy was kept for them.",
                    "warn",
                )
            ctx.progress(
                1.0, live={"detail": {"label": "Flight videos", "done": len(todo), "total": len(todo)}}
            )
            ctx.log(
                f"Flight videos: {counts['ready']} of {len(todo)} copies are ready, {counts['failed']} could "
                f"not be made, {counts['gone']} have no original any more, {counts['space']} were refused "
                "for lack of free room."
                + (f" {busy} were left to another run that is making them." if busy else "")
            )
            return {"copies": counts}

        return [Step("copies", "Make the smaller copies", copies)]
