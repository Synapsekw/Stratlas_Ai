#!/usr/bin/env node
/* eslint-disable no-console -- build script output */
// The Demo chamber (confined-space finalize, item 39): a fictional confined space inspection of two
// box rooms, as a Confined space inspection project filled by the real Flyability Inspector import
// from a generated export. Nothing here was flown, filmed or photographed.
//
//   node tools/demo/chamber-demo.mjs [--out apps/desktop/demo] [--quick] [--python <python>]
//   node tools/demo/chamber-demo.mjs --export <folder>
//   node tools/demo/chamber-demo.mjs --room <folder> [--seed n] [--name s] [--videos]
//     [--video-size WxH] [--video-rate n] [--video-offset-us n] [--short-reading] ...
//
// The export is the one the importer tests generate (python/tests/flyability_synth.py): each room
// a 10 x 6 x 4 m box with two flights, a merged cloud, four points of interest (one without a
// snapshot) and four snapshots, one of them placed where the cloud disagrees with the drone's
// distance reading. The two rooms are two exports side by side ("a folder of exports"), told
// apart by their seed and name. The first room has flight videos (`--videos`): one flight's main
// camera recording in two files and a thermal one. The second has none, so a space without
// footage is on hand too. The generator's pictures are 8 x 6 pixels; here every snapshot picture
// is drawn over (a procedural wall with a stain, the same with its mark, a heat picture), so a
// finding has something to look at.
//
// --export writes that folder of two exports and stops: the folder the test list imports by hand.
// --room writes one export with the generator's own options passed through (ROOM_OPTIONS), as
// the test hub's data V asks for: a room with large videos, or one whose video start is unknown.
// Without it the project is made as the New project wizard makes a Confined space inspection, and
// `flyability.import` and `flyability.videos` run on it as the Processing panel runs them
// (pipelines.py), so the spaces, clouds, flight lines, findings, pictures and video copies are the
// import's own output.
//
// Needs the pipeline Python, ffmpeg (the PATH or QUADRION_FFMPEG) and PDAL, which converts the
// clouds: AIO_PDAL, else the development install the end to end tests use, else the PATH.
// Reproducible on one computer but for the point clouds: fixed seeds, the export's own fixed
// clock, and every time the import stamps set to the demo's day. PDAL writes a COPC file with
// several threads and orders its chunks as they finish, so the six `.copc.laz` files hold the same
// points in another byte order from build to build. --quick is accepted for symmetry: the
// content is the same.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  rmdir,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { treeHash, treeSize } from './build-change-demo.mjs';
import { prng } from './noise.mjs';
import { pipelinePython } from './photo-demo.mjs';

export const CHAMBER_ID = 'demo-chamber';
export const CHAMBER_NAME = 'Demo chamber';
/** Fictional place: open desert (Tanezrouft), 10 km east of the tank farm demo. */
export const CHAMBER_PLACE = Object.freeze({ lat: 23.4012, lon: 1.3027, h: 386, epsg: 32631 });
export const CHAMBER_DAY = '2026-04-15';
/** Every time the import stamps (it reads the computer's clock) becomes this one. */
export const CHAMBER_STAMP = `${CHAMBER_DAY}T09:00:00.000Z`;
/** Size budget on disk (the demo ships in the installer). */
export const CHAMBER_BUDGET_MB = 20;
/** Points of each room's merged cloud: dense enough for a camera ray to meet the walls. */
export const CHAMBER_POINTS = 100_000;
/**
 * The two rooms: each an export of its own in the folder of exports, in this order. `videos`: the
 * room's first flight has a main camera recording in two files and a thermal one.
 */
export const CHAMBER_ROOMS = Object.freeze([
  Object.freeze({
    folder: 'north-room',
    seed: 20261031,
    name: 'North room',
    description: 'Synthetic box room on the north side (demo data)',
    videos: true,
  }),
  Object.freeze({
    folder: 'south-room',
    seed: 20261129,
    name: 'South room',
    description: 'Synthetic box room on the south side (demo data)',
    videos: false,
  }),
]);
/** The picture size of the videos the first room is given (the generator's default is 160 x 90). */
const VIDEO = Object.freeze({ size: '320x180', rate: 10 });

