"""The flight videos of an Inspector import, on the synthetic export (a test pattern; no client
data): which files are a flight's videos, a finding's moment, the plan the import keeps, and
``flyability.videos``, which makes the smaller copies. The cases that encode need ffmpeg and skip
without it.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import threading
from itertools import pairwise
from pathlib import Path

import pytest

import flyability_synth as fs
from aio_pipelines.flyability import video as fv
from aio_pipelines.flyability.export import read_export
from aio_pipelines.flyability.pipeline import FlyabilityImport
from aio_pipelines.photo import native
from aio_pipelines.pipelines import all_pipelines
from aio_pipelines.runtime import Cancelled, JobError
from aio_pipelines.walk import ffmpeg as ff
from conftest import run_job
from test_flyability_import import (  # noqa: F401  (pdal_or_numpy applies to every case here)
    _issues,
    _manifest,
    _params,
    _project,
    pdal_or_numpy,
)

FFMPEG = fs.find_ffmpeg()
needs_ffmpeg = pytest.mark.skipif(FFMPEG is None, reason="needs ffmpeg")
CASES = (
    Path(__file__).resolve().parents[2]
    / "packages/project/src/builder/flyability/__fixtures__/video-files.json"
)


@pytest.fixture(autouse=True)
def cpu_encoder(monkeypatch):
    """The copies of the tests are made on the CPU, as on a computer without a graphics card."""
    monkeypatch.setenv("QUADRION_VIDEO_ENCODER", "libx264")
    if FFMPEG is not None:
        monkeypatch.setenv("QUADRION_FFMPEG", shutil.which(FFMPEG) or FFMPEG)


@pytest.fixture(scope="module")
def filmed(tmp_path_factory) -> fs.SynthExport:
    """The synthetic export with its real, tiny videos; made once, only read."""
    return fs.make_export(tmp_path_factory.mktemp("export-videos"), videos=True)


@pytest.fixture(scope="module")
def unfilmed(tmp_path_factory) -> fs.SynthExport:
    """The synthetic export as the other tests use it: flight A's one video file is empty."""
    return fs.make_export(tmp_path_factory.mktemp("export-plain"))


def _import(root: Path, syn: fs.SynthExport, job_id: str = "j1", **extra) -> dict:
    result, _ = run_job(FlyabilityImport(), root, _params(syn, **extra), job_id=job_id)
    assert result["status"] == "done", result
    return result["outputs"]


def _copies(root: Path, syn: fs.SynthExport, job_id: str = "v1", cancel=None):
    params = {"src": str(syn.root), "inspections": [syn.inspection_id]}
    return run_job(fv.FlyabilityVideos(), root, params, job_id=job_id, cancel=cancel)


def _space(root: Path) -> dict:
    return _manifest(root)["spaces"][0]


def _states(root: Path) -> dict[str, str]:
    return {c["kind"]: c["state"] for c in _space(root)["source"]["summary"]["videos"]["copies"]}


def _video_layers(root: Path) -> list[dict]:
    return [layer for layer in _manifest(root)["layers"] if layer["kind"] == "video"]


def _probe(path: Path) -> dict:
    return ff.probe(str(path))


def _keyframes(path: Path) -> list[float]:
    exe = ff._ffprobe(ff.find_ffmpeg())
    out = subprocess.run(
        [exe, "-v", "error", "-select_streams", "v:0", "-skip_frame", "nokey", "-show_entries",
         "frame=pts_time", "-of", "csv=p=0", str(path)],
        capture_output=True,
        text=True,
        check=True,
    ).stdout  # fmt: skip
    return [float(x.strip().rstrip(",")) for x in out.split() if x.strip().rstrip(",")]


# ------------------------------------------------------------------------------------ the files


@pytest.mark.parametrize("case", json.loads(CASES.read_text("utf-8"))["cases"], ids=lambda c: c["what"])
def test_the_rule_for_a_flights_video_files_is_the_shared_one(case):
    assert fv.split_videos(case["names"]) == (case["main"], case["thermal"])


def test_a_finding_s_time_maps_to_a_second_of_its_flights_video():
    # both are microseconds since the drone booted
    assert fv.finding_second(354_585_809, 122_813_234) == pytest.approx(231.773, abs=1e-3)
    assert fv.finding_second(1_000_000, 1_000_000) == 0
    assert fv.finding_second(900_000, 1_000_000) is None  # taken before the video started
    assert fv.finding_second(5_000_000, None) is None  # the export does not say when it started
    # the export writes 0 for none (as for a flight's start): not "the video started at boot"
    assert fv.finding_second(5_000_000, 0) is None
    assert fv.finding_second(5_000_000, -1) is None


def test_the_export_reader_finds_each_flights_videos_in_order(filmed):
    insp = read_export(filmed.root).inspections[0]
    a = next(f for f in insp.flights if f.id == filmed.flight_ids[0])
    b = next(f for f in insp.flights if f.id == filmed.flight_ids[1])
    assert [p.name for p in a.main_videos] == ["000_0001.MOV", "000_0002.MOV"]
    assert a.thermal_video is not None and a.thermal_video.name.endswith("_thermal.mp4")
    assert (a.videos, a.video_offset_us) == (3, fs.VIDEO_OFFSET_US)
    assert (b.main_videos, b.thermal_video, b.videos) == ((), None, 0)


# ------------------------------------------------------------------------------------ the import


