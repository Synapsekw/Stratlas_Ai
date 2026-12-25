import type { Issue } from '@aio/schema';
import { useT } from '@aio/ui';
import { useLayoutEffect, useRef, type RefObject } from 'react';

const destinations = {
  review: '.ic-id',
  photos: '.ic-ev',
  measure: '[data-finding-measure]',
  location: '.ic-locator, .ic-kv',
  edit: '.ic-edit',
};
type Destination = keyof typeof destinations;

function locate(body: HTMLElement, section: Destination, focus: boolean): Destination {
  const target = body.querySelector<HTMLElement>(destinations[section]);
  if (!target || section === 'review') {
    body.scrollTo({ top: 0 });
    if (focus) body.focus({ preventScroll: true });
    return 'review';
  }
  const offset = target.getBoundingClientRect().top - body.getBoundingClientRect().top;
  body.scrollTo({ top: body.scrollTop + offset - 8 });
  if (focus) {
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
  return section;
}

/** One continuous card. Follow an explicit jump across findings in this room, without
 * moving keyboard focus away from the register or Previous/Next when stepping. */
export function FindingJumps({
  body,
  issue,
  edit,
  setEdit,
  readOnly,
}: {
  body: RefObject<HTMLDivElement | null>;
  issue: Issue;
  edit: boolean;
  setEdit: (active: boolean) => void;
  readOnly: boolean;
}) {
  const t = useT();
  const last = useRef<Destination>('review');
  const opening = useRef(false);
  const previous = useRef<string | null>(null);
  useLayoutEffect(() => {
    const panel = body.current;
    const changed = previous.current !== issue.id;
    previous.current = issue.id;
    if (last.current === 'edit' && !edit) last.current = 'review';
    if (!panel || (!changed && !opening.current)) return;
    // Stepping replaces keyed photo and measurement sections. Move orphaned
    // focus to their counterpart before shell recovery scrolls to the first field.
    const lost = changed && last.current !== 'review' && document.activeElement === document.body;
    last.current = locate(panel, last.current, opening.current || lost);
    opening.current = false;
  }, [body, issue.id, edit]);

  function jump(section: Destination) {
    if (!body.current) return;
    if ((section === 'edit') !== edit) {
      last.current = section;
      opening.current = true;
      setEdit(section === 'edit');
      return;
    }
    last.current = locate(body.current, section, true);
  }
  const link = (key: Destination) => (
    <button
      type="button"
      className="btn sm ghost"
      data-testid={`finding-jump-${key}`}
      onClick={() => {
        jump(key);
      }}
    >
      {t(`card.jump.${key}`)}
    </button>
  );
  return (
    <nav className="ic-jumps" aria-label={t('card.jumpLabel')} data-testid="finding-jumps">
      {link('review')}
      {(!!issue.external || issue.sightings.some((s) => s.on === 'image' || s.on === 'video')) &&
        link('photos')}
      {(!readOnly || issue.inspectionReview?.measurementId) && link('measure')}
      {link('location')}
      {!readOnly && link('edit')}
    </nav>
  );
}
