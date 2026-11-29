import { formatQuantity } from '@aio/geo';
import type { Issue } from '@aio/schema';
import { effectiveUnits } from '@aio/survey';
import { Icon, useT } from '@aio/ui';
import { useMeasure } from '../survey/measureStore';
import { locationLine } from './locationCheck';

/**
 * The location check of an imported finding, under the card's fields; nothing for any other issue.
 * The distances read in the site's length unit (one decimal), metres until the site says otherwise.
 */
export function LocationCheckRow({ issue }: { issue: Issue }) {
  const t = useT();
  const settings = useMeasure((s) => s.settings);
  if (!issue.external) return null;
  const units = effectiveUnits(settings.units);
  const length = (m: number) => formatQuantity(m, 'distance', units, 1, settings.locale);
  const line = locationLine(issue.external, length);
  return (
    <div className="ic-loc" data-testid="fly-location-check" data-tone={line.tone}>
      {line.tone === 'warn' && <Icon name="warn" size={14} />}
      <span>
        {t(line.text, line.vars)}
        {line.note && ` ${t(line.note)}`}
      </span>
    </div>
  );
}
