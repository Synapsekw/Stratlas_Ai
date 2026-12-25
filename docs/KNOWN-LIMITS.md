# Known limits

What Quadrion AI does not do yet, or does differently on purpose. Testing steps are in [TESTING.md](TESTING.md).

Current limits only; each is removed from this list when fixed.

## Data and positions

These limits were seen on the founder's own real projects in the data folder (not shipped; the bundled demos are synthetic).

- A real tank project's position on the map is approximate (the source has no survey position); flight start times are nominal, relative timing is exact.
- A real tower project's origin height is approximate (no survey control in the source).
- Video calibration is one constant offset per clip (orientation, position, time, lens): no bias that changes along a clip. On a real plant project, **Refine automatically** is weak (the edges rarely agree clearly on the plant); point pairs work.
- One take-off height per import batch: import flights that took off from different heights separately.
- A real plant project's sea level (93.56 m) is marked indicative; adjust it in the sun popover if the waterline looks high. A few light surf patches near the west breakwater read as land and show as flat patches on the water.
- In a real plant project, the first clip is 31.5 s long and the next starts 60 s after it, so between them the video window shows "No footage at this time". That is correct.

## Viewer

- Issue labels hidden behind the building can lag the camera by about a tenth of a second while orbiting.
- At night the point cloud keeps its daylight colours and takes no shadows.
- Point size cannot go below 1 px, so shrinking has no visible effect where points are already 1 px (a real plant project's overview, a real tank project from far out). At that plant overview, larger points merge into a coarser mosaic rather than separate dots.
- **Compare dates**: both sides show the surface colours, toe lines, legends and saved survey measurements of their own date. Measuring, drawing, editing a pile boundary, the swipe, the AI agent and video still work in the left (main) view only, and designs, the haul road and terrain overlays are drawn there only. If the graphics memory of the tier cannot hold the surface colours for the right view, that view keeps the photo and says so. On the **Low** graphics tier you get two maps or the swipe instead of two 3D views.
- **Split** with the 3D view beside the map: the map has no elevation or cut and fill colours of its own. It shows them only as a terrain overlay you computed (**Survey measurements**, **Terrain overlays**).
- With the right panel open on a 1440 px screen, the Labels and layers buttons move into the **More** menu.
- No Arabic translation yet; **Right to left** mirrors the panels only.
- A menu or picker that opens from a raised panel (the section view's chart, a floating card) is lifted above that panel by looking at the panels its button sits in. A raised panel elsewhere on screen that does not contain the button is not seen, so a menu can still open underneath it.
- Opening projects again and again from the project list grows the app's window process by about 4 MB per open for the first 80 or so opens, then by under 1 MB per open (one demo project: about 360 MB to 590 MB after 120 opens). The app's own memory, its 3D resources and its WebGL contexts stay flat; the growth is in Chromium's native memory (likely worker heaps or Blink caches) and is not traced further yet. Restarting the app frees it.
- The 3D view prepares the shaders of a new 3D Tiles tile, and of the view with the section or the cutaway switched on or off, before drawing them, so the view does not freeze. The tile, or the cut, therefore appears a moment later: a few frames with a graphics card; on a computer without one (software rendering) the picture can hold still for up to a few seconds while the rest of the window keeps responding. Opening a project and showing a layer for the first time still prepare their shaders while drawing: without a graphics card the whole window can stop responding for a moment then.
- In a 3D view or pane narrower than 640 px, the coordinates readout is hidden while the Volumes hint ("Click a pile…") shows: the two share the bottom corner and do not both fit. Widen the view, or hide the hint with Esc, to see the coordinates again.
- On a stage 420 px wide or narrower, the stage island drops its date steps (the arrows and the count) at rest. The date stays; step through the dates with Alt+Left and Alt+Right, or from the island's calendar.
- In **Split**, when one side is about 200 px wide, the compass can be drawn over the Volumes hint in that side's bottom corner. Drag the divider to give the side more room.

## Reports, packages and maps

- Report branding is one setting for all projects (no per-project override yet).
- The report template (`report/template.json`, filled by **Add to report**) lists measurements only: section entries in it are kept but ignored when printing (they come with a later wave). There is no template editor yet. When the template cannot be read, the report prints its default measurement list.
- Road project reports default to issue pages for all but the lowest level (a page per defect on a long road would be over 2,000 pages); pick **Every graded issue** to print them all.
- The street map under a site in 3D is flat: it lies just under the lowest model, point cloud, orthophoto or elevation model that is showing, and it does not follow the terrain (turn on **Terrain around the site** for a landscape that does). It is drawn as up to three nested pictures, so street names can be cut where two of them meet, and far from the site it is coarser.

## Builder

- The pipeline pack is not in the installer and updating the app does not update it: it is installed from its file (`pipeline-pack-<version>-<arch>.tar.gz`) in **Settings**, **Processing tools**, into `runtime` in the data folder, and must match the build. The app uses the newest pack there. The pack is not signed: the install checks every file against the checksums in the pack's own manifest, which catches a damaged file, not a forged one.
- **Outline** (mask assist) on a photo detection uses the pipeline pack's boundary model (MobileSAM, pack 0.5.1 or later); with an older pack the button does not show.
- In a real tank project (not shipped), the sample photos' GPS and gimbal tags are written from the delivered camera poses (the indoor drone logs no GPS in the tank) around the approximate tank origin; a real photo set brings its own tags.
- Cloud AI detection needs Cloud AI on and your own key; cost is an estimate from list prices.
- **A large GeoTIFF cannot be imported yet.** An ortho or DSM over 300 MB, over 12,000 x 12,000 pixels, or saved as a BigTIFF is refused with "This GeoTIFF is too large to import yet"; no tiling job exists for it. Reduce or split it in other software and import the parts. A smaller GeoTIFF is read whole and drawn as one picture of at most 4096 px on its long side.
- **360 video and ffmpeg.** A 360 camera file (`.insv`, `.lrv`) is stitched by ffmpeg. The pipeline pack brings its own (pack 0.6.0 and later) and the app uses it first; with an older pack or none, ffmpeg has to be on the PATH (on Windows `winget install Gyan.FFmpeg`, then restart the app) with the `v360` filter (ffmpeg 4.3 or later, a full build). Without either the import says so and adds nothing. A stitched H.264 MP4 up to 3840 wide is added without ffmpeg.
- **360 video: cameras.** Verified on Insta360 X4 files (one `.insv` with a video track per lens, and its `.lrv`). The X3 and X5 are expected to write the same layout, but no file of theirs has been tested. Clips that a camera splits over two files (X2 and older), GoPro Max `.360` and Ricoh Theta raw files are skipped with a message: export a stitched MP4 and use **Add 360 video**.
- **360 walks: a walk not processed yet is placed between its pins.** Until **Process walk** (`walk.process`) has worked out the camera's path from the video, a walk is placed straight between its pins in time, and after Save its row reads **Path not computed**. Chapter files of one long recording import as separate videos.
- **360 walks: where a walk is placed.** A walk is placed on a drawing or on the map (with a coordinate system). The 3D view is not a **Place on** surface yet. Pins show only for the walk being placed; other placed walks show their path and stills, fainter.
- **360 walks: poses placed before 24 Oct 2026 keep their old heights.** The 3D track now follows the real ground and a walk placed on the map records the 3D ground at its pins. A walk placed earlier keeps the heights it had (its track can float) until it is placed again.
- **360 walks: compare.** Two walks play side by side in the Split with a follower paired by nearest place or by time, **Link look**, **Swap lead**, a distance chip and detour bands. The pairing works on the placed track, not on image matching, so it is only as good as the placement. The compare state is not kept across restarts.
- **Moving a date: tracks and photos are moved, not turned.** When a date is lined up with a rotation, a spot-history track's bearings and the poses of photos and panoramas on that date are moved but not rotated.
- **360 walks: map pins cannot be dragged.** On a drawing a pin is dragged to move it; on the map, remove the pin with its cross in the strip and pin again.
- **360 walks are not on the project clock.** The 360 video plays on its own: the timeline, the other video pane and the position on the map do not follow it, and the compare of two walks (below) is the only place two walks play together.
- **Drone panoramas: stitching needs pipeline pack 0.7.0.** Spheres of a drone's own panorama mode are stitched by the processing tools; with an older pack the frames wait and **Stitch** says why.
- **Drone panoramas: no overlays yet.** Drawings, measurements, annotations and issues are not drawn on a panorama in this version.
- **Drone panoramas: placement is 1 to 3 m.** Without RTK a sphere sits where the drone's GPS says, so it can be off by 1 to 3 m on the map and against the 3D view.
- **Drone panoramas: sky above the top row is filled.** A sphere that does not reach straight up has the missing sky filled in, not photographed.
- **Drone panoramas: 16K needs a capable graphics card.** **High (16K)** is offered only where the graphics card can hold it; elsewhere **Standard (8K)** is used.
- **Drone panoramas: waiting stitches are lost on quit.** A panorama that is waiting to stitch when the app closes stays **Not stitched yet**; click **Stitch** on its row to start it again.
- **Drone panoramas: stitching again from a row is Standard.** **Stitch** on a row always makes a Standard (8K) panorama, whatever quality the import chose.
- **360 walks: a walk removed elsewhere can come back once.** A removed walk stays removed because its folder holds a `.layer` marker, and that marker does not sync. A computer that only received the walk by sync, and sees it removed on another copy before it opens the project, can make it a layer again once.
- **360 walks: a walk put back from `.trash/` by hand stays hidden.** Its folder still holds the `.layer` marker, so the app does not make it a layer again.
- **360 video: stitch.** The import's own playback copy takes the lenses as 195 degrees each, so faint seams show at the quarter lines, and it is not levelled. **Process walk** (`walk.process`, started by itself after the import when the pipeline pack offers it) writes a second copy stitched with the camera's own calibration and levelled from its gyro data; the pane plays that one while **Level horizon** is on. A walk cannot be renamed from the app yet.
- **360 video: processing.** `walk.process` is checked on a synthetic walk and on one Insta360 X4 walk of 82 seconds. Levelling removes pitch and roll only; the picture turns with the walker. In long, gentle turns the horizon can lean by up to about 3 degrees: the gyro and the accelerometer are blended so that the push of a turn is not taken for a tilt, and a slow turn sits between the two. It is won back at the next stop. A clip without the camera's motion data (a stitched MP4, or processing without the original) gets no levelled copy. On a laptop CPU decoding the two HEVC lens streams is the slowest part (about 4 to 5 minutes for the frames of an 82 second walk); whether a 15 minute walk stays within the 30 minute target is not measured yet. Under 60 % of the stills finding their place, or a walk under about 10 seconds, gives a path from pins only. Loops are not closed: a long walk that returns to its start may not meet itself.
- **Cancelling an import.** **Cancel** in the import panel stops the import as a whole, not one file. A 360 video being stitched stops at once and nothing of it is kept; a photo, drone clip or model that is in hand is finished first; files whose turn had not come are listed as skipped; what was already imported stays. A drawing whose pages had not been drawn yet is not added. A conversion already handed to the processing tools is cancelled in **Processing**, not here. Photos and models of an import that also holds a 360 video are saved before the stitch starts but show only when the import has ended. If the `ffmpeg` on the PATH is a package manager's shim and not the program itself, Cancel may only take effect when the stitch ends; the install the guide names (`winget install Gyan.FFmpeg`) is not a shim. While an import runs, a second import is not started and no message says so: wait for the first or cancel it.
- **360 video is not synced.** A walk travels inside a package, but its folder (the video, its stills, path and pose) does not reach team mates through a shared folder or the Team Server (hubs) yet.
- **Processing history stays on the computer.** The **Processing** drawer lists what this computer ran for a project's folder. A project that is moved or opened on another computer starts with an empty list. Its maps, runs and reports are unaffected.
- **Editing while a job saves results.** Install the processing pack that comes with this build so the app and jobs take turns saving the project manifest. With an older pack, wait for jobs to finish before editing the project or importing more files. Otherwise one save can overwrite another. If a save reports that the project manifest is busy, retry after the other save finishes. The backup in `manifest.json.bak` holds the previous version until the next save.
- **Deleting datasets and runs.** **Delete…** on a dataset, a group, a survey date or marked rows, and **Delete run** in Processing, move the files to the project trash (`.trash` in the project folder) with everything made from them; they are deleted for good after seven days or with **Empty project trash**. There is no Restore in the app yet: within the seven days, copy the entry's folders back into the project folder and replace `manifest.json` with the entry's `manifest.before.json` (data-conventions section 33).
- **Deleting on a shared project.** Other computers of a hub or Team Server receive a deletion as a change to the project only; their copies of the files stay until a later version cleans them up.
- **A deletion that could not be put back leaves a `held-` folder.** When a deletion fails and some of its files cannot be moved back (a file held open), they stay in a `.trash/held-...` folder, listed in its `removed.json`, and the message names it. The app never deletes such a folder, nor counts it in the trash size: move its files back into the project folder by hand, then delete it.
- Single photos cannot be removed from a photos layer; delete the layer and import the photos you want again.
- Undoing an Accept all in the Issues register leaves its detections accepted; undo it in the detection review to put them back to waiting.

## Release

- Unsigned build: SmartScreen warns on install. No automatic updates: install over the previous version. Store submission waits for M7.
- Old video files are kept in `video.before-1080` folders in the two real reference projects in the data folder (about 0.6 GB): delete them once you are happy with M5.

## Change, modelling and local AI (M8)

### Change between dates

- Change is found only where both dates have data; outside the overlap nothing is reported.
- Change on dates that are not registered is refused: more than 2 px (orthos, surfaces), 5 cm (point clouds) or a 5 cm height offset (surfaces) apart. Use **Line up dates** to correct a sideways gap; there is no setting in the app for a larger tolerance.
- Line up dates: manual point picking is not available yet.
- Line up dates moves, turns and scales a date in the ground plane (up to 1 degree and 1 %). It does not change height.
- Point clouds move with a line-up but don't turn: in the viewer, in 3D Tiles and in point-cloud change, which refuses a turned pair.
- Items drawn on a point cloud (antennas, RF grids, sightings on cloud layers) turn with their date, while the cloud under them only moves, so on a turned date they can sit a little off the cloud. The pipeline's telecom merge step and the tower hint use the shift only.
- The surface change and survey jobs turn a point cloud with its date, while the viewer shows that cloud shifted only.
- Asset measurement (the engineer job) reads point clouds with the shift only; meshes take the full line-up.
- Panorama headings, photo orientations, video direction keyframes and the clip path, and antenna and RF azimuths aren't turned. A video clip follows the move at the pivot.
- Vector change is skipped for a turned pair in a project without a coordinate system, and the app doesn't show a note about it yet.
- The line-up preview of a date that is already turned is slightly stretched.
- A 3D Tiles set built before a line-up stays at the old place on the globe until you build it again.
- A change result made before a line-up keeps the old place. It is marked out of date: use **Run again**.
- A site picked on the globe that isn't the open project draws its imagery without its line-up.
- A point cloud exported as COPC from a lined-up date is written at its file position. It doesn't carry the correction. The same goes for a GeoTIFF or COG ortho or DSM, a vector and a video exported from a lined-up date with **Export...** on the dataset: the files are copied as they are, with no sidecar that says the correction. Survey exports of surfaces, orthos, clouds and measurements do carry it.
- Survey compare uses the scope a measurement has on disk. After changing a measurement's scope, save before you compare.
- A build from before line-up shows the date at its file position and drops the line-up on its next save.
- A build from before the turn (0.21) applies the shift only and drops the turn when it saves the project. Compare then shows the dates off, and **Line up** restores it.
- The background check needs the pipeline Python. With an older pipeline pack installed, measuring doesn't work: the step says it couldn't measure, and the background check stays quiet.
- When one date has several orthos, the first one is measured.
- On small images the largest gap that can be measured drops below about 60 m. Quadrion refuses rather than guess.
- The swipe preview in the step only shows imagery for orthos processed into Quadrion's own tiles. Other orthos and DSM-only dates show an empty preview, but the line-up still works.
- If the date that stayed in place is moved later, dates lined up with it earlier don't follow. The background check measures them again and offers a new line-up.
- The change thresholds are the defaults (`Settings.change`); there is no Settings page for them yet.
- Issues marked only on photos or frames (no 3D sighting) are not matched across dates, so they are never **Resolved** or **Grown**.
- An issue is **Resolved** only when photos of the later date cover its place; other later layers do not count, so it shows **Not seen**.
- **Make issue** is not offered on issue changes; **Confirm** links the two issues instead.
- Imagery change does not read PMTiles orthos, and very large orthos are compared on a coarser cell.
- Imagery change areas are always **Changed**: they are not split into added and removed.
- Surface change from COPC point clouds (through PDAL) is untested on real data.
- Surface change reports a height offset between the dates under 5 cm but does not correct it.
- A change heat map layer counts for both dates until it is given a survey date (**Belongs to date...**).
- A layer a pipeline job writes (maps from photos, a converted point cloud, a DXF plan, the pages of a PDF, SVG or WebP drawing and the like) is not dated when it arrives: give it a date with **Belongs to date...**.
- Files of several days in one import all go under one survey date, the day most of them carry. Import them in separate batches to get one date per day.
- When two windows import flights of the same day at the same moment, both pick the same photos layer id, so the second flight's photos join the first flight's layer. Nothing is lost, but the two flights' photos cannot be re-dated separately in the import card.
- Nearest-neighbour distance overstates change on sparse clouds, and between clouds of very different density.
- Surface change from a sparse point cloud (a few points per square metre) averages roof and wall points into ground cells at object edges: on the demo change site its volumes are up to a third off, against a few per cent from the height grids. Use a DSM when there is one.
- On sparse clouds, cloud change misses small low changes (the demo's new excavation) and reports small extra regions where the later survey sees faces the earlier one did not.
- Detections count per place on the ground only on posed photos and assume flat ground at the project origin height; on sloping sites one thing may count as two places.
- A model part counts as changed when 1 m2 of its surface, or 1% of it, deviates by more than the threshold (5 cm); the 1 m2 rule is a working default.
- A horizontal shift on flat ground is invisible to cloud change: the points still lie on the same plane.
- A moved object shows as two cloud change regions (new where it is, gone where it was), not as one move.
- The cloud registration check reads only a 40 m square at the centre of the overlap.
- Model change samples 50,000 points of each model; on large models it is slow.
- The cloud change distance under the pointer shows in the main 3D view only.
- The Frames pane assumes flat ground: **Line up the ground** does not line up tall objects.
- Video frames are not compared by **Find changes in matched frames** (`change.frames`): photos only.
- While a clip plays, the Frames pane shows still frames of the other date, not a second video.
- The video of the demo change site is small (384 x 216 pixels, 2 frames per second).

### Drawings

- Drawings come in as PDF, PNG, JPEG, WebP, SVG, TIFF and DXF. No DWG and no IFC: both need a converter from another company. Save a DWG as DXF or PDF, or as a PNG picture.
- A PDF, a picture or a scan is a picture of the drawing: it has no line work to snap to and no parts for the model builder. Only DXF drawings have those.
- A picture drawing has no position until you place it, so it starts hidden in the 3D view and on the map and marked "not placed". It opens side by side straight away.
- PDF pages keep their white paper. Over the site, use the opacity slider to see through it.
- A PDF with several pages asks which pages to bring in and proposes the first one. One import takes at most 20 pages; import the file again for more.
- Pictures above 8192 pixels on the long side are scaled down to it. A picture above 144 megapixels or 300 MB is refused, as a plain raster import refuses it, and so is a picture whose size cannot be read from its file; save it again, smaller, first. A PDF page too detailed to hand over at full size is drawn at 70, 50 or 35 percent, and refused with a message when even that is too heavy.
- A site point for placing comes from a click in the 3D view, a click on the small map in the place strip, or a typed coordinate. Clicking the main map does not work for it.
- Side by side, the drawing pans and zooms by itself: it does not follow the 3D view or the map.
- Opacity and **On top in 3D** are remembered on this computer per project. They do not travel with the project or a package.
- Until you move the opacity slider, a drawing is solid in the 3D view and at 75 percent on the map; after that one value applies to both.
- **A PNG used as a model's texture is not a drawing.** A PNG picked together with an OBJ model that uses it as a texture is left out of Drawings for that reason.
- Drawings do not show on the Globe. On the map a drawing always lies over the orthos; among themselves drawings lie in the order they were first shown, and that order cannot be changed.
- **On top in 3D** draws a drawing over models, point clouds and the ground imagery. The selection highlight, outlines, camera symbols, measurement lines and labels still draw over it.
- A drawing that is hidden is not loaded: its picture is fetched the first time it is shown in the 3D view or on the map, so it appears a moment after its eye is clicked.
- Importing the same picture or PDF again adds a second drawing; importing a DXF again replaces it. A DXF with the name of a picture drawing comes in under the next free name (`site-2`) through **Add data**; the model builder refuses it and asks for another file name.
- Closing the app while the pages of a PDF are being drawn leaves the copy of the PDF in the project folder under `drawings/`, without a drawing. Cancelling the page question, or a file that cannot be drawn, leaves nothing.
- A phone photo brought in as a drawing ignores the rotation its camera recorded, so it can come in on its side.

### Models from drawings and point clouds

- Parts come from DXF drawings only. A DWG has to be saved as DXF first; a PDF or a picture is a drawing to look at and place, without parts.
- Parts are edited by numbers only: no drag handles, no overlay of the fit residual on the cloud.
- Straight pipes only; tank roofs are flat or cone.
- Arcs in DXF polylines (bulges) are drawn straight, and block arrays bring in only their first copy.
- Built models are not checked with a glTF validator.
- Fitting parts to point clouds is untested on real scans.

### Local detection

- onnxruntime-node ships a macOS binary for Apple silicon (darwin arm64) only, so Intel Macs have no local detection.
- Local detection checks photos only, not video frames.
- The licence box is ticked before the model card is shown.
- The memory the model runtime uses is not capped.

### Local vision-model detectors (Analytics pack)

- Detectors run only on Windows with an NVIDIA graphics card from the RTX 20 series or newer (compute capability 7.5), a driver of version 580 or later, at least 8 GB of video memory in total and 6.5 GB free when the run starts. There is no CPU fallback and no Mac version.
- The Analytics pack is about 6.9 GB archived and 7.3 GB unpacked, and it is a separate install from the pipeline pack (**Settings**, **Processing tools**, **Analytics pack**). A pack built with `--no-model` is for testing only and cannot be installed. Until the publisher key exists, every Analytics pack is unsigned and the app asks before installing it.
- A detector run waits while photo processing (align, georef, products) or another detector run is using the graphics card, and photo processing waits while a detector run uses it. The model server stops as soon as nothing is running or queued, so each run pays the start-up time (seconds when the model files are in the disk cache, up to two minutes from a cold disk).
- Detectors find what their written prompt describes, one class per detector. Open-ended detection ("find anything unusual") stays with the cloud model; the local route does not replace it.
- Scores are the model's own confidence and are not calibrated. Results are drafts for review, never accepted automatically. A run keeps every candidate, so lowering a run's bar in the review shows the weaker ones without running again.
- One detector ships so far (corrosion on metal, experimental). Building your own detector, sharing detectors beyond import and export in Settings, learning suggestions and dataset export are not in the app yet.
- Detector runs need processing tools 0.28.0 or later; an older pack is refused with a message to update it.
- The review history (hit rate, misses, suggested threshold) stays on this computer. A miss is recorded when a person draws a box of a detector's class on a photo that detector looked at. A box drawn and then deleted, or relabelled to another class, keeps its miss. When a class is created from a detector's suggestion, its id differs from the detector's class, so later hand-drawn boxes of that class are not counted as that detector's misses.
- A run's date in the review strip is the UTC date, so a run just after local midnight east of UTC shows the day before.
- If several layers start and some are refused, the refused ones are listed but cannot be retried on their own: start them again from the dialog. Opening the dialog again while the model is still loading and pressing **Start** can start the same photos twice.
- Import and export of detectors take the file path from the app window; main does not yet check that a retried import is the file it read first.

### Local AI agent

- Local model quality and speed depend on the person's hardware; without a graphics card an answer can take tens of seconds.
- Vision support of a local model is guessed from its name.
- Token counts for local models are estimates (characters divided by 4).
- A model server on this computer (`localhost`, a `127.` address or `::1`) is trusted as local, also on an offline-only workstation. The app does not check what that server does with a request: one that forwards to another machine sends the data there.
- Ollama may serve a smaller context window than the model's maximum; pick **Compact** for small contexts.
- Tested against a simulated server only; real Ollama, LM Studio and llama.cpp servers are not yet tested.

## Team, history and sync (M9)

### History and audit

- History shows only inside **Edit issue** on the issue card; packages opened in the player show no History, and change items, detections and model parts have no History tab yet (their changes are in the **Audit trail**).
- **Restore** in History puts back issue fields only, and the entry it writes reads "Edit F01" rather than "Restore".
- Edits made outside the app (an older build, a hand edit in Notepad) are found at the next write of that file or the next open of the project, not the moment they happen.
- The journal cache (userData `journal-cache/`) keeps a snapshot of every journaled file, so those JSON files take about twice their size on disk.
- When the credential store (Windows Credential Manager) cannot be used, changes are recorded without a signature. **Verify** says so, and in a shared project the other copies hold those changes in quarantine until an owner applies them anyway.
- Signed checkpoints are written every 500 changes and at each audit export, not yet at every sync or exchange file.
- Fork detection is proven on the golden fixtures only; a copied folder that kept writing in an unusual way may be reported as a gap or an order problem rather than a fork.
- The history of a private project cannot be switched off from the app yet (`journal:setEnabled` exists, with no button).
- Read-only customer packages select supported project files and referenced assets. They do not redact the contents of a finding, picture, video or report. Review those before delivery. Export older packages again to benefit from the new selection rules. Turn off **Read-only player** only for a working archive. It can include private work such as saved chats and extra project files.
- Customer packages do not yet carry the signed audit summary, and the package export has no **Include full history** choice (`PackageHeader.journal` is in the contract only). Packages carry no member list.

### Identity and members

- The Credential Manager entry of the device key is named after the app id (service `ai.synapse-solutions.stratlas...`, account `device-signing`), not "Quadrion AI device key" (the app id still ends in `stratlas`, so entries made before the rename keep working).
- Identities are self-asserted by default ("Unverified"); an owner certifies a card after checking it with the person. There are no accounts until M10.
- One device key per profile and computer: a lost computer means revoking its device and adding the person's new one. History before the revocation stays valid.

### Review workflow

- The review area (assign, comments, approvals) is inside **Edit issue** on the issue card, and on change items in the Changes panel. Detections, model parts and the register have no review columns yet, and there are no bulk approvals.
- Approvals need a shared project; a private project keeps the status buttons as in 0.8.
- A local edit that makes an approval out of date returns the issue to **Reviewed** while the issue is open in **Edit issue**; after a merge the status is set from the approvals at once.
- The status after a merge is not checked again against the order of statuses (`canTransition`).
- No email or push notifications: **My work** is in the app only.
- No real-time co-editing: people see each other's changes after a sync, not as they type.

### Merging and conflicts

- Roles in exchange-file and shared-folder mode are tamper-evident, not enforced: a change beyond a person's role is held in quarantine on every other copy, but anyone with write access to the folder can still edit its files (seen as "Changed outside Quadrion AI" in History). Only the team server enforces roles.
- Detections without ids (passes made before M9) merge per pass: the last writer of the whole pass wins.
- The Team dialog lists incoming layer and capture changes recorded in history only. They are not applied to `manifest.json` yet. When it lists a missing review file, restore the file to the project, then sync or import the exchange file again. A later local decision can supersede the waiting decision.
- Two issues made from one change item on two copies are not offered for merging; merge them by hand in the issue register.
- The merge runs in the main process, not in the data process or a worker; 10,000 incoming changes on a 5,000-issue project take about a second.

- Class changes travel with the project settings as one record: when two people edit classes at the same time, the later change wins for the whole class list.

### Exchange files and shared folders

- Exchange files are limited to 2 GB (store-mode ZIP, no ZIP64). Send changes only and move large files through a shared folder or a USB copy of the project.
- **Export changes** offers all changes or changes since a date (from midnight on this computer); there is no "since what I last sent to this person" choice yet. The other copy skips what it already has.
- Encryption is by passphrase only (scrypt, AES-256-GCM); encryption to the recipients' keys comes after 1.0. Hashing and scrypt run in the main process.
- Reply files from the free player (client comments and acceptance from a customer package) are not written yet.
- Cloud-drive folders (OneDrive, Dropbox) as a hub: files the client keeps online only (files on demand) delay reads until they are downloaded; a read slower than 20 seconds counts as "Folder offline" and the next sync tries again.
- Automatic sync runs every 15 minutes and when the window gets focus; it does not run right after each save, and the interval has no Settings page yet.
- The library shows no team badge (mode, unread, conflicts) on a shared project.
- Compare-before-write is a check, then a rename: a save that lands between the two can still be replaced, there is no lease file, and the edit refused with "... was changed by someone else since you opened it" is lost when you click **Reload**.
- `.aio` packages keep their existing encryption (WinZip AES, PBKDF2-SHA1 with 1,000 rounds); exchange files use scrypt.

### Large files

- Hashing of project files runs in the main process (paced to 100 MB/s), not in a worker; indexing a 20 GB folder during playback has not been measured yet.
- The download cache cap (50 GB by default) has no Settings page, and there is no **Free space** button yet.
- Potree 2 clouds and kit image pyramids register only their entry file.
- A layer whose file is not on this computer can still log "could not be loaded" in the developer console; the layer itself shows the "Not on this computer" card.

### Team server (preview)

- A preview: not covered by the 1.0 support policy, and no external security test yet.
- No S3-compatible blob store (files stay on the server's disk), no web interface (command line only), one server process per database.
- The Postgres store is tested in CI only, not run on the development workstation.
- Files are not kept apart per project on the server, and clients cannot download shared packages from it yet.
- The app shows no live server status. Connecting needs the credential store: without it this computer has no device key.
- A server certificate renewed by a CA the computer trusts is not accepted on its own yet: forget the server and connect again with a new invite code.

## Photogrammetry, Globe and 3D Tiles (M10)

### Processing photos

- Photos are processed by ODM (OpenDroneMap), which runs on Windows x64 only; other computers can open the results but cannot process photos. Dense matching uses an NVIDIA graphics card when one is present and the GPU setting is on auto, and the CPU otherwise.
- The photo pipelines need pipeline pack 0.8.0 or later and the ODM engine installed from Settings, Processing tools. The pack still carries pycolmap and OpenCV wheels for 360 walks, and conda-forge's PDAL. The macOS packs (PDAL's copy step and the Apple silicon wheels) are parked and proven in CI only.
- The pipeline pack contains GPL components (CHOLMOD and SPQR in pycolmap for 360 walks, the prebuilt GPL ffmpeg in `tools/ffmpeg`, untwine in `tools/pdal`, and OpenCV's FFmpeg build in the parked macOS pack): a distributed pack is under the GNU GPL version 3, and whoever receives it may ask for its source, our pipeline code included (founder decision of 8 Oct 2026). The app and the Team Server are not affected.
- Heights from the drone's GNSS follow its altitude datum unless a geoid grid is installed (no EGM2008 or EGM96 grid ships yet); use ground control for absolute heights.
- No automatic target detection: every ground control mark is placed or confirmed by a person. The marker's own predictions use a pinhole lens without distortion (a few pixels off).
- Before ground control adjusts a run, its cameras follow the drone's GNSS: without RTK they sit tens of metres off the survey's height datum. The marker therefore places a point by its own marks once it has two (the ring is then on the target), and before that by the marks of the other points or, with no mark at all, by the model's ground level under the photos that look down: a search ring of 80 pixels, with the target usually inside it but not at its centre. A site whose ground control is far above or below most of the ground in the photos gets poorer first rings.
- Predictions that `photo.align` itself writes into `gcp.json` (only when the ground control was imported while the alignment was still running) take precedence until a point has two marks. They are placed on the model's own ground, so every photo that sees a point is offered; with a flight without RTK the ring is wide, and the target sits beside its centre by the flight's GNSS error.
- TIFF photos in folder runs cannot be shown in the marker (JPEG and PNG can).
- Photogrammetry runs in ODM, which the app downloads from Settings, Processing tools, on Windows x64 only. CI's pipelines job runs the pipelines against a fake ODM on synthetic sets, and the photo e2e specs keep their stand-in pipelines. The real check is opt-in: `tools/odm/probe.mjs` (installs and measures a real ODM) and `python/tests/test_odm_real.py`. Both need a real ODM and take minutes to hours; neither runs in CI.
- A control point is left out as an outlier only when the other points can tell. A wrong position in plan is named from five control points on; with four it stays in. A wrong height alone is named only on larger sets (about ten points), because a model that has not seen ground control has heights that are bent by decimetres. A point that is not named stays in the adjustment and shows in the residuals of the control points: read them.
- With ground control, a block of nadir photos from one height and without RTK still leaves the focal length 2 to 3 % loose: the ground is right (checkpoints within about one ground sample distance), but a height above the control (a roof, the top of a stockpile) can be off by that share of it.
- Without ground control, a small block of nadir photos at one height can carry a uniform height bias of about a metre (focal length and height trade off); add ground control or oblique photos.
- **Processing accuracy report (PDF)** shows in the Exports menu of every project; without a processed run it answers with a message instead of a file.
- The bundled photo demo is a small 13-photo block: only three of its nine surveyed points are in enough photos to mark, and it has no oblique photos.
- Fisheye and spherical cameras are not supported; oblique close-range sets are untested.
- ODM textures its own mesh. The **Quick** preset (ODM's fast orthophoto) builds no full 3D model, is weak on buildings and has no true-ortho on tall structures.
- No LiDAR processing from raw scans.
- The agent's **process_photos** reads a photos layer only (no folders), takes the project's coordinate system and picks the survey date as the dialog does by itself.

### OPF

- Import reads cameras, calibration, control points, the sparse cloud and products, but no meshes. Uncalibrated photos bring their positions only.
- Export writes the sparse model, not the dense cloud. Tested against the specification's examples and our own exports, not yet against Pix4D itself.
- Vertical CRS heights are taken as they are, without conversion; a point cloud can be moved with a height offset or Drop to ground (see "Cloud heights and Drop to ground").

### Globe

- The Globe is for overview and navigation: no editing tools, only a distance and area read-out on the ellipsoid.
- A Globe measurement is temporary: it is not saved and cannot be added to a project or a report. It is written in metric units (m or km, m², ha or km²) whatever a site's settings, because the Globe has no site open.
- No geoid grid ships, so terrain heights on the Globe are not corrected to the geoid.
- Processed maps (orthophotos, shaded surfaces and change heat maps) show for the open project and the site you pick, not for every site at once. COG-only and plain-image rasters and the cloud change result are not drawn on the Globe. Sites have no footprints and there is no date filter.
- A new orthophoto or change heat map made by a job while the Globe is open shows only after the sites are read again: leave the Globe and open it again.
- Cloud change (`change.cloud`) on photo-processed surveys needs the Standard preset or higher. The Fast preset makes only a sparse cloud, so cloud change finds no regions on it. A grid that adapts to the cloud density would lift this.
- The agent's **show_on_globe** ends the agent's reply: the agent panel belongs to the project view and closes when the Globe opens.

### Imagery, terrain and 3D Tiles

- No world imagery or terrain ships in the installer and there are no pack downloads yet: imagery and terrain come from packs you build or import.
- The bundled region imagery is 10 m (Sentinel-2 class), not sub-metre, unless you import your own.
- Customer-licensed imagery and terrain travel in a package only when you tick them, cut to the site.
- 3D Tiles are written as uncompressed glTF (no Draco, KTX2 or Meshopt), and are not checked by the official validator.
- Converting a point cloud to 3D Tiles holds the whole cloud in memory; compressed COPC input needs PDAL.
- A tileset has no visibility toggle in the layer list, and an issue placed on a tileset may not resolve after the project is reopened.
- An imported tileset in a local frame (or placed only by a region bounding volume) stays hidden: placing it on the map is not built yet.
- The Globe has its own copy of the Terrarium height decode (about 40 lines) rather than sharing the site view's.

## Surveying (M11)

### Coordinates, geoids and calibration

- The global EGM96 and EGM2008 geoid grids are not bundled in the pipeline pack yet (0.5.4). Until they are, orthometric heights need a geoid pack; a height that needs a missing grid is refused with the pack's name ("Showing heights on this site needs the ... geoid pack, which is not installed."), never shown on the ellipsoid and never downloaded.
- Regional geoid grids (AUSGeoid2020, GEOID18, OSGM15 with OSTN15, NZGeoid2016, CGG2013a) come only as optional geoid packs, built from PROJ-data files with `tools/maps/geoid-packs.mjs`, or imported by you (**Settings**, **Offline maps**, **Geoid packs**, **Import geoid grid**). An imported grid must be a classic GeoTIFF or a GTX in longitude and latitude; BigTIFF is refused. Its licence and attribution are what you state; the app does not check them.
- Calibrations are imported from Trimble JobXML (`.jxl`) and from 12d parameters typed into a small key and value text file, or computed from point pairs. Trimble `.dc` is refused (no public specification of its records); Trimble `.cal` is not read (closed). Point pairs share one kind of global position (all WGS84 or all grid); a mix needs two files.
- JobXML sign conventions (rotation, and which coordinates the inclined plane uses) are checked against synthetic files only; the importer keeps the reading that reproduces the file's own residuals. Check it against a real controller job (TESTING, stage M11).
- Contour intervals, overlay ranges and station fields are typed in metres whatever the site's units.

### Formats and interop

- No DWG, IFC, TTM or Trimble machine-control files (`.vcl`, `.dsz`, `.svd`, `.svl`): none has a public specification or an agreement with the vendor (M11 decisions 1 and 2). Save DWG as ASCII DXF. The path to machine control is LandXML (or DXF) into Trimble Business Center, which writes the machine files.
- 12da is read and written from 12d's public description of the format ("12d A File Format"); it is tested against our own files, not yet against files from 12d Model itself.
- Alignments: horizontal geometry (lines, arcs, clothoid spirals) with station equations is read and written; vertical alignments (profiles) are not.
- **Import design** lists a file's layers from a quick look at it (files up to 64 MB; for a larger one the layer names are typed). Units the file states are always used; a units choice applies only to a file that states none.

### Volumes, designs and views

- The stockpile kit no longer computes volumes: its piles are volume measurements on the survey engine. A pile from a project made before the change keeps the kit's figure as a stored result, "From an earlier version (kit, <base>)", until **Recompute with the standard base** is chosen; the kit's `tin` base (a smooth membrane over the toe) has no engine equivalent, so the recomputed figure (**Toe surface**, a triangulation of the toe line) can differ from it. The kit's 3D volume bodies and base plates are no longer drawn, and the **Volume bodies** control (Lifted, In place, Hidden) and the kit's section line between surveys are retired: an opened pile shows the pile look (a red surface over a blue base in a glass box) on the base of its measurement, and a profile is cut with **Cross-section**.
- A project is marked for kit piles when a stockpile build starts from the pipeline dialog or the new project wizard, and only when that project is the one open. A build started for another folder is not marked: if it ends while that project is closed and nothing was saved there, its piles open with the build's figures carried as from an earlier version.
- A kit pile measurement you delete stays gone when **Detect piles** runs again: the project history records the deletion, and a pile found in that place is not added again, a new pile heaped there later included (draw it with **Draw volume**). Only in a project whose history is switched off or cannot be read, or whose history began after the pile was first added, can a deleted pile come back: a pile is known by its outline, not its number, so one with no measurement over it is added.
- **Detect piles** is offered only while the project has no pile yet, and only in a project made with the **Survey data** page of the new project wizard: it reads the one or two survey dates entered there (the first two of the project), never a date added later. In every other project, and for later dates, the piles are drawn by hand with **Draw volume**. Detecting piles on three or more dates waits until after the feature freeze.
- The kit's boundary editor is retired: a pile's outline is edited with the measurement's vertex editing, which edits one outline for every date. Editing a pile's toe on one date only is no longer possible.
- A volume has no ± from the survey's accuracy. The only ± shown is "± across bases", which says how far the figure moves between the bases that suit a pile, not how accurate the survey is. A ± from the vertical accuracy of the survey waits until after the feature freeze.
- **Swipe** (**Tools**, **Volumes**) works only in an older stockpile project (one whose surveys the **Volumetric survey** job built) with two survey dates, in the 3D view, and compares the first and the last survey; elsewhere the tile is greyed out with the reason. Swipe in every project and between any two dates is not built.
- The volumetric report is not rebuilt by itself when a survey is added. Open it again (**Reports**, **Customer reports**, **Open volumetric report**) and export: it reads the latest dates, takes its pictures again because the data changed, and keeps your texts.
- The volumetric report's pictures are always taken as a whole set, at export or with **Take them now** above the preview. Retaking only the pictures of the piles that changed is not built, so an export after any change takes longer the more piles the site has; the card shows the progress and **Stop taking pictures** ends it, saving nothing and writing no file. Once the card reads "Writing the PDF" or "Writing the HTML file" the export can no longer be stopped.
- The volumetric report keeps at most 512 pictures. With two survey dates that is 7 site pictures and three pictures each for 168 piles (with one date more piles fit, with three or more a few less). The piles past that, the smallest by volume, still have their card and figures: their photos are cut from the site photo, and the card says "No 3D picture: the report pictures the 168 largest piles" (with the number that fitted).
- The volumetric report's HTML file is at most 15 MB. With many piles (from about 70) the pile pictures are made smaller first, then the site pictures; if the file is still too large the export refuses and says to export a PDF, which has no such limit.
- In the volumetric report the 3D picture of a pile always shows the latest survey, also for a pile filed under an earlier date. The earlier survey is shown by the "Before" photo and the profile's second line, not in 3D.
- The volumetric report keeps its totals equal to **Project**, **Volumes**. A pile without a volume is listed as "Not computed" and is in no sum. A pile with a negative volume stays in the site total and lowers it, with a note on its card. A pile at or under zero prints no tonnes in its table row, on its card or in its row of the HTML file's interactive view, while the site's tonnes total still adds them, as the app's own total does. The interactive view's **Download CSV** follows the same rule: such a pile's tonnes cells are empty there, and the material and total rows are the app's. The app's own stockpile inventory CSV (**Project**, **Volumes**, **Export**) still lists the tonnes as computed. Two piles whose outlines share half or more of the smaller one get a warning under the summary table that the total may count the same material twice; the report does not take either out, and piles that overlap by less get no warning.
- In a package the volumetric report exports with the pictures the package carries: a package cannot take or save new ones. When they may not match its data (the data changed after the pictures were taken, or the package was made before this version), the line above the preview and a message after the export say so. A package with no report pictures does not export the report and says why; export the report once from the project folder, then make the package again. Making a package does not refresh the pictures.
- After this update a report's first export retakes its pictures once, also when nothing changed: the 3D picture of a flat pile now has a low box, and a set taken before counts as stale.
- In the volumetric report the 3D picture of a pile with no relief above its base (flat, or under its base) shows a low box, 6 % of the pile's size tall. The pile opened in the app keeps its taller box.
- The pictures in the volumetric report's HTML file need scripts enabled in the viewer. Where a viewer blocks scripts they stay empty: use the **Export PDF** file for such a reader.
- Volume figures, the volume over time and the spread across bases are checked against synthetic surfaces and the demo projects; a check against a real job's volumes (and against another tool's figures for the same job) is still to come.
- **Cut & fill** under **Layers & display**, **Surface and piles** colours the two surveys picked (**From** and **To** in the **Cut & fill** pane of **Project**, **Volumes**, or the dates strip's **Compare** band) with the survey engine's whole-site difference. A date without a prepared surface (or an engine that cannot compare) is coloured from the kit's own site heights of those two dates instead; the 3D swipe (**Swipe** under **Tools**, **Volumes**) still compares the first and last survey.
- The dates strip under the stage shows only with two or more dated surveys. In a project with video it shares the bottom bar with the footage timeline (**Dates | Footage**, remembered per project); it opens on the dates only when the project has stockpiles. A survey without a date is left out of the strip, the player and the dated densities.
- Nothing is estimated between surveys: while the dates play, every figure is the last survey passed's. The map crossfades the two surveys' photos; the 3D view switches from one survey to the next halfway (Crossfade) or at the next survey (Hold), never blended. **Swipe** between surveys during playback exists only in an older stockpile project (see the Swipe bullet below).
- A density set from a survey date applies from that date until the next one; the dates before keep theirs. An older build of the app reads only the newest density and shows it for every date. **Calibrate from weighbridge** is not built, and a weighed tonnage typed in the calculators is not saved with the project (a note under the field says so).
- **Cut & fill** inside the piles counts the change within each pile's outline between the two surveys; it can differ from the change of the inventory (a pile's volume over its base), and the pane says so when the inventory change is smaller.
- Terrain overlays (contours, gradient, elevation, shaded relief) draw on the 2D map only, not in the 3D view.
- Survey surfaces are prepared in the background when a writable project opens (Settings > Processing tools, **Prepare survey surfaces when a project opens**, on by default; listed in Jobs, where you can cancel it). Nothing is prepared for a read-only project or package, without the processing tools, with the setting off, or after a cancel until the project is opened again: chips then offer **Prepare**. A date with neither a DSM nor a point cloud has no elevation.
- On a survey with no prepared surface yet, a measurement's terrain area and terrain length are read from the 3D view, one point at a time. A large area can show **Computing** for minutes. The window keeps working meanwhile. Preparing the survey's surface makes the read immediate. A faster 3D read (a search tree over the terrain mesh) is a follow-up.
- Designs in the views: alignments have no vertical geometry, so they are drawn on the terrain; the 3D view labels at most 300 stations of an alignment (every few at a short interval). A surface layer shows on the map as its outline only.
- Hydrology results show on the 2D map only.
- If the comparison engine stops (an error inside it, or an answer it cannot hand over), the measurement says why and **Recompute** starts a new engine with the same project; no restart is needed. Running out of memory on a very large comparison has not been tested: it may close the window instead.
- Packages (player mode) show the survey measurements, sections, overlays, comparison results, designs, QA status, hydrology runs and haul-road results read only. Nothing is saved there: a section cannot be downloaded, a stale result stays stale, and the survey exports are not offered; a kit pile shows its carried figure. The volume over time is worked out in memory when the package is opened, and never written.
- The DTM filter presets (equipment, vegetation, structures, everything) need a point cloud layer and PDAL in the pipeline pack; without either, the button in **Cleanup and crop** is greyed out with the reason.
- **Suggest boundaries** and **Snap to ortho edges** need the pipeline pack with its boundary model (MobileSAM: pack 0.5.1, or a 0.5.0 built after 10 Oct 2026); an older pack has none and the buttons say so. The app never downloads the model.
- The outline comes from the ortho alone (not the DSM): shadows and vehicles on a pile can pull it off the toe, and where two piles touch the first draft often runs around both (one **Remove area** click on the other pile usually fixes it). It is checked on synthetic piles only; your real orthos are the next check. Treat every draft as a suggestion.
- **Suggest boundaries** reads tiled and image orthos (`kit-pyramid`, `image`); a COG or PMTiles ortho is refused with the reason. One outline per draft, without holes; **Add area** and **Remove area** clicks steer it, and there is no undo of a single such click (**New outline** starts again).
- The AI cut and fill breakdown is the rule-based regions of **Find cut and fill regions** with their boundaries snapped by the model; the model does not find regions by itself.

### Hydrology and haul road

- Direct rainfall is a simplified model: a local-inertial 2D solver on a regular grid (2, 1 or 0.5 m) with one Manning's n and one constant infiltration rate for the whole area; no pipes, culverts or buildings.
- Hydrology runs read at most a bounded number of cells: flood to level 25 million, runoff and catchment 4 million, direct rainfall 4 million. A larger surface needs a **Region** (an area or volume measurement); the region is its bounding box clipped to the surface, so cells outside the polygon but inside its box count too.
- Hydrology is checked against analytic truths (a bowl, a V-shaped catchment, a tilted plane); WhiteboxTools is not used as a second opinion.
- A haul-road centreline is a design alignment, a design polyline or a drawn line; proposing one from the surface is not built.

## Engineering models

- An engineering model is a review aid: not fabrication-ready and not an as-built survey. Rules fill what the sources do not show, and every value says whether it was measured, observed, inferred or entered by you.
- A model made from photos only, without a known dimension, has a provisional scale: its lengths are not true metres until you enter one dimension. Photo GPS positions are camera positions and are never taken as the asset's position; such a model is placed provisionally.
- Measuring an engineered asset requires processing tools 0.13.1 or later. Older installed packs are refused with an update message; saved models are not repaired automatically. Start a new run to measure again with the repaired tools.
- A known reference height wins over an automatic height and remains a reference, not a scan measurement. Dense clutter and partial scans can still leave the shaft dimensions uncertain; check the region, proportions and component counts against the sources.
- Distinct antenna groups preserve their own types, sizes, levels and bearings, but the available component templates still approximate the equipment. A syntactically valid model file is not proof of an accurate model.
- Point clouds in COPC format are read through PDAL; that path is not tested on a computer without the PDAL tools.
- The check that photos show the same asset uses colour and camera distance only; two similar structures can pass it.
- Meshes used as a source are sampled for their shape only, without their colours.
- In the 3D view an engineering model draws its components separately (about 1.7 draw calls per component); merging them into one batched mesh is not built.
- Warning light lenses are red only. Joint rings on a shaft are drawn with flat facets. On lattice towers and monopoles the ladder follows the nearest axis of the structure, not the leg or the face.
- Placement through Web Mercator (EPSG:3857) is approximate away from the anchor (about 3 mm at 100 m at mid latitudes); the app says so. Between other coordinate systems the scale change of the projection is always applied, however small.
- A project does not name a height datum, so a model's heights are taken as they are, whatever datum the model names, and the placement says so; a height of unknown datum stays unknown. Check the height of a model from another source, and set it with Place model or Drop to ground when it is off.
- The project journal records an engineering model's component list as one value, not one entry per component: when two copies change components of the same model at the same time, the merge keeps the later list whole and the other copy's component change is lost.
- Deleting an engineering model on one copy does not delete it on the others in a collaboration merge: the model file is kept there as it was (the merge finds the emptied record not valid and leaves the file alone, without telling the person).
- A project holding an engineering model without a georeference cannot be re-centred until the model is placed or georeferenced (its values are in the project's local frame).
- The AI step's request and token limits per run are fixed per detail level; a run that reaches them stops with the best result so far and needs a new run for more.
- Later AI passes reserve generated model views alongside representative source views and rotate source photos within the existing image cap. They do not see every original photo. A one-image limit cannot support visual comparison of source and draft; the request says so. The separate photo and scan consents cover only the selected images shown in that preview.

## Telecom antennas

- Detection needs a monopole or lattice tower axis; rooftop and water-tower sites are not supported yet.
- Azimuth is given in grid and true north only (project north without a CRS); magnetic north is not available.
- Only the downtilt is measured; electrical tilt is not.
- On lattice towers, antennas facing more than 60 degrees away from straight out are listed as other equipment.
- Small radio units are listed as other equipment without angles, and they or units merged with neighbours can be missed.
- A small radio close to a ring or frame member can be missed by detection: on the Demo tower a 0.30 m radio set just above the inner ring formed no face of its own (the cause is not proven). Flag it with an outline round the whole unit, which is measured.
- A thin strip outline (for example only the top few centimetres of a unit) can still read "Not measured", even with a couple of hundred points inside, because its points split over several small faces. Outline the whole unit.
- Units side by side with no gap between them can come out as one wide unit.
- A unit whose lower part is hidden behind a plate or another unit in front, and whose sides are not seen, has no measurable depth and is left out (counted in the run warning).
- Units narrower than 0.2 m or thinner than 0.08 m are listed as other equipment, without angles. A narrow part longer than 1.5 m, or one fixed to the shaft, is taken for the structure (a pole, a frame member, a cable run) and not listed.
- Candidate boxes that are left out but could be equipment (side faces, patchy fronts, boxes overlapping other units) are counted in a warning for the run. Parts too big or too small for equipment, poles and frame members are left out without a warning.
- On sparse clouds (about 600 points per square metre of face) plumb and a dish's azimuth are less certain: within 2 and 1.5 degrees on synthetic towers, against 1.5 and 1 degree on denser clouds.
- Crops allow for a few degrees of error in a photo's recorded pose; a larger error can still cut a unit off at the crop edge.
- A dish bolted to a thick member (radius 0.1 m or more) may be missed.
- The type comes from the size of the unit unless AI labelling is used; AI labelling sets the type label only and never a number.
- Plumb on narrow faces is less certain than azimuth.
- Thresholds are tuned on synthetic crowns and one site, and accuracy has been checked on synthetic towers only. On the generated Demo tower, detection found 8 of its 9 units with no false finds, within 0.3 degrees in azimuth (the dish), 0.1 degrees in the dish's elevation angle, no error in the panels' downtilt and 3 mm in centre altitude, in a pipeline run and in the antennas CSV exported in the app (22 Nov 2026); that tower has little noise and ideal boxes, so it proves the job and its conventions, not real-world accuracy. No real tower with reference values has been compared yet.
- Photo occlusion is not checked when the best photos are chosen.
- Point clouds packed as PNG or as kit packs are read whole.
- The engineering model's antennas are still approximate and separate from this inventory; the engineering model does not read the inventory yet.
- Dishes have no box handles; resize one with Redraw outline.
- A delete of antennas can be undone from the notice that follows it (up to 10 deletes back, in the open project), which brings back the unit, its photo crop, its deletion record, its sector place and its RF settings. A resize with the box handles and a typed value have no Undo: use Reset to measured, or drag the face back.
- The photo crop of a deleted unit is kept in the project, so an Undo can bring it back; it is not cleaned up later.
- The telecom jobs (detection, Flag antenna, the box-handle re-measure and the tower hint) read a point cloud with its survey date's line-up shift only, as the 3D view draws it, also on a date lined up with a turn.
- The flag job selects again the points inside the outline's kept bounds and the outline itself, without the nearest-surface cut the 3D view makes, so a mount pipe right behind a unit can enter its measurement.

## Coverage

- A coverage run does not record which survey date it belongs to, so an old run is drawn with today's line-up of the dates.
- The prediction is indicative: flat ground, no buildings, an untuned model, about 8 dB either way. Terrain beyond the first phase is not modelled.
- The equipment catalogue holds typical values from public datasheets, and none is checked against a datasheet yet; a run on such values says "Equipment values not checked against datasheets". Import a catalogue file with the unit's own values when they matter.
- A cell export is read by two importers with two sets of matching rules: Use cell export matches rows by antenna name, then by sector and azimuth; the CSV import under Advanced matches by antenna name only.
- A cell export row that matches no antenna is shown with its text and left to the rules; the AI does not read its model text.
- Include drafts is forgotten when the project is opened again; drafts are left out by default.
- The live preview does not reuse a run's path-loss cache, and the ground is sampled every 2 m, so a large study can be slow to preview.
- In a project with both the Earthworks and the Telecom tools, the volumes hint can overlap the coverage map note.

## Point cloud cleanup

- **Point cloud cleanup: COPC only.** The clip box, height range, selections and noise run work on COPC clouds; `png-packed` and kit clouds show a hint. Convert them to COPC first.
- **Point cloud cleanup: older versions.** A project with a cleaned copy (a layer saved by **Save cleaned copy**) does not open in version 0.15 or earlier: their manifest check does not know the cleaned copy's record. Projects without one open as before.
- **Remove noise holds the whole cloud in memory.** PDAL's outlier filter reads every point (about 100 bytes a point: 2 GB for 20 million). Very large clouds may need a tiled conversion first.
- **Selections reach through the cloud.** A box or lasso selects every point that falls inside it in the view it was drawn in, near and far, also the points not loaded at the time. Undo a selection that caught too much.
- **Packages carry recipes, not working copies.** A package of a project keeps each cloud's cleanup recipe but not the noise working copy, so noise marks are not shown there; save a cleaned copy before packaging.
- **Cleanup of a large cloud is not shared in a team folder as one step.** Each step rewrites the layer's recipe file (last writer wins, like other whole-file records).

## Cloud heights and Drop to ground

- **A cloud keeps the heights in its file** unless you set a **Height offset (m)** on it. Nothing in a LAS or LAZ file without a vertical coordinate system says how its heights were made, so a generic LAS or LAZ gets no automatic offset; the import job logs a hint to use **Drop to ground** instead.
- **A Bentley `.zpc` cloud whose tiles name no height datum takes the project's photo altitude correction (`verticalDatum.absAltOffsetM`) at import,** applied because the cloud was built from the same uncorrected photo altitudes. That is right only when the cloud was made from this project's photos. Check the cloud against the ground and change it in Properties when it is off. Importing the same file again leaves a layer's offset as you set it.
- **Bentley AT photos whose block SRS names no height datum take the same photo altitude correction at import** (`verticalDatum.absAltOffsetM`, added to the photo heights), applied because the photos carry the same uncorrected photo altitudes as the cloud, so photos and cloud stay together. A block SRS with a vertical CRS keeps its photo heights as they are. Changing the cloud's offset later does not move the photos; move them with **Align to** if they float.
- **Clouds packed into the kit format cannot be moved.** Convert them to COPC first.
- **Drop to ground uses the DSM under the item's footprint, or else the project ground level.** Where there is no DSM, a cloud over a hill is lowered to the flat project level, not to the hill.
- **Results made before an offset changed keep the old height.** A 3D Tiles set and a change result are made from the heights at the time; make them again after changing an offset.
- **Older builds ignore the offset.** A build from before this one draws the cloud at its file heights and drops the offset the next time it saves the project.

## Confined-space inspections

The guide chapter "Confined space inspections" says how the section works; this is what it does not do.

- **Processing tools 0.37.0 or later.** Importing a Flyability Inspector export, and Clean up on a point cloud in a space, are refused on an older pack before anything is made; the message names the installed version and the one needed. The development app and the installed app each keep their own pack.
- **A space imported before this build** has no list under What arrived ("it ran on older processing tools"), no thermal pictures, no videos and the older location rule. Import the export again to get them; edits and moved points are kept.
- **Capture times come from the flight clock.** Quadrion recognises an end stamp when the time since the flight record was created agrees with both the recorded duration and the phase span within three seconds. Incomplete, short or ambiguous records keep the start-stamp convention. Compare with the camera clock before relying on an absolute time. Reimport older spaces with the corrected processing tools to update times and still-picture proportions. Previously issued files stay as issued.
- **The location check cannot confirm a place.** It compares one reading of the drone's distance sensor with the distance to the point cloud. The sensor reads the nearest thing in a cone of about 27 degrees, reaches about 4 m and is often unsure of its reading. So only a point cloud that lies nearer than the reading is marked; a longer distance, a wall beyond the sensor's reach and a missing reading are stated and prove nothing either way. A line without a mark is not a confirmed place.
- **A finding sits where the centre of its picture meets the point cloud.** Where the inspector looked at a thin part the scan holds few points of (a pipe, an edge, a cable), the pin can sit on the surface behind it. Move point corrects it by hand; nothing snaps a finding to the nearest object.
- **Review counts can overlap.** The queue counts open checks by default. A verified or deferred check records the inspector's reason. It does not rate, approve or reposition the finding. Use the separate status and severity controls.
- **Review uses the saved evidence.** Each imported finding can have one saved measurement from its own space and up to 12 selected pictures. Recheck files after replacing missing media. Availability checks for nonempty files. The report also tries to decode each selected picture. Confirm playback and physical location before issuing a report.
- **Use a review-aware build to edit the project.** Older builds can discard picture selections, decisions, linked measurements, inspector actions, location references and saved views on save. The inspection CSV appends location and review columns after the existing columns. Camera settings travel with the project and package.
- **The location rule was set on one real export.** It has not been checked against an asset with surveyed positions.
- **Use Prepare delivery for a scoped issue.** The ordinary project exports can cover the whole project. Issued reports include the approved selection. A flight video or merged room scan can show other surfaces and findings. Omitting source files leaves the printed pictures and views in attached PDFs.
- **Revision history is local.** Back up the project with its report revisions. Approval names in a private project are the issuer's record of review. They do not authenticate the named people. Shared projects also check the current team policy. Player export permissions govern the app. Use a passphrase for confidential packages.
- **Findings arrive without a rating when the export gives none**, and a point of interest without a snapshot is not a finding: it is counted under Left out.
- **Location views depend on the scan.** Gaps and obstructions can remain visible. Two positions along the same line of sight can overlap in print. Use the local coordinates to tell them apart. The colour scale clips the most extreme returns, so the printed Z is more precise than the colour. The room overview can show a flight path without a pin. A close-up needs a placed point. If the saved view no longer matches that point, the report tries the inspection angle and then a labelled cutaway. Neither a camera angle nor a distance match confirms a physical location.
- **The videos in a project are smaller copies**: H.264, at most 1920 pixels wide and 30 frames a second, without sound. The originals stay in the export and are never copied, so the full quality is only there. Only `.mov` and `.mp4` files are read.
- **The export folder must stay where it was until the copies are made.** A copy whose original is out of reach is reported as not copied. Prepare the videos finds the export through the record the project keeps (a moved or copied project too) and asks for the folder when the export is no longer there. Copies that waited or were being made when the app closed go on after a restart only while the project stays in its folder: after a move, open the project and click Prepare the videos.
- **A video is not tied to the 3D view.** It is not drawn on the point cloud, the 3D camera does not follow the flight line while it plays, and a click on a flight line does not open the video there: the time of each flight line sample is not kept. A finding opens its flight's video at its moment; that is the only link.
- **No map formats from a space with its own frame.** Its measurements export as CSV or DXF in the space's own coordinates and the chosen unit (`_local_m`, `_local_ft` or `_local_usft`), and nothing else does: no surface, point cloud or section export, no GeoJSON, SHP, KMZ or LandXML, no WGS 84 or EPSG. The GeoJSON of issues is refused when any of the chosen issues lies in such a space, as a whole, also for a file that mixes map and local findings. Measurements of two spaces do not go into one file.
- **Tools that need a map do not run in a space**: Volumes, Survey checks, the DTM filter, surface and cloud change, Terrain analysis, Environment (sun and water), Detect antennas, 3D Tiles of a cloud, Create engineering model, Drop to ground, and Calibrate and Align camera on a flight video. Each is greyed with the reason or not offered. Clean up is the exception. A sediment volume inside a tank cannot be measured yet.
- **Map data stays outside a space with its own frame.** Photos or panoramas with a GPS position, a converted point cloud, a raster, a drawing, a placed model and a video or walk with a track are listed under Outside the spaces; a photo set that mixes pictures with and without GPS stays outside as a whole. Nothing places map data inside a space, and drawings or models cannot be lined up with a space's cloud.
- **A project made by dropping an export on Projects takes only Inspector exports** and has no pin on the Globe. Findings of a space are never pinned on the Globe, in any project.
- **A space takes one inspection.** Two inspections cannot be merged into one space, and a space cannot be split.
- **Show it and the crumb do not switch while the annotation tools are out**, also when nothing is drawn: a drawing begun there cannot be read from outside the view, so the open tools count as work in progress. Close them first.
- **Measurements saved before spaces were tied to measurements name no space.** They are listed under Outside the spaces.
- **Per computer.** The space on screen and the flight line display are remembered per computer, not in the project.
- **Not read from an export:** temperatures in thermal pictures and videos, ultrasonic thickness and radiation readings, flight logs and raw sensor files, the launch location and the operator's details. Exports of other indoor drones and dives of an underwater vehicle are not read.
- **Not built:** an asset reference (round or rectangular) and a report laid out on it, video projected on the point cloud, and new findings made from a video frame.
- **Older builds.** A build from before this one opens the project but drops the space of an issue, the description and What arrived of a space, a finding's video moment and the thermal mark on its next save, and shows every measurement in every space.

## Model add-ons

- No add-on is published yet, so this build has no download address. Settings, Models and detection, Add-ons offers Choose file until one is set (Settings `addons.baseUrl`).
- The Road defects add-on has no trained weights yet. It was checked end to end with a synthetic detector only.
- The Segmentation add-on runs a SAM-class ONNX export in the app's own runtime (no PyTorch). It was checked with the MobileSAM weights of the processing tools; a SAM 3 export has not been run.
- Classify on point cloud keeps the surface each photo saw with one depth band per outline, so a few ground points right at the foot of a wall behind the object can be taken too. Points hidden under the object and ground beside it are not.
- Classify on point cloud treats each photo as a pinhole camera with no lens distortion, so outlines near the edge of a wide-angle photo land slightly off. Photos stored rotated (an EXIF orientation other than upright) are skipped, with "The mask is not the shape of its photo." as the reason.
- Ground marking is PDAL SMRF with the add-on's settings; vegetation and buildings are not classified.
