// @vitest-environment jsdom
import { defaultSurveySettings, type Issue } from '@aio/schema';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { measureStore } from '../survey/measureStore';
import { LocationCheckRow } from './LocationCheckRow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = '2026-10-01T00:00:00.000Z';
const base = {
  id: 'i1',
  code: 'F01',
  classId: 'crack',
  severityModelId: 'tank',
  severity: 2,
  status: 'draft',
  title: 'Crack',
  note: '',
  author: 'import',
  createdAt: NOW,
  updatedAt: NOW,
  source: 'import',
  sightings: [],
} as unknown as Issue;

let root: Root | undefined;
let host: HTMLElement;
const show = (issue: Issue) => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<LocationCheckRow issue={issue} />);
  });
};
const row = () => document.querySelector<HTMLElement>('[data-testid="fly-location-check"]');

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host.remove();
});

const ext = {
  source: 'flyability' as const,
  poi: 'p',
  snapshots: ['s'],
  wallDistanceM: 3.14,
  hitDistanceM: 3.2,
  locationCheck: 'agrees' as const,
};

describe('LocationCheckRow', () => {
  it('no row for an issue that was not imported', () => {
    show(base);
    expect(row()).toBeNull();
  });

  it('states the two distances with their unit', () => {
    show({ ...base, external: ext });
    expect(row()?.textContent).toBe('Wall distance 3.1 m, point cloud 3.2 m away');
    expect(row()?.dataset.tone).toBe('plain');
  });

  it('states the distances in the length unit of the site settings', () => {
    const before = measureStore.getState().settings;
    const settings = defaultSurveySettings();
    measureStore.setState({
      settings: { ...settings, units: { ...settings.units, distance: 'ft' } },
    });
    try {
      show({ ...base, external: ext });
      expect(row()?.textContent).toBe('Wall distance 10.3 ft, point cloud 10.5 ft away');
    } finally {
      measureStore.setState({ settings: before });
    }
  });

  it('says why two distances differ, without a warning, when the reading is shorter', () => {
    show({
      ...base,
      external: { ...ext, locationCheck: 'unchecked', wallDistanceM: 1.5, hitDistanceM: 4.8 },
    });
    expect(row()?.dataset.tone).toBe('plain');
    expect(row()?.textContent).toContain('Wall distance 1.5 m, point cloud 4.8 m away');
    expect(row()?.textContent).toContain('The two distances differ.');
    expect(row()?.textContent).not.toContain('does not match');
  });

  it('warns, with the distances, when the location disagrees', () => {
    show({ ...base, external: { ...ext, locationCheck: 'disagrees', hitDistanceM: 0.6 } });
    expect(row()?.dataset.tone).toBe('warn');
    expect(row()?.textContent).toContain('Wall distance 3.1 m, point cloud 0.6 m away');
    expect(row()?.textContent).toContain('does not match the point cloud');
  });
});