def test_a_flight_with_two_video_files_gives_one_footage_item_in_order(tmp_path, filmed):
    root = _project(tmp_path)
    out = _import(root, filmed)
    sid = out["register"]["spaces"][0]["id"]
    plan = fv.read_plan(root, sid)
    assert [(i["kind"], [Path(f).name for f in i["files"]]) for i in plan] == [
        ("main", ["000_0001.MOV", "000_0002.MOV"]),
        ("thermal", ["SYNTH_001_flight_thermal.mp4"]),
    ]
    assert all(f.startswith("flights/") for i in plan for f in i["files"]), "no path of the computer"
    # on the flight's clock: the first pose sample is at 30 s since boot, the video starts at 1 s
    line = next(layer for layer in _manifest(root)["layers"] if layer["kind"] == "flightline")
    main = plan[0]
    assert main["offsetMs"] == pytest.approx((1 - line["bootStartS"]) * 1000)
    assert main["pose"] == line["src"]["path"]
    # the import does not wait: no copy and no video layer yet, and the summary says what is coming
    assert _video_layers(root) == []
    assert not (root / "video").exists()
    videos = _space(root)["source"]["summary"]["videos"]
    assert {k: videos[k] for k in ("main", "thermal", "missing")} == {"main": 1, "thermal": 1, "missing": 1}
    assert videos["bytes"] == sum(i["bytes"] for i in plan) > 0
    assert [c["state"] for c in videos["copies"]] == ["waiting", "waiting"]


def test_each_finding_of_a_filmed_flight_knows_its_moment(tmp_path, filmed):
    root = _project(tmp_path)
    out = _import(root, filmed)
    sid = out["register"]["spaces"][0]["id"]
    layer = fv.layer_id(sid, filmed.flight_ids[0], "main")
    moments = {i["external"]["poi"]: i["external"].get("video") for i in _issues(root)}
    # P1 was seen on flight B, which has no video; P2's worst snapshot is at 40 s, P3's at 50 s
    assert moments[filmed.poi_ids[0]] is None
    assert moments[filmed.poi_ids[1]] == {"layer": layer, "t": 39.0}
    assert moments[filmed.poi_ids[2]] == {"layer": layer, "t": 49.0}
    assert filmed.video_second[filmed.snapshot_ids[2]] == 39.0


def test_a_finding_a_person_edited_still_learns_its_moment(tmp_path, filmed):
    root = _project(tmp_path)
    _import(root, filmed, inspections=[{"id": filmed.inspection_id, "videos": False}])
    assert all("video" not in i["external"] for i in _issues(root))
    doc = json.loads((root / "issues.json").read_text("utf-8"))
    edited = next(i for i in doc["issues"] if i["external"]["poi"] == filmed.poi_ids[1])
    edited["note"], edited["updatedAt"] = "checked on site", "2026-11-29T10:00:00Z"
    (root / "issues.json").write_text(json.dumps(doc), "utf-8")
    _import(root, filmed, "j2")
    again = next(i for i in _issues(root) if i["external"]["poi"] == filmed.poi_ids[1])
    assert again["note"] == "checked on site"
    assert again["external"]["video"]["t"] == 39.0


def test_the_plan_records_the_export_folder_and_its_inspections_inside_the_project(tmp_path, filmed):
    # a project moved, copied or restored from backup still knows where its export is
    root = _project(tmp_path)
    out = _import(root, filmed)
    sid = out["register"]["spaces"][0]["id"]
    assert fv.read_source(root, sid) == {"folder": str(filmed.root), "inspections": [filmed.inspection_id]}
    doc = json.loads((root / fv.plan_rel(sid)).read_text("utf-8"))
    assert doc["schema"] == fv.PLAN_SCHEMA and doc["export"]["folder"] == str(filmed.root)
    # the originals stay relative to that folder: no path of the computer in the items
    assert all(not Path(f).is_absolute() for i in doc["items"] for f in i["files"])


def test_a_copy_job_keeps_the_record_and_notes_where_the_export_was_found(tmp_path, filmed, monkeypatch):
    root = _project(tmp_path)
    out = _import(root, filmed)
    sid = out["register"]["spaces"][0]["id"]
    monkeypatch.setattr(fv, "make_copy", lambda *a, **k: ("failed", None))
    # the same export, found at another folder (the drive came back under another letter)
    moved = tmp_path / "elsewhere"
    shutil.copytree(filmed.root, moved)
    params = {"src": str(moved), "inspections": [filmed.inspection_id]}
    result, _ = run_job(fv.FlyabilityVideos(), root, params, job_id="v1")
    assert result["status"] == "done", result
    assert fv.read_source(root, sid) == {"folder": str(moved), "inspections": [filmed.inspection_id]}
    # a plan written by the job keeps the record
    assert len(fv.read_plan(root, sid)) == 2


def test_a_plan_of_an_older_import_has_no_record_and_gains_one_from_its_copy_job(
    tmp_path, filmed, monkeypatch
):
    root = _project(tmp_path)
    out = _import(root, filmed)
    sid = out["register"]["spaces"][0]["id"]
    path = root / fv.plan_rel(sid)
    doc = json.loads(path.read_text("utf-8"))
    del doc["export"]
    path.write_text(json.dumps(doc), "utf-8")
    assert fv.read_source(root, sid) is None
    monkeypatch.setattr(fv, "make_copy", lambda *a, **k: ("failed", None))
    assert _copies(root, filmed)[0]["status"] == "done"
    assert fv.read_source(root, sid) == {"folder": str(filmed.root), "inspections": [filmed.inspection_id]}


