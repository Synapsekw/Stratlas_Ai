// Test fixtures for the exporters: a confined-space project with two local spaces, as an
// Inspector import leaves it. The project itself has map coordinates (made by the wizard).
import { ProjectManifest, type Issue } from '@aio/schema';

const cloud = (id: string, space: string) => ({
  kind: 'pointcloud' as const,
  id,
  name: `Merged model ${space}`,
  src: { path: `clouds/${id}.copc.laz` },
  format: 'copc' as const,
  space,
});

const flightLine = (id: string, name: string, flight: string, space: string) => ({
  kind: 'flightline' as const,
  id,
  name,
  src: { path: `flights/${id}.json` },
  flight,
  bootStartS: 0,
  space,
});

/** Two spaces with a local frame each; tank B's files start 10 m east, 20 m north and 5 m up. */
export function spacesManifest(crs: ProjectManifest['crs'] = { epsg: 32639 }): ProjectManifest {
  return ProjectManifest.parse({
    schema: 'aio.project/1',
    id: 'tanks',
    name: 'Tank farm',
    crs,
    origin: [245714, 3179542, 100],
    captures: [],
    spaces: [
      {
        id: 'tank-a',
        name: 'Tank A',
        crs: { local: 'flyability' },
        origin: [0, 0, 0],
        source: { kind: 'flyability', inspectionId: 'insp-a' },
        description: 'Annual inspection of the roof plates.',
      },
      {
        id: 'tank-b',
        name: 'Tank B',
        crs: { local: 'flyability' },
        origin: [10, 20, 5],
        source: { kind: 'flyability', inspectionId: 'insp-b' },
      },
    ],
    layers: [
      cloud('cloud-a', 'tank-a'),
      flightLine('line-a1', 'Flight 1', 'flight-a1', 'tank-a'),
      {
        kind: 'photos',
        id: 'photos-a',
        name: 'Finding photos',
        space: 'tank-a',
        items: [
          { id: 'snap-1', src: { path: 'photos/snap-1.jpg' } },
          { id: 'snap-1-annotated', src: { path: 'photos/snap-1-annotated.jpg' } },
          { id: 'snap-1-thermal', src: { path: 'photos/snap-1-thermal.jpg' } },
        ],
      },
      cloud('cloud-b', 'tank-b'),
    ],
    severityModels: [
      {
        id: 'confined-space-4',
        name: 'Confined space',
        levels: [
          { value: 1, label: 'Low', color: '#fad34b', criteria: 'Monitor' },
          { value: 3, label: 'High', color: '#ee3f4b', criteria: 'Act' },
        ],
        uncertain: { label: 'Not rated', color: '#b68ef8' },
      },
    ],
    classCatalogues: [
      {
        id: 'cat',
        name: 'Findings',
        assetType: 'tank',
        classes: [
          {
            id: 'corrosion',
            label: 'Corrosion',
            color: '#ee3f4b',
            severityModel: 'confined-space-4',
          },
        ],
      },
    ],
  });
}

const base = {
  classId: 'corrosion',
  severityModelId: 'confined-space-4',
  status: 'draft' as const,
  note: '',
  author: 'Flyability Inspector',
  createdAt: '2026-11-02T10:00:00Z',
  updatedAt: '2026-11-02T10:00:00Z',
  source: 'import' as const,
};

/** Report rendering fixtures carry an explicit review, unlike freshly imported POIs. */
export function forPrint(issue: Issue): Issue {
  return {
    ...issue,
    sightings: issue.sightings.some((s) => s.on === 'image')
      ? issue.sightings.map((s) =>
          s.on === 'image' ? { ...s, geom: { type: 'point', x: 165, y: 240 } } : s,
        )
      : [
          ...issue.sightings,
          {
            on: 'image',
            layer: 'photos-b',
            photo: 'snap-2',
            geom: { type: 'point', x: 220, y: 120 },
          },
        ],
    severity: issue.severity === 'uncertain' ? 1 : issue.severity,
    status: issue.status === 'draft' ? 'reviewed' : issue.status,
    inspectionReview: { ...issue.inspectionReview, classification: 'confirmed' },
  };
}
export const confirmedSpaceIssues = () => spacesIssues().map(forPrint);

