import { setOwn } from './strict';
import { ChangeSet, type EditCommand, type OpKind, type RecordRef, type Via } from '@aio/schema';
import { canonicalJson } from './canonical';
import { regionReviewBindings } from './changeReview';
import { contentHash } from './hash';

/**
 * Turning a write into ops (M9 T1). Main knows the record files before and after each write (the
 * last snapshot and the request, or what a pipeline or another program left on disk) and diffs
 * them into field-level ops that the merge engine (T4) can project and History can show.
 *
 * Patch payloads carry `was` (the values before) next to `set` and `unset`, so History shows
 * before and after without replaying, and Restore knows what to put back.
 */

/** An op before it is sealed into a chain. */
export interface DraftOp {
  kind: OpKind;
  target: RecordRef;
  payload: Record<string, unknown>;
  /** Content hash of the target record before the op. */
  base?: string;
  label?: string;
  /** How the change came about, when not by hand (an agent tool call, from the editor). */
  via?: Via;
}

export interface FieldPatch {
  set?: Record<string, unknown>;
  unset?: string[];
  was?: Record<string, unknown>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

/** Top-level field differences of two records (`was` holds every changed field's old value). */
export function diffFields(before: Obj | null, after: Obj | null, skip: string[] = []): FieldPatch {
  const set: Obj = {};
  const unset: string[] = [];
  const was: Obj = {};
  // own fields only: `__proto__` in a file is a field, never the inherited prototype
  const b = before ?? {};
  const a = after ?? {};
  const at = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
  for (const k of Object.keys(a)) {
    const av = at(a, k);
    const bv = at(b, k);
    if (skip.includes(k) || av === undefined) continue;
    if (bv === undefined || !same(av, bv)) {
      setOwn(set, k, av);
      if (bv !== undefined) setOwn(was, k, bv);
    }
  }
  for (const k of Object.keys(b)) {
    const bv = at(b, k);
    if (skip.includes(k) || bv === undefined) continue;
    if (at(a, k) === undefined) {
      unset.push(k);
      setOwn(was, k, bv);
    }
  }
  const out: FieldPatch = {};
  if (Object.keys(set).length) out.set = set;
  if (unset.length) out.unset = unset.sort();
  if (Object.keys(was).length) out.was = was;
  return out;
}

const empty = (p: FieldPatch) => !p.set && !p.unset;

/** Label and `via` of the last editor command that names `id`. */
function tagFor(
  id: string,
  commands: readonly EditCommand[] | undefined,
): { label?: string; via?: Via } {
  if (!commands) return {};
  for (let i = commands.length - 1; i >= 0; i--) {
    const c = commands[i];
    if (c?.ids.includes(id)) return { label: c.label, ...(c.via ? { via: c.via } : {}) };
  }
  return {};
}

// ---------------------------------------------------------------- issues

/** The content hash of a sighting (sightings have no id). */
export const sightingHash = (s: unknown) => contentHash(s);

/** Ops for one issues.json write: create, delete, status, sightings and field patches. */
export function diffIssues(
  before: readonly Obj[],
  after: readonly Obj[],
  commands?: readonly EditCommand[],
): DraftOp[] {
  const ops: DraftOp[] = [];
  const old = new Map(before.map((i) => [String(i.id), i]));
  const now = new Set(after.map((i) => String(i.id)));
  for (const issue of after) {
    const id = String(issue.id);
    const target = { rec: 'issue', id };
    const lab = tagFor(id, commands);
    const prev = old.get(id);
    if (!prev) {
      ops.push({ kind: 'issue.create', target, payload: { record: issue }, ...lab });
      continue;
    }
    if (same(prev, issue)) continue;
    const base = contentHash(prev);
    // sightings by content: removed first, then added (a replace is a remove plus an add)
    const prevS = Array.isArray(prev.sightings) ? prev.sightings : [];
    const nextS = Array.isArray(issue.sightings) ? issue.sightings : [];
    const prevH = prevS.map(sightingHash);
    const nextH = nextS.map(sightingHash);
    prevS.forEach((s, k) => {
      const hash = prevH[k] ?? '';
      if (!nextH.includes(hash)) {
        ops.push({
          kind: 'issue.sighting.remove',
          target,
          base,
          payload: { hash, sighting: s },
          ...lab,
        });
      }
    });
    nextS.forEach((s, k) => {
      const hash = nextH[k] ?? '';
      if (!prevH.includes(hash)) {
        ops.push({
          kind: 'issue.sighting.add',
          target,
          base,
          payload: { hash, sighting: s },
          ...lab,
        });
      }
    });
    if (prev.status !== issue.status) {
      ops.push({
        kind: 'issue.status',
        target,
        base,
        payload: { from: String(prev.status), to: String(issue.status) },
        ...lab,
      });
    }
    const patch = diffFields(prev, issue, ['sightings', 'status']);
    // `updatedAt` alone rides along with a status or sighting op; it is bookkeeping, not a change
    const onlyStamp =
      Object.keys(patch.set ?? {}).every((k) => k === 'updatedAt') && !patch.unset?.length;
    const others = ops.some((o) => o.target.id === id);
    if (!empty(patch) && !(onlyStamp && others))
      ops.push({ kind: 'issue.patch', target, base, payload: { ...patch }, ...lab });
  }
  for (const prev of before) {
    const id = String(prev.id);
    if (now.has(id)) continue;
    ops.push({
      kind: 'issue.delete',
      target: { rec: 'issue', id },
      base: contentHash(prev),
      payload: {},
      ...tagFor(id, commands),
    });
  }
  return ops;
}

// ---------------------------------------------------------------- survey measurements (M11)

/** The survey measurements file (data-conventions section 27). */
export const MEASUREMENTS_REL = 'survey/measurements.json';

/**
 * Ops for one `survey/measurements.json` write, per measurement by id: `measurement.create` (the
 * record), `measurement.patch` (field differences with `was`) and `measurement.delete` (`{}`).
 * The file's other keys (`schema`) are bookkeeping, not a record.
 */
export function diffMeasurements(
  before: readonly Obj[],
  after: readonly Obj[],
  commands?: readonly EditCommand[],
): DraftOp[] {
  const ops: DraftOp[] = [];
  const old = new Map(before.map((m) => [String(m.id), m]));
  const now = new Set(after.map((m) => String(m.id)));
  for (const m of after) {
    const id = String(m.id);
    const target: RecordRef = { rec: 'measurement', id };
    const lab = tagFor(id, commands);
    const prev = old.get(id);
    if (!prev) {
      ops.push({ kind: 'measurement.create', target, payload: { record: m }, ...lab });
      continue;
    }
    if (same(prev, m)) continue;
    const patch = diffFields(prev, m);
    if (!empty(patch))
      ops.push({
        kind: 'measurement.patch',
        target,
        base: contentHash(prev),
        payload: { ...patch },
        ...lab,
      });
  }
  for (const prev of before) {
    const id = String(prev.id);
    if (now.has(id)) continue;
    ops.push({
      kind: 'measurement.delete',
      target: { rec: 'measurement', id },
      base: contentHash(prev),
      payload: {},
      ...tagFor(id, commands),
    });
  }
  return ops;
}

// ---------------------------------------------------------------- other record files

interface Unit {
  target: RecordRef;
  value: Obj;
}

/** A record file split into units (one per change item, detection, part, layer, ...). */
interface FileKind {
  kind: OpKind;
  /** `record` payloads (`{ record }`) instead of field patches. */
  record?: boolean;
  units(rel: string, json: Obj): Unit[];
  /** A kind per unit change, when one file holds several (designs: add, patch, archive). */
  kindOf?(
    target: RecordRef,
    before: Obj | null,
    after: Obj | null,
  ): { kind: OpKind; record?: boolean };
}

const listUnits = (
  json: Obj,
  list: string,
  key: (item: Obj) => string | undefined,
  target: (id: string) => RecordRef,
  rest: RecordRef,
): Unit[] | null => {
  const items = Array.isArray(json[list]) ? (json[list] as unknown[]) : [];
  const out: Unit[] = [];
  for (const item of items) {
    if (!isObj(item)) return null;
    const id = key(item);
    if (id === undefined) return null;
    out.push({ target: target(id), value: item });
  }
  const others = Object.fromEntries(Object.entries(json).filter(([k]) => k !== list));
  out.push({ target: rest, value: others });
  return out;
};

const base = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1);

