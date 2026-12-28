"""survey.export from a space with a local frame (a confined-space inspection; 29 Nov 2026).

A local frame has no map coordinates: measurements made in one export as CSV or DXF in the space's
own X, Y, Z and the file says so; every format and coordinate system that needs a map is refused
with the reason. The same holds in a project whose own frame is local (made by dropping an export)
and in one with map coordinates that holds a local space.
"""

from __future__ import annotations

import csv
import hashlib
import json
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from aio_pipelines.export.frame import build_local_frame  # noqa: E402
from aio_pipelines.runtime import JobError  # noqa: E402
from aio_pipelines.survey.export import SurveyExport  # noqa: E402
from conftest import run_job  # noqa: E402
from export_fixtures import project, write_json  # noqa: E402

LOCAL = {"local": "flyability"}
TANK = {"id": "tank", "name": "Tank 1", "crs": LOCAL, "origin": [0, 0, 0]}
# what a person measured inside the tank, in the tank's own metres
WALL = [[1.5, 2.25, 0.5], [4.5, 2.25, 0.5]]
SPOT = [[2.0, 3.0, 1.25]]


def _measurements(root: Path, space: str | None) -> None:
    tag = {} if space is None else {"space": space}
    ms = [
        {
            "id": "m-wall",
            "family": "line",
            "tool": "distance",
            "label": "Wall",
            "scope": {"kind": "site"},
            "points": WALL,
            "items": [],
            "results": [],
            "createdAt": "2026-11-29T00:00:00Z",
            **tag,
        },
        {
            "id": "m-spot",
            "family": "point",
            "tool": "elevation",
            "label": "Spot",
            "scope": {"kind": "site"},
            "points": SPOT,
            "items": [],
            "results": [],
            "createdAt": "2026-11-29T00:00:00Z",
            **tag,
        },
    ]
    write_json(root / "survey" / "measurements.json", {"schema": "aio.measurements/1", "measurements": ms})


def _edit_manifest(root: Path, **changes) -> None:
    path = root / "manifest.json"
    m = json.loads(path.read_text("utf-8"))
    m.update(changes)
    write_json(path, m)


def wizard_project(tmp: Path) -> Path:
    """A project with map coordinates that holds a local space; the measurements are in the space."""
    cloud = {"kind": "pointcloud", "id": "tank-merged", "name": "Merged cloud", "space": "tank"}
    root = project(tmp, layers=[cloud])
    _edit_manifest(root, name="Plant", spaces=[TANK])
    _measurements(root, "tank")
    return root


def dropped_project(tmp: Path) -> Path:
    """A project made by dropping an export: its own frame is local, and so is ``main``."""
    cloud = {"kind": "pointcloud", "id": "tank-merged", "name": "Merged cloud", "space": "tank"}
    root = project(tmp, layers=[cloud])
    _edit_manifest(root, name="Tank 1", crs=LOCAL, origin=[0, 0, 0], spaces=[TANK])
    _measurements(root, "tank")
    return root


def run(root: Path, out: Path, job: str = "j1", **params) -> dict:
    res, _ = run_job(SurveyExport(), root, {"crs": "site", **params, "out": str(out)}, job_id=job)
    return res["outputs"]["export"]


PROJECTS = pytest.mark.parametrize("make", [wizard_project, dropped_project], ids=["wizard", "dropped"])


def test_export_refuses_changed_saved_measurements(tmp_path):
    root = wizard_project(tmp_path)
    path = root / "survey" / "measurements.json"
    revision = hashlib.sha256(path.read_bytes()).hexdigest()
    path.write_bytes(path.read_bytes() + b"\n")
    out = tmp_path / "changed.csv"
    with pytest.raises(JobError, match="measurements changed"):
        run(root, out, what="measurements", format="csv", measurementRevision=revision)
    assert not out.exists()


def test_export_accepts_exact_saved_measurement_bytes(tmp_path):
    root = wizard_project(tmp_path)
    revision = hashlib.sha256((root / "survey" / "measurements.json").read_bytes()).hexdigest()
    out = tmp_path / "saved.csv"
    run(root, out, what="measurements", format="csv", measurementRevision=revision)
    assert "Wall" in out.read_text("utf-8-sig")


