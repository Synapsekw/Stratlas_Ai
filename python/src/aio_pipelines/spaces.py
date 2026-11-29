"""The spaces of a project: the frame (crs and origin) a layer's files are written in.

Mirrors ``spacesOf``, ``spaceOfLayer``, ``layerFrame``, ``isLocalFrame`` and ``uniqueSpaceName`` in
packages/schema/src/spaces.ts (data-conventions section 40). A layer that names a listed space (a
confined-space drone's local space, for one) is read against that space's origin; every other
layer against the project's. ``main`` is always the project's own frame.
"""

from __future__ import annotations

from typing import Any

from .runtime import JobError

DEFAULT_SPACE_ID = "main"
#: The longest name a space may have (``SPACE_NAME_MAX`` in the schema).
SPACE_NAME_MAX = 200


def space_of_layer(layer: dict[str, Any], manifest: dict[str, Any] | None = None) -> str:
    """The space a layer is in (``main`` when it names none). Read against the project
    (``manifest``), a layer that names a space the project no longer lists is in ``main`` too,
    outside the spaces, as its frame is the project's (``spaceOfLayer(l, m)`` in the schema). A
    saved measurement is read the same way (``{"space": ...}``)."""
    sid = str(layer.get("space") or DEFAULT_SPACE_ID)
    if manifest is None or sid == DEFAULT_SPACE_ID:
        return sid
    return sid if _listed_space(manifest, sid) is not None else DEFAULT_SPACE_ID


def _listed_space(manifest: dict[str, Any], sid: str) -> dict[str, Any] | None:
    """The listed space ``sid``; None for ``main`` (the project's own frame, whatever the project
    lists under that id) and for a space the project does not list."""
    if sid == DEFAULT_SPACE_ID:
        return None
    listed = [s for s in manifest.get("spaces") or [] if isinstance(s, dict)]
    return next((s for s in listed if s.get("id") == sid), None)


def layer_frame(manifest: dict[str, Any], layer: dict[str, Any]) -> dict[str, Any]:
    """``{"crs", "origin"}`` of the layer's space, else the project's (a space it does not list)."""
    s = _listed_space(manifest, space_of_layer(layer))
    src = s if s is not None else manifest
    return {"crs": src.get("crs"), "origin": [float(v) for v in (src.get("origin") or [0, 0, 0])]}


def layer_frame_origin(manifest: dict[str, Any], layer: dict[str, Any]) -> list[float]:
    """The origin a layer's local coordinates are read against: its space's, else the project's."""
    return layer_frame(manifest, layer)["origin"]


def is_local_crs(crs: Any) -> bool:
    """Whether a crs is a local metric frame with no map coordinates (``isLocalCrs``)."""
    return isinstance(crs, dict) and "local" in crs


def is_local_frame(manifest: dict[str, Any], layer: dict[str, Any]) -> bool:
    """The one test for a local frame (``isLocalFrame``, 29 Nov 2026): whether the frame this
    layer's files are written in is local, so it has no map, no latitude and longitude and no
    result in a map grid. It reads the layer's own frame and never compares it with the project's,
    so a project whose own frame is local (one made by dropping an export) answers the same as one
    that holds local spaces."""
    return is_local_crs(layer_frame(manifest, layer)["crs"])


def is_local_space(manifest: dict[str, Any], sid: str) -> bool:
    """Whether a space of the project has a local frame (``isLocalSpace``); False when the project
    has no such space. ``main`` is the project's own frame."""
    if sid == DEFAULT_SPACE_ID:
        return is_local_crs(manifest.get("crs"))
    s = _listed_space(manifest, sid)
    return s is not None and is_local_crs(s.get("crs"))


def space_name(manifest: dict[str, Any], sid: str) -> str:
    """The name a person reads for the frame of a space: the listed space's, else the project's
    (``main``, and a space the project does not list, whose frame is the project's); the id when
    that has no name."""
    s = _listed_space(manifest, sid)
    name = (s if s is not None else manifest).get("name")
    return name.strip() if isinstance(name, str) and name.strip() else sid


