"""Do two dates agree in height over the ground that did not change?

``check_level`` looks at a height difference (later minus earlier) and finds the ground both dates
share, as the plane most cells lie on. A difference that follows a plane away from zero is not
earthworks: the surveys sit at different heights (``offset``) or lean against each other (``lean``),
and every volume between them would be wrong.

Ground near zero is asked first, because earthworks can raise most of a site by one amount: when
``MIN_GROUND`` of the cells lie on one plane near zero, that plane is the unchanged ground, whatever
the rest does. Only without it is the plane of the whole difference taken, and then it must hold
``MIN_COMMON`` of the cells. With neither, the answer is ``unknown``: nothing is claimed.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np

#: The largest height difference allowed over unchanged ground (founder default, metres).
MAX_VERTICAL_M = 0.05
#: Cells within this of zero may be unchanged ground.
NEAR_M = 0.5
#: Cells within this of a plane near zero lie on it.
ON_GROUND_M = 0.15
#: Cells within this of the whole difference's plane lie on it: surveys that lean are rough ones too.
ON_COMMON_M = 0.3
#: The share of the cells a plane near zero needs to be the unchanged ground.
MIN_GROUND = 0.10
#: The share of the cells a plane away from zero needs to be the surveys, not the earthworks.
MIN_COMMON = 0.40
#: Heights that vary by less than this along the plane are an offset, not a lean.
MIN_LEAN_M = 0.10
MIN_CELLS = 17
SAMPLE = 20_000
TRIES = 500


@dataclass(frozen=True)
class Level:
    """What the check found; heights in metres, later minus earlier, over the unchanged ground."""

    state: Literal["level", "offset", "lean", "unknown"]
    #: The median height difference over the unchanged ground.
    offset_m: float | None = None
    #: Its lowest and highest along the plane (5th and 95th percentile).
    low_m: float | None = None
    high_m: float | None = None
    slope_m_per_100m: float | None = None
    #: The share of the cells that lie on the plane.
    share: float = 0.0


def _plane(a: np.ndarray, z: np.ndarray, tol: float, rng: np.random.Generator) -> np.ndarray | None:
    """The plane most of ``z`` lies on (RANSAC, then least squares on its cells)."""
    if len(z) < MIN_CELLS:
        return None
    best, plane = 0, None
    for _ in range(TRIES):
        s = rng.integers(0, len(z), 3)
        try:
            p = np.linalg.solve(a[s], z[s])
        except np.linalg.LinAlgError:
            continue
        n = int((np.abs(z - a @ p) < tol).sum())
        if n > best:
            best, plane = n, p
    if plane is None:
        return None
    for _ in range(8):
        on = np.abs(z - a @ plane) < tol
        if on.sum() < 3:
            return None
        plane = np.linalg.lstsq(a[on], z[on], rcond=None)[0]
    return plane


def check_level(dod: np.ndarray, cell: float) -> Level:
    """Compare the heights of two dates from their difference ``dod`` (NaN: no data) on square cells."""
    r, c = np.nonzero(np.isfinite(dod))
    if len(r) < MIN_CELLS:
        return Level("unknown")
    rng = np.random.default_rng(0)  # the same surfaces always give the same answer
    if len(r) > SAMPLE:
        pick = rng.choice(len(r), SAMPLE, replace=False)
        r, c = r[pick], c[pick]
    z = dod[r, c].astype(np.float64)
    # hundreds of metres from the middle, so the slope comes out per 100 m
    a = np.stack([(c - c.mean()) * cell / 100, (r - r.mean()) * cell / 100, np.ones(len(r))], axis=1)

    near = np.abs(z) < NEAR_M
    ground = _judge(a, z, near, MIN_GROUND, ON_GROUND_M, rng)
    if ground and ground.state == "level":
        return ground
    # near zero but not level may be one strip of a wider lean: the whole difference tells it all
    return _judge(a, z, np.ones(len(z), bool), MIN_COMMON, ON_COMMON_M, rng) or ground or Level("unknown")


def _judge(
    a: np.ndarray, z: np.ndarray, cells: np.ndarray, least: float, tol: float, rng: np.random.Generator
) -> Level | None:
    """The plane most of ``cells`` lie on, judged; None when it holds less than ``least`` of all cells."""
    plane = _plane(a[cells], z[cells], tol, rng)
    if plane is None:
        return None
    on = cells & (np.abs(z - a @ plane) < tol)
    share = float(on.mean())
    if share < least:
        return None
    # judged where the ground is, never where the plane is only extended
    along = (a @ plane)[on]
    low, high = (float(v) for v in np.percentile(along, [5, 95]))
    slope = float(np.hypot(plane[0], plane[1]))
    if float(np.median(np.abs(along))) <= MAX_VERTICAL_M:
        state = "level"
    else:
        state = "lean" if high - low >= MIN_LEAN_M else "offset"
    return Level(state, float(np.median(z[on])), low, high, slope, share)


def refusal(level: Level) -> str | None:
    """Why two dates cannot be compared in height; None when they can, or when it is not known."""
    if level.state == "offset":
        off = level.offset_m or 0.0
        return (
            f"The later surface is {abs(off):.2f} m {'higher' if off > 0 else 'lower'} than the earlier one "
            f"over unchanged ground; the largest offset allowed is {MAX_VERTICAL_M:.2f} m. Check both "
            "surfaces use the same height datum. No cut or fill was calculated."
        )
    if level.state == "lean":
        return (
            "The later surface leans against the earlier one: over ground that looks unchanged the height "
            f"difference goes from {level.low_m:+.2f} m to {level.high_m:+.2f} m across the site "
            f"({level.slope_m_per_100m:.1f} m per 100 m). Volumes between them would be wrong. Process both "
            "surveys with ground control points or corrected camera positions in the same height datum, then "
            "import them again. No cut or fill was calculated."
        )
    return None
