"""The pipelines this pack offers. Heavy libraries load inside the steps, so listing is fast."""

from __future__ import annotations

from .aik.pipelines import AikCameras, AikProject, AikRecords
from .bentley.importer import BentleyImport
from .change.cloud import ChangeCloud
from .change.frames import ChangeFrames
from .change.lineup import ChangeLineUp
from .change.mesh import ChangeMesh
from .change.raster import ChangeRaster
from .change.surface import ChangeSurface
from .design.importer import DesignImport
from .detect.pipeline import DetectVlm
from .drawing.pipeline import DrawingImport
from .engineer.pipeline import ModelEvidence
from .flyability.pipeline import FlyabilityImport
from .flyability.video import FlyabilityVideos
from .geodesy.calibration import GeoCalibration
from .haul.analyse import HaulAnalyse
from .hydro.flood import HydroFlood
from .hydro.flow import HydroFlow
from .hydro.rainfall import HydroRainfall
from .inspection.pipeline import InspectionRun
from .inspection.walkjob import WalkTrack
from .modelfit.fit import ModelFitCloud
from .opf.exporter import OpfExport
from .opf.importer import OpfImport
from .packs.imagery import ImageryPack
from .packs.terrain import TerrainPack
from .pano.pipeline import PanoStitch
from .photo.align import PhotoAlign
from .photo.georef import PhotoGeoref
from .photo.products import PhotoProducts
from .pointcloud import PointcloudToCopc
from .pointcloud_cleanup.pipeline import PointcloudClean
from .rf.pipeline import RfCoverage
from .road.pipeline import RoadBuild
from .runtime import Pipeline
from .segment.lift import SegmentLift
from .selftest import SelfTest
from .survey.cleanup import SurveyCleanup
from .survey.compare import SurveyCompare
from .survey.export import SurveyExport
from .survey.overlay import SurveyOverlay
from .survey.prepare import SurveyPrepare
from .survey.qa import SurveyQa
from .survey.section import SurveySection
from .telecom.flag_pipeline import TelecomFlag
from .telecom.pipeline import TelecomAntennas
from .thermal.hotspots_pipeline import ThermalHotspots
from .thermal.pipeline import ThermalDecode
from .tiles.cloud import TilesCloud
from .tiles.mesh import TilesMesh
from .volumetric.build import VolumetricBuild
from .volumetric.pipeline import VolumetricProcess
from .walk.pipeline import WalkProcess


def all_pipelines() -> dict[str, Pipeline]:
    items: list[Pipeline] = [
        AikCameras(),
        AikProject(),
        AikRecords(),
        InspectionRun(),
        VolumetricProcess(),
        VolumetricBuild(),
        PointcloudToCopc(),
        RoadBuild(),
        SelfTest(),
        # M8 (pipeline pack 0.3.0); each stream fills its own module
        ChangeRaster(),
        ChangeSurface(),
        ChangeCloud(),
        ChangeMesh(),
        ChangeFrames(),
        ChangeLineUp(),
        DrawingImport(),
        ModelFitCloud(),
        # M10 (pipeline pack 0.4.0); each stream fills its own module
        PhotoAlign(),
        PhotoGeoref(),
        PhotoProducts(),
        OpfImport(),
        OpfExport(),
        BentleyImport(),
        # Flyability Inspector export (pipeline pack 0.31.0)
        FlyabilityImport(),
        FlyabilityVideos(),
        TilesMesh(),
        TilesCloud(),
        ImageryPack(),
        TerrainPack(),
        # M11 (pipeline pack 0.5.0); each stream fills its own module
        SurveyPrepare(),
        SurveyCompare(),
        SurveyOverlay(),
        SurveySection(),
        SurveyExport(),
        SurveyQa(),
        SurveyCleanup(),
        DesignImport(),
        GeoCalibration(),
        HydroFlood(),
        HydroFlow(),
        HydroRainfall(),
        HaulAnalyse(),
        # Walks 360 (pipeline pack 0.6.0)
        WalkProcess(),
        # Drone panoramas (pipeline pack 0.7.0)
        PanoStitch(),
        # Engineering model (pipeline pack 0.11.0)
        ModelEvidence(),
        # Point cloud cleanup (pipeline pack POINTCLOUD_CLEAN_MIN_PACK)
        PointcloudClean(),
        # Photo masks onto a point cloud (pipeline pack SEGMENT_LIFT_MIN_PACK, Segmentation add-on)
        SegmentLift(),
        # Telecom (pipeline pack 0.14.0)
        TelecomAntennas(),
        # Antenna flagging (pipeline pack TELECOM_FLAG_MIN_PACK)
        TelecomFlag(),
        # RF coverage prediction (pipeline pack RF_COVERAGE_MIN_PACK)
        RfCoverage(),
        # Thermal analysis (pipeline pack THERMAL_MIN_PACK)
        ThermalDecode(),
        # Thermal hot spots (pipeline pack THERMAL_HOTSPOTS_MIN_PACK)
        ThermalHotspots(),
        # Local vision-model detectors (Analytics pack)
        DetectVlm(),
        # Walk detections tracked and placed (pipeline pack 0.35.0)
        WalkTrack(),
    ]
    return {p.name: p for p in items}
