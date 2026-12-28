import json
import math
import threading
from itertools import pairwise

import numpy as np
import pytest
from scipy import ndimage as ndi

from aio_pipelines.runtime import Cancelled, Job, JobError
from aio_pipelines.volumetric.grid import resample_dsm
from aio_pipelines.volumetric.pipeline import VolumetricProcess
from aio_pipelines.volumetric.process import pile_status, process
from conftest import run_job, write_dsm

X0, Y0, SIZE, RES = 500000.0, 3200000.0, 120.0, 0.1
PILES = {"A": (40.0, 80.0, 12.0), "B": (85.0, 35.0, 10.0)}  # east, north (m from the corner), radius


def surface(heights: dict[str, float], res=RES):
    """A gently sloping yard with cone stockpiles; heights per pile in metres."""
    n = round(SIZE / res)
    xs = (np.arange(n) + 0.5) * res
    ys = SIZE - (np.arange(n) + 0.5) * res  # row 0 is the north edge
    XX, YY = np.meshgrid(xs, ys)
    z = 10.0 + 0.01 * XX + 0.005 * YY
    for k, (cx, cy, r) in PILES.items():
        h = heights.get(k, 0.0)
        d = np.hypot(XX - cx, YY - cy)
        z = z + np.clip(h * (1 - d / r), 0, None)
    return z.astype(np.float32)


def config(tmp, epochs):
    grid = {"x0": X0, "y0": Y0, "x1": X0 + SIZE, "y1": Y0 + SIZE, "dsm_res": RES}
    eps = []
    for i, heights in enumerate(epochs, 1):
        p = write_dsm(tmp / f"surveys/e{i}_dsm.tif", surface(heights), X0, Y0 + SIZE, RES)
        eps.append(
            {
                "id": f"e{i}",
                "label": f"Survey {i}",
                "date": f"2026-01-0{i}",
                "dsm": str(p),
                "cp_rmse_z_m": 0.013,
            }
        )
    return {"grid": grid, "epochs": eps, "volume": {"deadband_m": 0.1}}


def cone(r, h):
    return math.pi * r * r * h / 3


def ring_area(ring):
    return abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in pairwise(ring))) / 2


def pile_at(piles, epoch, cx, cy):
    for p in piles:
        e = p["epochs"].get(epoch)
        if e and e["bbox"][0] < X0 + cx < e["bbox"][2] and e["bbox"][1] < Y0 + cy < e["bbox"][3]:
            return p
    raise AssertionError(f"no pile at {cx}, {cy}")


def test_resample_is_a_block_mean_on_the_grid(tmp_path):
    z = np.arange(40 * 40, dtype=np.float32).reshape(40, 40)
    z[0, 0] = np.nan
    src = write_dsm(tmp_path / "dsm.tif", z, 0.0, 4.0, 0.1)
    grid = {"x0": 0.0, "y0": 0.0, "x1": 4.0, "y1": 4.0, "dsm_res": 0.2}
    out = tmp_path / "dsm.npy"
    assert resample_dsm(src, grid, out) == (20, 20)
    a = np.load(out)
    assert a[0, 0] == pytest.approx(np.mean([1, 40, 41]))  # the no-data pixel is left out
    assert a[5, 7] == pytest.approx(np.mean(z[10:12, 14:16]))
    assert (tmp_path / "dsm.npy.progress").read_text() == "done"


def test_two_dates_give_piles_volumes_and_change(tmp_path, project):
    cfg = config(tmp_path, [{"A": 8.0, "B": 7.0}, {"A": 5.0, "B": 7.0}])
    result, rec = run_job(VolumetricProcess(), project, {"config": cfg})
    assert result["status"] == "done"
    doc = json.loads((project / "piles.json").read_text())
    assert len(doc["piles"]) == 2
    a = pile_at(doc["piles"], "e1", 40, 80)
    b = pile_at(doc["piles"], "e1", 85, 35)
    assert a["status"] == "matched" and b["status"] == "matched"
    # The outline reaches the foot of the pile, so every base gives the volume of the whole cone.
    for p, e, r, h in ((a, "e1", 12, 8.0), (a, "e2", 12, 5.0), (b, "e1", 10, 7.0)):
        m = p["epochs"][e]
        assert m["height_m"] == pytest.approx(h, abs=0.4)
        assert m["area_m2"] == pytest.approx(math.pi * r * r, rel=0.15)
        assert m["vol"]["plane"]["net"] == pytest.approx(cone(r, h), rel=0.06)
        assert m["vol"]["tin"]["net"] == pytest.approx(cone(r, h), rel=0.06)
        assert ring_area(m["ring"]) == pytest.approx(math.pi * r * r, rel=0.15)
        assert m["vol"]["low"]["net"] >= m["vol"]["avg"]["net"]
    # surface-to-surface change does not depend on a base
    assert a["change"]["cut"] == pytest.approx(cone(12, 8) - cone(12, 5), rel=0.05)
    assert a["change"]["fill"] < 5
    assert abs(b["change"]["net"]) < 5
    assert doc["site_change"]["cut"] == pytest.approx(a["change"]["cut"], rel=0.05)
    assert doc["epochs"]["e1"] == {
        "id": "e1",
        "label": "Survey 1",
        "date": "2026-01-01",
        "cp_rmse_z_m": 0.013,
    }
    assert [m["path"] for m in rec.of("artifact")] == ["piles.json"]


