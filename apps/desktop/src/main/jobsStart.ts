import { PACKAGE_EXTENSION, type IpcRequest, type IpcResponse } from '@aio/schema';
import { depthBandRefusal, groundGate, liftRefusal } from './addons/gates';
import type { installedAddon, readGroundAddon } from './addons/install';
import { detectPackRefusal } from './analytics/detectPack';
import type { detectLane } from './analytics/gate';
import { drawingJobRefusal, flyabilityPackRefusal } from './builder';
import { evidenceJobPackRefusal } from './evidencePack';
import { INSPECTOR_QUEUED, type InspectorLane } from './inspectorLane';
import { VIDEOS, videoStartAnswer, type inspectorVideoLane } from './inspectorVideos';
import type { JobRunner, JobStore } from './jobs';
import { laneSphere, PANO_QUEUED, panoPackRefusal, type StitchLane } from './panos';
import { photoBusyRefusal, type guardOdmHandle } from './photogrammetry';
import { cleanLayerInSpace, cleanPackRefusal } from './pointcloudCleanup';
import { rfPackRefusal } from './rfPack';
import { antennaPackRefusal, readAntennaDeletions, readAntennaInventory } from './telecomPack';
import { thermalPackRefusal } from './thermalPack';
import { walkPackRefusal } from './walks';
import { walkTrackPackRefusal } from './walkTrackPack';

interface JobsStartDeps {
  jobs: Pick<JobRunner, 'get' | 'start'>;
  jobStore: Pick<JobStore, 'all'>;
  odmGuard: Pick<ReturnType<typeof guardOdmHandle>, 'busy'>;
  detectQueue: Pick<ReturnType<typeof detectLane>, 'start' | 'gpuBusy' | 'photoStarting'>;
  inspectorQueue: Pick<InspectorLane, 'start'>;
  videoQueue: Pick<ReturnType<typeof inspectorVideoLane>, 'start'>;
  panoLane: Pick<StitchLane, 'start'>;
  dataRoot: () => string;
  installedPackVersion: () => Promise<string | null>;
  readGroundAddon: typeof readGroundAddon;
  installedAddon: typeof installedAddon;
}

