// The volumetric report editor's state (spec section 6): reads the saved edits
// (`report:readText`), asks main for the model once per compared date and data fingerprint
// (`report:volumetricModel`), resolves the texts against the generated defaults, and saves every
// edit after a short pause and on leaving the editor (`report:writeText`). A package is read only:
// it shows its saved edits and never writes.
import type { VolumetricModel, VolumetricT } from '@aio/project/export';
import type { ReportPageId, ReportTextFile, VolumetricTextId } from '@aio/schema';
import { t } from '@aio/ui';
import { useWorkspace, workspace } from '@aio/workspace';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { authorName } from '../../author';
import {
  CHANGED_ON_DISK_PHRASE,
  diskChanged,
  reportIfChangedOnDisk,
  useDiskChanged,
} from '../../diskChanged';
import { bridge } from '../../shell';
import { hasPersonEdits } from '../../exports/savedMeasurements';
import { isDirty, measureStore, saveMeasurements, useMeasure } from '../../survey/measureStore';
import {
  materialsSaveGeneration,
  materialsSaveProblem,
  subscribeMaterialsSave,
} from '../../survey/volumes/materialsSave';
import { savedVolumetricModel } from './savedModel';
import {
  editPileNote,
  editText,
  generatedTexts,
  pagesOf,
  pileNotesOf,
  previewModel,
  recordGenerated,
  resetText,
  resolveTexts,
  SAVE_DELAY_MS,
  setCompareWith as withCompareWith,
  setPage as withPage,
  TEXT_IDS,
  type ResolvedTexts,
  type Texts,
} from './editorModel';
import { registerVolumetricSave } from './textOutputs';
import { createReportTextSave, type ReportTextSave } from './textSave';

