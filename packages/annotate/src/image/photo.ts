import type { Issue } from '@aio/schema';

export { geomOutline, type Point } from './geometry';

/** Keep the neutral severity badge, but separate the outline from concrete and steel. */
export function photoMarkColor(severity: Issue['severity'], color: string): string {
  return severity === 'uncertain' ? '#00efff' : color;
}
