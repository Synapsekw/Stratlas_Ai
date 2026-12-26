# Confined space inspections

A confined space inspection is flown inside a tank, a vessel, a duct or a chamber with an indoor drone. {product} reads the inspection as a **Flyability Inspector export** and turns each inspection into a **space**: its point clouds, its flight lines, its observations with their pictures, and its flight videos. You then review the observations, confirm any defects, measure, and hand over a report.

Everything in a space is in the space's own frame: plain metres from the point where the drone's scan began. A space has no map, no latitude and no longitude.

Importing needs the processing tools, version 0.39.0 or later (see [Processing tools](12-settings.md#processing-tools)). With an older version the import is refused before anything is made, and the message names the installed version and the one it needs.

## What an Inspector export is

Flyability Inspector is the program the drone's operator reviews a flight in. Its export is one folder. At the top it holds the folders `assets`, `flights`, `inspections`, `maps`, `orgs`, `pois` and `snapshots`; under each of them there is one folder per record, named by a long identifier.

| In the export                     | What {product} makes of it                                                    |
| --------------------------------- | ----------------------------------------------------------------------------- |
| An inspection                     | One space, named after the inspection                                         |
| A flight                          | A point cloud and a flight line, and the flight's date and duration           |
| The merged point cloud            | One more point cloud of the space, the one shown at first                     |
| A point of interest with snapshot | A finding in **Issues**, with a pin in 3D                                     |
| The pictures of a snapshot        | Up to three pictures of the finding: the original, the annotated, the thermal |
| The main camera video of a flight | One video of the space, also when the recording is split in two files         |
| The thermal video of a flight     | A second video of the space                                                   |

The export is only read. {product} never changes a file in it.

## Import an export

Start in a **Confined space inspection** project (see [Create a project](08-building-projects.md#create-a-project)), or let a drop make the project for you.

- **In an open project**: right-click the **Datasets** heading in the left sidebar, or an empty part of the list under it, and choose **Flyability Inspector export...**, then pick the folder. A new confined space project also names the export as the first line under **Add first**.
- **By a drop on an open project**: drag the export folder onto the window.
- **By a drop on Projects**: drag the export folder onto the **Projects** screen. {product} makes a project, names it after the export's asset (after the folder, for a folder of several exports), opens it and shows the picker. A project made this way has no place on the Earth: it takes only Inspector exports, and anything else is refused with "Only Flyability Inspector exports can go into this project."

### Which folder to pick

Pick the top folder of the export: the one that holds `assets`, `flights`, `inspections`, `maps`, `orgs`, `pois` and `snapshots`.

- **A folder inside an export** works too, for example `inspections` or the folder of one flight. {product} reads the export around it, and the picker says so: "Read the export in ...: the folder you picked is inside it."
- **A folder that holds several exports** lists every export in it. Each becomes a space named after its own folder.
- **Several folders in one drop** open one picker that lists them all. Two folders of the same export are listed once and imported once, and the picker says so: "[folder] belongs to the same export as [export]; it is imported once."
- A folder with no export in it answers "No Flyability Inspector export found in this folder", with a hint that names the top folder by what it holds.

While a large folder is read the picker says "Reading the export...".

### The picker

**Import a Flyability Inspector export** lists the inspections it found, each with a tick.

- **Merged model** or **No merged model in this export** says whether the inspection has one point cloud of all its flights.
- **What will arrive** counts the point clouds, the flight lines, the findings, the pictures (original, annotated and thermal) and the videos (main camera and thermal, with their size). These are the same words and numbers **What arrived** shows after the import.
- **Flight videos**, with their size, is a tick of its own. Clear it to leave the videos out. The line under it says: "The app makes a smaller copy of each video in the background. The originals stay in the export."
- **Flights** lists each flight with its date and how it is lined up with the others: **Reference flight**, **Aligned by re-localisation** or **Aligned by a stored transform**. A flight marked **No point cloud or flight line** has nothing to bring.
- **Description** shows the inspection's description when the export has one.
- "No point cloud: findings will have no location check" marks an inspection whose findings will arrive without a place.
- "Already imported, will merge" marks an inspection the project already holds (see [Import the same export again](#import-the-same-export-again)).
- "Will be named ...: this project already has a space of that name." shows the name a space gets when its own is taken: the export folder's name is added in brackets, then a number.

The foot of the picker adds up the spaces, point clouds, flight lines, findings, pictures and videos you ticked, and says what is never brought: "Never read: flight logs and raw sensor files. Never brought: the adjusted pictures and the extra camera frames, which repeat the originals."

Click **Import**.

### While it runs

The import card shows "Converting, 40 %". Several spaces convert one after the other. An import takes minutes, not hours, because the videos are not part of it: they are prepared afterwards (see [Flight videos](#flight-videos)).

If you close {product} while an import runs, the next time you open the project a notice says which import stopped and which imports were still waiting and did not start. **Open Processing** shows the stopped import, listed as Interrupted: resume it there. **Import them again** starts the waiting ones again with the same choices (inspections, flights and videos, space names). If the export folder of a waiting import is no longer there, the notice names it; import it again from **Flyability Inspector export...** once the folder is back. The notice shows once.

A first import into a project leaves you in its one space, with no notice. In a project with more than one space, when the last import of the line ends:

- With no tool open, {product} shows the space that was filled, and a notice says "Imported: now showing ... Switch spaces in the title bar."
- With a tool open, the space on screen stays. The notice reads "Imported ..." with **Show it** (see [Switch space](#switch-space)).

### What is left out, and why

| Left out                                       | Why                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| Flight logs and raw sensor files               | Never read. They are the drone's own recordings, not inspection results.  |
| The adjusted picture of a snapshot             | It is the original with brightness and contrast applied.                  |
| The extra camera frame of a snapshot           | It shows the same view as the original.                                   |
| Thumbnails                                     | Small copies of pictures that arrive in full.                             |
| A point of interest without a snapshot         | It has no picture and no position, so it cannot become a finding.         |
| The small point cloud of the asset             | The drone uses it to find its place again. It is not a scan of the asset. |
| The launch location and the operator's details | Never read, on purpose.                                                   |
| Ultrasonic thickness and radiation readings    | Not read yet.                                                             |
| Temperatures in thermal pictures and videos    | The thermal picture and video arrive as pictures; no temperature is read. |
| The original video files                       | They stay in the export. The project holds a smaller copy of each.        |

## What arrived

After an import the card reads "Imported: 7 point clouds, 6 flight lines, ..." with **What arrived**. The same summary opens at any later time from the space crumb's menu, **What arrived**.

Per space it lists, each with **Show**:

- **Point clouds**: "Under Datasets. Only the merged one is shown at first." Without a merged cloud, the point cloud of every flight is shown. **Datasets** is the list in the left sidebar.
- **Flight lines**: "In the Flight lines group under Datasets."
- **Observations** appear in **Issues** and as pins in 3D.
- **Pictures** appear on each observation and in the **Finding photos** layer.
- **Videos** appear in the footage strip. An observation opens its video at the time of capture.

**Show** takes you to that place, in that space. Under the rows the summary gives the description, the **Flights** with date and duration, and **Left out** with a count for each thing of the table above.

Three lines explain numbers that can look wrong and are not:

- **Not rated** means Inspector supplied no severity. Choose a severity when confirming a defect.
- Use **Move point** for observations without a position.
- Check the position in 3D if the point cloud lies nearer than the distance the drone read. See [The location line](#the-location-line).

A count of points of interest without a snapshot is "counted for the whole export": it is the same number on every space of that export, not one per space.

The numbers are meant to be held against Inspector: the point clouds, flights, findings and pictures of an inspection should match what Inspector shows for it.

A space that is still waiting or converting says "This space is still being imported. What arrived is listed here when its import ends." A space imported with processing tools older than 0.37.0 says "What this import brought was not recorded: it ran on older processing tools." Import the export again to get the list.

## Spaces and the space crumb

The **space crumb** is in the title bar, between the project and the date. It shows the name of the space on screen. It is there as soon as the project holds one space; a project without spaces has none.

One space is on screen at a time, and everything follows it: the 3D view, **Datasets**, the **Issues** list, the pins, the saved measurements, the footage strip and the video. Hover the crumb to read the inspection's description.

### Switch space

Click the crumb and pick a space.

**While a tool is open the space stays.** A switch would leave a half-drawn measurement or an open selection lying in another space's frame, so {product} says "A tool is open in this space. Finish or close it, then switch space." and changes nothing. This holds for every way a space can change: the crumb, **Show it** on the notice after an import, **Show** in **What arrived**, **Open in video**, **Move point** on a finding of another space, and **Delete space**.

What counts as open work: a drawing under way or a measurement whose points are being edited, a road measure with a point set, the annotation tools while they are out, **Edit position**, a camera alignment, lining up dates, and a clean-up selection or run. A measuring tool before its first point, **Move point** before its click and the **Clean up** panel with nothing selected hold nothing: they are closed and the space switches.

**Show it** never throws work away. Finish or close the tool, then press **Show it** again; the notice stays up until you do.

### Rename a space

Open the crumb's menu, and under **Actions for ...** choose **Rename**. Type the **Name** (up to 200 characters) and click **Rename**. Two spaces of one project cannot share a name: "Another space of this project has that name." A space may have the same name as its project.

A rename changes the name only. Nothing else of the space moves.

### Delete a space

Open the crumb's menu and choose **Delete space**. The dialog says "The space goes with everything in it. Its files move to the project trash." and counts what goes: the datasets, the findings and the measurements, saved or not.

What goes with a space:

- its point clouds, flight lines, **Finding photos** and every other dataset filed in it,
- its findings, with their pictures,
- the measurements made in it,
- its flight videos: the smaller copies on disk, and the list of copies still to make.

The other spaces are untouched. Undo does not bring back a finding of a deleted space; the files stay in the project trash for seven days (see [Delete datasets and the project trash](03-scene.md#delete-datasets-and-the-project-trash)).

**Delete space** is refused while a tool is open, and while the videos of that space are being prepared: "Preparing the flight videos of ... is still running. Cancel it first." Cancel that job in **Processing**, then delete.

A space whose import failed, was cancelled or was interrupted stays, empty, while its job can still be resumed in **Processing**. It goes when that job is removed from **Processing**, or when you delete it.

Rename and **Delete space** are not offered in a read-only package.

### Outside the spaces

**Outside the spaces** is the last entry of the crumb's menu. It shows only when the project holds something that belongs to no space, and it is never the space shown by itself.

Map data never goes into a space with its own frame: read against that frame, map coordinates would be taken for metres of the space. So when you add data while such a space is on screen:

- photos without a GPS position, a 360 walk without a track and a model that is not placed yet go into the space on screen;
- photos or panoramas with a GPS position, a converted point cloud, a raster, a drawing, a placed model and a video or walk with a flight track stay outside. A notice says how many: "2 datasets have map coordinates and stay outside ..., which has its own frame. Find them under Outside the spaces in the title bar."

A finding or a measurement that names no space, or a space the project no longer has, is listed there too.

## Look around a space

- The first view frames the whole space. Only the merged point cloud is shown at first; show the point cloud of one flight with its eye in **Datasets**.
- The coordinates readout shows X, Y and Z in metres of the space.
- **Map** is greyed: "No map: this space has its own frame".
- The **Flight lines** group in **Datasets** lists one line per flight. Its display options are **Line width** and **Colour** (**By flight** or **One colour**). Select a flight in the list and tick **Show the selected flight only** to see that one alone.

## Findings

A **photo** is evidence. A rated Inspector snapshot with a defect description or marker label and a valid mark on the original photo becomes a **confirmed finding**. It still needs separate approval for delivery. A snapshot without that evidence starts as an **observation**. Its code, such as F01, identifies the record. Several pictures can belong to the same observation.

1. Open **Issues** and choose the observation. Check its pictures and location.
2. If the pictures are only for context, choose **Keep as reference photo**. This keeps the record and all its pictures together. Leave the record as an observation if it still needs review.
3. If there is no mark, select **Mark defect on photo**, draw a point, box or polygon and choose **Add to** with the record code. Return to **Issues**. Choose **Confirm finding**, describe it, choose a severity and select **Confirm defect**. Each confirmed finding counts once, however many pictures it has.
4. To reverse either choice, select **Return to observation**. This keeps the evidence and removes the record from defect totals.

Use the **Inspection records** filter to see observations, reference photos or confirmed findings. Older records without an explicit confirmation start as observations, even if they previously had a rating or approval. Review them here, or import the original export again with processing tools 0.39.0 or later to recover Inspector marks on untouched records. Reimport preserves local review decisions.

### The card of a finding

Besides the usual fields the card of an imported finding shows:

- **The pictures** include the original, the **Inspector copy** and, when available, the **Thermal** photo. The Inspector copy can be unmarked.
- **The title and note**: the name the inspector gave the point of interest.
- **Space**: the space the finding is in, and its position as X, Y and Z under **Local frame of ...**.
- **Flight and time**: "Flight 3, ..." with the time the snapshot was taken.
- **Open in video**, or one line saying where the video stands (see [Flight videos](#flight-videos)).
- **The location line** (below).

A finding the export did not rate carries no rating. Set its severity on the card.

Linking a photo to a finding keeps it in the list even when the inspector supplied no drawing. In **Inspect**, select the finding and draw around the defect on the exact photo that shows it. Choose **Add to** followed by the finding code to save the drawing with that finding.

### The location line

The drone carries a small distance sensor that points the way the camera looks. With each snapshot the export stores what that sensor read: the **wall distance**. {product} casts a line from the camera through the centre of the picture and puts the finding where that line meets the point cloud. The location line states both distances, so you can judge the place yourself.

The sensor is a rough witness. It reads the nearest thing in a wide cone, so a pipe or an edge beside the picture's centre gives a short reading. It reaches only about 4 m, so a wall farther away gives no true reading at all. And it is often unsure of its reading. For these reasons a reading that is shorter than the distance to the point cloud proves nothing about the finding's place.

| The line reads                                                                               | What it means                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Wall distance 1.8 m, point cloud 1.9 m away"                                                | The two agree (within 0.3 m, or a quarter of the reading). The pin is where the drone looked.                                                                                     |
| The two distances, then "The two distances differ. ..."                                      | The point cloud is farther away than the reading. This says nothing against the place: the sensor may have read something nearer, or the wall is beyond its reach. Not a warning. |
| The two distances, then "The recorded location does not match the point cloud here.", marked | The point cloud is nearer than the reading. The sensor would have seen that surface, so the pin may sit on the wrong one. Look at it in 3D and use **Move point** if it is off.   |
| "No point cloud was found at the recorded location.", marked                                 | The line from the camera met no points. The finding has no place: use **Move point**.                                                                                             |
| "The drone recorded no wall distance here, so the location could not be checked."            | There was no reading to compare with. The pin is where the picture's centre meets the point cloud.                                                                                |
| "Moved by hand. The recorded location is no longer checked."                                 | You placed the point yourself.                                                                                                                                                    |

Only the marked lines ask for a look. The distances are shown in the site's length unit.

In short: the check can show that a place is doubtful. It cannot confirm that a place is right, least of all beyond the few metres the sensor reaches.

### Move point

Right-click a finding and choose **Move point**. "Click the point cloud where the finding is. Esc cancels." Click the surface the picture shows. The notice "Finding moved." has **Undo**.

A moved finding keeps its place when the export is imported again.

## Flight videos

The videos of an export are large: tens of gigabytes are common. {product} does not copy them as they are.

- **A smaller copy is made of each video, in the background, after the import.** The copy is at most 1920 pixels wide and 30 frames a second, and has no sound. The thermal video keeps its own small size.
- **The originals are untouched.** They stay in the export folder and are only read.
- **One video per flight and camera.** A main camera recording split in two files plays as one.
- **You can work while the copies are made.** Findings, point clouds and measurements are there as soon as the import ends. Each video plays once its own copy is made. The job is listed in **Processing**.

The videos of a space are in the footage strip, named "Flight #1 video" and "Flight #1 thermal video". The strip, the video tile and the video picked when the project opens follow the space on screen. A space without a video has no footage strip.

A flight video is a dataset like any other and can be removed from **Datasets**. While the videos of its space are still being prepared that is refused: "Preparing the flight videos of ... is still running. Cancel it first." Once a video dataset is removed, **What arrived** counts it as not prepared, and **Prepare the videos** makes its copy again.

### Open in video

On the card of a finding, **Open in video** opens the main camera video of the finding's flight at the moment the snapshot was taken. The button shows that moment as minutes and seconds. If the finding is in another space, that space comes on screen first.

Until the video can play, the card shows one of these lines in place of the button:

| The card reads                                                                          | What to do                                                                           |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| "The video of this flight is still being prepared."                                     | Wait. The copy is being made.                                                        |
| "The video of this flight is not prepared yet. See What arrived."                       | Nothing is preparing it now. Open **What arrived** and click **Prepare the videos**. |
| "The copy of the video of this flight could not be made."                               | The original could not be read as a video. It stays in the export.                   |
| "The video of this flight was not copied: the export folder is no longer where it was." | Connect the drive or put the folder back, then **Prepare the videos**.               |
| "The video of this flight was not copied: the drive has too little free room."          | Free some room on the project's drive, then **Prepare the videos**.                  |
| "No video of this flight was imported."                                                 | The export has no video of that flight, or the videos were left out in the picker.   |

### Prepare the videos

**What arrived** says how far the copies are: "3 of 12 videos are ready, and the copies are 40 % made. Each video plays once its copy is made." When copies are missing and nothing is making them (the job was cancelled, the export was away, the drive was full), it says so and offers **Prepare the videos**. That starts the job again; it makes only the copies that are not there yet.

The project keeps where the export is, so **Prepare the videos** still works after you move or copy the project folder, or restore it from a backup. If the export is no longer where it was (the drive is unplugged, or the folder was moved), {product} asks you to pick the export folder. It checks that the folder is the same export the space was imported from; another export is refused: "This folder holds another export, not the one this space was imported from. Pick the export folder the space came from."

### Video tools that need a map

The video of a confined space flight lies in the space's frame, not on the map. **Calibrate video...** and **Align camera to map...** are greyed for it, with the reason as a line of text in the row, and so are **Align camera to map** and **Copy position (lat, lon, height)** in the drone's menu. The card of a video, a photo or a panorama of the space prints **Local frame of ...** with X, Y and Z in place of a map position. The map does not draw such a flight, and it has no pin for a finding of a space with its own frame.

## Measure in a space

**Tools**, **Measure** works in a space as anywhere: distances, areas and heights are read from the point cloud, in metres of the space, in the units of the site.

A measurement belongs to the space it was made in. It is listed and drawn only while that space is on screen, and it goes with the space when the space is deleted. A measurement made before spaces were tied to measurements is listed under **Outside the spaces**.

## Tools that are greyed in a space

A tool that works in map coordinates cannot run on a space with its own frame. {product} greys it and says why, in words on the screen, before any job starts. The two reasons read "This space has its own frame" and "Needs map coordinates. This space has its own frame."

| Greyed or not offered                                                                              | Why                                                                                 |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Map**, and **Split** when it would show the map                                                  | A space has no map.                                                                 |
| **Terrain analysis**, **Survey checks** and **Environment** in the **Tools** tab; **Sky and time** | Flooding, drainage, survey surfaces, the sun and the water are placed on the map.   |
| A point cloud of a space in the lists of **Survey checks**, cloud change and **Detect antennas**   | Their results are written in the project's map frame.                               |
| **Create engineering model...** on a point cloud of a space                                        | The model would be written in the project's frame. The reason is a line in the row. |
| **Calibrate video...** and **Align camera to map...** on a flight video                            | There is no map to align to.                                                        |
| **Drop to ground** (not offered at all)                                                            | A space has no project ground to drop to.                                           |
| **GeoJSON** of issues                                                                              | GeoJSON holds latitude and longitude, which a finding of a space does not have.     |
| Everything in **Export survey data** except measurements as CSV or DXF                             | See [Export in local metres](#export-in-local-metres).                              |
| Findings of a space on the **Globe**                                                               | The project keeps its one pin on the Globe; a project made by a drop has none.      |

Which of these tools a project has at all depends on its tool sets (see [Tools by project type](08-building-projects.md#tools-by-project-type)).

## Clean up in a space

**Clean up** is the exception: it needs no map, because it removes points in the point cloud's own frame. It works on a point cloud of a space as on any other (see [Clean up a point cloud](03-scene.md#clean-up-a-point-cloud)).

- The panel lists the point clouds of the space on screen only.
- **Save cleaned copy** puts the cleaned copy in the same space, with the original hidden.
- It needs processing tools 0.37.0 or later, for the noise run too. With an older version it is refused before it starts, and the message names both versions: an older version would file the copy outside the spaces.

## Reports

The issue register and project report show saved markings only on the photo and finding they belong to. A 3D pin stays in the 3D view. A photo without a drawing prints without an added outline. Export a new PDF to include later edits.

### The issue register, by space

**Reports**, **Issue register**, or **Export** on **Issues**. In a project with more than one space, **Spaces** chooses what the report covers:

- **All spaces** includes confirmed defects across all spaces. This is the default.
- **This space** includes confirmed defects in the space on screen.

Each choice shows the confirmed defect count. You can export a summary with zero confirmed defects when there are observations or reference photos. A space without records is greyed out.

In the report:

- Each group is headed **Space: ...**. Issues outside every space come under **Outside the spaces**.
- A finding prints its pictures (the thermal one captioned **Thermal**), its severity and note, its flight and the time it was taken.
- Its position reads "X ..., Y ..., Z ... in the local frame of ...". No latitude, longitude, easting or northing is printed for a finding of a space.
- The report counts linked photos, observations and reference records separately. Only confirmed defects appear in the defect totals, severity charts and detail pages.

### The 3D view of a finding

On the finding card, **Location reference** lets you enter a component or zone, a reference landmark and a height or station. Include the units and datum when relevant. The component also appears in the register's Zone column.

1. Choose **Show in the scene** and frame the pin in the 3D view.
2. Choose **Save view** to use that close-up in both PDFs. **Show view** returns to that camera. **Update view** replaces it.
3. **Reset** clears the saved camera and keeps the written references. Moving the pin invalidates the old framing. The report uses an automatic view until you save a new one.

The room overview and close-up use the merged scan even if you only show one flight in Datasets. If the merged scan is missing or unreadable, the report uses the available registered flight clouds together. The blue line traces the finding's flight when available.

The colours show local elevation, from blue at the bottom of the scale to red at the top. One scale applies throughout the room. The marker below the overview gives the finding's local Z in metres. Shade varies with the strength of the laser return. The scale excludes extreme points and the Z reading retains the actual height.

The close-up keeps a saved view or centres the pin using the inspection angle or a cutaway, as labelled. Two locations can overlap in the room overview. Compare their X, Y and Z values to tell them apart. An unplaced finding can show the room without a pin or close-up. Sparse scans can leave gaps. The location check describes the evidence for the pin. A matching distance alone cannot establish which surface the camera saw.

The cover counts flights in the included inspections and distinct, available photos linked to their findings. A picture and its marked and thermal variants can be three files. A point on the scan adds no photo. The inventory counts project records, including missing files. Review status belongs to the finding.

### Issue a revision and prepare a delivery

The regular project report and issue register are drafts. Save the inspection before exporting. A confirmed defect can appear in a draft before formal approval. Approving a record alone does not confirm a defect. For a customer issue, go to **Reports**, then **Prepare delivery**.

1. Choose the spaces and the findings. The register's space filter sets the starting selection. Each selected space needs at least one confirmed finding with **Approved** or **Closed** status. Check the pictures and the review exceptions. Restore missing selected pictures. Verify or defer remaining exceptions with a reason. The report records those decisions.
2. Enter the report ID, who prepared, reviewed and approved the report, and the reason for issue. Confirm that you checked this selection. Shared projects also require the team's current approvals. Click **Issue revision**. Quadrion keeps the project PDF, register PDF, findings CSV and, where linked, the measurements CSV together. You can save these files individually.
3. Choose the documents, supporting files and customer permissions. To protect the package with a passphrase, enter it twice. Communicate it separately. The PDF can show photographs and 3D views even when the original files are left out. A flight video covers the flight and a merged scan covers the space. Review what else is visible before including either.
4. Click **Preview delivery**. Compare the list with the intended handover. An intentional omission is listed separately. Restore a missing file or deselect it where appropriate. Keep a usable sighting for each finding. Changing an option requires a new preview.
5. Click **Export delivery** and save the package outside the project. Open the saved package in Player. Check the revision, attached documents, spaces, findings and supporting files. The package is read-only. What you can save from Player depends on the export permissions.

To correct a report, review the changed findings, obtain any required approvals and choose **Revise this report** in report history. Keep the report ID to continue its numbering. Confirm the revised scope and reason. Out-of-date and superseded revisions remain in history and cannot be packaged as current.

### Other reports and files

- **Project report (PDF)** draws its views and its plan of findings per space.
- **Issues CSV** writes a finding of a space with its X, Y and Z in three columns, `local_x`, `local_y` and `local_z`, and names the frame "Local frame of ..." in the coordinate system column. Its easting, northing, latitude and longitude stay empty. Inspection exports append the physical references, location check and sensor and hit distances in metres, flight and capture time, video offset in seconds, linked picture count, inspector action and measurement ID.
- **GeoJSON** is greyed while any of the chosen issues lies in a space with its own frame. A file is never written with part of the issues missing.

See [Reports and exports](10-reports-and-exports.md#issue-register) for branding and the other exports.

## Export in local metres

In **Tools**, **Measure**, **Site data**, **Export survey data** exports the measurements of the space on screen.

- The formats are **CSV** and **DXF**. They hold the space's own X, Y and Z.
- The file says "Local frame of ..." where another export names its coordinate system.
- The file name ends in `_local_m`, for example `Tank-A_local_m.csv`. With feet chosen as the unit it ends in `_local_ft` or `_local_usft`.
- Every other choice is greyed, with this line under them: "A space with its own frame exports its measurements as CSV or DXF, in the space's own coordinates and the unit chosen here. Everything else here needs map coordinates." That covers surfaces, point clouds, sections, GeoJSON, SHP, KMZ, LandXML, WGS 84 and an EPSG code.
- Measurements of two spaces cannot go into one file: "The chosen measurements are in different spaces, each with its own coordinates. Switch to one space and export its measurements."

Do not load such a file into a map or a GIS project as if it were georeferenced: its numbers are metres inside the space.

## Import the same export again

Import an export a second time when the inspector has added findings, when you want the list of **What arrived** for an older import, or when videos are still missing. The picker marks the inspection "Already imported, will merge".

- Nothing is doubled: point clouds, flight lines, pictures and findings that are already there are kept.
- Every edit you made to a finding stays: its severity, its note, its status.
- A finding you moved with **Move point** stays where you put it and keeps "Moved by hand".
- Reimporting with the updated processing tools refreshes the picture proportions and corrects capture times for flights stamped at the end of recording. The moment within the video stays the same. Compare the time with a camera original. If an issued report has changed, review and issue a new revision.
- Other findings get the location line by the current rule, and the thermal picture if they had none.
- **What arrived** is replaced by the new list.
- Video copies that are made are kept; the missing ones are prepared.

## The Demo chamber

The library holds a synthetic project to try all of this on, the **Demo chamber**. It has two spaces, **North room** and **South room**, each a plain box room with two flight lines, the point cloud of each flight and a merged one, and three findings with their pictures: the original, the annotated one and a thermal one. In each room one finding is placed where the point cloud disagrees with the drone's reading, and one has no point on the point cloud. The north room also has the videos of one flight, a main camera video and a thermal one; the south room has none, so it shows no footage strip. The pictures are drawn and the videos are a test pattern: nothing in it was flown or filmed, it holds no real inspection data, and your changes to it stay on this computer.

Use it to switch spaces, read a location line, open a finding in its video, move a point, measure, and make the issue register for one space and for all spaces. It was imported from a generated export that is not on your computer, so **Prepare the videos** has nothing to read there; its videos are all prepared.

## Known limitations

- The location check cannot confirm a place. The drone's distance sensor reaches about 4 m and reads the nearest thing in a wide cone.
- Location views use the scanned points. Thin or hidden parts can have gaps.
- The videos in the project are smaller copies without sound. The originals stay in the export.
- A video is not drawn on the point cloud, and the 3D camera does not follow the flight line while a video plays.
- A flight line can be shown and selected; clicking it does not open the video at that place.
- A space has no map formats: no GeoJSON, SHP or KMZ, and no WGS 84 or EPSG export.
- Volume, surface, change, terrain and antenna tools do not run inside a space.
- No temperature is read from thermal pictures or videos. Ultrasonic thickness and radiation readings are not read.
- Exports of other indoor drones and of underwater vehicles are not read.

The full list is in the known limits that come with the app's documentation.