def test_videos_left_out_bring_none_and_plan_none(tmp_path, filmed):
    root = _project(tmp_path)
    out = _import(root, filmed, inspections=[{"id": filmed.inspection_id, "videos": False}])
    sid = out["register"]["spaces"][0]["id"]
    assert "videos" not in _space(root)["source"]["summary"]
    assert fv.read_plan(root, sid) == []
    result, _ = _copies(root, filmed)
    assert result["status"] == "done" and _video_layers(root) == []


def test_a_missing_video_is_counted_not_fatal(tmp_path, filmed):
    """Flight B has no video at all: the import counts it and goes on."""
    root = _project(tmp_path)
    _import(root, filmed)
    summary = _space(root)["source"]["summary"]
    assert summary["videos"]["missing"] == 1
    assert len(summary["flights"]) == 2 and summary["findings"]["total"] == 3


def test_a_flight_without_a_flight_line_still_gets_its_video(tmp_path, filmed, tmp_path_factory):
    src = tmp_path_factory.mktemp("no-line") / "export"
    shutil.copytree(filmed.root, src)
    for traj in src.glob("maps/*/*traj*"):
        traj.unlink()
    syn = fs.SynthExport(src, filmed.inspection_id, filmed.flight_ids, filmed.poi_ids, filmed.snapshot_ids)
    root = _project(tmp_path)
    out = _import(root, syn)
    sid = out["register"]["spaces"][0]["id"]
    main = fv.read_plan(root, sid)[0]
    pose = json.loads((root / main["pose"]).read_text("utf-8"))
    assert pose["schema"] == "aio.flight/1" and len(pose["samples"]) == 1
    # the video's second 0 is 1 s after boot, the flight's clock starts at its phase start (20 s)
    assert main["offsetMs"] == pytest.approx(-19_000)


# ------------------------------------------------------------------------------------ the copies


def test_the_job_is_listed_and_checks_its_parameters():
    assert fv.NAME in all_pipelines()
    job = fv.FlyabilityVideos()
    assert job.validate({"src": "x", "inspections": ["a", "a"]}) == {"src": "x", "inspections": ["a"]}
    with pytest.raises(JobError):
        job.validate({"src": "x", "inspections": []})
    with pytest.raises(JobError):
        job.validate({"src": "x", "inspections": ["a"], "other": 1})


def test_the_copy_settings_seek_well():
    args = fv.copy_args(["a.mov", "b.mov"], "out.part", "main", 30000 / 1001)
    text = " ".join(args)
    assert "[0:v:0][1:v:0]concat=n=2:v=1:a=0," in text, "the two files play as one"
    assert "scale='trunc(min(1920,iw)/2)*2':-2" in text and "format=yuv420p" in text
    assert "-g 15 -keyint_min 15" in text and "expr:gte(t,n_forced*0.5)" in text
    assert "-an" in args and "+faststart" in args and "-progress" in args
    assert args[-3:] == ["-f", "mp4", "out.part"]
    # 59.94 frames a second are halved, 25 are kept
    assert "fps=29.97003" in " ".join(fv.copy_args(["a.mov"], "o", "main", 60000 / 1001))
    assert "fps=" not in " ".join(fv.copy_args(["a.mov"], "o", "main", 25.0))
    assert "-hwaccel cuda" in " ".join(fv.copy_args(["a.mov"], "o", "main", 30.0, "h264_nvenc", True))
    assert fv.progress_seconds("out_time_us=2500000") == 2.5
    assert fv.progress_seconds("frame=12") is None


@needs_ffmpeg
def test_the_copies_are_made_after_the_import_and_play_as_one(tmp_path, filmed):
    root = _project(tmp_path)
    out = _import(root, filmed)
    sid = out["register"]["spaces"][0]["id"]
    before = {p: p.stat().st_mtime_ns for p in filmed.root.rglob("*") if p.is_file()}
    result, _ = _copies(root, filmed)
    assert result["status"] == "done", result
    assert result["outputs"]["copies"]["copies"]["ready"] == 2
    assert _states(root) == {"main": "ready", "thermal": "ready"}
    layers = {layer["id"]: layer for layer in _video_layers(root)}
    main = layers[fv.layer_id(sid, filmed.flight_ids[0], "main")]
    thermal = layers[fv.layer_id(sid, filmed.flight_ids[0], "thermal")]
    assert main["space"] == thermal["space"] == sid
    assert (main["name"], thermal["name"]) == ("Flight #1 video", "Flight #1 thermal video")
    copy = root / main["src"]["path"]
    info = _probe(copy)
    # the two files (40 s and 22 s) as one recording, H.264, a keyframe every half second
    assert info["duration"] == pytest.approx(sum(fs.MAIN_VIDEO_S), abs=0.5)
    assert info["streams"][0]["codec"] == "h264" and not info["audio"]
    keys = _keyframes(copy)
    assert max(b - a for a, b in pairwise(keys)) <= 0.61
    assert _probe(root / thermal["src"]["path"])["streams"][0]["codec"] == "h264"
    # the flight's pose file and clock, so the finding's second is the player's second
    line = next(layer for layer in _manifest(root)["layers"] if layer["kind"] == "flightline")
    assert main["flight"]["src"] == line["src"]
    assert main["offsetMs"] == pytest.approx((1 - line["bootStartS"]) * 1000)
    # nothing half made is left, and the originals were only read
    assert not list((root / "video").rglob("*.part"))
    assert before == {p: p.stat().st_mtime_ns for p in filmed.root.rglob("*") if p.is_file()}