/** Only layers' `archived` flags differ (or the design went): `design.archive`. */
function onlyArchived(before: Obj, after: Obj | null): boolean {
  if (after === null) return true;
  const layersOf = (d: Obj): unknown[] => (Array.isArray(d.layers) ? (d.layers as unknown[]) : []);
  const strip = (d: Obj) => ({
    ...d,
    layers: layersOf(d).map((l) => (isObj(l) ? { ...l, archived: undefined } : l)),
  });
  const archivedOf = (d: Obj) => layersOf(d).map((l) => (isObj(l) ? l.archived : undefined));
  return same(strip(before), strip(after)) && !same(archivedOf(before), archivedOf(after));
}

const FILES: { match: RegExp; kind: FileKind }[] = [
  {
    match: /^change\/[^/]+\.json$/,
    kind: {
      kind: 'change.review',
      units: (rel, json) => {
        const set = typeof json.id === 'string' ? json.id : base(rel).replace(/\.json$/, '');
        const parsed = ChangeSet.safeParse(json);
        const evidence = parsed.success
          ? regionReviewBindings(parsed.data)
          : new Map<string, string>();
        return (
          listUnits(
            json,
            'items',
            (i) => (typeof i.id === 'string' ? i.id : undefined),
            (id) => ({
              rec: 'change-item',
              id,
              in: set,
              ...(evidence.has(id) ? { evidence: evidence.get(id) } : {}),
            }),
            { rec: 'change-set', id: set },
          ) ?? [{ target: { rec: 'change-set', id: set }, value: json }]
        );
      },
    },
  },
  {
    match: /^detections\/[^/]+\.json$/,
    kind: {
      kind: 'detection.review',
      units: (rel, json) => {
        const pass = base(rel);
        // detections without ids: the whole pass is one record (known limit)
        return (
          listUnits(
            json,
            'detections',
            (d) => (typeof d.id === 'string' ? d.id : undefined),
            (id) => ({ rec: 'detection', id, in: pass }),
            { rec: 'detection-pass', id: pass },
          ) ?? [{ target: { rec: 'detection-pass', id: pass }, value: json }]
        );
      },
    },
  },
  {
    match: /^models\/[^/]+\.procmodel\.json$/,
    kind: {
      kind: 'procmodel.part',
      units: (rel, json) => {
        const model =
          typeof json.id === 'string' ? json.id : base(rel).replace(/\.procmodel\.json$/, '');
        return (
          listUnits(
            json,
            'parts',
            (p) => (typeof p.id === 'string' ? p.id : undefined),
            (id) => ({ rec: 'part', id, in: model }),
            { rec: 'model', id: model },
          ) ?? [{ target: { rec: 'model', id: model }, value: json }]
        );
      },
    },
  },
  {
    match: /^edits\/boundaries\.json$/,
    kind: {
      kind: 'boundary.edit',
      record: true,
      units: (_rel, json) =>
        listUnits(
          json,
          'edits',
          (e) =>
            typeof e.pile === 'string' && typeof e.epoch === 'string'
              ? `${e.pile}/${e.epoch}`
              : undefined,
          (id) => ({ rec: 'boundary', id }),
          { rec: 'boundary', id: 'file' },
        ) ?? [{ target: { rec: 'boundary', id: 'file' }, value: json }],
    },
  },
  {
    // survey/designs.json (M11 G6): one record per design; the file's own keys (activeAlignment)
    // are one more unit, on the site's survey record (`survey` merges by field). A new design is design.add, archiving layers design.archive, the rest
    // design.patch.
    match: /^survey\/designs\.json$/,
    kind: {
      kind: 'design.patch',
      units: (_rel, json) =>
        listUnits(
          json,
          'designs',
          (d) => (typeof d.id === 'string' ? d.id : undefined),
          (id) => ({ rec: 'design', id }),
          { rec: 'survey', id: 'designs' },
        ) ?? [{ target: { rec: 'survey', id: 'designs' }, value: json }],
      kindOf: (target, before, after) => {
        if (target.rec !== 'design') return { kind: 'design.patch' };
        if (before === null) return { kind: 'design.add', record: true };
        if (onlyArchived(before, after)) return { kind: 'design.archive' };
        return { kind: 'design.patch' };
      },
    },
  },
  {
    match: /^report\/narrative\.json$/,
    kind: {
      kind: 'narrative.version',
      record: true,
      units: (_rel, json) => {
        const parts = isObj(json.parts) ? json.parts : {};
        return Object.entries(parts)
          .filter((e): e is [string, Obj] => isObj(e[1]))
          .map(([id, part]) => ({ target: { rec: 'narrative', id }, value: part }));
      },
    },
  },
  {
    match: /^manifest\.json$/,
    kind: {
      kind: 'manifest.entry',
      units: (_rel, json) =>
        listUnits(
          json,
          'layers',
          (l) => (typeof l.id === 'string' ? l.id : undefined),
          (id) => ({ rec: 'manifest', id, in: 'layers' }),
          { rec: 'manifest', id: 'project' },
        ) ?? [{ target: { rec: 'manifest', id: 'project' }, value: json }],
    },
  },
];