const box = { type: 'box' as const, x: 0, y: 0, w: 4000, h: 3000 };

/**
 * F01 in tank A: rated, on the cloud, with its original, annotated and thermal pictures, its
 * flight and its capture time. F02 in tank B: not rated, on the cloud. F03 in tank A: not rated,
 * no point on the cloud (its pictures only).
 */
export function spacesIssues(): Issue[] {
  return [
    {
      ...base,
      id: 'fly-1',
      code: 'F01',
      severity: 3,
      title: 'Pitting on the roof plate',
      space: 'tank-a',
      sightings: [
        { on: 'pointcloud', layer: 'cloud-a', geom: { type: 'point3', p: [1.5, 4, -2.25] } },
        { on: 'image', layer: 'photos-a', photo: 'snap-1', geom: box },
        { on: 'image', layer: 'photos-a', photo: 'snap-1-annotated', geom: box },
        { on: 'image', layer: 'photos-a', photo: 'snap-1-thermal', geom: box },
      ],
      external: {
        source: 'flyability',
        poi: 'poi-1',
        snapshots: ['snap-1'],
        flight: 'flight-a1',
        capturedAt: '2026-11-01T08:15:30Z',
        wallDistanceM: 0.8,
        hitDistanceM: 0.82,
        locationCheck: 'agrees',
      },
    },
    {
      ...base,
      id: 'fly-2',
      code: 'F02',
      severity: 'uncertain',
      title: 'Coating loss',
      space: 'tank-b',
      sightings: [{ on: 'pointcloud', layer: 'cloud-b', geom: { type: 'point3', p: [1, 2, -3] } }],
      external: {
        source: 'flyability',
        poi: 'poi-2',
        snapshots: ['snap-2'],
        flight: 'flight-b9',
        wallDistanceM: null,
        hitDistanceM: null,
        locationCheck: 'unchecked',
      },
    },
    {
      ...base,
      id: 'fly-3',
      code: 'F03',
      severity: 'uncertain',
      title: 'Weld seam',
      space: 'tank-a',
      sightings: [{ on: 'image', layer: 'photos-a', photo: 'snap-1', geom: box }],
      external: {
        source: 'flyability',
        poi: 'poi-3',
        snapshots: ['snap-3'],
        wallDistanceM: null,
        hitDistanceM: null,
        locationCheck: 'no-hit',
      },
    },
  ];
}

/**
 * The id an import gives a thermal picture whose snapshot has a long id: cut to 128 characters
 * with a hash at the end (`cap_id` in the Flyability pipeline), so it does not end in `-thermal`.
 */
export const SHORTENED_THERMAL = `${'s'.repeat(119)}-0a1b2c3d`;

/**
 * The project and issues above as an import writes them for such a snapshot: the thermal picture
 * of F01 under `SHORTENED_THERMAL`, marked `thermal` on its photo record.
 */
export function shortenedThermal(): { manifest: ProjectManifest; issues: Issue[] } {
  const m = spacesManifest();
  const manifest: ProjectManifest = {
    ...m,
    layers: m.layers.map((l) =>
      l.kind === 'photos'
        ? {
            ...l,
            items: l.items.map((p) =>
              p.id === 'snap-1-thermal' ? { ...p, id: SHORTENED_THERMAL, thermal: true } : p,
            ),
          }
        : l,
    ),
  };
  const issues = spacesIssues().map((i) => ({
    ...i,
    sightings: i.sightings.map((s) =>
      s.on === 'image' && s.photo === 'snap-1-thermal' ? { ...s, photo: SHORTENED_THERMAL } : s,
    ),
  }));
  return { manifest, issues };
}