@needs_ffmpeg
def test_a_second_run_and_a_second_import_do_not_make_a_finished_copy_again(tmp_path, filmed, monkeypatch):
    root = _project(tmp_path)
    _import(root, filmed)
    assert _copies(root, filmed)[0]["status"] == "done"
    made = {p: p.stat().st_mtime_ns for p in (root / "video").rglob("*.mp4")}
    assert len(made) == 2

    def never(*a, **k):
        raise AssertionError("a finished copy was made again")

    monkeypatch.setattr(fv, "make_copy", never)
    assert _copies(root, filmed, "v2")[0]["status"] == "done"
    _import(root, filmed, "j2")  # the import again: the copies stand and stay listed as ready
    assert _states(root) == {"main": "ready", "thermal": "ready"}
    assert len(_video_layers(root)) == 2
    assert _copies(root, filmed, "v3")[0]["status"] == "done"
    assert made == {p: p.stat().st_mtime_ns for p in (root / "video").rglob("*.mp4")}


@needs_ffmpeg
def test_a_changed_original_is_copied_again(tmp_path, filmed, tmp_path_factory):
    src = tmp_path_factory.mktemp("changed") / "export"
    shutil.copytree(filmed.root, src)
    syn = fs.SynthExport(src, filmed.inspection_id, filmed.flight_ids, filmed.poi_ids, filmed.snapshot_ids)
    root = _project(tmp_path)
    _import(root, syn)
    assert _copies(root, syn)[0]["status"] == "done"
    thermal = next(src.glob("flights/*/*_thermal.mp4"))
    fs.write_video(thermal, 30, "80x60", 5, "mpeg4")
    _import(root, syn, "j2")
    assert _states(root) == {"main": "ready", "thermal": "waiting"}
    assert _copies(root, syn, "v2")[0]["status"] == "done"
    assert _states(root)["thermal"] == "ready"
    copy = next((root / "video").rglob("*-thermal.mp4"))
    assert _probe(copy)["duration"] == pytest.approx(30, abs=0.5)


@needs_ffmpeg
def test_a_cancelled_copy_leaves_no_half_file_and_is_not_taken_as_done(tmp_path, filmed, monkeypatch):
    root = _project(tmp_path)
    out = _import(root, filmed)
    sid = out["register"]["spaces"][0]["id"]
    cancel = threading.Event()
    seen: list[Path] = []
    real = native.run_tool

    def slow(ctx, args, *a, **k):
        # the tool has started writing its .part file when the person cancels
        part = Path(args[-1])
        seen.append(part)
        part.write_bytes(b"half a file")
        cancel.set()
        return real(ctx, args, *a, **k)

    monkeypatch.setattr(native, "run_tool", slow)
    with pytest.raises(Cancelled):
        _copies(root, filmed, cancel=cancel)
    assert seen and seen[0].name.endswith(".mp4.v1.part"), "the half file is named after its job"
    assert not [p for p in (root / "video").rglob("*") if p.is_file()]
    assert _states(root) == {"main": "waiting", "thermal": "waiting"}
    assert all("done" not in i for i in fv.read_plan(root, sid))
    assert _video_layers(root) == []
    # a file with the copy's name that the plan does not record is not a copy
    monkeypatch.setattr(native, "run_tool", real)
    stray = root / fv.read_plan(root, sid)[0]["rel"]
    stray.parent.mkdir(parents=True, exist_ok=True)
    stray.write_bytes(b"left by a run that was killed")
    (stray.parent / "old.mp4.part").write_bytes(b"x")
    assert _copies(root, filmed, "v2")[0]["status"] == "done"
    assert _states(root) == {"main": "ready", "thermal": "ready"}
    assert _probe(stray)["duration"] == pytest.approx(sum(fs.MAIN_VIDEO_S), abs=0.5)
    assert not list((root / "video").rglob("*.part"))


@needs_ffmpeg
def test_a_copy_that_fails_and_an_original_that_is_gone_are_said_so(tmp_path, unfilmed, tmp_path_factory):
    # the plain synthetic export: flight A's one video file is empty, so ffmpeg cannot read it
    root = _project(tmp_path)
    out = _import(root, unfilmed)
    sid = out["register"]["spaces"][0]["id"]
    result, _ = _copies(root, unfilmed)
    assert result["status"] == "done", "a copy that fails does not fail the job"
    assert _states(root) == {"main": "failed"}
    assert _video_layers(root) == [] and not list((root / "video").rglob("*.mp4*"))
    assert "done" not in fv.read_plan(root, sid)[0]
    # the export folder is no longer where it was (a drive unplugged)
    gone = tmp_path_factory.mktemp("gone") / "export"
    shutil.copytree(unfilmed.root, gone)
    syn = fs.SynthExport(gone, unfilmed.inspection_id, unfilmed.flight_ids, unfilmed.poi_ids, [])
    root2 = _project(tmp_path_factory.mktemp("p2"))
    _import(root2, syn)
    shutil.rmtree(gone)
    assert _copies(root2, syn)[0]["status"] == "done"
    assert _states(root2) == {"main": "gone"}


@needs_ffmpeg
def test_a_copy_is_refused_when_the_drive_has_no_room(tmp_path, filmed, monkeypatch):
    root = _project(tmp_path)
    _import(root, filmed)
    usage = shutil.disk_usage

    def full(path):
        u = usage(path)
        return type(u)(u.total, u.total - 1024, 1024) if "video" in str(path) else u

    monkeypatch.setattr(shutil, "disk_usage", full)
    result, _ = _copies(root, filmed)
    assert result["status"] == "done"
    assert _states(root) == {"main": "space", "thermal": "space"}
    assert not list((root / "video").rglob("*.mp4*")) and _video_layers(root) == []
    monkeypatch.setattr(shutil, "disk_usage", usage)
    assert _copies(root, filmed, "v2")[0]["status"] == "done"
    assert _states(root) == {"main": "ready", "thermal": "ready"}


