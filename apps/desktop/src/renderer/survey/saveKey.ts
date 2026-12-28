/**
 * Ctrl+S (Cmd+S): save the measurements from any screen, while typing in a field too. The key is
 * always taken, so nothing else acts on it; it writes only when something waits for Save, and
 * never behind an open modal dialog, which has its own Save. A refused save says so in a toast:
 * the status line under Measure may not be on screen.
 */
import { isAnnotateReadOnly } from '@aio/annotate';
import { t, toast } from '@aio/ui';
import { isDirty, measureStore, saveMeasurements } from './measureStore';

const TOAST = 'measurements-save-key';

export function onSaveKey(e: KeyboardEvent): void {
  e.preventDefault();
  if (e.repeat || document.querySelector('[aria-modal="true"]')) return;
  const s = measureStore.getState();
  if (!s.projectId || s.status !== 'ready' || s.saving) return;
  if (s.readOnly || isAnnotateReadOnly()) return;
  if (!isDirty(s) && !s.resultsUnwritten) return;
  const projectId = s.projectId;
  void saveMeasurements().then((ok) => {
    const now = measureStore.getState();
    if (!ok && now.projectId === projectId)
      toast(now.message ?? t('report.saveFirst'), { id: TOAST, tone: 'error' });
  });
}
