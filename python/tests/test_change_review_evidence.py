"""Review decisions belong to the same region and unchanged evidence, never an ordinal."""

import json
from copy import deepcopy

import pytest

from aio_pipelines.change.changeset import change_set, merge_reviews

RING = [[0, 2, 0], [4, 2, 0], [4, 2, 4], [0, 2, 4], [0, 2, 0]]
REVIEW = {
    "status": "dismissed",
    "by": "reviewer",
    "at": "2026-10-06T09:00:00Z",
    "note": "Shadow",
    "issueId": "issue-a",
}
LABEL = {"kind": "vehicle", "what": "Truck", "at": "2026-10-06T09:00:00Z"}


def region(iid="region:0001", **extra):
    return {
        "kind": "region",
        "id": iid,
        "verdict": "changed",
        "method": "gradient",
        "outlineLocal": deepcopy(RING),
        "areaM2": 16,
        "score": 0.7,
        **extra,
    }


def make(items, **extra):
    return {
        **change_set(
            "c1-c2-raster",
            "c1",
            "c2",
            "change.raster",
            items,
            created_at="2026-10-06T10:00:00Z",
            run={"params": {"method": "gradient", "threshold": 0.5}},
        ),
        "reviewEvidence": {"version": 1, "inputs": "source-a", "algorithm": "region-v1"},
        **extra,
    }


def test_relocated_ordinal_cannot_inherit_any_decision():
    old = make([region(review=REVIEW, aiLabel=LABEL)])
    moved = region(outlineLocal=[[x + 100, y, z] for x, y, z in RING])
    got = merge_reviews(make([moved]), old)["items"][0]
    assert "review" not in got
    assert "aiLabel" not in got
    assert "previousEvidence" not in got


def test_comment_only_legacy_discussion_survives_unique_reordering_and_json_roundtrip():
    old = make([region(), region("region:0002", outlineLocal=[[x + 100, y, z] for x, y, z in RING])])
    fresh = make(
        [
            region("region:g1-" + "b" * 24, outlineLocal=[[x + 100, y, z] for x, y, z in RING]),
            region("region:g1-" + "a" * 24),
        ]
    )
    got = merge_reviews(fresh, old)
    assert got["items"][1]["previousDiscussionId"] == "region:0001"
    assert "review" not in got["items"][1] and "previousEvidence" not in got["items"][1]
    again = merge_reviews(fresh, json.loads(json.dumps(got)))
    assert again["items"][1]["previousDiscussionId"] == "region:0001"


@pytest.mark.parametrize("case", ["duplicate-old", "duplicate-new", "moved", "split", "context"])
def test_previous_discussion_needs_unique_exact_geometry_and_same_context(case):
    old = make([region()])
    fresh = make([region("region:g1-" + "a" * 24)])
    if case == "duplicate-old":
        old["items"].append(region("region:0002"))
    elif case == "duplicate-new":
        fresh["items"].append(region("region:0002"))
    elif case == "moved":
        fresh["items"][0]["outlineLocal"] = [[x + 1, y, z] for x, y, z in RING]
    elif case == "split":
        fresh["items"][0]["outlineLocal"] = [[0, 2, 0], [2, 2, 0], [0, 2, 2]]
    else:
        fresh["to"] = "c3"
    assert all("previousDiscussionId" not in i for i in merge_reviews(fresh, old)["items"])


def test_discussion_metadata_is_not_nested_in_prior_evidence():
    iid = "region:g1-" + "a" * 24
    old = make([region(iid, previousDiscussionId="region:0001", review=REVIEW)])
    got = merge_reviews(make([region(iid, score=0.8)]), old)["items"][0]
    assert got["previousDiscussionId"] == "region:0001"
    assert "previousDiscussionId" not in got["previousEvidence"]["item"]