@needs_ffmpeg
def test_a_ready_copy_stands_when_the_export_is_out_of_reach(tmp_path, filmed, tmp_path_factory):
    src = tmp_path_factory.mktemp("away") / "export"
    shutil.copytree(filmed.root, src)
    syn = fs.SynthExport(src, filmed.inspection_id, filmed.flight_ids, filmed.poi_ids, filmed.snapshot_ids)
    root = _project(tmp_path)
    _import(root, syn)
    assert _copies(root, syn)[0]["status"] == "done"
    shutil.rmtree(src)
    assert _copies(root, syn, "v2")[0]["status"] == "done"
    assert _states(root) == {"main": "ready", "thermal": "ready"}
    assert len(_video_layers(root)) == 2


# ------------------------------------------------- a space that is deleted or renamed (seam A)


def _fake_copies(monkeypatch, root: Path, during=None) -> list[str]:
    """Copies without ffmpeg: ``make_copy`` writes ten bytes where the copy goes, after ``during``
    ran (what happens in the project while a real copy is being encoded). Answers the layers a
    copy was made for, in order."""
    made: list[str] = []

    def fake(ctx, exe, src, item, span, live):
        made.append(item["layer"])
        if during is not None:
            during()
        out = root / item["rel"]
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(b"0123456789")
        return "ready", {
            "source": fv._signature([src / f for f in item["files"]]),
            "bytes": 10,
            "encoder": "x",
        }

    monkeypatch.setattr(ff, "find_ffmpeg", lambda: "ffmpeg")
    monkeypatch.setattr(fv, "make_copy", fake)
    return made


def _delete_space(root: Path, sid: str) -> None:
    """What the app's Delete space leaves: the space and its layers out of the manifest, and its
    two folders moved out of the project."""
    manifest = _manifest(root)
    manifest["spaces"] = [s for s in manifest["spaces"] if s["id"] != sid]
    manifest["layers"] = [x for x in manifest["layers"] if x.get("space") != sid]
    (root / "manifest.json").write_text(json.dumps(manifest), "utf-8")
    for folder in (root / "imports/flyability" / sid, root / "video/flyability" / sid):
        shutil.rmtree(folder, ignore_errors=True)


def _nothing_of(root: Path, sid: str) -> None:
    assert not (root / "video/flyability" / sid).exists()
    assert not (root / "imports/flyability" / sid).exists()
    manifest = _manifest(root)
    assert manifest["spaces"] == []
    assert [x["id"] for x in manifest["layers"] if x.get("space") == sid or x["kind"] == "video"] == []


def test_a_copy_that_ends_after_its_space_was_deleted_brings_nothing_back(tmp_path, unfilmed, monkeypatch):
    root = _project(tmp_path)
    sid = _import(root, unfilmed)["register"]["spaces"][0]["id"]
    made = _fake_copies(monkeypatch, root, during=lambda: _delete_space(root, sid))
    result, lines = _copies(root, unfilmed)
    assert result["status"] == "done", result
    assert len(made) == 1
    # no copy, no folder, no plan file and no layer of the deleted space came back
    _nothing_of(root, sid)
    assert result["outputs"]["copies"]["copies"]["ready"] == 0


@needs_ffmpeg
def test_no_further_copy_is_made_for_a_space_deleted_meanwhile(tmp_path, filmed, monkeypatch):
    root = _project(tmp_path)
    sid = _import(root, filmed)["register"]["spaces"][0]["id"]
    assert len(fv.read_plan(root, sid)) == 2
    made = _fake_copies(monkeypatch, root, during=lambda: _delete_space(root, sid))
    result, _ = _copies(root, filmed)
    assert result["status"] == "done", result
    assert len(made) == 1, "the second video of the deleted space was still copied"
    _nothing_of(root, sid)


def test_a_copy_job_that_starts_after_its_space_was_deleted_makes_nothing(tmp_path, unfilmed, monkeypatch):
    # a job that waited in the line, or one that goes on after the app closed
    root = _project(tmp_path)
    sid = _import(root, unfilmed)["register"]["spaces"][0]["id"]
    made = _fake_copies(monkeypatch, root)
    _delete_space(root, sid)
    result, _ = _copies(root, unfilmed)
    assert result["status"] == "done", result
    assert made == []
    _nothing_of(root, sid)


def test_a_renamed_space_keeps_its_videos(tmp_path, unfilmed, monkeypatch):
    root = _project(tmp_path)
    sid = _import(root, unfilmed)["register"]["spaces"][0]["id"]
    # Rename space: the name changes, nothing else
    manifest = _manifest(root)
    manifest["spaces"][0]["name"] = "North tank"
    (root / "manifest.json").write_text(json.dumps(manifest), "utf-8")
    made = _fake_copies(monkeypatch, root)
    # "Prepare the videos" names the inspection, never the space's name
    assert _copies(root, unfilmed)[0]["status"] == "done"
    item = fv.read_plan(root, sid)[0]
    assert made == [item["layer"]] and "done" in item
    assert _space(root)["name"] == "North tank" and _space(root)["id"] == sid
    assert _states(root) == {"main": "ready"}
    (layer,) = _video_layers(root)
    assert (layer["id"], layer["space"]) == (item["layer"], sid)
    assert layer["src"]["path"] == f"video/flyability/{sid}/{unfilmed.flight_ids[0][:8]}.mp4"
    assert (root / layer["src"]["path"]).is_file()
    # a finding of the flight still names that layer
    named = {i["external"]["video"]["layer"] for i in _issues(root) if "video" in i.get("external", {})}
    assert named <= {item["layer"]}
    # the import again finds the renamed space by its inspection: the copy stands, the name stays
    again = _import(root, unfilmed, "j2")["register"]["spaces"][0]["id"]
    assert again == sid and _space(root)["name"] == "North tank"
    assert _states(root) == {"main": "ready"} and len(_video_layers(root)) == 1
    assert _copies(root, unfilmed, "v2")[0]["status"] == "done"
    assert made == [item["layer"]], "a finished copy was made again after the rename"