@PROJECTS
def test_dxf_in_a_local_frame_says_so(tmp_path, make):
    import ezdxf

    from aio_pipelines.design.dxf import read_dxf

    root = make(tmp_path)
    out = tmp_path / "m.dxf"
    res = run(root, out, what="measurements", format="dxf")
    assert res["suffix"] == "_local_m" and res["embedded"] is False
    assert res["crs"]["crs"] == "Local frame of Tank 1" and res["crs"]["crsKind"] == "local"
    assert res["crs"]["epsg"] is None
    # the file itself says which frame its numbers are in
    notes = dict(ezdxf.readfile(out).header.custom_vars)
    assert notes["Quadrion CRS"] == "Local frame of Tank 1"
    assert notes["Quadrion Horizontal units"] == "metres"
    # the numbers are the tank's own metres, not grid coordinates
    d = read_dxf(out)
    (line,) = d.linework[0].lines
    assert line.coords.tolist() == WALL
    (spot,) = d.points[0].points
    assert (spot.e, spot.n, spot.z) == tuple(SPOT[0])


@PROJECTS
def test_csv_in_a_local_frame_has_x_y_z_columns_and_a_note_that_names_the_frame(tmp_path, make):
    root = make(tmp_path)
    out = tmp_path / "m.csv"
    res = run(root, out, what="measurements", format="csv")
    rows = list(csv.reader(out.read_text("utf-8").splitlines()))
    assert rows[0] == ["Point", "X (m)", "Y (m)", "Z (m)", "Code"]
    assert [[float(v) for v in r[1:4]] for r in rows[1:]] == [*WALL, *SPOT]
    assert [r[0] for r in rows[1:]] == ["Wall-1", "Wall-2", "Spot"]
    note = (tmp_path / "m.txt").read_text("utf-8").splitlines()
    assert note[0] == "Coordinate system: Local frame of Tank 1"
    assert res["notes"] == [str(tmp_path / "m.txt")]
    # a folder takes one file per measurement, each named for the local frame
    folder = tmp_path / "each"
    folder.mkdir()
    each = run(root, folder, "j2", what="measurements", format="dxf")
    assert sorted(Path(f).name for f in each["files"]) == ["Spot_local_m.dxf", "Wall_local_m.dxf"]


def _offset(root, points):
    path = root / "survey" / "measurements.json"
    doc = json.loads(path.read_text("utf-8"))
    doc["measurements"][0].update(tool="surface-offset", points=points)
    write_json(path, doc)


@PROJECTS
def test_offset_dxf_shows_plane_and_normal_while_csv_keeps_the_four_picks(tmp_path, make):
    import ezdxf

    root = make(tmp_path)
    picks = [[2, 1, 3], [2, 1, 6], [2, 5, 3], [2.125, 2, 4]]
    _offset(root, picks)
    out = tmp_path / "offset.dxf"
    run(root, out, what="measurements", format="dxf", measurements=["m-wall"])
    entities = list(ezdxf.readfile(out).modelspace())
    assert len(entities) == 2
    plane, segment = entities
    assert plane.is_closed and [list(p) for p in plane.points()] == picks[:3]
    assert not segment.is_closed and [list(p) for p in segment.points()] == [picks[3], [2, 2, 4]]
    out = tmp_path / "offset.csv"
    run(root, out, "j2", what="measurements", format="csv", measurements=["m-wall"])
    rows = list(csv.reader(out.read_text("utf-8").splitlines()))[1:]
    assert [[float(v) for v in r[1:4]] for r in rows] == picks
    assert {r[4] for r in rows} == {"surface-offset"}


def test_zero_offset_exports_the_actual_pick_instead_of_a_collapsed_line(tmp_path):
    import ezdxf

    root = wizard_project(tmp_path)
    _offset(root, [[0, 0, 0], [4, 0, 0], [0, 4, 0], [1, 1, 0]])
    out = tmp_path / "offset.dxf"
    run(root, out, what="measurements", format="dxf", measurements=["m-wall"])
    plane, sample = ezdxf.readfile(out).modelspace()
    assert plane.is_closed and sample.dxftype() == "POINT"
    assert tuple(sample.dxf.location) == (1, 1, 0)


def test_unstable_offset_reference_does_not_export_an_arbitrary_line(tmp_path):
    root = wizard_project(tmp_path)
    _offset(root, [[0, 0, 0], [4, 0, 0], [8, 0.001, 0], [1, 1, 1]])
    out = tmp_path / "offset.dxf"
    with pytest.raises(JobError, match="reference plane"):
        run(root, out, what="measurements", format="dxf", measurements=["m-wall"])
    assert not out.exists()