def test_one_date_measures_without_change(tmp_path, project):
    cfg = config(tmp_path, [{"A": 8.0}])
    run_job(VolumetricProcess(), project, {"config": cfg, "out": "volumes/piles.json"})
    doc = json.loads((project / "volumes" / "piles.json").read_text())
    assert [p["status"] for p in doc["piles"]] == ["measured"]
    assert "change" not in doc["piles"][0] and "site_change" not in doc


def test_a_cancelled_resample_resumes_from_its_last_block(tmp_path, project):
    cfg = config(tmp_path, [{"A": 8.0}])
    ev = threading.Event()
    seen = []

    def emit(method, msg):
        if method == "progress" and msg.get("step") == "resample-1" and msg["state"] == "running":
            seen.append(msg["stepFraction"])
            ev.set()

    with pytest.raises(Cancelled):
        Job("v1", VolumetricProcess(), project, {"config": cfg}, emit, ev).run()
    prog = project / "jobs" / "v1" / "staging" / "work" / "dsm_e1.npy.progress"
    assert prog.read_text() not in ("0", "done")
    assert not (project / "piles.json").exists()
    result, _ = run_job(VolumetricProcess(), project, {"config": cfg}, job_id="v1")
    assert result["status"] == "done" and (project / "piles.json").exists()


def test_job_file_paths_are_relative_to_the_job_file(tmp_path, project):
    cfg = config(project, [{"A": 8.0}])
    for e in cfg["epochs"]:
        e["dsm"] = "surveys/" + e["dsm"].replace("\\", "/").split("/surveys/")[1]
    (project / "job.json").write_text(json.dumps(cfg))
    result, _ = run_job(VolumetricProcess(), project, {})
    assert result["outputs"]["resample-2"] == {"skipped": True}
    assert len(json.loads((project / "piles.json").read_text())["piles"]) == 1


@pytest.mark.parametrize(
    ("cfg", "msg"),
    [
        ({"epochs": []}, "grid needs"),
        ({"grid": {"x0": 0, "y0": 0, "x1": 10, "y1": 10, "dsm_res": 0.1}, "epochs": []}, "one or two"),
        (
            {
                "grid": {"x0": 0, "y0": 0, "x1": 10, "y1": 10, "dsm_res": 0.1},
                "epochs": [{"id": "E 1", "dsm": "x"}],
            },
            "short",
        ),
    ],
)
def test_config_is_checked(cfg, msg):
    with pytest.raises(JobError, match=msg):
        VolumetricProcess().validate({"config": cfg})


# ---------------------------------------------------------------------- coverage (Phase 2, task 2)


def hide(cfg, k, share):
    """Mark the western ``share`` of pile A's footprint as no data in survey ``k``."""
    import rasterio

    cx, cy, r = PILES["A"]
    with rasterio.open(cfg["epochs"][k]["dsm"], "r+") as ds:
        z = ds.read(1)
        n = z.shape[0]
        c0, r0 = round((cx - r - 3) / RES), round((SIZE - cy - r - 3) / RES)
        side = round((2 * r + 6) / RES)
        z[max(0, r0) : min(n, r0 + side), max(0, c0) : c0 + round(side * share)] = ds.nodata
        ds.write(z, 1)
    return cfg