def test_unique_geometry_matches_after_order_winding_and_start_change():
    old = make([region(review=REVIEW, aiLabel=LABEL)])
    other = region("region:0007", outlineLocal=[[4, 2, 4], [4, 2, 0], [0, 2, 0], [0, 2, 4]])
    got = merge_reviews(make([other]), old)["items"][0]
    assert got["review"] == REVIEW
    assert got["aiLabel"] == LABEL


@pytest.mark.parametrize(
    "extra",
    [{"score": 0.8}, {"verdict": "fill"}, {"areaM2": 17}, {"volume": {"cutM3": 0, "fillM3": 9, "netM3": 9}}],
)
def test_changed_evidence_retains_old_snapshot_but_not_active_review(extra):
    before = region(review=REVIEW, aiLabel=LABEL)
    got = merge_reviews(make([region(**extra)]), make([before]))["items"][0]
    assert "review" not in got and "aiLabel" not in got
    assert got["previousEvidence"]["item"] == before
    assert got["previousEvidence"]["reason"] == "changed"


def test_legacy_unknown_provenance_is_not_equivalence():
    old = make([region(review=REVIEW)], reviewEvidence=None)
    got = merge_reviews(make([region()], reviewEvidence=None), old)["items"][0]
    assert "review" not in got
    assert got["previousEvidence"]["reason"] == "unknown"


def test_ambiguous_geometry_does_not_inherit():
    old = make([region("a", review=REVIEW), region("b", review=REVIEW)])
    assert "review" not in merge_reviews(make([region("a")]), old)["items"][0]


def test_new_review_wins_and_old_snapshot_survives_repeated_runs():
    old = make([region(review=REVIEW, aiLabel=LABEL)])
    fresh = {**REVIEW, "status": "confirmed"}
    assert merge_reviews(make([region(review=fresh)]), old)["items"][0]["review"] == fresh
    once = merge_reviews(make([region(score=0.8)]), old)
    twice = merge_reviews(make([region(score=0.8)]), once)
    assert twice["items"][0]["previousEvidence"]["item"]["review"] == REVIEW


def test_desktop_json_number_roundtrip_does_not_invalidate_unchanged_evidence():
    old = make([region(review=REVIEW, areaM2=16, at=[2, 2, 2])])
    fresh = make([region(areaM2=16.0, at=[2.0, 2.0, 2.0])])
    got = merge_reviews(fresh, old)["items"][0]
    assert got["review"] == REVIEW
    assert "previousEvidence" not in got


def test_cloud_same_input_preserves_and_changed_input_reopens_without_changing_region_id():
    old = make([region("region:1_2", review=REVIEW)], producer="change.cloud")
    fresh = make([region("region:1_2")], producer="change.cloud")
    assert merge_reviews(fresh, old)["items"][0]["review"] == REVIEW
    fresh["reviewEvidence"] = {"version": 1, "inputs": "changed-cloud", "algorithm": "region-v1"}
    got = merge_reviews(fresh, old)["items"][0]
    assert "review" not in got
    assert got["id"] == "region:1_2"
    assert got["previousEvidence"]["item"]["review"] == REVIEW


def test_legacy_scope_encoded_in_set_id_retains_the_previous_decision_snapshot():
    old = make([region(review=REVIEW)], id="c1-c2-raster-area-pad", reviewEvidence=None)
    fresh = make([region()], id="c1-c2-raster-area-pad", scope={"id": "pad", "name": "Pad"})
    got = merge_reviews(fresh, old)["items"][0]
    assert got["previousEvidence"]["reason"] == "unknown"
    assert got["previousEvidence"]["item"]["review"] == REVIEW


def test_non_region_review_behavior_is_preserved():
    old = make(
        [{"kind": "issue", "id": "issue:a", "verdict": "new", "review": REVIEW}],
        producer="issues",
        reviewEvidence=None,
    )
    fresh = make(
        [{"kind": "issue", "id": "issue:a", "verdict": "new"}], producer="issues", reviewEvidence=None
    )
    assert merge_reviews(fresh, old)["items"][0]["review"] == REVIEW
