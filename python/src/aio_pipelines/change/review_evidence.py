"""Exact region identity and decision validity; the TypeScript twin is regionEvidence.ts."""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections.abc import Mapping
from typing import Any


def _stable(value: Any) -> str:
    # Desktop JSON.stringify serializes 16.0 as 16. Preserve numeric equality after that roundtrip.
    def normalized(v):
        if isinstance(v, float) and math.isfinite(v) and v.is_integer():
            return int(v)
        if isinstance(v, Mapping):
            return {k: normalized(x) for k, x in v.items()}
        if isinstance(v, (list, tuple)):
            return [normalized(x) for x in v]
        return v

    return json.dumps(normalized(value), sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def canonical_ring(points: Any, scale: int) -> str | None:
    if not isinstance(points, list):
        return None
    ring = []
    for point in points:
        if not isinstance(point, (list, tuple)) or not all(
            isinstance(n, (int, float)) and math.isfinite(n) for n in point
        ):
            return None
        p = [math.floor(n * scale + 0.5) for n in point]
        if not ring or ring[-1] != p:
            ring.append(p)
    if len(ring) > 1 and ring[0] == ring[-1]:
        ring.pop()
    if len(ring) < 3:
        return None
    candidates = []
    for direction in (ring, list(reversed(ring))):
        keys = [_stable(p) for p in direction]
        first = min(keys)
        candidates.extend(
            _stable(direction[i:] + direction[:i]) for i, key in enumerate(keys) if key == first
        )
    return min(candidates)


def region_identity(item: Mapping[str, Any]) -> str | None:
    if item.get("kind") != "region":
        return None
    if "outlineLocal" in item:
        points = item["outlineLocal"]
        if not isinstance(points, list) or any(
            not isinstance(p, (list, tuple)) or len(p) != 3 for p in points
        ):
            return None
        ring = canonical_ring([[p[0], p[2]] for p in points], 1000)
        return f"local:{ring}" if ring else None
    ring = canonical_ring(item.get("outline"), 100_000_000)
    return f"wgs84:{ring}" if ring else None


def region_id(item: Mapping[str, Any]) -> str:
    """An order-independent feature id, allocated before both JSON and GeoJSON are written."""
    identity = region_identity(item)
    if identity is None:
        raise ValueError("A detected region needs a usable outline for its identity.")
    return "region:g1-" + hashlib.sha256(identity.encode("utf-8")).hexdigest()[:24]


def _scope(data: Mapping[str, Any]) -> Any:
    # Mirror schema/change.ts inferChangeScope, including old readers which dropped `scope`.
    scope = data.get("scope")
    if isinstance(scope, Mapping):
        return scope.get("id")
    raw = f"{data.get('from', '')}-{data.get('to', '')}-{str(data.get('producer', '')).split('.')[-1]}"
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", raw).strip("-._")
    sid = str(data.get("id", ""))
    hashed = False
    if sid.startswith(f"{base}-area-"):
        scope_id = sid[len(base) + 6 :]
    else:
        match = re.fullmatch(r"(.*)-area-([0-9a-f]{12})", sid)
        if not match or match[1] != base[:102]:
            return None
        scope_id, hashed = match[2], True
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}", scope_id):
        return None
    ran = (data.get("run") or {}).get("params", {}).get("scope")
    if isinstance(ran, Mapping) and isinstance(ran.get("id"), str) and (hashed or ran["id"] == scope_id):
        return ran["id"]
    return scope_id


def _params(data: Mapping[str, Any]) -> dict[str, Any]:
    params = dict((data.get("run") or {}).get("params") or {})
    params.pop("out", None)
    scope = _scope(data)
    if scope:
        params["scope"] = {"id": scope}
    if isinstance(params.get("areas"), list):
        params["areas"] = [
            {k: v for k, v in a.items() if k != "name"} if isinstance(a, Mapping) else a
            for a in params["areas"]
        ]
    return params


def evidence_key(data: Mapping[str, Any], item: Mapping[str, Any]) -> str:
    evidence = {
        k: item[k]
        for k in ("verdict", "method", "score", "areaM2", "volume", "distance", "at", "bounds")
        if k in item
    }
    if "outlineLocal" in item:
        evidence["outlineLocal"] = canonical_ring(item["outlineLocal"], 1000)
    if "outline" in item:
        evidence["outline"] = canonical_ring(item["outline"], 100_000_000)
    return _stable(
        {
            "from": data.get("from"),
            "to": data.get("to"),
            "producer": data.get("producer"),
            "scope": _scope(data),
            "inputs": data.get("reviewEvidence"),
            "params": _params(data),
            "lineUp": data.get("lineUp"),
            "lineUpTurn": data.get("lineUpTurn"),
            "registration": data.get("registration"),
            "coverage": data.get("coverage"),
            "item": evidence,
        }
    )


def provenance(inputs: Mapping[str, Any]) -> dict[str, Any]:
    return {"version": 1, "inputs": inputs["hash"], "algorithm": "region-evidence-v1"}


def merge_region_evidence(new: dict[str, Any], previous: Mapping[str, Any]) -> None:
    if any(new.get(k) != previous.get(k) for k in ("id", "from", "to", "producer")) or _scope(new) != _scope(
        previous
    ):
        return

    def unique(items):
        found = {}
        for item in items:
            key = region_identity(item)
            if key:
                found[key] = None if key in found else item
        return found

    old = unique(previous.get("items", []))
    fresh = unique(new["items"])
    for item in new["items"]:
        key = region_identity(item)
        before = old.get(key)
        if before is None or fresh.get(key) is None:
            continue
        discussion_id = before.get("previousDiscussionId") or (
            before["id"] if before["id"] != item["id"] else None
        )
        if discussion_id and discussion_id != item["id"]:
            item["previousDiscussionId"] = discussion_id
        known = bool(previous.get("reviewEvidence")) and bool(new.get("reviewEvidence"))
        if known and evidence_key(previous, before) == evidence_key(new, item):
            for field in ("review", "aiLabel", "previousEvidence"):
                if field not in item and field in before:
                    item[field] = before[field]
        elif before.get("review") or before.get("aiLabel"):
            snapshot = {
                k: v for k, v in before.items() if k not in ("previousEvidence", "previousDiscussionId")
            }
            item["previousEvidence"] = {
                "reason": "changed" if known else "unknown",
                "at": new["createdAt"],
                "item": snapshot,
                **(
                    {"inputs": previous["reviewEvidence"]["inputs"]} if previous.get("reviewEvidence") else {}
                ),
            }
        elif "previousEvidence" not in item and "previousEvidence" in before:
            item["previousEvidence"] = before["previousEvidence"]