export interface VolumetricOptions {
  projectId: string | null;
  /** A fingerprint of the figures and pictures; a new one fetches the model again. */
  dataKey: string;
  /** The project's customer (`manifest.customer`), the Prepared for default. */
  customer: string | null | undefined;
  /** Settings, Report branding, company name: the Prepared by default. */
  companyName: string | null | undefined;
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** The measurements have to be saved before the preview can go on. */
export interface SaveFirst {
  /** A person's unsaved edits, or figures the app worked out and could not save itself. */
  reason: 'edits' | 'figures';
  saving: boolean;
  /** Why the last Save and continue failed, else null. */
  error: string | null;
  /** Save the measurements; the preview then goes on by itself. */
  run: () => void;
}

export interface VolumetricEditor {
  /** The saved edits and the model are both in. */
  ready: boolean;
  /** Why the edits or the model could not be read, else null. */
  error: string | null;
  /** Set while the preview waits for a person to save the measurements. */
  saveFirst: SaveFirst | null;
  readOnly: boolean;
  /** The file as edited (null until anything is saved). */
  file: ReportTextFile | null;
  /** The model from main, and the model with the edits on it, for the preview and export. */
  model: VolumetricModel | null;
  preview: VolumetricModel | null;
  /**
   * What the fields are written against: the model, or while it is read again for new saved data
   * the one it replaces, so a finished job never takes a field away from someone typing. Never
   * for the preview or an export.
   */
  fieldsModel: VolumetricModel | null;
  texts: ResolvedTexts;
  /** The texts generated from the figures (what Reset to generated restores). */
  generated: Texts;
  pileNotes: Record<string, string>;
  pages: Record<ReportPageId, boolean>;
  compareWith: string | null;
  saveState: SaveState;
  saveError: string | null;
  setText: (id: VolumetricTextId, text: string) => void;
  reset: (id: VolumetricTextId) => void;
  setPileNote: (pileId: string, text: string) => void;
  /** Turning off the last page that is on does nothing. */
  setPage: (id: ReportPageId, on: boolean) => void;
  setCompareWith: (captureId: string | null) => void;
  /** Write a pending edit now (before an export). */
  flush: () => Promise<void>;
}

const NO_TEXT = Object.fromEntries(TEXT_IDS.map((id) => [id, ''])) as Texts;
const words = t as VolumetricT;

/** The models read for one saved-data snapshot, by compared date, and the last failed read. */
interface ModelState {
  source: object;
  models: Record<string, VolumetricModel>;
  failed: { key: string; error: string } | null;
}

interface TextSession {
  projectId: string;
  generated: Texts | null;
  save: ReportTextSave;
  baseline: string;
  conflict: string | null;
}

// Failed writes survive closing the editor during this application session. Clean sessions leave
// the cache, so reopening ordinarily reads disk. A draft is never recovered into another project.
const pendingTexts = new Map<string, TextSession>();
// A delayed refusal belongs to the project that issued the write. The reload prompt acts on
// whichever project is open, so defer the warning until the failed draft is reopened there.
function reportTextConflict(projectId: string, error: string | null): void {
  if (error && workspace.getState().project?.id === projectId) reportIfChangedOnDisk(error);
}

function textSession(
  projectId: string,
  initial: ReportTextFile | null,
  kept?: TextSession,
): TextSession {
  if (kept?.save.snapshot.pending) {
    if (kept.baseline !== JSON.stringify(initial))
      kept.conflict = `Report text ${CHANGED_ON_DISK_PHRASE}`;
    return kept;
  }
  const session: TextSession = {
    projectId,
    generated: null,
    baseline: JSON.stringify(initial),
    conflict: null,
    save: createReportTextSave(initial, {
      prepare: (file) => (session.generated ? recordGenerated(file, session.generated) : file),
      write: async (file) => {
        if (session.conflict !== null) return session.conflict;
        const r = await bridge.call('report:writeText', { projectId, report: 'volumetric', file });
        const error = !r.ok
          ? r.error
          : r.value.ok
            ? null
            : (r.value.error ?? 'The report edits were not saved.');
        if (error === null) session.baseline = JSON.stringify(file);
        return error;
      },
    }),
  };
  registerVolumetricSave(projectId, session.save);
  session.save.subscribe((value) => {
    // Closing the editor detaches its React listener while the last write may still fail.
    reportTextConflict(projectId, value.error);
    if (value.pending) pendingTexts.set(projectId, session);
    else if (pendingTexts.get(projectId) === session) pendingTexts.delete(projectId);
  });
  return session;
}

export function useVolumetric(opts: VolumetricOptions): VolumetricEditor {
  const { projectId, dataKey, customer, companyName } = opts;
  const measurementSnapshot = useMeasure(
    useShallow((s) => {
      const mine = s.projectId === projectId;
      return {
        projectId: s.projectId,
        status: mine ? s.status : null,
        file: mine ? s.file : null,
        settings: mine ? s.settings : null,
        edits: mine && !s.readOnly && hasPersonEdits(s),
        unwritten: mine && !s.readOnly && (isDirty(s) || s.resultsUnwritten),
      };
    }),
  );
  const saving = useMeasure((s) => s.saving);
  const autosave = useMeasure((s) => s.autosave);
  const [saveFailed, setSaveFailed] = useState<{ file: object; error: string } | null>(null);
  const reloads = useDiskChanged((s) => s.reloads);
  // A Materials Save refuses the model while it runs or has failed: ask again when that changes.
  const materials = useSyncExternalStore(subscribeMaterialsSave, () =>
    projectId === null ? 0 : materialsSaveGeneration(projectId),
  );
  // A finished background job replaces the manifest: a new project object under the same id. The
  // saved-revision guard compares that object, so the preview has to follow it too.
  const project = useWorkspace((s) => (s.project?.id === projectId ? s.project : null));
  // Cache compared dates only for the current saved-data snapshot. Readiness, a clean file
  // replacement, saved settings, a new manifest or Reload can change it without changing the
  // parent's dataKey.
  const modelSource = useMemo(
    () => ({ measurementSnapshot, reloads, project, materials }),
    [measurementSnapshot, reloads, project, materials],
  );
  const loadKey = projectId === null ? null : `${projectId}#${String(reloads)}`;

  const [file, setFile] = useState<ReportTextFile | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [modelState, setModelState] = useState<ModelState | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const fileRef = useRef<ReportTextFile | null>(null);
  const sessionRef = useRef<TextSession | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const target = useRef<{ projectId: string | null; readOnly: boolean }>({
    projectId,
    readOnly,
  });
  useEffect(() => {
    target.current = { projectId, readOnly };
  }, [projectId, readOnly]);

  // the saved edits, once per project (and again after a reload from disk)
  useEffect(() => {
    // Capture before waiting: completion can remove a clean session from the pending cache.
    const prior = projectId === null ? undefined : pendingTexts.get(projectId);
    const previous = sessionRef.current;
    sessionRef.current = null;
    fileRef.current = null;
    if (projectId === null || loadKey === null) return;
    let current = true;
    const isCurrent = () => current;
    let owner: TextSession | null = null;
    let detach: (() => void) | undefined;
    void (async () => {
      await Promise.resolve();
      if (!isCurrent()) return;
      setFile(null);
      setSaveState('idle');
      setSaveError(null);
      // A disk read establishes the shared-file write baseline. Never acknowledge an older
      // file while an already-issued text write is still completing.
      if (previous?.projectId === projectId) await previous.save.settled();
      if (prior !== previous) await prior?.save.settled();
      if (!isCurrent()) return;
      const r = await bridge.call('report:readText', { projectId, report: 'volumetric' });
      if (!isCurrent()) return;
      const res = r.ok ? r.value : { ok: false as const, error: r.error };
      if (res.ok) {
        owner = res.readOnly ? null : textSession(projectId, res.file, prior);
        sessionRef.current = owner;
        const value = owner?.save.snapshot;
        fileRef.current = value?.file ?? res.file;
        setFile(fileRef.current);
        setSaveState(owner?.conflict ? 'error' : (value?.state ?? 'idle'));
        const pendingError = owner?.conflict ?? value?.error ?? null;
        setSaveError(pendingError);
        reportTextConflict(projectId, pendingError);
        detach = owner?.save.subscribe((snapshot) => {
          if (!current || sessionRef.current !== owner) return;
          fileRef.current = snapshot.file;
          setFile(snapshot.file);
          setSaveState(snapshot.state);
          setSaveError(snapshot.error);
        });
        setReadOnly(res.readOnly);
        setLoadError(null);
      } else {
        setLoadError(res.error);
      }
      setLoaded(loadKey);
    })();
    return () => {
      current = false;
      detach?.();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      // The captured session writes its own project even after selection or the editor changes.
      if (owner) {
        if (diskChanged.getState().reloads !== reloads) owner.save.discard(t('reports.changed'));
        else void owner.save.flush();
      }
    };
  }, [projectId, loadKey, reloads]);

  const compareWith = file?.compareWith ?? null;
  const ready = loadKey !== null && loaded === loadKey;
  const modelKey = projectId === null ? null : `${projectId}|${dataKey}|${compareWith ?? ''}`;

  const current = modelState?.source === modelSource ? modelState : null;
  // still the replaced snapshot's model until the new one is in or refused
  const held = modelKey === null ? null : (modelState?.models[modelKey] ?? null);
  const model = current ? held : null;
  const modelError = current?.failed?.key === modelKey ? current.failed.error : null;
  const haveModel = model !== null;

  // the model, once per compared date and data fingerprint
  useEffect(() => {
    if (!ready || projectId === null || modelKey === null || haveModel) return;
    let live = true;
    void savedVolumetricModel(projectId, compareWith, () => live).then((r) => {
      if (!live) return;
      const res = r.ok ? r.value : { ok: false as const, error: r.error };
      setModelState((before) => {
        const models = before?.source === modelSource ? before.models : {};
        return res.ok
          ? {
              source: modelSource,
              models: { ...models, [modelKey]: res.model as VolumetricModel },
              failed: null,
            }
          : { source: modelSource, models, failed: { key: modelKey, error: res.error } };
      });
    });
    return () => {
      live = false;
    };
  }, [ready, projectId, modelKey, compareWith, modelSource, haveModel]);

  const generated = useMemo(
    () =>
      held
        ? generatedTexts(held, {
            title: t('vreport.field.title.default'),
            customer,
            companyName,
            t: words,
          })
        : NO_TEXT,
    [held, customer, companyName],
  );
  useEffect(() => {
    const session = sessionRef.current;
    if (session?.projectId === projectId) session.generated = model ? generated : null;
  }, [model, generated, projectId, loaded]);
  const texts = useMemo(() => resolveTexts(file, generated), [file, generated]);
  const preview = useMemo(
    () => (model ? previewModel(model, texts, file) : null),
    [model, texts, file],
  );

  const write = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const { projectId: id, readOnly: locked } = target.current;
    const session = sessionRef.current;
    if (locked) return;
    if (id === null || session === null) throw new Error(t('reports.changed'));
    if (session.projectId !== id) throw new Error(t('reports.changed'));
    const error = await session.save.flush();
    if (error !== null) throw new Error(error);
    if (sessionRef.current !== session || target.current.projectId !== id)
      throw new Error(t('reports.changed'));
  }, []);

  const update = useCallback(
    (change: (f: ReportTextFile | null) => ReportTextFile) => {
      if (target.current.readOnly || target.current.projectId === null) return;
      const session = sessionRef.current;
      if (session?.projectId !== target.current.projectId) return;
      const before = fileRef.current;
      const next = change(before);
      if (next === before) return;
      session.save.edit(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        // The error is displayed by the session subscription; automatic writes never reject
        // unobserved. Explicit flush still rejects so export cannot continue after failure.
        void write().catch(() => undefined);
      }, SAVE_DELAY_MS);
    },
    [write],
  );

  const { status, edits, unwritten } = measurementSnapshot;
  let reason: SaveFirst['reason'] | null = null;
  if (projectId !== null && status === 'ready' && loadError === null) {
    // with Autosave on, the save of an edit is on its way: the preview only waits for it
    if (edits) reason = autosave && saving ? null : 'edits';
    else if (unwritten && modelError !== null && materialsSaveProblem(projectId) === null)
      reason = 'figures';
  }
  const saveFirst: SaveFirst | null = reason && {
    reason,
    saving,
    error: saveFailed?.file === measurementSnapshot.file ? saveFailed.error : null,
    run: () => {
      const { file: asked, projectId: open, saving: busy } = measureStore.getState();
      if (open !== projectId || busy) return;
      setSaveFailed(null);
      void saveMeasurements().then((ok) => {
        const now = measureStore.getState();
        if (!ok && now.projectId === projectId)
          setSaveFailed({ file: asked, error: now.message ?? t('report.saveFirst') });
      });
    },
  };

  const author = () => {
    const name = authorName();
    return name ? { author: name } : {};
  };

  return {
    ready: ready && model !== null,
    error: loadError ?? modelError,
    saveFirst,
    readOnly,
    file,
    model,
    preview,
    fieldsModel: ready ? held : null,
    texts,
    generated,
    pileNotes: pileNotesOf(file),
    pages: pagesOf(file),
    compareWith,
    saveState,
    saveError,
    setText: (id, text) => {
      update((f) => editText(f, id, text, author()));
    },
    reset: (id) => {
      if (held) update((f) => resetText(f, id, generated[id]));
    },
    setPileNote: (pileId, text) => {
      update((f) => editPileNote(f, pileId, text, author()));
    },
    setPage: (id, on) => {
      update((f) => withPage(f, id, on));
    },
    setCompareWith: (captureId) => {
      update((f) => withCompareWith(f, captureId));
    },
    flush: write,
  };
}
