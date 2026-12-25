// @vitest-environment jsdom
import type { IssueClass, ProjectManifest, SeverityModel } from '@aio/schema';
import { workspace } from '@aio/workspace';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { annotateUi, beginSighting, cancelSighting } from '../runtime';
import { catalogue, photoSighting, strictModel, tankModel, videoSighting } from '../testing';
import { SightingPicker } from './SightingPicker';
import { registerClassCreator, registerSeverityCreator } from './NewClassRow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const manifest: ProjectManifest = {
  schema: 'aio.project/1',
  id: 'p',
  name: 'P',
  crs: { epsg: 32639 },
  origin: [0, 0, 0],
  captures: [],
  layers: [],
  severityModels: [tankModel, strictModel],
  classCatalogues: [catalogue],
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function render(node: ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
  return host;
}

function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
  root = null;
  host = null;
  cancelSighting();
  annotateUi.setState({ pending: null, lastClassId: null, lastSeverity: null });
  workspace.getState().closeProject();
});

describe('SightingPicker', () => {
  it.each([
    { local: true, previous: null, expected: 'Finding', grade: null },
    { local: true, previous: 'gone', expected: 'Finding', grade: null },
    { local: true, previous: 'blister', expected: 'Coating blister', grade: 'Low' },
    { local: false, previous: null, expected: 'Crack', grade: null },
  ])(
    'defaults a video mark to $expected (local: $local, previous: $previous)',
    ({ local, previous, expected, grade }) => {
      const project: ProjectManifest = {
        ...manifest,
        spaces: [{ id: 'tank', name: 'Tank', crs: { local: 'flyability' }, origin: [0, 0, 0] }],
        layers: [
          {
            kind: 'video',
            id: 'f108',
            name: 'Flight',
            visible: true,
            src: { path: 'video/flight.mp4' },
            flight: { src: { path: 'flights/flight.json' }, startUtcMs: 0 },
            lens: { model: 'ftheta', hfovDeg: 114, aspect: 16 / 9 },
            offsetMs: 0,
            ...(local ? { space: 'tank' } : {}),
          },
        ],
        classCatalogues: [
          catalogue,
          {
            id: 'inside',
            name: 'Inspection',
            assetType: 'confined-space',
            classes: [
              { id: 'found', label: 'Finding', color: '#e5484d', severityModel: strictModel.id },
            ],
          },
        ],
      };
      workspace.getState().openProject({ id: 'p', root: 'r', manifest: project }, []);
      if (previous) annotateUi.setState({ lastClassId: previous, lastSeverity: 2 });
      const el = render(<SightingPicker kinds={['video']} />);
      act(() => {
        beginSighting(videoSighting);
      });
      expect(el.querySelector('.cls[aria-pressed="true"] .cls-name')?.textContent).toBe(expected);
      expect(el.querySelector('.sev-row[aria-pressed="true"] .lab')?.textContent ?? null).toBe(
        grade,
      );
      expect(el.querySelectorAll('.cls')).toHaveLength(4);
    },
  );

  it('shows the classes and the selected scale by name, and filters the list', () => {
    workspace.getState().openProject({ id: 'p', root: 'r', manifest }, []);
    const el = render(<SightingPicker kinds={['image']} />);
    act(() => {
      beginSighting(photoSighting, { x: 40, y: 40 });
    });
    const pop = el.querySelector('[aria-label="New issue"]');
    expect(pop?.textContent).toContain('Crack');
    expect(pop?.textContent).toContain('Coating blister');
    expect(pop?.textContent).toContain('Observation');
    expect(pop?.textContent).toContain('Critical');
    const search = el.querySelector('[aria-label="Find a class"]');
    if (!(search instanceof HTMLInputElement)) throw new Error('no search');
    act(() => {
      type(search, 'pot');
    });
    const list = el.querySelector('[aria-label="Class"]');
    expect(list?.textContent).toContain('Pothole');
    expect(list?.textContent).not.toContain('Crack');
    act(() => {
      list?.querySelector('button')?.click();
    });
    const grades = el.querySelector('[aria-label="Severity"]');
    expect(grades?.textContent).toContain('Medium');
    expect(grades?.textContent).not.toContain('Critical');
  });

  it('creates a class on a generated 1 to 5 scale', async () => {
    workspace.getState().openProject({ id: 'p', root: 'r', manifest }, []);
    const created: IssueClass = {
      id: 'spalling',
      label: 'Spalling',
      color: '#7cc46b',
      severityModel: 'coating-1-to-5',
    };
    let finishScale: () => void = () => undefined;
    const onClass = vi.fn(() => Promise.resolve(created));
    const onScale = vi.fn(
      (model: SeverityModel) =>
        new Promise<SeverityModel>((resolve) => {
          finishScale = () => {
            resolve(model);
          };
        }),
    );
    const offClass = registerClassCreator(onClass);
    const offScale = registerSeverityCreator(onScale);
    try {
      const el = render(<SightingPicker kinds={['image']} />);
      act(() => {
        beginSighting(photoSighting, { x: 40, y: 40 });
      });
      const add = el.querySelector<HTMLButtonElement>('[data-testid="picker-new-class"]');
      act(() => {
        add?.click();
      });
      const radios = [...el.querySelectorAll('[role="radio"]')];
      const fresh = radios[radios.length - 1];
      if (!(fresh instanceof HTMLButtonElement)) throw new Error('no new scale');
      act(() => {
        fresh.click();
      });
      const five = [...el.querySelectorAll('button')].find((b) => b.textContent === '1 to 5');
      act(() => {
        five?.click();
      });
      expect(el.querySelector('[aria-label="Grade 5 name"]')).not.toBeNull();
      const name = el.querySelector('[aria-label="New class name"]');
      const scale = el.querySelector('[aria-label="Severity scale name"]');
      if (!(name instanceof HTMLInputElement) || !(scale instanceof HTMLInputElement)) {
        throw new Error('form fields missing');
      }
      act(() => {
        type(name, 'Spalling');
        type(scale, 'Coating 1 to 5');
      });
      const save = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Create class');
      act(() => {
        save?.click();
      });
      await act(async () => {
        finishScale();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onScale).toHaveBeenCalledTimes(1);
      const model = onScale.mock.calls[0]?.[0];
      expect(model?.name).toBe('Coating 1 to 5');
      expect(model?.levels).toHaveLength(5);
      expect(model?.uncertain?.label).toBe('Uncertain');
      expect(onClass).toHaveBeenCalledWith('Spalling', {
        color: expect.any(String) as string,
        severityModel: model?.id,
      });
    } finally {
      act(() => {
        offClass();
        offScale();
      });
    }
  });

  describe('focus after the panel closes (I-R36)', () => {
    const opener = () => {
      const b = document.createElement('button');
      b.textContent = 'Pin';
      document.body.append(b);
      b.focus();
      return b;
    };

    it('goes back to what had it when the shape was finished, on Cancel', () => {
      workspace.getState().openProject({ id: 'p', root: 'r', manifest }, []);
      const pin = opener();
      const el = render(<SightingPicker kinds={['image']} />);
      act(() => {
        beginSighting(photoSighting, { x: 40, y: 40 });
      });
      const cancel = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Cancel');
      cancel?.focus();
      expect(document.activeElement).toBe(cancel);
      act(() => {
        cancel?.click();
      });
      expect(el.querySelector('[aria-label="New issue"]')).toBeNull();
      expect(document.activeElement).toBe(pin);
      pin.remove();
    });

    it('goes back after the issue is made, from inside the panel', () => {
      workspace.getState().openProject({ id: 'p', root: 'r', manifest }, []);
      const pin = opener();
      const el = render(<SightingPicker kinds={['image']} />);
      act(() => {
        beginSighting(photoSighting, { x: 40, y: 40 });
      });
      el.querySelector<HTMLButtonElement>('[aria-label="Class"] button')?.focus();
      // made: the pending shape is gone (confirmSighting)
      act(() => {
        annotateUi.setState({ pending: null });
      });
      expect(document.activeElement).toBe(pin);
      pin.remove();
    });

    it('stays where the person put it outside the panel', () => {
      workspace.getState().openProject({ id: 'p', root: 'r', manifest }, []);
      const pin = opener();
      render(<SightingPicker kinds={['image']} />);
      act(() => {
        beginSighting(photoSighting, { x: 40, y: 40 });
      });
      const other = document.createElement('input');
      document.body.append(other);
      other.focus();
      act(() => {
        cancelSighting();
      });
      expect(document.activeElement).toBe(other);
      pin.remove();
      other.remove();
    });
  });
});
