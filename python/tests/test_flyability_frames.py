"""Frames, camera model and ray cast for Flyability imports."""

from __future__ import annotations

import math
import time

import numpy as np
from scipy.spatial.transform import Rotation

from aio_pipelines.flyability import frames

IDENT = np.array([0.0, 0.0, 0.0, 1.0])


def test_apply_matches_row_major() -> None:
    m = np.eye(4)
    m[:3, :3] = Rotation.from_euler("z", 90, degrees=True).as_matrix()
    m[:3, 3] = (1, 2, 3)
    out = frames.apply(m, np.array([[1.0, 0.0, 0.0]]))
    assert np.allclose(out, [[1, 3, 3]], atol=1e-9)


def test_apply_none_returns_input() -> None:
    pts = np.ones((2, 3))
    assert frames.apply(None, pts) is pts


def test_apply_pose_turns_position_and_orientation() -> None:
    m = np.eye(4)
    m[:3, :3] = Rotation.from_euler("z", 90, degrees=True).as_matrix()
    m[:3, 3] = (1, 2, 3)
    pos, q = frames.apply_pose(m, np.array([1.0, 0.0, 0.0]), IDENT)
    assert np.allclose(pos, [1, 3, 3], atol=1e-9)
    assert np.allclose(frames.view_axis(q), [0, 1, 0], atol=1e-9)


def test_view_axis_is_plus_x() -> None:
    assert np.allclose(frames.view_axis(IDENT), [1, 0, 0])


def test_camera_from_body_matches_snapshot() -> None:
    pos, q = frames.camera_from_body(np.zeros(3), IDENT, -24.0)
    assert np.allclose(pos, frames.LEVER_ARM)
    assert abs(frames.view_axis(q)[2] - (-math.sin(math.radians(24)))) < 1e-6


def test_three_camera_q_looks_east() -> None:
    r = Rotation.from_quat(frames.three_camera_q(IDENT))
    assert np.allclose(r.apply([0, 0, -1]), [1, 0, 0], atol=1e-9)
    assert np.allclose(r.apply([0, 1, 0]), [0, 1, 0], atol=1e-9)


def test_to_scene() -> None:
    assert np.allclose(frames.to_scene(np.array([1.0, 2.0, 3.0])), [1, 3, -2])


def test_cast_hits_wall() -> None:
    ys, zs = np.meshgrid(np.linspace(-2, 2, 200), np.linspace(-2, 2, 200))
    wall = np.column_stack([np.full(ys.size, 5.0), ys.ravel(), zs.ravel()])
    o = np.zeros((2, 3))
    d = np.array([[1.0, 0, 0], [-1.0, 0, 0]])
    hits = frames.cast(wall, o, d)
    assert abs(hits[0] - 5.0) <= 0.03
    assert math.isnan(hits[1])


def test_deep_shaft_reaches_the_floor_without_moving_nearer_hits() -> None:
    # The floor surrounds the centre ray. Camera coordinates are in a translated, Z-up frame.
    floor = _plane(46.0, half=0.2, n=21)[:, [1, 2, 0]]
    floor[:, 2] *= -1
    camera = np.array([[3.0, -2.0, 8.0]])
    down = np.array([[0.0, 0.0, -2.0]])
    hits = frames.cast(camera + floor, camera, down)
    assert abs(hits[0] - 46.0) < 0.001
    assert frames.location_check(hits[0], None) == "unchecked"
    assert math.isnan(frames.cast(camera + floor, camera, down, max_m=40.0)[0])
    ledge = floor + np.array([0.0, 0.0, 42.0])
    assert abs(frames.cast(camera + np.vstack([floor, ledge]), camera, down)[0] - 4.0) < 0.001