def pile_a(tmp_path, project, heights, k=None, share=0.0):
    cfg = config(tmp_path, heights)
    if k is not None:
        hide(cfg, k, share)
    run_job(VolumetricProcess(), project, {"config": cfg, "out": "volumes/piles.json"})
    doc = json.loads((project / "volumes" / "piles.json").read_text())
    x, y = X0 + PILES["A"][0], Y0 + PILES["A"][1]

    def near(p):
        ring = np.array(p["zone_ring"])
        return ring[:, 0].min() < x < ring[:, 0].max() and ring[:, 1].min() < y < ring[:, 1].max()

    return next(p for p in doc["piles"] if near(p))


def test_a_date_without_survey_is_not_a_removed_pile(tmp_path, project):
    """The audit's masked survey: same pile on both dates, nothing measured on the later one."""
    p = pile_a(tmp_path, project, [{"A": 8.0, "B": 7.0}, {"A": 8.0, "B": 7.0}], 1, 1.0)
    assert p["status"] == "not-covered"
    assert "change" not in p
    assert p["coverage"]["common"] < 0.01 and p["coverage"]["missing"]["e2"] > 0.99
    assert p["coverage"]["missing"]["e1"] == 0


def test_a_date_without_survey_is_not_a_new_pile(tmp_path, project):
    p = pile_a(tmp_path, project, [{"A": 8.0, "B": 7.0}, {"A": 8.0, "B": 7.0}], 0, 1.0)
    assert p["status"] == "not-covered" and "change" not in p


def test_a_pile_that_is_gone_is_still_removed(tmp_path, project):
    p = pile_a(tmp_path, project, [{"A": 8.0, "B": 7.0}, {"B": 7.0}])
    assert p["status"] == "removed"
    assert p["coverage"] == {"common": 1.0, "missing": {"e1": 0.0, "e2": 0.0}}
    assert p["change"]["cut"] == pytest.approx(cone(12, 8), rel=0.05)


def test_a_partly_covered_pile_says_so(tmp_path, project):
    """Between 2 % and 20 % missing: the change is over the common cells, the pile is marked."""
    p = pile_a(tmp_path, project, [{"A": 8.0, "B": 7.0}, {"A": 5.0, "B": 7.0}], 1, 0.25)
    assert 0.02 < 1 - p["coverage"]["common"] <= 0.20
    assert p["status"] == "matched" and p["change"]["cut"] > 0


def test_a_partly_covered_date_without_the_pile_is_not_removed(tmp_path, project):
    p = pile_a(tmp_path, project, [{"A": 8.0, "B": 7.0}, {"B": 7.0}], 1, 0.25)
    assert 0.02 < 1 - p["coverage"]["common"] <= 0.20
    assert p["status"] == "partly-covered"


@pytest.mark.parametrize(
    ("miss", "present", "want"),
    [
        (0.02, (True, False), "removed"),
        (0.0201, (True, False), "partly-covered"),
        (0.0201, (False, True), "partly-covered"),
        (0.02, (False, True), "new"),
        (0.20, (True, True), "matched"),
        (0.2001, (True, True), "not-covered"),
        (0.2001, (True, False), "not-covered"),
    ],
)
def test_the_coverage_limits_are_the_engines(miss, present, want):
    assert pile_status(miss, *present) == want


# --------------------------------------------------------------- unknown accuracy (Phase 2, task 5)


def test_no_checkpoint_error_is_no_survey_error(tmp_path, project):
    cfg = config(tmp_path, [{"A": 8.0}, {"A": 5.0}])
    del cfg["epochs"][0]["cp_rmse_z_m"]
    cfg["epochs"][1]["cp_rmse_z_m"] = 0
    run_job(VolumetricProcess(), project, {"config": cfg, "out": "volumes/piles.json"})
    p = json.loads((project / "volumes" / "piles.json").read_text())["piles"][0]
    assert "survey_err_m3" not in p["epochs"]["e1"]
    assert p["epochs"]["e2"]["survey_err_m3"] == 0  # a given zero stays zero


def yard(piles, slope=(0.01, 0.005), rough=0.0):
    """Heights and true ground of an 80 m yard; piles are (x, y, radius, height)."""
    n, res = 800, 0.1
    c = (np.arange(n) + 0.5) * res
    x, y = np.meshgrid(c, 80 - c)
    noise = ndi.gaussian_filter(np.random.default_rng(1).normal(size=(n, n)), 12)
    ground = 10 + slope[0] * x + slope[1] * y + rough * noise / noise.std()
    z = ground.copy()
    for cx, cy, r, h in piles:
        z = np.maximum(z, ground + h * (1 - np.hypot(x - cx, y - cy) / r))
    return z, ground