# ---------------------------------------------- a video whose start the export does not say (C9)


def _no_video_start(src: Path) -> None:
    """The export as it reads when it does not know when the video started: ``video_offset`` 0."""
    for path in src.glob("flights/*/flight.json"):
        doc = json.loads(path.read_text("utf-8"))
        doc["time_sync"]["video_offset"] = 0
        path.write_text(json.dumps(doc), "utf-8")


def test_a_video_start_of_zero_gives_no_finding_a_moment_and_the_video_plays_from_its_start(
    tmp_path, unfilmed, tmp_path_factory
):
    src = tmp_path_factory.mktemp("no-start") / "export"
    shutil.copytree(unfilmed.root, src)
    _no_video_start(src)
    syn = fs.SynthExport(src, unfilmed.inspection_id, unfilmed.flight_ids, unfilmed.poi_ids, [])
    root = _project(tmp_path)
    sid = _import(root, syn)["register"]["spaces"][0]["id"]
    # no finding has a moment in the video: the app says "no video moment"
    assert [i["external"].get("video") for i in _issues(root)] == [None, None, None]
    # the flight's video is still planned, its second 0 laid on the flight's first sample
    (main,) = fv.read_plan(root, sid)
    assert main["kind"] == "main" and main["offsetMs"] == 0


def test_a_moment_a_finding_had_goes_when_the_export_no_longer_says_when_the_video_started(
    tmp_path, unfilmed, tmp_path_factory
):
    src = tmp_path_factory.mktemp("lost-start") / "export"
    shutil.copytree(unfilmed.root, src)
    syn = fs.SynthExport(src, unfilmed.inspection_id, unfilmed.flight_ids, unfilmed.poi_ids, [])
    root = _project(tmp_path)
    _import(root, syn)
    assert any("video" in i["external"] for i in _issues(root))
    # a person edits them: they are kept as saved, but a moment is not kept as if still known
    doc = json.loads((root / "issues.json").read_text("utf-8"))
    for i in doc["issues"]:
        i["note"], i["updatedAt"] = "checked on site", "2026-11-29T10:00:00Z"
    (root / "issues.json").write_text(json.dumps(doc), "utf-8")
    _no_video_start(src)
    _import(root, syn, "j2")
    assert all("video" not in i["external"] for i in _issues(root))
    assert all(i["note"] == "checked on site" for i in _issues(root))


# ------------------------------------------------------------------ an odd picture width (C8)


