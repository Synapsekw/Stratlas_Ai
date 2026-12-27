"""The height check between two dates: unchanged ground agrees, or it leans or sits at another height."""

from __future__ import annotations

import json

import numpy as np
import pytest

from aio_pipelines.change.level import Level, check_level, refusal
from aio_pipelines.pipelines import all_pipelines
from aio_pipelines.runtime import JobError
from conftest import run_job
from imagery_synth import surface_params, surface_project

N = 200
ROWS, COLS = np.mgrid[0:N, 0:N].astype(float)


def noisy(sd=0.03, seed=1):
    return np.random.default_rng(seed).normal(0, sd, (N, N))


def test_unchanged_ground_is_level():
    r = check_level(noisy(), 1.0)
    assert r.state == "level"
    assert abs(r.offset_m) < 0.005


def test_a_constant_offset_beyond_half_a_metre_is_seen():
    # the old check only looked at cells within 0.5 m, so it passed this
    r = check_level(noisy() - 1.7, 1.0)
    assert r.state == "offset"
    assert r.offset_m == pytest.approx(-1.7, abs=0.01)


def test_a_lean_is_seen_with_its_slope():
    r = check_level(noisy() + 0.017 * (COLS - N / 2), 1.0)
    assert r.state == "lean"
    assert r.slope_m_per_100m == pytest.approx(1.7, abs=0.05)
    assert (r.low_m, r.high_m) == pytest.approx((-1.7, 1.7), abs=0.2)


def test_a_small_lean_within_half_a_metre_is_seen():
    r = check_level(noisy(0.02) + 0.0025 * (ROWS - N / 2), 1.0)
    assert r.state == "lean"


def test_a_lean_is_seen_under_earthworks_and_rough_noise():
    dod = noisy(0.15) + 0.017 * COLS - 4.3
    dod[40:110, 40:120] -= 3.0  # a pit over 14 % of the site
    dod[130:170, 100:190] += 2.0
    r = check_level(dod, 1.0)
    assert r.state == "lean"
    assert r.slope_m_per_100m == pytest.approx(1.7, abs=0.1)


@pytest.mark.parametrize("share", [0.5, 0.7, 0.85])
def test_a_raised_pad_over_most_of_the_site_is_a_change_not_an_offset(share):
    dod = noisy()
    dod[:, : int(N * share)] += 1.0
    r = check_level(dod, 1.0)
    assert r.state == "level"
    assert abs(r.offset_m) < 0.01


@pytest.mark.parametrize("height", [0.3, 0.4])
@pytest.mark.parametrize("share", [0.25, 0.35, 0.5])
def test_a_thin_layer_beside_unchanged_ground_is_a_change_not_a_lean(height, share):
    side, band = noisy(), noisy()
    side[:, : int(N * share)] += height
    band[:, int(N * (0.5 - share / 2)) : int(N * (0.5 + share / 2))] += height
    assert check_level(side, 1.0).state == "level"
    assert check_level(band, 1.0).state == "level"


@pytest.mark.parametrize("size", [0.5, 1.0, 2.0])
def test_a_bowl_or_twist_is_seen_though_its_zero_line_crosses_the_site(size):
    u, v = (COLS - N / 2) / (N / 2), (ROWS - N / 2) / (N / 2)
    assert check_level(noisy() + size * ((u * u + v * v) / 2 - 0.33), 1.0).state == "bent"
    assert check_level(noisy() + size * u * v, 1.0).state == "bent"


@pytest.mark.parametrize("off", [0.12, -0.3])
def test_a_small_offset_is_not_taken_for_the_edge_of_level_ground(off):
    assert check_level(noisy(0.02) + off, 1.0).state == "offset"


def test_every_refusal_fits_the_changes_panel():
    for state in ("offset", "lean", "bent"):
        text = refusal(Level(state, -123.45, -123.45, 123.45, 123.4, 0.5))
        assert text and len(text) < 300


def test_a_graded_ramp_over_most_of_the_site_is_a_change_not_a_lean():
    dod = noisy()
    dod[:, 60:] += 0.03 * (COLS[:, 60:] - 60)
    assert check_level(dod, 1.0).state == "level"


def test_unchanged_ground_in_one_corner_is_enough():
    dod = noisy() + 1.5 * np.sin(COLS / 9) * np.cos(ROWS / 7) + 4.0
    dod[:80, :80] = noisy()[:80, :80]
    assert check_level(dod, 1.0).state == "level"


def test_ground_changed_everywhere_is_unknown_not_level():
    dod = noisy() + 6 * np.sin(COLS / 9) * np.cos(ROWS / 7) + 4.0
    r = check_level(dod, 1.0)
    assert r.state == "unknown"
    assert r.offset_m is None


def test_empty_cells_are_left_out_and_the_answer_repeats():
    dod = noisy() + 0.017 * COLS
    dod[:, 150:] = np.nan
    assert check_level(dod, 1.0) == check_level(dod.copy(), 1.0)
    assert check_level(dod, 1.0).state == "lean"
    assert check_level(np.full((20, 20), np.nan), 1.0).state == "unknown"


# ------------------------------------------------------------------------------- change.surface


def _change(project, f):
    import rasterio

    p = project / "rasters" / "surf-b.tif"
    with rasterio.open(p, "r+") as d:
        z = d.read(1)
        r, c = np.mgrid[0 : z.shape[0], 0 : z.shape[1]]
        d.write((z + f(c * abs(d.res[0]), r * abs(d.res[1]))).astype(np.float32), 1)


def _run(project, job_id="j1"):
    return run_job(all_pipelines()["change.surface"], project, surface_params(), job_id=job_id)


def test_a_leaning_later_surface_is_refused_and_leaves_no_volumes(tmp_path):
    surface_project(tmp_path)
    _change(tmp_path, lambda x, y: 0.05 * x - 1.0)
    with pytest.raises(JobError, match=r"leans.*5\.0 m per 100 m.*no cut or fill"):
        _run(tmp_path)
    assert not (tmp_path / "change" / "c1-c2-surface.json").exists()


def test_a_later_surface_far_above_is_refused(tmp_path):
    surface_project(tmp_path)
    _change(tmp_path, lambda x, y: 1.7)
    with pytest.raises(JobError, match=r"1\.70 m higher"):
        _run(tmp_path)


def test_ground_changed_everywhere_says_the_heights_were_not_checked(tmp_path):
    surface_project(tmp_path)
    _change(tmp_path, lambda x, y: 4 + 6 * np.sin(x / 3) * np.cos(y / 3))
    _run(tmp_path)
    cs = json.loads((tmp_path / "change" / "c1-c2-surface.json").read_text("utf-8"))
    assert "could not be checked" in cs["registration"]["message"]
    assert cs["stats"]["heightsChecked"] == 0
    assert "verticalOffsetM" not in cs["stats"]


def test_a_level_pair_says_its_heights_were_checked(tmp_path):
    surface_project(tmp_path)
    _run(tmp_path)
    cs = json.loads((tmp_path / "change" / "c1-c2-surface.json").read_text("utf-8"))
    assert cs["stats"]["heightsChecked"] == 1
