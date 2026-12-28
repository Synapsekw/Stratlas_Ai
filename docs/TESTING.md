# Testing Quadrion AI

Only what still needs testing. Each stage lists what to click and what you should see, and each line describes current behaviour. Stages you pass are removed; new stages are added when they are built. Things that work differently on purpose are in [KNOWN-LIMITS.md](KNOWN-LIMITS.md).

Since 29 Nov 2026 the sections that are finalized one at a time (volumetrics, telecom, confined spaces and the ones after them) are tested from the test hub page, not from this document. Its steps are the files under `docs/testing/sections/`; [testing/README.md](testing/README.md) says how they are written and how results come back. The stages below stay as they are; a stage moves to the test hub when its section comes into focus.

## How to use this document

### Install

- The product is **Quadrion AI** (it was called Stratlas until 7 Oct 2026; older stages below keep the old name).
- Close the app first. The installer refuses while it (or an old Stratlas.exe) runs: "Quadrion AI is running. Close it and click Retry."
- Run `E:\Dev\AIO Software\apps\desktop\dist\QuadrionAI-0.34.0-win-x64-setup.exe` and install over the previous version (also over a Stratlas install).
- 0.34.0 contains every earlier fix, so all stages below are tested on it too.
- The build is unsigned. SmartScreen shows "Windows protected your PC": choose **More info**, then **Run anyway**.

### Check the build first

- **Settings, About and updates** shows "Build <date>, <time> (<commit>)".
- The **Projects** screen shows "built <date> <time>" at the bottom of the right panel.
- Both must match the build named in the status table or in my message. If they do not, the old version is still installed.

### Data

- Projects, map packs and the processing tools live in `E:\Stratlas Data` (`projects`, `packs`, `runtime`). Change it in **Settings, Data folder**.
- Everything runs offline. The title bar shows the mode, **Online** or **Offline only**; click it to change. In **Online** the app goes online only when you start a map region download, use cloud AI, connect to a team server or check for updates. In **Offline only** it never does.

### Reporting

- Tick each line that works.
- For anything else, write what you did, what you saw and what you expected, plus the stage and section (for example "M6, Detections").
- Add a screenshot, and the time on the timeline (video projects) or the issue code or photo name.

## Status

| Stage               | What it covers                                                                                                                                                                                                                                                                                                              | Build it needs                                                                                                                                                                                                                                             | Status                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| M5                  | Fixes from the M4 feedback: the stockpile and facade projects, video, layers, cut-away, split, sky and water, report branding                                                                                                                                                                                               | The M5 installer, built 4 Oct 2026 after the sky and water merge (commit `862c9df`) or later                                                                                                                                                               | Not yet tested (skipped for now)                     |
| M6                  | Builder completion: pipelines from raw data, detection review, AI detection, report text and project report, video calibration, packages and map packs                                                                                                                                                                      | The M6 installer, built 4 Oct 2026 from main at commit `4624bf2` or later, and pipeline pack 0.2.0 (see M6, Before you start)                                                                                                                              | In progress: founder testing; feedback fixed in M6.1 |
| M6.1                | Your M6 feedback: point size, issue and photo opening, Media highlights, tank flicker and nadir photos, dark maps, drone trace and photo icons on the plant project, agent camera moves, stockpile piles and ramps, compare dates                                                                                           | The installer built 5 Oct 2026, 18:00, from main at commit `a8e7b43` or later                                                                                                                                                                              | All nine fixes merged; not yet tested by the founder |
| M7                  | Signed builds and updates only (the rest of M7 passed on 6 Oct 2026)                                                                                                                                                                                                                                                        | Needs the signing secrets in GitHub and a second version                                                                                                                                                                                                   | Waiting for signing                                  |
| M8                  | Change and modelling: changes between survey dates, imagery, surface, cloud and model change, same view on the other date, model builder, local detection, offline agent                                                                                                                                                    | Version 0.8.0 (built 7 Oct 2026 from main at commit `7faf945`) or later; test it on 0.11.4. Pipeline pack 0.3.0 or later (see M8, Before you start)                                                                                                        | Built; not yet tested by the founder                 |
| M9                  | Team and audit: identity and roles, exchange files, shared folder, conflicts, review workflow, history and audit trail, large files on demand, team server (preview)                                                                                                                                                        | Version 0.9.0 (built 7 Oct 2026, 11:17, from main at commit `6300be4`) or later; test it on 0.11.4                                                                                                                                                         | Built; not yet tested by the founder                 |
| R                   | The rename to Quadrion AI: name, icon, title bar, installer, settings carried over from Stratlas                                                                                                                                                                                                                            | The installer built from the rename branch (QuadrionAI-0.9.0-win-x64-setup.exe)                                                                                                                                                                            | Built; not yet tested by the founder                 |
| Timeline T1         | Survey dates: one folder per date in Datasets, the date bar and calendar, survey commands in Ctrl K, dates in the viewers and compare split                                                                                                                                                                                 | Main at commit `2fe069e` or later (in version 0.10.0), and a project of yours with two survey dates or more, such as the stockpile project (see Timeline T1, Before you start)                                                                             | Built; not yet tested by the founder                 |
| Timeline T2         | Adding survey dates: a flight folder comes in as its own date, the Add survey date button, the import card's date, the one-time filing note                                                                                                                                                                                 | The branch `feat/timeline-t2-add-survey-date` built after it merges, or later; a project with one survey date or none, such as the construction progress project, and a drone card folder                                                                  | Built after merge; not yet tested by the founder     |
| L                   | The launch screen: welcome with your name, Enter, Esc, the Settings switch                                                                                                                                                                                                                                                  | An installer built from the launch-screen branch (after the rename), or later                                                                                                                                                                              | Built; not yet tested by the founder                 |
| D                   | Drawings: the Drawings group, PDF and picture drawings, side by side, placing by points, opacity and on top                                                                                                                                                                                                                 | Version 0.11.4; any project, a test project is best because a drawing cannot be removed yet (see Stage D)                                                                                                                                                  | Built; not yet tested by the founder                 |
| M10                 | Photos to products: photo processing on the demo and on your own flight, ground control and the accuracy report, OPF, Globe, imagery and terrain packs, 3D Tiles, licence approvals                                                                                                                                         | Version 0.10.0, built 8 Oct 2026 from `integration/m10` at commit `3f07041` or later with the M10 fixes merged (the 24-photo demo), and the processing tools 0.4.0 or later; test it on 0.11.4 with the processing tools 0.5.4 (see M10, Before you start) | Built; not yet tested by the founder                 |
| M11                 | Surveying: site coordinates and calibration, the surface engine, measurement tools and templates, volumes and comparisons, cross-sections and terrain overlays, designs and alignments, survey exports and the interop matrix, QA and cleanup, survey reports and template sets, haul road, hydrology, your three real jobs | Version 0.11.4 with the processing tools 0.5.4 (both carry the local AI helpers), and the survey demos (see M11, Before you start)                                                                                                                         | Built; not yet tested by the founder                 |
| Walks W1            | 360 video: a 360 camera file or a stitched 360 video comes in and plays beside the 3D view                                                                                                                                                                                                                                  | Version 0.12.0 with pipeline pack 0.6.0, which brings ffmpeg (see Walks W1, Before you start)                                                                                                                                                              | Built; not yet tested by the founder                 |
| Walks W2            | Placing a 360 walk: the path notice, the shape following the pointer, Start and End on a drawing, the map or the 3D view, handles, Fine-tune, Save, Edit placement, Remove placement, Remove walk                                                                                                                           | Version 0.12.0 with pipeline pack 0.6.0, a 360 video and a drawing (see Walks W2, Before you start)                                                                                                                                                        | Built; not yet tested by the founder                 |
| Point cloud cleanup | Clip box, height range, box and lasso selections, Remove noise, Save cleaned copy, Apply cleanup on export, right-click actions                                                                                                                                                                                             | The build of this branch with pipeline pack 0.12.0                                                                                                                                                                                                         | Built; not yet tested by the founder                 |
| Volumetric report   | The rebuilt volumetric report: pictures taken at export with progress and Stop, every pile listed, the site overview, two pile cards per page with pictures and profile, the overlap warning, the offline HTML file                                                                                                         | The build of this branch and a stockpile project of yours with two survey dates (a copy is best)                                                                                                                                                           | Built; not yet tested by the founder                 |
| Telecom             | The telecom section finalized: the Antennas list, review, corrections, Flag antenna, Delete with Undo, labels, the measuring tools, the antenna export, Coverage from plan to export, and the figures on your own tower                                                                                                     | The build of the `feat/telecom-finalize` branch with the processing tools 0.36.0, the Demo tower and a tower project of yours with known antenna values (see Stage Telecom)                                                                                | Built; not yet tested by the founder                 |
| Confined spaces     | The confined spaces section finalized: importing a Flyability Inspector export, What arrived, spaces and the space crumb, findings and the location line, flight videos, measuring in a space, the greyed tools, the issue register by space, exports in local metres, and your own export                                  |

## Stage M5: your M4 feedback, fixed

Build: the M5 installer, 4 Oct 2026, or later. Below is what changed after your M4 feedback.

### Stockpile project

- [ ] Toolbar: **Photo | Elevation | Cut / fill** switch, always visible. Elevation colours the terrain with its legend.
- [ ] **Section** tool: click the first point, move the mouse: the camera stays still. Click the second point: the profile appears.
- [ ] Your boundary edit on P08 (31 Dec) is still there.

### Facade project

- [ ] Issue labels and count badges show only on the faces you can see, not through the building. Badges count only visible issues.
- [ ] No timeline: a thin **Timeline** bar at the bottom ("No video in this project"). Click it or press **T** to show it; remembered per project.
- [ ] Toolbar **pin** button (or **I**) turns issue tags off and back on; the severity heat map stays. The Layers popover agrees.

### Tank project (and every project with video)

- [ ] Each flight is **one continuous clip** (Flight 101 is 6:26), 1920×1080, sharper. Flight 102 is the right way up (the old pieces had it upside down for the first 5 minutes).
- [ ] A click on a clip bar plays from the clicked point.
- [ ] Video window: drag it by the title bar; resize from edges and corners (keeps 16:9); double-click the title to reset; remembered per project.
- [ ] Layers: an **eye at the top** shows or hides everything; one eye per group (Models, Point clouds, Maps, Video). Half-filled eye: some are hidden.
- [ ] The tank is **not cut automatically** when the drone goes inside. Toolbar tool **Inside the asset**: **Off**, **Cut**, **Transparent** with an **Opacity** slider. Point clouds hide while a mode is on. Remembered per project.
- [ ] **Split**: each side has a selector (3D view, Map, Video, Photos, Ortho and plans, Report: only what the project has). Try Video on the right, Photos on the left. The 3D view appears on one side only (except Compare dates, M6.1).

### Plant project

- [ ] Videos are 1920 px (same lengths as before: they were already full length).
- [ ] Full-resolution point cloud, **Elevation**: ground blue to green, tanks yellow to red; legend about 90 to 166 m. In the point cloud popover, **Elevation range** sliders stretch the ramp; **Auto** resets.
- [ ] Opens under a **sky** with **animated water** that stays off the land, and sun shadows on the plant, the ortho and the water.
- [ ] Toolbar **sun** button (right end): **Time of day** slider (morning sun from the east, evening from the west, moonlight at night), **Date**, **Capture time** (13:22, 21 Feb 2023) and **Now**, **Water** on or off and its **Level**, **Sky** or **Studio**, **Project defaults**. Remembered per project.
- [ ] The tank project opens in **Studio** (the dark look as before); you can switch it to **Sky**.
- [ ] **Settings, Graphics quality**: **Water** and **Shadow edges** per tier.

### Reports and Media

