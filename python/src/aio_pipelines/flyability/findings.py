"""Findings from Flyability Inspector points of interest, and the merge that keeps user edits.

One finding per POI. The severity is the worst of its snapshots, the category comes from the tags,
and every snapshot becomes photo sightings. The cloud sighting is the worst snapshot's scene point
(a snapshot whose camera pose is not valid is never placed). `merge_issues` follows the TypeScript
`mergeImportedIssues` with `keepMissing` (packages/project/src/import/keep.ts).
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal

from PIL import Image

from aio_pipelines.flyability.export import Poi, Snapshot
from aio_pipelines.flyability.frames import location_check
from aio_pipelines.flyability.ids import cap_id
from aio_pipelines.flyability.video import finding_second

SEVERITY = {"Low": 1, "Medium": 2, "High": 3, "Critical": 4}

AUTHOR = "Flyability Inspector"
DEFAULT_CLASS = "finding"
_PALETTE = ["#e5484d", "#f5a524", "#3e8fd0", "#46a758", "#8e4ec6", "#12a594", "#d6409f", "#978365"]


@dataclass
class FindingContext:
    """What `build_issue` needs from the import job.

    `hit_layer` is the cloud layer each snapshot's pin sits on (its flight's cloud, or the merged
    cloud), `hit_m` the cast distance (m) from each snapshot's camera to the cloud (nan = no hit)
    and `scene_point` the scene-frame point to pin (None = none). `existing_codes` maps issue id to
    issue code for every code in use; `build_issue` adds the codes it hands out. `flight_datetime`
    is the flight's phase start in UTC seconds and `phase_start_us` its `phase_start_us`
    (microseconds), both by flight id; both are needed for a capture time. `class_of` is the POI
    id to class id map of `category_classes`. `now` is the import time (ISO, `...Z`). `video`
    maps a flight id to the layer of its main camera video and the video's start on the
    flight's clock (`time_sync.video_offset`, microseconds), for the finding's moment in it.
    """

    hit_layer: dict[str, str]
    hit_m: dict[str, float]
    scene_point: dict[str, list[float] | None]
    photos_layer: str
    severity_model_id: str
    now: str
    existing_codes: dict[str, str] = field(default_factory=dict)
    class_of: dict[str, str] = field(default_factory=dict)
    flight_datetime: dict[str, float] = field(default_factory=dict)
    phase_start_us: dict[str, int] = field(default_factory=dict)
    video: dict[str, tuple[str, int]] = field(default_factory=dict)
    inspection_id: str | None = None


def worst(snapshots: list[Snapshot]) -> int | Literal["uncertain"]:
    """The highest rated severity among the snapshots; `'uncertain'` when none is rated."""
    rated = [SEVERITY[s.criticality] for s in snapshots if s.criticality in SEVERITY]
    return max(rated) if rated else "uncertain"


def _slug(tag: str) -> str:
    """Id of a tag: lower-case ASCII words joined by '-', else a short hash (non-Latin tags)."""
    slug = re.sub(r"[^a-z0-9]+", "-", tag.lower()).strip("-")[:100]
    if slug or not tag.strip():
        return slug
    return "tag-" + hashlib.sha1(tag.strip().encode("utf-8")).hexdigest()[:8]


def _tags(poi: Poi) -> list[str]:
    tags = [t for t in poi.tags if _slug(t)]
    if tags:
        return tags
    seen: list[str] = []
    for s in poi.snapshots:
        for t in s.tags:
            if _slug(t) and t not in seen:
                seen.append(t)
    return seen


def category_classes(
    pois: list[Poi], catalogue: dict, severity_model: str = "confined-space-4"
) -> tuple[dict, dict[str, str]]:
    """Add one class per distinct tag to the manifest class catalogue, in place.

    `catalogue` is the manifest `ClassCatalogue` (`{id, name, assetType, classes: [...]}`). A new
    class is `{id: slug, label: tag, color: <palette, by order>, severityModel}`; an id already in
    `classes` is skipped. A POI's class is its first tag (its own tags, else its snapshots'),
    `'finding'` when it has none.
    """
    classes: list[dict] = catalogue.setdefault("classes", [])
    have = {c.get("id") for c in classes if isinstance(c, dict)}
    by_poi: dict[str, str] = {}
    for poi in pois:
        tags = _tags(poi)
        for tag in tags:
            cid = _slug(tag)
            if cid not in have:
                color = _PALETTE[len(classes) % len(_PALETTE)]
                classes.append(
                    {"id": cid, "label": tag.strip(), "color": color, "severityModel": severity_model}
                )
                have.add(cid)
        by_poi[poi.id] = _slug(tags[0]) if tags else DEFAULT_CLASS
    return catalogue, by_poi


def _next_code(used: Collection[str]) -> str:
    top = 0
    for code in used:
        m = re.fullmatch(r"F(\d+)", code)
        if m:
            top = max(top, int(m.group(1)))
    return f"F{top + 1:02d}"


def _size(s: Snapshot) -> tuple[int, int] | None:
    """Pixel size of the snapshot's photo: from the JSON, else the JPEG header (not the pixels)."""
    if s.image_size is not None:
        return s.image_size
    path = s.photo or s.annotated
    if path is None:
        return None
    try:
        with Image.open(path) as im:
            return im.size
    except (OSError, ValueError):
        return None