const repo = fileURLToPath(new URL('../..', import.meta.url));
const SYNTH = join(repo, 'python', 'tests', 'flyability_synth.py');
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

let libsCache = null;
async function libs() {
  if (libsCache) return libsCache;
  const projectRequire = createRequire(join(repo, 'packages', 'project', 'package.json'));
  const { createJiti } = projectRequire('jiti');
  const jiti = createJiti(import.meta.url);
  libsCache = {
    schema: await jiti.import(join(repo, 'packages', 'schema', 'src', 'index.ts')),
    builder: await jiti.import(join(repo, 'packages', 'project', 'src', 'builder', 'index.ts')),
    geo: await jiti.import(join(repo, 'packages', 'geo', 'src', 'index.ts')),
  };
  return libsCache;
}

/**
 * PDAL for the import's clouds: `AIO_PDAL`, else the development install the end to end tests use
 * (apps/desktop/e2e/fixtures.ts), else `pdal` on the PATH (the pipeline's own last resort); null
 * when there is none.
 */
export function findPdal(env = process.env) {
  if (env.AIO_PDAL && existsSync(env.AIO_PDAL)) return env.AIO_PDAL;
  const dev =
    process.platform === 'win32' ? 'E:/Dev/tools/pdal/Library/bin/pdal.exe' : '/usr/bin/pdal';
  if (existsSync(dev)) return dev;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['pdal'], {
    encoding: 'utf8',
  });
  const found = which.status === 0 ? which.stdout.split(/\r?\n/)[0]?.trim() : '';
  return found ? found : null;
}

// ------------------------------------------------------------------ the pictures

const PW = 480;
const PH = 360;
/** Black, purple, red, orange, yellow, white: the usual heat palette. */
const IRON = [
  [0, 0, 0],
  [60, 10, 110],
  [170, 30, 90],
  [235, 110, 20],
  [250, 210, 60],
  [255, 255, 240],
];

function iron(t) {
  const x = Math.max(0, Math.min(0.9999, t)) * (IRON.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  return IRON[i].map((c, k) => Math.round(c + (IRON[i + 1][k] - c) * f));
}

/**
 * One snapshot's picture as raw RGB: a concrete wall with a rust stain, the same with a mark
 * round the stain (`annotated`), or the stain as heat (`thermal`). `seed` moves the stain.
 */
export function chamberPicture(seed, kind) {
  const rnd = prng(seed);
  const cx = PW * (0.3 + 0.4 * rnd());
  const cy = PH * (0.3 + 0.4 * rnd());
  const rx = PW * (0.08 + 0.08 * rnd());
  const ry = PH * (0.08 + 0.1 * rnd());
  const grain = prng(seed + 17);
  const rgb = new Uint8Array(PW * PH * 3);
  for (let y = 0; y < PH; y++)
    for (let x = 0; x < PW; x++) {
      const o = 3 * (y * PW + x);
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
      const stain = Math.max(0, 1 - d);
      const g = (grain() - 0.5) * 14;
      // joints of the wall's panels every 120 px, and a light falling off to the corners
      const joint = x % 120 === 0 || y % 120 === 0 ? -22 : 0;
      const light = 1 - 0.35 * Math.hypot((x - PW / 2) / PW, (y - PH / 2) / PH);
      if (kind === 'thermal') {
        const c = iron(0.25 + 0.6 * stain + g / 400 + (joint ? -0.04 : 0));
        rgb[o] = c[0];
        rgb[o + 1] = c[1];
        rgb[o + 2] = c[2];
        continue;
      }
      const base = (148 + g + joint) * light;
      rgb[o] = Math.round(base * (1 - stain) + 150 * stain);
      rgb[o + 1] = Math.round(base * (1 - stain) + 72 * stain);
      rgb[o + 2] = Math.round(base * 0.97 * (1 - stain) + 38 * stain);
    }
  if (kind === 'annotated') {
    // a 3 px yellow frame round the stain
    const x0 = Math.max(2, Math.round(cx - rx * 1.25));
    const x1 = Math.min(PW - 3, Math.round(cx + rx * 1.25));
    const y0 = Math.max(2, Math.round(cy - ry * 1.25));
    const y1 = Math.min(PH - 3, Math.round(cy + ry * 1.25));
    const put = (x, y) => {
      const o = 3 * (y * PW + x);
      rgb[o] = 250;
      rgb[o + 1] = 204;
      rgb[o + 2] = 21;
    };
    for (let t = 0; t < 3; t++) {
      for (let x = x0; x <= x1; x++) {
        put(x, y0 + t);
        put(x, y1 - t);
      }
      for (let y = y0; y <= y1; y++) {
        put(x0 + t, y);
        put(x1 - t, y);
      }
    }
  }
  return rgb;
}

const jpeg = (rgb, file, width = PW) =>
  sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength), {
    raw: { width: PW, height: PH, channels: 3 },
  })
    .resize(width)
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(file);