/**
 * The record files the journal follows (project-relative, forward slashes): the scan records
 * their outside changes and the wrapped writers diff them. Under `survey/` that is the
 * measurements and the designs only. The files main writes with its own ops first (`settings.json`
 * as `survey.settings`, `calibration.json` as `survey.calibration`, `qa/<capture>.json` as
 * `survey.hold`) are deliberately not followed, so a write of theirs is never recorded twice; the
 * terrain edits (`cleanups.json`) are one `record.external` per save through their wrapped writer.
 * So are the M10 files: the 3D Tiles list (`tilesets.json`) and, per photogrammetry run, `run.json`
 * and `gcp.json` (not the reports, `work/` or backups).
 */
export function isJournaledFile(rel: string): boolean {
  return (
    rel === 'issues.json' ||
    rel === MEASUREMENTS_REL ||
    M10_FILE.test(rel) ||
    FILES.some((f) => f.match.test(rel))
  );
}

const M10_FILE = /^(tilesets\.json|photogrammetry\/[^/]+\/(run|gcp)\.json)$/;

/** Folders that hold journaled record files, for scanning a project. */
export const JOURNALED_DIRS = [
  'change',
  'detections',
  'models',
  'edits',
  'report',
  'survey',
] as const;

const key = (t: RecordRef) => `${t.rec}\u0000${t.id}\u0000${t.in ?? ''}`;

