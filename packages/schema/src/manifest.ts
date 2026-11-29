import { z } from 'zod';
import { AccuracySource, Id, IsoDate, Vec3, err, ok, uniqueIds, type Result } from './common';
import { CaptureLineUp, CaptureLineUpTurn } from './dateShift';
import { Layer } from './layers';
import { ClassCatalogue, SeverityModel } from './severity';
import { AiPolicy } from './package';
import { InspectorImportSummary } from './inspectorImport';
import { DEFAULT_SPACE_ID } from './spaces';
import { ProjectPurpose, ProjectType, ToolSet, VerticalDatum } from './builder';

export const SCHEMA_VERSION = 'aio.project/1' as const;

/** How many colours the survey date palette has (`--date-1` to `--date-8`). */
export const CAPTURE_COLOURS = 8;

/**
 * How well the survey's heights are known. Absent on every older file; the volumetric parity
 * wave 6 (W6) fills it, wave 1 never writes it.
 */
export const CaptureVerticalAccuracy = z.looseObject({
  sigmaM: z.number().nonnegative().max(10),
  source: AccuracySource,
});

export const Capture = z.object({
  id: Id,
  label: z.string().min(1),
  date: IsoDate,
  /**
   * The colour the date shows in, picked by a person: 1 to 8 of the survey date palette. Absent:
   * the colour its place in date order gives.
   */
  colour: z.number().int().min(1).max(CAPTURE_COLOURS).optional(),
  /** The icon of the date's folder, an icon name the app knows. Absent: the colour square. */
  icon: z
    .string()
    .regex(/^[a-z0-9-]{1,32}$/)
    .optional(),
  /** Where the date really lies against the others; absent means no shift. */
  lineUp: CaptureLineUp.optional(),
  /**
   * The turn and scale of the line-up about a pivot, next to `lineUp` and only with it; absent
   * means a plain shift (also on every older project).
   */
  lineUpTurn: CaptureLineUpTurn.optional(),
  /** Absent on every older file; W6 fills it. */
  verticalAccuracy: CaptureVerticalAccuracy.optional(),
});

export const Crs = z.union([
  z.object({ epsg: z.number().int() }).strict(),
  z.object({ wkt: z.string().min(1) }).strict(),
  /**
   * A named local metric frame with no EPSG code (a confined-space inspection space): maps,
   * basemaps, recentring and reprojection are off for it.
   */
  z.object({ local: z.string().min(1).max(64) }).strict(),
]);

/** Where a space came from: a Flyability Inspector inspection. */
export const SpaceSource = z.object({
  kind: z.literal('flyability'),
  inspectionId: z.string().min(1),
  assetName: z.string().optional(),
  /**
   * Made by the mission import ahead of its job (9 Nov 2026) and not filled yet. The app clears it
   * once the space holds layers; only a pending space with no layers is ever removed.
   */
  pending: z.boolean().optional(),
  /**
   * What the last import of this inspection brought and left out (29 Nov 2026), written by
   * `flyability.import`. A summary this build cannot read counts as absent.
   */
  summary: InspectorImportSummary.optional().catch(undefined),
});

/**
 * One place with its own frame (data-conventions section 40). Layers without `space` belong to
 * the implicit `main` space, which carries the project's own `crs` and `origin`.
 */
export const Space = z.object({
  id: Id,
  name: z.string().min(1),
  crs: Crs,
  origin: Vec3,
  source: SpaceSource.optional(),
  /**
   * What the space is, in the words of its source (an inspection's description); 29 Nov 2026. At
   * most 4000 characters, which zod counts as code points (a character outside the basic plane is
   * one), the count the import cuts by (`DESCRIPTION_MAX` in python flyability/pipeline.py). One
   * that is longer or no text reads as absent: a description never keeps a project from opening.
   */
  description: z.string().max(4000).optional().catch(undefined),
});