@PROJECTS
def test_feet_in_a_local_frame_are_scaled_and_named(tmp_path, make):
    root = make(tmp_path)
    out = tmp_path / "m.csv"
    res = run(root, out, what="measurements", format="csv", units="ft", measurements=["m-spot"])
    assert res["suffix"] == "_local_ft"
    rows = list(csv.reader(out.read_text("utf-8").splitlines()))
    assert rows[0][1:4] == ["X (ft)", "Y (ft)", "Z (ft)"]
    assert [float(v) for v in rows[1][1:4]] == pytest.approx([v / 0.3048 for v in SPOT[0]], abs=1e-3)


@PROJECTS
@pytest.mark.parametrize(
    ("params", "reason"),
    [
        ({"format": "geojson"}, "can be exported as GeoJSON. Export it as CSV or DXF"),
        ({"format": "shp"}, "can be exported as SHP"),
        ({"format": "landxml"}, "can be exported as LandXML"),
        ({"format": "kml", "crs": "wgs84"}, "can be exported in WGS 84"),
        ({"format": "csv", "crs": "wgs84"}, "can be exported in WGS 84. Export it in its local frame"),
        ({"format": "dxf", "crs": {"epsg": 32639}}, "can be exported in an EPSG coordinate system"),
    ],
)
def test_a_format_or_coordinate_system_that_needs_a_map_is_refused_with_the_reason(
    tmp_path, make, params, reason
):
    root = make(tmp_path)
    out = tmp_path / "m.out"
    with pytest.raises(JobError, match="Tank 1 has its own local frame and no map coordinates") as e:
        run(root, out, what="measurements", **params)
    assert reason in str(e.value)
    assert not out.exists()


@PROJECTS
def test_other_exports_of_a_local_space_are_refused_before_anything_runs(tmp_path, make):
    root = make(tmp_path)
    with pytest.raises(JobError, match='"Merged cloud" is in a space with its own local coordinates'):
        run(root, tmp_path / "c.laz", what="cloud", format="laz", layer="tank-merged")
    with pytest.raises(JobError, match=r"Tank 1 has its own local frame .* so a section of it cannot"):
        run(root, tmp_path / "s.csv", "j2", what="section", format="csv", measurements=["m-wall"])
    with pytest.raises(JobError, match="has no survey surface to cut the measurements from"):
        run(root, tmp_path / "m.dxf", "j3", what="measurements", format="dxf", surface="plane")


def test_measurements_of_main_in_a_dropped_project_are_in_the_projects_local_frame(tmp_path):
    root = dropped_project(tmp_path)
    _measurements(root, None)  # saved by a build that did not record the space
    res = run(root, tmp_path / "m.dxf", what="measurements", format="dxf")
    assert res["crs"]["crs"] == "Local frame of Tank 1"
    # before 29 Nov 2026 this stopped with "The project has no coordinate system"


def test_a_project_with_a_local_frame_says_why_a_surface_cannot_be_exported(tmp_path):
    root = dropped_project(tmp_path)
    with pytest.raises(JobError, match="This project has its own local frame and no map coordinates"):
        run(root, tmp_path / "s.tif", what="surface", format="geotiff", surface="plane")


def test_measurements_of_two_spaces_do_not_share_a_file(tmp_path):
    root = wizard_project(tmp_path)
    path = root / "survey" / "measurements.json"
    doc = json.loads(path.read_text("utf-8"))
    del doc["measurements"][1]["space"]  # the spot is on the site, the wall in the tank
    write_json(path, doc)
    with pytest.raises(JobError, match="different spaces"):
        run(root, tmp_path / "m.csv", what="measurements", format="csv")
    # each alone goes to its own frame
    tank = run(root, tmp_path / "wall.csv", "j2", what="measurements", format="csv", measurements=["m-wall"])
    site = run(root, tmp_path / "spot.csv", "j3", what="measurements", format="csv", measurements=["m-spot"])
    assert tank["suffix"] == "_local_m" and site["suffix"] == "_site-grid_m"


def test_the_local_frame_itself():
    frame = build_local_frame("Tank 1", "dxf")
    assert frame.kind == "local" and not frame.geographic and not frame.calibrated
    assert frame.forward_xyz([[1.0, 2.0, 3.0]]).tolist() == [[1.0, 2.0, 3.0]]
    assert frame.notes()[0] == "Coordinate system: Local frame of Tank 1"
    assert frame.wkt.startswith('LOCAL_CS["Local frame of Tank 1"')
    with pytest.raises(JobError, match="not furlongs"):
        build_local_frame("Tank 1", "dxf", "furlongs")
