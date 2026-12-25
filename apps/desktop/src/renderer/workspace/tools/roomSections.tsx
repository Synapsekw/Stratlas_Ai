import { DEFAULT_SECTION, type EngineStage, type SectionState } from '@aio/engine';
import { Icon, Tip, useT } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useEffect } from 'react';
import { useActiveSpace } from '../../spaces/activeSpace';
import { resetSection } from './measure';

interface RoomSections {
  projectId: string | null;
  openSeq: number;
  space: string;
  saved: Map<string, SectionState>;
}

// The engine can be parked while another screen is open. Keep the cuts only for its lifetime.
const rooms = new WeakMap<EngineStage, RoomSections>();

/** Store the leaving room's actual plane, including changes made by shortcuts or Home. */
export function useRoomSections(stage: EngineStage | null) {
  const projectId = useWorkspace((s) => s.project?.id ?? null);
  const openSeq = useWorkspace((s) => s.openSeq);
  const { spaceId } = useActiveSpace();
  // Restore after useEngineStage subscribes, including the first render of a resumed stage.
  useEffect(() => {
    if (!stage) return;
    const previous = rooms.get(stage);
    if (previous?.projectId !== projectId || previous.openSeq !== openSeq) {
      rooms.set(stage, { projectId, openSeq, space: spaceId, saved: new Map() });
      if (previous) resetSection(stage);
      return;
    }
    if (previous.space === spaceId) return;
    previous.saved.set(previous.space, { ...stage.section });
    previous.space = spaceId;
    stage.setSection(previous.saved.get(spaceId) ?? DEFAULT_SECTION);
  }, [stage, projectId, openSeq, spaceId]);
}

export function ActiveSection({ stage, cut }: { stage: EngineStage; cut: boolean }) {
  const t = useT();
  return (
    <div className="stage-status">
      {cut && (
        <span className="ss-chip ss-cut">
          <Icon name="section" size={14} />
          <button
            type="button"
            className="btn sm ghost"
            data-testid="clear-section"
            onClick={() => {
              resetSection(stage);
            }}
          >
            {t('stage.section.clear')}
          </button>
        </span>
      )}
      {stage.inspection && (
        <span className="ss-chip ss-cut">
          <Tip content={t('stage.section.overviewTip')}>
            <button
              type="button"
              className="btn sm ghost"
              data-testid="inspection-overview"
              onClick={() => {
                workspace.getState().flyTo({ kind: 'home' });
              }}
            >
              {t('stage.section.overview')}
            </button>
          </Tip>
        </span>
      )}
    </div>
  );
}