- [ ] **Settings, Report branding**: company name, logo (PNG, JPG, SVG), accent colour, cover preview.
- [ ] Without branding, a generated issue register (Issues, Export, PDF) has no logo and says "Made with Stratlas". With branding, your logo and name. The delivered PDFs of the flare and facade projects are unchanged (the brand in them is the client's own document).
- [ ] Flare project, **Media**: opens at once and scrolls smoothly (thumbnails instead of 2560 px originals).

## Stage M6: builder completion

Goal: build a complete deliverable inside Stratlas, from raw data to a reviewed, reported and packaged project. Everything below is merged: P1, P2, P3, R1, R2, R3, R4, A1, X1 and X2. Each builder step uses one of the sample datasets in `E:\Stratlas Data\samples` (each has a README with the same steps and the numbers to expect).

### Before you start

- [ ] The build stamp shows commit `4624bf2` or later (4 Oct 2026).
- [ ] **Settings**, **Processing tools**, under **Status**, shows **Version** 0.2.0. The pack is `E:\Stratlas Data\runtime\pipeline-pack-0.2.0`; the app takes the newest pack in that folder, so the old `pipeline-pack-0.1.0` can stay. If a job stops at once with "There is no pipeline called ...", the app is using an older pack.
- [ ] The samples are three folders in `E:\Stratlas Data\samples`: the inspection sample (its name starts with `inspection-`, 6 MB), the volumetric sample (`volumetric-`, 29 MB) and the road sample (`road-`, 104 MB). They are copies and crops; your projects and sources were not changed. Pick their files from there; the app only reads them.
- [ ] Work on new projects or copies. Pipelines and accepted detections write into the open project (always with a backup, never dropping your own issues).

### Project types (11 Oct 2026)

The type picker of **New project** has six cards. What a type sets up is deliberately small for now: tell us what each one should do next.

- [ ] Projects, **New project**. Under **Type**: **Survey**, **Construction**, **Vertical asset inspection** (selected), **Confined space inspection**, **Data fusion** and **Road**, each with one line saying what it is for.
- [ ] Before you type, the grey example texts are neutral: **Name** shows "Tank farm inspection", **Customer** "Customer name" and **Site** "City, country". On the next step, the empty **Typed coordinate** box shows the examples "25.1000, 55.2000, 12" and "318490.6 2777230.4 12" with "or" between them.
- [ ] Name `Types check`, pick **Confined space inspection**, **Next**. **Typed coordinate** `25.1000, 55.2000, 12`, **Next**, **Next**. The summary reads **Type** "Confined space inspection". **Create project**.
- [ ] The empty project says "Confined space inspection" above "Add raw data to Types check", and under **Add first** four lines of data to start with, the first being "The Flyability Inspector export of the inspection: drop its folder here". **Import files** works as before.
- [ ] A new **Survey** project has the **Survey data** block on the last step, as Volumetric had. A new **Road** project opens in **Road setup**, as before.
- [ ] A new **Construction** or **Data fusion** project has no **Survey data** block on the last step. Its empty project shows that type above the heading. Under **Add first** it lists three lines for **Construction** and four for **Data fusion**.
- [ ] A project made before this change opens as before. If it is still empty it shows its older type: **Inspection**, **Survey**, **Road**, **Digital twin** or **Data fusion**.

### P1 Inspection from raw data (the inspection sample)

Places detections (boxes on posed photos) on the model, groups them into issues, makes contact sheets and the stats for the report. The sample is 20 photos from inside a tank, with GPS and gimbal tags, the tank model and one AI pass with 8 accepted and 9 waiting boxes.

- [ ] Projects, **New project**: name `Tank sample`, type **Confined space inspection** (it was **Inspection** before 11 Oct 2026), **Next**.
- [ ] Origin: **Typed coordinate**: type the origin given in the sample's README. The CRS list selects **WGS 84 / UTM zone 39N**, EPSG:32639, "site zone". **Next**.
- [ ] Severity model: the lining model that comes from the delivered tank project (5 levels). **Next**, **Create project**. The project opens empty.
- [ ] **Import files**: the 20 photos in `photos\` and the tank model (the `.glb` file in the sample folder). "Imported 21 of 21 files", no Camera heights card (these photos carry absolute altitude only), **Close**. The cameras sit inside the tank.
- [ ] Copy the AI pass (the `.json` file in the sample's `detections\` folder) into `E:\Stratlas Data\projects\tank-sample\detections\` (make the folder). Detection passes always live in `<project>\detections\`.
- [ ] Sidebar **Detections**, **Turn detections into issues**: the dialog is titled **Inspection: detections to issues** and says "Runs in Tank sample." It asks for the inspection's options only, never a project folder. **Unreviewed AI detections** is **Leave out until a person accepts them**. **Start**: the **Processing** drawer opens on the new job.
- [ ] Six steps: Read the project, Contact sheets, Read detections, Place detections on the model, Group into issues and stats, Write to the project. Then **Done**. The log says "Not counted: 9 draft, not reviewed" and "Issues: 4 new".
- [ ] **Issues**: D01 Coating blister, D02 Corrosion, D03 Patch damage (severity 4), D04 Coating blister, all "Lining Roof", pinned on the tank roof where the findings F04, F05, F02 and F06 of the delivered tank project are.
- [ ] Run it again (**Turn detections into issues**): "Issues: 0 new, 0 updated, 4 unchanged". Nothing duplicated. Contact sheets are in `<project>\inspection\contact\`.

### R1 Detections review (same project)

One detections contract: every pass (yours, AI, model) is a file in `<project>\detections\`; the review writes its decisions back into that file; `inspection.run` places reviewed boxes on the issue the review made and never makes a second issue for them.

- [ ] Sidebar **Detections**: "9 waiting · 8 accepted · 0 rejected". **Photos shown**: **With detections** or **All photos**.
- [ ] Pick photo 101-0007. The 41% box in the top-left corner is the false alarm ("Shadow on the lining"): **Reject** (**X**), then **Reopen** it and reject it again.
- [ ] Inspector: **Class** (**C**), **Severity** (**1** to **5** on the tank lining model), **Uncertain (U)**, **Note (N)**. **J** and **K** step through detections.
- [ ] **Accept** (**A** or **Enter**) a waiting box: "Accepted as issue <code>." **Open in Issues** shows it as a draft issue with this photo.
- [ ] A second box on the same spot: **Link** (**L**), find the issue by code or title: the box becomes a sighting of it.
- [ ] Accept or link the rest: "0 waiting · 16 accepted · 1 rejected" (when you accept each box on its own). The save state reads **Saved**; the AI pass file in `detections\` now holds your decisions.
- [ ] **Ctrl+Z** and **Ctrl+Y** undo and redo review changes. **Ctrl**+click selects several tiles; **Clear selection** empties it. The confidence slider hides proposals under "Confidence N% and up".
- [ ] Run **Turn detections into issues** again: the log says "Not counted: 1 rejected" and "8 accepted in the review (8 placed on the model)", "0 new ... 4 unchanged". The issues you accepted get their pin on the shell joints; none is made twice.
- [ ] **Reopen** the rejected box, **Accept** it and, within a second, click **Turn detections into issues**, **Start**: the save state reads **Saved** before the job appears, and the log counts the box you just accepted in "accepted in the review".
- [ ] Only if a save fails (the save state reads **Not saved**): **Start** shows "The latest detection changes could not be saved, so processing was not started." with the reason, and no job starts.
- [ ] Select a box on a photo: its details have **Outline** (**M**), which outlines the object in the box. With older processing tools that have no mask model, **Outline** is not there.
- [ ] Flare project (299 photos): the contact sheet scrolls smoothly. In a package opened in the player the screen says **Read only**.

### R2 Detect with AI

Needs Cloud AI on and a key with a vision model (Settings, AI providers). Use the tank sample project.

- [ ] **Ctrl**+click 2 to 4 tiles (**All photos**), then **Detect with AI (4 photos)**.
- [ ] **What to send**: the selected photos, the photo in the editor, all photos without detections, or **Video frames** (a **Clip** and **One frame every** N **seconds**). **Images per request**. **What to look for (optional)**.
- [ ] **Estimate**: "4 images in one request, about ... tokens in and ... out: about $..." and "An estimate from list prices. The provider's invoice is authoritative."
- [ ] **What leaves this workstation**: thumbnails of exactly those images. Open **Instructions and request text** to read the full request.
- [ ] **Send 4 images**: progress, **Stop** works, then **Done** with tokens and cost. The results land as a new pass file in `<project>\detections\`.
- [ ] Proposals are **Waiting** with "Proposed by <model>, prompt <version>." and "Confidence N%". Nothing is in Issues until you accept it. A label the project does not know: "The model called it "...". Pick a class."
- [ ] Cloud AI off: the dialog says so and Send is greyed out. A wrong key: the provider's exact error, nothing added. **Settings, Usage and cost** includes the detection tokens.

### P2 Volumetric survey from raw data (the volumetric sample)

Two survey dates (DSM and ortho GeoTIFFs) of a corner of a stockpile yard with two piles.

- [ ] Projects, **New project**: name `Stockpile sample`, type **Survey** (it was **Volumetric** before 11 Oct 2026), **Next**.
- [ ] Origin: **Typed coordinate**: type the origin given in the sample's README; the CRS list selects **WGS 84 / UTM zone 39N**. **Next**, **Next**.
- [ ] **Survey data**: **Survey date** `2020-12-31`, **DSM GeoTIFF** `2020-12-31_dsm.tif`, **Pick orthomosaic** `2020-12-31_ortho.tif`.
- [ ] **Add a second survey date** without a surface: "Every survey needs a DSM or a point cloud." and **Create project** stays greyed out. The same date twice: "Two surveys have the same date."
- [ ] Second date `2021-01-10` with `2021-01-10_dsm.tif` and `2021-01-10_ortho.tif`. The summary reads "2 survey dates, built after creating (see Processing)". **Create project**.
- [ ] The **Processing** drawer opens by itself on **Volumetric survey** (about 20 s): Read the surveys and set the grid, DSM of survey 1 and 2, Ortho tiles of survey 1 and 2, Detect piles, toe lines, bases and volumes, Package the kit grids, Terrain meshes, ortho pyramids and volumes, Write to the project. **Done**.
- [ ] **Scene**: two textured terrains, and 2 piles under **Stockpiles** in the left sidebar and in the right panel under **Project**, **Volumes**, **Inventory** (P06 and P07 of the delivered stockpile project, numbered P01 and P02 here). The number beside **Volumes** is 2.
- [ ] Reference figures of the delivered project, on its triangulated toe base: P01 1,612.6 m³ (31 Dec) and 1,446.7 m³ (10 Jan), P02 262.4 and 309.7 m³; change -342.3 and +89.2 m³; the README lists all four of its bases. The app computes each pile on **Toe surface**, a triangulation of the toe line, so its figures can differ a little from these.
- [ ] Switch dates (the dates strip under the view, or **Alt+Left** and **Alt+Right**): the **Volumes** header and the pile rows follow.
- [ ] Click a pile's row in **Inventory**: the pile panel opens in the **Selection** tab with **Back to inventory**; in 3D the pile is red over a blue base in a glass box. Click a pile in the 3D view: the same panel, without the link.
- [ ] In the pile panel, click the **Base** chip and pick **Lowest point**, then **Toe surface** again: the volume follows each time, and the inventory names the same base.
- [ ] **Tools**, **Volumes** holds **Draw volume** and **Swipe** only. **Swipe** (3D view) slides between the first and the last survey.
- [ ] Quit Stratlas during a run and reopen: the **Processing** chip reads "1 needs attention", and in the drawer, under **Finished**, the job shows **Interrupted** with **Resume**. Once the drawer has been opened the chip goes back to **Processing** and stays so at the next start. Resume carries on from the next step.

### P3 Road survey from raw data (the road sample)

A 250 m stretch of the delivered road project, km 3.00 to 3.25: ortho, centreline, defect polygons and the delivered pavement footprint.

- [ ] Projects, **New project**: name `Road sample`, type **Road**, **Next**.
- [ ] Origin: **Typed coordinate**: type the origin given in the sample's README; the CRS list selects **WGS 84 / UTM zone 38N**, EPSG:32638. **Next**.
- [ ] The severity step preselects **Road distress (ASTM D6433)**. **Next**, **Create project**. The project opens in **Road setup**: "This road survey has no road model yet ...".
- [ ] **Import files**: the ortho GeoTIFF of the sample (the file ending in `-ortho.tif`). "Imported 1 of 1 files".
- [ ] Optional: **Draw centreline**: the stage switches to the map; click along the road; **Backspace** removes the last point; **Finish**: "Centreline saved as road/centreline-drawn.geojson." **Run the road builder** opens the start dialog with the drawn centreline filled in.
- [ ] In the road setup panel, **Run the road builder** opens the **Road survey** dialog, which says "Runs in Road sample." It asks for: **Centreline** `centreline.geojson` (the delivered chainage 3.00 to 3.25 km), **Orthomosaic GeoTIFF** the ortho, **Defect polygons** `defects.geojson`, **Sample units**: the **Square grid** option (as delivered for the road project), **Pavement raster** `pavement.tif`. **Start**.
- [ ] **Done** in about 20 s. The log: "78 defects: 52 Transverse cracking, 10 Longitudinal cracking, 8 Raveling, 6 Bleeding, 1 Rutting, 1 Block cracking" and "73 sample units (grid), network PCI 95.6 / 88.3 / 77.4".
- [ ] The 50 grid units wholly inside the stretch have exactly the PCI of the delivered road project (click one in the PCI grid and compare with the same cell in that project).
- [ ] **Scene**: the road workspace as in the delivered road project: chainage ruler, "78 of 78 defects", **P** for the PCI grid with its legend, click a defect row for its **Close-up**.
- [ ] Variant: **Sample units** **Along the road** (default 31 m units): 8 units, network PCI 97.3 / 91.2 / 81.8.

### R3 Report text and R4 project report

Do this on each sample project, and on the tank, flare and road projects.

- [ ] **Reports**, **Report text**, **Edit report text**: executive summary, method and findings overview. With Cloud AI off, **Fill from template**: "Cloud AI is off, so the text was filled from a template. Replace the parts in [brackets]."
- [ ] With Cloud AI on, **Draft with AI**: the first time a preview shows exactly what is sent (the instructions and the statistics, no photos, positions or notes); **Send**. Edit the text, **Save version**. **Versions** lists AI draft, Template and Edited versions; **Restore this version** brings one back. **Back to the reports**.
- [ ] **Project report**: **Sections**, **Issue pages** (**Every graded issue**, **All but the lowest level**, **None, register only**), **Export project report PDF**. The PDF: cover with your branding (or "Made with Stratlas"), contents, executive summary (your saved text), scope and method, site and data with a locator map, statistics, findings register, one page per issue, appendices.
- [ ] Volumetric sample: the stockpile map and the volume table. Road sample: the road ratings; road surveys default to **All but the lowest level**.
- [ ] A project with no issues (a new empty one) still prints.

### A1 Calibrate video (plant project)

The plant project already carries the A1 calibration: one 70.9 degree lens and an orientation and position offset per clip for all 25 clips, fitted on the corrected camera heights. The 8 degree pitch error of M5 is gone.

- [ ] Plant project, play any clip (all 25 are calibrated): the live frame drapes onto the tanks and pipe racks without the old pitch offset; the drone-eye view lines up with the model.
- [ ] **Calibrate video**: **Time offset**, **Field of view**, **Orientation** (**Pitch**, **Yaw**, **Roll** offset), **Position** (**East**, **North**, **Up**, metres), each with a live preview.
- [ ] **Point pairs**: click a sharp feature in the frame, then the same feature on the model (or type its coordinate), **Add pair**; three to six pairs across the frame; **Values to fit**; **Fit**: "Fitted from N pairs: ..." with **Before fit**, **Error now** and **Held out** errors.
- [ ] **Refine automatically** lines the frame up with the model by their edges; on the plant project it often says the edges do not agree clearly (see [KNOWN-LIMITS.md](KNOWN-LIMITS.md)): use point pairs.
- [ ] **Save calibration**, optionally "Use this orientation and position for all N clips of this flight": "Saved: offset ..., field of view ..., orientation ..., position ...". **Reset** goes back to the saved values.

### Video, models and point clouds in Import

Use the tank sample project or a new empty one.

- [ ] Drag in a DJI video with its `.SRT`: a clip with its flight path appears and plays in sync.
- [ ] Drag in a GLB, then **Georeference** it by clicking 3 point pairs; residuals show.
- [ ] Drag in a small LAS or LAZ: a job under **Processing** converts it (progress, log); the cloud appears when done.
- [ ] Drag in a few hundred photos together with a small LAS or LAZ: the panel reads "Importing N of M", the cloud's row reads **Queued** and its job runs under **Processing**. When the import ends, the photos and the point cloud are both in **Datasets**, also when the cloud was converted before the last photo was in.
- [ ] In a project with a survey date, drag in a few hundred photos. While the panel reads "Importing N of M", right-click the date folder in **Datasets**, **Rename**, type a new name and press Enter. Then right-click a group heading and pick another date under **Move to date**. When the import ends, the new name and the move are still there, and the photos are in.
- [ ] **Import files**, pick a GeoTIFF over 300 MB (or over 12,000 x 12,000 pixels, or saved as a BigTIFF): the panel reads "Nothing imported: 1 file failed" and the file's row reads **Failed** with "This GeoTIFF is too large to import yet (over 300 MB, over 12,000 x 12,000 pixels, or a BigTIFF). Reduce or split it in other software, then import the parts." No job starts. In a batch, the other files still come in.

### Camera heights in Import

- [ ] In a project made from a typed origin, import DJI photos or a video with its `.SRT` that logged relative altitude: the **Camera heights** card asks **Relative altitude + take-off height** (**Take-off height H (m)**, proposed from the model under the take-off point, or the origin height with a warning) or **Absolute altitude + datum offset** (**Offset (m)**, saved as the project's vertical datum).
- [ ] After the import the panel says which altitude was used and with which number. A project made from a photo origin imports without asking.

### X1 Packages and map packs

- [ ] Tank project, **Reports**, **Export package** (`.aio`): optionally set a passphrase; leave out the point clouds to keep it small. Switch on **Include the map region for this site**, set **Detail up to zoom** and **Margin**. A line reads "From <pack>: N tiles, size" and the package size grows.
- [ ] Switch on **Allow the customer to extract an editable copy**. **Export**: "Package written."
- [ ] Double-click the `.aio` (or Projects, Add): it opens in player mode: welcome screen, "Read-only package" chip, no annotation tools, cloud AI off.
- [ ] **Start exploring**, press **2** for the map: streets draw. **Settings, Offline maps** lists the region as **In open package**. Best check: on a PC or data folder without the regional map pack, the map still draws from the package.
- [ ] **Reports**, **Edit a copy**, **Extract to edit**: progress, then a new project opens with "Copy of <file>.aio" in the title bar and no "Read-only package" chip. Annotate the copy: the issue is saved in the new project; the `.aio` file is unchanged.
- [ ] A package exported without the allow switch: "The sender did not allow editing this package ...".
- [ ] Stockpile project, **Reports**, **Export package**: under **Layers** there is no "Original review viewer" row. **Export**, then open the `.aio`: the welcome screen has no tip about the original review, the sidebar has no **Original review**, and the piles and their volumes show as in the project.
- [ ] If you have a package (`.aio`) of the stockpile or road project exported before 0.11.4: it still opens, "Read-only package", with no **Original review** in the sidebar and nothing about it on the welcome screen.
- [ ] Resumable download (only if you agree to a download from build.protomaps.com): **Settings, Offline maps**, **Add a region**, a small country, start, quit Stratlas mid-download. Reopen: **Interrupted**, "The download stopped at ... Resume continues from there ...". **Resume**: it finishes and the pack shows as downloaded.

### X2 Point cloud streaming smoothness

Measured on this PC: the recorded fly-through of the plant project holds 60 fps with a p95 frame time of 16.8 ms in 5 of 5 runs (M4: 53 to 55 fps, p95 flipping between 16.8 and 33.3 ms).

- [ ] Plant project, full-resolution cloud on, **Ctrl+Shift+F** for the performance overlay.
- [ ] Fly from the overview down to a tank, then along the pipe racks: detail streams in without the regular stutter of M4; frame time mostly under 20 ms.
- [ ] No freezes of a few hundred ms when the ortho loads new tiles. Turn and zoom quickly: coarse detail first, finer after, no holes left behind.
- [ ] The tank project with its LiDAR on: just as smooth.

### End to end (the M6 exit)

- [ ] One project from each sample (inspection, volumetric, road): built, reviewed (inspection), report text saved, project report exported, and exported as a package that opens in the player.

## Stage M6.1: your M6 feedback, fixed

Build: the M6.1 installer, 5 Oct 2026, from main at commit `c0fda90` or later. All nine fixes are merged.

### Point clouds

- [ ] Tank and plant projects, toolbar **Point cloud**, **Point size**: 1x looks as before; at 2x the points are at least 2 px, at 4x at least 4 px. The colours do not change.

### Issue card

- [ ] Pick an issue anywhere: a pin or code label in 3D, a count badge list, a map marker, a timeline mark, a row in **Issues**, a defect row in the road project, or **Ctrl+K**. The right panel unfolds if it is folded and shows the issue card.
- [ ] The card shows code, title, severity, status, class, **Zone**, its place in the list ("N of M"), **Recommended action** and **Note**. The best photo is cropped around the defect with its box drawn; the other photos sit in a strip.
- [ ] An issue seen in a video shows the frame with **Jump to m:ss**: the clip plays from there.
- [ ] **Previous issue**, **Next issue** and **Fly to the issue** work. The edit form is folded under **Edit issue**; a read-only package has no **Edit issue**.
- [ ] Click the photo: it opens full size over the app. **Fit**, wheel to zoom, drag to pan; **M** turns the markings off and on; Left and Right step through the issue's photos; **Open in Media**; **Esc** closes.

### Evidence in split

- [ ] Tank project, pick an issue in the 3D view: the stage switches to **Split** with the issue's photo on the other side, and the 3D view flies to the issue. **Esc** or **×** restores the layout.
- [ ] Switch off **Open evidence in split** on the card (on by default): picking in 3D now opens only the card.

### Media

- [ ] Tank project, **Media**: a photo with findings has a count badge in its worst severity colour, a tinted border and the boxes drawn on the thumbnail. The bar reads "N photos with findings".
- [ ] **Only with findings** hides the other photos. **Order**: **As captured**, **Worst first**, **Most findings first**.
- [ ] **Severity** (next to **Order**) works without the agent and with **Cloud AI** off: choose a level and only photos with a finding of that level show. **Any** shows them all again. A level that no photo has: "No photos match this filter."

### Tank project

- [ ] Orbit around the tank: the concrete ring around the base does not flicker.
- [ ] Every photo in **Media** and in the viewer is upright (they were turned 180 degrees, not only the straight-down ones). F13's box still sits on the blister.

### Maps

- [ ] Every street map is dark, also in the light app theme: the **Map** view, a map side of **Split**, the ground under a 3D site, the road project, the map pickers in **New project** and the road builder, **Settings, Offline maps**, and packages. Zoom buttons, scale and popups are dark too.
- [ ] Delivered map rasters (orthos, plot plans) look as before.

### Drone telemetry (plant and tank projects)

- [ ] Play or scrub a clip: the flown path is solid teal up to the playhead, the rest dashed. A shadow track on the ground with drop lines, and amber distance ticks ("250 m", "1.25 km") from START.
- [ ] The HUD plate reads DIST, T+, AGL, EL, GS, HDG and GMB.
- [ ] **D**, the toolbar button or **Ctrl+K** turns it off and on. On by default; remembered per project.

### Photo and panorama markers

- [ ] Plant project: the 12 photos show as 5 places, one of them with a "4". Photos within 1.5 m share one marker.
- [ ] Markers that overlap on screen merge with a count and split as you zoom in; at most 36 icons per layer.
- [ ] Hover a marker: the count and the time span. Click a merged marker: a small list with thumbnails.
- [ ] Icons are smaller: a photo is a rounded square with a camera, a panorama a circle. A click still opens them.

### AI agent

- [ ] In any window, also after clicking the video, ask the agent to move the camera. Plant project: "fly to tank 3", "show the jetty", "where the drone was at 13:25". Tank project: "go to issue F05", "go to" followed by a latitude and longitude on the site. Anywhere: "top view", "orbit", "zoom in", "frame everything".
- [ ] After each move the agent says where the camera is; **Undo** on the step in the panel goes back.
- [ ] An ambiguous name: the agent lists the candidates and asks which one.
- [ ] Only if you remove the Workspace ID to try it: the "not scoped to a workspace" error shows a **Workspace ID needed** card in the agent panel with **Anthropic workspace ID**, **Test and retry** (sends your last message again, once) and **Open AI settings**.

### The agent shows you things (12 Oct 2026)

Needs **Cloud AI** on and a saved provider key. These steps were checked with a scripted test model only: no real model has been tried yet. If the agent does something else, write down the request and what it did. Use **Demo tank farm**.

- [ ] **Settings**, **AI providers**: a key is saved. **Settings**, **Privacy and cloud**: switch on **Cloud AI**. The title bar chip reads **Cloud AI**. Open **Demo tank farm**.
- [ ] On **Scene** the agent is at the bottom of the right panel, as before. An empty conversation offers up to four requests as buttons, for example **Take me to the most severe finding**. A click on one sends it.
- [ ] With nothing selected, type "Take me to the most severe point on this asset" and press **Enter**. The first message in a project asks "Send to <provider>?": click **Send**. Finding F04 is selected, the 3D view flies to it and its photo opens beside the 3D view. The answer should name F04, its severity (Severe) and its asset.
- [ ] Type "Open up images with the highest level of severity". **Media** opens with **Severity** on "Severe", **Only with findings** pressed, **Order** on **Worst first** and one photo. The agent column is open on the right with both requests in it.
- [ ] In **Severity** choose **Any**: every photo with a finding shows again. Click **Only with findings**: all photos show.
- [ ] Type "Show the photos on Tank T-101". A chip "On Tank T-101" shows above the photos, and only photos of that tank show. Click the x on the chip: the chip goes.
- [ ] Type "Show me the findings in the Tank T-101 area". **Issues** opens with a chip "On Tank T-101" above the list, and every row is a finding on that tank. Click the x on the chip: the chip goes.
- [ ] Press **Undo** on the last step in the agent column: the screen and its filters go back to what they were before that step.
- [ ] From **Media**, type "Show me finding F01": **Scene** opens, F01 is selected, the camera flies to it and its photo opens beside the 3D view. The same conversation is now in the right panel.
- [ ] On **Issues**, click **Agent** in the title bar: the column folds. Click it again: it unfolds. **Ctrl+Alt+B** does the same. Go to **Media** and back: the column is as you left it, with the same conversation. **Detections** and **Reports** have the same column. On **Scene** there is no **Agent** button.
- [ ] Go to **Settings** and back to **Issues**: the conversation is still there. Open **Demo change site (2 dates)**: the conversation is empty and the chips are gone.
- [ ] On **Issues**, pick a severity in the filter row above the list, go to **Media** and back: the filter is still set. It is cleared when you open another project.
- [ ] In a window about 1100 px wide with the column open, **Media**, **Issues**, **Detections** and **Reports** stay usable and nothing scrolls sideways. Below 1280 px the **Agent** button shows only its icon.

### Stockpile project

- [ ] No frame around the orthos in 3D; the plant project's ortho and the road project's edges are clean too.
- [ ] One survey date at a time: turn on the other date's ortho or terrain and the view switches to that date.
- [ ] The piles are hidden when the project opens, with the hint "Click a pile to see its outline and volume. Esc hides it."
- [ ] Click a pile on the terrain or in **Volumes**: the camera flies to it and shows its outline, body and a callout like "11,379 m³ · 18,206 t · 11.3 m high". Hover a pile: only its name. **Esc** or a click on empty ground hides it.
- [ ] The eye on a row keeps that pile visible; the eye at the top shows every pile (remembered per project). The pile's detail shows **Fill**, **Cut**, **Net**, the base and **Last edit**.
- [ ] **Elevation**: **Colour ramp** Turbo (the default), Spectral, Viridis, Terrain, Inferno, Greyscale; **Low** and **High** sliders in metres and **Auto**; **Hillshade** (on by default). The legend reads in metres.
- [ ] A project that an installed street map pack covers opens in 3D on the street map (also one with its own ortho, model or point cloud): sharp under the site, out to the horizon. The street map button in the stage toolbar (under **More tools** in a narrow window) reads "Hide the street map under the site". Click it: the street map goes and the button reads "Show the street map under the site". The choice is still there after reopening the project. With **Imagery around the site** or **Terrain around the site** ticked in **Layers and issue pins**, the street map gives way and the button is greyed out: "The street map is hidden while imagery or terrain around the site is on (Layers)". **Layers and issue pins** has no street map row.
- [ ] Open a project whose site no installed street map pack covers (**Settings, Offline maps** lists the packs): there is no street map under the site, and the street map button is greyed out and reads "No installed map pack covers this site".
- [ ] Open the stockpile project and the road project: each opens on **Scene**. The sidebar lists **Projects**, **Globe**, **Scene**, **Issues**, **Media**, **Detections** and **Reports**, with no **Original review**. **Datasets** has no row for the old viewer.
- [ ] **Ctrl+K**, type "original review": nothing is offered, no command and no layer.

### Compare dates (stockpile project)

- [ ] **Compare dates** sits next to **3D**, **Map** and **Split**. From 3D or Split it opens two 3D views, from **Map** two maps: the first date on the left, the last on the right. Remembered per project; **Stop comparing dates** leaves it.
- [ ] Each side has a date selector; picking the other side's date swaps the two. With **Link the two views** on, orbit, pan and zoom move both sides.
- [ ] Click P05 on one side: P05 is outlined on both, and both sides draw its toe line and volume body for their own date.
- [ ] With two 3D views, click **Elevation** in the stage toolbar (under **More tools** in a narrow window): both views are coloured by elevation, each on its own survey. The left view has the legend with the ramp and range controls, the right view the same legend without controls. Move a range slider on the left: both views and both legends follow.
- [ ] Click **Cut / fill**: both views show the height change colours and the legend. Click **Photo**: both go back to the photo.
- [ ] Save a survey measurement (**Survey measurements**, a distance, **Save measurements**), then **Compare dates**: the line and its label are drawn on both 3D views. Choose **Map** on both sides: it is drawn on both maps. A measurement that belongs to one survey date shows only on the side with that date.
- [ ] In the ordinary **Split** (3D beside the map) on a project with two or more survey dates, set the two sides to different dates: a measurement that belongs to one survey is drawn only on the pane that shows that date; a measurement of the whole site is drawn on both.
- [ ] Still left view only: drawing a measurement, editing a pile boundary, picking a section line, the swipe.
- [ ] **Split** with **Ortho and plans** on both sides shows two orthos side by side.
- [ ] With the street map on, click **Compare dates**: both 3D views show the same street map under the site. Click the street map button: it goes from both views.

### Dates and report branding

- [ ] Road project, open a defect: **Recorded** shows 2 Apr 2024 (the local day), not 1 Apr.
- [ ] **Settings, Report branding**: type a company name, press **Enter**, then pick a logo straight away: the report keeps both.

## Stage M7 (later): signed builds and updates

The rest of M7 passed on 6 Oct 2026. These need the signing secrets in GitHub (`docs/release/SECRETS.md`) and a second version, so they wait:

- [ ] Online update from 0.7.0 to a newer version, **Return to 0.7.0**, and the "did not start correctly" offer after a failed first start.
- [ ] Signed installer showing Synapse Solutions.
- [ ] macOS dmg (Apple silicon and Intel), `.aio` double-click and `stratlas://` links.
- [ ] The Store submission checklist (`docs/release/STORE-SUBMISSION.md`).

## Stage M8: change and modelling

Everything here runs offline on the new bundled demo **Demo change site (2 dates)**: a made-up site flown on 2 Mar 2026 and 13 Apr 2026, with known changes planted on purpose. Opening it makes a working copy, so the bundled demo is never changed.

### Before you start

- [ ] Install `QuadrionAI-0.11.4-win-x64-setup.exe` (M8 was built in 0.8.0; 0.11.4 contains it). **Settings, About and updates** shows version 0.11.4.
- [ ] Copy the folder `E:\Dev\AIO Software\apps\desktop\dist\pipeline-pack-0.3.0` into `E:\Stratlas Data\runtime\`. **Settings**, **Processing tools** then shows **Version** 0.3.0 under **Status**. The change, drawing and fitting jobs need it.
- [ ] **Projects** shows three demo cards, one named **Demo change site (2 dates)**. The first-start welcome still opens the 0.7.0 demo.

### The change demo

- [ ] Open **Demo change site (2 dates)**: it has two survey dates. The later ortho shows a new shelter, a missing blue container, a moved yellow skid, a pit, a new track and a dark cloud shadow.
- [ ] Play **Drone video 2026-04-13**: a short, low-resolution orbit that plays and seeks.

### Changes panel

- [ ] Click **Compare dates**: two 3D views, first date left, last date right.
- [ ] Click **Show changes** (flag button next to Compare dates): the right panel opens on **Changes**, with Earlier and Later set to the two dates.
- [ ] Click **Find changes**:
  - issues: 1 New, 1 Grown, 1 Resolved, 3 Unchanged;
  - detections: one row per place on the ground (1 new, 1 resolved, 2 unchanged);
  - map layers: the fence reads "reshaped" and the track "added".
- [ ] Click the **New** issue row: both views fly to it, its pin is ringed on both dates and shows faint on the earlier date.
- [ ] Click the **Resolved** row, **Close as resolved**, **Yes, close it**: in **Issues** that issue is now closed. It was open before.
- [ ] Click the added track row, then **Make issue**: a new draft issue appears in **Issues**, dated to the later survey, and the row says Confirmed.
- [ ] Go to **Projects** and open the demo again: the **Changes** tab keeps your reviews.
- [ ] Click a layer in **Datasets**. On its Selection card, set **Belongs to date...** to the other survey: while comparing, the layer moves to that date's view.
- [ ] With cloud AI on, ask the agent "What changed between the two surveys?": it gives the same counts as the panel.

### Imagery and surface change

- [ ] In **Changes**, click **Run imagery change**. The job runs under **Processing** and finishes there, and two layers appear: "Imagery change heat map ..." and "Imagery change areas". The new building and the removed container are outlined; the cloud shadow and the colour tint are not.
- [ ] Click **Run surface change**: the grown stockpile shows fill, the new pit shows cut, with site totals. Blue is cut, red is fill; the legend reads in metres.
- [ ] While comparing dates, open the compare bar from the stage toolbar (next to **Compare dates** and **Show changes**). **Swipe**: drag the divider across the site, earlier date left, later right. The arrow keys move it, and Shift+arrow moves it by 10%.
- [ ] **Blend**: the slider fades the later date in. **Side by side** restores the normal split.
- [ ] Pick the imagery heat map: its legend reads "Change score".

### Point cloud and model change

- [ ] In **Changes**, click **Run cloud change**: a layer "Cloud change ..." appears under Point clouds, and the clouds switch to **Colour by: Change** on their own. Moved and new objects are amber or red, the rest grey. The legend reads 0.00 m to 0.30 m.
- [ ] Drag **Hide changes under** to about 0.10 m: the grey points disappear. Point at a red point: "Under the pointer: 0.xx m".
- [ ] While comparing dates, the change legend is in each 3D view that shows the change cloud. A view that does not show it has no change legend. "Under the pointer" reads the view you point at.
- [ ] While comparing dates, colour the point clouds by **Elevation** (**Colour by**): each 3D view has its own legend, with the automatic range of its own cloud.
- [ ] Click **Run volume change** in the legend: fill, cut and net volume appear in the legend.
- [ ] Click **Run model change**: parts are listed as moved, added, removed and changed (the dented tank). Clicking a row outlines the part on both dates. Switch on the hidden layer "Model change ...": the dent is amber to red.

### Same view on the other date

- [ ] Press **3** for Split and choose **Frames** in the right pane: a frame from one date next to the same view from the other, with how far apart they are ("1.3 m, 2 degrees apart").
- [ ] Play or drag the timeline: the other side stays on the same view.
- [ ] **Swipe** with **Line up the ground** on: roads and edges match across the handle. **Blend** halfway: new structures appear faintly over the old ground.
- [ ] In the video window title bar, click **Same view on the other date** (clock icon): the split opens with Frames on that clip.
- [ ] In the split's **Photo** pane, click **Same view on the other date**: the matching photo from the other date shows beside it; **Next photo** keeps the pairing.
- [ ] In **Changes**, click **Find changes in matched frames**, then open **Detections**: the changes show as draft boxes labelled "change" on the later photos.

### Model builder (models from drawings and scans)

- [ ] Press **Ctrl+K**, type "model", choose **Open the model builder**: the panel opens beside the 3D view.
- [ ] **Import drawing (DXF)**, choose the unitless plot plan in the demo's `sources` folder, **Import**: "... Set the drawing units ... and import again."
- [ ] Import the demo plot plan in metres: "The drawing is imported ..." and the plan lies on the ground.
- [ ] **Place by points**, with two pairs typed or clicked:
  - "960 1960" on the plan to "301665 2575038" on the site;
  - "1040 2040" on the plan to "23.27346421, 1.0617853" on the site.
    Then **Place the drawing**: the plan lies over the site.
- [ ] **From drawing**: tanks with their tags, and buildings, appear as drafts with heights.
- [ ] Select a tank, change **Height** and press Enter. Press **A** to accept it (or **Accept all drafts**), then **Build model**: "The model is built", and clicking tank **T-201** selects its tag.
- [ ] Choose the modelling scan **Point cloud 2026-04-13**, then **From point cloud**: "N draft parts fitted", each showing "Fitted, x.x cm off".
- [ ] Select one part, press **R** (rejected), accept the rest and **Build model**.
- [ ] With cloud AI on, ask the agent to build one of the drawing's tanks (for example "Build tank T-202 from the drawing"): a draft step waits for **Approve**. With **Allow cloud AI for drawings** off (the default), the agent's result names no tags or sizes.

### Local detection

- [ ] **Settings, AI providers, Detection models**: "onnxruntime 1.30.0 on DirectML (graphics card)" (or CPU).
- [ ] Tick the licence checkbox, **Import model**, and pick `model.json` in the demo's `sources\marker-detector` folder: "Imported Marker test detector." The card shows yolo-v8, 320 x 320, MIT.
- [ ] Import a broken model (any text file renamed `model.onnx` next to a `model.json`): a red "The model could not be loaded: ..." and the app stays up.
- [ ] In the demo, open **Detections**, choose **All photos**, select photos, then **Detect with AI**, **Local model**. It says "Runs on this computer ... Nothing leaves this computer. Free." Run it: "x of N photos checked", "Cost: free". Draft boxes sit on the magenta markers. Accept two with a number key, then **A**.
- [ ] Turn Wi-Fi off and run it again: the same.
- [ ] Start a run and press **Stop**: "Stopping after this photo", then **Stopped**. **Run the remaining N** finishes it.

### Offline agent

Install Ollama (or LM Studio) yourself and pull a model that supports tool calling.

- [ ] **Settings, AI providers, Local model**, **Find models**: your server and its models, with badges (Tools, Vision, context, size). Click a model: "In use". **Test**: "Tools yes, vision ... First answer in N s."
- [ ] Turn on **Offline agent**: "Every task runs on <model>. Nothing leaves this machine." The status line reads "Agent: local (offline) · <model> on this machine".
- [ ] Turn Wi-Fi off, open the change demo and ask "Fly to tank T-201": the steps run, the camera moves, there is no send preview and the meter shows $0.00.
- [ ] Choose a model without tool support and **Test**: "Tools no". Ask the agent to act: the panel says it can only answer in text, and shows no tool steps.
- [ ] Ask something and press **Stop** at once: "Stopped."
- [ ] Type a LAN address (for example `http://192.168.1.20:11434/v1`) and **Find models**: a warning that it is on another machine. With cloud AI off, it is refused.
- [ ] Turn **Offline agent** off: your earlier AI routes come back.

## Stage M9: team and audit

M9 adds a signed history of every change, identities and roles, a review workflow, and sharing between copies by exchange files, a shared folder, or a team server (preview). A project you never share works exactly as before.

**Two people on one PC.** Most steps need two people. Run a second copy as "Omar" with `QuadrionAI.exe --profile=reviewer-b`, started from the install folder (`%LOCALAPPDATA%\Programs\Quadrion AI`) in a terminal. Each copy needs its own copy of the project: copy the demo tank farm folder to two places, for example `E:\Team test\rana` and `E:\Team test\omar`. **Use the demo or a copy, never your client projects.**

### Before you start

- [ ] Install `QuadrionAI-0.11.4-win-x64-setup.exe` (M9 was built in 0.9.0; 0.11.4 contains it). **Settings, About and updates** shows version 0.11.4.
- [ ] Open one of your own projects (not shared): it looks and works as before, with **Share** in the title bar and no new cards.

### Identity and team

- [ ] **Settings, Identity and team**: your name (from the old "Your name on issues", or your Windows name) and initials made from it.
- [ ] Set **Initials** to `DR`, press Enter: no error. Type `X1Y`, Enter: "Initials are 1 to 3 letters, optionally followed by one digit."
- [ ] In Omar's copy, set **Your name** to `Omar Sample`: the initials become `OS`. Click **Export identity card** and save it: "Saved to ...\Omar Sample.aioid".
- [ ] In your copy, open your test project, click **Share** in the title bar, choose **Exchange files**, **Share**: Share adds you as Owner.
- [ ] **Settings, Identity and team**, **Add from card**, pick Omar's card: a panel "Omar Sample OS", **Add as** Reviewer, **Certify this card** ticked. Click **Add Omar Sample**: the members table shows you as Owner (you) and Omar as Reviewer, "Certified by you". Members also show in the Team dialog (title bar chip).
- [ ] Change Omar's role to **Viewer**, then back to **Reviewer**. There is no role select on your own row.
- [ ] Windows **Credential Manager**, Generic credentials: one `ai.synapse-solutions.stratlas` entry with `device-signing` per profile (the app id kept its old name on purpose). **Export diagnostics**: the bundle has no key.

### Exchange files (USB or email)

- [ ] In your copy, change F01's title and press Enter. Open the title bar chip (Team dialog), **Export changes**: "Changes only" and a line such as "2 changes · 1 KB". **Export**, save: "Saved …aiosync".
- [ ] In Omar's copy, **Share**, **Import exchange file**, **Choose file**: From "<your name> (DR)", "Signed by their device", the new changes listed, and "Applying it makes this project part of the team project…". **Apply**: "Applied … changes", F01's new title in Issues.
- [ ] Import the same file again: "Already applied. Nothing in this file is new." and **Apply** greyed out.
- [ ] Export again with **Encrypt with a passphrase** (at least 8 characters, twice). In Omar's copy, import it: you are asked for the passphrase; a wrong one says "The passphrase does not open this exchange file."
- [ ] Double-click an `.aiosync` file in Explorer: Quadrion AI opens its import dialog.

### Shared folder

- [ ] Make a folder, for example `E:\Team test\hub` (or a NAS path). In your copy, open the chip, **Use a shared folder**, enter the path, keep automatic sync on, **Share**: "Synced just now", and `aio-hub.json` appears in the folder.
- [ ] In Omar's copy, **Share**, **Shared folder**, the same path, then choose the **Team project in this folder**: it joins with no exchange file.
- [ ] Change F02's severity in your copy, **Sync now**: "Synced: 0 received, 1 sent." In Omar's copy, **Sync now**: "1 received" and F02's new severity.
- [ ] Rename the hub folder away. Edit an issue, **Sync now**: the chip turns amber, "The shared folder cannot be reached…", "1 to send", and your work is kept. Rename it back, **Sync now**: the change is sent.
- [ ] Watch Resource Monitor (Network) during a sync: no network connections from Quadrion AI.
- [ ] **Stop syncing this copy**: the chip goes back to **Share**; your data and history stay.

### Conflicts

- [ ] Rename the hub away. Set F01's severity to 3 in your copy and 1 in Omar's. Rename it back and sync both, then sync yours again: both chips show "1 conflict". The Team dialog shows the Conflicts inbox: "F01 severity", your value and Omar's, with names and times.
- [ ] **Keep mine**, sync both: both copies show 3, the conflict is gone, and History lists the values.
- [ ] On another conflict, **Edit**, type a value, **Save**: it shows on both copies after sync. **Earlier values**, **Restore**: the older value on both.
- [ ] While apart, each of you makes a new issue, then sync: one gets the next code and a notice says the code changed (for example "F10 was F09 ..."). **OK** clears it.
- [ ] You delete an issue while Omar edits it, then sync: the issue is kept, with "You deleted ... while Omar Sample changed it. It was kept." **Delete again** removes it on both.
- [ ] Before Omar is added from his card, his changes show in your copy under **Quarantined** with **Apply anyway** (owners only).
- [ ] **Issues, My work** lists Conflicts and Quarantined changes.

### Review workflow

- [ ] In your copy, select F03, **Edit issue**, under Review **Assign**: Omar Sample (OS), due Friday, **Save**: "Assigned to Omar Sample", "Due Fri …". Issue chips and the register show initials.
- [ ] In the comment box type `@Om`, pick **Omar Sample**, type "please check the weld", tick **Attach view**, **Comment**: the comment shows "Go to the view".
- [ ] Open an issue you made, **Approvals**, **Approve**: "Another reviewer must approve this. You made it or last changed it." The status row has no Approve button in a team project.
- [ ] Sync. In Omar's copy, **Issues, My work**: F03 under Assigned to me, Mentions and Awaiting my approval. Click the mention: the camera flies to your view. **Mine** lists only F03.
- [ ] Omar approves your issue in **Approvals**: "Approved. The status is now Approved."
- [ ] Change that issue's severity in your copy and sync: the status goes back to Reviewed and the Approvals tab says "Approval out of date".
- [ ] **Reports**, export the project report PDF: a "Sign-off and approvals" page with prepared, reviewed and approved by, names, initials and dates.
- [ ] With cloud AI on, ask the agent "What is assigned to Omar?": it lists F03. Ask "Approve F03": it says only a person approves, and offers to request approval.

### History and audit trail

- [ ] Open F01, **Edit**: **History** lists each change with who, when, how ("By hand", "Synced from Omar Sample", "Change pipeline"), and before and after values. **Restore** an older value.
- [ ] **Reports, Open audit trail** (or the project menu in the sidebar): filter by person and by F01. **Verify**: "The history is intact. Every entry is signed."
- [ ] **Export audit (CSV)** and open it in Excel: names and any Arabic text intact.
- [ ] In the test copy, open `journal\ops\<folder>\000001.jsonl` in Notepad, change one letter, save. **Verify**: it names the file and line that was edited, and the project still opens and edits.
- [ ] With the app closed, change a severity in the copy's `issues.json` in Notepad, then reopen: History shows "Changed outside Quadrion AI".
- [ ] Export the project report PDF: every page footer reads "Audit head <16 characters>, N entries, verified", and an **Audit trail** section lists the changes.

### Large files on demand

- [ ] In Omar's copy (joined through the shared folder), if a layer's file is only in the hub folder, a card at the bottom left says "1 layer is not on this computer" with its size. **Download**: progress; **Cancel**: "Paused at ..."; **Resume**: the layer appears.
- [ ] **Files**, set a video layer to **Stream from shared folder**: "Streaming from the shared folder", and it plays.

### Shared project folder

- [ ] Open the same project folder in both copies at once. Save a change in one, then a change in the other: the second save is refused with a notice and **Reload**. Nothing is overwritten.

### Older and newer versions

- [ ] Open a test copy edited in 0.9 with 0.8.0: it opens, with the 0.9 edits.
- [ ] In a test copy, change `"schema": "aio.project/1"` in `manifest.json` to `aio.project/2` and open it: "Project was saved by a newer version of Quadrion AI ... Update the app to open it.", and the file is unchanged.
- [ ] Switch between projects twenty or thirty times, then open **Task Manager**: Quadrion AI's memory stays about level (it no longer grows by several MB with every switch).

### Team server (preview, optional, needs Docker)

Follow `docs/server/README.md` on a Linux machine or Docker Desktop. Then:

- [ ] **Settings, Data folder, Team server** shows a **Preview** label and "No team server is connected on this computer."
- [ ] Enter `https://<host>:8443` and the owner invite code, **Connect**: **Check the certificate** shows the fingerprint in groups of four. It matches the server's; **They match, connect**: "Connected to ...", "Enrolled as owner".
- [ ] Reusing the same code says "This invite code is not valid. It may be mistyped, used or expired."
- [ ] **Share** offers **Team server** once enrolled. Omar enrols with a reviewer code and sees the project after sync. A viewer's edits are refused.
- [ ] Stop the server: Quadrion AI keeps working, and sync says "The team server cannot be reached…".

## Stage R: the rename to Quadrion AI

The product name, icon and logo changed; nothing else. Use the installer built from the rename branch (`QuadrionAI-0.9.0-win-x64-setup.exe`).

- [ ] With Stratlas 0.9.0 installed and its settings set up (a data folder, your name, a cloud AI key, a theme), run the new installer. It replaces Stratlas: one entry in **Apps** ("Quadrion AI"), the Start menu and desktop shortcut say "Quadrion AI", the install folder is `%LOCALAPPDATA%\Programs\Quadrion AI` and `Programs\Stratlas` is gone.
- [ ] Start it: the title bar shows the new mark (three quarters of a ring and a mint square, a Q) and the outlined QUADRION AI wordmark; the taskbar and window icon are the new icon. A pinned shortcut can keep the old picture until Windows refreshes its icon cache.
- [ ] Your settings, library, name, identity and AI keys are all there. `%APPDATA%\Quadrion AI` holds `migrated-from-stratlas.json`; `%APPDATA%\Stratlas` is still there, unchanged.
- [ ] **Settings, About and updates**: the lockup, "Four dimensions. One view.", "Quadrion AI 0.9.0".
- [ ] **Help, User guide**: the install chapter names `QuadrionAI-<version>-win-x64-setup.exe`.
- [ ] A generated issue register without branding says "Made with Quadrion AI".
- [ ] Your data folder is still `E:\Stratlas Data`.

## Stage Timeline T1: survey dates

Survey dates become folders in the sidebar, with a date bar and calendar above the views.

### Before you start

- Open a real project with at least two survey dates (the stockpile project has several). The automated tests use a project called **E2E three dates**, which only exists inside the tests.

### Date folders

- [ ] **Datasets** shows **Every date** first (if the project has undated layers), then one folder per date, newest first: the newest is highlighted and open, the others closed.
- [ ] Click an older date's **name**: it opens and highlights, the others close, and the views show that date's data.
- [ ] Click only the **arrow** of a third date: it opens without switching. Switch one of its layers on: the folder shows "1 on" when closed.
- [ ] Switch dates again: the layer from the third date stays on.
- [ ] Hide one layer of the viewed date, switch away and back: it is still hidden.
- [ ] A project with a single survey date still shows its date folder and the date bar (without arrows). A project with no survey dates shows the old list grouped by type and no date bar.
- [ ] Drag a group heading (for example **Video**) from one date folder onto another: every dataset of the group is now in that folder, and the note at the top of the list says how many moved.
- [ ] Click **Undo** in the note: the datasets are back in the folder they came from.
- [ ] Right-click a group heading, pick a date under **Move to date**: the whole group moves, the same as the drag.
- [ ] A single dataset still drags on its own, as before.

### Date bar and calendar

- [ ] The bar shows the viewed date, its colour and "n of N surveys". The arrows step through dates; they are absent on a one-date project.
- [ ] **Alt+Left** / **Alt+Right** step dates on the workspace screen; typing in a comment box does not.
- [ ] Click the date: the calendar opens on that month, survey days are coloured, other days are shown but can't be selected, the month arrows and **Page Up** / **Page Down** skip months without a survey, the arrow keys move day by day, **Enter** picks the day, and **Escape** closes it and returns focus to the bar.
- [ ] Ctrl+K, type "survey": **Go to previous survey**, **Go to next survey** and one "Go to survey ..." command per date are listed. Picking one jumps to that date.

### Viewers

- [ ] With two dates' models on, a chip at the top of the 3D view (and the map) lists both dates in their colours. It is hidden while the split view is open.
- [ ] The floating video, the split video and photo pane headers and the split pane date pickers show the clip's or set's date.
- [ ] The panorama overlay shows the survey date as YYYY-MM-DD.
- [ ] Playing a clip from the viewed date, switch dates: the matching clip of the new date plays.
- [ ] Open the compare split: the first date is on the left and the last on the right. Step the date bar: the left side follows it, the right side keeps its own date.
- [ ] In stockpile projects the Volumes date buttons and the date bar move together: pick a date in either, step away and back, and that survey's terrain still shows.
- [ ] Close and reopen the project: the same date is viewed, with the same layers on.

## Stage Timeline T2: adding survey dates

A flight lands in the project as its own survey date, with every dataset filed under it; a date can also be added by hand.

### Before you start

- Open a project that has one survey date or none (the construction progress project works). For the folder steps, have a folder straight off a drone card (photos and/or video with their SRT files).

### Recorded datasets note

- [ ] At the top of Datasets a note says how many datasets in Every date were recorded on survey days and under which dates they go.
- [ ] Click **File them**: the video and photos move into the date folder; models and drawings stay in Every date.
- [ ] Close and reopen the project: the note does not come back.
- [ ] In a project with one photos dataset holding pictures from several days, the note says "1 dataset holds photos from several days. Move it by hand." and **File them** leaves that dataset in Every date.

### Add a date by hand

- [ ] In the Datasets header click the calendar-plus button, pick a date, type a name such as "Baseline" and click **Add date**. A new, greyed date folder appears and is the date you are viewing; the date bar shows it.
- [ ] Do it again with the same day: a note says it is already a survey date.

### Import a flight folder

- [ ] Open the same button and click **Import a flight folder...**. Pick the drone card folder. The import card lists the files; files the app does not use (LRF proxies, text files) are summed up in one row.
- [ ] Under the list, **Survey date** shows the day of the flight with "(new)" and "Read from the photos and video."
- [ ] The new date folder holds every dataset of that flight (video, photos, any ortho or model you had in the folder). Step to it with the date bar arrows.
- [ ] In the import card pick **New survey date...**, set another day and click **Add**: the datasets move to that day and the wrong date disappears from Datasets. Picking an existing date works the same way.
- [ ] Drag a folder from Explorer onto the window: it imports the same way.
- [ ] Import a second flight of the same day, then change its date in the import card: only that flight's photos move; the first flight's photos stay under their date.

### Other ways in

- [ ] Select any dataset: the Selection card's **Belongs to date...** also offers **New survey date...**, also in a project with only one date.
- [ ] Ctrl+K, type "survey": **Add survey date...** opens the popover; **Import a flight folder...** opens the folder dialog.
- [ ] Open a shared package: there is no calendar-plus button and no note.

## Stage L: the launch screen

Each start now shows a short launch screen before your projects (the design you approved on 7 Oct 2026, Split layout). Use an installer built from the launch-screen branch.

- [ ] Start the app: no white flash; the launch screen fills the window. Top left, the date and a running clock. Top right, **Skip intro** while the intro plays.
- [ ] The intro takes about a second: the mark comes up as a closed ring, its fourth piece steps out and becomes the mint square, QUADRION AI appears behind a scan line, then "Four dimensions. One view.", then the welcome comes into focus.
- [ ] Left: the mark beside the QUADRION AI wordmark (never above it), the tagline under the wordmark. A thin line, then on the right "WELCOME BACK,", your name (the one in **Settings**, **Identity and team**), your company from **Settings**, **Report branding** (if set) and "this computer", the mint **Enter** button with ↵, and "Offline · stays on this machine" ("cloud AI on" when cloud AI is on).
- [ ] Move the mouse: the points under it light up mint, and the pieces of the mark lean toward the pointer, the mint square most. Leave the mouse still for 4 seconds: everything drifts back to the centre.
- [ ] Open a project from **Projects**: while it opens, its card shows the mark turning a quarter at a time beside "Opening". **Settings**, **About and updates**: the mark forms a map, a model, a row of dates and a globe, then settles. With **Settings**, **Appearance**, **Reduce motion** on, none of this moves.
- [ ] Press **Enter** at once, during the intro: the launch screen fades back and **Projects** is there straight away. The app shortcuts (**Ctrl K**) work right after.
- [ ] Start again and press **Esc**: the intro jumps to its end. Click **Enter** with the mouse: same as the key.
- [ ] Start again and press **Tab**: a focus ring on **Enter** (none before you press Tab).
- [ ] Zoom in (**Ctrl +** a few times) until the window is narrow: the welcome moves under the logo, centred; the mark stays beside the wordmark. **Ctrl 0** resets.
- [ ] **Settings**, **Appearance**, switch off **Show launch screen**, then restart: the app opens straight on **Projects**. Switch it back on: the next start shows it again.
- [ ] Windows **Settings**, **Accessibility**, **Visual effects**, **Animation effects** off (or **Settings**, **Appearance**, **Reduce motion** in the app), restart: the launch screen appears at once and stays still.
- [ ] Minimise the window while the launch screen shows: Task Manager shows Quadrion AI using next to no CPU.

## Stage D: drawings

Drawings are their own group in **Datasets**. Test it on 0.11.4. A drawing cannot be removed yet, and each PDF page you import becomes one drawing, so use a test project for this stage. Any project works; the demo change site is fine. Have a PDF with two or more pages, a PNG or a screenshot of a plan, and a JPEG scan ready.

- [ ] **Datasets**: beside **Add data** there is a small **Add drawing** button (its tip lists PDF, PNG, JPEG, WebP, SVG, TIFF and DXF). **Ctrl K**, type "drawing": **Add a drawing to this project** is there too.
- [ ] A new project with nothing in it: the empty stage offers **Import files** and, under it, **Add drawing**.
- [ ] Click **Add drawing** and pick the PNG. The import panel says "Imported 1 of 1 files" and "Added to Drawings, not placed yet. Open it side by side, or place it on the site to lay it over the model." A **Drawings** group appears in **Datasets** (inside **Every date** when the project has survey dates) with the file, marked "not placed". Its controls open under the row and start with "Not placed yet, so it is hidden in 3D and on the map. It opens side by side as it is."
- [ ] Nothing new shows in the 3D view or on the map yet: the row's eye is crossed out. Click the eye: the drawing appears at the project origin a moment later (its picture is only loaded now). Click it again to hide it.
- [ ] Click **Add data** and pick the PDF. A card "Pages of <file>" says "This PDF has <n> pages. Each page you import becomes one drawing, and a drawing cannot be removed again, so type only the pages you need." Its **Pages** field proposes `1`. Type `1-2` and click **Import 2 pages**. Two drawings appear, named "<file>, page 1" and "<file>, page 2". While the card is open, dropping another file on the window does nothing.
- [ ] Drop the PDF on the window, type `99` in **Pages**: "This file has pages 1 to <n>." and **Import** is greyed out. Click **Cancel**: the panel says "Nothing imported: 1 file skipped" and "No pages were imported. Import the file again to choose pages.", and the project folder has no new file under `drawings`.
- [ ] A drawing cannot be removed yet: its row has only the settings button and the eye, and its controls have no remove button. Use a test project for this stage, and import only the files and pages you need.
- [ ] Pick an OBJ model together with its MTL and its PNG textures through **Add data**: the model comes in with its textures, and the PNG files read "A texture of the model ..." instead of becoming drawings.
- [ ] With a picture drawing called `site` in the project, drop a DXF called `site.dxf` (processing tools installed): its row says it comes in as `site-2`, and the picture drawing is untouched when the job ends.
- [ ] Pick the JPEG with **Add data**: it becomes a photo, as before. Pick it with **Add drawing**: it becomes a drawing. Pick a TIFF saved by a scanner or an image program with **Add drawing**: it becomes a drawing too.
- [ ] Drop a DWG file on the window: "DWG is not supported. Save the drawing as DXF or PDF, or as a PNG picture, then import that."
- [ ] On the PNG's row, click the settings button, then **Side by side**: the view splits, the 3D view (or the map, if you were on it) on the left and the drawing on the right. Drag pans it, the wheel zooms, double-click fits it.
- [ ] In the list above the drawing, the drawings are under **Drawings**, before **Orthos and maps** (the two headings show only when the project also has an ortho or another raster). Pick "<file>, page 2": that page shows, sharp when you zoom into the line work.
- [ ] **Place on the site**: the split shows the 3D view on the left and a strip above the drawing: "Click a point on the drawing that you can find on the site." Click a corner you recognise on the drawing: a numbered mark appears. Click the same corner in the 3D view: the strip shows pair 1. Do the same for a second corner far from the first: it shows how far each pair is off, in metres, and the scale in millimetres per pixel.
- [ ] Click **Place**: the strip closes, the drawing lies on the site in the 3D view at the right place, size and turn, and "not placed" is gone from its row. Close and open the project: it is still placed and still showing.
- [ ] **Place again**, choose **Typed**. Click a point on the drawing, type a coordinate, **Add**. Click another point, type the same coordinate, **Add**: "The site points are too close together. Give spots further apart." and **Place** stays greyed out.
- [ ] **Place again**, choose **Map**, click a point on the drawing, then the same spot on the small map: a pair is added. Choose **Typed**, click another point and type its easting and northing, **Add**: a pair is added. **Cancel** leaves the drawing where it was.
- [ ] Move **Opacity** on a placed drawing: it fades in the 3D view. Switch the stage to **Map**: it has the same opacity there. A drawing you never touched reads "75 %" on the slider: it is at 75 percent on the map, as before, and solid in the 3D view until you move the slider.
- [ ] In a project with a model or a point cloud standing on the drawing: the model hides the part of the drawing under it. Switch **On top in 3D** on: the whole drawing shows over the model, and a measurement line drawn across it still shows over the drawing. Switch it off: the model hides it again.
- [ ] Close the app and open the project again: opacity and **On top in 3D** are as you left them.
- [ ] A project with a DXF drawing from the model builder: its plan and its line work are now under **Drawings**, not **Maps and rasters**. The plan's row has the settings button with **Opacity**, **On top in 3D** and **Side by side**, and no **Place** (a DXF is placed in the model builder). The line work rows have only the eye.
- [ ] Open a read-only package that holds drawings: they are listed under **Drawings** and open side by side; there is no **Add drawing** and no **Place**.

## Stage M10: photos to products, Globe and 3D Tiles

M10 turns drone photos into an aligned, georeferenced survey inside Quadrion AI, offline: ground control, an accuracy report, then orthomosaic, surface and terrain models, point cloud and mesh. It also adds the Globe, imagery and terrain packs, 3D Tiles, and OPF to exchange work with other photogrammetry programs. Most steps use the new bundled **Photo processing demo**; one section uses a flight of your own.

### Before you start

- [ ] Install `QuadrionAI-0.11.4-win-x64-setup.exe` (M10 was built in 0.10.0; 0.11.4 contains it). **Settings, About and updates** shows "Quadrion AI 0.11.4".
- [ ] Install the processing tools 0.5.4 as in M11, Before you start: **Settings**, **Processing tools**, **Choose file**. **Status** then shows **Version** 0.5.4. The steps marked (needs pack 0.4.0) need version 0.4.0 or later, so they all run. The tools' `tools` folder holds `pdal` (conda-forge's build, with `conda-packages.json` and `licenses`).
- [ ] **Projects** shows four demo cards, one named **Photo processing demo**.
- Opening a demo makes a working copy in `%APPDATA%\Quadrion AI\demo\`; the bundled demo never changes. Your own photos are only read, never changed.

### The photo demo

- [ ] Open **Photo processing demo**. **Datasets** has one layer, "Drone photos (synthetic)", with 24 photos at 960 × 720 of a made-up desert site: 20 straight down, plus a blurred one, a duplicate, one of another place and one without GPS.
- [ ] Nothing in the demo names a client, a real site or a real camera.
- [ ] The demo already holds a finished alignment, run `20260314-1000`, so ground control and the accuracy report work without pack 0.4.0. Open the **Processing** drawer, section **Maps from photos**: the run reads "Photos matched" and "Standard · 24 photos".
- [ ] **Open run** on it: the panel "Photo run 20260314-1000" with the tabs **Progress**, **Ground control**, **Accuracy** and **Refined poses**. **Progress** says "The photos are matched. Mark ground control points for survey accuracy, or create the maps now." Open "3 photos left out": motion blur, a duplicate of SYN_0023.JPG, and "another place: matches no other photo".

### Processing

- [ ] Open **Photo processing demo**. In the title bar, next to the sync and connection chips, there is a **Processing** chip. The sidebar has no **Jobs**.
- [ ] Click **Processing**. A drawer opens on the right with the project's name, **Create maps from photos** and **Maps from photos**. In a project that has not processed anything yet (a new one) it says "Nothing is processing in <name> and nothing has finished yet." **Esc** or **Close** closes the drawer and the focus goes back to the chip.
- [ ] (needs pack 0.4.0) Click **Create maps from photos**. The wizard opens and the drawer closes. Start a run. The chip changes to "Processing 12%" and counts up.
- [ ] (needs pack 0.4.0) Click the chip again. The run is under **Running** with the tag **Maps and models**. Click it: steps, **Cancel**, **Open run**. **Back** returns to the list.
- [ ] (needs pack 0.4.0) Open another project while it runs. The chip reads "Processing · 1 running elsewhere"; the drawer shows it under **Running in other projects** with the first project's name. Opening it shows that project's name at the top, with **Cancel** but no **Open run**.
- [ ] With the processing tools missing, the drawer says "Processing cannot run yet: the processing tools are missing or need an update." with **Update processing tools**, which opens **Settings**, **Processing tools**.
- [ ] On an inspection project, open **Detections**. **Turn detections into issues** asks for the inspection's options only and says "Runs in <name>."
- [ ] On a road survey in setup, **Run the road builder** opens the same kind of dialog with the drawn centreline filled in.
- [ ] **Settings**, **Processing tools**, scroll down: **Advanced: run a pipeline directly** holds the raw forms (the **Pipeline** list, grouped: Photos to maps, Inspection, Stockpiles and volumes, Change between dates, Survey tools, Water and haul roads, Import and convert, Map packs, Road survey, System, each with its form and **Start job**) and **All jobs on this computer**.

### Create maps from photos: one screen

- [ ] Without pack 0.4.0, **Processing**, **Create maps from photos**: no form, only "The processing tools are not installed" (or "The processing tools need an update" with an older pack), one sentence, and **Update processing tools**, which opens **Settings**, **Processing tools**. The message shows once.
- [ ] On that page, **Status** reads "Not installed" (or "Too old for this version of Quadrion AI" with the lines that say what the installed version lacks). **Choose file**, pick `pipeline-pack-0.5.4-win-x64.tar.gz` (beside the installer): a progress bar with **Cancel**, then "Processing tools 0.5.4 are installed. Processing uses them from now on." and a **Create maps from photos** button that opens the dialog again, now with its form. With the file in Downloads the page offers **Install version 0.5.4 found in Downloads** instead. About a minute; no restart.
- [ ] The same file again: "Version 0.5.4 is already installed. Replace it with the one in this file?" with **Keep it** and **Replace version 0.5.4**. **Versions no longer in use** lists the older ones with their sizes; **Remove**, then **Move version 0.2.0 to the bin**, puts one in the Recycle Bin. **Status** then shows **Version** 0.5.4.
- [ ] (needs pack 0.4.0) **Processing**, **Create maps from photos**: one screen. **Photos in this project** is chosen, with "Drone photos (synthetic) (24 photos)". The other choice is **Folders of photos**.
- [ ] (needs pack 0.4.0) The summary reads "24 photos, 1 camera, 1 without GPS", the time "About … on this computer", and one line with the disk space and memory. Under it: "1 photo has no GPS position. It is placed by matching the other photos." No other warning, and **Create maps** can be clicked.
- [ ] (needs pack 0.4.0) Under the summary, one line reads "Survey date: <date>", the survey date the new maps go under. In a project with no survey date for the day the photos were taken, it reads "Survey date: <date> (new)".
- [ ] (needs pack 0.4.0) **Options** is closed. Open it: **Quality** has **Quick**, **Standard** (chosen) and **High**. **What to create**: **Orthomosaic**, **Surface model (DSM)**, **Terrain model (DTM)**, **Point cloud** and **Textured mesh** ticked, **3D Tiles** not. **Quick** ticks only the orthomosaic and DSM.
- [ ] (needs pack 0.4.0) **Options**, **Coordinate system**: "WGS 84 / UTM zone 39N" with "EPSG:32639 · project · photos", and under it "The photos are in UTM zone 39N (EPSG:32639)." **Camera positions (GNSS)** offers **Read each photo** (chosen), **RTK on every photo**, **Standard GNSS** and **Ignore GNSS**. **Heights** names the project's vertical datum (+21.70 m). Also **Survey date** and **I have ground control points**.
- [ ] (needs pack 0.4.0) **Options**, **This computer and the cameras**: your CPU, cores, memory and free disk, then "Runs on the processor. Graphics card acceleration is not available yet.", and the camera "Stratlas Synthetic SYN-20, 960 × 720, 8.8 mm (24 photos)".
- [ ] (needs pack 0.4.0) On your own flight of about 1,000 photos, choose **High** under **Options**: one line reads "High takes about … on this computer. Standard: about …." with **Use Standard**, which switches back.

### Run progress (needs pack 0.4.0)

- [ ] **Create maps**: the run panel opens on **Progress** with one list of steps: Reading photos, Matching photos, Building the map, Building the 3D model, Adding to the project. **Every step** underneath shows the stages: Read photos, Find features, Match photos, Place cameras, Georeference, Report.
- [ ] **Pause** while it matches the photos: the run reads "Paused". **Resume**: the finished steps say "kept from before" and the run carries on.
- [ ] Start another run and click **Cancel**: "Cancelled. The work so far is kept; resume it to continue from the stage it stopped at." Click **resume it**: it carries on.
- [ ] When the photos are matched, the maps start by themselves in the same list. When it is done: "Your maps are ready", "Added to Photo processing demo under <date> as new layers:" with the ortho, DSM, DTM, point cloud and mesh, and the buttons **Show on map**, **Show in 3D** and **Improve accuracy with ground control points**. The layers show in **Datasets**, in the folder of that survey date, without reopening the project.
- [ ] In **Processing**, under **Finished**, the two jobs of the run read "Maps from photos: matching the photos" and "Maps from photos: building the maps".
- [ ] A run never uses more than 75% of this PC's memory (Task Manager).

### Maps of the demo run (needs pack 0.4.0)

- [ ] On run `20260314-1000`, **Progress**, **Create maps**: the steps Building the map, Building the 3D model and Adding to the project; **Every step** shows Depth maps, Fuse points, Point cloud, Surface model, Terrain model, Orthomosaic, Mesh, Texture, Add layers.
- [ ] **Cancel** while it builds the map, then **resume it**: it continues from there.
- [ ] Done: the new layers are added and the photos layer is unchanged. In 3D the textured mesh sits upright on the site; in **Map** the ortho lies on the site.
- [ ] **Settings**, **Processing tools**, **Advanced: run a pipeline directly**, **Create products from photos**: **Run id** `20260314-1000`; **Products** is a checklist and needs at least one tick. Tick **3D Tiles**, **Start job**: the mesh also streams into the 3D view as tiles.
- [ ] In the demo's working copy, `photogrammetry\20260314-1000\report\products.json` names the engines used, the time and the peak memory.

### Ground control on the demo run

- [ ] Run `20260314-1000`, **Ground control**: "9 points from gcp.csv in WGS 84 / UTM zone 39N. Checkpoints are measured, never used in the adjustment." The table has **Point**, **Role**, **Accuracy**, **Marks** and **Use**, and a **Mark** button per point.
- [ ] GCP4 is greyed out with **Use** unticked: none of the demo's photos shows it. Below the table, what **Adjust** still waits for, for example "GCP1: 0 of 3 marks confirmed. Mark it in 3 more photos, or disable it." **Adjust** is greyed out.
- [ ] **Mark GCP5**: a list of 5 photos, each "predicted"; the photo shows a dashed ring where the point should be, and a round loupe resting on it with a cross hair on the target. The bar reads the photo's scale and the loupe's, for example "Photo 1:5.5 · loupe 6:1".
- [ ] Move the mouse over the photo: the loupe follows the cursor, the photo magnified 6 screen pixels per photo pixel, its power and pixel position at the bottom. The mouse wheel changes the power from 2:1 to 12:1, and the power is kept the next time the marker opens. Hold **Shift** while moving: the loupe's centre moves slowly, for aiming at a fraction of a pixel. Click: an open cross hair (a gap at its centre, the same size at any zoom) marks the spot under the loupe's centre.
- [ ] Move the mouse off the photo: the loupe rests on the mark. The arrow keys move the mark one photo pixel (with **Shift**, ten), visible in the loupe; with no mark yet, the first press starts from the prediction.
- [ ] Press **Enter** three times: each confirms the mark and moves to the next photo. The line reads "3 of 3 marks confirmed · control".
- [ ] **S** skips a photo, **N** and **P** change photo (the left and right arrows move the mark instead), **+** and **-** zoom the photo, a click on the target places a mark there. **Esc** goes back to the table: GCP5 has "3 confirmed" and its line under the table is gone.
- [ ] Mark the other control points the same way, 3 photos each: **GCP1** (in 3 photos), **GCP2** (4) and **GCP3** (4). When all four have "3 confirmed", the lines under the table are gone and **Adjust** can be clicked.
- [ ] Mark the checkpoints the same way: **CHK2** (in 6 photos), **CHK3** (9) and **CHK4** (4), 3 photos each, and **CHK1** in both of its 2 photos. The line reads "· checkpoint".
- [ ] (needs pack 0.4.0) **Adjust**: the panel goes to **Progress**, where the step Improving accuracy with ground control runs. **Accuracy** then shows the adjusted residuals: GCP1, GCP2, GCP3 and GCP5 under "Control points (in the adjustment)", the four checkpoints under "Checkpoints (measured only)", and the headline "Checkpoint RMSE … over 4 points".

### Accuracy report and PDF

- [ ] Run `20260314-1000`, **Accuracy**: the headline "Checkpoint RMSE … over 4 points; 21 of 24 photos aligned.", then the mean reprojection error and ground sample distance, and "Checkpoints are measured only; they never enter the adjustment."
- [ ] The RMSE table has "Control points (in the adjustment)" and "Checkpoints (measured only)"; the checkpoints read "Over the target" (this run has GNSS only, so it is off by about a metre).
- [ ] Warnings: "No marks yet: these residuals are the GNSS-only alignment. Mark the points, then adjust.", and "GCP4 is in fewer than 2 photos of this flight: it cannot be marked or checked, so it is switched off."
- [ ] The residuals table lists GCP1, GCP2, GCP3, GCP5, CHK1, CHK2, CHK3 and CHK4; under it the camera positions against their GNSS and the overlap map. **Save as CSV**: "Saved to …".
- [ ] **Issues**, **Export**, **Processing accuracy report (PDF)**: a PDF whose name ends in `-accuracy-report.pdf`, with the cover "Processing accuracy report", "21 of 24 photos aligned", the RMSE by role, the residuals per point and the overlap map.
- [ ] The same export on **Demo tank farm**: "This project has no finished processing run with an accuracy report. Create maps from photos first." No file is written.
- [ ] **Reports**, **Project report**, **Sections** lists **Processing accuracy**. In the exported project report it comes after "Site and data".

### Refined poses and work files

- [ ] Run `20260314-1000`, **Refined poses**: "This run has no refined cameras yet (…). Align the photos first." (the demo run is precomputed).
- [ ] (needs pack 0.4.0) On a run you processed from the demo's photos layer: "N cameras move by … (median), at most …". **Use refined poses**: "Move N cameras of the layer? The manifest keeps a backup." **Move the cameras**: "The refined poses are in use for N cameras. The poses before are kept in the run folder as cameras.json.bak."
- [ ] **Processing**, **Maps from photos**, **Delete work files** on run `20260314-1000`: it asks "Move this run's work files to the recycle bin? Its layers and reports stay."; **Delete work files** again: "Run 20260314-1000 has no work files."
- [ ] (needs pack 0.4.0) The same on a run you processed: **Keep** leaves it; **Delete work files**: "Moved … of work files of <run> to the recycle bin." The layers and the accuracy report stay, and the Recycle Bin has the files.

### Processing your own photos (needs pack 0.4.0)

Use a real drone flight of yours. The photos stay in their folder and are only read. Your flight is about 1,000 photos: alignment took about 1 h 45 min on the 64 GB PC and needs about 13 GB of memory, so use that PC.

- [ ] In Explorer, note the **Date modified** of two photos in the flight folder.
- [ ] **Projects**, **New project** for the site, with a typed origin near it. The empty project shows **Create maps from photos** beside **Import files**.
- [ ] **Create maps from photos**: drop the flight folder on the window, or **Choose a folder** (spaces and accents in folder names are fine). "JPEG or TIFF photos. Folders inside are read too."
- [ ] The summary reads "About N photos, 1 camera, GPS on all" with a time range, the disk space and the memory it needs.
- [ ] **Options**, **This computer and the cameras**: your drone's camera as "Make Model, width × height, focal length mm (N photos)".
- [ ] **Options**, **Coordinate system**: "The photos are in UTM zone … (EPSG:…)." and that zone marked "· photos" in the list. If the project is in another UTM zone, the question "These photos were taken in UTM zone …, but this project uses UTM zone …. Which should the maps use?" shows without opening **Options**.
- [ ] **Options**, **Quality**: **Standard**. If the flight has ground control, tick **I have ground control points**: the maps then wait until you have adjusted.
- [ ] **Create maps**.
- [ ] Matching the photos takes about 1 h 45 min, and Task Manager shows memory peaking at about 13 GB.
- [ ] While the maps are built (**Every step**: Depth maps, then Fuse points), Task Manager shows several processes working at once, not one. This needs a PC with six logical processors or more.
- [ ] Open **Processing**, the job "Maps from photos: building the maps", then **Log**: it has the lines "Depth maps of N photos at a time." and "Fusing N photos at a time.", with N at most 8.
- [ ] **Accuracy**: "GNSS only, no ground control: the absolute accuracy is that of the drone's GNSS; N of … photos aligned." At least 95% of the photos are aligned, and the mean reprojection error is about 1 px.
- [ ] **Progress**: the photos left out are listed, each with its reason.
- [ ] When the maps are ready, the panel reads "Added to <project name> under <date> as new layers:", with the date the wizard showed. In **Datasets** the new layers are in that date's folder. It reads "Added to <project name> as new layers, under no survey date:" if you set **Survey date** to **None** under **Options**. It reads the same, with the warning "The survey date could not be saved, so these maps are under no date." and a button **File them under <date>**, when the survey date could not be saved. Click the button: the date is saved, the maps move into that date's folder in **Datasets**, the warning goes and the line names the date.
- [ ] The two photos' **Date modified** is unchanged, and nothing new is in the flight folder.
- [ ] If the flight has ground control: **Ground control**, **GCP file**, your CSV or TXT; check the columns, the coordinate system and the points on the map; **Save N points**. **Mark** opens the photos straight from the flight folder, and the loupe's cross hair sits on the target anywhere in the photo, also near the edges. **Adjust**: every accurately marked control point is used (none is "left out"); with five control points or more, a point whose coordinates are wrong in plan is named in the warnings.
- [ ] If the project also has this flight as a photos layer: **Refined poses** offers **Photos layer of the same flight** (photos are matched by file name); **Use refined poses**, **Move the cameras**.
- [ ] Optional: **Create maps** on **Standard**; note the time and the peak memory, and compare the ortho with one from Pix4D or DJI Terra.

### OPF (needs pack 0.4.0)

- [ ] **Processing**, **Maps from photos**, **Export as OPF** on run `20260314-1000`, choose an empty folder: "Exporting run 20260314-1000 as OPF to … The job is in the list." When **OPF export** is done, the folder holds `project.opf` (and the ortho and DSM under `outputs` for a run with products).
- [ ] Export again into a folder with other files in it: the job fails with "… is not empty. Choose an empty folder, or an earlier Quadrion AI OPF export."
- [ ] **New project**, then **Import files** and pick that `project.opf`: an **OPF import** job runs. When it is done, a layer "… photos (OPF)" (plus ortho, DSM and point cloud when the OPF has them), with the photos on their camera positions. The job log lists anything not imported.
- [ ] **Processing**, **Maps from photos** lists the imported run (`opf-…`); **Create maps again** makes the maps from it.
- [ ] **Settings**, **Processing tools**, **Advanced: run a pipeline directly**, **OPF import**: **OPF project**, **Bring in** (leave all unticked for everything) and **Photos folder**.
- [ ] Optional, with a Pix4D OPF that names its photos by full paths: without **Photos folder** the job says none of the photos were found and asks for the photos folder; with it, the photos come in.

### Globe

- [ ] Turn Wi-Fi off. Sidebar **Globe**: the Earth as the dark street map over the whole screen, and a chip per project with its name (a mint dot, or an amber dot and the number of open issues on amber, "99+" above 99). A long name is cut with "…". No panel at the left: **Find a site** at the top, **Map** at the top right, four buttons at the lower right. With no street map pack the Globe shows land and borders only, and the footer reads "Natural Earth (public domain)" and "CesiumJS (Apache-2.0)".
- [ ] Zoom out until two chips would overlap: they become one chip, for example "2 sites". Click it: the Globe flies to its sites and each has its own chip again, after one click even when they are only a street apart. With two projects at the same place: their chip stays one at any zoom, and a click on it lists just those two in **Find a site**; pick one and its card opens.
- [ ] Click **Find a site**: every site is listed with its last capture and open issues. Type part of a name: the list shortens. Rest the pointer on a row: its chip lights up on the Globe. Click the row (or Down and Enter): the Globe flies there and a card opens under the chip (above it when there is no room below) with the name, last capture, open issues and tilesets, **Fly to** and **Open site here**. Clicking a chip opens the same card.
- [ ] In **Find a site**, type a name no site has: "No site with that name". Clear the field: the whole list is back.
- [ ] Drag the Globe so the selected site goes to each edge: the card stays inside the Globe and keeps clear of **Find a site**, **Map** and the four buttons. **Close** closes it; so does Esc with the focus in the card, or in **Find a site** once its list is shut. Closed with the keyboard, the focus is back in **Find a site** with its list shut. Click a chip, then click **Close**: the field does not get the focus, and its list does not open. Switch to another window and back with the focus resting in the field: its list does not open by itself.
- [ ] The four buttons at the lower right are **Measure on the ellipsoid**, **Zoom in**, **Zoom out** and **Show all sites**. Click **Show all sites**: an open card closes and the Globe flies out until every chip is in view, none cut by the window edge.
- [ ] **Map**: the settings open under the button with **Map type** (**Street map**, **Satellite**, **Natural Earth**), **Terrain**, **Show issues of the open project** and the key of the chip colours ("No open issues", "Open issues"). Choose **Natural Earth**: the Earth changes, an **Imagery** menu appears and the settings stay open. Esc or a click outside closes them. Leave the Globe and come back: the look is remembered.
- [ ] With no street map pack installed and **Street map** chosen, **Map** says "No street map pack is installed, so the Globe shows land and borders only. Add packs in Settings, Offline maps."
- [ ] **Open site here**: the site view opens looking the same way. Click **Globe** in the sidebar again: the Globe is where you left it.
- [ ] With a project open and **Show issues of the open project** ticked (in **Map**): its issues show as pins in their severity colours. Click one: a card at the pin shows the code and title, "Severity N · <status>" and **Open issue**, which opens the site view with the issue card.
- [ ] **Measure on the ellipsoid** (the first button at the lower right): "Click points on the ground. Measuring and editing are in the site view." takes the place of **Find a site**. Two points: "Distance on the ellipsoid: …"; a third adds "area: …".
- [ ] After the imagery pack below: reopen the Globe, **Map**, **Satellite**. The pack is in the **Imagery** menu, the site is sharper, and the footer names its attribution.
- [ ] After the terrain pack below, on **Medium** graphics or higher: **Map**, **Terrain**, **Best available** shows relief. On **Low**: "Terrain is off on the Low graphics preset."
- [ ] Open and leave the Globe ten times: Task Manager shows the memory not climbing.
- [ ] With cloud AI or the offline agent on, ask "list my sites": the agent lists your projects. Ask "show the demo on the globe": the agent panel closes, the Globe opens, flies there and opens the card of that site.

### Imagery and terrain packs (building needs pack 0.4.0)

- [ ] **Settings, Offline maps**, section **Imagery and terrain**: **Import imagery**, **Import terrain** and five switches.
- [ ] **Import imagery**, pick a GeoTIFF you may use (for example `2020-12-31_ortho.tif` in the volumetric sample folder under `E:\Stratlas Data\samples`). The form: **Pack name**, **Licence**, **Attribution** and "Customer licence, not for redistribution (left out of packages)", ticked.
- [ ] Fill in a licence and an attribution, **Build the pack**: "Building … with the processing tools. It appears here when it is done." Then a row with the name, the **Customer licence** tag, the attribution, the licence, the zoom levels, the size and the date.
- [ ] Open the stockpile sample project (M6, P2), **Map**: the imagery lies under the streets, with its attribution. Untick **Satellite: imagery packs under the streets on the map**: streets only.
- [ ] **Import terrain**, `2020-12-31_dsm.tif`: the same form plus **Heights measured from** (EGM2008, EGM96 or the WGS84 ellipsoid), and **Customer licence** ticked. Build: the row shows the datum and the tag. The **Map** shows relief shading while **Relief shading from terrain packs on the map** is on.
- [ ] Tick **Terrain around the site in 3D (Medium graphics and up)** and **Imagery around the site in 3D (Medium graphics and up)**. In the 3D view the ground around the site follows the terrain and carries the imagery.
- [ ] **Remove** asks first; **Keep** leaves the pack.

### 3D Tiles

- [ ] (needs pack 0.4.0) **Demo tank farm**, **Settings**, **Processing tools**, **Advanced: run a pipeline directly**, **Mesh to 3D Tiles**, **Mesh layer id** `model`, **Start job**. When it is done, the tiles stream into the 3D view (hide the **model** layer in **Datasets** to see them alone). Clicking, measuring and **Inside the asset**, **Cut** work on them. On the **Globe**, click its chip: the card reads "1 tileset".
- [ ] Open another project, **Ctrl+K**, **Import 3D Tiles from another program**, and pick `tileset.json` in `%APPDATA%\Quadrion AI\demo\demo-tank-farm\tiles\model\`. The card **Import 3D Tiles** has **Name** and **Credit line**. **Import**: "Imported …" and "It is placed by its own georeference and shows in the 3D view."
- [ ] Back in **Demo tank farm**, import that same `tileset.json`: "That folder holds this project. Pick the folder of the 3D Tiles export." Nothing is copied.
- [ ] Optional, with a 3D Tiles export from another program (DJI Terra, Pix4D): a georeferenced one shows in place; one without a georeference says "It has no georeference of its own, so it is kept hidden: placing it on the map is not built yet."

### Diagnostics and performance

- [ ] Open **Photo processing demo**, then **Settings**, **About and updates**, **Export diagnostics**, and save the zip. It holds `photo.json` with run `20260314-1000`, its steps and times and the tool versions, and this computer's processor, memory, free disk and graphics card. Search the whole zip for `SYN_` and for the site's coordinates: nothing. `photo.json` names no folder either (`settings.json` names the data folder on purpose).
- [ ] (optional, in a window when the PC is free) The benchmark: `node tools/bench/m10-bench-data.mjs --out <folder>`, then `QUADRION_BENCH=1 QUADRION_BENCH_ROOT=<folder> pnpm --filter @aio/desktop exec playwright test e2e/perf-m10-bench.spec.ts --workers=1`. `bench-report.json` in that folder shows 30 fps or more and the Medium caps held.

### Licences

The six native libraries the build found (libiconv, SpatiaLite, FreeXL, libquadmath, the GCC runtime and the Microsoft Visual C++ runtime) were approved on 8 Oct 2026. Later that day licences stopped gating anything and GPL was accepted in the pipeline pack.

- [ ] (needs pack 0.4.0) **Settings, About and updates**, **Third-party licences** has the sections "Pipeline pack native libraries" and "Map and imagery data". The pipeline pack section names its GPL parts (CHOLMOD and SPQR in pycolmap, MeshLab, OpenCV's FFmpeg on macOS) and says the pack is under the GNU GPL version 3.

### Security

- The installed app refuses code injected into its window. There is nothing to click: the release check tests it on every build.

## Stage M11: surveying

M11 measures a site the way a surveyor and a site engineer do, offline: site coordinates and a controller calibration, one volume engine behind every polygon, typed measurement tools and templates, cross-sections, terrain overlays, designs with alignments, QA and cleanup, survey reports, exports to Civil 3D, Trimble Business Center (TBC) and 12d, and the later phases haul road and hydrology. The local AI helpers (G12: **Suggest boundaries** and snapping cut and fill regions to the ortho) run a small model from the pipeline pack on this computer. What M11 does not do yet is in [KNOWN-LIMITS.md](KNOWN-LIMITS.md), section "Surveying (M11)".

Most steps use four synthetic demo projects that you generate on this PC. The last two sections use your own software (Civil 3D, TBC, 12d, QGIS, Google Earth) and your three real jobs. Keep Wi-Fi off for the whole stage, except where a step says otherwise.

### Before you start

- [ ] Install `QuadrionAI-0.11.4-win-x64-setup.exe`. **Settings, About and updates** shows "Quadrion AI 0.11.4" and, in the build stamp, the commit it was built from. Every build handed over has its own version number: if the number is the one you already had, it is the same build.
- [ ] Install the processing tools 0.5.4: **Settings**, **Processing tools**, **Choose file**, and pick `pipeline-pack-0.5.4-win-x64.tar.gz` when I tell you where it is (nothing is copied into `runtime` by hand any more). **Status** then shows **Version** 0.5.4. Every survey job (preparing surfaces, whole-site comparisons, sections, overlays, exports, QA, cleanup, design import, calibration, haul road, hydrology) runs in it.
- [ ] Build the demos: in a terminal in `E:\Dev\AIO Software`, run `pnpm demo:survey --out "E:\Stratlas Data\survey-demos"`. It ends with "written to ..." and four folders: `demo-survey-earthworks`, `demo-survey-quarry`, `demo-survey-landfill` and `demo-survey-analytic`. Each folder holds a `README.txt` and a `truth.json` with the exact volumes, areas, grades, checkpoints and calibration of every survey.
- [ ] **Projects**, **Add project folder**, once for each of the four folders: the cards **Earthworks demo**, **Quarry demo**, **Landfill demo** and **Survey analytic demo** appear.
- [ ] Make a synthetic geoid grid and a CSV of calibration point pairs: in a terminal in `E:\Dev\AIO Software\python\tests`, run `..\.venv\Scripts\python -c "from pathlib import Path; from survey_synth import write_geoid_grid, site_calibration, FIXTURE_CRS; o = Path(r'E:\Stratlas Data\survey-demos'); write_geoid_grid(o / 'synthetic-geoid.tif', FIXTURE_CRS['utm39n'].lonlat); c = site_calibration(); (o / 'site-pairs.csv').write_text('name,grid N,grid E,grid Z,local N,local E,local Z,H,V\n' + ''.join(','.join([p['name'], *map(repr, p['grid']), *map(repr, p['local']), '1', '1']) + '\n' for p in c['pairs'])); print(round(c['rmsH'] * 1000, 1), round(c['rmsV'] * 1000, 1))"`. It prints the two RMS values in mm (8.3 and 4.9) and writes `synthetic-geoid.tif` and `site-pairs.csv` beside the demos.
- [ ] Turn Wi-Fi off. Every step below works without it. The title bar keeps showing the mode you chose (**Online** or **Offline only**), not the Wi-Fi.
- Where things are: on the stage toolbar, the **Survey measurements** popover (in the 3D view next to **Measure a distance** and **Section plane**; on the map it is the only measure button). Its first group, **Site data**, holds **Designs**, **Survey QA and cleanup**, **Terrain overlays**, **Hydrology**, **Haul road** and **Export survey data**. Below are the tool families **Point**, **Line**, **Polygon** and **Markup**, the bookmarked templates, **Drawing aids**, and the buttons **Measurements**, **Templates**, **Units**, **Materials** and **Whole site cut and fill**. There is no separate Select tool: **Esc** returns to selecting.
- The demos' surfaces are prepared on first use: where a panel says "No survey surface is prepared yet", click **Prepare surfaces** (or **Prepare the DSMs**) and wait for the job.

### Site coordinates and calibration

- [ ] Open **Earthworks demo**. The cursor readout at the bottom of the view has a small globe button, **Site settings**, with the tooltip "Site settings: coordinate system, heights, units and calibration".
- [ ] **Site settings** ("How coordinates are shown and exported"): in **Coordinate system**, type "Qatar" in the search box. The list shows lines like "EPSG n Name · unit". Pick a national grid (QND95 / Qatar National Grid, EPSG 2932). **Heights**: **Ellipsoidal** (the EGM96 and EGM2008 grids are not in the processing tools yet; see KNOWN-LIMITS). **Order**: **North, East, Z**; **Coordinates (decimals)**: 3. **Save**.
- [ ] The readout's second line names the CRS with its EPSG code, "ellipsoidal" and "m"; the third line reads "N ... E ... Z ... m" with 3 decimals. The numbers are meaningless this far outside the grid's area; only the format matters.
- [ ] **Site settings** again: search "ftUS" and pick a US state plane zone in US survey feet. The units under **Units and precision** switch to **US survey ft** by themselves. **Save**: the readout and every measurement label show "US ft" (never just "ft"). Switch back to **WGS 84 / UTM zone 39N** (EPSG 32639) and metres.
- [ ] **Settings**, **Offline maps**, **Geoid packs**: EGM96 and EGM2008 are listed only when the processing tools have them (tagged **Processing tools**, without **Remove**). **Import geoid grid**, pick `synthetic-geoid.tif`: **Import** stays greyed out until **Licence** and **Attribution** are filled in. Type "CC0-1.0 (synthetic, fictional)", "Synthetic geoid (survey_synth.py)" and **Vertical datum (EPSG)** 5773, **Import**: "synthetic-geoid is imported. Site settings, Heights now offers it." The row shows **Region** "51.39°E to 51.6°E, 20.98°N to 21.19°N" (about), "EPSG 5773", the licence and the attribution.
- [ ] **Earthworks demo**, **Site settings**, **Heights**: "synthetic-geoid geoid" is in the list. Pick it and **Save**, then set **Heights** back to what it was. In **Settings**, **Offline maps**, **Geoid packs**, **Remove**, then **Remove synthetic-geoid**: the row is gone, and **Heights** shows the pack as "(pack not installed)" if a site still names it.
- [ ] **Site settings**, **Site calibration**: "No calibration. Import a controller job to see its residuals." (or the demo's draft calibration). **Import calibration…** and pick `survey\calibration\site-calibration.jxl` in the demo folder: "Reading the calibration…", then "Calibration read. Check the residuals, then Apply."
- [ ] The residual table has **Point**, **H**, **V**, **Controller H**, **Controller V**, **Used** and an **RMS** row. **H** and **V** match the controller's columns within 1 mm.
- [ ] **Apply**: "Calibration applied. Results computed before show Stale until recomputed." The state line reads "...: applied", and **Heights** now offers **Site calibration**. **Import calibration…** is greyed out, with the tooltip "Remove the applied calibration before importing another."
- [ ] A comparison computed before (for example on **Pad to design**) shows **Stale, recompute**; **Recompute** brings it back with the calibration applied.
- [ ] **Remove calibration**: "Calibration removed."
- [ ] **Compute from point pairs…**: a table of three empty pairs. **Import CSV**, pick `site-pairs.csv`: "5 pairs read from site-pairs.csv.", **Global positions** switches to **Grid N, E, Z in the site coordinate system**, and the table shows CAL1 to CAL5 with **H** and **V** ticked. **Compute**: "Computing the calibration from the point pairs…", then the residual table without controller columns. Its **RMS** row reads 8.3 mm and 4.9 mm, the values the command printed.
- [ ] Clear **H** on four of the five pairs and **Compute**: "The horizontal adjustment needs two or more pairs (or none: clear H everywhere)." Tick them again.
- [ ] Import `site-calibration.jxl` again and **Apply** it for the steps below.
- [ ] Type `site-calibration.dc` into the import dialog's file box: the job refuses with "Trimble .dc files have no public specification, so they are not read. Export the job from the controller as JobXML (.jxl), or compute the calibration from point pairs."
- [ ] Your surveyor's controller job (decision 9, see the parity table below): import its JobXML; the residuals match the controller's within 1 mm; **Apply**; a known control point's readout matches the controller.

### Surface engine

- [ ] **Earthworks demo**, **Polygon**, **Volume**: draw a polygon over the pad. In **Comparisons**, **From** **Previous survey**, **To** **Current survey**: cut and fill appear in under a second, with the time in ms.
- [ ] Drag a vertex (**Vertices**, **Edit vertices in the view**): the numbers change while you drag ("Live while you edit; saved when the edit ends.").
- [ ] **Survey analytic demo**: each saved measurement's volume (after **Recompute**) matches its shape's volume in `truth.json` within 0.5%.
- [ ] A polygon drawn half off the survey reads "Partly outside the survey: … The volumes are of the covered part."; drawn mostly off it, the comparison is refused.
- [ ] Open a stockpile project from 0.10 (your own, or the volumetric demo): every pile's volume on the four kit bases and the register totals are the same as in 0.10.
- [ ] In a pile's panel, click the **Base** chip: **Toe surface** (the standard base), **Lowest point**, **Best-fit plane**, **Fixed level**, **Average edge level**, **Previous survey or design** and **Custom**, each giving a net m³, with a hint under each base that says when to use it.

### Measurement tools and templates

- [ ] **Line**, **Distance**: click two points. The results show the terrain, slope and horizontal lengths.
- [ ] While drawing, type 25 and press **Enter**: the next segment is exactly 25 m. Hold **Shift**: the bar shows "· locked" with the angle (15 degree steps and the last segment's bearing). **Tab** types a bearing. **Backspace** in an empty box removes the last point; **Esc** first clears what you typed, then cancels.
- [ ] **Drawing aids**: tick **Snap to vertices** and the **Designs** chip; draw near a pad corner: the bar shows "· snapped to a design vertex". **Snap distance** goes from 2 to 30 px.
- [ ] **Line**, **Grade and slope**, **Vertex differences** and **Berm check**, and **Point**, **Elevation** and **Elevation difference**: each shows its values in the panel.
- [ ] The same tools work on the **Map** (2D) through **Survey measurements**, and what you draw on one shows on the other.
- [ ] After drawing: "Unsaved measurement changes." with **Save measurements**. In **Measurements**, **Autosave** is off by default; the footer reads "Unsaved changes", then "All saved" after **Save**.
- [ ] **Templates** ("Measurement templates"), **New template**: **Name** "Crew check", **Tool** volume, **Custom fields**: "Crew", **Dropdown**, choices "A, B"; **Comparisons**: **Add comparison** (Previous survey to Current survey); tick **Bookmark on the toolbar**; **Save template**. It shows under **Templates** in the popover. Use it twice: each measurement has **Crew** under **Details**.
- [ ] **Units for this measurement** on one polygon: **US survey ft** and **yd³**, **Apply**: that measurement shows them; the others keep metres. **Units** in the popover ("Site units") changes every measurement without its own units.
- [ ] **Measurements**: search, sort, **Filters** (template, scope, a **Crew** value, **Created by me**, **Last 7 days**), folders, **Move**, **Fly to**.
- [ ] In a measurement's **Scope**: "Whole site: shown with every survey"; pick a survey to make it "Only in ..."; **Promote to the whole site** undoes it; **Copy to another survey** makes a copy.
- [ ] **Vertices**: **Edit vertices in the view**: drag, **Alt**+click deletes, the blue dots insert; typing N, E or Z in the table moves the vertex.

### Volumes and comparisons

- [ ] **Quarry demo**, measurement **Stockpile SP1**: **From** **Toe surface**, **To** **Current survey**: the volume matches SP1 in `truth.json` within 1%. Switch **From** to **Fixed level**, **Set to lowest**: the volume grows; **Set to highest**: it shrinks.
- [ ] Both sides a base or design (for example **Fixed level** to a design layer): the warning "No reference to current terrain".
- [ ] **Custom base (edit vertices)**: **Custom base vertices**, set one vertex's level: the volume updates. **Move all by** 0.5 m changes it by about the area times 0.5.
- [ ] **Colours and stops** ("Heat map colours"): the default stops give a deadband ("Deadband from the stops: ..."). Tick **Use deadband in calculations** in the comparison: cut and fill drop, and the footer reads "Deadband used: changes under ... count as unchanged."
- [ ] **Heat map of the difference**: **On the terrain (3D)**, **On the map (2D)** and **Contours** each show.
- [ ] **Landfill demo**, measurement **Cell 1**: add comparisons until it has three (previous survey to current, the oldest survey to current, current survey to the final-cap layer of **Cell 1 design (synthetic)**); each shows **Cut**, **Fill**, **Net** and **Total**.
- [ ] **Material and calculators**: **Material** **Municipal solid waste**; enter the tonnage of `survey\weighbridge.csv` in **Weighed tonnage (t)**: **Achieved density** equals tonnes over the volume shown (63,000 t over 70,104 m³ would read 0.899 t/m³) and matches `truth.json`. "Calculated for display only; the stored volume does not change."
- [ ] **Materials**: **Export CSV**, change a density in the file, **Import CSV**: "n materials read from ... Save to keep them."; **Save materials**.
- [ ] Select **Stockpile SP1** to **SP3** in **Measurements**: the totals show **Cut**, **Fill**, **Net** and **Horizontal area**; **Change for all** sets one surface for all three.
- [ ] **Find cut and fill regions** between the first and last survey: **Compare**; under **Suggested regions (drafts)** keep two: **Keep 2 as volume measurements**. They appear in the folder "Whole-site regions".

### Cross-sections and terrain overlays

- [ ] **Earthworks demo**, **Line**, **Cross-section** across the pad: the section opens docked under the view. Under **Surfaces**, tick the three surveys and the pad design: one line each.
- [ ] Click the chart: a pin "Ch ..." with each surface's elevation, "Δ" against the surface you click, and the grade as "degrees · percent · 1:n". Set **Exaggeration** to 1:4.
- [ ] **Shade** "A to B" shades cut and fill between two lines. **Enable cutaway** cuts the 3D view along the line.
- [ ] The maximise button opens the section large; **Esc** goes back to the dock.
- [ ] **DXF 2D (XZ plane)**, **Download**: "Saved ...". Open it in your CAD software: the profile is at the right chainage and level, one layer per surface.
- [ ] **Terrain overlays**: **Contours**, **Minor (m)** 0.5, **Major (m)** 2.5, **Make overlay**: "Overlay made." On the **Map**, the contours draw over the site.
- [ ] **Gradient**, **Degrees (0, 30, 45, 60)**: the pad batters read their design angle. **Elevation** with **Stepped colours** and a range, and **Shaded relief**, each draw on the map. **Difference from** an earlier survey makes contours of the change.
- [ ] Overlays show on the map only, not in the 3D view (KNOWN-LIMITS).
- [ ] With the road alignment active (below) and a section dock open: **Stations of the active alignment**, **Every (m)** 20, **Section at stations**; **Next** and **Previous** step along the road.

### Designs, alignments and compliance

- [ ] **Earthworks demo**, **Designs**: "Pad and road design (synthetic)" with its layers (**Surface**, **Linework**, **Points**, **Alignment**), counts like "n triangles, n vertices", **Fly to**, and the source file as a download.
- [ ] The design is drawn in the 3D view and on the map: the pad and road surfaces translucent (on the map their outline), the linework, the control points, and the road alignment on the terrain with a tick and a station label every 20 m. Untick a layer: it leaves both views; tick it again. **Clamp to terrain** on a linework layer drapes it on the survey. **Vertical offset** moves a surface up or down in the 3D view. An archived layer is not drawn.
- [ ] **Import design** and pick the DXF in `survey\design-files\` of the demo folder: the options open under the button with **Name** (the file's name), **Format** "Automatic (DXF)", **Coordinate system of the file** ("The file's own, else the project's (EPSG:...)", and a search by name, place or EPSG code), **Units** (the file's own when it states them) and **Layers to import**, each ticked. Untick one layer, **Import**: a second design without that layer. Do the same with the 12da and the CSV. In a cross-section, each imported pad surface lies on the original one.
- [ ] A DXF without drawing units: **Units** says "As the file states (metres if it states none)"; left so, the import is refused with "... has no drawing units ($INSUNITS). Choose the units ..."; with **Units** set to millimetres it goes through, scaled. With the site calibration applied, **Place it through the site calibration** is offered and hides the coordinate system. A file over 64 MB asks for the layer names as typed text. **Settings**, **Processing tools**, **Advanced: run a pipeline directly**, **Import design** still works as before.
- [ ] **Settings**, **Processing tools**, **Advanced: run a pipeline directly**, **Import design** with a `.ttm` file: "... is a Trimble TIN (TTM), which this import cannot read: there is no published specification. Export the surface as LandXML from Trimble Business Center and import that."
- [ ] Select **Pad to design**, then **Designs**, **Compliance to design**: it says "Adds to the selected polygon, "Pad to design"." Pick the pad layer, tolerance 50 mm, **Cut/Fill to design**: "Cut/Fill to design added to "Pad to design"". The comparison is computed in the measurement's panel, with a line under its results like "12.3% in tolerance (plus or minus 0.050 m)" and the areas cut and fill beyond it.
- [ ] **Remaining to design** the same way: one more comparison, with **Use deadband in calculations** ticked at 0.05 m; its cut and fill are what is still to move.
- [ ] With no polygon selected (Esc), **Cut/Fill to design**: the drawing bar says "Draw the area to compare to the design: click its corners, then Finish (or double-click)." Draw it: the new **Volume** polygon gets the comparison, computed, and the drawing tool stops after one shape.
- [ ] **Vertical offset (m)** -0.3 on the pad layer, **Apply vertical offset**: the pad's comparisons turn **Stale, recompute** and are computed again on their own, their design named with "(offset -0.300 m)"; **Remaining to design** changes by about the pad area times 0.3.
- [ ] **Archive** a layer: it hides under **Show archived layers (1)**; **Restore** brings it back.
- [ ] Road alignment, **Activate alignment**: the cursor readout adds "Sta 0+... Off ... L" or "R", or "...: off the alignment". **Station interval (m)** with **Set interval**. **Deactivate alignment**.
- [ ] Your real design and survey (decision 9): see the parity table.

### Exports

- [ ] **Export survey data**: "For Civil 3D, Trimble Business Center, 12d and GIS. ..." **Export** offers **Surface**, **Orthomosaic**, **Point cloud**, **Contours**, **Measurements** and **Sections**, each with its formats.
- [ ] **Surface**, latest survey, **LandXML**, **Site grid (calibrated)**, metres: the line "Offered as ..._site-grid-cal..._m.xml. The file states its coordinate system, vertical datum, geoid, calibration and units." **Export…**: "Saved ...".
- [ ] **Units** US survey feet: the name ends in `_usft`. **KMZ**: "KMZ holds WGS 84 longitude and latitude; choose WGS 84." until you pick WGS 84.
- [ ] **CSV** of a surface: a `.txt` beside it lists "Coordinate system:", "Vertical datum:", "Geoid:", "Site calibration:" and the units. A GeoTIFF carries the same in its tags.
- [ ] **Measurements**, **All measurements**, **DXF**, **One file per measurement (choose a folder)**: one DXF per measurement.
- [ ] **Contours** of the overlay you made, as **Shapefile** and **DXF**.
- [ ] **Point cloud**, **LAZ** on a project with a cloud: a LAZ file (or, without PDAL in the pack, "Exporting a point cloud as LAZ needs PDAL ...").

### Interop matrix

Use the exports above (Earthworks demo, latest survey and the pad and road design) in your own software. Wi-Fi may be on for these programs; Quadrion AI stays offline. Note a spot height on the pad from the Quadrion AI readout first.

- [ ] **Civil 3D**, LandXML surface: imports; a spot height matches the readout within 1 mm.
- [ ] **Civil 3D**, LandXML alignment: imports with its stationing, including the station equation; a station read in Civil 3D matches the cursor readout.
- [ ] **Civil 3D**, DXF surface (3D faces): lands at the same coordinates; spot height within 1 mm.
- [ ] **TBC**, LandXML surface and alignment: import; spot height within 1 mm; stationing with the equation matches.
- [ ] **TBC**, DXF surface: same coordinates; spot height within 1 mm.
- [ ] **TBC**, LandXML into machine control: TBC writes the machine-control files from the imported surface (Quadrion AI writes no TTM or VCL itself).
- [ ] **12d Model**, 12da surface and alignment: import; spot height within 1 mm; stationing with the equation matches.
- [ ] **12d Model**, LandXML and DXF surfaces: same coordinates; spot height within 1 mm.
- [ ] Designs back the other way: a LandXML, DXF and 12da surface and alignment exported from Civil 3D, TBC and 12d import into Quadrion AI in place (cross-section and cursor readout).
- [ ] **QGIS**, GeoTIFF of the latest DSM in **WGS 84** and in the **Site grid**: both open with their CRS and overlay each other exactly.
- [ ] **TBC**, calibrated site against the controller job: export the surface in **Site grid (calibrated)**, load the controller JobXML in TBC: control points and the surface agree within 1 mm horizontally and vertically.
- [ ] **Civil 3D**, LandXML in **US survey feet**: Civil 3D reads the feet as US survey feet; a spot height matches the readout in US ft within 0.003 US ft.
- [ ] **Google Earth**, KMZ of the measurement outlines: they lie on the site.
- [ ] **Civil 3D** and **QGIS**, contours as DXF and SHP: at the right place and level in both.

### QA, cleanup and timeline

- [ ] **Earthworks demo**, **Survey QA and cleanup**, **Check against points**: **Survey** 4 May 2026, **CSV file** `survey\checkpoints.csv` of the demo folder, **QA level (site settings)** **Strict: RMSE up to 5.0 cm**, **Check the survey**.
- [ ] The result shows **RMSE**, **Mean**, **Largest** and **Points** "8 of 8", a histogram, and CHK6 highlighted about 15 cm off. The survey goes **On hold** ("Checkpoint RMSE ... is above the Strict limit of 5.0 cm."), and a line gives the share of the area changed since the previous survey.
- [ ] A banner over the view: "Survey 4 May 2026 is on hold." with the reason with **Review and release**; measurements on it read "Survey on hold: its QA check failed and no one has released it yet."
- [ ] **Release note** "Checked against the GNSS log", **Release the survey**: "Released ... by ...: ..." and the banner is gone.
- [ ] Run the same check at **Moderate**: the RMSE is within its 10 cm limit.
- [ ] **Cleanup and crop** on the 6 April 2026 survey: **Draw an area** around the parked excavator, then **Copy as cleanup**; **Make the cleaned surface**: 'The cleaned surface "...-clean" is ready; pick it in a comparison to use it.'
- [ ] **Parked excavator**: its volume changes only when its comparison picks the cleaned surface; the delivered surface is unchanged.
- [ ] **Copy as crop** and **Crop to another survey's extent**, **Add crop**: a cropped surface the same way.
- [ ] **Cleanup and crop**, **DTM from a point cloud**: on the demos (no point cloud) **Make a DTM** is greyed out with "The DTM filter works on a point cloud, and this project has none."
- [ ] A project with a point cloud layer (a 0.10 project with LAS or COPC, or one you import, whose job runs under **Processing**): pick the **Point cloud**, **Remove** **Equipment and vegetation**, **Make a DTM**: "The DTM is ready as a new surface; pick it in a comparison to use it." **Surveys**, **Show hidden** lists the `-dtm` surface. Without PDAL in the processing tools, the button says "The DTM filter needs PDAL, which the processing tools on this computer do not have. Update them in Settings, Processing tools."
- [ ] **Surveys**: grouped by year and month, newest first, with "surface" and QA pills. **Show hidden (n)** lists the cleaned surface ("from ...").
- [ ] **Elevation history**: select a point measurement, **Use the selected point**, **Show the history**: a chart and a table **Survey**, **Height**, **Change**.

### Survey reports and industry template sets

- [ ] **Templates**, **Industry template sets**: **Construction (6)**, **Mining and quarry (7)** and **Landfill (6)**. Each demo has its own set on; the toolbar lists its templates.
- [ ] **Earthworks demo**, template **Pad check**: the first time, "Design layers for Pad check" asks for the pad layer ("Pick a design layer"); **Use these layers**. The next use does not ask.
- [ ] **Quarry demo**: **Issues**, **Export**, **Survey report (PDF)**: a file ending in `-survey-report.pdf` with the stockpile inventory; its totals match the panel, and tonnes use each pile's material (Crushed rock 20 mm 1.6, Washed sand 1.5, Base course 2.1 t/m³).
- [ ] **Export**, **Stockpile inventory (CSV)** (every survey, by material) and **Survey measurements (CSV)** (every item): totals as in the panel.
- [ ] **Landfill demo**, **Survey report (PDF)**: "Landfill airspace and compaction" shows the airspace remaining to the final cap and the compaction per lift, with the weighbridge tonnage.
- [ ] **Earthworks demo**, **Survey report (PDF)**: "Earthworks to design" with cut to design, the share within tolerance and cross-sections. Every survey section states the CRS, datum, geoid, calibration and units.
- [ ] A project without survey measurements: "This project has no saved survey measurements."
- [ ] **Reports**, **Project report**, **Sections** lists the survey sections; they print in the project report too.

### Haul road

- [ ] **Quarry demo**, **Haul road** ("Haul-road compliance"): **Surface** the latest survey, **Centreline** "Haul road (synthetic): ... (alignment)", **Sections every (m)** 10.
- [ ] **Limits**: **Minimum width (m)** 24, **Maximum grade (%)** 10, **Minimum berm height (m)** 1.0; leave the cross fall empty ("Not checked"). **Run analysis**: "Run started. Its results show below when the job is done."
- [ ] The summary reads "... N stations, P pass, F fail". The failing stretches are the steep stretch at chainage 170 to 195 (12%) and the low left berm at chainage 100 to 120 (0.8 m); the rest passes.
- [ ] **Colour the centreline by pass or fail**: green and red along the road. Clicking a row in the table flies to that station.
- [ ] Optional: **Cross fall from (%)** and **to (%)** around the 2% crown; the superelevated curve (5%) shows where it leaves that range.
- [ ] **Save as site defaults**: "Saved as the site defaults."
- [ ] The **Survey report (PDF)** has "Haul-road compliance" with the limits used and the failing stretches.

### Hydrology

- [ ] **Quarry demo**, open the **Map**, then **Hydrology**. Tabs **Flood to level**, **Runoff**, **Catchment** and **Direct rainfall**; results draw on the map only.
- [ ] **Flood to level**: **Water level (m)** typed a few metres above the pit floor, **Connected to a point**, **Pick** in the sump, **Flood**: "Level ...: area ..., stored volume ..., deepest ...". **Download outline (DXF)**: in CAD the outline is on layer FLOOD-OUTLINE.
- [ ] A point above the level: "The ground at the seed point is at ... m, not below the water level ... m. ..."
- [ ] **Runoff**: **Drop point** on the haul road, **Show flow path**: "Flow path ... long, falling ...", drawn down to the pit. Try **D-infinity** and **Fill**.
- [ ] **Catchment**: **Pick outlet** at the sump, **Delineate**: the catchment and the streams.
- [ ] **Direct rainfall**: a CSV with two rows `0,20` and `60,20` (minutes, mm/h), **Cell** 1 m, **Run rainfall**: the **Time** slider shows the water depth over time; **Hydrograph (CSV)** and **Maximum depth grid** download.
- [ ] **Region**: **Draw a region**; the panel closes; draw an area around the pit on the map and finish it. **Hydrology** again: **Region** shows the new measurement. **Flood** again: the flooded area stays inside the region.
- [ ] On one of your own large surfaces (above 4 million cells at its resolution), **Runoff**: "The surface is ... cells at ... m; Runoff and catchment takes at most 4,000,000 cells. Pick or draw a region around the area of interest." and **Show flow path** is greyed out until a region is picked.

### Local AI helpers (Suggest boundaries)

Needs version 0.11.1 or later and the processing tools 0.5.1 or later (0.11.4 with 0.5.4 has both): the tools' folder has `models\sam\` with `encoder.onnx`, `decoder.onnx` and `model.json`.

- [ ] **Quarry demo**, 3D view, the survey of 31 March shown with its orthomosaic. **Survey measurements**, **Measurements**: **Fly to** on "Stockpile SP1".
- [ ] **Survey measurements**, **Polygon**, **Area**. The drawing bar has **Suggest boundaries**: click it; it turns green and says "Click an object on the ortho to outline it."
- [ ] Click the middle of the pile: within a second or two a draft outline hugs the toe of the pile, with "Draft, model confidence ...%".
- [ ] Press **I** a few times: the draft grows, and **Buffer** shows "+2 px", "+4 px". **U** shrinks it. **J** gives fewer points, **K** more.
- [ ] Click the sand next to the pile, then the pile again: each click replaces the draft.
- [ ] **Next click**: **Remove area**, then click a part of the draft: the draft changes instead of starting again. **Add area** works the same way for a part the draft left out. **New outline** goes back to replacing. On your own ortho, try this where two piles touch: the first draft often runs around both, and **Remove area** on the other pile should leave yours.
- [ ] **Enter**: the draft becomes "Area 1" in the list. Its area is close to 1,018 m2 (the pile is a cone of 18 m radius on 31 March).
- [ ] The same on the **Map**: **Suggest boundaries**, a click on "Stockpile SP2", **Enter**.
- [ ] **Volume** instead of **Area**, **Suggest boundaries**, a click on a pile, **Enter**: the volume computes on the accepted outline.
- [ ] Hide the orthomosaic layer and click with **Suggest boundaries** on: "No ortho is shown here. Show an ortho layer of this survey, then click again."
- [ ] **Find cut and fill regions** (31 January to 31 March), tick two suggested regions, **Snap to ortho edges**: the note says how many of the ticked regions follow the edge in the ortho, and why any other stayed as it was; snapped ones read "(snapped to the ortho)". **Keep** them.
- [ ] Wi-Fi is still off, and every step above worked without it.
- [ ] Optional, with an older pipeline pack (no `models\sam`): **Suggest boundaries** says "The processing tools on this computer have no boundary model. Update them to use Suggest boundaries.", and **Update processing tools** beside it opens Settings, Processing tools.
- [ ] **Detections**, a box on a photo, **Outline** in its details (key **M**): the same model outlines the object in the box.
- [ ] On one of your own orthos: click three piles and one pit. Note for each whether the draft is on the toe, and send me the ones that are not (a screenshot is enough).

### Survey projects as packages

- [ ] **Earthworks demo**, **Reports**, **Export package**, **Export**. Open the `.aio` by double-clicking it: the title bar shows **Read-only package**.
- [ ] **Scene**, **Survey measurements**: "This project is a read-only package: measurements, sections and results are shown only." There are no **Point**, **Line**, **Polygon** or **Markup** tools, no **Templates** and no **Units** button.
- [ ] **Measurements**: every measurement is listed with its value and drawn in the 3D view and on the map; the list ends with "Read-only package: measurements are shown only." and has no **Save**.
- [ ] Click a measurement: its properties show without **Delete measurement** or **Edit vertices in the view**; a section measurement opens its chart, without **Download**.
- [ ] **Terrain overlays**, **Designs** and **Survey QA and cleanup** show what the project had, with their run and import buttons hidden or greyed out. **Site settings** reads "Read-only package: the site settings and the calibration are shown only." with no **Save** and no calibration buttons.
- [ ] The **Processing** chip is not in the title bar the whole time (a read-only package has no processing of its own), unless another project is running something: then it reads "Processing · 1 running elsewhere".

### Real-data parity (decision 9)

Your three jobs, on this PC only, with Wi-Fi off. Client files stay on this PC: never in the repository, a package or a message. For each job: calibration, design import, comparisons against the figure the customer accepted, sections, exports opened in the target software, and the report. Targets: volumes within 1%, checkpoint heights within 10 mm, calibration residuals within 1 mm of the controller.

- [ ] Earthworks job: import the controller JobXML and **Apply**; import the design (LandXML or DXF); compute cut and fill to design on the accepted areas.
- [ ] Quarry job: the month-end stockpiles and their materials; compare with the month-end figure.
- [ ] Landfill job: the cell design and the lift; compare airspace and compaction with the weighbridge tonnage.
- [ ] Fill in the table and send it back with the reports.

| Job        | Check                                    | Accepted figure (and from which program) | Quadrion AI | Difference | Target | Pass |
| ---------- | ---------------------------------------- | ---------------------------------------- | ----------- | ---------- | ------ | ---- |
| Earthworks | Calibration residuals against controller |                                          |             |            | 1 mm   | [ ]  |
| Earthworks | Cut to design                            |                                          |             |            | 1%     | [ ]  |
| Earthworks | Fill to design                           |                                          |             |            | 1%     | [ ]  |
| Earthworks | Checkpoint heights                       |                                          |             |            | 10 mm  | [ ]  |
| Earthworks | Spot height in Civil 3D, TBC or 12d      |                                          |             |            | 1 mm   | [ ]  |
| Quarry     | Month-end volume per stockpile           |                                          |             |            | 1%     | [ ]  |
| Quarry     | Month-end total tonnes                   |                                          |             |            | 1%     | [ ]  |
| Quarry     | Checkpoint heights                       |                                          |             |            | 10 mm  | [ ]  |
| Landfill   | Lift volume                              |                                          |             |            | 1%     | [ ]  |
| Landfill   | Airspace remaining to the cell design    |                                          |             |            | 1%     | [ ]  |
| Landfill   | Compaction from the weighbridge tonnage  |                                          |             |            | 1%     | [ ]  |
| Landfill   | Checkpoint heights                       |                                          |             |            | 10 mm  | [ ]  |

## Stage Walks W1: 360 video from a 360 camera

A 360 camera file is stitched by the ffmpeg in pipeline pack 0.6.0, so check the pack first (Before you start). Test it on 0.12.0. This is the first part of Walks 360: the video comes in and plays. Placing it on the site is Stage Walks W2. A 360 video cannot be renamed yet, so use a copy or a test project.

### Before you start

- [ ] Pipeline pack 0.6.0 is installed: **Settings**, **Processing tools** names it. It brings its own ffmpeg, so nothing else needs installing; if an older pack is named, update it there first.
- [ ] Have one Insta360 clip at hand: the `VID_..._00_001.insv` file and, in the same folder, its `LRV_..._01_001.lrv`. Any project will do; use a copy or a test project.

### Import

- [ ] Open the project, then **Add data** (or drag the files onto the window) and pick the `.insv` and the `.lrv` together. The import panel counts the files ("Importing 1 of 2") and, under the bar, shows the file name with "playback copy" and a percentage that counts up; the bar moves with it.
- [ ] When it ends the panel reads "Imported 1 of 2 files". The `.insv` line is **Imported**: "Stitched to 3840 x 1920 for playback from two lens streams of 2880 x 2880; the original stays where it is. Open it under 360 walks in Datasets." The `.lrv` line is **Skipped**: "The camera's low resolution copy of VID_..., which is imported in full."
- [ ] A minute of footage takes about a minute or two to stitch. The app stays usable meanwhile, but a second import does not start until the first has ended or is cancelled.
- [ ] Import the clip again and click **Cancel** in the panel while the percentage counts: the header reads "Cancelling the import", then "Nothing imported: 1 file skipped", and the clip's line is **Skipped**: "The import was cancelled while this 360 video was made. Nothing of it was added." The **360 walks** group in **Datasets** has no new row, and in Task Manager no ffmpeg is left running.
- [ ] Drop the clip together with a few photos and click **Cancel** while the clip's percentage counts: the photos are kept ("Imported ... files", their lines **Imported**) and show in the scene and the dataset tree, and the clip is **Skipped**. Without Cancel the photos are saved in the project at once, but they show only when the whole import has ended, clip included.
- [ ] Drop the clip together with a PDF of several pages and click **Cancel** while the clip's percentage counts: no page question appears, the PDF's line is **Skipped** ("The import was cancelled before this drawing was drawn. Nothing of it was added.") and the **Drawings** group has no new row.
- [ ] Start an import of the clip and close the app while the percentage counts. In Task Manager no ffmpeg is left running. Open the app and import any 360 video: the project folder's `walks` folder holds no `.staging-...` folder afterwards.
- [ ] The dataset count goes up by one: the 360 video is a row under **360 walks** in **Datasets**, in the folder of its survey date when the camera's date matches one, else under **Every date**.

### Play

- [ ] In **Datasets**, the **360 walks** group shows the clip with its length and the badge **Needs placing**. Click the row: the **Scene** switches to **Split**, with **360 video** on the right.
- [ ] A 360 video cannot be renamed in the app yet (see KNOWN-LIMITS). Placing and removing it are Stage Walks W2.
- [ ] The picture is not levelled or stabilised (see KNOWN-LIMITS): the horizon is level where the camera was held upright. Drag in the pane: the view turns with the pointer. Scroll: it zooms in and out. The round arrow in the bar ("Look ahead again") puts the view back.
- [ ] The play button plays and pauses; the time counts up ("0:12 / 1:21"); dragging the slider jumps to that moment.
- [ ] Click in the picture, then use the keys: **Space** plays and pauses, **L** plays and, pressed again while it plays, doubles the speed (the bar shows "2x", then "4x" and "8x"), **J** slows down or steps back a second, **K** pauses, comma and period step one frame.
- [ ] **Sound** turns the sound on and off.
- [ ] The small chooser at the top right of the pane still switches the side to **3D view**, **Map** and back to **360 video**.
- [ ] Faint seams at the quarter lines of the picture, and the person holding the camera at the bottom, are expected (see KNOWN-LIMITS).

### A stitched video

- [ ] **Ctrl K**, **Add 360 video**, pick an equirectangular MP4 (an Insta360 Studio export, 2:1). The panel says "Stored as it is (...)" for an H.264 file up to 3840 wide, or "Playback copy at ..." for a larger one or another codec.
- [ ] The **360 walks** group has one more row, and the pane has a chooser for the videos at the top left.
- [ ] **Ctrl K**, **Add 360 video** with an ordinary drone MP4: **Skipped**, "The frame is ..., not a 2:1 equirectangular picture, and the file has no 360 metadata. Drone video is imported with Add data, together with its SRT."
- [ ] **Add data** with the same drone MP4 without its SRT behaves as before ("No DJI SRT telemetry...").

### The low resolution copy on its own

- [ ] **Add data** with only the `.lrv`: it imports, and the message says it is the camera's low resolution copy and names the `.insv` beside it. The pane shows "Low resolution copy" next to its name.

### Without ffmpeg

- [ ] Optional, on a PC with no pipeline pack (or one older than 0.6.0) and no ffmpeg of its own: import an `.insv`. The panel reads "Nothing imported: 1 file failed" and the line is **Failed** with "ffmpeg was not found, and the app needs it to stitch the two lens pictures of a 360 camera file. Install a full ffmpeg build ..." ending in "Nothing was added to the project." No `walks` folder is made in the project folder (one that was there before gets no new folder).

### Packages and older builds

- [ ] **Reports**, **Export package**, then open the `.aio`: the walk is under **360 walks** and plays; the group has no **Add 360 video** button.
- [ ] Open the same project folder in the previous installer (0.11.4): it opens without a warning.

## Stage Timeline T3: compare across dates

Compare two survey dates from the sidebar tree, and two panoramas side by side. Test it on 0.11.4.

### Before you start

- [ ] Open a project with panoramas on at least two survey dates. No demo has them, so write the synthetic one into the app's data folder (Settings, **Data folder**; it holds `projects`): run `pnpm demo:pano --data <data folder>` from the repo, then restart the app and open **E2E panorama dates** (three dates, three panoramas each).

### Panoramas side by side

- [ ] In the sidebar, under the newest date, right-click **Panoramas** and choose **Compare with another date...**, then an older date. The stage splits into two panoramas: the newest date on the left, the older one on the right, each with its date tag.
- [ ] Drag in either panorama. Both turn together and show the same bearing (**HDG**). Press the link button in the right pane's corner and drag again: now only one turns.
- [ ] Press **Next panorama** in the left pane. The right pane follows to the panorama nearest the new spot and says how far apart they are. Where no older panorama is within 25 m it says so and offers **Show the nearest**.
- [ ] Use the date bar's arrows. The left pane changes date and stays at the same spot.
- [ ] Open the right pane's picker: the choices are grouped by date, newest first, with **Any date** last. Pick **Panoramas** under a third date; the right pane switches date and pairs again.
- [ ] Set the left side to **3D** with its picker. The right **Panoramas** pane now has **Previous panorama** and **Next panorama** itself (Page Up and Page Down too) and steps through its own date.

### From the tree

- [ ] Right-click a date folder, choose **Compare with...** and another date. With the stage on 3D, two 3D views open, one per date; on the map, two maps.
- [ ] Right-click an ortho under a date and compare it with another date: two orthos open. Do the same on a video: the **Frames** pane opens with the other date.
- [ ] A date with no matching data is listed but greyed, with the reason (for example "No panoramas").
- [ ] The existing **Compare dates** button still works as before.

### Saved state

- [ ] Close and reopen the project: the split, its dates and the left panorama are as you left them.

## Stage Walks W2: placing a 360 walk

Test it on 0.12.0. A walk is placed on a drawing, on the map (in a project with a coordinate system) or in the 3D view by clicking where it started and where it ended: the walk's shape, worked out from the video by **Process walk**, is laid between the two clicks. Start and End can then be dragged, and **Fine-tune** adds pins with the 360 video.

### Before you start

- [ ] Pipeline pack 0.6.0 is installed (Stage Walks W1, Before you start).
- [ ] Use a test project or a copy, with a 360 video in it (Stage Walks W1) and a drawing of the same area (Stage D). A drawing placed by points gives true distances; one that is not placed yet works too.
- [ ] Process the walk once (**Process walk** under its row) and let it finish. Keep a second walk that is not processed for the notice below.
- [ ] A project that had 360 videos in 0.11.4 opens with them as rows under **360 walks**, with nothing to do.

### The walk in Datasets

- [ ] The **360 walks** group is open, in the folder of the walk's survey date or under **Every date**. The row shows the name, the length and **Needs placing**.
- [ ] Point at the row of a walk that is not placed: **Open in the 360 video pane**, **Place walk** and **Remove walk** take the place of the length. The group header has **Add 360 video**.
- [ ] Point at the row of a placed walk: **Edit placement** takes the place of **Place walk**, and **Remove placement** is there too.

### A walk that is not processed

- [ ] Press **Place walk** on the walk that is not processed. The toolbar says "This walk is not processed yet, so its path is unknown." and offers **Process walk** and **Place between two points anyway**. No line is drawn.
- [ ] While a walk processes, the notice reads "This walk is processing. Its shape appears here when it finishes." When it finishes, placing goes on to the start click by itself.
- [ ] **Place between two points anyway**, then two clicks: the walk is a straight line between them, and the toolbar says "Path not computed: the walk is placed between your two points."

### Place on a drawing

- [ ] Press **Place walk** on the processed walk and choose the drawing in **Place on**. The **Scene** goes to **Split** with the drawing on one side and the 3D view on the other (no 360 video). A slim toolbar sits above the drawing, never over it. A walk without a survey date has a **Survey date** field in it.
- [ ] Move the pointer over the drawing: the hint reads "Click where the walk started. Its shape follows the pointer." and a faint copy of the walk's shape follows the pointer. Move off the drawing: the shape goes; move back: it comes back.
- [ ] Click where the walk started. The shape now turns and scales between the start and the pointer, and the hint reads "Click where the walk ended."
- [ ] Put the finish on the start: the walk is placed as a loop and the path does not collapse to one point.
- [ ] Click where it ended. The walk shows in the colour of the survey date with a round **Start** handle (hollow) and **End** handle (filled), and the hint reads "Drag Start or End to adjust the walk, then Save." The walk keeps its bends; it is not a straight line.
- [ ] Drag **End**: the shape follows while you drag. Dragging it within 5 m of Start keeps it at its last allowed spot.
- [ ] **Fine-tune**: the 360 video opens beside the drawing. Scrub to a moment in the middle, press **Pin here** ("Click the true spot for this moment.") and click the spot: a numbered pin appears and the walk passes through it. Each pin shows "set" or a distance in metres; its small cross removes it.
- [ ] **Align view**: click a landmark in the 360 video ("Click a landmark in the 360 view"), then the same landmark on the drawing ("Now click the same landmark here"). The **Heading** field changes; the arrow keys in it turn by 1 degree, and by 10 with Shift. The 360 video shows a small **N** at its top edge where north is.
- [ ] **Save**: the toolbar closes, the row's badge changes from **Needs placing**, and the walk's folder in the project (`walks/<name>/`) holds a new `pose.json`.
- [ ] With changes not saved, press **Cancel**: the toolbar asks "Keep these changes?" inline, with no dialog.
- [ ] **Edit placement** in the row: it opens on the same drawing with Start and End where they were saved.
- [ ] Open another drawing of the same area in the split: the placed walk is drawn on it too, fainter and without handles.

### Place on the map and in the 3D view

- [ ] In a project with a coordinate system, **Place on** offers **Map** after the drawings, and **3D view** last. On the map the same steps work: the shape follows the pointer, a click for the start and one for the end, then drag **Start** or **End**. While a handle is dragged the map does not pan; let go outside the map and the map pans again.
- [ ] Choose **3D view**: the toolbar sits above the 3D view and the same steps work there; the shape follows the ground under the pointer. Dragging a handle does not turn the view. Escape during a drag ends the drag, not the placing.
- [ ] Save on the map: the walk also shows faintly in the 3D view, and the other way round.
- [ ] In a project on a local grid, **Map** is not offered; **3D view** is.

### Remove a placement and remove a walk

- [ ] Point at a placed walk's row and press **Remove placement**. Under the row: "Remove the placement of <name>? The walk stays in the project." with **Remove placement** and **Cancel**. Confirm: the walk leaves the drawing, the map and the 3D view, its badge reads **Needs placing** again, and the row stays.
- [ ] While placing, **Remove placement** in the toolbar asks "Remove this placement? The walk stays in the project." and does the same.
- [ ] Point at the row and press **Remove walk**. It asks first; confirm: the row goes, also with the walk open in the 360 video pane, and the walk's folder moves to `.trash` in the project folder. It is deleted when the project is opened more than seven days later.

### Packages and older builds

- [ ] Export a package and open it: the placed walk plays, and its row has no **Place walk** or **Remove walk**.
- [ ] Open the project folder in 0.11.4: it opens without a warning.

## Stage Spot history (S1): other dates of one spot

Test it with a project with photos on two survey dates (the change demo works), then a project with 360s on two dates. Nothing is saved: the viewer only reads.

### Photos

- [ ] Open **Media** and click a photo. Under the photo a strip shows one slot per survey date, oldest on the left, each in its date colour with a thumbnail and its kind. A date with nothing near is a hatched slot that says "Nothing within 15 m".
- [ ] Click **Other dates** (the clock-arrow button in the photo panel header). The viewer opens on the photo you clicked; the header shows its name, date and kind.
- [ ] Press **Right**. The viewer shows the same spot on the next date with an image, skipping empty dates, and the header says how far it was taken from your photo. Press **Down** on a date with "+1" or more to see the other images of that date. Press **Left** to go back.
- [ ] Press **C** (or **Compare...**). The two dates sit side by side; the date chips above change either side. Turn the mouse wheel over either photo: both zoom in on the same place. Drag to pan both, double-click to fit.
- [ ] Click **Swipe** and drag the handle (or focus it and use the arrow keys): the zoom stays and both dates stay lined up under the divider.
- [ ] Press **Esc**: Compare closes and the left date shows alone. Press **Esc** again to close the viewer. The date bar, the layers you had on and the selected photo are exactly as before.
- [ ] Click a drone photo and open **Other dates**: the other date's slot shows the drone photo that sees the same ground ("Drone"). A date whose flights never saw it says "Not seen".

### 360s

- [ ] Select a 360 in 3D, open the **Selection** card and click **Other dates**: the nearest 360 of each date opens turned towards the same spot. Where none is within 25 m the slot says so.

### Video frames

- [ ] In the split, put the **Frames** pane on a side, play a clip. **Other dates** in the pane opens the spot the frame on screen looks at. A matched clip of the other date opens paused at the moment it saw the spot; press play to run it.

### Walks

- [ ] With a placed walk, open **Other dates** from the walk player: the walk frames of other dates near you open turned the same way.
- [ ] Compare two walks: right-click a placed walk, **Compare with walk**, pick another placed walk. The Split shows both; the distance chip is neutral under 5 m and amber past it; **Swap lead** and **Link look** work. The end to end spec `apps/desktop/e2e/walk-compare.spec.ts` runs the same steps on a synthetic project, and the 3D track and the Beam view cone are checked there too.

## Stage Point cloud cleanup: clip box, selections and noise

Use the build of this branch with the processing tools 0.12.0 installed (**Settings**, **Processing tools**, **Status** shows 0.12.0) and a project with a COPC point cloud (or import a LAS file: it becomes COPC). Without the processing tools 0.12.0, only **Remove noise** and **Save cleaned copy** are refused.

- [ ] In **Datasets**, right-click the cloud: the menu has **Clean up...**, **Remove noise...**, **Save cleaned copy...** (and **Reset cleanup** once you changed something). Click **Clean up...**: the Clean up panel opens at the top left of the 3D view.
- [ ] **Clip box**: click **Fit to layer**, then **Edit box**. Drag the orange handle on one side inward: points beyond the box disappear as you drag; the size line updates. Drag the ring above the box: the box turns. Click **Outside**: now only what is outside the box shows. Press **Ctrl+Z**: the last change goes back.
- [ ] **Height range**: type a lowest and highest elevation, press **Enter**: points above and below disappear. **Clear** brings them back.
- [ ] **Select points**: click **Lasso**, drag around a car or a scaffold. The bar at the bottom says how many loaded points you caught. Click **Delete**: they disappear, and a notice offers **Undo**. Try **Set class**, **Building**, on another selection with **Colour by Classification**: the points turn red.
- [ ] **Remove noise**: click **Remove noise**. A job runs (the jobs tray shows it). Then the panel says "N points (x %) marked as noise" and the stray points in the air are gone. Open the Classification legend: **Low noise** is hidden; click it to see what was marked. **Undo** next to the result brings the original back.
- [ ] **Save cleaned copy**: type a name, **Save**. A new layer "<name> (cleaned)" appears in **Datasets** when the job is done; the original is hidden. Show the original again: it is unchanged.
- [ ] **Export**: **Site data**, **Export survey data**, **Point cloud**, pick the original cloud: **Apply cleanup** is ticked with a line saying what it removes. Export as LAZ and open it in another viewer: the deleted and clipped points are not in it.
- [ ] Close and reopen the project: the cleanup is still there (the undo history starts fresh). Right-click the cloud, **Reset cleanup**: everything shows again, with **Undo** in the notice.
- [ ] With older processing tools, **Remove noise** says the processing tools need 0.12.0 or later; the clip box, height range and selections still work.

## Stage Pinned media: photos and 360s without GPS

Use the build of this branch and a test project (or a copy) with a coordinate system, a model and some ground photos. Have a 360 photo without GPS ready (an equirectangular JPEG, or an Insta360 `.insp` exported from Insta360 Studio) and, if you can, one unstitched `.insp` straight from the camera. The end to end specs `apps/desktop/e2e/pinned-media.spec.ts` and `apps/desktop/e2e/pinned-media-import.spec.ts` run the same steps on a synthetic project.

### Import

- [ ] **Add data** with the 360s: the offer says how many 360s have no GPS and that they import as not placed. The unstitched `.insp` is named as left out, with the advice to export it from Insta360 Studio first.
- [ ] Import: **Media** shows each new 360 with **Not placed**. Nothing is drawn for them in 3D or on the map yet.

### Place a 360

- [ ] Right-click a **Not placed** 360 tile, **Place on site**: the scene opens with a strip at the bottom centre. It does not cover the middle of the view, and a click in the middle reaches the scene.
- [ ] Click a spot on the model: a pin appears there with a stem up to eye height (1.6 m), and the 360 opens beside the view. The tile now says **Not lined up yet**.
- [ ] Click a landmark in the 360, then the same landmark in the 3D view: the strip says it is lined up. Add a second landmark, or click **Done**.
- [ ] Hover the 360's marker: a preview shows. Click it: you are inside the 360, facing the way the landmarks set.
- [ ] Change **Eye height** on the strip during **Move pin** or **Set direction**: the marker moves up or down.

### Place a photo

- [ ] **Place on site** on a photo with no GPS, and click a spot on the map away from the model: the strip says the height is unknown and the pin sits at 0 m. Click the direction it looks, then **Done**.
- [ ] Click the photo's marker on the map: it opens beside the map. A photo that came with GPS is a marker plate on the map too (not a black dot): hover shows its thumbnail, a click opens it.
- [ ] In 3D, drag the pin's arrow on a pinned photo: its direction turns.

### Move and remove

- [ ] Right-click a pin in 3D and on the map: **Move pin**, **Set direction** and **Remove pin** are there. **Remove pin**: the tile says **Not placed** again.
- [ ] **Remove pin** on a photo that had GPS and was moved: it goes back to its GPS place and direction.

### Treat as 360, Treat as photo

- [ ] A photo twice as wide as it is high shows **Looks like a 360** in **Media**. **Treat as 360**: it moves to the 360s of its date. Right-click it, **Treat as photo**: it goes back to the photos.
- [ ] **Treat as 360** on a photo with marks on it is greyed with the reason. In a package neither is offered.

## Stage Volumetric report: the rebuilt layout

Use the build of this branch and a stockpile project of yours with two survey dates and several piles (a copy is best). The report writes only its own pictures folder and text file into the project. The end to end specs `apps/desktop/e2e/volumetric-report.spec.ts`, `volumetric-report-edit.spec.ts` and `volumetric-report-layout.spec.ts` run the same steps on the generated Quarry demo. What is different on purpose is in [KNOWN-LIMITS.md](KNOWN-LIMITS.md), under Volumes.

### Pictures at export

- [ ] **Reports**, **Customer reports**, **Open volumetric report**: the editor opens with a preview. There is no **Take pictures** button. Above the preview a line says "Pictures are taken when you export." with **Take them now**.
- [ ] Click **Export PDF** and choose where to save. The 3D view opens and a card, "Taking the report pictures", says what is being pictured ("Site, ...", then "Pile 1 of N: ...") with "Picture n of N", a bar and **Stop taking pictures**. Then it reads "Writing the PDF" and the button is greyed out. Your view comes back as you left it, and a message says the report was saved.
- [ ] Click **Export PDF** again without changing anything: no pictures are taken, the file is written at once.
- [ ] In the project, move one corner of one pile and save. Open the report again: the line reads "The data changed since the pictures were taken." Click **Export PDF** and, while the card counts, **Stop taking pictures**: no file is saved, a message says taking them was stopped, the editor and your view are back, and the old pictures are still in the preview.
- [ ] Click **Take them now**: the same card runs without a save dialog, and the preview then shows the new pictures and the line is gone.
- [ ] **Exports** screen (or **Ctrl K**, "volumetric"): **Volumetric report (PDF)** takes the pictures when they are needed and saves the file. It no longer says the report has no pictures.

### The PDF

- [ ] Page 1: under the title, the number of piles ("N piles, M measured" when some have no volume). The table lists every pile of the project; a pile without a volume reads "Not computed", and the stock on hand equals the site total of **Project**, **Volumes**.
- [ ] If two of your piles lie on top of each other (half or more of the smaller one), a line under the table names both and says the site total may count the same material twice. Without such piles there is no line.
- [ ] The "In short" text is whole, also a long one you typed.
- [ ] Page 2, **Site overview**: the site photo, the elevation map and the 3D view, each with the pile numbers. Ground the survey does not cover is light, never black. No two numbers sit on top of each other; a moved number has a line to its place.
- [ ] The pile pages, two piles per page. Per pile: the volume and the change since the compared survey; the photo with the outline and the A to B line; the 3D picture; the "Before" photo; the elevation profile with both surveys and the base; footprint, base, base level, peak height, density and survey date.
- [ ] The 3D picture of every pile is captioned with the latest survey date and shows that survey, also for a pile filed under the earlier date.
- [ ] A pile without a volume has a card too: "Not computed", no change badge, still its pictures and profile.
- [ ] A pile with a negative volume, if you have one: the volume as computed, the note "The surface is below the base here. Check the base.", no tonnes on the card, and a change in m³ without a percentage. The site total still includes it.
- [ ] The last page, **What changed**: the before and after photos, the cut and fill picture, a bar per pile with room between the rows, and the method note once, at the end. No other page has the method note in its footer.
- [ ] In the editor switch **B. Site overview and pile pages** off and export: the PDF has the summary and the change page only. Switch it on again.
- [ ] Change **Compare with** to another date (a project with three dates): the figures, the "Before" photos and the second line of the profiles follow, and the next export takes the pictures again.

### The HTML file

- [ ] **Export HTML**, then open the file in a browser with the network off: the date, view and unit switches work, a pile can be picked on the picture and in the list, and **Download CSV** and **Save as PDF** work.
- [ ] The pile list shows a pile without a volume as "Not computed", last in the list, and the totals do not count it.
- [ ] **Save as PDF** prints the same pages as **Export PDF**, with each pile's own pictures.
- [ ] The file is under 15 MB. On a site with very many piles (about 70 or more) the export may instead say the file would be larger than 15 MB and to export a PDF: that is the limit, not a fault.

## Stage Telecom: the section finalized

The telecom test list is kept in one place: section 5 of [the telecom finalization plan](plans/2026-11-22-telecom-finalize.md#5-the-founders-test-list). It replaces the "How to test" lists of the telecom session notes of 16, 17, 18, 22, 24 and 27 Oct 2026; follow it there and report against its step numbers (for example "Telecom, step 9").

- [ ] Install the processing tools 0.36.0 (**Settings**, **Processing tools**, **Choose file**).
- [ ] Open the **Demo tower** on the **Projects** screen (a generated lattice tower with photos and no antennas yet) and work through parts A and B of section 5.
- [ ] Part C on a tower project of yours: compare at least five antennas with values known from an as-built record or a climb (step 22).
- [ ] The "By eye" calls of section 5: the tower icon, the label pins, the A and R keys, the 2 cm rule and no Undo for a resize, per-unit hide on right-click, the Project tab staying in front after a tool stops.

What works differently on purpose is in [KNOWN-LIMITS.md](KNOWN-LIMITS.md), under Telecom antennas and Coverage.

## Stage Confined spaces: the section finalized

This section is tested from the test hub page, as the note at the top of this document says. Its steps are in `docs/testing/sections/confined-spaces.json`; the same list, with the run or the e2e that checks each step, is section 5 of [the confined spaces finalization plan](plans/2026-11-28-confined-space-finalize.md#5-the-founders-test-list). It replaces the "How to test" lists of the confined-space session notes of 1 Nov, 9 Nov (three) and 19 Nov 2026. How the section works is in the guide chapter [Confined space inspections](guide/48-confined-space-inspections.md).

- [ ] Install the processing tools 0.37.0 (**Settings**, **Processing tools**, **Choose file**), in the development app as well as in the installed one: each keeps its own. An import on anything older is refused and names both versions.
- [ ] Open the **Demo chamber** on the **Projects** screen (a generated project of two spaces, **North room** and **South room**, each a room with flight lines, a merged point cloud and three findings with pictures; the north room has the flight videos) and work through parts C and D of section 5. For the import steps of part B, write the generated export with `pnpm demo:chamber --export <an empty folder>`: it holds two folders, `north-room` and `south-room`, each one export.
- [ ] Part E on an export of yours: pick its top folder, the one that holds `assets`, `flights`, `inspections`, `maps`, `orgs`, `pois` and `snapshots`, and compare the numbers under **What arrived** with what Inspector shows for the same inspection.
- [ ] The "By eye" calls of section 5: the picker at 1100 x 720, the space crumb with long names, the notice with **Show it**, **What arrived**, a video opened from a finding, the report's 3D views.

What works differently on purpose is in [KNOWN-LIMITS.md](KNOWN-LIMITS.md), under Confined-space inspections.