/** Draw over every snapshot picture of an export (the generator writes 8 x 6 px stand-ins). */
async function paintSnapshots(exportRoot, seed) {
  const snaps = (await readdir(join(exportRoot, 'snapshots'), { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const [k, id] of snaps.entries()) {
    const dir = join(exportRoot, 'snapshots', id);
    for (const name of (await readdir(dir)).sort()) {
      if (!/\.jpe?g$/i.test(name)) continue;
      const kind = /_thm\./i.test(name)
        ? 'thermal'
        : /annotated/i.test(name)
          ? 'annotated'
          : 'plain';
      await jpeg(
        chamberPicture(seed + 31 * k, kind),
        join(dir, name),
        name === 'thumbnail.jpg' ? 160 : PW,
      );
    }
  }
  return snaps.length;
}

// ------------------------------------------------------------------ the export

/**
 * Write the folder of two exports into `folder` (made if missing; a room's folder must not exist
 * yet). Answers one entry per room: its folder, name, and the ids the generator printed.
 * @param {string} folder
 * @param {{ python?: string, log?: (m: string) => void }} [o]
 */
export async function writeChamberExport(folder, { python, log = () => undefined } = {}) {
  await mkdir(folder, { recursive: true });
  const rooms = [];
  for (const room of CHAMBER_ROOMS) {
    const root = join(folder, room.folder);
    if (existsSync(root)) throw new Error(`${root} is there already: pick an empty folder.`);
    const args = [
      '-I',
      SYNTH,
      root,
      '--points',
      String(CHAMBER_POINTS),
      '--seed',
      String(room.seed),
      '--name',
      room.name,
      '--description',
      room.description,
      ...(room.videos
        ? ['--videos', '--video-size', VIDEO.size, '--video-rate', String(VIDEO.rate)]
        : []),
    ];
    const r = spawnSync(pipelinePython(python), args, {
      encoding: 'utf8',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    if (r.status !== 0)
      throw new Error(`flyability_synth.py failed: ${r.stderr || r.error?.message || ''}`);
    const info = JSON.parse(r.stdout.trim());
    // without videos the generator leaves an empty recording no player can read (a test of the
    // importer): a room of the demo either has videos or has none
    if (!room.videos)
      for (const f of await filesBy(join(root, 'flights'), (n) => /\.(mov|mp4)$/i.test(n)))
        if ((await stat(f)).size === 0) await rm(f);
    const pictures = await paintSnapshots(root, room.seed);
    // the import keeps each source file's time to tell a changed export from the same one: every
    // file of the export gets the demo's day, so the project does not carry the build's hour
    const day = new Date(CHAMBER_STAMP);
    for (const f of await filesBy(root, () => true)) await utimes(f, day, day);
    log(`${CHAMBER_ID}: export of ${room.name} written (${String(pictures)} snapshots)`);
    rooms.push({ ...room, root, inspectionId: info.inspection_id, flightIds: info.flight_ids });
  }
  await writeFile(
    join(folder, 'README.txt'),
    [
      'A generated Flyability Inspector export of two rooms (tools/demo/chamber-demo.mjs,',
      'python/tests/flyability_synth.py). No client data: nothing here was flown or filmed.',
      'Each folder beside this file is one export; pick this folder to import both.',
      '',
    ].join('\n'),
  );
  return rooms;
}

/**
 * The generator's options `--room` passes through to `flyability_synth.py`: the name of each, and
 * whether it is a switch (no value). The test hub's data V and the test list's other generated
 * exports are written with these.
 */
export const ROOM_OPTIONS = Object.freeze({
  seed: 'value',
  name: 'value',
  description: 'value',
  points: 'value',
  generation: 'value',
  videos: 'switch',
  'video-size': 'value',
  'video-rate': 'value',
  'video-offset-us': 'value',
  'short-reading': 'switch',
});

/**
 * The generator's arguments out of the command line of `--room`: every option of ROOM_OPTIONS in
 * the order given, with its value. Anything else is refused, so a typo never writes an export the
 * person did not ask for.
 * @param {string[]} argv the arguments after `--room <folder>`
 * @returns {string[]}
 */
export function roomGeneratorArgs(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const name = arg.startsWith('--') ? arg.slice(2) : null;
    const kind = name === null ? undefined : ROOM_OPTIONS[name];
    if (kind === undefined)
      throw new Error(
        `${arg}: not an option of --room. It takes ${Object.keys(ROOM_OPTIONS)
          .map((o) => `--${o}`)
          .join(', ')}.`,
      );
    if (kind === 'switch') {
      out.push(arg);
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value.`);
    out.push(arg, value);
    i++;
  }
  return out;
}

/**
 * Write one generated export into `root` (which must not exist yet) with the generator's own
 * options, as `flyability_synth.py` takes them. Answers what the generator printed (the ids).
 * @param {string} root
 * @param {string[]} generatorArgs from roomGeneratorArgs
 * @param {{ python?: string }} [o]
 */
export function writeRoomExport(root, generatorArgs, { python } = {}) {
  if (existsSync(root)) throw new Error(`${root} is there already: pick a folder that is not.`);
  const r = spawnSync(pipelinePython(python), ['-I', SYNTH, root, ...generatorArgs], {
    encoding: 'utf8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  if (r.status !== 0)
    throw new Error(`flyability_synth.py failed: ${r.stderr || r.error?.message || ''}`);
  return JSON.parse(r.stdout.trim());
}

// ------------------------------------------------------------------ the project

/** The times the import took from the computer's clock: those of `[from, to]`, as ISO text. */
function restamp(text, from, to) {
  return text.replace(
    /"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))"/g,
    (m, iso) => {
      const at = Date.parse(iso);
      return at >= from && at <= to ? `"${CHAMBER_STAMP}"` : m;
    },
  );
}

async function jsonFiles(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await jsonFiles(p)));
    else if (e.name.endsWith('.json')) out.push(p);
  }
  return out.sort();
}

/**
 * The JSON files under `root` (`.json`, `.jsonl`, `.geojson`, folder-relative with `/`) that still
 * name the build's working folder `work`, with either slash.
 */
export async function pathsLeftIn(root, work) {
  const needles = [work, work.replace(/\\/g, '/'), JSON.stringify(work).slice(1, -1)];
  const out = [];
  for (const f of await filesBy(root, (n) => /\.(json|jsonl|geojson)$/i.test(n))) {
    const text = await readFile(f, 'utf8');
    if (needles.some((s) => text.includes(s))) out.push(relative(root, f).replace(/\\/g, '/'));
  }
  return out;
}

async function filesBy(dir, test) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await filesBy(p, test)));
    else if (test(e.name)) out.push(p);
  }
  return out.sort();
}

async function removeEmptyDirs(dir) {
  for (const e of await readdir(dir, { withFileTypes: true }))
    if (e.isDirectory()) await removeEmptyDirs(join(dir, e.name));
  if ((await readdir(dir)).length === 0) await rmdir(dir);
}

/**
 * Build the Demo chamber into `<out>/demo-chamber/`.
 * Returns { id, root, bytes, spaces, findings, videos }.
 * @param {{ out: string, quick?: boolean, python?: string, log?: (m: string) => void }} o
 */
export async function buildChamberDemo({ out, python, log = () => undefined }) {
  const { schema, builder, geo } = await libs();
  const pdal = findPdal();
  if (!pdal)
    throw new Error(
      'The Demo chamber needs PDAL to convert its point clouds: set AIO_PDAL to the pdal program (node tools/pipeline-pack/pdal.mjs --out <folder> installs one and prints the line).',
    );
  const work = await mkdtemp(join(tmpdir(), 'quadrion-chamber-demo-'));
  try {
    const rooms = await writeChamberExport(join(work, 'export'), { python, log });

    // made as the New project wizard makes a Confined space inspection
    const [E, N] = geo
      .fromWgs84([CHAMBER_PLACE.lon, CHAMBER_PLACE.lat, 0], CHAMBER_PLACE.epsg)
      .map((v) => Math.round(v));
    const { root, manifest } = await builder.createProject(
      join(work, 'data'),
      {
        name: CHAMBER_NAME,
        customer: 'Demo customer (fictional)',
        site: 'Fictional chambers in open desert (synthetic demo data)',
        purpose: 'confined-space',
        epsg: CHAMBER_PLACE.epsg,
        origin: [E, N, CHAMBER_PLACE.h],
        captureDate: CHAMBER_DAY,
        severityTemplate: builder.CONFINED_SPACE_TEMPLATE.id,
      },
      builder.CONFINED_SPACE_TEMPLATE,
    );
    if (manifest.id !== CHAMBER_ID) throw new Error(`project id ${manifest.id}`);

    // the import and the video copies, as the Processing panel runs them
    const started = Date.now() - 1000;
    const specFile = join(work, 'spec.json');
    await writeFile(
      specFile,
      JSON.stringify({
        work,
        epsg: CHAMBER_PLACE.epsg,
        inspector: {
          project: root,
          severityModel: builder.CONFINED_SPACE_TEMPLATE.model,
          catalogueId: 'confined-space',
          exports: rooms.map((r) => ({ src: r.root, inspection: r.inspectionId })),
        },
      }),
    );
    const py = spawnSync(
      pipelinePython(python),
      [join(repo, 'tools', 'demo', 'pipelines.py'), specFile],
      { stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1', AIO_PDAL: pdal } },
    );
    if (py.status !== 0) throw new Error(`pipelines.py failed (exit ${String(py.status)})`);
    const ended = Date.now() + 1000;
    log(`${CHAMBER_ID}: imported`);

    // tidy: no job records, no backups, no path of this computer, the demo's day for every stamp
    await rm(join(root, 'jobs'), { recursive: true, force: true });
    for (const f of await filesBy(root, (n) => n.endsWith('.bak') || n.endsWith('.part')))
      await rm(f);
    // the plan's record of where the export is names a folder of this computer; the demo ships
    // without its export, so the record goes (Prepare the videos asks for the folder then)
    for (const f of await filesBy(root, (n) => n === 'videos.json')) {
      const plan = JSON.parse(await readFile(f, 'utf8'));
      if (plan && typeof plan === 'object' && 'export' in plan) {
        delete plan.export;
        await writeFile(f, `${JSON.stringify(plan, null, 2)}\n`);
      }
    }
    for (const f of await jsonFiles(root)) {
      const text = await readFile(f, 'utf8');
      const next = restamp(text, started, ended);
      if (next !== text) await writeFile(f, next);
    }

    const m = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
    const parsed = schema.parseManifest(m);
    if (!parsed.ok) throw new Error(`manifest: ${parsed.error}`);
    const spaces = (m.spaces ?? []).map((s) => s.name);
    if (spaces.join('|') !== CHAMBER_ROOMS.map((r) => r.name).join('|'))
      throw new Error(`the demo's spaces are ${spaces.join(', ')}`);
    const issues = JSON.parse(await readFile(join(root, 'issues.json'), 'utf8'));
    // This guided review starts with six observations. Keep the real importer output
    // (including the photo marks) in the export, and reset only the bundled practice copy.
    const records = Array.isArray(issues) ? issues : issues.issues;
    for (const record of records) {
      record.status = 'draft';
      delete record.inspectionReview;
    }
    await writeFile(join(root, 'issues.json'), JSON.stringify(issues, null, 2) + '\n');
    const findings = records.length;
    const videos = m.layers.filter((l) => l.kind === 'video').length;
    const copies = (m.spaces ?? []).flatMap((s) => s.source?.summary?.videos?.copies ?? []);
    const unmade = copies.filter((c) => c.state !== 'ready');
    if (copies.length === 0 || unmade.length > 0 || videos !== copies.length)
      throw new Error(
        `the flight videos were not all copied (${String(videos)} layers, ${String(copies.length)} planned, ${String(unmade.length)} not ready)`,
      );
    const traced = await pathsLeftIn(root, work);
    if (traced.length > 0)
      throw new Error(`a path of this computer is left in the project: ${traced.join(', ')}`);

    // the project card's picture: the first finding's wall, wide
    await sharp(Buffer.from(chamberPicture(CHAMBER_ROOMS[0].seed, 'annotated').buffer), {
      raw: { width: PW, height: PH, channels: 3 },
    })
      .resize(1280, 720, { fit: 'cover' })
      .jpeg({ quality: 84 })
      .toFile(join(root, 'thumbnail.jpg'));
    await writeFile(
      join(root, 'README.txt'),
      [
        `${CHAMBER_NAME}: synthetic confined space data (python/tests/flyability_synth.py, tools/demo/chamber-demo.mjs).`,
        'No client data: two generated box rooms, imported by the Flyability Inspector import as any export is.',
        'Each room is a space with its own frame: flight lines, point clouds, findings with pictures, and in',
        'the north room the flight videos.',
        '',
      ].join('\n'),
    );
    await removeEmptyDirs(root);

    // over budget fails before the output folder is touched (ensure-demo takes a folder for good)
    const bytes = await treeSize(root);
    log(`${CHAMBER_ID}: ${(bytes / 1e6).toFixed(1)} MB`);
    if (bytes > CHAMBER_BUDGET_MB * 1e6)
      throw new Error(
        `${CHAMBER_ID} is ${(bytes / 1e6).toFixed(1)} MB, over its ${String(CHAMBER_BUDGET_MB)} MB budget.`,
      );
    const dest = join(out, CHAMBER_ID);
    await rm(dest, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    await cp(root, dest, { recursive: true });
    return { id: CHAMBER_ID, root: dest, bytes, spaces, findings, videos };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ CLI

async function cli() {
  const argv = process.argv.slice(2);
  const opt = (name, def) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
  };
  const t0 = Date.now();
  const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s] ${m}`);
  const roomAt = argv.indexOf('--room');
  if (roomAt >= 0) {
    const folder = argv[roomAt + 1];
    if (!folder || folder.startsWith('--')) throw new Error('--room needs a folder.');
    // --python is the demo's own option; everything else goes to the generator
    const rest = [...argv.slice(0, roomAt), ...argv.slice(roomAt + 2)];
    const pyAt = rest.indexOf('--python');
    if (pyAt >= 0) rest.splice(pyAt, 2);
    const root = resolve(folder);
    writeRoomExport(root, roomGeneratorArgs(rest), { python: opt('python') });
    log(`the export is ${root}`);
    return;
  }
  const exportTo = opt('export');
  if (exportTo) {
    const folder = resolve(exportTo);
    await writeChamberExport(folder, { python: opt('python'), log });
    log(`the folder of two exports is ${folder}`);
    return;
  }
  const out = resolve(opt('out', join(repo, 'apps', 'desktop', 'demo')));
  const quick = argv.includes('--quick');
  await buildChamberDemo({ out, quick, log, python: opt('python') });
  // list it in demo.json beside any other demo projects
  const infoFile = join(out, 'demo.json');
  let info = null;
  try {
    info = JSON.parse(await readFile(infoFile, 'utf8'));
  } catch {
    // no full demo here yet
  }
  const projects = [...new Set([...(info?.projects ?? []), CHAMBER_ID])];
  const build = await treeHash(out, (rel) => rel === 'demo.json');
  await writeFile(
    infoFile,
    json({
      schema: 'aio.demo/1',
      ...(info ?? {}),
      build,
      quick: Boolean(info?.quick) || quick,
      generator: info?.generator ?? 'partial',
      primary: info?.primary ?? CHAMBER_ID,
      projects,
      note: info?.note ?? 'Synthetic demo data made by tools/demo. No client data.',
    }),
  );
  log(`listed in ${relative(repo, infoFile) || infoFile}`);
  const check = spawnSync(
    process.execPath,
    [
      join(repo, 'tools', 'demo', 'check-no-client-data.mjs'),
      join(out, CHAMBER_ID),
      '--max-mb',
      String(CHAMBER_BUDGET_MB),
    ],
    { stdio: 'inherit' },
  );
  if (check.status !== 0) throw new Error('The Demo chamber failed the client data check.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  cli().catch((e) => {
    console.error(e instanceof Error ? (e.stack ?? e.message) : e);
    process.exit(1);
  });
