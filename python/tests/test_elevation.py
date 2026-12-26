"""Heights of a raster band in metres, whatever scale, offset, unit or mask it is stored with."""

from __future__ import annotations

import json
import math

import numpy as np
import pytest

from aio_pipelines.elevation import encoding_of
from aio_pipelines.pipelines import all_pipelines
from aio_pipelines.runtime import JobError
from aio_pipelines.survey.grid import TileSurface
from aio_pipelines.volumetric.grid import resample_dsm
from conftest import run_job, write_dsm
from imagery_synth import surface_project

FT = 0.3048
US_FT = 1200 / 3937

#: name -> (dtype, scale, offset, unit, metres per unit, no-data value)
ENCODINGS = {
    "metres": ("float32", 1.0, 0.0, None, 1.0, -9999.0),
    "metre tag": ("float32", 1.0, 0.0, "metre", 1.0, -9999.0),
    "millimetre integers": ("int32", 0.001, 0.0, "m", 1.0, -2147483648),
    "scaled with an offset": ("uint32", 0.001, -20.0, "m", 1.0, 0),
    "feet": ("float32", 1.0, 0.0, "ft", FT, -9999.0),
    "scaled feet": ("int32", 0.001, 10.0, "ft", FT, -2147483648),
    "US survey feet": ("float32", 1.0, 0.0, "US survey foot", US_FT, -9999.0),
    "centimetres": ("float32", 1.0, 0.0, "cm", 0.01, -99999.0),
}


def rewrite(path, enc, *, mask=None, hole=None):
    """The metres GeoTIFF at ``path`` stored again as ``enc``, with ``hole`` (a boolean array)
    marked by the no-data value, or by an internal mask when ``mask`` is ``"internal"``."""
    import rasterio

    dtype, scale, offset, unit, per, nodata = enc
    with rasterio.open(path) as ds:
        z = ds.read(1).astype(np.float64)
        profile = ds.profile
    raw = (z / per - offset) / scale
    raw = np.rint(raw).astype(dtype) if dtype != "float32" else raw.astype(dtype)
    profile.update(dtype=dtype, nodata=None if mask == "internal" else nodata)
    if hole is not None:
        raw[hole] = 0 if mask == "internal" else nodata
    with rasterio.Env(GDAL_TIFF_INTERNAL_MASK=True), rasterio.open(path, "w", **profile) as ds:
        ds.write(raw, 1)
        ds.scales, ds.offsets = (scale,), (offset,)
        if unit is not None:
            ds.units = (unit,)
        if mask == "internal":
            ds.write_mask(~hole if hole is not None else np.ones(z.shape, bool))


class Band:
    def __init__(self, scale=1.0, offset=0.0, unit=None):
        self.scales, self.offsets, self.units = (scale,), (offset,), (unit,)
        self.name = "dsm.tif"


@pytest.mark.parametrize("unit", [None, "", "m", "Metre", "meters"])
def test_a_band_in_metres_is_the_identity(unit):
    e = encoding_of(Band(unit=unit))
    assert e.identity and e.key() is None


@pytest.mark.parametrize(
    ("band", "message"),
    [
        (Band(unit="furlong"), 'unit "furlong"'),
        (Band(scale=0.0), "scale"),
        (Band(scale=math.nan), "scale"),
        (Band(offset=math.inf), "offset"),
    ],
)
def test_an_encoding_that_cannot_be_read_is_refused(band, message):
    with pytest.raises(JobError, match=message):
        encoding_of(band)


PREPARE = {
    "surfaces": [
        {"id": "dsm-c2", "name": "DSM", "source": {"kind": "dsm", "layer": "surf-b"}, "capture": "c2"}
    ],
    "geodesy": False,
}


def prepared(tmp_path, enc, params, **kw):
    surface_project(tmp_path, pile=1000.0, pit=300.0)
    rewrite(tmp_path / "rasters" / "surf-b.tif", enc, **kw)
    run_job(all_pipelines()["survey.prepare"], tmp_path, params)
    folder = tmp_path / "survey" / "surfaces" / "dsm-c2"
    m = json.loads((folder / "tiles.json").read_text("utf-8"))
    s = TileSurface(folder, m)
    return m, s.read(0, 0, 256 * m["cols"], 256 * m["rows"])


@pytest.mark.parametrize("cell", [None, 0.25], ids=["as stored", "resampled"])
@pytest.mark.parametrize("name", [n for n in ENCODINGS if n != "metres"])
def test_prepared_heights_are_the_same_metres(tmp_path, name, cell):
    params = {**PREPARE, **({"cellM": cell} if cell else {})}
    _, want = prepared(tmp_path / "a", ENCODINGS["metres"], params)
    _, got = prepared(tmp_path / "b", ENCODINGS[name], params)
    assert np.isfinite(want).sum() > 1000
    np.testing.assert_array_equal(np.isfinite(got), np.isfinite(want))
    ok = np.isfinite(want)
    assert np.abs(got[ok] - want[ok]).max() < 1.1e-3


@pytest.mark.parametrize("cell", [None, 0.25], ids=["as stored", "resampled"])
@pytest.mark.parametrize("name", ["metres", "scaled with an offset"])
def test_an_internal_mask_stays_a_gap(tmp_path, name, cell):
    hole = np.zeros((600, 600), bool)
    hole[100:200, 300:420] = True
    params = {**PREPARE, **({"cellM": cell} if cell else {})}
    _, plain = prepared(tmp_path / "a", ENCODINGS["metres"], params, hole=hole)
    _, masked = prepared(tmp_path / "b", ENCODINGS[name], params, hole=hole, mask="internal")
    assert np.isnan(plain).sum() > np.isnan(plain[:1]).sum()
    np.testing.assert_array_equal(np.isfinite(masked), np.isfinite(plain))
    ok = np.isfinite(plain)
    assert np.abs(masked[ok] - plain[ok]).max() < 1.1e-3


