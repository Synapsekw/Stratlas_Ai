"""The height grid the app writes for a DSM GeoTIFF added to a project, read by the pipelines.

``fixtures/dsm_import``: small GeoTIFFs and the ``aio.grid/1`` pairs the app's import made of them
(``packages/project/src/builder/heightGrid.test.ts`` writes them and checks that it still makes the
same). The GeoTIFFs are read here with GDAL, so the two readers are checked against each other.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pytest

from aio_pipelines.change.sources import grid_source
from aio_pipelines.elevation import read_heights

FIXTURES = Path(__file__).parent / "fixtures" / "dsm_import"
MANIFEST = {"crs": {"epsg": 32631}, "origin": [301000.0, 2575000.0, 0.0]}
CASES = ["feet", "point", "turned", "lonlat"]


def layer(name: str) -> dict:
    return {
        "kind": "raster",
        "id": f"raster-{name}",
        "name": name,
        "role": "dsm",
        "format": "image",
        "src": {"path": f"rasters/{name}.png"},
    }


def ground(e, n):
    """The plane every file was made from."""
    return 100 + 0.05 * (e - 301000) - 0.03 * (n - 2575000)


@pytest.mark.parametrize("name", CASES)
def test_the_grid_holds_the_heights_of_the_file_where_the_file_has_them(name):
    import rasterio
    from rasterio.warp import transform

    g = grid_source(FIXTURES, layer(name), MANIFEST)
    h = g.heights()
    assert h.shape == (g.height, g.width)
    with rasterio.open(FIXTURES / f"{name}.tif") as ds:
        src = read_heights(ds)
        to_pixel, crs = ~ds.transform, ds.crs
    cols, rows = np.meshgrid(np.arange(g.width) + 0.5, np.arange(g.height) + 0.5)
    e, n = g.transform() * (cols, rows)
    x, y = transform("EPSG:32631", crs, e.ravel(), n.ravel())
    u, v = to_pixel * (np.array(x), np.array(y))
    u, v = u.reshape(h.shape), v.reshape(h.shape)

    # a cell has a height where the pixel it lies in has one; not judged on a pixel's very edge
    clear = (abs(u - np.round(u)) > 1e-4) & (abs(v - np.round(v)) > 1e-4)
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    inside = (i >= 0) & (j >= 0) & (i < src.shape[1]) & (j < src.shape[0])
    want = np.zeros(h.shape, bool)
    want[inside] = np.isfinite(src[j[inside], i[inside]])
    assert (np.isfinite(h) == want)[clear].all()
    assert (~want & inside).any() and want.sum() > 40

    # away from gaps and edges every cell is on the ground, within half a step of the stored heights
    # (plus half a centimetre where the file itself stores whole centimetres)
    padded = np.pad(np.isfinite(src), 1)
    a, b = np.floor(u - 0.5).astype(int) + 1, np.floor(v - 0.5).astype(int) + 1
    if name in ("feet", "point"):
        full = want
    else:
        full = want & (a >= 0) & (b >= 0) & (a < padded.shape[1] - 1) & (b < padded.shape[0] - 1)
        for q in (0, 1):
            for p in (0, 1):
                full[full] &= padded[b[full] + q, a[full] + p]
    assert full.sum() > 40
    step = g.scale / 2 + (0.005 if name == "point" else 0) + 1e-4
    assert np.abs(h - ground(e, n))[full].max() <= step


@pytest.mark.parametrize(
    ("name", "x0", "y1"), [("feet", 301000.0, 2575000.0), ("point", 300999.75, 2575000.25)]
)
def test_a_straight_file_keeps_its_own_cells(name, x0, y1):
    import rasterio

    g = grid_source(FIXTURES, layer(name), MANIFEST)
    assert (g.x0, g.y1, g.res, g.width, g.height) == (x0, y1, 0.5, 9, 6)
    with rasterio.open(FIXTURES / f"{name}.tif") as ds:
        assert tuple(ds.bounds) == g.bounds
        src = read_heights(ds)
    h = g.heights()
    assert (np.isnan(h) == np.isnan(src)).all() and np.isnan(src).any()
    assert np.nanmax(np.abs(h - src)) <= g.scale / 2 + 1e-9


def test_a_survey_surface_is_prepared_from_it(tmp_path):
    from aio_pipelines.survey.prepare import read_raster, source_files

    shutil.copytree(FIXTURES / "sources", tmp_path / "sources")
    manifest = {**MANIFEST, "layers": [layer("feet")]}
    source = {"kind": "dsm", "layer": "raster-feet"}
    assert [p.name for p in source_files(tmp_path, manifest, source)] == [
        "raster-feet.json",
        "raster-feet.png",
    ]

    class Ctx:
        project = tmp_path

    s = read_raster(Ctx(), manifest, source, None)
    assert (s.oe, s.on, s.cell) == (301000.0, 2574997.0, 0.5)
    # row 0 is south here
    assert s.h[0, 0] == pytest.approx(ground(301000.25, 2574997.25), abs=0.001)


def test_the_grid_names_the_project_crs():
    doc = json.loads((FIXTURES / "sources" / "raster-lonlat.json").read_text("utf-8"))
    assert doc["epsg"] == 32631