/** Gate new jobs and resumes, then dispatch them to the runner or their dedicated queue. */
export function createJobsStart({
  jobs,
  jobStore,
  odmGuard,
  detectQueue,
  inspectorQueue,
  videoQueue,
  panoLane,
  dataRoot: getDataRoot,
  installedPackVersion,
  readGroundAddon,
  installedAddon,
}: JobsStartDeps) {
  return async (req: IpcRequest<'jobs:start'>): Promise<IpcResponse<'jobs:start'>> => {
    // A package is read-only: pipelines write into a project folder only.
    if ('project' in req && req.project.toLowerCase().endsWith(PACKAGE_EXTENSION))
      return {
        ok: false,
        error: 'Pipelines run on a project folder. A .aio package is read-only.',
      };
    // a DXF must not be filed over a picture drawing of the same name
    const refused = await drawingJobRefusal(req);
    if (refused) return { ok: false, error: refused };
    // one photo processing job at a time on this computer, and none while ODM is installed
    const pipeline = 'pipeline' in req ? req.pipeline : jobs.get(req.resume)?.pipeline;
    if (pipeline) {
      const others = jobStore.all().filter((j) => !('resume' in req) || j.id !== req.resume);
      // and none while a detector run holds the graphics card (a waiting one holds nothing)
      const busy =
        photoBusyRefusal(pipeline, others) ??
        detectQueue.gpuBusy(pipeline) ??
        odmGuard.busy(pipeline);
      if (busy) return { ok: false, error: busy };
      // a model kept warm after a local ask never sits beside a GPU photo job
      detectQueue.photoStarting(pipeline);
    }
    // Check feature minimums for new jobs and the resolved pipeline of resumed jobs alike.
    // An old installed pack gets the update path before the runner can launch it.
    if (
      pipeline === 'walk.process' ||
      pipeline === 'pano.stitch' ||
      pipeline === 'model.evidence' ||
      pipeline === 'pointcloud.clean' ||
      pipeline === 'telecom.antennas' ||
      pipeline === 'telecom.flag' ||
      pipeline === 'rf.coverage' ||
      pipeline === 'thermal.decode' ||
      pipeline === 'flyability.import' ||
      pipeline === 'thermal.hotspots' ||
      pipeline === 'detect.vlm' ||
      pipeline === 'walk.track'
    ) {
      const version = await installedPackVersion();
      const tooOld =
        walkPackRefusal(pipeline, version) ??
        panoPackRefusal(pipeline, version) ??
        (await evidenceJobPackRefusal(
          pipeline,
          version,
          'resume' in req ? jobs.get(req.resume) : undefined,
        )) ??
        antennaPackRefusal(
          pipeline,
          version,
          await readAntennaInventory(
            pipeline,
            'project' in req ? req.project : jobs.get(req.resume)?.project,
          ),
          await readAntennaDeletions(
            pipeline,
            'project' in req ? req.project : jobs.get(req.resume)?.project,
          ),
        ) ??
        rfPackRefusal(pipeline, version) ??
        thermalPackRefusal(pipeline, version) ??
        cleanPackRefusal(
          pipeline,
          version,
          // a cloud in a space: an older pack would file the cleaned copy outside the spaces
          await cleanLayerInSpace(
            pipeline,
            'project' in req ? req.project : jobs.get(req.resume)?.project,
            'params' in req ? req.params : jobs.get(req.resume)?.params,
          ),
        ) ??
        flyabilityPackRefusal(pipeline, version) ??
        walkTrackPackRefusal(pipeline, version) ??
        detectPackRefusal(
          pipeline,
          version,
          'params' in req ? req.params : jobs.get(req.resume)?.params,
        );
      if (tooOld) return { ok: false, error: tooOld };
    }
    // Add-on features, only with the add-on installed: a noise run marks ground with the Ground
    // classifier add-on's settings (any `ground` the window sent is replaced; addons/gates.ts),
    // and lifting photo masks onto a cloud takes the Segmentation add-on. A recipe with regions
    // from Classify on point cloud (a depth band) is saved or exported only by a pack that reads it.
    if (
      pipeline === 'pointcloud.clean' ||
      pipeline === 'survey.export' ||
      pipeline === 'segment.lift'
    ) {
      const dataRoot = getDataRoot();
      const packVersion = await installedPackVersion();
      const params = 'pipeline' in req ? req.params : (jobs.get(req.resume)?.params ?? {});
      const banded = depthBandRefusal(pipeline, params, packVersion);
      if (banded) return { ok: false, error: banded };
      if ('pipeline' in req) {
        const g = await groundGate(req.pipeline, req.params, {
          packVersion,
          addon: () => readGroundAddon(dataRoot),
        });
        if (!g.ok) return { ok: false, error: g.error };
        req.params = g.params;
      }
      const lift = await liftRefusal(pipeline, {
        packVersion,
        segmenter: async () => (await installedAddon(dataRoot, 'segmenter'))?.manifest ?? null,
      });
      if (lift) return { ok: false, error: lift };
    }
    // a detector run: the Analytics pack, the graphics card and the model server first, and it
    // waits while the card is taken (detect.preset.queued, as PANO_QUEUED)
    if (pipeline === 'detect.vlm') return detectQueue.start(req);
    // an Inspector import (new or resumed) waits for the one running, as the chambers of a drop
    if (pipeline === 'flyability.import') {
      const r = await inspectorQueue.start(req);
      return 'queued' in r ? { ok: false, error: INSPECTOR_QUEUED } : r;
    }
    // a copy job of flight videos (new or resumed) goes through its lane: one at a time, and
    // never a second one on a space whose copies are made or wait (review C1)
    if (pipeline === VIDEOS) return videoStartAnswer(await videoQueue.start(req));
    // a drone panorama stitch waits for the one running (one at a time on this computer)
    const sphere = laneSphere(req, (id) => jobs.get(id));
    if (sphere) {
      const r = await panoLane.start(req, sphere);
      return 'queued' in r ? { ok: false, error: PANO_QUEUED } : r;
    }
    return jobs.start(req);
  };
}
