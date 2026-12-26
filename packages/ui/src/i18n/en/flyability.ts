/**
 * English UI strings: the Flyability Inspector import (picker, spaces, Move point, location check).
 * Prefixes: `fly`. Part of the `en` catalogue (see `../en.ts`). No em or en dashes.
 * `wb.section.flightlines` lives in `workbench.ts` (the `wb` prefix belongs to that module).
 *
 * One word for each idea (`docs/design/glossary.md`, confined spaces): **space** for what the
 * title bar switches (never "chamber"), **Flyability Inspector export** in a title or a menu entry
 * and **export** inside a sentence, **finding** for an issue that came from an export, **flight
 * line** for the path of a flight, **picture** for a still of a finding.
 */
export const enFlyability = {
  'fly.picker.title': 'Import a Flyability Inspector export',
  'fly.picker.description': 'Choose what to bring in from this export.',
  'fly.picker.flights': 'Flights',
  'fly.picker.merged': 'Merged model',
  'fly.picker.noMerged': 'No merged model in this export',
  'fly.picker.imported': 'Already imported, will merge',
  'fly.picker.aligned.relocalised': 'Aligned by re-localisation',
  'fly.picker.aligned.transform': 'Aligned by a stored transform',
  'fly.picker.aligned.reference': 'Reference flight',
  'fly.picker.import': 'Import',
  'fly.picker.cancel': 'Cancel',
  'fly.picker.scanning': 'Reading the export...',
  'fly.picker.scanFailed': 'Could not open this folder as a Flyability Inspector export.',
  'fly.picker.none': 'This export has no inspections to import.',
  'fly.picker.noData': 'No point cloud or flight line',
  'fly.picker.spaces_one': '{count} space',
  'fly.picker.spaces_other': '{count} spaces',
  'fly.picker.inspections_one': '{count} inspection',
  'fly.picker.inspections_other': '{count} inspections',
  'fly.picker.flightCount_one': '{count} flight',
  'fly.picker.flightCount_other': '{count} flights',
  'fly.picker.space': 'Import all of {name}',
  'fly.picker.skippedFolders_one': 'Skipped {count} other folder',
  'fly.picker.skippedFolders_other': 'Skipped {count} other folders',
  'fly.picker.skippedFiles_one': 'Skipped {count} loose file',
  'fly.picker.skippedFiles_other': 'Skipped {count} loose files',
  'fly.picker.skippedList': 'Not part of an export; left out.',
  'fly.picker.capped':
    'This folder holds too many folders to read them all. If an export is missing, pick a folder closer to it.',
  'fly.picker.noneFound': 'No Flyability Inspector export found in this folder',
  'fly.picker.noneHint':
    'Pick the top folder of the export: the one that holds assets, flights, inspections, maps, orgs, pois and snapshots. A folder that holds several exports works too.',
  'fly.picker.importFailed': 'Could not start the import.',
  // the picker says what will arrive, in the words and numbers of the summary (T5)
  'fly.picker.willArrive': 'What will arrive',
  // what an import never opens, and what it leaves out on purpose (D16)
  'fly.picker.neverRead':
    'Never read: flight logs and raw sensor files. Never brought: the adjusted pictures and the extra camera frames, which repeat the originals.',
  'fly.picker.noCloud': 'No point cloud: observations will have no location check',
  'fly.picker.readFrom': 'Read the export in {folder}: the folder you picked is inside it.',
  'fly.picker.renamed': 'Will be named {name}: this project already has a space of that name.',
  // the same words as the import's own answer without the picker (`inspectorSameExport` in
  // packages/project builder/raw.ts)
  'fly.picker.sameExport': '{folder} belongs to the same export as {export}; it is imported once.',
  'fly.picker.videos': 'Flight videos, {size}',
  'fly.picker.videosHint':
    'The app makes a smaller copy of each video in the background. The originals stay in the export.',
  'fly.picker.noVideos': 'No flight video in this export',
  'fly.picker.description.label': 'Description',
  'fly.picker.flightDate': '{name}, {date}',
  // what arrives, counted the same way before the import (picker) and after it (summary)
  'fly.count.clouds_one': '{count} point cloud',
  'fly.count.clouds_other': '{count} point clouds',
  'fly.count.flightLines_one': '{count} flight line',
  'fly.count.flightLines_other': '{count} flight lines',
  'fly.count.findings_one': '{count} observation',
  'fly.count.findings_other': '{count} observations',
  'fly.count.pictures_one': '{count} picture',
  'fly.count.pictures_other': '{count} pictures',
  'fly.count.picturesByKind': '{original} original, {annotated} annotated, {thermal} thermal',
  'fly.count.videos_one': '{count} video',
  'fly.count.videos_other': '{count} videos',
  'fly.count.videosByKind': '{main} main camera, {thermal} thermal, {size}',
  'fly.queue.started': 'Converting with the processing tools.',
  'fly.queue.progress': 'Converting, {pct} %',
  'fly.queue.done': 'Imported into its space.',
  'fly.queue.doneCounts': 'Imported: {list}.',
  'fly.queue.summary': 'What arrived',
  'fly.queue.jobCancelled': 'Cancelled.',
  'fly.queue.interrupted': 'Stopped when the app closed. Resume it in Processing.',
  'fly.queue.jobFailed': 'The import stopped with an error.',
  'fly.queue.runningLabel': 'Running',
  'fly.queue.cancelled': 'Not imported: an Inspector import of this project was cancelled.',
  'fly.queue.closed': 'Not imported: the project was closed.',
  'fly.queue.failed': 'Did not start: {error}',
  'fly.queue.failedToast_one': 'A waiting import did not start.',
  'fly.queue.failedToast_other': '{count} waiting imports did not start.',
  // after a restart: what the app's closing stopped in the project's import line (30 Nov 2026)
  'fly.restart.stopped_one':
    'The import of {names} stopped when the app closed. Resume it in Processing.',
  'fly.restart.stopped_other':
    '{count} imports stopped when the app closed: {names}. Resume them in Processing.',
  'fly.restart.waited_one': 'An import that was waiting did not start: {names}.',
  'fly.restart.waited_other': '{count} imports that were waiting did not start: {names}.',
  'fly.restart.missing_one':
    'The export folder of {names} is no longer there: import it from Flyability Inspector export... once it is back.',
  'fly.restart.missing_other':
    'The export folders of {names} are no longer there: import them from Flyability Inspector export... once they are back.',
  'fly.restart.processing': 'Open Processing',
  'fly.restart.again_one': 'Import it again',
  'fly.restart.again_other': 'Import them again',
  'fly.addData': 'Flyability Inspector export...',
  // the first "Add first" line of a new confined space project
  'fly.starter.export': 'The Flyability Inspector export of the inspection: drop its folder here',
  'fly.library.tip': 'Add a project folder, or a Flyability Inspector export to import.',
  'fly.space.all': 'All spaces',
  'fly.space.crumb': 'Space: {name}. Choose a space.',
  'fly.space.crumbDescribed': 'Space: {name}. {description} Choose a space.',
  'fly.space.menu': 'Space',
  'fly.space.followed': 'Imported: now showing {name}. Switch spaces in the title bar.',
  // the space stays while a tool is open: the notice offers the switch (T3)
  'fly.space.imported': 'Imported {name}.',
  'fly.space.show': 'Show it',
  'fly.space.busy': 'A tool is open in this space. Finish or close it, then switch space.',
  // rename and delete in the crumb's menu (T4)
  'fly.space.actions': 'Actions for {name}',
  'fly.space.rename': 'Rename',
  'fly.space.rename.title': 'Rename space',
  'fly.space.rename.label': 'Name',
  'fly.space.rename.save': 'Rename',
  'fly.space.rename.taken': 'Another space of this project has that name.',
  'fly.space.rename.failed': 'Could not rename the space.',
  'fly.space.renamed': 'Renamed to {name}.',
  'fly.space.delete': 'Delete space',
  'fly.space.delete.title': 'Delete {name}?',
  'fly.space.delete.body':
    'The space goes with everything in it. Its files move to the project trash.',
  'fly.space.delete.layers_one': '{count} dataset',
  'fly.space.delete.layers_other': '{count} datasets',
  'fly.space.delete.records_one': '{count} inspection record',
  'fly.space.delete.records_other': '{count} inspection records',
  'fly.space.delete.measurements_one': '{count} measurement',
  'fly.space.delete.measurements_other': '{count} measurements',
  'fly.space.delete.confirm': 'Delete space',
  'fly.space.delete.failed': 'Could not delete the space.',
  'fly.space.deleted': 'Deleted {name}.',
  'fly.space.main': 'Outside the spaces',
  // an import while a space with its own frame is on screen: what has map coordinates stays out
  'fly.space.keptOutside_one':
    '{count} dataset has map coordinates and stays outside {name}, which has its own frame. Find it under Outside the spaces in the title bar.',
  'fly.space.keptOutside_other':
    '{count} datasets have map coordinates and stay outside {name}, which has its own frame. Find them under Outside the spaces in the title bar.',
  'fly.map.local': 'No map: this space has its own frame',
  // one reason for everything a local frame cannot do (T6, T8)
  'fly.local.reason': 'This space has its own frame',
  'fly.local.noMapTools': 'Needs map coordinates. This space has its own frame.',
  'fly.local.frameOf': 'Local frame of {space}',
  'fly.local.place': 'X {x}, Y {y}, Z {z} in the local frame of {space}',
  'fly.check.sourceChanged':
    'The source data changed on reimport. Check the saved location against the latest scan and pictures.',
  'fly.move.action': 'Move point',
  'fly.move.place': 'Place on scan',
  'fly.move.cancel': 'Cancel placement',
  'fly.move.restore': 'Restore imported point',
  'fly.move.remove': 'Remove manual point',
  'fly.move.scanMissing': 'The original scan is no longer in this room.',
  'fly.move.restoreLabel': 'Restore location of {code}',
  'fly.move.restored': 'Original location restored.',
  'fly.move.noScan': 'Show a point cloud in this room to place the finding.',
  'fly.move.fromPhoto': 'View from source camera',
  'fly.move.onScan': 'Pick the surface for {code} on the scan. Esc cancels.',
  'fly.move.prompt': 'Click the point cloud where the finding is. Esc cancels.',
  'fly.move.done': 'Finding moved.',
  'fly.move.undo': 'Undo',
  'fly.move.undoLabel': 'Move point of {code}',
  'fly.move.noHit': 'No point cloud under the cursor. Click on the point cloud.',
  // the line states the two distances; only a cloud nearer than the reading is called wrong (D15)
  'fly.check.distances': 'Wall distance {wall}, point cloud {hit} away',
  'fly.check.differs':
    "The two distances differ. The drone's distance sensor reads the nearest thing in a wide cone, reaches about 4 m and is often unsure of its reading; the point is where the centre of the picture meets the point cloud.",
  'fly.check.disagrees': 'The recorded location does not match the point cloud here.',
  'fly.check.noHit': 'No point cloud was found at the recorded location.',
  'fly.check.unchecked':
    'The drone recorded no wall distance here, so the location could not be checked.',
  'fly.check.moved': 'Moved by hand. The recorded location is no longer checked.',
  // the finding on its card and in the report (T7, T12)
  'fly.card.flight': 'Flight {flight}',
  'fly.card.flightAt': 'Flight {flight}, {time}',
  'fly.card.capturedAt': 'Taken {time}',
  // the caption of a finding's thermal picture, on the card and in the reports
  'fly.card.thermal': 'Thermal',
  'fly.card.original': 'Original {number}',
  'fly.card.marked': 'Inspector copy {number}',
  'fly.card.photo': 'Photo {number}',
  'fly.report.reviewDrafts_one': '{count} draft',
  'fly.report.reviewDrafts_other': '{count} drafts',
  'fly.report.reviewUnrated': '{number} unrated',
  'fly.report.chooseScope': 'Choose register scope',
  'fly.video.open': 'Open in video',
  'fly.video.none': 'No video of this flight was imported.',
  'fly.video.omitted': 'This flight video was left out of the package.',
  'fly.video.unavailable': 'This flight video is unavailable in the package.',
  'fly.video.preparing': 'The video of this flight is still being prepared.',
  'fly.report.scope': 'Spaces',
  'fly.report.thisSpace': 'This space: {name}',
  'fly.report.group': 'Space: {name}',
  // one choice of the scope, with how many issues the report would hold
  'fly.report.scopeCount_one': '{label}, {count} issue',
  'fly.report.scopeCount_other': '{label}, {count} issues',
  'fly.report.issues_one': '{count} issue',
  'fly.report.issues_other': '{count} issues',
  // under the register of a space: why findings carry no rating, and why some have no position
  'fly.report.unrated_one':
    '{count} finding is shown as {label}: the inspection export gave it no rating.',
  'fly.report.unrated_other':
    '{count} findings are shown as {label}: the inspection export gave them no rating.',
  'fly.report.unplaced_one':
    '{count} finding has no point on the point cloud, so it has no position and no 3D view.',
  'fly.report.unplaced_other':
    '{count} findings have no point on the point cloud, so they have no position and no 3D view.',
  'fly.report.noPoint': 'No point on the point cloud',
  // what arrived, per space, after an import (T13)
  'fly.summary.title': 'What arrived',
  'fly.summary.titleSpace': 'What arrived in {name}',
  'fly.summary.show': 'Show',
  // the sidebar's list is headed "Datasets" (shell/Sidebar.tsx); these lines name it so
  'fly.summary.where.clouds': 'Under Datasets. Only the merged one is shown at first.',
  'fly.summary.where.cloudsNoMerged':
    'Under Datasets. The export has no merged one, so the point cloud of every flight is shown.',
  'fly.summary.where.flightLines': 'In the Flight lines group under Datasets.',
  'fly.summary.where.findings': 'In Issues, and as pins in 3D.',
  'fly.summary.where.pictures': 'On each observation and in the Finding photos layer.',
  'fly.summary.where.videos': 'In the footage strip. An observation opens its video at its moment.',
  'fly.summary.description': 'Description',
  'fly.summary.flights': 'Flights',
  // {date} is the start as a day and a UTC clock; {duration} says how long it flew ("6:23")
  'fly.summary.flight': '{name}, {date}, flown for {duration}',
  'fly.summary.flightDuration': '{name}, flown for {duration}',
  'fly.summary.unrated_one':
    '{count} observation has no rating. Choose a severity if you confirm a defect in Issues.',
  'fly.summary.unrated_other':
    '{count} observations have no rating. Choose a severity when confirming a defect in Issues.',
  'fly.summary.unplaced_one':
    '{count} observation has no point on the point cloud. Place it with Move point.',
  'fly.summary.unplaced_other':
    '{count} observations have no point on the point cloud. Place each with Move point.',
  // counted: the findings whose check says the point cloud lies nearer than the drone's reading.
  // A shorter or missing reading proves nothing, so the others are not thereby checked.
  'fly.summary.differ_one':
    'For {count} observation the point cloud lies nearer than the distance the drone read. Look at its place in 3D. The reading does not confirm the place of the other observations.',
  'fly.summary.differ_other':
    'For {count} observations the point cloud lies nearer than the distance the drone read. Look at the place of each in 3D. The reading does not confirm the place of the other observations.',
  'fly.summary.leftOut': 'Left out',
  'fly.summary.leftOut.none': 'Nothing of this inspection was left out.',
  // a count of the export, not of one space: shown once per export, never added up
  'fly.summary.leftOut.pois_one':
    '{count} point of interest without a snapshot, counted for the whole export',
  'fly.summary.leftOut.pois_other':
    '{count} points of interest without a snapshot, counted for the whole export',
  'fly.summary.leftOut.adjusted_one': '{count} adjusted picture: it repeats the original',
  'fly.summary.leftOut.adjusted_other': '{count} adjusted pictures: they repeat the originals',
  'fly.summary.leftOut.frames_one': '{count} camera frame: it repeats the original',
  'fly.summary.leftOut.frames_other': '{count} camera frames: they repeat the originals',
  'fly.summary.leftOut.thumbnails_one': '{count} thumbnail',
  'fly.summary.leftOut.thumbnails_other': '{count} thumbnails',
  'fly.summary.leftOut.poses_one':
    '{count} snapshot without a usable position: its observation has no place',
  'fly.summary.leftOut.poses_other':
    '{count} snapshots without a usable position: their observations have no place',
  'fly.summary.leftOut.videos_one': 'No video was found for {count} flight',
  'fly.summary.leftOut.videos_other': 'No video was found for {count} flights',
  // the same sentence as the picker's (`fly.picker.neverRead`)
  'fly.summary.neverRead':
    'Never read: flight logs and raw sensor files. Never brought: the adjusted pictures and the extra camera frames, which repeat the originals.',
  'fly.summary.noVideos': 'No flight video was brought: they were left out of this import.',
  // the smaller copies of the flight videos (T12): how far they are, and each way one can end
  'fly.summary.videosProgress':
    '{ready} of {total} videos are ready, and the copies are {percent} % made. Each video plays once its copy is made.',
  'fly.summary.videosStopped_one':
    '{count} video is not prepared yet, and nothing is preparing it now.',
  'fly.summary.videosStopped_other':
    '{count} videos are not prepared yet, and nothing is preparing them now.',
  'fly.summary.videosFailed_one':
    'The copy of {count} video could not be made. The original stays in the export.',
  'fly.summary.videosFailed_other':
    'The copies of {count} videos could not be made. The originals stay in the export.',
  'fly.summary.videosGone_one':
    '{count} video was not copied: the export folder is no longer where it was. Connect it again, then prepare the videos.',
  'fly.summary.videosGone_other':
    '{count} videos were not copied: the export folder is no longer where it was. Connect it again, then prepare the videos.',
  'fly.summary.videosNoRoom_one':
    '{count} video was not copied: the drive of this project has too little free room. Free some room, then prepare the videos.',
  'fly.summary.videosNoRoom_other':
    '{count} videos were not copied: the drive of this project has too little free room. Free some room, then prepare the videos.',
  'fly.summary.videosRetry': 'Prepare the videos',
  'fly.summary.videosOmitted_one': '{count} video was left out of the package.',
  'fly.summary.videosOmitted_other': '{count} videos were left out of the package.',
  'fly.summary.videosUnavailable_one': '{count} video is unavailable in the package.',
  'fly.summary.videosUnavailable_other': '{count} videos are unavailable in the package.',
  'fly.summary.videosRetryFailed': 'The videos could not be prepared: {error}',
  'fly.video.stopped': 'The video of this flight is not prepared yet. See What arrived.',
  'fly.video.failed': 'The copy of the video of this flight could not be made.',
  'fly.video.gone':
    'The video of this flight was not copied: the export folder is no longer where it was.',
  'fly.video.noRoom':
    'The video of this flight was not copied: the drive has too little free room.',
  // one copy job at a time, and one line for the whole app (review C1, C5, C9; 30 Nov 2026)
  'fly.video.queued':
    'The video of this flight waits for the videos of another space, then is prepared.',
  'fly.video.noMoment': 'When this finding was taken in the video is not known.',
  'fly.video.openStart': 'Open the video at its start',
  'fly.summary.videosQueued_one':
    '{count} video waits for the videos of another space, then is prepared.',
  'fly.summary.videosQueued_other':
    '{count} videos wait for the videos of another space, then are prepared.',
  'fly.summary.videosLeftOut_one':
    'The flight videos were left out of this import; {count} copy from an earlier import is kept.',
  'fly.summary.videosLeftOut_other':
    'The flight videos were left out of this import; {count} copies from an earlier import are kept.',
  'fly.summary.videosRunning': 'The videos of this space are being prepared now.',
  'fly.summary.videosWaiting': 'The videos of this space already wait their turn.',
  'fly.summary.videosQueuedNow':
    'The videos of this space wait for the videos of another space, then are prepared.',
  'fly.restart.videos':
    'The flight videos of {names} were being prepared when the app closed; they go on now.',
  'fly.summary.pending':
    'This space is still being imported. What arrived is listed here when its import ends.',
  'fly.summary.unknown':
    'What this import brought was not recorded: it ran on older processing tools.',
  'fly.display.width': 'Line width',
  'fly.display.colour': 'Colour',
  'fly.display.byFlight': 'By flight',
  'fly.display.oneColour': 'One colour',
  'fly.display.selectHint': 'Select a flight in the project list to show only that one.',
  'fly.display.activeOnly': 'Show the selected flight only',
  // the report's 3D view from the point cloud, and exports in a local frame (T8)
  'fly.report.viewCloud': '3D view from the point cloud, cut open in front of the finding',
  'fly.report.viewNoCloud': 'No 3D view: {space} has no point cloud to draw it from',
  'fly.report.viewUnread': 'No 3D view: the point cloud of {space} could not be read',
  'fly.report.scopeEmpty': 'No issues to report here',
  'fly.report.scopeOff': '{label}. {reason}',
  'fly.local.exportOnly':
    "A space with its own frame exports its measurements as CSV or DXF, in the space's own coordinates and the unit chosen here. Everything else here needs map coordinates.",
  'fly.local.exportSpaces':
    'The chosen measurements are in different spaces, each with its own coordinates. Switch to one space and export its measurements.',
} as const satisfies Record<string, string>;