def space_names(manifest: dict[str, Any]) -> list[str]:
    """The names a new space must differ from (``takenSpaceNames`` in packages/schema/src/spaces.ts,
    the one rule of the picker, the spaces the app makes ahead and this pipeline): those of the
    listed spaces, in order, whatever each holds. ``main`` is not one of them, and neither is the
    project's own name: the window shows ``main`` as "Outside the spaces", so a space may be named
    as its project. The shared cases are in
    packages/project/src/builder/flyability/__fixtures__/space-names.json."""
    listed = [
        s for s in manifest.get("spaces") or [] if isinstance(s, dict) and s.get("id") != DEFAULT_SPACE_ID
    ]
    return [s["name"] for s in listed if isinstance(s.get("name"), str)]


def _same_name(a: str, b: str) -> bool:
    return a.strip().lower() == b.strip().lower()


def unique_space_name(name: str, taken: list[str], folder: str | None = None) -> str:
    """A name for a new space that no space in ``taken`` has, by the rule of ``uniqueSpaceName``:
    a name that is taken gets the export folder's name in brackets when that tells it apart, then
    a number from 2 (``Tank 1``, ``Tank 1 (export-b)``, ``Tank 1 (2)``). Names are compared
    without case and outer blanks, so the name the picker showed is the name the space gets."""
    base = name.strip() or "Space"

    def free(n: str) -> bool:
        return not any(_same_name(t, n) for t in taken)

    def fit(suffix: str) -> str:
        return f"{base[: SPACE_NAME_MAX - len(suffix)].rstrip()}{suffix}"

    if free(base):
        return base[:SPACE_NAME_MAX]
    source = (folder or "").strip()
    if source and not _same_name(source, base):
        named = fit(f" ({source[:80]})")
        if free(named):
            return named
    n = 2
    while True:
        numbered = fit(f" ({n})")
        if free(numbered):
            return numbered
        n += 1


def in_project_frame(manifest: dict[str, Any], layer: dict[str, Any], origin: bool = True) -> bool:
    """Whether a layer is read in the project's own frame: its crs, and (unless ``origin`` is
    False) its origin too. True also in a project whose own frame is local: ask
    :func:`is_local_frame` whether the frame has map coordinates at all."""
    f = layer_frame(manifest, layer)
    if f["crs"] != manifest.get("crs"):
        return False
    return not origin or f["origin"] == [float(v) for v in (manifest.get("origin") or [0, 0, 0])]


def require_project_frame(
    manifest: dict[str, Any], layers: list[dict[str, Any]], outcome: str, origin: bool = True
) -> None:
    """Refuse a layer whose space has coordinates of its own, for a job whose results are in the
    project's map frame. ``outcome`` finishes the sentence ("so it cannot be exported in one").
    A layer in a local frame is refused in every project, also in one whose own frame is local
    (made by dropping an export): such a job would read local metres as map coordinates."""
    for x in layers:
        if is_local_frame(manifest, x) or not in_project_frame(manifest, x, origin):
            raise JobError(
                f'"{x.get("name") or x.get("id")}" is in a space with its own local coordinates, '
                f"not the project's, {outcome}."
            )


def one_frame(manifest: dict[str, Any], layers: list[dict[str, Any]], what: str) -> None:
    """Refuse layers that sit in different spaces, so a job never mixes two frames."""
    frames = {space_of_layer(x) if _listed_space(manifest, space_of_layer(x)) else "" for x in layers}
    if len(frames) > 1:
        names = ", ".join(f'"{x.get("name") or x.get("id")}"' for x in layers)
        raise JobError(
            f"Cannot {what}: {names} are in different spaces, each with its own coordinates. "
            "Pick layers of one space."
        )