export const ProjectManifest = z
  .object({
    schema: z.literal(SCHEMA_VERSION),
    id: Id,
    name: z.string().min(1),
    customer: z.string().optional(),
    site: z.string().optional(),
    crs: Crs,
    origin: Vec3,
    captures: z.array(Capture),
    layers: z.array(Layer),
    severityModels: z.array(SeverityModel),
    classCatalogues: z.array(ClassCatalogue),
    brand: z.string().optional(),
    /** What the project is for (builder wizard); absent on imported kit projects. */
    type: ProjectType.optional(),
    /**
     * The finer type the wizard offered (11 Oct 2026, additive): a `ProjectPurpose`, kept as a
     * plain name so that a value a later build adds never refuses the project. Read it with
     * `projectPurpose`; a malformed value reads as absent. Absent on every older project, which
     * shows what its `type` says. Only labels and the starter list read it, never behaviour.
     */
    purpose: z
      .string()
      .regex(/^[a-z0-9-]{1,32}$/)
      .optional()
      .catch(undefined),
    /**
     * The tool sets a person chose for the project (18 Nov 2026, additive): the whole list of
     * `ToolSet` names switched on, kept as plain names so that a name a later build adds never
     * refuses the project. Read it with `projectToolSets`; a malformed value reads as absent.
     * Absent: the project type decides. The project's own records add their sets either way.
     */
    toolSets: z
      .array(z.string().regex(/^[a-z0-9-]{1,32}$/))
      .max(16)
      .optional()
      .catch(undefined),
    /**
     * How drone absolute altitudes become project heights (`H = absolute + absAltOffsetM`); raw
     * imports use absolute altitude when it is set, else relative altitude plus a take-off height.
     */
    verticalDatum: VerticalDatum.optional(),
    /**
     * Project policy (M8): may the model builder's agent (`build` route) send plan images and
     * drawings to a cloud model, after the send preview? Absent or false (default): local only.
     */
    aiCloudDrawings: z.boolean().optional(),
    /** May the engineering model send ordinary photos to a cloud model? Absent means off. */
    aiCloudPhotos: z.boolean().optional(),
    /** May the engineering model send point cloud renders to a cloud model? Absent means off. */
    aiCloudScans: z.boolean().optional(),
    /**
     * Keep this project's images on this PC (`forbid`) or allow cloud AI (`allow`). Absent means
     * allow for a folder project. `readAiPolicyDetail` still reads the raw file and also accepts
     * `package.aiPolicy`; declared here so the app's own saves stop stripping it.
     */
    aiPolicy: AiPolicy.optional(),
    /** Further spaces beside the implicit `main` one (section 40); absent on every older project. */
    spaces: z.array(Space).optional(),
  })
  .superRefine(uniqueIds('layers'))
  .superRefine(uniqueIds('severityModels'))
  .superRefine(uniqueIds('captures'))
  .superRefine((m, ctx) => {
    if (!m.spaces) return;
    uniqueIds('spaces')({ spaces: m.spaces }, ctx);
    m.spaces.forEach((s, i) => {
      if (s.id === DEFAULT_SPACE_ID)
        ctx.addIssue({
          code: 'custom',
          message: `The space id "${DEFAULT_SPACE_ID}" is the project's own space and cannot be listed`,
          path: ['spaces', i, 'id'],
        });
    });
  });

export type Crs = z.infer<typeof Crs>;
export type Space = z.infer<typeof Space>;
export type SpaceSource = z.infer<typeof SpaceSource>;
export type Capture = z.infer<typeof Capture>;
export type ProjectManifest = z.infer<typeof ProjectManifest>;
export type ProjectManifestInput = z.input<typeof ProjectManifest>;

/**
 * The purpose a manifest names, when this build knows it. A value it does not know (written by a
 * later build) reads as none, and stays in the file when this build saves the manifest.
 */
export function projectPurpose(
  manifest: Pick<ProjectManifest, 'purpose'>,
): ProjectPurpose | undefined {
  const r = ProjectPurpose.safeParse(manifest.purpose);
  return r.success ? r.data : undefined;
}

/**
 * The tool sets a person chose for the project, those this build knows, each once; undefined when
 * nobody chose (the project type decides). A name it does not know stays in the file.
 */
export function projectToolSets(
  manifest: Pick<ProjectManifest, 'toolSets'>,
): ToolSet[] | undefined {
  if (!manifest.toolSets) return undefined;
  return ToolSet.options.filter((set) => manifest.toolSets?.includes(set));
}

/** The layer kinds this build reads. */
export const LAYER_KINDS: ReadonlySet<string> = new Set(
  Layer.options.map((o) => o.shape.kind.value),
);