@pytest.mark.parametrize(
    ("piles", "slope", "rough"),
    [
        ([(25, 55, 10, 4), (55, 25, 9, 6)], (0.01, 0.005), 0.0),
        ([(25, 55, 10, 7), (55, 25, 9, 6)], (0.05, 0.02), 0.06),
        ([(25, 55, 14, 4), (55, 25, 12, 3)], (0.01, 0.005), 0.06),
        ([(28, 40, 11, 7), (46, 40, 10, 6)], (0.01, 0.005), 0.06),
    ],
    ids=["steep", "sloping yard", "low and flat", "touching"],
)
def test_the_outline_reaches_the_foot_of_the_pile(piles, slope, rough):
    z, ground = yard(piles, slope, rough)
    job = {
        "grid": {"x0": 0.0, "y0": 0.0, "x1": 80.0, "y1": 80.0, "dsm_res": 0.1},
        "epochs": [{"id": "e1", "label": "e1", "date": "2026-01-01"}],
    }
    doc = process(job, {"e1": z})
    assert len(doc["piles"]) == len(piles)
    got = sum(p["epochs"]["e1"]["vol"]["tin"]["net"] for p in doc["piles"])
    assert got == pytest.approx(float((z - ground).sum() * 0.01), rel=0.07)


def test_flat_ground_beside_a_pile_stays_outside():
    piles = [(25, 55, 10, 7), (55, 25, 9, 6)]
    z, ground = yard(piles, rough=0.06)
    doc = process(
        {
            "grid": {"x0": 0.0, "y0": 0.0, "x1": 80.0, "y1": 80.0, "dsm_res": 0.1},
            "epochs": [{"id": "e1", "label": "e1", "date": "2026-01-01"}],
        },
        {"e1": z},
    )
    area = sum(p["epochs"]["e1"]["area_m2"] for p in doc["piles"])
    assert area <= 1.15 * float((z - ground > 1e-6).sum() * 0.01)


def one_pile(change, dates=1):
    """The figures of a lone cone (radius 11 m, height 7 m) after ``change(z, x, y, d)`` per date."""
    n, res = 800, 0.1
    c = (np.arange(n) + 0.5) * res
    x, y = np.meshgrid(c, 80 - c)
    d = np.hypot(x - 40, y - 40)
    z = 10 + 7 * np.clip(1 - d / 11, 0, None)
    job = {
        "grid": {"x0": 0.0, "y0": 0.0, "x1": 80.0, "y1": 80.0, "dsm_res": res},
        "epochs": [{"id": f"e{k}", "label": f"e{k}", "date": f"2026-01-0{k}"} for k in range(1, dates + 1)],
    }
    surfaces = {f"e{k}": z.copy() if k < dates else change(z.copy(), x, y, d) for k in range(1, dates + 1)}
    piles = process(job, surfaces)["piles"]
    return next(p for p in piles if p["zone_ring"] and abs(np.mean(p["zone_ring"], axis=0)[0] - 40) < 4)


BESIDE = {
    "a pit edge 1.5 m away": lambda z, x, y, d: np.where(x > 52.5, z - 6, z),
    "a shallow edge": lambda z, x, y, d: np.where(x > 52.5, z - 1, z),
    "a truck": lambda z, x, y, d: np.where((x > 51.5) & (x < 54) & (abs(y - 40) < 4), z + 3, z),
    "walls on three sides": lambda z, x, y, d: np.where(
        (d > 12.5) & ((abs(x - 40) > 12.5) | (y > 52.5)) & (abs(x - 40) < 13.5) & (y < 53.5), z + 3, z
    ),
    "the survey cut at the foot": lambda z, x, y, d: np.where(d > 11.5, np.nan, z),
    "the survey cut 1 m out": lambda z, x, y, d: np.where(d > 12, np.nan, z),
}


@pytest.mark.parametrize("beside", BESIDE)
def test_what_stands_beside_a_pile_does_not_move_its_base(beside):
    figures = one_pile(BESIDE[beside])["epochs"]["e1"]
    assert figures["vol"]["tin"]["net"] == pytest.approx(cone(11, 7), rel=0.1)


def test_a_date_cut_close_to_a_pile_still_has_the_pile():
    p = one_pile(BESIDE["the survey cut 1 m out"], dates=2)
    assert p["status"] == "matched"
    assert p["epochs"]["e2"]["vol"]["tin"]["net"] == pytest.approx(cone(11, 7), rel=0.1)
