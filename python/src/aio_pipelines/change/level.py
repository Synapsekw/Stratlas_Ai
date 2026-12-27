"""Do two dates agree in height over the ground that did not change?

``check_level`` looks at a height difference (later minus earlier) over all the ground both dates
cover. Three things are asked in turn:

1. Is there ground that did not change? Cells at zero are (``MIN_GROUND`` of all cells), whatever the
   rest does: earthworks can raise most of a site by one amount. Unless they are only where a
   tilted plane or a bent surface through more of the cells crosses zero (``refuted``): those are
   surveys that lean, or bend as they do without ground control.
2. Do most cells (``MIN_COMMON``) lie on one plane away from zero? Then the surveys sit at different
   heights (``offset``) or lean against each other (``lean``), and every volume would be wrong.
3. Otherwise the answer is ``unknown``: nothing is claimed.

The first question uses a tight tolerance taken from the survey noise: a loose one lets a tilted
plane swallow unchanged ground and a thin layer beside it.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np

#: The largest height difference allowed over unchanged ground (founder default, metres).
MAX_VERTICAL_M = 0.05
#: Cells within this of zero may be unchanged ground.
NEAR_M = 0.5
#: Cells within this of the whole difference's plane lie on it: surveys that lean are rough ones too.
ON_COMMON_M = 0.3
#: The share of the cells that must be unchanged ground.
MIN_GROUND = 0.05
#: Ground at zero is refuted by a surface that holds this share of it, and more cells besides.
CROSSES = 0.7
MORE = 1.25
#: The share of the cells a bent surface needs.
MIN_BENT = 0.5
#: The share of the cells a plane away from zero needs to be the surveys, not the earthworks.
MIN_COMMON = 0.40
#: Heights that vary by less than this along the plane are an offset, not a lean.
MIN_LEAN_M = 0.10
MIN_CELLS = 17
SAMPLE = 20_000
TRIES = 300


@dataclass(frozen=True)
class Level:
    """What the check found; heights in metres, later minus earlier, over the ground it judged."""

    state: Literal["level", "offset", "lean", "bent", "unknown"]
    #: The median height difference over that ground.
    offset_m: float | None = None
    #: Its lowest and highest along the plane or bend (5th and 95th percentile).
    low_m: float | None = None
    high_m: float | None = None
    slope_m_per_100m: float | None = None
    #: The share of the cells that ground is.
    share: float = 0.0


def _noise(dod: np.ndarray) -> float:
    """The survey noise of the difference: the spread between cells side by side."""
    d = np.diff(dod, axis=1)
    d = np.abs(d[np.isfinite(d)])
    return float(np.median(d)) * 1.4826 / np.sqrt(2) if len(d) else 0.0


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
    return None if plane is None else _refit(a, z, plane, [tol] * 8)


def _refit(a: np.ndarray, z: np.ndarray, p: np.ndarray, tols: list[float]) -> np.ndarray | None:
    for tol in tols:
        on = np.abs(z - a @ p) < tol
        if on.sum() < a.shape[1]:
            return None
        p = np.linalg.lstsq(a[on], z[on], rcond=None)[0]
    return p


def _bent(a: np.ndarray, z: np.ndarray, tol: float) -> tuple[np.ndarray, float] | None:
    """The quadratic surface most of ``z`` lies on, and the share of the cells that do."""
    x, y = a[:, 0], a[:, 1]
    q = np.column_stack([a, x * x, x * y, y * y])
    p = np.linalg.lstsq(q, z, rcond=None)[0]
    wide = max(tol, 3 * float(np.median(np.abs(z - q @ p))))
    p = _refit(q, z, p, [float(t) for t in np.geomspace(wide, tol, 12)])
    if p is None:
        return None
    s = q @ p
    return s, float((np.abs(z - s) < tol).mean())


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
    tight = float(np.clip(1.5 * _noise(dod), 0.04, 0.15))

    heights = np.linspace(-MAX_VERTICAL_M, MAX_VERTICAL_M, 11)
    at = [int((np.abs(z - h) < tight).sum()) for h in heights]
    h = float(heights[int(np.argmax(at))])
    ground = np.abs(z - h) < tight
    # more cells just beyond the limit: these are the edge of ground that sits higher or lower
    if abs(h) > 0.9 * MAX_VERTICAL_M and (np.abs(z - 1.8 * h) < tight).sum() > 1.1 * max(at):
        ground[:] = False

    # the surfaces that could cross zero there, each with the cells on it
    refuted: list[Level] = []
    near = np.abs(z) < NEAR_M
    bent = _bent(a, z, tight)
    for plane in (_plane(a, z, tight, rng), _plane(a[near], z[near], tight, rng), None):
        if plane is not None:
            along = a @ plane
        elif bent and bent[1] >= MIN_BENT:
            along = bent[0]
        else:
            continue
        on = np.abs(z - along) < tight
        if ground.any() and on[ground].mean() >= CROSSES and on.sum() >= MORE * ground.sum():
            found = _judge(along, z, on, plane)
            if found.state != "level":
                refuted.append(found)
    if ground.mean() >= MIN_GROUND and not refuted:
        return Level("level", float(np.median(z[ground])), 0.0, 0.0, 0.0, float(ground.mean()))

    # a plane that explains nearly as much as the bend says it more simply
    if refuted:
        best = max(refuted, key=lambda f: f.share * (0.9 if f.state == "bent" else 1.0))
        if best.state == "bent":
            return best
    plane = _plane(a, z, ON_COMMON_M, rng)
    if plane is not None:
        on = np.abs(z - a @ plane) < ON_COMMON_M
        if on.mean() >= MIN_COMMON:
            found = _judge(a @ plane, z, on, plane)
            if found.state != "level":
                return found
    return best if refuted else Level("unknown")


def _judge(along: np.ndarray, z: np.ndarray, on: np.ndarray, plane: np.ndarray | None) -> Level:
    """What the surface ``along`` says of the two dates, where the cells lie on it (never beyond)."""
    s = along[on]
    low, high = (float(v) for v in np.percentile(s, [5, 95]))
    slope = None if plane is None else float(np.hypot(plane[0], plane[1]))
    if float(np.median(np.abs(s))) <= MAX_VERTICAL_M:
        state = "level"
    elif high - low < MIN_LEAN_M:
        state = "offset"
    else:
        state = "bent" if plane is None else "lean"
    return Level(state, float(np.median(z[on])), low, high, slope, float(on.mean()))


def refusal(level: Level) -> str | None:
    """Why two dates cannot be compared in height; None when they can, or when it is not known.

    Under 300 characters: the Changes panel cuts the reason of an area's missing volumes there.
    """
    if level.state == "offset":
        off = level.offset_m or 0.0
        return (
            f"The later surface is {abs(off):.2f} m {'higher' if off > 0 else 'lower'} than the earlier one "
            f"over unchanged ground; the largest offset allowed is {MAX_VERTICAL_M:.2f} m. Check both "
            "surfaces use the same height datum. No cut or fill was calculated."
        )
    if level.state in ("lean", "bent"):
        how = "leans" if level.state == "lean" else "bends"
        slope = f", {level.slope_m_per_100m:.1f} m per 100 m" if level.state == "lean" else ""
        return (
            f"The later surface {how} against the earlier one ({level.low_m:+.2f} m to {level.high_m:+.2f} m "
            f"across the site{slope}), so no cut or fill was calculated: it would be wrong. Process both "
            "surveys again with ground control points in the same height datum."
        )
    return None