/**
 * A layer of a kind this build does not know (M10 G0): written by a newer 1.x build that added a
 * layer kind. Read as an opaque entry: never shown as a layer, kept as it is on save
 * (`keepUnknownLayers`), shown as "needs a newer Stratlas". 0.9 and older refuse the whole
 * manifest instead, which is why M10 itself adds no layer kind.
 */
export const OpaqueLayer = z.looseObject({
  kind: z.string().min(1).max(64),
  id: Id,
  name: z.string().min(1),
});
export type OpaqueLayer = z.infer<typeof OpaqueLayer>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Raw layers of a manifest-shaped object, unknown kinds set aside (only well-formed ones). */
function splitLayers(json: Record<string, unknown>): {
  known: Record<string, unknown>;
  unknown: OpaqueLayer[];
} {
  const layers = json.layers;
  if (!Array.isArray(layers)) return { known: json, unknown: [] };
  const kept: unknown[] = [];
  const unknown: OpaqueLayer[] = [];
  for (const l of layers) {
    const kind = isRecord(l) ? l.kind : undefined;
    const opaque = typeof kind === 'string' && !LAYER_KINDS.has(kind) && OpaqueLayer.safeParse(l);
    if (opaque && opaque.success) unknown.push(opaque.data);
    else kept.push(l);
  }
  return { known: { ...json, layers: kept }, unknown };
}

/**
 * Parse untrusted JSON into a manifest and the layers of kinds this build does not know (kept
 * aside, in file order). Messages are ones a person can act on.
 */
export function parseManifestTolerant(
  json: unknown,
): Result<{ manifest: ProjectManifest; unknownLayers: OpaqueLayer[] }> {
  if (!isRecord(json)) return err('Project manifest is not a JSON object.');
  const version = json.schema;
  if (
    typeof version === 'string' &&
    version !== SCHEMA_VERSION &&
    version.startsWith('aio.project/')
  ) {
    return err(
      `Project was saved by a newer version of Quadrion AI (schema ${version}). Update the app to open it.`,
    );
  }
  const { known, unknown } = splitLayers(json);
  const r = ProjectManifest.safeParse(known);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.length ? ` at ${first.path.join('.')}` : '';
    return err(`Project manifest is invalid${where}: ${first?.message ?? 'unknown error'}`);
  }
  const ids = new Set(r.data.layers.map((l) => l.id));
  for (const u of unknown) {
    if (ids.has(u.id))
      return err(`Project manifest is invalid at layers: Duplicate id "${u.id}" in layers`);
    ids.add(u.id);
  }
  return ok({ manifest: r.data, unknownLayers: unknown });
}

/**
 * Parse untrusted JSON into a manifest, with messages a person can act on. Layers of a kind this
 * build does not know are left out of the result (see `parseManifestTolerant`) instead of refusing
 * the project; writers keep them on disk with `keepUnknownLayers`.
 */
export function parseManifest(json: unknown): Result<ProjectManifest> {
  const r = parseManifestTolerant(json);
  return r.ok ? ok(r.value.manifest) : r;
}

/** The layers of unknown kinds in a manifest file's JSON (none when it is not one). */
export function unknownLayersOf(json: unknown): OpaqueLayer[] {
  return isRecord(json) ? splitLayers(json).unknown : [];
}

/**
 * What to write when saving `next` over a file that held `previous` (its raw JSON, or undefined
 * for a new file): `next` with the previous file's layers of unknown kinds appended unchanged, so
 * a save by this build never drops what a newer build added. Refuses when a new layer took the id
 * of one of them.
 */
export function keepUnknownLayers(
  previous: unknown,
  next: ProjectManifest,
): Result<ProjectManifest | (Omit<ProjectManifest, 'layers'> & { layers: unknown[] })> {
  const unknown = unknownLayersOf(previous);
  if (unknown.length === 0) return ok(next);
  const ids = new Set(next.layers.map((l) => l.id));
  const taken = unknown.find((u) => ids.has(u.id));
  if (taken) {
    return err(
      `Layer id "${taken.id}" is used by a layer from a newer version of Quadrion AI (${taken.kind}). Choose another id.`,
    );
  }
  return ok({ ...next, layers: [...next.layers, ...unknown] });
}
