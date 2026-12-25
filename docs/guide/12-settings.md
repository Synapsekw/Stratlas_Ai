# Settings

Click **Settings** at the bottom of the sidebar. The pages are grouped:

- **Intelligence**: **AI providers**, **Local model** (see [Set up a local model](20-local-model.md)), **Models and detection**, **Usage and cost**, **Privacy and cloud** (see [AI agent](07-ai-agent.md)). **AI providers** holds the providers, the model routing and **AI for Ask AI**, which decides which AI the **Ask AI** button in **Inspect** uses (see [AI for Ask AI](#ai-for-ask-ai)). **Models and detection** holds the **Detection models** (see [Local detection with ONNX models](19-local-detection.md)), the **Analytics pack** and the detector library.
- **Data**: **Identity and team** (see [Identity and team](21-identity-and-team.md)), **Data folder**, **Processing tools**, **Offline maps** (see [Maps](06-maps.md)), **Map sources** (online maps and their keys, see [Online maps](06-maps.md#online-maps)), **Datums** (geoid grids for heights, see [Geoid packs](34-site-coordinates-and-calibration.md#geoid-packs)), **Severity models**, **Classes**, **Report branding** (see [Reports](10-reports-and-exports.md#report-branding)).
- **App**: **Graphics quality**, **Appearance**, **Keyboard** (see [Keyboard shortcuts](#keyboard-shortcuts)), **About and updates**.
- **This project** (only while a project is open): **Project settings** (see [Project settings](#project-settings)).

The **?** at the top right of each page opens its section of this guide.

Two chips in the status row at the foot of the left sidebar open a page directly: the mode chip (**Online** or **Offline only**) has **Download maps**, which opens **Offline maps**, and the cloud AI chip opens **Privacy and cloud**. See [Online or offline only](01-install.md#online-or-offline-only).

## AI for Ask AI

**Settings**, **AI providers**, **AI for Ask AI** holds what the **Ask AI** button in **Inspect** needs, so the button itself never asks about a model (see [Ask AI](05-annotation-and-issues.md#ask-ai)).

- **Which AI looks**: **Automatic** (a local detector for the check you chose, then the local model, then cloud AI if the project allows it), **Local only** or **Cloud**.
- **Local model**, **Lowest confidence the local model keeps**, **Look at large photos in tiles** with **Tile size (px)** and **Tile overlap (px)**: what the old dialog asked on every run, now set once.
- **Local model classes in** the open project: map each class of the model to a class of the project, or **Keep the name**. Mappings you made before carry over. Without an open project the page asks you to open one.
- **Photos per cloud request** sets how many photos go in one request once a cloud run is confirmed.
- **Review queue: lowest confidence shown at first** sets where the confidence slider of the review queue starts (50 % until you change it). Suggestions under the slider are hidden, the ones a local detector scored under its own threshold too.

Cloud AI still needs its key and the switch (see [Switch cloud AI on](07-ai-agent.md#switch-cloud-ai-on)); choosing **Cloud** here does not turn it on.

## Project settings

**Project settings** holds what belongs to the open project. **Tool sets** lists the tools that are part of the project, one switch each for **Earthworks**, **Road**, **Telecom** and **Thermal**; the project type sets them at the start (see [Tools by project type](08-building-projects.md#tools-by-project-type)). **Keep this project's images on this PC** stops every cloud request for the project, whatever **Cloud AI** says in **Privacy and cloud**. **Street map** says whether a detailed street map covers the site; **Maps for your projects** opens that panel in **Offline maps**, which plans street maps for every project in your library.

## Data folder

The data folder holds `projects`, `packs` (offline maps) and `runtime` (the processing tools, see [Processing tools](#processing-tools)).

1. **Settings**, **Data folder**.
2. Click **Change folder** and pick the folder. The library reloads.

On the same page:

- **Team server** (**Preview**): connect to your team's own server. See [Team server (preview)](26-team-server.md).

The name recorded on your issues is now on **Identity and team**, with your initials (see [Identity and team](21-identity-and-team.md)).

![The Data folder page](images/settings-data.png)

## Processing tools

The processing tools build maps and models from your data: photo processing, survey jobs, point cloud conversion and **Suggest boundaries**. They run on this computer. They come as one file beside the installer, `pipeline-pack-<version>-<platform>.tar.gz` (the pipeline pack, about 400 MB). They are not part of the installer: updating {product} does not update them. After an update, install the file that came with the new version. Drone panoramas need version 0.7.0 or later. Removing point cloud noise and saving cleaned copies need version 0.12.0 or later. Placing a point cloud at the right height from photo altitudes needs version 0.13.0 or later. Measuring an engineered asset needs version 0.13.1 or later. Detecting antennas needs version 0.14.0 or later. RF coverage needs version 0.15.0 or later. Building a new engineering component model needs version 0.16.0 or later. Lining up dates with a turn and a scale, and the improved drone panorama stitching, come with version 0.17.0, which needs {product} 0.22.0 or later. Comparing only the area inside a drawn shape with the previous survey comes with version 0.18.0. Live progress while the processing engine lines up photos, and the notice when a run may be stuck, come with version 0.19.0. Photo processing uses corrected and pinned photo positions from version 0.21.0. Reading temperatures of thermal photos needs version 0.22.0 or later. Local detector runs need version 0.23.0 or later. Flagging an antenna that detection missed needs version 0.24.0 or later. Antennas you deleted stay deleted when detection runs again from version 0.25.0. Comparing a drawn shape with the previous survey leaves one change layer, and stockpile volumes count only where the surveys overlap, from version 0.26.0. Custom requests in Ask AI need version 0.27.0 or later. Detector runs need version 0.28.0 or later. The multi-view vote on detections and thermal hot spots need version 0.32.0 or later. Detectors that learn from the examples you reviewed need version 0.33.0 or later. Following an antenna's azimuth and downtilt across survey dates needs version 0.35.0 or later: detection on each date keeps that date's antennas. Detectors on 360 walks, one placed suggestion per object seen across a walk's frames, and AI change labels that survive a new comparison need version 0.35.0 or later too, as do marking ground points with the Ground classifier add-on and classifying a point cloud from photo outlines with the Segmentation add-on. From version 0.36.0 a small outlined antenna is measured on a dense point cloud, and detection shows its progress and stops promptly when you cancel it. Importing a Flyability Inspector export needs version 0.37.0 or later, and so does **Clean up** on a point cloud in a space of a confined space inspection: with an older version both are refused before they start, and the message names the installed version and the one needed (see [Confined space inspections](48-confined-space-inspections.md)). Version 0.37.0 is the current one: it brings the thermal picture of a finding, the flight videos as smaller copies, the list of what an import brought, the location line with both distances, and measurement exports in local metres.

1. **Settings**, **Processing tools**.
2. Under **Install or update from file**, click **Choose file** and pick that file. When {product} finds a newer one in Downloads, in the app folder or in `runtime` in the data folder, it offers it instead: click **Install version 0.5.1 found in Downloads**.
3. Wait for "Processing tools 0.5.4 are installed." Processing uses the new version at once; there is no restart. **Cancel** stops the install and leaves everything as it was. If you came here from **Create maps from photos**, the message has a **Create maps from photos** button that takes you back to it.

**Status** says where you stand:

- **Up to date**: every job this version of {product} has can run.
- **Too old for this version of {product}**: the lines below say what the installed version lacks, for example "Creating maps from photos needs version 0.8.0 or later."
- **Not made for this version of {product}**: the tools in the data folder are for another version of {product}.
- **Not installed**: viewing, measuring, maps and reports work; processing does not start.

{product} checks the file before it uses it: it must hold the processing tools for this computer and this version, complete, with every file matching its checksum. A file that fails says why and changes nothing. A version that is already installed asks first: **Replace version 0.5.1** or **Keep it**. Nothing is downloaded.

**Versions no longer in use** lists the older versions with their sizes. **Remove**, then **Move version 0.2.0 to the bin**, moves one to the bin of the computer (the Recycle Bin), where it can be restored. {product} never removes one on its own.

With a project open, {product} says once when the tools are missing or too old: "The processing tools need an update", with **Update processing tools**. **Dismiss** keeps the notice away for that version. The same button is in **Create maps from photos** and in the **Processing** drawer when processing cannot run; all of them open this page.

![The Processing tools page](images/settings-tools.png)

### Advanced: run a pipeline directly

At the bottom of the page, folded away. It is for support: every pipeline of the processing tools with its own form, for when no screen of {product} fits, and **All jobs on this computer**, whichever project they belong to.

1. Open **Advanced: run a pipeline directly**.
2. Pick the **Pipeline** and the **Project folder** (the open project by default), fill in the pipeline's fields, and click **Start job**.

The pipelines are grouped by area: **Photos to maps**, **Inspection**, **Stockpiles and volumes**, **Change between dates**, **Survey tools**, **Water and haul roads**, **Import and convert**, **Map packs**, **Road survey** and **System** (**Check the pipeline pack**). A job started here for the open project also shows in its **Processing** drawer.

## Graphics quality

{product} picks a preset for the graphics card when it starts. To choose another on this workstation:

1. **Settings**, **Graphics quality**.
2. Click **Low**, **Medium**, **High** or **Ultra**. **Auto** goes back to the detected preset.

| Preset | Points | Eye-dome lighting | Shadow map | Water    | Pixel ratio |
| ------ | ------ | ----------------- | ---------- | -------- | ----------- |
| Low    | 2 M    | off               | 1024       | still    | 1x          |
| Medium | 4 M    | on                | 2048       | animated | 1x          |
| High   | 8 M    | on                | 4096       | animated | 1.5x        |
| Ultra  | 16 M   | on                | 4096       | animated | 2x          |

Integrated graphics get **Low**; laptop graphics one step lower than the desktop card. **Graphics card** shows what the system reports. Changes in the **Point cloud** tab of the right panel after picking a preset are kept.

![Graphics quality](images/settings-graphics.png)

## Appearance

- **Theme**: **Dark** (the working theme), **Light** (bright rooms, printouts) or **System**.
- **Layout direction**: **Left to right** or **Right to left**. Right to left mirrors the panels; maps, timelines and the 3D view keep their orientation.
- **Launch screen**: **Show launch screen** is on by default. Switch it off to go straight to your projects when {product} starts. See [First start](01-install.md#first-start).
- **Language**: English.

## About and updates

- The version and the build line ("Build" with the date and commit). Quote it when you report a problem.
- **Folders**: **Open** the data folder, the app settings or the logs. **Export logs** saves them as one text file.
- **Install update from file**: click **Choose installer**, pick a newer installer; {product} checks it, then **Install and restart**. Works with no network.
- **Check for updates online**: off by default. Switch it on to check an update address you were given.
- **Third-party licences** used by {product}.

## Keyboard shortcuts

The same list is in **Settings**, **Keyboard**. On a Mac, Ctrl is ⌘ (Command) and Alt is ⌥ (Option); {product} shows the Mac keys there and in its tool tips.

### Anywhere

| Keys           | Does                                     |
| -------------- | ---------------------------------------- |
| Ctrl K         | Open or close the command search         |
| Ctrl B, Ctrl L | Show or hide Layers                      |
| Ctrl Alt B     | Collapse or expand the right sidebar     |
| Space          | Play or pause the video and the timeline |
| Alt ←          | Go to the previous survey date           |
| Alt →          | Go to the next survey date               |
| Ctrl J         | Ask AI                                   |
| F1             | Open or close the user guide             |

### Scene: 3D, map and split

| Keys         | Does                                                      |
| ------------ | --------------------------------------------------------- |
| 1            | Show the 3D view                                          |
| 2            | Show the map                                              |
| 3            | Show 3D and map side by side                              |
| H            | Whole site                                                |
| G            | Centre on project                                         |
| F            | Fly to the selection                                      |
| Shift F      | Focus the scan or restore the layout                      |
| M            | Measure on or off                                         |
| X            | Section on or off                                         |
| L            | Next component label mode                                 |
| A            | Annotation tools on or off                                |
| W            | Show or hide the video window                             |
| P            | Flight paths: all, active clip, off                       |
| D            | Drone telemetry on or off                                 |
| I            | Issue pins on or off                                      |
| T            | Open the tools                                            |
| C            | Inside the asset: view from the drone camera              |
| Esc          | Stop the current tool, close the photo beside the 3D view |
| Enter        | Finish the shape you are drawing                          |
| Backspace    | Remove the last point you drew                            |
| Ctrl Shift F | Frame rate and memory readout                             |

### Road surveys

| Keys | Does                              |
| ---- | --------------------------------- |
| P    | PCI grid on or off                |
| D    | Defect density on or off          |
| M    | Measure on the map                |
| C    | Close-up of the defect on the map |
| →    | Next defect in the list           |
| ←    | Previous defect in the list       |

### Cleaning up a point cloud

| Keys                 | Does                       |
| -------------------- | -------------------------- |
| Ctrl Z               | Undo the last cleanup step |
| Ctrl Y, Ctrl Shift Z | Redo the cleanup step      |

### Issue edits

| Keys                 | Does                     |
| -------------------- | ------------------------ |
| Ctrl Z               | Undo the last issue edit |
| Ctrl Y, Ctrl Shift Z | Redo the issue edit      |

### Issue list

| Keys  | Does                             |
| ----- | -------------------------------- |
| ↓, J  | Next issue                       |
| ↑, K  | Previous issue                   |
| Home  | First issue                      |
| End   | Last issue                       |
| Enter | Open the issue card              |
| Space | Tick the issue for a bulk change |

### Confined space finding card in Scene and Issues

| Keys | Does             |
| ---- | ---------------- |
| J    | Next finding     |
| K    | Previous finding |

### Datasets list

| Keys             | Does                                      |
| ---------------- | ----------------------------------------- |
| Shift F10, Menu  | Open the menu of the focused row          |
| F2               | Rename the focused dataset or survey date |
| Delete           | Delete the focused or marked datasets     |
| Ctrl Space       | Mark or unmark the focused dataset        |
| Shift ↑, Shift ↓ | Mark the rows above or below              |

### Photo with marks

| Keys | Does                   |
| ---- | ---------------------- |
| V    | Select tool            |
| B    | Box tool               |
| R    | Rotated box tool       |
| P    | Polygon tool           |
| O    | Point tool             |
| F    | Fit to the window      |
| +    | Zoom in                |
| -    | Zoom out               |
| M    | Mask overlay on or off |

### Full-size photo

| Keys         | Does              |
| ------------ | ----------------- |
| Esc          | Close             |
| →, Page Down | Next photo        |
| ←, Page Up   | Previous photo    |
| F, 0         | Fit to the window |
| +            | Zoom in           |
| -            | Zoom out          |
| M            | Marks on or off   |

### Other dates of a spot

| Keys | Does                        |
| ---- | --------------------------- |
| Esc  | Close                       |
| ←    | Previous date with an image |
| →    | Next date with an image     |
| ↑    | Previous image of the date  |
| ↓    | Next image of the date      |
| C    | Compare two dates           |

### Video window

| Keys                               | Does                              |
| ---------------------------------- | --------------------------------- |
| ←, →, ↑, ↓                         | Move the window                   |
| Shift ←, Shift →, Shift ↑, Shift ↓ | Move the window further           |
| +                                  | Make the window larger            |
| -                                  | Make the window smaller           |
| Home                               | Put the window back in its corner |

### Annotating video

| Keys | Does                        |
| ---- | --------------------------- |
| V    | Select tool                 |
| B    | Box tool                    |
| P    | Polygon tool                |
| K    | Add a keyframe at this time |
| I    | Mark where the event starts |
| O    | Mark where the event ends   |
| Esc  | Stop annotating the video   |

### Inside a 360 panorama

| Keys       | Does               |
| ---------- | ------------------ |
| ←, →, ↑, ↓ | Look around        |
| +, -       | Zoom in or out     |
| Esc        | Leave the panorama |

### Inspect and review

| Keys                                 | Does                                |
| ------------------------------------ | ----------------------------------- |
| J, →, ↓                              | Next detection                      |
| K, ←, ↑                              | Previous detection                  |
| Shift J, Shift →, Shift ↓, Page Down | Next photo or frame                 |
| Shift K, Shift ←, Shift ↑, Page Up   | Previous photo or frame             |
| A, Enter                             | Accept                              |
| L                                    | Link to an existing issue           |
| D, X                                 | Dismiss (not a fault)               |
| Shift R                              | Reopen                              |
| Delete                               | Delete                              |
| U                                    | Mark as uncertain                   |
| C                                    | Next class                          |
| Shift C                              | Previous class                      |
| N                                    | Write a note                        |
| 0, 1, 2, 3, 4, 5, 6, 7, 8, 9         | Set the severity                    |
| V                                    | Select tool                         |
| B                                    | Box tool                            |
| R                                    | Rotated box tool                    |
| P                                    | Polygon tool                        |
| O                                    | Point tool                          |
| M                                    | Mask on or off                      |
| Shift F                              | Fit to the window                   |
| F                                    | Fix: redraw or relabel, then accept |
| Esc                                  | Leave the review queue              |
| Ctrl Z                               | Undo                                |
| Ctrl Y, Ctrl Shift Z                 | Redo                                |

### Antennas, with a unit selected

| Keys | Does                                                  |
| ---- | ----------------------------------------------------- |
| A    | Accept the selected unit; again sets it back to Draft |
| R    | Reject the selected unit; again sets it back to Draft |

### PDF report

| Keys         | Does               |
| ------------ | ------------------ |
| Page Down, → | Next page          |
| Page Up, ←   | Previous page      |
| Home         | First page         |
| End          | Last page          |
| +            | Zoom in            |
| -            | Zoom out           |
| Ctrl F       | Find in the report |

### Command search

| Keys  | Does                        |
| ----- | --------------------------- |
| ↑, ↓  | Move through the results    |
| Enter | Run the highlighted command |
| Esc   | Close                       |

### Ask AI message box

| Keys        | Does             |
| ----------- | ---------------- |
| Enter       | Send the message |
| Shift Enter | New line         |
| Esc         | Stop the reply   |

### Dialogs and popovers

| Keys           | Does                                          |
| -------------- | --------------------------------------------- |
| Esc            | Close                                         |
| Tab, Shift Tab | Move between the controls; focus stays inside |
