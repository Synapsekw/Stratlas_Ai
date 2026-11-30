import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ALLOWED_FIXTURES,
  checkFolder,
  distanceKm,
  referenceSites,
  textPartOf,
  textSha256,
  utmToLonLat,
} from './check-no-client-data.mjs';

let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'demo-check-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A clean project in open desert (UTM 31N), as the demo builder writes it. */
async function cleanProject(root = join(dir, 'demo', 'p')) {
  await mkdir(root, { recursive: true });
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({
      id: 'p',
      name: 'Demo tank farm',
      crs: { epsg: 32631 },
      origin: [316542, 2589075, 386],
    }),
  );
  await writeFile(
    join(root, 'issues.json'),
    JSON.stringify({ schema: 'aio.issues/1', issues: [] }),
  );
  return root;
}

/** A minimal JPEG: SOI, an APP1 segment with the given payload, EOI. */
function jpeg(app1) {
  const len = Buffer.alloc(2);
  len.writeUInt16BE(app1.length + 2);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
    len,
    app1,
    Buffer.from([0xff, 0xd9]),
  ]);
}

describe('check-no-client-data', () => {
  it('converts UTM to lon/lat', () => {
    const [lon, lat] = utmToLonLat(32639, 216108, 3220019);
    expect(lon).toBeCloseTo(48.08, 1);
    expect(lat).toBeCloseTo(29.08, 1);
    expect(utmToLonLat(4326, 1, 2)).toBeNull();
    expect(distanceKm([0, 0], [0, 1])).toBeCloseTo(111.2, 0);
  });

  it('passes a clean synthetic project', async () => {
    await cleanProject();
    const r = checkFolder(join(dir, 'demo'), { maxMb: 150 });
    expect(r.findings).toEqual([]);
    expect(r.points).toBe(1);
  });

  it('fails on client names in text, file names and GLB node names', async () => {
    const root = await cleanProject();
    await writeFile(join(root, 'road.json'), JSON.stringify({ name: '1st Ring Road km 3' }));
    await writeFile(join(root, 'notes-masafi.txt'), 'nothing');
    const json = Buffer.from(JSON.stringify({ nodes: [{ name: 'Tank 710-D-130335' }] }));
    const glb = Buffer.alloc(20);
    glb.writeUInt32LE(0x46546c67, 0);
    glb.writeUInt32LE(json.length, 12);
    await writeFile(join(root, 'm.glb'), Buffer.concat([glb, json]));
    const text = checkFolder(join(dir, 'demo')).findings.join('\n');
    expect(text).toContain('Ring Road');
    expect(text).toContain('Masafi');
    expect(text).toContain('710-D-130335');
  });

  it('does not read words into base64 payloads', async () => {
    const root = await cleanProject();
    await writeFile(
      join(root, 'grid.js'),
      `window.VS_X="${'A'.repeat(200)}/HCl+${'B'.repeat(200)}";`,
    );
    expect(checkFolder(join(dir, 'demo')).findings).toEqual([]);
  });

  it('fails on coordinates near a real site and on camera metadata', async () => {
    const root = await cleanProject();
    await writeFile(
      join(root, 'centreline.geojson'),
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [47.98, 29.36],
                [47.99, 29.36],
              ],
            },
          },
        ],
      }),
    );
    await writeFile(join(root, 'p1.jpg'), jpeg(Buffer.from('Exif\0\0MM\0*GPS')));
    const text = checkFolder(join(dir, 'demo')).findings.join('\n');
    expect(text).toMatch(/km from 1st Ring Road/);
    expect(text).toContain('EXIF metadata');
  });

  it('takes reference sites and names from the project manifests, but not a copy of the demo', async () => {
    const refs = join(dir, 'projects');
    await mkdir(join(refs, 'client-x'), { recursive: true });
    await writeFile(
      join(refs, 'client-x', 'manifest.json'),
      JSON.stringify({
        name: 'Northgate Refinery',
        customer: 'Acme Petroleum',
        crs: { epsg: 32631 },
        origin: [316600, 2589100, 0],
      }),
    );
    await cleanProject(join(refs, 'demo-copy'));
    const root = await cleanProject();
    await writeFile(join(root, 'readme.txt'), 'made for Acme Petroleum');
    const text = checkFolder(join(dir, 'demo'), { projectsDir: refs }).findings.join('\n');
    expect(text).toContain('Acme Petroleum');
    expect(text).toMatch(/km from project client-x/);
    expect(text).not.toContain('demo-copy');
  });

  describe('M10: synthetic photos, OPF, tilesets, packs and positions', () => {
    // the photo demo site (python/tests/photo_synth.py) and a place in no fictional site
    const SITE = [51.4813, 21.0703];
    const ELSEWHERE = [10.0, 35.0];

    /** A JPEG with an EXIF payload (Make, optional serial, artist and GPS) and optional XMP. */
    function cameraJpeg({
      make = 'Stratlas Synthetic',
      serial,
      artist,
      ll = SITE,
      xmp,
      children = '',
    } = {}) {
      const ascii = (s) => Buffer.from(`${s}\0`, 'latin1');
      const ifd0 = [[0x010f, 2, ascii(make)]];
      if (artist) ifd0.push([0x013b, 2, ascii(artist)]);
      const exif = serial ? [[0xa431, 2, ascii(serial)]] : [];
      const dms = (deg) => {
        const d = Math.floor(deg);
        const m = Math.floor((deg - d) * 60);
        const s = Math.round((deg - d - m / 60) * 3600 * 1000);
        const b = Buffer.alloc(24);
        [d, 1, m, 1, s, 1000].forEach((v, i) => b.writeUInt32LE(v, i * 4));
        return b;
      };
      const gps = ll
        ? [
            [1, 2, ascii(ll[1] >= 0 ? 'N' : 'S')],
            [2, 5, dms(Math.abs(ll[1]))],
            [3, 2, ascii(ll[0] >= 0 ? 'E' : 'W')],
            [4, 5, dms(Math.abs(ll[0]))],
          ]
        : [];
      const ifds = [ifd0, exif, gps];
      if (exif.length) ifd0.push([0x8769, 4, null]);
      if (gps.length) ifd0.push([0x8825, 4, null]);
      ifd0.sort((a, b) => a[0] - b[0]);
      const size = (e) => 2 + 12 * e.length + 4;
      const at = [8];
      at.push(at[0] + size(ifd0), at[0] + size(ifd0) + (exif.length ? size(exif) : 0));
      let data = at[2] + (gps.length ? size(gps) : 0);
      const parts = [Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0])];
      const tail = [];
      ifds.forEach((entries) => {
        if (!entries.length) return;
        const b = Buffer.alloc(size(entries));
        b.writeUInt16LE(entries.length, 0);
        entries.forEach(([tag, type, value], i) => {
          const e = 2 + 12 * i;
          b.writeUInt16LE(tag, e);
          b.writeUInt16LE(type, e + 2);
          if (value === null) {
            b.writeUInt32LE(1, e + 4);
            b.writeUInt32LE(tag === 0x8769 ? at[1] : at[2], e + 8);
            return;
          }
          b.writeUInt32LE(type === 5 ? value.length / 8 : value.length, e + 4);
          if (value.length <= 4) value.copy(b, e + 8);
          else {
            b.writeUInt32LE(data, e + 8);
            tail.push(value);
            data += value.length;
          }
        });
        parts.push(b);
      });
      const tiff = Buffer.concat([...parts, ...tail]);
      const seg = (payload) => {
        const len = Buffer.alloc(2);
        len.writeUInt16BE(payload.length + 2);
        return Buffer.concat([Buffer.from([0xff, 0xe1]), len, payload]);
      };
      const segs = [seg(Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]))];
      if (xmp || children)
        segs.push(
          seg(
            Buffer.from(
              `http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><rdf:RDF><rdf:Description tiff:Make="${make}" ${xmp ?? ''}>${children}</rdf:Description></rdf:RDF></x:xmpmeta>`,
            ),
          ),
        );
      return Buffer.concat([Buffer.from([0xff, 0xd8]), ...segs, Buffer.from([0xff, 0xd9])]);
    }

    it('passes photos of the synthetic camera at the fictional site', async () => {
      const root = await cleanProject();
      await writeFile(
        join(root, 'SYN_0001.JPG'),
        cameraJpeg({ xmp: 'drone-dji:AbsoluteAltitude="+201.5" drone-dji:RtkFlag="50"' }),
      );
      const r = checkFolder(join(dir, 'demo'));
      expect(r.findings).toEqual([]);
      expect(r.points).toBe(2);
    });

    it('finds a planted camera serial, a coordinate outside the fictional site and a name in XMP', async () => {
      const root = await cleanProject();
      await writeFile(join(root, 'a.jpg'), cameraJpeg({ serial: '1ZNBJ7R00C0123' }));
      await writeFile(
        join(root, 'b.jpg'),
        cameraJpeg({ xmp: 'drone-dji:CameraSerialNumber="53HQN4T0300987"' }),
      );
      await writeFile(join(root, 'c.jpg'), cameraJpeg({ ll: ELSEWHERE }));
      await writeFile(
        join(root, 'd.jpg'),
        cameraJpeg({
          children: '<dc:creator><rdf:Seq><rdf:li>Jane Example</rdf:li></rdf:Seq></dc:creator>',
        }),
      );
      await writeFile(join(root, 'e.jpg'), cameraJpeg({ artist: 'John Pilot' }));
      // a real camera's metadata is refused as before, whatever it says
      await writeFile(join(root, 'f.jpg'), cameraJpeg({ make: 'Acme Drones' }));
      const text = checkFolder(join(dir, 'demo')).findings.join('\n');
      expect(text).toContain(
        'a.jpg: a camera serial number in EXIF (BodySerialNumber "1ZNBJ7R00C0123")',
      );
      expect(text).toContain('b.jpg: a camera serial number in XMP (drone-dji:CameraSerialNumber');
      expect(text).toMatch(
        /c\.jpg EXIF GPS: the camera at 35\.0000, 10\.0000 is outside the fictional sites/,
      );
      expect(text).toContain('d.jpg: a personal name in XMP (dc:creator "Jane Example")');
      expect(text).toContain('e.jpg: a personal name in EXIF (Artist "John Pilot")');
      expect(text).toContain('f.jpg: EXIF metadata (camera, GPS) in a demo photo');
    });

    it('places OPF geolocations, tilesets, raster packs and position files', async () => {
      const root = await cleanProject();
      // OPF: EPSG:4326 lists latitude first
      await writeFile(
        join(root, 'input_cameras.json'),
        JSON.stringify({
          format: 'application/opf-input-cameras+json',
          captures: [
            { geolocation: { crs: { definition: 'EPSG:4326+5773' }, coordinates: [35, 10, 50] } },
          ],
        }),
      );
      // a tileset placed (root transform in ECEF) at the Masafi yard of KNOWN_SITES
      const [lon, lat] = utmToLonLat(32639, 212624, 3201610);
      const r = Math.PI / 180;
      const N = 6378137 / Math.sqrt(1 - 0.00669438 * Math.sin(lat * r) ** 2);
      const ecef = [
        N * Math.cos(lat * r) * Math.cos(lon * r),
        N * Math.cos(lat * r) * Math.sin(lon * r),
        N * (1 - 0.00669438) * Math.sin(lat * r),
      ];
      await mkdir(join(root, 'tiles', 'm'), { recursive: true });
      await writeFile(
        join(root, 'tiles', 'm', 'tileset.json'),
        JSON.stringify({
          asset: { version: '1.1' },
          geometricError: 10,
          root: {
            transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...ecef, 1],
            boundingVolume: { sphere: [0, 0, 0, 50] },
            geometricError: 0,
          },
        }),
      );
      await writeFile(
        join(root, 'site.json'),
        JSON.stringify({
          schema: 'aio.raster-pack/1',
          id: 'site',
          kind: 'imagery',
          licence: '',
          attribution: 'x',
          customerLicence: true,
          bbox: [51.4, 21.0, 51.5, 21.1],
        }),
      );
      await writeFile(join(root, 'ppk.csv'), `image,lat,lon,h\nSYN_0001.JPG,35,10,200\n`);
      await writeFile(
        join(root, 'gcp_list.txt'),
        'EPSG:32639\n550000 2330000 140 10 10 a.jpg G1\n',
      );
      const text = checkFolder(join(dir, 'demo')).findings.join('\n');
      expect(text).toMatch(/input_cameras\.json OPF geolocation: a position at 35\.0000, 10\.0000/);
      expect(text).toMatch(/tileset\.json tileset: .* km from Masafi yard/);
      expect(text).toMatch(
        /tileset\.json tileset: the tileset at .* is outside the fictional sites/,
      );
      expect(text).toContain('site.json: customer imagery (customerLicence)');
      expect(text).toContain('site.json: a raster pack without a licence');
      expect(text).toMatch(/ppk\.csv row: a position at 35\.0000, 10\.0000 is outside/);
      expect(text).not.toContain('gcp_list.txt');
    });

    it('refuses GeoTIFFs in a demo and places them in a fixture folder', async () => {
      const root = await cleanProject();
      // a GeoTIFF header: tie point 550000 E 2330000 N, ProjectedCSTypeGeoKey 32639
      const b = Buffer.alloc(8 + 2 + 2 * 12 + 4 + 48 + 16);
      b.write('II', 0, 'latin1');
      b.writeUInt16LE(42, 2);
      b.writeUInt32LE(8, 4);
      b.writeUInt16LE(2, 8);
      const data = 8 + 2 + 24 + 4;
      b.writeUInt16LE(33922, 10);
      b.writeUInt16LE(12, 12);
      b.writeUInt32LE(6, 14);
      b.writeUInt32LE(data, 18);
      b.writeUInt16LE(34735, 22);
      b.writeUInt16LE(3, 24);
      b.writeUInt32LE(8, 26);
      b.writeUInt32LE(data + 48, 30);
      [0, 0, 0, 550000, 2330000, 0].forEach((v, i) => b.writeDoubleLE(v, data + 8 * i));
      [1, 1, 0, 1, 3072, 0, 1, 32639].forEach((v, i) => b.writeUInt16LE(v, data + 48 + 2 * i));
      await writeFile(join(root, 'imagery.tif'), b);
      expect(checkFolder(join(dir, 'demo')).findings.join('\n')).toContain(
        'raw GeoTIFF in the demo',
      );
      const r = checkFolder(join(dir, 'demo'), { fixtures: true });
      expect(r.findings).toEqual([]);
      expect(r.points).toBe(2);
    });
  });

  describe('pinned third-party fixtures (the OPF specification examples)', () => {
    const repo = fileURLToPath(new URL('../..', import.meta.url));
    const spec = join(repo, 'python', 'tests', 'fixtures', 'opf-spec-examples');

    it('passes the repository test fixtures, reporting the pinned findings as allowed', () => {
      const r = checkFolder(join(repo, 'python', 'tests', 'fixtures'), { fixtures: true });
      expect(r.findings).toEqual([]);
      const files = new Set(r.allowed.map((a) => a.split(/[: ]/)[0]));
      expect([...files].sort()).toEqual(
        ALLOWED_FIXTURES.map((a) => a.path.replace('python/tests/fixtures/', '')).sort(),
      );
      // every pin matches the file in the repository
      for (const a of ALLOWED_FIXTURES)
        expect(textSha256(readFileSync(join(repo, a.path)))).toBe(a.sha256);
    });

    it('still fails on the same content anywhere else, and on client-like values beside it', async () => {
      const root = await cleanProject();
      await copyFile(join(spec, 'camera-list.json'), join(root, 'camera-list.json'));
      await copyFile(join(spec, 'input-cameras.json'), join(root, 'input-cameras.json'));
      await writeFile(join(root, 'notes.txt'), 'flight DJI_20240314101500_0001_D.JPG, DJI_0042');
      await writeFile(
        join(root, 'control.json'),
        JSON.stringify({
          format: 'application/opf-input-control-points+json',
          gcps: [
            // Monte Mario (EPSG:4265), latitude first, near the 1st Ring Road of KNOWN_SITES
            { geolocation: { crs: { definition: 'EPSG:4265+5214' }, coordinates: [29.36, 47.98] } },
          ],
        }),
      );
      const r = checkFolder(join(dir, 'demo'));
      const text = r.findings.join('\n');
      expect(r.allowed).toEqual([]);
      expect(text).toContain('camera-list.json: "DJI camera file name"');
      expect(text).toMatch(/input-cameras\.json OPF geolocation: .* outside the fictional sites/);
      expect(text).toContain('notes.txt: "DJI camera file name"');
      expect(text).toMatch(/control\.json OPF geolocation: .* km from 1st Ring Road/);
    });

    it('fails a pinned file whose content changed, keeping its findings', async () => {
      const fixtures = join(dir, 'repo', 'fixtures');
      await mkdir(fixtures, { recursive: true });
      const text = await readFile(join(spec, 'camera-list.json'), 'utf8');
      const allow = [
        { path: 'fixtures/camera-list.json', sha256: textSha256(Buffer.from(text)), why: 'test' },
      ];
      await writeFile(join(fixtures, 'camera-list.json'), text.replace(/\n/g, '\r\n'));
      const ok = checkFolder(fixtures, { fixtures: true, allow, repoRoot: join(dir, 'repo') });
      // line endings do not change the pin
      expect(ok.findings).toEqual([]);
      expect(ok.allowed).toHaveLength(1);
      await writeFile(join(fixtures, 'camera-list.json'), text.replace('09572', '09573'));
      const r = checkFolder(fixtures, { fixtures: true, allow, repoRoot: join(dir, 'repo') });
      expect(r.allowed).toEqual([]);
      expect(r.findings.join('\n')).toContain(
        'camera-list.json: an allowed third-party fixture whose content changed',
      );
      expect(r.findings.join('\n')).toContain('camera-list.json: "DJI camera file name"');
    });
  });

  it('reads the words of a point cloud from its header and records, never from its points', async () => {
    const root = await cleanProject();
    const machinePath = 'C:\\Users\\someone\\AppData\\x.las';
    /** A LAS-like file: a header of 375 bytes, `records` before the points, then the points. */
    const las = (records, points) => {
      const head = Buffer.alloc(375);
      head.write('LASF', 0, 'latin1');
      head.writeUInt32LE(375 + records.length, 96);
      return Buffer.concat([head, records, points]);
    };
    const noise = Buffer.alloc(3000, 0x01);
    // in the points, which are compressed noise: not read, however near the start of the file
    await writeFile(join(root, 'a.copc.laz'), las(noise, Buffer.from(` ${machinePath} `)));
    expect(checkFolder(join(dir, 'demo')).findings).toEqual([]);
    // in a record before the points, also one that lies past the first 4096 bytes: read
    await writeFile(
      join(root, 'b.copc.laz'),
      las(Buffer.concat([Buffer.alloc(6000, 0x01), Buffer.from(` ${machinePath} `)]), noise),
    );
    const found = checkFolder(join(dir, 'demo')).findings.join('\n');
    expect(found).toContain('b.copc.laz header: a path of the build machine');
    expect(found).not.toContain('a.copc.laz');
    // a file that is no LAS, or whose offset is nonsense, keeps the first 4096 bytes
    expect(textPartOf('.bin', Buffer.alloc(9000))).toHaveLength(4096);
    const broken = las(noise, noise);
    broken.writeUInt32LE(0xffffffff, 96);
    expect(textPartOf('.laz', broken)).toHaveLength(4096);
    expect(textPartOf('.laz', las(noise, noise))).toHaveLength(375 + 3000);
  });

  it('reads the extended records at the end of a LAS 1.4 or COPC file, where a WKT can sit', async () => {
    const root = await cleanProject();
    const machinePath = 'C:\\Users\\someone\\AppData\\x.las';
    /** An extended record: a 60-byte header (user id, record id, length, description), then its payload. */
    const evlr = (userId, recordId, payload, description = 'record') => {
      const h = Buffer.alloc(60);
      h.write(userId, 2, 16, 'latin1');
      h.writeUInt16LE(recordId, 18);
      h.writeBigUInt64LE(BigInt(payload.length), 20);
      h.write(description, 28, 32, 'latin1');
      return Buffer.concat([h, payload]);
    };
    /** A LAS 1.4 file: a 375-byte header, no records before the points, the points, then `evlrs`. */
    const las14 = (points, evlrs) => {
      const head = Buffer.alloc(375);
      head.write('LASF', 0, 'latin1');
      head[24] = 1;
      head[25] = 4;
      head.writeUInt16LE(375, 94);
      head.writeUInt32LE(375, 96);
      head.writeBigUInt64LE(BigInt(375 + points.length), 235);
      head.writeUInt32LE(evlrs.length, 243);
      return Buffer.concat([head, points, ...evlrs]);
    };
    const noise = Buffer.alloc(3000, 0x01);
    const wkt = Buffer.from(`PROJCS["Masafi grid" ${machinePath}]`, 'latin1');
    await writeFile(
      join(root, 'c.copc.laz'),
      las14(noise, [
        evlr('copc', 1000, Buffer.alloc(64, 0x01)),
        evlr('LASF_Projection', 2112, wkt),
      ]),
    );
    const found = checkFolder(join(dir, 'demo')).findings.join('\n');
    expect(found).toContain('c.copc.laz header: "Masafi"');
    expect(found).toContain('c.copc.laz header: a path of the build machine');
    // the COPC hierarchy is binary entries, like the points: its payload is not read, its header is
    const part = textPartOf('.laz', las14(noise, [evlr('copc', 1000, Buffer.from(' PLANTED '))]));
    expect(part.toString('latin1')).toContain('copc');
    expect(part.toString('latin1')).not.toContain('PLANTED');
    // an extended record past the end of the file, or a nonsense start, reads no further
    const bad = las14(noise, [evlr('LASF_Projection', 2112, wkt)]);
    bad.writeBigUInt64LE(BigInt(bad.length + 10), 235);
    expect(textPartOf('.laz', bad)).toHaveLength(375);
    const long = las14(noise, [evlr('LASF_Projection', 2112, wkt)]);
    long.writeBigUInt64LE(BigInt(1e9), 375 + 3000 + 20);
    expect(textPartOf('.laz', long).length).toBeLessThanOrEqual(375 + 60 + wkt.length);
  });

  it('fails on paths of the build machine and on size', async () => {
    const root = await cleanProject();
    await writeFile(
      join(root, 'job.json'),
      JSON.stringify({ dsm: 'C:\\Users\\someone\\AppData\\x.tif' }),
    );
    const r = checkFolder(join(dir, 'demo'), { maxMb: 0.000001 });
    expect(r.findings.join('\n')).toContain('path of the build machine');
    expect(r.findings.join('\n')).toContain('total size');
  });
});

describe('referenceSites names', () => {
  async function local(folder, manifest) {
    const root = join(dir, 'projects', folder);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest));
  }

  it('ignores a generic project name such as Test', async () => {
    await local('test', { id: 'p1', name: 'Test', customer: 'test' });
    expect(referenceSites(join(dir, 'projects')).names).toEqual([]);
  });

  it('still adds a real multi-word name', async () => {
    await local('p2', { id: 'p2', name: 'Construction Progress Monitoring (line-up test)' });
    expect(referenceSites(join(dir, 'projects')).names).toContain(
      'Construction Progress Monitoring (line-up test)',
    );
  });
});