def test_distant_cast_rejects_sparse_one_sided_and_grazing_returns() -> None:
    o, d = np.zeros((1, 3)), np.array([[1.0, 0.0, 0.0]])
    wall = _plane(45.0, half=0.2, n=21)
    centre = np.array([[45.0, 0.0, 0.0]])
    line = np.linspace(33.0, 37.0, 201)
    grazing = np.column_stack([line, 0.02 * np.sin(line * 20), 0.02 * np.cos(line * 20)])
    for cloud in (
        np.repeat([[35.0, 0.0, 0.0]], 20, axis=0),
        np.vstack([centre, wall[wall[:, 1] > 0.0]]),
        wall[np.linalg.norm(wall[:, 1:], axis=1) > 0.1],
        wall[np.linalg.norm(wall[:, 1:], axis=1) > 0.025],
        np.vstack([[[35.0, 0.0, 0.0]], grazing]),
        np.vstack([[[35.0, 0.0, 0.0]], wall]),
    ):
        # Extending the old, ever-widening search radius picked a point in each of these.
        assert math.isnan(frames.cast(cloud, o, d, max_m=60.0)[0])


def test_location_check() -> None:
    assert frames.location_check(5.0, 5.2) == "agrees"
    assert frames.location_check(math.nan, 3.0) == "no-hit"
    assert frames.location_check(5.0, None) == "unchecked"


def _plane(x: float, half: float = 3.0, n: int = 240) -> np.ndarray:
    ys, zs = np.meshgrid(np.linspace(-half, half, n), np.linspace(-half, half, n))
    return np.column_stack([np.full(ys.size, x), ys.ravel(), zs.ravel()])


def _tof(points: np.ndarray, half_angle_deg: float = 13.5, max_m: float = 4.0) -> float:
    """A cone distance sensor on the camera axis (+x from the origin): the nearest point in its cone."""
    r = np.linalg.norm(points, axis=1)
    ang = np.degrees(np.arccos(np.clip(points[:, 0] / np.maximum(r, 1e-9), -1, 1)))
    r = r[(ang <= half_angle_deg) & (r <= max_m)]
    return float(r.min()) if r.size else math.nan


def test_a_reading_off_a_pipe_in_front_of_the_wall_is_not_called_wrong() -> None:
    # a wall 5 m ahead and a thin pipe 2 m ahead, 0.4 m beside the picture's centre (inside the
    # sensor's cone, off the centre ray): the drone reads the pipe, the cast meets the wall
    theta = np.linspace(0, 2 * np.pi, 24, endpoint=False)
    zs = np.linspace(-2, 2, 200)
    pipe = np.array([[2.0 + 0.03 * np.cos(t), 0.4 + 0.03 * np.sin(t), z] for t in theta for z in zs])
    cloud = np.vstack([_plane(5.0), pipe])
    hit = frames.cast(cloud, np.zeros((1, 3)), np.array([[1.0, 0, 0]]))[0]
    reading = _tof(cloud)
    assert abs(hit - 5.0) <= 0.05 and abs(reading - 2.0) <= 0.05
    assert frames.location_check(hit - frames.WALL_DISTANCE_BEHIND_CAMERA_M, reading) == "unchecked"


def test_a_reading_from_beside_the_picture_centre_is_not_called_wrong() -> None:
    # a wall seen at a slant: the near edge of the sensor's cone meets it well before the centre ray
    ys, zs = np.meshgrid(np.linspace(-3, 3, 300), np.linspace(-2, 2, 200))
    xs = 3.0 + 1.5 * ys  # the wall turns away from the camera
    cloud = np.column_stack([xs.ravel(), ys.ravel(), zs.ravel()])
    cloud = cloud[cloud[:, 0] > 0.2]
    hit = frames.cast(cloud, np.zeros((1, 3)), np.array([[1.0, 0, 0]]))[0]
    reading = _tof(cloud)
    assert hit - reading > max(0.3, 0.25 * reading)  # the old rule called this "does not match"
    assert frames.location_check(hit, reading) == "unchecked"


def test_a_reading_beyond_the_sensors_range_is_not_called_wrong() -> None:
    # the wall lies 6 m ahead, past the sensor's 4 m: its reading is a short, wrapped value
    hit = frames.cast(_plane(6.0), np.zeros((1, 3)), np.array([[1.0, 0, 0]]))[0]
    assert frames.location_check(hit, 1.6) == "unchecked"


