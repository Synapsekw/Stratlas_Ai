import { Button, t, useT } from '@aio/ui';
import { useState } from 'react';

const tasks = ['distance', 'area', 'clearance', 'surface-offset'] as const;
export type InspectionTask = (typeof tasks)[number];
export const taskName = (tool: InspectionTask) => t(`measureBench.inspection.${tool}`);
export const taskHint = (tool: InspectionTask) => t(`measureBench.hint.${tool}`);

interface Props {
  onStart: (tool: InspectionTask) => void;
  /** Provided in an issue card, where finishing saves and links the measurement. */
  linked?: boolean;
  disabled?: boolean;
}

/** The same inspection tasks are available with or without a selected finding. */
export function InspectionTasks({ onStart, linked, disabled }: Props) {
  const t = useT();
  const [tool, setTool] = useState<InspectionTask>('distance');
  return (
    <div className="meb-inspection">
      <label>
        <span>{t('measureBench.scanTask')}</span>
        <select
          className="ann-select"
          data-testid="inspection-measure-tool"
          value={tool}
          onChange={(e) => {
            setTool(e.currentTarget.value as InspectionTask);
          }}
        >
          {tasks.map((v) => (
            <option value={v} key={v}>
              {taskName(v)}
            </option>
          ))}
        </select>
      </label>
      <span className="meb-faint">{taskHint(tool)}</span>
      {disabled && <span className="meb-faint">{t('measureBench.saveFirst')}</span>}
      <Button
        icon="ruler"
        data-testid="inspection-start-measurement"
        disabled={disabled ?? false}
        onClick={() => {
          onStart(tool);
        }}
      >
        {t(
          linked === undefined
            ? 'measureBench.beginScan'
            : linked
              ? 'measureBench.replaceLink'
              : 'measureBench.linkScan',
        )}
      </Button>
    </div>
  );
}