def _box(w: float, h: float) -> dict[str, Any]:
    return {"type": "box", "x": 0, "y": 0, "w": w, "h": h}


def _iso(seconds: float) -> str:
    return datetime.fromtimestamp(seconds, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _finite(v: float | None) -> float | None:
    return v if v is not None and math.isfinite(v) else None


def finding_id(poi_id: str, inspection_id: str | None = None) -> str:
    """Scope a POI to its inspection. The length separates ids that themselves contain hyphens.

    The original short form is still used for unshared POIs and for existing project links.
    """
    if inspection_id is None:
        return cap_id(f"fly-{poi_id}")
    return cap_id(f"fly-{len(inspection_id)}-{inspection_id}-{poi_id}")


def _described(text: str) -> bool:
    return bool(text.strip()) and not re.fullmatch(
        r"poi(?:[\s_-]*\d+)*|finding|observation|photo|[a-z]{1,3}\d{2,4}|none|n/a|unknown",
        text.strip(),
        re.IGNORECASE,
    )


def photo_points(
    points: list[tuple[float, float, str]], size: tuple[int, int], layer: str, photo: str
) -> list[dict[str, Any]]:
    """Only attach a marker to the camera image whose coordinate system it uses."""
    w, h = size
    return [
        {
            "on": "image",
            "layer": layer,
            "photo": photo,
            "geom": {"type": "point", "x": nx * w, "y": ny * h},
            **({"inspectorLabel": label} if label else {}),
        }
        for nx, ny, label in points
    ]


def build_issue(poi: Poi, ctx: FindingContext) -> dict[str, Any] | None:
    """The finding for a POI, or None when it has no sighting at all (the caller counts a skip)."""
    snaps = poi.snapshots
    severity = worst(snaps)
    # the worst snapshot (the first when none is rated or on a tie)
    top = max(snaps, key=lambda s: SEVERITY.get(s.criticality or "", 0)) if snaps else None

    comments = [s.comment.strip() for s in snaps if s.comment.strip()]
    labels = list(dict.fromkeys(label for s in snaps for _, _, label in s.points if _described(label)))
    description = next((x for x in [*comments, poi.description.strip()] if _described(x)), "")
    title = description or ", ".join(labels) or poi.name.strip() or poi.id
    note = "\n".join(dict.fromkeys(x for x in [poi.name.strip(), poi.description.strip(), *comments] if x))
    confirmed = False

    sightings: list[dict[str, Any]] = []
    # (1) the cloud point: the worst snapshot's, else the first placed one; never from a bad pose
    candidates = ([top] if top else []) + snaps
    placed = [s for s in candidates if s.pose_valid and ctx.scene_point.get(s.id) and s.id in ctx.hit_layer]
    if placed:
        sightings.append(
            {
                "on": "pointcloud",
                "layer": ctx.hit_layer[placed[0].id],
                "geom": {"type": "point3", "p": list(ctx.scene_point[placed[0].id] or [])},
            }
        )
    # (2) actual annotation points, or an evidence link with a box for older readers
    for s in snaps:
        size = _size(s)
        if s.photo is None or size is None:
            continue
        w, h = size
        if s.points:
            sightings.extend(photo_points(s.points, size, ctx.photos_layer, cap_id(s.id)))
            # A grade on an unrelated snapshot or an unmarked image is insufficient.
            if s.criticality in SEVERITY and any(
                _described(t) for t in (s.comment, poi.description, *(p[2] for p in s.points))
            ):
                confirmed = True
        else:
            sightings.append(
                {
                    "on": "image",
                    "layer": ctx.photos_layer,
                    "photo": cap_id(s.id),
                    "geom": _box(w, h),
                    "evidenceOnly": True,
                }
            )
    # (3) the annotated image of each snapshot
    for s in snaps:
        size = _size(s)
        if s.annotated is None or size is None:
            continue
        sightings.append(
            {
                "on": "image",
                "layer": ctx.photos_layer,
                "photo": cap_id(f"{s.id}-annotated"),
                "geom": _box(*size),
                "evidenceOnly": True,
            }
        )
    if not sightings:
        return None

    issue_id = finding_id(poi.id, ctx.inspection_id)
    code = ctx.existing_codes.get(issue_id)
    if code is None:
        code = _next_code(ctx.existing_codes.values())
        ctx.existing_codes[issue_id] = code

    external: dict[str, Any] = {"source": "flyability", "poi": poi.id, "snapshots": [s.id for s in snaps]}
    hit = wall = None
    check: str = "unchecked"
    if top is not None:
        wall = top.wall_distance
        if top.flight_id:
            external["flight"] = top.flight_id
        start, stamp = ctx.phase_start_us.get(top.flight_id), ctx.flight_datetime.get(top.flight_id)
        if start is not None and stamp is not None:
            external["capturedAt"] = _iso(stamp + (top.time_us - start) / 1e6)
        film = ctx.video.get(top.flight_id)
        second = finding_second(top.time_us, film[1]) if film else None
        if film and second is not None:
            external["video"] = {"layer": film[0], "t": second}
        if top.pose_valid:
            raw = ctx.hit_m.get(top.id, math.nan)
            check = location_check(raw, wall)
            hit = _finite(raw)
    external.update({"wallDistanceM": wall, "hitDistanceM": hit, "locationCheck": check})

    return {
        "id": issue_id,
        "code": code,
        "classId": ctx.class_of.get(poi.id, DEFAULT_CLASS),
        "severityModelId": ctx.severity_model_id,
        "severity": severity,
        "status": "reviewed" if confirmed else "draft",
        **(
            {"inspectionReview": {"classification": "confirmed", "confirmationSource": "inspector"}}
            if confirmed
            else {}
        ),
        "title": title,
        "note": note,
        "author": AUTHOR,
        "createdAt": ctx.now,
        "updatedAt": ctx.now,
        "sightings": sightings,
        "source": "import",
        "external": external,
    }


_CODE = re.compile(r"^[A-Z]{1,3}\d{2,4}$")
_ISO = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$")


def _text(i: dict, k: str) -> bool:
    return isinstance(i.get(k), str) and bool(i[k])


def _valid(i: Any) -> bool:
    """A structural stand-in for `Issue.safeParse`: required keys and their basic shapes."""
    if not isinstance(i, dict):
        return False
    sev = i.get("severity")
    return (
        _text(i, "id")
        and len(i["id"]) <= 128
        and _text(i, "code")
        and bool(_CODE.match(i["code"]))
        and _text(i, "classId")
        and _text(i, "severityModelId")
        and (sev == "uncertain" or (isinstance(sev, int) and not isinstance(sev, bool)))
        and i.get("status") in {"draft", "reviewed", "approved", "closed"}
        and _text(i, "title")
        and isinstance(i.get("note"), str)
        and _text(i, "author")
        and _text(i, "createdAt")
        and bool(_ISO.match(i["createdAt"]))
        and _text(i, "updatedAt")
        and bool(_ISO.match(i["updatedAt"]))
        and isinstance(i.get("sightings"), list)
        and len(i["sightings"]) >= 1
        and i.get("source") in {"human", "agent", "import"}
    )


def _untouched(i: dict[str, Any]) -> bool:
    return i.get("source") == "import" and i.get("updatedAt") == i.get("createdAt")


#: What the location check records on a finding; a finding a person moved keeps its own.
_CHECK_KEYS = ("wallDistanceM", "hitDistanceM", "locationCheck")
_SOURCE_WARNING = ("locationSourceChanged", "locationSourceFingerprint")


def same_observation(saved: dict, fresh: dict) -> bool:
    """Only a matching inspection observation can supply its clock, recording and pictures."""
    old, new = saved.get("external"), fresh.get("external")
    return (
        isinstance(old, dict)
        and isinstance(new, dict)
        and (not saved.get("space") or saved["space"] == fresh.get("space"))
        and bool(old.get("snapshots"))
        and all(old.get(k) == new.get(k) for k in ("source", "poi", "flight", "snapshots"))
    )


def _pin(issue: dict) -> dict | None:
    for sighting in issue["sightings"]:
        if isinstance(sighting, dict) and sighting.get("on") == "pointcloud":
            geom = sighting.get("geom")
            if isinstance(geom, dict) and geom.get("type") == "point3":
                return {"layer": sighting.get("layer"), "p": geom.get("p")}
    return None


def _same_location(saved: dict, fresh: dict) -> bool:
    """Compare the imported points, never the user's correction. A missing baseline is legacy."""
    ext = saved["external"]
    if ext.get("locationCheck") == "moved":
        if "originalLocation" not in ext or fresh["external"].get("locationCheck") == "moved":
            return True
        old = ext["originalLocation"]
    else:
        old = _pin(saved)
    new = _pin(fresh)
    if old is None or new is None:
        return old is new
    if not isinstance(old, dict) or old.get("layer") != new["layer"]:
        return False
    try:
        return len(old["p"]) == len(new["p"]) == 3 and math.dist(old["p"], new["p"]) <= 0.001
    except (KeyError, TypeError, ValueError):
        return False


def _changed_source(saved: dict, fresh: dict) -> dict:
    # A second different mismatch must reopen a decision about the first one. Keep only a
    # fingerprint of the incoming observation so no unselected source identifiers escape.
    ext = fresh["external"]
    keys = ("source", "poi", "flight", "snapshots", "capturedAt", "video", *_CHECK_KEYS)
    data = [fresh.get("space"), _pin(fresh), *(ext.get(k) for k in keys)]
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    previous = {**saved["external"], "locationSourceChanged": True, "locationSourceFingerprint": fingerprint}
    return {**saved, "external": previous}


def keep_location(saved: dict, fresh: dict) -> None:
    """A partial import with no cloud for this flight cannot replace its pin or measurements."""
    if not same_observation(saved, fresh):
        return
    pins = [s for s in saved.get("sightings") or [] if isinstance(s, dict) and s.get("on") == "pointcloud"]
    fresh["sightings"] = [*pins, *(s for s in fresh["sightings"] if s["on"] != "pointcloud")]
    ext = saved["external"]
    fresh["external"].update({k: ext[k] for k in (*_CHECK_KEYS, *_SOURCE_WARNING) if k in ext})


def _refresh_edited(saved: dict, fresh: dict, thermal: Collection[str]) -> dict:
    """A finding a person edited, as it is kept over a later import: every edit stays (its title,
    rating, status, note, its sightings and their order, ``updatedAt``), and details the import
    alone knows are brought up to date. The thermal original of each snapshot (``thermal``: their
    photo ids) is appended as a sighting when the finding has none of it, so a finding edited
    before the thermal pictures arrived shows them too; no other picture is added, since a
    sighting a person deleted stays deleted. The location check (the two distances and the
    verdict) is the fresh one, so the finding is not left on the rule of an older import; a
    finding moved by hand keeps its own, because the check says nothing of the place it has now.
    The source clock can be corrected even on a moved pin for the very same flight and snapshots.
    A different observation or cast leaves the saved evidence intact and reopens review."""
    ext, new = saved.get("external"), fresh.get("external")
    if not isinstance(ext, dict) or not isinstance(new, dict):
        return saved
    if not same_observation(saved, fresh) or not _same_location(saved, fresh):
        return _changed_source(saved, fresh)
    out = saved
    have = {s.get("photo") for s in saved.get("sightings") or [] if isinstance(s, dict)}
    more = [
        s
        for s in fresh.get("sightings") or []
        if isinstance(s, dict) and s.get("on") == "image" and s.get("photo") in thermal
        if s.get("photo") not in have
    ]
    if more:
        out = {**out, "sightings": [*saved["sightings"], *more]}
    checked = dict(ext)
    if not new.get("locationSourceChanged"):
        for key in _SOURCE_WARNING:
            checked.pop(key, None)
    if ext.get("locationCheck") != "moved":
        checked.update({k: new[k] for k in _CHECK_KEYS if k in new})
    if new.get("capturedAt") and ext.get("flight"):
        checked["capturedAt"] = new["capturedAt"]
    if checked != ext:
        out = {**out, "external": checked}
    return out


def merge_issues(
    existing: list[dict], imported: list[dict], thermal: Collection[str] = ()
) -> tuple[list[dict], dict[str, int]]:
    """Merge a fresh import into the saved issues by id, keeping every edit and every saved issue.

    The imported issues in import order, each replaced by the saved issue with the same id unless
    that one is an untouched import; then every saved issue the import does not have, in saved
    order. A kept edited finding still gets the thermal pictures it lacks (``thermal``: the photo
    ids of the thermal originals) and the fresh location check (``_refresh_edited``). A repeated saved id keeps the first position with the last content (as a JS Map does).
    Saved entries that fail a structural check of the `Issue` shape are dropped, as `keep.ts`
    drops entries failing `Issue.safeParse`; the one difference is that zod strips unknown keys
    from a kept entry and this keeps them as they are.
    """
    saved: dict[str, dict] = {}
    for raw in existing:
        if _valid(raw):
            saved[raw["id"]] = raw
    counts = {"added": 0, "refreshed": 0, "kept_edited": 0, "kept_missing": 0}
    out: list[dict] = []
    for i in imported:
        s = saved.get(i["id"])
        if s is None:
            counts["added"] += 1
            out.append(i)
        elif _untouched(s):
            counts["refreshed"] += 1
            out.append(i)
        else:
            counts["kept_edited"] += 1
            out.append(_refresh_edited(s, i, thermal))
    ids = {i["id"] for i in imported}
    for sid, s in saved.items():
        if sid not in ids:
            counts["kept_missing"] += 1
            out.append(s)
    return out, counts