/**
 * The ops for one record file going from `before` to `after` (either may be null: the file was
 * added or removed). A file that is not a known shape becomes one `record.external` op.
 */
export function diffRecordFile(
  rel: string,
  before: unknown,
  after: unknown,
  commands?: readonly EditCommand[],
): DraftOp[] {
  if (before !== null && after !== null && same(before, after)) return [];
  if (rel === 'issues.json') {
    const list = (v: unknown) =>
      isObj(v) && Array.isArray(v.issues) ? v.issues.filter(isObj) : null;
    const b = before === null ? [] : list(before);
    const a = after === null ? [] : list(after);
    if (b && a) return diffIssues(b, a, commands);
  }
  if (rel === MEASUREMENTS_REL) {
    const list = (v: unknown) =>
      isObj(v) && Array.isArray(v.measurements)
        ? v.measurements.filter(isObj).filter((m) => typeof m.id === 'string')
        : null;
    const b = before === null ? [] : list(before);
    const a = after === null ? [] : list(after);
    if (b && a) return diffMeasurements(b, a, commands);
  }
  const spec = FILES.find((f) => f.match.test(rel))?.kind;
  const okShape = (v: unknown) => v === null || isObj(v);
  if (!spec || !okShape(before) || !okShape(after)) {
    let label: string | undefined;
    for (const c of commands ?? []) if (c.ids.includes('file')) label = c.label;
    return [externalOp(rel, before, after, label)];
  }
  const bu = before === null ? [] : spec.units(rel, before);
  const au = after === null ? [] : spec.units(rel, after);
  const old = new Map(bu.map((u) => [key(u.target), u]));
  const ops: DraftOp[] = [];
  const seen = new Set<string>();
  for (const u of au) {
    const k = key(u.target);
    seen.add(k);
    const prev = old.get(k);
    if (prev && same(prev.value, u.value)) continue;
    // A rerun removing an old decision clears that decision's evidence, not a review already
    // made on the new result by another copy. Producer geometry remains informational only.
    const target =
      prev?.target.evidence && prev.value.review && u.value.review === undefined
        ? prev.target
        : u.target;
    ops.push(unitOp(spec, target, prev?.value ?? null, u.value, tagFor(u.target.id, commands)));
  }
  for (const u of bu) {
    if (seen.has(key(u.target))) continue;
    ops.push(unitOp(spec, u.target, u.value, null, tagFor(u.target.id, commands)));
  }
  return ops;
}

function unitOp(
  spec: FileKind,
  target: RecordRef,
  before: Obj | null,
  after: Obj | null,
  lab: { label?: string; via?: Via },
): DraftOp {
  const b = before ? { base: contentHash(before) } : {};
  const which = spec.kindOf?.(target, before, after) ?? { kind: spec.kind, record: spec.record };
  if (which.record) {
    const record = after ?? { removed: true };
    return {
      kind: which.kind,
      target,
      ...b,
      payload: { record, ...(before ? { was: before } : {}) },
      ...lab,
    };
  }
  return { kind: which.kind, target, ...b, payload: { ...diffFields(before, after) }, ...lab };
}

/** A difference the journal cannot split into records: file hashes before and after. */
export function externalOp(rel: string, before: unknown, after: unknown, label?: string): DraftOp {
  return {
    ...(label ? { label } : {}),
    kind: 'record.external',
    target: { rec: 'file', id: rel },
    payload: {
      file: rel,
      before: before === null ? null : contentHash(before),
      after: after === null ? null : contentHash(after),
    },
  };
}