def test_only_an_encoded_file_adds_its_encoding_to_the_fingerprint(tmp_path, monkeypatch):
    """A surface already prepared from plain metres is not prepared again because of this reader."""
    from aio_pipelines.survey import prepare

    keys = []
    real = prepare.heights_key

    def spy(key, enc):
        keys.append(real(key, enc))
        return keys[-1]

    monkeypatch.setattr(prepare, "heights_key", spy)
    prepared(tmp_path / "a", ENCODINGS["metres"], PREPARE)
    prepared(tmp_path / "b", ENCODINGS["scaled feet"], PREPARE)
    assert set(keys[0]) == {"v", "source", "cellM", "files"}
    assert keys[1]["heights"] == {"scale": 0.001, "offset": 10.0, "unitM": FT}


def test_an_unknown_unit_is_refused_when_preparing(tmp_path):
    with pytest.raises(JobError, match='unit "furlong"'):
        prepared(tmp_path, ("float32", 1.0, 0.0, "furlong", 1.0, -9999.0), PREPARE)


@pytest.mark.parametrize("res", [0.1, 0.05], ids=["coarser source", "block mean"])
@pytest.mark.parametrize("name", list(ENCODINGS))
def test_the_build_grid_is_the_same_metres(tmp_path, name, res):
    out = []
    yy, xx = np.mgrid[0:200, 0:200]
    z = (100.0 + 0.01 * xx + 3.0 * np.exp(-((xx - 90) ** 2 + (yy - 90) ** 2) / 800)).astype(np.float32)
    cell = 0.1 if res == 0.05 else 0.05
    size = 200 * res
    hole = np.zeros(z.shape, bool)
    hole[20:60, 30:80] = True
    for k, enc in enumerate((ENCODINGS["metres"], ENCODINGS[name])):
        p = write_dsm(tmp_path / f"s{k}.tif", z, 1000.0, 2000.0 + size, res)
        rewrite(p, enc, hole=hole)
        g = {"x0": 1000.0, "y0": 2000.0, "x1": 1000.0 + size, "y1": 2000.0 + size, "dsm_res": cell}
        resample_dsm(p, g, tmp_path / f"o{k}.npy")
        out.append(np.load(tmp_path / f"o{k}.npy"))
    np.testing.assert_array_equal(np.isfinite(out[1]), np.isfinite(out[0]))
    assert np.isnan(out[0]).any() and np.isfinite(out[0]).any()
    ok = np.isfinite(out[0])
    assert np.abs(out[1][ok] - out[0][ok]).max() < 1.1e-3


@pytest.mark.parametrize("res", [0.1, 0.05], ids=["coarser source", "block mean"])
def test_the_build_grid_honours_an_internal_mask(tmp_path, res):
    z = np.full((200, 200), 100.0, np.float32)
    hole = np.zeros(z.shape, bool)
    hole[40:80, 40:80] = True
    size = 200 * res
    p = write_dsm(tmp_path / "s.tif", z, 1000.0, 2000.0 + size, res)
    rewrite(p, ENCODINGS["metres"], hole=hole, mask="internal")
    g = {"x0": 1000.0, "y0": 2000.0, "x1": 1000.0 + size, "y1": 2000.0 + size}
    g["dsm_res"] = 0.1 if res == 0.05 else 0.05
    resample_dsm(p, g, tmp_path / "o.npy")
    got = np.load(tmp_path / "o.npy")
    n = got.shape[0] / 200
    assert np.isnan(got[int(60 * n), int(60 * n)])
    assert np.nanmin(got) == pytest.approx(100.0) and np.nanmax(got) == pytest.approx(100.0)


def test_a_masked_raster_is_read_part_by_part(tmp_path, monkeypatch):
    """Each block of a large masked raster reads its own part, with the heights of a whole read."""
    import rasterio
    from rasterio.transform import from_origin

    from aio_pipelines import elevation

    src = tmp_path / "dsm.tif"
    y, x = np.mgrid[0:400, 0:300]
    z = (10 + 0.02 * x + 0.03 * y + np.sin(x / 9.0)).astype(np.float32)
    keep = np.ones(z.shape, bool)
    keep[180:220, 100:160] = False
    profile = dict(driver="GTiff", dtype="float32", count=1, width=300, height=400, crs="EPSG:32639")
    with (
        rasterio.Env(GDAL_TIFF_INTERNAL_MASK=True),
        rasterio.open(src, "w", transform=from_origin(5000, 9000, 1, 1), **profile) as ds,
    ):
        ds.write(z, 1)
        ds.write_mask(keep)
    reads = []
    plain = elevation.read_heights
    monkeypatch.setattr(elevation, "read_heights", lambda *a, **k: reads.append(plain(*a, **k)) or reads[-1])

    def block(ds, top, rows):
        return elevation.reproject_heights(
            ds,
            (rows, 700),
            src_crs=ds.crs,
            dst_crs=ds.crs,
            dst_transform=from_origin(4980, top, 0.5, 0.5),
        )

    with rasterio.open(src) as ds:
        parts = np.vstack([block(ds, 9010 - 0.5 * r, 60) for r in range(0, 840, 60)])
        assert max(p.shape[0] for p in reads) < 60
        whole = block(ds, 9010, 840)
    assert np.isnan(parts).any() and np.isfinite(parts).any()
    np.testing.assert_array_equal(np.isnan(parts), np.isnan(whole))
    np.testing.assert_allclose(parts, whole, atol=1e-4, equal_nan=True)