def test_a_cloud_nearer_than_the_reading_on_the_centre_ray_is_called_wrong() -> None:
    # the drone read 3 m, yet the cloud has a surface 1 m ahead on the picture's centre: the sensor
    # would have read it, so the recorded place does not fit the cloud
    hit = frames.cast(_plane(1.0), np.zeros((1, 3)), np.array([[1.0, 0, 0]]))[0]
    assert frames.location_check(hit, 3.0) == "disagrees"
    assert frames.location_check(5.0, 2.0) == "unchecked"


def test_location_check_allows_for_the_reading_origin_behind_the_camera() -> None:
    off = frames.WALL_DISTANCE_BEHIND_CAMERA_M
    # a wall 1.0 m from the reading origin is cast 1.0 - off from the camera
    assert frames.location_check(1.0 - off, 1.0) == "agrees"
    # tolerance max(0.3, 0.25 * wall) is unchanged, measured from the shifted distance
    assert frames.location_check(1.0 - off + 0.29, 1.0) == "agrees"
    # a cloud farther than the reading is not grounds (see the cone and range tests below)
    assert frames.location_check(1.0 - off + 0.31, 1.0) == "unchecked"
    assert frames.location_check(1.0 - off - 0.31, 1.0) == "disagrees"
    assert frames.location_check(10.0 - off - 2.4, 10.0) == "agrees"
    assert frames.location_check(10.0 - off - 2.6, 10.0) == "disagrees"


def test_cast_near_hit_is_exact_not_an_upper_bound() -> None:
    ys, zs = np.meshgrid(np.linspace(-1, 1, 200), np.linspace(-1, 1, 200))
    for dist in (0.08, 0.11):
        wall = np.column_stack([np.full(ys.size, dist), ys.ravel(), zs.ravel()])
        hit = frames.cast(wall, np.zeros((1, 3)), np.array([[1.0, 0, 0]]))[0]
        assert abs(hit - dist) <= 0.02


def test_cast_beyond_the_first_step_unchanged() -> None:
    ys, zs = np.meshgrid(np.linspace(-1, 1, 200), np.linspace(-1, 1, 200))
    wall = np.column_stack([np.full(ys.size, 0.12), ys.ravel(), zs.ravel()])
    hit = frames.cast(wall, np.zeros((1, 3)), np.array([[1.0, 0, 0]]))[0]
    assert abs(hit - 0.12) <= 0.03


def test_cast_budget_200k_points_100_rays() -> None:
    rng = np.random.default_rng(1)
    pts = rng.uniform(-20, 20, (200_000, 3))
    d = rng.normal(size=(100, 3))
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    t0 = time.perf_counter()
    hits = frames.cast(pts, np.zeros((100, 3)), d)
    elapsed = time.perf_counter() - t0
    assert hits.shape == (100,)
    assert elapsed < 20


def test_grid_subsample_collapses_cells() -> None:
    pts = np.array([[0.001, 0.001, 0.001], [0.004, 0.006, 0.002], [0.5, 0.5, 0.5], [-0.3, 0, 1]])
    out = frames._grid_subsample(pts)
    assert len(out) == 3
    assert np.allclose(out[0], pts[0])


def test_cast_with_subsampling_matches(monkeypatch) -> None:
    ys, zs = np.meshgrid(np.linspace(-2, 2, 200), np.linspace(-2, 2, 200))
    wall = np.column_stack([np.full(ys.size, 5.0), ys.ravel(), zs.ravel()])
    wall = np.vstack([wall, wall + 0.002])
    o = np.zeros((1, 3))
    d = np.array([[1.0, 0, 0]])
    before = frames.cast(wall, o, d)
    monkeypatch.setattr(frames, "_GRID_ABOVE", 10)
    after = frames.cast(wall, o, d)
    assert abs(after[0] - before[0]) <= 0.01
    assert abs(after[0] - 5.0) <= 0.03


def test_grid_subsample_2m_points_is_fast() -> None:
    pts = np.random.default_rng(2).uniform(0, 50, (2_000_000, 3))
    t0 = time.perf_counter()
    frames._grid_subsample(pts)
    assert time.perf_counter() - t0 < 5
