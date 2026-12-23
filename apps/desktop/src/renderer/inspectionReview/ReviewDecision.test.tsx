// @vitest-environment jsdom
import { issueEditor, issueSaver } from '@aio/annotate';
import { useWorkspace, workspace } from '@aio/workspace';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  spacesIssues,
  spacesManifest,
} from '../../../../../packages/project/src/export/spaceFixtures';
import { ReviewDecision } from './ReviewDecision';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./availability', () => ({
  useInspectionAvailability: () => ({
    checking: false,
    missingPhotos: new Set<string>(),
    unavailableVideos: new Set<string>(),
    refresh: () => undefined,
  }),
}));

function ActiveCard({ readOnly = false }: { readOnly?: boolean }) {
  const issue = useWorkspace((s) => s.issues[0]);
  return issue ? <ReviewDecision issue={issue} readOnly={readOnly} /> : null;
}
let root: Root;
const current = () => workspace.getState().issues[0];
const control = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-testid="review-${id}"]`);
function choose(kind: string) {
  const select = document.querySelector<HTMLSelectElement>('[data-testid="review-kind"]');
  if (!select) throw new Error('No exception picker');
  act(() => {
    select.value = kind;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
function type(reason: string) {
  const input = document.querySelector<HTMLTextAreaElement>('[data-testid="review-reason"]');
  if (!input) throw new Error('No reason field');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
      input,
      reason,
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  vi.spyOn(issueSaver, 'schedule').mockImplementation(() => undefined);
  const issue = spacesIssues()[0];
  if (!issue) throw new Error('Expected an imported finding');
  workspace
    .getState()
    .openProject({ id: 'tanks', root: 'r', manifest: spacesManifest() }, [
      { ...issue, inspectionReview: { photos: [{ layer: 'photos-a', photo: 'snap-1' }] } },
    ]);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => {
    root.render(<ActiveCard />);
  });
});
afterEach(() => {
  act(() => {
    root.unmount();
  });
  document.body.innerHTML = '';
  workspace.getState().closeProject();
  vi.restoreAllMocks();
});

describe('inspector decisions', () => {
  it('defers a draft only with a reason and never approves it', () => {
    choose('draft');
    expect(control('verify')).toBeNull();
    type('   ');
    expect(control('defer')?.disabled).toBe(true);
    type('  Awaiting site review  ');
    act(() => control('defer')?.click());
    expect(current()).toMatchObject({
      status: 'draft',
      severity: 3,
      inspectionReview: {
        photos: [{ layer: 'photos-a', photo: 'snap-1' }],
        decisions: [{ kind: 'draft', outcome: 'deferred', reason: 'Awaiting site review' }],
      },
    });
    expect(document.body.textContent).toContain('Awaiting site review');
    act(() => {
      issueEditor.undo();
    });
    expect(current()?.inspectionReview?.decisions).toBeUndefined();
  });

  it('verifies one exception, exposes the reason read-only, then reopens it without changing the finding', () => {
    choose('video');
    type('No video was recorded');
    act(() => control('verify')?.click());
    expect(current()?.status).toBe('draft');
    expect(current()?.inspectionReview?.decisions).toMatchObject([
      { kind: 'video', outcome: 'verified', reason: 'No video was recorded' },
    ]);
    act(() => {
      root.render(<ActiveCard readOnly />);
    });
    expect(document.body.textContent).toContain('No video was recorded');
    expect(document.querySelectorAll('input, textarea, select, button')).toHaveLength(0);
    expect(control('reopen')).toBeNull();
    expect(control('reason')).toBeNull();
    act(() => {
      root.render(<ActiveCard />);
    });
    choose('video');
    act(() => control('reopen')?.click());
    expect(current()?.inspectionReview?.decisions ?? []).toEqual([]);
    expect(current()?.status).toBe('draft');
  });
});
