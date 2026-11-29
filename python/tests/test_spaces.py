"""spaces: the frame (crs and origin) a layer's files are written in, mirroring ``layerFrame`` in
packages/schema/src/spaces.ts."""

from __future__ import annotations

import pytest

from aio_pipelines.runtime import JobError
from aio_pipelines.spaces import (
    in_project_frame,
    is_local_crs,
    is_local_frame,
    is_local_space,
    layer_frame,
    layer_frame_origin,
    one_frame,
    require_project_frame,
    space_name,
    space_of_layer,
    unique_space_name,
)

GRID = {"epsg": 32650}
LOCAL = {"local": "flyability"}


def manifest(layers, spaces=None):
    m = {"crs": GRID, "origin": [500000.0, 2700000.0, 50.0], "layers": layers}
    if spaces is not None:
        m["spaces"] = spaces
    return m


TANK = {"id": "tank", "name": "Tank", "crs": LOCAL, "origin": [1.0, 2.0, 3.0]}


def test_a_layer_without_a_space_is_read_against_the_project_origin():
    layer = {"id": "a"}
    m = manifest([layer], [TANK])
    assert layer_frame_origin(m, layer) == [500000.0, 2700000.0, 50.0]
    assert layer_frame(m, layer)["crs"] == GRID


def test_a_layer_in_a_listed_space_is_read_against_the_space_origin():
    layer = {"id": "a", "space": "tank"}
    m = manifest([{"id": "b"}, layer], [TANK])
    assert layer_frame_origin(m, layer) == [1.0, 2.0, 3.0]
    assert layer_frame(m, layer)["crs"] == LOCAL


def test_a_layer_of_a_space_the_project_does_not_list_falls_back_to_the_project():
    layer = {"id": "a", "space": "gone"}
    m = manifest([layer], [TANK])
    assert layer_frame_origin(m, layer) == [500000.0, 2700000.0, 50.0]


def test_a_layer_of_a_space_the_project_does_not_list_is_outside_the_spaces():
    # as spaceOfLayer(l, m) in packages/schema/src/spaces.ts: read against the project it is in main
    m = manifest([], [TANK])
    assert space_of_layer({"id": "a", "space": "gone"}, m) == "main"
    assert space_of_layer({"id": "a", "space": "tank"}, m) == "tank"
    assert space_of_layer({"id": "a"}, m) == "main"
    # alone it says what it names
    assert space_of_layer({"id": "a", "space": "gone"}) == "gone"


def test_a_project_without_an_origin_reads_against_zero():
    layer = {"id": "a"}
    assert layer_frame_origin({"layers": [layer]}, layer) == [0.0, 0.0, 0.0]


def test_main_is_the_project_frame_even_when_a_space_is_listed_under_that_id():
    # spacesOf (29 Nov 2026) never reads a listed space called main: main is the project's frame
    listed_main = {"id": "main", "name": "Main", "crs": LOCAL, "origin": [9.0, 9.0, 9.0]}
    a = {"id": "a", "space": "main"}
    assert layer_frame_origin(manifest([a, {"id": "b"}], [listed_main]), a) == [500000.0, 2700000.0, 50.0]
    assert layer_frame_origin(manifest([a], [listed_main]), a) == [500000.0, 2700000.0, 50.0]
    assert not is_local_frame(manifest([a], [listed_main]), a)


def test_layers_of_one_frame_pass_and_of_two_frames_are_refused():
    a, b, c = (
        {"id": "a", "name": "Site"},
        {"id": "b", "name": "Later"},
        {"id": "c", "name": "Inside", "space": "tank"},
    )
    m = manifest([a, b, c], [TANK])
    one_frame(m, [a, b], "compare them")
    with pytest.raises(JobError, match="different spaces"):
        one_frame(m, [a, c], "compare them")


def test_a_project_frame_job_takes_a_space_of_the_project_crs_only_when_asked():
    a = {"id": "a", "name": "Site"}
    same_crs = {"id": "b", "name": "Shifted", "space": "near"}
    local = {"id": "c", "name": "Inside", "space": "tank"}
    near = {"id": "near", "name": "Near", "crs": GRID, "origin": [500100.0, 2700000.0, 50.0]}
    m = manifest([a, same_crs, local], [TANK, near])
    assert in_project_frame(m, a)
    assert not in_project_frame(m, same_crs) and in_project_frame(m, same_crs, origin=False)
    assert not in_project_frame(m, local, origin=False)
    require_project_frame(m, [a, same_crs], "so no", origin=False)
    with pytest.raises(JobError, match='"Inside" is in a space with its own local coordinates'):
        require_project_frame(m, [a, local], "so it cannot be exported", origin=False)


