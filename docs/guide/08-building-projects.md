# Building projects

Build a project from raw data: photos, video with its flight log, models, orthos, elevation models and point clouds. Heavy processing runs in the background from the pipeline pack, on this workstation.

## Create a project

1. On **Projects**, click **New project** (or **Ctrl K**, **New project**).
2. **What is the project?** Enter the **Name**, **Customer** and **Site**, and pick the type:
   - **Survey**: stockpiles, earthworks and terrain by survey date, with volumes.
   - **Construction**: a building site followed visit by visit, with drawings and designs.
   - **Vertical asset inspection** (selected at first): a stack, tower, flare or facade, with photos, video and a model, and graded defects.
   - **Confined space inspection**: inside a tank, vessel or duct, from the export of an indoor drone inspection (point clouds, findings with pictures, flight videos), with graded defects. See [Confined space inspections](48-confined-space-inspections.md).
   - **Data fusion**: a large site with many sensors, any mix of data in one scene.
   - **Road**: corridor orthomosaic, distress mapping, PCI.

   The type sets the starting point: the severity model proposed in step 4, the **Survey data** block of a survey (see [Volumes and roads](09-volumes-and-roads.md)), the road workspace of a road, and the list of what to add first in the empty project. It also decides which tool sets are part of the project (see [Tools by project type](#tools-by-project-type)). Any kind of data can be added to any project.

   Click **Next**.

3. **Where is it?** Set the origin, the point all positions are measured from:
   - **First GPS photo**: click **Pick a photo**; its GPS position, altitude and date are used.
   - **Typed coordinate**: latitude, longitude and height (`25.1000, 55.2000, 12`), or easting, northing and height.
   - **Click on the map**: click the site on the offline map.

   The **Coordinate reference system** list then selects the matching UTM zone, marked "site zone". Search by zone, country or EPSG code to pick another. Click **Next**.

4. **How are findings graded?** Pick the **Severity model**: **General inspection (1 to 3)**, **Road distress (ASTM D6433)** (preselected for roads), or the model of one of your projects. Click **Next**. Classes you saved to your class library are offered here too (see [Classes](05-annotation-and-issues.md#classes)).
5. **Create the project**: check the summary and click **Create project**. The project opens empty, names its type and lists under **Add first** which data to start with.

Projects made before the types above keep working as they are. An empty one shows what its older type says: **Inspection**, **Survey** (was Volumetric), **Road**, **Digital twin** or **Data fusion** (was Free fusion).

![The new project wizard](images/new-project.png)

## Tools by project type

Most tools are in every project: **View**, **Measure**, **Annotate**, **Point cloud**, **Terrain analysis**, **Video**, **Engineering** and **Environment**, the survey dates and their comparison, issues and reports. Some of them show only once the project holds the data they work on (a point cloud, a video, a model).

Four **tool sets** belong to one line of work, and a project has them or not:

| Tool set       | What it brings                                                                                                                                   | Part of these project types            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| **Earthworks** | **Volumes**, piles and **Survey checks**                                                                                                         | Survey, Construction, Data fusion      |
| **Road**       | The road workspace: defects, condition and chainage                                                                                              | Road, Data fusion                      |
| **Telecom**    | The **Telecom** measuring tools (**Antenna azimuth**, **Physical tilt**, **Clearance**), **Detect antennas**, **Coverage** and the antenna lists | Telecom towers, Data fusion            |
| **Thermal**    | The **Thermal** section for thermal photos                                                                                                       | Vertical asset inspection, Data fusion |

A **Confined space inspection** starts with none of the four. Its first line under **Add first** is the Flyability Inspector export of the inspection, and tools that need a map are greyed inside a space (see [Tools that are greyed in a space](48-confined-space-inspections.md#tools-that-are-greyed-in-a-space)). A project made before the types counts as what its older type stands for: Inspection as a vertical asset, Digital twin and Free fusion as Data fusion.

A tool set that is not part of a project is not shown anywhere in it: not in the **Tools** tab, not in **Ctrl K**, not in the stage tools.

**A project keeps the tools of what it already holds.** A project with piles has Earthworks, one with a road has Road, one with antennas, an RF plan or a telecom measurement has Telecom, and one with thermal photos has Thermal, whatever its type. Adding thermal photos to any project brings the **Thermal** section by itself.

**To add a tool set to a project**, open **Settings**, **Project settings**, **Tool sets**, and turn its switch on. Road tools belong to road projects, so the **Road** switch is listed only in a road project or in a project that holds a road. What each switch shows at once:

- **Earthworks**: **Volumes** in the **Tools** and **Project** tabs and in the stage tools, empty until the first pile (**Draw volume** starts one), and **Survey checks** once the project has a model or a raster.
- **Telecom**: the **Telecom** measuring tools with **Detect antennas**, and **Coverage** once the project has a point cloud or a model.
- **Thermal**: the **Thermal** section once the project has photos.
  Turning a switch off only takes those tools out of view: nothing is deleted. A switch that reads "On: this project holds ..." cannot be turned off. The choice is saved in the project, so it is the same on every computer and in a package.

## Import raw data

1. Drag files onto the window, or click **Import files** (or **Ctrl K**, **Import raw data into this project**).
2. {product} takes photos, video with its `.SRT` log, GLB or OBJ models, GeoTIFF orthos and DSMs, point clouds and drawings (see **Drawings** below).
3. Each file reports **Imported**, **Skipped**, **Queued** (a job converts it) or **Failed**.
4. **Cancel** in the import panel stops the import: files already imported stay, the rest are listed as skipped.
5. A GeoTIFF over 300 MB, over 12,000 x 12,000 pixels, or saved as a BigTIFF is **Failed** with the reason: reduce or split it in other software, then import the parts.

- A DJI video with its `.SRT` becomes a clip with its flight path, in sync with the timeline.
- A LAS or LAZ point cloud is converted in the background; **Processing** in the status row at the foot of the left sidebar shows the progress, and the island shows the job beside the date, and the cloud appears when it is done.
- A GLB or OBJ model can be placed with **Georeference a model by point pairs** (**Ctrl K**): click a point on the model (**Pick on model**), then the same point on the scene, map or photo, three times or more; **Apply and save**.

### Camera heights

When photos or a video logged only the height above the take-off point, the **Camera heights** card asks how to place the cameras:

- **Relative altitude + take-off height**: enter **Take-off height H (m)**. {product} proposes it from the model under the take-off point, or from the origin height with a warning.
- **Absolute altitude + datum offset**: enter **Offset (m)**. It is saved as the project's vertical datum.

After the import the panel says which altitude was used and with which number. One take-off height applies to the whole import: import flights that took off at different heights separately.

### 360 video from a 360 camera

{product} takes the files an Insta360 camera writes, without Insta360 Studio in between.

1. Drag the `.insv` file onto the window, or pick it with **Add data**. The camera's low resolution copy (`LRV_...lrv`) can come along: it is skipped, because the full clip is imported.
2. The two lens pictures are stitched into one 360 video for playback (at most 3840 x 1920). The import panel shows the progress; a minute of footage takes about a minute or two, and **Cancel** stops it. Other files of the same drop are saved in the project before the stitch starts; they show when the import has ended. The original stays where it is.
3. The video appears in **Datasets** under **360 walks**, in the folder of its survey date when the camera's date matches one. Click it: the **Scene** opens in **Split** with the **360 video** pane on the right.
4. Drag in the pane to look around and scroll to zoom. The bar below plays, pauses and scrubs; **Sound** turns the sound on. The keys are those of the video window: **Space** or **K**, **J**, **L**, comma and period.

- A video that is already stitched (an equirectangular MP4 exported from Insta360 Studio or another program) comes in like any other file: through **Add data**, a drop on the window or a folder import, and it becomes a walk under **360 walks**. **Ctrl K**, **Add 360 video** also takes it, and `.insv` files. A video that is not 360 and has no drone telemetry next to it is skipped, and the import panel says why. The panel says where each file went.
- Stitching uses the **ffmpeg** that comes with the processing tools (pipeline pack 0.6.0 or later), so there is nothing else to install. With an older pack or none, {product} looks for ffmpeg on this computer instead; when there is none the import says so and adds nothing: update the processing tools in **Settings**, **Processing tools**, and import again.
- An `.lrv` imported without its `.insv` plays at its own low resolution.
- A video stitched from the camera's own file plays **unstabilised**: every shake of the walk is in it, and the pane marks it **Not stabilised**. For a steady picture, export the clip from Insta360 Studio with FlowState on and bring that MP4 in with **Add 360 video**.
- A 360 video travels inside a package, and older versions of {product} open the project without showing it.

### Placing a 360 walk

A walk is placed on a drawing, on the map (when the project has a coordinate system) or in the 3D view, so you see where the camera was and which way it looked. You set where the walk started and where it ended; {product} lays the walk's whole shape, as worked out from the video, between the two.

1. Point at the walk's row under **360 walks** and press **Place walk** (the pin button). Its badge says **Needs placing** until it is placed. A placed walk shows **Edit placement** instead, which opens the same tools with the walk as saved.
2. A walk that is not processed yet has no known shape. The toolbar says why (not processed, still processing, failed or stopped) and offers **Process walk** (or **Process again**). **Place between two points anyway** places it without its shape: the walk then runs in a straight line between your two points, and the toolbar says so.
3. Choose where to place it in **Place on**: a drawing (shown beside the 3D view), the **Map** or the **3D view**. A slim toolbar sits above it. When the walk has no survey date yet, the toolbar has a **Survey date** field; Save applies it.
4. Move the pointer over the surface: a faint copy of the walk's shape follows it. Click where the walk started. Now the shape turns and scales between the start and the pointer. Click where it ended. An end closer than 5 m to the start is not taken, and the toolbar says so.
5. The walk is placed with a **Start** and an **End** handle. Drag either one: the shape follows while you drag. **Save** keeps the placement. The walk then shows on every drawing of the area (or on the map and in the 3D view), and the 360 video shows north (**N**) at its top edge.
6. For a closer fit, press **Fine-tune**: the 360 video opens beside the surface. Scrub to a moment where you know the spot, press **Pin here** and click the spot. **Align view** turns the view: click a landmark in the 360 video, then the same landmark on the surface. The **Heading** field turns it by hand (arrow keys 1 degree, Shift 10).

- **Remove placement** in the row or in the toolbar asks in place, then takes the walk off the drawing, the map and the 3D view. The walk and its video stay.
- **Cancel** with changes not saved asks "Keep these changes?" in the toolbar.
- **Remove walk** (the bin button) asks first, then moves the walk's files to the project's trash folder, where they stay seven days.

### Drone panoramas

A drone's own panorama mode writes a set of photos for each sphere. {product} groups them, stitches each sphere into one panorama and places it where the drone flew.

1. **Add data**, then **Add drone panoramas**, and choose the folder with the frames. A scan lists the spheres it found: how many frames, when and how high above the ground, and whether each is a **Wide panorama**, a **Ready-made panorama** or **Incomplete**. A sphere already in the project says **Already in** its layer.
2. The preview shows **Where the panoramas sit** on a small map. Tick the spheres to bring in, then set the **Survey date**, the **Layer name** and the **Quality**: **Standard (8K)** or **High (16K)**. Click **Import**. The frames are copied into the project first; the originals stay where they are.
3. Each panorama shows in **Datasets** under its layer with its status: **Waiting to stitch**, **Stitching** with a percentage, **Stitched** or **Stitch failed** with the reason. Several can wait at once; they stitch one after another, and you can keep working.
4. Click a stitched panorama's row, or its **Open** button, to look around inside it. **Fly to** moves the 3D view to where it was taken. A panorama that is not stitched says **Not stitched yet**; **Stitch** on its row starts it again.
5. When you drop a folder of drone frames through **Add data** or on the window, {product} offers **Import as panoramas**, **Skip these frames** or, for a set that is not panorama frames, **Import as photos anyway**.

- To remove drone panoramas, remove their layer in **Datasets**. The confirm lists what goes; any stitch still running stops first, then the panoramas, their source frames and stitched images move to the project's trash folder, where they stay seven days. Removing a single panorama from a layer comes later.
- Stitching needs the processing tools (pipeline pack 0.7.0 or later, see [Settings](12-settings.md#processing-tools)).

## Drawings

A plan, a layout or any other sheet comes in as a drawing: PDF, PNG, JPEG, WebP, SVG, TIFF or DXF. DWG is not supported: save it as DXF or PDF, or as a PNG picture.

1. In **Datasets**, click the **Add drawing** button beside **Add data** (or the **+** on the **Drawings** group, or **Ctrl K**, **Add a drawing to this project**) and pick the files. A PDF or a PNG dropped on the window, or picked through **Add data**, goes to Drawings too. A JPEG is a photo, and a GeoTIFF an ortho, unless you use **Add drawing**.
2. A PDF with several pages asks **Pages** and proposes the first one. Type the ones you want, for example `1-3, 7`. Each page becomes one drawing, and a drawing cannot be removed again yet, so bring in only the pages you need. One import takes at most 20 pages.
3. The drawings appear in the **Drawings** group. A picture or a PDF page says "not placed" and is hidden in the 3D view and on the map until you place it.

Each drawing row has a settings button. It opens the drawing's controls under the row:

- **Side by side** opens the split with the drawing on the right and the view you were in on the left. In the pane's list, drawings come first under **Drawings**, and each PDF page is its own entry. Drag to pan, scroll to zoom, double-click to fit.
- **Place on the site** puts a picture or a PDF page where it belongs. The split opens with the 3D view on the left and a strip above the drawing. Click a point on the drawing, then give the same spot on the site: click it in the **3D view**, click it on the small **Map**, or choose **Typed** and enter easting and northing (or latitude and longitude). Do this for two points or more, far apart. The strip shows how far each pair is off. **Place** saves it: the drawing shows on the site and "not placed" goes. **Place again** starts over.
- **Opacity** makes the drawing more or less see-through in the 3D view and on the map.
- **On top in 3D** draws the drawing over models and point clouds, which otherwise hide the parts of it that lie under them. Measurement lines, outlines and labels stay on top of it.

A DXF drawing is placed in the model builder, which also reads parts from it: see [Models from drawings and point clouds](18-model-builder.md).

## Processing

Heavy work runs in the background on this computer: making maps from photos, comparing survey dates, converting a point cloud, an AI inspection. It always belongs to the project it was started in.

**Processing**, in the status row at the foot of the left sidebar, shows what the open project is doing: "Processing 40%" while one thing runs, "Processing · 3 running" for several, and a warning mark with "1 needs attention" when something failed or was interrupted. With no project open it shows only while another project is still working ("Processing · 1 running elsewhere").

Click it to open the drawer:

- **Create maps from photos** turns drone photos into maps and a 3D model: see [Creating maps from photos](46-processing-photos.md).
- **Running** and **Finished** list this project's work, newest first. Each line has a tag: **Maps and models**, **Survey**, **AI analysis**, **Files** or **System**.
- **Maps from photos** lists the project's runs, with **Open run**, **Create maps again**, **Export as OPF** and **Delete work files**.
- **Running in other projects** appears only when another project is still working. Each line names its project.

Click a line to see its steps and progress. **Cancel** stops it. After a failure, a cancel or an interruption (quitting {product} while it ran), **Resume** carries on from the next step. **Open output** and **Log file** show what it wrote. **Settings used** and **Log** are folded away until you open them. **Back** returns to the list.

Everything else starts where the work is: compare dates and survey tools on the **Scene**, imports from **Import files**, the AI inspection from **Inspect**, a road survey from its setup panel.

Processing writes into the open project, always with a backup, and never drops your own issues.

The list is kept on this computer for the project's folder. A project that was moved, or opened on another computer, starts with an empty list; its maps, runs and reports are all still there.

The processing tools themselves are installed and updated in **Settings**, **Processing tools**: see [Processing tools](12-settings.md#processing-tools).

## Review detections

AI suggestions are boxes or outlines on photos and video frames, from a model or cloud AI. Every pass is a file in `detections` in the project folder. They are reviewed in **Inspect**: **To review** lists the photos with suggestions waiting, and the review queue goes through them one by one. Nothing counts until you accept it. See [Review the AI's suggestions](05-annotation-and-issues.md#review-the-ais-suggestions).

On an inspection project, **Turn detections into issues** in **Inspect** places the accepted findings on the model and groups them into issues. It asks only for the inspection's own options, then runs for the open project; the **Processing** drawer opens on it. **Turn detections into issues** never makes a second issue for the same box.

## Detect with AI

The **Ask AI** button in **Inspect** replaces the old **Detect with AI** dialog. Pick **This photo**, **Selected** or **All**, and it starts. A cloud run asks first ("Send 12 photos to Anthropic, about $0.40?") and shows the exact images on request; a local run starts at once. See [Ask AI](05-annotation-and-issues.md#ask-ai).

When none of the project's classes fits, the model may suggest a new one. The picker offers **Add "name" as a class**; nothing is created until you click it. The assistant can suggest a class too; it asks for your approval first.

To find defects with a model on this computer, with nothing sent and no cost, see [Local detection with ONNX models](19-local-detection.md).

## Calibrate video

When the video does not sit on the model, calibrate it: **Ctrl K**, **Calibrate video: time offset and field of view**.

- **Time offset**: scrub to a visible event (a turn, a vehicle, the take-off) and nudge until the frame and the model move together.
- **Field of view**: widen or narrow the model view until edges line up.
- **Orientation** (**Pitch**, **Yaw**, **Roll**) and **Position** (**East**, **North**, **Up**, metres) offsets, each with a live preview.
- **Point pairs**: click a sharp feature in the frame, then the same feature on the model (or type its coordinate), **Add pair**. Three to six pairs across the frame, then pick **Values to fit** and click **Fit**. **Before fit**, **Error now** and **Held out** show how well it fits.
- **Refine automatically** lines the frame up with the model by their edges. On busy plants it may say the edges do not agree: use point pairs.

Click **Save calibration**. Tick "Use this orientation and position for all ... clips of this flight" to apply it to the whole flight. **Reset** goes back to the saved values.
