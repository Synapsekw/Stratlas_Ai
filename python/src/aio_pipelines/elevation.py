"""Heights of a raster band in metres.

A GeoTIFF may store heights as scaled numbers (``scale``, ``offset``) and in another unit than the
metre. Neither ``rasterio.read`` nor ``reproject`` applies them, so every reader of a person's
height raster goes through here: ``metres = (stored * scale + offset) * unit``, once.

A band without a unit is in metres. A unit that is not known, or a scale or offset that cannot be
used, is refused with a reason: a guessed unit would give a wrong volume that looks right.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .runtime import JobError

FOOT = 0.3048
US_SURVEY_FOOT = 1200 / 3937

_UNITS: dict[str, float] = {
    **dict.fromkeys(("", "m", "metre", "metres", "meter", "meters"), 1.0),
    **dict.fromkeys(("dm", "decimetre", "decimetres", "decimeter", "decimeters"), 0.1),
    **dict.fromkeys(("cm", "centimetre", "centimetres", "centimeter", "centimeters"), 0.01),
    **dict.fromkeys(("mm", "millimetre", "millimetres", "millimeter", "millimeters"), 0.001),
    **dict.fromkeys(("ft", "foot", "feet", "international foot", "international feet"), FOOT),
    **dict.fromkeys(
        (
            "us survey foot",
            "us survey feet",
            "u.s. survey foot",
            "u.s. survey feet",
            "us-ft",
            "us ft",
            "ft us",
            "ftus",
            "usft",
            "survey foot",
            "foot us",
            "foot_us",
        ),
        US_SURVEY_FOOT,
    ),
}

#: Heights under this, in the band's own unit, are an undeclared no-data value.
NO_HEIGHT = -9000.0


@dataclass(frozen=True)
class Encoding:
    """How a band stores heights: ``metres = (stored * scale + offset) * unit_m``."""

    scale: float = 1.0
    offset: float = 0.0
    unit_m: float = 1.0

    @property
    def identity(self) -> bool:
        return self.scale == 1.0 and self.offset == 0.0 and self.unit_m == 1.0

    def key(self) -> dict[str, float] | None:
        """What a fingerprint records of it; None for plain metres."""
        if self.identity:
            return None
        return {"scale": self.scale, "offset": self.offset, "unitM": self.unit_m}

    def metres(self, stored: np.ndarray) -> np.ndarray:
        """``stored`` in metres (the array itself for plain metres)."""
        if self.identity:
            return stored
        return (np.asarray(stored, np.float64) * self.scale + self.offset) * self.unit_m


def encoding_of(ds: Any, band: int = 1) -> Encoding:
    """The encoding of ``band`` of an open rasterio dataset; refused when it cannot be read."""
    name = Path(str(ds.name)).name
    scale, offset = float(ds.scales[band - 1]), float(ds.offsets[band - 1])
    if not math.isfinite(scale) or scale == 0:
        raise JobError(f"The height raster {name} has a scale of {scale:g}, which cannot be used.")
    if not math.isfinite(offset):
        raise JobError(f"The height raster {name} has an offset of {offset:g}, which cannot be used.")
    unit = str(ds.units[band - 1] or "").strip()
    per = _UNITS.get(" ".join(unit.lower().split()))
    if per is None:
        raise JobError(
            f'The height raster {name} gives its heights in the unit "{unit}", which is not known. '
            "Export it in metres or feet."
        )
    return Encoding(scale, offset, per)


def file_encoding(path: Path) -> Encoding:
    import rasterio

    with rasterio.open(path) as ds:
        return encoding_of(ds)


def read_heights(ds: Any, window: Any = None, band: int = 1, **kw: Any) -> np.ndarray:
    """Heights in metres (float64), NaN where the no-data value, a mask or an alpha band says none."""
    enc = encoding_of(ds, band)
    a = ds.read(band, window=window, masked=True, **kw)
    gap = np.ma.getmaskarray(a)
    h = np.array(enc.metres(np.ma.getdata(a).astype(np.float64)), np.float64)
    h[gap] = np.nan
    return h


def _masked_apart(ds: Any, band: int) -> bool:
    """True when gaps are marked by a mask or an alpha band, which ``reproject`` does not read."""
    from rasterio.enums import MaskFlags

    flags = ds.mask_flag_enums[band - 1]
    return MaskFlags.per_dataset in flags or MaskFlags.alpha in flags


def _source_window(ds: Any, shape: tuple[int, int], kw: dict[str, Any]) -> Any:
    """The part of ``ds`` a resample onto ``shape`` reads, with room for the kernel; None: nothing.

    A masked source is decoded in memory, and a large raster is resampled in many blocks: each
    reads its own part, never the whole file.
    """
    from rasterio.warp import transform
    from rasterio.windows import Window

    h, w = shape
    n = 21  # edge samples: a warp can bow an edge
    t = np.linspace(0.0, 1.0, n)
    cols = np.concatenate([t * w, t * w, np.zeros(n), np.full(n, w)])
    rows = np.concatenate([np.zeros(n), np.full(n, h), t * h, t * h])
    xs, ys = kw["dst_transform"] * (cols, rows)
    if kw["src_crs"] != kw["dst_crs"]:
        xs, ys = (np.asarray(v) for v in transform(kw["dst_crs"], kw["src_crs"], xs, ys))
    c, r = ~ds.transform * (np.asarray(xs), np.asarray(ys))
    if not (np.isfinite(c).all() and np.isfinite(r).all()):
        return Window(0, 0, ds.width, ds.height)
    # source pixels per target cell: the bilinear kernel widens with it
    pad = 4 + 2 * math.ceil(max(np.ptp(c) / w, np.ptp(r) / h, 1.0))
    c0, c1 = max(0, math.floor(c.min()) - pad), min(ds.width, math.ceil(c.max()) + pad)
    r0, r1 = max(0, math.floor(r.min()) - pad), min(ds.height, math.ceil(r.max()) + pad)
    return Window(c0, r0, c1 - c0, r1 - r0) if c1 > c0 and r1 > r0 else None


def reproject_heights(ds: Any, shape: tuple[int, int], band: int = 1, **kw: Any) -> np.ndarray:
    """``band`` resampled bilinearly onto ``shape`` (``dst_transform``, ``src_crs`` and ``dst_crs``
    in ``kw``), in metres, NaN where there is none."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.warp import reproject

    enc = encoding_of(ds, band)
    nodata = -3.0e38
    src_transform = ds.transform
    if _masked_apart(ds, band):
        window = _source_window(ds, shape, kw)
        if window is None:
            return np.full(shape, np.nan)
        z = read_heights(ds, window, band)
        source: Any = np.where(np.isfinite(z), z, nodata)
        src_transform = ds.window_transform(window)
        src_nodata: float | None = nodata
        enc = Encoding()
    else:
        source, src_nodata = rasterio.band(ds, band), ds.nodata
    # float32, as the heights were always resampled; scaled integers need the digits of float64
    out = np.full(shape, nodata, np.float32 if enc.identity else np.float64)
    reproject(
        source,
        out,
        src_transform=src_transform,
        src_nodata=src_nodata,
        dst_nodata=nodata,
        resampling=Resampling.bilinear,
        **kw,
    )
    gap = (out <= nodata * 0.5) | ~np.isfinite(out)
    h = np.array(enc.metres(out), np.float64)
    h[gap] = np.nan
    return h


def without_sentinel(h: np.ndarray, enc: Encoding) -> np.ndarray:
    """``h`` (metres) with an undeclared no-data height (under -9000 in the band's unit) as NaN."""
    with np.errstate(invalid="ignore"):
        h[h <= NO_HEIGHT * enc.unit_m] = np.nan
    return h
