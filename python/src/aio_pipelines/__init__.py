"""Quadrion AI pipeline pack.

The desktop app spawns ``python -m aio_pipelines`` and talks JSON-RPC 2.0 over stdio, one JSON
object per line. Bulk data never crosses the pipe: pipelines read and write files in the project
folder, staging their outputs under ``<project>/jobs/<jobId>/`` and moving them into place at the
end so a cancelled or crashed job never leaves the project half-written.
"""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("aio-pipelines")
except PackageNotFoundError:  # running from a source checkout without an install
    __version__ = "0.0.0+src"

PROTOCOL = "aio.pipelines/1"

# App versions this pack works with (M9; pack 0.5.0 of M11 needs app 0.11; pack 0.9.0 and later need app 0.16, pack 0.17.0 needs app 0.22, the first that applies a line-up turn (captures[].lineUpTurn); pack 0.18.0 adds
# area-scoped change jobs (optional params an older app never sends) and keeps that floor, as does
# pack 0.19.0 (live ODM progress in optional progress fields an older app ignores),
# the first that reads aio.procmodel/2, which drawing.import and model.fit_cloud write,
# pack 0.20.0 (survey.series, a library module for volume over time that no job calls yet),
# pack 0.21.0 (photo.align reads orientation.json offsets and pins; an older app's projects
# read the same), pack 0.22.0 (adds thermal.decode, which only an app with the thermal bench
# starts) and pack 0.24.0 (adds telecom.flag, which only an app with antenna flagging starts) and pack 0.25.0 (telecom.antennas reads telecom/antenna-deletions.json, so a deleted
# antenna stays deleted across re-runs; older apps never write it) and pack 0.26.0 (an area
# change run leaves one layer for both producers, change pipelines write the manifest under a
# lock; the survey site job compares the overlap only, a pile base leaves out an edge shared
# with a neighbour, and piles report peakM) and pack 0.27.0 (the detector engine reads Qwen3 boxes in a 0 to 1000 frame as well as
# Qwen2.5-VL pixels, chosen from the run's model param, and repairs replies ending in }}) and pack 0.28.0 (the
# detector engine caps candidates at 30 per tile and per photo, keeps the higher-scored box when one
# contains another, and sizes tiles from a detector's objectSizeM and the photo's GSD)) and pack 0.31.0
# (adds flyability.import, which only an app with the Flyability Inspector import starts) and pack 0.32.0
# (the multi-view vote folds drafts of one object into one, and adds thermal.hotspots; 0.29.0 and
# 0.30.0 were reserved and stay unused) and pack 0.33.0 (a detect.vlm detector item may carry
# few-shot example crops for the yes/no check) and pack 0.34.0 (flyability.import: the wall distance
# check from behind the camera, stable cloud names for unnamed flights, flight clouds hidden first;
# and every job that adds layers writes manifest.json under the manifest lock, so two jobs finishing
# together no longer lose a layer) and pack 0.35.0 (telecom.antennas keeps a copy of the inventory
# per survey date in telecom/history/, so an antenna can be followed across dates; older apps ignore it;
# adds walk.track, one placed draft per object seen across a 360 walk's frames; detect.vlm reads walk
# frames through perspective faces, a frames param only an app with detectors on walks sends; a change
# recompute keeps each region's aiLabel; pointcloud.clean marks ground with PDAL SMRF from the Ground
# classifier add-on; adds segment.lift, which only an app with the Segmentation add-on starts; cleanup
# regions may carry a depth band) and pack 0.36.0 (telecom.flag measures an outline with a lower
# face minimum than detection; telecom.antennas reports progress and honours a cancel inside its
# face search and box measuring) and pack 0.37.0 (flyability.import brings the thermal original as a
# third picture of a finding, names a new space apart from the spaces the project holds, and writes
# what arrived and what was left out on the space, fields an older app ignores; a job that needs map
# coordinates refuses a cloud of a local frame also in a project whose own frame is local;
# survey.export writes measurements of a local frame as CSV or DXF in local metres) and pack 0.38.0
# (the plan of a space's flight videos records the export folder and its inspections, a field an
# older app ignores; flyability.videos notes the folder it was given there).
# Pack 0.39.0 adds optional photo labels and confirmation provenance to imported records.
# Each keeps the floor.
# Pack 0.40.0 raises the floor to 0.34.0: it writes `change: null` in volumes.json for a pile a survey
# does not cover, which an older app cannot read (contract-changes, 2026-12-26).
# The app refuses a pack outside the range; the syntax is read by `appRangeAllows` in packages/schema/src/versions.ts
# (space-separated >=, >, <=, <, =).
APP_RANGE = ">=0.34.0 <2.0.0"
