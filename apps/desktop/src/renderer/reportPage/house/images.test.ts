import { houseReportModel, resolveReportBranding } from '@aio/project/export';
import { DEFAULT_SPACE_ID } from '@aio/schema';
import { describe, expect, it } from 'vitest';
import {
  confirmedSpaceIssues,
  spacesManifest,
} from '../../../../../../packages/project/src/export/spaceFixtures';
import { renderReportScenes } from './images';

const report = () =>
  houseReportModel({
    manifest: spacesManifest(),
    issues: confirmedSpaceIssues(),
    branding: resolveReportBranding(undefined, 'Quadrion AI'),
  });

describe('3D scenes for the project report', () => {
  it('renders each room once for coverage and detail, then frees it before loading the next', async () => {
    const h = report();
    h.sections = ['site', 'issues'];
    h.issuePages = h.base.rows;
    const events: string[] = [];
    await renderReportScenes(
      h,
      (space) => {
        events.push('load ' + space);
        return Promise.resolve({ dispose: () => events.push('free ' + space) });
      },
      ({ rows, room, site }) => {
        events.push(
          [site ? 'site' : '', room ? 'room' : '', ...rows.map((r) => r.code)]
            .filter(Boolean)
            .join(' '),
        );
        return Promise.resolve();
      },
    );
    expect(events).toEqual([
      'load ' + DEFAULT_SPACE_ID,
      'site',
      'free ' + DEFAULT_SPACE_ID,
      'load tank-a',
      'room F01 F03',
      'free tank-a',
      'load tank-b',
      'room F02',
      'free tank-b',
    ]);
    expect(h.issuePages.map((r) => r.code)).toEqual(['F01', 'F02', 'F03']);
  });

  it('loads only the requested rooms and frees the last scene on failure', async () => {
    const h = report();
    h.sections = ['issues'];
    h.issuePages = h.base.rows.filter((r) => r.code === 'F03');
    const released: string[] = [];
    await expect(
      renderReportScenes(
        h,
        (space) =>
          Promise.resolve({
            dispose: () => released.push(space),
          }),
        () => Promise.reject(new Error('interrupted')),
      ),
    ).rejects.toThrow('interrupted');
    expect(released).toEqual(['tank-a']);
  });
});
