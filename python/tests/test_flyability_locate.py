"""Location decisions on actual synthetic Inspector records and LAS data."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np

import flyability_synth as fs
from aio_pipelines.flyability.export import read_export
from aio_pipelines.flyability.pipeline import FlyabilityImport


def test_distant_surface_is_only_a_candidate_without_a_nearer_sensor_reading(tmp_path: Path) -> None:
    syn = fs.make_export(tmp_path / "export")
    insp = read_export(syn.root).inspections[0]
    assert insp.merged_cloud is not None
    # The last snapshot faces +X. Put a well sampled wall behind the synthetic room's opening.
    sid = syn.snapshot_ids[-1]
    camera = np.array(syn.camera_position[sid])
    y, z = np.meshgrid(np.linspace(-0.1, 0.1, 11), np.linspace(-0.1, 0.1, 11))
    wall = camera + np.column_stack([np.full(y.size, 42.0), y.ravel(), z.ravel()])
    fs._write_las(insp.merged_cloud, wall)
    space = {"id": "room", "inspection": insp.id, "flights": syn.flight_ids}
    cloud = {"space": "room", "flight": None, "src": str(insp.merged_cloud), "layer": "merged"}
    outputs = {"read": {"spaces": [space]}, "clouds": {"clouds": [cloud]}}
    ctx = SimpleNamespace(outputs=outputs.__getitem__, check=lambda: None, log=lambda _: None)
    steps = FlyabilityImport().plan({"src": str(syn.root), "severityModel": {"id": "model"}})
    locate = next(step for step in steps if step.name == "locate")
    located = locate.run(ctx)["spaces"][insp.id]
    assert located["hit_m"][sid] is not None
    assert abs(located["hit_m"][sid] - 42.0) < 0.002
    assert located["hit_layer"][sid] == "merged"
    assert np.allclose(located["scene_point"][sid], [camera[0] + 42, camera[2], -camera[1]], atol=0.002)

    path = syn.root / "snapshots" / sid / "snapshot.json"
    record = json.loads(path.read_text("utf-8"))
    record["wall_distance"] = 2.0
    path.write_text(json.dumps(record), "utf-8")
    located = locate.run(ctx)["spaces"][insp.id]
    assert located["hit_m"][sid] is None
    assert located["scene_point"][sid] is None