# ------------------------------------------------------------------- the one test for a local frame


def local_project(layers, spaces=None):
    """A project made by dropping an export: its own frame is local too."""
    m = {"name": "Dropped", "crs": LOCAL, "origin": [0.0, 0.0, 0.0], "layers": layers}
    if spaces is not None:
        m["spaces"] = spaces
    return m


def test_a_local_frame_is_local_in_a_grid_project_and_in_a_local_project():
    assert is_local_crs(LOCAL) and not is_local_crs(GRID) and not is_local_crs(None)
    inside = {"id": "c", "name": "Inside", "space": "tank"}
    site = {"id": "a", "name": "Site"}
    grid = manifest([site, inside], [TANK])
    assert is_local_frame(grid, inside) and not is_local_frame(grid, site)
    assert is_local_space(grid, "tank") and not is_local_space(grid, "main")
    assert not is_local_space(grid, "gone")
    dropped = local_project([inside, site], [TANK])
    # the layer's own frame is read, never a comparison with the project's
    assert is_local_frame(dropped, inside) and is_local_frame(dropped, site)
    assert is_local_space(dropped, "tank") and is_local_space(dropped, "main")
    assert space_name(grid, "tank") == "Tank" and space_name(dropped, "main") == "Dropped"
    assert space_name(grid, "gone") == "gone"


def test_a_cloud_of_a_local_project_is_refused_as_a_survey_surface():
    cloud = {"id": "c", "name": "Merged cloud", "space": "tank"}
    loose = {"id": "d", "name": "Loose cloud"}
    dropped = local_project([cloud, loose], [TANK])
    # the layer's frame equals the project's, which is local too: that comparison let it through
    assert in_project_frame(dropped, loose)
    for layer in (cloud, loose):
        with pytest.raises(JobError, match="is in a space with its own local coordinates"):
            require_project_frame(dropped, [layer], "so it cannot be made a survey surface", origin=False)
        with pytest.raises(JobError, match="is in a space with its own local coordinates"):
            require_project_frame(dropped, [layer], "so it cannot be compared yet")
    # the same words in a project with map coordinates
    with pytest.raises(JobError, match='"Merged cloud" is in a space with its own local coordinates'):
        require_project_frame(manifest([cloud], [TANK]), [cloud], "so no", origin=False)


# --------------------------------------------------------------------------- unique space names


def test_a_space_name_the_project_already_has_is_made_distinct():
    # the cases of uniqueSpaceName in packages/schema/src/spaces.test.ts, one for one
    assert unique_space_name("Tank 1", []) == "Tank 1"
    assert unique_space_name("Tank 1", ["Tank 2"]) == "Tank 1"
    assert unique_space_name("Tank 1", ["Tank 1"], "export-b") == "Tank 1 (export-b)"
    assert unique_space_name("Tank 1", ["Tank 1", "Tank 1 (export-b)"], "export-b") == "Tank 1 (2)"
    assert unique_space_name("Tank 1", ["Tank 1", "Tank 1 (2)"]) == "Tank 1 (3)"
    assert unique_space_name(" tank 1 ", ["Tank 1"]) == "tank 1 (2)"
    assert unique_space_name("Tank 1", ["Tank 1"], "Tank 1") == "Tank 1 (2)"
    assert unique_space_name("Tank 1", ["Tank 1"], "  ") == "Tank 1 (2)"
    long = "x" * 200
    made = unique_space_name(long, [long])
    assert len(made) <= 200 and made.endswith(" (2)")
    assert unique_space_name("", ["Space"]) == "Space (2)"
    # a long folder name is cut to 80 characters, and a free long name to 200
    assert unique_space_name("Tank", ["Tank"], "f" * 100) == f"Tank ({'f' * 80})"
    assert unique_space_name("y" * 300, []) == "y" * 200