@needs_ffmpeg
def test_an_original_of_odd_width_and_height_is_copied(tmp_path):
    # a plain picture in a lossless 4:4:4 codec keeps its odd size (a test pattern does not)
    src = tmp_path / "odd.mov"
    subprocess.run(
        [FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=161x91:r=5:d=2",
         "-c:v", "ffv1", "-pix_fmt", "yuv444p", str(src)],
        check=True,
        capture_output=True,
    )  # fmt: skip
    assert (_probe(src)["streams"][0]["width"], _probe(src)["streams"][0]["height"]) == (161, 91)
    out = tmp_path / "odd.mp4"
    args = fv.copy_args([str(src)], str(out), "main", 5.0, "libx264")
    done = subprocess.run([FFMPEG, *args], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    stream = _probe(out)["streams"][0]
    assert (stream["width"] % 2, stream["height"] % 2) == (0, 0)
    assert stream["width"] == 160


# ---------------------------------------------------------- two copy jobs on one space (C1)


def _copy_path(root: Path, sid: str) -> Path:
    return root / fv.read_plan(root, sid)[0]["rel"]


def test_a_copy_another_live_job_is_making_is_left_to_it(tmp_path, unfilmed, monkeypatch):
    root = _project(tmp_path)
    sid = _import(root, unfilmed)["register"]["spaces"][0]["id"]
    out = _copy_path(root, sid)
    out.parent.mkdir(parents=True, exist_ok=True)
    # another run of the job is making this copy: it holds the copy and writes its own half file
    other = fv.take_lock(out, "other")
    assert other is not None
    theirs = out.with_name(out.name + ".other.part")
    theirs.write_bytes(b"being written")
    made = _fake_copies(monkeypatch, root)
    try:
        result, _ = _copies(root, unfilmed)
        assert result["status"] == "done", result
        assert made == [], "two jobs made one copy"
        assert theirs.is_file(), "the half file of a live job was deleted"
        assert _states(root) == {"main": "waiting"} and _video_layers(root) == []
    finally:
        other.release()
    # that job is gone (its half file stays behind): the next run sweeps it and makes the copy
    result, _ = _copies(root, unfilmed, "v2")
    assert result["status"] == "done", result
    assert made == [fv.read_plan(root, sid)[0]["layer"]]
    assert not theirs.exists() and not list(out.parent.glob("*.part"))
    assert _states(root) == {"main": "ready"}


def test_a_half_file_that_cannot_be_deleted_does_not_fail_the_job(tmp_path, unfilmed, monkeypatch):
    root = _project(tmp_path)
    sid = _import(root, unfilmed)["register"]["spaces"][0]["id"]
    out = _copy_path(root, sid)
    out.parent.mkdir(parents=True, exist_ok=True)
    stale = out.with_name(out.name + ".old.part")
    stale.write_bytes(b"x")
    made = _fake_copies(monkeypatch, root)
    # an open file cannot be deleted on Windows; the sweep passes it by
    with stale.open("rb"):
        result, _ = _copies(root, unfilmed)
    assert result["status"] == "done", result
    assert len(made) == 1 and _states(root) == {"main": "ready"}


def test_one_item_is_held_by_one_job_at_a_time(tmp_path):
    out = tmp_path / "a.mp4"
    first = fv.take_lock(out, "j1")
    assert first is not None
    assert fv.take_lock(out, "j2", wait_s=0.2) is None
    assert fv.lock_held(out)
    first.release()
    assert not fv.lock_held(out)
    again = fv.take_lock(out, "j2")
    assert again is not None
    again.release()


# ----------------------------------- a re-import after the original changed or was left out (C4)


def _changeable(unfilmed: fs.SynthExport, tmp_path_factory) -> fs.SynthExport:
    src = tmp_path_factory.mktemp("changeable") / "export"
    shutil.copytree(unfilmed.root, src)
    return fs.SynthExport(src, unfilmed.inspection_id, unfilmed.flight_ids, unfilmed.poi_ids, [])


def _moments(root: Path) -> dict[str, dict | None]:
    return {i["id"]: i["external"].get("video") for i in _issues(root)}


@pytest.mark.parametrize("state", ["ready", "waiting", "failed", "gone", "space"])
@pytest.mark.parametrize("videos", [True, False])
def test_importing_only_an_unfilmed_flight_preserves_the_other_flights_evidence(
    tmp_path, unfilmed, monkeypatch, state, videos
):
    root = _project(tmp_path)
    sid = _import(root, unfilmed)["register"]["spaces"][0]["id"]
    if state == "ready":
        _fake_copies(monkeypatch, root)
        assert _copies(root, unfilmed)[0]["status"] == "done"
    elif state != "waiting":
        assert fv.set_state(root, sid, fv.read_plan(root, sid)[0], state, layer=False)
    plan = fv.read_plan(root, sid)
    layers = _video_layers(root)
    moments = _moments(root)
    assert [m["t"] for m in moments.values() if m] == [39.0, 49.0]
    path = root / "issues.json"
    doc = json.loads(path.read_text("utf-8"))
    edited = next(i for i in doc["issues"] if i["external"].get("video"))
    edited["note"], edited["updatedAt"] = "Reviewed", "2027-01-01T00:00:00Z"
    path.write_text(json.dumps(doc), "utf-8")
    selection = {"id": unfilmed.inspection_id, "flights": unfilmed.flight_ids[1:], "videos": videos}
    out = _import(root, unfilmed, "j2", inspections=[selection])
    assert _moments(root) == moments
    assert next(i for i in _issues(root) if i["id"] == edited["id"])["note"] == "Reviewed"
    assert fv.read_plan(root, sid) == plan and _video_layers(root) == layers
    summary = _space(root)["source"]["summary"]
    assert out["register"]["spaces"][0]["summary"] == summary
    assert [f["name"] for f in summary["flights"]] == ["Flight #1", "Flight #2"]
    assert summary["videos"]["copies"] == [
        {"flight": unfilmed.flight_ids[0], "kind": "main", "layer": plan[0]["layer"], "state": state}
    ]
    assert summary["videos"]["missing"] == 1
    assert summary["videos"].get("leftOut", False) == (not videos and state == "ready")


def test_partial_import_refreshes_only_selected_video_then_full_import_removes_missing_original(
    tmp_path, unfilmed, tmp_path_factory, monkeypatch
):
    syn = _changeable(unfilmed, tmp_path_factory)
    second = syn.root / "flights" / syn.flight_ids[1] / "recording.MOV"
    second.write_bytes(b"new")
    root = _project(tmp_path)
    sid = _import(root, syn)["register"]["spaces"][0]["id"]
    made = _fake_copies(monkeypatch, root)
    assert _copies(root, syn)[0]["status"] == "done"
    first_item, second_item = fv.read_plan(root, sid)
    moments = _moments(root)
    assert all(moments.values())
    second.write_bytes(b"changed")
    _import(root, syn, "j2", inspections=[{"id": syn.inspection_id, "flights": syn.flight_ids[1:]}])
    plan = fv.read_plan(root, sid)
    assert plan[0] == first_item and "done" not in plan[1]
    assert _moments(root) == moments
    assert [layer["id"] for layer in _video_layers(root)] == [first_item["layer"]]
    videos = _space(root)["source"]["summary"]["videos"]
    assert (videos["main"], videos["missing"], videos["bytes"]) == (2, 0, len(b"changed"))
    assert [c["state"] for c in videos["copies"]] == ["ready", "waiting"]
    assert _copies(root, syn, "v2")[0]["status"] == "done"
    assert made == [first_item["layer"], second_item["layer"], second_item["layer"]]
    second.unlink()
    _import(root, syn, "j3")
    assert fv.read_plan(root, sid) == [first_item]
    assert [v["id"] for v in _video_layers(root)] == [first_item["layer"]]
    assert _space(root)["source"]["summary"]["videos"]["missing"] == 1
    assert _moments(root) == {
        iid: m if m and m["layer"] == first_item["layer"] else None for iid, m in moments.items()
    }


def test_reimport_does_not_leave_an_old_layer_ready_when_its_plan_was_lost(tmp_path, unfilmed, monkeypatch):
    root = _project(tmp_path)
    sid = _import(root, unfilmed)["register"]["spaces"][0]["id"]
    _fake_copies(monkeypatch, root)
    assert _copies(root, unfilmed)[0]["status"] == "done"
    # A partial import in an older build could erase the plan while keeping the layer.
    fv.write_plan(root, sid, [])
    _import(root, unfilmed, "j2")
    assert _states(root) == {"main": "waiting"}
    assert _video_layers(root) == []


def test_a_copy_whose_original_changed_loses_its_layer_on_the_import_again(
    tmp_path, unfilmed, monkeypatch, tmp_path_factory
):
    syn = _changeable(unfilmed, tmp_path_factory)
    root = _project(tmp_path)
    sid = _import(root, syn)["register"]["spaces"][0]["id"]
    _fake_copies(monkeypatch, root)
    assert _copies(root, syn)[0]["status"] == "done"
    assert _states(root) == {"main": "ready"} and len(_video_layers(root)) == 1
    (syn.root / fv.read_plan(root, sid)[0]["files"][0]).write_bytes(b"another recording")
    _import(root, syn, "j2")
    # planned again, not done: no layer plays the old copy as if it were ready
    assert _states(root) == {"main": "waiting"}
    assert _video_layers(root) == []
    assert "done" not in fv.read_plan(root, sid)[0]


def test_videos_left_out_of_an_import_again_keep_the_copies_that_stand(
    tmp_path, unfilmed, monkeypatch, tmp_path_factory
):
    syn = _changeable(unfilmed, tmp_path_factory)
    root = _project(tmp_path)
    sid = _import(root, syn)["register"]["spaces"][0]["id"]
    _fake_copies(monkeypatch, root)
    assert _copies(root, syn)[0]["status"] == "done"
    layer = fv.read_plan(root, sid)[0]["layer"]
    moments = _moments(root)
    assert any(m and m["layer"] == layer for m in moments.values())
    # Simulate a copy whose earlier plan used an end stamp as the flight start.
    plan = fv.read_plan(root, sid)
    expected_start = plan[0]["startUtcMs"]
    plan[0]["startUtcMs"] += 60_000
    fv.write_plan(root, sid, plan)
    _import(root, syn, "j2", inspections=[{"id": syn.inspection_id, "videos": False}])
    assert fv.read_plan(root, sid)[0]["startUtcMs"] == expected_start
    assert _video_layers(root)[0]["flight"]["startUtcMs"] == expected_start
    # the copy stands: its layer, its plan record and its findings' moments stay
    assert [v["id"] for v in _video_layers(root)] == [layer]
    assert "done" in fv.read_plan(root, sid)[0]
    assert _moments(root) == moments
    # and the summary says so: left out of this import, the earlier copy kept and ready
    videos = _space(root)["source"]["summary"]["videos"]
    assert videos["leftOut"] is True
    assert [(c["layer"], c["state"]) for c in videos["copies"]] == [(layer, "ready")]


def test_videos_left_out_of_an_import_again_drop_a_copy_whose_original_changed(
    tmp_path, unfilmed, monkeypatch, tmp_path_factory
):
    syn = _changeable(unfilmed, tmp_path_factory)
    root = _project(tmp_path)
    sid = _import(root, syn)["register"]["spaces"][0]["id"]
    _fake_copies(monkeypatch, root)
    assert _copies(root, syn)[0]["status"] == "done"
    copy = _copy_path(root, sid)
    (syn.root / fv.read_plan(root, sid)[0]["files"][0]).write_bytes(b"another recording")
    _import(root, syn, "j2", inspections=[{"id": syn.inspection_id, "videos": False}])
    assert _video_layers(root) == [] and fv.read_plan(root, sid) == []
    assert not copy.exists()
    assert "videos" not in _space(root)["source"]["summary"]


# ---------------------------------------------------------- the test hold (C7, tests only)


def test_the_test_hold_keeps_the_last_copy_waiting_until_its_gate_goes(tmp_path, unfilmed, monkeypatch):
    root = _project(tmp_path)
    _import(root, unfilmed)
    gate = tmp_path / "video-hold"
    gate.write_text("held", "utf-8")
    monkeypatch.setenv(fv.HOLD_ENV, str(gate))
    made = _fake_copies(monkeypatch, root)
    box: dict = {}
    worker = threading.Thread(target=lambda: box.setdefault("r", _copies(root, unfilmed)))
    worker.start()
    worker.join(1.0)
    assert worker.is_alive() and made == [], "the job did not wait at its gate"
    assert _states(root) == {"main": "waiting"}
    gate.unlink()
    worker.join(30)
    assert not worker.is_alive()
    assert box["r"][0]["status"] == "done" and len(made) == 1


def test_a_held_job_can_be_cancelled(tmp_path, unfilmed, monkeypatch):
    root = _project(tmp_path)
    _import(root, unfilmed)
    gate = tmp_path / "video-hold"
    gate.write_text("held", "utf-8")
    monkeypatch.setenv(fv.HOLD_ENV, str(gate))
    made = _fake_copies(monkeypatch, root)
    cancel = threading.Event()
    threading.Timer(0.5, cancel.set).start()
    with pytest.raises(Cancelled):
        _copies(root, unfilmed, cancel=cancel)
    assert made == []
